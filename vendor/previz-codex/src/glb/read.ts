import { stageAsset } from '../app/host.ts';
/**
 * GLB → scene. Any binary glTF 2.0 file loads: its shapes, hierarchy, cameras, lights and
 * animation are taken as they are. When the file carries this app's `extras` (it was
 * written by this app or for it), ids, routes, the timeline and the authored animation
 * come back exactly; otherwise sensible ones are made up.
 */
import * as THREE from 'three';
import type { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { geometryFor } from '../engine/parts.ts';
import { assetKey, emptyAssets } from '../model/build.ts';
import type { SceneAssets } from '../model/build.ts';
import { DEFAULTS, GLB_EXTRAS_KEY, SCENE_FORMAT, SCENE_VERSION, nearestAspect } from '../protocol/types.ts';
import type { CharacterNode, KeyframeTrack, LightDef, MaterialDef, NodeExtras, SceneDocument, SceneExtras, SceneNode, Shape, Track, Vec3 } from '../protocol/types.ts';
import { checkReferences, extrasIssues } from '../protocol/validate.ts';
import type { Issue, SceneStats } from '../protocol/validate.ts';

export interface GlbScene {
  ok: boolean;
  errors: Issue[];
  warnings: Issue[];
  /** Whether the file carried this app's extras. */
  authored: boolean;
  doc?: SceneDocument;
  assets: SceneAssets;
  stats?: SceneStats;
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const deg = THREE.MathUtils.radToDeg;
const tidy = (value: number) => {
  const rounded = Math.round(value * 1e4) / 1e4;
  return Object.is(rounded, -0) ? 0 : rounded;
};
const _euler = new THREE.Euler();

function transformOf(object: THREE.Object3D): Pick<SceneNode, 'position' | 'rotation' | 'scale'> {
  const out: Pick<SceneNode, 'position' | 'rotation' | 'scale'> = {};
  const position: Vec3 = [tidy(object.position.x), tidy(object.position.y), tidy(object.position.z)];
  if (position.some((value) => value !== 0)) out.position = position;
  _euler.setFromQuaternion(object.quaternion, 'XYZ');
  const rotation: Vec3 = [tidy(deg(_euler.x)), tidy(deg(_euler.y)), tidy(deg(_euler.z))];
  if (rotation.some((value) => value !== 0)) out.rotation = rotation;
  const scale: Vec3 = [tidy(object.scale.x), tidy(object.scale.y), tidy(object.scale.z)];
  if (scale.some((value) => value !== 1)) out.scale = scale[0] === scale[1] && scale[1] === scale[2] ? scale[0] : scale;
  return out;
}

const _size = new THREE.Vector3();

/** Whether the geometry a file holds is still the basic shape its extras say it is (nobody reshaped it in another tool). */
function stillShape(geometry: THREE.BufferGeometry, shape: Shape): boolean {
  const built = geometryFor(shape);
  if (!built.boundingBox) built.computeBoundingBox();
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const a = built.boundingBox;
  const b = geometry.boundingBox;
  if (!a || !b || geometry.attributes.position?.count !== built.attributes.position?.count) return false;
  return a.min.distanceTo(b.min) + a.max.distanceTo(b.max) < 1e-3 * Math.max(1, a.getSize(_size).length());
}

/** A plain material (colour and surface, no pictures) as a scene writes it; null for anything richer. */
function plainMaterial(material: THREE.Material): MaterialDef | null {
  const look = material as THREE.MeshStandardMaterial;
  if (!look.isMeshStandardMaterial || look.map || look.normalMap || look.roughnessMap || look.metalnessMap || look.emissiveMap || look.aoMap || look.alphaMap || look.vertexColors) return null;
  if (look.emissive.getHex() !== 0) return null;
  const def: MaterialDef = {};
  const color = `#${look.color.getHexString()}`;
  if (color !== DEFAULTS.material.color) def.color = color;
  if (tidy(look.roughness) !== DEFAULTS.material.roughness) def.roughness = tidy(look.roughness);
  if (tidy(look.metalness) !== DEFAULTS.material.metalness) def.metalness = tidy(look.metalness);
  if (tidy(look.opacity) !== DEFAULTS.material.opacity) def.opacity = tidy(look.opacity);
  return def;
}

/**
 * The characters in a file: each skinned mesh with every bone it is bound to, under their nearest
 * common ancestor. Bones and body lying side by side at the top of the file are first gathered under
 * a node of their own.
 */
function findRigs(root: THREE.Object3D): Set<THREE.Object3D> {
  const lineage = (object: THREE.Object3D): THREE.Object3D[] => {
    const list: THREE.Object3D[] = [];
    for (let item: THREE.Object3D | null = object; item; item = item.parent) list.push(item);
    return list;
  };
  const skinned: THREE.SkinnedMesh[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.SkinnedMesh;
    if (mesh.isSkinnedMesh && mesh.skeleton && mesh.skeleton.bones.length > 0) skinned.push(mesh);
  });
  const rigs = new Set<THREE.Object3D>();
  for (const mesh of skinned) {
    let common = lineage(mesh);
    for (const bone of mesh.skeleton.bones) {
      const above = new Set(lineage(bone));
      common = common.filter((item) => above.has(item));
    }
    let rig = common[0];
    if (!rig) continue;
    if (rig === root) {
      const holder = new THREE.Group();
      holder.name = mesh.name || 'character';
      const tops = new Set([mesh, ...mesh.skeleton.bones].map((item) => lineage(item).find((above) => above.parent === root) ?? item));
      root.add(holder);
      for (const top of tops) holder.add(top);
      rig = holder;
    }
    rigs.add(rig);
  }
  // A rig inside another is part of it.
  for (const rig of [...rigs]) {
    for (let item = rig.parent; item; item = item.parent) {
      if (rigs.has(item)) {
        rigs.delete(rig);
        break;
      }
    }
  }
  return rigs;
}

/** The same track, addressed to a node by another name. */
function readdress(track: THREE.KeyframeTrack, nodeName: string): THREE.KeyframeTrack {
  const binding = THREE.PropertyBinding.parseTrackName(track.name);
  const object = binding.objectName ? `.${binding.objectName}${binding.objectIndex !== undefined ? `[${binding.objectIndex}]` : ''}` : '';
  const copy = track.clone();
  copy.name = `${nodeName}${object}.${binding.propertyName}${binding.propertyIndex !== undefined ? `[${binding.propertyIndex}]` : ''}`;
  return copy;
}

/**
 * Gives every node of a rig a name of its own and addresses the clips' tracks by those names, so the
 * clips find their bones in every copy of the rig (copies get new uuids, never new names).
 */
function settleRig(template: THREE.Object3D, clips: THREE.AnimationClip[]): THREE.AnimationClip[] {
  // Each track's node, found while the names are still the file's.
  const found = clips.map((clip) =>
    clip.tracks.map((track) => THREE.PropertyBinding.findNode(template, THREE.PropertyBinding.parseTrackName(track.name).nodeName) as THREE.Object3D | null),
  );
  const count = new Map<string, number>();
  template.traverse((item) => count.set(item.name, (count.get(item.name) ?? 0) + 1));
  let serial = 0;
  template.traverse((item) => {
    if (item.name !== '' && count.get(item.name) === 1) return;
    let name: string;
    do {
      serial += 1;
      name = `${item.name || 'part'}-${serial}`;
    } while (count.has(name));
    count.set(name, 1);
    item.name = name;
  });
  const names = new Set<string>();
  return clips.map((clip, at) => {
    let name = clip.name || 'clip';
    for (let copy = 2; names.has(name); copy += 1) name = `${clip.name || 'clip'}-${copy}`;
    names.add(name);
    const tracks = clip.tracks.flatMap((track, index) => {
      const node = found[at][index];
      return node ? [readdress(track, node.name)] : [];
    });
    return new THREE.AnimationClip(name, clip.duration, tracks);
  });
}

/** Where the page finds the Draco decoder; vite.config.ts serves it from three's own copy. */
const dracoPath = () => stageAsset('/draco/');
let draco: DRACOLoader | null = null;

/** A glTF loader that also opens compressed files: meshopt everywhere, Draco where web workers exist (the page). */
async function gltfLoader(): Promise<GLTFLoader> {
  const [{ GLTFLoader: Loader }, { MeshoptDecoder }] = await Promise.all([
    import('three/examples/jsm/loaders/GLTFLoader.js'),
    import('three/examples/jsm/libs/meshopt_decoder.module.js'),
  ]);
  const loader = new Loader().setMeshoptDecoder(MeshoptDecoder);
  if (typeof window !== 'undefined' && typeof Worker !== 'undefined') {
    const { DRACOLoader: Decoder } = await import('three/examples/jsm/loaders/DRACOLoader.js');
    draco ??= new Decoder().setDecoderPath(dracoPath());
    loader.setDRACOLoader(draco);
  }
  return loader;
}

/** Turns glTF animation clips into keyed tracks. `targets` maps a node's glTF name or uuid to its id here. */
function tracksFromClips(clips: THREE.AnimationClip[], targets: Map<string, string>, warnings: Issue[]): Track[] {
  const tracks: Track[] = [];
  for (const clip of clips) {
    for (const source of clip.tracks) {
      const dot = source.name.lastIndexOf('.');
      const property = source.name.slice(dot + 1);
      const target = targets.get(source.name.slice(0, dot));
      if (!target || (property !== 'position' && property !== 'quaternion' && property !== 'scale')) {
        if (property === 'morphTargetInfluences') warnings.push({ path: `animations.${clip.name}`, message: '变形动画不支持，已忽略' });
        continue;
      }
      const size = property === 'quaternion' ? 4 : 3;
      // Cubic-spline samplers store (in-tangent, value, out-tangent) per key: keep the values and join them with straight lines.
      const spline = source.values.length === source.times.length * size * 3;
      const stride = spline ? size * 3 : size;
      const offset = spline ? size : 0;
      const times: number[] = [];
      const values: number[][] = [];
      for (let key = 0; key < source.times.length; key += 1) {
        const time = tidy(Math.max(0, source.times[key]));
        if (times.length > 0 && time <= times[times.length - 1]) continue;
        times.push(time);
        values.push(Array.from(source.values.slice(key * stride + offset, key * stride + offset + size), (value) => Math.round(value * 1e6) / 1e6));
      }
      if (times.length === 0) continue;
      const track: KeyframeTrack = { kind: 'keyframes', target, property, times, values };
      if (source.getInterpolation() === THREE.InterpolateDiscrete) track.ease = 'step';
      tracks.push(track);
    }
  }
  return tracks;
}

/** Reads a binary glTF file. Never throws: problems come back in `errors`. */
export async function readGlb(data: ArrayBuffer, options: { title?: string } = {}): Promise<GlbScene> {
  const assets = emptyAssets();
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const fail = (path: string, message: string): GlbScene => ({ ok: false, errors: [...errors, { path, message }], warnings, authored: false, assets });

  let gltf: { scene?: THREE.Group; scenes: THREE.Group[]; animations: THREE.AnimationClip[] };
  try {
    gltf = await (await gltfLoader()).parseAsync(data, '');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (/DRACOLoader/.test(reason)) return fail('(文件)', '文件里的网格用了 Draco 压缩：请在浏览器里打开；命令行工具不解 Draco');
    return fail('(文件)', `不是能读的 GLB/glTF 文件：${reason}`);
  }
  const root = gltf.scene ?? gltf.scenes[0];
  if (!root) return fail('scenes', '文件里没有场景');
  if (gltf.scenes.length > 1) warnings.push({ path: 'scenes', message: `文件里有 ${gltf.scenes.length} 个场景，只读取默认的那个` });

  const rawExtras: unknown = root.userData?.[GLB_EXTRAS_KEY];
  const authored = rawExtras !== undefined;
  if (authored) errors.push(...extrasIssues('scene', rawExtras, `场景 extras.${GLB_EXTRAS_KEY}`));
  if (errors.length > 0) return { ok: false, errors, warnings, authored, assets };
  const extras = (rawExtras ?? null) as SceneExtras | null;

  const usedIds = new Set<string>();
  const targets = new Map<string, string>();
  const geometryKeys = new Map<THREE.BufferGeometry, string>();
  const materialKeys = new Map<THREE.Material, string>();
  let firstCamera: { id: string; aspect: number } | null = null;
  const rigs = findRigs(root);
  /** Characters whose body is kept as the file has it. `listed`: the clips this app wrote for it, when it wrote the file. */
  const rigged: { object: THREE.Object3D; node: CharacterNode; listed?: string[] }[] = [];

  const takeId = (wanted: string | undefined, hint: string): string => {
    if (wanted !== undefined) {
      if (usedIds.has(wanted)) errors.push({ path: `节点 "${hint}"`, message: `id "${wanted}" 重复` });
      usedIds.add(wanted);
      return wanted;
    }
    const cleaned = hint.replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 48);
    const base = ID_PATTERN.test(cleaned) ? cleaned : 'node';
    let id = base;
    for (let count = 2; usedIds.has(id); count += 1) id = `${base}-${count}`;
    usedIds.add(id);
    return id;
  };
  const keep = <T extends THREE.BufferGeometry | THREE.Material>(item: T, keys: Map<T, string>, store: Map<string, T>, kind: 'g' | 'm'): string => {
    let key = keys.get(item);
    if (!key) {
      key = assetKey(kind);
      keys.set(item, key);
      store.set(key, item);
    }
    return key;
  };
  const isLightTarget = (parent: THREE.Object3D, child: THREE.Object3D): boolean => {
    const light = parent as THREE.DirectionalLight;
    if (!light.isLight) return false;
    if (light.target === child) return true;
    // Other exporters write the target out as a bare node one unit down -Z.
    return child.children.length === 0 && child.type === 'Object3D' && child.position.distanceToSquared(new THREE.Vector3(0, 0, -1)) < 1e-8;
  };

  const convert = (object: THREE.Object3D): SceneNode | null => {
    const label = object.name || object.type;
    const rawNode: unknown = object.userData?.[GLB_EXTRAS_KEY];
    if (rawNode !== undefined) errors.push(...extrasIssues('node', rawNode, `节点 "${label}" extras.${GLB_EXTRAS_KEY}`));
    const ex = (rawNode !== null && typeof rawNode === 'object' ? rawNode : {}) as NodeExtras;
    if (ex.helper) return null;

    const id = takeId(typeof ex.id === 'string' ? ex.id : undefined, label);
    targets.set(object.uuid, id);
    if (object.name) targets.set(object.name, id);
    // The loader keeps the name as the file wrote it under `userData.name`; `object.name` is a tidied copy.
    const written: unknown = object.userData?.name;
    const name = ex.name ?? (typeof written === 'string' && written !== '' ? written : object.name || undefined);
    const common = {
      id,
      ...(name !== undefined && name !== id ? { name } : {}),
      ...transformOf(object),
      ...(ex.hidden ? { visible: false } : {}),
      ...(ex.note !== undefined ? { note: ex.note } : {}),
    };
    const aim = ex.aim !== undefined ? { aim: ex.aim } : {};
    const kids = object.children.filter((child) => !isLightTarget(object, child));
    // Everything else in the node's extras is the generator's own data: carried along as it is.
    const { [GLB_EXTRAS_KEY]: _own, name: _written, ...foreign } = (object.userData ?? {}) as Record<string, unknown>;
    if (Object.keys(foreign).length > 0) Object.assign(common, { extras: foreign });

    // A character is one node: what lies below it (bones, body parts) is not listed.
    if (ex.character || rigs.has(object)) {
      const motion = ex.character?.motion ? { motion: ex.character.motion } : {};
      if (ex.character?.figure) return { type: 'character', ...common, ...aim, figure: ex.character.figure, ...motion };
      const node: CharacterNode = { type: 'character', ...common, ...aim, rig: assetKey('r'), ...motion };
      rigged.push({ object, node, ...(ex.character ? { listed: ex.character.clips ?? [] } : {}) });
      return node;
    }

    if (ex.kind === 'path') {
      const waypoints = kids
        .map((child) => ({ child, index: (child.userData?.[GLB_EXTRAS_KEY] as NodeExtras | undefined)?.waypoint }))
        .filter((item): item is { child: THREE.Object3D; index: number } => typeof item.index === 'number')
        .sort((a, b) => a.index - b.index);
      if (waypoints.length < 2) {
        errors.push({ path: `节点 "${label}"`, message: '路径至少要有两个带 waypoint 标记的子节点' });
        return null;
      }
      const points = waypoints.map(({ child }): Vec3 => [tidy(child.position.x), tidy(child.position.y), tidy(child.position.z)]);
      return {
        type: 'path',
        ...common,
        points,
        ...(ex.closed ? { closed: true } : {}),
        ...(ex.smooth === false ? { smooth: false } : {}),
        ...(ex.curve !== undefined ? { curve: ex.curve } : {}),
        ...(ex.tension !== undefined ? { tension: ex.tension } : {}),
        ...(ex.preset !== undefined ? { preset: ex.preset } : {}),
        ...(ex.anchor !== undefined ? { anchor: ex.anchor } : {}),
      };
    }

    let leaf: SceneNode | null = null;
    const mesh = object as THREE.Mesh;
    const camera = object as THREE.PerspectiveCamera;
    const flat = object as THREE.OrthographicCamera;
    const light = object as THREE.Light & { isDirectionalLight?: boolean; isPointLight?: boolean; isSpotLight?: boolean; distance: number; angle: number; penumbra: number };
    if (mesh.isMesh) {
      if (!mesh.geometry.attributes.normal) mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const look = ex.shape && !Array.isArray(mesh.material) && stillShape(mesh.geometry, ex.shape) ? plainMaterial(material) : null;
      const water = typeof ex.water === 'boolean' ? { water: ex.water } : {};
      if (ex.shape && look) {
        // Still the basic shape it was written as: it comes back as that shape, not as a lump of geometry.
        leaf = { type: 'mesh', ...common, ...aim, shape: ex.shape, ...(Object.keys(look).length > 0 ? { material: look } : {}), ...water };
      } else {
        const primitive = ex.primitive ?? ex.shape?.kind;
        leaf = {
          type: 'mesh',
          ...common,
          ...aim,
          geometry: keep(mesh.geometry, geometryKeys, assets.geometries, 'g'),
          material: { ref: keep(material, materialKeys, assets.materials, 'm') },
          ...(primitive !== undefined ? { primitive } : {}),
          ...water,
        };
      }
    } else if (camera.isPerspectiveCamera) {
      firstCamera ??= { id, aspect: camera.aspect };
      leaf = {
        type: 'camera',
        ...common,
        ...aim,
        camera: { fov: tidy(camera.fov), ...(ex.aspect !== undefined ? { aspect: ex.aspect } : {}), near: camera.near, far: camera.far },
        ...(ex.focus !== undefined ? { focus: ex.focus } : {}),
      };
    } else if (flat.isOrthographicCamera) {
      const height = (flat.top - flat.bottom) / (flat.zoom || 1);
      if (height > 0) firstCamera ??= { id, aspect: (flat.right - flat.left) / (flat.top - flat.bottom) };
      // Our own files say the height outright; for others it is what the loader made of the file.
      leaf = {
        type: 'camera',
        ...common,
        ...aim,
        camera: { ortho: ex.ortho ?? tidy(height > 0 ? height : 10), ...(ex.aspect !== undefined ? { aspect: ex.aspect } : {}), near: flat.near, far: flat.far },
        ...(ex.focus !== undefined ? { focus: ex.focus } : {}),
      };
    } else if (light.isDirectionalLight || light.isPointLight || light.isSpotLight) {
      const def: LightDef = { kind: light.isDirectionalLight ? 'directional' : light.isSpotLight ? 'spot' : 'point', color: `#${light.color.getHexString()}`, intensity: tidy(light.intensity) };
      if (!light.isDirectionalLight) def.distance = tidy(light.distance);
      if (light.isSpotLight) {
        def.angle = tidy(Math.min(89, deg(light.angle)));
        def.penumbra = tidy(light.penumbra);
      }
      if (typeof ex.castShadow === 'boolean') def.castShadow = ex.castShadow;
      leaf = { type: 'light', ...common, ...aim, light: def };
    }

    const children = kids.map(convert).filter((child): child is SceneNode => child !== null);
    if (leaf) {
      if (children.length === 0) return leaf;
      // A mesh, camera or light with children of its own: a group takes its place and it becomes the first child.
      const { position: _position, rotation: _rotation, scale: _scale, extras: _extras, ...inner } = leaf;
      return { type: 'group', ...common, ...aim, children: [{ ...inner, id: takeId(undefined, `${id}.self`) } as SceneNode, ...children] };
    }
    if (children.length === 0 && (ex.kind === 'marker' || !authored)) return { type: 'marker', ...common, ...aim };
    return { type: 'group', ...common, ...aim, ...(ex.unit ? { unit: true } : {}), ...(ex.asset !== undefined ? { asset: ex.asset } : {}), children };
  };

  const nodes = root.children.map(convert).filter((node): node is SceneNode => node !== null);
  if (errors.length > 0) return { ok: false, errors, warnings, authored, assets };

  // Animation that moves a character's bones belongs to that character, as its clips. This app's own
  // files carry those clips as animations of their own (`<id>/<clip>`); the rest is for other programs.
  const owners = new Map<THREE.Object3D, (typeof rigged)[number]>(rigged.map((entry) => [entry.object, entry]));
  const library = new Map<string, THREE.AnimationClip>();
  for (const entry of rigged) for (const name of entry.listed ?? []) library.set(`${entry.node.id}/${name}`, new THREE.AnimationClip(name, 0, []));
  const found = new Map<(typeof rigged)[number], Map<string, THREE.KeyframeTrack[]>>();
  const loose: THREE.AnimationClip[] = [];
  const ownerOf = (object: THREE.Object3D | null) => {
    for (let item = object; item; item = item.parent) if (owners.has(item)) return owners.get(item);
    return undefined;
  };
  for (const clip of gltf.animations) {
    if (library.has(clip.name)) {
      library.set(clip.name, clip);
      continue;
    }
    const others: THREE.KeyframeTrack[] = [];
    for (const track of clip.tracks) {
      const node = THREE.PropertyBinding.findNode(root, THREE.PropertyBinding.parseTrackName(track.name).nodeName) as THREE.Object3D | null;
      const owner = ownerOf(node);
      if (!owner) others.push(track);
      else if (!owner.listed) {
        const clips = found.get(owner) ?? new Map<string, THREE.KeyframeTrack[]>();
        clips.set(clip.name, [...(clips.get(clip.name) ?? []), track]);
        found.set(owner, clips);
      }
    }
    if (others.length > 0) loose.push(new THREE.AnimationClip(clip.name, clip.duration, others));
  }
  for (const entry of rigged) {
    const clips = entry.listed
      ? entry.listed.flatMap((name) => {
          const clip = library.get(`${entry.node.id}/${name}`);
          return clip && clip.tracks.length > 0 ? [new THREE.AnimationClip(name, clip.duration, clip.tracks)] : [];
        })
      : [...(found.get(entry) ?? [])].map(([name, list]) => new THREE.AnimationClip(name, -1, list));
    const settled = settleRig(entry.object, clips);
    assets.rigs.set(entry.node.rig as string, { root: entry.object, clips: settled });
    if (settled.length > 0) entry.node.clips = settled.map((clip) => clip.name);
    // A character from another program starts out doing something: standing about if it can, else its first clip.
    if (!entry.listed && !entry.node.motion && settled.length > 0) {
      entry.node.motion = { clip: (settled.find((clip) => /idle|stand|breath|wait/i.test(clip.name)) ?? settled[0]).name };
    }
    if (entry.listed && entry.node.motion && !settled.some((clip) => clip.name === entry.node.motion?.clip)) {
      warnings.push({ path: `节点 "${entry.node.id}"`, message: `文件里找不到它在做的片段 "${entry.node.motion.clip}"，改为静止` });
      delete entry.node.motion;
    }
  }

  const tracks = extras?.tracks ?? tracksFromClips(loose, targets, warnings);
  const longest = gltf.animations.reduce((max, clip) => Math.max(max, clip.duration), 0);
  const camera = firstCamera as { id: string; aspect: number } | null;
  const duration = extras?.timeline?.duration ?? (longest > 0 ? Math.max(0.1, tidy(longest)) : DEFAULTS.duration);
  // A file that names its own scene keeps that name; otherwise the caller's suggestion (the file name) is used.
  const title = extras?.meta?.title ?? (root.name || options.title);
  const doc: SceneDocument = {
    format: SCENE_FORMAT,
    version: SCENE_VERSION,
    ...(extras?.meta || title ? { meta: { ...extras?.meta, ...(title ? { title } : {}) } } : {}),
    settings: extras?.settings ?? (camera ? { aspect: nearestAspect(camera.aspect) } : {}),
    nodes,
    ...(tracks.length > 0 ? { animation: { tracks } } : {}),
    timeline: extras?.timeline ?? { duration, fps: DEFAULTS.fps, shots: camera ? [{ camera: camera.id, start: 0, end: duration }] : [] },
  };
  const { [GLB_EXTRAS_KEY]: _ownScene, ...foreignScene } = (root.userData ?? {}) as Record<string, unknown>;
  if (Object.keys(foreignScene).length > 0) doc.extras = foreignScene;
  const checked = checkReferences(doc);
  warnings.push(...checked.warnings);
  if (checked.errors.length > 0) return { ok: false, errors: checked.errors, warnings, authored, assets };
  return { ok: true, errors, warnings, authored, doc, assets, stats: checked.stats };
}

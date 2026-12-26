/**
 * What changed between two versions of a scene, as operations.
 *
 * The use: an agent delivers a scene and a person edits it; the difference is what the person
 * did. It can be told to the agent, or made again on top of a newer delivery (`rebaseScene`).
 *
 * Nothing is taken on trust: the operations are applied to a copy of the first scene as they are
 * found, and at the end that copy is compared with the second scene. Whatever still differs is
 * returned as a leftover, with the place it sits at.
 */
import { FIGURE_DEFAULTS, tidyFigure, tidyMotion } from './figures.ts';
import { applyOperations } from './ops.ts';
import type { ImportedScene, Operation } from './ops.ts';
import { DEFAULTS, defaultCamera, sceneAspect } from './types.ts';
import type { CameraDef, FollowTrack, KeyframeTrack, LightDef, MaterialDef, MeshNode, SceneDocument, SceneNode } from './types.ts';
import { describeIssues } from './validate.ts';
import type { Issue } from './validate.ts';

/** One edit that stands on its own: it applies as a whole or not at all, whatever becomes of the others. */
export interface SceneChange {
  /** What it is about, for messages: a node, an animation, the timeline. */
  about: string;
  operations: Operation[];
}

export interface SceneDiff {
  changes: SceneChange[];
  /** The operations of every change, in order. */
  operations: Operation[];
  /** What operations could not express: applying `operations` to the first scene leaves these apart from the second. */
  leftovers: Issue[];
}

export interface DiffOptions {
  /** The contents of the GLB a group says it was brought in from (`asset`), when the caller has read it. Without it such a group cannot be expressed. */
  imported?: (url: string) => ImportedScene | undefined;
}

type Plain = Record<string, unknown>;

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, sorted((value as Plain)[key])]),
        )
      : value;
/** A value as text, the same text however its keys were ordered. */
const text = (value: unknown): string | undefined => JSON.stringify(sorted(value));
const same = (a: unknown, b: unknown): boolean => text(a) === text(b);

type Palette = Record<string, MaterialDef>;

/** How a mesh looks, whether it names a material of the scene or carries its own. */
function lookOf(material: string | MaterialDef | undefined, palette: Palette): Required<MaterialDef> {
  const def = (typeof material === 'string' ? palette[material] : material) ?? {};
  return {
    color: (def.color ?? DEFAULTS.material.color).toLowerCase(),
    roughness: def.roughness ?? DEFAULTS.material.roughness,
    metalness: def.metalness ?? DEFAULTS.material.metalness,
    opacity: def.opacity ?? DEFAULTS.material.opacity,
  };
}

/** A light with every setting its kind has, defaults filled in. */
function lightOf(light: LightDef): LightDef {
  return {
    kind: light.kind,
    color: (light.color ?? DEFAULTS.light.color).toLowerCase(),
    intensity: light.intensity ?? DEFAULTS.light.intensity,
    castShadow: light.castShadow === true,
    ...(light.kind !== 'directional' ? { distance: light.distance ?? DEFAULTS.light.distance } : {}),
    ...(light.kind === 'spot' ? { angle: light.angle ?? DEFAULTS.light.angle, penumbra: light.penumbra ?? DEFAULTS.light.penumbra } : {}),
  };
}

/** A lens with defaults filled in. A flat view has no field of view to speak of. */
function lensOf(camera: CameraDef | undefined): CameraDef {
  return {
    ...(camera?.ortho !== undefined ? { ortho: camera.ortho } : { fov: camera?.fov ?? DEFAULTS.camera.fov }),
    ...(camera?.aspect !== undefined ? { aspect: camera.aspect } : {}),
    near: camera?.near ?? DEFAULTS.camera.near,
    far: camera?.far ?? DEFAULTS.camera.far,
  };
}

/** A node's own facts (not its children), written one way whichever way a file wrote them. */
function facts(node: SceneNode, palette: Palette): Plain {
  const { children: _children, ...rest } = node as SceneNode & { children?: unknown };
  const out: Plain = { ...rest };
  const still = (value: unknown) => Array.isArray(value) && value.every((item) => item === 0);
  if (out.name === node.id) delete out.name;
  if (out.visible !== false) delete out.visible;
  if (still(out.position)) delete out.position;
  // A turn of nothing still matters next to a lookAt: it switches the lookAt off.
  if (still(out.rotation) && out.lookAt === undefined) delete out.rotation;
  const scale = out.scale;
  if (Array.isArray(scale) && scale[0] === scale[1] && scale[1] === scale[2]) out.scale = scale[0];
  if (out.scale === 1) delete out.scale;
  if (node.type === 'path') {
    if (out.closed !== true) delete out.closed;
    if (out.smooth !== false) delete out.smooth;
  }
  if (node.type === 'group' && out.unit !== true) delete out.unit;
  if (node.type === 'light') out.light = lightOf(node.light);
  if (node.type === 'camera') out.camera = lensOf(node.camera);
  if (node.type === 'character') {
    // A kept rig is named by a key that means something in one session only.
    delete out.rig;
    if (node.figure) out.figure = { ...FIGURE_DEFAULTS, ...tidyFigure(node.figure) };
    if (node.motion) out.motion = { start: 0, speed: 1, loop: true, ...tidyMotion(node.motion) };
  }
  if (node.type === 'mesh') {
    // Stored geometry and materials are named by keys that mean something in one session only.
    delete out.geometry;
    const material = node.material;
    if (material !== undefined && typeof material === 'object' && 'ref' in material) {
      // Kept as the file had it: only what was changed on top can be told.
      const { ref: _ref, ...changed } = material;
      if (Object.keys(changed).length > 0) out.material = changed;
      else delete out.material;
    } else {
      // A material of the scene's own or one written out: the look is what counts, not the way it is written.
      out.material = lookOf(material, palette);
    }
  }
  return out;
}

/** What a scene says besides its nodes and its animation, with every default spelled out. */
function head(doc: SceneDocument): Plain {
  return {
    title: doc.meta?.title,
    description: doc.meta?.description,
    generator: doc.meta?.generator,
    aspect: sceneAspect(doc),
    background: (doc.settings?.background ?? DEFAULTS.background).toLowerCase(),
    ambient: doc.settings?.ambient ?? DEFAULTS.ambient,
    view: doc.settings?.view,
    activeCamera: doc.settings?.activeCamera ?? defaultCamera(doc),
    duration: doc.timeline?.duration ?? DEFAULTS.duration,
    fps: doc.timeline?.fps ?? DEFAULTS.fps,
    shots: doc.timeline?.shots ?? [],
    extras: doc.extras ?? {},
  };
}

const HEAD_NAMES: Record<string, string> = {
  title: '标题',
  description: '说明',
  generator: '生成方',
  aspect: '画幅',
  background: '背景',
  ambient: '柔光',
  view: '起始视角',
  activeCamera: '画中画相机',
  duration: '时长',
  fps: '帧率',
  shots: '镜头',
  extras: '附加数据',
};

interface Place {
  node: SceneNode;
  parent: string | undefined;
  /** The sibling right before it. */
  previous: string | undefined;
}

/** Every node by id, in tree order, with where it sits. */
function places(doc: SceneDocument): Map<string, Place> {
  const map = new Map<string, Place>();
  const visit = (nodes: SceneNode[], parent: string | undefined) =>
    nodes.forEach((node, at) => {
      map.set(node.id, { node, parent, previous: at > 0 ? nodes[at - 1].id : undefined });
      if (node.type === 'group') visit(node.children, node.id);
    });
  visit(doc.nodes, undefined);
  return map;
}

/** Whether a node and all it contains can be written out in full: no geometry that only exists in a file. */
function describable(node: SceneNode): boolean {
  if (node.type === 'mesh') return node.shape !== undefined && node.geometry === undefined && !(node.material !== null && typeof node.material === 'object' && 'ref' in node.material);
  if (node.type === 'character') return node.figure !== undefined && node.rig === undefined;
  return node.type !== 'group' || node.children.every(describable);
}

/** A light as a scene description writes it: nothing that only repeats a default. */
function plainLight(light: LightDef): LightDef {
  const full = lightOf(light);
  const out: LightDef = { kind: light.kind };
  if (full.color !== DEFAULTS.light.color) out.color = full.color;
  if (full.intensity !== DEFAULTS.light.intensity) out.intensity = full.intensity;
  if (full.distance !== undefined && full.distance !== DEFAULTS.light.distance) out.distance = full.distance;
  if (full.angle !== undefined && full.angle !== DEFAULTS.light.angle) out.angle = full.angle;
  if (full.penumbra !== undefined && full.penumbra !== DEFAULTS.light.penumbra) out.penumbra = full.penumbra;
  if (full.castShadow) out.castShadow = true;
  return out;
}

/** A lens as a scene description writes it: nothing that only repeats a default. */
function plainLens(camera: CameraDef): CameraDef {
  const out: CameraDef = {};
  if (camera.fov !== undefined && camera.fov !== DEFAULTS.camera.fov) out.fov = camera.fov;
  if (camera.ortho !== undefined) out.ortho = camera.ortho;
  if (camera.aspect !== undefined) out.aspect = camera.aspect;
  if (camera.near !== undefined && camera.near !== DEFAULTS.camera.near) out.near = camera.near;
  if (camera.far !== undefined && camera.far !== DEFAULTS.camera.far) out.far = camera.far;
  return out;
}

/**
 * A copy of a node as a scene description writes it, with nothing left that leans on the scene it came from.
 * Defaults are left out, so the same node is told the same way whether it was just made on stage or read back from a GLB.
 */
function described(node: SceneNode, palette: Palette): SceneNode {
  const copy = structuredClone(node);
  const tidy = (item: SceneNode) => {
    if (item.type === 'mesh') {
      delete item.primitive;
      // A material named in one scene may not exist in another: written out instead.
      if (typeof item.material === 'string') item.material = { ...palette[item.material] };
    }
    if (item.type === 'light') item.light = plainLight(item.light);
    if (item.type === 'camera' && item.camera) {
      const lens = plainLens(item.camera);
      if (Object.keys(lens).length > 0) item.camera = lens;
      else delete item.camera;
    }
    if (item.type === 'group') item.children.forEach(tidy);
  };
  tidy(copy);
  return copy;
}

/** The key of the material a mesh keeps as its file had it, if it keeps one. */
const refOf = (mesh: MeshNode): string | undefined => (mesh.material !== undefined && typeof mesh.material === 'object' && 'ref' in mesh.material ? mesh.material.ref : undefined);

/**
 * If `copy` can be made by copying `source` (the same kinds of node in the same arrangement, built
 * of the same stored pieces), the ids of the copies by the id of what each copies. Whatever else
 * sets the two apart (a name, a place, a colour) is for later operations to say.
 * Both nodes must come from the same scene: the keys of stored pieces mean nothing across two.
 */
function copyOf(copy: SceneNode, source: SceneNode): Record<string, string> | null {
  const ids: Record<string, string> = {};
  const match = (a: SceneNode, b: SceneNode): boolean => {
    if (a.type !== b.type) return false;
    ids[a.id] = b.id;
    if (a.type === 'mesh' && b.type === 'mesh') return a.geometry === b.geometry && same(a.shape, b.shape) && refOf(a) === refOf(b);
    if (a.type === 'character' && b.type === 'character') return a.rig === b.rig && same(a.figure, b.figure);
    if (a.type === 'light' && b.type === 'light') return a.light.kind === b.light.kind;
    if (a.type === 'group' && b.type === 'group') {
      return (a.unit === true) === (b.unit === true) && a.asset === b.asset && a.children.length === b.children.length && a.children.every((child, at) => match(child, b.children[at]));
    }
    return true;
  };
  return match(source, copy) ? ids : null;
}

const turning = (property: string) => property === 'rotation' || property === 'quaternion';
/** Keyed tracks of one node that take each other's place share a slot. */
const slot = (track: KeyframeTrack) => `${track.target}\n${turning(track.property) ? 'turn' : track.property}`;

function keyed(doc: SceneDocument): Map<string, KeyframeTrack> {
  const map = new Map<string, KeyframeTrack>();
  for (const track of doc.animation?.tracks ?? []) if (track.kind === 'keyframes') map.set(slot(track), track);
  return map;
}

function following(doc: SceneDocument): Map<string, FollowTrack> {
  const map = new Map<string, FollowTrack>();
  for (const track of doc.animation?.tracks ?? []) if (track.kind === 'follow') map.set(track.target, track);
  return map;
}

/** The operations that turn one node's own facts into another's, as far as operations go. */
function nodeOperations(before: SceneNode, after: SceneNode, paletteBefore: Palette, paletteAfter: Palette): Operation[] {
  const id = after.id;
  const a = facts(before, paletteBefore);
  const b = facts(after, paletteAfter);
  const differs = (key: string) => !same(a[key], b[key]);
  const operations: Operation[] = [];

  // Turning a light or camera by hand ends its lookAt: say the turn, even when it is none.
  const lookAtEnded = a.lookAt !== undefined && b.lookAt === undefined;
  if (differs('position') || differs('rotation') || differs('scale') || lookAtEnded) {
    operations.push({
      op: 'node.move',
      id,
      ...(differs('position') ? { position: after.position ?? [0, 0, 0] } : {}),
      ...(differs('rotation') || lookAtEnded ? { rotation: after.rotation ?? [0, 0, 0] } : {}),
      ...(differs('scale') ? { scale: after.scale ?? 1 } : {}),
    });
  }
  if (differs('name')) operations.push({ op: 'node.rename', id, name: after.name ?? id });
  if (differs('visible')) operations.push({ op: 'node.visible', id, visible: after.visible !== false });

  if (before.type === 'mesh' && after.type === 'mesh') {
    const changed: MaterialDef & { water?: boolean | null } = {};
    if (differs('material')) {
      const was = (a.material ?? {}) as MaterialDef;
      const now = (b.material ?? {}) as MaterialDef;
      if (now.color !== undefined && now.color !== was.color) changed.color = now.color;
      for (const key of ['roughness', 'metalness', 'opacity'] as const) if (now[key] !== undefined && now[key] !== was[key]) changed[key] = now[key];
    }
    if (differs('water')) changed.water = after.water ?? null;
    if (Object.keys(changed).length > 0) operations.push({ op: 'mesh.paint', id, ...changed });
  }
  if (before.type === 'light' && after.type === 'light' && differs('light')) {
    const was = lightOf(before.light);
    const now = lightOf(after.light);
    const changed: Omit<LightDef, 'kind'> = {};
    for (const key of ['color', 'intensity', 'distance', 'angle', 'penumbra', 'castShadow'] as const) {
      if (now[key] !== undefined && now[key] !== was[key]) Object.assign(changed, { [key]: now[key] });
    }
    if (Object.keys(changed).length > 0) operations.push({ op: 'light.set', id, ...changed });
  }
  if (before.type === 'camera' && after.type === 'camera') {
    if (differs('camera')) {
      const was = lensOf(before.camera);
      const now = lensOf(after.camera);
      const lens: { fov?: number; near?: number; far?: number; ortho?: number | null; aspect?: number | null } = {};
      // The field of view is told even while the view is flat: it counts again once the flat view is taken away.
      const fov = (camera: CameraDef | undefined) => camera?.fov ?? DEFAULTS.camera.fov;
      if (fov(after.camera) !== fov(before.camera)) lens.fov = fov(after.camera);
      for (const key of ['near', 'far'] as const) if (now[key] !== was[key]) lens[key] = now[key];
      // The flat view and the camera's own frame can be taken away again; the rest can only be set.
      for (const key of ['ortho', 'aspect'] as const) if (now[key] !== was[key]) lens[key] = now[key] ?? null;
      if (Object.keys(lens).length > 0) operations.push({ op: 'camera.lens', id, ...lens });
    }
    if (differs('aim') || differs('focus')) {
      operations.push({ op: 'camera.rig', id, ...(differs('aim') ? { aim: after.aim ?? null } : {}), ...(differs('focus') ? { focus: after.focus ?? null } : {}) });
    }
  }
  if (before.type === 'character' && after.type === 'character') {
    if (differs('figure') && after.figure) operations.push({ op: 'character.figure', id, figure: after.figure });
    if (differs('motion')) operations.push(after.motion ? { op: 'character.motion', id, ...after.motion } : { op: 'character.motion', id, clip: null });
  }
  if (before.type === 'path' && after.type === 'path') {
    const route = {
      ...(differs('points') ? { points: after.points } : {}),
      ...(differs('closed') ? { closed: after.closed === true } : {}),
      ...(differs('smooth') ? { smooth: after.smooth !== false } : {}),
      ...(differs('curve') ? { curve: after.curve ?? null } : {}),
      ...(differs('tension') ? { tension: after.tension ?? null } : {}),
      ...(differs('preset') ? { preset: after.preset ?? null } : {}),
      ...(differs('anchor') ? { anchor: after.anchor ?? null } : {}),
    };
    if (Object.keys(route).length > 0) operations.push({ op: 'path.set', id, ...route });
  }
  return operations;
}

/** What still sets two scenes apart, place by place. */
function compare(work: SceneDocument, edited: SceneDocument, reasons: Map<string, string>): Issue[] {
  const issues: Issue[] = [];
  const was = places(work);
  const now = places(edited);
  for (const [id, place] of now) {
    const old = was.get(id);
    const label = `节点 "${id}"`;
    if (!old) {
      // One line for a whole new part, not one for each thing inside it.
      if (place.parent === undefined || was.has(place.parent)) {
        issues.push({ path: label, message: reasons.get(id) ?? '是新增的，但操作表达不了：它的几何只存在于文件里，也不是场景里另一个对象的副本' });
      }
      continue;
    }
    if (old.node.type !== place.node.type) {
      issues.push({ path: label, message: reasons.get(id) ?? `类型从 ${old.node.type} 变成了 ${place.node.type}，操作表达不了` });
      continue;
    }
    if (old.parent !== place.parent) issues.push({ path: label, message: '换了所在的分组，操作不能移动层级' });
    const a = facts(old.node, work.materials ?? {});
    const b = facts(place.node, edited.materials ?? {});
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((key) => !same(a[key], b[key]));
    if (keys.length > 0) issues.push({ path: label, message: `${keys.join('、')} 的改动操作表达不了` });
  }
  for (const [id, place] of was) {
    if (!now.has(id) && (place.parent === undefined || now.has(place.parent))) issues.push({ path: `节点 "${id}"`, message: '应该已经删除，但没能删掉' });
  }
  // Order among the nodes both scenes have, group by group.
  const order = (map: Map<string, Place>, other: Map<string, Place>) => {
    const lists = new Map<string, string[]>();
    for (const [id, place] of map) {
      if (!other.has(id)) continue;
      const key = place.parent ?? '';
      lists.set(key, [...(lists.get(key) ?? []), id]);
    }
    return lists;
  };
  const orderNow = order(now, was);
  for (const [parent, ids] of order(was, now)) {
    const wanted = orderNow.get(parent);
    if (wanted && wanted.length === ids.length && wanted.join('\n') !== ids.join('\n')) {
      issues.push({ path: parent === '' ? '最外层' : `节点 "${parent}"`, message: '里面的先后顺序不一样，操作表达不了' });
    }
  }

  const tracks = (doc: SceneDocument) => (doc.animation?.tracks ?? []).map((track) => ({ track, as: text(track) }));
  const a = tracks(work);
  const b = tracks(edited);
  const odd = [...b.filter((item) => !a.some((other) => other.as === item.as)), ...a.filter((item) => !b.some((other) => other.as === item.as))];
  const named = [...new Set(odd.map(({ track }) => `${track.target} 的${track.kind === 'follow' ? '沿路径移动' : track.property}`))];
  if (named.length > 0) issues.push({ path: '动画', message: `${named.slice(0, 8).join('、')}${named.length > 8 ? ` 等 ${named.length} 条` : ''} 的改动操作表达不了` });

  const headWas = head(work);
  const headNow = head(edited);
  for (const key of Object.keys(headNow)) {
    if (!same(headWas[key], headNow[key])) issues.push({ path: '场景', message: `${HEAD_NAMES[key] ?? key} 的改动操作表达不了` });
  }
  return issues;
}

/** The operations that turn `base` into `edited`, change by change, and what they leave out. */
export function diffScenes(base: SceneDocument, edited: SceneDocument, options: DiffOptions = {}): SceneDiff {
  let work = structuredClone(base);
  const changes: SceneChange[] = [];
  const reasons = new Map<string, string>();

  /** Makes one change on the working copy; false when it does not apply. */
  const attempt = (change: SceneChange, imported?: Map<number, ImportedScene>): boolean => {
    if (change.operations.length === 0) return true;
    const result = applyOperations(work, change.operations, imported);
    if (!result.doc) return false;
    work = result.doc;
    changes.push(change);
    return true;
  };
  /** Makes many changes that do not lean on each other: all at once when they all apply, else one by one. */
  const attemptAll = (list: SceneChange[]): void => {
    const filled = list.filter((change) => change.operations.length > 0);
    if (filled.length === 0) return;
    const together = applyOperations(
      work,
      filled.flatMap((change) => change.operations),
    );
    if (together.doc) {
      work = together.doc;
      changes.push(...filled);
    } else for (const change of filled) attempt(change);
  };

  // ---- which nodes came and went
  const now = places(edited);
  const remove = (id: string): SceneChange => ({ about: `节点 "${id}"`, operations: [{ op: 'node.remove', id }] });
  /** The working copy's nodes as they stand; read again after every change to which nodes there are. */
  let present = places(work);
  const made = (change: SceneChange, imported?: Map<number, ImportedScene>): boolean => {
    if (!attempt(change, imported)) return false;
    present = places(work);
    return true;
  };

  // An id that now names another kind of node has to be freed before it can be given again.
  for (const id of [...present.keys()]) {
    const mine = present.get(id);
    const theirs = now.get(id);
    if (mine && theirs && mine.node.type !== theirs.node.type) made(remove(id));
  }

  // What the edited scene has and the working copy lacks, a group before what is inside it. One
  // addition can bring more along (all that a group holds, all that a file holds): by the time
  // those are reached they are there. What was put inside afterwards is not, and gets its turn.
  for (const [id, place] of now) {
    if (present.has(id) || (place.parent !== undefined && !present.has(place.parent))) continue;
    const node = place.node;
    const about = `节点 "${id}"`;
    // Right after the nearest sibling before it that is there to come after.
    let after = place.previous;
    while (after !== undefined && !(present.has(after) && present.get(after)?.parent === place.parent)) after = now.get(after)?.previous;
    const where = { ...(place.parent !== undefined ? { parent: place.parent } : {}), ...(after !== undefined ? { after } : {}) };
    if (describable(node)) {
      made({ about, operations: [{ op: 'node.add', node: described(node, edited.materials ?? {}), ...where }] });
      continue;
    }
    // Made of geometry that only a file holds. It may be a copy of something still in the scene:
    // of several look-alikes, the one whose id it carries on ("tree-copy" after "tree") is the likeliest original.
    let copy: Operation | undefined;
    let likeness = -1;
    for (const [sourceId, source] of now) {
      const original = present.get(sourceId)?.node;
      if (sourceId === id || !original || source.node.type !== node.type) continue;
      const score = id.startsWith(sourceId) ? sourceId.length : 0;
      if (score <= likeness) continue;
      const ids = copyOf(node, source.node);
      if (!ids) continue;
      likeness = score;
      copy = { op: 'node.copy', source: sourceId, ids, name: node.name ?? id, ...where };
      // The copy starts out as the original stands in the working copy: only what differs from that needs saying.
      if (!same(node.position, original.position)) copy.position = node.position ?? [0, 0, 0];
      if (!same(node.rotation, original.rotation)) copy.rotation = node.rotation ?? [0, 0, 0];
      if (!same(node.scale, original.scale)) copy.scale = node.scale ?? 1;
    }
    // Or it was brought in from a file. A group named after another one is taken for its copy all the same.
    if (node.type === 'group' && node.asset !== undefined && likeness <= 0) {
      const contents = options.imported?.(node.asset);
      if (contents) {
        const operation: Operation = { op: 'node.add.glb', url: node.asset, id, name: node.name ?? id, ...where };
        if (node.position) operation.position = node.position;
        if (node.rotation) operation.rotation = node.rotation;
        if (node.scale !== undefined) operation.scale = node.scale;
        if (made({ about, operations: [operation] }, new Map([[0, contents]]))) continue;
      } else {
        reasons.set(id, `是从 ${node.asset} 导入的，但没有读到这个文件，操作表达不了`);
      }
    }
    if (copy && made({ about, operations: [copy] })) continue;
    if (node.type === 'group' && !reasons.has(id)) {
      // Not to be told in one go: the group itself first, then what it holds, piece by piece.
      const { children: _inside, ...shell } = node;
      made({ about, operations: [{ op: 'node.add', node: { ...shell, children: [] }, ...where }] });
    }
  }

  // What the working copy has and the edited scene lacks: what was deleted, also out of what was only just added.
  for (const [id, place] of [...present]) {
    if (!now.has(id) && (place.parent === undefined || now.has(place.parent))) made(remove(id));
  }

  // ---- what changed about the nodes that stayed
  const was = present;
  attemptAll(
    [...now].flatMap(([id, place]) => {
      const old = was.get(id);
      return old && old.node.type === place.node.type ? [{ about: `节点 "${id}"`, operations: nodeOperations(old.node, place.node, work.materials ?? {}, edited.materials ?? {}) }] : [];
    }),
  );

  // ---- animation
  const keysWas = keyed(work);
  const keysNow = keyed(edited);
  const animation: SceneChange[] = [];
  for (const [key, track] of keysNow) {
    if (same(keysWas.get(key), track)) continue;
    const { target, property, times, values, ease, repeat } = track;
    animation.push({
      about: `动画 "${target}" 的 ${property}`,
      operations: [{ op: 'node.keys', id: target, property, keys: { times, values, ...(ease !== undefined ? { ease } : {}), ...(repeat !== undefined ? { repeat } : {}) } }],
    });
  }
  for (const [key, track] of keysWas) {
    if (!keysNow.has(key)) animation.push({ about: `动画 "${track.target}" 的 ${track.property}`, operations: [{ op: 'node.keys', id: track.target, property: track.property, keys: null }] });
  }
  // How a node travels a route: set in full when it differs at all, taken away when it travels no more.
  const followWas = following(work);
  const followNow = following(edited);
  for (const [target, track] of followNow) {
    if (same(followWas.get(target), track)) continue;
    const { kind: _kind, target: _target, ...route } = track;
    animation.push({ about: `动画 "${target}" 沿路径移动`, operations: [{ op: 'node.follow', id: target, ...route }] });
  }
  for (const target of followWas.keys()) {
    if (!followNow.has(target)) animation.push({ about: `动画 "${target}" 沿路径移动`, operations: [{ op: 'node.follow', id: target, path: null }] });
  }
  attemptAll(animation);

  // ---- timeline, then the stage (which camera is shown by default depends on the shots)
  const before = head(work);
  const after = head(edited);
  const differs = (key: string) => !same(before[key], after[key]);
  if (differs('duration') || differs('fps') || differs('shots')) {
    attempt({
      about: '时间轴',
      operations: [
        {
          op: 'timeline.set',
          ...(differs('duration') ? { duration: after.duration as number } : {}),
          ...(differs('fps') ? { fps: after.fps as number } : {}),
          ...(differs('shots') ? { shots: edited.timeline?.shots ?? [] } : {}),
        },
      ],
    });
  }
  const stage = {
    ...(differs('title') && typeof after.title === 'string' && after.title !== '' ? { title: after.title } : {}),
    ...(differs('aspect') ? { aspect: sceneAspect(edited) } : {}),
    ...(differs('background') ? { background: after.background as string } : {}),
    ...(differs('ambient') ? { ambient: after.ambient as number } : {}),
  };
  if (Object.keys(stage).length > 0) attempt({ about: '场景', operations: [{ op: 'stage.set', ...stage }] });
  const active = head(edited).activeCamera;
  if (typeof active === 'string' && head(work).activeCamera !== active) attempt({ about: '画中画相机', operations: [{ op: 'camera.activate', id: active }] });

  return { changes, operations: changes.flatMap((change) => change.operations), leftovers: compare(work, edited, reasons) };
}

/** The addresses of the files that newly added groups say they were brought in from: what `DiffOptions.imported` will be asked for. */
export function importedAssets(base: SceneDocument, edited: SceneDocument): string[] {
  const was = places(base);
  const urls = new Set<string>();
  for (const [id, place] of places(edited)) {
    if (!was.has(id) && place.node.type === 'group' && place.node.asset !== undefined && !describable(place.node)) urls.add(place.node.asset);
  }
  return [...urls];
}

export interface RebaseResult {
  /** The newer scene with every change that still applied. */
  doc: SceneDocument;
  kept: SceneChange[];
  /** Changes that no longer apply to the newer scene, each with why. */
  dropped: { change: SceneChange; problem: string }[];
}

/**
 * Makes changes again on another scene: the newer delivery of the scene they were made on.
 * Each change applies on its own; one that no longer fits (its node is gone, its id is taken) is
 * set aside with the reason, and the rest go on.
 */
export function rebaseScene(fresh: SceneDocument, changes: SceneChange[], imported: (url: string) => ImportedScene | undefined = () => undefined): RebaseResult {
  let doc = fresh;
  const kept: SceneChange[] = [];
  const dropped: RebaseResult['dropped'] = [];
  for (const change of changes) {
    const contents = new Map<number, ImportedScene>();
    change.operations.forEach((operation, index) => {
      const found = operation.op === 'node.add.glb' ? imported(operation.url) : undefined;
      if (found) contents.set(index, found);
    });
    const result = applyOperations(doc, change.operations, contents);
    if (result.doc) {
      doc = result.doc;
      kept.push(change);
    } else {
      dropped.push({ change, problem: describeIssues(result.errors, 3) });
    }
  }
  return { doc, kept, dropped };
}

export interface CarryResult {
  /** The newer scene with the person's edits made again on it. */
  doc: SceneDocument;
  /** Edits made again. */
  kept: SceneChange[];
  /** Edits that did not apply because the newer scene already is the way they would leave it. */
  already: SceneChange[];
  /** Edits that no longer fit the newer scene, each with why: these are lost. */
  dropped: RebaseResult['dropped'];
  /** Edits that operations could not express in the first place: these are lost too. */
  leftovers: Issue[];
}

/**
 * Carries a person's edits over to a newer delivery of the same scene.
 * `base` is the scene as it was delivered, `edited` is what the person made of it, `fresh` is the newer delivery.
 */
export function carryEdits(base: SceneDocument, edited: SceneDocument, fresh: SceneDocument, options: DiffOptions = {}): CarryResult {
  const diff = diffScenes(base, edited, options);
  const result = rebaseScene(fresh, diff.changes, options.imported);
  // Where the newer scene and the edited one still differ. An edit that did not apply and is not
  // among these was not lost: the newer scene has it already.
  const apart = diffScenes(fresh, edited, options);
  const differing = new Set([...apart.changes.map((change) => change.about), ...apart.leftovers.map((issue) => issue.path)]);
  return {
    doc: result.doc,
    kept: result.kept,
    already: result.dropped.filter(({ change }) => !differing.has(change.about)).map(({ change }) => change),
    dropped: result.dropped.filter(({ change }) => differing.has(change.about)),
    leftovers: diff.leftovers,
  };
}

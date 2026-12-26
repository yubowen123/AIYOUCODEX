/**
 * Scene → GLB. Everything glTF can say is said in plain glTF (shapes, hierarchy, cameras,
 * lights, and the whole animation baked frame by frame), so any viewer shows the same thing.
 * What only this app understands goes into `extras` under one key.
 */
import * as THREE from 'three';
import { applyAnimation, compilePlan, faceToward, releasePlan } from '../model/animate.ts';
import type { AnimationPlan, PlanNode } from '../model/animate.ts';
import { applyNodeTransform, buildCurve, clipsFor, createNodeObject } from '../model/build.ts';
import type { SceneAssets } from '../model/build.ts';
import { roundNumbers } from '../protocol/format.ts';
import { DEFAULTS, GLB_EXTRAS_KEY, SCENE_VERSION, aspectRatio } from '../protocol/types.ts';
import type { NodeExtras, SceneDocument, SceneExtras, SceneNode } from '../protocol/types.ts';

function nodeExtras(def: SceneNode): NodeExtras {
  const extras: NodeExtras = { id: def.id };
  if (def.name !== undefined) extras.name = def.name;
  if (def.note !== undefined) extras.note = def.note;
  if (def.visible === false) extras.hidden = true;
  if (def.type !== 'path' && def.aim !== undefined) extras.aim = def.aim;
  if (def.type === 'group' && def.unit) extras.unit = true;
  if (def.type === 'group' && def.asset !== undefined) extras.asset = def.asset;
  if (def.type === 'marker') extras.kind = 'marker';
  if (def.type === 'mesh') {
    // A basic shape travels with its measurements, so it stays a basic shape when read back.
    if (def.shape) extras.shape = def.shape;
    else if (def.primitive !== undefined) extras.primitive = def.primitive;
    if (def.water !== undefined) extras.water = def.water;
  }
  if (def.type === 'camera' && def.focus !== undefined) extras.focus = def.focus;
  if (def.type === 'camera' && def.camera?.ortho !== undefined) extras.ortho = def.camera.ortho;
  if (def.type === 'camera' && def.camera?.aspect !== undefined) extras.aspect = def.camera.aspect;
  if (def.type === 'light' && def.light.castShadow !== undefined) extras.castShadow = def.light.castShadow;
  if (def.type === 'path') {
    extras.kind = 'path';
    if (def.closed) extras.closed = true;
    if (def.smooth === false) extras.smooth = false;
    if (def.curve !== undefined) extras.curve = def.curve;
    if (def.tension !== undefined) extras.tension = def.tension;
    if (def.preset !== undefined) extras.preset = def.preset;
    if (def.anchor !== undefined) extras.anchor = def.anchor;
  }
  if (def.type === 'character') {
    extras.character = {
      ...(def.figure ? { figure: def.figure } : { clips: def.clips ?? [] }),
      ...(def.motion ? { motion: def.motion } : {}),
    };
  }
  return extras;
}

/** A track's address with another node in it: the same property, of `node`, named by its uuid so that look-alike names elsewhere cannot catch it. */
function retarget(track: THREE.KeyframeTrack, root: THREE.Object3D): THREE.KeyframeTrack | null {
  const binding = THREE.PropertyBinding.parseTrackName(track.name);
  const node = THREE.PropertyBinding.findNode(root, binding.nodeName);
  if (!node) return null;
  const object = binding.objectName ? `.${binding.objectName}${binding.objectIndex !== undefined ? `[${binding.objectIndex}]` : ''}` : '';
  const index = binding.propertyIndex !== undefined ? `[${binding.propertyIndex}]` : '';
  const copy = track.clone();
  copy.name = `${(node as THREE.Object3D).uuid}${object}.${binding.propertyName}${index}`;
  return copy;
}

/** Plays the plan from start to end and records every driven object's pose at each frame. */
function bake(plan: AnimationPlan, scene: THREE.Scene, duration: number, fps: number): THREE.AnimationClip | null {
  const driven = new Map<THREE.Object3D, { position: number[] | null; rotation: number[] | null; scale: number[] | null; last: THREE.Quaternion | null }>();
  const mark = (object: THREE.Object3D, property: 'position' | 'rotation' | 'scale') => {
    const entry = driven.get(object) ?? { position: null, rotation: null, scale: null, last: null };
    entry[property] ??= [];
    driven.set(object, entry);
  };
  for (const { object, track } of plan.keys) mark(object, track.property === 'quaternion' ? 'rotation' : track.property);
  // The bones a character's clip moves are baked like any other node: other programs see the character move.
  for (const { object, clip } of plan.acts) {
    for (const track of clip.tracks) {
      const binding = THREE.PropertyBinding.parseTrackName(track.name);
      const bone = THREE.PropertyBinding.findNode(object, binding.nodeName) as THREE.Object3D | null;
      if (!bone) continue;
      if (binding.propertyName === 'quaternion') mark(bone, 'rotation');
      else if (binding.propertyName === 'position' || binding.propertyName === 'scale') mark(bone, binding.propertyName);
    }
  }
  for (const { object, track, aimed } of plan.follows) {
    mark(object, 'position');
    if (track.orient === 'tangent' && !aimed) mark(object, 'rotation');
  }
  for (const { object } of plan.aims) mark(object, 'rotation');
  if (driven.size === 0) return null;

  const frames = Math.max(1, Math.round(duration * fps));
  const times = new Float32Array(frames + 1);
  for (let frame = 0; frame <= frames; frame += 1) {
    times[frame] = (frame / frames) * duration;
    applyAnimation(plan, scene, times[frame], duration);
    for (const [object, entry] of driven) {
      entry.position?.push(object.position.x, object.position.y, object.position.z);
      entry.scale?.push(object.scale.x, object.scale.y, object.scale.z);
      if (entry.rotation) {
        const turn = object.quaternion.clone();
        // Keep neighbouring keys on the same side, or viewers would spin the long way round.
        if (entry.last && entry.last.dot(turn) < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
        entry.last = turn;
        entry.rotation.push(turn.x, turn.y, turn.z, turn.w);
      }
    }
  }
  const tracks: THREE.KeyframeTrack[] = [];
  for (const [object, entry] of driven) {
    if (entry.position) tracks.push(new THREE.VectorKeyframeTrack(`${object.uuid}.position`, times, entry.position));
    if (entry.rotation) tracks.push(new THREE.QuaternionKeyframeTrack(`${object.uuid}.quaternion`, times, entry.rotation));
    if (entry.scale) tracks.push(new THREE.VectorKeyframeTrack(`${object.uuid}.scale`, times, entry.scale));
  }
  return new THREE.AnimationClip('timeline', duration, tracks);
}

/** Writes a scene (and the geometry and materials it refers to) as binary glTF. */
export async function writeGlb(doc: SceneDocument, assets: SceneAssets, finish?: { apply(def: SceneNode, object: THREE.Object3D): void }): Promise<ArrayBuffer> {
  const palette = doc.materials ?? {};
  const tracks = doc.animation?.tracks ?? [];
  const duration = doc.timeline?.duration ?? DEFAULTS.duration;
  const fps = doc.timeline?.fps ?? DEFAULTS.fps;
  const frame = aspectRatio(doc.settings?.aspect ?? DEFAULTS.aspect);
  const scene = new THREE.Scene();
  scene.name = doc.meta?.title ?? 'scene';
  const nodes = new Map<string, PlanNode>();
  const placed: { object: THREE.Object3D; def: SceneNode }[] = [];
  const facing: { object: THREE.Object3D; at: THREE.Vector3 }[] = [];
  /** The clips of characters read from a GLB, as animations of their own, so that reading the file back finds them. */
  const libraries: THREE.AnimationClip[] = [];

  const add = (def: SceneNode, parent: THREE.Object3D): void => {
    const object = createNodeObject(def, palette, assets);
    finish?.apply(def, object);
    if (finish && def.type==='light') def={...def,light:{...def.light,castShadow:object.castShadow}};
    applyNodeTransform(object, def);
    object.name = def.name ?? def.id;
    // glTF records each camera's frame shape: its own when it has one, otherwise the scene's.
    const ratio = def.type === 'camera' ? (def.camera?.aspect ?? frame) : frame;
    const lens = object as THREE.PerspectiveCamera;
    if (lens.isPerspectiveCamera) lens.aspect = ratio;
    const flat = object as THREE.OrthographicCamera;
    if (flat.isOrthographicCamera) {
      flat.left = -flat.top * ratio;
      flat.right = flat.top * ratio;
      // glTF stores half the width and height of the view; the exporter writes twice the camera's `right` and `top`.
      for (const edge of ['left', 'right', 'top', 'bottom'] as const) flat[edge] /= 2;
    }
    // Whatever else the generator attached travels next to this app's own key, untouched.
    object.userData = { ...def.extras, [GLB_EXTRAS_KEY]: nodeExtras(def) };
    parent.add(object);
    placed.push({ object, def });
    let curve: THREE.CatmullRomCurve3 | null = null;
    if (def.type === 'group') {
      for (const child of def.children) add(child, object);
    } else if (def.type === 'path') {
      // A path is a node whose children are its waypoints: other tools show them as empties.
      def.points.forEach((point, index) => {
        const waypoint = new THREE.Object3D();
        waypoint.position.set(point[0], point[1], point[2]);
        waypoint.name = `${object.name} · ${index + 1}`;
        waypoint.userData = { [GLB_EXTRAS_KEY]: { waypoint: index } satisfies NodeExtras };
        object.add(waypoint);
      });
      curve = buildCurve(def.points, def.closed === true, def.smooth !== false, def.curve, def.tension);
    } else if ((def.type === 'light' || def.type === 'camera') && def.lookAt && !def.rotation) {
      facing.push({ object, at: new THREE.Vector3(def.lookAt[0], def.lookAt[1], def.lookAt[2]) });
    } else if (def.type === 'character' && !def.figure) {
      const clips = clipsFor(object);
      (object.userData[GLB_EXTRAS_KEY] as NodeExtras).character = { clips: clips.map((clip) => clip.name), ...(def.motion ? { motion: def.motion } : {}) };
      for (const clip of clips) {
        const tracks = clip.tracks.map((track) => retarget(track, object)).filter((track): track is THREE.KeyframeTrack => track !== null);
        if (tracks.length > 0) libraries.push(new THREE.AnimationClip(`${def.id}/${clip.name}`, clip.duration, tracks));
      }
    }
    nodes.set(def.id, {
      object,
      lens: def.type === 'camera' || def.type === 'light',
      aim: def.type === 'path' ? undefined : def.aim,
      curve,
      ...(def.type === 'character' && def.motion ? { motion: def.motion } : {}),
    });
  };
  for (const def of doc.nodes) add(def, scene);
  const rest = () => {
    for (const { object, def } of placed) applyNodeTransform(object, def);
    scene.updateMatrixWorld(true);
    for (const { object, at } of facing) faceToward(object, at, true);
  };
  rest();

  const plan = compilePlan(tracks, nodes.values(), (id) => nodes.get(id));
  const clip = bake(plan, scene, duration, fps);
  // Baking moved things about: the nodes themselves are written as the scene has them, animation aside,
  // and the bones of characters in their rest pose.
  releasePlan(plan);
  rest();

  const extras: SceneExtras = {
    version: SCENE_VERSION,
    ...(doc.meta ? { meta: doc.meta } : {}),
    settings: { ...doc.settings },
    timeline: { duration, fps, shots: doc.timeline?.shots ?? [] },
    // Always written, even empty: it tells a reader the animation is all here, and the baked glTF animation is only for other programs.
    tracks,
  };
  scene.userData = { ...doc.extras, [GLB_EXTRAS_KEY]: roundNumbers(extras, 6) };

  const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
  return new Promise<ArrayBuffer>((resolve, reject) => {
    new GLTFExporter().parse(scene, (result) => resolve(result as ArrayBuffer), reject, {
      binary: true,
      onlyVisible: false,
      animations: [...(clip ? [clip] : []), ...libraries],
    });
  });
}

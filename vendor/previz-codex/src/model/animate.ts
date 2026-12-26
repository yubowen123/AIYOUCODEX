/**
 * Evaluating animation: keyed values, travel along paths, and "keep facing" constraints.
 * No canvas or DOM needed: the stage plays with it and the GLB writer bakes with it.
 */
import * as THREE from 'three';
import { clipTime } from '../protocol/figures.ts';
import type { FollowTrack, KeyframeTrack, Motion, Track, Vec3 } from '../protocol/types.ts';
import { clipsFor } from './build.ts';

const rad = THREE.MathUtils.degToRad;
const _eye = new THREE.Vector3();
const _look = new THREE.Matrix4();
const _turn = new THREE.Quaternion();
const _parent = new THREE.Quaternion();
const _point = new THREE.Vector3();
const _local = new THREE.Vector3();
const _ahead = new THREE.Vector3();
const _from = new THREE.Quaternion();
const _to = new THREE.Quaternion();

/** Turns `object` so that its -Z axis (cameras, lights) or +Z axis (everything else) points at a world position. */
export function faceToward(object: THREE.Object3D, target: THREE.Vector3, lens: boolean): void {
  object.updateWorldMatrix(true, false);
  _eye.setFromMatrixPosition(object.matrixWorld);
  if (_eye.distanceToSquared(target) < 1e-10) return;
  if (lens) _look.lookAt(_eye, target, object.up);
  else _look.lookAt(target, _eye, object.up);
  _turn.setFromRotationMatrix(_look);
  if (object.parent) _turn.premultiply(object.parent.getWorldQuaternion(_parent).invert());
  object.quaternion.copy(_turn);
}

/** Where `time` falls in a keyed track: the keys on either side and how far between them, after easing. */
export function locate(track: KeyframeTrack, time: number): [low: number, high: number, mix: number] {
  const { times } = track;
  const last = times.length - 1;
  if (last <= 0) return [0, 0, 0];
  let t = time;
  if (track.repeat) {
    const span = times[last] - times[0];
    if (span > 0) t = times[0] + ((((time - times[0]) % span) + span) % span);
  }
  if (t <= times[0]) return [0, 0, 0];
  if (t >= times[last]) return [last, last, 0];
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (times[middle] <= t) low = middle;
    else high = middle;
  }
  let mix = (t - times[low]) / (times[high] - times[low]);
  if (track.ease === 'step') mix = 0;
  else if (track.ease === 'smooth') mix = mix * mix * (3 - 2 * mix);
  return [low, high, mix];
}

/** The value of a three-number track (position, rotation in degrees, scale) at a time. */
export function sampleVec3(track: KeyframeTrack, time: number): Vec3 {
  const [low, high, mix] = locate(track, time);
  const a = track.values[low];
  const b = track.values[high];
  return [a[0] + (b[0] - a[0]) * mix, a[1] + (b[1] - a[1]) * mix, a[2] + (b[2] - a[2]) * mix];
}

/** What the animator needs to know about one node. */
export interface PlanNode {
  object: THREE.Object3D;
  /** Cameras and lights look down -Z; everything else faces +Z. */
  lens: boolean;
  aim: string | undefined;
  /** Path nodes only. */
  curve: THREE.CatmullRomCurve3 | null;
  /** Characters only: what the character does. */
  motion?: Motion;
}

/** Tracks resolved to the objects they drive, in the order they are applied. */
export interface AnimationPlan {
  keys: { object: THREE.Object3D; track: KeyframeTrack }[];
  /** Characters playing a clip: it moves their bones, never the character itself. */
  acts: { object: THREE.Object3D; mixer: THREE.AnimationMixer; action: THREE.AnimationAction; clip: THREE.AnimationClip; motion: Motion }[];
  follows: { object: THREE.Object3D; path: THREE.Object3D; curve: THREE.CatmullRomCurve3; track: FollowTrack; lens: boolean; aimed: boolean }[];
  aims: { object: THREE.Object3D; target: THREE.Object3D; lens: boolean; roll: number }[];
}

/** How far along its route a traveller is, 0..1, for how far through its time it is. */
export function eased(ease: FollowTrack['ease'], u: number): number {
  if (ease === 'in') return u * u;
  if (ease === 'out') return 1 - (1 - u) * (1 - u);
  if (ease === 'inout') return u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
  if (ease === 'smooth') return u * u * (3 - 2 * u);
  return u;
}

export function compilePlan(tracks: Track[], nodes: Iterable<PlanNode>, find: (id: string) => PlanNode | undefined): AnimationPlan {
  const plan: AnimationPlan = { keys: [], acts: [], follows: [], aims: [] };
  for (const track of tracks) {
    const node = find(track.target);
    if (!node) continue;
    if (track.kind === 'keyframes') {
      plan.keys.push({ object: node.object, track });
    } else {
      const path = find(track.path);
      if (path?.curve) plan.follows.push({ object: node.object, path: path.object, curve: path.curve, track, lens: node.lens, aimed: node.aim !== undefined });
    }
  }
  for (const node of nodes) {
    const clip = node.motion ? clipsFor(node.object).find((item) => item.name === node.motion?.clip) : undefined;
    if (node.motion && clip) {
      const mixer = new THREE.AnimationMixer(node.object);
      const action = mixer.clipAction(clip);
      // The timeline says where the clip is, frame by frame: the mixer's own clock never runs.
      action.play();
      action.paused = true;
      plan.acts.push({ object: node.object, mixer, action, clip, motion: node.motion });
    }
    const target = node.aim !== undefined ? find(node.aim) : undefined;
    if (!target) continue;
    const riding = plan.follows.find((item) => item.object === node.object && item.track.enabled !== false);
    plan.aims.push({ object: node.object, target: target.object, lens: node.lens, roll: riding?.track.roll ?? 0 });
  }
  return plan;
}

/** Stops a plan's clips, which puts every bone they moved back in its rest pose. Call before compiling the next plan for the same objects. */
export function releasePlan(plan: AnimationPlan): void {
  for (const { mixer, object } of plan.acts) {
    mixer.stopAllAction();
    mixer.uncacheRoot(object);
  }
  plan.acts = [];
}

/** Poses every driven object for `time`: keyed values first, then travel along paths, then aiming. */
export function applyAnimation(plan: AnimationPlan, root: THREE.Object3D, time: number, duration: number, skip: THREE.Object3D | null = null): void {
  for (const { object, track } of plan.keys) {
    if (object === skip) continue;
    const [low, high, mix] = locate(track, time);
    const a = track.values[low];
    const b = track.values[high];
    if (track.property === 'quaternion') {
      _from.set(a[0], a[1], a[2], a[3]);
      if (mix > 0) _from.slerp(_to.set(b[0], b[1], b[2], b[3]), mix);
      object.quaternion.copy(_from).normalize();
      continue;
    }
    const x = a[0] + (b[0] - a[0]) * mix;
    const y = a[1] + (b[1] - a[1]) * mix;
    const z = a[2] + (b[2] - a[2]) * mix;
    if (track.property === 'position') object.position.set(x, y, z);
    else if (track.property === 'rotation') object.rotation.set(rad(x), rad(y), rad(z), 'XYZ');
    else object.scale.set(x, y, z);
  }
  for (const { mixer, action, clip, motion } of plan.acts) {
    action.time = clipTime(motion, time, clip.duration);
    mixer.update(0);
  }
  if (plan.follows.length > 0 || plan.aims.length > 0) root.updateMatrixWorld(true);
  for (const { object, path, curve, track, lens, aimed } of plan.follows) {
    if (object === skip || !object.parent || track.enabled === false) continue;
    const start = track.start ?? 0;
    const end = track.end ?? duration;
    let u = end > start ? (time - start) / (end - start) : 0;
    // Past the end a repeating track starts over; any other holds its last position.
    u = track.repeat && u > 1 ? u % 1 : THREE.MathUtils.clamp(u, 0, 1);
    if (track.bounce) u = u <= 0.5 ? u * 2 : 2 - u * 2;
    u = eased(track.ease, u);
    curve.getPointAt(u, _point).applyMatrix4(path.matrixWorld);
    object.position.copy(object.parent.worldToLocal(_local.copy(_point)));
    if (track.orient === 'tangent' && !aimed) {
      curve.getTangentAt(u, _ahead).transformDirection(path.matrixWorld);
      faceToward(object, _point.add(_ahead), lens);
      if (track.roll) object.rotateZ(rad(track.roll));
    }
  }
  if (plan.aims.length > 0) {
    root.updateMatrixWorld(true);
    for (const { object, target, lens, roll } of plan.aims) {
      if (object === skip) continue;
      faceToward(object, target.getWorldPosition(_point), lens);
      if (roll) object.rotateZ(rad(roll));
    }
  }
}

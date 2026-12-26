/**
 * The figures the stage builds itself: a skeleton of bones, a body of simple parts riding on the
 * bones, and the clips that move the bones. A figure faces +Z and stands on its origin, between its
 * feet. Proportions, parts and motion are all made here from a handful of measurements.
 * No canvas or DOM needed: the stage, the GLB writer and the command-line tools share it.
 */
import * as THREE from 'three';
import { geometryFor, materialFor } from '../engine/parts.ts';
import { FIGURE_CLIPS, FIGURE_DEFAULTS } from '../protocol/figures.ts';
import type { Figure, Shape } from '../protocol/types.ts';

const JOINTS = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'upperArmL',
  'lowerArmL',
  'handL',
  'upperArmR',
  'lowerArmR',
  'handR',
  'upperLegL',
  'lowerLegL',
  'footL',
  'upperLegR',
  'lowerLegR',
  'footR',
] as const;
type Joint = (typeof JOINTS)[number];
/** Euler XYZ, degrees. For a limb hanging down, negative X swings it forward; for the spine and head, positive X bends forward. */
type Turn = [number, number, number];
/** One frame of a clip: joint angles, and how far the hips are raised (metres; negative lowers them). */
type Frame = Partial<Record<Joint, Turn>> & { lift?: number };

const TAU = Math.PI * 2;
const rad = THREE.MathUtils.degToRad;
/** Standing still with the arms hanging a little away from the body. */
const REST: Partial<Record<Joint, Turn>> = { upperArmL: [0, 0, 8], upperArmR: [0, 0, -8] };

interface Body {
  /** Size relative to an adult of 1.75 m. */
  k: number;
  head: number;
  neck: number;
  /** Height of the hips above the ground. */
  hips: number;
  /** From the hips to the base of the neck. */
  torso: number;
  shoulder: number;
  upperArm: number;
  lowerArm: number;
  thigh: number;
  shin: number;
  ankle: number;
  hipWidth: number;
}

function measure(height: number): Body {
  const k = height / 1.75;
  // Children are not small adults: the head is bigger for the height, the legs shorter.
  const child = THREE.MathUtils.clamp((1.6 - height) / 0.6, 0, 1);
  const head = 0.105 * k * (1 + 0.35 * child);
  const neck = 0.06 * k;
  const ankle = 0.075 * k;
  const hips = (0.53 - 0.05 * child) * height;
  const leg = hips - 0.03 * k - ankle;
  return {
    k,
    head,
    neck,
    hips,
    torso: height - 2 * head - neck - hips,
    shoulder: 0.19 * k * (1 - 0.1 * child),
    upperArm: 0.31 * k,
    lowerArm: 0.27 * k,
    thigh: leg / 2,
    shin: leg / 2,
    ankle,
    hipWidth: 0.09 * k,
  };
}

function turn(object: THREE.Object3D, [x, y, z]: Turn): void {
  object.quaternion.setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z), 'XYZ'));
}

function skeleton(body: Body): { root: THREE.Group; bones: Record<Joint, THREE.Bone> } {
  const bones = {} as Record<Joint, THREE.Bone>;
  const make = (joint: Joint, parent: THREE.Object3D, x: number, y: number): THREE.Bone => {
    const bone = new THREE.Bone();
    bone.name = joint;
    bone.position.set(x, y, 0);
    turn(bone, REST[joint] ?? [0, 0, 0]);
    parent.add(bone);
    bones[joint] = bone;
    return bone;
  };
  const { torso, k } = body;
  const root = new THREE.Group();
  const hips = make('hips', root, 0, body.hips);
  const spine = make('spine', hips, 0, 0.25 * torso);
  const chest = make('chest', spine, 0, 0.4 * torso);
  const neck = make('neck', chest, 0, 0.35 * torso);
  make('head', neck, 0, body.neck);
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    const upperArm = make(`upperArm${side}`, chest, sign * body.shoulder, 0.35 * torso - 0.045 * k);
    const lowerArm = make(`lowerArm${side}`, upperArm, 0, -body.upperArm);
    make(`hand${side}`, lowerArm, 0, -body.lowerArm);
    const upperLeg = make(`upperLeg${side}`, hips, sign * body.hipWidth, -0.03 * k);
    const lowerLeg = make(`lowerLeg${side}`, upperLeg, 0, -body.thigh);
    make(`foot${side}`, lowerLeg, 0, -body.shin);
  }
  return { root, bones };
}

/** Hangs the body's parts on the bones: rounded with ball joints, or boxes. */
function dress(body: Body, bones: Record<Joint, THREE.Bone>, blocky: boolean, color: string): void {
  const skin = materialFor({ color, roughness: 0.8 });
  const dark = materialFor({ color: `#${new THREE.Color(color).multiplyScalar(0.6).getHexString()}`, roughness: 0.7 });
  // Measurements are rounded so that figures of one size share their geometry.
  const r = (value: number) => Math.round(value * 1e4) / 1e4;
  const put = (joint: Joint, shape: Shape, material: THREE.Material, at: Turn, scale?: Turn) => {
    const mesh = new THREE.Mesh(geometryFor(shape), material);
    mesh.position.set(r(at[0]), r(at[1]), r(at[2]));
    if (scale) mesh.scale.set(r(scale[0]), r(scale[1]), r(scale[2]));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bones[joint].add(mesh);
  };
  /** A rounded lump (an ellipsoid), or a box of the same size. */
  const lump = (joint: Joint, [x, y, z]: Turn, at: Turn, material: THREE.Material = skin) =>
    blocky ? put(joint, { kind: 'box', size: [r(2 * x), r(2 * y), r(2 * z)] }, material, at) : put(joint, { kind: 'sphere', radius: 1, segments: 16 }, material, at, [x, y, z]);
  /** A limb segment hanging down from its joint: a capsule, or a box. */
  const limb = (joint: Joint, radius: number, length: number) =>
    put(joint, blocky ? { kind: 'box', size: [r(2 * radius), r(length), r(2 * radius)] } : { kind: 'capsule', radius: r(radius), height: r(length) }, skin, [0, -length / 2, 0]);
  /** A ball at a joint, in the darker colour. Only the rounded build has them. */
  const ball = (joint: Joint, radius: number) => {
    if (!blocky) put(joint, { kind: 'sphere', radius: r(radius), segments: 12 }, dark, [0, 0, 0]);
  };
  const { k, torso, head } = body;
  lump('hips', [0.15 * k, 0.1 * k, 0.11 * k], [0, 0.02 * k, 0]);
  lump('spine', [0.135 * k, 0.24 * torso, 0.1 * k], [0, 0.2 * torso, 0]);
  lump('chest', [0.18 * k, 0.26 * torso, 0.115 * k], [0, 0.15 * torso, 0]);
  put('neck', blocky ? { kind: 'box', size: [r(0.08 * k), r(body.neck * 1.3), r(0.08 * k)] } : { kind: 'cylinder', radius: r(0.042 * k), height: r(body.neck * 1.3), sides: 10 }, skin, [0, body.neck / 2, 0]);
  if (blocky) put('head', { kind: 'box', size: [r(1.9 * head), r(2.1 * head), r(1.9 * head)] }, skin, [0, head, 0]);
  else put('head', { kind: 'sphere', radius: r(head), segments: 18 }, skin, [0, 0.95 * head, 0]);
  // A band across the face: which way the figure looks, seen from anywhere.
  put('head', { kind: 'box', size: [r(1.15 * head), r(0.3 * head), r(0.4 * head)] }, dark, [0, 1.08 * head, (blocky ? 0.8 : 0.78) * head]);
  for (const side of ['L', 'R'] as const) {
    limb(`upperArm${side}`, 0.048 * k, body.upperArm);
    limb(`lowerArm${side}`, 0.042 * k, body.lowerArm);
    lump(`hand${side}`, [0.035 * k, 0.06 * k, 0.025 * k], [0, -0.055 * k, 0]);
    limb(`upperLeg${side}`, 0.07 * k, body.thigh);
    limb(`lowerLeg${side}`, 0.055 * k, body.shin);
    // The foot reaches from the ankle down to the ground, and forward.
    put(`foot${side}`, { kind: 'box', size: [r(0.1 * k), r(body.ankle), r(0.26 * k)] }, blocky ? dark : skin, [0, -body.ankle / 2, 0.07 * k]);
    ball(`upperArm${side}`, 0.058 * k);
    ball(`lowerArm${side}`, 0.046 * k);
    ball(`hand${side}`, 0.036 * k);
    ball(`upperLeg${side}`, 0.072 * k);
    ball(`lowerLeg${side}`, 0.06 * k);
    ball(`foot${side}`, 0.05 * k);
  }
}

// ---------------------------------------------------------------- clips

/** Both legs bent the same way, feet flat: hip angle `a`, knee `b`. */
const legs = (a: number, b: number): Frame => ({
  upperLegL: [a, 0, 0],
  upperLegR: [a, 0, 0],
  lowerLegL: [b, 0, 0],
  lowerLegR: [b, 0, 0],
  footL: [-(a + b), 0, 0],
  footR: [-(a + b), 0, 0],
});
/** How much lower the hips come with both legs bent so, feet still on the ground. */
const drop = (body: Body, a: number, b: number) => body.thigh + body.shin - (body.thigh * Math.cos(rad(a)) + body.shin * Math.cos(rad(a + b)));
const both = (left: Turn, mirrored = true): Frame => ({
  upperArmL: left,
  upperArmR: mirrored ? [left[0], -left[1], -left[2]] : left,
});

/** A cycle sampled finely enough to look smooth; the last frame closes it on the first. */
function cycle(seconds: number, at: (phase: number) => Frame): { times: number[]; frames: Frame[] } {
  const steps = Math.max(8, Math.round(seconds * 24));
  const times: number[] = [];
  const frames: Frame[] = [];
  for (let step = 0; step <= steps; step += 1) {
    times.push((step / steps) * seconds);
    frames.push(at(step / steps));
  }
  return { times, frames };
}

/**
 * A clip given as a few key frames, eased from one to the next and sampled finely. Between two
 * frames that both stand on the ground the hips follow the legs, so the feet stay on it.
 */
function keyed(body: Body, keys: { time: number; frame: Frame; planted: boolean }[]): { times: number[]; frames: Frame[] } {
  const end = keys[keys.length - 1].time;
  const steps = Math.max(8, Math.round(end * 24));
  const times: number[] = [];
  const frames: Frame[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const time = (step / steps) * end;
    let at = 0;
    while (at < keys.length - 2 && keys[at + 1].time <= time) at += 1;
    const [a, b] = [keys[at], keys[at + 1]];
    const u = THREE.MathUtils.clamp((time - a.time) / (b.time - a.time), 0, 1);
    const e = u * u * (3 - 2 * u);
    const frame: Frame = {};
    for (const joint of JOINTS) {
      const from = a.frame[joint] ?? REST[joint] ?? [0, 0, 0];
      const to = b.frame[joint] ?? REST[joint] ?? [0, 0, 0];
      frame[joint] = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e, from[2] + (to[2] - from[2]) * e];
    }
    // Leaving the ground or landing on it, the feet may rise above it but never sink into it.
    const grounded = -drop(body, frame.upperLegL?.[0] ?? 0, frame.lowerLegL?.[0] ?? 0);
    const between = (a.frame.lift ?? 0) + ((b.frame.lift ?? 0) - (a.frame.lift ?? 0)) * e;
    frame.lift = a.planted && b.planted ? grounded : Math.max(between, grounded);
    times.push(time);
    frames.push(frame);
  }
  return { times, frames };
}

/** Walking and running: legs swinging in turn, arms against them. `stride` and `knee` in degrees. */
function gait(body: Body, stride: number, knee: number, support: number, arm: number, elbow: number, lean: number, bob: number, sink: number) {
  return (phase: number): Frame => {
    const s = Math.sin(TAU * phase);
    const c = Math.cos(TAU * phase);
    // A knee bends most while its leg swings forward; the foot lies flat while the leg carries the weight.
    const kneeL = support + knee * Math.max(0, c);
    const kneeR = support + knee * Math.max(0, -c);
    const legL = -stride * s;
    const legR = stride * s;
    const flatL = 0.8 - 0.2 * c;
    const flatR = 0.8 + 0.2 * c;
    return {
      hips: [0, -5 * s, 0],
      spine: [lean, 3 * s, 0],
      chest: [lean / 3, 5 * s, 0],
      head: [-lean, -3 * s, 0],
      upperLegL: [legL, 0, 0],
      upperLegR: [legR, 0, 0],
      lowerLegL: [kneeL, 0, 0],
      lowerLegR: [kneeR, 0, 0],
      footL: [-(legL + kneeL) * flatL, 0, 0],
      footR: [-(legR + kneeR) * flatR, 0, 0],
      upperArmL: [arm * s, 0, 8],
      upperArmR: [-arm * s, 0, -8],
      lowerArmL: [-elbow - 10 * Math.max(0, -s), 0, 0],
      lowerArmR: [-elbow - 10 * Math.max(0, s), 0, 0],
      lift: body.k * (bob * Math.cos(2 * TAU * phase) - sink),
    };
  };
}

function clipFrames(name: string, body: Body): { times: number[]; frames: Frame[] } {
  const { k } = body;
  switch (name) {
    case 'stand':
      return cycle(4, (phase) => {
        const b = Math.sin(TAU * phase);
        const sway = 1.2 * Math.sin(TAU * phase + 1);
        return {
          hips: [0, 0, sway],
          upperLegL: [0, 0, -sway],
          upperLegR: [0, 0, -sway],
          chest: [1.5 * b, 0, 0],
          neck: [-0.8 * b, 0, 0],
          head: [2 * Math.sin(2 * TAU * phase), 8 * b, 0],
          upperArmL: [2 * b, 0, 8 + 1.5 * b],
          upperArmR: [2 * b, 0, -8 - 1.5 * b],
          lowerArmL: [-6, 0, 0],
          lowerArmR: [-6, 0, 0],
          lift: 0.004 * k * b,
        };
      });
    case 'walk':
      // About 1.2 m/s: a step of 0.66 m every 0.55 s.
      return cycle(1.1, gait(body, 24, 40, 6, 18, 12, 3, 0.016, 0.012));
    case 'run':
      return cycle(0.7, gait(body, 40, 75, 20, 32, 75, 10, 0.035, 0.03));
    case 'wave':
      return cycle(2, (phase) => {
        const w = Math.sin(2 * TAU * phase);
        return {
          upperArmR: [-12, 0, -150],
          lowerArmR: [0, 0, -15 + 25 * w],
          handR: [0, 0, 10 * Math.sin(2 * TAU * phase + 0.6)],
          upperArmL: [3 * Math.sin(TAU * phase), 0, 8],
          lowerArmL: [-8, 0, 0],
          chest: [0, -6, 3],
          head: [0, -10, 4],
          lift: 0.003 * k * Math.sin(TAU * phase),
        };
      });
    case 'nod':
      return cycle(1.6, (phase) => {
        const n = Math.max(0, Math.sin(2 * TAU * phase));
        return { head: [14 * n, 0, 0], neck: [5 * n, 0, 0], chest: [Math.sin(TAU * phase), 0, 0] };
      });
    case 'jump': {
      const crouch = { ...legs(-55, 95), spine: [22, 0, 0], chest: [8, 0, 0], head: [-18, 0, 0], ...both([50, 0, 10]), lowerArmL: [-20, 0, 0], lowerArmR: [-20, 0, 0], lift: -drop(body, -55, 95) } satisfies Frame;
      const push = { ...legs(-8, 8), spine: [4, 0, 0], ...both([-150, 0, 15]), lift: 0.06 * k } satisfies Frame;
      const apex = { ...legs(-30, 55), footL: [10, 0, 0], footR: [10, 0, 0], ...both([-165, 0, 20]), lift: 0.32 * k } satisfies Frame;
      const land = { ...legs(-45, 85), spine: [18, 0, 0], head: [-12, 0, 0], ...both([-45, 0, 10]), lift: -drop(body, -45, 85) } satisfies Frame;
      const settle = { ...legs(-15, 25), spine: [6, 0, 0], ...both([-10, 0, 9]), lift: -drop(body, -15, 25) } satisfies Frame;
      return keyed(body, [
        { time: 0, frame: {}, planted: true },
        { time: 0.35, frame: crouch, planted: true },
        { time: 0.5, frame: push, planted: false },
        { time: 0.75, frame: apex, planted: false },
        { time: 0.95, frame: land, planted: true },
        { time: 1.15, frame: settle, planted: true },
        { time: 1.4, frame: {}, planted: true },
      ]);
    }
    case 'shake':
      return cycle(1.6, (phase) => {
        const s = Math.sin(2 * TAU * phase);
        return { head: [3, 20 * s, 0], neck: [1, 8 * s, 0], chest: [Math.sin(TAU * phase), 0, 0] };
      });
    case 'dance':
      // Four bounces to the bar, hips swaying side to side, arms taking turns to go up.
      return cycle(2, (phase) => {
        const beat = Math.max(0, Math.sin(4 * TAU * phase));
        const sway = Math.sin(2 * TAU * phase);
        const knee = 12 + 14 * beat;
        const up = Math.max(0, sway);
        const down = Math.max(0, -sway);
        return {
          ...legs(-knee / 2, knee),
          // The legs undo the hips' roll, as standing does, so both feet stay down.
          upperLegL: [-knee / 2, 0, -6 * sway],
          upperLegR: [-knee / 2, 0, -6 * sway],
          hips: [0, 12 * sway, 6 * sway],
          spine: [4, -6 * sway, -4 * sway],
          chest: [2, -8 * sway, -3 * sway],
          head: [-4, 6 * sway, 8 * sway],
          upperArmL: [-30 - 10 * up, 0, 30 + 100 * up],
          upperArmR: [-30 - 10 * down, 0, -30 - 100 * down],
          lowerArmL: [-60 + 40 * up, 0, 0],
          lowerArmR: [-60 + 40 * down, 0, 0],
          lift: -drop(body, -knee / 2, knee),
        };
      });
    case 'sit':
      return {
        times: [0],
        frames: [{ ...legs(-90, 90), spine: [-4, 0, 0], head: [4, 0, 0], ...both([-28, 0, 6]), lowerArmL: [-52, 0, 0], lowerArmR: [-52, 0, 0], lift: -drop(body, -90, 90) }],
      };
    case 'sad':
      return {
        times: [0],
        frames: [{ spine: [8, 0, 0], chest: [14, 0, 0], neck: [12, 0, 0], head: [24, 0, 0], ...both([-4, 0, 3]), lowerArmL: [-8, 0, 0], lowerArmR: [-8, 0, 0] }],
      };
    case 'sneak':
      return {
        times: [0],
        frames: [
          {
            ...legs(-38, 70),
            spine: [28, 0, 0],
            chest: [6, 0, 0],
            neck: [-6, 0, 0],
            head: [-24, 0, 0],
            ...both([-40, 0, 20]),
            lowerArmL: [-80, 0, 0],
            lowerArmR: [-80, 0, 0],
            lift: -drop(body, -38, 70),
          },
        ],
      };
    case 'point':
      return {
        times: [0],
        frames: [{ upperArmR: [-86, 0, -4], lowerArmR: [-4, 0, 0], chest: [0, -10, 0], head: [0, -6, 0], upperArmL: [4, 0, 8], lowerArmL: [-8, 0, 0] }],
      };
    case 'crouch':
      return {
        times: [0],
        frames: [{ ...legs(-75, 125), spine: [30, 0, 0], chest: [10, 0, 0], head: [-30, 0, 0], ...both([-40, 0, 12]), lowerArmL: [-45, 0, 0], lowerArmR: [-45, 0, 0], lift: -drop(body, -75, 125) }],
      };
    default:
      return { times: [0], frames: [{}] };
  }
}

/** A clip that sets every joint in every frame, so whatever played before leaves nothing behind. */
function makeClip(name: string, body: Body): THREE.AnimationClip {
  const { times, frames } = clipFrames(name, body);
  const tracks: THREE.KeyframeTrack[] = [];
  const quaternion = new THREE.Quaternion();
  for (const joint of JOINTS) {
    const values: number[] = [];
    let previous: THREE.Quaternion | null = null;
    for (const frame of frames) {
      const [x, y, z] = frame[joint] ?? REST[joint] ?? [0, 0, 0];
      quaternion.setFromEuler(new THREE.Euler(rad(x), rad(y), rad(z), 'XYZ'));
      // Neighbouring keys on the same side, or the joint would spin the long way round.
      if (previous && previous.dot(quaternion) < 0) quaternion.set(-quaternion.x, -quaternion.y, -quaternion.z, -quaternion.w);
      previous = quaternion.clone();
      values.push(quaternion.x, quaternion.y, quaternion.z, quaternion.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${joint}.quaternion`, times, values));
  }
  tracks.push(new THREE.VectorKeyframeTrack('hips.position', times, frames.flatMap((frame) => [0, body.hips + (frame.lift ?? 0), 0])));
  return new THREE.AnimationClip(name, times[times.length - 1], tracks);
}

/** The clips depend on the size of the body only: figures of one height share them. */
const clipsBySize = new Map<number, THREE.AnimationClip[]>();

/** Builds a figure: its body, with bones named after their joints, and its clips. */
export function buildFigure(figure: Figure): { root: THREE.Object3D; clips: THREE.AnimationClip[] } {
  const height = figure.height ?? FIGURE_DEFAULTS.height;
  const body = measure(height);
  const { root, bones } = skeleton(body);
  dress(body, bones, (figure.build ?? FIGURE_DEFAULTS.build) === 'blocky', figure.color ?? FIGURE_DEFAULTS.color);
  let clips = clipsBySize.get(height);
  if (!clips) {
    clips = FIGURE_CLIPS.map((info) => makeClip(info.name, body));
    clipsBySize.set(height, clips);
  }
  return { root, clips };
}

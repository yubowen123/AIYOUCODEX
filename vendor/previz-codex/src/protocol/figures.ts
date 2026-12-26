/**
 * Characters as data: the figures the stage builds itself and the clips they come with, and how a
 * character's motion maps the timeline onto its clip. The bodies and the clips themselves are made
 * in `model/figure.ts`.
 */
import type { CharacterNode, Figure, Motion } from './types.ts';

export interface FigureClip {
  name: string;
  /** What the interface calls it. */
  label: string;
  /** 'motion' plays; 'pose' is one still frame. */
  kind: 'motion' | 'pose';
  /** Length of one cycle in seconds; 0 for a pose. */
  seconds: number;
  /** How high the face and the chest are in this clip, as shares of the figure's height (grown-up build). */
  face: number;
  chest: number;
  /** Clips that travel: metres covered per second at speed 1, per metre of the figure's height. */
  pace?: number;
}

/** The clips every figure has. They play in place: travelling is done by moving the character. */
export const FIGURE_CLIPS: readonly FigureClip[] = [
  { name: 'stand', label: '站立', kind: 'motion', seconds: 4, face: 0.937, chest: 0.783 },
  { name: 'walk', label: '走路', kind: 'motion', seconds: 1.1, face: 0.939, chest: 0.785, pace: 1.2 / 1.75 },
  { name: 'run', label: '跑步', kind: 'motion', seconds: 0.7, face: 0.934, chest: 0.782, pace: 3 / 1.75 },
  { name: 'wave', label: '挥手', kind: 'motion', seconds: 2, face: 0.936, chest: 0.782 },
  { name: 'nod', label: '点头', kind: 'motion', seconds: 1.6, face: 0.937, chest: 0.783 },
  { name: 'jump', label: '跳', kind: 'motion', seconds: 1.4, face: 0.937, chest: 0.783 },
  { name: 'shake', label: '摇头', kind: 'motion', seconds: 1.6, face: 0.937, chest: 0.783 },
  { name: 'dance', label: '跳舞', kind: 'motion', seconds: 2, face: 0.933, chest: 0.779 },
  { name: 'sit', label: '坐', kind: 'pose', seconds: 0, face: 0.701, chest: 0.547 },
  { name: 'point', label: '指向', kind: 'pose', seconds: 0, face: 0.937, chest: 0.783 },
  { name: 'crouch', label: '蹲', kind: 'pose', seconds: 0, face: 0.627, chest: 0.496 },
  { name: 'sad', label: '悲伤', kind: 'pose', seconds: 0, face: 0.895, chest: 0.778 },
  { name: 'sneak', label: '潜行', kind: 'pose', seconds: 0, face: 0.814, chest: 0.674 },
];

/** Where the thighs rest in the sitting pose, as a share of the figure's height: the seat height that fits it. */
export const SEAT_HEIGHT = 0.238;

export const FIGURE_DEFAULTS = { build: 'jointed', height: 1.75, color: '#d4bf9d' } as const;

/** The clips a character can play, by name: a figure's, or the ones its rig was read with. Undefined when not known. */
export function characterClips(node: CharacterNode): string[] | undefined {
  if (node.figure !== undefined) return FIGURE_CLIPS.map((clip) => clip.name);
  return node.clips;
}

/** A figure written the way scenes keep it: nothing that only repeats a default. */
export function tidyFigure(figure: Figure): Figure {
  const out: Figure = {};
  if (figure.build !== undefined && figure.build !== FIGURE_DEFAULTS.build) out.build = figure.build;
  if (figure.height !== undefined && figure.height !== FIGURE_DEFAULTS.height) out.height = figure.height;
  if (figure.color !== undefined && figure.color.toLowerCase() !== FIGURE_DEFAULTS.color) out.color = figure.color.toLowerCase();
  return out;
}

/** A motion written the way scenes keep it: nothing that only repeats a default. */
export function tidyMotion(motion: Motion): Motion {
  const out: Motion = { clip: motion.clip };
  if (motion.start !== undefined && motion.start !== 0) out.start = motion.start;
  if (motion.speed !== undefined && motion.speed !== 1) out.speed = motion.speed;
  if (motion.loop === false) out.loop = false;
  if (motion.hold !== undefined) out.hold = motion.hold;
  return out;
}

/** Where in its clip (seconds) a character is at a time of the timeline. `duration` is the clip's length. */
export function clipTime(motion: Motion, time: number, duration: number): number {
  if (duration <= 0) return 0;
  if (motion.hold !== undefined) return Math.min(1, Math.max(0, motion.hold)) * duration;
  const local = (time - (motion.start ?? 0)) * (motion.speed ?? 1);
  if (local <= 0) return 0;
  if (motion.loop === false) return Math.min(local, duration);
  return local % duration;
}

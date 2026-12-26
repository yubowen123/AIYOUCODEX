/**
 * Camera moves: named routes built around a point of interest, so that "circle it",
 * "push in" or "rise" can be asked for by name instead of waypoint by waypoint.
 * Plain arithmetic, no 3D library: scene tools, operations and the stage share it.
 */
import type { MoveId, PathAnchor, PathPreset, Vec3 } from './types.ts';

export interface MoveInfo {
  id: MoveId;
  label: string;
  family: 'circle' | 'travel' | 'lift' | 'sky' | 'unveil';
  /** What the camera faces on the way: the point of interest, the way it is going, or whatever it faced before. */
  facing: 'focus' | 'ahead' | 'keep';
  /** A length in seconds that suits the move. */
  seconds: number;
  /** The route ends where it began. */
  closed: boolean;
}

const info = (id: MoveId, label: string, family: MoveInfo['family'], facing: MoveInfo['facing'], seconds: number, closed = false): MoveInfo => ({ id, label, family, facing, seconds, closed });

/** The catalogue, in the order menus should list it. */
export const MOVES: readonly MoveInfo[] = [
  info('circle-full', '环绕一周', 'circle', 'focus', 12, true),
  info('circle-half', '环绕半周', 'circle', 'focus', 8),
  info('swing-left', '向左摆', 'circle', 'focus', 6),
  info('swing-right', '向右摆', 'circle', 'focus', 6),
  info('helix-up', '盘旋升起', 'circle', 'focus', 10),
  info('helix-down', '盘旋落下', 'circle', 'focus', 10),
  info('eight-loop', '八字绕行', 'circle', 'focus', 12, true),
  info('push-in', '推近', 'travel', 'focus', 5),
  info('pull-out', '拉远', 'travel', 'focus', 5),
  info('low-push', '低位推近', 'travel', 'focus', 6),
  info('slide-left', '向左平移', 'travel', 'keep', 7),
  info('slide-right', '向右平移', 'travel', 'keep', 7),
  info('weave', '蛇形', 'travel', 'ahead', 8),
  info('rise', '升', 'lift', 'focus', 8),
  info('descend', '降', 'lift', 'focus', 8),
  info('overfly', '越顶飞过', 'sky', 'ahead', 9),
  info('pull-back-high', '高位拉远', 'sky', 'focus', 9),
  info('reveal', '侧移亮相', 'unveil', 'focus', 8),
];

export const moveInfo = (id: MoveId): MoveInfo => MOVES.find((move) => move.id === id) ?? MOVES[0];

/** How much of the anchor's distance each framing keeps. */
const FRAMING = { close: 0.75, medium: 1, wide: 1.4 };
const TURN = Math.PI * 2;

const tidy = (value: number) => Math.round(value * 1e4) / 1e4;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** `count` values of `make(u)` with u running from 0 to 1. */
const spread = (count: number, make: (u: number) => Vec3): Vec3[] => Array.from({ length: count }, (_, index) => make(index / (count - 1)));

/** Where the anchor's camera stood relative to what it looked at, measured from `focus` when one is missing. */
export function anchorRadius(origin: Vec3, focus: Vec3): number {
  return Math.hypot(origin[0] - focus[0], origin[1] - focus[1], origin[2] - focus[2]);
}

/** The waypoints of a named move, in world space, and whether the route closes on itself. */
export function movePoints(preset: PathPreset, anchor: PathAnchor): { points: Vec3[]; closed: boolean } {
  const { focus } = anchor;
  const offset: Vec3 = [anchor.origin[0] - focus[0], anchor.origin[1] - focus[1], anchor.origin[2] - focus[2]];
  const flat = Math.hypot(offset[0], offset[2]);
  const whole = Math.hypot(flat, offset[1]);
  // `back` points from the point of interest towards the camera along the ground; `side` is the camera's right.
  const back: [number, number] = flat > 1e-6 ? [offset[0] / flat, offset[2] / flat] : [0, 1];
  const side: [number, number] = [back[1], -back[0]];
  const distance = (anchor.radius > 1e-6 ? anchor.radius : whole > 1e-6 ? whole : 1) * FRAMING[preset.framing ?? 'medium'];
  // The camera keeps the angle it looked down at; framing only moves it nearer or further.
  const reach = whole > 1e-6 ? (flat / whole) * distance : distance;
  const lift = whole > 1e-6 ? (offset[1] / whole) * distance : 0;
  const k = clamp(preset.intensity ?? 1, 0.25, 2);

  /** A point `out` metres from the focus along the ground, turned by `turn` radians towards the camera's right, `up` metres above it. */
  const at = (out: number, turn: number, up: number): Vec3 => {
    const c = Math.cos(turn) * out;
    const s = Math.sin(turn) * out;
    return [tidy(focus[0] + back[0] * c + side[0] * s), tidy(focus[1] + up), tidy(focus[2] + back[1] * c + side[1] * s)];
  };
  /** A point beside the starting position: `across` metres to the camera's right, `out` metres from the focus. */
  const beside = (out: number, across: number, up: number): Vec3 => [
    tidy(focus[0] + back[0] * out + side[0] * across),
    tidy(focus[1] + up),
    tidy(focus[2] + back[1] * out + side[1] * across),
  ];
  const nearest = Math.max(0.15, 1 - 0.45 * k);
  /** Lifting moves start low, but never lower than this: just above the level of the point of interest. */
  const ground = Math.min(lift, reach * 0.05);

  switch (preset.id) {
    case 'circle-full':
      return { points: Array.from({ length: 8 }, (_, index) => at(reach, (TURN * index) / 8, lift)), closed: true };
    case 'circle-half':
      return { points: spread(7, (u) => at(reach, Math.min(Math.PI * k, TURN * 0.95) * u, lift)), closed: false };
    case 'swing-left':
      return { points: spread(5, (u) => at(reach, (-Math.PI / 3) * k * u, lift)), closed: false };
    case 'swing-right':
      return { points: spread(5, (u) => at(reach, (Math.PI / 3) * k * u, lift)), closed: false };
    case 'helix-up':
      return { points: spread(9, (u) => at(reach * (1 - 0.25 * u), 0.75 * TURN * k * u, lift + reach * 0.8 * k * u)), closed: false };
    case 'helix-down':
      return { points: spread(9, (u) => at(reach * (0.75 + 0.25 * u), 0.75 * TURN * k * u, lift + reach * 0.8 * k * (1 - u))), closed: false };
    case 'eight-loop':
      return {
        points: Array.from({ length: 12 }, (_, index) => {
          const t = (TURN * index) / 12;
          return beside(reach * (1 + 0.25 * k * Math.sin(2 * t)), reach * 0.6 * k * Math.sin(t), lift);
        }),
        closed: true,
      };
    case 'push-in':
      return { points: spread(3, (u) => at(reach * (1 - (1 - nearest) * u), 0, lift * (1 - (1 - nearest) * u))), closed: false };
    case 'pull-out':
      return { points: spread(3, (u) => at(reach * (1 + 0.6 * k * u), 0, lift * (1 + 0.6 * k * u))), closed: false };
    case 'low-push': {
      const low = Math.min(Math.abs(lift), reach * 0.12);
      return { points: spread(3, (u) => at(reach * (1 - (1 - nearest) * u), 0, low * (1 - 0.2 * u))), closed: false };
    }
    case 'slide-left':
      return { points: spread(3, (u) => beside(reach, reach * 0.6 * k * (1 - 2 * u), lift)), closed: false };
    case 'slide-right':
      return { points: spread(3, (u) => beside(reach, reach * 0.6 * k * (2 * u - 1), lift)), closed: false };
    case 'weave':
      return { points: spread(7, (u) => beside(reach * (1.3 - 0.7 * u), reach * 0.3 * k * Math.sin(TURN * u), lift)), closed: false };
    case 'rise':
      return { points: spread(3, (u) => at(reach * (1.1 - 0.2 * u), 0, Math.max(ground, lift + reach * k * (1.3 * u - 0.4)))), closed: false };
    case 'descend':
      return { points: spread(3, (u) => at(reach * (0.9 + 0.2 * u), 0, Math.max(ground, lift + reach * k * (0.9 - 1.3 * u)))), closed: false };
    case 'overfly': {
      const top = Math.max(lift, reach * 0.5) + reach * 0.3 * k;
      const edge = lift + reach * 0.2 * k;
      return { points: [at(reach, 0, edge), at(reach * 0.5, 0, (top + edge) / 2 + reach * 0.1), at(0, 0, top), at(reach * 0.5, Math.PI, (top + edge) / 2 + reach * 0.1), at(reach, Math.PI, edge)], closed: false };
    }
    case 'pull-back-high':
      return { points: spread(4, (u) => at(reach * (0.5 + (0.5 + 0.8 * k) * u), 0, lift * 0.6 + (lift * 0.4 + reach * 0.7 * k) * u)), closed: false };
    case 'reveal':
      return { points: [at(reach * 0.8, -0.45 * k, lift * 0.3), at(reach * 0.92, -0.18 * k, lift * 0.7), at(reach, 0, lift), at(reach * 1.1, 0.18 * k, lift * 1.15)], closed: false };
  }
}

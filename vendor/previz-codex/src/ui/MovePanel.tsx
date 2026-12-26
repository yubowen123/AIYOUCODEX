/**
 * Camera moves in the properties panel: how a camera (or anything) travels its route — its waypoints and
 * when they are passed, timing, what it faces, how it speeds up and slows down — and the named moves to
 * put a camera on one.
 */
import { useEffect, useState } from 'react';
import { applyMove, stage } from '../app/controller.ts';
import { useUi } from '../app/store.ts';
import type { NodeValues, RouteInfo } from '../engine/StageEngine.ts';
import { eased } from '../model/animate.ts';
import { MOVES, movePoints } from '../protocol/moves.ts';
import type { MoveInfo } from '../protocol/moves.ts';
import type { FollowTrack, MoveId, PathAnchor, PathPreset, Vec3 } from '../protocol/types.ts';
import { NumberBox, SliderRow, cx, tip } from './kit.tsx';
import { Icon, NODE_ICONS } from './icons.tsx';

type Point = [number, number];
type Ease = NonNullable<FollowTrack['ease']>;
type Framing = NonNullable<PathPreset['framing']>;

const seconds = (value: number) => `${value.toFixed(1)} 秒`;

/** A smooth line through points for an SVG path (each stretch a cubic curve, Catmull-Rom style). */
function smoothPath(points: Point[], closed: boolean): string {
  const count = points.length;
  if (count < 2) return '';
  const at = (index: number) => (closed ? points[(index + count) % count] : points[Math.min(Math.max(index, 0), count - 1)]);
  const f = (value: number) => Math.round(value * 10) / 10;
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let index = 0; index < (closed ? count : count - 1); index += 1) {
    const [p0, p1, p2, p3] = [at(index - 1), at(index), at(index + 1), at(index + 2)];
    d += ` C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  return closed ? `${d} Z` : d;
}

/** Scales and centres points into a box, the same scale both ways, with the point of interest included. */
function fit(points: Point[], focus: Point, width: number, height: number, pad: number): { points: Point[]; focus: Point } {
  const all = [...points, focus];
  const xs = all.map((point) => point[0]);
  const ys = all.map((point) => point[1]);
  const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((width - 2 * pad) / Math.max(right - left, 1e-6), (height - 2 * pad) / Math.max(bottom - top, 1e-6));
  const dx = (width - (right - left) * scale) / 2 - left * scale;
  const dy = (height - (bottom - top) * scale) / 2 - top * scale;
  const place = ([x, y]: Point): Point => [x * scale + dx, y * scale + dy];
  return { points: points.map(place), focus: place(focus) };
}

/** A camera 8 m back and 2.5 m up from what it looks at: what every move's picture is drawn around. */
const SAMPLE: PathAnchor = { origin: [0, 2.5, 8], focus: [0, 0, 0], radius: Math.hypot(2.5, 8) };
const ICON_W = 72;
const ICON_H = 36;

/** Each move drawn from slightly above (moves that climb or fly over are drawn from the side), with where it starts and what it looks at. */
const PICTURES = new Map(
  MOVES.map((move) => {
    const { points, closed } = movePoints({ id: move.id }, SAMPLE);
    const sideways = move.family === 'lift' || move.family === 'sky';
    const project = ([x, y, z]: Vec3): Point => (sideways ? [z, -y] : [x, 0.45 * z - y]);
    const placed = fit(points.map(project), project(SAMPLE.focus), ICON_W, ICON_H, 6);
    return [move.id, { d: smoothPath(placed.points, closed), start: placed.points[0], focus: placed.focus }];
  }),
);

function MovePicture({ move, active }: { move: MoveInfo; active: boolean }) {
  const picture = PICTURES.get(move.id);
  if (!picture) return null;
  return (
    <svg viewBox={`0 0 ${ICON_W} ${ICON_H}`} aria-hidden className="h-11 w-full">
      <circle cx={picture.focus[0]} cy={picture.focus[1]} r={2} className="fill-none stroke-white/35" strokeWidth={1} />
      <path d={picture.d} fill="none" strokeWidth={1.4} strokeDasharray="2.5 2.5" className={active ? 'stroke-accent' : 'stroke-white/45'} />
      <circle cx={picture.start[0]} cy={picture.start[1]} r={2} className="fill-white/40" />
      <circle r={2.6} className={active ? 'fill-accent' : 'fill-white'}>
        <animateMotion dur={`${Math.max(2, move.seconds / 3).toFixed(1)}s`} repeatCount="indefinite" path={picture.d} />
      </circle>
    </svg>
  );
}

export const EASES: [Ease, string][] = [
  ['linear', '匀速'],
  ['in', '渐快'],
  ['out', '渐慢'],
  ['inout', '两头缓'],
  ['smooth', '柔和'],
];

/** How far along the route against time, with a dot keeping time. */
export function EasePicture({ ease, active }: { ease: Ease; active: boolean }) {
  const steps = 24;
  const points = Array.from({ length: steps + 1 }, (_, index): Point => [4 + (index / steps) * 40, 26 - eased(ease, index / steps) * 22]);
  const d = `M${points.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L')}`;
  return (
    <svg viewBox="0 0 48 30" aria-hidden className="h-7 w-full">
      <path d={d} fill="none" strokeWidth={1.4} className={active ? 'stroke-accent' : 'stroke-white/45'} />
      <circle r={2.2} className={active ? 'fill-accent' : 'fill-white'}>
        <animateMotion dur="2s" repeatCount="indefinite" path={d} />
      </circle>
    </svg>
  );
}

function Points({ route, selection }: { route: RouteInfo; selection: string }) {
  const onPoint = route.points.some((point) => point.id === selection);
  return (
    <div className="grid gap-0.5 rounded-lg bg-field p-1">
      <button
        type="button"
        onClick={() => stage()?.select(route.rider)}
        className={cx('flex h-7 items-center gap-2 rounded-md px-1.5 text-xs', selection === route.rider ? 'bg-white/10 text-white' : 'text-dim hover:text-white')}
      >
        <Icon name={route.riderType === 'waypoint' ? 'waypoint' : NODE_ICONS[route.riderType]} size={14} />
        <span className="truncate">{route.riderName}</span>
      </button>
      <div className="thin-scroll grid max-h-44 gap-0.5 overflow-y-auto">
        {route.points.map((point, index) => (
          <button
            key={point.id}
            type="button"
            aria-pressed={selection === point.id}
            onClick={() => {
              stage()?.select(point.id);
              stage()?.setTime(point.time);
            }}
            className={cx('flex h-7 shrink-0 items-center gap-2 rounded-md pl-6 pr-1.5 text-xs', selection === point.id ? 'bg-white/10 text-white' : 'text-dim hover:text-white')}
          >
            <Icon name="waypoint" size={12} />
            <span>机位点 {index + 1}</span>
            <span className="ml-auto tabular-nums">{seconds(point.time)}</span>
          </button>
        ))}
      </div>
      <div className="flex gap-1 pt-0.5">
        <button
          type="button"
          onClick={() => stage()?.addRoutePoint(route.rider)}
          {...tip('在路径上相机此刻所在的位置加一个机位点，再拖动它改路线')}
          className="flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-white/6 text-xs text-white/90 hover:bg-white/12"
        >
          <Icon name="plus" size={14} />
          在播放头加机位点
        </button>
        {onPoint && (
          <button
            type="button"
            aria-label="删掉这个机位点"
            {...tip('删掉这个机位点')}
            onClick={() => stage()?.remove(selection)}
            className="grid size-7 place-items-center rounded-md bg-white/6 text-white/90 hover:bg-white/12"
          >
            <Icon name="trash" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

function Timing({ route }: { route: RouteInfo }) {
  const duration = useUi((s) => s.duration);
  const set = (changes: Parameters<NonNullable<ReturnType<typeof stage>>['setRoute']>[1], done = true) => stage()?.setRoute(route.rider, changes, done);
  const span = route.end - route.start;
  return (
    <>
      <div className="flex gap-1">
        <NumberBox label="开始" unit="秒" min={0} max={Math.max(0, duration - 0.1)} value={route.start} onChange={(start, done) => set({ start, end: Math.min(duration, start + span) }, done)} />
        <div role="group" aria-label="播放方式" className="flex gap-1">
          {(
            [
              ['bounce', '往返', '走到头再原路回来，回程和去程一样快，所以总时长翻倍'],
              ['repeat', '循环', '走完后从头再走，直到时间轴结束'],
            ] as const
          ).map(([key, label, hint]) => (
            <button
              key={key}
              type="button"
              aria-pressed={route[key]}
              {...tip(hint)}
              onClick={() => set({ [key]: !route[key] })}
              className={cx('h-8 rounded-lg px-2.5 text-xs', route[key] ? 'bg-white/14 text-white' : 'bg-field text-dim hover:text-white')}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <SliderRow label="时长" value={span} min={0.1} max={Math.max(0.1, duration - route.start)} step={0.1} format={seconds} onChange={(value, done) => set({ end: route.start + value }, done)} />
    </>
  );
}

function Look({ route }: { route: RouteInfo }) {
  const tree = useUi((s) => s.tree);
  const value = route.look.kind === 'aim' ? route.look.id : `@${route.look.kind}`;
  const targets = tree.filter((item) => item.id !== route.rider && !['camera', 'light', 'path', 'waypoint'].includes(item.type));
  return (
    <label className="flex h-8 items-center gap-2 rounded-lg bg-field px-2 text-xs">
      <span className="shrink-0 text-dim">看向</span>
      <select
        aria-label="看向"
        value={value}
        onChange={(event) => {
          const next = event.target.value;
          stage()?.setLook(route.rider, next === '@path' ? { kind: 'path' } : next === '@keep' ? { kind: 'keep' } : { kind: 'aim', id: next });
        }}
        className="min-w-0 flex-1 bg-transparent text-right text-white outline-none"
      >
        <option value="@path">沿路径方向</option>
        <option value="@keep">保持现在的朝向</option>
        {targets.length > 0 && (
          <optgroup label="一直对着">
            {targets.map((item) => (
              <option key={item.id} value={item.id}>
                {'　'.repeat(Math.min(item.depth, 4))}
                {item.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </label>
  );
}

function Eases({ route }: { route: RouteInfo }) {
  return (
    <div role="radiogroup" aria-label="快慢" className="grid grid-cols-5 gap-1">
      {EASES.map(([ease, label]) => (
        <button
          key={ease}
          type="button"
          role="radio"
          aria-checked={route.ease === ease}
          onClick={() => stage()?.setRoute(route.rider, { ease })}
          className={cx('grid gap-0.5 rounded-lg p-1 text-[11px]', route.ease === ease ? 'bg-white/12 text-white ring-1 ring-accent/60' : 'bg-field text-dim hover:text-white')}
        >
          <EasePicture ease={ease} active={route.ease === ease} />
          <span className="truncate">{label}</span>
        </button>
      ))}
    </div>
  );
}

const FRAMINGS: [Framing, string][] = [
  ['close', '近'],
  ['medium', '中'],
  ['wide', '远'],
];

function Presets({ camera, route }: { camera: string; route: RouteInfo | undefined }) {
  const active = route?.preset ?? null;
  // Changing a move that knows what it was built around rebuilds it at once; otherwise the choice waits for the next move picked.
  const live = active !== null && route?.anchored === true;
  const [choice, setChoice] = useState<{ intensity: number; framing: Framing }>({ intensity: 1, framing: 'medium' });
  useEffect(() => {
    if (active) setChoice({ intensity: active.intensity ?? 1, framing: active.framing ?? 'medium' });
  }, [active?.id, active?.intensity, active?.framing]);
  const restyle = (changes: Partial<typeof choice>, done: boolean) => {
    setChoice((current) => ({ ...current, ...changes }));
    if (live && route) stage()?.restyleMove(route.rider, changes, done);
  };
  const pick = (id: MoveId) =>
    void applyMove(camera, { id, ...(choice.intensity !== 1 ? { intensity: choice.intensity } : {}), ...(choice.framing !== 'medium' ? { framing: choice.framing } : {}) });
  return (
    <div className="grid gap-2">
      <div className="flex h-4 items-center justify-between text-xs font-medium text-dim">
        <span>运镜预设</span>
        <span className="text-[11px] font-normal">{live ? '调力度、取景会重建路径' : '点一个，相机就沿它走'}</span>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {MOVES.map((move) => (
          <button
            key={move.id}
            type="button"
            aria-pressed={active?.id === move.id}
            onClick={() => pick(move.id)}
            {...tip(`${move.label}，约 ${move.seconds} 秒${move.facing === 'focus' ? '，一直对着目标' : move.facing === 'ahead' ? '，朝着前进方向' : ''}`)}
            className={cx('grid min-w-0 gap-0.5 rounded-lg p-1 text-[11px]', active?.id === move.id ? 'bg-white/12 text-white ring-1 ring-accent/60' : 'bg-field text-dim hover:bg-white/8 hover:text-white')}
          >
            <MovePicture move={move} active={active?.id === move.id} />
            <span className="truncate">{move.label}</span>
          </button>
        ))}
      </div>
      <SliderRow label="力度" value={choice.intensity} min={0.25} max={2} step={0.05} format={(value) => `${value.toFixed(2)}×`} onChange={(intensity, done) => restyle({ intensity }, done)} />
      <div role="radiogroup" aria-label="取景" className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-xs text-dim">取景</span>
        {FRAMINGS.map(([framing, label]) => (
          <button
            key={framing}
            type="button"
            role="radio"
            aria-checked={choice.framing === framing}
            onClick={() => restyle({ framing }, true)}
            className={cx('h-8 flex-1 rounded-lg text-xs', choice.framing === framing ? 'bg-white/14 text-white' : 'bg-field text-dim hover:text-white')}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Everything about a selected camera's (or other traveller's) route; for a camera without one, the moves to give it one. */
export function MovePanel({ values }: { values: NodeValues }) {
  const route = values.route;
  const camera = route ? (route.riderType === 'camera' ? route.rider : null) : values.type === 'camera' ? values.id : null;
  if (!route && !camera) return null;
  return (
    <div role="group" aria-label="运镜" className="grid gap-2">
      <div className="flex h-4 items-center justify-between text-xs font-medium text-dim">
        <span>运镜</span>
        {route && (
          <span className="rounded bg-accent/12 px-1.5 text-[11px] tabular-nums text-accent">
            {route.start.toFixed(1)}–{route.end.toFixed(1)} 秒
          </span>
        )}
      </div>
      {route && (
        <>
          <Points route={route} selection={values.id} />
          <Timing route={route} />
          {route.fov !== null && (
            <SliderRow label="视角" value={route.fov} min={10} max={150} step={1} format={(value) => `${Math.round(value)}°`} onChange={(fov, done) => stage()?.setFov(route.rider, fov, done)} />
          )}
          <Look route={route} />
          <Eases route={route} />
        </>
      )}
      {camera && <Presets camera={camera} route={route} />}
    </div>
  );
}

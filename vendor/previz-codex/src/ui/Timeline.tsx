/** The timeline: transport, the time ruler with its playhead, and the shots when previewing. */
import { useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { setShotChip, stage, toast } from '../app/controller.ts';
import { timelineHeight, ui, useUi } from '../app/store.ts';
import type { Chip } from '../app/store.ts';
import type { ShotInfo } from '../engine/StageEngine.ts';
import { Floating, cx, tip, useElementSize } from './kit.tsx';
import { Icon } from './icons.tsx';
import { EASES, EasePicture } from './MovePanel.tsx';

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const LABEL_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const BADGE = 34;
/** No shot gets shorter than this by dragging its edges. */
const SHORTEST_SHOT = 0.1;

const clock = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A place where shots begin or end; a cut shared by two shots is one edge. */
interface Edge {
  time: number;
  /** Indexes of the shots that end here, and of those that start here. */
  ends: number[];
  starts: number[];
}

function edgesOf(shots: ShotInfo[]): Edge[] {
  const edges: Edge[] = [];
  const at = (time: number) => {
    let edge = edges.find((item) => Math.abs(item.time - time) < 1e-6);
    if (!edge) edges.push((edge = { time, ends: [], starts: [] }));
    return edge;
  };
  shots.forEach((shot, index) => {
    at(shot.start).starts.push(index);
    at(shot.end).ends.push(index);
  });
  return edges;
}

/** How far an edge can travel without a shot vanishing or two shots overlapping. */
function limitsOf(shots: ShotInfo[], edge: Edge, duration: number): [number, number] {
  let low = 0;
  let high = duration;
  shots.forEach((shot, index) => {
    if (edge.ends.includes(index)) low = Math.max(low, shot.start + SHORTEST_SHOT);
    else if (edge.starts.includes(index)) high = Math.min(high, shot.end - SHORTEST_SHOT);
    else if (shot.end <= edge.time + 1e-6) low = Math.max(low, shot.end);
    else if (shot.start >= edge.time - 1e-6) high = Math.min(high, shot.start);
  });
  return [low, high];
}

/** The shots with one edge moved. */
const moved = (shots: ShotInfo[], edge: Edge, time: number): ShotInfo[] =>
  shots.map((shot, index) => (edge.ends.includes(index) ? { ...shot, end: time } : edge.starts.includes(index) ? { ...shot, start: time } : shot));

/** The film-mode row of shots: click one to point the agent at it, drag an edge to move a cut. */
function Shots({ shots, duration, width, pointed }: { shots: ShotInfo[]; duration: number; width: number; pointed: Chip | undefined }) {
  const row = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ edge: Edge; time: number; pointer: number } | null>(null);
  const shown = drag ? moved(shots, drag.edge, drag.time) : shots;
  const timeAt = (clientX: number, edge: Edge) => {
    const rect = row.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return edge.time;
    const [low, high] = limitsOf(shots, edge, duration);
    return Math.round(Math.min(high, Math.max(low, ((clientX - rect.left) / rect.width) * duration)) * 100) / 100;
  };
  const release = () => {
    if (!drag) return;
    setDrag(null);
    if (Math.abs(drag.time - drag.edge.time) < 1e-6) return;
    const problem = stage()?.setShots(moved(shots, drag.edge, drag.time).map(({ cameraName: _name, ...shot }) => shot));
    if (problem) toast(problem, 'error');
  };
  const isPointed = (shot: ShotInfo) =>
    pointed?.ref === shot.camera && (pointed.start === undefined || shots.filter((item) => item.camera === shot.camera).length === 1 || Math.abs(pointed.start - shot.start) < 1e-6);

  return (
    <div ref={row} aria-label="镜头" className="group/shots absolute left-0 right-0 top-[22px] h-8">
      {shown.map((shot) => (
        <button
          key={`${shot.camera}-${shot.start}`}
          type="button"
          aria-label={`${shot.name ?? shot.cameraName}，${clock(shot.end - shot.start)}`}
          aria-pressed={isPointed(shot)}
          onClick={() => setShotChip(shot.camera, shot.name ?? shot.cameraName, shot.start, shot.end)}
          className="absolute top-0 flex h-8 items-center gap-1.5 overflow-hidden rounded-md bg-white px-1.5 text-black"
          style={{ left: (shot.start / duration) * width, width: Math.max(8, ((shot.end - shot.start) / duration) * width - 2) }}
        >
          <Icon name="camera" size={14} className="shrink-0" />
          <span className="min-w-0 flex-1 text-center leading-none">
            <span className="block truncate text-xs leading-[14px]">{shot.name ?? shot.cameraName}</span>
            <span className="block truncate font-mono text-[10px] leading-3 opacity-60">
              {clock(shot.start)} – {clock(shot.end)}
            </span>
          </span>
        </button>
      ))}
      {edgesOf(shots).map((edge) => {
        const active = drag?.edge.time === edge.time;
        const time = active ? drag.time : edge.time;
        const names = [...edge.ends, ...edge.starts].map((index) => shots[index].name ?? shots[index].cameraName);
        return (
          <button
            key={edge.time}
            type="button"
            aria-label={`切点 ${time.toFixed(2)} 秒（${names.join(' / ')}）`}
            {...tip(`拖动改切点 · ${time.toFixed(2)}s`, { above: true })}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.setPointerCapture(event.pointerId);
              setDrag({ edge, time: edge.time, pointer: event.pointerId });
            }}
            onPointerMove={(event) => drag?.pointer === event.pointerId && setDrag({ ...drag, time: timeAt(event.clientX, drag.edge) })}
            onPointerUp={release}
            onPointerCancel={() => setDrag(null)}
            className={cx(
              'absolute top-0 z-10 flex h-8 w-2 -translate-x-1/2 cursor-ew-resize justify-center opacity-0 transition-opacity group-hover/shots:opacity-100',
              active && 'opacity-100',
            )}
            style={{ left: (time / duration) * width }}
          >
            <span className={cx('h-full w-0.5 rounded-full', active ? 'bg-playhead' : 'bg-accent')} />
          </button>
        );
      })}
    </div>
  );
}

function Ruler({ duration, width }: { duration: number; width: number }) {
  const perSecond = width / duration;
  const labelStep = LABEL_STEPS.find((step) => step * perSecond >= 110) ?? LABEL_STEPS[LABEL_STEPS.length - 1];
  const dotStep = labelStep / 4;
  const marks = [];
  for (let index = 0; index * dotStep <= duration + 1e-6; index += 1) {
    const time = index * dotStep;
    const left = time * perSecond;
    if (index % 4 === 0) {
      const edge = time === 0 ? 'translate-x-0' : left > width - 12 ? '-translate-x-full' : '-translate-x-1/2';
      marks.push(
        <span key={index} className={cx('absolute top-0 text-xs leading-[14px] text-white/30', edge)} style={{ left }}>
          {time}s
        </span>,
      );
    } else {
      marks.push(<span key={index} className="absolute top-1.5 size-0.5 -translate-x-1/2 rounded-full bg-white/30" style={{ left }} />);
    }
  }
  return <div className="pointer-events-none relative h-[14px]">{marks}</div>;
}

export function Timeline() {
  const open = useUi((s) => s.timelineOpen);
  const mode = useUi((s) => s.mode);
  const time = useUi((s) => s.time);
  const duration = useUi((s) => s.duration);
  const playing = useUi((s) => s.playing);
  const speed = useUi((s) => s.speed);
  const zoom = useUi((s) => s.zoom);
  const shots = useUi((s) => s.shots);
  const keyTimes = useUi((s) => s.keyTimes);
  const route = useUi((s) => s.values?.route);
  const selection = useUi((s) => s.selection);
  const readOnly = useUi((s) => s.readOnly);
  const moving = useUi((s) => s.moving);
  // Which stretch between two points the transition popover was opened from: every stretch of a route shares one ease.
  const [transition, setTransition] = useState<string | null>(null);
  const transitionButton = useRef<HTMLButtonElement | null>(null);
  const chips = useUi((s) => s.chips);
  const scroller = useRef<HTMLDivElement>(null);
  const speedButton = useRef<HTMLButtonElement>(null);
  const seeking = useRef(false);
  const [speedOpen, setSpeedOpen] = useState(false);
  const view = useElementSize(scroller);
  if (!open) return null;

  const width = Math.max(1, view.width * zoom);
  const playheadX = (time / duration) * width;
  const seek = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    stage()?.setTime(((event.clientX - rect.left) / rect.width) * duration);
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 1 : 0.1;
    if (event.key === 'ArrowRight') stage()?.setTime(time + step);
    else if (event.key === 'ArrowLeft') stage()?.setTime(time - step);
    else if (event.key === 'Home') stage()?.setTime(0);
    else if (event.key === 'End') stage()?.setTime(duration);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  const pointed = chips.find((chip) => chip.kind === 'shot');

  return (
    <div className="absolute bottom-0 left-0 right-0 z-10 border-t border-white/8 bg-bar" style={{ height: timelineHeight({ timelineOpen: open, mode }) }}>
      <div className="relative mx-3 mt-3 flex h-7 items-center gap-2">
        <button
          type="button"
          aria-label={playing ? '暂停' : '播放'}
          aria-pressed={playing}
          {...tip(playing ? '暂停 · 空格' : '播放 · 空格', { above: true })}
          onClick={() => stage()?.setPlaying(!playing)}
          className="grid size-7 place-items-center rounded-lg bg-white/4 text-white hover:bg-white/10"
        >
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <button
          ref={speedButton}
          type="button"
          aria-label="播放速度"
          aria-expanded={speedOpen}
          onClick={() => setSpeedOpen(!speedOpen)}
          className="h-7 min-w-7 rounded-lg px-1 text-xs text-white/90 hover:bg-white/10"
        >
          {speed}x
        </button>
        <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 font-mono text-xs tabular-nums text-white/90">
          {clock(time)} / {clock(duration)}
        </span>
        <span className="flex-1" />
        {mode === 'stage' && !readOnly && (
          <>
            <button
              type="button"
              aria-label="在播放头加机位点"
              {...tip(route ? `在 ${time.toFixed(1)} 秒处给「${route.riderName}」的路径加一个机位点` : '先选一台沿路径运动的相机', { above: true })}
              disabled={!route}
              onClick={() => stage()?.addRoutePoint()}
              className="grid size-7 place-items-center rounded-lg text-white/85 hover:bg-white/10 disabled:pointer-events-none disabled:opacity-35"
            >
              <Icon name="plus" size={16} />
            </button>
            <span aria-hidden className="h-5 w-px bg-white/10" />
          </>
        )}
        <input
          type="range"
          aria-label="时间轴缩放"
          min={1}
          max={4}
          step={0.1}
          value={zoom}
          onChange={(event) => ui.set({ zoom: Number(event.target.value) })}
          className="zoom-range"
          style={{ '--fill': `${((zoom - 1) / 3) * 100}%` } as CSSProperties}
        />
      </div>
      <div ref={scroller} className="thin-scroll absolute bottom-0 left-3 right-3 top-12 overflow-x-auto overflow-y-hidden">
        <div
          role="slider"
          tabIndex={0}
          aria-label="播放进度"
          aria-valuemin={0}
          aria-valuemax={duration}
          aria-valuenow={Math.round(time * 100) / 100}
          aria-valuetext={`${time.toFixed(1)} 秒`}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => {
            if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            seeking.current = true;
            seek(event);
          }}
          onPointerMove={(event) => seeking.current && seek(event)}
          onPointerUp={() => (seeking.current = false)}
          onPointerCancel={() => (seeking.current = false)}
          className="relative h-full cursor-pointer outline-none"
          style={{ width }}
        >
          <Ruler duration={duration} width={width} />
          {mode === 'film' && <Shots shots={shots} duration={duration} width={width} pointed={pointed} />}
          {mode === 'stage' &&
            keyTimes.map((key) => (
              <span key={key} aria-hidden className="pointer-events-none absolute top-[17px] size-[7px] rotate-45 rounded-[1px] bg-accent" style={{ left: (key / duration) * width - 3.5 }} />
            ))}
          {mode === 'stage' && !moving && (
            <p className="pointer-events-none absolute left-0 right-0 top-[26px] text-center text-[11px] text-white/35">
              还没有东西在动：给相机选个运镜、让角色做个动作，或者载入带动画的 GLB。
            </p>
          )}
          {mode === 'stage' && route && (
            <>
              <span
                aria-hidden
                className={cx('pointer-events-none absolute top-[19px] h-[3px] rounded-full', transition ? 'bg-accent/70' : 'bg-accent/35')}
                style={{ left: (route.start / duration) * width, width: ((Math.min(route.end, duration) - route.start) / duration) * width }}
              />
              {!readOnly &&
                route.points.slice(0, -1).map((from, index) => {
                  const to = route.points[index + 1];
                  const key = `${from.id}-${to.id}`;
                  const left = (Math.min(from.time, duration) / duration) * width;
                  const right = (Math.min(to.time, duration) / duration) * width;
                  return (
                    <span key={key} className="group/transition absolute top-[10px] h-5" style={{ left, width: Math.max(0, right - left) }}>
                      <button
                        type="button"
                        aria-label={`改 ${from.time.toFixed(1)} 秒到 ${to.time.toFixed(1)} 秒的转场`}
                        aria-expanded={transition === key}
                        {...tip('转场：改这条运镜的快慢', { above: true })}
                        onClick={(event) => {
                          transitionButton.current = event.currentTarget;
                          setTransition(transition === key ? null : key);
                        }}
                        className={cx(
                          'absolute left-1/2 top-1/2 z-10 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-md outline-none transition-opacity',
                          transition === key ? 'bg-accent text-black opacity-100' : 'border border-accent bg-bar text-accent opacity-0 focus-visible:opacity-100 group-hover/transition:opacity-100',
                        )}
                      >
                        <Icon name="ease" size={14} />
                      </button>
                    </span>
                  );
                })}
              {route.points.map((point, index) => (
                <button
                  key={point.id}
                  type="button"
                  aria-label={`机位点 ${index + 1}，${point.time.toFixed(1)} 秒`}
                  onClick={() => {
                    stage()?.select(point.id);
                    stage()?.setTime(point.time);
                  }}
                  className={cx('absolute top-[15px] size-[11px] -translate-x-1/2 rounded-full border-2 border-bar', selection === point.id ? 'bg-white' : 'bg-accent hover:bg-white')}
                  style={{ left: (Math.min(point.time, duration) / duration) * width }}
                />
              ))}
            </>
          )}
          <div className="pointer-events-none absolute bottom-0 top-0 w-px bg-playhead" style={{ left: playheadX }} />
          <span
            className="pointer-events-none absolute top-0 rounded bg-playhead text-center font-mono text-[10px] leading-[14px] text-black"
            style={{ width: BADGE, left: Math.max(0, Math.min(width - BADGE, playheadX - BADGE / 2)) }}
          >
            {time.toFixed(1)}s
          </span>
        </div>
      </div>
      {transition && route && !readOnly && (
        <Floating anchor={transitionButton} placement="above-start" gap={8} onClose={() => setTransition(null)} label="转场" className="rounded-2xl">
          <div className="w-[300px] p-3">
            <p className="pb-2.5 text-xs text-dim">转场 · {route.riderName}</p>
            <div role="radiogroup" aria-label="转场快慢" className="grid grid-cols-5 gap-1">
              {EASES.map(([ease, label]) => (
                <button
                  key={ease}
                  type="button"
                  role="radio"
                  aria-checked={route.ease === ease}
                  onClick={() => {
                    stage()?.setRoute(route.rider, { ease });
                    setTransition(null);
                  }}
                  className={cx('grid gap-0.5 rounded-lg p-1 text-[11px]', route.ease === ease ? 'bg-white/12 text-white ring-1 ring-accent/60' : 'bg-white/6 text-dim hover:text-white')}
                >
                  <EasePicture ease={ease} active={route.ease === ease} />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
        </Floating>
      )}
      {speedOpen && (
        <Floating anchor={speedButton} placement="above-start" gap={8} onClose={() => setSpeedOpen(false)} label="播放速度" className="rounded-xl">
          <div role="menu" className="w-[88px] p-1">
            {SPEEDS.map((item) => (
              <button
                key={item}
                type="button"
                role="menuitemradio"
                aria-checked={item === speed}
                onClick={() => {
                  stage()?.setSpeed(item);
                  setSpeedOpen(false);
                }}
                className={cx('flex h-7 w-full items-center rounded-md px-2 text-xs hover:bg-white/8', item === speed ? 'text-accent' : 'text-white/85')}
              >
                {item}x
              </button>
            ))}
          </div>
        </Floating>
      )}
    </div>
  );
}

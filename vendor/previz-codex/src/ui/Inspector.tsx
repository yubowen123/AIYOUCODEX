/** Position, scale and rotation of the selected object, plus the colour of single shapes. */
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { stage } from '../app/controller.ts';
import { useUi } from '../app/store.ts';
import type { NodeValues } from '../engine/StageEngine.ts';
import type { Motion } from '../protocol/types.ts';
import { ColorPicker } from './ColorPicker.tsx';
import { Floating, NumberBox, cx } from './kit.tsx';
import { Icon } from './icons.tsx';
import { MovePanel } from './MovePanel.tsx';

type Property = 'position' | 'scale' | 'rotation';
const AXES = ['X', 'Y', 'Z'] as const;

const show = (value: number) => String(Math.round(value * 1000) / 1000);

function NumberField({ id, property, axis, value }: { id: string; property: Property; axis: 0 | 1 | 2; value: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const scrub = useRef<{ x: number; value: number } | null>(null);
  const label = `${{ position: '位置', scale: '缩放', rotation: '旋转' }[property]} ${AXES[axis]}`;

  // Another object was selected while typing: drop the half-typed text.
  useEffect(() => setDraft(null), [id]);

  const apply = (text: string) => {
    const parsed = Number(text);
    if (text.trim() !== '' && Number.isFinite(parsed)) stage()?.setValue(id, property, axis, parsed);
  };
  const onScrubStart = (event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    scrub.current = { x: event.clientX, value };
  };
  const onScrubMove = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!scrub.current) return;
    // A tenth of a unit for every ten pixels of travel.
    const next = scrub.current.value + Math.round(event.clientX - scrub.current.x) * 0.01;
    stage()?.setValue(id, property, axis, Math.round(next * 100) / 100);
  };
  const onScrubEnd = () => {
    if (!scrub.current) return;
    scrub.current = null;
    stage()?.flushPendingEdit();
  };

  return (
    <label className="flex h-8 w-[69px] min-w-0 flex-1 items-center rounded-lg bg-field pr-2 text-xs">
      <span
        aria-hidden="true"
        onPointerDown={onScrubStart}
        onPointerMove={onScrubMove}
        onPointerUp={onScrubEnd}
        onPointerCancel={onScrubEnd}
        className="grid h-8 w-6 shrink-0 cursor-ew-resize place-items-center font-medium text-dim"
      >
        {AXES[axis]}
      </span>
      <input
        type="number"
        step={0.1}
        aria-label={label}
        title={label}
        value={draft ?? show(value)}
        onFocus={(event) => setDraft(event.currentTarget.value)}
        onChange={(event) => {
          setDraft(event.target.value);
          apply(event.target.value);
        }}
        onBlur={() => {
          setDraft(null);
          stage()?.flushPendingEdit();
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        className="w-full min-w-0 bg-transparent text-right tabular-nums text-white outline-none"
      />
    </label>
  );
}

function Triple({ id, property, title, values, locked }: { id: string; property: Property; title: string; values: [number, number, number]; locked?: boolean }) {
  return (
    <div role="group" aria-label={title}>
      <div className="flex h-4 items-center gap-1 text-xs font-medium text-dim">
        <span>{title}</span>
        {locked && <Icon name="lock" size={12} />}
      </div>
      <div className="mt-2 flex gap-1">
        {AXES.map((_, axis) => (
          <NumberField key={axis} id={id} property={property} axis={axis as 0 | 1 | 2} value={values[axis]} />
        ))}
      </div>
    </div>
  );
}

function ColorRow({ id, color }: { id: string; color: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div role="group" aria-label="颜色">
      <div className="h-4 text-xs font-medium text-dim">颜色</div>
      <button
        ref={button}
        type="button"
        aria-label={`颜色 ${color}，点击调整`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="mt-2 flex h-8 w-full items-center gap-2 rounded-lg bg-field px-2 text-xs"
      >
        <span className="size-4 shrink-0 rounded border border-white/15" style={{ background: color }} />
        <span className="uppercase tabular-nums">{color}</span>
      </button>
      {open && (
        <Floating anchor={button} placement="below-end" gap={8} onClose={() => setOpen(false)} label="调色板" className="overflow-hidden rounded-[20px]">
          <ColorPicker color={color} onChange={(next, done) => stage()?.setColor(id, next, done)} />
        </Floating>
      )}
    </div>
  );
}

/** Whether a mesh ripples as water. Left alone, its name decides; ticking or unticking settles it. */
function WaterRow({ id, water }: { id: string; water: NonNullable<NodeValues['water']> }) {
  const hint = water.moving ? '它自己有动画，动画优先，不起伏' : water.byName ? (water.on ? '名字像水面，自动起伏' : '名字不像水面，默认不动') : water.on ? '已设为水面' : '已设为不起伏';
  return (
    <div role="group" aria-label="水面" className="grid gap-2">
      <div className="flex h-4 items-center justify-between text-xs font-medium text-dim">
        <span>水面</span>
        {!water.byName && (
          <button type="button" onClick={() => stage()?.setWater(id, null)} className="hover:text-white">
            按名字判断
          </button>
        )}
      </div>
      <label className={cx('flex h-8 items-center gap-2 rounded-lg bg-field px-2 text-xs', water.moving && 'opacity-50')}>
        <input type="checkbox" aria-label="随时间起伏" checked={water.on} disabled={water.moving} onChange={(event) => stage()?.setWater(id, event.target.checked)} className="accent-white" />
        <span className="shrink-0 text-white">起伏</span>
        <span className="min-w-0 flex-1 truncate text-right text-dim">{hint}</span>
      </label>
    </div>
  );
}

const MODES = [
  ['loop', '循环'],
  ['once', '一次'],
  ['hold', '定格'],
] as const;

/** What a character does: which clip, and how it plays over the timeline. */
function MotionRow({ id, character }: { id: string; character: NonNullable<NodeValues['character']> }) {
  const { clips, motion } = character;
  const pose = clips.find((clip) => clip.name === motion?.clip)?.pose ?? false;
  const set = (next: Motion | null, done = true) => stage()?.setMotion(id, next, done);
  const mode = motion?.hold !== undefined ? 'hold' : motion?.loop === false ? 'once' : 'loop';
  return (
    <div role="group" aria-label="动作" className="grid gap-2">
      <div className="h-4 text-xs font-medium text-dim">动作</div>
      <select
        aria-label="动作片段"
        value={motion?.clip ?? ''}
        onChange={(event) => set(event.target.value ? { clip: event.target.value } : null)}
        className="h-8 w-full rounded-lg bg-field px-2 text-xs text-white outline-none"
      >
        <option value="">静止</option>
        {clips.map((clip) => (
          <option key={clip.name} value={clip.name}>
            {clip.pose ? `${clip.label}（姿势）` : clip.label}
          </option>
        ))}
      </select>
      {motion && !pose && (
        <>
          <div role="radiogroup" aria-label="播放方式" className="flex gap-1">
            {MODES.map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => {
                  const { loop: _loop, hold: _hold, ...rest } = motion;
                  set(value === 'loop' ? rest : value === 'once' ? { ...rest, loop: false } : { ...rest, hold: motion.hold ?? 0.5 });
                }}
                className={cx('h-8 flex-1 rounded-lg text-xs', mode === value ? 'bg-white/14 text-white' : 'bg-field text-dim hover:text-white')}
              >
                {label}
              </button>
            ))}
          </div>
          {mode === 'hold' ? (
            <label className="flex h-8 items-center gap-2 rounded-lg bg-field px-2 text-xs">
              <span className="shrink-0 text-dim">位置</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                aria-label="定格在片段的哪里"
                value={motion.hold ?? 0}
                onChange={(event) => set({ ...motion, hold: Number(event.target.value) }, false)}
                onPointerUp={(event) => set({ ...motion, hold: Number(event.currentTarget.value) })}
                onKeyUp={(event) => set({ ...motion, hold: Number(event.currentTarget.value) })}
                className="min-w-0 flex-1 accent-white"
              />
            </label>
          ) : (
            <div className="flex gap-1">
              <NumberBox label="开始" unit="秒" min={0} value={motion.start ?? 0} onChange={(start, done) => set({ ...motion, start }, done)} />
              <NumberBox label="速度" unit="×" min={0.1} value={motion.speed ?? 1} onChange={(speed, done) => set({ ...motion, speed }, done)} />
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function Inspector() {
  const values = useUi((s) => s.values);
  if (!values) return null;
  return (
    <section aria-label="对象属性" className="thin-scroll min-h-0 flex-1 overflow-y-auto border-t border-white/6 p-3">
      <div className="grid gap-3">
        <MovePanel values={values} />
        {values.character && <MotionRow id={values.id} character={values.character} />}
        {values.color && <ColorRow id={values.id} color={values.color} />}
        {values.light && (
          <fieldset className="grid gap-2 rounded-lg bg-white/5 p-2 text-xs">
            <label className="flex items-center justify-between">光色
              <input type="color" value={values.light.color} onChange={e=>stage()?.setLight(values.id,{color:e.target.value},false)} onBlur={()=>stage()?.flushPendingEdit()} />
            </label>
            <NumberBox label="光强" unit={values.light.kind==='directional'?'lx':'cd'} min={0} value={values.light.intensity} onChange={(intensity,done)=>stage()?.setLight(values.id,{intensity},done)} />
            <input aria-label="调节光强" type="range" min="0" max={Math.max(values.light.kind==='directional'?8:600,values.light.intensity)} step="0.05" value={values.light.intensity} onChange={e=>stage()?.setLight(values.id,{intensity:e.target.valueAsNumber},false)} onPointerUp={()=>stage()?.flushPendingEdit()} onBlur={()=>stage()?.flushPendingEdit()} />
            <label className="flex items-center justify-between">投射阴影
              <input type="checkbox" checked={values.light.castShadow} onChange={e=>stage()?.setLight(values.id,{castShadow:e.target.checked})}/>
            </label>
            <p className="text-[11px] leading-relaxed text-white/60">{values.light.kind==='directional' ? '旋转平行光改变入射方向，移动灯位不改变照射方向。' : values.light.kind==='spot' ? '移动光源调整距离，旋转光源改变照射方向。' : '点光向四周照射，距离越远光线越弱。'}</p>
          </fieldset>
        )}
        {values.water && <WaterRow id={values.id} water={values.water} />}
        <Triple id={values.id} property="position" title="位置" values={values.position} />
        {values.type !== 'waypoint' && <Triple id={values.id} property="scale" title="缩放" values={values.scale} locked />}
        {values.type !== 'waypoint' && <Triple id={values.id} property="rotation" title="旋转" values={values.rotation} />}
      </div>
    </section>
  );
}

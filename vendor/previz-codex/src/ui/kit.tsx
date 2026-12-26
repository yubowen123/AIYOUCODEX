/** Small shared pieces: tooltips, floating panels, the dialog, toasts. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { LAYOUT, timelineHeight, ui, useUi } from '../app/store.ts';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';

export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/** A number in a field: applied as it is typed, a step in the history once the field is left. */
export function NumberBox({ label, unit, value, min, max, onChange }: { label: string; unit?: string; value: number; min: number; max?: number; onChange: (value: number, done: boolean) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const parse = (text: string) => {
    const parsed = Number(text);
    return text.trim() !== '' && Number.isFinite(parsed) && parsed >= min && (max === undefined || parsed <= max) ? parsed : null;
  };
  return (
    <label className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-lg bg-field px-2 text-xs">
      <span className="shrink-0 text-dim">{label}</span>
      <input
        type="number"
        step={0.1}
        min={min}
        max={max}
        aria-label={label}
        value={draft ?? String(Math.round(value * 1000) / 1000)}
        onFocus={(event) => setDraft(event.currentTarget.value)}
        onChange={(event) => {
          setDraft(event.target.value);
          const parsed = parse(event.target.value);
          if (parsed !== null) onChange(parsed, false);
        }}
        onBlur={(event) => {
          const parsed = parse(event.currentTarget.value);
          setDraft(null);
          onChange(parsed ?? value, true);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
        className="w-full min-w-0 bg-transparent text-right tabular-nums text-white outline-none"
      />
      {unit && <span className="shrink-0 text-dim">{unit}</span>}
    </label>
  );
}

/** A value on a slider with its reading: applied while dragging, a step in the history on letting go. */
export function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number, done: boolean) => void;
}) {
  return (
    <label className="flex h-8 items-center gap-2 rounded-lg bg-field px-2 text-xs">
      <span className="shrink-0 text-dim">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        aria-label={label}
        value={value}
        onChange={(event) => onChange(Number(event.target.value), false)}
        onPointerUp={(event) => onChange(Number(event.currentTarget.value), true)}
        onKeyUp={(event) => onChange(Number(event.currentTarget.value), true)}
        className="min-w-0 flex-1 accent-white"
      />
      <span className="w-14 shrink-0 text-right tabular-nums text-white">{format(value)}</span>
    </label>
  );
}

/** Where the 3D view sits: the space left between the side panels and above the timeline. */
export function useStageBox(): { left: number; right: number; bottom: number } {
  const mode = useUi((s) => s.mode);
  const leftOpen = useUi((s) => s.leftOpen);
  const rightOpen = useUi((s) => s.rightOpen);
  const rightWidth = useUi((s) => s.rightWidth);
  const timelineOpen = useUi((s) => s.timelineOpen);
  const stage = mode === 'stage';
  return {
    left: stage && leftOpen ? LAYOUT.leftWidth : 0,
    right: stage && rightOpen ? rightWidth : 0,
    bottom: timelineHeight({ timelineOpen, mode }),
  };
}

export function useElementSize(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

// ---------------------------------------------------------------- tooltips

let tipTimer = 0;

/** Props that show a tooltip for the element they are spread on. */
export function tip(text: string, options: { light?: boolean; above?: boolean } = {}) {
  return {
    onMouseEnter: (event: ReactMouseEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      window.clearTimeout(tipTimer);
      tipTimer = window.setTimeout(() => {
        ui.set({
          tip: { text, x: rect.left + rect.width / 2, y: options.above ? rect.top - 6 : rect.bottom + 6, below: !options.above, light: options.light === true },
        });
      }, 350);
    },
    onMouseLeave: () => {
      window.clearTimeout(tipTimer);
      if (ui.get().tip) ui.set({ tip: null });
    },
  };
}

export function TipLayer() {
  const state = useUi((s) => s.tip);
  if (!state) return null;
  const x = Math.min(Math.max(state.x, 70), window.innerWidth - 70);
  return createPortal(
    <div
      role="tooltip"
      className={cx(
        'pointer-events-none fixed z-[300] max-w-64 -translate-x-1/2 rounded-md px-2 py-1 text-xs leading-4 shadow-lg',
        state.light ? 'bg-white text-black' : 'bg-black/90 text-white',
        !state.below && '-translate-y-full',
      )}
      style={{ left: x, top: state.y }}
    >
      {state.text}
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- floating panels

export type Placement = 'below-start' | 'below-end' | 'below-center' | 'above-start' | 'above-end' | 'above-center';

/** A panel pinned to an anchor element. Closes on a press outside it or on Escape. */
export function Floating({
  anchor,
  placement,
  gap = 6,
  onClose,
  className,
  label,
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  placement: Placement;
  gap?: number;
  onClose: () => void;
  className?: string;
  label: string;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden' });

  useLayoutEffect(() => {
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const next: CSSProperties & { '--floating-height': string } = {
        '--floating-height': Math.max(0, (placement.startsWith('below')
          ? window.innerHeight - rect.bottom : rect.top) - gap - 12) + 'px',
      };
      if (placement.startsWith('below')) next.top = rect.bottom + gap;
      else next.bottom = window.innerHeight - rect.top + gap;
      if (placement.endsWith('start')) next.left = rect.left;
      else if (placement.endsWith('end')) next.right = window.innerWidth - rect.right;
      else {
        next.left = rect.left + rect.width / 2;
        next.transform = 'translateX(-50%)';
      }
      setStyle(next);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor, placement, gap]);

  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panel.current?.contains(target) || anchor.current?.contains(target)) return;
      onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', onPress, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onPress, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={panel} role="dialog" aria-label={label} className={cx('fixed z-[200] border border-white/5 bg-float shadow-2xl', className)} style={style}>
      {children}
    </div>,
    document.body,
  );
}

export function MenuItem({ icon, label, onClick, danger, disabled }: { icon?: IconName; label: string; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition-colors hover:bg-white/8 disabled:opacity-40 disabled:hover:bg-transparent',
        danger ? 'text-danger' : 'text-white/90',
      )}
    >
      {icon && <Icon name={icon} className="shrink-0 opacity-80" />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </button>
  );
}

// ---------------------------------------------------------------- dialog and toasts

export function DialogLayer() {
  const dialog = useUi((s) => s.dialog);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!dialog) return undefined;
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      ui.set({ dialog: null });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [dialog]);

  if (!dialog) return null;
  const close = () => ui.set({ dialog: null });
  const confirm = () => {
    close();
    dialog.onConfirm();
  };
  const button = 'h-9 flex-1 rounded-[10px] px-3 text-sm transition-colors';
  return createPortal(
    <div className="fixed inset-0 z-[250] grid place-items-center bg-black/60" onPointerDown={(event) => event.target === event.currentTarget && close()}>
      <div role="alertdialog" aria-label={dialog.title} className="w-[min(420px,calc(100vw-32px))] rounded-3xl border border-white/8 bg-sheet shadow-2xl">
        <p className="truncate px-6 pb-3 pt-6 text-lg font-medium leading-[26px]">{dialog.title}</p>
        <div className="max-h-[50vh] overflow-auto whitespace-pre-line break-words px-6 text-sm leading-[22px] select-text">{dialog.body}</div>
        <div className="flex items-center justify-end gap-2 px-6 pb-6 pt-5">
          {dialog.cancelLabel && (
            <button ref={first} type="button" onClick={close} className={cx(button, 'bg-white/5 hover:bg-white/10')}>
              {dialog.cancelLabel}
            </button>
          )}
          <button
            ref={dialog.cancelLabel ? undefined : first}
            type="button"
            onClick={confirm}
            className={cx(button, dialog.danger ? 'bg-danger hover:brightness-110' : 'bg-accent text-black hover:brightness-110')}
          >
            {dialog.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function ToastLayer() {
  const toasts = useUi((s) => s.toasts);
  if (toasts.length === 0) return null;
  return createPortal(
    <div className="pointer-events-none fixed left-1/2 top-[72px] z-[260] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={cx(
            'flex max-w-[560px] items-start gap-2 whitespace-pre-line rounded-xl border px-3.5 py-2 text-[13px] leading-5 shadow-xl',
            toast.tone === 'error' ? 'border-danger/40 bg-[#2b1a1b] text-white' : 'border-white/10 bg-[#202226] text-white/90',
          )}
        >
          {toast.tone === 'ok' && <Icon name="check" className="mt-0.5 shrink-0 text-accent" />}
          <span>{toast.text}</span>
        </div>
      ))}
    </div>,
    document.body,
  );
}

/** Square icon button used all over the chrome. */
export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  className,
  size = 16,
  tipAbove,
  buttonRef,
  pressed,
}: {
  icon: IconName;
  label: string;
  onClick?: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  size?: number;
  tipAbove?: boolean;
  buttonRef?: RefObject<HTMLButtonElement | null>;
  pressed?: boolean;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      {...tip(label, { above: tipAbove })}
      className={cx(
        'grid size-7 shrink-0 place-items-center rounded-lg transition-colors disabled:opacity-30',
        active ? 'bg-white text-black' : 'text-white/85 hover:bg-white/10 disabled:hover:bg-transparent',
        className,
      )}
    >
      <Icon name={icon} size={size} />
    </button>
  );
}

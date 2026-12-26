/** Drawing on top of the stage: the marked-up picture becomes an attachment of the request. */
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { addImageChip, stage } from '../app/controller.ts';
import { ui } from '../app/store.ts';
import { cx, tip } from './kit.tsx';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';

type Tool = 'select' | 'pen' | 'arrow' | 'ellipse' | 'rect' | 'text' | 'eraser';
type Point = { x: number; y: number };
type Mark =
  | { kind: 'pen'; points: Point[]; color: string; size: number }
  | { kind: 'arrow' | 'ellipse' | 'rect'; from: Point; to: Point; color: string; size: number }
  | { kind: 'text'; at: Point; text: string; color: string; size: number };

const TOOLS: [Tool, string, IconName][] = [
  ['select', '移动', 'cursor'],
  ['pen', '画笔', 'pencil'],
  ['arrow', '箭头', 'arrow'],
  ['ellipse', '圆形', 'circle'],
  ['rect', '方形', 'square'],
  ['text', '文字', 'text'],
  ['eraser', '橡皮', 'eraser'],
];
const SIZES: [number, string, IconName][] = [
  [2, '细', 'sizeS'],
  [4, '中', 'sizeM'],
  [7, '粗', 'sizeL'],
];
const COLORS = ['#ff3b30', '#ffcc00', '#1fd17a', '#2f6bff', '#ffffff', '#8a8a8a', '#000000'];
const MAX_EXPORT_WIDTH = 1600;
const fontOf = (size: number) => `600 ${12 + size * 3}px -apple-system, "PingFang SC", sans-serif`;

function paint(context: CanvasRenderingContext2D, mark: Mark): void {
  context.strokeStyle = mark.color;
  context.fillStyle = mark.color;
  context.lineWidth = mark.size;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  if (mark.kind === 'pen') {
    mark.points.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
    context.stroke();
  } else if (mark.kind === 'text') {
    context.font = fontOf(mark.size);
    context.textBaseline = 'top';
    context.fillText(mark.text, mark.at.x, mark.at.y);
  } else if (mark.kind === 'rect') {
    context.strokeRect(mark.from.x, mark.from.y, mark.to.x - mark.from.x, mark.to.y - mark.from.y);
  } else if (mark.kind === 'ellipse') {
    context.ellipse((mark.from.x + mark.to.x) / 2, (mark.from.y + mark.to.y) / 2, Math.abs(mark.to.x - mark.from.x) / 2, Math.abs(mark.to.y - mark.from.y) / 2, 0, 0, Math.PI * 2);
    context.stroke();
  } else {
    const angle = Math.atan2(mark.to.y - mark.from.y, mark.to.x - mark.from.x);
    const head = 10 + mark.size * 2;
    context.moveTo(mark.from.x, mark.from.y);
    context.lineTo(mark.to.x, mark.to.y);
    for (const side of [-1, 1]) {
      context.moveTo(mark.to.x, mark.to.y);
      context.lineTo(mark.to.x - head * Math.cos(angle + side * 0.5), mark.to.y - head * Math.sin(angle + side * 0.5));
    }
    context.stroke();
  }
}

function boundsOf(mark: Mark): [number, number, number, number] {
  const pad = 6 + mark.size;
  if (mark.kind === 'text') return [mark.at.x - pad, mark.at.y - pad, mark.at.x + mark.text.length * (12 + mark.size * 3) + pad, mark.at.y + 14 + mark.size * 3 + pad];
  const points = mark.kind === 'pen' ? mark.points : [mark.from, mark.to];
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}

const hits = (mark: Mark, point: Point) => {
  const [left, top, right, bottom] = boundsOf(mark);
  return point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
};

function shifted(mark: Mark, dx: number, dy: number): Mark {
  const move = (point: Point) => ({ x: point.x + dx, y: point.y + dy });
  if (mark.kind === 'pen') return { ...mark, points: mark.points.map(move) };
  if (mark.kind === 'text') return { ...mark, at: move(mark.at) };
  return { ...mark, from: move(mark.from), to: move(mark.to) };
}

export function AnnotateLayer({ width, height }: { width: number; height: number }) {
  const [tool, setTool] = useState<Tool>('pen');
  const [size, setSize] = useState(4);
  const [color, setColor] = useState(COLORS[0]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [draft, showDraft] = useState<Mark | null>(null);
  // The stroke in progress lives in a ref so that a burst of pointer events never works from a stale copy.
  const draftRef = useRef<Mark | null>(null);
  const setDraft = (next: Mark | null) => {
    draftRef.current = next;
    showDraft(next);
  };
  const [typing, setTyping] = useState<{ at: Point; text: string } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<{ moving: number; last: Point } | null>(null);
  const scale = Math.min(window.devicePixelRatio || 1, 2);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);
    for (const mark of marks) paint(context, mark);
    if (draft) paint(context, draft);
  }, [marks, draft, width, height, scale]);

  const exit = () => ui.set({ annotating: false });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || (event.target as HTMLElement).tagName === 'INPUT') return;
      event.stopPropagation();
      exit();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const commitText = () => {
    if (typing && typing.text.trim() !== '') setMarks((all) => [...all, { kind: 'text', at: typing.at, text: typing.text.trim(), color, size }]);
    setTyping(null);
  };

  const pointOf = (event: ReactPointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const topmost = (point: Point) => {
    for (let index = marks.length - 1; index >= 0; index -= 1) if (hits(marks[index], point)) return index;
    return -1;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointOf(event);
    if (typing) commitText();
    if (tool === 'pen') setDraft({ kind: 'pen', points: [point], color, size });
    else if (tool === 'arrow' || tool === 'ellipse' || tool === 'rect') setDraft({ kind: tool, from: point, to: point, color, size });
    else if (tool === 'text') setTyping({ at: point, text: '' });
    else {
      const index = topmost(point);
      if (tool === 'eraser') {
        if (index >= 0) setMarks((all) => all.filter((_, at) => at !== index));
        gesture.current = { moving: -1, last: point };
      } else if (index >= 0) {
        gesture.current = { moving: index, last: point };
      }
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const point = pointOf(event);
    const current = draftRef.current;
    if (current?.kind === 'pen') setDraft({ ...current, points: [...current.points, point] });
    else if (current && current.kind !== 'text') setDraft({ ...current, to: point });
    else if (gesture.current) {
      const { moving, last } = gesture.current;
      if (moving >= 0) {
        setMarks((all) => all.map((mark, at) => (at === moving ? shifted(mark, point.x - last.x, point.y - last.y) : mark)));
        gesture.current = { moving, last: point };
      } else {
        setMarks((all) => all.filter((mark) => !hits(mark, point)));
      }
    }
  };

  const onPointerUp = () => {
    gesture.current = null;
    const done = draftRef.current;
    if (!done) return;
    const worthKeeping = done.kind === 'pen' ? done.points.length > 1 : done.kind === 'text' || Math.hypot(done.to.x - done.from.x, done.to.y - done.from.y) > 3;
    if (worthKeeping) setMarks((all) => [...all, done]);
    setDraft(null);
  };

  const finish = () => {
    const engine = stage();
    if (!engine) return;
    const ratio = Math.min(scale, MAX_EXPORT_WIDTH / width);
    const output = document.createElement('canvas');
    output.width = Math.round(width * ratio);
    output.height = Math.round(height * ratio);
    const context = output.getContext('2d');
    if (!context) return;
    engine.capture(); // draws the stage now, so the picture below is current
    context.drawImage(engine.canvas, 0, 0, output.width, output.height);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const all = typing && typing.text.trim() !== '' ? [...marks, { kind: 'text' as const, at: typing.at, text: typing.text.trim(), color, size }] : marks;
    for (const mark of all) paint(context, mark);
    addImageChip(output.toDataURL('image/png'));
    ui.set({ annotating: false, composerOpen: true });
  };

  const bar = 'flex items-center rounded-full border border-white/8 bg-[rgba(32,32,32,0.95)] shadow-[0_10px_30px_rgba(0,0,0,0.35)] backdrop-blur-xl';
  return (
    <>
      <canvas
        ref={canvas}
        width={Math.round(width * scale)}
        height={Math.round(height * scale)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={cx('absolute inset-0 z-20 size-full touch-none outline outline-2 -outline-offset-2 outline-accent', tool === 'select' ? 'cursor-move' : tool === 'text' ? 'cursor-text' : 'cursor-crosshair')}
      />
      {typing && (
        <input
          autoFocus
          aria-label="批注文字"
          value={typing.text}
          onChange={(event) => setTyping({ ...typing, text: event.target.value })}
          onBlur={commitText}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') commitText();
            if (event.key === 'Escape') setTyping(null);
          }}
          className="absolute z-30 min-w-24 border-b border-dashed border-white/60 bg-transparent outline-none"
          style={{ left: typing.at.x, top: typing.at.y, color, font: fontOf(size) }}
        />
      )}
      <div role="toolbar" aria-label="批注工具" className="absolute bottom-4 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-2">
        <div className={cx(bar, 'h-10 gap-1 px-2')}>
          {SIZES.map(([value, label, icon]) => (
            <button
              key={value}
              type="button"
              aria-label={`线条${label}`}
              aria-pressed={size === value}
              onClick={() => setSize(value)}
              className={cx('grid size-7 place-items-center rounded-full', size === value ? 'bg-white/20 text-white' : 'text-white/60 hover:bg-white/10')}
            >
              <Icon name={icon} />
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-white/12" />
          {COLORS.map((item) => (
            <button
              key={item}
              type="button"
              aria-label={`颜色 ${item}`}
              aria-pressed={color === item}
              onClick={() => setColor(item)}
              className={cx('mx-0.5 size-5 rounded-full border border-white/20', color === item && 'ring-2 ring-white ring-offset-2 ring-offset-[#202020]')}
              style={{ background: item }}
            />
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="退出批注" {...tip('退出批注', { above: true })} onClick={exit} className={cx(bar, 'size-10 justify-center text-white/85 hover:text-white')}>
            <Icon name="close" />
          </button>
          <div className={cx(bar, 'h-10 gap-0.5 px-1')}>
            {TOOLS.map(([id, label, icon]) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={tool === id}
                {...tip(label, { above: true })}
                onClick={() => setTool(id)}
                className={cx('grid size-8 place-items-center rounded-full', tool === id ? 'bg-white text-black' : 'text-white/80 hover:bg-white/10')}
              >
                <Icon name={icon} />
              </button>
            ))}
            <button type="button" aria-label="完成批注" {...tip('完成批注', { above: true })} onClick={finish} className="ml-1 grid size-8 place-items-center rounded-full bg-accent text-black hover:brightness-110">
              <Icon name="check" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

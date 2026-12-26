/** Picture-in-picture: what the current camera sees, floating in a corner of the stage. */
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { stage } from '../app/controller.ts';
import { useUi } from '../app/store.ts';
import { cx, tip } from './kit.tsx';
import { Icon } from './icons.tsx';

const SIZE = { width: 260, height: 146 };
const MARGIN = 10;
/** Top corners sit below the chrome along the top edge. */
const TOP = 58;
type Corner = 'bl' | 'br' | 'tl' | 'tr';

export function Pip({ width, height }: { width: number; height: number }) {
  const composerOpen=useUi(s=>s.composerOpen);
  const cameraId = useUi((s) => s.pipCamera);
  const cameras = useUi((s) => s.cameras);
  const framed = useUi((s) => s.framed);
  const playing = useUi((s) => s.playing);
  const annotating = useUi((s) => s.annotating);
  const stageTick = useUi((s) => s.stageTick);
  const [corner, setCorner] = useState<Corner>('bl');
  const [drag, setDrag] = useState<{ left: number; top: number } | null>(null);
  const grab = useRef<{ dx: number; dy: number; left: number; top: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const visible = cameraId !== null && !framed && !annotating && width > 0;
  const scale = Math.min(window.devicePixelRatio || 1, 2);

  useEffect(() => {
    stage()?.setPipCanvas(visible ? canvas.current : null);
    return () => stage()?.setPipCanvas(null);
  }, [visible, stageTick]);

  if (!visible) return null;
  const name = cameras.find((camera) => camera.id === cameraId)?.name ?? '';
  const lift = width < (composerOpen ? 1050 : 890) ? (composerOpen ? 148 : 74) : 0;
  const topSafe = width < 720 ? 106 : TOP;
  const home = {
    left: corner.endsWith('l') ? MARGIN : width - MARGIN - SIZE.width,
    top: corner.startsWith('t') ? topSafe : Math.max(topSafe,height - MARGIN - SIZE.height - lift),
  };
  const at = drag ?? home;

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grab.current = { dx: event.clientX - at.left, dy: event.clientY - at.top, left: at.left, top: at.top };
    setDrag(at);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!grab.current) return;
    grab.current.left = Math.max(MARGIN, Math.min(width - MARGIN - SIZE.width, event.clientX - grab.current.dx));
    grab.current.top = Math.max(TOP, Math.min(height - MARGIN - SIZE.height, event.clientY - grab.current.dy));
    setDrag({ left: grab.current.left, top: grab.current.top });
  };
  const onPointerUp = () => {
    if (!grab.current) return;
    const { left, top } = grab.current;
    grab.current = null;
    // Let go: settle into whichever corner is nearest.
    const horizontal = left + SIZE.width / 2 < width / 2 ? 'l' : 'r';
    const vertical = top + SIZE.height / 2 < height / 2 ? 't' : 'b';
    setCorner(`${vertical}${horizontal}` as Corner);
    setDrag(null);
  };
  const small = 'grid size-7 place-items-center rounded-md text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)] hover:bg-black/50';

  return (
    <div
      aria-label="相机画面"
      // Watching the camera's picture is part of working on a request: it does not fold the request box.
      data-keeps-composer=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className={cx('absolute z-10 overflow-hidden rounded-xl bg-black shadow-[0_8px_28px_rgba(0,0,0,0.45)]', drag ? 'cursor-grabbing' : 'cursor-grab transition-[left,top] duration-200 ease-glide')}
      style={{ left: at.left, top: at.top, width: SIZE.width, height: SIZE.height }}
    >
      <canvas ref={canvas} width={SIZE.width * scale} height={SIZE.height * scale} className="block size-full" />
      <span className="absolute left-1.5 top-1.5 flex h-6 max-w-[150px] items-center gap-1 rounded-md bg-black/40 px-1.5 text-[11px] text-white">
        <Icon name="camera" size={12} className="shrink-0" />
        <span className="truncate">{name}</span>
      </span>
      <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
        <button type="button" aria-label={playing ? '暂停相机预览' : '播放相机预览'} {...tip(playing ? '暂停' : '播放')} onClick={() => stage()?.setPlaying(!playing)} className={small}>
          <Icon name={playing ? 'pause' : 'play'} size={12} />
        </button>
        <button type="button" aria-label="放大到镜头预览" {...tip('放大到镜头预览')} onClick={() => stage()?.setMode('film')} className={small}>
          <Icon name="expand" size={12} />
        </button>
      </div>
    </div>
  );
}

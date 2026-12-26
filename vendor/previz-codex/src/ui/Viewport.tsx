/** The 3D view and everything that floats over it. */
import { useEffect, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent } from 'react';
import { attachStage, importSceneFile, toast } from '../app/controller.ts';
import { useUi } from '../app/store.ts';
import { frameRect } from '../engine/parts.ts';
import { aspectRatio } from '../protocol/types.ts';
import { AnnotateLayer } from './Annotate.tsx';
import { Composer } from './Composer.tsx';
import { Pip } from './Pip.tsx';
import { useElementSize, useStageBox } from './kit.tsx';

/** Darkens everything outside the shot and outlines it. */
function FrameOverlay({ width, height }: { width: number; height: number }) {
  const aspect = useUi((s) => s.aspect);
  const frame = frameRect(width, height, aspectRatio(aspect));
  const shade = 'pointer-events-none absolute bg-black/70';
  return (
    <>
      <div className={shade} style={{ left: 0, top: 0, width, height: frame.y }} />
      <div className={shade} style={{ left: 0, top: frame.y + frame.h, width, bottom: 0 }} />
      <div className={shade} style={{ left: 0, top: frame.y, width: frame.x, height: frame.h }} />
      <div className={shade} style={{ left: frame.x + frame.w, top: frame.y, right: 0, height: frame.h }} />
      <div className="pointer-events-none absolute border border-white/15" style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }} />
    </>
  );
}

/** A file dropped on the stage opens as the scene: a GLB, or a scene description. */
function dropFile(file: File): void {
  void importSceneFile(file).catch((error) => toast(String(error), 'error'));
}

export function Viewport() {
  const box = useStageBox();
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const { width, height } = useElementSize(host);
  const status = useUi((s) => s.status);
  const problem = useUi((s) => s.problem);
  const framed = useUi((s) => s.framed);
  const annotating = useUi((s) => s.annotating);
  const [dropping, setDropping] = useState(false);

  useEffect(() => (canvas.current ? attachStage(canvas.current) : undefined), []);

  const onDragOver = (event: ReactDragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setDropping(true);
  };
  const onDrop = (event: ReactDragEvent) => {
    event.preventDefault();
    setDropping(false);
    const file = event.dataTransfer.files[0];
    if (file) dropFile(file);
  };

  return (
    <div
      ref={host}
      className="absolute top-0 overflow-hidden bg-stage"
      style={{ left: box.left, right: box.right, bottom: box.bottom }}
      onDragOver={onDragOver}
      onDragLeave={() => setDropping(false)}
      onDrop={onDrop}
    >
      <canvas ref={canvas} aria-label="三维舞台" className="absolute inset-0 block size-full outline-none" />
      {framed && width > 0 && <FrameOverlay width={width} height={height} />}
      {status !== 'ready' && (
        <div className="absolute inset-0 grid place-items-center bg-stage/80 p-8">
          <p className="max-w-[640px] whitespace-pre-line text-center text-sm leading-6 text-white/75 select-text">{status === 'loading' ? '正在载入场景…' : `没能打开场景\n${problem}`}</p>
        </div>
      )}
      <Pip width={width} height={height} />
      {annotating && width > 0 && <AnnotateLayer width={width} height={height} />}
      <Composer stageWidth={width} stageHeight={height} />
      {dropping && (
        <div className="pointer-events-none absolute inset-3 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-accent/80 bg-black/40 text-sm text-white">松开鼠标，导入这个文件</div>
      )}
    </div>
  );
}

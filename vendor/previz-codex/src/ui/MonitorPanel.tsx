/** The left-hand panel: a live thumbnail for the overview and for every camera. */
import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { stage } from '../app/controller.ts';
import { useUi } from '../app/store.ts';
import type { ThumbSource } from '../engine/StageEngine.ts';
import { cx, tip, useStageBox } from './kit.tsx';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';
import { ProjectBar } from './TopBar.tsx';

const THUMB = { width: 213, height: 119 };

function CardButton({ icon, label, text, onClick }: { icon: IconName; label: string; text?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      {...(text ? {} : tip(label, { above: true }))}
      className={cx(
        'pointer-events-auto flex h-8 items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/12 text-[13px] text-white backdrop-blur-sm hover:bg-white/25',
        text ? 'px-2.5' : 'w-8',
      )}
    >
      <Icon name={icon} />
      {text}
    </button>
  );
}

function Card({
  thumbKey,
  source,
  label,
  selected,
  onOpen,
  children,
}: {
  thumbKey: string;
  source: ThumbSource;
  label: string;
  selected: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const sourceKey = JSON.stringify(source);
  const stageTick = useUi((s) => s.stageTick);
  const scale = Math.min(window.devicePixelRatio || 1, 2);

  useEffect(() => {
    stage()?.setThumb(thumbKey, canvas.current, JSON.parse(sourceKey) as ThumbSource);
    return () => stage()?.setThumb(thumbKey, null);
  }, [thumbKey, sourceKey, stageTick]);

  return (
    <div>
      <span className={cx('group relative block h-[121px] w-[215px] overflow-hidden rounded-lg border bg-[#141414]', selected ? 'border-white' : 'border-white/8')}>
        <button type="button" aria-label={label} onClick={onOpen} className="absolute inset-0 block">
          <canvas ref={canvas} width={THUMB.width * scale} height={THUMB.height * scale} className="block size-full" />
        </button>
        <span className="pointer-events-none absolute inset-0 hidden items-end justify-end gap-2 rounded-lg bg-black/40 p-2 group-hover:flex">{children}</span>
      </span>
      <span className="mt-1 block h-4 truncate text-xs leading-4 text-white/65">{label}</span>
    </div>
  );
}

export function MonitorPanel() {
  const box = useStageBox();
  const mode = useUi((s) => s.mode);
  const leftOpen = useUi((s) => s.leftOpen);
  const view = useUi((s) => s.view);
  const cameras = useUi((s) => s.cameras);
  const selection = useUi((s) => s.selection);
  if (mode !== 'stage' || !leftOpen) return null;
  const top = view.kind === 'top';
  const toggleTop = () => stage()?.setView(top ? { kind: 'orbit' } : { kind: 'top' });
  return (
    <aside aria-label="视角栏" className="absolute left-0 top-0 z-10 flex w-60 flex-col bg-panel" style={{ bottom: box.bottom }}>
      <ProjectBar floating={false} />
      <div className="flex h-12 shrink-0 items-center gap-2 px-3 text-[13px] text-[#f0f0f1]">
        <Icon name="camera" />
        视角
      </div>
      <div className="thin-scroll grid flex-1 content-start gap-2 overflow-y-auto px-3 pb-3">
        <Card thumbKey="overview" source={top ? 'orbit' : 'top'} label={top ? '透视视图' : '顶视图'} selected={top} onOpen={toggleTop}>
          <CardButton icon="enter" label={top ? '回到透视视图' : '切到顶视图'} text={top ? '回到透视' : '切到顶视'} onClick={toggleTop} />
        </Card>
        {cameras.map((camera) => {
          const inside = view.kind === 'camera' && view.id === camera.id;
          return (
            <Card key={camera.id} thumbKey={`camera:${camera.id}`} source={{ camera: camera.id }} label={camera.name} selected={selection === camera.id} onOpen={() => stage()?.select(camera.id)}>
              <CardButton icon="focus" label="飞到相机旁边" onClick={() => stage()?.locateCamera(camera.id)} />
              <CardButton
                icon="enter"
                label={inside ? '退出相机画面' : '进入相机画面'}
                text={inside ? '退出相机' : '进入相机'}
                onClick={() => stage()?.setView(inside ? { kind: 'orbit' } : { kind: 'camera', id: camera.id })}
              />
            </Card>
          );
        })}
      </div>
    </aside>
  );
}

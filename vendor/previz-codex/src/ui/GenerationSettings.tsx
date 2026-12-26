/**
 * The agent's settings in the request box. Before a project's first request: the model, and for a
 * project without a scene yet also the frame shape and the length of the result. Afterwards only the
 * model, which can be another for each request.
 */
import { useRef, useState } from 'react';
import type { RefObject } from 'react';
import { chooseDuration, chooseModel, openModelSettings, stage } from '../app/controller.ts';
import { useUi } from '../app/store.ts';
import { ASPECTS, aspectRatio } from '../protocol/types.ts';
import { Floating, cx, tip } from './kit.tsx';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';

type Panel = 'model' | 'aspect' | 'duration';

function Trigger({
  label,
  title,
  icon,
  open,
  wide,
  disabled,
  buttonRef,
  onClick,
}: {
  label: string;
  title: string;
  icon: IconName;
  open: boolean;
  wide?: boolean;
  disabled?: boolean;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={`${title}：${label}`}
      aria-expanded={open}
      disabled={disabled}
      {...tip(title, { above: true })}
      onClick={onClick}
      className={cx(
        'flex h-8 shrink-0 items-center justify-center gap-[5px] rounded-full pr-2.5 text-[13px] leading-5 text-white hover:bg-white/7 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-white/5',
        wide ? 'max-w-[220px] pl-2.5' : 'pl-2',
        open ? 'bg-white/9' : 'bg-white/5',
      )}
    >
      <Icon name={icon} size={18} className="shrink-0" />
      <span className="truncate">{label}</span>
      {/* Only the model's name is long enough to want the sign that there is more to choose. */}
      {wide && <Icon name="chevronDown" size={18} className={cx('shrink-0 transition-transform duration-150 ease-out', open && 'rotate-180')} />}
    </button>
  );
}

export function GenerationSettings({ modelOnly = false, disabled = false }: { modelOnly?: boolean; disabled?: boolean }) {
  const models = useUi((s) => s.models);
  const { mode, duration } = useUi((s) => s.agentSettings);
  const aspect = useUi((s) => s.aspect);
  // A scene already there fixes the frame and the length: only the model is left to choose.
  const fixed = useUi((s) => s.tree.length > 0) || modelOnly;
  const [open, setOpen] = useState<Panel | null>(null);
  const modelButton = useRef<HTMLButtonElement>(null);
  const aspectButton = useRef<HTMLButtonElement>(null);
  const durationButton = useRef<HTMLButtonElement>(null);
  const model = models?.find((item) => item.key === mode);
  // An agent service with no model to run on: the place of the choice leads to where models are set up.
  const none = models !== null && models.length === 0;
  const length = duration === 'auto' ? '自动' : `${duration} 秒`;
  const toggle = (panel: Panel) => setOpen(open === panel ? null : panel);
  const close = () => setOpen(null);

  return (
    <>
      <Trigger
        label={none ? '配置模型' : (model?.name ?? (models === null ? '…' : '模型'))}
        title="模型"
        icon="model"
        wide
        open={open === 'model'}
        disabled={disabled}
        buttonRef={modelButton}
        onClick={() => (none ? openModelSettings() : toggle('model'))}
      />
      {!fixed && <Trigger label={aspect} title="画幅" icon="ratio" open={open === 'aspect'} disabled={disabled} buttonRef={aspectButton} onClick={() => toggle('aspect')} />}
      {!fixed && <Trigger label={length} title="时长" icon="clock" open={open === 'duration'} disabled={disabled} buttonRef={durationButton} onClick={() => toggle('duration')} />}
      {open === 'model' && (
        <Floating anchor={modelButton} placement="above-start" gap={8} onClose={close} label="模型" className="rounded-2xl !border-white/8 !bg-sheet">
          <div role="menu" className="flex w-[min(432px,calc(100vw-32px))] flex-col gap-1 p-1.5">
            {/* As many models as a person set up: past a screenful they scroll, and the way to the settings stays in reach. */}
            <div className="thin-scroll flex max-h-[min(496px,calc(100vh-260px))] flex-col gap-1 overflow-y-auto">
              {(models ?? []).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={item.key === mode}
                  onClick={() => {
                    chooseModel(item.key);
                    close();
                  }}
                  className={cx('flex min-h-[58px] w-full items-center gap-3 rounded-[10px] p-2 text-left hover:bg-white/7', item.key === mode && 'bg-white/5')}
                >
                  <span className="grid size-10 flex-none place-items-center rounded-xl bg-white/7">
                    <Icon name="model" size={20} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <span className="max-w-full truncate text-[14px] font-medium leading-[22px]">{item.name}</span>
                    {item.tags?.map((tag) => (
                      <span key={tag} title={tag} className="h-4 max-w-full flex-none truncate rounded bg-[#31d2f626] px-1 text-[11px] leading-4 text-[#04caf6]">
                        {tag}
                      </span>
                    ))}
                  </span>
                  {item.key === mode && <Icon name="check" size={16} className="ml-auto flex-none text-white" />}
                </button>
              ))}
            </div>
            <div className="mx-2 my-0.5 h-px bg-white/8" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                openModelSettings();
              }}
              className="flex h-9 w-full items-center gap-2 rounded-[10px] px-2 text-left text-[13px] text-white/75 hover:bg-white/7 hover:text-white"
            >
              <Icon name="sliders" size={16} className="shrink-0" />
              添加或修改模型…
            </button>
          </div>
        </Floating>
      )}
      {open === 'aspect' && (
        <Floating anchor={aspectButton} placement="above-start" gap={8} onClose={close} label="画幅" className="rounded-2xl">
          <div className="w-[228px] p-3">
            <p className="pb-2.5 text-xs text-dim">画幅</p>
            <div className="grid grid-cols-3 gap-1.5">
              {ASPECTS.map((item) => {
                const ratio = aspectRatio(item);
                return (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={item === aspect}
                    onClick={() => {
                      stage()?.setAspect(item);
                      close();
                    }}
                    className={cx('grid h-14 place-items-center gap-1 rounded-lg text-xs', item === aspect ? 'bg-white text-black' : 'bg-white/6 text-white/85 hover:bg-white/12')}
                  >
                    <span className="block rounded-[3px] border-[1.5px] border-current" style={{ width: ratio >= 1 ? 22 : 22 * ratio, height: ratio >= 1 ? 22 / ratio : 22 }} />
                    {item}
                  </button>
                );
              })}
            </div>
          </div>
        </Floating>
      )}
      {open === 'duration' && (
        <Floating anchor={durationButton} placement="above-start" gap={8} onClose={close} label="时长" className="rounded-2xl">
          <div className="w-[260px] p-3">
            <div className="flex items-baseline justify-between pb-3">
              <span className="text-xs text-dim">时长</span>
              <span className="text-sm tabular-nums">{length}</span>
            </div>
            <input
              type="range"
              min={5}
              max={60}
              step={1}
              aria-label="时长（秒）"
              value={duration === 'auto' ? 5 : duration}
              onChange={(event) => chooseDuration(Number(event.target.value))}
              className={cx('w-full accent-white', duration === 'auto' && 'opacity-40')}
            />
            <label className="mt-3 flex items-center justify-between text-xs text-white/85">
              <span>自动匹配</span>
              <input type="checkbox" checked={duration === 'auto'} onChange={(event) => chooseDuration(event.target.checked ? 'auto' : 5)} className="accent-white" />
            </label>
          </div>
        </Floating>
      )}
    </>
  );
}

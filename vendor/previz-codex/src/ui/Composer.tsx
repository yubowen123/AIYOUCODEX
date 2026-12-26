/**
 * The request box: what to change, about which object or shot, with optional marked-up pictures; above
 * it, once there is one, the conversation with the agent. It folds to a pill when anything else is
 * pressed, and slides along the bottom of the stage.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { cancelAgent, removeChip, sendToAgent, toast } from '../app/controller.ts';
import { ui, useUi } from '../app/store.ts';
import type { Chip } from '../app/store.ts';
import { History, historyLimit } from './Conversation.tsx';
import { getDetail,setDetail } from '../app/director.ts';
import { Floating, MenuItem, cx, tip } from './kit.tsx';
import { Icon, NODE_ICONS } from './icons.tsx';
import type { IconName } from './icons.tsx';

const PLACEHOLDER = '选一个对象或镜头，写下想怎么调整…';
const PLACEHOLDER_EMPTY = '写下想搭的场景和镜头…';
const STATUS = { restoring: '正在接上 agent 会话…', generating: '正在等待回复…' };

/** How wide the box is open and folded, how far above the bottom of the stage it sits, and how tall its input may grow. */
const OPEN_WIDTH = 480;
const FOLDED_WIDTH = 320;
const BOTTOM = 16;
const INPUT_HEIGHT = { least: 48, most: 160 };
/** The input area before it has been measured: padding, two lines of input, the row of buttons. */
const AREA_HEIGHT = 122;
const MORPH = { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };

/** The card the input sits in: its own surface inside the box, so the conversation above reads as a sheet behind it. */
const AREA = 'rounded-3xl border border-white/8 bg-[rgba(32,32,32,0.95)] shadow-[inset_0_1px_rgba(255,255,255,0.08),0_10px_24px_-10px_rgba(0,0,0,0.53)] backdrop-blur-[20px]';

/** What the request points at: a node or a shot. `folded` is the tag in the folded box, which cannot be taken off there. */
function TargetTag({ chip, folded = false }: { chip: Chip; folded?: boolean }) {
  const icon: IconName = chip.kind === 'shot' ? 'film' : (NODE_ICONS[chip.nodeType ?? 'mesh'] ?? 'mesh');
  return (
    <span
      title={chip.label}
      className={cx(
        'inline-flex h-6 min-w-0 items-center gap-1 rounded-lg border-[#525252] text-[13px] leading-4 text-[#f7f7f7] transition-colors hover:border-[#07b8dd]',
        folded ? 'max-w-[min(240px,60%)] flex-initial border px-1' : 'max-w-[135px] flex-none border-[0.5px] pl-1.5 pr-1',
      )}
    >
      <Icon name={icon} size={folded ? 16 : 14} className="shrink-0 opacity-80" />
      <span className="truncate">{chip.label}</span>
      {!folded && (
        <button type="button" aria-label={`移除 ${chip.label}`} onClick={() => removeChip(chip.key)} className="grid size-4 flex-none place-items-center rounded-full text-white/55 hover:bg-white/12 hover:text-[#f7f7f7]">
          <Icon name="close" size={10} />
        </button>
      )}
    </span>
  );
}

/** A picture that goes along with the request. */
function PictureTag({ chip }: { chip: Chip }) {
  return (
    <span title={chip.label} className="inline-flex h-6 max-w-[180px] items-center gap-1 rounded-lg border-[0.5px] border-[#525252] pl-2 pr-1 text-[13px] leading-4 text-[#f7f7f7]">
      {chip.dataUrl ? <img src={chip.dataUrl} alt="" className="size-4 flex-none rounded object-cover" /> : <Icon name="image" size={14} className="shrink-0 opacity-80" />}
      <span className="truncate">{chip.label}</span>
      <button type="button" aria-label={`移除 ${chip.label}`} onClick={() => removeChip(chip.key)} className="grid size-4 flex-none place-items-center rounded-full text-white/55 hover:bg-white/12 hover:text-[#f7f7f7]">
        <Icon name="close" size={10} />
      </button>
    </span>
  );
}

function RoundButton({ icon, label, onClick, expanded, buttonRef }: { icon: IconName; label: string; onClick: () => void; expanded?: boolean; buttonRef?: RefObject<HTMLButtonElement | null> }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      aria-expanded={expanded}
      {...tip(label, { above: true })}
      onClick={onClick}
      className={cx('grid size-8 flex-none place-items-center rounded-full text-white', expanded ? 'bg-white/12' : 'bg-white/5 hover:bg-white/7')}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}

/** Sends the request; while the agent works, stops it instead. A conversation still being picked up can be neither sent to nor stopped. */
function SendButton({ phase, ready }: { phase: 'restoring' | 'generating' | null; ready: boolean }) {
  const stops = phase === 'generating';
  return (
    <button
      type={stops ? 'button' : 'submit'}
      aria-label={stops ? '停止' : '发送修改说明'}
      disabled={!stops && (!ready || phase !== null)}
      onClick={stops ? cancelAgent : undefined}
      className="grid size-8 flex-none place-items-center rounded-full bg-[linear-gradient(#53dfff,#00bee9)] text-[#071b20] shadow-[inset_0_1px_2px_rgba(255,255,255,0.5),0_4px_6px_rgba(63,218,253,0.08)] transition-[filter,opacity] hover:brightness-110 disabled:opacity-55 disabled:hover:brightness-100"
    >
      <Icon name={stops ? 'stopBlock' : 'send'} size={18} />
    </button>
  );
}

function pickImage(): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => ui.set({ chips: [...ui.get().chips, { key: `image-${Date.now()}`, kind: 'image', ref: '', label: file.name, dataUrl: String(reader.result) }] });
    reader.readAsDataURL(file);
  };
  input.click();
}

/** Where the box may sit along the bottom of the stage, by its left edge. */
const anchorsFor = (stageWidth: number, width: number) => {
  const center = (stageWidth - width) / 2;
  return { left: Math.min(16, center), center, right: Math.max(stageWidth - 16 - width, center) };
};

export function Composer({ stageWidth, stageHeight }: { stageWidth: number; stageHeight: number }) {
  const open = useUi((s) => s.composerOpen);
  const chips = useUi((s) => s.chips);
  const draft = useUi((s) => s.draft);
  const busy = useUi((s) => s.agentBusy);
  const phase = useUi((s) => s.agentPhase);
  const canConfigure = useUi((s) => s.canConfigure);
  const modelsKnown = useUi((s) => s.models !== null);
  const annotating = useUi((s) => s.annotating);
  const readOnly = useUi((s) => s.readOnly);
  const talked = useUi((s) => s.conversation.length > 0);
  const emptyScene = useUi((s) => s.tree.length === 0);
  const historyHeight = useUi((s) => s.historyHeight);
  const anchor = useUi((s) => s.composerAnchor);
  const [attaching, setAttaching] = useState(false);
  const [slide, setSlide] = useState<number | null>(null);
  const [areaHeight, setAreaHeight] = useState(AREA_HEIGHT);
  const sliding = useRef<{ id: number; x: number; left: number; moved: boolean } | null>(null);
  const attachButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** Presses that came through the box, also from a menu it opened elsewhere on the page. */
  const own = useRef(new WeakSet<Event>());
  const shape = useRef({ key: '', height: 0 });

  const hidden = annotating || readOnly || stageWidth <= 0;
  const width = Math.min(open ? OPEN_WIDTH : FOLDED_WIDTH,Math.max(0,stageWidth-24));
  const places = anchorsFor(stageWidth, width);
  const limit = historyLimit(stageHeight, areaHeight, BOTTOM);
  // The conversation shows as soon as there is one, or one is on its way.
  const history = open && (talked || phase !== null) ? Math.min(historyHeight, limit) : 0;
  const status = phase ? STATUS[phase] : '';
  const target = chips.find((chip) => chip.kind !== 'image');
  const pictures = chips.filter((chip) => chip.kind === 'image');
  // Pointing at something is not yet a request: it takes words or a picture.
  const ready = draft.trim() !== '' || pictures.length > 0;
  const placeholder = open ? '让 Codex 搭景、布光或设计运镜，确认方案后执行…' : 'Codex 规划 · 输入场景和镜头需求';

  // Pressing anything else on the page folds the box away; pressing or focusing inside it opens it again.
  useEffect(() => {
    let timer = 0;
    const onDown = (event: PointerEvent) => {
      window.clearTimeout(timer);
      const box = form.current;
      if (event.button !== 0 || !box || !(event.target instanceof Element) || box.contains(event.target) || event.target.closest('[data-keeps-composer]')) return;
      // After the press has run its course: by then a menu of the box has claimed it, if it was pressed in one.
      timer = window.setTimeout(() => {
        if (own.current.has(event) || !ui.get().composerOpen) return;
        ui.set({ composerOpen: false });
        if (document.activeElement instanceof HTMLElement && box.contains(document.activeElement)) document.activeElement.blur();
      }, 0);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, []);

  // The input is as tall as what is written in it, between two lines and about seven.
  useLayoutEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(INPUT_HEIGHT.most, Math.max(INPUT_HEIGHT.least, element.scrollHeight))}px`;
  }, [draft, open, hidden, target?.key, target?.label]);

  useLayoutEffect(() => {
    const element = area.current;
    if (!element || !open) return;
    const measure = () => setAreaHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [open, hidden]);

  // Opening, folding, and the conversation coming or going change the box's height at once: it is eased from the old to the new.
  useLayoutEffect(() => {
    const box = form.current;
    if (!box) return;
    const key = `${open}:${history > 0}`;
    const height = box.offsetHeight;
    const from = shape.current;
    if (from.key !== '' && from.key !== key && from.height > 0 && from.height !== height && typeof box.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      box.animate([{ height: `${from.height}px` }, { height: `${height}px` }], MORPH);
    }
    shape.current = { key, height };
  });

  if (hidden) return null;

  // Dragged by any bare part of the box, it slides along the bottom and settles at the nearest of three places.
  const onSlideStart = (event: ReactPointerEvent<HTMLFormElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element) || event.target.closest('button, a, input, select, label, textarea, [role="separator"], [role="slider"], [role="log"]')) return;
    sliding.current = { id: event.pointerId, x: event.clientX, left: places[anchor], moved: false };
  };
  const onSlideMove = (event: ReactPointerEvent<HTMLFormElement>) => {
    const start = sliding.current;
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    if (!start.moved) {
      if (Math.abs(dx) < 3) return;
      start.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setSlide(Math.min(places.right, Math.max(places.left, start.left + dx)));
  };
  const onSlideEnd = () => {
    const start = sliding.current;
    sliding.current = null;
    if (!start?.moved || slide === null) return;
    const nearest = (['left', 'center', 'right'] as const).reduce((best, place) => (Math.abs(places[place] - slide) < Math.abs(places[best] - slide) ? place : best));
    ui.set({ composerAnchor: nearest });
    setSlide(null);
  };

  return (
    <form
      ref={form}
      aria-label="修改说明"
      data-running={phase ? '' : undefined}
      onPointerDownCapture={(event) => {
        own.current.add(event.nativeEvent);
        if (event.button === 0 && !open) ui.set({ composerOpen: true });
      }}
      onFocusCapture={(event) => {
        if (event.target !== event.currentTarget && !open) ui.set({ composerOpen: true });
      }}
      onPointerDown={onSlideStart}
      onPointerMove={onSlideMove}
      onPointerUp={onSlideEnd}
      onPointerCancel={onSlideEnd}
      onSubmit={(event) => {
        event.preventDefault();
        void sendToAgent();
      }}
      className={cx(
        'request-box absolute z-20 flex flex-col overflow-hidden rounded-3xl bg-sheet text-[14px] leading-[22px] text-white shadow-[0_10px_24px_-10px_rgba(0,0,0,0.53),0_1px_2px_-1px_rgba(0,0,0,0.53)] duration-200 ease-glide',
        slide === null ? 'transition-[width,left]' : 'cursor-grabbing select-none [&_header]:cursor-grabbing',
      )}
      style={{ width, bottom: BOTTOM, left: slide ?? places[anchor] }}
    >
      {history > 0 && <History height={history} limit={limit} />}
      {open ? (
        <div ref={area} className={cx('relative flex-none p-3', AREA)}>
          {pictures.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5 px-1">
              {pictures.map((chip) => (
                <PictureTag key={chip.key} chip={chip} />
              ))}
            </div>
          )}
          <div className="relative mb-4 px-1">
            {/* While the agent works the input gives its place to what is going on. */}
            <div aria-hidden={status ? true : undefined} className={cx('flex items-start gap-2', status && 'invisible')}>
              {target && <TargetTag chip={target} />}
              <textarea
                ref={input}
                rows={2}
                aria-label={placeholder}
                value={draft}
                placeholder={placeholder}
                disabled={busy}
                onChange={(event) => ui.set({ draft: event.target.value })}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void sendToAgent();
                  } else if (event.key === 'Backspace' && draft === '' && chips.length > 0) {
                    removeChip(chips[chips.length - 1].key);
                  }
                }}
                className="thin-scroll block min-h-12 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent p-0 text-[14px] leading-6 text-white/90 outline-none placeholder:text-white/30"
              />
            </div>
            {status && (
              <div role="status" className="pointer-events-none absolute inset-x-1 inset-y-0 flex items-start">
                <span className="shimmer-text min-w-0 truncate">{status}</span>
              </div>
            )}
          </div>
          <div className="flex items-end justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              <RoundButton icon="plus" label="添加附件" expanded={attaching} buttonRef={attachButton} onClick={() => setAttaching(!attaching)} />
              <RoundButton icon="annotate" label="在画面上批注" onClick={() => ui.set({ annotating: true })} />
              {/* Before the first request everything about the result can be chosen; after it, still which model works on the next one. */}
              <label className="codex-detail">Codex · 建模精度
              <select aria-label="建模精度" data-detail defaultValue={getDetail()} onChange={e=>setDetail(+e.target.value)} disabled={busy}>
                <option value="1">草模</option><option value="2">标准</option><option value="3">精细</option>
              </select></label>
            </div>
            <SendButton phase={phase} ready={ready} />
          </div>
        </div>
      ) : (
        <div className={cx('grid h-12 flex-none grid-cols-[minmax(0,1fr)_32px] items-center gap-2 p-[7px]', AREA)}>
          <div className="relative flex min-w-0 items-center gap-1 pl-2.5">
            {target && !status && <TargetTag chip={target} folded />}
            <span className={cx('min-w-0 flex-1 truncate whitespace-pre', status ? 'invisible' : draft ? 'text-white/90' : 'text-white/65')}>{draft.split('\n')[0] || (target ? '' : placeholder)}</span>
            {status && (
              <div role="status" className="pointer-events-none absolute inset-y-0 left-2.5 right-0 flex items-center">
                <span className="shimmer-text min-w-0 truncate">{status}</span>
              </div>
            )}
          </div>
          <SendButton phase={phase} ready={ready} />
        </div>
      )}
      {attaching && (
        <Floating anchor={attachButton} placement="above-start" gap={8} onClose={() => setAttaching(false)} label="添加附件" className="rounded-2xl">
          <div role="menu" className="w-[220px] p-1.5">
            <MenuItem
              icon="upload"
              label="从本机选择图片…"
              onClick={() => {
                setAttaching(false);
                pickImage();
              }}
            />
            <MenuItem
              icon="clock"
              label="从生成记录选择"
              onClick={() => {
                setAttaching(false);
                toast('占位：还没有生成记录');
              }}
            />
          </div>
        </Floating>
      )}
    </form>
  );
}

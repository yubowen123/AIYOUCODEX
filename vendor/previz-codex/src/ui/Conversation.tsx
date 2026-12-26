/**
 * The conversation with the agent, above the request box: what was asked (with what it pointed at), the
 * tools the agent used, and what it answered. Taller or shorter by its handle; folds away with the box.
 */
import { useLayoutEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { ui, useUi } from '../app/store.ts';
import type { AgentMessage } from '../backend/types.ts';
import { cx } from './kit.tsx';
import { Icon } from './icons.tsx';
import type { IconName } from './icons.tsx';
import { Markdown } from './Markdown.tsx';

/** As tall as the conversation gets, and as tall as it starts. */
const TALLEST = 540;
/** Room kept between the conversation and the top of the stage. */
const HEADROOM = 72;
/** How short it can be dragged: its title row. */
const SHORTEST = 56;

/** How tall the conversation may be: up to 540 px, and never past the top of the stage. */
export function historyLimit(stageHeight: number, boxHeight: number, bottom: number): number {
  return Math.max(0, Math.min(TALLEST, Math.floor(stageHeight - bottom - HEADROOM - boxHeight)));
}

/** The picture for each of the agent's tools; one it does not know gets the toolbox. */
const TOOL_ICONS: Record<string, IconName> = {
  read_outline: 'search',
  read_edits: 'search',
  read_protocol: 'search',
  list_catalog: 'search',
  build_scene: 'stage',
  apply_operations: 'pencil',
  add_props: 'mesh',
  walk: 'path',
  seat: 'person',
  show_only_during: 'clock',
  frame_camera: 'camera',
  look_at: 'camera',
  track_camera: 'camera',
  over_shoulder: 'camera',
  aim_marker: 'focus',
  render_shot: 'eye',
};

/**
 * One use of a tool: turning while it runs, then its picture and what came of it. One that did not
 * work, and what is no tool at all (a cancellation, an error), is marked with a cross.
 */
function ToolRow({ message }: { message: AgentMessage }) {
  const running = message.phase === 'running';
  const icon: IconName = message.phase === 'failed' ? 'close' : (TOOL_ICONS[message.tool ?? ''] ?? 'toolbox');
  return (
    <div role="status" aria-live="polite" aria-label={message.name} className="flex items-center gap-1.5 py-0.5">
      {running ? (
        <svg viewBox="0 0 16 16" width={16} height={16} fill="none" aria-hidden="true" className="shrink-0 animate-spin text-white/60 motion-reduce:animate-none">
          <path d="M8 2.4A5.6 5.6 0 1 0 13.6 8" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
        </svg>
      ) : (
        <Icon name={icon} size={16} className="shrink-0 text-[#919191]" />
      )}
      <span className={cx('min-w-0 truncate text-[13px] font-medium leading-normal', running ? 'shimmer-text' : 'text-[#919191]')}>{message.name}</span>
    </div>
  );
}

/** What the person asked, with what it pointed at. */
function Asked({ message }: { message: AgentMessage }) {
  return (
    <div className="flex justify-end pl-10">
      <div className="max-w-full rounded-2xl bg-white/4 px-3 py-2 text-[14px] leading-[22px] text-white/90">
        {message.targets?.map((target) => (
          <span key={`${target.kind}:${target.id}`} className="mr-1.5 inline-flex h-5 max-w-full items-center rounded-md border-[0.5px] border-[#525252] px-1 align-[-3px] text-[13px] leading-4 text-[#f7f7f7]">
            <span className="truncate">{target.name}</span>
          </span>
        ))}
        <span className="whitespace-pre-wrap">{message.text}</span>
        {message.pictures ? <span className="ml-1.5 whitespace-nowrap text-[13px] text-white/45">{message.pictures} 张图</span> : null}
      </div>
    </div>
  );
}

export function History({ height, limit }: { height: number; limit: number }) {
  const messages = useUi((s) => s.conversation);
  const title = useUi((s) => s.projectName);
  const list = useRef<HTMLDivElement>(null);
  // Following the newest entry, unless the person scrolled up to read something older.
  const following = useRef(true);
  const lastAsked = useRef<string | null>(null);
  const resizing = useRef<{ id: number; y: number; height: number } | null>(null);
  const shortest = Math.min(SHORTEST, limit);

  useLayoutEffect(() => {
    const element = list.current;
    // Asking something new brings the conversation back to its end, wherever it was scrolled to.
    const asked = messages.findLast((message) => message.role === 'user')?.id ?? null;
    if (asked !== lastAsked.current) following.current = true;
    lastAsked.current = asked;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [messages, height]);

  const resize = (to: number) => ui.set({ historyHeight: Math.round(Math.min(limit, Math.max(shortest, to))) });
  const onHandleDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    resizing.current = { id: event.pointerId, y: event.clientY, height };
  };
  const onHandleMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = resizing.current;
    if (start?.id !== event.pointerId) return;
    // Dragging up makes it taller.
    resize(start.height + start.y - event.clientY);
  };
  const onHandleUp = () => (resizing.current = null);

  return (
    <section aria-label="对话记录" className="relative flex min-h-0 shrink-0 flex-col overflow-hidden rounded-t-3xl" style={{ height }}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="调整对话栏高度"
        aria-valuemin={shortest}
        aria-valuemax={limit}
        aria-valuenow={height}
        tabIndex={0}
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={onHandleUp}
        onPointerCancel={onHandleUp}
        onKeyDown={(event) => {
          const to = ({ ArrowUp: height + 24, ArrowDown: height - 24, Home: shortest, End: limit } as Record<string, number>)[event.key];
          if (to === undefined && event.key !== 'Enter') return;
          event.preventDefault();
          event.stopPropagation();
          // Enter folds the conversation away with the box, as its button does.
          if (to === undefined) ui.set({ composerOpen: false });
          else resize(to);
        }}
        className="group/handle absolute left-1/2 top-0 z-10 grid h-[18px] w-16 -translate-x-1/2 cursor-ns-resize touch-none place-items-center rounded-xl outline-none"
      >
        <span className="h-[3px] w-7 rounded-full bg-white/12 group-hover/handle:bg-white/45 group-focus-visible/handle:bg-white/45" />
      </div>
      {/* The box is slid along the stage by this row, among other places. */}
      <header className="grid h-[55px] shrink-0 cursor-grab touch-none grid-cols-[minmax(0,1fr)_28px] items-center gap-1.5 px-3 pb-3 pt-[15px]">
        <span className="truncate pl-2 text-[14px] leading-[22px] text-white" title={title}>
          {title || '未命名项目'}
        </span>
        <button
          type="button"
          aria-label="收起对话"
          aria-expanded="true"
          onClick={() => ui.set({ composerOpen: false })}
          className="grid size-7 place-items-center rounded-full text-white/55 hover:bg-white/8 hover:text-white"
        >
          <Icon name="chevronDown" size={16} />
        </button>
      </header>
      <div
        ref={list}
        role="log"
        aria-label="对话"
        onScroll={(event) => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
          following.current = scrollHeight - scrollTop - clientHeight < 48;
        }}
        // What the conversation opens with stands a little apart from what follows.
        className="thin-scroll flex min-h-0 flex-1 select-text flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-6 pt-3 [overflow-wrap:anywhere] [&>*]:shrink-0 [&>div:first-child]:mb-3"
      >
        {messages.map((message) =>
          message.role === 'user' ? <Asked key={message.id} message={message} /> : message.role === 'step' ? <ToolRow key={message.id} message={message} /> : <Markdown key={message.id} text={message.text ?? ''} />,
        )}
      </div>
    </section>
  );
}

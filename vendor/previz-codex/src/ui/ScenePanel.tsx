/** The right-hand panel: the tree of scene objects, the "add" menu and the properties of the selection. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { askDelete, pickModelFile, stage, toggleOpen } from '../app/controller.ts';
import { LAYOUT, isOpen, ui, useUi } from '../app/store.ts';
import type { AddKind, TreeItem } from '../engine/StageEngine.ts';
import { Inspector } from './Inspector.tsx';
import { PropCatalog } from './PropCatalog.tsx';
import { Floating, IconButton, MenuItem, cx, tip, useStageBox } from './kit.tsx';
import { Icon, NODE_ICONS } from './icons.tsx';
import type { IconName } from './icons.tsx';

const ROW = 40;
const PITCH = 44;

const ADD_ITEMS: [AddKind, string, IconName][] = [
  ['sphere', '球体', 'sphere'],
  ['box', '立方体', 'mesh'],
  ['pyramid', '棱锥', 'pyramid'],
  ['sun', '平行光', 'light'],
  ['point', '点光源', 'bulb'],
  ['spot', '聚光灯', 'spot'],
  ['camera', '相机', 'camera'],
];

const PEOPLE: [AddKind, string][] = [
  ['figure', '人偶'],
  ['child', '小孩'],
  ['blocky', '方块人'],
];

function AddMenu({ onClose, onCatalog }: { onClose: () => void; onCatalog: () => void }) {
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  return (
    <div role="menu" className="w-[220px] p-1.5">
      <p className="px-2.5 pb-1 pt-1.5 text-xs text-dim">添加对象</p>
      {ADD_ITEMS.map(([kind, label, icon]) => (
        <MenuItem key={kind} icon={icon} label={label} onClick={run(() => stage()?.add(kind))} />
      ))}
      <MenuItem icon="folder" label="素材库…" onClick={onCatalog} />
      <MenuItem icon="model" label="导入 GLB 模型…" onClick={run(pickModelFile)} />
      <p className="px-2.5 pb-1 pt-2.5 text-xs text-dim">角色</p>
      {PEOPLE.map(([kind, label]) => (
        <MenuItem key={kind} icon="person" label={label} onClick={run(() => stage()?.add(kind))} />
      ))}
    </div>
  );
}

function RenameField({ item }: { item: TreeItem }) {
  const [text, setText] = useState(item.name);
  const settled = useRef(false);
  // Enter and Escape settle the name themselves: a blur does not follow while the window is in the background.
  const finish = (keep: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (keep) stage()?.rename(item.id, text);
    ui.set({ renaming: null });
  };
  return (
    <input
      autoFocus
      aria-label="对象名称"
      value={text}
      maxLength={128}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setText(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter') finish(true);
        if (event.key === 'Escape') finish(false);
      }}
      className="min-w-0 flex-1 rounded bg-float px-1 text-sm font-medium text-white outline-none ring-1 ring-white/70"
    />
  );
}

function RowAction({ icon, label, onClick, pinned }: { icon: IconName; label: string; onClick: () => void; pinned?: boolean }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      className={cx('size-4 shrink-0 place-items-center text-white/60 hover:text-white', pinned ? 'grid' : 'hidden group-hover:grid')}
    >
      <Icon name={icon} size={14} />
    </button>
  );
}

function TreeRow({
  item,
  top,
  selected,
  open,
  renaming,
  hiddenBy,
}: {
  item: TreeItem;
  top: number;
  selected: boolean;
  open: boolean;
  renaming: boolean;
  /** The group that hides this object along with everything in it, when that is why it is not shown. */
  hiddenBy?: TreeItem;
}) {
  const real = item.type !== 'waypoint';
  const readOnly = useUi((s) => s.readOnly);
  return (
    <div
      role="treeitem"
      aria-level={item.depth + 1}
      aria-selected={selected}
      aria-expanded={item.childCount > 0 ? open : undefined}
      data-node={item.id}
      onClick={() => stage()?.select(item.id)}
      className={cx(
        'group absolute left-0 right-0 flex h-10 cursor-pointer items-center gap-1 rounded-lg pr-2 text-sm font-medium',
        selected ? 'bg-field text-white' : 'text-dim hover:bg-white/4',
        (!item.visible || hiddenBy) && 'opacity-60',
      )}
      style={{ top, paddingLeft: 4 + item.depth * 12 }}
    >
      {item.childCount > 0 ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={`${open ? '收起' : '展开'} ${item.name}`}
          onClick={(event) => {
            event.stopPropagation();
            // With Alt held, everything inside opens or closes along with it.
            toggleOpen(item.id, !open, event.altKey);
          }}
          className="grid size-4 shrink-0 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white"
        >
          <Icon name="chevronRight" size={12} className={cx('transition-transform', open && 'rotate-90')} />
        </button>
      ) : (
        <span className="size-4 shrink-0" />
      )}
      <Icon name={NODE_ICONS[item.type] ?? 'mesh'} className="shrink-0" />
      {renaming ? (
        <RenameField item={item} />
      ) : (
        <span className="min-w-0 flex-1 truncate" {...tip(item.name, { light: true })}>
          {item.name}
        </span>
      )}
      {!renaming && item.childCount > 0 && !open && (
        <span className="shrink-0 rounded-full bg-white/8 px-1.5 text-[11px] leading-4 text-white/60 group-hover:hidden">{item.childCount}</span>
      )}
      {!renaming && readOnly && <RowAction icon="focus" label={`聚焦 ${item.name}`} onClick={() => stage()?.focus(item.id)} />}
      {!renaming && !readOnly && (
        <>
          {real && <RowAction icon="pencil" label="重命名" onClick={() => ui.set({ renaming: item.id })} />}
          {real && item.visible && hiddenBy ? (
            <RowAction icon="eyeOff" label={`随「${hiddenBy.name}」一起隐藏，点击选中它`} pinned onClick={() => stage()?.select(hiddenBy.id)} />
          ) : (
            real && <RowAction icon={item.visible ? 'eye' : 'eyeOff'} label={item.visible ? '隐藏' : '显示'} pinned={!item.visible} onClick={() => stage()?.setVisible(item.id, !item.visible)} />
          )}
          <RowAction icon="trash" label={`删除 ${item.name}`} onClick={() => askDelete(item.id)} />
          <RowAction icon="focus" label={`聚焦 ${item.name}`} onClick={() => stage()?.focus(item.id)} />
        </>
      )}
    </div>
  );
}

/** A filter box shows up once a scene holds more objects than this. */
const FILTER_FROM = 8;
/** What each kind of object may be looked for by, besides its name. */
const KIND_WORDS: Record<string, string> = {
  group: 'group 分组 组',
  mesh: 'mesh 形状 网格 模型',
  light: 'light 灯光 光源',
  camera: 'camera 相机 机位',
  path: 'path 路径 路线',
  marker: 'marker 标记点',
  waypoint: 'waypoint 路径点 机位点',
  character: 'character 角色 人物 人偶',
};

function Tree({ height }: { height: number }) {
  const tree = useUi((s) => s.tree);
  const expanded = useUi((s) => s.expanded);
  const selection = useUi((s) => s.selection);
  const reveal = useUi((s) => s.reveal);
  const renaming = useUi((s) => s.renaming);
  const ready = useUi((s) => s.status === 'ready');
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [query, setQuery] = useState('');
  const filterable = tree.length > FILTER_FROM;
  const wanted = filterable ? query.trim().toLowerCase() : '';

  const byId = useMemo(() => new Map(tree.map((item) => [item.id, item])), [tree]);
  // Objects hidden only because a group they sit in is hidden, with that group.
  const hiders = useMemo(() => {
    const out = new Map<string, TreeItem>();
    for (const item of tree) {
      for (let parent = item.parent ? byId.get(item.parent) : undefined; parent; parent = parent.parent ? byId.get(parent.parent) : undefined) {
        if (!parent.visible) {
          out.set(item.id, parent);
          break;
        }
      }
    }
    return out;
  }, [tree, byId]);

  // Only rows whose every ancestor is open are listed; while filtering, what matches and the groups it sits in.
  const rows = useMemo(() => {
    if (wanted) {
      const keep = new Set<string>();
      for (const item of tree) {
        if (!`${item.name} ${KIND_WORDS[item.type] ?? item.type}`.toLowerCase().includes(wanted)) continue;
        for (let at: TreeItem | undefined = item; at && !keep.has(at.id); at = at.parent ? byId.get(at.parent) : undefined) keep.add(at.id);
      }
      return tree.filter((item) => keep.has(item.id));
    }
    const listed: TreeItem[] = [];
    let hiddenBelow = Number.POSITIVE_INFINITY;
    for (const item of tree) {
      if (item.depth > hiddenBelow) continue;
      hiddenBelow = Number.POSITIVE_INFINITY;
      listed.push(item);
      if (item.childCount > 0 && !isOpen(expanded, item)) hiddenBelow = item.depth;
    }
    return listed;
  }, [tree, expanded, wanted, byId]);

  useEffect(() => {
    const element = scroller.current;
    if (!reveal || !element) return;
    const index = rows.findIndex((item) => item.id === reveal.id);
    if (index < 0) return;
    const top = index * PITCH;
    if (top < element.scrollTop || top + ROW > element.scrollTop + element.clientHeight) {
      element.scrollTop = Math.max(0, top - (element.clientHeight - ROW) / 2);
    }
    // `rows` is read at the moment of the reveal on purpose: later tree changes must not scroll again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const index = rows.findIndex((item) => item.id === selection);
    const current = rows[index];
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))];
      if (next) stage()?.select(next.id);
    } else if (current && current.childCount > 0 && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      toggleOpen(current.id, event.key === 'ArrowRight');
    }
  };

  const filterHeight = filterable ? 36 : 0;
  const listHeight = Math.max(ROW, height - filterHeight);
  const first = Math.max(0, Math.floor(scrollTop / PITCH) - 3);
  const last = Math.min(rows.length, Math.ceil((scrollTop + listHeight) / PITCH) + 3);
  return (
    <div style={{ height }}>
      {filterable && (
        <label className="mb-1 flex h-8 items-center gap-2 rounded-lg bg-white/5 px-2 text-xs focus-within:ring-1 focus-within:ring-white/30">
          <Icon name="search" size={14} className="shrink-0 text-white/35" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') setQuery('');
            }}
            placeholder="按名称或类型筛选"
            aria-label="筛选场景对象"
            className="min-w-0 flex-1 bg-transparent text-white outline-none placeholder:text-white/30"
          />
          {query !== '' && (
            <button type="button" aria-label="清除筛选" title="清除筛选" onClick={() => setQuery('')} className="grid size-4 shrink-0 place-items-center rounded text-white/40 hover:text-white">
              <Icon name="close" size={12} />
            </button>
          )}
        </label>
      )}
      <div
        ref={scroller}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        className="thin-scroll overflow-y-auto overflow-x-hidden outline-none"
        style={{ height: listHeight }}
      >
        {ready && tree.length === 0 && (
          <div className="grid h-full place-items-center px-4 text-center">
            <div>
              <p className="text-xs text-white/40">场景是空的</p>
              <p className="mt-1 text-[11px] leading-relaxed text-white/25">点右上角的 + 加形状、灯光、相机或角色，也可以导入 GLB。</p>
            </div>
          </div>
        )}
        {tree.length > 0 && rows.length === 0 && (
          <div className="grid h-full place-items-center px-4 text-center">
            <p className="text-xs text-white/40">没有对象匹配“{query.trim()}”</p>
          </div>
        )}
        <div role="tree" aria-label="场景对象" className="relative" style={{ height: Math.max(0, rows.length * PITCH - 4) }}>
          {rows.slice(first, last).map((item, offset) => (
            <TreeRow
              key={item.id}
              item={item}
              top={(first + offset) * PITCH}
              selected={item.id === selection}
              open={wanted ? true : isOpen(expanded, item)}
              renaming={renaming === item.id}
              hiddenBy={hiders.get(item.id)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** A draggable divider. Reports the pointer's travel since the press; arrow keys nudge. */
function Divider({
  label,
  vertical,
  value,
  min,
  max,
  onChange,
  className,
}: {
  label: string;
  vertical: boolean;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  className: string;
}) {
  const start = useRef<{ at: number; value: number } | null>(null);
  const clampTo = (next: number) => Math.round(Math.max(min, Math.min(max, next)));
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = { at: vertical ? event.clientX : event.clientY, value };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const travel = (vertical ? event.clientX : event.clientY) - start.current.at;
    // The width divider sits on the panel's left edge: dragging left makes the panel wider.
    onChange(clampTo(start.current.value + (vertical ? -travel : travel)));
  };
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const grow = vertical ? 'ArrowLeft' : 'ArrowDown';
    const shrink = vertical ? 'ArrowRight' : 'ArrowUp';
    if (event.key === grow) onChange(clampTo(value + 10));
    else if (event.key === shrink) onChange(clampTo(value - 10));
    else if (event.key === 'Home') onChange(min);
    else if (event.key === 'End') onChange(max);
    else return;
    event.preventDefault();
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (start.current = null)}
      onPointerCancel={() => (start.current = null)}
      onKeyDown={onKeyDown}
      className={cx('z-10 outline-none after:absolute after:bg-white/0 after:transition-colors hover:after:bg-white/20 focus-visible:after:bg-white/30', className)}
    />
  );
}

export function ScenePanel() {
  const box = useStageBox();
  const mode = useUi((s) => s.mode);
  const rightOpen = useUi((s) => s.rightOpen);
  const rightWidth = useUi((s) => s.rightWidth);
  const treeHeight = useUi((s) => s.treeHeight);
  const hasSelection = useUi((s) => s.values !== null);
  const readOnly = useUi((s) => s.readOnly);
  const addTick = useUi((s) => s.addMenuTick);
  const [adding, setAdding] = useState<'menu' | 'catalog' | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (addTick > 0) setAdding('menu');
  }, [addTick]);

  if (mode !== 'stage' || !rightOpen) return null;
  return (
    <aside aria-label="对象栏" className="absolute right-0 top-12 z-10 flex flex-col bg-panel" style={{ width: rightWidth, bottom: box.bottom }}>
      <Divider
        label="调整对象栏宽度"
        vertical
        value={rightWidth}
        min={LAYOUT.rightMin}
        max={LAYOUT.rightMax}
        onChange={(next) => ui.set({ rightWidth: next })}
        className="absolute -left-1 bottom-0 top-0 w-2 cursor-col-resize after:bottom-0 after:left-[3px] after:top-0 after:w-0.5"
      />
      <div className="flex h-12 shrink-0 items-center gap-1 px-3">
        <Icon name="folder" className="shrink-0" />
        <span className="flex-1 text-sm font-medium">场景对象</span>
        {!readOnly && <IconButton icon="plus" label="添加对象 · Shift+A" buttonRef={addButton} onClick={() => setAdding(adding ? null : 'menu')} className="rounded-[10px]" />}
      </div>
      <div className="relative mb-px shrink-0 px-3">
        <Tree height={treeHeight} />
        <Divider
          label="调整对象列表高度"
          vertical={false}
          value={treeHeight}
          min={LAYOUT.treeMin}
          max={LAYOUT.treeMax}
          onChange={(next) => ui.set({ treeHeight: next })}
          className="absolute -bottom-1 left-0 right-0 h-2 cursor-row-resize after:left-0 after:right-0 after:top-[3px] after:h-0.5"
        />
      </div>
      {hasSelection && !readOnly && <Inspector />}
      {adding === 'menu' && !readOnly && (
        <Floating anchor={addButton} placement="below-end" gap={8} onClose={() => setAdding(null)} label="添加对象" className="rounded-2xl">
          <AddMenu onClose={() => setAdding(null)} onCatalog={() => setAdding('catalog')} />
        </Floating>
      )}
      {adding === 'catalog' && !readOnly && (
        <Floating anchor={addButton} placement="below-end" gap={8} onClose={() => setAdding(null)} label="素材库" className="rounded-2xl">
          <PropCatalog />
        </Floating>
      )}
    </aside>
  );
}

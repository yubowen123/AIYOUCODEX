import { embedded } from '../app/host.ts';
/** The chrome along the top: project menu, view tools, the mode switch, share and export. */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  askDeleteProject,
  cancelVideo,
  captureViewport,
  copySharedProject,
  exportImage,
  exportScene,
  exportVideo,
  newBlankScene,
  openModelSettings,
  newProject,
  openProjects,
  pickSceneFile,
  renameProject,
  resetProject,
  saveNow,
  setSharing,
  sharingState,
  stage,
  toast,
} from '../app/controller.ts';
import { LAYOUT, ui, useUi } from '../app/store.ts';
import type { SaveState } from '../app/store.ts';
import { videoSize } from '../app/video.ts';
import { ASPECTS } from '../protocol/types.ts';
import { Floating, IconButton, MenuItem, cx, tip, useStageBox } from './kit.tsx';
import { Icon } from './icons.tsx';

const SAVE_LABELS: Record<SaveState, string> = {
  saved: '已保存在本机',
  saving: '正在保存…',
  unsaved: '有改动，稍后自动保存',
  failed: '没能保存到本机',
  linked: '关联文件，改动不会写回',
  shared: '只读的分享副本，改不了也不会保存',
};

function ProjectMenu({ onClose }: { onClose: () => void }) {
  const saveState = useUi((s) => s.saveState);
  const linked = useUi((s) => s.linkedFile);
  const readOnly = useUi((s) => s.readOnly);
  const run = (action: () => void) => () => {
    onClose();
    action();
  };
  if (readOnly) {
    return (
      <div role="menu" className="w-[216px] p-1.5">
        <MenuItem icon="home" label="回到主页" onClick={run(() => void openProjects(true))} />
        <MenuItem icon="group" label="全部项目" onClick={run(() => void openProjects(false))} />
        <div className="mx-2.5 my-1.5 h-px bg-white/8" />
        <p className="px-2.5 py-1 text-xs leading-[18px] text-dim">{SAVE_LABELS.shared}</p>
        <MenuItem icon="plus" label="复制一份到我的项目" onClick={run(() => void copySharedProject())} />
      </div>
    );
  }
  return (
    <div role="menu" className="w-[216px] p-1.5">
      <MenuItem icon="home" label="回到主页" onClick={run(() => void openProjects(true))} />
      <MenuItem icon="group" label="全部项目" onClick={run(() => void openProjects(false))} />
      <MenuItem icon="plus" label="新建项目" onClick={run(() => void newProject())} />
      <MenuItem icon="reset" label="换成空白场景" onClick={run(() => void newBlankScene())} />
      <div className="mx-2.5 my-1.5 h-px bg-white/8" />
      <p className="truncate px-2.5 py-1 text-xs text-dim">{linked ? `${SAVE_LABELS.linked}：${linked.split('/').pop()}` : SAVE_LABELS[saveState]}</p>
      <MenuItem icon="save" label="立即保存" disabled={linked !== null} onClick={run(() => void saveNow())} />
      <MenuItem icon="download" label="导入场景（GLB）…" onClick={run(pickSceneFile)} />
      <MenuItem icon="upload" label="导出场景（GLB）" onClick={run(() => void exportScene())} />
      <div className="mx-2.5 my-1.5 h-px bg-white/8" />
      <MenuItem icon="reset" label="恢复示例场景" onClick={run(() => void resetProject())} />
      <MenuItem icon="trash" label="删除当前项目" danger onClick={run(askDeleteProject)} />
    </div>
  );
}

/** Project menu, project name and the left-panel switch. Floats as a pill, or sits in the left panel's header. */
export function ProjectBar({ floating }: { floating: boolean }) {
  const name = useUi((s) => s.projectName);
  const leftOpen = useUi((s) => s.leftOpen);
  const mode = useUi((s) => s.mode);
  const readOnly = useUi((s) => s.readOnly);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const settled = useRef(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Enter and Escape settle the name themselves: a blur does not follow while the window is in the background.
  const finishRename = (value: string) => {
    if (settled.current) return;
    settled.current = true;
    setEditing(false);
    if (value.trim() !== name) renameProject(value);
  };
  return (
    <div className={cx('flex items-center gap-1', floating ? 'absolute left-3 top-3 z-20 h-9 w-60 rounded-xl bg-pill px-1' : 'h-12 px-2.5')}>
      <button
        ref={trigger}
        type="button"
        aria-label="项目菜单"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-7 w-[57px] shrink-0 items-center justify-center gap-1 rounded-lg text-white hover:bg-white/10"
      >
        <Icon name="mesh" size={19} />
        <Icon name="chevronDown" size={12} className="opacity-60" />
      </button>
      {editing ? (
        <input
          autoFocus
          aria-label="项目名称"
          defaultValue={name}
          maxLength={128}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => finishRename(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') finishRename(event.currentTarget.value);
            else if (event.key === 'Escape') finishRename(name);
          }}
          className="h-6 min-w-0 flex-1 rounded bg-field px-1.5 text-sm font-medium outline-none ring-1 ring-accent/70"
        />
      ) : (
        <span
          className="min-w-0 flex-1 truncate text-sm font-medium"
          onDoubleClick={() => {
            if (readOnly) return;
            settled.current = false;
            setEditing(true);
          }}
          {...tip(readOnly ? `${name}（只读）` : name)}
        >
          {name || '…'}
        </span>
      )}
      {readOnly && <span className="shrink-0 rounded-md bg-white/8 px-1.5 py-0.5 text-[11px] text-white/70">只读</span>}
      {mode === 'stage' && <IconButton icon="panelLeft" label={leftOpen ? '收起视角栏' : '展开视角栏'} onClick={() => ui.set({ leftOpen: !leftOpen })} />}
      {open && (
        <Floating anchor={trigger} placement="below-start" onClose={() => setOpen(false)} label="项目菜单" className="rounded-2xl">
          <ProjectMenu onClose={() => setOpen(false)} />
        </Floating>
      )}
    </div>
  );
}

function AspectPopover({ onClose }: { onClose: () => void }) {
  const aspect = useUi((s) => s.aspect);
  return (
    <div className="w-[178px] p-3">
      <p className="pb-2.5 text-xs text-dim">画幅比例</p>
      <div className="grid grid-cols-3 gap-1.5">
        {ASPECTS.map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={item === aspect}
            onClick={() => {
              stage()?.setAspect(item);
              onClose();
            }}
            className={cx('h-7 rounded-lg text-xs transition-colors', item === aspect ? 'bg-white text-black' : 'bg-white/6 text-white/85 hover:bg-white/12')}
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Timeline switch, snapshot, aspect ratio, undo and redo. */
export function ViewTools() {
  const box = useStageBox();
  const mode = useUi((s) => s.mode);
  const leftOpen = useUi((s) => s.leftOpen);
  const timelineOpen = useUi((s) => s.timelineOpen);
  const capturing = useUi((s) => s.capturing);
  const canUndo = useUi((s) => s.canUndo);
  const canRedo = useUi((s) => s.canRedo);
  const annotating = useUi((s) => s.annotating);
  const readOnly = useUi((s) => s.readOnly);
  const [ratioOpen, setRatioOpen] = useState(false);
  const ratioButton = useRef<HTMLButtonElement>(null);
  if (annotating) return null;
  const docked = mode === 'stage' && leftOpen;
  const editable = mode === 'stage';
  const tool = 'bg-tool hover:bg-[#2f2f2f]';
  return (
    <div role="toolbar" aria-label="视图工具" className="stage-tools absolute z-20 flex h-7 items-center gap-1.5" style={docked ? { left: box.left + 10, top: 10 } : { left: 258, top: 16 }}>
      <IconButton
        icon="clock"
        label={timelineOpen ? '收起时间轴' : '展开时间轴'}
        active={timelineOpen}
        pressed={timelineOpen}
        className={timelineOpen ? undefined : tool}
        onClick={() => ui.set({ timelineOpen: !timelineOpen })}
      />
      <IconButton icon="snapshot" label={capturing ? '正在导出…' : '截取当前画面'} className={cx(tool, capturing && 'animate-pulse')} onClick={captureViewport} />
      {!readOnly && (
        <>
          <IconButton icon="ratio" label="画幅比例" buttonRef={ratioButton} className={tool} onClick={() => setRatioOpen(!ratioOpen)} />
          <div className="flex h-7 w-[54px] items-center justify-center rounded-lg bg-tool">
            <IconButton icon="undo" label="撤销" disabled={!editable || !canUndo} className="size-[26px]" onClick={() => stage()?.undo()} />
            <IconButton icon="redo" label="重做" disabled={!editable || !canRedo} className="size-[26px]" onClick={() => stage()?.redo()} />
          </div>
        </>
      )}
      {ratioOpen && (
        <Floating anchor={ratioButton} placement="below-start" gap={8} onClose={() => setRatioOpen(false)} label="画幅比例" className="rounded-xl">
          <AspectPopover onClose={() => setRatioOpen(false)} />
        </Floating>
      )}
    </div>
  );
}

/** The two-way switch between arranging the scene and watching the shots. */
export function ModeSwitch() {
  const box = useStageBox();
  const mode = useUi((s) => s.mode);
  const options = [
    { id: 'stage' as const, label: '布景编排', icon: 'stage' as const },
    { id: 'film' as const, label: '镜头预览', icon: 'film' as const },
  ];
  return (
    <div
      role="toolbar"
      aria-label="模式"
      className="stage-mode absolute top-3 z-20 flex h-12 w-56 items-center rounded-full bg-pill p-2 transition-[left] duration-200"
      style={{ left: `clamp(${box.left?box.left+176:427}px,calc(${box.left}px + (100% - ${box.left + box.right}px) / 2 - 112px),calc(100% - ${(box.right||210)+236}px))` }}
    >
      <span
        className="absolute left-2 top-2 h-8 w-[103px] rounded-full bg-white transition-transform duration-[240ms] ease-glide"
        style={{ transform: `translateX(${mode === 'film' ? 105 : 0}px)` }}
      />
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={mode === option.id}
          onClick={() => stage()?.setMode(option.id)}
          className={cx(
            'relative z-10 flex h-8 w-[103px] items-center justify-center gap-1.5 rounded-full text-[13px] font-medium transition-colors duration-[240ms]',
            option.id === 'film' && 'ml-0.5',
            mode === option.id ? 'text-[#1a1a1a]' : 'text-[#eeeeee]',
          )}
        >
          <Icon name={option.icon} />
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SharePopover() {
  const [link, setLink] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(true);
  const take = (state: Promise<{ open: boolean; url: string }>) => {
    setBusy(true);
    void state
      .then((next) => {
        setOpen(next.open);
        setLink(next.url);
      })
      .catch(() => toast('没能更新分享设置', 'error'))
      .finally(() => setBusy(false));
  };
  useEffect(() => take(sharingState()), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('已复制链接', 'ok');
    } catch {
      toast('浏览器不允许写入剪贴板', 'error');
    }
  };
  return (
    <div className="w-[339px] p-5">
      <p className="text-base font-medium">分享这个项目</p>
      <p className="pb-1.5 pt-4 text-xs text-dim">链接</p>
      <div className="flex h-9 items-center rounded-[10px] bg-field px-3 text-[13px] text-white/80 select-text">
        <span className="truncate">{busy ? '正在更新…' : link || '打开分享后生成'}</span>
      </div>
      <p className="pt-2 text-xs leading-[18px] text-dim">
        链接打开的是开启分享那一刻的只读副本：能看、能播放，也能“复制一份”成自己的项目。之后的修改不会同步过去；关掉再打开分享会换一个新链接。
        {link && !busy && (
          <a href={link} target="_blank" rel="noreferrer" className="ml-1 text-accent hover:underline">
            打开看看
          </a>
        )}
      </p>
      <button
        type="button"
        disabled={busy}
        aria-pressed={open}
        onClick={() => take(setSharing(!open))}
        className="mt-3 flex h-9 w-full items-center justify-between rounded-[10px] bg-white/5 px-3 text-[13px] hover:bg-white/10 disabled:opacity-60"
      >
        <span>{open ? '拿到链接的人可查看' : '只有自己能看'}</span>
        <Icon name="chevronDown" size={14} className="opacity-60" />
      </button>
      <button type="button" disabled={!link || busy} onClick={() => void copy()} className="mt-3 h-9 w-full rounded-[10px] bg-accent text-[13px] font-medium text-black hover:brightness-110 disabled:opacity-50">
        复制链接
      </button>
    </div>
  );
}

type ExportTab = 'video' | 'image' | 'model';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex h-10 items-center justify-between text-[13px]">
      <span className="text-dim">{label}</span>
      <span className="flex items-center gap-1 text-white/90">{children}</span>
    </div>
  );
}

function Choice<T extends string>({ value, options, onChange, disabled }: { value: T; options: readonly T[]; onChange: (next: T) => void; disabled?: boolean }) {
  return (
    <span className="flex rounded-lg bg-white/6 p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={option === value}
          disabled={disabled}
          onClick={() => onChange(option)}
          className={cx('h-6 rounded-md px-2.5 text-xs transition-colors', option === value ? 'bg-white text-black' : 'text-white/70 hover:text-white')}
        >
          {option}
        </button>
      ))}
    </span>
  );
}

function ExportPopover() {
  const name = useUi((s) => s.projectName);
  const aspect = useUi((s) => s.aspect);
  const progress = useUi((s) => s.videoProgress);
  const sending = useUi((s) => s.canvasExport);
  const unavailable = useUi((s) => s.agentBusy || s.status !== 'ready' || s.readOnly || s.linkedFile !== null);
  const busy = progress !== null || sending !== null;
  const [tab, setTab] = useState<ExportTab>('video');
  const [videoFormat, setVideoFormat] = useState<'MP4' | 'WebM'>('MP4');
  const size = videoSize(aspect);
  const video = `${size.width} × ${size.height}`;
  const viewport = stage()?.imageBounds();
  const format = videoFormat === 'MP4' ? 'mp4' : 'webm';
  const tabs: [ExportTab, string][] = [
    ['video', '视频'],
    ['image', '图片'],
    ['model', '3D 文件'],
  ];
  const primary = 'h-9 flex-1 rounded-[10px] bg-accent text-[13px] font-medium text-black hover:brightness-110';
  const secondary = 'h-9 flex-1 rounded-[10px] bg-white/8 text-[13px] hover:bg-white/14';
  return (
    <div className="flex h-[348px] max-h-[var(--floating-height)] w-[339px] max-w-[calc(100vw-24px)] flex-col overflow-y-auto p-5 [@media(max-height:415px)]:p-3">
      <p className="shrink-0 truncate text-base font-medium [@media(max-height:320px)]:hidden">{name}</p>
      <div className="mt-4 flex shrink-0 rounded-xl [@media(max-height:415px)]:mt-1 border border-white/10 bg-white/5 p-1">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            disabled={busy}
            onClick={() => setTab(id)}
            className={cx('h-8 flex-1 rounded-lg text-xs font-medium transition-colors', tab === id ? 'bg-white text-[#1a1a1a]' : 'text-white/50 hover:text-white/80')}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="my-2 min-h-0 flex-1 overflow-y-auto overscroll-contain [@media(max-height:415px)]:[&>div]:h-8">
        {tab === 'video' && (
          <>
            <Row label="画质">高清</Row>
            <Row label="格式">
              <Choice value={videoFormat} options={['MP4', 'WebM'] as const} onChange={setVideoFormat} disabled={busy} />
            </Row>
            <Row label="分辨率">{video}</Row>
          </>
        )}
        {tab === 'image' && (
          <>
            <Row label="格式">PNG</Row>
            <Row label="分辨率">{viewport ? `${viewport.width} × ${viewport.height}` : '—'}</Row>
            <Row label="内容">{stage()?.isFramed() ? '当前镜头画幅' : '当前视角'} · 不含辅助线</Row>
          </>
        )}
        {tab === 'model' && (
          <>
            <Row label="格式">GLB</Row>
            <Row label="内容">整个场景和时间轴</Row>
            <Row label="用途">可再导入，也能用别的 3D 软件打开</Row>
          </>
        )}
        {embedded && tab !== 'model' && <Row label="画布目标">AIYOUcodex 创作画布</Row>}
      </div>
      <div className="flex shrink-0 gap-2" aria-busy={busy}>
        {sending ? (
          <button type="button" disabled aria-live="polite" className={secondary}>
            {sending === 'preparing' ? '正在生成图片…' : sending === 'saving' ? '正在保存预演项目…' : '正在写入创作画布…'}
          </button>
        ) : progress !== null ? (
          <>
            <button type="button" disabled aria-live="polite" className={cx(secondary, 'tabular-nums')}>
              正在导出 {Math.floor(progress * 100)}%
            </button>
            <button type="button" className={secondary} onClick={cancelVideo}>取消</button>
          </>
        ) : tab === 'model' ? (
          <button type="button" className={primary} onClick={() => void exportScene()}>下载文件</button>
        ) : (
          <>
            <button type="button" className={embedded ? secondary : primary}
              onClick={() => void (tab === 'image' ? exportImage() : exportVideo(format))}>
              {tab === 'image' ? '下载图片' : '下载视频'}
            </button>
            {embedded && (
              <button type="button" className={cx(primary, 'disabled:opacity-50')} disabled={unavailable}
                title={unavailable ? '请等待可编辑的预演项目就绪' : '保存预演项目并在 AIYOUcodex 创作画布中打开'}
                onClick={() => void (tab === 'image' ? exportImage('canvas') : exportVideo(format, 'canvas'))}>
                导出到画布
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Right-panel switch, share and export. Docked on the right panel, or floating as a pill. */
export function RightChrome() {
  const [guides,setGuides] = useState(false);
  const [environment,setEnvironment] = useState(true);
  const harbor = useUi(s=>s.tree.some(n=>n.id==='town')) && !!stage()?.hasHarbor();
  const mode = useUi((s) => s.mode);
  const rightOpen = useUi((s) => s.rightOpen);
  const rightWidth = useUi((s) => s.rightWidth);
  const readOnly = useUi((s) => s.readOnly);
  const ready = useUi((s) => s.status === 'ready');
  // An agent service is there and has no model to run on: the way to set one up is pointed out.
  const noModels = useUi((s) => s.models !== null && s.models.length === 0);
  const hostModel = useUi((s) => s.models?.[0]?.name);
  const [panel, setPanel] = useState<'share' | 'export' | null>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const exportButton = useRef<HTMLButtonElement>(null);
  const docked = mode === 'stage' && rightOpen;
  if (readOnly) {
    return (
      <div
        className={cx('absolute z-20 flex items-center', docked ? 'right-0 top-0 h-12 border-b border-white/6 bg-panel pl-3 pr-2' : 'right-3 top-3 h-9 rounded-xl bg-pill px-1')}
        style={docked ? { width: Math.max(rightWidth, LAYOUT.rightMin) } : undefined}
      >
        {mode === 'stage' && <IconButton icon="panelRight" label={rightOpen ? '收起对象栏' : '展开对象栏'} onClick={() => ui.set({ rightOpen: !rightOpen })} />}
        <span className="flex-1" />
        {ready && (
          <button
            type="button"
            onClick={() => void copySharedProject()}
            {...tip('用这个场景新建一个自己的项目，就能修改了')}
            className="ml-1 flex h-7 shrink-0 items-center justify-center gap-1 rounded-lg bg-accent px-2.5 text-[13px] font-medium text-black hover:brightness-110"
          >
            <Icon name="plus" size={14} />
            复制一份
          </button>
        )}
      </div>
    );
  }
  return (
    <div
      className={cx('absolute z-20 flex items-center', docked ? 'right-0 top-0 h-12 border-b border-white/6 bg-panel pl-3 pr-2' : 'right-3 top-3 h-9 rounded-xl bg-pill px-1', !docked && mode === 'stage' && 'min-w-[204px]')}
      style={docked ? { width: Math.max(rightWidth, LAYOUT.rightMin) } : undefined}
    >
      {mode === 'stage' && <IconButton icon="panelRight" label={rightOpen ? '收起对象栏' : '展开对象栏'} onClick={() => ui.set({ rightOpen: !rightOpen })} />}
      <span className="flex-1" />
      {embedded && harbor && <button type="button" aria-pressed={environment} title="海港环境 · 远景、近岸植被与水面延伸（预览、图片和视频）"
        className={cx('shrink-0 rounded-lg px-1.5 py-1 text-xs hover:bg-white/10',environment?'bg-accent/15 text-accent':'text-white/75')}
        onClick={()=>{stage()?.setEnvironment(!environment);setEnvironment(!environment)}}>环境</button>}
      {embedded ? (
        <button type="button" aria-pressed={guides}
          className={cx('rounded-lg px-2 py-1 text-xs hover:bg-white/10',guides?'bg-accent/15 text-accent':'text-white/75')}
          title={'显示网格、灯光、机位和轨迹 · '+(hostModel ?? (noModels ? '模型不可用' : 'Codex'))}
          onClick={()=>{stage()?.setGuides(!guides);setGuides(!guides)}}>辅助线</button>
      ) : <button
        type="button"
        aria-label="模型设置"
        onClick={openModelSettings}
        {...tip(noModels ? '还没有配置模型：在这里填接口地址、API Key 和模型名' : '模型设置：接口地址、API Key、模型名')}
        className="relative mr-0.5 flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[13px] text-white/85 transition-colors hover:bg-white/10"
      >
        <Icon name="sliders" />
        模型
        {noModels && <span aria-hidden="true" className="absolute right-0 top-0 size-1.5 rounded-full bg-accent" />}
      </button>}
      <IconButton icon="share" label="分享" buttonRef={shareButton} onClick={() => setPanel(panel === 'share' ? null : 'share')} />
      <button
        ref={exportButton}
        type="button"
        aria-expanded={panel === 'export'}
        onClick={() => setPanel(panel === 'export' ? null : 'export')}
        className="ml-1 flex h-7 w-[72px] shrink-0 items-center justify-center gap-1 rounded-lg bg-accent text-[13px] font-medium text-black hover:brightness-110"
      >
        <Icon name="upload" size={14} />
        导出
      </button>
      {panel === 'share' && (
        <Floating anchor={shareButton} placement="below-end" gap={10} onClose={() => setPanel(null)} label="分享" className="rounded-3xl">
          <SharePopover />
        </Floating>
      )}
      {panel === 'export' && (
        <Floating anchor={exportButton} placement="below-end" gap={10} onClose={() => setPanel(null)} label="导出" className="rounded-3xl">
          <ExportPopover />
        </Floating>
      )}
    </div>
  );
}

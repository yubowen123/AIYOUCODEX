import {propose,version,getDetail,overview,restoreReview} from './director.ts';
import { embedded } from './host.ts';
import { sendToCanvas } from './canvas-export.ts';
/**
 * Glue between the interface, the stage and the server stand-in:
 * every button ends up calling one of these functions.
 */
import { MockBackend } from '../backend/mock.ts';
import type {
  AgentMessage,
  AgentReply,
  AgentTarget,
  DraftPart,
  ModelDraft,
  ModelSetup,
  ModelTest,
  ProjectChange,
  ProviderDraft,
  SceneEdits,
  SceneReceipt,
  StageBackend,
  Workspace,
} from '../backend/types.ts';
import { StageEngine } from '../engine/StageEngine.ts';
import type { EngineEvent } from '../engine/StageEngine.ts';
import { readGlb } from '../glb/read.ts';
import type { GlbScene } from '../glb/read.ts';
import { writeGlb } from '../glb/write.ts';
import { emptyAssets, mergeAssets } from '../model/build.ts';
import type { SceneAssets } from '../model/build.ts';
import { carryEdits, diffScenes, importedAssets } from '../protocol/diff.ts';
import type { CarryResult } from '../protocol/diff.ts';
import { roundNumbers } from '../protocol/format.ts';
import { emptyJournal, hasBatch, recordBatch, sealJournal, settleBatch, waitingBatches } from '../protocol/journal.ts';
import type { Journal } from '../protocol/journal.ts';
import { applyOperations } from '../protocol/ops.ts';
import type { ImportedScene, Operation } from '../protocol/ops.ts';
import type { SceneOutline } from '../protocol/outline.ts';
import { SCENE_FORMAT, SCENE_VERSION, walkNodes } from '../protocol/types.ts';
import type { PathPreset, SceneDocument, SceneNode } from '../protocol/types.ts';
import { describeIssues, journalIssues, operationsIssues, parseScene, validateScene } from '../protocol/validate.ts';
import { renderShot } from './render-shot.ts';
import { lastProject, DEFAULT_PROJECT, projectUrl, projectsUrl, routeOf } from './route.ts';
import { ui } from './store.ts';
import type { Chip, DialogState, Toast } from './store.ts';
import { canEncodeVideo, renderVideo, videoSize } from './video.ts';
import type { VideoFormat } from './video.ts';

const route = routeOf();
/** The project this page edits. A share link's copy belongs to no project here: nothing is saved then. */
const PROJECT_ID = route.page === 'editor' ? route.project : DEFAULT_PROJECT;
if (route.page === 'shared') ui.set({ readOnly: true, saveState: 'shared' });
/** Larger files are refused before they are read. */
const GLB_LIMIT = 100 * 1024 * 1024;
/** The scene is written this long after the last change. */
const SAVE_DELAY = 2000;
/** What a new project is called until someone names it, or its first request does. */
const UNTITLED = '未命名项目';
const backend: StageBackend = new MockBackend();

let engine: StageEngine | null = null;
let saveTimer = 0;
let notesTimer = 0;
let saving: Promise<void> | null = null;
let toastCount = 0;
let agentRun: AbortController | null = null;
let watching = false;
/** Operation batches this project has received. */
let journal: Journal = emptyJournal();
/** What the project remembers besides its scene. */
let workspace: Workspace = {};
let sharing: { shareId: string; url: string } | null = null;
/**
 * A scene as it arrived whole (from an agent, from a file, or as the project started).
 * `doc` is read from `glb` the first time it is needed; `unsaved` means the server does not hold it as this project's delivered scene.
 */
interface Delivery {
  doc: SceneDocument | null;
  glb: ArrayBuffer | null;
  /** The agent run it came from, and the receipt that came with it. */
  task?: string;
  receipt?: SceneReceipt;
  unsaved: boolean;
}
/**
 * The delivery the scene on stage is an edit of. What the person changed since is the difference
 * between it and the scene on stage.
 */
let delivered: Delivery | null = null;
/** Every delivery the stage's history can still step back or forward to, by the stage's own count of them. */
const deliveries = new Map<number, Delivery>();

/** The stage, once the canvas exists. */
export function stage(): StageEngine | null {
  return engine;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isDescription = (name: string) => /\.json$/i.test(name.split('?')[0]);
const isGlb = (name: string) => /\.(glb|gltf)$/i.test(name.split('?')[0]);
const stemOf = (name: string) => (name.split(/[\\/]/).pop() ?? name).replace(/\.[^.]+$/, '').replace(/\.scene$/, '');

export function toast(text: string, tone: Toast['tone'] = 'info'): void {
  toastCount += 1;
  const id = toastCount;
  ui.set({ toasts: [...ui.get().toasts.slice(-3), { id, text, tone }] });
  window.setTimeout(() => ui.set({ toasts: ui.get().toasts.filter((item) => item.id !== id) }), tone === 'error' ? 6000 : 2800);
}

export function showDialog(dialog: DialogState | null): void {
  ui.set({ dialog });
}

function download(name: string, href: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  download(name, url);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const fileStem = () => (ui.get().projectName || 'scene').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 60);

// ---------------------------------------------------------------- stage events

function setTargetChip(chip: Chip | null): void {
  const images = ui.get().chips.filter((item) => item.kind === 'image');
  ui.set({ chips: chip ? [chip, ...images] : images });
}

function revealInTree(id: string): void {
  const { tree, expanded } = ui.get();
  const byId = new Map(tree.map((item) => [item.id, item]));
  const next = { ...expanded };
  for (let parent = byId.get(id)?.parent ?? null; parent; parent = byId.get(parent)?.parent ?? null) next[parent] = true;
  ui.set({ expanded: next, reveal: { id, tick: Date.now() } });
}

function onStageEvent(event: EngineEvent): void {
  const s = engine;
  if (!s) return;
  switch (event.type) {
    case 'structure':
      document.title = `${s.getTitle() || '未命名'} · 预演台`;
      ui.set({
        tree: s.getTree(),
        cameras: s.getCameras(),
        shots: s.getShots(),
        duration: s.getDuration(),
        projectName: s.getTitle(),
        pipCamera: s.getPipCamera(),
        framed: s.isFramed(),
        values: s.getValues(s.getSelection()),
        keyTimes: s.getKeyTimes(s.getSelection()),
        moving: s.hasMotion(),
      });
      break;
    case 'selection': {
      const id = s.getSelection();
      ui.set({ selection: id, values: s.getValues(id), pipCamera: s.getPipCamera(), renaming: null, keyTimes: s.getKeyTimes(id) });
      if (id) {
        revealInTree(id);
        setTargetChip({ key: 'target', kind: 'node', ref: id, label: s.getName(id), nodeType: s.getType(id) ?? undefined });
      }
      break;
    }
    case 'values':
      ui.set({ values: s.getValues(s.getSelection()) });
      break;
    case 'time':
      ui.set({ time: s.getTime(), playing: s.isPlaying(), speed: s.getSpeed(), ...(s.getMode() === 'film' ? { framed: s.isFramed() } : {}) });
      break;
    case 'history':
      ui.set({ canUndo: s.canUndo(), canRedo: s.canRedo(), moving: s.hasMotion() });
      followHistory();
      break;
    case 'view':
      ui.set({ mode: s.getMode(), view: s.getView(), aspect: s.getAspect(), gizmoMode: s.getGizmoMode(), framed: s.isFramed() });
      break;
    case 'doc':
      scheduleSave();
      break;
    case 'message':
      toast(event.text, event.tone);
      break;
  }
}

// ---------------------------------------------------------------- opening scenes

interface ShowOptions {
  undoable?: boolean;
  keepView?: boolean;
  /** Make the person's edits to the previous arrival again on this one. */
  keepEdits?: boolean;
  /** The receipt of the agent run the scene comes from. */
  receipt?: SceneReceipt;
  /** False when the scene is not a new arrival but the project as the person left it. */
  arrival?: boolean;
}

/** Remembers `record` as what the scene now on stage was delivered as. */
function noteDelivery(record: Delivery): void {
  if (!engine) return;
  delivered = record;
  const reach = engine.arrivalsInReach();
  for (const key of [...deliveries.keys()]) if (!reach.has(key)) deliveries.delete(key);
  deliveries.set(engine.getArrival(), record);
}

/**
 * Undo and redo can step across a delivery (an agent's new scene, undone). What counts as
 * delivered goes along, and so does which agent result the project says it holds, so that
 * "what changed since" is always told against the scene the one on stage was made from.
 */
function followHistory(): void {
  const record = engine ? deliveries.get(engine.getArrival()) : undefined;
  if (!record || record === delivered) return;
  delivered = record;
  record.unsaved = true;
  const { lastTask: _task, lastReceipt: _receipt, ...rest } = workspace;
  workspace = record.task ? { ...rest, lastTask: record.task, ...(record.receipt ? { lastReceipt: record.receipt } : {}) } : rest;
}

/** What became of showing a scene: the problems as text when it could not be used, else what became of the person's edits. */
interface Shown {
  problem: string | null;
  /** In words, what happened to the edits that were to be kept. Empty when there were none. */
  note: string;
  /** How many of those edits were lost. */
  lost: number;
}

const refused = (problem: string): Shown => ({ problem, note: '', lost: 0 });

/** Reads a file that operations or the scene refer to: from the server's kept files, else from its address. */
async function loadBytes(url: string): Promise<ArrayBuffer> {
  const kept = await backend.getAsset(url);
  if (kept) return kept;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`读不到 ${url}（${response.status}）`);
  return response.arrayBuffer();
}

/** Reads a model file for bringing into a scene; its geometry goes into `assets`. Returns the problem as text when it cannot be used. */
async function readModel(url: string, assets: SceneAssets): Promise<ImportedScene | string> {
  try {
    const data = await loadBytes(url);
    if (data.byteLength > GLB_LIMIT) return `${url} 超过 100 MB`;
    const scene = await readGlb(data);
    if (!scene.ok || !scene.doc) return `${url} 不能用：\n${describeIssues(scene.errors, 6)}`;
    mergeAssets(assets, scene.assets);
    // Rounded the way the stage writes scenes: what a model brings in then reads the same before and after it is on stage.
    return roundNumbers({ nodes: scene.doc.nodes, tracks: scene.doc.animation?.tracks ?? [] });
  } catch (error) {
    return reasonOf(error);
  }
}

async function deliveredDoc(): Promise<SceneDocument | null> {
  const record = delivered;
  if (record && !record.doc && record.glb) {
    const scene = await readGlb(record.glb);
    // Rounded the way the stage writes scenes, so the two can be told apart number by number. Read once
    // for a delivery, also when two ask at the same time: what is noted on the document has to hold.
    if (!record.doc) record.doc = scene.doc ? roundNumbers(scene.doc) : null;
  }
  // Another scene arrived while this one was being read: it is that one that is asked about.
  if (record !== delivered) return deliveredDoc();
  const doc = record?.doc ?? null;
  // The name the app gave an unnamed project is the app's doing, not an edit of the person's: while the
  // project still has it, the scene as delivered is taken to have carried it. So the agent is not told
  // of it as a change, and a scene the agent names itself keeps its name. The project remembers which
  // name that was, so this holds after the page is reloaded too.
  const given = workspace.givenName;
  if (doc && given && engine?.getTitle() === given && (doc.meta?.title ?? UNTITLED) === UNTITLED) doc.meta = { ...doc.meta, title: given };
  return doc;
}

/** The model files that the scene on stage brought in since `base`, read. */
async function modelsSince(base: SceneDocument, current: SceneDocument, assets: SceneAssets): Promise<Map<string, ImportedScene>> {
  const models = new Map<string, ImportedScene>();
  for (const url of importedAssets(base, current)) {
    const model = await readModel(url, assets);
    if (typeof model !== 'string') models.set(url, model);
  }
  return models;
}

/** What the person changed since the scene last arrived whole. */
export async function sceneEdits(): Promise<SceneEdits> {
  const base = await deliveredDoc();
  if (!engine || !base) return { operations: [], unexpressed: ['不知道这个场景交付时是什么样子，说不出之后改了什么'] };
  engine.flushPendingEdit();
  const current = engine.serialize();
  const models = await modelsSince(base, current, emptyAssets());
  const diff = diffScenes(base, current, { imported: (url) => models.get(url) });
  return {
    ...(delivered?.task ? { task: delivered.task } : {}),
    operations: diff.operations,
    unexpressed: diff.leftovers.map((issue) => `${issue.path}: ${issue.message}`),
  };
}

/** What became of the person's edits when a newer scene arrived, in words. */
function carryNote(carried: CarryResult): string {
  const parts: string[] = [];
  const brief = (items: string[], limit: number) => `${items.slice(0, limit).join('；')}${items.length > limit ? ' 等' : ''}`;
  if (carried.kept.length > 0) parts.push(`保留了你的 ${carried.kept.length} 处改动`);
  if (carried.dropped.length > 0) {
    // One reason for each edit is enough here; the console has them all.
    const why = (problem: string) => problem.split('\n')[0].replace(/^operations\[\d+\]: /, '');
    parts.push(`${carried.dropped.length} 处没能保留（${brief(carried.dropped.map(({ change, problem }) => `${change.about}：${why(problem)}`), 3)}）`);
  }
  if (carried.leftovers.length > 0) parts.push(`${carried.leftovers.length} 处改动没法带过来（${brief(carried.leftovers.map((issue) => `${issue.path} ${issue.message}`), 2)}）`);
  return parts.join('，');
}

/**
 * Shows a scene that has been read. Unless told it is no arrival, the scene is remembered as what
 * was delivered; with `keepEdits`, what the person changed since the previous arrival is first made again on it.
 * `glb` is the file the scene came as, when it came as one.
 */
async function presentScene(scene: { doc: SceneDocument; assets: SceneAssets }, glb: ArrayBuffer | null, options: ShowOptions): Promise<Shown> {
  if (!engine) return refused('舞台还没有准备好');
  const { keepEdits, receipt, arrival, ...show } = options;
  let doc = scene.doc;
  let note = '';
  let lost = 0;
  const base = keepEdits ? await deliveredDoc() : null;
  if (base) {
    engine.flushPendingEdit();
    const current = engine.serialize();
    const models = await modelsSince(base, current, scene.assets);
    const carried = carryEdits(base, current, doc, { imported: (url) => models.get(url) });
    doc = carried.doc;
    note = carryNote(carried);
    lost = carried.dropped.length + carried.leftovers.length;
    if (lost > 0) console.warn(`没能带到新场景的改动:\n${[...carried.dropped.map(({ change, problem }) => `${change.about}: ${problem}`), ...carried.leftovers.map((issue) => `${issue.path}: ${issue.message}`)].join('\n')}`);
  }
  engine.load(doc, { assets: scene.assets, ...show, arrival: arrival !== false });
  if (arrival !== false) {
    noteDelivery({ doc: roundNumbers(structuredClone(scene.doc)), glb, ...(receipt ? { task: receipt.task, receipt } : {}), unsaved: true });
    // Which agent result the project holds: this one, or none when the scene came from somewhere else.
    const { lastTask: _task, lastReceipt: _receipt, ...rest } = workspace;
    workspace = receipt ? { ...rest, lastTask: receipt.task, lastReceipt: receipt } : rest;
    if (receipt) showAgentSettings();
  }
  ui.set({ status: 'ready', problem: '', expanded: show.keepView || show.undoable ? ui.get().expanded : {} });
  return { problem: null, note, lost };
}

/** Reads a GLB and shows it. */
async function presentGlb(data: ArrayBuffer, title: string | undefined, options: ShowOptions = {}): Promise<Shown> {
  const scene = await readGlb(data, { title });
  if (!scene.ok || !scene.doc) return refused(describeIssues(scene.errors, 8));
  if (scene.warnings.length > 0) console.warn(`场景文件提醒:\n${describeIssues(scene.warnings)}`);
  return presentScene({ doc: scene.doc, assets: scene.assets }, data, options);
}

/** Checks a scene description (the JSON that scene scripts write) and shows it. */
async function presentDescription(raw: unknown, options: ShowOptions = {}): Promise<Shown> {
  const result = validateScene(raw);
  if (!result.ok || !result.doc) return refused(describeIssues(result.errors, 8));
  if (result.warnings.length > 0) console.warn(`场景描述提醒:\n${describeIssues(result.warnings)}`);
  return presentScene({ doc: result.doc, assets: emptyAssets() }, null, options);
}

async function openLinked(url: string, reload: boolean): Promise<void> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`读不到 ${url}（${response.status}）`);
  // When the file is rewritten under an open page, what the person changed in the page is made again on the new version.
  const options: ShowOptions = { keepView: reload, keepEdits: reload };
  let result: Shown;
  if (isDescription(url)) {
    const parsed = parseScene(await response.text());
    result = parsed.ok ? await presentDescription(parsed.doc, options) : refused(describeIssues(parsed.errors, 8));
  } else {
    result = await presentGlb(await response.arrayBuffer(), stemOf(url), options);
  }
  if (result.problem) {
    if (reload) toast(`${url} 有问题，画面保持上一版：\n${result.problem}`, 'error');
    else ui.set({ status: 'failed', problem: `${url} 不能用：\n${result.problem}` });
    return;
  }
  ui.set({ linkedFile: url, saveState: 'linked' });
  if (reload) toast(result.note ? `场景文件已更新，${result.note}` : '场景文件已更新，画面已刷新', result.lost > 0 ? 'error' : 'ok');
}

/** What a share link opens: the shared copy, to watch, play and copy; it is never changed or saved. */
async function openSharedCopy(shareId: string): Promise<void> {
  const shared = await backend.openShared(shareId);
  const { problem } = await presentGlb(shared.glb, shared.name, { arrival: false });
  if (problem) ui.set({ status: 'failed', problem: `分享的场景不能用：\n${problem}` });
}

async function startSession(): Promise<void> {
  ui.set({ status: 'loading', problem: '' });
  const linked = route.page === 'editor' ? route.scene : null;
  try {
    if (route.page === 'shared') {
      await openSharedCopy(route.share);
      return;
    }
    if (linked) {
      await openLinked(linked, false);
      return;
    }
    const detail = await backend.openProject(PROJECT_ID);
    const { problem } = await presentGlb(detail.glb, detail.project.name, { arrival: false });
    if (problem) {
      ui.set({ status: 'failed', problem: `保存的场景不能用：\n${problem}` });
      return;
    }
    if(embedded)localStorage.setItem(lastProject(),PROJECT_ID);
    journal = detail.journal && journalIssues(detail.journal).length === 0 ? detail.journal : emptyJournal();
    workspace = detail.workspace ?? {};
    // A project saved before deliveries were kept: the scene as it is now stands in for what was delivered.
    noteDelivery({
      doc: null,
      glb: detail.delivered ?? detail.glb,
      ...(workspace.lastTask ? { task: workspace.lastTask } : {}),
      ...(workspace.lastReceipt ? { receipt: workspace.lastReceipt } : {}),
      unsaved: detail.delivered === undefined,
    });
    sharing = detail.project.shareId ? { shareId: detail.project.shareId, url: '' } : null;
    // What was being written when the project was last open comes back; that is not a change to save.
    noted = { draft: workspace.draft?.text ?? '', chips: chipsOf(workspace.draft?.parts ?? []) };
    ui.set({ linkedFile: null, saveState: 'saved', ...noted });
    await applyWaiting();
    if(embedded)restoreReview();
    showAgentSettings();
    if (!embedded && workspace.session) {
      await loadConversation();
      void resumeConversation(workspace.session);
    }
  } catch (error) {
    ui.set({ status: 'failed', problem: reasonOf(error) });
  }
}

/** Creates the stage on a canvas. Returns the cleanup. */
export function attachStage(canvas: HTMLCanvasElement): () => void {
  const created = new StageEngine(canvas);
  created.setReadOnly(ui.get().readOnly);
  engine = created;
  // Dev only: lets the browser console and automated checks reach the stage.
  if (import.meta.env.DEV) (window as unknown as { __stageEngine?: StageEngine }).__stageEngine = created;
  const off = created.on(onStageEvent);
  ui.set({ stageTick: ui.get().stageTick + 1 });
  void startSession();
  if (import.meta.hot && !watching) {
    watching = true;
    // Dev only: the scene file this page is linked to was rewritten (by a person or an agent), show the new version.
    import.meta.hot.on('stage:scene-file', (data: { url: string }) => {
      const linked = ui.get().linkedFile;
      if (linked && new URL(linked, window.location.href).pathname === data.url) void openLinked(linked, true).catch((error) => toast(reasonOf(error), 'error'));
    });
  }
  return () => {
    off();
    created.dispose();
    if (engine === created) engine = null;
  };
}

function unlink(): void {
  if (!ui.get().linkedFile) return;
  window.history.replaceState(null, '', projectUrl(PROJECT_ID));
  ui.set({ linkedFile: null });
}

/** Replaces the scene with a file chosen by the person: a GLB, or a scene description. */
export async function importSceneFile(file: File): Promise<void> {
  if (ui.get().readOnly) return toast('这是只读的分享副本，先“复制一份”再导入', 'error');
  let problem: string | null;
  let summary = '';
  if (file.size > GLB_LIMIT) {
    problem = '文件超过 100 MB';
  } else if (isDescription(file.name)) {
    const parsed = parseScene(await file.text());
    problem = parsed.ok ? (await presentDescription(parsed.doc)).problem : describeIssues(parsed.errors, 8);
    if (parsed.stats) summary = `：${parsed.stats.nodes} 个节点，${parsed.stats.duration} 秒`;
  } else if (isGlb(file.name)) {
    problem = (await presentGlb(await file.arrayBuffer(), stemOf(file.name))).problem;
    if (!problem && engine) summary = `：${engine.getTree().length} 个节点，${engine.getDuration()} 秒`;
  } else {
    problem = '只认 GLB 场景文件（.glb）和场景描述（.json）';
  }
  if (problem) {
    showDialog({ title: '导入失败', body: `${file.name} 不能用：\n${problem}`, confirmLabel: '知道了', cancelLabel: null, danger: false, onConfirm: () => {} });
    return;
  }
  unlink();
  ui.set({ chips: [], draft: '' });
  scheduleSave();
  toast(`已导入 ${file.name}${summary}`, 'ok');
}

/** Adds the contents of a GLB to the current scene as one object. */
export async function addGlbFile(file: File): Promise<void> {
  if (!engine) return;
  const refuse = (reason: string) => showDialog({ title: '导入失败', body: `${file.name} 不能用：\n${reason}`, confirmLabel: '知道了', cancelLabel: null, danger: false, onConfirm: () => {} });
  // While the agent works on the scene, nothing new comes in underneath it; a shared copy takes nothing in at all.
  if (ui.get().readOnly) return refuse('这是只读的分享副本，先“复制一份”再导入');
  if (ui.get().agentBusy) return refuse('agent 正在生成，等它完成或取消后再导入');
  if (file.size > GLB_LIMIT) return refuse('文件超过 100 MB');
  const data = await file.arrayBuffer();
  const scene = await readGlb(data);
  if (!scene.ok || !scene.doc) return refuse(describeIssues(scene.errors, 8));
  // The file is kept, so that bringing this model in can be told as an operation and done again.
  let address = stemOf(file.name);
  try {
    address = await backend.putAsset(file.name, data);
  } catch (error) {
    console.warn(`没能把 ${file.name} 存进素材库：${reasonOf(error)}`);
  }
  engine.addImported(stemOf(file.name), scene.doc, scene.assets, address);
}

function pickFile(accept: string, use: (file: File) => Promise<void>): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) void use(file).catch((error) => toast(reasonOf(error), 'error'));
  };
  input.click();
}

export const pickSceneFile = () => pickFile('.glb,.gltf,.json,model/gltf-binary,application/json', importSceneFile);
export const pickModelFile = () => pickFile('.glb,.gltf,model/gltf-binary', addGlbFile);

export async function resetProject(): Promise<void> {
  try {
    const detail = await backend.resetProject(PROJECT_ID);
    const { problem } = await presentGlb(detail.glb, detail.project.name, { arrival: false });
    if (problem) throw new Error(problem);
    journal = emptyJournal();
    workspace = {};
    sharing = null;
    noteDelivery({ doc: null, glb: detail.delivered ?? detail.glb, unsaved: detail.delivered === undefined });
    unlink();
    ui.set({ saveState: 'saved', chips: [], draft: '', conversation: [] });
    showAgentSettings();
    toast('已恢复为示例场景', 'ok');
  } catch (error) {
    toast(reasonOf(error), 'error');
  }
}

export async function newBlankScene(): Promise<void> {
  const blank: SceneDocument = { format: SCENE_FORMAT, version: SCENE_VERSION, meta: { title: '空白场景' }, nodes: [], timeline: { duration: 10, fps: 24, shots: [] } };
  if ((await presentDescription(blank)).problem) return;
  unlink();
  ui.set({ chips: [], draft: '' });
  scheduleSave();
}

// ---------------------------------------------------------------- saving and exporting

/** Whether what is on stage is the project's own, to be saved: not a linked file, not a shared copy. */
const saved = () => ui.get().linkedFile === null && !ui.get().readOnly;

function scheduleSave(): void {
  if (!saved()) return;
  ui.set({ saveState: 'unsaved' });
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => void saveNow(), SAVE_DELAY);
}

/** A new cover is taken at most this often, and never of an empty scene. */
const COVER_EVERY = 60_000;
let coverTakenAt = 0;

function coverNow(current: StageEngine): string | undefined {
  if (Date.now() - coverTakenAt < COVER_EVERY || current.getTree().length === 0) return undefined;
  coverTakenAt = Date.now();
  return current.snapshot();
}

/** Writes the scene out as GLB and hands it to the server. One save runs at a time. */
export async function saveNow(): Promise<void> {
  if (!engine || !saved()) return;
  window.clearTimeout(saveTimer);
  if (saving) {
    // A save is under way: wait for it, then save again so the latest edits are not lost.
    await saving;
    return saveNow();
  }
  const current = engine;
  ui.set({ saveState: 'saving' });
  saving = (async () => {
    try {
      window.clearTimeout(notesTimer);
      // Whatever batches are applied by now are inside the GLB being written: the checkpoint says so.
      const sealed = sealJournal(journal);
      const cover = coverNow(current);
      const change: ProjectChange = { name: current.getTitle(), glb: await current.exportGlb(), outline: current.outline(), ...(cover ? { cover } : {}), journal: sealed, workspace: notes() };
      // A scene that arrived since the last save goes along, as it arrived: the server keeps it next to the person's version.
      const arrived = delivered?.unsaved ? delivered : null;
      if (arrived) change.delivered = arrived.glb ?? (arrived.doc ? await writeGlb(arrived.doc, emptyAssets()) : undefined);
      await backend.saveProject(PROJECT_ID, change);
      // Unless the history stepped to another delivery meanwhile: then the server holds this one, and the stage is on another.
      if (arrived && arrived === delivered) arrived.unsaved = false;
      journal = { ...journal, checkpoint: Math.max(journal.checkpoint, sealed.checkpoint) };
      if (ui.get().saveState === 'saving') ui.set({ saveState: 'saved' });
    } catch (error) {
      ui.set({ saveState: 'failed' });
      toast(`没能保存到本机：${reasonOf(error)}`, 'error');
    }
  })();
  await saving;
  saving = null;
}

/** Downloads the scene as a GLB file: the same bytes that are saved and that can be imported again. */
export async function exportScene(): Promise<void> {
  if (!engine) return;
  try {
    downloadBlob(`${fileStem()}.glb`, new Blob([await engine.exportGlb(true)], { type: 'model/gltf-binary' }));
  } catch (error) {
    toast(`导出失败：${reasonOf(error)}`, 'error');
  }
}

type Destination = 'download' | 'canvas';

async function deliverMedia(current: StageEngine, blob: Blob, format: 'png' | VideoFormat, destination: Destination) {
  if (destination === 'download') {
    downloadBlob(`${fileStem()}.${format}`, blob);
    return;
  }
  // The host can switch workspaces after acknowledging the import. Never leave
  // the stage until its latest local edits have reached the project store.
  if (!embedded || !saved() || current !== engine || ui.get().agentBusy || ui.get().status !== 'ready') {
    throw new Error('请在可编辑的预演项目中等待场景就绪后重试');
  }
  ui.set({ canvasExport: 'saving', videoProgress: null });
  await saveNow();
  if (current !== engine || ui.get().saveState !== 'saved' || ui.get().agentBusy) {
    throw new Error('预演项目尚未保存，请确认保存成功后重试');
  }
  ui.set({ canvasExport: 'sending' });
  const project = await sendToCanvas(blob, ui.get().projectName, fileStem());
  toast(`已导出到 AIYOUcodex 创作画布${project ? '「' + project + '」' : ''}`, 'ok');
}

export async function exportImage(destination: Destination = 'download'): Promise<void> {
  const current = engine;
  if (!current || videoRun || ui.get().canvasExport) return;
  if (destination === 'canvas') ui.set({ canvasExport: 'preparing' });
  try {
    await deliverMedia(current, await current.capturePng(), 'png', destination);
  } catch (error) {
    toast(`导出图片失败：${reasonOf(error)}`, 'error');
  } finally {
    if (destination === 'canvas') ui.set({ canvasExport: null });
  }
}

let videoRun: AbortController | null = null;

/** Renders the timeline once, for either local download or a canvas video node. */
export async function exportVideo(format: VideoFormat, destination: Destination = 'download'): Promise<void> {
  const current = engine;
  if (!current || videoRun || ui.get().canvasExport) return;
  if (!canEncodeVideo()) return toast('这个浏览器不能导出视频（需要 WebCodecs），请用新版 Chrome、Edge 或 Safari', 'error');
  if (current.getCameras().length === 0) return toast('先加一台相机，才能导出视频', 'error');
  const { width, height } = videoSize(ui.get().aspect);
  const duration = current.getDuration();
  videoRun = new AbortController();
  ui.set({ videoProgress: 0 });
  let shown = 0;
  try {
    const blob = await renderVideo(current, {
      width,
      height,
      fps: current.getFps(),
      duration,
      format,
      signal: videoRun.signal,
      onProgress: (done) => {
        if (done - shown < 0.01 && done < 1) return;
        shown = done;
        ui.set({ videoProgress: done });
      },
    });
    videoRun.signal.throwIfAborted();
    await deliverMedia(current, blob, format, destination);
    if (destination === 'download') toast(`已导出 ${Math.round(duration * 10) / 10} 秒 · ${width}×${height} ${format === 'mp4' ? 'MP4' : 'WebM'}`, 'ok');
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') toast('已取消导出视频');
    else toast(`导出视频失败：${reasonOf(error)}`, 'error');
  } finally {
    videoRun = null;
    ui.set({ videoProgress: null, canvasExport: null });
  }
}

export function cancelVideo(): void {
  videoRun?.abort();
}

export function captureViewport(): void {
  if (!engine || videoRun || ui.get().capturing || ui.get().canvasExport) return;
  ui.set({ capturing: true });
  download(`${fileStem()}.png`, engine.capture());
  window.setTimeout(() => ui.set({ capturing: false }), 700);
}

/** Whether the read-only link is on, and its address. */
export async function sharingState(): Promise<{ open: boolean; url: string }> {
  if (sharing && !sharing.url) sharing = { ...sharing, url: (await backend.setSharing(PROJECT_ID, { open: true })).url ?? '' };
  return { open: sharing !== null, url: sharing?.url ?? '' };
}

/** Turns the read-only link on (taking a fresh copy of the project for it) or off. */
export async function setSharing(open: boolean): Promise<{ open: boolean; url: string }> {
  if (open) await saveNow();
  const result = await backend.setSharing(PROJECT_ID, { open, refresh: open });
  sharing = result.shareId && result.url ? { shareId: result.shareId, url: result.url } : null;
  return { open: sharing !== null, url: sharing?.url ?? '' };
}

export function renameProject(name: string): void {
  const text = name.trim();
  if (text.length < 1 || text.length > 128) toast('项目名称要在 1 到 128 个字之间', 'error');
  else engine?.setTitle(text);
}

/** Removes the project from the server, then shows the projects that are left. */
export function askDeleteProject(): void {
  showDialog({
    title: '删除项目',
    body: `确定要删除「${ui.get().projectName}」吗？保存过的改动会一起删除，不能恢复。`,
    confirmLabel: '删除',
    cancelLabel: '取消',
    danger: true,
    onConfirm: () => {
      window.clearTimeout(saveTimer);
      window.clearTimeout(notesTimer);
      void backend
        .deleteProject(PROJECT_ID)
        .then(() => window.location.assign(projectsUrl()))
        .catch((error) => toast(reasonOf(error), 'error'));
    },
  });
}

// ---------------------------------------------------------------- projects

/** Leaves the editor for the projects (the home page shows the latest few), after saving what is unsaved. */
export async function openProjects(home: boolean): Promise<void> {
  await saveNow();
  window.location.assign(projectsUrl(home));
}

/** A new project with an empty scene. Returns its id, or null when the server refused. */
export async function createBlankProject(): Promise<string | null> {
  const blank: SceneDocument = { format: SCENE_FORMAT, version: SCENE_VERSION, meta: { title: UNTITLED }, nodes: [], timeline: { duration: 10, fps: 24, shots: [] } };
  try {
    return (await backend.createProject({ name: UNTITLED, glb: await writeGlb(blank, emptyAssets()) })).id;
  } catch (error) {
    toast(`没能新建项目：${reasonOf(error)}`, 'error');
    return null;
  }
}

/** From the editor: a new project, opened next to this one. */
export async function newProject(): Promise<void> {
  const id = await createBlankProject();
  if (id) window.location.assign(projectUrl(id));
}

/** Makes a project of one's own from the shared copy on screen, and opens it. */
export async function copySharedProject(): Promise<void> {
  if (route.page !== 'shared') return;
  try {
    const project = await backend.createProject({ fromShare: route.share });
    window.location.assign(projectUrl(project.id));
  } catch (error) {
    toast(`没能复制：${reasonOf(error)}`, 'error');
  }
}

export const listProjects = (page: number, pageSize: number) => backend.listProjects({ page, pageSize });
export const deleteProjectById = (id: string) => backend.deleteProject(id);

// ---------------------------------------------------------------- what the project remembers besides the scene

function chipsOf(parts: DraftPart[]): Chip[] {
  const chips: Chip[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.kind === 'target') {
      const { kind, id, name, start, end } = part.target;
      chips.push({ key: 'target', kind, ref: id, label: name, nodeType: engine?.getType(id) ?? undefined, ...(start !== undefined && end !== undefined ? { start, end } : {}) });
    }
    else if (part.kind === 'image') chips.push({ key: `image-${index}`, kind: 'image', ref: '', label: part.name, dataUrl: part.url });
  }
  return chips;
}

/** The workspace as it stands: the unsent message and the agent settings, on top of what the server last gave. */
function notes(): Workspace {
  const { draft, chips, aspect } = ui.get();
  const parts: DraftPart[] = chips.map((chip) => (chip.kind === 'image' ? { kind: 'image', name: chip.label, url: chip.dataUrl ?? '' } : { kind: 'target', target: targetOf(chip) }));
  if (draft !== '') parts.push({ kind: 'text', text: draft });
  const { draft: _old, ...rest } = workspace;
  return { ...rest, ...(parts.length > 0 ? { draft: { text: draft, parts } } : {}), agent: { duration: 'auto', ...workspace.agent, aspect } };
}

/** Saves the journal and the workspace without rewriting the scene. */
async function saveNotes(): Promise<void> {
  if (!engine || !saved() || ui.get().status !== 'ready') return;
  try {
    await backend.saveProject(PROJECT_ID, { journal, workspace: notes() });
  } catch (error) {
    console.warn(`没能保存草稿：${reasonOf(error)}`);
  }
}

function scheduleNotes(): void {
  window.clearTimeout(notesTimer);
  notesTimer = window.setTimeout(() => void saveNotes(), 900);
}

let noted = { draft: ui.get().draft, chips: ui.get().chips };
ui.subscribe(() => {
  const { draft, chips, status } = ui.get();
  if (draft === noted.draft && chips === noted.chips) return;
  noted = { draft, chips };
  if (status === 'ready') scheduleNotes();
});

// ---------------------------------------------------------------- operations

/**
 * Applies operations to a copy of a scene. The files they bring in are read first (their geometry goes into
 * `assets`): applying itself is instant and cannot half-happen. Returns the result, or the problems as text.
 */
async function prepareOperations(doc: SceneDocument, operations: unknown, assets: SceneAssets): Promise<{ doc?: SceneDocument; problem?: string }> {
  const shape = operationsIssues(operations);
  if (shape.length > 0) return { problem: describeIssues(shape, 8) };
  const imported = new Map<number, ImportedScene>();
  for (const [index, operation] of (operations as Operation[]).entries()) {
    if (operation.op !== 'node.add.glb') continue;
    const model = await readModel(operation.url, assets);
    if (typeof model === 'string') return { problem: `operations[${index}]: ${model}` };
    imported.set(index, model);
  }
  const result = applyOperations(doc, operations, imported);
  return result.doc ? { doc: result.doc } : { problem: describeIssues(result.errors, 8) };
}

/** Applies operations to the scene on stage as one undoable step. Returns null on success, otherwise the problems as text. */
async function runOperations(operations: unknown): Promise<string | null> {
  if (!engine) return '舞台还没有准备好';
  const assets = emptyAssets();
  engine.flushPendingEdit();
  const result = await prepareOperations(engine.serialize(), operations, assets);
  if (!result.doc) return result.problem ?? '没能应用';
  engine.load(result.doc, { assets, undoable: true });
  return null;
}

/**
 * Puts a camera on a named move, or swaps its move for another, as one step the person can undo. The move is
 * built around what its route was built around before, else what the camera aims or looks at, else the point
 * straight ahead of it.
 */
export async function applyMove(id: string, preset: PathPreset): Promise<void> {
  const current = engine;
  if (!current) return;
  if (ui.get().agentBusy) return toast('agent 正在生成，等它完成或取消后再换运镜', 'error');
  let camera: SceneNode | undefined;
  walkNodes(current.serialize().nodes, (node) => {
    if (node.id === id) camera = node;
  });
  if (camera?.type !== 'camera') return;
  const anchored = current.getValues(id)?.route?.anchored || camera.aim !== undefined || camera.lookAt !== undefined;
  const anchor = anchored ? null : current.moveAnchor(id);
  const problem = await runOperations([{ op: 'camera.rig', id, path: { preset, ...(anchor ? { anchor } : {}) } }]);
  if (problem) toast(problem, 'error');
}

/**
 * Applies a batch of operations and writes it into the project's journal.
 * Returns null on success (or when a batch with the same id was already taken), otherwise the problems as text.
 */
export async function applyBatch(operations: unknown, origin: 'agent' | 'tool', info: { id?: string; task?: string } = {}): Promise<string | null> {
  const id = info.id ?? `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  if (hasBatch(journal, id)) return null;
  const problem = await runOperations(operations);
  // Only a well-formed list is worth keeping; anything else is reported and forgotten.
  if (operationsIssues(operations).length === 0) {
    journal = recordBatch(journal, {
      id,
      origin,
      ...(info.task ? { task: info.task } : {}),
      at: new Date().toISOString(),
      status: problem === null ? 'applied' : 'rejected',
      ...(problem !== null ? { problem: problem.slice(0, 4000) } : {}),
      operations: operations as Operation[],
    });
    // An applied batch changes the scene, which saves by itself; a refused one only needs the journal written.
    if (problem !== null) scheduleNotes();
  }
  return problem;
}

/** Batches that reached the project while nobody had it open: applied now, oldest first. */
async function applyWaiting(): Promise<void> {
  const waiting = waitingBatches(journal);
  if (waiting.length === 0) return;
  let refused = 0;
  for (const entry of waiting) {
    const problem = await runOperations(entry.operations);
    journal = settleBatch(journal, entry.sequence, problem);
    if (problem !== null) refused += 1;
  }
  if (refused === waiting.length) scheduleNotes();
  toast(`补上了 ${waiting.length - refused} 批等待应用的操作${refused > 0 ? `，另有 ${refused} 批没能应用` : ''}`, refused > 0 ? 'error' : 'ok');
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** Checks a file against the receipt that came with it. Returns what does not match, or null. */
async function receiptProblem(glb: ArrayBuffer, receipt: SceneReceipt): Promise<string | null> {
  if (receipt.size !== undefined && receipt.size !== glb.byteLength) return `文件大小是 ${glb.byteLength} 字节，回执写的是 ${receipt.size}`;
  if (receipt.sha256 !== undefined) {
    if (!window.crypto?.subtle) return '这个页面环境算不了 SHA-256，无法核对文件';
    if (hex(await window.crypto.subtle.digest('SHA-256', glb)) !== receipt.sha256.toLowerCase()) return '文件的 SHA-256 和回执不一致';
  }
  return null;
}

// ---------------------------------------------------------------- composer and agent

export function setShotChip(cameraId: string, label: string, start: number, end: number): void {
  setTargetChip({ key: 'target', kind: 'shot', ref: cameraId, label, start, end });
}

/** What a tag points at, as the agent is told it. */
const targetOf = (chip: Chip): AgentTarget => ({
  kind: chip.kind as AgentTarget['kind'],
  id: chip.ref,
  name: chip.label,
  ...(chip.kind === 'shot' && chip.start !== undefined && chip.end !== undefined ? { start: chip.start, end: chip.end } : {}),
});

export function addImageChip(dataUrl: string): void {
  const now = new Date();
  const stamp = [now.getHours(), now.getMinutes(), now.getSeconds()].map((part) => String(part).padStart(2, '0')).join('');
  ui.set({ chips: [...ui.get().chips, { key: `image-${now.getTime()}`, kind: 'image', ref: '', label: `批注_${stamp}.png`, dataUrl }] });
}

export function removeChip(key: string): void {
  ui.set({ chips: ui.get().chips.filter((chip) => chip.key !== key) });
}

/** What became of an agent's answer on the stage. */
interface Applied {
  /** False when the answer could not be used; `note` says why. */
  ok: boolean;
  /**
   * What the person should hear besides the agent's own words (those are in the conversation): that
   * the stage changed and can be undone, what became of their own edits, or why nothing was applied.
   * Empty when the answer was only words.
   */
  note: string;
}

const refusedReply = (note: string): Applied => ({ ok: false, note });

/** Applies what an agent answered. A scene (a GLB) replaces the current one as a single undoable step. */
export async function applyAgentReply(reply: AgentReply): Promise<Applied> {
  if (reply.session) workspace = { ...workspace, session: reply.session };
  if (reply.kind === 'scene') {
    const { receipt } = reply;
    if (receipt && receipt.task === workspace.lastTask) return refusedReply('这个结果已经应用过了');
    const mismatch = receipt ? await receiptProblem(reply.glb, receipt) : null;
    if (mismatch) return refusedReply(`返回的场景没有通过核对，没有应用：${mismatch}`);
    const scene = await readGlb(reply.glb);
    if (!scene.ok || !scene.doc) return refusedReply(`返回的场景不能用，没有应用：\n${describeIssues(scene.errors, 8)}`);
    let doc = scene.doc;
    let glb: ArrayBuffer | null = reply.glb;
    if (reply.operations && reply.operations.length > 0) {
      // Operations that come with a scene are part of the delivery: scene and operations apply together or not at all.
      const made = await prepareOperations(doc, reply.operations, scene.assets);
      if (!made.doc) return refusedReply(`返回的场景带的改动不能用，都没有应用：\n${made.problem}`);
      doc = made.doc;
      glb = await writeGlb(doc, scene.assets);
    }
    const shown = await presentScene({ doc, assets: scene.assets }, glb, { undoable: true, keepEdits: reply.keepEdits === true, ...(receipt ? { receipt } : {}) });
    if (shown.problem) return refusedReply(`返回的场景不能用，没有应用：\n${shown.problem}`);
    const batch = `scene-${receipt?.task ?? Date.now().toString(36)}`;
    // Taken in again after being undone, the same delivery is still one entry.
    if (reply.operations && reply.operations.length > 0 && !hasBatch(journal, batch)) {
      journal = recordBatch(journal, {
        id: batch,
        origin: 'agent',
        ...(receipt ? { task: receipt.task } : {}),
        at: new Date().toISOString(),
        status: 'applied',
        operations: reply.operations,
      });
    }
    // The agent's own words are in the conversation; this says that the stage changed with them, and what became of the person's edits.
    return { ok: true, note: `场景已更新，可以撤销${shown.note ? `（${shown.note}）` : ''}` };
  }
  if (reply.kind === 'operations') {
    if (reply.id && hasBatch(journal, reply.id)) return refusedReply('这批改动已经应用过了');
    const problem = await applyBatch(reply.operations, 'agent', { id: reply.id, task: reply.task });
    if (problem) return refusedReply(`返回的改动没有应用：\n${problem}`);
    return { ok: true, note: `已应用 ${reply.operations.length} 项改动，可以撤销` };
  }
  return { ok: true, note: '' };
}

/** A project nobody has named yet gets the title the server makes of the first thing asked of it. */
function nameAfter(prompt: string, current: StageEngine): void {
  if (current.getTitle() !== UNTITLED || prompt.trim() === '') return;
  void backend
    .suggestTitle(prompt.trim())
    .then((title) => {
      // Unless someone named it meanwhile.
      if (!title || engine !== current || current.getTitle() !== UNTITLED) return;
      current.setTitle(title.slice(0, 128));
      // Which name is the app's doing is kept with the project: see `deliveredDoc`.
      workspace = { ...workspace, givenName: current.getTitle() };
      scheduleNotes();
    })
    .catch((error) => console.warn(`没能给项目起名：${reasonOf(error)}`));
}

export async function sendToAgent(): Promise<void> {
  const { agentBusy, draft, chips } = ui.get();
  const current = engine;
  if (!current || agentBusy || (draft.trim() === '' && !chips.some((chip) => chip.kind === 'image'))) return;
  agentRun = new AbortController();
  const {signal}=agentRun;
  const revision=version();
  ui.set({agentBusy:true,agentPhase:'generating'});
  try {
    const scene=overview(chips.filter(c=>c.kind!=='image').map(c=>c.ref));
    const response=await fetch(new URL('agent/plan',location.href),{method:'POST',signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify({task:draft,detail:getDetail(),aspect:ui.get().aspect,
        duration:workspace.agent?.duration,scene,targets:chips.filter(c=>c.kind!=='image').map(targetOf),
        images:chips.filter(c=>c.kind==='image').map(c=>c.dataUrl)})});
    const result=await response.json();
    signal.throwIfAborted();
    if(!response.ok)throw Error(result.error||'规划未完成');
    propose(result.plan,revision);
    converse({id:crypto.randomUUID(),role:'user',text:draft,at:new Date().toISOString()});
    converse({id:crypto.randomUUID(),role:'agent',text:'Codex 已完成方案，等待确认。',at:new Date().toISOString()});
    if(ui.get().draft===draft)ui.set({draft:'',chips:[]});
  }catch(error){
    if(!signal.aborted)toast(reasonOf(error),'error');
  }finally{
    agentRun=null;
    ui.set({agentBusy:false,agentPhase:null});
  }
}

/** Adds an entry to the conversation on screen, or updates the one with the same id (a step that ended). */
function converse(message: AgentMessage): void {
  const list = ui.get().conversation;
  const at = list.findIndex((item) => item.id === message.id);
  ui.set({ conversation: at < 0 ? [...list, message] : list.map((item, index) => (index === at ? message : item)) });
}

/** The conversation as the server keeps it, when the project has one. */
async function loadConversation(): Promise<void> {
  if (!saved() || !workspace.session) return;
  try {
    const messages = await backend.agentHistory(PROJECT_ID, workspace.session);
    if (messages.length > 0 || ui.get().conversation.length === 0) ui.set({ conversation: messages });
  } catch (error) {
    console.warn(`没能读到对话记录：${reasonOf(error)}`);
  }
}

export function cancelAgent(): void {
  if(agentRun)void fetch(new URL('agent/cancel',location.href),{method:'POST'}).catch(()=>{});
  agentRun?.abort();
}

/**
 * Picks the project's conversation up again when it opens: a reply that came while the page was closed
 * or reloading is taken now, and a run still going is joined — its steps so far shown, frames drawn
 * for it, and its answer waited for.
 */
async function resumeConversation(session: string): Promise<void> {
  const current = engine;
  if (!current || agentRun) return;
  agentRun = new AbortController();
  ui.set({ agentBusy: true, agentPhase: 'restoring' });
  try {
    const reply = await backend.resumeAgent(PROJECT_ID, session, agentRun.signal, { running: () => ui.set({ agentPhase: 'generating' }), step: converse, render: renderShot });
    if (reply && engine === current) {
      const applied = await applyAgentReply(reply);
      if (applied.note) toast(applied.note, applied.ok ? 'ok' : 'error');
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) toast(`上一次请求没有完成：${reasonOf(error)}`, 'error');
  } finally {
    agentRun = null;
    ui.set({ agentBusy: false, agentPhase: null });
  }
  await loadConversation();
}

/**
 * What the agent settings show: the workspace's choices, and whether all of them can still be changed
 * (before the project's first request) or only the model (which may be another for every request).
 */
function showAgentSettings(): void {
  const agent = workspace.agent ?? {};
  const canConfigure = saved() && !workspace.session && !workspace.lastTask && !ui.get().agentBusy;
  ui.set({ agentSettings: { mode: agent.mode ?? null, duration: agent.duration ?? 'auto' }, canConfigure });
  if (!ui.get().readOnly && ui.get().models === null) void loadModels();
}

let modelsAsked = false;
/** The panel for setting models up has been opened for the person once, because there were none. */
let modelsPointedOut = false;

async function loadModels(): Promise<void> {
  if (modelsAsked) return;
  modelsAsked = true;
  try {
    const models = await backend.listModels();
    ui.set({ models });
    // An agent that is there with no model to run on can do nothing yet: where one is set up is shown, once, rather than left to be found.
    if (!embedded && models.length === 0 && !modelsPointedOut) {
      modelsPointedOut = true;
      openModelSettings();
    }
    // A project that names no model yet, or one that is no longer offered, takes the first.
    if (models[0] && !models.some((model) => model.key === workspace.agent?.mode)) chooseModel(models[0].key, false);
  } catch (error) {
    modelsAsked = false;
    ui.set({ models: [] });
    console.warn(`没能读到模型列表：${reasonOf(error)}`);
  }
}

/** Opens the panel where the agent's models are set up. */
export function openModelSettings(): void {
  if (embedded) return;
  ui.set({ modelSettingsOpen: true });
}

export const readModelSetup = (): Promise<ModelSetup> => backend.getModelSetup();

/** Saves what was set up; the models that then exist are offered where a model is chosen. */
export async function saveModelSetup(providers: ProviderDraft[]): Promise<ModelSetup> {
  const setup = await backend.saveModelSetup(providers);
  modelsAsked = false;
  await loadModels();
  return setup;
}

export const listProviderModels = (provider: ProviderDraft, signal?: AbortSignal): Promise<string[]> => backend.listProviderModels(provider, signal);
export const testModel = (provider: ProviderDraft, model: ModelDraft, signal?: AbortSignal): Promise<ModelTest> => backend.testModel(provider, model, signal);

/** The way of working the next request asks for. `save: false` when it is only the default being filled in. */
export function chooseModel(key: string, save = true): void {
  const model = ui.get().models?.find((item) => item.key === key);
  if (!model) return;
  const { version: _old, ...agent } = workspace.agent ?? {};
  workspace = { ...workspace, agent: { ...agent, mode: model.key, model: model.key, ...(model.version ? { version: model.version } : {}) } };
  showAgentSettings();
  if (save) scheduleNotes();
}

/** How long the result should be: `auto` lets the agent decide, otherwise 5 to 60 seconds. */
export function chooseDuration(duration: 'auto' | number): void {
  const value = duration === 'auto' ? 'auto' : Math.round(Math.min(60, Math.max(5, duration)));
  workspace = { ...workspace, agent: { ...workspace.agent, duration: value } };
  showAgentSettings();
  scheduleNotes();
}

// ---------------------------------------------------------------- editing shortcuts shared by buttons and keys

export function askDelete(id: string | null): void {
  if (!engine || !id) return;
  const name = engine.getName(id);
  showDialog({
    title: '删除对象',
    body: `确定要删除「${name}」吗？之后可以用撤销找回。`,
    confirmLabel: '删除',
    cancelLabel: '取消',
    danger: true,
    onConfirm: () => engine?.remove(id),
  });
}

export function toggleOpen(id: string, open: boolean, deep = false): void {
  const { tree, expanded } = ui.get();
  const next = { ...expanded, [id]: open };
  if (deep) {
    // The tree is listed parents first, so one pass finds everything inside.
    const inside = new Set([id]);
    for (const item of tree) {
      if (item.parent === null || !inside.has(item.parent)) continue;
      inside.add(item.id);
      if (item.childCount > 0) next[item.id] = open;
    }
  }
  ui.set({ expanded: next });
}

declare global {
  interface Window {
    /** Page-side entry for tools that drive the page (tests, an agent with a browser). */
    previzStage?: {
      /**
       * Shows a GLB given as bytes or as an address. Resolves to null on success, otherwise to the problems.
       * With `keepEdits`, what the person changed since the scene last arrived is made again on the new one.
       */
      loadGlb(source: ArrayBuffer | string, options?: { keepEdits?: boolean }): Promise<string | null>;
      /** The current scene as GLB bytes. */
      exportGlb(): Promise<ArrayBuffer | null>;
      /** Checks GLB bytes without showing them. */
      checkGlb(data: ArrayBuffer): Promise<Pick<GlbScene, 'ok' | 'errors' | 'warnings' | 'authored' | 'stats'>>;
      /** Applies operations (see PROTOCOL.md) as one undoable step. Resolves to null on success, otherwise to the problems. */
      apply(operations: unknown, id?: string): Promise<string | null>;
      /** The operation batches this project has received. */
      journal(): Journal;
      /** What the person changed since the scene last arrived whole, as operations. */
      edits(): Promise<SceneEdits>;
      /** What the scene holds, as rows. */
      outline(): SceneOutline | null;
    };
  }
}

window.previzStage = {
  loadGlb: async (source, options) => {
    const data = typeof source === 'string' ? await (await fetch(source, { cache: 'no-store' })).arrayBuffer() : source;
    const result = await presentGlb(data, typeof source === 'string' ? stemOf(source) : undefined, { undoable: true, keepEdits: options?.keepEdits === true });
    if (!result.problem && result.note) toast(result.note, result.lost > 0 ? 'error' : 'ok');
    return result.problem;
  },
  exportGlb: async () => (engine ? engine.exportGlb() : null),
  checkGlb: async (data) => {
    const { ok, errors, warnings, authored, stats } = await readGlb(data);
    return { ok, errors, warnings, authored, stats };
  },
  apply: (operations, id) => applyBatch(operations, 'tool', { id }),
  journal: () => journal,
  edits: sceneEdits,
  outline: () => engine?.outline() ?? null,
};

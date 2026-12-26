import { lastProject } from '../app/route.ts';
import { embedded, stageAsset, stageDatabase, stageLocation } from '../app/host.ts';
/**
 * Stand-in server: projects live in this browser's own database (IndexedDB) and the starting
 * scene is a local GLB file. Requests go to the agent service when one is running on this machine
 * (`npm run agent:serve`); without it the agent only answers with a fixed note.
 */
import type { Journal } from '../protocol/journal.ts';
import { agentService, askService, endpointModels, joinRun, readSetup, serviceState, sessionRun, tryModel, writeSetup } from './agent-link.ts';
import type { RunWatch } from './agent-link.ts';
import type { SceneOutline } from '../protocol/outline.ts';
import type {
  AgentMessage,
  AgentModel,
  AgentReply,
  AgentRequest,
  ModelDraft,
  ModelSetup,
  ModelTest,
  ProjectChange,
  ProjectDetail,
  ProjectInfo,
  ProviderDraft,
  ResumeWatch,
  SharedProject,
  StageBackend,
  Workspace,
} from './types.ts';

const DATABASE = stageDatabase();
const STORE = 'projects';
const ASSETS = 'assets';
const ASSET_SCHEME = 'asset://';
/** Older files are dropped once more than this many are kept. */
const ASSETS_KEPT = 32;
const SEED_SCENES: Record<string, string> = { demo: '/scenes/harbor-town.glb' };
const FALLBACK_SEED = '/scenes/harbor-town.glb';
const DEFAULT_NAME = '示例项目';
const NEW_NAME = '未命名项目';
/** Placeholder ways of working: a real server lists the models it runs. */
const MODELS: AgentModel[] = [
  { key: 'balanced', name: '标准', version: '1', tags: ['均衡'] },
  { key: 'quick', name: '快速', version: '1', tags: ['出稿快'] },
  { key: 'careful', name: '精细', version: '1', tags: ['更慢', '更细'] },
];

interface Stored {
  id: string;
  name: string;
  updatedAt: string;
  glb: ArrayBuffer;
  /** The scene as it last arrived whole. */
  delivered?: ArrayBuffer;
  outline?: SceneOutline;
  cover?: string;
  journal?: Journal;
  workspace?: Workspace;
  /** The read-only copy, while sharing is on. */
  shared?: { id: string; name: string; glb: ArrayBuffer; cover?: string; snapshotAt: string };
  /**
   * The latest agent run, kept as a server would: `taken` once its reply reached a page; `answer` joins
   * the conversation once the run is over (`recorded`).
   */
  run?: { session: string; finishAt: number; reply: AgentReply; answer: AgentMessage; taken: boolean; recorded?: boolean };
  /** The agent session's conversation, oldest first. */
  conversation?: { session: string; messages: AgentMessage[] };
  /** The agent-service run whose outcome (answer, failure or cancellation) this project already holds. */
  served?: string;
}

/** Older entries of a conversation are dropped once it holds more than this. */
const CONVERSATION_KEPT = 200;
const stamp = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      window.clearTimeout(timer);
      reject(new DOMException('已取消', 'AbortError'));
    });
  });

const settled = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('本地数据库出错'));
  });

async function store(mode: IDBTransactionMode, name: string = STORE): Promise<IDBObjectStore> {
  const opening = window.indexedDB.open(DATABASE, 2);
  opening.onupgradeneeded = () => {
    for (const wanted of [STORE, ASSETS]) if (!opening.result.objectStoreNames.contains(wanted)) opening.result.createObjectStore(wanted, { keyPath: 'id' });
  };
  const database = await settled(opening);
  return database.transaction(name, mode).objectStore(name);
}

interface StoredAsset {
  id: string;
  name: string;
  at: string;
  data: ArrayBuffer;
}

const read = async (id: string) => (await settled((await store('readonly')).get(id))) as Stored | undefined;
const write = async (record: Stored) => void (await settled((await store('readwrite')).put(record)));
const infoOf = (record: Stored): ProjectInfo => ({
  id: record.id,
  name: record.name,
  updatedAt: record.updatedAt,
  ...(record.cover ? { cover: record.cover } : {}),
  ...(record.shared ? { shareId: record.shared.id } : {}),
});
/** This page, opened on the shared copy: the stand-in server and the page live at the same address. */
const shareUrl = (shareId: string) => stageLocation({ share: shareId });
const checkName = (name: string) => {
  if (name.length < 1 || name.length > 128) throw new Error('项目名称要在 1 到 128 个字之间');
  return name;
};

async function seed(id: string): Promise<Stored> {
  const response = await fetch(stageAsset(SEED_SCENES[id] ?? FALLBACK_SEED), { cache: 'no-store' });
  if (!response.ok) throw new Error(`读取示例场景失败（${response.status}）`);
  const glb = await response.arrayBuffer();
  // A project starts as the sample: that is the scene as it was delivered.
  return { id, name: DEFAULT_NAME, updatedAt: new Date().toISOString(), glb, delivered: glb };
}

export class MockBackend implements StageBackend {
  async listProjects({ page, pageSize }: { page: number; pageSize: number }): Promise<{ projects: ProjectInfo[]; total: number }> {
    const all = ((await settled((await store('readonly')).getAll())) as Stored[]).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const from = Math.max(0, page - 1) * pageSize;
    return { projects: all.slice(from, from + pageSize).map(infoOf), total: all.length };
  }

  async createProject({ name, fromShare, glb }: { name?: string; fromShare?: string; glb?: ArrayBuffer } = {}): Promise<ProjectInfo> {
    const id = `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const at = new Date().toISOString();
    // A copy takes the shared scene and cover only: the unsent message, the agent conversation and the operation history stay behind.
    const source = fromShare ? await this.openShared(fromShare) : null;
    const record: Stored = source
      ? { id, name: checkName(name ?? source.name), updatedAt: at, glb: source.glb, delivered: source.glb, ...(source.cover ? { cover: source.cover } : {}) }
      : glb
        ? { id, name: checkName(name ?? NEW_NAME), updatedAt: at, glb, delivered: glb }
        : { ...(await seed('')), id, name: checkName(name ?? DEFAULT_NAME) };
    await write(record);
    return infoOf(record);
  }

  async openProject(id: string): Promise<ProjectDetail> {
    const record = (await read(id)) ?? (await seed(id));
    return {
      project: infoOf(record),
      glb: record.glb,
      ...(record.delivered ? { delivered: record.delivered } : {}),
      ...(record.journal ? { journal: record.journal } : {}),
      ...(record.workspace ? { workspace: record.workspace } : {}),
    };
  }

  async saveProject(id: string, change: ProjectChange): Promise<ProjectInfo> {
    // The first save of a project that only existed as the sample keeps the sample as what was delivered.
    const previous = (await read(id)) ?? (await seed(id));
    const next: Stored = {
      ...previous,
      id,
      name: change.name !== undefined ? checkName(change.name) : previous.name,
      updatedAt: new Date().toISOString(),
      glb: change.glb ?? previous.glb,
      ...(change.delivered !== undefined ? { delivered: change.delivered } : {}),
      ...(change.outline !== undefined ? { outline: change.outline } : {}),
      ...(change.cover !== undefined ? { cover: change.cover } : {}),
      ...(change.journal !== undefined ? { journal: change.journal } : {}),
      ...(change.workspace !== undefined ? { workspace: change.workspace } : {}),
    };
    await write(next);
    return infoOf(next);
  }

  async deleteProject(id: string): Promise<void> {
    await settled((await store('readwrite')).delete(id));
    if(embedded && localStorage.getItem(lastProject())===id)localStorage.removeItem(lastProject());
  }

  async resetProject(id: string): Promise<ProjectDetail> {
    await this.deleteProject(id);
    return this.openProject(id);
  }

  async askAgent(request: AgentRequest, signal: AbortSignal, onStep?: (step: AgentMessage) => void): Promise<AgentReply> {
    const service = await serviceState();
    if (service.state === 'ready') return this.askService(request, signal, onStep);
    // A service is there and cannot answer (no model set up yet, or no harness): that is said, not papered over.
    if (service.state === 'unready') throw new Error(service.problems.join('\n'));
    if (embedded) throw new Error('未能连接宿主模型服务，3D 编辑仍可使用');
    const pointed = request.targets.map((target) => `「${target.name}」`).join('、');
    const session = request.session ?? `m-${Math.random().toString(36).slice(2, 10)}`;
    const reply: AgentReply = {
      kind: 'message',
      text: `占位回复：还没有接入生成服务${pointed ? `，已收到对 ${pointed} 的说明` : ''}。现在可以让 agent 生成 GLB 场景文件，再从项目菜单导入。`,
      session,
    };
    const asked: AgentMessage = {
      id: stamp('u'),
      role: 'user',
      text: request.prompt,
      ...(request.targets.length > 0 ? { targets: request.targets } : {}),
      ...(request.attachments.length > 0 ? { pictures: request.attachments.length } : {}),
      at: new Date().toISOString(),
    };
    // The one thing this stand-in really does: it reads the outline of the scene it was sent.
    const reading: AgentMessage = { id: stamp('s'), role: 'step', name: '读取场景大纲', phase: 'running', tool: 'read_outline', at: new Date().toISOString() };
    onStep?.(reading);
    const outlined: AgentMessage = { ...reading, name: `读取场景大纲（${request.outline().counts.nodes} 个对象）`, phase: 'done' };
    onStep?.(outlined);
    const answer: AgentMessage = { id: stamp('a'), role: 'agent', text: reply.text, at: new Date(Date.now() + 1400).toISOString() };
    // Kept before waiting: a page closed meanwhile finds the reply when it opens the project again.
    await this.remember(request.projectId, session, [asked, outlined], { session, finishAt: Date.now() + 1400, reply, answer, taken: false });
    try {
      await wait(1400, signal);
    } catch (error) {
      // Cancelled: the conversation says so, and there is no reply to pick up later.
      await this.remember(request.projectId, session, [{ id: stamp('s'), role: 'step', name: '已取消', phase: 'failed', at: new Date().toISOString() }], null);
      throw error;
    }
    await this.takeRun(request.projectId);
    return reply;
  }

  /**
   * A request answered by the agent service. The conversation is kept on the project as before. The run
   * itself belongs to the service and goes on when this page does not: see `resumeAgent`.
   */
  private async askService(request: AgentRequest, signal: AbortSignal, onStep?: (step: AgentMessage) => void): Promise<AgentReply> {
    const session = request.session ?? stamp('s');
    const record = await read(request.projectId);
    const history =
      record?.conversation?.session === session
        ? record.conversation.messages.flatMap((message) => ((message.role === 'user' || message.role === 'agent') && message.text ? [{ role: message.role, text: message.text }] : []))
        : [];
    const asked: AgentMessage = {
      id: stamp('u'),
      role: 'user',
      text: request.prompt,
      ...(request.targets.length > 0 ? { targets: request.targets } : {}),
      ...(request.attachments.length > 0 ? { pictures: request.attachments.length } : {}),
      at: new Date().toISOString(),
    };
    await this.remember(request.projectId, session, [asked], null);
    return this.readRun(request.projectId, session, onStep, (watch) => askService({ ...request, session }, history, signal, { ...watch, ...(request.render ? { render: request.render } : {}) }));
  }

  /**
   * Reads a service run to its end, puts what it did into the project's conversation, and notes that
   * its outcome is in (`served`), so that a page opening later takes an outcome it missed and none twice.
   */
  private async readRun(projectId: string, session: string, onStep: ((step: AgentMessage) => void) | undefined, read: (watch: RunWatch) => Promise<AgentReply>): Promise<AgentReply> {
    const steps = new Map<string, AgentMessage>();
    let run = '';
    const watch: RunWatch = {
      run: (id) => (run = id),
      step: (message) => {
        steps.set(message.id, message);
        onStep?.(message);
      },
    };
    try {
      const reply = await read(watch);
      const answer: AgentMessage[] = reply.text ? [{ id: stamp('a'), role: 'agent', text: reply.text, at: new Date().toISOString() }] : [];
      await this.remember(projectId, session, [...steps.values(), ...answer], null, run);
      return { ...reply, session };
    } catch (error) {
      const cancelled = error instanceof DOMException && error.name === 'AbortError';
      const reason = error instanceof Error ? error.message : String(error);
      // A step that was still going when the run ended did not get done.
      const taken = [...steps.values()].map((step): AgentMessage => (step.phase === 'running' ? { ...step, phase: 'failed' } : step));
      await this.remember(projectId, session, [...taken, { id: stamp('s'), role: 'step', name: cancelled ? '已取消' : `出错：${reason}`, phase: 'failed', at: new Date().toISOString() }], null, run);
      throw error;
    }
  }

  async resumeAgent(projectId: string, session: string, signal: AbortSignal, watch?: ResumeWatch): Promise<AgentReply | null> {
    if (await agentService()) {
      // The service kept the session's run going while this page was away, or keeps its outcome.
      const found = await sessionRun(session, signal).catch(() => null);
      const record = await read(projectId);
      if (!found || !record || found.run === record.served) return null;
      if (found.state === 'running') watch?.running?.();
      return this.readRun(projectId, session, watch?.step, (hooks) => joinRun(found.run, signal, { ...hooks, ...(watch?.render ? { render: watch.render } : {}) }));
    }
    await wait(200, signal);
    const run = (await read(projectId))?.run;
    if (!run || run.taken || run.session !== session) return null;
    if (run.finishAt > Date.now()) {
      watch?.running?.();
      await wait(run.finishAt - Date.now(), signal);
    }
    await this.takeRun(projectId);
    return run.reply;
  }

  async agentHistory(projectId: string, session: string): Promise<AgentMessage[]> {
    const record = await read(projectId);
    if (!record) return [];
    if (this.settle(record)) await write(record);
    return record.conversation?.session === session ? record.conversation.messages.map((message) => ({ ...message })) : [];
  }

  /** A run whose time is up has answered: its answer joins the conversation. Says whether the record changed. */
  private settle(record: Stored): boolean {
    const run = record.run;
    if (!run || run.recorded || run.finishAt > Date.now()) return false;
    const conversation = record.conversation?.session === run.session ? record.conversation : { session: run.session, messages: [] };
    record.conversation = { session: run.session, messages: [...conversation.messages, run.answer].slice(-CONVERSATION_KEPT) };
    record.run = { ...run, recorded: true };
    return true;
  }

  /**
   * Adds to the project's conversation and replaces its run (`null`: the run is over without an answer).
   * Projects that only exist as the sample, and linked files, are left alone.
   */
  private async remember(projectId: string, session: string, messages: AgentMessage[], run: Stored['run'] | null, served?: string): Promise<void> {
    const record = await read(projectId);
    if (!record) return;
    const earlier = record.conversation?.session === session ? record.conversation.messages : [];
    record.conversation = { session, messages: [...earlier, ...messages].slice(-CONVERSATION_KEPT) };
    if (run) record.run = run;
    else if (record.run) record.run = { ...record.run, taken: true, recorded: true };
    if (served) record.served = served;
    await write(record);
  }

  /** The run's reply reached a page: it is not handed out again, and its answer is in the conversation. */
  private async takeRun(projectId: string): Promise<void> {
    const record = await read(projectId);
    if (!record?.run) return;
    this.settle(record);
    record.run = { ...record.run, taken: true };
    await write(record);
  }

  async listModels(): Promise<AgentModel[]> {
    const service = await serviceState();
    if (service.state === 'ready') return service.health.models;
    // A service with no model yet offers none: the page then points to where models are set up.
    if (service.state === 'unready' || embedded) return [];
    await wait(150);
    return MODELS.map((model) => ({ ...model, ...(model.tags ? { tags: [...model.tags] } : {}) }));
  }

  // The models belong to the agent service, which keeps them and their keys: these only pass the questions on.
  getModelSetup(): Promise<ModelSetup> {
    return readSetup();
  }

  saveModelSetup(providers: ProviderDraft[]): Promise<ModelSetup> {
    return writeSetup(providers);
  }

  listProviderModels(provider: ProviderDraft, signal?: AbortSignal): Promise<string[]> {
    return endpointModels(provider, signal);
  }

  testModel(provider: ProviderDraft, model: ModelDraft, signal?: AbortSignal): Promise<ModelTest> {
    return tryModel(provider, model, signal);
  }

  /** A real server would ask a model for a summary; this one takes the first sentence, up to 80 characters. */
  async suggestTitle(prompt: string): Promise<string | null> {
    await wait(300);
    const text = prompt.replace(/\s+/g, ' ').trim();
    const sentence = /^(.+?)[。！？!?；;]/.exec(text)?.[1] ?? text;
    return sentence.replace(/[，,、：:。.\s]+$/u, '').slice(0, 80).trim() || null;
  }

  async setSharing(id: string, { open, refresh }: { open: boolean; refresh?: boolean }): Promise<{ shareId: string | null; url: string | null }> {
    await wait(200);
    const record = (await read(id)) ?? (await seed(id));
    if (!open) {
      const { shared: _dropped, ...rest } = record;
      await write(rest);
      return { shareId: null, url: null };
    }
    if (!record.shared || refresh) {
      const shareId = record.shared?.id ?? `s-${Math.random().toString(36).slice(2, 10)}`;
      record.shared = { id: shareId, name: record.name, glb: record.glb, ...(record.cover ? { cover: record.cover } : {}), snapshotAt: new Date().toISOString() };
      await write(record);
    }
    return { shareId: record.shared.id, url: shareUrl(record.shared.id) };
  }

  async openShared(shareId: string): Promise<SharedProject> {
    const all = (await settled((await store('readonly')).getAll())) as Stored[];
    const shared = all.find((record) => record.shared?.id === shareId)?.shared;
    if (!shared) throw new Error('这个分享链接已经关闭或不存在');
    return { name: shared.name, glb: shared.glb, ...(shared.cover ? { cover: shared.cover } : {}), snapshotAt: shared.snapshotAt };
  }

  async putAsset(name: string, data: ArrayBuffer): Promise<string> {
    // Named by what the file contains, so the same file brought in twice is kept once.
    const digest = new Uint8Array(await window.crypto.subtle.digest('SHA-256', data));
    const id = [...digest.slice(0, 12)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    await settled((await store('readwrite', ASSETS)).put({ id, name, at: new Date().toISOString(), data } satisfies StoredAsset));
    const all = ((await settled((await store('readonly', ASSETS)).getAll())) as StoredAsset[]).sort((a, b) => b.at.localeCompare(a.at));
    for (const old of all.slice(ASSETS_KEPT)) await settled((await store('readwrite', ASSETS)).delete(old.id));
    return `${ASSET_SCHEME}${id}`;
  }

  async getAsset(url: string): Promise<ArrayBuffer | null> {
    if (!url.startsWith(ASSET_SCHEME)) return null;
    const found = (await settled((await store('readonly', ASSETS)).get(url.slice(ASSET_SCHEME.length)))) as StoredAsset | undefined;
    if (!found) throw new Error(`${url} 已经不在本机的素材库里了`);
    return found.data;
  }
}

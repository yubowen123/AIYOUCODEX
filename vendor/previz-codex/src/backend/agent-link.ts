/**
 * The page's side of the agent service (PROTOCOL.md §11): whether one is running, a request to it,
 * and a run read event by event as it goes. Frames the agent asks to look at are drawn with
 * `watch.render` and posted back to the run. A run outlives the page that asked for it: after a
 * reload the page finds the run of its session (`sessionRun`) and reads it again (`joinRun`).
 * The models the service runs on are set up through it as well (`readSetup` and the calls after it).
 */
import { embedded, stageAsset } from '../app/host.ts';
import { AGENT_BASE as STANDALONE_AGENT, fromBase64, toBase64 } from './agent-wire.ts';
import type { WireEvent, WireHealth, WireReply, WireRequest, WireSessionRun, WireToolResult, WireUnready } from './agent-wire.ts';
import type { AgentMessage, AgentReply, AgentRequest, ModelDraft, ModelSetup, ModelTest, ProviderDraft, RenderJob } from './types.ts';

const AGENT_BASE = stageAsset(STANDALONE_AGENT);

/** What is at the service's address: nothing, a service that cannot answer requests yet, or one that can. */
export type ServiceState = { state: 'absent' } | { state: 'unready'; problems: string[]; needsModels: boolean } | { state: 'ready'; health: WireHealth };

/** How long an answer to "is a service there" holds. */
const KNOWN_FOR = 15_000;
let known: { at: number; state: ServiceState } | null = null;

export async function serviceState(): Promise<ServiceState> {
  if (known && Date.now() - known.at < KNOWN_FOR) return known.state;
  let state: ServiceState = { state: 'absent' };
  try {
    const response = await fetch(`${AGENT_BASE}/health`, { cache: 'no-store', signal: AbortSignal.timeout(embedded ? 15000 : 2500) });
    const body = (await response.json()) as WireHealth | WireUnready | { ok: false };
    if (response.ok && body.ok) state = { state: 'ready', health: body };
    // Whoever forwards the address answers 503 as well when no service is behind it: only the service says `service`.
    else if (!body.ok && 'service' in body && body.service === true) state = { state: 'unready', problems: body.problems, needsModels: body.needsModels };
  } catch {
    state = { state: 'absent' };
  }
  known = { at: Date.now(), state };
  return state;
}

/** The agent service, when one is running and ready. */
export async function agentService(): Promise<WireHealth | null> {
  const found = await serviceState();
  return found.state === 'ready' ? found.health : null;
}

/** What a page does while it reads a run. */
export interface RunWatch {
  /** Hears the run's id as soon as the service says it. */
  run?: (id: string) => void;
  /** Hears each step start and end; a page that joins late hears the earlier ones first. */
  step?: (step: AgentMessage) => void;
  /** Draws a frame of the scene the agent is making. */
  render?: (job: RenderJob) => Promise<string>;
}

function fromWire(reply: WireReply): AgentReply {
  if (reply.kind === 'scene') return { ...reply, glb: fromBase64(reply.glb) };
  return reply;
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** What a page says when the service stops answering in the middle of a run. */
const LOST = '和 agent 服务的连接断了，这次请求没有得到结果';
const runUrl = (run: string, rest: string) => `${AGENT_BASE}/runs/${encodeURIComponent(run)}/${rest}`;

/** The run a session can be joined to again, when the service keeps one. */
export async function sessionRun(session: string, signal: AbortSignal): Promise<WireSessionRun | null> {
  const response = await fetch(`${AGENT_BASE}/sessions/${encodeURIComponent(session)}/run`, { cache: 'no-store', signal });
  return response.ok ? ((await response.json()) as WireSessionRun) : null;
}

/** Reads the events of a run as they come, to its answer. */
async function readEvents(response: Response, watch: RunWatch, signal: AbortSignal, heard: (run: string) => void): Promise<AgentReply> {
  if (!response.ok || !response.body) {
    const detail = (await response.json().catch(() => null)) as { problems?: string[]; problem?: string } | null;
    known = null;
    throw new Error(`agent 服务没有接下这次请求：${detail?.problems?.join('；') ?? detail?.problem ?? `状态 ${response.status}`}`);
  }
  let run = '';
  const got: { reply?: WireReply } = {};
  /** The scene the agent is making, as last sent, for drawing frames of it. */
  let making: { version: number; glb: ArrayBuffer } | null = null;

  const draw = async (event: Extract<WireEvent, { type: 'render' }>) => {
    if (event.glb) making = { version: event.version, glb: fromBase64(event.glb) };
    let answer: WireToolResult;
    if (!watch.render) answer = { error: '这个页面画不了画面' };
    else if (!making || making.version !== event.version) answer = { error: '页面上没有这一版场景' };
    else {
      answer = await watch
        .render({ glb: making.glb, version: event.version, shot: event.shot, time: event.time, width: event.width })
        .then((image) => ({ image }))
        .catch((error: unknown) => ({ error: reasonOf(error) }));
    }
    // Another page may have drawn it meanwhile, or the run may be over: the service's "not wanted" needs no answer.
    await fetch(runUrl(run, `results/${encodeURIComponent(event.call)}`), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(answer), signal });
  };
  const handle = async (event: WireEvent) => {
    if (event.type === 'run') {
      run = event.run;
      heard(run);
    } else if (event.type === 'step') watch.step?.({ id: event.id, role: 'step', name: event.name, phase: event.phase, ...(event.tool ? { tool: event.tool } : {}), at: new Date().toISOString() });
    else if (event.type === 'render') await draw(event);
    else if (event.type === 'reply') got.reply = event.reply;
    // Stopped from elsewhere (another page of this project): the same ending as stopping it here.
    else if (event.type === 'error') throw event.cancelled ? new DOMException(event.message, 'AbortError') : new Error(event.message);
  };

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  for (;;) {
    const { value, done } = await reader.read().catch((error: unknown) => {
      // Stopped by the person: that is its own ending. Anything else is the connection, said in plain words.
      if (signal.aborted) throw error;
      known = null;
      throw new Error(LOST);
    });
    if (value) pending += value;
    for (let newline = pending.indexOf('\n'); newline >= 0; newline = pending.indexOf('\n')) {
      const line = pending.slice(0, newline).trim();
      pending = pending.slice(newline + 1);
      if (line) await handle(JSON.parse(line) as WireEvent);
    }
    if (done) break;
  }
  if (!got.reply) {
    known = null;
    throw new Error(LOST);
  }
  return fromWire(got.reply);
}

/**
 * Reads a run to its answer. Aborting `signal` is the person stopping the run, so the service is told
 * to stop it; a page that merely goes away says nothing, and the run goes on without it.
 * `of` is what is known of the run before its stream says anything: its id, or at least its session.
 */
async function follow(opening: Promise<Response>, watch: RunWatch, signal: AbortSignal, of: { run?: string; session?: string }): Promise<AgentReply> {
  let run = of.run ?? '';
  const stop = () => {
    void (async () => {
      // Stopped before the service said which run this is: it is the one the session has going.
      const going = run || of.run || !of.session ? null : await sessionRun(of.session, AbortSignal.timeout(3000));
      const id = run || of.run || (going?.state === 'running' ? going.run : '');
      if (id) await fetch(runUrl(id, 'cancel'), { method: 'POST', keepalive: true });
    })().catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const response = await opening.catch((error: unknown) => {
      if (signal.aborted) throw error;
      known = null;
      throw new Error('连不上 agent 服务');
    });
    return await readEvents(response, watch, signal, (id) => {
      run = id;
      watch.run?.(id);
    });
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

/** One request to the service, read to its answer. */
export async function askService(request: AgentRequest, history: WireRequest['history'], signal: AbortSignal, watch: RunWatch): Promise<AgentReply> {
  const body: WireRequest = {
    prompt: request.prompt,
    targets: request.targets,
    attachments: request.attachments,
    settings: request.settings,
    ...(request.session ? { session: request.session } : {}),
    history,
    scene: toBase64(await request.scene()),
    edits: await request.edits(),
    canRender: watch.render !== undefined,
  };
  const opening = fetch(`${AGENT_BASE}/run`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal });
  const address = { run: '', ...(request.session ? { session: request.session } : {}) };
  const events = embedded ? openHostedRun(opening, signal, (id) => { address.run = id; }) : opening;
  return follow(events, watch, signal, address);
}

/** Hosted panels use short, bounded responses; their bridges cannot forward a live stream. */
function polledRun(run: string, signal: AbortSignal): Response {
  let cursor = 0;
  const encoder = new TextEncoder();
  const wait = () => new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, 350);
    function stop() { window.clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener('abort', stop, { once: true });
  });
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      for (;;) {
        const response = await fetch(runUrl(run, 'poll?cursor=' + cursor), { cache: 'no-store', signal });
        if (!response.ok) throw new Error('无法读取本次预演进度');
        const page = await response.json() as { events: WireEvent[]; cursor: number; done: boolean };
        cursor = page.cursor;
        if (page.events.length) controller.enqueue(encoder.encode(page.events.map((event) => JSON.stringify(event)).join('\n') + '\n'));
        if (page.done) controller.close();
        if (page.done || page.events.length) return;
        await wait();
      }
    },
  }));
}

async function openHostedRun(opening: Promise<Response>, signal: AbortSignal, heard: (run: string) => void): Promise<Response> {
  const response = await opening;
  if (!response.ok) return response;
  const { run } = await response.json() as { run?: string };
  if (typeof run !== 'string') throw new Error('宿主没有返回运行 ID');
  heard(run);
  return polledRun(run, signal);
}

/** Reads a run again from its beginning: the steps it has taken so far, then the rest, to its answer. */
export async function joinRun(run: string, signal: AbortSignal, watch: RunWatch): Promise<AgentReply> {
  const response = embedded ? Promise.resolve(polledRun(run, signal)) : fetch(runUrl(run, 'events'), { cache: 'no-store', signal });
  return follow(response, watch, signal, { run });
}

// ------------------------------------------------------------------ the models the service runs on

const NO_SERVICE = 'agent 服务没有运行：在 previz-stage 目录运行 npm run agent:serve';

/** One question to the service about its settings. What it refuses, and why, comes back as an error in words. */
async function settings<T>(path: string, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${AGENT_BASE}/settings${path}`, { cache: 'no-store', ...(init.body ? { headers: { 'content-type': 'application/json' } } : {}), ...init });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error(NO_SERVICE);
  }
  const body = (await response.json().catch(() => null)) as (T & { problem?: unknown; problems?: unknown }) | null;
  if (response.ok && body !== null) return body;
  if (typeof body?.problem === 'string' && response.status !== 404) throw new Error(body.problem);
  if (Array.isArray(body?.problems)) throw new Error(body.problems.join('；'));
  // A service that says it has no such address was started before it had settings; anything else is an address nobody answers at.
  throw new Error(response.status === 404 && body !== null ? '这个 agent 服务还没有模型设置：重启它（npm run agent:serve）' : NO_SERVICE);
}

/** What the service is set up with; said to be unavailable, with the reason, when it cannot be asked. */
export async function readSetup(): Promise<ModelSetup> {
  try {
    return await settings<ModelSetup>('', { method: 'GET' });
  } catch (error) {
    return { available: false, problems: [reasonOf(error)], preset: [], providers: [] };
  }
}

export async function writeSetup(providers: ProviderDraft[]): Promise<ModelSetup> {
  const setup = await settings<ModelSetup>('', { method: 'PUT', body: JSON.stringify({ providers }) });
  // The models on offer have changed: what was known of the service no longer holds.
  known = null;
  return setup;
}

export async function endpointModels(provider: ProviderDraft, signal?: AbortSignal): Promise<string[]> {
  return (await settings<{ models: string[] }>('/models', { method: 'POST', body: JSON.stringify({ provider }), ...(signal ? { signal } : {}) })).models;
}

export function tryModel(provider: ProviderDraft, model: ModelDraft, signal?: AbortSignal): Promise<ModelTest> {
  return settings<ModelTest>('/test', { method: 'POST', body: JSON.stringify({ provider, model }), ...(signal ? { signal } : {}) });
}

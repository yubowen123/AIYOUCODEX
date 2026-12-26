/**
 * Everything the interface asks of a server, in one place.
 * `mock.ts` answers from local data; a real server implements the same calls.
 * Scenes always cross this boundary as GLB bytes (see PROTOCOL.md).
 */
import type { Journal } from '../protocol/journal.ts';
import type { Operation } from '../protocol/ops.ts';
import type { SceneOutline } from '../protocol/outline.ts';
import type { AspectId } from '../protocol/types.ts';
import type { Thinking } from './model-kinds.ts';

export interface ProjectInfo {
  id: string;
  /** 1 to 128 characters. */
  name: string;
  /** ISO 8601. */
  updatedAt: string;
  /** A small picture of the scene, as a data URL or an address. */
  cover?: string;
  /** The id of the read-only copy others can open, while sharing is on. */
  shareId?: string;
}

/** How the agent should work on this project; sent with every request. */
export interface AgentSettings {
  aspect?: AspectId;
  /** Length of the result in seconds (5 to 60), or let the agent decide. */
  duration?: 'auto' | number;
  /** Which way of working the agent uses, its version, and the model that does the thinking. Free-form names the server understands. */
  mode?: string;
  version?: string;
  model?: string;
}

/** A way of working the agent offers (which model does the thinking), as the server lists them. */
export interface AgentModel {
  /** Sent back as `AgentSettings.mode` and `AgentSettings.model`. */
  key: string;
  name: string;
  /** Sent back as `AgentSettings.version`. */
  version?: string;
  /** A few words shown next to the name. */
  tags?: string[];
}

/** A model a person set up for the agent: its name at the provider, and what is known about it. */
export interface ModelSetupEntry {
  /** Stays the same while the entry is edited; it is the `key` of the `AgentModel` it becomes. */
  id: string;
  /** The model's name at the provider. */
  model: string;
  /** What the page calls it; left out, its name at the provider. */
  name?: string;
  /** It takes pictures, so frames are drawn for it. */
  vision: boolean;
  thinking: Thinking;
  /** The most it may write in one answer, in tokens; left out, what `defaultOutputCap` says for it. */
  maxTokens?: number;
}

/** A provider a person set up: where it is, which kind it is (see `model-kinds.ts`), and its models. */
export interface ProviderSetup {
  id: string;
  kind: string;
  name: string;
  baseUrl: string;
  /** That a key is kept, and the last few characters of it. The key itself never comes back. */
  keyHint: string;
  models: ModelSetupEntry[];
}

/** Models the server was started with: shown where models are set up, not changed there. */
export interface PresetProvider {
  name: string;
  baseUrl: string;
  models: { name: string; tags?: string[] }[];
}

export interface ModelSetup {
  /** False when there is no agent service whose models could be set up. */
  available: boolean;
  /** What is wrong besides there being no model yet (the harness cannot be started, the kept setup cannot be read), in words. */
  problems: string[];
  /** What runs the agent, with its version, when it can be started. */
  harness?: string;
  preset: PresetProvider[];
  providers: ProviderSetup[];
}

export type ModelDraft = Omit<ModelSetupEntry, 'id'> & { id?: string };

/**
 * A provider as it is being written. `id` names the provider it replaces. `apiKey` left out keeps
 * the key that provider has, which holds only while the address stays on the same host.
 */
export interface ProviderDraft {
  id?: string;
  kind: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  models: ModelDraft[];
}

/** What trying a model came to. */
export interface ModelTest {
  /** It answered and used the tool it was given: the agent can work with it. */
  ok: boolean;
  seconds: number;
  tools: boolean;
  /** Whether it told the two halves of a picture apart; null when it was not got that far. */
  vision: boolean | null;
  /** What it said, cut short. */
  reply?: string;
  /** Why it cannot be used, or why it did not see, in words. */
  problem?: string;
}

/**
 * One entry of a project's conversation with the agent, as the server keeps it: what the person asked,
 * what the agent answered, and the steps (tools it used) in between.
 */
export interface AgentMessage {
  id: string;
  role: 'user' | 'agent' | 'step';
  /** user and agent: what was said. */
  text?: string;
  /** user: what was pointed at, and how many pictures came along. */
  targets?: AgentTarget[];
  pictures?: number;
  /** step: what the agent did, and how it went. */
  name?: string;
  phase?: 'running' | 'done' | 'failed';
  /** step: which of its tools that was, by name, so each kind can be shown with a picture of its own. Absent for what is no tool call (a cancellation, an error). */
  tool?: string;
  /** ISO 8601. */
  at: string;
}

/** One piece of the message being written: typed text, something pointed at, or a picture. */
export type DraftPart = { kind: 'text'; text: string } | { kind: 'target'; target: AgentTarget } | { kind: 'image'; name: string; url: string };

/** What a project remembers besides its scene. */
export interface Workspace {
  /** The message that was being written and not yet sent. */
  draft?: { text: string; parts?: DraftPart[] };
  /** The agent conversation this project continues. */
  session?: string;
  /**
   * The agent result the project's scene is made from, so the same one is not taken twice. Cleared when
   * the scene comes from elsewhere or the result is undone: then it may be taken again.
   */
  lastTask?: string;
  /** The receipt that came with it. */
  lastReceipt?: SceneReceipt;
  agent?: AgentSettings;
  /**
   * The name the app gave the project after its first request, when nobody had named it. While the
   * project still has this name, the name is not an edit of the person's.
   */
  givenName?: string;
}

export interface ProjectDetail {
  project: ProjectInfo;
  /** The project's scene as the person last left it: a GLB file. */
  glb: ArrayBuffer;
  /**
   * The scene as it last arrived whole: from an agent, from a file, or as the project started.
   * What the person changed since is the difference between this and `glb` (see `protocol/diff.ts`).
   */
  delivered?: ArrayBuffer;
  /** Operation batches the project has received; see `protocol/journal.ts`. */
  journal?: Journal;
  workspace?: Workspace;
}

export interface AgentTarget {
  kind: 'node' | 'shot';
  /** A node id, or the camera id of a shot. */
  id: string;
  name: string;
  /** Shots only: the stretch of the timeline the shot covers, in seconds. */
  start?: number;
  end?: number;
}

export interface AgentAttachment {
  name: string;
  mime: string;
  dataUrl: string;
}

/**
 * What has changed in a scene since it last arrived whole: the person's edits, and any operations
 * applied since (an agent's own included).
 */
export interface SceneEdits {
  /** The agent run that delivered the scene the changes were made on, when it came from one. */
  task?: string;
  /** The changes as operations: applied to the delivered scene they give the scene as it is now. */
  operations: Operation[];
  /** Changes that operations cannot express, in words. They are in the GLB all the same. */
  unexpressed: string[];
}

export interface AgentRequest {
  projectId: string;
  /** What the person typed. */
  prompt: string;
  /** What the person pointed at. */
  targets: AgentTarget[];
  attachments: AgentAttachment[];
  settings: AgentSettings;
  /** The conversation to continue, when there is one. */
  session?: string;
  /** The scene as it is right now, as a GLB file. Called only when the agent needs it. */
  scene: () => Promise<ArrayBuffer>;
  /** What the scene holds, as rows: readable without opening the GLB. */
  outline: () => SceneOutline;
  /** What has changed since the scene last arrived whole. */
  edits: () => Promise<SceneEdits>;
  /** Present when the page can draw frames for the agent to look at; see `RenderJob`. */
  render?: (job: RenderJob) => Promise<string>;
}

/**
 * A frame the agent asks the page to draw while it works: one moment of one shot of the scene it is
 * making (not the one on stage), as the film shows it. Answered with a JPEG data URL.
 */
export interface RenderJob {
  glb: ArrayBuffer;
  /** Changes whenever `glb` does, so a page can keep the scene it read last. */
  version: number;
  /** A shot's index (from 0), its name or its camera's id. */
  shot: number | string;
  /** Seconds on the timeline; kept inside the shot. */
  time: number;
  /** Pixels; the height follows the scene's aspect. */
  width: number;
}

/** What a page offers while it waits for a run it has joined again. */
export interface ResumeWatch {
  /** Called when the run is still going, before waiting for it. */
  running?: () => void;
  /** The run's steps: those it took while the page was away, then the rest (same `id`, new `phase`). */
  step?: (step: AgentMessage) => void;
  /** Draws frames for the agent, as `AgentRequest.render` does. */
  render?: (job: RenderJob) => Promise<string>;
}

/** What comes with a scene an agent made, so the file can be checked and traced back. */
export interface SceneReceipt {
  /** The agent run that produced the file. */
  task: string;
  /** What the file was generated from (a script, usually), that text's SHA-256, and any other fingerprint of it the generator keeps. */
  source?: string;
  sourceSha256?: string;
  sourceHash?: string;
  /** Size of the GLB in bytes and its SHA-256 (hex). When given, a file that does not match is refused. */
  size?: number;
  sha256?: string;
  triangles?: number;
}

/**
 * What an agent may answer with:
 * - words only;
 * - a new scene as a GLB file, checked like any imported file and applied as one undoable step.
 *   `operations` are applied on top of it, as part of the same delivery. `keepEdits` asks for the
 *   person's edits to the previous delivery to be made again on this one: use it when the scene
 *   was generated afresh, without those edits in it;
 * - operations: small edits to the current scene, applied together as one undoable step.
 */
export type AgentReply =
  | { kind: 'message'; text: string; session?: string }
  | { kind: 'scene'; glb: ArrayBuffer; operations?: Operation[]; keepEdits?: boolean; text?: string; receipt?: SceneReceipt; session?: string }
  | { kind: 'operations'; operations: Operation[]; text?: string; id?: string; task?: string; session?: string };

/** The read-only copy of a project that a share link opens. */
export interface SharedProject {
  name: string;
  glb: ArrayBuffer;
  cover?: string;
  description?: string;
  /** When the copy was taken. ISO 8601. */
  snapshotAt?: string;
}

export interface ProjectChange {
  name?: string;
  glb?: ArrayBuffer;
  /** Sent when a scene has arrived whole since the last save. */
  delivered?: ArrayBuffer;
  /** What `glb` holds, as rows, for whoever needs to know without opening it. */
  outline?: SceneOutline;
  cover?: string;
  journal?: Journal;
  workspace?: Workspace;
}

export interface StageBackend {
  listProjects(page: { page: number; pageSize: number }): Promise<{ projects: ProjectInfo[]; total: number }>;
  /** A new project: a copy of what a share link shows (`fromShare`), the scene given (`glb`), or else the starting sample. */
  createProject(options?: { name?: string; fromShare?: string; glb?: ArrayBuffer }): Promise<ProjectInfo>;
  openProject(id: string): Promise<ProjectDetail>;
  saveProject(id: string, change: ProjectChange): Promise<ProjectInfo>;
  deleteProject(id: string): Promise<void>;
  /** Throws away saved edits and returns the project as first created. */
  resetProject(id: string): Promise<ProjectDetail>;
  /** `onStep`: the steps the agent takes while it works, as they start and end (same `id`, new `phase`). */
  askAgent(request: AgentRequest, signal: AbortSignal, onStep?: (step: AgentMessage) => void): Promise<AgentReply>;
  /** The conversation of a project's agent session so far, oldest first. */
  agentHistory(projectId: string, session: string): Promise<AgentMessage[]>;
  /**
   * Asked when a project with a conversation opens: the reply of its latest run that this page never got
   * (it finished, or is still going, while the page was closed or reloading), handed over once. A run
   * still going is waited for, with `watch` told how it goes. Null when there is nothing to take.
   */
  resumeAgent(projectId: string, session: string, signal: AbortSignal, watch?: ResumeWatch): Promise<AgentReply | null>;
  /** The agent's ways of working, offered before a project's first request. */
  listModels(): Promise<AgentModel[]>;
  /** The providers and models the agent is set up with. A key is never part of it, only the hint that one is kept. */
  getModelSetup(): Promise<ModelSetup>;
  /** Replaces what a person set up, and returns it as it then stands. Refused, in words, when something in it cannot be used. */
  saveModelSetup(providers: ProviderDraft[]): Promise<ModelSetup>;
  /** The model names a provider's own listing offers, for a draft still being written. */
  listProviderModels(provider: ProviderDraft, signal?: AbortSignal): Promise<string[]>;
  /** Tries one model of a draft: whether it answers, uses a tool, and sees a picture. */
  testModel(provider: ProviderDraft, model: ModelDraft, signal?: AbortSignal): Promise<ModelTest>;
  /** A title for a project, made from the first thing asked of it (at most 128 characters). Null when none comes. */
  suggestTitle(prompt: string): Promise<string | null>;
  /** Turns the read-only link on or off. `refresh` retakes the shared copy from the project as it is now. */
  setSharing(id: string, change: { open: boolean; refresh?: boolean }): Promise<{ shareId: string | null; url: string | null }>;
  openShared(shareId: string): Promise<SharedProject>;
  /** Keeps a model file a person brought into a scene, and returns the address it can be read back from. */
  putAsset(name: string, data: ArrayBuffer): Promise<string>;
  /** Reads a kept file back. Null when the address is not one this server gave out. */
  getAsset(url: string): Promise<ArrayBuffer | null>;
}

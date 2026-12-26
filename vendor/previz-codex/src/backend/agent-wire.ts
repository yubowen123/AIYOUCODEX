/**
 * How the page and the agent service talk (PROTOCOL.md §11): one POST per request, answered with a
 * stream of events, one JSON object per line. While a run goes on, the service may ask the page for
 * what only a page can do (draw a frame); the page answers with a POST to that run. A page that lost
 * the stream (it was reloaded) asks for the run of its session and reads it again from the start.
 * Shared by both sides: nothing here may need Node or the DOM.
 */
import type { Operation } from '../protocol/ops.ts';
import type { AgentAttachment, AgentModel, AgentSettings, AgentTarget, SceneEdits, SceneReceipt } from './types.ts';

export const AGENT_BASE = '/agent';

export interface WireRequest {
  prompt: string;
  targets: AgentTarget[];
  attachments: AgentAttachment[];
  settings: AgentSettings;
  session?: string;
  /** The conversation so far, oldest first, in words. */
  history: { role: 'user' | 'agent'; text: string }[];
  /** The scene on stage, as a base64 GLB. */
  scene: string;
  edits: SceneEdits;
  /** Whether the page answers `render` events. */
  canRender: boolean;
}

export type WireReply =
  | { kind: 'message'; text: string; session: string }
  | { kind: 'scene'; glb: string; operations?: Operation[]; keepEdits?: boolean; text?: string; receipt?: SceneReceipt; session: string }
  | { kind: 'operations'; operations: Operation[]; text?: string; id: string; task: string; session: string };

export type WireEvent =
  | { type: 'run'; run: string; session: string }
  | { type: 'step'; id: string; name: string; phase: 'running' | 'done' | 'failed'; tool?: string }
  /** Draw a frame of the scene being made; `glb` comes along only when `version` is new to the page. */
  | { type: 'render'; call: string; version: number; glb?: string; shot: number | string; time: number; width: number }
  | { type: 'reply'; reply: WireReply }
  /** The run ended without an answer; `cancelled` when that is because someone stopped it. */
  | { type: 'error'; message: string; cancelled?: true };

/** The run a session can be joined to again: still going, or done and kept for a page to read. */
export interface WireSessionRun {
  run: string;
  state: 'running' | 'finished';
}

/** What the page sends back for a `render` event. */
export interface WireToolResult {
  image?: string;
  error?: string;
}

export interface WireHealth {
  ok: true;
  /** Which copy of the project the service belongs to (see `INSTANCE` in agent/config.ts). */
  instance: string;
  /** What runs the agent, with its version. */
  harness: string;
  models: AgentModel[];
  /** The models can look at pictures, so frames are worth drawing. */
  vision: boolean;
}

/**
 * What the service says of itself (503) while it is there and cannot answer requests yet.
 * `service` tells it from an address where no service runs at all; `needsModels` is true when what
 * it lacks is a model, which the page can set up.
 */
export interface WireUnready {
  ok: false;
  service: true;
  instance: string;
  problems: string[];
  needsModels: boolean;
}

export function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let at = 0; at < view.length; at += 0x8000) binary += String.fromCharCode(...view.subarray(at, at + 0x8000));
  return btoa(binary);
}

export function fromBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes.buffer;
}

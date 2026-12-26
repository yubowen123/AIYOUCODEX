/** Interface state: plain data, one object, read through `useUi`. */
import { useSyncExternalStore } from 'react';
import type { AgentMessage, AgentModel } from '../backend/types.ts';
import type { AppMode, GizmoMode, NodeValues, RecType, ShotInfo, TreeItem, ViewMode } from '../engine/StageEngine.ts';
import type { AspectId } from '../protocol/types.ts';

export interface Chip {
  key: string;
  kind: 'node' | 'shot' | 'image';
  /** Node id, camera id of a shot, or empty for images. */
  ref: string;
  label: string;
  nodeType?: RecType;
  dataUrl?: string;
  /** Shots only: the stretch of the timeline the shot covers. */
  start?: number;
  end?: number;
}

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'error' | 'ok';
}

export interface DialogState {
  title: string;
  body: string;
  confirmLabel: string;
  /** Null hides the cancel button: the dialog only informs. */
  cancelLabel: string | null;
  danger: boolean;
  onConfirm: () => void;
}

export interface TipState {
  text: string;
  x: number;
  y: number;
  below: boolean;
  light: boolean;
}

export type SaveState = 'saved' | 'saving' | 'unsaved' | 'failed' | 'linked' | 'shared';

export interface UiState {
  status: 'loading' | 'ready' | 'failed';
  problem: string;
  projectName: string;
  saveState: SaveState;
  /** Set when the page shows a scene file by address instead of the saved project. */
  linkedFile: string | null;
  /** The page shows what a share link opens: it can be watched and copied, not changed. */
  readOnly: boolean;
  mode: AppMode;
  view: ViewMode;
  framed: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
  rightWidth: number;
  treeHeight: number;
  timelineOpen: boolean;
  aspect: AspectId;
  gizmoMode: GizmoMode;
  selection: string | null;
  values: NodeValues | null;
  tree: TreeItem[];
  /** Explicit open/closed choices; anything absent uses the default for its type. */
  expanded: Record<string, boolean>;
  reveal: { id: string; tick: number } | null;
  renaming: string | null;
  cameras: { id: string; name: string }[];
  pipCamera: string | null;
  shots: ShotInfo[];
  /** Times of the selected object's keys. */
  keyTimes: number[];
  /** Something moves over the timeline. */
  moving: boolean;
  time: number;
  duration: number;
  playing: boolean;
  speed: number;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  composerOpen: boolean;
  draft: string;
  chips: Chip[];
  agentBusy: boolean;
  /** While busy: picking the conversation up again after the project opened, or waiting for a reply. */
  agentPhase: 'restoring' | 'generating' | null;
  /** The agent's settings can still be chosen: the project has not asked it anything yet. */
  canConfigure: boolean;
  /** The ways of working the server offers; null until asked for. */
  models: AgentModel[] | null;
  /** The panel where the agent's models are set up is open. */
  modelSettingsOpen: boolean;
  /** The project's conversation with the agent, oldest first. */
  conversation: AgentMessage[];
  /** Height of the conversation above the request box, in pixels. */
  historyHeight: number;
  /** Where the request box sits along the bottom of the stage. */
  composerAnchor: 'left' | 'center' | 'right';
  agentSettings: { mode: string | null; duration: 'auto' | number };
  annotating: boolean;
  capturing: boolean;
  /** How much of the video being exported is done, 0 to 1; null when none is. */
  videoProgress: number | null;
  canvasExport: 'preparing' | 'saving' | 'sending' | null;
  dialog: DialogState | null;
  toasts: Toast[];
  tip: TipState | null;
  /** Bumped by the keyboard shortcut to open the "add" menu. */
  addMenuTick: number;
  /** Bumped whenever a stage is created, so parts that hand it a canvas know to do so again. */
  stageTick: number;
}

let state: UiState = {
  status: 'loading',
  problem: '',
  projectName: '',
  saveState: 'saved',
  linkedFile: null,
  readOnly: false,
  mode: 'stage',
  view: { kind: 'orbit' },
  framed: false,
  leftOpen: false,
  rightOpen: true,
  rightWidth: 240,
  treeHeight: 160,
  timelineOpen: true,
  aspect: '16:9',
  gizmoMode: 'all',
  selection: null,
  values: null,
  tree: [],
  expanded: {},
  reveal: null,
  renaming: null,
  cameras: [],
  pipCamera: null,
  shots: [],
  keyTimes: [],
  moving: true,
  time: 0,
  duration: 10,
  playing: false,
  speed: 1,
  zoom: 1,
  canUndo: false,
  canRedo: false,
  composerOpen: true,
  draft: '',
  chips: [],
  agentBusy: false,
  agentPhase: null,
  canConfigure: false,
  models: null,
  modelSettingsOpen: false,
  conversation: [],
  historyHeight: 360,
  composerAnchor: 'center',
  agentSettings: { mode: null, duration: 'auto' },
  annotating: false,
  capturing: false,
  videoProgress: null,
  canvasExport: null,
  dialog: null,
  toasts: [],
  tip: null,
  addMenuTick: 0,
  stageTick: 0,
};

const listeners = new Set<() => void>();

export const ui = {
  get: (): UiState => state,
  set(patch: Partial<UiState>): void {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};

/** Subscribes a component to one value. Select existing values, never build new objects in the selector. */
export function useUi<T>(selector: (state: UiState) => T): T {
  return useSyncExternalStore(ui.subscribe, () => selector(state));
}

/** Sizes that several parts of the layout agree on, in CSS pixels. */
export const LAYOUT = {
  leftWidth: 240,
  timelineStage: 83,
  timelineFilm: 111,
  rightMin: 240,
  rightMax: 400,
  treeMin: 80,
  treeMax: 600,
};

export function timelineHeight(s: Pick<UiState, 'timelineOpen' | 'mode'>): number {
  if (!s.timelineOpen) return 0;
  return s.mode === 'film' ? LAYOUT.timelineFilm : LAYOUT.timelineStage;
}

/** Whether a tree row with children is open: groups start open, paths start closed. */
export function isOpen(expanded: Record<string, boolean>, item: TreeItem): boolean {
  return expanded[item.id] ?? item.type !== 'path';
}

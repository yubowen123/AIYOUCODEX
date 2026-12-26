import { open, readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

import { extractPreviewTags } from "./card-view.mjs";
import { profileStoreForEnvironment, sameProfilePath } from "./account-profiles.mjs";
import { registeredRollout, sameRollout } from "./session-rollout.mjs";
import { parseThreadExecutionLines } from "./thread-execution-state.mjs";
import { readSessionCatalog, isGeneratedNpcSession, readCompressedTurns, readProjectedMessages } from "./session-catalog.mjs";
import { parseRateLimitLines, parseTokenUsageLines } from "./usage-data.mjs";

const THREAD_ID_PATTERN = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
const EXACT_LOCAL_THREAD_ID_PATTERN = /^(?:local:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const DEFAULT_MAX_TAIL_BYTES = 8 * 1024 * 1024;
const RECENT_ACTIVITY_REFINE_LIMIT = 80;
const INTERRUPTION_TAIL_BYTES = 2 * 1024 * 1024;
const PASSIVE_INTERRUPTION_IDLE_MS = 2 * 60 * 1000;
const SESSION_HEADER_BYTES = 128 * 1024;
const CATALOG_METADATA_CONCURRENCY = 16;

function timestampValue(value) {
  const parsed = Date.parse(value || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizedWorkspacePath(value) {
  let raw = String(value || "").trim();
  // Windows reports both regular and extended drive/UNC names for the same
  // workspace. POSIX filenames may contain a literal backslash.
  if (/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/])/i.test(raw)) {
    raw = raw.replace(/\\/g, "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\/(?=[a-z]:\/)/i, "");
    if (/^\/\/[?.]\//.test(raw)) return "";
    return path.win32.normalize(raw).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }
  return raw.startsWith("/") ? path.posix.normalize(raw).replace(/\/+$/, "") : "";
}

function workspaceProjectIndex(projects) {
  const roots = new Map();
  for (const [projectId, project] of Object.entries(projects || {})) {
    for (const raw of Array.isArray(project?.rootPaths) ? project.rootPaths : []) {
      const root = normalizedWorkspacePath(raw);
      if (!root) continue;
      if (!roots.has(root)) roots.set(root, { projectId, project });
      else if (roots.get(root)?.projectId !== projectId) roots.set(root, null);
    }
  }
  // Longest directory wins. An ambiguous match must not fall through to a
  // broader parent, and a partial folder name is never a path segment.
  return (workspacePath) => {
    let key = normalizedWorkspacePath(workspacePath);
    while (key) {
      if (roots.has(key)) return roots.get(key);
      const separator = key.lastIndexOf("/");
      if (separator < 1) break;
      key = key.slice(0, separator);
    }
    return null;
  };
}

async function mapWithConcurrency(values, limit, mapper) {
  const results = new Array(values.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor++;
      results[index] = await mapper(values[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function readSessionWorkspace(filePath, expectedThreadId = "") {
  if (!filePath) return "";
  let handle;
  try {
    handle = await open(filePath, "r");
    const buffer = Buffer.alloc(SESSION_HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const header = buffer.subarray(0, bytesRead).toString("utf8");
    for (const line of header.split("\n")) {
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry?.type !== "session_meta") continue;
      if (expectedThreadId && String(entry.payload?.id || "").toLowerCase() !== expectedThreadId) continue;
      const workspace = entry.payload?.cwd;
      if (typeof workspace !== "string" || !workspace.trim() || /[\u0000-\u001f]/u.test(workspace)) continue;
      if (!path.isAbsolute(workspace) && !path.win32.isAbsolute(workspace)) continue;
      return workspace;
    }
    return "";
  } catch {
    return "";
  } finally {
    await handle?.close().catch(() => {});
  }
}

function contentText(content) {
  if (!Array.isArray(content)) return "";
  return content
    .filter((item) => item && (item.type === "input_text" || item.type === "output_text"))
    .map((item) => item.text || "")
    .filter(Boolean)
    .join("\n");
}

const HIDDEN_HISTORY_PREFIXES = [
  "<recommended_plugins>",
  "# agents.md instructions",
  "<environment_context>",
  "<permissions instructions>",
  "<skills_instructions>",
  "<app-context>",
  "<plugins_instructions>",
];

function historyAttachmentNames(value) {
  const section = String(value || "").match(/#\s*Files mentioned by the user:\s*([\s\S]*?)(?:\n\s*Distinguish instructions|\n\s*##?\s*My request:|$)/i)?.[1] || "";
  return section.split("\n").flatMap((line) => {
    const match = line.match(/^\s*##\s+(.+?):\s+\/.+$/);
    return match?.[1]?.trim() ? [match[1].trim()] : [];
  });
}

export function isHiddenConversationContent(value) {
  const text = String(value || "").trim().toLocaleLowerCase();
  return !text || HIDDEN_HISTORY_PREFIXES.some((prefix) => text.startsWith(prefix));
}

export function visibleConversationText(value, { user = false } = {}) {
  let text = String(value || "")
    .replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/gi, "")
    .trim();
  if (!text || isHiddenConversationContent(text)) return "";
  if (!user) return text;

  const attachments = historyAttachmentNames(text);
  const marker = text.match(/(?:^|\n)##?\s*My request:\s*\n?/i);
  if (marker?.index != null) text = text.slice(marker.index + marker[0].length).trim();
  const attachmentLabel = attachments.length ? `附件：${attachments.join("、")}` : "";
  return [attachmentLabel, text].filter(Boolean).join("\n\n");
}

export function parseConversationMessageEntry(entry) {
  if (entry?.type !== "response_item" || entry.payload?.type !== "message") return null;
  const role = entry.payload.role;
  if (role !== "user" && role !== "assistant") return null;
  const parts = (Array.isArray(entry.payload.content) ? entry.payload.content : [])
    .filter((item) => item && (item.type === "input_text" || item.type === "output_text"))
    .map((item) => visibleConversationText(item.text, { user: role === "user" }))
    .filter(Boolean);
  const text = parts.join("\n\n").trim();
  if (!text) return null;
  return {
    id: String(entry.payload.id || ""),
    role,
    phase: role === "assistant" ? String(entry.payload.phase || "") : "",
    timestamp: timestampValue(entry.timestamp) ? new Date(timestampValue(entry.timestamp)).toISOString() : null,
    text,
  };
}

async function readConversationAppend(filePath, { start = 0, end, remainder = null, onEntry } = {}) {
  let lineParts = [];
  let lineBytes = 0;
  let lineRelevant = remainder?.relevant ?? null;
  if (Buffer.isBuffer(remainder?.buffer) && remainder.buffer.length) {
    lineParts = [remainder.buffer];
    lineBytes = remainder.buffer.length;
  }

  const finishPart = (part, complete) => {
    if (part.length && lineRelevant !== false) lineParts.push(part);
    lineBytes += part.length;
    if (lineRelevant == null && (complete || lineBytes >= 512)) {
      const prefix = Buffer.concat(lineParts, Math.min(lineBytes, 4096)).subarray(0, 4096).toString("utf8");
      // JSON property order and whitespace vary across CLI versions. Keep the
      // bounded prefix filter, then validate the parsed shape before delivery.
      if (/"type"\s*:\s*"response_item"/.test(prefix) && /"type"\s*:\s*"message"/.test(prefix)) {
        lineRelevant = true;
      } else if (complete || lineBytes >= 4096) {
        lineRelevant = false;
        lineParts = [];
      }
    }
    if (!complete) return;
    if (lineRelevant === true) {
      let line = lineParts.length === 1 ? lineParts[0] : Buffer.concat(lineParts, lineBytes);
      if (line.at(-1) === 0x0d) line = line.subarray(0, -1);
      try { onEntry?.(JSON.parse(line.toString("utf8"))); } catch {}
    }
    lineParts = [];
    lineBytes = 0;
    lineRelevant = null;
  };

  // Reuse one block for the entire scan. Never retain views of a block
  // past its next read, and stop at the stat boundary to avoid double delivery.
  const handle = await open(filePath, "r");
  try {
    const block = Buffer.allocUnsafe(Math.min(end - start, 512 * 1024));
    let position = start;
    while (position < end) {
      const { bytesRead } = await handle.read(block, 0, Math.min(block.length, end - position), position);
      if (!bytesRead) throw new Error("History changed during read");
      position += bytesRead;
      const chunk = block.subarray(0, bytesRead);
      let cursor = 0, newline;
      while ((newline = chunk.indexOf(10, cursor)) >= 0) {
        finishPart(chunk.subarray(cursor, newline), true);
        cursor = newline + 1;
      }
      if (cursor < bytesRead) {
        const part = chunk.subarray(cursor);
        finishPart(part, false);
        if (lineRelevant !== false) lineParts[lineParts.length - 1] = Buffer.from(part);
      }
    }
  } finally { await handle.close(); }
  return {
    buffer: lineRelevant === false ? Buffer.alloc(0) : Buffer.concat(lineParts, lineBytes),
    relevant: lineRelevant,
  };
}

export function cleanPreviewText(value, { user = false } = {}) {
  let text = String(value || "")
    .replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/gi, " ")
    .replace(/<recommended_plugins>[\s\S]*?<\/recommended_plugins>/gi, " ")
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, " ")
    .replace(/<image\b[^>]*>[\s\S]*?<\/image>/gi, " ")
    .replace(/```[\s\S]*?```/g, " [代码] ");

  if (user) {
    const requestMarker = text.match(/(?:^|\n)##?\s*My request:\s*\n?/i);
    if (requestMarker?.index != null) {
      text = text.slice(requestMarker.index + requestMarker[0].length);
    }
    text = text.replace(/(?:^|\n)#\s*Files mentioned by the user:[\s\S]*?(?=\n#|$)/gi, " ");
  }

  return text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "[图片]")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateText(value, maxLength = 360) {
  const text = String(value || "").trim();
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

export function coreSummary(value, fallback = "暂无可用总结") {
  const text = cleanPreviewText(value);
  if (!text) return fallback;
  const sentence = text.match(/^.{12,90}?[。！？!?]/)?.[0] || text;
  return truncateText(sentence, 96);
}

function eventCandidate(entry) {
  const time = timestampValue(entry.timestamp);
  if (entry.type === "event_msg") {
    if (entry.payload?.type === "user_message") {
      return { kind: "user", time, text: entry.payload.message || "" };
    }
    if (entry.payload?.type === "agent_message") {
      return { kind: "assistant", time, text: entry.payload.message || "" };
    }
    if (entry.payload?.type === "task_complete") {
      return { kind: "complete", time, text: entry.payload.last_agent_message || "" };
    }
  }
  if (entry.type === "response_item" && entry.payload?.type === "message") {
    const text = contentText(entry.payload.content);
    if (entry.payload.role === "user") return { kind: "user-fallback", time, text };
    if (entry.payload.role === "assistant") return { kind: "assistant-fallback", time, text };
  }
  return null;
}

export function parsePreviewLines(lines, { title = "" } = {}) {
  const latest = new Map();
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index].trim();
    if (!line || (!line.includes('"event_msg"') && !line.includes('"response_item"'))) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const candidate = eventCandidate(entry);
    if (!candidate || !candidate.text) continue;
    if (!latest.has(candidate.kind)) latest.set(candidate.kind, candidate);
    if (latest.has("user") && latest.has("assistant") && latest.has("complete")) break;
  }

  const user = latest.get("user") || latest.get("user-fallback");
  const assistant = latest.get("assistant") || latest.get("assistant-fallback");
  const complete = latest.get("complete");
  const activityAtMs = Math.max(0, ...Array.from(latest.values()).map((candidate) => candidate.time || 0));
  const summarySource = complete && (!user || complete.time >= user.time)
    ? complete.text
    : assistant?.text || user?.text || title;

  return {
    summary: coreSummary(summarySource, title ? `围绕“${title}”的对话` : "暂无可用总结"),
    recentInput: truncateText(cleanPreviewText(user?.text, { user: true }), 520),
    recentOutput: truncateText(cleanPreviewText(assistant?.text || complete?.text), 520),
    activityAt: activityAtMs ? new Date(activityAtMs).toISOString() : null,
  };
}

export function conversationDedupeKey({ title = "", recentInput = "", recentOutput = "" } = {}) {
  const content = cleanPreviewText([title, recentInput, recentOutput].filter(Boolean).join(" "))
    .normalize("NFKC")
    .toLocaleLowerCase();
  if (!/(?:安装|\binstall\b|skills?@latest\s+add|\badd\b)/i.test(content)) return "";
  const skillName = content.match(/--skill(?:=|\s+)([a-z0-9][a-z0-9._-]{1,63})/i)?.[1]
    || content.match(/(?:skill|技能)(?:名称)?\s*[：:]\s*([a-z0-9][a-z0-9._-]{1,63})/i)?.[1]
    || content.match(/(?:\.agents\/)?skills\/([a-z0-9][a-z0-9._-]{1,63})\/skill\.md/i)?.[1];
  return skillName ? `install-skill:${skillName.toLocaleLowerCase()}` : "";
}

export function parseInterruptionLines(lines) {
  let outcome = null;
  let startedAtMs = 0;
  let interruptedAtMs = 0;
  let activityAtMs = 0;
  for (const line of lines) {
    if (!line?.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    const time = timestampValue(entry.timestamp);
    if (time) activityAtMs = Math.max(activityAtMs, time);
    if (entry.type !== "event_msg") continue;
    if (entry.payload?.type === "task_started") {
      outcome = "pending";
      startedAtMs = time;
      interruptedAtMs = 0;
    } else if (entry.payload?.type === "task_complete") {
      outcome = "complete";
      startedAtMs = 0;
      interruptedAtMs = 0;
    } else if (entry.payload?.type === "turn_aborted") {
      outcome = "interrupted";
      startedAtMs = 0;
      interruptedAtMs = time;
    }
  }
  if (outcome === "interrupted") {
    return { kind: "active", interruptedAtMs: interruptedAtMs || activityAtMs };
  }
  if (outcome === "pending") {
    return { kind: "passive", interruptedAtMs: activityAtMs || startedAtMs };
  }
  return null;
}

// A recent list, project, interruption scan and usage poll can run together.
// Share a bounded pair of scratch buffers. Only strings leave the reader.
const PREVIEW_EVENTS = new Set(["token_count", "user_message", "agent_message",
  "task_started", "task_complete", "turn_aborted", "error", "turn_failed", "task_failed"]);
const tailSlots = [{}, {}];
const waitingReaders = [];
async function tailLines(filePath, maxBytes = DEFAULT_MAX_TAIL_BYTES, fileStat = null, purpose = "preview") {
  const slot = tailSlots.pop() || await new Promise(resolve => waitingReaders.push(resolve));
  clearTimeout(slot.idle);
  let handle;
  try {
    fileStat ||= await stat(filePath);
    const length = Math.min(fileStat.size, maxBytes);
    const start = fileStat.size - length;
    handle = await open(filePath, "r");
    if (!slot.buffer || slot.buffer.length < length) {
      slot.buffer = Buffer.allocUnsafe(Math.max(length, Math.min(maxBytes, DEFAULT_MAX_TAIL_BYTES)));
    }
    const buffer = slot.buffer;
    let end = 0;
    while (end < length) {
      const { bytesRead } = await handle.read(buffer, end, length - end, start + end);
      if (!bytesRead) break;
      end += bytesRead;
    }
    const bytes = buffer.subarray(0, end);
    const lines = [];
    let cursor = start ? bytes.indexOf(10) + 1 : 0;
    if (start && !cursor) return { lines, fileStat };
    while (cursor < end) {
      const next = bytes.indexOf(10, cursor);
      const lineEnd = next === -1 ? end : next;
      // Skip large native tool output and media rows before UTF-8 decoding.
      // Unrecognised layouts go through the normal parser for compatibility.
      if (lineEnd - cursor > 2048) {
        const prefix = bytes.toString("utf8", cursor, cursor + 512);
        const match = /^\{"timestamp":"([0-9TZ:.+-]+)",(?:"ordinal":\d+,)?"type":"(\w+)","payload":\{(?:"type":"(\w+)")?/.exec(prefix);
        if (match) {
          const [, time, type, kind] = match;
          const event = type === "event_msg";
          // A partial last row must never count as activity. Unknown payload
          // layouts fall back to the parser, including historic message types.
          if (purpose === "interrupt") {
            if (next !== -1 && (!event || (kind && !["task_started","task_complete","turn_aborted"].includes(kind)))) {
              lines.push(JSON.stringify({ timestamp: time }));
              cursor = lineEnd + 1;
              continue;
            }
          } else if ((event && kind && !PREVIEW_EVENTS.has(kind))
            || (type === "response_item" && kind && kind !== "message")
            || (!event && type !== "response_item")) {
            cursor = lineEnd + 1;
            continue;
          }
        }
      }
      if (lineEnd > cursor) lines.push(bytes.toString("utf8", cursor, lineEnd));
      cursor = lineEnd + 1;
    }
    return { lines, fileStat };
  } finally {
    await handle?.close().catch(() => {});
    if (slot.buffer?.length > DEFAULT_MAX_TAIL_BYTES) slot.buffer = null;
    if (waitingReaders.length) waitingReaders.shift()(slot);
    else {
      tailSlots.push(slot);
      slot.idle = setTimeout(() => { slot.buffer = null; }, 15000);
      slot.idle.unref?.();
    }
  }
}

async function walkSessionFiles(root, result, compressed) {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  await Promise.all(entries.map(async (entry) => {
    const entryPath = path.join(root, entry.name);
    if (entry.isDirectory()) return walkSessionFiles(entryPath, result, compressed);
    if (!entry.isFile() || !/\.jsonl(?:\.zst)?$/.test(entry.name)) return;
    const threadId = entry.name.match(THREAD_ID_PATTERN)?.[1]?.toLowerCase();
    if (threadId) (entry.name.endsWith(".zst") ? compressed : result).set(threadId, entryPath);
  }));
}

export class PreviewRepository {
  constructor({
    codexHome = path.join(os.homedir(), ".codex"),
    profileStore = profileStoreForEnvironment(process.env),
    maxTailBytes = DEFAULT_MAX_TAIL_BYTES,
    maxHistoryEntries = 8,
    maxHistorySourceBytes = 64 * 1024 * 1024,
  } = {}) {
    this.codexHome = codexHome;
    this.profileStore = profileStore && sameProfilePath(codexHome, profileStore.paths.defaultCodexHome) ? profileStore : null;
    this.profileFiles = new Map();
    this.sessionsRoot = path.join(codexHome, "sessions");
    this.sessionIndexPath = path.join(codexHome, "session_index.jsonl");
    this.globalStatePath = path.join(codexHome, ".codex-global-state.json");
    this.maxTailBytes = maxTailBytes;
    this.maxHistoryEntries = Math.max(1, maxHistoryEntries);
    this.maxHistorySourceBytes = Math.max(1, maxHistorySourceBytes);
    this.filesById = new Map();
    this.compressedFiles = new Map();
    this.compressedTurns = new Map();
    this.idsByTitle = new Map();
    this.metadataById = new Map();
    this.cache = new Map();
    this.sessionWorkspaceById = new Map();
    this.searchCatalogCache = null;
    this.recentCatalogCache = null;
    this.interruptionCache = new Map();
    this.conversationHistoryCache = new Map();
    this.indexed = false;
    this.indexRefresh = null;
    this.lastIndexRefreshAt = -Infinity;
  }

  refreshIndex() {
    if (!this.indexRefresh) {
      this.indexRefresh = this.rebuildIndex().finally(() => { this.indexRefresh = null; });
    }
    return this.indexRefresh;
  }

  async rebuildIndex() {
    const files = new Map();
    const compressed = new Map();
    await walkSessionFiles(this.sessionsRoot, files, compressed);

    const idsByTitle = new Map();
    const metadataById = new Map();
    try {
      const content = await readFile(this.sessionIndexPath, "utf8");
      for (const line of content.split("\n")) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          const id = String(row.id || "").toLowerCase();
          const title = String(row.thread_name || "").trim();
          if (!THREAD_ID_PATTERN.test(id) || !title) continue;
          const existing = idsByTitle.get(title);
          const updatedAt = timestampValue(row.updated_at);
          if (!existing || updatedAt >= existing.updatedAt) {
            idsByTitle.set(title, { id, updatedAt });
          }
          const existingMetadata = metadataById.get(id);
          if (!existingMetadata || updatedAt >= existingMetadata.updatedAtMs) {
            metadataById.set(id, {
              title,
              updatedAtMs: updatedAt,
              updatedAt: updatedAt ? new Date(updatedAt).toISOString() : null,
            });
          }
        } catch {}
      }
    } catch {}
    for (const map of [this.cache, this.sessionWorkspaceById, this.interruptionCache, this.conversationHistoryCache]) {
      for (const id of map.keys()) {
        if (!files.has(id) || this.filesById.get(id) !== files.get(id)) map.delete(id);
      }
    }
    this.filesById = files;
    this.compressedFiles = compressed;
    this.idsByTitle = idsByTitle;
    this.metadataById = metadataById;
    this.indexed = true;
    this.lastIndexRefreshAt = Date.now();
  }

  async ensureIndex() {
    if (!this.indexed) await this.refreshIndex();
  }

  resolveThreadId(rawId, title = "") {
    const normalized = String(rawId || "").replace(/^(?:local|cloud):/i, "").toLowerCase();
    if (THREAD_ID_PATTERN.test(normalized) && (this.filesById.has(normalized) || this.profileFiles.has(normalized) || this.metadataById.has(normalized) || this.compressedTurns.has(normalized))) return normalized;
    return this.idsByTitle.get(String(title || "").trim())?.id || null;
  }

  refreshEfficiencyIndex() {
    return this.indexRefresh ?? this.refreshIndex();
  }

  async refreshIndexOnPreviewMiss() {
    // An absent remote/deleted row may remain in the native view. Do not
    // walk the entire local archive once for each missing card in a batch.
    if (this.indexRefresh || Date.now() - this.lastIndexRefreshAt >= 2000) {
      await this.refreshIndex();
    }
  }

  async resolveExactEfficiencyRecord(rawId, { refreshOnMiss = true } = {}) {
    const threadId = typeof rawId === "string" ? rawId.match(EXACT_LOCAL_THREAD_ID_PATTERN)?.[1]?.toLowerCase() : null;
    if (!threadId) return null;
    await this.ensureIndex();
    const current = async () => {
      const metadata = this.metadataById.get(threadId);
      const filePath = this.filesById.get(threadId);
      if (!metadata || !filePath) return null;
      try { if (!(await stat(filePath)).isFile()) return null; } catch { return null; }
      return { threadId, metadata, filePath };
    };
    let record = await current();
    if (record) return { ...record, refreshed: false };
    if (!refreshOnMiss) return null;
    await this.refreshEfficiencyIndex();
    this.sessionWorkspaceById.delete(threadId);
    record = await current();
    return record ? { ...record, refreshed: true } : null;
  }

  /** Exact local identity only: never bind efficiency settings to a same-title thread. */
  async resolveEfficiencyThread(rawId, { refreshOnMiss = true } = {}) {
    const record = await this.resolveExactEfficiencyRecord(rawId, { refreshOnMiss });
    if (!record) return null;
    let projectPath = await this.sessionWorkspace(record.threadId);
    if (!projectPath && !record.refreshed && refreshOnMiss) {
      await this.refreshEfficiencyIndex();
      this.sessionWorkspaceById.delete(record.threadId);
      if (!this.metadataById.has(record.threadId) || !this.filesById.has(record.threadId)) return null;
      projectPath = await this.sessionWorkspace(record.threadId);
    }
    return { threadId: record.threadId, projectPath: projectPath || null, title: this.metadataById.get(record.threadId)?.title || record.metadata.title };
  }

  async isConversationIdle(rawId, { after = 0, refreshOnMiss = true } = {}) {
    const record = await this.resolveExactEfficiencyRecord(rawId, { refreshOnMiss });
    if (!record) return false;
    // Unknown/truncated state is not idle. Never rename under an active tool.
    const { lines } = await tailLines(record.filePath, 128 * 1024);
    let idle = false;
    for (const line of lines) {
      let entry; try { entry = JSON.parse(line); } catch { continue; }
      if (entry.type !== "event_msg") continue;
      if (entry.payload?.type === "task_started") idle = false;
      else if (["task_complete", "turn_aborted"].includes(entry.payload?.type)) idle = !after || timestampValue(entry.timestamp) >= after;
    }
    return idle;
  }

  /** Token counts belong to this local session only; account-rate fallbacks are not used. */
  async readTokenUsage(rawId) {
    const record = await this.resolveExactEfficiencyRecord(rawId);
    if (!record) return null;
    try {
      // Empty title deliberately prevents readPreview's legacy title fallback.
      const preview = await this.readPreview(record.threadId);
      if (preview?.threadId !== record.threadId) return null;
      return this.cache.get(record.threadId)?.tokenUsage || null;
    } catch { return null; }
  }

  async readContextSourceRevision(rawId) {
    const record = await this.resolveExactEfficiencyRecord(rawId);
    if (!record) return null;
    const info = await stat(record.filePath);
    return createHash("sha256").update(`${record.threadId}:${info.size}:${info.mtimeMs}`).digest("hex");
  }

  // Draft generation is opt-in/on panel entry, not a full-history scan on each
  // snapshot. Read only a bounded recent tail; the general history cache is
  // size-keyed and cannot prove freshness after an equal-length file rewrite.
  async readContextHistory(rawId) {
    const record = await this.resolveExactEfficiencyRecord(rawId);
    if (!record) return null;
    const sourceRevision = await this.readContextSourceRevision(record.threadId);
    const { lines } = await tailLines(record.filePath, Math.min(this.maxTailBytes, 2 * 1024 * 1024));
    const messages = [];
    for (let index = lines.length - 1; index >= 0 && messages.length < 40; index -= 1) {
      try { const message = parseConversationMessageEntry(JSON.parse(lines[index])); if (message) messages.unshift(message); } catch {}
    }
    return { threadId: record.threadId, title: record.metadata.title, sourceRevision,
      messages: messages.map((entry) => ({ ...entry, text: entry.text.slice(0, 6000),
        contentHash: createHash("sha256").update(entry.text.trim()).digest("hex") })),
      limited: true };
  }

  // Only a shared catalog row can grant read access to a registered secondary
  // rollout. Do not add those files to the primary file-action index.
  readableFile(threadId) {
    const file = this.profileFiles.get(threadId) ?? this.filesById.get(threadId);
    return file?.endsWith(".zst") ? undefined : file;
  }

  async indexProfileFiles(threads, profiles) {
    const files = new Map();
    if (profiles.length) {
      const candidates = threads.filter(t => !t.excluded && t.rolloutPath && EXACT_LOCAL_THREAD_ID_PATTERN.test(t.threadId));
      await mapWithConcurrency(candidates, CATALOG_METADATA_CONCURRENCY, async thread => {
        const found = await registeredRollout(profiles, thread.rolloutPath, thread.threadId).catch(() => null);
        if (found) files.set(thread.threadId, found.file);
      });
    }
    for (const [id, old] of this.profileFiles) {
      if (files.get(id) === old) continue;
      this.cache.delete(id);
      this.conversationHistoryCache.delete(id);
      this.interruptionCache.delete(id);
      this.sessionWorkspaceById.delete(id);
      if (this.projectedHistory?.value?.threadId === id) this.projectedHistory = null;
    }
    this.profileFiles = files;
  }

  async readPreview(rawId, title = "") {
    await this.ensureIndex();
    let threadId = this.resolveThreadId(rawId, title);
    if (!threadId) {
      await this.refreshIndexOnPreviewMiss();
      threadId = this.resolveThreadId(rawId, title);
    }
    const metadata = this.metadataById.get(threadId);
    const unavailable = () => {
      return {
        threadId,
        summary: title ? `围绕“${title}”的对话` : "暂无可用总结",
        recentInput: "",
        recentOutput: "",
        updatedAt: metadata?.updatedAt || null,
        tags: extractPreviewTags({ title }),
      };
    };
    const filePath = this.readableFile(threadId);
    if (!filePath) {
      const turn = this.compressedTurns.get(threadId);
      if (!turn || !(this.compressedFiles.has(threadId) || this.profileFiles.has(threadId))) return unavailable();
      const cacheKey = JSON.stringify(["projection", turn, title]);
      if (this.cache.get(threadId)?.cacheKey === cacheKey) return this.cache.get(threadId).preview;
      const entries = await readProjectedMessages(this.codexHome, threadId, turn);
      const messages = entries.map(parseConversationMessageEntry).filter(Boolean);
      if (!messages.length) return unavailable();
      const input = messages.find(m => m.role === "user")?.text || "";
      const output = messages.find(m => m.role === "assistant")?.text || "";
      const state = ({completed:"completed", failed:"error", interrupted:"idle"})[turn.status] || "idle";
      const preview = {threadId, summary: coreSummary(output || input, title),
        recentInput: truncateText(cleanPreviewText(input, {user:true}), 520),
        recentOutput: truncateText(cleanPreviewText(output), 520),
        updatedAt: metadata?.updatedAt || messages.at(-1).timestamp,
        execution: {state, turnId: turn.turn_id, revision: turn.turn_id + ":" + turn.status}};
      preview.tags = extractPreviewTags({ title, ...preview });
      this.cache.set(threadId, {cacheKey, preview});
      return preview;
    }
    try {
      const currentStat = await stat(filePath);
      const indexedUpdatedAt = metadata?.updatedAt || new Date(currentStat.mtimeMs).toISOString();
      const cacheKey = `${currentStat.size}:${currentStat.mtimeMs}:${indexedUpdatedAt}`;
      const cached = this.cache.get(threadId);
      if (cached?.cacheKey === cacheKey && cached.preview) return cached.preview;

      const { lines } = await tailLines(filePath, this.maxTailBytes, currentStat);
      const parsed = parsePreviewLines(lines, { title });
      const updatedAtMs = Math.max(timestampValue(indexedUpdatedAt), timestampValue(parsed.activityAt));
      const preview = {
        threadId,
        ...parsed,
        execution: parseThreadExecutionLines(lines),
        updatedAt: updatedAtMs ? new Date(updatedAtMs).toISOString() : null,
      };
      delete preview.activityAt;
      if (!preview.recentInput && cached?.preview?.recentInput) {
        preview.recentInput = cached.preview.recentInput;
      }
      preview.tags = extractPreviewTags({ title, ...preview });
      this.cache.set(threadId, { cacheKey, preview, usage: parseRateLimitLines(lines), tokenUsage: parseTokenUsageLines(lines) });
      return preview;
    } catch (error) {
      // The native archive action can move a rollout between catalog refresh
      // and file read. One vanished row must not reject the whole snapshot.
      if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) throw error;
      this.cache.delete(threadId);
      return unavailable();
    }
  }

  async readConversationHistory(rawId, title = "") {
    await this.ensureIndex();
    let threadId = this.resolveThreadId(rawId, title);
    if (!threadId) {
      await this.refreshIndex();
      threadId = this.resolveThreadId(rawId, title);
    }
    if (!threadId) return null;
    const filePath = this.readableFile(threadId);
    if (!filePath) {
      const turn = this.compressedTurns.get(threadId);
      if (!turn || !(this.compressedFiles.has(threadId) || this.profileFiles.has(threadId))) return null;
      const key = JSON.stringify([threadId, title, turn]);
      if (this.projectedHistory?.key === key) return this.projectedHistory.value;
      const entries = await readProjectedMessages(this.codexHome, threadId, turn, {full: true});
      const messages = entries.map(parseConversationMessageEntry).filter(Boolean);
      if (!messages.length) return null;
      const userCount = messages.filter(m => m.role === "user").length;
      const value = {threadId, title: title || this.metadataById.get(threadId)?.title || "未命名对话",
        updatedAt: messages.at(-1).timestamp, sourceSize: null, totalCount: messages.length,
        userCount, assistantCount: messages.length - userCount, messages};
      this.projectedHistory = {key, value};
      return value;
    }
    this.projectedHistory = null;

    try {
      return await this.readIndexedHistory(threadId, filePath, title);
    } catch (error) {
      // Native archive and compression can both move a file between stat and
      // opening the stream. Never surface an old conversation in its place.
      if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) throw error;
      this.cache.delete(threadId);
      this.conversationHistoryCache.delete(threadId);
      this.recentCatalogCache = null;
      return null;
    }
  }

  async readIndexedHistory(threadId, filePath, title) {
    const fileStat = await stat(filePath);
    let cached = this.conversationHistoryCache.get(threadId);
    if (!cached || fileStat.size < cached.size || fileStat.ino !== cached.ino
      || (fileStat.size === cached.size && fileStat.mtimeMs !== cached.mtimeMs)) {
      cached = { size: 0, remainder: null, messages: [], messageIds: new Set() };
    }
    if (fileStat.size > cached.size) {
      const messages = cached.messages.slice();
      const messageIds = new Set(cached.messageIds);
      const remainder = await readConversationAppend(filePath, {
        start: cached.size, end: fileStat.size,
        remainder: cached.remainder,
        onEntry: (entry) => {
          const message = parseConversationMessageEntry(entry);
          if (!message) return;
          const fallbackId = `${message.timestamp || ""}:${message.role}:${messages.length}:${message.text.length}`;
          const messageId = message.id || fallbackId;
          if (messageIds.has(messageId)) return;
          messageIds.add(messageId);
          messages.push({ ...message, id: messageId });
        },
      });
      cached = { size: fileStat.size, ino: fileStat.ino, mtimeMs: fileStat.mtimeMs, remainder, messages, messageIds };
    }

    // LRU eviction affects only the cache, never stored messages or completeness.
    // Retain the currently requested history even if it alone exceeds the soft
    // source-byte budget, avoiding a repeated full parse of a very long thread.
    this.conversationHistoryCache.delete(threadId);
    this.conversationHistoryCache.set(threadId, cached);
    let cachedSourceBytes = [...this.conversationHistoryCache.values()].reduce((sum, entry) => sum + entry.size, 0);
    while (this.conversationHistoryCache.size > 1 && (this.conversationHistoryCache.size > this.maxHistoryEntries
      || cachedSourceBytes > this.maxHistorySourceBytes)) {
      const oldestId = this.conversationHistoryCache.keys().next().value;
      cachedSourceBytes -= this.conversationHistoryCache.get(oldestId).size;
      this.conversationHistoryCache.delete(oldestId);
    }

    const metadata = this.metadataById.get(threadId);
    const messages = cached.messages;
    const userCount = cached.userCount ??= messages.reduce((count, message) => count + (message.role === "user" ? 1 : 0), 0);
    return {
      threadId,
      title: String(title || metadata?.title || "").trim() || "未命名对话",
      updatedAt: messages.at(-1)?.timestamp || metadata?.updatedAt || new Date(fileStat.mtimeMs).toISOString(),
      sourceSize: fileStat.size,
      totalCount: messages.length,
      userCount,
      assistantCount: messages.length - userCount,
      messages,
    };
  }

  async readMany(requests) {
    const unique = requests.slice(0, 200);
    return mapWithConcurrency(unique, CATALOG_METADATA_CONCURRENCY, async (request) => ({
      key: String(request.key || ""),
      ...(await this.readPreview(request.id, request.title)),
    }));
  }

  async readSearchCatalog() {
    return (await this.readRecentCatalog()).filter((item) => item.projectId && item.projectName);
  }

  async readRemoteProjectCatalog() {
    try {
      const info = await stat(this.globalStatePath);
      if (info.size > 8 * 1024 * 1024) return [];
      const key = `${info.size}:${info.mtimeMs}`;
      if (this.remoteProjectCatalogCache?.key === key) return this.remoteProjectCatalogCache.items;
      const state = JSON.parse(await readFile(this.globalStatePath, "utf8"));
      const items = (Array.isArray(state["remote-projects"]) ? state["remote-projects"] : []).slice(0, 256)
        .filter(item => item && typeof item.id === "string" && typeof item.hostId === "string"
          && item.hostId !== "local" && typeof item.label === "string" && item.label.trim()
          && typeof item.remotePath === "string" && !/[\u0000-\u001f]/u.test(item.remotePath))
        .map(item => ({ id: `remote:${item.hostId}:${item.id}`, nativeProjectId: item.id, hostId: item.hostId,
          label: item.label.trim(), remotePath: item.remotePath, remote: true }));
      this.remoteProjectCatalogCache = { key, items };
      return items;
    } catch { return []; }
  }

  async sessionWorkspace(threadId) {
    if (this.sessionWorkspaceById.has(threadId)) return this.sessionWorkspaceById.get(threadId);
    const workspacePath = await readSessionWorkspace(this.filesById.get(threadId), threadId);
    // An index entry can arrive before its rollout header has been written.
    if (workspacePath) this.sessionWorkspaceById.set(threadId, workspacePath);
    return workspacePath;
  }

  async readLocalProjectCatalog() {
    try {
      if ((await stat(this.globalStatePath)).size > 8 * 1024 * 1024) return [];
      const state = JSON.parse(await readFile(this.globalStatePath, "utf8"));
      return Object.entries(state["local-projects"] || {}).slice(0,256).filter(([,p]) => p && typeof p === "object").map(([id, project]) => ({
        id, label: String(project.name || ""), rootPaths: (Array.isArray(project.rootPaths) ? project.rootPaths : []).filter(root => typeof root === "string"),
      })).filter(project => project.id && project.label);
    } catch { return []; }
  }

  async readRecentCatalog({ includeExcluded = false } = {}) {
    const liveThreads = await readSessionCatalog(this.codexHome);
    const registry = this.profileStore && liveThreads ? await this.profileStore.read().catch(() => null) : null;
    const profiles = registry?.profiles.filter(p => p.id !== "default") || [];
    const liveIds = new Set(liveThreads?.map(thread => thread.threadId));
    const excludedAgents = new Set((liveThreads || []).filter(thread => thread.isSubagent).map(thread => thread.threadId));
    let indexStat = null;
    let stateStat = null;
    try {
      indexStat = await stat(this.sessionIndexPath);
    } catch {
      if (!liveThreads) {
        if (this.profileFiles.size) await this.indexProfileFiles([], []);
        this.recentCatalogCache = null;
        return [];
      }
    }
    try { stateStat = await stat(this.globalStatePath); } catch {}
    // Remember a fixed-size digest rather than retaining a second copy of
    // every title and fallback prompt for the lifetime of the cache.
    const catalogHash = createHash("sha256").update(JSON.stringify(liveThreads))
      .update(JSON.stringify(profiles.map(p => p.id))).digest("hex");
    const cacheKey = `${indexStat?.size || 0}:${indexStat?.mtimeMs || 0}:${stateStat?.size || 0}:${stateStat?.mtimeMs || 0}:${catalogHash}`;
    const cached = this.recentCatalogCache;
    const matched = cached?.cacheKey === cacheKey;
    const retryWorkspace = matched && cached.pendingWorkspace &&
      (cached.files !== this.filesById || Date.now() - cached.checkedAt >= 2000);
    const cacheMatches = matched && !retryWorkspace;
    let items = cacheMatches ? this.recentCatalogCache.items : null;

    if (!this.indexed || !matched || (retryWorkspace && cached.files === this.filesById)) await this.refreshIndex();

    if (!items) {
      await this.indexProfileFiles(liveThreads || [], profiles);
      let indexContent;
      let state = {};
      try {
        indexContent = await readFile(this.sessionIndexPath, "utf8");
      } catch {
        indexContent = "";
      }
      try { state = JSON.parse(await readFile(this.globalStatePath, "utf8")); } catch {}

      const projects = state?.["local-projects"] || {};
      const assignments = state?.["thread-project-assignments"] || {};
      const projectForWorkspace = workspaceProjectIndex(projects);
      const checkedAt = Date.now();
      let pendingWorkspace = false;
      const newestById = new Map();
      for (const line of indexContent.split("\n")) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          const threadId = String(row.id || "").toLowerCase();
          const title = String(row.thread_name || "").trim();
          const updatedAtMs = timestampValue(row.updated_at);
          if (!THREAD_ID_PATTERN.test(threadId) || !title) continue;
          const current = newestById.get(threadId);
          if (!current || updatedAtMs >= current.updatedAtMs) {
            newestById.set(threadId, { threadId, title, updatedAtMs });
          }
        } catch {}
      }

      const compressedIds = [];
      for (const thread of liveThreads || []) {
        if (!THREAD_ID_PATTERN.test(thread.threadId)) continue;
        if (thread.excluded) { newestById.delete(thread.threadId); continue; }
        const indexed = newestById.get(thread.threadId);
        const title = thread.title || indexed?.title || truncateText(cleanPreviewText(thread.fallbackTitle, { user: true }), 100) || "未命名对话";
        newestById.set(thread.threadId, { ...thread, title, live: true });
        this.metadataById.set(thread.threadId, { title, updatedAtMs: thread.updatedAtMs,
          updatedAt: thread.updatedAtMs ? new Date(thread.updatedAtMs).toISOString() : null });
        const rolloutPath = path.resolve(thread.rolloutPath || ".");
        const stored = this.profileFiles.get(thread.threadId) ?? this.compressedFiles.get(thread.threadId);
        if (stored?.endsWith(".zst") && !this.readableFile(thread.threadId) && sameRollout(stored, rolloutPath)) {
          compressedIds.push(thread.threadId);
          continue;
        }
      }

      this.compressedTurns = await readCompressedTurns(this.codexHome, compressedIds);
      items = await mapWithConcurrency(Array.from(newestById.values()), CATALOG_METADATA_CONCURRENCY, async (thread) => {
        let cwd = thread.cwd || (thread.live ? undefined : await this.sessionWorkspace(thread.threadId));
        if (!thread.live && await isGeneratedNpcSession(this.codexHome, {
          threadId: thread.threadId, cwd, rolloutPath: this.filesById.get(thread.threadId),
        })) return { threadId: thread.threadId, isSubagent: true };
        const assignment = assignments[thread.threadId];
        let projectId = String(assignment?.projectId || thread.projectId || "");
        let projectName = String(projects[projectId]?.name || "").trim();
        if (!projectId || !projectName) {
          cwd ??= await this.sessionWorkspace(thread.threadId);
          if (!cwd && thread.updatedAtMs >= checkedAt - 60_000) pendingWorkspace = true;
          const inferred = projectForWorkspace(cwd);
          if (inferred) {
            projectId = inferred.projectId;
            projectName = String(inferred.project?.name || "").trim();
          }
        }
        const rootPaths = projects[projectId]?.rootPaths;
        const projectRootPath = Array.isArray(rootPaths) && rootPaths.length === 1
          ? String(rootPaths[0] || "").trim() : "";
        return {
          threadId: thread.threadId,
          title: thread.title,
          updatedAt: thread.updatedAtMs ? new Date(thread.updatedAtMs).toISOString() : null,
          projectId,
          projectName,
          ...(projectId && projectName && projectRootPath ? { projectRootPath } : {}),
        };
      });
      this.recentCatalogCache = { cacheKey, items, files: this.filesById, checkedAt, pendingWorkspace };
    }

    for (const item of items) if (item.isSubagent) excludedAgents.add(item.threadId);
    const activeItems = await mapWithConcurrency(items.filter(item => !item.isSubagent), CATALOG_METADATA_CONCURRENCY, async (item) => {
      // Native recency already tracks new requests. File mtime is only a
      // candidate selector for legacy sessions; touching files is not activity.
      if (liveIds.has(item.threadId)) return item;
      const filePath = this.filesById.get(item.threadId);
      if (!filePath) return item;
      try {
        const fileStat = await stat(filePath);
        const updatedAtMs = Math.max(timestampValue(item.updatedAt), fileStat.mtimeMs);
        return { ...item, updatedAt: new Date(updatedAtMs).toISOString() };
      } catch {
        return item;
      }
    });
    activeItems.sort((left, right) => timestampValue(right.updatedAt) - timestampValue(left.updatedAt));
    const refined = await mapWithConcurrency(activeItems.slice(0, RECENT_ACTIVITY_REFINE_LIMIT), CATALOG_METADATA_CONCURRENCY, async (item) => {
      try {
        const preview = await this.readPreview(`local:${item.threadId}`, item.title);
        const isLive = liveIds.has(item.threadId);
        const updatedAt = isLive
          ? new Date(Math.max(timestampValue(preview?.updatedAt), timestampValue(item.updatedAt))).toISOString()
          : preview?.updatedAt || item.updatedAt;
        const dedupeKey = conversationDedupeKey({ title: item.title, ...preview });
        return dedupeKey ? { ...item, updatedAt, dedupeKey } : { ...item, updatedAt };
      } catch {
        return item;
      }
    });
    const refinedById = new Map(refined.map((item) => [item.threadId, item]));
    const recentItems = activeItems
      .map((item) => refinedById.get(item.threadId) || item)
      .sort((left, right) => timestampValue(right.updatedAt) - timestampValue(left.updatedAt));
    return includeExcluded
      ? [...recentItems, ...Array.from(excludedAgents, threadId => ({ threadId, isSubagent: true }))]
      : recentItems;
  }

  async readInterruptedCatalog({
    nowMs = Date.now(),
    passiveIdleMs = PASSIVE_INTERRUPTION_IDLE_MS,
    activeThreadIds = [],
    recentCatalog = null,
  } = {}) {
    const active = new Set(activeThreadIds.map((value) => String(value || "").replace(/^(?:local|cloud):/i, "").toLowerCase()));
    const recent = recentCatalog || await this.readRecentCatalog();
    const interrupted = await mapWithConcurrency(recent, CATALOG_METADATA_CONCURRENCY, async (item) => {
      if (active.has(item.threadId)) return null;
      const filePath = this.readableFile(item.threadId);
      const turn = this.compressedTurns.get(item.threadId);
      if (!filePath && turn?.status === "interrupted") {
        return { ...item, interruptionKind: "active", interruptionLabel: "主动中断",
          updatedAt: turn.completed_at ? new Date(turn.completed_at * 1000).toISOString() : item.updatedAt };
      }
      if (!filePath) return null;
      try {
        const fileStat = await stat(filePath);
        const cacheKey = `${fileStat.size}:${fileStat.mtimeMs}`;
        let cached = this.interruptionCache.get(item.threadId);
        if (cached?.cacheKey !== cacheKey) {
          const { lines } = await tailLines(filePath, Math.min(this.maxTailBytes, INTERRUPTION_TAIL_BYTES), fileStat, "interrupt");
          cached = { cacheKey, state: parseInterruptionLines(lines) };
          this.interruptionCache.set(item.threadId, cached);
        }
        const state = cached.state;
        if (!state) return null;
        if (state.kind === "passive" && nowMs - state.interruptedAtMs < passiveIdleMs) return null;
        return {
          ...item,
          updatedAt: state.interruptedAtMs ? new Date(state.interruptedAtMs).toISOString() : item.updatedAt,
          interruptionKind: state.kind,
          interruptionLabel: state.kind === "active" ? "主动中断" : "被动中断",
        };
      } catch {
        return null;
      }
    });
    return interrupted
      .filter(Boolean)
      .sort((left, right) => timestampValue(right.updatedAt) - timestampValue(left.updatedAt));
  }

  async readPinnedThreadIds() {
    try {
      const state = JSON.parse(await readFile(this.globalStatePath, "utf8"));
      return [...new Set((Array.isArray(state?.["pinned-thread-ids"])
        ? state["pinned-thread-ids"]
        : [])
        .map((value) => String(value || "").replace(/^(?:local|cloud):/i, "").toLowerCase())
        .filter((value) => THREAD_ID_PATTERN.test(value)))];
    } catch {
      return [];
    }
  }

  async readUsage() {
    await this.ensureIndex();
    const candidates = Array.from(this.metadataById.entries())
      .filter(([threadId]) => this.filesById.has(threadId))
      .sort((left, right) => right[1].updatedAtMs - left[1].updatedAtMs);
    for (const [threadId] of candidates.slice(0, 12)) {
      const cached = this.cache.get(threadId);
      if (cached?.usage) return cached.usage;
      try {
        const { lines } = await tailLines(this.filesById.get(threadId), this.maxTailBytes);
        const usage = parseRateLimitLines(lines);
        if (usage) return usage;
      } catch {}
    }
    return null;
  }
}

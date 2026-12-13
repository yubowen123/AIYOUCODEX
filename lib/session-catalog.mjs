import { access, open, stat } from "node:fs/promises";
import path from "node:path";

const provenanceCache = new Map();
const npcWorkspace = cwd => /(?:^|[\\/])\.private-world[\\/](?:sqlite|postgres)[\\/]npc-workspaces[\\/][^\\/]+(?:[\\/]|$)/u.test(String(cwd || ""));

function agentSource(source) {
  if (typeof source === "string") {
    if (/^sub_?agent$/i.test(source)) return true;
    if (!source.trimStart().startsWith("{")) return false;
    try { source = JSON.parse(source); } catch { return false; }
  }
  return !!source && typeof source === "object" && Object.keys(source).some(key => /^sub_?agent$/i.test(key));
}

// Only the generator's metadata establishes provenance; prompt/title similarity
// must never hide a user chat. Read the bounded header, never the conversation.
export async function isGeneratedNpcSession(codexHome, thread) {
  if (!npcWorkspace(thread.cwd) || thread.forkedFromId) return false;
  if (thread.originator) return thread.originator === "interactive_agent_studio";
  const filePath = path.resolve(thread.rolloutPath || ".");
  if (!filePath.startsWith(`${path.resolve(codexHome, "sessions")}${path.sep}`) || !filePath.endsWith(".jsonl")) return false;
  let handle;
  try {
    const info = await stat(filePath);
    const key = `${filePath}:${info.size}:${info.mtimeMs}`;
    let metadata = provenanceCache.get(key);
    if (!metadata) {
      handle = await open(filePath, "r");
      const buffer = Buffer.alloc(128 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const first = JSON.parse(buffer.subarray(0, bytesRead).toString("utf8").split("\n", 1)[0]);
      metadata = first?.type === "session_meta" ? first.payload || {} : {};
      // Cache metadata fields only, not prompts or session contents.
      metadata = { id: metadata.id, cwd: metadata.cwd, originator: metadata.originator, forkedFromId: metadata.forked_from_id || metadata.forkedFromId };
      if (provenanceCache.size >= 1024) provenanceCache.delete(provenanceCache.keys().next().value);
      provenanceCache.set(key, metadata);
    }
    return String(metadata.id || "").toLowerCase() === thread.threadId
      && metadata.originator === "interactive_agent_studio" && npcWorkspace(metadata.cwd) && !metadata.forkedFromId;
  } catch { return false; }
  finally { await handle?.close().catch(() => {}); }
}

// Read metadata only, including the live WAL. Never repair/write the host DB.
// Older Codex/Node installations continue using the JSONL index fallback.
export async function readSessionCatalog(codexHome) {
  const dbPath = path.join(codexHome, "state_5.sqlite");
  let db;
  let rows;
  try {
    await access(dbPath);
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(dbPath, { readOnly: true, timeout: 250 });
    const columns = new Set(db.prepare("PRAGMA table_info(threads)").all().map(row => row.name));
    if (!["id", "title", "updated_at"].every(name => columns.has(name))) return null;
    const fields = ["id", "title", "updated_at", "name", "updated_at_ms", "recency_at", "recency_at_ms",
      "cwd", "rollout_path", "archived", "source", "thread_source", "originator", "forked_from_id", "project_id"].filter(name => columns.has(name));
    rows = db.prepare(`SELECT ${fields.join(",")} FROM threads`).all().map(row => {
      const isSubagent = agentSource(row.source) || agentSource(row.thread_source);
      return {
        threadId: String(row.id || "").toLowerCase(),
        title: String(row.name || "").trim(), fallbackTitle: String(row.title || "").trim(),
        updatedAtMs: Number(row.recency_at_ms) || Number(row.recency_at) * 1000
          || Number(row.updated_at_ms) || Number(row.updated_at) * 1000 || 0,
        cwd: row.cwd || "", rolloutPath: row.rollout_path || "", projectId: row.project_id || "",
        originator: row.originator || "", forkedFromId: row.forked_from_id || "",
        isSubagent, excluded: Boolean(row.archived) || isSubagent,
      };
    });
  } catch {
    return null;
  } finally { db?.close(); }
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(16, rows.length) }, async () => {
    while (cursor < rows.length) {
      const row = rows[cursor++];
      if (!row.isSubagent && await isGeneratedNpcSession(codexHome, row)) row.excluded = row.isSubagent = true;
    }
  }));
  return rows;
}

// Newer desktop builds compress closed rollouts. The native projection is
// read-only, never a source of permission for edits, renames or folder hooks.
export async function readCompressedTurns(home, ids) {
  const turns = new Map();
  if (!ids.length) return turns;
  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(path.join(home, "thread_history_1.sqlite"), { readOnly: true, timeout: 75 });
    const last = db.prepare(`SELECT turn_id, status, started_at, completed_at, first_user_item_id, final_agent_item_id
      FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1`);
    for (const id of ids) {
      const turn = last.get(id);
      if (turn) turns.set(id, turn);
    }
  } catch { /* Missing or older projections must not block the title catalog. */ }
  finally { db?.close(); }
  return turns;
}

export async function readProjectedMessages(home, id, turn, { full = false } = {}) {
  if (!turn) return [];
  let db;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    db = new DatabaseSync(path.join(home, "thread_history_1.sqlite"), { readOnly: true, timeout: 75 });
    const select = `SELECT item_id, item_type, created_at_ms, item_json FROM thread_items
      WHERE thread_id=? AND item_type IN ('userMessage','agentMessage')`;
    // On a card use only two primary key lookups. Full history is requested
    // explicitly for the active thread, never for the rest of the project.
    const byId = db.prepare(select + ' AND turn_id=? AND item_id=?');
    const rows = full
      ? db.prepare(select + ' ORDER BY rollout_ordinal').iterate(id)
      : [turn.first_user_item_id, turn.final_agent_item_id].filter(Boolean).map(key => byId.get(id, turn.turn_id, key));
    const messages = [];
    for (const row of rows) {
      if (!row) continue;
      let item;
      try { item = JSON.parse(row.item_json); } catch { continue; }
      if (!item || item.type !== row.item_type) continue;
      const user = row.item_type === "userMessage";
      const content = user ? (Array.isArray(item.content) ? item.content : [])
        .filter(part => part?.type === "text" && typeof part.text === "string")
        .map(part => ({type: "input_text", text: part.text}))
        : [{ type: "output_text", text: typeof item.text === "string" ? item.text : "" }];
      messages.push({ type: "response_item", timestamp: new Date(row.created_at_ms).toISOString(),
        payload: { type: "message", id: row.item_id, role: user ? "user" : "assistant", phase: item.phase, content } });
    }
    return messages;
  } catch { return []; }
  finally { db?.close(); }
}

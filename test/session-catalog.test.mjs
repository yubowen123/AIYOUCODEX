import assert from "node:assert/strict";
import { appendFile, mkdir, mkdtemp, writeFile, utimes, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { PreviewRepository } from "../lib/preview-data.mjs";
import { readSessionCatalog } from "../lib/session-catalog.mjs";
import { createAccountProfileStore } from "../lib/account-profiles.mjs";

test("recent cards and history follow registered profile rollouts without granting cross-profile file actions", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "aiyou-profile-catalog-"));
  const store = createAccountProfileStore({ home, localAppData: null });
  const master = store.paths.defaultCodexHome;
  await mkdir(master);
  const { profile } = await store.add({expectedActiveId: "default"});
  const db = new DatabaseSync(path.join(master, "state_5.sqlite"));
  t.after(async () => { db.close(); await rm(home, {recursive: true, force: true}); });
  db.exec("CREATE TABLE threads(id TEXT, title TEXT, updated_at INTEGER, rollout_path TEXT, archived INTEGER, source TEXT)");
  const ids = [1, 2, 3, 4].map(i => "88777777-7777-4777-8777-77777777777" + i);
  for (const [i, id] of ids.entries()) {
    const root = path.join(i === 1 ? home : profile.codexHome, "sessions", "2026", "12");
    await mkdir(root, {recursive: true});
    const file = path.join(root, "rollout-" + (i === 2 ? ids[1] : id) + ".jsonl");
    const timestamp = "2026-12-25T07:01:02Z";
    await writeFile(file, [
      {timestamp, type: "event_msg", payload: {type: "user_message", message: "request " + i}},
      {timestamp, type: "response_item", payload: {id: "u", type: "message", role: "user", content: [{type: "input_text", text: "request " + i}]}},
    ].map(row => JSON.stringify(row) + "\n").join(""));
    db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?)").run(id, "测试" + i, 1700000000, file, 0, i === 3 ? "subagent" : "app");
  }
  const repo = new PreviewRepository({codexHome: master, profileStore: store});
  const catalog = await repo.readRecentCatalog();
  assert.equal(catalog.length, 3);
  assert.equal((await repo.readPreview(ids[0])).recentInput, "request 0");
  assert.equal((await repo.readConversationHistory(ids[0])).messages[0].text, "request 0");
  assert.equal(await repo.resolveEfficiencyThread(ids[0]), null);
  for (const id of ids.slice(1)) assert.equal(await repo.readConversationHistory(id), null);
  await repo.refreshIndex();
  assert.equal((await repo.readPreview(ids[0])).recentInput, "request 0");
  await rm(store.paths.registryPath);
  await repo.readRecentCatalog();
  assert.equal(await repo.readConversationHistory(ids[0]), null);
  assert.equal((await repo.readPreview(ids[0])).recentInput, "");
});

test("NPC generator provenance excludes vscode sessions, preserves manual chats and forks, and survives legacy fallback", async t => {
  const home = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(), "aiyou-npc-catalog-"));
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  t.after(async () => { db.close(); await rm(home, { recursive: true, force: true }); });
  const sessions = path.join(home, "sessions");
  await mkdir(sessions);
  db.exec("CREATE TABLE threads(id TEXT,title TEXT,updated_at INTEGER,cwd TEXT,rollout_path TEXT,source TEXT)");
  const insert = db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?)");
  const ids = Array.from({ length: 7 }, (_, i) => `77777777-7777-4777-8777-77777777777${i}`);
  const cwd = "/project/.private-world/sqlite/npc-workspaces/npc-id";
  const sameTitle = "以下 JSON 是本次固定人物回应的完整输入";
  const at = "2026-10-11T08:00:00Z";
  for (let i = 0; i < ids.length; i++) {
    const rollout = path.join(sessions, `rollout-${ids[i]}.jsonl`);
    const payload = { id: ids[i], cwd: i === 3 ? "/project" : cwd, originator: i === 1 ? "Codex Desktop" : "interactive_agent_studio",
      ...(i === 2 ? { forked_from_id: ids[0] } : {}) };
    if (i === 5) payload.id = ids[0];
    if (i !== 4) await writeFile(rollout, (i === 6 ? "broken metadata" : JSON.stringify({ type: "session_meta", payload })) + "\n");
    insert.run(ids[i], sameTitle, Date.parse(at) / 1000, payload.cwd, rollout, "vscode");
  }
  const catalog = await readSessionCatalog(home);
  assert.deepEqual(catalog.filter(row => row.isSubagent).map(row => row.threadId), [ids[0]]);
  const repository = new PreviewRepository({ codexHome: home });
  const visible = await repository.readRecentCatalog();
  assert.deepEqual(visible.map(row => row.threadId).sort(), ids.slice(1).sort());
  const snapshot = await repository.readRecentCatalog({ includeExcluded: true });
  assert.deepEqual(snapshot.filter(row => row.isSubagent), [{ threadId: ids[0], isSubagent: true }], "Renderer gets source exclusions without message contents");
  await writeFile(path.join(home, "session_index.jsonl"), ids.map(id => JSON.stringify({ id, thread_name: sameTitle, updated_at: at })).join("\n"));
  db.exec("DROP TABLE threads");
  const legacy = new PreviewRepository({ codexHome: home });
  assert.ok(!(await legacy.readRecentCatalog()).some(row => row.threadId === ids[0]), "Older hosts use the same rollout provenance");
  assert.ok((await legacy.readRecentCatalog()).some(row => row.threadId === ids[1]), "Identical manual prompt stays visible");
  assert.deepEqual((await legacy.readRecentCatalog({ includeExcluded: true })).filter(row => row.isSubagent), [{ threadId: ids[0], isSubagent: true }]);
});

test("live WAL catalog updates without JSONL changes, includes new chats, excludes archived and agents", async t => {
  const home = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(), "aiyou-live-catalog-"));
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  t.after(async () => { db.close(); await rm(home, { recursive: true, force: true }); });
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE threads(id TEXT PRIMARY KEY,title TEXT,name TEXT,updated_at INTEGER,recency_at_ms INTEGER,cwd TEXT,archived INTEGER,source TEXT)");
  const ids = Array.from({ length: 4 }, (_, i) => `11111111-1111-4111-8111-11111111111${i}`);
  const insert = db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?,?)");
  const at = Date.parse("2026-10-08T10:00:00Z");
  insert.run(ids[0], "original input", "Current name", at / 1000, at, "/project", 0, "vscode");
  insert.run(ids[1], "archived", "Archived", at / 1000, at, "/project", 1, "vscode");
  insert.run(ids[2], "agent", "Agent", at / 1000, at, "/project", 0, '{"subagent":{}}');
  await writeFile(path.join(home, "session_index.jsonl"), ids.slice(0, 3).map(id => JSON.stringify({ id, thread_name: "Stale name", updated_at: "2026-01-01T00:00:00Z" })).join("\n"));
  await writeFile(path.join(home, ".codex-global-state.json"), JSON.stringify({ "local-projects": { p: { name: "Project", rootPaths: ["/project"] } } }));
  const repository = new PreviewRepository({ codexHome: home });
  const first = await repository.readRecentCatalog();
  assert.deepEqual(first.map(e => e.threadId), [ids[0]]);
  assert.equal(first[0].title, "Current name");
  assert.equal(first[0].projectId, "p");
  insert.run(ids[3], "new input", "New conversation", at / 1000 + 60, at + 60_000, "/project", 0, "vscode");
  assert.deepEqual((await repository.readRecentCatalog()).map(e => e.threadId), [ids[3], ids[0]]);
  db.prepare("UPDATE threads SET recency_at_ms=? WHERE id=?").run(at + 120_000, ids[0]);
  assert.deepEqual((await repository.readRecentCatalog()).map(e => e.threadId), [ids[0], ids[3]]);
  db.prepare("UPDATE threads SET archived=1 WHERE id=?").run(ids[0]);
  assert.deepEqual((await repository.readRecentCatalog()).map(e => e.threadId), [ids[3]]);
});

test("older SQLite schema and missing JSONL index still deliver current thread metadata", async t => {
  const home = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(), "aiyou-old-catalog-"));
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  t.after(async () => { db.close(); await rm(home, { recursive: true, force: true }); });
  db.exec("CREATE TABLE threads(id TEXT,title TEXT,updated_at INTEGER)");
  db.prepare("INSERT INTO threads VALUES(?,?,?)").run("11111111-1111-4111-8111-111111111111", "New conversation", 1791453600);
  const entries = await new PreviewRepository({ codexHome: home }).readRecentCatalog();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].title, "New conversation");
  assert.equal(entries[0].updatedAt, new Date(1791453600 * 1000).toISOString());
});

test("touching a live rollout does not change conversation time; new assistant activity still does", async t => {
  const home = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(), "aiyou-activity-catalog-"));
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  t.after(async () => { db.close(); await rm(home, { recursive: true, force: true }); });
  const id = "11111111-1111-4111-8111-111111111111";
  const sessions = path.join(home, "sessions");
  await mkdir(sessions);
  const rollout = path.join(sessions, `rollout-${id}.jsonl`);
  const at = Date.parse("2026-10-08T10:00:00Z");
  db.exec("CREATE TABLE threads(id TEXT,title TEXT,updated_at INTEGER,recency_at_ms INTEGER,rollout_path TEXT)");
  db.prepare("INSERT INTO threads VALUES(?,?,?,?,?)").run(id, "Conversation", at / 1000, at, rollout);
  await writeFile(rollout, JSON.stringify({ timestamp: new Date(at).toISOString(), type: "event_msg", payload: { type: "user_message", message: "Real request" } }) + "\n");
  await utimes(rollout, new Date("2030-01-01"), new Date("2030-01-01"));
  const repository = new PreviewRepository({ codexHome: home });
  assert.equal((await repository.readRecentCatalog())[0].updatedAt, new Date(at).toISOString());
  await appendFile(rollout, JSON.stringify({ timestamp: new Date(at + 60_000).toISOString(), type: "event_msg", payload: { type: "agent_message", message: "Real reply" } }) + "\n");
  assert.equal((await repository.readRecentCatalog())[0].updatedAt, new Date(at + 60_000).toISOString());
});

test("compressed local sessions use indexed visible messages without unlocking file actions", async t => {
  const home = await mkdtemp(path.join(os.tmpdir(), "aiyou-compressed-"));
  const sessions = path.join(home, "sessions");
  await mkdir(sessions);
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  const history = new DatabaseSync(path.join(home, "thread_history_1.sqlite"));
  t.after(async () => { db.close(); history.close(); await rm(home, { recursive: true, force: true }); });
  const id = "88777777-7777-4777-8777-777777777770";
  const rollout = path.join(sessions, "rollout-" + id + ".jsonl");
  await writeFile(rollout + ".zst", "binary not needed");
  db.exec("CREATE TABLE threads(id TEXT,title TEXT,updated_at INTEGER,cwd TEXT,rollout_path TEXT,archived INTEGER,source TEXT)");
  db.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,?)").run(id, "项目讨论", 1700000000, "/work", rollout, 0, "app");
  history.exec(`CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,status TEXT,started_at INTEGER,completed_at INTEGER,first_user_item_id TEXT,final_agent_item_id TEXT,PRIMARY KEY(thread_id,rollout_ordinal));
    CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,rollout_ordinal INTEGER,item_type TEXT,created_at_ms INTEGER,item_json TEXT,PRIMARY KEY(thread_id,turn_id,item_id));
    CREATE INDEX page ON thread_items(thread_id,rollout_ordinal);`);
  history.prepare("INSERT INTO thread_turns VALUES(?,?,?,?,?,?,?,?)").run(id,"turn",1,"completed",1700000000,1700000001,"u","a");
  const item = history.prepare("INSERT INTO thread_items VALUES(?,?,?,?,?,?,?)");
  item.run(id,"turn","u",1,"userMessage",1700000000000,JSON.stringify({type:"userMessage",content:[{type:"text",text:"补齐项目列表"}]}));
  item.run(id,"turn","tool",2,"commandExecution",1700000000100,'{"text":"internal"}');
  item.run(id,"turn","a",3,"agentMessage",1700000001000,JSON.stringify({type:"agentMessage",text:"项目列表已补齐。",phase:"final_answer"}));
  item.run("different","turn","a",4,"agentMessage",1700000001100,'{"type":"agentMessage","text":"wrong"}');
  const r = new PreviewRepository({codexHome:home});
  assert.equal((await r.readRecentCatalog()).length,1);
  const preview = await r.readPreview("local:"+id);
  assert.equal(preview.recentInput,"补齐项目列表");
  assert.equal(preview.recentOutput,"项目列表已补齐。");
  assert.equal(preview.execution.state,"completed");
  assert.equal(await r.resolveEfficiencyThread(id),null);
  const projected = await r.readConversationHistory(id);
  assert.deepEqual(projected.messages.map(m=>m.text),["补齐项目列表","项目列表已补齐。"]);
  history.prepare("UPDATE thread_turns SET status='interrupted',final_agent_item_id=NULL WHERE thread_id=?").run(id);
  db.exec("UPDATE threads SET updated_at=updated_at+1");
  assert.deepEqual((await r.readInterruptedCatalog()).map(e=>e.threadId),[id]);
  db.exec("UPDATE threads SET archived=1");
  assert.equal((await r.readRecentCatalog()).length,0);
  assert.equal(await r.readConversationHistory(id),null);
});

test("a rollout moved by native archive does not break an open history panel",async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),"aiyou-moved-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const id="21e82553-69bd-4b60-bf69-c8d9477e2055";
  const dir=path.join(root,"sessions");
  await mkdir(dir);
  const file=path.join(dir,"rollout-"+id+".jsonl");
  await writeFile(file,JSON.stringify({type:"response_item",payload:{type:"message",role:"user",content:[{type:"input_text",text:"test"}]}})+"\n");
  const repo=new PreviewRepository({codexHome:root});
  assert.equal((await repo.readConversationHistory(id)).messages.length,1);
  await rm(file);
  assert.equal(await repo.readConversationHistory(id),null);
  assert.equal(repo.conversationHistoryCache.size,0);
});

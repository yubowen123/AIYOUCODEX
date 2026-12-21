import {realpath} from 'node:fs/promises';
import path from 'node:path';
import {createAccountProfileStore} from './account-profiles.mjs';
import {startWorker} from './execution-worker.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const unavailable = () => Error('未能核对对话的保存目录，请刷新后重试。');
const inside = (dir, file) => {
  const relative = path.relative(dir, file);
  return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
};

// Execution can change between turns. Only the native shared catalog identifies
// which app-server is allowed to move a rollout. Never take a path from the UI.
export async function archiveLocation(store, sqliteHome, threadId, archived = false) {
  if (!uuid.test(threadId)) return;
  let db, row;
  try {
    const {DatabaseSync} = await import('node:sqlite');
    db = new DatabaseSync(path.join(sqliteHome,'state_5.sqlite'), {readOnly:true, timeout:150});
    row = db.prepare('SELECT rollout_path, archived FROM threads WHERE id=?').get(threadId);
  } catch { return; } // Older hosts still have their native archive lifecycle.
  finally { db?.close(); }
  if (!row?.rollout_path || Boolean(row.archived) !== archived) return;
  const file = row.rollout_path;
  const folder = archived ? 'archived_sessions' : 'sessions';
  if (!path.isAbsolute(file) || !path.basename(file).endsWith('-' + threadId + '.jsonl')) return;
  const state = await store.read();
  const profile = state.profiles.find(p => inside(path.join(p.codexHome,folder),file));
  if (!profile) return;
  const [home, actual] = await Promise.all([realpath(profile.codexHome),realpath(file)]).catch(() => {throw unavailable();});
  if (!inside(path.join(home,folder),actual) || path.basename(actual) !== path.basename(file)) throw unavailable();
  return {profile,file};
}

// Compatibility for a running proxy predating archive routing. Called only
// after an explicit directory rejection. No writes to SQLite or file moves.
const pending = new Set();
export async function recoverProfileArchive(threadId, {store = createAccountProfileStore(), env = process.env, binary} = {}) {
  if (!uuid.test(threadId) || pending.has(threadId)) throw unavailable();
  pending.add(threadId);
  let worker, timer;
  try {
    const master = store.paths.defaultCodexHome;
    const location = await archiveLocation(store, master, threadId);
    if (!location || location.profile.id === 'default') throw unavailable();
    binary ||= await (await import('./codex-model-proxy.mjs')).resolveNativeCodex(env);
    worker = await startWorker({binary, master, profile:location.profile, env:{...env,CODEX_SQLITE_HOME:master}});
    timer = setTimeout(() => worker.close(), 20000);
    const {thread} = await worker.call('thread/read',{threadId,includeTurns:false});
    if (thread?.id !== threadId || thread.path !== location.file || thread.ephemeral ||
        !['notLoaded','idle'].includes(thread.status?.type)) throw unavailable();
    const {data} = await worker.call('thread/turns/list',{threadId,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
    if (!Array.isArray(data) || data[0]?.status === 'inProgress') throw unavailable();
    await worker.call('thread/archive',{threadId});
    const result = await archiveLocation(store,master,threadId,true);
    if (result?.profile.id !== location.profile.id) throw unavailable();
    return {archived:true};
  } finally {
    clearTimeout(timer);
    worker?.close();
    pending.delete(threadId);
  }
}

import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

export const RESET_MONITOR_BINDING = "__aiyoucodexResetMonitorRequest__";
export const RESET_MONITOR_ID = "aiyoucodex-internal-reset-monitor";
export const monitorError = (message) => Object.assign(new Error(message), { code: "RESET_MONITOR_ERROR" });

export function resetIntervalHours(value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 168) {
    throw monitorError("请输入 1–168 之间的整数小时。");
  }
  return value;
}

export function resetIntervalMinutes(value) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 10080) {
    throw monitorError("请输入 1–10080 之间的整数分钟。");
  }
  return value;
}

export function nextResetMonitorRun(config, state, now) {
  if (!config.enabled) return null;
  // A clock correction must not leave the scheduler parked in the future.
  if (state?.lastRunAt > now + 5 * 60_000) return now;
  if (state?.configRevision === config.revision && Number.isFinite(state.nextRunAt)) return state.nextRunAt;
  return Number.isFinite(state?.lastRunAt) ? state.lastRunAt + config.intervalMinutes * 60_000 : now;
}

// Resolve the two public feed paths before the runtime scopes CODEX_HOME to
// an execution account. Never share an account directory, session or quota.
export function sharedResetMonitorEnvironment(env = process.env, { home = os.homedir(), platform = process.platform } = {}) {
  const api = platform === "win32" ? path.win32 : path.posix;
  // An already running pre-upgrade supervisor may have supplied only
  // the scoped CODEX_HOME. Its public monitor still lives in ~/.codex.
  const scoped = env.AIYOUCODEX_PROFILE_ID && env.AIYOUCODEX_PROFILE_ID !== "default";
  const root = api.join(!scoped && env.CODEX_HOME || api.join(home, ".codex"), "aiyoucodex");
  return {
    AIYOUCODEX_RESET_MONITOR_PATH: env.AIYOUCODEX_RESET_MONITOR_PATH || api.join(root, "reset-monitor.json"),
    AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH: env.AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH || api.join(root, "reset-announcements.json"),
  };
}

export function resetMonitorPath(env = process.env) {
  return sharedResetMonitorEnvironment(env).AIYOUCODEX_RESET_MONITOR_PATH;
}

export function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { return error.code === "EPERM"; }
}

/** A dead process may leave a lock behind. Never remove a live owner's lock. */
export async function acquireMonitorLock(filePath) {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = randomUUID();
    let handle;
    try { handle = await open(filePath, "wx", 0o600); }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      let owner;
      try { owner = JSON.parse(await readFile(filePath, "utf8")); } catch { return null; }
      if (!Number.isSafeInteger(owner.pid) || processAlive(owner.pid)) return null;
      await unlink(filePath).catch(() => {});
      continue;
    }
    await handle.writeFile(JSON.stringify({ pid: process.pid, token }));
    return async () => {
      await handle.close();
      try {
        const owner = JSON.parse(await readFile(filePath, "utf8"));
        if (owner.token === token) await unlink(filePath);
      } catch {}
    };
  }
  return null;
}

/** The macOS worker holds a kernel lock for its entire lifetime. */
export async function acquireResetWorkerLock(filePath) {
  if (process.platform !== "darwin") return acquireMonitorLock(`${filePath}.worker.lock`);
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const handle = await open(`${filePath}.worker.flock`, "a", 0o600);
  // FD 3 shares Node's open file description. The lock remains held after
  // lockf exits and the kernel releases it when Node closes the file or dies.
  const result = spawnSync("/usr/bin/lockf", ["-s", "-t", "0", "3"], {
    stdio: ["ignore", "ignore", "ignore", handle.fd],
    timeout: 5000,
  });
  if (result.status === 0) return () => handle.close();
  await handle.close();
  if (result.error) throw result.error;
  if (result.status === 75) return null;
  throw new Error(`Cannot lock reset monitor worker: ${result.status ?? result.signal}`);
}

export async function writeMonitorJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, "wx", 0o600);
    try { await file.writeFile(`${JSON.stringify(value, null, 2)}\n`); await file.sync(); }
    finally { await file.close(); }
    await rename(temporary, filePath);
  } finally { await unlink(temporary).catch(() => {}); }
}

async function readConfig(filePath) {
  const data = await readFile(filePath, "utf8");
  if (Buffer.byteLength(data) > 16 * 1024) throw monitorError("监控配置过大，未覆盖原有设置。");
  const raw = JSON.parse(data);
  if (raw?.schemaVersion !== 1 || typeof raw.revision !== "string" || typeof raw.enabled !== "boolean") {
    throw monitorError("本地监控配置无效，未覆盖原有设置。");
  }
  const intervalMinutes = raw.intervalMinutes == null
    ? resetIntervalHours(raw.intervalHours) * 60 : resetIntervalMinutes(raw.intervalMinutes);
  return { schemaVersion: 1, revision: raw.revision, enabled: raw.enabled,
    intervalMinutes, intervalHours: intervalMinutes / 60,
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0 };
}

export async function readResetMonitorConfig(filePath = resetMonitorPath(), now = Date.now()) {
  try { return await readConfig(filePath); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const release = await acquireMonitorLock(`${filePath}.lock`);
  if (!release) {
    // The launcher, login worker and first renderer can all arrive together.
    for (let i = 0; i < 5; i++) {
      await delay(20 * (i + 1));
      try { return await readConfig(filePath); }
      catch (error) { if (error.code !== "ENOENT") throw error; }
    }
    throw monitorError("后台正在初始化监控，请稍后刷新。");
  }
  try {
    try { return await readConfig(filePath); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    // Keep the legacy field a valid integer so an already-running old UI
    // controller can read the file during a rolling backend/UI update.
    const initial = { schemaVersion: 1, revision: randomUUID(), enabled: true, intervalMinutes: 15, intervalHours: 1, updatedAt: now };
    await writeMonitorJson(filePath, initial);
    return { ...initial, intervalHours: initial.intervalMinutes / 60 };
  } finally { await release(); }
}

export async function readResetMonitorStatus(filePath = resetMonitorPath()) {
  try {
    const data = await readFile(`${filePath}.status`, "utf8");
    if (Buffer.byteLength(data) > 16 * 1024) return null;
    const state = JSON.parse(data);
    return state?.schemaVersion === 1 ? state : null;
  } catch { return null; }
}

// A single bounded wake file is shared by the installed agent, launcher and
// renderer. A completed run consumes all requests based on the prior status,
// including clicks while that run was in flight. No unlink/write race.
export async function pendingResetRefresh(filePath, config, state, now = Date.now()) {
  if (!config.enabled) return false;
  try {
    const raw = await readFile(`${filePath}.refresh`, "utf8");
    if (raw.length > 1024) return false;
    const request = JSON.parse(raw);
    return request?.schemaVersion === 1 && request.revision === config.revision
      && request.afterRunAt === (state?.lastRunAt ?? null)
      && Number.isFinite(request.requestedAt) && request.requestedAt <= now
      && now - request.requestedAt < 5 * 60_000;
  } catch { return false; }
}

export async function requestResetRefresh({ filePath = resetMonitorPath(), reason = "manual", now = Date.now() } = {}) {
  const config = await readResetMonitorConfig(filePath, now);
  if (!config.enabled) {
    if (reason === "manual") throw monitorError("内置监控已暂停，请先启用监控。");
    return false;
  }
  const state = await readResetMonitorStatus(filePath);
  if (await pendingResetRefresh(filePath, config, state, now)) return true;
  const age = now - state?.lastRunAt;
  if (Number.isFinite(state?.lastRunAt) && age >= 0 && age < (reason === "startup" ? 60_000 : 3_000)) return false;
  await writeMonitorJson(`${filePath}.refresh`, {
    schemaVersion: 1, revision: config.revision, requestedAt: now, afterRunAt: state?.lastRunAt ?? null,
  });
  return true;
}

export function resetMonitorRunning(state, now = Date.now()) {
  return state?.running === true && Number.isFinite(state.heartbeatAt)
    && Math.abs(now - state.heartbeatAt) < 90_000 && processAlive(state.pid);
}

export function createInternalResetMonitorController({ filePath = resetMonitorPath(), now = Date.now } = {}) {
  async function snapshot() {
    const config = await readResetMonitorConfig(filePath, now());
    const state = await readResetMonitorStatus(filePath);
    const checking = await pendingResetRefresh(filePath, config, state, now());
    const running = resetMonitorRunning(state, now());
    const nextRunAt = nextResetMonitorRun(config, state, now());
    return { available: true, configured: true, id: RESET_MONITOR_ID, ...config,
      supportsRefresh: true, checking, running, nextRunAt, lastRunAt: state?.lastRunAt ?? null, lastStatus: state?.lastStatus ?? "never",
      message: !config.enabled ? "内置监控已暂停"
        : checking ? (running ? "已请求立即检查" : "已请求立即检查，等待后台连接")
        : running ? "内置监控运行中" : "设置已保存，等待 AIYOUcodex 后台连接" };
  }
  return {
    snapshot,
    async request(input) {
      if (input?.action === "snapshot") return snapshot();
      if (input?.action === "refresh") {
        await requestResetRefresh({ filePath, now: now() });
        return snapshot();
      }
      if (input?.action !== "save") throw monitorError("不支持的监控操作。");
      const intervalMinutes = input.intervalMinutes == null
        ? resetIntervalHours(input.intervalHours) * 60 : resetIntervalMinutes(input.intervalMinutes);
      if (typeof input.enabled !== "boolean") throw monitorError("请选择是否启用定时监控。");
      await readResetMonitorConfig(filePath, now());
      const release = await acquireMonitorLock(`${filePath}.lock`);
      if (!release) throw monitorError("另一窗口正在保存监控设置，请刷新后重试。");
      try {
        const current = await readConfig(filePath);
        if (input.id !== RESET_MONITOR_ID || input.revision !== current.revision) {
          throw monitorError("监控设置已变化，请刷新后再保存。输入的草稿仍保留。");
        }
        if (current.enabled !== input.enabled || current.intervalMinutes !== intervalMinutes) {
          await writeMonitorJson(filePath, { ...current, revision: randomUUID(), enabled: input.enabled,
            intervalMinutes, intervalHours: Math.max(1, Math.ceil(intervalMinutes / 60)), updatedAt: now() });
          if (!current.enabled && input.enabled) await requestResetRefresh({ filePath, reason: "resume", now: now() });
        }
      } finally { await release(); }
      return snapshot();
    },
  };
}

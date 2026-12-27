#!/usr/bin/env node
import { watch } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { acquireResetWorkerLock, pendingResetRefresh, readResetMonitorConfig, readResetMonitorStatus,
  requestResetRefresh, resetMonitorPath, writeMonitorJson } from "../lib/reset-monitor-store.mjs";
import { tickResetMonitor } from "../lib/reset-monitor-worker.mjs";
import { isEnhancementEnabled } from '../lib/enhancement-state.mjs';

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--once")) throw new Error("Usage: reset-monitor-worker.mjs [--once]");
const once = args.includes("--once");
const filePath = resetMonitorPath();
const release = await acquireResetWorkerLock(filePath);
if (!release) {
  if (once && await isEnhancementEnabled()) {
    await requestResetRefresh({ filePath });
    console.log("[reset-monitor] check delegated to the running worker");
  } else console.log("[reset-monitor] another worker owns the schedule");
  process.exit(0);
}

const controller = new AbortController();
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => controller.abort());
// Directory watch survives atomic replacements. Keep polling for wake from
// sleep, dropped notifications or platforms that cannot watch the directory.
const name = path.basename(filePath);
let watcher;
let wake;
try {
  watcher = watch(path.dirname(filePath), { persistent: false }, (_, changed) => {
    if (changed === name || changed === `${name}.refresh`) wake?.abort();
  });
  watcher.on("error", () => watcher.close());
} catch {}
let startup = true;
try {
  do {
    wake = new AbortController();
    let waitMs = 15_000;
    try {
      if (!await isEnhancementEnabled()) {
        startup = true;
        waitMs = 1500;
      } else {
        if (startup && !once) await requestResetRefresh({ filePath, reason: "startup" });
        startup = false;
        const config = await readResetMonitorConfig(filePath);
        const force = once || await pendingResetRefresh(filePath, config, await readResetMonitorStatus(filePath));
        const result = await tickResetMonitor({ filePath, force });
        if (result.checked) console.log(`[reset-monitor] ${result.lastStatus}; new events=${result.lastEventCount}; next=${result.nextRunAt == null ? "paused" : new Date(result.nextRunAt).toISOString()}`);
      }
    } catch (error) {
      console.error(`[reset-monitor] ${error.message}`);
      if (once) process.exitCode = 1;
    }
    if (once || controller.signal.aborted) break;
    await delay(waitMs, undefined, { signal: AbortSignal.any([controller.signal, wake.signal]) }).catch(() => {});
  } while (!controller.signal.aborted);
} finally {
  watcher?.close();
  const status = await readResetMonitorStatus(filePath);
  if (status?.pid === process.pid) await writeMonitorJson(`${filePath}.status`, { ...status, running: false, heartbeatAt: Date.now() });
  await release();
}

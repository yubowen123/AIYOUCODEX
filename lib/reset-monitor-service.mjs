import os from "node:os";
import path from "node:path";
import { access, mkdir, writeFile } from "node:fs/promises";
import { activateLaunchAgent } from "./launch-agent.mjs";
import { acquireMonitorLock, readResetMonitorConfig, readResetMonitorStatus, requestResetRefresh, resetMonitorRunning,
  sharedResetMonitorEnvironment } from "./reset-monitor-store.mjs";

export const RESET_SERVICE_LABEL = "com.yubowen.aiyoucodex-reset-monitor";
const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

// Dedicated macOS background module: no app launch, renderer or chat required.
export function createResetMonitorServicePlan({ home = os.homedir(),
  installDir = path.join(home, "Library/Application Support/Codex Sidebar Enhancer"), nodePath = process.execPath, environment = process.env } = {}) {
  const label = RESET_SERVICE_LABEL;
  const logsDir = path.join(home, "Library/Logs/CodexSidebarEnhancer");
  const scriptPath = path.join(installDir, "scripts/reset-monitor-worker.mjs");
  const plistPath = path.join(home, "Library/LaunchAgents", `${label}.plist`);
  // Forward only the public monitor file locations, never the process environment.
  const custom = environment.AIYOUCODEX_RESET_MONITOR_PATH || environment.AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH || environment.CODEX_HOME;
  const locations = custom ? Object.entries(sharedResetMonitorEnvironment(environment, { home, platform: "darwin" }))
    .map(([key, value]) => `<key>${key}</key><string>${xml(value)}</string>`).join("") : "";
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(nodePath)}</string><string>${xml(scriptPath)}</string></array>
<key>WorkingDirectory</key><string>${xml(installDir)}</string>
${locations ? `<key>EnvironmentVariables</key><dict>${locations}</dict>\n` : ""}<key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>30</integer>
<key>StandardOutPath</key><string>${xml(path.join(logsDir, 'reset-monitor.log'))}</string>
<key>StandardErrorPath</key><string>${xml(path.join(logsDir, 'reset-monitor.error.log'))}</string>
</dict></plist>\n`;
  return { label, logsDir, scriptPath, plistPath, plist };
}

export async function installResetMonitorService(options = {}) {
  const plan = createResetMonitorServicePlan(options);
  await access(plan.scriptPath);
  await mkdir(path.dirname(plan.plistPath), { recursive: true });
  await mkdir(plan.logsDir, { recursive: true });
  if (options.ensure) {
    // Keep user-supplied launchd configuration and a healthy process intact.
    try { await writeFile(plan.plistPath, plan.plist, { mode: 0o600, flag: "wx" }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  } else await writeFile(plan.plistPath, plan.plist, { mode: 0o600 });
  if (!options.skipLaunchctl) {
    await activateLaunchAgent({ domain: options.domain ?? `gui/${process.getuid()}`, label: plan.label,
      plistPath: plan.plistPath, launchctlPath: options.launchctlPath || "launchctl",
      replace: !options.ensure, run: options.run, wait: options.wait });
  }
  return { label: plan.label, plistPath: plan.plistPath, launchctlSkipped: Boolean(options.skipLaunchctl) };
}

// Both existing launchers use enhancement-state enable. The runtime also
// enters here after OS login or recovery, without opening the desktop app.
export async function startResetMonitor({ platform = process.platform, environment = process.env,
  home = os.homedir(), now = Date.now(), ...options } = {}) {
  const filePath = sharedResetMonitorEnvironment(environment, { home, platform }).AIYOUCODEX_RESET_MONITOR_PATH;
  const config = await readResetMonitorConfig(filePath, now);
  if (!config.enabled) return false;
  const requested = await requestResetRefresh({ filePath, reason: "startup", now });
  if (platform === "darwin") {
    if (resetMonitorRunning(await readResetMonitorStatus(filePath), now)) {
      const { plistPath } = createResetMonitorServicePlan({ ...options, home, environment });
      if (await access(plistPath).then(() => true, () => false)) return requested;
    }
    // The runtime and launcher may race on a cold login.
    const release = await acquireMonitorLock(`${filePath}.service.lock`);
    if (release) {
      try { await installResetMonitorService({ ...options, home, environment, ensure: true }); }
      finally { await release(); }
    }
  }
  return requested;
}

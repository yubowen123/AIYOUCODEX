import { execFile, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { accessSync, constants, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {createInstallPlan, macNativeCodexCandidates} from './install-config.mjs';
import { translationSettings } from './screenshot-translation.mjs';

import {
  desktopAppLaunchArgs,
  parseDesktopAppProcess,
  parseWindowsDesktopAppProcess,
  windowsDesktopAppLaunchArgs,
} from "./injector-state.mjs";

const defaultExecFileAsync = promisify(execFile);
function executableFile(filename) {
  try {accessSync(filename, constants.X_OK); return statSync(filename).isFile();} catch {return false;}
}

const WINDOWS_PROCESS_QUERY = [
  "$items = Get-CimInstance Win32_Process",
  "| Where-Object { $_.Name -in @('ChatGPT.exe','Codex.exe') -and $_.CommandLine -notmatch '(?:^|\\s)--type=' }",
  "| Select-Object ProcessId,Name,ExecutablePath,CommandLine;",
  "@($items) | ConvertTo-Json -Compress",
].join(" ");

export function createDesktopAppRuntime({
  platform = process.platform,
  home = os.homedir(),
  execFileAsync = defaultExecFileAsync,
  spawnProcess = spawn,
  modelProxyPath = fileURLToPath(new URL('../scripts/codex-model-proxy', import.meta.url)),
  isExecutablePath = executableFile,
} = {}) {
  function screenshotCommand(operation) {
    // A renderer may request a visible editor, never supply an image, path or command.
    const opts = { windowsHide: true, timeout: 8000, maxBuffer: 8192 };
    if (platform === "darwin") {
      const { screenshotMenu } = createInstallPlan({home});
      return execFileAsync(screenshotMenu.executable,
        [{status:"--shortcut-status", edit:"--configure-shortcut", capture:"--capture-region"}[operation]], opts);
    }
    if (platform === "win32") {
      const script = fileURLToPath(new URL('../windows/screenshot-menu.ps1', import.meta.url));
      const shell = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      return execFileAsync(shell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy","Bypass",
        "-Sta", "-File", script, {status:"-ShortcutStatus", edit:"-ConfigureShortcut", capture:"-CaptureRegion"}[operation]], opts);
    }
    throw new Error("Unsupported screenshot platform");
  }

  return {
    async readStartedAt(app) {
      if (platform !== 'darwin' || !app?.pid) return null;
      try {
        const {stdout} = await execFileAsync('/bin/ps', ['-p', String(app.pid), '-o', 'lstart='],
          {env: {...process.env, LC_ALL: 'C'}});
        const value = Date.parse(stdout.trim());
        return Number.isFinite(value) ? value : null;
      } catch { return null; }
    },
    async readProcess() {
      if (platform === "darwin") {
        const { stdout } = await execFileAsync("/bin/ps", ["-axo", "pid=,command="]);
        return parseDesktopAppProcess(stdout);
      }
      if (platform === "win32") {
        const { stdout } = await execFileAsync("powershell.exe", [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          WINDOWS_PROCESS_QUERY,
        ]);
        return parseWindowsDesktopAppProcess(stdout);
      }
      return null;
    },

    screenshotTranslation: translationSettings,

    async screenshotShortcut(edit = false) {
      const result = await screenshotCommand(edit ? 'edit' : 'status');
      const {shortcut, active, configuring, captureAuthorized} = JSON.parse(result.stdout.trim());
      if (typeof shortcut !== 'string' || shortcut.length > 80 || typeof active !== 'boolean' ||
          typeof configuring !== 'boolean') throw new Error("Invalid shortcut response");
      return {shortcut, active, configuring, ...(typeof captureAuthorized === "boolean" ? {captureAuthorized} : {})};
    },

    async openScreenshotPicker() {
      try {
        const {stdout} = await screenshotCommand("capture");
        if (JSON.parse(stdout)?.opened !== true) throw new Error("Editor not available");
        return { opened: true };
      } catch (error) {
        // Do not open a second capture if the original request may still be running.
        if (!["ENOENT", 1, 2, 64].includes(error.code) || error.killed) throw error;
      }
      // An older or absent menu helper still supports the original system picker.
      if (platform === "darwin") {
        try {
          await execFileAsync("/usr/sbin/screencapture", ["-i", "-c", "-x", "-d"]);
        } catch (error) {
          if (error.code === 1 && !error.stderr?.trim()) return { canceled: true };
          throw error;
        }
      } else if (platform === "win32") {
        await execFileAsync("powershell.exe", [
          "-NoProfile", "-NonInteractive", "-Command",
          "try { Start-Process 'ms-screenclip:' -ErrorAction Stop } catch { Start-Process (Join-Path $env:SystemRoot 'System32\\SnippingTool.exe') -ErrorAction Stop }",
        ], { windowsHide: true, timeout: 10000 });
      } else {
        throw new Error("Unsupported screenshot platform");
      }
      return { opened: true };
    },

    async quit(app) {
      if (platform === "darwin") {
        await execFileAsync("/usr/bin/osascript", [
          "-e",
          `tell application id ${JSON.stringify(app.bundleId)} to quit`,
        ]);
      } else if (platform === "win32") {
        await execFileAsync("taskkill.exe", ["/PID", String(app.pid), "/T"]);
      }
    },

    launch(appPath, port, { codexHome, userDataDir, useModelAdapter = false } = {}) {
      const command = platform === "darwin" ? "/usr/bin/open" : appPath;
      const args = platform === "darwin"
        ? desktopAppLaunchArgs(
          appPath,
          port,
          userDataDir || path.posix.join(home, "Library", "Application Support", "Codex"),
        )
        : windowsDesktopAppLaunchArgs(port);
      if (platform === "darwin" && useModelAdapter && modelProxyPath && isExecutablePath(modelProxyPath)) {
        const nativeBinary = macNativeCodexCandidates(appPath).find(isExecutablePath);
        if (nativeBinary) args.splice(0, 0, '--env', `CODEX_CLI_PATH=${modelProxyPath}`,
          '--env', `AIYOUCODEX_NATIVE_CODEX_BINARY=${nativeBinary}`);
      }
      if (platform === "darwin" && codexHome) args.splice(0, 0, "--env", `CODEX_HOME=${codexHome}`);
      if (platform === "win32" && userDataDir) args.unshift(`--user-data-dir=${userDataDir}`);
      const options = { detached: true, stdio: "ignore" };
      if (platform === "win32" && codexHome) options.env = { ...process.env, CODEX_HOME: codexHome };
      const child = spawnProcess(command, args, options);
      child.unref();
      return child;
    },
  };
}

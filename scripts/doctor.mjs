#!/usr/bin/env node

import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readRendererSource, rendererFiles, rendererSourceHash } from "./renderer-manifest.mjs";

import { createRuntimePlan } from "../lib/runtime-plan.mjs";
import { TASKBOARD_VERSION } from "../lib/runtime-plan.mjs";
import { trustedTaskboardRuntimeBaseUrl } from "../lib/taskboard-status.mjs";
import { CdpClient, readTargets, selectMainCodexTargets } from "./cdp-client.mjs";
import { RENDERER_HEALTH_EXPRESSION, rendererReadiness } from "../lib/renderer-health.mjs";
import { readManagedShortcuts } from "../lib/managed-shortcuts.mjs";

function parseArgs(argv) {
  const options = { json: false, strict: false, port: 9231 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--port") options.port = Number(argv[++index]);
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("Invalid port");
  }
  return options;
}

async function reachable(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(700) });
    return response.ok;
  } catch {
    return false;
  }
}

const options = parseArgs(process.argv.slice(2));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const runtimePlan = createRuntimePlan({ root, port: options.port });
const manifestPath = path.join(root, "vendor", "codex-taskboard", "VERSION.json");
const required = [
  path.join(root, "scripts", "check-first-launch.mjs"),
  ...["native-startup", "model-adapter-enabled", "deepseek-settings"].map(name => path.join(root, "lib", name + ".mjs")),
  path.join(root, "scripts", "runtime.mjs"),
  ...rendererFiles(root),
  path.join(root, "scripts", "model-service-auth.mjs"),
  ...["catalog", "registry", "http"].map(name => path.join(root, "lib", "model-services", `${name}.mjs`)),
  ...["index.html", "app.js", "style.css"].map(name => path.join(root, "model-services", "public", name)),
  path.join(root, "vendor", "codex-taskboard", "scripts", "codex-injector.mjs"),
  path.join(root, "vendor", "codex-taskboard", "dist", "web", "index.html"),
  path.join(root, "lib", "efficiency-store.mjs"),
  path.join(root, "lib", "efficiency-hook.mjs"),
  path.join(root, "lib", "efficiency-bridge.mjs"),
  path.join(root, "lib", "workspace-folder.mjs"),
  path.join(root, "lib", "conversation-folders.mjs"),
  path.join(root, "lib", "context-draft.mjs"),
  path.join(root, "lib", "context-execution.mjs"),
  path.join(root, "lib", "skill-catalog.mjs"),
  path.join(root, "lib", "skill-groups.mjs"),
  path.join(root, "lib", "skill-organization.mjs"),
  path.join(root, "lib", "skill-details.mjs"),
  path.join(root, "lib", "skill-provenance.mjs"),
  path.join(root, "lib", "managed-shortcuts.mjs"),
  path.join(root, "scripts", "efficiency-hook.mjs"),
  path.join(root, "scripts", "setup-efficiency-hooks.mjs"),
  ...["catalog", "providers", "local-extension", "media", "service", "http"].map(name => path.join(root, "lib", "model-arena", `${name}.mjs`)),
  ...["index.html", "app.js", "style.css"].map(name => path.join(root, "model-arena", "public", name)),
  runtimePlan.assetConsole.serverPath,
  path.join(runtimePlan.assetConsole.staticRoot, "index.html"),
  path.join(runtimePlan.assetConsole.staticRoot, "app.js"),
  path.join(runtimePlan.assetConsole.staticRoot, "asset-metadata-ui.js"),
  path.join(runtimePlan.assetConsole.staticRoot, "asset-library-state.js"),
  path.join(runtimePlan.assetConsole.staticRoot, "asset-media-lifecycle.js"),
  path.join(runtimePlan.assetConsole.staticRoot, "ui-v3.css"),
];
const missing = [];
for (const file of required) {
  try { await access(file); } catch { missing.push(path.relative(root, file)); }
}
let manifest = null;
try { manifest = JSON.parse(await readFile(manifestPath, "utf8")); } catch { missing.push(path.relative(root, manifestPath)); }
const [major, minor] = process.versions.node.split(".").map(Number);
let runtimeFile = process.env.CODEX_SIDEBAR_TASKBOARD_RUNTIME_FILE || runtimePlan.taskboardRuntimeFile;
let runtimeUrl = null;
let runtimeDescriptor = null;
const runtimeCandidates = process.env.CODEX_SIDEBAR_TASKBOARD_RUNTIME_FILE
  ? [runtimeFile]
  : [runtimeFile, path.join(process.env.HOME || "", ".codex", "taskboard-data", "runtime.json")];
let firstTrustedRuntime = null;
for (const candidate of runtimeCandidates) {
  try {
    const descriptor = JSON.parse(await readFile(candidate, "utf8"));
    const baseUrl = trustedTaskboardRuntimeBaseUrl(descriptor);
    if (baseUrl) {
      const trustedRuntime = { file: candidate, url: new URL(`${baseUrl}/`), descriptor };
      const managedByCurrentPackage = descriptor?.managedBy === "codex-sidebar-enhancer"
        && descriptor?.version === TASKBOARD_VERSION;
      if (!firstTrustedRuntime || managedByCurrentPackage) firstTrustedRuntime = trustedRuntime;
      if (await reachable(`${baseUrl}/health`)) {
        runtimeUrl = trustedRuntime.url;
        runtimeFile = trustedRuntime.file;
        runtimeDescriptor = descriptor;
        break;
      }
    }
  } catch {}
}
if (!runtimeUrl && firstTrustedRuntime) {
  runtimeUrl = firstTrustedRuntime.url;
  runtimeFile = firstTrustedRuntime.file;
  runtimeDescriptor = firstTrustedRuntime.descriptor;
}
const actualAssetPort = Number(runtimeDescriptor?.assetConsolePort);
const assetPort = Number.isInteger(actualAssetPort) && actualAssetPort > 0 && actualAssetPort <= 65535
  ? actualAssetPort : runtimePlan.assetConsole.port;
const taskboardPort = runtimeUrl ? Number(runtimeUrl.port) : Number(process.env.CODEX_TASKBOARD_PORT || 47823);
const taskboardCheckUrl = runtimeUrl
  ? `${runtimeUrl.href.replace(/\/$/, "")}/api/meta`
  : `http://127.0.0.1:${taskboardPort}/health`;
const report = {
  package: {
    ready: missing.length === 0 && manifest?.version === TASKBOARD_VERSION,
    taskboardVersion: manifest?.version || null,
    taskboardCommit: manifest?.baseCommit || manifest?.commit || null,
    missing,
  },
  node: {
    version: process.versions.node,
    supported: major > 22 || (major === 22 && minor >= 5),
  },
  codex: {
    port: options.port,
    reachable: await reachable(`http://127.0.0.1:${options.port}/json/version`),
  },
  taskboard: {
    port: taskboardPort,
    runtimeFile,
    reachable: await reachable(taskboardCheckUrl),
  },
  assetConsole: {
    port: assetPort,
    packaged: required.slice(-7).every((file) => !missing.includes(path.relative(root, file))),
    reachable: await reachable(`http://127.0.0.1:${assetPort}/`),
  },
};

if (options.strict) {
  const renderers = [];
  let expectedSourceHash = null;
  try {
    expectedSourceHash = rendererSourceHash(await readRendererSource(root), await readManagedShortcuts());
  } catch {} // An invalid private profile fails readiness without exposing its contents.
  try {
    for (const target of selectMainCodexTargets(await readTargets(options.port))) {
      const client = new CdpClient(target.webSocketDebuggerUrl);
      try {
        await client.connect();
        const snapshot = await client.evaluate(RENDERER_HEALTH_EXPRESSION);
        const readiness = rendererReadiness(snapshot);
        if (!expectedSourceHash || snapshot?.sourceHash !== expectedSourceHash) {
          readiness.ready = false;
          readiness.failures.push('renderer-source-stale-or-unverified');
        }
        renderers.push({ targetId: target.id, ...readiness, health: snapshot?.health || null });
      } catch (error) {
        renderers.push({ targetId: target.id, ready: false, failures: ['health-read-failed'], error: error.message });
      } finally { client.close(); }
    }
  } catch {}
  report.renderers = renderers;
  report.runtimeReady = report.package.ready && report.node.supported
    && report.codex.reachable && report.taskboard.reachable && report.assetConsole.reachable
    && renderers.length > 0 && renderers.every((renderer) => renderer.ready);
}

if (options.json) process.stdout.write(`${JSON.stringify(report)}\n`);
else {
  process.stdout.write(`AIYOUcodex package: ${report.package.ready ? "ready" : "incomplete"}\n`);
  process.stdout.write(`Taskboard: ${report.package.taskboardVersion || "missing"} (${report.taskboard.reachable ? "running" : "stopped"})\n`);
  process.stdout.write(`Codex CDP: ${report.codex.reachable ? "reachable" : "not running"}\n`);
  process.stdout.write(`Asset Console: ${report.assetConsole.packaged ? "packaged" : "missing"} (${report.assetConsole.reachable ? "running" : "stopped"})\n`);
  process.stdout.write(`Node.js: ${report.node.version} (${report.node.supported ? "supported" : "unsupported"})\n`);
  if (options.strict) {
    process.stdout.write(`Runtime readiness: ${report.runtimeReady ? "ready" : "NOT READY"} (${report.renderers.length} windows checked)\n`);
    for (const renderer of report.renderers) if (!renderer.ready) process.stdout.write(`Renderer: ${renderer.failures.join(", ")}\n`);
  }
  if (missing.length) process.stdout.write(`Missing: ${missing.join(", ")}\n`);
}
if (!report.package.ready || !report.node.supported || (options.strict && !report.runtimeReady)) process.exitCode = 1;

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { TASKBOARD_VERSION, createRuntimePlan } from "../lib/runtime-plan.mjs";

test("runtime starts the sidebar, pinned Taskboard, and Asset Console together", () => {
  const root = "/tmp/codex-sidebar";
  const plan = createRuntimePlan({
    root,
    nodePath: "/usr/local/bin/node",
    port: 9231,
    platform: "darwin",
    home: "/Users/tester",
    environment: {},
  });

  assert.equal(TASKBOARD_VERSION, "0.2.0-codexoptimiz.20260831");
  assert.equal(plan.children.length, 3);
  assert.deepEqual(plan.children[0].args, [path.posix.join(root, "scripts", "injector.mjs"), "--port", "9231", "--watch"]);
  assert.deepEqual(plan.children[1].args, [
    path.posix.join(root, "vendor", "codex-taskboard", "scripts", "codex-injector.mjs"),
    "--port", "9231", "--watch", "--attach-existing",
  ]);
  assert.equal(plan.children[1].env.CODEX_TASKBOARD_HOST, "127.0.0.1");
  assert.equal(plan.children[1].env.CODEX_TASKBOARD_PORT, "47823");
  assert.equal(plan.children[1].env.CODEX_TASKBOARD_VERSION, TASKBOARD_VERSION);
  assert.equal(plan.children[1].env.CODEX_TASKBOARD_MANAGE_SERVICE, "1");
  assert.equal(
    plan.children[1].env.CODEX_TASKBOARD_DATA_DIR,
    "/Users/tester/Library/Application Support/Codex Sidebar Enhancer Data/Taskboard",
  );
  assert.deepEqual(plan.children[2].args, [
    path.posix.join(root, "vendor", "codex-workspace-enhancer", "asset-browser", "server.js"),
  ]);
  assert.equal(plan.children[2].env.PORT, "5177");
});

test("Windows Taskboard data remains outside the replaceable installation directory", () => {
  const root = "C:\\Users\\tester\\AppData\\Local\\Codex Sidebar Enhancer";
  const plan = createRuntimePlan({
    root,
    nodePath: "C:\\runtime\\node.exe",
    port: 9231,
    platform: "win32",
    home: "C:\\Users\\tester",
    localAppData: "C:\\Users\\tester\\AppData\\Local",
    environment: {},
  });

  const dataDir = plan.children[1].env.CODEX_TASKBOARD_DATA_DIR;
  assert.equal(plan.children.length, 5);
  assert.equal(plan.children[2].name, 'reset-monitor');
  assert.equal(plan.children[2].args[0], path.win32.join(root, 'scripts', 'reset-monitor-worker.mjs'));
  const screenshot = plan.children.find(child => child.name === "screenshot-menu");
  assert.match(screenshot.command, /\\WindowsPowerShell\\v1\.0\\powershell\.exe$/i);
  assert.equal(screenshot.entryPath, path.win32.join(root, "windows", "screenshot-menu.ps1"));
  assert.deepEqual(screenshot.args.slice(-6), ["-File", screenshot.entryPath, "-OwnerProcessId", String(process.pid), "-NodePath", plan.children[0].command]);
  assert.equal(dataDir, "C:\\Users\\tester\\AppData\\Local\\CodexSidebarEnhancer\\Data\\Taskboard");
  assert.equal(dataDir.startsWith(root), false);
});

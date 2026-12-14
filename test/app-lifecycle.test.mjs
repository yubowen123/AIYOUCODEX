import assert from "node:assert/strict";
import test from "node:test";
import { createAppLifecycleController } from "../lib/app-lifecycle.mjs";
import { createDesktopAppRuntime } from "../lib/desktop-runtime.mjs";

test("shortcut settings query the tray, merge duplicate edits and never invoke the picker", async () => {
  for (const platform of ["darwin", "win32"]) {
    const calls = [];
    const status = {shortcut:"Ctrl + Shift + A",active:true,configuring:false};
    const desktopRuntime = createDesktopAppRuntime({platform,execFileAsync: async (bin,args) => {
      calls.push([bin,args]); return {stdout:JSON.stringify(status)};
    }});
    const controller = createAppLifecycleController({platform,desktopRuntime});
    assert.throws(() => controller.request({action:"screenshot-configure",shortcut:"invalid"}));
    assert.deepEqual(await controller.request({action:"screenshot-status"}),status);
    const edit = controller.request({action:"screenshot-configure"});
    assert.equal(controller.request({action:"screenshot-configure"}),edit);
    assert.deepEqual(await edit,status);
    assert.deepEqual(calls.map(([,args])=>args.at(-1)), platform === "darwin"
      ? ["--shortcut-status","--configure-shortcut"] : ["-ShortcutStatus","-ConfigureShortcut"]);
  }
});

test("screenshot requests the native editor once and rejects extra inputs", async () => {
  for (const platform of ["darwin", "win32"]) {
    const calls = [];
    const desktopRuntime = createDesktopAppRuntime({ platform, execFileAsync: async (...args) => { calls.push(args); return {stdout: JSON.stringify({opened:true})}; } });
    const controller = createAppLifecycleController({ platform, desktopRuntime });
    assert.throws(() => controller.request({ action: "screenshot", path: "/tmp/file" }));
    const one = controller.request({ action: "screenshot", requestId: "one" });
    assert.equal(controller.request({ action: "screenshot", requestId: "two" }), one);
    assert.deepEqual(await one, { opened: true });
    assert.equal(calls.length, 1);
    const [bin, args] = calls[0];
    if (platform === "darwin") {
      assert.match(bin, /AIYOUcodexScreenshotMenu$/);
      assert.deepEqual(args, ["--capture-region"]);
    } else {
      assert.match(bin, /powershell\.exe$/i);
      assert.match(args.at(-2), /screenshot-menu\.ps1$/);
      assert.equal(args.at(-1), "-CaptureRegion");
    }
    assert.equal(controller.shouldRecover(null), true);
  }
});

test("canceling a screenshot is quiet and a picker error permits another attempt", async () => {
  let attempt = 0;
  const desktopRuntime = createDesktopAppRuntime({ platform: "darwin", execFileAsync: async (bin,args) => {
    if (args[0] === "--capture-region") throw Object.assign(new Error("old helper"), {code:64});
    assert.equal(bin, "/usr/sbin/screencapture");
    assert.ok(args.includes("-i") && args.includes("-c"));
    if (++attempt === 1) throw Object.assign(new Error("cancel"), {code: 1, stderr: ""});
    if (attempt === 2) throw new Error("permission denied");
  } });
  const controller = createAppLifecycleController({ platform: "darwin", desktopRuntime });
  assert.deepEqual(await controller.request({action: "screenshot"}), {canceled: true});
  await assert.rejects(controller.request({action: "screenshot"}), /截图权限/);
  assert.deepEqual(await controller.request({action: "screenshot"}), {opened: true});
});

test("translation settings cannot accept screenshot data, executable paths or translation input", async () => {
  const calls = [];
  const runtime = {screenshotTranslation(install) { calls.push(install); return {state:install ? "installing" : "missing"}; }};
  const controller = createAppLifecycleController({platform:"darwin",desktopRuntime:runtime});
  for (const action of ["screenshot-translation-status","screenshot-translation-install"]) {
    for (const extra of [{path:"file"},{text:"private"},{url:"https://example.org"},{image:"data:"}]) {
      assert.throws(() => controller.request({action,...extra}), /截屏翻译设置/);
    }
    await controller.request({action,requestId:"demo"});
  }
  assert.deepEqual(calls,[false,true]);
});

test("lost acknowledgement does not start a second capture", async () => {
  for (const platform of ["darwin","win32"]) {
    let calls = 0;
    const desktopRuntime = createDesktopAppRuntime({platform,execFileAsync:async () => {
      calls++;
      throw Object.assign(new Error("timeout"),{code:1,killed:true});
    }});
    await assert.rejects(desktopRuntime.openScreenshotPicker(), /timeout/);
    assert.equal(calls,1);
  }
});

const host = { pid: 42, appPath: "/Applications/Codex.app", bundleId: "com.openai.codex", debuggingPort: 9231 };

test("one exit serves concurrent windows and suppresses recovery until an explicitly reopened host", async () => {
  let current = host;
  let release;
  const calls = [];
  const controller = createAppLifecycleController({ platform: "darwin", desktopRuntime: {
    readProcess: async () => current,
    quit: async app => { calls.push(app); await new Promise(resolve => { release = resolve; }); current = null; },
  } });
  assert.deepEqual(controller.request({ action: "snapshot" }), { supported: true });
  const first = controller.request({ action: "quit", pid: 99999, appPath: "/other/app" });
  const second = controller.request({ action: "quit" });
  await Promise.resolve();
  assert.equal(controller.shouldRecover(host), false);
  assert.equal(controller.shouldRecover(null), false);
  assert.deepEqual(calls, [host]);
  release();
  assert.deepEqual(await first, { closed: true });
  assert.deepEqual(await second, { closed: true });
  assert.deepEqual(await controller.request({ action: "quit" }), { closed: true });
  assert.equal(calls.length, 1);
  current = { ...host, pid: 84 };
  await controller.observeRunningHost();
  assert.equal(controller.shouldRecover(current), true);
});

test("native quit errors allow retry and restore ordinary recovery", async () => {
  let current = host;
  let calls = 0;
  const controller = createAppLifecycleController({ platform: "darwin", desktopRuntime: {
    readProcess: async () => current,
    quit: async () => { if (++calls === 1) throw new Error("native close failed"); current = null; },
  } });
  await assert.rejects(controller.request({ action: "quit" }), { code: "APP_EXIT_ERROR" });
  assert.equal(controller.shouldRecover(host), true);
  assert.deepEqual(await controller.request({ action: "quit" }), { closed: true });
  assert.equal(calls, 2);
});

test("canceled native quit reports that the app is still running", async () => {
  let calls = 0;
  const controller = createAppLifecycleController({ platform: "win32", attempts: 2, wait: async () => {}, desktopRuntime: {
    readProcess: async () => host, quit: async () => { calls += 1; },
  } });
  await assert.rejects(controller.request({ action: "quit" }), /应用尚未退出/);
  assert.equal(calls, 1);
  assert.equal(controller.shouldRecover(host), true);
});

test("unsupported platforms, missing hosts and another debug instance never trigger quit", async () => {
  let calls = 0;
  for (const [platform, current] of [["linux", host], ["darwin", null], ["win32", { ...host, debuggingPort: 9999 }], ["darwin", { ...host, debuggingPort: undefined }]]) {
    const controller = createAppLifecycleController({ platform, desktopRuntime: {
      readProcess: async () => current, quit: async () => { calls += 1; },
    } });
    await assert.rejects(controller.request({ action: "quit" }), { code: "APP_EXIT_ERROR" });
  }
  assert.equal(calls, 0);
});

test("an unrelated process appearing after native quit is left running", async () => {
  let current = host;
  const calls = [];
  const next = { ...host, pid: 100 };
  const controller = createAppLifecycleController({ platform: "win32", desktopRuntime: {
    readProcess: async () => current,
    quit: async app => { calls.push(app); current = next; },
  } });
  assert.deepEqual(await controller.request({ action: "quit" }), { closed: true });
  assert.deepEqual(calls, [host]);
  assert.equal(controller.shouldRecover(next), true);
  assert.throws(() => controller.request({ action: "restart" }), { code: "APP_EXIT_ERROR" });
});

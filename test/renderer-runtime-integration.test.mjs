import { PREPARE_NATIVE_STARTUP } from '../lib/native-startup.mjs';
import { WINDOW_TEARDOWN_EXPRESSION } from '../lib/enhancement-state.mjs';
import assert from "node:assert/strict";
import { readFile, access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import vm from "node:vm";
import test from "node:test";
import { readRendererSource, rendererSourceHash } from "../scripts/renderer-manifest.mjs";
import { connectCodexTarget } from "../scripts/cdp-client.mjs";
import { RENDERER_HEALTH_EXPRESSION, acceptDocumentHealth, canReuseRenderer } from "../lib/renderer-health.mjs";
import { connectFixtureBrowser, waitForBrowserState } from "./helpers/browser-state.mjs";
import { createMovieWorkspace } from "../lib/movie-workspace.mjs";
import { EfficiencyBridge } from "../lib/efficiency-bridge.mjs";
import { createSkillSearchController } from "../lib/skill-search.mjs";
import { createLayaDocumentSearch } from "../lib/laya-document-search.mjs";
import { SkillOrganizationBridge, createSkillOrganizationController } from "../lib/skill-organization.mjs";
import { registerRendererSource, evaluateRendererSource, removeRendererScripts } from "../lib/renderer-source.mjs";
import { guardEnhancementSource, ENHANCEMENT_TEARDOWN_EXPRESSION, ENHANCEMENT_RESUME_EXPRESSION } from '../lib/enhancement-state.mjs';

const injectorSource = await readFile(new URL("../scripts/injector.mjs", import.meta.url), "utf8");

function productionFunction(name) {
  const match = new RegExp(`(?:async )?function ${name}\\(`).exec(injectorSource);
  assert.ok(match, `Production function ${name} exists`);
  const rest = injectorSource.slice(match.index);
  const next = /\n(?:async )?function /g;
  next.lastIndex = rest.indexOf("{") + 1;
  const end = next.exec(rest)?.index ?? rest.indexOf('\nfor (const signal');
  assert.ok(end > 0, `Bounded production function ${name}`);
  return rest.slice(0, end);
}

const candidates = [process.env.AIYOUCODEX_TEST_BROWSER,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium",
  ...[process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean)
    .map((root) => path.join(root, "Google/Chrome/Application/chrome.exe"))].filter(Boolean);
let executable;
for (const candidate of candidates) { try { await access(candidate); executable = candidate; break; } catch {} }
const requireBrowser = process.env.AIYOUCODEX_REQUIRE_BROWSER === "1";

test("production attach and delivery survive CDP reconnect; real document reload replays snapshot, history and keepalive", {
  timeout: 60_000,
  skip: !executable && !requireBrowser && "Set AIYOUCODEX_TEST_BROWSER for renderer integration coverage",
}, async (t) => {
  assert.ok(executable, "Required isolated browser is unavailable");
  const profile = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || tmpdir(), "aiyoucodex-runtime-regression-"));
  const fixture = `<style>body{margin:0;display:flex;height:100vh}aside{width:240px;flex:none}main{flex:1;min-width:0;height:100vh}</style><title>Fixture</title><aside id="app-shell-sidebar"><nav><div><div><button class="sidebar-item"><span class="text-fade-truncate">新对话</span></button><button>+</button></div></div><div data-app-action-sidebar-scroll><div><section data-app-action-sidebar-section-heading="项目"><header><button data-app-action-sidebar-section-toggle aria-expanded="true">项目</button></header><div data-app-action-sidebar-thread-row data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-id="11111111-1111-4111-8111-111111111111" data-app-action-sidebar-thread-title="Fixture thread">Fixture thread</div></section></div></div></nav></aside><main></main>`;
  const server = createServer((request, response) => {
    response.setHeader("content-type", "text/html;charset=utf-8");
    const pathname = new URL(request.url, 'http://fixture.test').pathname;
    response.end(pathname === "/panel" || pathname === "/arena"
      ? `<title>Local panel fixture</title><p>${pathname === "/arena" ? "Arena" : "Asset"} fixture</p><script>const key=new URL(location.href).searchParams.get('aiyou_loading_key');if(key)parent.postMessage({type:'aiyoucodex:module-ready',module:location.pathname==='/arena'?'arena':'asset',loadingKey:key},location.origin);</script>` : fixture);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = spawn(executable, ["--headless=new", "--no-sandbox", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const clients = new Set();
  t.after(async () => {
    for (const client of clients) client.close();
    browser.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => browser.once("exit", resolve)), delay(2000)]);
    if (browser.exitCode == null) browser.kill("SIGKILL");
    await new Promise((resolve) => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  // Own the navigated fixture target. The first Windows startup page can be a
  // different tab that never navigates to the command-line URL.
  const { client: inspect, target } = await connectFixtureBrowser({ browser, profile, url: origin });
  clients.add(inspect);
  const preloadErrors = [];
  inspect.on('Runtime.exceptionThrown', event => preloadErrors.push(event.exceptionDetails?.exception?.description || event.exceptionDetails?.text));
  await inspect.send('Runtime.enable');
  await waitForBrowserState(inspect, `location.origin===${JSON.stringify(origin)}&&document.readyState==='complete'&&!!document.querySelector('main')`, "Fixture navigation and native panel mount are ready before attach");
  // Native host DOM, fake clock and route, isolated browser storage. No user data.
  await t.test('cold start, empty workspace, recovery and a late error respect the native page', async () => {
    const states = await inspect.evaluate(`((location) => {
      let now = 1, clicks = 0;
      const performance = {now: () => now, timeOrigin: 1};
      const next = () => ${PREPARE_NATIVE_STARTUP};
      const health = () => ${RENDERER_HEALTH_EXPRESSION};
      const reset = () => {
        delete window.__aiyouNativeStartup;
        delete window.__codexConversationPreviewInjection__;
        delete window.__AIYOUCODEX_ENHANCEMENT_DISABLED__;
        sessionStorage.removeItem('aiyoucodex.native-recovery.v1');
      };
      const result = [];
      const step = ms => { now += ms; result.push(next()); };
      const sidebar = document.getElementById('app-shell-sidebar');
      sidebar.hidden = true;
      const box = document.createElement('section');
      box.className = 'bg-surface-recovery';
      box.style.cssText = 'position:fixed;inset:0';
      box.innerHTML = '<img draggable="false"><div role="alert"><h1>ChatGPT 遇到了问题</h1><p>出了点问题。请稍后重试。</p></div><button>前往首页</button>';
      box.querySelector('button').onclick = () => { clicks++; };
      const chat = document.createElement('div');
      chat.dataset.messageId = 'test';
      document.body.append(chat);
      try {
        step(0);
        chat.append(box);
        step(800);
        const empty = document.createElement('nav');
        empty.style.height = '20px';
        empty.dataset.sidebarNavigationRoot = '';
        chat.append(empty);
        step(50);
        step(400);
        step(600);
        result.push(clicks, health().native);
        document.body.append(box);
        window.__codexConversationPreviewInjection__ = {getHealth: () => ({ready:true})};
        result.push(health().alive);
        step(1);
        ${WINDOW_TEARDOWN_EXPRESSION};
        step(500);
        step(200);
        step(1200);
        result.push(clicks);
        box.remove();
        step(1);
        result.push(localStorage.getItem('aiyoucodex.enhancement.disabled'));
        delete window.__aiyouNativeStartup;
        document.body.append(box);
        step(1); step(1000);
        result.push(clicks);
        reset();
        step(1); step(800);
        box.remove();
        step(10); step(1500); step(2600);
        document.body.append(box);
        step(46000); step(800);
        result.push(clicks);
        reset();
        now = 100;
        step(0); step(48000);
        result.push(clicks);
        return result;
      } finally {
        reset(); box.remove(); chat.remove(); sidebar.hidden = false;
      }
    })({protocol:'app:',hostname:'-',pathname:'/index.html'})`);
    assert.deepEqual(states, [
      'waiting','waiting','settling','settling','ready',0,'ready',false,
      'quarantine','boundary','recovering','boundary',1,'native-only',null,
      'boundary','boundary',1,'boundary','recovering','settling','settling','ready',
      'quarantine','boundary',2,'boundary','boundary',2,
    ]);
  });
  const shortcutLoaded = `(()=>{const frame=document.querySelector('iframe[data-codex-custom-shortcut-frame]');return !!frame&&frame.contentDocument?.readyState==='complete'&&frame.contentWindow.location.href===${JSON.stringify(`${origin}/panel`)}})()`;
  const assetVisible = "!!document.getElementById('codex-asset-console-frame')&&!document.getElementById('codex-asset-console-page').hidden";
  const assetLoaded = `(()=>{const frame=document.getElementById('codex-asset-console-frame'),page=document.getElementById('codex-asset-console-page');return !!frame&&!page.hidden&&page.dataset.state==='ready'&&frame.contentDocument?.readyState==='complete'&&new URL(frame.contentWindow.location.href).pathname==='/panel'})()`;
  const oversizedThemeSource = "/*" + "x".repeat(106 * 1024 * 1024) + "*/window.__fixtureLargeTheme=true;";
  const shortcuts = [{ id: "local-fixture", name: "Local fixture", url: `${origin}/panel`, icon: "link", openMode: "internal", keepAlive: true }];
  const catalog = [{ projectId: "fixture-project", projectName: "Fixture project", threadId: "11111111-1111-4111-8111-111111111111", title: "Fixture thread", updatedAt: "2026-09-05T10:00:00Z" }];
  const history = { ...catalog[0], totalCount: 1, sourceSize: 100,
    messages: [{ id: "fixture-message", role: "user", text: "Synthetic history fixture", timestamp: "2026-09-05T10:00:00Z" }] };
  const conversationFolders = Object.freeze({ fixtureOnly: true });
  const folderSyncCalls = [];
  const exitRequests = [];
  let releaseExitResponse;
  const fixtureLayaRuntime = { request: async (_action, items) => ({ items: items.map(item => ({ id: item.id, choice: "related" })) }) };
  // Real workspaces have separate browser coverage. Track the CDP bindings
  // here without opening a project or a model service in this process.
  const workspaceEvents = [];
  const workspace = name => ({
    bridge({ assetConsoleBridge, readContext }) {
      assert.equal(typeof assetConsoleBridge.install, "function");
      assert.equal(typeof readContext, "function");
      return {
        install(client) {
          assert.ok(clients.has(client));
          workspaceEvents.push(name + ":install");
        },
        dispose() { workspaceEvents.push(name + ":dispose"); },
      };
    },
  });
  const context = vm.createContext({
    canvasRuntime: workspace("canvas"),
    previzRuntime: workspace("previz"),
    connectCodexTarget: async (entry) => { const client = await connectCodexTarget(entry); clients.add(client); return client; },
    // Only external asset-service I/O is excluded from this renderer lifecycle test.
    createAssetConsoleBridge: () => ({ install: async () => {}, dispose: async () => {} }),
    // Filesystem effects are exercised separately in conversation-folders.test;
    // this VM must still verify that production attach wires the same store.
    conversationFolders,
    syncConversationFolders: async (...args) => { folderSyncCalls.push(args); },
    createMovieWorkspace,
    createEfficiencyController: (options) => {
      assert.equal(options.conversationFolders, conversationFolders);
      return { snapshot: async () => ({ version: 0 }), request: async () => ({ version: 0 }) };
    }, EfficiencyBridge, SkillOrganizationBridge, createSkillOrganizationController,
    skillOrganizationStore: { read: async () => ({ version: 0, groups: [], assignments: {} }) },
    skillProvenance: { trace: async () => ({ status: "unassociated" }) },
    SCRIPT_ID_GLOBAL: "__CODEX_CONVERSATION_PREVIEW_SCRIPT_IDENTIFIER__",
    root: path.resolve("."),
    readRendererSource: root => readRendererSource(root, async () => oversizedThemeSource),
    rendererSourceHash,
    claudeController: { request: async () => ({ available: false }) },
    CLAUDE_BINDING: "__AIYOUCODEX_CLAUDE_REQUEST__",
    agentWorkspace: { request: async () => ({ agents: [], receipts: [], version: 0 }) },
    AGENT_BINDING: "__AIYOUCODEX_AGENT_REQUEST__",
    openChatCutReady: Promise.resolve(), openChatCutOwnerTargetId: "",
    openChatCutController: { handle: async () => ({ state: "not-installed", installed: false }) },
    layaSearchController: { snapshot: () => ({ ready: false, enabled: false }), request: async () => ({ status: { ready: false, enabled: false } }) },
    LAYA_SEARCH_BINDING: "__AIYOUCODEX_LAYA_SEARCH_REQUEST__",
    createSkillSearchController, localLayaRuntime: fixtureLayaRuntime,
    layaLibrarySearch: createLayaDocumentSearch({ runtime: fixtureLayaRuntime }),
    APP_LIFECYCLE_BINDING: "__AIYOUCODEX_APP_REQUEST__",
    enhancementClosing: false, isEnhancementEnabled: async () => true,
    guardEnhancementSource, ENHANCEMENT_TEARDOWN_EXPRESSION, ENHANCEMENT_RESUME_EXPRESSION,
    enhancementController: { request: async () => ({ supported: true, enabled: true }) },
    deepSeekSettingsController: {request: async () => ({configured: false, source: null, fileConfigured: false, environmentOverrides: false})},
    appLifecycleController: { request: payload => {
      if (payload.action === "snapshot") return { supported: true };
      if (payload.action === "screenshot-status") return {shortcut:"Ctrl + Shift + Q",active:true,configuring:false};
      if (payload.action === "screenshot-translation-status") return {state:"ready",message:"Offline fixture"};
      exitRequests.push(payload.action);
      return new Promise((resolve, reject) => { releaseExitResponse = { resolve, reject }; });
    } },
    readManagedShortcuts: async () => shortcuts, createHash,
    readResetNotice: async () => ({ checkStatus: "never", active: null }),
    readRemoteCatalog: async () => [],
    readNativeExecutionStates: async () => [],
    resetMonitorController: { snapshot: async () => ({ available: false }), request: async () => ({ available: false }) },
    RESET_MONITOR_BINDING: "__aiyoucodexResetMonitorRequest__",
    process: { stdout: { write() {} }, stderr: { write() {} } },
    registerRendererSource, evaluateRendererSource, removeRendererScripts,
    PREPARE_NATIVE_STARTUP, WINDOW_TEARDOWN_EXPRESSION, RENDERER_HEALTH_EXPRESSION, acceptDocumentHealth, canReuseRenderer,
    repository: { readRecentCatalog: async () => catalog, readPinnedThreadIds: async () => [],
      readInterruptedCatalog: async () => [], readMany: async () => [], readUsage: async () => ({}), readConversationHistory: async () => history,
      resolveEfficiencyThread: async () => null },
    readInstalledSkillCatalog: async () => [], readActiveTaskThreads: async () => ({ activeThreadIds: [] }),
    presentCardPreview: (value) => value, presentRateLimit: () => ({ available: true, text: "本周剩余 42%", remainingPercent: 42 }),
    skillCatalogCache: new Map(),
  });
  for (const name of ["attachTarget", "disposeRendererSession", "ensurePersistentManagedShortcuts",
    "readActiveConversationContext", "readCachedSkillCatalog", "pushConversationHistory", "pushPreviews"]) {
    vm.runInContext(productionFunction(name), context);
  }
  const installDeliveryCounters = async () => inspect.evaluate(`(()=>{const api=window.__codexConversationPreviewInjection__;window.__fixtureDeliveries={snapshot:0,history:0,destroy:0};for(const [method,key]of [['setSnapshot','snapshot'],['setConversationHistory','history'],['destroy','destroy']]){const original=api[method];api[method]=(...args)=>{window.__fixtureDeliveries[key]+=1;return original(...args)}}})()`);
  let session = await context.attachTarget(target);
  assert.equal(await inspect.evaluate("window.__fixtureLargeTheme"), true, "Oversized theme loads without breaking renderer attachment");
  // Exercise the System group with native input events; the controller is
  // isolated so the actual browser/working conversation stays open.
  await inspect.evaluate("window.__codexConversationPreviewInjection__.openShortcutSettings()");
  await waitForBrowserState(inspect, "document.querySelector('[data-deepseek-status]')?.textContent.includes('未配置')", "Production attachment wires the DeepSeek settings bridge");
  await waitForBrowserState(inspect, "document.querySelector('[data-aiyou-screenshot-key]')?.textContent==='Ctrl + Shift + Q'", "Settings receives the native shortcut state");
  await waitForBrowserState(inspect, "document.querySelector('[data-aiyou-shot-translation]')?.dataset.state==='ready'", "Production attachment delivers the local translation state");
  assert.equal(await inspect.evaluate("document.querySelector('[data-aiyou-app-quit]').getClientRects().length"), 0);
  await inspect.evaluate("document.querySelector('[data-aiyou-settings-category=system]').click()");
  await waitForBrowserState(inspect, "!!document.querySelector('[data-aiyou-app-quit]')&&!document.querySelector('[data-aiyou-app-quit]').disabled", "Exit button ready");
  async function clickExit() {
    const point = await inspect.evaluate(`(()=>{const button=document.querySelector('[data-aiyou-app-quit]');button.scrollIntoView({block:'center'});const r=button.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await inspect.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await inspect.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }
  for (const width of [1440, 390]) {
    await inspect.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await inspect.evaluate(`(()=>{const b=document.querySelector('[data-aiyou-app-quit]');b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return r.width>0&&r.x>=0&&r.right<=innerWidth&&r.y>=0&&r.bottom<=innerHeight})()`), true);
  }
  await inspect.send("Emulation.clearDeviceMetricsOverride");
  await clickExit(); await clickExit();
  await waitForBrowserState(inspect, "document.querySelector('[data-aiyou-app-quit]').disabled", "Pending exit disables repeat clicks");
  assert.deepEqual(exitRequests, ["quit"]);
  releaseExitResponse.reject(Object.assign(new Error("退出测试失败，可重试"), { code: "APP_EXIT_ERROR" }));
  await waitForBrowserState(inspect, "!document.querySelector('[data-aiyou-app-quit]').disabled&&document.querySelector('[data-aiyou-app-message]').textContent.includes('可重试')", "Failed exit permits retry");
  assert.equal(await inspect.evaluate("document.querySelector('[data-aiyou-enhancement-disable]').disabled"), false, 'A canceled exit also restores the independent plugin control');
  await clickExit();
  // Browser input acknowledgement precedes delivery of the async binding event.
  // Wait for the actual controller request, rather than assuming the CDP reply
  // means Node has already received it on a separate connection.
  const exitDeadline = Date.now() + 3000;
  while (exitRequests.length < 2 && Date.now() < exitDeadline) await delay(10);
  assert.deepEqual(exitRequests, ["quit", "quit"]);
  releaseExitResponse.resolve({ closed: true });
  await waitForBrowserState(inspect, "document.querySelector('[data-aiyou-app-message]').textContent==='应用已退出。'", "Successful exit acknowledgement");
  await inspect.evaluate("document.getElementById('codex-sidebar-shortcut-settings-dialog').close()");
  assert.equal(await inspect.evaluate("typeof window.__AIYOUCODEX_CLAUDE_REQUEST__"), "function", "Claude bridge attaches in the native default world");
  assert.equal(await inspect.evaluate("typeof window.__AIYOUCODEX_AGENT_REQUEST__"), "function", "Agent migration bridge attaches in the native default world");
  await installDeliveryCounters();
  // The real watcher retries when a native mount is temporarily unavailable.
  // Verify that it does not incorrectly acknowledge readiness on that attempt.
  await inspect.evaluate("window.__fixtureDetachedMain=document.querySelector('main');window.__fixtureDetachedMain.remove()");
  await context.ensurePersistentManagedShortcuts(session);
  assert.equal(session.persistentShortcutReady.size, 0, "No mount must leave keepalive eligible for a watcher retry");
  await inspect.evaluate("document.body.appendChild(window.__fixtureDetachedMain)");
  await context.ensurePersistentManagedShortcuts(session);
  assert.equal(session.persistentShortcutReady.size, 1, "Watcher retry mounts and acknowledges the persistent shortcut");
  await context.pushPreviews(session);
  assert.equal(folderSyncCalls.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(folderSyncCalls[0][0])), catalog);
  assert.equal(folderSyncCalls[0][1], null, "Unresolved tasks must not invent a folder binding");
  await waitForBrowserState(inspect, shortcutLoaded, "Persistent shortcut loads its actual document before recording navigation identity");
  assert.deepEqual(await inspect.evaluate("window.__fixtureDeliveries"), { snapshot: 1, history: 1, destroy: 0 });
  const first = await inspect.evaluate(`(()=>{const f=document.querySelector('iframe[data-codex-custom-shortcut-frame]');window.__fixtureOriginalFrame=f;return {epoch:window.__codexConversationPreviewInjection__.getHealth().documentEpoch,origin:f.contentWindow.performance.timeOrigin}})()`);
  await context.pushPreviews(session);
  assert.deepEqual(await inspect.evaluate("window.__fixtureDeliveries"), { snapshot: 1, history: 1, destroy: 0 }, "Same document hashes suppress duplicate delivery");
  await context.disposeRendererSession(session);
  session = await context.attachTarget(target);
  assert.deepEqual(workspaceEvents, [
    "canvas:install", "previz:install", "canvas:dispose", "previz:dispose",
    "canvas:install", "previz:install",
  ]);
  const afterReconnect = await inspect.evaluate(`(()=>{const f=document.querySelector('iframe[data-codex-custom-shortcut-frame]');return {epoch:window.__codexConversationPreviewInjection__.getHealth().documentEpoch,sameFrame:f===window.__fixtureOriginalFrame,origin:f.contentWindow.performance.timeOrigin,counts:window.__fixtureDeliveries}})()`);
  assert.equal(afterReconnect.epoch, first.epoch);
  assert.equal(afterReconnect.sameFrame, true);
  assert.equal(afterReconnect.origin, first.origin);
  assert.equal(afterReconnect.counts.destroy, 0, "Actual production attach must reuse a matching source hash without destroy");
  await context.ensurePersistentManagedShortcuts(session);
  await context.pushPreviews(session);
  const beforeReload = { epoch: session.documentEpoch, snapshot: session.deliveredSnapshotHash, history: session.deliveredHistoryKey };
  assert.ok(beforeReload.snapshot && beforeReload.history);
  assert.equal(session.persistentShortcutReady.size, 1);
  await inspect.send("Page.enable");
  await inspect.send("Page.reload", { ignoreCache: true });
  let reloaded;
  for (let index = 0; index < 60; index += 1) {
    try { reloaded = await inspect.evaluate(RENDERER_HEALTH_EXPRESSION); } catch {}
    if (reloaded?.alive && reloaded.documentEpoch !== beforeReload.epoch
      && await inspect.evaluate("document.readyState==='complete'")) break;
    await delay(50);
  }
  assert.equal(reloaded?.alive, true, `Registered production source starts in the new document: ${JSON.stringify(preloadErrors)}`);
  assert.notEqual(reloaded.documentEpoch, beforeReload.epoch);
  assert.equal(acceptDocumentHealth(session, reloaded), true);
  assert.equal(session.deliveredSnapshotHash, "");
  assert.equal(session.deliveredHistoryKey, "");
  assert.equal(session.persistentShortcutReady.size, 0);
  await installDeliveryCounters();
  await context.ensurePersistentManagedShortcuts(session);
  await context.pushPreviews(session);
  assert.deepEqual(await inspect.evaluate("window.__fixtureDeliveries"), { snapshot: 1, history: 1, destroy: 0 }, "Unchanged repository data must be replayed into the new document");
  assert.equal(session.deliveredSnapshotHash, beforeReload.snapshot);
  assert.equal(session.deliveredHistoryKey, beforeReload.history);
  assert.equal(session.persistentShortcutReady.size, 1);
  assert.equal(await inspect.evaluate("!!document.querySelector('iframe[data-codex-custom-shortcut-frame]')"), true);
  await inspect.evaluate(`(()=>{const ownMount=document.createElement('main');ownMount.id='fixture-asset-mount';document.querySelector('main').before(ownMount);window.codexSidebarOpenAssetConsole=()=>{};const api=window.__codexConversationPreviewInjection__;api.setAssetConsole({available:true,mode:'embedded'});api.openAssetConsolePanel();api.setAssetConsolePanel({state:'ready',url:${JSON.stringify(`${origin}/panel`)}});window.__fixtureAssetFrame=document.getElementById('codex-asset-console-frame');api.refresh();})()`);
  await waitForBrowserState(inspect, assetLoaded, "Asset document is loaded before testing its mount lifecycle");
  assert.equal(await inspect.evaluate("window.__fixtureAssetFrame===document.getElementById('codex-asset-console-frame')&&!document.getElementById('codex-asset-console-page').hidden"), true,
    "Ordinary sidebar refresh must not close or replace the asset panel");
  await inspect.evaluate(`(()=>{const notice=document.createElement('button');notice.setAttribute('aria-label','关闭活动视图');document.querySelector('nav').appendChild(notice);window.__codexConversationPreviewInjection__.refresh();})()`);
  assert.equal(await inspect.evaluate("window.__fixtureAssetFrame===document.getElementById('codex-asset-console-frame')&&!document.getElementById('codex-asset-console-page').hidden"), true,
    "Native activity layout replaces sidebar sections without disposing the asset panel");
  await inspect.evaluate(`(()=>{window.__fixtureRecoveryActions=[];window.__privateFrameBefore=document.querySelector('iframe[data-codex-custom-shortcut-frame]');window.__assetContextBefore=window.__fixtureAssetFrame.contentWindow.performance.timeOrigin;window.codexSidebarOpenAssetConsole=(raw)=>{const action=JSON.parse(raw).action;window.__fixtureRecoveryActions.push(action);if(action==='open')queueMicrotask(()=>window.__codexConversationPreviewInjection__.setAssetConsolePanel({state:'ready',url:${JSON.stringify(`${origin}/panel`)}}));};const fresh=document.createElement('main');fresh.id='fixture-asset-mount';document.getElementById('fixture-asset-mount').replaceWith(fresh);})()`);
  await waitForBrowserState(inspect, assetLoaded, "Lost asset mount recovers through the production observer and bridge");
  const recovered = await inspect.evaluate(`(()=>{const page=document.getElementById('codex-asset-console-page');const frame=document.getElementById('codex-asset-console-frame');return {visible:!!page&&!page.hidden,parent:page?.parentElement?.id,newFrame:!!frame&&frame!==window.__fixtureAssetFrame,newContext:!!frame&&frame.contentWindow.performance.timeOrigin!==window.__assetContextBefore,actions:window.__fixtureRecoveryActions,privateUntouched:window.__privateFrameBefore===document.querySelector('iframe[data-codex-custom-shortcut-frame]')}})()`);
  assert.deepEqual(recovered, { visible: true, parent: "fixture-asset-mount", newFrame: true, newContext: true, actions: ["open"], privateUntouched: true },
    "A replaced native mount locally rebuilds the lost asset context without disturbing another panel");
  await inspect.evaluate(`(()=>{document.querySelector('#codex-asset-console-page .codex-asset-console-close').click();const fresh=document.createElement('main');fresh.id='fixture-asset-mount';document.getElementById('fixture-asset-mount').replaceWith(fresh);})()`);
  await delay(180);
  assert.deepEqual(await inspect.evaluate("window.__fixtureRecoveryActions"), ["open", "close"], "Closed assets must not be reopened by a host layout update");
  assert.equal(await inspect.evaluate("!!document.getElementById('codex-asset-console-frame')"), false);
  await inspect.evaluate("window.__codexConversationPreviewInjection__.openAssetConsolePanel()");
  await waitForBrowserState(inspect, assetVisible, "Explicit reopen repairs the detached closed asset panel");
  assert.equal(await inspect.evaluate("!!document.getElementById('codex-asset-console-frame')&&!document.getElementById('codex-asset-console-page').hidden"), true,
    "An explicit reopen repairs a detached closed panel instead of returning a dead reference");

  const intentKey = "aiyoucodex:asset-console-open:v1";
  const reloadIsolatedDocument = async () => {
    const oldEpoch = await inspect.evaluate("window.__codexConversationPreviewInjection__.getHealth().documentEpoch");
    await inspect.send("Page.reload", { ignoreCache: true });
    let health;
    for (let index = 0; index < 80; index += 1) {
      try { health = await inspect.evaluate(RENDERER_HEALTH_EXPRESSION); } catch {}
      if (health?.alive && health.documentEpoch !== oldEpoch
        && await inspect.evaluate("document.readyState==='complete'")) break;
      await delay(50);
    }
    assert.equal(health?.alive, true, "Actual registered source recovers in the isolated reloaded document");
    assert.notEqual(health.documentEpoch, oldEpoch);
  };
  const connectFixtureAssetBridge = async () => inspect.evaluate(`(()=>{
    window.__restoredAssetActions=[];
    window.codexSidebarOpenAssetConsole=(raw)=>{
      const action=JSON.parse(raw).action;window.__restoredAssetActions.push(action);
      if(action==='open')queueMicrotask(()=>window.__codexConversationPreviewInjection__.setAssetConsolePanel({state:'ready',url:${JSON.stringify(`${origin}/panel`)}}));
    };
    window.__codexConversationPreviewInjection__.setAssetConsole({available:true,mode:'embedded'});
  })()`);
  assert.equal(await inspect.evaluate(`JSON.parse(sessionStorage.getItem(${JSON.stringify(intentKey)})).open`), true);
  await reloadIsolatedDocument();
  await delay(120);
  assert.equal(await inspect.evaluate(assetVisible), false, "Reload must wait for a usable asset bridge before restoring");
  await connectFixtureAssetBridge();
  await waitForBrowserState(inspect, assetVisible, "Previously open asset panel restores after document reload");
  assert.equal(await inspect.evaluate(assetVisible), true, "An asset panel left open is restored after true document reload");
  assert.deepEqual(await inspect.evaluate("window.__restoredAssetActions"), ["open"]);
  await inspect.evaluate("window.__codexConversationPreviewInjection__.refresh();window.__codexConversationPreviewInjection__.setAssetConsole({available:true,mode:'embedded'});");
  await delay(150);
  assert.deepEqual(await inspect.evaluate("window.__restoredAssetActions"), ["open"], "Restore is one-shot, never a reopen loop");

  await inspect.evaluate("document.querySelector('#codex-asset-console-page .codex-asset-console-close').click()");
  assert.equal(await inspect.evaluate(`sessionStorage.getItem(${JSON.stringify(intentKey)})`), null, "A user close clears persistent visibility intent");
  await reloadIsolatedDocument();
  await connectFixtureAssetBridge();
  await delay(150);
  assert.equal(await inspect.evaluate(assetVisible), false);
  assert.deepEqual(await inspect.evaluate("window.__restoredAssetActions"), [], "An explicitly closed panel stays closed after reload");

  await inspect.evaluate("window.__codexConversationPreviewInjection__.openAssetConsolePanel()");
  await delay(60);
  await reloadIsolatedDocument();
  await inspect.evaluate(`(()=>{const taskboard=document.createElement('section');taskboard.id='codex-taskboard-page';taskboard.textContent='Newer user panel';document.querySelector('main').append(taskboard);const input=document.createElement('textarea');input.id='fixture-composer';document.body.append(input);input.focus()})()`);
  await connectFixtureAssetBridge();
  await delay(160);
  assert.equal(await inspect.evaluate(assetVisible), false);
  assert.deepEqual(await inspect.evaluate("window.__restoredAssetActions"), [], "A newly opened other panel wins over deferred restoration");
  assert.equal(await inspect.evaluate("!document.getElementById('codex-taskboard-page').hidden&&document.activeElement.id==='fixture-composer'"), true, "Restoration must neither close the user's newer panel nor steal chat focus");
  assert.equal(await inspect.evaluate(`sessionStorage.getItem(${JSON.stringify(intentKey)})`), null);
  await inspect.evaluate("document.getElementById('codex-taskboard-page').remove();window.__codexConversationPreviewInjection__.refresh()");
  await delay(120);
  assert.equal(await inspect.evaluate(assetVisible), false, "Cancelled restoration stays cancelled when the other panel closes");

  await inspect.evaluate("window.__codexConversationPreviewInjection__.openAssetConsolePanel()");
  await delay(60);
  await inspect.evaluate("window.__codexConversationPreviewInjection__.destroy()");
  assert.equal(await inspect.evaluate(`JSON.parse(sessionStorage.getItem(${JSON.stringify(intentKey)})).open`), true,
    "Source replacement cleanup is not a user close and must preserve the reload intent");
  await inspect.send("Page.reload", { ignoreCache: true });
  for (let index = 0; index < 80; index += 1) {
    try { if ((await inspect.evaluate(RENDERER_HEALTH_EXPRESSION))?.alive && await inspect.evaluate("document.readyState==='complete'")) break; } catch {}
    await delay(50);
  }
  await connectFixtureAssetBridge();
  await waitForBrowserState(inspect, assetVisible, "Renderer upgrade restores the previously open asset panel");
  assert.equal(await inspect.evaluate(assetVisible), true, "A renderer upgrade cleanup preserves the user's previously open panel");

  // Exercise the actual shortcut handlers with pointer input, not element.click:
  // hit-testing catches overlays that previously made panel controls unusable.
  await inspect.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await inspect.evaluate(`(()=>{
    document.querySelector('#codex-asset-console-page .codex-asset-console-close').click();
    const style=document.createElement('style');style.textContent='html,body{margin:0;width:100%;height:100%;overflow:hidden}body{display:flex}#app-shell-sidebar{width:400px;flex:0 0 400px;height:100%;overflow:auto}main{position:relative;display:flex;flex:1;min-width:0;height:100%}#fixture-chat{flex:1;min-width:0;height:100%}#fixture-native-toolbar{position:fixed;top:0;right:0;z-index:30;height:50px;width:120px;background:#eee}';document.head.append(style);
    const chat=document.createElement('div');chat.id='fixture-chat';chat.innerHTML='<textarea id="arena-test-composer">Draft stays here</textarea>';document.querySelector('main').prepend(chat);
    const native=document.createElement('button');native.id='fixture-native-toolbar';native.textContent='Native tools';document.body.append(native);
    window.__arenaActions=[];
    window.codexSidebarOpenAssetConsole=(raw)=>window.__arenaActions.push(JSON.parse(raw));
    window.__codexConversationPreviewInjection__.refresh();
  })()`);
  const arenaShortcut = '[data-codex-sidebar-shortcut-name="模型竞技场"]';
  const assetShortcut = '[data-codex-sidebar-shortcut-name="资产控制台"]';
  const closeButton = '#codex-asset-console-page .codex-asset-console-close';
  await waitForBrowserState(inspect, `!!document.querySelector(${JSON.stringify(arenaShortcut)})`, "Arena shortcut is rendered from the production catalogue");
  const names = await inspect.evaluate("Array.from(document.querySelectorAll('[data-codex-sidebar-shortcut-card]')).map(button=>button.dataset.codexSidebarShortcutName)");
  assert.equal(names.indexOf("模型竞技场"), names.indexOf("资产控制台") + 1, "Arena is immediately after Asset Console");
  const pointerClick = async (selector) => {
    const point = await inspect.evaluate(`(()=>{const button=document.querySelector(${JSON.stringify(selector)});button.scrollIntoView({block:'nearest',inline:'nearest'});const r=button.getBoundingClientRect();const x=r.left+r.width/2,y=r.top+r.height/2;const hit=document.elementFromPoint(x,y);return{x,y,width:r.width,height:r.height,hittable:button===hit||button.contains(hit),hit:hit?.id||hit?.className}})()`);
    assert.ok(point.width > 0 && point.height > 0 && point.hittable, `Control must receive pointer input: ${selector}; ${JSON.stringify(point)}`);
    await inspect.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
    await inspect.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x, y: point.y, button: "left", clickCount: 1 });
  };
  const deliver = (kind, route = kind === "arena" ? "/arena" : "/panel", state = "ready") => inspect.evaluate(`window.__codexConversationPreviewInjection__.setAssetConsolePanel(${JSON.stringify({ kind, state, url: `${origin}${route}` })})`);
  const frameLoaded = (kind) => `(()=>{const page=document.getElementById('codex-asset-console-page'),frame=document.getElementById('codex-asset-console-frame');return !!page&&!page.hidden&&page.dataset.module===${JSON.stringify(kind)}&&frame?.contentDocument?.readyState==='complete'&&frame.contentWindow.location.pathname===${JSON.stringify(kind === "arena" ? "/arena" : "/panel")}})()`;
  const actions = () => inspect.evaluate("window.__arenaActions.map(({action,kind})=>({action,kind}))");

  await pointerClick(arenaShortcut);
  assert.deepEqual(await actions(), [{ action: "open", kind: "arena" }], "A single pointer click requests Arena exactly once");
  await deliver("arena");
  await waitForBrowserState(inspect, frameLoaded("arena"), "Arena loads in the right-side panel");
  assert.equal(await inspect.evaluate("document.getElementById('codex-asset-console-frame').title"), "模型竞技场");
  await pointerClick(arenaShortcut);
  assert.equal(await inspect.evaluate("document.getElementById('codex-asset-console-page').hidden&&!document.getElementById('codex-asset-console-frame')"), true, "Second click closes the panel and removes its renderer");
  await deliver("arena");
  assert.equal(await inspect.evaluate("!!document.getElementById('codex-asset-console-frame')"), false, "A late ready callback cannot reopen a closed panel");

  await pointerClick(arenaShortcut);
  await deliver("arena");
  await waitForBrowserState(inspect, frameLoaded("arena"), "Arena reopens after explicit user click");
  await pointerClick(assetShortcut);
  assert.equal(await inspect.evaluate("document.getElementById('codex-asset-console-page').dataset.module==='asset'&&!document.getElementById('codex-asset-console-frame')"), true, "Switching modules detaches the old iframe before loading the new one");
  await deliver("arena");
  assert.equal(await inspect.evaluate("!!document.getElementById('codex-asset-console-frame')"), false, "Stale Arena readiness cannot populate Asset Console");
  await deliver("asset");
  await waitForBrowserState(inspect, frameLoaded("asset"), "Asset Console loads after switching");
  await pointerClick(arenaShortcut);
  await deliver("asset", "/panel", "error");
  assert.equal(await inspect.evaluate("document.getElementById('codex-asset-console-page').dataset.state"), "loading", "A stale Asset error cannot replace Arena state");
  await deliver("arena");
  await waitForBrowserState(inspect, frameLoaded("arena"), "Arena reloads after switching back");
  assert.equal(await inspect.evaluate("document.querySelectorAll('#codex-asset-console-frame').length"), 1, "Only the current module has a mounted iframe");
  assert.equal(await inspect.evaluate(`document.querySelector(${JSON.stringify(closeButton)}).getAttribute('aria-label')`), "关闭模型竞技场");
  await pointerClick(closeButton);
  assert.equal(await inspect.evaluate("document.getElementById('codex-asset-console-page').hidden"), true, "Close receives pointer input despite native upper-right controls");
  assert.equal(await inspect.evaluate("document.getElementById('arena-test-composer').value"), "Draft stays here", "Toggling and closing modules preserves the chat draft");
  assert.deepEqual(await actions(), [
    { action: "open", kind: "arena" }, { action: "close", kind: "arena" },
    { action: "open", kind: "arena" }, { action: "open", kind: "asset" },
    { action: "open", kind: "arena" }, { action: "close", kind: "arena" },
  ], "Every physical click produces exactly one intended action");
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {access,mkdtemp,readFile,rm} from 'node:fs/promises';

import path from 'node:path';
import os from 'node:os';

import {AssetConsoleBridge} from '../lib/asset-console-bridge.mjs';
import {connectFixtureBrowser,waitForBrowserState} from './helpers/browser-state.mjs';

let executable;
for(const candidate of [process.env.AIYOUCODEX_TEST_BROWSER,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean))try{await access(candidate);executable=candidate;break;}catch{}

const fixture = `<!doctype html><style>body{margin:0;display:flex;height:100vh}aside{width:360px;flex:none}main{flex:1;min-width:0;height:100vh}</style><title>Fixture</title><aside id="app-shell-sidebar"><nav><div><div><button class="sidebar-item"><span class="text-fade-truncate">新对话</span></button><button>+</button></div></div><div data-app-action-sidebar-scroll><div><section data-app-action-sidebar-section-heading="项目"><header><button data-app-action-sidebar-section-toggle aria-expanded="true">项目</button></header><div data-app-action-sidebar-thread-row data-app-action-sidebar-thread-active="true" data-app-action-sidebar-thread-id="11111111-1111-4111-8111-111111111111" data-app-action-sidebar-thread-title="Fixture thread">Fixture thread</div></section></div></div></nav></aside><main><div><div contenteditable="true" id="draft">保留草稿</div></div></main>`;
test('sidebar opens the canvas and 3D editor through native bridges without replacing the chat', {
  timeout: 120_000, skip: !executable && 'Requires isolated Chromium',
}, async t => {
  const root = await mkdtemp(path.join(process.env.AIYOUCODEX_TEST_OUTPUT_DIRECTORY || os.tmpdir(), 'canvas-sidebar-'));
  const profile = path.join(root, 'profile');
  const env = { HOME: root, USERPROFILE: root, CODEX_HOME: path.join(root, '.codex'), APPDATA: root, LOCALAPPDATA: root };
  // The controller and director watcher derive local storage at initialization.
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  // Chromium uses a fresh --user-data-dir but still needs the runner's system paths.
  const browserEnv = { ...process.env };
  Object.assign(process.env, env);
  let client, browser, bridge, canvas, stage, canvasBinding, stageBinding;
  const host = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.end(fixture);
  });
  t.after(async () => {
    if (client) await client.send('Page.navigate', { url: 'about:blank' }).catch(() => {});
    await stageBinding?.dispose();
    canvasBinding?.dispose();
    await bridge?.dispose();
    client?.close();
    if (browser && browser.exitCode === null) {
      browser.kill('SIGTERM');
      await Promise.race([new Promise(resolve => browser.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 1200))]);
      if (browser.exitCode === null && !browser.signalCode) browser.kill('SIGKILL');
    }
    await Promise.allSettled([stage?.dispose(), canvas?.dispose()]);
    host.closeAllConnections();
    await new Promise(resolve => host.close(resolve));
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const { createCanvasRuntime } = await import('../lib/canvas-runtime.mjs');
  const { createCodexPrevizRuntime } = await import('../lib/previz-runtime.mjs');
  const repository = { resolveEfficiencyThread: async threadId => ({ threadId, projectPath: root }) };
  canvas = createCanvasRuntime({ repository, assetConsoleOptions: { port: 0, tokenPath: path.join(root, 'unused') } });
  stage = createCodexPrevizRuntime({ repository, createModel: () => async () => assert.fail('No model needed') });
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  // Keep the software WebGL fallback available on runners without a display.
  browser = spawn(executable, ['--headless=new', '--enable-unsafe-swiftshader',
    '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--window-size=1700,1100', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { env: browserEnv, stdio: ['ignore', 'ignore', 'pipe'] });
  ({ client } = await connectFixtureBrowser({ browser, profile, timeout: 30_000, url: 'about:blank' }));
  const url = 'http://127.0.0.1:' + host.address().port + '/';
  const requestTimeout = client.requestTimeoutMs;
  try {
    client.requestTimeoutMs = 20_000;
    const navigation = await client.send('Page.navigate', { url });
    assert.ok(!navigation.errorText, navigation.errorText);
    await waitForBrowserState(client, 'location.href === ' + JSON.stringify(url) + ' && document.readyState === "complete"', 'Native shell loaded', 15_000);
  } finally {
    client.requestTimeoutMs = requestTimeout;
  }
  bridge = new AssetConsoleBridge({ canvasStatus: () => canvas.descriptor() });
  await bridge.install(client);
  const options = { client, assetConsoleBridge: bridge, readContext: () => client.evaluate('window.__codexConversationPreviewInjection__.getActiveTaskContext()') };
  canvasBinding = canvas.bridge(options);
  stageBinding = stage.bridge(options);
  await canvasBinding.install(client);
  await stageBinding.install(client);
  for (const script of ['conversation-preview', 'canvas-workspace', 'previz-workspace']) {
    await client.evaluate(await readFile(new URL('../inject/' + script + '.user.js', import.meta.url), 'utf8'));
  }
  const click = async name => {
    const button = 'document.querySelector(\'[data-codex-shortcut-sort-key="enhancement:' + name + '-workspace"]\')';
    await waitForBrowserState(client, '!!' + button, name + ' shortcut exists', 5000);
    assert.equal(await client.evaluate(button + '.getBoundingClientRect().width > 0'), true);
    await client.evaluate(button + '.click()');
  };
  await click('canvas');
  await waitForBrowserState(client, 'document.querySelector("[data-aiyou-canvas-frame]")?.dataset.canvasReady==="true"', 'Canvas handshake', 12000);
  assert.equal(await client.evaluate('document.querySelector("[data-aiyou-canvas-frame]").getBoundingClientRect().width>100'), true);
  await click('previz');
  await waitForBrowserState(client, 'document.querySelector("[data-aiyou-previz-frame]")?.dataset.loaded==="1"', 'Stage loaded', 12000);
  assert.equal(await client.evaluate('document.querySelector("[data-aiyou-previz-frame]").getBoundingClientRect().width>100'), true);
  await waitForBrowserState({ evaluate: async () => {
    for (const sessionId of bridge.previzProxy.assetSessions) {
      const response = await client.send('Runtime.evaluate', { expression: '!!document.querySelector("main canvas")', returnByValue: true }, sessionId);
      if (response.result?.value) return true;
    }
    return false;
  } }, 'true', 'Stage canvas rendered', 25_000);
  assert.equal(await client.evaluate('document.querySelector("#aiyoucodex-canvas-workspace").hidden'), true);
  assert.equal(await client.evaluate('document.querySelector("#draft").textContent'), '保留草稿');
});

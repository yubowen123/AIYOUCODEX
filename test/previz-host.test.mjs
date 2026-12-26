import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AssetConsoleBridge } from '../lib/asset-console-bridge.mjs';
import { createCodexPrevizRuntime } from '../lib/previz-runtime.mjs';
import { rendererFiles } from '../scripts/renderer-manifest.mjs';
import { connectFixtureBrowser, waitForBrowserState } from './helpers/browser-state.mjs';

let executable;
for (const candidate of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean)) {
  try { await access(candidate); executable = candidate; break; } catch {}
}
const respond = (body, type = 'application/json; charset=utf-8') => ({
  status: 200, headers: { 'content-type': type }, body: Buffer.from(body),
});

test('3D 预演台 uses the owned CSP iframe, current local chat and a pinned native model', {
  timeout: 35000, skip: !executable && 'Requires isolated Chromium',
}, async t => {
  const root = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || tmpdir(), 'previz-host-'));
  const profile = path.join(root, 'profile'), host = createServer((_req, res) => {
    res.setHeader('content-type', 'text/html;charset=utf-8');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src https://web-sandbox.oaiusercontent.com");
    res.end('<!doctype html><html><head></head><body><main id="surface"><p id="chat">Native draft kept</p></main></body></html>');
  });
  await new Promise(resolve => host.listen(0, '127.0.0.1', resolve));
  const browser = spawn(executable, ['--headless=new', '--no-first-run', '--no-sandbox', '--disable-extensions',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let client, bridge, runtime, native;
  t.after(async () => {
    await native?.dispose(); await bridge?.dispose(); await runtime?.dispose(); client?.close();
    browser.kill('SIGTERM');
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), new Promise(resolve => setTimeout(resolve, 1200))]);
    if (browser.exitCode === null) browser.kill('SIGKILL');
    host.closeAllConnections(); await new Promise(resolve => host.close(resolve));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  ({ client } = await connectFixtureBrowser({ browser, profile, url: `http://127.0.0.1:${host.address().port}` }));
  const proxyLogs = [], requests = [], routedModels = [];
  bridge = new AssetConsoleBridge({ logger: line => proxyLogs.push(line) });
  await bridge.install(client);
  const rogueOwner = randomUUID();
  const rogueURL = await bridge.embedPreviz({ threadId: 'chat-one', ownerId: rogueOwner,
    requestScoped: async () => { assert.fail('Unowned iframe must never reach service'); } });
  await client.evaluate(`(()=>{const f=document.createElement('iframe');f.id='rogue';f.src=${JSON.stringify(rogueURL)};document.body.append(f)})()`);
  await waitForBrowserState({ evaluate: async () => proxyLogs.some(row => row.includes('FRAME_OWNERSHIP_MISMATCH')) },
    'true', 'A frame with the right URL but the wrong owner cannot claim the transport');
  await client.evaluate("document.querySelector('#rogue').remove()");
  let currentModel = 'platform-default';
  runtime = createCodexPrevizRuntime({
    repository: { resolveEfficiencyThread: async threadId => ({ threadId, projectPath: root }) },
    createModel: () => Object.assign(async (_request, context) => {
      routedModels.push(context); return { text: 'fixture reply' };
    }, { capabilities: async () => ({ available: true, selected: { provider: 'codex-cli', model: currentModel }, inputModalities: ['text', 'image'] }) }),
    loadService: async () => ({ createPrevizService: ({ hostId, selectModel, invokeModel }) => ({
      async request({ method, path, sessionId, body }) {
        assert.equal(hostId, 'codex');
        requests.push({ method, path, sessionId, size: body?.length || 0 });
        const route = new URL(path, 'https://fixture.invalid').pathname;
        if (route === '/') return respond('<!doctype html><html><body><script type="module" src="./assets/stage.js"></script></body></html>', 'text/html;charset=utf-8');
        if (route === '/assets/stage.js') return respond(`
          const navigation=new URL(location.href);navigation.searchParams.set('project','demo');history.replaceState({},'',navigation);
          const json = async (path, init) => (await fetch(path,init)).json();
          const state=await json('./agent/health');
          const result=await json('./agent/run',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:'forged',scene:'x'.repeat(1024*1024)})});
          const poll=await json('./agent/runs/run-1/poll?cursor=0');
          const blocked=await fetch('./agent/settings').then(()=>false,()=>true);
          parent.postMessage({type:'fixture-previz',state,result,poll,blocked,thread:navigation.searchParams.get('sessionId'),project:navigation.searchParams.get('project')},'*');
        `, 'text/javascript;charset=utf-8');
        if (route === '/agent/run') {
          assert.equal(JSON.parse(body.toString()).scene.length, 1024 * 1024);
          const chosen = await selectModel(sessionId, {});
          currentModel = 'new-platform-default';
          await invokeModel({ messages: [{ role: 'user', content: 'fixture only' }] }, { sessionId, selection: chosen.selection });
          return respond(JSON.stringify({ chosen: chosen.model }));
        }
        return respond(JSON.stringify({ sessionId }));
      },
    }) }),
  });
  await client.evaluate(`
    window.fixtureThread='chat-one';window.previzReceipts=[];
    window.__codexConversationPreviewInjection__={
      getActiveTaskContext:()=>({threadId:fixtureThread}),getWorkspacePanelMount:()=>({surface:document.querySelector('#surface')}),
      initializeWorkspacePanel:()=>{},closeOtherWorkspacePanels:()=>{},resolvePrevizRequest:value=>window.__aiyouPrevizWorkspace__.resolve(value)
    };
    addEventListener('message',event=>{if(event.origin==='https://web-sandbox.oaiusercontent.com'&&event.data?.type==='fixture-previz')previzReceipts.push(event.data)});
  `);
  native = runtime.bridge({ assetConsoleBridge: bridge, readContext: async () => ({ threadId: await client.evaluate('window.fixtureThread') }) });
  await native.install(client);
  await client.evaluate(await readFile(new URL('../inject/previz-workspace.user.js', import.meta.url), 'utf8'));
  await client.evaluate('window.__aiyouPrevizWorkspace__.open()');
  await waitForBrowserState(client, 'previzReceipts.length===1', 'The owned synthetic origin loads its real scripts and short model routes', 14000);
  const first = await client.evaluate('previzReceipts[0]');
  assert.deepEqual([first.state.sessionId, first.poll.sessionId, first.thread, first.project, first.blocked], ['chat-one', 'chat-one', 'chat-one', 'demo', true]);
  assert.equal(first.result.chosen, 'platform-default');
  assert.equal(routedModels[0].pinnedSelection.model, 'platform-default');
  assert.equal(routedModels[0].sessionId, 'chat-one');
  assert.match(routedModels[0].runScope, /^[0-9a-f-]{36}$/u);
  assert.ok(requests.some(value => value.method === 'POST' && value.size > 1024 * 1024));
  assert.equal(requests.some(value => value.path.startsWith('/agent/settings')), false);
  await client.evaluate("window.fixtureThread='chat-two'");
  await waitForBrowserState(client, "document.querySelector('#aiyoucodex-previz-workspace').hidden&&!document.querySelector('[data-aiyou-previz-frame]')", 'Switching native chat releases the old workbench');
  await client.evaluate('window.__aiyouPrevizWorkspace__.open()');
  await waitForBrowserState(client, 'previzReceipts.length===2', 'The second native chat uses its own model scope', 14000);
  assert.equal((await client.evaluate('previzReceipts[1]')).result.chosen, 'new-platform-default');
  assert.equal(routedModels[1].sessionId, 'chat-two');
  assert.notEqual(routedModels[1].runScope, routedModels[0].runScope);
  assert.equal(await client.evaluate("document.querySelector('#chat').textContent"), 'Native draft kept');
});

test('desktop includes both optional renderers alongside the previsualization host', async () => {
  const root = new URL('../', import.meta.url);
  const names = rendererFiles('/repo').map(f => path.basename(f));
  for (const id of ['canvas','previz']) {
    assert.ok(names.includes(id+'-workspace.user.js'));
    await access(new URL('lib/'+id+'-runtime.mjs', root));
    await access(new URL('inject/'+id+'-workspace.user.js', root));
  }
});

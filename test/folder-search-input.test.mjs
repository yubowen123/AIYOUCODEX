import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { EfficiencyBridge } from '../lib/efficiency-bridge.mjs';
import { LAYA_SEARCH_BINDING } from '../lib/laya-search.mjs';
import { connectFixtureBrowser, waitForBrowserState } from './helpers/browser-state.mjs';

const source = await readFile(new URL('../inject/conversation-preview.user.js', import.meta.url), 'utf8');
let executable;
for (const candidate of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(root => path.join(root, 'Google/Chrome/Application/chrome.exe'))].filter(Boolean)) {
  try { await access(candidate); executable = candidate; break; } catch {}
}
const input = '[data-codex-sidebar-folder-search]';
const api = 'window.__codexConversationPreviewInjection__';
const catalog = [
  { threadId: '11111111-1111-4111-8111-111111111111', title: '任务甲', projectId: 'p1', projectName: '项目甲' },
  { threadId: '22222222-2222-4222-8222-222222222222', title: '任务乙', projectId: 'p2', projectName: '项目乙' },
];

test('project search keeps typing, waits two seconds, submits Enter and respects IME', {
  timeout: 40_000, skip: !executable && process.env.AIYOUCODEX_REQUIRE_BROWSER !== '1' && 'Chrome/Chromium required',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aiyou-search-input-'));
  const profile = path.join(root, 'browser');
  const fixture = '<style>aside{width:430px}</style><aside id="app-shell-sidebar"><nav><div><div>Codex<button aria-label="搜索">搜索</button></div><div><button title="新聊天">新聊天</button></div></div><div data-app-action-sidebar-scroll><section data-app-action-sidebar-section-heading="Projects"><header><button data-app-action-sidebar-section-toggle aria-expanded="true">Projects</button></header><div role="list"></div></section><section data-app-action-sidebar-section-heading="Recents"><header>Recents</header><div role="list"></div></section></div></nav></aside><main><div contenteditable="true" id="composer">原草稿</div></main>';
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html;charset=utf-8'); res.end(fixture); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = spawn(executable, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let client, bridge;
  const calls = [];
  t.after(async () => {
    bridge?.dispose(); client?.close(); browser.kill('SIGTERM');
    await Promise.race([new Promise(r => browser.once('exit', r)), delay(1500)]);
    if (browser.exitCode == null) browser.kill('SIGKILL');
    server.closeAllConnections(); await new Promise(r => server.close(r));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  ({ client } = await connectFixtureBrowser({ browser, profile, url: `http://127.0.0.1:${server.address().port}` }));
  bridge = new EfficiencyBridge({ request: async payload => {
    calls.push({ query: payload.query, at: Date.now() });
    return { query: payload.query, results: catalog.filter(entry => payload.query.includes(entry.projectName)).map(entry => ({projectId:entry.projectId,hits:[{threadId:entry.threadId,snippet:entry.title}]})), status: { ready: true, enabled: true, message: '本地就绪' } };
  } }, { binding: LAYA_SEARCH_BINDING, resolver: 'resolveLayaSearchRequest' });
  await bridge.install(client); await client.evaluate(source);
  await client.evaluate(`${api}.setSearchCatalog(${JSON.stringify(catalog)})`);
  await waitForBrowserState(client, `!!document.querySelector('${input}')`, 'Search mounted');
  const tags = () => client.evaluate("Array.from(document.querySelectorAll('[data-codex-sidebar-folder-tag]'), e=>e.textContent)");
  const focus = () => client.evaluate(`document.querySelector('${input}').focus()`);
  const clear = () => client.evaluate(`document.querySelector('[data-codex-sidebar-folder-clear]').click()`);
  const enter = () => client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  const type = value => client.send('Input.insertText', { text: value });
  // The CDP binding can arrive after the local filter is painted. Wait for
  // delivery within the immediate-search budget, well before the 2 s debounce.
  async function waitForSearch(before, started) {
    while (calls.length === before && Date.now() - started < 700) await delay(10);
    assert.equal(calls.length, before + 1, 'Exactly one local search is delivered');
    assert.ok(calls[before].at - started < 700, 'The search arrives within the immediate delivery budget');
  }


  await t.test('typing does not filter until two seconds after the last input', async () => {
    await focus(); await type('项');
    assert.deepEqual(await tags(), ['全部', '项目甲', '项目乙'], 'First character must not immediately filter projects');
    await delay(1100); await type('目乙');
    await delay(1100);
    assert.deepEqual(await tags(), ['全部', '项目甲', '项目乙'], 'Each input restarts the two-second delay');
    await waitForBrowserState(client, "document.querySelectorAll('[data-codex-sidebar-folder-tag]').length===2", 'Debounced search applies');
    assert.deepEqual(await tags(), ['全部', '项目乙']);
    assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${input}')`), true, 'Results preserve input focus');
    await clear();
  });

  await t.test('catalog refresh preserves the actual input, draft, focus and selection', async () => {
    await clear(); await focus(); await type('项目');
    await client.evaluate(`window.__typingInput=document.querySelector('${input}');window.__typingInput.setSelectionRange(1,1);${api}.setSearchCatalog(${JSON.stringify([...catalog, { threadId: '33333333-3333-4333-8333-333333333333', title: '任务丙', projectId: 'p3', projectName: '项目丙' }])})`);
    await waitForBrowserState(client, "document.querySelector('[data-codex-sidebar-folder-tag=\"p3\"]')!==null", 'New project appears during typing');
    assert.deepEqual(await client.evaluate(`(()=>{const e=document.querySelector('${input}');return {same:e===window.__typingInput,focused:document.activeElement===e,value:e.value,start:e.selectionStart,end:e.selectionEnd}})()`), { same: true, focused: true, value: '项目', start: 1, end: 1 });
    await type('乙');
    assert.equal(await client.evaluate(`document.querySelector('${input}').value`), '项乙目', 'Typing continues at the existing caret');
    await clear();
  });

  await t.test('Enter searches immediately and does not send a duplicate after the delay', async () => {
    await clear(); await focus();
    await client.evaluate(`${api}.setLayaSearchData({ready:true,enabled:true,message:'本地就绪'})`);
    const before = calls.length;
    await type('项目甲'); const started = Date.now(); await enter();
    await waitForBrowserState(client, "document.querySelectorAll('[data-codex-sidebar-folder-tag]').length===2", 'Enter filters immediately', 700);
    await waitForSearch(before, started);
    assert.equal(calls.at(-1).query, '项目甲');
    await delay(2200);
    assert.equal(calls.length, before + 1, 'Pending auto-search is canceled after Enter');
    assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${input}')`), true);
    await clear();
  });

  await t.test('IME composition cannot filter or submit, including the Enter used to confirm a word', async () => {
    await clear(); await focus();
    const before = calls.length;
    await client.evaluate(`(()=>{const e=document.querySelector('${input}');e.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));e.value='项目乙';e.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true,keyCode:229}))})()`);
    await delay(2200);
    assert.equal(calls.length, before, 'No search during composition');
    assert.ok((await tags()).includes('全部'));
    await client.evaluate(`document.querySelector('${input}').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'项目乙'}))`);
    await waitForBrowserState(client, `document.querySelectorAll('[data-codex-sidebar-folder-tag]').length===2||({value:document.querySelector('${input}').value,tags:Array.from(document.querySelectorAll('[data-codex-sidebar-folder-tag]'),e=>e.textContent),focused:document.activeElement===document.querySelector('${input}'),health:${api}.getHealth()})`, 'Committed Chinese text searches after the delay');
    assert.deepEqual(await tags(), ['全部', '项目乙']);
    assert.equal(calls.at(-1).query, '项目乙');
    await clear();
  });

  await t.test('auto-search waits two seconds and Escape or destroy cancels the pending search', async () => {
    await clear(); await focus();
    const before = calls.length;
    await type('项目'); await delay(1100);
    assert.equal(calls.length, before);
    await type('乙'); await delay(1100);
    assert.equal(calls.length, before);
    await waitForBrowserState(client, "document.querySelectorAll('[data-codex-sidebar-folder-tag]').length===2", 'Latest query is applied');
    await waitForSearch(before, Date.now());
    assert.equal(calls.length, before + 1); assert.equal(calls.at(-1).query, '项目乙');
    await clear(); await focus(); await type('取消');
    await client.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await delay(2200); assert.equal(calls.length, before + 1);
    await type('销毁'); await client.evaluate(`${api}.destroy()`);
    await delay(2200); assert.equal(calls.length, before + 1);
    assert.equal(await client.evaluate("document.getElementById('composer').textContent"), '原草稿');
  });
});

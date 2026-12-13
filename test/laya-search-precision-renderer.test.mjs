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
for (const file of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(root => path.join(root, 'Google/Chrome/Application/chrome.exe'))].filter(Boolean)) try { await access(file); executable = file; break; } catch {}

const ids = Array.from({ length: 8 }, (_, i) => `${String(i + 1).repeat(8)}-${String(i + 1).repeat(4)}-4${String(i + 1).repeat(3)}-8${String(i + 1).repeat(3)}-${String(i + 1).repeat(12)}`);
const catalog = [
  { threadId: ids[0], title: '构建 AIYOU 内容个人主页', projectId: 'p1', projectName: '我就要做商业化', updatedAt: '2026-08-01T00:00:00Z' },
  { threadId: ids[1], title: 'AIYOU 网站视觉设计', projectId: 'p1', projectName: '我就要做商业化', updatedAt: '2026-11-01T00:00:00Z' },
  { threadId: ids[2], title: 'AIYOU 展示站布局', projectId: 'p2', projectName: '为理想而努力', updatedAt: '2026-10-30T00:00:00Z' },
  { threadId: ids[3], title: 'AIYOU 网站设计', projectId: 'p3', projectName: '泛化命中项目', updatedAt: '2026-11-01T03:00:00Z' },
  { threadId: ids[4], title: 'AIYOUDSH', projectId: 'p3', projectName: '泛化命中项目' },
  { threadId: ids[5], title: '网站设计', projectId: 'p3', projectName: '泛化命中项目' },
  { threadId: ids[6], title: 'AIYOU 官网配色', projectId: 'p2', projectName: '为理想而努力', updatedAt: '2026-10-29T00:00:00Z' },
  { threadId: ids[7], title: '其他项目', projectId: 'p4', projectName: 'AIYOUcodex 插件管理' },
];
const hit = (index, text) => ({ threadId: ids[index], title: '不可信模型标题', snippet: text, line: 16 + index,
  score: ({0:1,1:0.6,2:0.85,6:0.4})[index], matchedTerms: ['AIYOU', '网站', '设计'], matchReasons: ['正文同时涉及 AIYOU 与网站设计', '命中当前对话记录中的原文'] });
const results = [
  { projectId: 'p1', hits: [hit(0, '内容个人主页的网站设计。'.repeat(25) + '最后保留的命中依据：AIYOUCodex 与 AIYOUDSH。'), hit(2, '这个 UUID 属于另一项目，不得跳转。'), hit(1, 'AIYOU 网站视觉设计与首页排版。')] },
  { projectId: 'p2', hits: [hit(2, 'AIYOU 展示站的网站设计。'), hit(6, 'AIYOU 官网配色与布局设计。')] },
  { projectId: 'unknown-project', hits: [hit(3, '模型不能虚构项目身份。')] },
];

test('search All preserves relevance, excludes lexical false positives and shows three catalog-backed explanations', {
  timeout: 35_000, skip: !executable && process.env.AIYOUCODEX_REQUIRE_BROWSER !== '1' && 'Chrome required',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'laya-precision-ui-')), profile = path.join(root, 'browser');
  const html = '<style>body{margin:0;font-family:system-ui;background:#182934;color:#e5edf3}aside{width:500px}main{margin-left:520px}button{min-height:24px}</style><aside id="app-shell-sidebar"><nav><div><div>Codex<button aria-label="搜索">搜索</button></div><div><button title="新聊天">新聊天</button></div></div><div data-app-action-sidebar-scroll><section data-app-action-sidebar-section-heading="Projects"><header><button data-app-action-sidebar-section-toggle aria-expanded="true">Projects</button></header><div role="list"></div></section><section data-app-action-sidebar-section-heading="Recents"><header>Recents</header><div role="list"></div></section></div></nav></aside><main><div contenteditable="true" id="composer">保留原草稿</div></main>';
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html;charset=utf-8'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = spawn(executable, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-extensions', '--window-size=1200,1100', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let client, bridge;
  t.after(async () => {
    bridge?.dispose(); client?.close(); browser.kill('SIGTERM');
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), delay(1500)]);
    if (browser.exitCode == null) browser.kill('SIGKILL');
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  ({ client } = await connectFixtureBrowser({ browser, profile, url: `http://127.0.0.1:${server.address().port}` }));
  bridge = new EfficiencyBridge({ request: async payload => ({ query: payload.query, results, status: { ready: true, enabled: true, message: '本地就绪' } }) }, { binding: LAYA_SEARCH_BINDING, resolver: 'resolveLayaSearchRequest' });
  await bridge.install(client); await client.evaluate(source);
  const api = 'window.__codexConversationPreviewInjection__', input = '[data-codex-sidebar-folder-search]';
  await client.evaluate(`${api}.setSearchCatalog(${JSON.stringify(catalog)})`);
  await waitForBrowserState(client, `!!document.querySelector('${input}')`, 'Search mounts');
  const query = value => client.evaluate(`(()=>{const e=document.querySelector('${input}');e.focus();e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))})()`);
  const tags = () => client.evaluate("Array.from(document.querySelectorAll('[data-codex-sidebar-folder-tag]'),e=>e.textContent)");
  const rowIds = () => client.evaluate("Array.from(document.querySelectorAll('[data-codex-sidebar-all-project-list] [data-codex-sidebar-all-project-row]'),e=>e.getAttribute('data-app-action-sidebar-thread-id').replace(/^local:/,''))");
  async function click(selector) {
    await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
    const point = await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest(${JSON.stringify(selector)})===e}})()`);
    assert.equal(point.hit, true, selector);
    for (const type of ['mousePressed', 'mouseReleased']) await client.send('Input.dispatchMouseEvent', { type, x: point.x, y: point.y, button: 'left', clickCount: 1 });
  }

  // No model response: independent titles must not be concatenated to satisfy a
  // compound query; ordinary name search is not a character subsequence search.
  await query('AIYOUDSH 网站设计');
  assert.deepEqual(await tags(), ['全部']);
  assert.deepEqual(await rowIds(), []);
  await query('AIYOU 插件管理');
  assert.deepEqual(await tags(), ['全部'], 'AIYOU name must not fuzzy-match AIYOUcodex in the ordinary fallback');

  await client.evaluate(`${api}.setLayaSearchData({ready:true,enabled:true,message:'本地就绪'})`);
  await query('AIYOU 网站设计');
  await waitForBrowserState(client, "document.querySelectorAll('[data-laya-search-hit]').length===3", 'Three real catalog-backed reasons are shown');
  assert.deepEqual(await tags(), ['全部', '我就要做商业化', '为理想而努力'], 'Backend exclusion wins even over a title with an exact lexical match');
  assert.deepEqual(await rowIds(), [ids[0], ids[2], ids[1], ids[6]], 'All shows every hit, ordered by relevance, not modification date');
  assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${input}')`), true);
  const best = await client.evaluate("Array.from(document.querySelectorAll('[data-laya-search-hit]'),e=>({title:e.querySelector('button').textContent,source:e.querySelector('[data-laya-search-hit-source]').textContent,reasons:e.querySelector('[data-laya-search-hit-reasons]').textContent,terms:e.querySelector('[data-laya-search-hit-terms]').textContent}))");
  assert.deepEqual(best.map(x => x.title), [catalog[0].title, catalog[2].title, catalog[1].title]);
  assert.ok(best.every(x => x.source.includes('记录第') && x.reasons.includes('正文同时涉及') && x.terms.includes('AIYOU')));
  assert.equal(await client.evaluate("document.querySelector('[data-laya-search-evidence]').textContent.includes('不可信模型标题')"), false);
  assert.match(await client.evaluate("document.querySelector('[data-laya-search-hit-excerpt]').textContent"), /最后保留的命中依据：AIYOUCodex 与 AIYOUDSH/);
  // Verify the new cards consume the existing theme variables, including alpha,
  // without flattening them onto Canvas or changing the foreground separately.
  for (const theme of [
    { name: 'pink-candy', fill: 'rgba(255, 240, 245, 0.8)', text: 'rgb(79, 61, 69)', border: 'rgb(228, 181, 197)', radius: '18px' },
    { name: 'mecha-control', fill: 'rgba(27, 42, 56, 0.8)', text: 'rgb(237, 244, 250)', border: 'rgb(88, 116, 139)', radius: '10px' },
  ]) {
    const actual = await client.evaluate(`(()=>{const root=document.documentElement;root.dataset.aiyouTheme=${JSON.stringify(theme.name)};for(const [key,value] of Object.entries(${JSON.stringify({'--aiyou-fill-card':theme.fill,'--aiyou-text':theme.text,'--aiyou-card-border':theme.border,'--aiyou-radius-card':theme.radius})}))root.style.setProperty(key,value);const s=getComputedStyle(document.querySelector('[data-laya-search-hit]'));return{fill:s.backgroundColor,text:s.color,border:s.borderTopColor,radius:s.borderTopLeftRadius}})()`);
    assert.deepEqual(actual, { fill: theme.fill, text: theme.text, border: theme.border, radius: theme.radius }, `${theme.name} variable fixture follows the same surface, border, foreground and radius`);
  }
  await click('[data-codex-sidebar-folder-tag="p2"]');
  assert.deepEqual(await rowIds(), [ids[2], ids[6]], 'Project selection filters the search result set');
  await click('[data-codex-sidebar-folder-tag="__all__"]');
  assert.deepEqual(await rowIds(), [ids[0], ids[2], ids[1], ids[6]]);
  assert.equal(await client.evaluate(`document.querySelector('${input}').value`), 'AIYOU 网站设计', 'All keeps the current query');
  await click('[data-laya-search-evidence] summary');
  assert.equal(await client.evaluate("document.querySelector('[data-laya-search-evidence]').open"), false);
  await click('[data-laya-search-evidence] summary');
  await client.evaluate(`${api}.setPinnedThreads([${JSON.stringify(ids[0])}]);window.__routes=[];window.addEventListener('message',event=>{if(event.data?.type==='navigate-to-route')window.__routes.push(event.data.path)})`);
  await waitForBrowserState(client, `!!document.querySelector('[data-laya-search-hit-open="${ids[0]}"]')`, 'Pinned hit remains searchable');
  assert.deepEqual(await rowIds(), [ids[0], ids[2], ids[1], ids[6]], 'Pinned hits are not silently discarded from search');
  await click(`[data-laya-search-hit-open="${ids[0]}"]`);
  await waitForBrowserState(client, `window.__routes[0]==='/local/${ids[0]}'`, 'Exact project plus UUID evidence opens the real chat');
  assert.equal(await client.evaluate("document.getElementById('composer').textContent"), '保留原草稿');
  await client.evaluate(`${api}.destroy()`);
});

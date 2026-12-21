import assert from 'node:assert/strict';
import test from 'node:test';
import {access, mkdtemp, readFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {connectFixtureBrowser, waitForBrowserState} from './helpers/browser-state.mjs';

const source = await readFile(new URL('../inject/conversation-preview.user.js', import.meta.url), 'utf8');
let executable;
for (const file of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(root => path.join(root, 'Google/Chrome/Application/chrome.exe'))].filter(Boolean)) {
  try { await access(file); executable = file; break; } catch {}
}

for (const bundler of ['vite', 'rspack']) test(`${bundler}: cold archive discovers the native RPC service, routes by host, and preserves cards until acknowledgement`, {
  timeout: 30000, skip: !executable && process.env.AIYOUCODEX_REQUIRE_BROWSER !== '1' && 'Browser unavailable',
}, async t => {
  const profile = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(), 'aiyou-archive-'));
  const scripts = {
    '/assets/index-deadbeef.js': 'export const boot=()=>import("./app-main-deadbeef.js");',
    '/assets/app-main-deadbeef.js': 'import{r7}from"./app-initial-cafebabe.js";',
    '/assets/app-shared-deadbeef.js': 'export const unrelated=true;',
    '/assets/app-initial-cafebabe.js': `const registry={scope:{id:'modern'},resolve:n=>n.registryAtom};
      const status={};function service(scope,hostId){const client=scope.get(status,hostId),root=scope.get(registry);return root?.forHost(hostId)||client?.rpc;}
      export{registry as r7,service as z9};`,
    '/assets/app-shared-facefeed.js': `const oldAtom={scope:{id:'legacy'},resolve:n=>n.registryAtom};
      class Registry{getAll(){return this.scope.get(oldAtom)}getDefault(){}}
      export{oldAtom as p3,Registry as q4};`,
    // Current hosts export the Rspack runtime, not the selector/atom as ESM
    // symbols. Opaque chunk/module/export names must not be an API contract.
    '/assets/348410.46c6a64506.js': `import{__webpack_modules__ as factories}from'./async/182735.d1916dd704.js';
      const cache={};function runtime(id){if(cache[id])return cache[id].exports;
        const module=cache[id]={exports:{}};factories[id](module,module.exports,runtime);return module.exports;}
      runtime.m=factories;runtime.c=cache;runtime('changed-selector-id');runtime('unrelated');
      window.fixtureRuntime=runtime;export{runtime as __webpack_require__};`,
    '/assets/async/182735.d1916dd704.js': `export const __rspack_esm_ids=[182735];export const __webpack_modules__={
      'changed-selector-id':function(e,t,n){const d={scope:{id:'modern'},resolve:n=>n.registryAtom};
        function selector(scope,hostId){const status=scope.get({}),root=scope.get(d);
          if(root)try{return root.forHost(hostId)}catch{}return status?.client?.rpc;}
        Object.defineProperties(t,{changedAtomExport:{enumerable:true,get:()=>d},changedSelectorExport:{enumerable:true,get:()=>selector}});},
      'unrelated':function(e,t,n){t.atom={scope:{id:'modern'},resolve(){throw Error('Unrelated atom must not resolve')}};},
      'not-executed':function(e,t,n){throw Error('Discovery must not execute a native factory');function pending(p,h){return p.forHost(h).rpc;}}
    };`,
  };
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/javascript'); res.end(scripts[req.url] || ''); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = spawn(executable, ['--headless=new', '--no-sandbox', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {stdio: ['ignore', 'ignore', 'pipe']});
  let client;
  t.after(async () => { client?.close(); browser.kill('SIGTERM'); await Promise.race([new Promise(r => browser.once('exit', r)), delay(2000)]); if (browser.exitCode == null) browser.kill('SIGKILL'); await new Promise(r => server.close(r)); await rm(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}); });
  ({client} = await connectFixtureBrowser({browser, profile, url: origin}));
  const {frameTree} = await client.send('Page.getFrameTree');
  const id = '11111111-1111-4111-8111-111111111111';
  const remoteId = `remote:host-a:${id}`;
  const chunks=Array.from({length:23},(_,i)=>`<script type="module" src="/assets/vendor-${i}.js"></script>`).join('');
  const boot = bundler === 'rspack' ? chunks+'<script type="module" src="/assets/348410.46c6a64506.js"></script>'
    : '<link rel="modulepreload" href="/assets/app-shared-deadbeef.js"><script type="module" src="/assets/index-deadbeef.js"></script>';
  await client.send('Page.setDocumentContent', {frameId: frameTree.frame.id, html: `<div id="root"></div><aside id="app-shell-sidebar"><nav><section data-app-action-sidebar-section-heading="项目"><header><button data-app-action-sidebar-section-toggle>项目</button></header><div role="listitem" id="remote-card"><button id="remote" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="${remoteId}" data-app-action-sidebar-thread-title="远程测试">远程测试</button></div><div role="listitem" id="local-card"><button id="local" data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="${id}" data-app-action-sidebar-thread-title="本机测试">本机测试</button></div></section></nav></aside><main><div id="draft" contenteditable="true">保留草稿</div></main>${boot}`});
  if (bundler === 'rspack') await waitForBrowserState(client, '!!window.fixtureRuntime', 'Host has booted its native runtime');
  await client.evaluate(`window.calls=[];window.online=false;window.writeFail=false;window.deferArchive=false;window.releaseArchive=null;
    const hosts=new Map(['local','host-a'].map(hostId=>[hostId,{
      async setThreadTitle(...args){calls.push(['rename',hostId,...args]);return true;},
      async archiveConversation(...args){calls.push(['archive',hostId,...args]);if(writeFail)throw Error('服务拒绝归档');if(deferArchive)await new Promise(resolve=>releaseArchive=resolve);}
    }]));
    const registry={forHost(hostId){if(!hosts.has(hostId))throw Error('目标主机未连接');return hosts.get(hostId);}};
    const readRegistry=signal=>{if(signal!=='registry')throw Error('Unexpected scope signal');return online?registry:null;};
    const node={registryAtom:'registry',${bundler === 'rspack' ? 'graph' : 'store'}:{get:readRegistry}};
    document.getElementById('root').__reactContainerFixture={memoizedProps:{value:new Map([['modern',node]])}};`);
  await client.evaluate(source);
  const api = 'window.__codexConversationPreviewInjection__';
  await client.evaluate(`${api}.setSnapshot({recentCatalog:[{threadId:'${remoteId}',title:'远程测试',remote:true,hostId:'host-a',nativeThreadId:'${id}'},{threadId:'${id}',title:'本机测试'}],searchCatalog:[]});`);
  const open = selector => client.evaluate(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:200}))`);
  const archive = () => client.evaluate(`document.querySelector('[data-conversation-action=archive]').click()`);
  if (bundler === 'rspack') {
    // The entry can arrive before the native app has initialized this module.
    // Do not execute it ourselves; a later click must discover the new cache.
    await client.evaluate(`window.savedSelector=fixtureRuntime.c['changed-selector-id'];delete fixtureRuntime.c['changed-selector-id']`);
    await open('#remote'); await archive();
    await waitForBrowserState(client, '!document.querySelector("[data-conversation-action=archive]").disabled', 'Incomplete native bootstrap reports failure');
    assert.match(await client.evaluate('document.querySelector("#aiyou-conversation-menu [role=status]").textContent'), /尚未识别/);
    assert.equal(await client.evaluate('calls.length'), 0);
    assert.equal(await client.evaluate('!!document.getElementById("remote-card")'), true);
    await client.evaluate(`fixtureRuntime.c['changed-selector-id']=window.savedSelector;delete window.savedSelector`);
  }
  await open('#remote'); await archive();
  await waitForBrowserState(client, `!document.querySelector('[data-conversation-action=archive]').disabled`, 'Unconnected service reports failure');
  assert.match(await client.evaluate('document.querySelector("#aiyou-conversation-menu [role=status]").textContent'), /尚未连接/, 'A loaded runtime must reach live registry lookup, even before the host is online');
  assert.equal(await client.evaluate('calls.length'), 0);
  assert.equal(await client.evaluate('!!document.getElementById("remote-card")'), true);
  await client.evaluate('window.online=true;window.writeFail=true'); await archive();
  await waitForBrowserState(client, 'document.querySelector("#aiyou-conversation-menu [role=status]").textContent.includes("服务拒绝归档")', 'A late native service must connect on retry');
  assert.equal(await client.evaluate('!!document.getElementById("remote-card")'), true);
  await client.evaluate('window.writeFail=false');
  await open('#remote');
  await client.evaluate(`document.querySelector('[data-conversation-action=rename]').click();document.querySelector('#aiyou-conversation-menu input').value='远程名称更新';document.querySelector('#aiyou-conversation-menu form').requestSubmit()`);
  await waitForBrowserState(client, '!document.getElementById("aiyou-conversation-menu")', 'Rename shares the recovered native lifecycle');
  assert.deepEqual((await client.evaluate('calls')).find(call => call[0] === 'rename'), ['rename', 'host-a', id, '远程名称更新', {requireAcknowledgement: true}]);
  await open('#remote'); await client.evaluate('window.deferArchive=true'); await archive();
  await waitForBrowserState(client, 'typeof window.releaseArchive==="function"', 'Native acknowledgement deferred');
  assert.equal(await client.evaluate('!!document.getElementById("remote-card")'), true);
  await client.evaluate('window.releaseArchive()');
  await waitForBrowserState(client, '!document.getElementById("aiyou-conversation-menu")', 'Native archive acknowledged');
  assert.equal(await client.evaluate('!!document.getElementById("remote-card")'), false);
  assert.equal(await client.evaluate('!!document.getElementById("local-card")'), true, 'An equal local UUID must survive a remote archive');
  assert.deepEqual((await client.evaluate('calls')).filter(call => call[0] === 'archive').at(-1), ['archive', 'host-a', id, {useAppServerPins: true, cleanupWorktree: false, source: 'aiyou_sidebar_context_menu'}]);
  assert.equal(await client.evaluate('document.getElementById("draft").textContent'), '保留草稿');
  if (bundler === 'rspack') assert.deepEqual(await client.evaluate('Object.keys(fixtureRuntime.c).sort()'), ['changed-selector-id', 'unrelated'], 'Discovery never executes unloaded native modules');
  // Old builds must also work before the background metadata poll has filled
  // its legacy adapter cache; no modern module or registry is present here.
  await client.evaluate(`delete window.__aiyouNativeConversationActionAtoms__;
    [...document.scripts].forEach(n=>n.remove());performance.clearResourceTimings();
    let preload=document.querySelector('link[rel=modulepreload]');if(!preload){preload=document.createElement('link');preload.rel='modulepreload';document.head.append(preload);}preload.href='${origin}/assets/app-shared-facefeed.js';
    const managers=[{getHostId:()=> 'local',async archiveConversation(){throw Error('rollout path /private/account/session must be in sessions directory')},async setThreadTitle(...args){calls.push(['legacy-rename',...args]);return true;}}];
    document.getElementById('root').__reactContainerFixture={memoizedProps:{value:new Map([['legacy',{registryAtom:'registry',store:{get:()=>managers}}]])}};`);
  await open('#local');
  await client.evaluate(`document.querySelector('[data-conversation-action=rename]').click();document.querySelector('#aiyou-conversation-menu input').value='旧版仍能改名';document.querySelector('#aiyou-conversation-menu form').requestSubmit()`);
  await waitForBrowserState(client, '!document.getElementById("aiyou-conversation-menu")', 'Legacy cold service remains compatible');
  assert.deepEqual((await client.evaluate('calls')).at(-1), ['legacy-rename', id, '旧版仍能改名', {requireAcknowledgement: true}]);
  await client.evaluate(`window.archiveAttempts=0;
    window.__AIYOUCODEX_PROFILE_ARCHIVE__ = raw => {
      const {requestId,threadId} = JSON.parse(raw), api=window.__codexConversationPreviewInjection__;
      window.archiveAttempts++;
      window.claims=[api.consumeArchiveClick(requestId,"other"),api.consumeArchiveClick(requestId,threadId),api.consumeArchiveClick(requestId,threadId)];
      api.resolveArchiveRequest({requestId,ok:true,data:{archived:true}});
    }`);
  await open('#local');
  await archive();
  await waitForBrowserState(client, 'document.querySelector("#aiyou-conversation-menu [role=status]").textContent.includes("保存目录")', 'Untrusted clicks do not start recovery');
  assert.equal(await client.evaluate('archiveAttempts'),0);
  const point=await client.evaluate(`(()=>{const r=document.querySelector('[data-conversation-action=archive]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  for (const type of ['mousePressed','mouseReleased']) await client.send('Input.dispatchMouseEvent',{type,...point,button:'left',clickCount:1});
  await waitForBrowserState(client,'!document.getElementById("local-card")','Trusted directory recovery acknowledged');
  assert.deepEqual(await client.evaluate('claims'),[false,true,false]);
  assert.equal(await client.evaluate('archiveAttempts'),1);
});

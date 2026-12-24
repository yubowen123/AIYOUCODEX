import test from 'node:test';
import assert from 'node:assert/strict';
import {access,readFile,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {connectFixtureBrowser,waitForBrowserState} from './helpers/browser-state.mjs';
const candidates=[process.env.AIYOUCODEX_TEST_BROWSER,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium',...[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean).map(p=>path.join(p,'Google/Chrome/Application/chrome.exe'))].filter(Boolean);
let executable;for(const p of candidates){try{await access(p);executable=p;break;}catch{}}
const source=await readFile(new URL('../inject/conversation-preview.user.js',import.meta.url),'utf8');
const taskboard=await readFile(new URL('../vendor/codex-taskboard/inject/codex-taskboard.user.js',import.meta.url),'utf8');

async function openFixture(t,html) {
 assert.ok(executable);const profile=await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT||os.tmpdir(),'aiyou-panel-controls-'));
 const server=createServer((_,r)=>{r.setHeader('content-type','text/html;charset=utf-8');r.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=spawn(executable,['--headless=new','--no-sandbox','--no-first-run','--disable-extensions','--window-size=1500,1000','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
 let client;t.after(async()=>{client?.close();browser.kill('SIGTERM');await Promise.race([new Promise(r=>browser.once('exit',r)),delay(1000)]);if(browser.exitCode==null)browser.kill('SIGKILL');await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 ({client}=await connectFixtureBrowser({browser,profile,url:`http://127.0.0.1:${server.address().port}`}));
 return client;
}

test('real project panel and common plugin controls drag, expand, restore, persist width and retain iframe/draft', {timeout:30000,skip:!executable&&process.env.AIYOUCODEX_REQUIRE_BROWSER!=='1'&&'Chrome required'},async t=>{
 const html=`<style>body{margin:0;height:100vh;display:flex}aside{width:200px;flex:none}main{height:100vh;flex:1;min-width:0;display:flex}#native-chat{flex:1;min-width:0}header{display:flex;align-items:center;gap:8px;padding:12px;height:50px;box-sizing:border-box}button{min-height:30px}iframe{width:100%;height:220px}</style><aside><nav id="app-shell-sidebar"><button aria-label="插件">插件</button></nav></aside><main><div id="native-chat"><div data-composer-body><div contenteditable id="draft">保留输入草稿</div><button>发送</button></div></div></main>`;
 const client=await openFixture(t,html);
 await client.evaluate(source);await client.evaluate("window.__CODEX_TASKBOARD_SOURCE_HASH__='fixture-controls'");await client.evaluate(taskboard);
 await client.evaluate('window.__codexTaskboardInjection__.open()');
 await waitForBrowserState(client,"document.querySelector('#codex-taskboard-page [data-aiyou-panel-expand]')!==null",'Taskboard adopts the common controls');
 const api='window.__codexConversationPreviewInjection__';
 async function click(selector){const point=await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView();const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);assert.equal(point.hit,true,selector);await client.send('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});}
 const page='#codex-taskboard-page';
 const width=()=>client.evaluate(`document.querySelector('${page}').getBoundingClientRect().width`);
 const before=await width();const start=await client.evaluate(`(()=>{const r=document.querySelector('${page} [data-aiyou-panel-resize]').getBoundingClientRect();return{x:r.x+3,y:r.y+100}})()`);
 await client.send('Input.dispatchMouseEvent',{type:'mousePressed',...start,button:'left',clickCount:1});
 await client.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:start.x+110,y:start.y,buttons:1});
 await client.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:start.x+110,y:start.y,button:'left',clickCount:1});
 const resized=await width();assert.ok(before-resized>90,{before,resized});assert.equal(Number(await client.evaluate("localStorage.getItem('codex-workspace-enhancer:side-panel-width-v1')")),Math.round(resized));
 await click(`${page} [data-aiyou-panel-expand]`);
 assert.equal(Math.round(await width()),await client.evaluate('Math.round(document.querySelector("main").getBoundingClientRect().width)'));
 assert.equal(await client.evaluate('getComputedStyle(document.querySelector("#native-chat")).visibility'),'hidden');
 assert.equal(await client.evaluate('document.querySelector("#draft").textContent'),'保留输入草稿');
 await click(`${page} [data-aiyou-panel-expand]`);assert.ok(Math.abs((await width())-resized)<1);
 await click(`${page} [data-aiyou-panel-expand]`);await client.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});assert.ok(Math.abs((await width())-resized)<1);assert.equal(await client.evaluate("document.querySelector('#codex-taskboard-page').hidden"),false);
 await click('#codex-taskboard-close');assert.equal(await client.evaluate("getComputedStyle(document.querySelector('#native-chat')).visibility"),'visible');
 // Every plugin shell, including iframe pages, uses the same opt-in contract.
 for(const name of ['skills','claude','custom','asset','reset','settings','efficiency','skill-details','conversation-settings']){
  await client.evaluate(`(()=>{const p=document.createElement('section');p.id='fixture-panel';p.innerHTML='<header><span>${name}</span><button aria-label="关闭面板">×</button></header><iframe src="about:blank"></iframe>';document.querySelector('main').append(p);${api}.initializeWorkspacePanel(p,'${name}');window.__frameBefore=p.querySelector('iframe');})()`);
  await click('#fixture-panel [data-aiyou-panel-expand]');await click('#fixture-panel [data-aiyou-panel-expand]');
  assert.equal(await client.evaluate("document.querySelector('#fixture-panel iframe')===window.__frameBefore"),true);
  assert.equal(await client.evaluate("document.querySelector('#fixture-panel').querySelectorAll('[data-aiyou-panel-expand]').length"),1);
  await client.evaluate("document.querySelector('#fixture-panel').remove()");
 }
 await client.evaluate(`${api}.openEfficiencyPanel()`);assert.equal(await client.evaluate("!!document.querySelector('#aiyoucodex-efficiency-panel [data-aiyou-panel-expand]')"),true);
 await client.evaluate(`${api}.closeEfficiencyPanel();${api}.openShortcutSettings()`);assert.equal(await client.evaluate("!!document.querySelector('#codex-sidebar-shortcut-settings-dialog [data-aiyou-panel-resize]')"),true);
 assert.equal(await client.evaluate("document.querySelector('#draft').textContent"),'保留输入草稿');
 await client.evaluate(`${api}.destroy()`);assert.equal(await client.evaluate("document.querySelectorAll('[data-aiyou-panel-expand],[data-aiyou-panel-resize]').length"),0);
});

test('flat shell plugins keep the rail, reserve the real chat and restore the host sidebar', {timeout:30000,skip:!executable&&process.env.AIYOUCODEX_REQUIRE_BROWSER!=='1'&&'Chrome required'}, async t=>{
 const html=`<html data-aiyou-theme="mecha-control"><style>
 body{margin:0;--aiyou-bg:#0c151e} [data-app-shell-workspace-row]{display:flex;height:100vh}
 aside{display:flex;box-sizing:border-box;border-right:1px solid}
 #app-shell-sidebar,#lane,[data-sidebar-navigation-root],main,#chat{display:flex;min-width:0;flex:1}
 main{flex-direction:column}#banner{flex-shrink:0}#lane{flex-direction:row}
 [data-app-action-sidebar-scroll]{height:300px;overflow:auto}
 </style><div data-app-shell-frame data-app-shell-sidebar-open="true">
 <div data-app-shell-workspace-row>
 <aside class="app-shell-left-panel" style="width:520px"><div id="app-shell-sidebar">
 <div id="lane"><div data-sidebar-navigation-root><nav><button aria-label="新对话">新对话</button>
 <div data-app-action-sidebar-scroll><div style="height:1500px"></div></div></nav></div></div>
 </div></aside>
 <main data-app-shell-main-surface><div id="banner" data-aiyou-workspace-chat></div>
 <div id="chat"><div data-composer-body><div id="draft" contenteditable="true">草稿</div></div></div></main>
 </div></div></html>`;
 const client=await openFixture(t,html);
 const api='window.__codexConversationPreviewInjection__';
 const read=()=>client.evaluate(`(()=>{
   const w=s=>Math.round(document.querySelector(s).getBoundingClientRect().width);
   return [w('aside'),w('#chat'),w('#banner'),w('[data-aiyoucodex-icon-rail]'),
      document.querySelector('[data-app-action-sidebar-scroll]').scrollTop,document.getElementById('draft').textContent];
 })()`);
 await client.evaluate(`localStorage.setItem('codex-workspace-enhancer:side-panel-width-v1','1072')`);
 await client.evaluate(source);
 await waitForBrowserState(client,'!!document.querySelector("[data-aiyoucodex-fallback-icon-rail]")','generated plugin rail');
 await client.evaluate("document.querySelector('[data-app-action-sidebar-scroll]').scrollTop=230");
 const before=await read();
 assert.equal(before[0],520);
 assert.equal(before[4],230);
 await client.evaluate(api+'.openAssetConsolePanel()');
 await waitForBrowserState(client,'document.querySelector("aside").offsetWidth===47','only rail and divider remain');
 const open=await read();
 assert.deepEqual(open,[47,open[1],0,46,230,'草稿']);
 assert.ok(open[1]>=440);
 assert.equal(await client.evaluate('getComputedStyle(document.querySelector("[data-app-shell-workspace-row]")).backgroundColor'),'rgb(12, 21, 30)');
 await client.evaluate(api+'.openAssetConsolePanel({kind:"arena"})');
 await client.evaluate("document.querySelector('#codex-asset-console-page [data-aiyou-panel-expand]').click()");
 assert.equal((await read())[1],0);
 await client.evaluate("document.querySelector('#codex-asset-console-page [data-aiyou-panel-expand]').click()");
 assert.equal((await read())[1],open[1]);
 await client.send('Emulation.setDeviceMetricsOverride',{width:980,height:700,deviceScaleFactor:1,mobile:false});
 await delay(180);
 const narrow=await read();
 assert.equal(narrow[0],47);
 assert.ok(narrow[1]>=370 && narrow[1]<open[1]);
 assert.equal(await client.evaluate("document.querySelectorAll('[data-aiyoucodex-icon-rail]').length"),1);
 await client.send('Emulation.clearDeviceMetricsOverride');
 await waitForBrowserState(client,'document.querySelector("#chat").clientWidth>=440','restore full width');

 await client.evaluate(api+'.openShortcutSettings()');
 assert.equal((await read())[0],47);
 await client.evaluate(api+'.closeOtherWorkspacePanels("none")');
 assert.deepEqual(await read(),before);
 await client.evaluate(`document.querySelector('aside').style.width='385px';${api}.openAssetConsolePanel()`);
 await client.evaluate("document.querySelector('.codex-asset-console-close').click()");
 assert.equal((await read())[0],385);
 await client.evaluate(`document.querySelector('aside').hidden=true;document.querySelector('aside').style.display='none';${api}.openAssetConsolePanel();document.querySelector('.codex-asset-console-close').click()`);
 assert.equal((await read())[0],0);
 await client.evaluate(api+'.destroy()');
});

test('separate navigation rail survives plugin replacement, removal and inactive pages', {timeout:30000,skip:!executable&&process.env.AIYOUCODEX_REQUIRE_BROWSER!=='1'&&'Chrome required'},async t=>{
 const client=await openFixture(t,`<style>body{display:flex;height:100vh;margin:0}aside{width:420px;flex:none}
 main{flex:1;min-width:0;display:flex}nav{width:64px;flex:none}</style>
 <nav data-app-navigation-rail><button aria-label="Home">Home</button></nav>
 <aside id="app-shell-sidebar"><div data-app-action-sidebar-scroll></div></aside>
 <main><div data-composer-body>Chat</div></main>`);
 await client.evaluate(source);
 await client.evaluate(`(()=>{
   const api=window.__codexConversationPreviewInjection__;
   const {surface}=api.getWorkspacePanelMount();
   const panel=document.createElement('section');
   panel.id='fixture';panel.innerHTML='<header></header>';surface.append(panel);
   api.initializeWorkspacePanel(panel,'canvas-workspace');
 })()`);
 const size=()=>client.evaluate("[document.querySelector('aside').offsetWidth,document.querySelector('nav').offsetWidth]");
 assert.deepEqual(await size(),[0,64]);
 await client.evaluate("document.querySelector('main').setAttribute('data-app-shell-active-page','false')");
 assert.deepEqual(await size(),[420,64]);
 await client.evaluate("document.querySelector('main').removeAttribute('data-app-shell-active-page');document.querySelector('#fixture').setAttribute('data-codex-workspace-side-panel','openchatcut')");
 assert.deepEqual(await size(),[0,64]);
 await client.evaluate("document.querySelector('#fixture').remove()");
 assert.deepEqual(await size(),[420,64]);
 await client.evaluate('window.__codexConversationPreviewInjection__.destroy()');
});

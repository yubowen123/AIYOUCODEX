import test from 'node:test';
import assert from 'node:assert/strict';
import {access, readFile, mkdtemp, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {connectFixtureBrowser, waitForBrowserState} from './helpers/browser-state.mjs';

let executable;
for (const file of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean)) {
  try { await access(file); executable = file; break; } catch {}
}
const options={timeout:30000,skip:!executable&&'Isolated browser unavailable'};
const snapshot={schemaVersion:1,revision:1,categories:[{id:'chat',label:'对话',group:'模型'}],providers:[{id:'openai',name:'OpenAI',defaultBaseUrl:'https://api.example.invalid',protocols:['openai-compatible'],capabilities:['chat']}],connections:[{id:'shared',providerId:'openai',name:'全局连接',baseUrl:'https://api.example.invalid',protocol:'openai-compatible',authType:'bearer',authHeader:'Authorization',enabled:true,credentialRef:'SHARED_FIXTURE_KEY',configured:true,models:[{id:'chat-model',name:'对话模型',capabilities:['chat']}]}],defaults:{chat:{connectionId:'shared',modelId:'chat-model'}},consumers:[]};
async function fixture(t){
  const profile=await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT||os.tmpdir(),'aiyou-settings-'));
  const requests={reads:0,writes:[]};
  const server=createServer(async(req,res)=>{
    const url=new URL(req.url,'http://fixture.invalid');
    if(url.pathname==='/model-services') {requests.reads++;res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,value:snapshot}));return;}
    if(url.pathname==='/model-services/api') {const chunks=[];for await(const chunk of req)chunks.push(chunk);requests.writes.push(JSON.parse(Buffer.concat(chunks)));res.writeHead(403,{'content-type':'application/json'});res.end(JSON.stringify({ok:false,error:'Read-only fixture'}));return;}
    if(url.pathname.startsWith('/model-services/ui/')) {const name=url.pathname.split('/').at(-1)||'index.html';if(!['index.html','app.js','style.css'].includes(name)){res.writeHead(404);res.end();return;}res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8');res.end(await readFile(new URL('../model-services/public/'+name,import.meta.url)));return;}
    res.setHeader('content-type','text/html');res.end('<!doctype html><html><body></body></html>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin=`http://127.0.0.1:${server.address().port}`;
  const browser=spawn(executable,['--headless=new','--no-sandbox','--no-first-run','--no-default-browser-check','--disable-extensions','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});let client;
  t.after(async()=>{client?.close();browser.kill('SIGTERM');await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),delay(1500)]);if(browser.exitCode==null)browser.kill('SIGKILL');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  ({client}=await connectFixtureBrowser({browser,profile,url:origin}));
  await client.evaluate(`document.body.innerHTML='<section id="settings"><div class="codex-shortcut-settings-body"><section id="appearance-owner" data-aiyou-settings-group="appearance"><input id="opacity" value="0.5"></section><form id="provider" data-aiyou-settings-group="api"><input id="key" type="password"></form><section id="workspace-owner" data-aiyou-settings-group="workspace"><input id="folder" value="original"></section></div></section><div contenteditable id="chat">原聊天草稿</div>';
    window.writes=0;window.themeCancels=0;window.ownerNodes=[...document.querySelector('.codex-shortcut-settings-body').children];window.providerOwner=document.getElementById('provider');providerOwner.querySelector('input').value='fixture-detached-owner-secret';providerOwner.onsubmit=e=>{e.preventDefault();writes++};
    window.context={threadId:'old-thread',projectId:'old-project'};window.bindings=[];window.ownerMounts=0;window.moduleOpens=0;window.codexSidebarOpenAssetConsole=raw=>bindings.push(JSON.parse(raw));
    window.__codexConversationPreviewInjection__={openShortcutSettings(){document.getElementById('settings').hidden=false;window.__AIYOU_SETTINGS_HUB__.mount(document.getElementById('settings'));},getActiveTaskContext(){return context}};
    window.__aiyouAgentWorkspace__={open(){moduleOpens++}};window.__aiyouCanvasInjection__={open(){moduleOpens++}};window.__aiyouOpenChatCutInjection__={open(){moduleOpens++}};`);
  const source=await readFile(new URL('../inject/settings-hub.user.js',import.meta.url),'utf8');
  await client.evaluate(source);
  const resolve=async()=>{
    await waitForBrowserState(client,'bindings.length>0','Global settings bridge is requested');
    await client.evaluate(`__AIYOU_SETTINGS_HUB__.resolveModuleSettings({requestId:bindings.at(-1).requestId,ok:true,data:{url:location.origin+'/model-services/ui/?apiBase=/model-services'}})`);
    await waitForBrowserState(client,'document.querySelector("iframe[data-aiyou-model-services]")?.contentWindow.__AIYOU_MODEL_SERVICES_UI__?.getState().connections===1','Real shared configuration UI mounts');
  };
  return {client,requests,source,resolve};
}
const child='document.querySelector("iframe[data-aiyou-model-services]").contentWindow';

test('API settings use one global UI, retain drafts across all navigation, and restore original owners on dispose',options,async t=>{
  const {client,requests,source,resolve}=await fixture(t);
  await client.evaluate(`document.getElementById('opacity').value='0.9';document.getElementById('folder').value='dirty-folder';context={};__AIYOU_SETTINGS_HUB__.open('api')`);
  await resolve();
  assert.deepEqual(await client.evaluate('Object.keys(bindings[0]).sort()'),['action','kind','requestId'],'Global API request has no conversation or project context');
  assert.equal(await client.evaluate('bindings[0].kind'),'model-services');
  assert.equal(await client.evaluate('document.querySelectorAll("[data-aiyou-settings-category]").length'),6);
  assert.equal(await client.evaluate('document.querySelectorAll("[data-aiyou-settings-panel]:not([hidden])").length'),1);
  assert.equal(await client.evaluate('document.querySelectorAll("[data-aiyou-settings-panel=api] iframe").length'),1);
  assert.equal(await client.evaluate('document.getElementById("provider")'),null,'Old per-module API form is detached, not copied into global UI');
  assert.equal(await client.evaluate('providerOwner.querySelector("input").value'),'fixture-detached-owner-secret');
  assert.equal(await client.evaluate(`${child}.document.body.textContent.includes('fixture-detached-owner-secret')`),false);
  await client.evaluate(`window.sharedFrame=document.querySelector('iframe[data-aiyou-model-services]');window.sharedWindow=sharedFrame.contentWindow;sharedWindow.document.querySelector('[data-connection=shared]').click();const input=sharedWindow.document.querySelector('[aria-label=连接名称]');input.value='全局未保存草稿';input.dispatchEvent(new Event('input',{bubbles:true}));const key=sharedWindow.document.querySelector('[data-key-input]');key.value='fixture-unsaved-global-key';key.dispatchEvent(new Event('input',{bubbles:true}));`);
  for(const group of ['workspace','appearance','agents','modules','system','api'])await client.evaluate(`__AIYOU_SETTINGS_HUB__.open(${JSON.stringify(group)})`);
  assert.equal(await client.evaluate('bindings.length'),1,'API aliases and context changes reuse the one global frame');
  assert.equal(await client.evaluate('ownerMounts'),0,'Legacy API adapter forms are not mounted');
  assert.equal(await client.evaluate('moduleOpens'),0,'API navigation does not jump to individual modules');
  assert.equal(await client.evaluate('document.querySelectorAll("[data-aiyou-settings-panel=api] .aiyou-settings-card").length'),0);
  assert.equal(await client.evaluate('document.querySelector("iframe[data-aiyou-model-services]")===sharedFrame'),true);
  assert.equal(await client.evaluate(`${child}.document.querySelector('[aria-label=连接名称]').value`),'全局未保存草稿');
  assert.equal(await client.evaluate(`${child}.document.querySelector('[data-key-input]').value`),'fixture-unsaved-global-key');
  await client.evaluate(`__AIYOU_SETTINGS_HUB__.beforeClose(document.getElementById('settings'));document.getElementById('settings').hidden=true;__AIYOU_SETTINGS_HUB__.open('api')`);
  assert.equal(await client.evaluate(`${child}.__AIYOU_MODEL_SERVICES_UI__.getState().dirty`),true,'Closing and reopening the outer settings preserves the staged global form');
  assert.equal(requests.reads,1);assert.deepEqual(requests.writes,[]);assert.equal(await client.evaluate('writes'),0);
  await client.evaluate(source);
  assert.equal(await client.evaluate('document.querySelectorAll(".aiyou-settings-nav").length'),1,'Idempotent reload does not nest another settings Hub');
  await client.evaluate('__AIYOU_SETTINGS_HUB__.dispose()');
  assert.equal(await client.evaluate('document.querySelectorAll("iframe[data-aiyou-model-services]").length'),0);
  assert.equal(await client.evaluate('document.querySelectorAll("#aiyou-settings-hub-style").length'),0);
  assert.equal(await client.evaluate('!!window.__AIYOU_SETTINGS_HUB__'),false);
  assert.equal(await client.evaluate('[...document.querySelector(".codex-shortcut-settings-body").children].every((node,index)=>node===ownerNodes[index])'),true,'Dispose restores original DOM identity and order');
  assert.equal(await client.evaluate('document.getElementById("provider")===providerOwner'),true);
  assert.equal(await client.evaluate('document.getElementById("key").value'),'fixture-detached-owner-secret');
  assert.equal(await client.evaluate('document.getElementById("folder").value'),'dirty-folder');
  await client.evaluate('providerOwner.requestSubmit()');assert.equal(await client.evaluate('writes'),1,'Original API owner listener is still attached after restoration');
  assert.equal(await client.evaluate('document.getElementById("chat").textContent'),'原聊天草稿');
  assert.deepEqual(requests.writes,[]);
});

test('owned API frame messaging validates both source and origin; theme updates do not reset dirty forms',options,async t=>{
  const {client,resolve,requests}=await fixture(t);await client.evaluate(`__AIYOU_SETTINGS_HUB__.open('api')`);await resolve();
  await client.evaluate(`window.frame=document.querySelector('iframe[data-aiyou-model-services]');window.receivedThemes=[];frame.contentWindow.addEventListener('message',event=>{if(event.data?.type==='aiyou-model-services:theme')receivedThemes.push(event.data)});`);
  await client.evaluate(`dispatchEvent(new MessageEvent('message',{source:window,origin:location.origin,data:{type:'aiyou-model-services:ready'}}));dispatchEvent(new MessageEvent('message',{source:frame.contentWindow,origin:'https://untrusted.invalid',data:{type:'aiyou-model-services:ready'}}));`);
  // A second read from the frame guarantees all preceding posted messages have drained.
  await client.evaluate(`${child}.document.readyState`);
  assert.equal(await client.evaluate('receivedThemes.length'),0,'Neither another source nor another origin can request theme data');
  await client.evaluate(`dispatchEvent(new MessageEvent('message',{source:frame.contentWindow,origin:location.origin,data:{type:'aiyou-model-services:ready'}}))`);
  await waitForBrowserState(client,'receivedThemes.length===1','Only owned source and origin receive theme response');
  await client.evaluate(`frame.contentWindow.document.querySelector('[data-connection=shared]').click();const input=frame.contentWindow.document.querySelector('[aria-label=连接名称]');input.value='主题切换中的草稿';input.dispatchEvent(new Event('input',{bubbles:true}));document.documentElement.style.setProperty('--aiyou-ui-text','#f4f7fb');document.documentElement.style.setProperty('--aiyou-ui-bg','#101923');`);
  await waitForBrowserState(client,`${child}.getComputedStyle(${child}.document.querySelector('h1')).color==='rgb(244, 247, 251)'`,'Semantic theme reaches real shared UI');
  assert.equal(await client.evaluate(`${child}.document.querySelector('[aria-label=连接名称]').value`),'主题切换中的草稿');
  await client.evaluate(`dispatchEvent(new MessageEvent('message',{source:window,origin:location.origin,data:{type:'aiyou-model-services:close'}}));dispatchEvent(new MessageEvent('message',{source:frame.contentWindow,origin:'https://untrusted.invalid',data:{type:'aiyou-model-services:close'}}));`);
  assert.equal(await client.evaluate('document.querySelector("[data-aiyou-settings-category=api]").getAttribute("aria-selected")'),'true');
  await client.evaluate(`${child}.document.querySelector('[data-close]').click()`);
  await waitForBrowserState(client,'document.querySelector("[data-aiyou-settings-category=appearance]").getAttribute("aria-selected")==="true"','Owned close returns to appearance without navigating modules');
  await client.evaluate(`__AIYOU_SETTINGS_HUB__.open('api')`);
  assert.equal(await client.evaluate(`${child}.document.querySelector('[aria-label=连接名称]').value`),'主题切换中的草稿');
  assert.equal(requests.writes.length,0);
});

test('a disposed or detached settings owner cannot append a late API frame',options,async t=>{
  const {client,source}=await fixture(t);
  await client.evaluate(`__AIYOU_SETTINGS_HUB__.open('api');window.pendingRequest=bindings.at(-1);window.oldHub=__AIYOU_SETTINGS_HUB__;__AIYOU_SETTINGS_HUB__.dispose()`);
  assert.equal(await client.evaluate(`oldHub.resolveModuleSettings({requestId:pendingRequest.requestId,ok:true,data:{url:location.origin+'/model-services/ui/?apiBase=/model-services'}})`),false);
  assert.equal(await client.evaluate('document.querySelectorAll("iframe").length'),0);
  await client.evaluate(source);
  await client.evaluate(`__AIYOU_SETTINGS_HUB__.open('api');window.detachedRequest=bindings.at(-1);document.getElementById('settings').remove();const next=document.createElement('section');next.id='settings';next.innerHTML='<div class="codex-shortcut-settings-body"><section data-aiyou-settings-group="appearance">new owner</section></div>';document.body.prepend(next);__AIYOU_SETTINGS_HUB__.mount(next);`);
  assert.equal(await client.evaluate(`__AIYOU_SETTINGS_HUB__.resolveModuleSettings({requestId:detachedRequest.requestId,ok:true,data:{url:location.origin+'/model-services/ui/?apiBase=/model-services'}})`),false,'Detaching an outer owner cancels the old pending request');
  assert.equal(await client.evaluate('document.querySelectorAll("iframe").length'),0);
  assert.equal(await client.evaluate('document.querySelectorAll(".aiyou-settings-nav").length'),1);
  await client.evaluate('__AIYOU_SETTINGS_HUB__.dispose()');
});

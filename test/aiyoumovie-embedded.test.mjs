import assert from 'node:assert/strict';
import test from 'node:test';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AssetConsoleBridge } from '../lib/asset-console-bridge.mjs';
import { EfficiencyBridge } from '../lib/efficiency-bridge.mjs';
import { connectFixtureBrowser, waitForBrowserState } from './helpers/browser-state.mjs';

const editingSource=await readFile(new URL('../inject/openchatcut.user.js',import.meta.url),'utf8')
let executable;
for (const candidate of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map(directory => path.join(directory, 'Google/Chrome/Application/chrome.exe'))].filter(Boolean)) {
  try { await access(candidate); executable = candidate; break; } catch {}
}
import {createEditor} from '../vendor/aiyoumovie/engine.cjs'
import {transport,windowsEndpoint} from '../plugins/openchatcut/server/movie.mjs'
test('AIYOUMOVIE in the workspace uses the real timeline, scoped MCP and native user clicks', {timeout:50000,skip:!executable&&!process.env.AIYOUCODEX_REQUIRE_BROWSER},async t=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'movie-inline-'))
  const profile=path.join(directory,'browser')
  const native=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<!doctype html><style>*{margin:0}main{height:900px}section{height:100%}[data-app-shell-workspace-row]{position:relative;isolation:isolate}webview{position:fixed;inset:60px 0 0 50%}</style><div data-app-shell-workspace-row><main data-aiyou-workspace-dock></main></div><webview></webview>')})
  await new Promise(r=>native.listen(0,'127.0.0.1',r))
  const url='http://127.0.0.1:'+native.address().port
  const browser=spawn(executable,['--headless=new','--no-sandbox','--no-first-run','--no-default-browser-check','--disable-extensions','--window-size=1440,1000','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']})
  const editor=createEditor({root:directory})
  let client,bridge,api
  t.after(async()=>{
    await editor.dispose()
    api?.dispose()
    await bridge?.dispose()
    client?.close()
    browser.kill()
    native.closeAllConnections()
    native.close()
    await delay(500)
    await rm(directory,{recursive:true,force:true,maxRetries:5})
  })
  ;({client}=await connectFixtureBrowser({browser,profile,url}))
  const tokenPath=path.join(directory,'test-token')
  await writeFile(tokenPath,randomBytes(24).toString('hex'))
  bridge=new AssetConsoleBridge({staticRoot:directory,tokenPath,port:native.address().port})
  await bridge.install(client)
  api=new EfficiencyBridge({request:async()=>({url:(await bridge.setupProxy(bridge.generation,{kind:'openchatcut',origin:'aiyoumovie:embedded',requestScoped:editor.request})).embedUrl})},{binding:'__AIYOUCODEX_OPENCHATCUT_REQUEST__',resolver:'resolveOpenChatCutRequest'})
  await api.install(client)
  await client.evaluate('window.__codexConversationPreviewInjection__={getWorkspacePanelMount:()=>({surface:document.querySelector("main")}),resolveOpenChatCutRequest:r=>window.__aiyouOpenChatCut__.resolve(r)}')
  await client.evaluate(editingSource)
  await client.evaluate('window.__aiyouOpenChatCut__.open()')
  await waitForBrowserState(client,'!!document.querySelector("iframe")','inline frame on sidebar open')
  const proxy=bridge.openChatCutProxy
  const frame=async expression=>{
    const id=[...proxy.assetSessions][0]
    if(!id)return null
    const result=await client.send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true},id)
    if(result.exceptionDetails)throw Error(result.exceptionDetails.exception?.description)
    return result.result.value
  }
  const wait=(expr,why)=>waitForBrowserState({evaluate:frame},expr,why,8000)
  await wait("document.readyState==='complete'&&!!window.movie&&typeof activate==='function'&&editorReady",'renderer ready')
  await waitForBrowserState(client,'document.querySelector("[data-movie-settings]")?.disabled===false','shared title bar ready')
  const layer=()=>client.evaluate('document.elementFromPoint(innerWidth-40,110).tagName')
  assert.equal(await layer(),'IFRAME')
  await client.evaluate('window.__aiyouOpenChatCut__.close()')
  assert.equal(await layer(),'WEBVIEW')
  await client.evaluate('window.__aiyouOpenChatCut__.open()')
  assert.equal(await layer(),'IFRAME')
  assert.equal(await frame("document.querySelector('.toolbar').offsetHeight"),0)
  assert.equal(await frame("!!document.querySelector('.brand,#settingsButton')"),false)
  await client.evaluate('document.querySelector("[data-movie-settings]").click()')
  await wait("document.getElementById('settings').open",'host settings opens the embedded editor dialog')
  await frame("document.getElementById('settings').close()")
  await frame("call('createProject',{name:'内嵌剪辑测试'}).then(activate).then(()=>true)")
  assert.ok(await frame("document.querySelector('.toolbar').offsetHeight>0&&!document.getElementById('exportVideo').hidden"))
  const file=path.join(directory,'codex-session.json')
  const send=transport(windowsEndpoint(JSON.parse(await readFile(file,'utf8'))))
  const rpc=async(name,args={})=>{
    const out=await send('tools/call',{name,arguments:args},4000)
    assert.equal(out.isError,false,out.content[0].text)
    return JSON.parse(out.content[0].text)
  }
  assert.equal((await rpc('get_project')).clips.length,0)
  assert.ok(!(await send('tools/list')).tools.some(t=>t.name==='review'))
  const stage=async(existing=0)=>{
    const {plan_id}=await rpc('begin_edit_plan',{goal:'并行放置两个片段'})
    for(const start of [existing*3,existing*3+3])await rpc('add_solid',{plan_id,start,duration:2,color:'#5696dd'})
    assert.equal((await rpc('submit_edit_plan',{plan_id})).state,'awaiting_confirmation')
    assert.equal((await rpc('get_project')).clips.length,existing)
    await wait("!document.querySelector('#codexPlan').hidden&&!document.querySelector('#runPlan').hidden",'review visible')
    return plan_id
  }
  async function click(id){
    const [x,y]=await frame("(()=>{const r=document.getElementById('"+id+"').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()")
    const [left,top]=await client.evaluate('(()=>{const r=document.querySelector("iframe").getBoundingClientRect();return [r.x,r.y]})()')
    for (const type of ['mousePressed','mouseReleased'])await client.send('Input.dispatchMouseEvent',{type,x:x+left,y:y+top,button:'left',clickCount:1})
  }
  const first=await stage()
  await click('dropPlan')
  await wait("document.querySelector('#planState').textContent.includes('已取消')",'cancelled')
  assert.equal((await rpc('get_edit_plan_status',{plan_id:first})).state,'cancelled')
  await frame("window.peak=0;new MutationObserver(()=>peak=Math.max(peak,document.querySelectorAll('#crew .cursor').length)).observe(document.getElementById('crew'),{childList:true});true")
  // Hosts (including CI desktops) can opt out of animation. Exercise both
  // preferences on the actual cross-origin editor without changing the OS.
  for(const [preference,expectedCursors,clips] of [['no-preference',2,2],['reduce',0,4]]){
    const features=[{name:'prefers-reduced-motion',value:preference}]
    await client.send('Emulation.setEmulatedMedia',{features})
    await client.send('Emulation.setEmulatedMedia',{features},[...proxy.assetSessions][0])
    assert.equal(await frame("matchMedia('(prefers-reduced-motion: reduce)').matches"),preference==='reduce')
    await frame('window.peak=0')
    const id=await stage(clips-2)
    await click('runPlan')
    await wait("document.querySelector('#planState').textContent.includes('已完成')",'finished')
    assert.equal((await rpc('get_edit_plan_status',{plan_id:id})).state,'finished')
    assert.equal((await rpc('get_project')).clips.length,clips)
    assert.equal(await frame('window.peak'),expectedCursors,preference)
  }
  assert.equal(await client.evaluate('location.origin'),url)
})

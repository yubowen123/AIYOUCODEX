import assert from 'node:assert/strict';
import test from 'node:test';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {access,mkdtemp,readFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {createCanvasController,CANVAS_BASE_PATH} from '../lib/canvas-controller.mjs';
import {AssetConsoleBridge} from '../lib/asset-console-bridge.mjs';
import {connectFixtureBrowser,waitForBrowserState} from './helpers/browser-state.mjs';

let executable;
for(const candidate of [process.env.AIYOUCODEX_TEST_BROWSER,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean))try{await access(candidate);executable=candidate;break;}catch{}

test('real recovered canvas loads through the production strict-CSP proxy and saves through its native command transport',{
  timeout:90000,skip:!executable&&'Requires isolated Chrome/Chromium',
},async t=>{
  const directory=await mkdtemp(path.join(process.env.AIYOUCODEX_TEST_OUTPUT_DIRECTORY||os.tmpdir(),'canvas-real-proxy-')),profile=path.join(directory,'browser');
  let client,bridge,controller,browser;
  const messages=[],blocked=[];
  const host=createServer((_req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.setHeader('content-security-policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-src https://web-sandbox.oaiusercontent.com; connect-src 'self' https://web-sandbox.oaiusercontent.com; img-src 'self' data: blob:");res.end('<!doctype html><html><head></head><body><main id="native-chat"><div contenteditable="true">保留聊天草稿</div></main><style>body{margin:0}iframe{display:block;width:1400px;height:1000px;border:0}</style></body></html>');});
  await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await bridge?.dispose();client?.close();if(browser){browser.kill('SIGTERM');await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),new Promise(resolve=>setTimeout(resolve,1200))]);if(browser.exitCode===null)browser.kill('SIGKILL');}await controller?.dispose();host.closeAllConnections();await new Promise(resolve=>host.close(resolve));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  controller=createCanvasController({stateRoot:path.join(directory,'state'),connectionPath:path.join(directory,'controller.json'),assets:{list:async()=>[],get:async()=>null}});
  const descriptor=await controller.start(),threadId='strict-csp-chat',project=await controller.request({action:'projects',operation:'create',threadId,title:'严格CSP真实画布'});
  await controller.request({action:'open',threadId,projectId:project.projectId});
  const identity={sessionId:threadId,projectId:project.projectId,panelId:'panel_strict_csp'};
  const response=await fetch(descriptor.origin+CANVAS_BASE_PATH+'/join',{method:'POST',headers:{'x-aiyou-canvas-token':descriptor.token,'content-type':'application/json'},body:JSON.stringify(identity)}),joined=(await response.json()).value;
  assert.equal(response.status,200);
  browser=spawn(executable,['--headless=new','--no-sandbox','--no-first-run','--no-default-browser-check','--disable-extensions','--window-size=1600,1150','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
  ({client}=await connectFixtureBrowser({browser,profile,url:`http://127.0.0.1:${host.address().port}`}));
  bridge=new AssetConsoleBridge({canvasStatus:async()=>descriptor,logger:message=>messages.push(message)});
  const failRequest=bridge.failRequest.bind(bridge);
  bridge.failRequest=async(proxy,event,sessionId,options)=>{blocked.push({path:new URL(event.request.url).pathname.replace(/\/__codex_asset_console__\/[a-f0-9]+/g,'/owned'),reason:options?.reasonCode});return failRequest(proxy,event,sessionId,options);};
  await bridge.install(client);
  const realUrl=descriptor.origin+CANVAS_BASE_PATH+'/ui/?'+new URLSearchParams({...identity,writerToken:joined.writerToken,baseRevision:String(joined.baseRevision||0)}),url=await bridge.embedCanvas(realUrl,{token:descriptor.token});
  await client.evaluate(`const panel=document.createElement('section');panel.id='aiyoucodex-canvas-workspace';const frame=document.createElement('iframe');frame.dataset.aiyouCanvasFrame='';frame.src=${JSON.stringify(url)};panel.append(frame);document.body.append(panel);window.fixtureCanvasFrame=frame;window.fixtureCspViolations=[];document.addEventListener('securitypolicyviolation',e=>fixtureCspViolations.push(e.violatedDirective))`);
  await waitForBrowserState({evaluate:async()=>{const state=await controller.request({action:'capabilities',threadId});return state.canvas.status==='ready';}},'true','The actual original canvas registers through the production proxy',45000);
  const before=await controller.request({action:'snapshot',threadId});
  const result=await controller.request({action:'apply',canvasAction:'write_text',threadId,requestId:'strict-csp-real-write',expectedRevision:before.revision,payload:{nodeName:'CSP 实际节点',content:'受控代理中的真实持久化'}});
  assert.equal(result.status,'completed');assert.ok(result.saveReceipt.bytes>0);
  assert.ok(result.snapshot.nodes.some(node=>node.name==='CSP 实际节点'||node.nodeName==='CSP 实际节点'));
  const raw=await readFile(result.saveReceipt.path);assert.equal(createHash('sha256').update(raw).digest('hex'),result.saveReceipt.sha256);
  let actualVisibility;
  const measure=async()=>{
    if(typeof document==='undefined'||!document.querySelector('[data-canvas-container="true"]'))return null;
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const visible=element=>{if(!element)return false;const r=element.getBoundingClientRect(),s=getComputedStyle(element);return r.width>10&&r.height>10&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0;};
    const unoccluded=element=>{if(!visible(element))return false;const r=element.getBoundingClientRect(),x=Math.max(0,Math.min(innerWidth-1,r.x+r.width/2)),y=Math.max(0,Math.min(innerHeight-1,r.y+r.height/2)),top=document.elementFromPoint(x,y);return Boolean(top&&(element===top||element.contains(top)));};
    const nodes=[...document.querySelectorAll('.node-wrapper[data-node-id]')],toolbars=[...document.querySelectorAll('.left-toolbar-dock-side,.left-toolbar-dock-bottom,[data-canvas-bottom-left-dock],[data-canvas-top-navbar]')];
    return{canvas:true,booting:document.documentElement.hasAttribute('data-canvas-booting'),splashVisible:[...document.querySelectorAll('.canvas-boot-splash')].some(visible),nodeCount:nodes.length,visibleNodes:nodes.filter(visible).length,unoccludedNodes:nodes.filter(unoccluded).length,visibleToolbars:toolbars.filter(visible).length};
  };
  await waitForBrowserState({evaluate:async()=>{
    for(const proxy of bridge.proxies){if(proxy.kind!=='canvas')continue;for(const sessionId of proxy.assetSessions){try{const response=await client.send('Runtime.evaluate',{expression:'('+measure.toString()+')()',awaitPromise:true,returnByValue:true},sessionId);if(response.result?.value?.canvas)actualVisibility=response.result.value;}catch{}}}
    return Boolean(actualVisibility&&!actualVisibility.booting&&!actualVisibility.splashVisible&&actualVisibility.visibleNodes>0&&actualVisibility.unoccludedNodes>0&&actualVisibility.visibleToolbars>0);
  }},'true','The actual original node and toolbar are visible, unobscured and past the separate boot splash',15000);
  assert.ok(actualVisibility.unoccludedNodes>0,JSON.stringify(actualVisibility));
  assert.ok(actualVisibility.visibleToolbars>0,JSON.stringify(actualVisibility));
  t.diagnostic(JSON.stringify({actualVisibility}));
  assert.equal(await client.evaluate(`document.querySelector('#native-chat [contenteditable]').textContent`),'保留聊天草稿');
  assert.equal(await client.evaluate(`fixtureCanvasFrame.src.includes(${JSON.stringify(descriptor.token)})`),false);
  assert.equal(await client.evaluate(`fixtureCanvasFrame.src.includes('127.0.0.1')`),false);
  assert.deepEqual(await client.evaluate('fixtureCspViolations'),[]);
  assert.ok(!messages.some(message=>/failure|error/i.test(message)),JSON.stringify({messages,blocked}));
});

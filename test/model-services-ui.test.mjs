import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm,access} from 'node:fs/promises';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {Readable} from 'node:stream';
import {connectFixtureBrowser,waitForBrowserState} from './helpers/browser-state.mjs';
import {createModelServices} from '../lib/model-services/registry.mjs';
import {createModelServicesHandler} from '../lib/model-services/http.mjs';

let executable;
for(const file of [process.env.AIYOUCODEX_TEST_BROWSER,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/chromium'].filter(Boolean))try{await access(file);executable=file;break;}catch{}
function snapshot(){return {schemaVersion:1,revision:1,categories:[{id:'chat',label:'对话 / LLM',group:'模型'},{id:'image',label:'图片生成',group:'生成'},{id:'network',label:'网络代理',group:'工具'}],providers:[{id:'shared',name:'共享模型服务',defaultBaseUrl:'https://example.invalid/v1',protocols:['openai-compatible'],capabilities:['chat','image'],credentialNames:['API_KEY'],credentials:[{ref:'SHARED_EXISTING_REF',configured:true,source:'environment'}]},{id:'network',name:'网络连接',defaultBaseUrl:'https://proxy.invalid',protocols:['custom'],capabilities:['network'],credentialNames:[]}],connections:[{id:'common',providerId:'shared',name:'统一连接',baseUrl:'https://example.invalid/v1',protocol:'openai-compatible',authType:'bearer',authHeader:'Authorization',enabled:true,credentialRef:'SHARED_EXISTING_REF',configured:true,credentialSource:'shared-store',capabilities:['chat','image'],models:[{id:'chat-one',name:'对话模型',capabilities:['chat'],request:{path:'/v1/chat/completions',body:{model:'{{model}}'}},response:{textPath:'choices.0.message.content'}},{id:'image-one',name:'图像模型',capabilities:['image']}],updatedAt:'v1'},{id:'network-one',providerId:'network',name:'网络服务',baseUrl:'https://proxy.invalid',protocol:'custom',authType:'none',enabled:true,configured:false,capabilities:['network'],models:[],updatedAt:'v1'}],defaults:{chat:{connectionId:'common',modelId:'chat-one'},image:{connectionId:'common',modelId:'image-one'}},consumers:[{id:'canvas',name:'创作画布',capabilities:['image'],protocols:['openai-compatible'],inherit:true,status:'inherited'},{id:'clip',name:'剪辑工具',capabilities:['chat','image'],protocols:['custom'],inherit:false,status:'unsupported-protocol'}]};}
async function fixture(t,{realCore=false,empty=false,uiPath='/model-services/ui/',query={}}={}){
 const directory=await mkdtemp(path.join(os.tmpdir(),'aiyou-model-services-ui-'));
 const state={snapshot:snapshot(),writes:[],reads:0,failNext:null,keys:new Map([['common','fixture-existing-key-never-returned']])};
 if(empty){state.snapshot.connections=[];state.snapshot.defaults={};}
 const source=path.resolve('model-services/public');
 let services,handler;
 if(realCore){
  services=createModelServices({home:directory,configRoot:path.join(directory,'services'),keyFile:path.join(directory,'fixture-keys.md'),env:{OPENAI_API_KEY:'fixture-env-key-never-returned'},fetcher:async()=>{throw Error('No provider request is allowed in this test');}});
  let current=await services.snapshot();
  await services.request({action:'save-connection',expectedRevision:current.revision,connection:{id:'common',providerId:'openai',name:'实际共享连接',baseUrl:'https://example.invalid/v1',protocol:'openai-compatible',authType:'bearer',credentialRef:'OPENAI_API_KEY',capabilities:['chat','image'],models:[{id:'chat-one',name:'Chat',capabilities:['chat'],request:{path:'/v1/chat/completions'}},{id:'image-one',name:'Image',capabilities:['image']}]}});
  current=await services.snapshot();
  await services.request({action:'save-connection',expectedRevision:current.revision,connection:{id:'network-one',providerId:'custom',name:'实际代理连接',baseUrl:'http://127.0.0.1:9999',protocol:'http-proxy',authType:'none',capabilities:['network'],models:[]}});
  handler=createModelServicesHandler({services,basePath:'/model-services',staticRoot:source});
 }
 const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://fixture.invalid');
  if(realCore){
   if(url.pathname==='/model-services')state.reads++;
   if(url.pathname==='/model-services/api'){const chunks=[];for await(const chunk of req)chunks.push(chunk);const raw=Buffer.concat(chunks);state.writes.push(JSON.parse(raw.toString()));const replay=Readable.from([raw]);replay.method=req.method;replay.url=req.url;replay.headers=req.headers;await handler(replay,res,url);}
   else await handler(req,res,url);
   return;
  }
  if(url.pathname==='/model-services') {state.reads++;res.setHeader('content-type','application/json');res.end(JSON.stringify(state.snapshot));return;}
  if(url.pathname==='/model-services/api'){
   const chunks=[];for await(const chunk of req)chunks.push(chunk);const body=JSON.parse(Buffer.concat(chunks).toString());state.writes.push(body);res.setHeader('content-type','application/json');
   if(state.failNext){const error=state.failNext;state.failNext=null;res.writeHead(error.status);res.end(JSON.stringify({ok:false,error:error.message}));return;}
   if(body.expectedRevision!==state.snapshot.revision){res.writeHead(409);res.end(JSON.stringify({ok:false,error:'配置版本已变化'}));return;}
   if(body.action==='discover-models'){res.end(JSON.stringify({ok:true,value:{models:[{id:'discovered-image',name:'目录模型',capabilities:['image']}]}}));return;}
   if(body.action==='save-connection'){
    const item=body.connection,id=item.id||'created-'+state.snapshot.revision,previous=state.snapshot.connections.find(value=>value.id===id);
    if(body.clearKey)state.keys.delete(id);else if(body.apiKey)state.keys.set(id,body.apiKey);
    const next={...item,id,credentialRef:'SHARED_SAVED_REF',credentialSource:'shared-store',configured:state.keys.has(id),updatedAt:'v'+(state.snapshot.revision+1)};
    state.snapshot.connections=state.snapshot.connections.filter(value=>value.id!==id);state.snapshot.connections.push(next);
    assert.ok(previous||!item.id);
   }else if(body.action==='set-defaults'){state.snapshot.defaults=Object.fromEntries(Object.entries(body.defaults).filter(([,value])=>value.connectionId));}
   else if(body.action==='delete-connection'){state.snapshot.connections=state.snapshot.connections.filter(value=>value.id!==body.id);}
   else {res.writeHead(400);res.end(JSON.stringify({ok:false,error:'未知动作'}));return;}
   state.snapshot.revision++;res.end(JSON.stringify({ok:true,value:state.snapshot}));return;
  }
  if([uiPath+'returned','/aiyoucodex-dsh/model-services/ui/returned'].includes(url.pathname)){res.setHeader('content-type','text/html');res.end('<!doctype html><p id="returned">Owned view</p>');return;}
  if(url.pathname.startsWith(uiPath)||url.pathname.startsWith('/aiyoucodex-dsh/model-services/ui/')){
   const name=url.pathname.split('/').at(-1)||'index.html';
   if(!['index.html','app.js','style.css'].includes(name)){res.writeHead(404);res.end();return;}
   res.setHeader('content-type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8');res.end(await readFile(path.join(source,name)));return;
  }
  res.writeHead(404);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const profile=path.join(directory,'profile'),browser=spawn(executable,['--headless=new','--no-sandbox','--no-first-run','--disable-extensions','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});let client;
 t.after(async()=>{client?.close();browser.kill('SIGTERM');await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),delay(1200)]);if(browser.exitCode==null)browser.kill('SIGKILL');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const origin=`http://127.0.0.1:${server.address().port}`;
 ({client}=await connectFixtureBrowser({browser,profile,url:origin+uiPath+'?'+new URLSearchParams({apiBase:'/model-services',...query})}));
 await waitForBrowserState(client,`window.__AIYOU_MODEL_SERVICES_UI__?.getState().connections===${empty?0:2}`,'Shared configuration loads');
 const click=selector=>client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const fill=(selector,value)=>client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
 const select=(selector,value)=>client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
 return {state,client,click,fill,select,services,origin};
}
const options={timeout:30000,skip:!executable&&'Isolated browser unavailable'};
test('shared API UI retains typing and cross-capability drafts, saves once, and never reads an existing Key',options,async t=>{
 const {client,state,click,fill}=await fixture(t);
 assert.equal(state.writes.length,0,'Opening configuration never probes providers or writes');
 await click('[data-connection="common"]');
 assert.equal(await client.evaluate('document.querySelector("[data-key-input]").value'),'');
 assert.equal(await client.evaluate('document.body.textContent.includes("fixture-existing-key-never-returned")'),false);
 await client.evaluate('document.querySelector("[aria-label=连接名称]").focus()');
 await client.send('Input.insertText',{text:'逐字输入'});
 assert.equal(await client.evaluate('document.activeElement.getAttribute("aria-label")'),'连接名称');
 await fill('[aria-label="连接名称"]','跨能力共享连接');
 await fill('[aria-label="API Key"]','fixture-new-key-keep-in-memory');
 await click('[data-capability="image"]');await click('[data-connection="common"]');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'跨能力共享连接');
 assert.equal(await client.evaluate('document.querySelector("[data-key-input]").value'),'fixture-new-key-keep-in-memory');
 assert.equal(await client.evaluate('localStorage.length'),0);
 assert.equal(state.writes.length,0);
 await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Connection saves');
 assert.equal(state.writes.length,1);assert.equal(state.writes[0].action,'save-connection');
 assert.equal(state.keys.get('common'),'fixture-new-key-keep-in-memory');
 assert.equal(state.snapshot.connections.find(item=>item.id==='common').models.length,2,'One credential serves multiple capability models');
 assert.deepEqual(state.snapshot.connections.find(item=>item.id==='common').models[0].request,{path:'/v1/chat/completions',body:{model:'{{model}}'}},'Editing a connection retains advanced request metadata');
 assert.deepEqual(state.snapshot.connections.find(item=>item.id==='common').models[0].response,{textPath:'choices.0.message.content'});
 assert.equal(await client.evaluate('document.querySelector("[data-key-input]").value'),'');
 await fill('[aria-label="连接名称"]','只改名称');await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===3&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Blank credential saves');
 assert.equal(state.writes[1].apiKey,'');assert.equal(state.writes[1].clearKey,false);assert.equal(state.keys.get('common'),'fixture-new-key-keep-in-memory');
 await fill('[aria-label="连接名称"]','未提交草稿');
 await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='取消修改').click()`);
 assert.equal(state.writes.length,2);assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'只改名称');
});

test('explicit directory discovery stages models without persisting or invoking generation',options,async t=>{
 const {client,state,click}=await fixture(t);await click('[data-connection="common"]');
 await click('[data-discover]');
 await waitForBrowserState(client,'!!document.querySelector(".ms-discovery-list input")','Provider directory appears');
 assert.deepEqual(state.writes.map(item=>item.action),['discover-models']);
 assert.equal(state.snapshot.connections.find(item=>item.id==='common').models.length,2);
 await click('.ms-discovery-list input');
 await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='加入所选模型').click()`);
 assert.equal(await client.evaluate('document.querySelectorAll("[data-model-index]").length'),3);
 assert.equal(state.writes.length,1);assert.equal(await client.evaluate('__AIYOU_MODEL_SERVICES_UI__.getState().dirty'),true);
 await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Explicit model save');
 assert.deepEqual(state.writes.map(item=>item.action),['discover-models','save-connection']);
 assert.equal(state.snapshot.connections.find(item=>item.id==='common').models.length,3);
});

test('defaults require a model only where needed; HTTP errors and revision conflicts retain drafts',options,async t=>{
 const {client,state,click,fill,select}=await fixture(t);
 await click('[data-capability="all"]');
 await select('[aria-label="网络代理默认连接"]','network-one');await click('[data-save-defaults]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Model-free capability saves');
 assert.deepEqual(state.snapshot.defaults.network,{connectionId:'network-one',modelId:''});
 await select('[aria-label="对话 / LLM默认连接"]','common');await click('[data-save-defaults]');
 assert.equal(state.writes.length,1);assert.match(await client.evaluate('document.querySelector("[data-global-status]").textContent'),/明确的模型/);
 await select('[aria-label="对话 / LLM默认模型"]','chat-one');
 await select('[aria-label="图片生成默认连接"]','');await click('[data-save-defaults]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===3&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Default clear saves');
 assert.equal(state.writes.at(-1).defaults.image.connectionId,'');assert.equal(state.snapshot.defaults.image,undefined);
 assert.match(await client.evaluate('document.querySelector("[data-consumer=clip]").textContent'),/协议不支持/);
 await click('[data-connection="common"]');await fill('[aria-label="连接名称"]','错误后保留名称');await fill('[aria-label="API Key"]','fixture-key-never-show-in-error');
 state.failNext={status:403,message:'拒绝 fixture-key-never-show-in-error'};await click('[data-save-connection]');
 await waitForBrowserState(client,'!__AIYOU_MODEL_SERVICES_UI__.getState().busy&&document.querySelector("[data-global-status]").textContent.includes("403")','HTTP error is visible');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'错误后保留名称');
 assert.equal(await client.evaluate('document.querySelector("[data-key-input]").value'),'fixture-key-never-show-in-error');
 assert.equal(await client.evaluate('document.querySelector("[data-global-status]").textContent.includes("fixture-key-never-show-in-error")'),false);
 state.snapshot.revision++;state.snapshot.connections.find(item=>item.id==='common').name='外部更新';
 await click('[data-save-connection]');await waitForBrowserState(client,'!__AIYOU_MODEL_SERVICES_UI__.getState().busy&&document.querySelector("[data-global-status]").textContent.includes("409")','Conflict is visible');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'错误后保留名称');
 await click('[data-refresh]');await waitForBrowserState(client,'!!document.querySelector(".ms-error")','Refresh identifies stale draft');
 assert.equal(await client.evaluate('document.querySelector("[data-save-connection]").disabled'),true);
});

test('wide and narrow layouts retain readable forms, and semantic themes never reset user input',options,async t=>{
 const {client,click,fill}=await fixture(t);await click('[data-connection="common"]');await fill('[aria-label="连接名称"]','主题切换保留');
 await client.send('Emulation.setDeviceMetricsOverride',{width:1180,height:850,deviceScaleFactor:1,mobile:false});
 assert.equal(await client.evaluate('getComputedStyle(document.querySelector(".ms-layout")).gridTemplateColumns.split(" ").length'),3);
 await client.send('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:false});
 assert.equal(await client.evaluate('getComputedStyle(document.querySelector(".ms-connections")).display'),'none');
 assert.equal(await client.evaluate('getComputedStyle(document.querySelector(".ms-mobile-controls")).display'),'grid');
 assert.equal(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'),true);
 const input=await client.evaluate('document.querySelector("[aria-label=连接名称]").getBoundingClientRect().width');assert.ok(input>270);
 await client.evaluate(`window.dispatchEvent(new MessageEvent('message',{source:window,origin:location.origin,data:{type:'aiyou-model-services:theme',variables:{'--aiyou-ui-text':'#f4f7fb','--aiyou-ui-bg':'#101923','--aiyou-ui-panel':'#172734','--aiyou-ui-card':'#1b3040','--aiyou-ui-control':'#223e50','--aiyou-ui-border':'#526d80','--aiyou-ui-link':'#76b9ff'}}}))`);
 assert.equal(await client.evaluate('getComputedStyle(document.querySelector("h1")).color'),'rgb(244, 247, 251)');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'主题切换保留');
 assert.equal(await client.evaluate('document.querySelector("[data-save-connection]").getBoundingClientRect().height<50'),true,'Buttons retain the shared compact dimensions');
});

test('new connections can save without models, explicitly clear credentials, and delete through an inline review',options,async t=>{
 const {client,state,click,fill}=await fixture(t);
 await click('[data-new-connection]');await click('[data-provider="shared"]');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=凭证来源]").value'),'SHARED_EXISTING_REF');
 await fill('[aria-label="连接名称"]','新共享连接');await fill('[aria-label="API Key"]','fixture-new-connection-key');await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','New connection saves');
 const created=state.snapshot.connections.find(item=>item.name==='新共享连接');assert.ok(created);
 assert.equal(created.models.length,0);assert.deepEqual(created.capabilities,['chat','image']);assert.equal(created.authHeader,'Authorization');
 await click('[aria-label="清除已保存的 Key"]');assert.equal(await client.evaluate('document.querySelector("[data-key-input]").disabled'),true);await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===3&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Explicit clear saves');
 assert.equal(state.writes.at(-1).clearKey,true);assert.equal(state.keys.has(created.id),false);
 const writes=state.writes.length;
 await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='删除连接').click()`);
 assert.equal(state.writes.length,writes,'Delete review does not submit');assert.match(await client.evaluate('document.querySelector("[data-connection-form]").textContent'),/即将删除/);
 await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='确认删除').click()`);
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===4&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Confirmed deletion saves');
 assert.equal(state.writes.at(-1).action,'delete-connection');assert.equal(state.snapshot.connections.some(item=>item.id===created.id),false);
});

test('production UI interoperates with the real shared registry, preserving references and advanced mappings',options,async t=>{
 const {client,state,click,fill,select,services}=await fixture(t,{realCore:true});
 assert.equal(state.writes.length,0);
 await click('[data-connection="common"]');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=凭证来源]").value'),'OPENAI_API_KEY');
 assert.equal(await client.evaluate('document.body.textContent.includes("fixture-env-key-never-returned")'),false);
 await fill('[aria-label="连接名称"]','实际契约保存');await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===3&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Production core accepts the form');
 let saved=await services.snapshot();const item=saved.connections.find(item=>item.id==='common');
 assert.equal(item.credentialRef,'OPENAI_API_KEY');assert.equal(item.configured,true);assert.deepEqual(item.models[0].request,{path:'/v1/chat/completions'});
 await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='默认路由').click()`);
 await click('[data-capability="all"]');
 await select('[aria-label="网络代理默认连接"]','network-one');await click('[data-save-defaults]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===4&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Production core accepts model-free default');
 saved=await services.snapshot();assert.deepEqual(saved.defaults.network,{connectionId:'network-one',modelId:''});
 await select('[aria-label="对话与文本默认连接"]','common');await select('[aria-label="对话与文本默认模型"]','chat-one');await click('[data-save-defaults]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===5&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Production core accepts the shared model default');
 saved=await services.snapshot();assert.equal(saved.defaults.chat.connectionId,'common');assert.equal(state.writes.some(item=>item.action==='discover-models'),false,'Configuration never probes providers implicitly');
});

test('custom credential references and protocol auth defaults remain editable without exposing credentials',options,async t=>{
 const {client,state,click,fill,select}=await fixture(t);
 state.snapshot.providers.push({id:'custom',name:'自定义服务',defaultBaseUrl:'',protocols:['openai-compatible','anthropic','gemini'],capabilities:['chat'],credentialNames:[]});
 await client.evaluate('__AIYOU_MODEL_SERVICES_UI__.refresh()');
 await waitForBrowserState(client,'document.querySelector("[data-new-connection]")!==null','Updated catalog ready');
 await click('[data-new-connection]');
 await waitForBrowserState(client,'document.querySelector("[data-provider=custom]")!==null','Custom provider available');
 await click('[data-provider="custom"]');
 await fill('[aria-label="既有凭证引用"]','MY_SERVICE_KEY');
 await select('[aria-label="接口协议"]','anthropic');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=认证方式]").value'),'api-key');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=认证请求头]").value'),'x-api-key');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=既有凭证引用]").value'),'MY_SERVICE_KEY');
 await select('[aria-label="接口协议"]','gemini');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=认证请求头]").value'),'x-goog-api-key');
 await select('[aria-label="接口协议"]','openai-compatible');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=认证方式]").value'),'bearer');
 await click('[data-save-connection]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2&&!__AIYOU_MODEL_SERVICES_UI__.getState().busy','Custom reference saves');
 assert.equal(state.writes[0].connection.credentialRef,'MY_SERVICE_KEY');
 assert.equal(state.writes[0].connection.authHeader,'Authorization');
 assert.equal(state.writes[0].apiKey,'');
});

test('owned return navigation reviews dirty drafts and never writes implicitly',options,async t=>{
 const uiPath='/__codex_asset_console__/'+'a'.repeat(64)+'/model-services/ui/';
 const {client,state,click,fill}=await fixture(t,{uiPath,query:{returnTo:uiPath+'returned',returnLabel:'返回模型竞技场'}});
 assert.equal(await client.evaluate('document.querySelector("[data-close]").textContent'),'返回模型竞技场');
 await click('[data-connection="common"]');await fill('[aria-label="连接名称"]','不能自动丢弃');await click('[data-close]');
 assert.equal(await client.evaluate('!!document.querySelector("[data-return-review]")'),true);
 assert.equal(state.writes.length,0);
 await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='继续编辑').click()`);
 assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'不能自动丢弃');
 await click('[data-close]');await click('[data-confirm-return]');
 await waitForBrowserState(client,'!!document.querySelector("#returned")','Return reaches owned view');
 assert.equal(state.writes.length,0,'Explicit discard navigates without saving');
});

test('return links cannot escape the owned proxy token or DSH assets',options,async t=>{
 const uiPath='/__codex_asset_console__/'+'a'.repeat(64)+'/model-services/ui/';
 const {client,state,origin}=await fixture(t,{uiPath});
 for(const returnTo of ['//outside.invalid/page','https://outside.invalid/page','/__codex_asset_console__/'+'b'.repeat(64)+'/model-arena/','/aiyoucodex-dsh/model-arena/ui/','/../other','/__codex_asset_console__/'+'a'.repeat(64)+'/%2foutside','/\\outside.invalid']) {
  await client.send('Page.navigate',{url:origin+uiPath+'?'+new URLSearchParams({apiBase:'/model-services',returnTo,returnLabel:'不应出现'})});
  await waitForBrowserState(client,'window.__AIYOU_MODEL_SERVICES_UI__?.getState().connections===2','Rejected return fixture loads');
  assert.equal(await client.evaluate('document.querySelector("[data-close]").textContent'),'返回设置',returnTo);
  await client.evaluate('document.querySelector("[data-close]").click()');
  assert.equal(await client.evaluate('location.pathname'),uiPath,returnTo);
 }
 const dshPath='/aiyoucodex-dsh/model-services/ui/';
 await client.send('Page.navigate',{url:origin+dshPath+'?'+new URLSearchParams({apiBase:'/model-services',returnTo:'/unowned/view'})});
 await waitForBrowserState(client,'!!document.querySelector("[data-close]")','Unowned path remains closed');
 assert.equal(await client.evaluate('document.querySelector("[data-close]").textContent'),'返回设置');
 await client.send('Page.navigate',{url:origin+dshPath+'?'+new URLSearchParams({apiBase:'/model-services',returnTo:dshPath+'returned',returnLabel:'返回 DSH 竞技场'})});
 await waitForBrowserState(client,'window.__AIYOU_MODEL_SERVICES_UI__?.getState().connections===2','DSH owned route loads');
 assert.equal(await client.evaluate('document.querySelector("[data-close]").textContent'),'返回 DSH 竞技场');
 await client.evaluate('document.querySelector("[data-close]").click()');
 await waitForBrowserState(client,'!!document.querySelector("#returned")','DSH owned return works');
 assert.equal(state.writes.length,0);
});

test('empty first-run configuration starts at a provider form and scopes defaults until All is explicitly selected',options,async t=>{
 const {client,state,click,fill}=await fixture(t,{empty:true});
 assert.equal(await client.evaluate('__AIYOU_MODEL_SERVICES_UI__.getState().capability'),'chat');
 assert.equal(await client.evaluate('__AIYOU_MODEL_SERVICES_UI__.getState().mode'),'connection');
 assert.equal(await client.evaluate('document.querySelector("[data-list-mode=providers]").getAttribute("aria-pressed")'),'true');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=服务商]").value'),'shared');
 assert.equal(await client.evaluate('document.querySelectorAll("[data-default-capability]").length'),0,'First open does not present eleven empty default forms');
 assert.equal(await client.evaluate('__AIYOU_MODEL_SERVICES_UI__.getState().dirty'),false,'Automatic first-provider selection does not pretend the user edited a draft');
 await fill('[aria-label="连接名称"]','首次配置草稿');await fill('[aria-label="API Key"]','fixture-unsaved-first-run-key');
 await click('[data-open-defaults]');
 assert.deepEqual(await client.evaluate('[...document.querySelectorAll("[data-default-capability]")].map(node=>node.dataset.defaultCapability)'),['chat']);
 await click('[data-capability="image"]');
 assert.deepEqual(await client.evaluate('[...document.querySelectorAll("[data-default-capability]")].map(node=>node.dataset.defaultCapability)'),['image']);
 await click('[data-capability="all"]');
 assert.equal(await client.evaluate('document.querySelectorAll("[data-default-capability]").length'),3);
 state.snapshot.revision=2;await click('[data-refresh]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2','Refresh preserves explicit navigation');
 assert.equal(await client.evaluate('__AIYOU_MODEL_SERVICES_UI__.getState().capability'),'all');
 await click('[data-provider="shared"]');
 assert.equal(await client.evaluate('document.querySelector("[aria-label=连接名称]").value'),'首次配置草稿');
 assert.equal(await client.evaluate('document.querySelector("[data-key-input]").value'),'fixture-unsaved-first-run-key');
 assert.equal(state.writes.length,0);
});

test('declared plugins are clearly waiting for integration and protocol names are readable',options,async t=>{
 const {client,state,click}=await fixture(t);
 state.snapshot.consumers.push({id:'declared-tool',name:'待接入工具',capabilities:['chat'],protocols:['google-genai','minimax-native','volcengine-native','dashscope','http-proxy','s3-compatible','mcp-http','future-wire'],inherit:true,status:'declared',integration:'declared',integrationNote:'尚无实际请求适配器。',bindings:[{capability:'chat',connectionId:'common',modelId:'chat-one',compatible:true}]});
 state.snapshot.revision=2;await click('[data-refresh]');
 await waitForBrowserState(client,'__AIYOU_MODEL_SERVICES_UI__.getState().revision===2','Declared consumer renders');
 const text=await client.evaluate('document.querySelector("[data-consumer=declared-tool]").textContent');
 assert.match(text,/待适配/);assert.match(text,/尚未实际接入共享配置/);assert.match(text,/尚无实际请求适配器/);
 assert.doesNotMatch(text,/declared|继承全局连接|配置匹配/);
 for(const expected of ['Google Gemini 原生','MiniMax 原生','火山方舟原生','阿里云百炼原生','HTTP 代理','S3 兼容存储','HTTP MCP 工具','其他协议（future-wire）'])assert.ok(text.includes(expected),expected);
 assert.equal(state.writes.length,0);
});

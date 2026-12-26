import test from 'node:test';
import assert from 'node:assert/strict';
import {createPrevizService} from '../lib/previz-stage/codex.mjs';
import {createPrevizModel} from '../lib/previz-stage/model.mjs';
import {loginId} from '../lib/execution-accounts.mjs';
import {previzEmbedRoute} from '../lib/previz-embed.mjs';

test('local stage loads with no model or external server and denies arbitrary file routes',async()=>{
 const service=createPrevizService({});
 const health=JSON.parse((await service.request({path:'/agent/health'})).body);
 assert.equal(health.harness,'codex');
 for(const path of ['/config.toml','/../package.json','/assets/%2e%2e/package.json','/agent/run']){
  assert.equal((await service.request({path})).status,404);
 }
 const token='a'.repeat(48);
 const url='https://web-sandbox.oaiusercontent.com/__codex_asset_console__/'+token+'/aiyoucodex-previz/agent/plan';
 assert.equal(previzEmbedRoute(url,{token,method:'POST'}),'/agent/plan');
 assert.equal(previzEmbedRoute(url,{token,method:'GET'}),null);
});
test('only one plan per session, cancel is scoped and affects no other session',async()=>{
 const service=createPrevizService({selectModel:async()=>({selection:{}}),invokeModel:async(_,{signal,sessionId})=>{
  if(sessionId==='other')return {text:'{"title":"ok","operations":[]}'};
  await new Promise(resolve=>{if(signal.aborted)resolve();else signal.addEventListener('abort',resolve,{once:true})});
 }});
 const req={path:'/agent/plan',sessionId:'one',method:'POST',body:'{"task":"demo"}'};
 const pending=service.request(req);
 assert.equal((await service.request(req)).status,409);
 assert.equal((await service.request({...req,sessionId:'other'})).status,200);
 service.cancel('one');
 assert.equal(JSON.parse((await pending).body).error,'已取消');
 await service.dispose();
});
test('only selected profile and allowed Codex model, no sending after a profile change',async()=>{
 const user={userId:'one',email:'a@example.invalid',isActive:true,sessionId:'s',selectedWorkspaceAccountId:'w'};
 const state={activeId:'default',version:1,profiles:[{id:'default'},{id:'isolated'}],executionSelection:{baseId:'base',currentId:loginId(user)}};
 const calls=[];
 const model=createPrevizModel({resolveContext:async threadId=>({threadId}),store:{read:async()=>state},connect:async profile=>{
  assert.equal(profile.id,'isolated');
  return {initialize:async()=>{},dispose:async()=>{},request:async method=>{
    calls.push(method);
    return {'accountSession/list':{sessions:[user]},'account/read':{account:user},'model/list':{data:[{model:'deepseek',isDefault:true},{model:'gpt-demo',isDefault:true}]}}[method];
  }};
 }});
 const cap=await model.capabilities();
 assert.equal(cap.selected.model,'gpt-demo');
 state.executionSelection.currentId='different';
 await assert.rejects(model({},{sessionId:'one',pinnedSelection:cap}),{code:'PREVIZ_ACCOUNT_CHANGED'});
 assert.ok(!calls.includes('turn/start'));
 await model.dispose();
});

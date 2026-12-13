import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createModelServices} from '../lib/model-services/registry.mjs';
import {createGlobalDeepSeekBindingResolver} from '../lib/codex-model-proxy.mjs';
import {createModelRouter} from '../lib/codex-model-router.mjs';
import {writeModelServiceCredential} from '../scripts/model-service-auth.mjs';
async function fixture(t) {
 const home=await mkdtemp(path.join(os.tmpdir(),'aiyou-deepseek-global-'));t.after(()=>rm(home,{recursive:true,force:true}));
 const services=createModelServices({home,env:{},fetcher:()=>{throw Error('No egress');}});
 await services.request({action:'save-connection',expectedRevision:0,connection:{id:'deepseek-fixture',providerId:'deepseek',models:[{id:'deepseek-flash',capabilities:['chat']} ]},apiKey:'fixture-private-key-one'});
 await services.request({action:'set-defaults',expectedRevision:1,defaults:{chat:{connectionId:'deepseek-fixture',modelId:'deepseek-flash'}}});
 return {home,services,resolve:createGlobalDeepSeekBindingResolver({services,command:'/fixture/node',authScript:'/fixture/model-service-auth.mjs'})};
}
const extraModel={id:'deepseek-flash',model:'deepseek-flash',displayName:'DeepSeek'};
function transport(resolveDeepSeekBinding) {
 const calls=[];let provider='openai',active=false,loaded=true;
 const call=async(method,params)=>{calls.push({method,params:structuredClone(params)});
  if(method==='thread/start'||method==='thread/resume'){provider=params.modelProvider||'openai';loaded=true;return {thread:{id:'fixture-thread',modelProvider:provider},modelProvider:provider,model:params.model};}
  if(method==='thread/read')return{thread:{id:params.threadId,modelProvider:provider,status:{type:active?'active':'idle'}}};
  if(method==='thread/unsubscribe'){loaded=false;return{};}
  if(method==='thread/loaded/list')return{data:loaded?['fixture-thread']:[]};
  if(method==='turn/start')return{turn:{id:'turn-fixture'}};
  return{};
 };
 const router=createModelRouter({call,extraModel,catalogPath:'/fixture/deepseek.json',resolveDeepSeekBinding,sleep:async()=>{},resolveContextWindow:async()=>1000000});
 return{router,calls,setActive:value=>{active=value;}};
}
test('DeepSeek resolves only its existing codec; native configs contain versioned references, never key values',async t=>{
 const {services,resolve}=await fixture(t),binding=await resolve();assert.equal(binding.provider.wire_api,'responses');assert.equal(binding.provider.auth.command,'/fixture/node');assert.equal(binding.provider.base_url,'https://api.deepseek.com');assert.equal(JSON.stringify(binding).includes('fixture-private-key-one'),false);
 const {router,calls}=transport(resolve);await router.request('thread/start',{model:'deepseek-flash',cwd:'/project',config:{keep:true}});
 const params=calls.find(row=>row.method==='thread/start').params;assert.equal(params.config.keep,true);assert.equal(params.modelProvider,'deepseek');assert.equal(params.config.model_providers.deepseek.auth.args[2],binding.credentialRef);assert.equal(JSON.stringify(calls).includes('fixture-private-key-one'),false);
 await services.request({action:'save-connection',expectedRevision:2,connection:{id:'deepseek-fixture',models:[{id:'unimplemented-model',capabilities:['chat']}]}});await assert.rejects(resolve(),{code:'MODEL_SERVICES_INCOMPATIBLE'});
});
test('a global key rotation reloads only an idle DeepSeek thread and active generation keeps its original identity',async t=>{
 const {services,resolve}=await fixture(t),{router,calls,setActive}=transport(resolve);await router.request('thread/start',{model:'deepseek-flash'});
 const first=calls[0].params.config.model_providers.deepseek.auth.args[2];await services.request({action:'save-connection',expectedRevision:2,connection:{id:'deepseek-fixture'},apiKey:'fixture-private-key-two'});
 setActive(true);const before=calls.length;await assert.rejects(router.request('turn/start',{threadId:'fixture-thread',model:'deepseek-flash',input:[]}),/仍在生成/);assert.equal(calls.slice(before).some(row=>['thread/unsubscribe','turn/start'].includes(row.method)),false);
 setActive(false);await router.request('turn/start',{threadId:'fixture-thread',model:'deepseek-flash',input:[]});const resumed=calls.filter(row=>row.method==='thread/resume').at(-1).params;assert.notEqual(resumed.config.model_providers.deepseek.auth.args[2],first);assert.equal(JSON.stringify(calls).includes('fixture-private-key-two'),false);
 const count=calls.filter(row=>row.method==='thread/resume').length;await router.request('turn/start',{threadId:'fixture-thread',input:[]});assert.equal(calls.filter(row=>row.method==='thread/resume').length,count);
 await services.request({action:'set-defaults',expectedRevision:3,defaults:{chat:{connectionId:''}}});await assert.rejects(router.request('turn/start',{threadId:'fixture-thread',input:[]}),/默认已取消/);
});
test('native GPT and account operations never consult or inherit the global DeepSeek binding',async()=>{
 const {router,calls}=transport(()=>{throw Error('must not resolve or send credentials for GPT');});const params={model:'gpt-fixture',cwd:'/project',config:{keep:true}};
 await router.request('thread/start',params);await router.request('turn/start',{threadId:'fixture-thread',model:'gpt-fixture',input:[]});await router.request('account/read',{refreshToken:false});assert.deepEqual(calls[0],{method:'thread/start',params});assert.equal(calls.some(row=>row.params.config?.model_providers),false);
});
test('auth helper outputs only to its native credential pipe and redacts failure; old references remain readable',async t=>{
 const {services,resolve}=await fixture(t),binding=await resolve();let output='',errors='';const sinks={output:{write:value=>{output+=value;}},errorOutput:{write:value=>{errors+=value;}}};
 await services.request({action:'save-connection',expectedRevision:2,connection:{id:'deepseek-fixture'},apiKey:'fixture-private-key-two'});
 assert.equal(await writeModelServiceCredential({services,args:['--ref',binding.credentialRef],...sinks}),0);assert.equal(output,'fixture-private-key-one\n');assert.equal(errors,'');
 output='';assert.equal(await writeModelServiceCredential({services,args:['--ref','invalid-reference'],...sinks}),1);assert.equal(output,'');assert.equal(errors.includes('invalid-reference'),false);assert.equal(errors.includes('fixture-private'),false);
});

test('no default keeps legacy DeepSeek provider, even after global routes were added then cleared', async t => {
  const {services, resolve} = await fixture(t);
  await services.request({action: 'set-defaults', expectedRevision: 2, defaults: {chat: {connectionId: ''}}});
  const {router, calls} = transport(resolve);
  const config = {model_providers: {deepseek: {name: 'legacy-provider'}}};
  await router.request('thread/start', {model: 'deepseek-flash', config});
  assert.deepEqual(calls[0].params.config.model_providers, config.model_providers);
  await router.request('turn/start', {threadId: 'fixture-thread', input: []});
  assert.equal(calls.some(row => row.method === 'thread/unsubscribe'), false);
});

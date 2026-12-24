import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutionRouter} from '../lib/execution-router.mjs';
import {createExecutionAccounts,loginId} from '../lib/execution-accounts.mjs';
const login=id=>({userId:'user-'+id,sessionId:'session-'+id,selectedWorkspaceAccountId:'space-'+id,displayName:id});
const uid=id=>loginId(login(id));
function setup(){
  const state={version:1,activeId:'default',profiles:['default','b','c'].map(id=>({id}))};
  const logs=[],balances={a:100,b:29,c:8},edits=[],supported={a:true,b:true,c:true},fail=new Set();
  const store={paths:{defaultCodexHome:'/home'},read:async()=>structuredClone(state),
    async rememberExecution(baseId,currentId,guard){
      if(guard)assert.equal(guard.expectedCurrentId,state.executionSelection?.currentId??uid('a'));
      edits.push(currentId);state.executionSelection={baseId,currentId};
    }};
  const api=id=>async(method,p)=>{
    logs.push([id,method,p.threadId]);
    if(method==='accountSession/list')return {sessions:[login('a')],activeSessionId:'session-a'};
    if(method==='account/rateLimits/read'){
      const value=balances[id];
      if(value instanceof Error)throw value;
      return typeof value==='object'?value:{accountId:'space-'+id,rateLimits:{primary:{usedPercent:value,windowDurationMins:10080}}};
    }
    if(method==='model/list')return {data:supported[id]?[{id:'gpt-test'}]:[]};
    if(method==='thread/read'||method==='thread/resume')return {thread:{id:p.threadId,path:'/project/saved',cwd:'/project',
      model:'gpt-test',modelProvider:'openai',status:{type:'idle'},historyMode:'paginated',section:{id:'section'},projectId:'pr'}};
    if(method==='thread/loaded/list'||method==='thread/turns/list')return {data:[]};
    if(method==='turn/start'){
      if(fail.has(id))throw Error('transport');
      return {turn:{id:'turn',status:'inProgress'}};
    }
    if(method==='thread/unsubscribe'||method==='turn/steer')return {};
    throw Error('Unexpected method '+method);
  };
  const native=api('a');
  const router=createExecutionRouter({host:{request:native,notification:()=>true},env:{},native,write:()=>{},isPersisted:async()=>true,
    accountsFactory:o=>createExecutionAccounts({...o,store,inspect:w=>login(w.id),start:async({profile:{id}})=>({id,call:api(id),close(){}})})});
  const submit=(threadId='demo',p={})=>router.request('turn/start',{threadId,model:'gpt-test',input:[{type:'text',text:'sample'}],...p});
  const list=()=>router.request('aiyou/accounts/list',{threadId:'demo'});
  return {submit,list,logs,state,edits,balances,supported,fail,router,starts:()=>logs.filter(([,m])=>m==='turn/start').map(([id])=>id)};
}
test('empty desktop routes first send to highest compatible balance, persists selection and reports actual turn owner',async()=>{
  const f=setup();
  await f.submit();
  const s=await f.list();
  assert.deepEqual(f.starts(),['c']);assert.deepEqual(f.edits,[uid('c')]);
  assert.equal(s.currentId,uid('c'));assert.equal(s.routing.runningId,uid('c'));assert.match(s.message,/自动切换/);
  assert.ok(f.logs.some(([id,m,t])=>id==='c'&&m==='thread/resume'&&t==='demo'));
  assert.ok(!f.logs.some(([,m])=>/consume|login|logout/.test(m)));
});
test('skip unsupported model and exhausted short window despite weekly balance',async()=>{
  const f=setup();
  f.balances.a={accountId:'space-a',rateLimits:{primary:{usedPercent:100,windowDurationMins:300},secondary:{usedPercent:2,windowDurationMins:10080}}};
  f.supported.c=false;await f.submit();assert.deepEqual(f.starts(),['b']);
});
test('no confirmed candidate: no send, no selection and no thread detach',async()=>{
  for(const value of [100,Error('offline'),{accountId:'space-other',rateLimits:{primary:{usedPercent:2}}},{rateLimits:{primary:{usedPercent:2}}}]){
    const f=setup();f.balances.b=100;f.balances.c=value;
    await assert.rejects(f.submit(),/额度已用尽/);
    assert.deepEqual(f.starts(),[]);assert.deepEqual(f.edits,[]);assert.ok(!f.logs.some(([,m])=>m==='thread/unsubscribe'));
  }
});
test('exact, fresh usage only: expired windows, rounded display and missing evidence never trigger a switch',async()=>{
  for(const value of [99.9,Error('offline'),{accountId:'space-a',rateLimits:{primary:{usedPercent:100,resetsAt:1}}},{rateLimits:{primary:{usedPercent:100}}}]){
    const f=setup();f.balances.a=value;await f.submit();
    assert.deepEqual(f.starts(),['a']);assert.deepEqual(f.edits,[]);
  }
});
test('second conversation may move to desktop, first turn retains the original worker and steer cannot cross logins',async()=>{
  const f=setup();await f.submit();
  f.balances.c=100;f.balances.a=4;
  await f.submit('other');assert.deepEqual(f.starts(),['c','a']);
  const s=await f.list();assert.equal(s.currentId,uid('a'));assert.equal(s.routing.runningId,uid('c'));
  await assert.rejects(f.router.request('turn/steer',{threadId:'demo'}),/未追加/);
});
test('parallel sends select once; never replay a failed request',async()=>{
  const f=setup();await Promise.all([f.submit('one'),f.submit('two')]);
  assert.deepEqual(f.starts(),['c','c']);assert.equal(f.edits.length,1);
  f.fail.add('c');await assert.rejects(f.submit('three'),/transport/);
  assert.deepEqual(f.starts(),['c','c','c']);
});
test('native automation, subagents, external models and non-zero turns do not move',async()=>{
  for(const p of [{turnTrigger:'heartbeat'},{parentTurnId:'origin'},{model:'deepseek-flash'}]){
    const f=setup();await f.submit('demo',p);assert.deepEqual(f.edits,[]);
    assert.ok(!f.logs.some(([,m])=>m==='account/rateLimits/read'));
  }
  const f=setup();f.balances.a=36;await f.submit();assert.deepEqual(f.starts(),['a']);
});
test('a replacement must have credible balances for all reported windows',async()=>{
  for(const primary of [{usedPercent:101},{usedPercent:0,resetsAt:1},{usedPercent:0,resetsAt:'bad'}]){
    const f=setup();
    f.balances.c={accountId:'space-c',rateLimits:{primary,secondary:{usedPercent:0}}};
    await f.submit();assert.deepEqual(f.starts(),['b']);
  }
});
test('a stale automatic selection cannot overwrite a manual switch on disk',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createAccountProfileStore}=await import('../lib/account-profiles.mjs');
  const home=await mkdtemp(join(tmpdir(),'aiyou-auto-switch-'));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const store=createAccountProfileStore({home,localAppData:join(home,'local')});
  const {version}=await store.read();
  await store.rememberExecution(uid('a'),uid('b'));
  await assert.rejects(store.rememberExecution(uid('a'),uid('c'),{expectedCurrentId:uid('a'),expectedVersion:version}),/未自动切换/);
  assert.equal((await store.read()).executionSelection.currentId,uid('b'));
});

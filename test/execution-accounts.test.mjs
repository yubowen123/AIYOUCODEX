import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutionAccounts} from '../lib/execution-accounts.mjs';
import {createExecutionRouter} from '../lib/execution-router.mjs';
import {readLogin} from '../lib/execution-worker.mjs';

const user=id=>({sessionId:'login-'+id,userId:'user-'+id,email:id+'@example.test',selectedWorkspaceAccountId:'workspace-'+id,isActive:true});
function fixture(){
  const log=[],busy=new Set(),workers=new Map(),profiles=[{id:'default'},{id:'first'},{id:'second'}];
  const state={profiles,activeId:'default',version:1};
  const store={paths:{defaultCodexHome:'/master'},read:async()=>structuredClone(state),
    add:async()=>{const profile={id:'extra'};profiles.push(profile);state.version++;return {profile};}};
  const start=async({profile:{id}})=>{
    const worker={login:id==='extra'?null:user(id),close(){},async call(m){
      log.push([id,m]);
      if(m==='account/logout'){this.login=null;return {};}
      if(m==='account/login/start')return {authUrl:'https://auth.openai.com/test',loginId:'only-once'};
      if(m==='account/rateLimits/read')return {accountId:worker.override || worker.login.selectedWorkspaceAccountId,
        rateLimits:{primary:{usedPercent:id==='first'?100:13,windowDurationMins:10080}}};
      throw Error('unexpected method');
    }};
    worker.call=worker.call.bind(worker);
    workers.set(id,worker);
    return worker;
  };
  const host=async method=>{
    log.push(['desktop',method]);
    assert.equal(method,'accountSession/list');
    return {sessions:[user('first'),user('second')],activeSessionId:'login-first'};
  };
  const service=createExecutionAccounts({env:{},store,host,start,inspect:w=>w.login,retire:async id=>log.push([id,'retire']),busy:k=>busy.has(k)});
  const list=force=>service.control('list',{force});
  const act=(m,s,i)=>service.control(m,{id:s.profiles[i]?.id,expected:s.version});
  return {service,list,act,busy,workers,log,state};
}
test('independent active and idle quotas, stale workspace response, no host logout even on current selection',async()=>{
  const f=fixture(),s=await f.list();
  assert.deepEqual(s.profiles.map(p=>p.remaining),[0,87]);
  assert.doesNotMatch(JSON.stringify(s),/@example|login-|user-|workspace-/);
  assert.ok(s.profiles.every(p=>p.canLogout));
  await f.act('switch',s,1);
  const next=await f.list();
  assert.equal(next.currentId,s.profiles[1].id);
  assert.equal((await f.service.target(next.currentId)).key,'second');
  f.workers.get('second').override='workspace-first';
  const stale=await f.list(true);
  assert.equal(stale.profiles[1].stale,true);
  assert.equal(stale.profiles[1].remaining,87);
  await assert.rejects(f.act('logout',s,0));
  f.busy.add('second');
  await assert.rejects(f.act('logout',next,1));
  f.busy.clear();
  await f.act('logout',next,1);
  const end=await f.list();
  assert.equal(end.profiles.length,1);
  assert.equal(end.currentId,null);
  await assert.rejects(f.service.target(null));
  assert.deepEqual(f.log.filter(x=>x[1]==='account/logout'),[['second','account/logout']]);
  await f.act('switch',end,0);
  assert.equal((await f.list()).currentId,s.currentId);
});
test('signing out inactive desktop duplicate does not change the execution target or desktop session',async()=>{
  const f=fixture(),s=await f.list();
  await f.act('switch',s,1);
  await f.act('logout',await f.list(),0);
  const result=await f.list();
  assert.deepEqual(result.profiles.map(p=>p.id),[s.profiles[1].id]);
  assert.equal(result.currentId,s.profiles[1].id);
  assert.deepEqual(f.log.filter(x=>x[1]==='account/logout'),[['first','account/logout']]);
});
test('expired identity fails closed, duplicate authorization only undoes the new login',async()=>{
  const f=fixture(),s=await f.list();
  await f.act('add',s);
  assert.equal((await f.list()).adding,true);
  f.workers.get('extra').login={...user('other'),email:' FIRST@example.test '};
  const done=await f.list();
  assert.equal(done.profiles.length,2);
  assert.match(done.message,/不会|没有重复/);
  assert.deepEqual(f.log.filter(x=>x[1]==='account/logout'),[['extra','account/logout']]);
  await f.act('switch',done,1);
  f.workers.get('second').login=user('other');
  await assert.rejects(f.service.target(done.profiles[1].id));
  await assert.rejects(f.act('logout',done,1));
});
test('multi-login native services are never single-user workers',async()=>{
  await assert.rejects(readLogin({call:async()=>({sessions:[user('first'),user('second')]})}),/多个/);
});

function routing({duringTarget,readModels}={}){
  const log=[],sent=[],messages=[];
  let receive,selected='first',corrupt=false;
  const t={id:'t',modelProvider:'openai',cwd:'/project',projectId:'project',section:{id:'original'},path:'/original',historyMode:'paginated',status:{type:'idle'}};
  const make=side=>async(method,p)=>{
    log.push([side,method]);
    if(method==='model/list')return readModels(side,p);
    if(method==='thread/read')return {thread:t};
    if(method==='thread/turns/list')return {data:[{id:'turn-before'}]};
    if(method==='thread/unsubscribe')return {};
    if(method==='thread/loaded/list')return {data:[]};
    if(method==='thread/resume')return {thread:corrupt&&side==='second'?{...t,projectId:null}:t};
    if(method==='turn/start')return {turn:{status:'inProgress'}};
    return {};
  };
  const host={request:make('first'),notification:()=>true},worker={call:make('second'),send:m=>sent.push(m)};
  const router=createExecutionRouter({host,native:host.request,write:m=>messages.push(m),isPersisted:async()=>true,
    accountsFactory:({emit,lost})=>{
      receive=msg=>emit('second',msg);
      const desktop={call:host.request};
      return {get selection(){return selected;},control:async(op,p)=>{if(op==='switch')selected=p.id;return {currentId:selected};},
        idForKey:k=>k||'first',
        target:async (s,{catalog=false}={})=>{
          duringTarget?.({lost,catalog});
          if(s==='second')return {key:'second',worker};
          return catalog?{key:'first',worker:desktop}:null;
        },close(){}};
    }});
  return {router,log,sent,messages,receive,choose:s=>{selected=s;},breakResume:()=>{corrupt=true;},
    turn:()=>router.request('turn/start',{threadId:'t',input:[{type:'text',text:'fixture'}]})};
}
test('switch during a running turn preserves the original stream and routes approvals and interrupt to its owner',async()=>{
  const f=routing();
  f.choose('second');await f.turn();f.choose('first');
  f.receive({id:4,method:'item/commandExecution/requestApproval',params:{threadId:'t'}});
  const ref=f.messages.at(-1).id;
  assert.notEqual(ref,4);
  assert.equal(f.router.reply({id:ref,result:{decision:'decline'}}),true);
  assert.deepEqual(f.sent,[{id:4,result:{decision:'decline'}}]);
  f.receive({method:'account/updated',params:{}});
  assert.equal(f.messages.length,1);
  await assert.rejects(f.turn(),/执行/);
  await f.router.request('turn/interrupt',{threadId:'t'});
  assert.deepEqual(f.log.at(-1),['second','turn/interrupt']);
  f.receive({method:'turn/completed',params:{threadId:'t'}});
  await f.turn();
  assert.deepEqual(f.log.filter(x=>x[1]==='turn/start').map(x=>x[0]),['second','first']);
});
test('invalid partition restores original owner without dispatching or retrying the user message',async()=>{
  const f=routing();f.choose('second');f.breakResume();
  await assert.rejects(f.turn(),/分区/);
  assert.deepEqual(f.log.at(-1),['first','thread/resume']);
  assert.ok(!f.log.some(r=>r[1]==='turn/start'));
});
test('steer and queued input never reach the previous login, actual running id remains observable',async()=>{
  const f=routing(),rpc=f.router.request;
  const params={threadId:'t',expectedTurnId:'old',input:[{type:'text',text:'one'}]};
  await f.turn();
  await rpc('turn/steer',params);
  f.choose('second');
  const snapshot=await rpc('aiyou/accounts/list',{threadId:'t'});
  assert.equal(snapshot.currentId,'second');
  assert.equal(snapshot.routing.runningId,'first');
  for(const op of ['turn/steer','thread/queue/add','thread/queue/start','thread/queue/update'])
    await assert.rejects(rpc(op,params),/未追加/);
  assert.equal(f.log.filter(([,m])=>m==='turn/steer'||m.startsWith('thread/queue/')).length,1);
  f.router.notification({method:'turn/completed',params:{threadId:'t'}});
  await rpc('turn/start',{threadId:'t',input:[{type:'audio'}]});
  assert.equal((await rpc('aiyou/accounts/list',{threadId:'t'})).routing.runningId,'second');
  await rpc('turn/steer',{...params,expectedTurnId:'new'});
  assert.deepEqual(f.log.at(-1),['second','turn/steer']);
});
test('picker follows login; hidden and previous-only models are rejected before detaching',async()=>{
  const f=routing({readModels:(side,p)=>p.cursor?{data:[{model:'shared'}]}:
    {data:[{model:side},{model:'hidden',hidden:true}],nextCursor:'page2'}});
  const rpc=f.router.request;
  assert.equal((await rpc('model/list')).data[0].model,'first');
  f.choose('second');
  assert.equal((await rpc('model/list')).data[0].model,'second');
  const send=model=>rpc('turn/start',{threadId:'t',input:[{type:'text'}],collaborationMode:{settings:{model}}});
  for(const slug of ['first','hidden'])await assert.rejects(send(slug),/重新选择模型/);
  assert.ok(!f.log.some(([,op])=>op==='thread/unsubscribe'||op==='turn/start'));
  await send('shared');
  assert.deepEqual(f.log.at(-1),['second','turn/start']);
});
test('late catalog for previous selection is discarded and lost workers cannot fall back to desktop',async()=>{
  let n=0;
  const f=routing({duringTarget:({lost,catalog})=>{if(!catalog && ++n===2)lost('second');},
    readModels:()=>{f.choose('second');return {data:[{model:'old'}]};}});
  await assert.rejects(f.router.request('model/list'),/执行账号/);
  await assert.rejects(f.turn(),/执行账号/);
  assert.ok(!f.log.some(([,op])=>op==='turn/start'));
});

test("expired authorization releases its listener, rejects stale cancellation and preserves saved logins", async t=>{
  t.mock.timers.enable({apis:["Date"],now:10000});
  const f=fixture(), s=await f.list();
  await f.act("add",s);
  const first=await f.list();
  const worker=f.workers.get("extra"), old=worker.call, cancelled=[];
  worker.call=async (op,params)=>{
    if(op==="account/login/cancel"){cancelled.push(params.loginId);return {};}
    if(op==="account/login/start")return {loginId:"next",authUrl:"https://auth.openai.com/oauth/authorize?attempt=2"};
    return old(op,params);
  };
  t.mock.timers.tick(300001);
  const expired=await f.list();
  assert.equal(expired.adding,false);
  assert.match(expired.message,/超时/);
  await f.act("add",expired);
  await assert.rejects(f.act("cancel",first));
  const next=await f.list();
  assert.equal(next.adding,true);
  assert.equal(next.currentId,s.currentId);
  assert.deepEqual(cancelled,["only-once"]);
  assert.ok(!f.log.some(([,op])=>op==="account/logout"));
});

const attemptId='4f1b1234-5678-4abc-8def-1234567890ab';
async function resetFixture(){
  const f=fixture();
  await f.list();
  const now=Math.floor(Date.now()/1000);
  const report={
    accountId:'workspace-second',
    rateLimitsByLimitId:{codex:{
      primary:{windowDurationMins:300,usedPercent:23,resetsAt:now+900},
      secondary:{windowDurationMins:10080,usedPercent:100,resetsAt:now+3600}}},
    rateLimitResetCredits:{availableCount:5n,credits:[
      {id:'used',resetType:'codexRateLimits',status:'redeemed',expiresAt:null},
      {id:'expired',resetType:'codexRateLimits',status:'available',expiresAt:now-5},
      {id:'later',resetType:'codexRateLimits',status:'available',expiresAt:null},
      {id:'soon',resetType:'codexRateLimits',status:'available',expiresAt:now+300}]}};
  const w=f.workers.get('second'), calls=[];
  w.call=async (method,params)=>{
    calls.push({method,params});
    if(method==='account/rateLimits/read')return structuredClone(report);
    assert.equal(method,'account/rateLimitResetCredit/consume');
    if(w.failed)throw Error('Transport timed out');
    report.rateLimitResetCredits.availableCount--;
    report.rateLimitsByLimitId.codex.secondary.usedPercent=0;
    return {outcome:'reset'};
  };
  const first=await f.list(true);
  await f.act('switch',first,1);
  const view=await f.list();
  const reset=(s=view,id=s.currentId,key=attemptId)=>f.service.control('reset',{expected:s.version,id,attemptId:key});
  return {...f,reset,first,view,w,report,calls,now,consumes:()=>calls.filter(c=>c.method.endsWith('/consume'))};
}

test('5h and weekly windows use server time; only the selected account can redeem an eligible credit',async()=>{
  const f=await resetFixture();
  assert.equal(f.first.profiles[0].resetCount,null);
  assert.equal(f.first.profiles[1].canReset,false);
  const p=f.view.profiles[1];
  assert.equal(p.canReset,true);
  assert.equal(p.resetCount,5);
  assert.deepEqual(p.resetWindows,[
    {minutes:300,resetsAt:f.now+900,remaining:77},
    {minutes:10080,resetsAt:f.now+3600,remaining:0}]);
  assert.doesNotMatch(JSON.stringify(p),/workspace|soon|later|expired|creditId/);
  await assert.rejects(f.reset(f.view,f.view.profiles[0].id));
  await assert.rejects(f.reset(f.first));
  await assert.rejects(f.reset(f.view,p.id,'invalid'));
  assert.equal(f.consumes().length,0);
  const pending=f.reset();
  await assert.rejects(f.reset());
  assert.deepEqual(await pending,{outcome:'reset'});
  assert.deepEqual(f.calls.at(-2),{method:'account/rateLimits/read',params:{excludeResetCreditDetails:false}});
  assert.deepEqual(f.consumes().map(c=>c.params),[{idempotencyKey:attemptId,creditId:'soon'}]);
  const updated=await f.list();
  assert.equal(updated.profiles[1].resetCount,4);
  assert.equal(updated.profiles[1].remaining,100);
  await assert.rejects(f.reset());
  assert.deepEqual(await f.reset(updated),{outcome:'reset'});
  assert.equal(f.consumes().length,1);
});
test('count-only balance asks the server to choose once; ambiguous response is never retried',async()=>{
  const f=await resetFixture();
  f.report.rateLimitResetCredits={availableCount:'1',credits:null};
  f.w.failed=true;
  const s=await f.list(true);
  assert.equal(s.profiles[1].canReset,true);
  assert.deepEqual(await f.reset(s),{outcome:'unknown'});
  assert.deepEqual(await f.reset(await f.list()),{outcome:'unknown'});
  assert.deepEqual(f.consumes().map(x=>x.params),[{idempotencyKey:attemptId}]);
});
test('malformed reset windows and another window switching during verification cannot spend a credit',async()=>{
  const f=await resetFixture();
  f.report.rateLimitsByLimitId.codex.primary.resetsAt='invalid';
  f.report.rateLimitsByLimitId.codex.secondary.usedPercent=0;
  assert.equal((await f.list(true)).profiles[1].canReset,false);
  assert.deepEqual(await f.reset(),{outcome:'unavailable'});
  assert.equal(f.consumes().length,0);
  const g=await resetFixture();
  const call=g.w.call;
  g.w.call=async(method,params)=>{
    if(method==='account/rateLimits/read')
      g.state.executionSelection={baseId:g.view.desktopId,currentId:g.view.desktopId};
    return call(method,params);
  };
  await assert.rejects(g.reset(),/其他窗口/);
  assert.equal(g.consumes().length,0);
});
test('changed credit, no valid detail, zero count, identity mismatch and stale quotas cannot consume',async()=>{
  const f=await resetFixture(), credits=f.report.rateLimitResetCredits;
  credits.credits[3].id='changed';
  assert.deepEqual(await f.reset(),{outcome:'unavailable'});
  credits.credits=[];
  assert.equal((await f.list(true)).profiles[1].canReset,false);
  credits.credits=null;
  const good=await f.list(true);
  credits.availableCount=0;
  assert.deepEqual(await f.reset(good),{outcome:'noCredit'});
  assert.equal((await f.list()).profiles[1].resetCount,0);
  credits.availableCount=1;
  await f.list(true);
  f.report.accountId=null;
  assert.deepEqual(await f.reset(),{outcome:'unavailable'});
  const unverified=(await f.list()).profiles[1];
  assert.equal(unverified.resetCount,1);
  assert.equal(unverified.canReset,false);
  f.report.accountId='workspace-second';
  await f.list(true);
  f.report.accountId='workspace-first';
  assert.deepEqual(await f.reset(),{outcome:'unavailable'});
  const p=(await f.list()).profiles[1];
  assert.equal(p.stale,true);
  assert.equal(p.canReset,false);
  assert.equal(p.resetCount,null);
  assert.deepEqual(p.resetWindows,[]);
  assert.equal(f.consumes().length,0);
});
test('active thread keeps its owner when selecting the next account, and tagged steer cannot bypass ownership',async()=>{
  const f=routing(),rpc=f.router.request;
  await f.turn();
  const q=await rpc('aiyou/accounts/list',{threadId:'t'});
  assert.equal(q.routing.guardedSwitch,true);
  assert.equal(q.routing.runningId,'first');
  await rpc('aiyou/accounts/switch',{threadId:'t',id:'second'});
  const after=await rpc('aiyou/accounts/list',{threadId:'t'});
  assert.equal(after.currentId,'second');
  assert.equal(after.routing.runningId,'first');
  await assert.rejects(rpc('turn/steer',{threadId:'t',rootTurnId:'parent',expectedTurnId:'old',input:[]}),/未追加/);
  assert.equal(f.log.some(([,m])=>m==='turn/steer'),false);
  f.router.notification({method:'turn/completed',params:{threadId:'t'}});
  await f.turn();
  assert.deepEqual(f.log.at(-1),['second','turn/start']);
});
test('selection changed in another process blocks old route until refreshed',async()=>{
  const f=fixture(),s=await f.list();
  f.state.executionSelection={baseId:s.desktopId,currentId:s.profiles[1].id};
  await assert.rejects(f.service.verifySelection(),/其他窗口/);
  const refreshed=await f.list();
  assert.equal(refreshed.currentId,s.profiles[1].id);
  await f.service.verifySelection();
});

import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {webcrypto} from "node:crypto";
import {setImmediate as yieldTurn} from "node:timers/promises";
import vm from "node:vm";
import test from "node:test";
const adapter=readFileSync(new URL("../inject/account-sessions.user.js",import.meta.url),"utf8");

function fixture(supportsChatgptAccountSwitching=true,missingToggle=false,late=false){
  const storage=new Map(), calls=[], snapshots=[], events=new Map(), errors=[];
  let now=Date.now();
  const window={addEventListener:(k,f)=>events.set(k,f),removeEventListener:k=>events.delete(k)};
  const localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)};
  const providers=[
    {sessionId:"login-a",userId:"person-a",email:"A@example.test",selectedWorkspaceAccountId:"a",workspaces:[{accountId:"a"}]},
    {sessionId:"login-b",userId:"person-b",email:"B@example.test",selectedWorkspaceAccountId:"b",workspaces:[{accountId:"b"}]}
  ];
  const state={sessions:providers,activeSessionId:"login-a",supportsChatgptAccountSwitching};
  state.addUrl="https://auth.openai.com/oauth/authorize?state=fixture%3D&scope=openid+profile";
  window.__codexConversationPreviewInjection__={};
  window.__AIYOUCODEX_ACCOUNT_AUTHORIZATION__=raw=>{
    const {requestId,url,isolated}=JSON.parse(raw);
    state.isolated=isolated;
    calls.push(["external",url]);
    const reply=window.__codexConversationPreviewInjection__.resolveAccountAuthorization;
    reply({requestId:"stale",ok:false});
    reply({requestId,ok:!state.openFailed,data:{opened:!state.openFailed,isolated}});
  };
  const document={hidden:false,createElement(){calls.push(["embedded"]);throw Error("no webview");}};
  const fakeTimers=new Map();
  vm.runInNewContext(adapter,{window,document,localStorage,TextEncoder,crypto:webcrypto,URL,Date:class extends Date {static now(){return now;}},
    setInterval:(fn,ms)=>{fakeTimers.set(ms,fn);return ms;},clearInterval:ms=>fakeTimers.delete(ms),
    setTimeout:late?(fn,ms)=>{fakeTimers.set(ms,fn);return ms;}:setTimeout,
    clearTimeout:late?ms=>fakeTimers.delete(ms):clearTimeout});
  const api=window.__aiyouNativeAccounts__;
  const client={async sendRequest(method,params){
    calls.push([method,params]);
    const key=state.activeSessionId==="login-a"?"a":"b";
    switch(method) {
      case "aiyou/accounts/switch":
        assert.equal(params.expected,state.execution.version);
        if(!state.ignoreSelection)state.execution.currentId=params.id;
        state.execution.version++;
        return {currentId:params.id};
      case "aiyou/accounts/list":
        if(state.execution)return structuredClone(state.execution);
        throw Object.assign(Error("unavailable"),{code:-32600});
      case "experimentalFeature/enablement/set":
        if(missingToggle)throw Object.assign(Error("unknown method"),{code:-32601});
        return {enablement:params.enablement};
      case "accountSession/list":if(state.listFailed)throw Error("profile temporarily unavailable");return state;
      case "accountSession/switch":
        if(state.reject)throw Error("denied");
        state.activeSessionId=params.sessionId;return state;
      case "accountSession/add":return {authUrl:state.addUrl,loginId:"pending-a"};
      case "account/login/cancel":return {};
      case "aiyou/accounts/add":state.execution.adding=true;state.execution.version++;return {authUrl:state.addUrl};
      case "aiyou/accounts/cancel":
        assert.equal(params.expected,state.execution.version);
        state.execution.adding=false;return {};
      case "aiyou/accounts/reset":return {outcome:"reset"};
      case "account/rateLimitResetCredit/consume":if(state.timeout)throw Error("timeout");return {outcome:"reset"};
      case "account/rateLimits/read":return state.quota || {accountId:key,rateLimits:{primary:{usedPercent:key==="a"?100:7,windowDurationMins:10080}}};
      case "account/logout":state.sessions=[];state.activeSessionId=null;return {};
      default:throw Error("unexpected operation");
    }
  }};
  const service=api.bind({connect:async()=>{if(late && !state.online)throw Error("graph pending");return client;},identity:()=>({name:"Alpha",email:"a@example.test",workspace:"a"}),sync:s=>snapshots.push(s),feedback:e=>errors.push(e)});
  return {api,storage,calls,service,state,window,events,errors,fakeTimers,current:()=>snapshots.at(-1),advance:ms=>{now+=ms;}};
}
async function settle(f) {
  for(let i=0;i<1000;i++){
    const m=f.current();
    if(m && !m.profiles.some(p=>p.refreshing))return m;
    await yieldTurn();
  }
  throw Error("Snapshot not ready");
}
test("a late execution bridge replaces native fallback automatically even when the avatar lookup fails",async()=>{
  const f=fixture(false);
  try {
    const native=await settle(f);
    assert.equal(native.canSwitch,false);
    f.state.execution={execution:true,version:1,currentId:native.currentId,canSwitch:true,
      profiles:native.profiles.map((p,i)=>({...p,canLogout:true,remaining:i?87:0,checkedAt:new Date().toISOString()}))};
    f.state.listFailed=true;
    f.advance(12000);
    f.fakeTimers.get(12000)();
    for(let i=0;i<50&&!f.current().execution;i++)await yieldTurn();
    assert.equal(f.current().execution,true);
    assert.equal(f.current().canSwitch,true);
    assert.deepEqual([...f.current().profiles].map(p=>p.remaining),[0,87]);
    assert.equal(f.calls.filter(([op])=>op==="aiyou/accounts/list").length,2);
    assert.ok(!f.calls.some(([op])=>/switch|logout|login\/start/.test(op)));
  } finally { f.service.destroy(); }
});
test("switch in place retains both weekly quotas, including zero, with no login, workspace or navigation change",async()=>{
  const f=fixture(), m=await settle(f);
  assert.equal(m.profiles[0].remaining,0);
  assert.equal(m.profiles[1].remaining,null);
  const target=m.profiles[1].id;
  assert.equal(await f.service.action("switch",target,m.version),"");
  await f.service.action("refresh",null,m.version+1);
  const next=await settle(f);
  assert.equal(next.currentId,target);
  assert.equal(next.profiles[0].remaining,0);
  assert.equal(next.profiles[1].remaining,93);
  assert.equal(next.profiles[1].name,"b");
  assert.equal(await f.service.action("switch",m.currentId,next.version),"");
  await f.service.action("refresh",null,next.version+1);
  assert.equal(f.current().currentId,m.currentId);
  assert.deepEqual([...new Set(f.calls.map(c=>c[0]))],["experimentalFeature/enablement/set","aiyou/accounts/list","accountSession/list","account/rateLimits/read","accountSession/switch"]);
  assert.ok(f.calls.filter(c=>c[0]==="accountSession/switch").every(c=>c[1].allowBrowserLogin===false));
  assert.doesNotMatch(JSON.stringify([next,...f.storage.values()]),/login-a|login-b|person-a|person-b|@example/);
  f.service.destroy();
  assert.equal(f.events.size+f.fakeTimers.size,0);
});
test("duplicate saved login is rejected by user ID and normalized email and does not take an extra slot",async()=>{
  const f=fixture(),m=await settle(f);
  await f.service.action("add",null,m.version);
  assert.equal(f.service.adding(),true);
  await f.service.action("add",null,m.version);
  assert.equal(f.calls.filter(c=>c[0]==="accountSession/add").length,1);
  f.state.sessions.push({...f.state.sessions[0],sessionId:"duplicate",userId:"aliased",email:" a@EXAMPLE.test "});
  f.state.sessions.push({...f.state.sessions[1],sessionId:"again",email:"changed@example.test"});
  await f.fakeTimers.get(2500)();
  assert.match(f.errors.at(-1),/已登录/);
  assert.equal(f.current().profiles.length,2);
  assert.equal(f.current().currentId,m.currentId);
  assert.equal(f.service.adding(),false);
  f.service.destroy();
});
test("refuse stale, deactivated or failed switches without switching another workspace or logging out",async()=>{
  const f=fixture(),m=await settle(f);
  const dest=m.profiles[1].id;
  assert.ok(await f.service.action("switch",dest,0));
  f.state.sessions[1].workspaces[0].isDeactivated=true;
  assert.match(await f.service.action("switch",dest,m.version),/工作区/);
  f.state.sessions[1].workspaces[0].isDeactivated=false;
  f.state.reject=true;
  assert.match(await f.service.action("switch",dest,m.version),/未确认/);
  assert.equal(f.state.activeSessionId,"login-a");
  assert.ok(await f.service.action("logout",dest,m.version));
  assert.ok(!f.calls.some(c=>c[0]==="account/logout"));
  f.service.destroy();
});
test("discard a quota for a different workspace and never issue a global logout when the service lacks scoped signout",async()=>{
  const f=fixture(),m=await settle(f);
  assert.equal(f.api.quotaFor({accountId:"unexpected",rateLimits:{primary:{usedPercent:45}}},"a"),null);
  assert.equal(f.api.quotaFor({rateLimits:{primary:{usedPercent:null}}},"a"),null);
  assert.equal(f.api.quotaFor({rateLimits:{primary:{usedPercent:5,windowDurationMins:300},secondary:{usedPercent:75,windowDurationMins:10080}}},"a").remaining,25);
  assert.match(await f.service.action("logout",m.currentId,m.version),/单独退出/);
  assert.ok(!f.calls.some(c=>c[0]==="account/logout"));
  assert.equal(f.current().profiles.length,2);
  f.service.destroy();
});
test("current desktop can save two users without exposing a rejected account switch or opening a third login",async()=>{
  const f=fixture(false), model=await settle(f);
  assert.equal(model.canSwitch,false);
  assert.equal(model.max,2);
  assert.match(await f.service.action("switch",model.profiles[1].id,model.version),/同一账号/);
  assert.match(await f.service.action("add",null,model.version),/上限/);
  assert.ok(!f.calls.some(c=>["accountSession/switch","accountSession/add","account/logout"].includes(c[0])));
  f.service.destroy();
});

for(const mode of ["native","execution"])test(mode+" authorization uses the OS browser once and preserves the original login",async t=>{
  const f=fixture();
  t.after(()=>f.service.destroy());
  const model=await settle(f);
  if(mode==="execution"){
    f.state.execution={execution:true,version:7,currentId:model.currentId,profiles:model.profiles,canSwitch:true,max:4};
    await f.service.action("refresh",null,model.version);
  }
  const add=()=>f.service.action("add",null,f.current().version);
  const cancel=()=>f.service.action("cancel",null,f.current().version);
  const open=f.window.__AIYOUCODEX_ACCOUNT_AUTHORIZATION__;
  delete f.window.__AIYOUCODEX_ACCOUNT_AUTHORIZATION__;
  assert.match(await add(),/尚未连接/);
  assert.ok(!f.calls.some(([op])=>op.endsWith("/add")));
  f.window.__AIYOUCODEX_ACCOUNT_AUTHORIZATION__=open;
  assert.match(await add(),/系统默认浏览器中完成/);
  assert.equal(f.service.adding(),true);
  await add();
  assert.deepEqual(f.calls.filter(([op])=>op==="external"),[["external",f.state.addUrl]]);
  await cancel();
  assert.equal(f.service.adding(),false);
  f.state.openFailed=true;
  assert.match(await add(),/重试|取消添加/);
  if(f.service.adding())await cancel();
  assert.equal(f.service.adding(),false);
  f.state.addUrl="https://auth.openai.com.invalid/oauth/authorize?state=fixture";
  assert.match(await add(),/重试|取消添加/);
  assert.equal(f.calls.filter(([op])=>op==="external").length,2);
  assert.ok(!f.calls.some(([op])=>op==="embedded"||op.endsWith("/switch")||op.endsWith("/logout")));
  assert.ok(!JSON.stringify([...f.storage]).includes("authorize?"));
  assert.equal(f.current().currentId,model.currentId);
});

for(const mode of ["native","execution"])test(mode+" retry cancels only the pending attempt and opens a fresh URL once",async t=>{
  const f=fixture();
  t.after(()=>f.service.destroy());
  const model=await settle(f);
  if(mode==="execution"){
    f.state.execution={execution:true,version:3,currentId:model.currentId,profiles:model.profiles,canSwitch:true,max:4};
    await f.service.action("refresh",null,model.version);
  }
  const act=op=>f.service.action(op,null,f.current().version);
  const old=f.state.addUrl;
  await act("add");
  f.state.addUrl=old+"&attempt=2";
  const retry=act("retry");
  assert.match(await act("retry"),/等待/);
  assert.match(await retry,/系统默认浏览器/);
  assert.deepEqual(f.calls.filter(([op])=>op==="external").map(([,url])=>url),[old,f.state.addUrl]);
  const cancellations=f.calls.filter(([op])=>op.endsWith("/cancel"));
  assert.equal(cancellations.length,1);
  if(mode==="native")assert.equal(cancellations[0][1].loginId,"pending-a");
  assert.equal(f.current().currentId,model.currentId);
  assert.ok(!f.calls.some(([op])=>op==="embedded"||op.endsWith("/switch")||op.endsWith("/logout")));
  assert.equal(f.service.adding(),true);
});
test("native timeout releases its own callback and leaves existing accounts intact",async t=>{
  const f=fixture();
  t.after(()=>f.service.destroy());
  const s=await settle(f);
  await f.service.action("add",null,s.version);
  f.advance(300001);
  await f.fakeTimers.get(2500)();
  assert.equal(f.service.adding(),false);
  assert.equal(f.calls.find(([op])=>op==="account/login/cancel")[1].loginId,"pending-a");
  assert.equal(f.current().currentId,s.currentId);
});
for(const mode of ["native","execution"])test(mode+" isolated authorization works before and during a pending request",async t=>{
  const f=fixture();
  t.after(()=>f.service.destroy());
  const model=await settle(f);
  if(mode==="execution"){
    f.state.execution={execution:true,version:3,currentId:model.currentId,profiles:model.profiles,canSwitch:true,max:4};
    await f.service.action("refresh",null,model.version);
  }
  const act=op=>f.service.action(op,null,f.current().version);
  assert.match(await act("isolated"),/独立窗口/);
  assert.equal(f.state.isolated,true);
  await act("cancel");
  assert.match(await act("add"),/系统默认浏览器/);
  assert.equal(f.state.isolated,false);
  f.state.addUrl+="&attempt=3";
  assert.match(await act("isolatedRetry"),/独立窗口/);
  assert.equal(f.state.isolated,true);
  assert.equal(f.calls.filter(([op])=>op.endsWith("/cancel")).length,2);
  assert.equal(f.calls.filter(([op])=>op==="external").at(-1)[1],f.state.addUrl);
  assert.equal(f.current().currentId,model.currentId);
  assert.ok(!f.calls.some(([op])=>op==="embedded"||op.endsWith("/switch")||op.endsWith("/logout")));
});

test("native display separates both reset windows, unknown quota, no credits and unverified ownership",async t=>{
  const f=fixture(); t.after(()=>f.service.destroy());await settle(f);
  const now=Math.floor(Date.now()/1000);
  const state={accountId:"a",rateLimits:{primary:{windowDurationMins:300,usedPercent:20,resetsAt:now+60},
    secondary:{windowDurationMins:10080,usedPercent:80,resetsAt:now+600},credits:{balance:50}}};
  const quota=()=>f.api.quotaFor(state,"a");
  assert.equal(quota().resetCount,null);
  assert.deepEqual([...quota().resetWindows].map(w=>[w.minutes,w.remaining,w.resetsAt]),[[300,80,now+60],[10080,20,now+600]]);
  state.rateLimitResetCredits={availableCount:0};assert.equal(quota().resetCount,0);assert.equal(quota().canReset,false);
  state.rateLimitResetCredits={availableCount:2};assert.equal(quota().canReset,true);
  delete state.accountId;assert.equal(quota().canReset,false);
});
test("native use checks new quota before redeeming once and never replays a timed out request",async t=>{
  const f=fixture();t.after(()=>f.service.destroy());const m=await settle(f);
  const act=(op,id=m.currentId)=>f.service.action(op,id,f.current().version);
  f.state.quota={accountId:"a",rateLimitResetCredits:{availableCount:2},rateLimits:{primary:{windowDurationMins:300,usedPercent:20}}};
  const sent=()=>f.calls.filter(([op])=>op.endsWith("/consume"));
  await act("refresh"); await act("reset",m.profiles[1].id);
  f.state.quota.accountId="b"; await act("reset");assert.equal(sent().length,0);
  f.state.quota.accountId="a";await act("refresh");
  f.state.timeout=true;
  const pending=act("reset");await act("reset");assert.match(await pending,/未确认/);
  assert.equal(sent().length,1);assert.ok(sent()[0][1].idempotencyKey);
  await act("refresh");assert.equal(sent().length,1);
  f.state.timeout=false;
  assert.match(await act("reset"),/已使用/);
  assert.equal(sent()[0][1].idempotencyKey,sent()[1][1].idempotencyKey);
});
test("independent quota resets go only to the selected execution worker route",async t=>{
  const f=fixture();t.after(()=>f.service.destroy());const m=await settle(f);
  f.state.execution={execution:true,version:19,currentId:m.profiles[1].id,max:4,profiles:m.profiles.map(p=>({...p,resetCount:1,canReset:true,checkedAt:new Date().toISOString()}))};
  await f.service.action("refresh",null,m.version);
  const send=id=>f.service.action("reset",id,f.current().version);
  await send(m.currentId);assert.ok(!f.calls.some(([op])=>op.endsWith("/reset")));
  assert.match(await send(f.current().currentId),/已使用/);
  const sent=f.calls.filter(([op])=>op==="aiyou/accounts/reset");
  assert.equal(sent.length,1);assert.equal(sent[0][1].id,m.profiles[1].id);assert.equal(sent[0][1].expected,19);
  assert.ok(!f.calls.some(([op])=>op.endsWith("/consume")));
});
test("legacy proxies show only the matching execution profile's dated reset data without granting redemption",async t=>{
  const f=fixture();t.after(()=>f.service.destroy());
  const m=await settle(f), [a,b]=m.profiles;
  const now=Date.now(), checkedAt=new Date(now-1000).toISOString();
  const profiles=[a,b].map(({id,name},i)=>({id,name,checkedAt,remaining:20,resetCount:i,
    resetWindows:[{minutes:10080,resetsAt:Math.floor(now/1000)+5000+i}],canReset:i===1}));
  f.state.execution={execution:true,currentId:b.id,profiles,version:1,max:4,canSwitch:true};
  const refresh=()=>f.service.action("refresh",null,f.current().version);
  await refresh();
  f.state.execution.profiles=[b,a].map(({id,name})=>({id,name,checkedAt,remaining:30}));
  f.state.quota={accountId:"a",rateLimitResetCredits:{availableCount:0},rateLimits:{primary:{windowDurationMins:10080,usedPercent:20}}};
  await refresh();
  const [first,second]=f.current().profiles;
  assert.equal(first.resetCount,1);
  assert.equal(first.resetWindows[0].resetsAt,profiles[1].resetWindows[0].resetsAt);
  assert.equal(first.canReset,false);
  assert.equal(second.resetCount,0);
  f.advance(86400001);await refresh();
  assert.equal(f.current().profiles[0].resetCount,undefined);
});
test('legacy and active proxies can select the next account with readback',async t=>{
  const f=fixture();t.after(()=>f.service.destroy());const m=await settle(f);
  const [a,b]=m.profiles;
  f.window.__codexConversationPreviewInjection__.getActiveTaskContext=()=>({threadId:'t'});
  f.state.execution={execution:true,version:2,currentId:a.id,canSwitch:true,profiles:m.profiles,max:4};
  await f.service.action('refresh',null,m.version);
  const swap=id=>f.service.action('switch',id,f.current().version);
  assert.match(await swap(b.id),/下一轮生效/);
  assert.equal(f.current().currentId,b.id);
  f.state.execution.routing={version:2,threadId:'t',guardedSwitch:true,active:true,runningId:b.id};
  await f.service.action('refresh',null,f.current().version);
  assert.match(await swap(a.id),/本轮仍由.*下一轮使用/);
  assert.equal(f.current().currentId,a.id);
  assert.equal(f.current().routing.runningId,b.id);
  f.state.ignoreSelection=true;
  assert.match(await swap(b.id),/未确认切换/);
  assert.equal(f.current().currentId,a.id);
  assert.equal(f.calls.filter(([op])=>op==='aiyou/accounts/switch').length,3);
});

test('cold desktop finds local account service after 23 chunks and skips stale assets',async()=>{
  const entry='app://-/assets/runtime.js';
  const stale='app://-/assets/stale.js';
  const scripts=[...Array.from({length:23},(_,i)=>'app://-/assets/'+i+'.js'),entry,stale,'https://external.invalid/assets/test.js'].map(src=>({src}));
  const client={hostId:'local',sendRequest(){}};
  const scope={graph:{get:key=>key==='account'?client:null}};
  const root={__reactContainerFixture:{memoizedProps:{value:new Map([['main',scope]])}}};
  const runtime={c:{account:{exports:{atom:{scope:{id:'main'},resolve:()=> 'account'}}}},
    m:{account:'Desktop app server service is unavailable AppServerRequestError'}};
  const reads=[];
  const source=adapter.slice(adapter.indexOf('async function localClient'),adapter.indexOf('const normalize'))
    .replace('import(url)','load(url)');
  const result=await vm.runInNewContext(source+';localClient()',{
    Map,document:{scripts,getElementById:()=>root},
    fetch:async url=>{reads.push(url);if(url===stale)throw Error('missing');return {ok:true,text:()=>url===entry?'__webpack_require__':''};},
    load:async url=>{assert.equal(url,entry);return {__webpack_require__:runtime};}
  });
  assert.equal(result,client);
  assert.deepEqual(reads,[stale,entry]);
});

test('missing optional host toggle does not prevent discovery of the execution service',async t=>{
  const f=fixture(true,true);t.after(()=>f.service.destroy());
  const m=await settle(f);
  assert.ok(f.calls.some(([method])=>method==='aiyou/accounts/list'));
  assert.equal(m.profiles.length,2);
});

test('cold account discovery retries reads twice, then recovers on the normal poll without mutations',async t=>{
  const f=fixture(true,false,true);t.after(()=>f.service.destroy());
  for (const ms of [1000,3000]){
    await yieldTurn();
    const retry=f.fakeTimers.get(ms);
    assert.equal(typeof retry,'function');
    f.fakeTimers.delete(ms);retry();
  }
  await yieldTurn();
  assert.deepEqual([...f.fakeTimers.keys()],[12000]);
  assert.equal(f.current(),undefined);
  f.state.online=true;f.fakeTimers.get(12000)();
  assert.equal((await settle(f)).profiles.length,2);
  assert.equal(f.calls.some(([method])=>/switch|reset|consume|logout|login\/start/i.test(method)),false);
});

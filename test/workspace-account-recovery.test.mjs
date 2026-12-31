import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setImmediate as tick} from 'node:timers/promises';
import vm from 'node:vm';

const adapter=readFileSync(new URL('../inject/account-sessions.user.js',import.meta.url),'utf8');

async function desktop({code=403,quotaResult='empty',alternate=false}={}){
  const calls=[],writes=[],network=[],listeners=new Set(),timers=new Map(),events=new Map(),frames=new Map();
  const account={queryKey:['usage-settings','accounts-check','v4','host','user'],state:{status:'error',fetchStatus:'idle',error:{status:code}}};
  const rate={queryKey:['rate-limit-status','user','host'],state:{fetchStatus:'idle',status:'pending'}};
  if(quotaResult==='present')rate.state={data:{user_id:'user',rate_limit:{allowed:true}},fetchStatus:'idle',status:'success'};
  const all=[rate,account];
  const emit=(query,type='success')=>{
    for(const fn of listeners)fn({type:'updated',query,action:{type}});
  };
  const cache={
    subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn);},
    getAll:()=>all,
    findAll:({queryKey})=>all.filter(q=>queryKey.every((k,i)=>k===q.queryKey[i]))
  };
  const client={
    getQueryCache:()=>cache,getQueryData:()=>({email:'fixture@example.test'}),
    setQueryData(key,data){writes.push(key);},
    async refetchQueries({queryKey,exact,type},options){
      network.push({key:queryKey[0],exact,type,cancel:options?.cancelRefetch});
      if(queryKey[0]==='rate-limit-status'){
        rate.state.status=quotaResult==='error'?'error':'success';
        rate.state.data=quotaResult==='error'?undefined:null;
        emit(rate,rate.state.status);
      }else emit(account,'error');
    }
  };
  const parent={textContent:'请重试以继续聊天',querySelector(){},append(n){this.note=n;n.isConnected=true;}};
  const button={textContent:'重试'};
  const banner={textContent:'无法加载工作空间设置 请重试以继续聊天 重试',
    getClientRects:()=>[{}],closest(){},contains:n=>n===parent.note,
    querySelectorAll:k=>k==='button'?[button]:[parent],
    querySelector:()=>button};
  const document={
    hidden:false,shown:true,
    getElementById:()=>({__reactContainerFixture:{memoizedProps:{client}}}),
    querySelectorAll:()=>document.shown?[banner]:[],
    createElement:()=>({dataset:{},style:{},remove(){parent.note=null;}})
  };
  let serial=1;
  const window={navigator:{onLine:true},addEventListener:(k,fn)=>events.set(k,fn),removeEventListener:k=>events.delete(k),
    requestAnimationFrame(fn){frames.set(++serial,fn);return serial;},cancelAnimationFrame:id=>frames.delete(id)};
  const flush=()=>{
    for(const [id,f] of [...frames]){frames.delete(id);f();}
    for(let i=0;i<10&&timers.size;i++){
      const [id,f]=timers.entries().next().value;timers.delete(id);f();
    }
  };
  vm.runInNewContext(adapter,{window,document,structuredClone,localStorage:{getItem(){},setItem(){}},
    setInterval:()=>1,clearInterval(){},setTimeout(fn){timers.set(++serial,fn);return serial;},clearTimeout:id=>timers.delete(id)});
  const service=window.__aiyouNativeAccounts__.bind({identity:()=>null,feedback(){},sync(){},connect:async()=>({
    async sendRequest(method){
      calls.push(method);
      if(method==='experimentalFeature/enablement/set')return {};
      if(method==='aiyou/accounts/list')return {execution:true,version:1,desktopId:'desktop',currentId:alternate?'second':'desktop',
        profiles:[{id:'desktop',resetCount:0,remaining:55},{id:'second',resetCount:1,remaining:70}]};
      throw Error('unexpected request');
    }
  })});
  await tick();flush();
  const recovered=()=>emit({queryKey:['accounts','check'],state:{status:'success',data:{}}});
  return {window,document,account,rate,all,emit,flush,events,recovered,calls,network,writes,parent,service,listeners,timers,frames};
}

for(const quotaResult of ['empty','error','present'])test('native quota stays host-owned on '+quotaResult,async()=>{
  const f=await desktop({quotaResult,alternate:quotaResult==='present'});
  f.emit(f.rate,'error');f.flush();
  f.service.destroy();
  assert.equal(f.network.length,0);
  assert.equal(f.writes.length,0);
  assert.equal(f.listeners.size+f.frames.size+f.timers.size,0);
  assert.ok(f.calls.includes('aiyou/accounts/list'));
  assert.equal(f.calls.some(m=>/turn|submit|start|logout|switch|reset|consume/.test(m)),false);
});

test('active desktop account check retries once after recovery, never policy or draft',async()=>{
  const f=await desktop();
  assert.match(f.parent.note.textContent,/403/);
  f.recovered();f.recovered();f.events.get('online')();f.flush();
  assert.deepEqual(f.network,[{key:'usage-settings',type:'active',exact:true,cancel:false}]);
  f.account.state={status:'success',fetchStatus:'idle',data:{}};f.emit(f.account);f.flush();
  assert.ok(!f.parent.note);
  f.service.destroy();assert.equal(f.listeners.size+f.frames.size+f.events.size,0);
});

test('ignore hidden, stale, ambiguous and busy checks or a missing banner',async()=>{
  const f=await desktop();
  f.document.shown=false;f.recovered();f.document.shown=true;
  f.document.hidden=true;f.recovered();f.document.hidden=false;
  f.all.push({...f.account});f.recovered();f.all.pop();
  f.account.state.fetchStatus='fetching';f.recovered();f.account.state.fetchStatus='idle';
  f.account.state.data={};f.recovered();
  f.service.destroy();
  assert.equal(f.network.length,0);
});
for(const code of [401,429])test('leave '+code+' to the host',async()=>{
  const f=await desktop({code});f.recovered();f.events.get('online')();f.service.destroy();
  assert.equal(f.network.length,0);
});

import {createHash} from 'node:crypto';
import {profileStoreForEnvironment,sameProfilePath,MAX_ACCOUNT_PROFILES} from './account-profiles.mjs';
import {startWorker,readLogin} from './execution-worker.mjs';

const email=s=>s?.email?.trim().toLowerCase();
export const loginId=s=>createHash('sha256').update((s.userId||email(s))+'\n'+s.selectedWorkspaceAccountId).digest('hex').slice(0,32);
const same=(a,b)=>!!(a && b && ((a.userId && a.userId===b.userId) || (email(a) && email(a)===email(b))));
const unavailable=()=>Error('执行账号已变化，请刷新后重新选择。');
const supportedOutcomes=new Set(['reset','nothingToReset','noCredit','alreadyRedeemed']);
const validAttempt=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const unixSeconds=n=>Number.isSafeInteger(n) && n>0 && n<=8640000000000;

function resetCountOf(value){
  if(typeof value==='bigint' || (typeof value==='string' && /^\d+$/.test(value)))value=Number(value);
  return Number.isSafeInteger(value) && value>=0?value:null;
}

// A count-only response delegates credit choice to the server. An explicit
// empty or unusable list must not silently fall back to automatic selection.
function nextCredit(details){
  if(details==null)return {};
  if(!Array.isArray(details))return null;
  const now=Date.now()/1000;
  const credit=details.filter(c=>c?.resetType==='codexRateLimits' && c.status==='available' &&
    typeof c.id==='string' && c.id.trim() && (c.expiresAt==null || (unixSeconds(c.expiresAt) && c.expiresAt>now)))
    .sort((a,b)=>(a.expiresAt??Infinity)-(b.expiresAt??Infinity))[0];
  return credit?{creditId:credit.id}:null;
}

export function quota(result,login){
  if(result?.accountId && result.accountId!==login.selectedWorkspaceAccountId)return null;
  const limits=result?.rateLimitsByLimitId?.codex || result?.rateLimits;
  const reported=[limits?.primary,limits?.secondary].filter(w=>w!=null);
  const windows=reported.filter(w=>Number.isFinite(w?.usedPercent) && w.usedPercent>=0 && w.usedPercent<=100);
  const week=windows.find(w=>w.windowDurationMins>=10000 && w.windowDurationMins<=11520);
  const item=week||windows[0];
  if(!item)return null;
  // Routing uses the exact active window with least headroom. The compact
  // weekly display can round a non-zero balance to zero.
  const live=windows.filter(w=>w.resetsAt==null || (unixSeconds(w.resetsAt) && w.resetsAt>Date.now()/1000));
  // One confirmed zero blocks sending, but selecting a replacement requires
  // positive evidence for every window the server reported.
  const headroom=live.some(w=>w.usedPercent===100)?0:
    live.length===reported.length?Math.min(...live.map(w=>100-w.usedPercent)):null;
  const resetWindows=windows.filter(w=>Number.isSafeInteger(w.windowDurationMins) && w.windowDurationMins>0 &&
    unixSeconds(w.resetsAt) && w.resetsAt>Date.now()/1000)
    .map(w=>({minutes:w.windowDurationMins,resetsAt:w.resetsAt,remaining:Math.round(100-w.usedPercent)}))
    .sort((a,b)=>a.minutes-b.minutes);
  return {headroom,period:week?'本周':item.windowDurationMins===300?'5 小时':item.windowDurationMins===43200?'30 天':'',remaining:Math.round(100-item.usedPercent),
    checkedAt:new Date().toISOString(),resetWindows,resetCount:resetCountOf(result.rateLimitResetCredits?.availableCount),
    hasUsage:live.some(w=>w.usedPercent>0)};
}

// The desktop stays signed in. Each extra execution identity has its own
// official app-server and its own login lifecycle. No credential file I/O.
export function createExecutionAccounts({binary,env,host,emit,lost,busy,retire,store=profileStoreForEnvironment(env),
  start=startWorker, inspect=readLogin, capabilities}){
  const master=env.CODEX_HOME || store.paths.defaultCodexHome;
  const defaultHome=sameProfilePath(master,store.paths.defaultCodexHome);
  const workers=new Map(),cache=new Map(),attempts=new Map();
  let selected,base,version=0,signature='',pending,notice='',closed=false,changing=false;
  let rows=[],initializing,refreshing,retiredDesktop,incomplete=false;
  const hasAlternatives=()=>rows.length>1 || incomplete;
  const active=async()=>{
    const result=await host('accountSession/list',{refreshWorkspaceMetadata:false});
    const s=result.sessions?.find(v=>result.activeSessionId?v.sessionId===result.activeSessionId:v.isActive);
    if(!s?.selectedWorkspaceAccountId || !s.userId)throw unavailable();
    return s;
  };
  async function instance(profile){
    if(closed || profile.id==='default' || !defaultHome)throw unavailable();
    if(!workers.has(profile.id)){
      let task;
      const drop=()=>{
        if(task===workers.get(profile.id)){
          workers.delete(profile.id);
          if(pending?.profileId===profile.id){
            pending=null;
            notice='登录服务已断开，请重新添加账号。';
          }
          lost?.(profile.id);
        }
      };
      task=start({binary,env,profile,master,capabilities:capabilities?.(),emit:m=>emit(profile.id,m),lost:drop})
        .then(w=>{if(closed){w.close();throw unavailable();}return w;});
      workers.set(profile.id,task);
      task.catch(drop);
    }
    return workers.get(profile.id);
  }
  async function collect(){
    const state=await store.read();
    if(state.activeId!=='default')throw unavailable();
    const profiles=state.profiles.filter(p=>p.id!=='default');
    const records=await Promise.all(profiles.map(async profile=>{
      try{
        const worker=await instance(profile),login=await inspect(worker);
        return {profile,worker,login};
      }catch{return {profile,failed:true};}
    }));
    return {records,state};
  }
  async function validate(row){
    if(!row?.worker || !row.profile || row.profile.id==='default')throw unavailable();
    const login=await inspect(row.worker);
    if(!login || login.sessionId!==row.login.sessionId || loginId(login)!==row.id)throw unavailable();
    return login;
  }
  const currentId=()=>selected===undefined?base:selected;
  async function verifyStoredSelection(){
    const state=await store.read();
    const saved=state.executionSelection;
    if(state.activeId!=='default' || (saved?.baseId===base && saved.currentId!==currentId()))
      throw Error('执行账号已在其他窗口变化，操作未执行。请刷新账号列表后重试。');
  }
  const eligible=q=>q && q.verified && !q.stale && q.hasUsage && q.resetCount>0 && nextCredit(q.details)!==null;
  async function balance(row,force,deadline=0){
    const previous=cache.get(row.id), now=Date.now();
    if(!force && previous && previous.session===row.login.sessionId && now-previous.at<(previous.stale?20000:120000) &&
        (previous.stale || !previous.resetWindows.some(w=>w.resetsAt<=now/1000)))return previous;
    try{
      const call=row.worker?.call || host;
      const request=call('account/rateLimits/read',{excludeResetCreditDetails:false});
      let timer,result;
      try{
        result=deadline?await Promise.race([request,new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(unavailable()),deadline);
        })]):await request;
      }finally{clearTimeout(timer);}
      const q=quota(result,row.login);
      if(!q)throw unavailable();
      if(row.worker)await validate(row);
      else if(loginId(await active())!==row.id)throw unavailable();
      cache.set(row.id,{...q,details:result.rateLimitResetCredits?.credits,session:row.login.sessionId,
        verified:!!result.accountId && result.accountId===row.login.selectedWorkspaceAccountId,at:now,stale:false});
    }catch{cache.set(row.id,{...previous,at:now,stale:true,resetCount:null,details:null,resetWindows:[]});}
    return cache.get(row.id);
  }
  // Only preflight an idle, user-initiated GPT turn. Never replay a sent
  // turn, redeem a reset, or borrow a desktop login that is not in the strip.
  async function selectAvailable(supports){
    const id=currentId(),current=rows.find(r=>r.id===id);
    if(!current || !hasAlternatives())return;
    const q=await balance(current,true,3500);
    if(q.headroom!==0 || !q.verified || q.session!==current.login.sessionId)return;
    if(q.stale)throw Error('上次确认额度已用尽，暂时无法复核。请刷新额度后重试。');
    if(pending)throw Error('当前额度已用尽，请完成或取消账号授权后重试。');
    const {state}=await rebuild();
    if(closed || currentId()!==id || !rows.some(r=>r.id===id && r.login.sessionId===current.login.sessionId))throw unavailable();
    const options=await Promise.all(rows.filter(row=>row.id!==id).map(async row=>({
      row, quota:await balance(row,true,3500)
    })));
    const candidates=options.filter(({row,quota:b})=>b.verified && !b.stale &&
      b.session===row.login.sessionId && b.headroom>0).sort((a,b)=>b.quota.headroom-a.quota.headroom);
    for(const {row} of candidates){
      try{
        if(row.worker)await validate(row);
        if(!await supports(row.worker?.call || host))continue;
        if(row.worker)await validate(row);
      }catch{continue;}
      const desktop=await active();
      if(closed || currentId()!==id || loginId(desktop)!==base ||
        (!row.worker && desktop.sessionId!==row.login.sessionId))throw unavailable();
      await store.rememberExecution(base,row.id,{expectedCurrentId:id,expectedVersion:state.version});
      selected=row.id===base && !row.worker?undefined:row.id;
      version++;
      notice='原账号额度已用尽，已自动切换到 '+(row.login.displayName || email(row.login)?.split('@')[0] || '可用账号')+'。';
      return;
    }
    throw Error('当前账号额度已用尽，暂无已核验且支持当前模型的可用账号。消息未发送，请刷新额度或更换模型。');
  }
  async function consumeReset(row,attemptId){
    if(typeof attemptId!=='string' || !validAttempt.test(attemptId) || row.id!==currentId())throw unavailable();
    const seen=attempts.get(attemptId);
    if(seen)return {outcome:seen.id===row.id?seen.outcome:'unavailable'};
    const previous=cache.get(row.id);
    if(!eligible(previous) || previous.session!==row.login.sessionId)return {outcome:'unavailable'};
    const live=await balance(row,true);
    if(!live.verified || live.stale || closed || row.id!==currentId())return {outcome:'unavailable'};
    if(live.resetCount===0)return {outcome:'noCredit'};
    if(!live.hasUsage)return {outcome:'nothingToReset'};
    const credit=nextCredit(live.details);
    if(!credit || credit.creditId!==nextCredit(previous.details)?.creditId ||
        live.resetCount!==previous.resetCount)return {outcome:'unavailable'};
    const desktop=await active();
    if(loginId(desktop)!==base || (!row.worker && desktop.sessionId!==row.login.sessionId))throw unavailable();
    if(row.worker)await validate(row);
    await verifyStoredSelection();
    if(closed || row.id!==currentId())throw unavailable();
    // Invalidate the confirmed view even on transport failure. Neither another
    // window nor an automatic retry may consume a second credit.
    version++;
    cache.delete(row.id);
    const attempt={id:row.id,outcome:'unknown'};
    attempts.set(attemptId,attempt);
    if(attempts.size>128)attempts.delete(attempts.keys().next().value);
    try{
      const call=row.worker?.call || host;
      const result=await call('account/rateLimitResetCredit/consume',{idempotencyKey:attemptId,...credit});
      if(supportedOutcomes.has(result?.outcome))attempt.outcome=result.outcome;
    }catch{ /* The server may already have redeemed it. Do not retry. */ }
    return {outcome:attempt.outcome};
  }
  function rebuild(){
    if(!refreshing)refreshing=loadProfiles().finally(()=>{refreshing=null;});
    return refreshing;
  }
  async function loadProfiles(){
    const desktop=await active(),root=loginId(desktop);
    const {records,state}=await collect();
    if(pending){
      const r=records.find(v=>v.profile.id===pending.profileId);
      if(r?.login){
        const duplicate=records.some(v=>v!==r && same(v.login,r.login));
        pending=null;
        if(duplicate){
          // Only undo the just-created login on the previously empty worker.
          // Never log out an existing profile or the shared desktop.
          await validate({...r,id:loginId(r.login)});
          await r.worker.call('account/logout',null);
          r.login=null;
          notice='该账号已登录，没有重复添加。';
        }else notice='已添加执行账号。';
      }else if(Date.now()-pending.at>=300000){
        const expired=pending;
        // Release only this attempt's callback listener, never a saved account.
        pending=null;
        await expired.worker.call('account/login/cancel',{loginId:expired.loginId}).catch(()=>{});
        notice='本次授权已超时。请点「添加账号」，在新打开的页面继续。';
      }
    }
    const next=[];
    for(const r of records){
      if(!r.login || next.some(x=>same(x.login,r.login)))continue;
      next.push({...r,id:loginId(r.login)});
    }
    if(!base || base!==root || state.executionSelection?.baseId===root){
      base=root;
      selected=state.executionSelection?.baseId===root?state.executionSelection.currentId:undefined;
    }
    // An independent login matching the desktop can use the native worker
    // for turns, retaining all installed tools and the running conversation.
    if(!next.some(r=>same(r.login,desktop)) && !state.standaloneExecution && root!==retiredDesktop){
      next.unshift({login:desktop,id:root});
    }
    if(selected===root && next.some(r=>r.id===root && !r.worker))selected=undefined;
    if(selected===undefined && next.some(r=>r.id===root && r.worker))selected=root;
    if(selected===undefined && state.standaloneExecution)selected=null;
    if(selected!==undefined && !next.some(r=>r.id===selected))selected=null;
    if(selected===undefined && !next.some(r=>r.id===root))selected=null;
    // A failed profile read must not disable the zero-balance guard. Rebuild
    // once on confirmed exhaustion so a recovered worker can be considered.
    incomplete=records.some(r=>r.failed);
    rows=next;
    const sig=JSON.stringify([state.version,root,selected,pending?.loginId,rows.map(r=>[r.id,r.login.sessionId,r.profile?.id])]);
    if(signature!==sig){signature=sig;version++;}
    for(const k of cache.keys())if(!rows.some(r=>r.id===k))cache.delete(k);
    return {state,records};
  }
  // Desktop may ask for the picker or send before the first strip refresh.
  // Do not start account services on a normal single-user installation.
  async function ready(){
    if(base)return;
    if(!initializing)initializing=(async()=>{
      if(!defaultHome)return;
      const state=await store.read();
      if(state.activeId==='default' && state.profiles.length>1)await rebuild();
    })().finally(()=>{initializing=null;});
    await initializing;
  }
  async function snapshot(force=false){
    const {records}=await rebuild();
    const profiles=await Promise.all(rows.map(async r=>{
      const q=await balance(r,force);
      return {id:r.id,name:r.login.displayName?.slice(0,40)||email(r.login)?.split('@')[0]?.slice(0,32)||'Codex',
        plan:/^[a-z0-9_-]{2,32}$/i.test(r.login.planType||'')?r.login.planType:null,
        avatar:/^https:\/\/cdn\.auth0\.com\/avatars\/[a-z0-9]{1,2}\.png$/i.test(r.login.imageUrl||'')?r.login.imageUrl:null,
        signedIn:true,canLogout:!!r.worker,remaining:q.remaining??null,checkedAt:q.checkedAt??null,period:q.period||'',stale:q.stale,
        resetWindows:q.resetWindows,resetCount:q.resetCount,canReset:!pending && r.id===currentId() && eligible(q)};
    }));
    const message=notice;
    notice='';
    return {execution:true,autoSwitch:true,version,desktopId:base,currentId:selected===undefined?base:selected,max:MAX_ACCOUNT_PROFILES-(rows.some(r=>!r.worker)?0:1),
      profiles,canSwitch:true,adding:!!pending,message,unavailable:records.some(r=>r.failed)};
  }
  async function control(action,{id,expected,force,attemptId}={}){
    if(changing)throw Error('请等待账号操作完成。');
    changing=true;
    try{
      if(initializing)await initializing;
      if(action==='list')return await snapshot(force===true);
      const {records,state}=await rebuild();
      if(version!==expected)throw unavailable();
      if(action==='cancel' && pending){
        const p=pending;
        await p.worker.call('account/login/cancel',{loginId:p.loginId});
        pending=null;
        return {};
      }
      if(pending)throw Error('请完成或取消正在进行的授权。');
      if(action==='add'){
        if(records.some(r=>r.failed))throw unavailable();
        let profile=records.find(r=>!r.login)?.profile;
        if(!profile)profile=(await store.add({expectedActiveId:state.activeId})).profile;
        const worker=await instance(profile);
        if(await inspect(worker))throw unavailable();
        const result=await worker.call('account/login/start',{type:'chatgpt'});
        const uri=new URL(result.authUrl);
        if(uri.origin!=='https://auth.openai.com'||uri.username||uri.password||!result.loginId)throw unavailable();
        pending={worker,profileId:profile.id,loginId:result.loginId,at:Date.now()};
        return {authUrl:uri.href};
      }
      const row=rows.find(v=>v.id===id);
      if(!row)throw unavailable();
      if(action==='reset')return await consumeReset(row,attemptId);
      if(action==='switch'){
        if(row.worker)await validate(row);
        else if(id!==base)throw unavailable();
        await store.rememberExecution?.(base,id);
        selected=id===base && !row.worker?undefined:id;
        return {currentId:id};
      }
      if(action==='logout'){
        await validate(row);
        if(busy(row.profile.id) || (id===base && busy(null)))throw Error('该账号仍有任务执行，请结束后再退出。');
        await retire(row.profile.id);
        await validate(row);
        if(id===base){
          await store.markStandaloneExecution?.();
          retiredDesktop=base;
        }
        await row.worker.call('account/logout',null);
        if(await inspect(row.worker))throw Error('尚未确认退出，请刷新。');
        cache.delete(id);
        if(selected===id){
          selected=null;
          await store.rememberExecution?.(base,null);
        }
        return {removed:id};
      }
      throw unavailable();
    }finally{changing=false;}
  }
  return {
    control,ready,selectAvailable,
    async archiveTarget(threadId, archived){
      if(!defaultHome)return;
      const {archiveLocation}=await import('./session-archive.mjs');
      const where=await archiveLocation(store,env.CODEX_SQLITE_HOME || master,threadId,archived);
      if(!where)return;
      const {profile}=where;
      return profile.id==='default'?null:{key:profile.id,worker:await instance(profile)};
    },
    async verifySelection(){
      if(!base)return;
      if(selected===undefined && loginId(await active())!==base)throw unavailable();
      await verifyStoredSelection();
    },
    idForKey(key){return key===null?base:rows.find(r=>r.profile?.id===key)?.id??null;},
    get selection(){return selected;},
    get hasAlternatives(){return hasAlternatives();},
    async target(requested,{catalog=false}={}){
      if(requested===undefined)return null;
      if(!requested || requested!==selected)throw unavailable();
      const row=rows.find(r=>r.id===requested);
      if(!row || loginId(await active())!==base)throw unavailable();
      if(row.worker)await validate(row);
      if(requested!==selected)throw unavailable();
      if(requested===base && !catalog)return null;
      if(!row.worker)throw unavailable();
      return {key:row.profile.id,worker:row.worker};
    },
    close(){closed=true;for(const w of workers.values())w.then(x=>x.close(),()=>{});workers.clear();}
  };
}

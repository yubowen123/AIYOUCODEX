import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createExecutionAccounts} from './execution-accounts.mjs';

const prefix='aiyou/accounts/';
const fields=['cwd','runtimeWorkspaceRoots','approvalPolicy','approvalsReviewer','sandbox','permissions',
  'baseInstructions','developerInstructions','personality','serviceTier','useSearchMcp'];
const idOf=msg=>msg.params?.threadId || msg.params?.thread?.id;
const unchanged=(a,b)=>['id','path','cwd','projectId','section','historyMode','modelProvider'].every(k=>
  JSON.stringify(a?.[k]??null)===JSON.stringify(b?.[k]??null));
const blocked=()=>Error('对话正在执行或等待确认，未转交当前任务。');
const stale=()=>Error('执行账号已变化，未发送消息。请刷新后重试。');
const mismatch=()=>Error('本轮仍由另一账号执行，未追加消息。请等本轮结束后发送，或切回本轮账号。');
const invalid=()=>Error('原对话或分区未核对通过，未发送消息。');

async function loaded(call,id){
  let cursor;
  do{
    const page=await call('thread/loaded/list',{cursor,limit:200});
    if(page.data.includes(id))return true;
    cursor=page.nextCursor;
  }while(cursor);
  return false;
}
async function release(call,threadId){
  await call('thread/unsubscribe',{threadId});
  for(let n=0;n<100;n++){
    if(!await loaded(call,threadId))return;
    await delay(50);
  }
  throw blocked();
}
async function latest(call,threadId){
  const {data}=await call('thread/turns/list',{threadId,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
  if(!Array.isArray(data))throw invalid();
  if(data[0]?.status==='inProgress')throw blocked();
  return data[0]?.id??null;
}

// The main process owns discovery, projects, UI settings and all new threads.
// Only an explicit user turn may hand off a durable idle local conversation.
export function createExecutionRouter({host,native,write,env,binary,isPersisted,provider='openai',accountsFactory=createExecutionAccounts,
  logUsage=async (...args)=>(await import('./token-activity-index.mjs')).recordTurn(...args)}){
  const owners=new Map(),options=new Map(),active=new Set(),transition=new Set(),locks=new Map(),replies=new Map();
  const models=new Map(),archiveSources=new Map();
  let capabilities,mutating=false,starting=0;
  let choosing=Promise.resolve();
  const endpoint=id=>owners.get(id)?.worker.call || native;
  const key=id=>owners.get(id)?.key || null;
  const busy=k=>[...active].some(id=>key(id)===k)||[...replies.values()].some(r=>r.key===k);
  const agents=accountsFactory({binary,env,host:native,emit:notifyWorker,lost,busy,retire,capabilities:()=>capabilities});
  function remember(result,p){
    const id=result?.thread?.id;
    if(!id)return;
    const opts={...options.get(id)};
    for(const k of fields)if(p[k]!=null)opts[k]=p[k];
    for(const k of ['cwd','runtimeWorkspaceRoots','approvalPolicy','approvalsReviewer'])if(result[k]!=null)opts[k]=result[k];
    if(result.activePermissionProfile?.id)opts.permissions=result.activePermissionProfile.id;
    if(opts.permissions)delete opts.sandbox;
    options.set(id,opts);
    const model=result.model || p.model || result.thread.model;
    if(model)models.set(id,model);
    if(result.thread.status?.type==='active')active.add(id);
  }
  function lost(k){
    for(const [id,o] of owners)if(o.key===k){
      owners.delete(id);active.delete(id);models.delete(id);
      write({method:'thread/closed',params:{threadId:id}});
    }
    for(const [id,r] of replies)if(r.key===k)replies.delete(id);
  }
  function event(message,k){
    const id=idOf(message);
    if(!id)return true;
    if(transition.has(id) && ['thread/closed','thread/started','thread/status/changed'].includes(message.method))return false;
    if(archiveSources.has(id) && ['thread/archived','thread/unarchived'].includes(message.method))
      return archiveSources.get(id)===k;
    if(key(id)!==k)return false;
    if(message.method==='thread/status/changed'){
      if(message.params.status?.type==='active')active.add(id);
      else if(['idle','notLoaded','systemError'].includes(message.params.status?.type))active.delete(id);
    }
    if(message.method==='turn/started'){
      active.add(id);
      // Capture the verified owner of this turn, never the next-turn selection.
      // Indexing is optional and must never delay the message stream.
      const turn=message.params.turn?.id;
      // The persisted turn_context identifies external models. The picker
      // can still show the previous model when this notification arrives.
      const account=agents.idForKey?.(k);
      if(turn && account)void Promise.resolve().then(()=>logUsage(id,turn,account)).catch(()=>{});
    }
    if(message.method==='turn/completed')active.delete(id);
    if(message.method==='thread/closed'){
      active.delete(id);owners.delete(id);options.delete(id);models.delete(id);
    }
    return true;
  }
  function notifyWorker(k,message){
    const id=idOf(message);
    const parent=message.params?.thread?.parentThreadId;
    if(message.method==='thread/started' && parent && key(parent)===k && !transition.has(id))owners.set(id,owners.get(parent));
    if(!id || !event(message,k)){
      if(message.id!=null){
        const owner=[...owners.values()].find(o=>o.key===k);
        owner?.worker.send({id:message.id,error:{code:-32601,message:'Unassociated account request'}});
      }
      return;
    }
    if(message.id!=null){
      const ref='aiyou-account-'+randomUUID();
      replies.set(ref,{key:k,id:message.id,worker:owners.get(id).worker});
      message={...message,id:ref};
    }
    write(message);
  }
  async function handoff(id,to,model){
    if(key(id)===(to?.key||null))return;
    if(active.has(id)||transition.has(id))throw blocked();
    const from=endpoint(id),dest=to?.worker.call || native;
    const inspect=async call=>(await call('thread/read',{threadId:id,includeTurns:false})).thread;
    const t=await inspect(from);
    if(!t || t.id!==id || t.ephemeral || t.parentThreadId || t.attachedToThreadId ||
       t.modelProvider!==provider || !['legacy','paginated'].includes(t.historyMode))throw invalid();
    if(!['idle','notLoaded','systemError'].includes(t.status?.type))throw blocked();
    let saved=t;
    if(!await isPersisted(t)){
      if(t.section!==null)throw invalid();
      await from('thread/section/move',{threadId:id,sectionId:null});
      saved=await inspect(from);
      if(!unchanged({...t,path:saved.path},saved) || !await isPersisted(saved))throw invalid();
    }
    const last=await latest(from,id);
    if(await loaded(dest,id) || active.has(id) || endpoint(id)!==from)throw blocked();
    const resume={threadId:id,cwd:saved.cwd,model:saved.model,modelProvider:saved.modelProvider,
      ...options.get(id),excludeTurns:true};
    if(!resume.permissions && !resume.sandbox)resume.sandbox='read-only';
    transition.add(id);
    let detached=false,attached=false;
    try{
      await release(from,id);
      detached=true;
      const next=model?{...resume,model}:resume;
      const result=await dest('thread/resume',next);
      attached=true;
      if(!unchanged(saved,result.thread) || last!==await latest(dest,id))throw invalid();
      if(to)owners.set(id,to);else owners.delete(id);
      remember(result,next);
    }catch(e){
      if(detached){
        // No turn is retried, even if the destination accepts the resume and
        // then fails. Restore only when the other writer is known to be gone.
        try{
          if(attached || await loaded(dest,id))await release(dest,id);
          await from('thread/resume',resume);
        }catch{throw invalid();}
      }
      throw e;
    }finally{transition.delete(id);}
  }
  async function retire(k){
    if(busy(k))throw blocked();
    for(const [id,owner] of [...owners])if(owner.key===k)await handoff(id,null);
  }
  function serialized(id,fn){
    const job=(locks.get(id)||Promise.resolve()).catch(()=>{}).then(fn);
    locks.set(id,job);
    const end=()=>{if(locks.get(id)===job)locks.delete(id);};
    job.then(end,end);
    return job;
  }
  async function accountModels(wanted,params){
    if(wanted===undefined)return host.request('model/list',params);
    const source=await agents.target(wanted,{catalog:true});
    if(!source)throw stale();
    const page=await source.worker.call('model/list',params);
    const checked=await agents.target(wanted,{catalog:true});
    if(checked?.worker!==source.worker || agents.selection!==wanted)throw stale();
    if(!Array.isArray(page?.data))throw Error('无法读取所选账号的模型，请刷新。');
    return page;
  }
  async function offersModel(list,model){
    if(!model)return true;
    const seen=new Set();
    let cursor;
    do{
      if(seen.has(cursor))throw stale();
      seen.add(cursor);
      const page=await list({includeHidden:false,limit:100,cursor});
      if(page.data.some(m=>!m.hidden && (m.model===model || m.id===model)))return true;
      cursor=page.nextCursor;
    }while(cursor);
    return false;
  }
  async function checkModel(wanted,model){
    if(provider!=='openai' || await offersModel(p=>accountModels(wanted,p),model))return;
    throw Error('所选执行账号的模型列表中没有该模型，未发送消息。请重新选择模型。');
  }
  async function request(method,p={}){
    if(method==='initialize')capabilities=p.capabilities;
    if(method.startsWith(prefix)){
      const op=method.slice(prefix.length);
      if(op==='list'){
        await choosing;
        const state=await agents.control(op,p);
        const id=p.threadId;
        const running=!!id && active.has(id);
        const external=running && models.get(id)==='deepseek-flash';
        return {...state,routing:{version:2,guardedSwitch:true,threadId:id??null,active:running,external,
          runningId:running && !external?agents.idForKey(key(id)):null}};
      }
      if(mutating || starting || (op==='logout' && locks.size))throw blocked();
      // Selection applies to new turns. An active stream retains its owner
      // and turn/steer still verifies that owner before accepting any input.
      mutating=true;
      try{return await agents.control(op,p);}finally{mutating=false;}
    }
    if(method==='model/list' && (!p.modelProvider || p.modelProvider===provider)){
      await agents.ready?.();
      const wanted=agents.selection;
      const page=await accountModels(wanted,p);
      await agents.verifySelection?.();
      if(wanted!==agents.selection)throw stale();
      return wanted!==undefined && host.withDesktopModels?host.withDesktopModels(page):page;
    }
    if(method==='thread/start'){
      const result=await host.request(method,p);
      remember(result,p);
      return result;
    }
    if(method==='thread/loaded/list' && owners.size){
      const result=await host.request(method,p);
      if(!p.cursor)result.data=[...new Set([...result.data,...owners.keys()])];
      return result;
    }
    const id=p?.threadId;
    if(!id || !/^(thread|turn|review)\//.test(method))return host.request(method,p);
    const steer=method==='turn/steer',start=method==='turn/start',queued=method==='thread/queue/start';
    const submitting=start || steer || queued || method==='thread/queue/add' || method==='thread/queue/update';
    const manual=submitting && (steer || (!p.parentTurnId && !p.toolOutput &&
      !/automation|heartbeat|sub.?agent|scheduled|background/i.test(p.turnTrigger||'')));
    if(submitting && mutating)throw blocked();
    if(submitting)starting++;
    let wanted;
    async function run(){
      if(transition.has(id))throw blocked();
      if((method==='thread/archive' || method==='thread/unarchive') && agents.archiveTarget){
        if(active.has(id) || mutating)throw blocked();
        const target=await agents.archiveTarget(id,method==='thread/unarchive');
        if(target!==undefined){
          if(active.has(id) || mutating || transition.has(id))throw blocked();
          const from=endpoint(id),dest=target?.worker.call || native;
          if(from!==dest && await loaded(from,id)){
            await latest(from,id);
            if(active.has(id) || endpoint(id)!==from)throw blocked();
            await release(from,id);
          }
          archiveSources.set(id,target?.key??null);
          try{
            const result=target?await target.worker.call(method,p):await host.request(method,p);
            owners.delete(id);options.delete(id);models.delete(id);
            return result;
          }finally{archiveSources.delete(id);}
        }
      }
      const explicit=p.collaborationMode?.settings?.model || p.model;
      let model=explicit || models.get(id);
      const newTurn=manual && (start || queued || method==='thread/queue/add') && !active.has(id);
      // A restored conversation can send its first turn without an explicit
      // model. Validate the same model that handoff would otherwise resume.
      if(newTurn && !model && provider==='openai' && (wanted!==undefined || owners.has(id) || agents.hasAlternatives)){
        const {thread}=await endpoint(id)('thread/read',{threadId:id,includeTurns:false});
        if(thread?.id!==id)throw invalid();
        model=thread.model;
      }
      // Do not move a live turn, a steer, or a background task. Concurrent
      // new conversations observe the selection made by the preceding check.
      if(newTurn && provider==='openai' && model!=='deepseek-flash' && agents.selectAvailable){
        const check=choosing.then(async()=>{
          if(active.has(id))throw blocked();
          await agents.verifySelection?.();
          await agents.selectAvailable(call=>!!model && offersModel(params=>call('model/list',params),model));
          wanted=agents.selection;
        });
        choosing=check.catch(()=>{});
        await check;
      }else if(manual && (wanted!==undefined || owners.has(id))){
        await agents.verifySelection?.();
      }
      if(manual && (wanted!==undefined || owners.has(id))){
        const external=model==='deepseek-flash';
        const target=external?null:await agents.target(wanted);
        const matches=()=>key(id)===(target?.key??null) && owners.get(id)?.worker===target?.worker;
        // An append has an expected turn id. Never turn it into a new request
        // or silently continue on the previous login.
        if((steer || active.has(id) || method==='thread/queue/update') && !matches())throw mismatch();
        if(!steer && !external && !active.has(id))await checkModel(wanted,model);
        if(!steer)await handoff(id,target,external?undefined:model);
        // Signing out, worker exit or thread/closed can invalidate the owner
        // during either await. No asynchronous gap before dispatch below.
        if(!external && (await agents.target(wanted))?.worker!==target?.worker)throw stale();
        await agents.verifySelection?.();
        if(agents.selection!==wanted || !matches())throw stale();
      }else if(manual){
        // Even a desktop-only dispatch may have waited for quota lookup.
        // Never send on the old identity after another window switched.
        await agents.verifySelection?.();
        if(owners.has(id))throw stale();
      }
      if(manual && agents.selection!==wanted)throw stale();
      const owner=owners.get(id);
      const result=owner?await owner.worker.call(method,p):await host.request(method,p);
      if(method==='thread/resume' || method==='thread/fork'){
        remember(result,p);
        if(owner && result.thread?.id)owners.set(result.thread.id,owner);
      }
      if((start || queued) && model)models.set(id,model);
      if(method==='thread/settings/update' && !active.has(id) && explicit)models.set(id,explicit);
      if((start || queued) && result.turn?.status==='inProgress')active.add(id);
      return result;
    }
    try{
      if(manual)await agents.ready?.();
      wanted=agents.selection;
      if(submitting || ['thread/resume','thread/unsubscribe','thread/archive','thread/unarchive','thread/settings/update','thread/compact/start'].includes(method))
        return await serialized(id,run);
      return await run();
    }finally{if(submitting)starting--;}
  }
  return {request,notification:msg=>event(msg,null)&&host.notification(msg),
    reply(message){
      const r=replies.get(message.id);
      if(!r)return false;
      replies.delete(message.id);
      r.worker.send({...message,id:r.id});
      return true;
    },
    close(){agents.close();replies.clear();}
  };
}

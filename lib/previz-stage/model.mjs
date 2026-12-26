import {spawn} from 'node:child_process';
import {realpath} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createAccountProfileStore} from '../account-profiles.mjs';
import {loginId} from '../execution-accounts.mjs';
import {readLogin} from '../execution-worker.mjs';
import {resolveNativeCodex} from '../native-codex-cli.mjs';
import {createCodexRpc,findCodexExecutable} from '../../vendor/aiyou-canvas/aiyou/lib/canvas/codex-cli-rpc.mjs';

const changed=()=>Object.assign(Error('执行账号已变化，未继续规划'),{code:'PREVIZ_ACCOUNT_CHANGED'});
const key=s=>JSON.stringify([s.activeId,s.version,s.executionSelection?.baseId,s.executionSelection?.currentId,s.standaloneExecution]);
const eligible=m=>m&&!m.hidden&&/^gpt-|^codex-/i.test(m.model)&&!(/deepseek|auto-review/i.test(m.model));
export function createPrevizModel({resolveContext,store=createAccountProfileStore(),connect=connectNative}){
  const live=new Set();
  let last,closed=false;
  async function scoped(profile,signal,run){
    signal?.throwIfAborted();
    if(closed)throw changed();
    const rpc=await connect(profile);
    live.add(rpc);
    const abort=()=>void rpc.dispose();
    signal?.addEventListener('abort',abort,{once:true});
    try{
      if(closed)throw changed();
      signal?.throwIfAborted();
      await rpc.initialize();
      return await run(rpc);
    }finally{
      signal?.removeEventListener('abort',abort);
      live.delete(rpc);
      await rpc.dispose();
    }
  }
  async function identity(rpc,profile,state){
    const choice=state.executionSelection;
    if(profile.id!=='default'){
      const login=await readLogin({call:rpc.request});
      if(!login||!choice?.currentId||loginId(login)!==choice.currentId)throw changed();
      return login.sessionId;
    }
    const {account}=await rpc.request('account/read',{refreshToken:false});
    if(!account)throw changed();
    if(account.type==='apiKey'&&!choice)return 'apiKey';
    const list=await rpc.request('accountSession/list',{refreshWorkspaceMetadata:false});
    const active=list.sessions?.find(s=>list.activeSessionId?list.activeSessionId===s.sessionId:s.isActive);
    if(!active?.userId||!active.selectedWorkspaceAccountId||(choice&&loginId(active)!==choice.currentId))throw changed();
    return active.sessionId;
  }
  async function capabilities({signal}={}){
    const state=await store.read(),choice=state.executionSelection;
    if(state.activeId!=='default'||(choice&&!choice.currentId)||(!choice&&state.standaloneExecution))throw changed();
    const useDesktop=!choice||choice.currentId===choice.baseId;
    const candidates=state.profiles.filter(p=>useDesktop?p.id==='default':p.id!=='default');
    candidates.sort((a,b)=>Number(b.id===last)-Number(a.id===last));
    for(const profile of candidates){
      try{
        const result=await scoped(profile,signal,async rpc=>{
          const session=await identity(rpc,profile,state);
          const {data}=await rpc.request('model/list',{limit:100,includeHidden:false});
          const model=data.find(m=>eligible(m)&&m.isDefault) || data.find(eligible);
          if(!model)throw changed();
          return {available:true,selected:{provider:'codex-cli',model:model.model},inputModalities:model.inputModalities||['text'],
            binding:{profileId:profile.id,session,stateKey:key(state)}};
        });
        last=profile.id;
        return result;
      }catch(error){signal?.throwIfAborted();if(closed)throw error;}
    }
    return {available:false};
  }
  async function run(request,{sessionId,signal,pinnedSelection:selection}){
    const state=await store.read(),binding=selection?.binding;
    const profile=state.profiles.find(p=>p.id===binding?.profileId);
    const target=await resolveContext(sessionId);
    if(!profile||key(state)!==binding.stateKey||target?.threadId!==sessionId)throw changed();
    return scoped(profile,signal,async rpc=>{
      if(await identity(rpc,profile,state)!==binding.session)throw changed();
      const {thread}=await rpc.request('thread/start',{model:selection.model,ephemeral:true,cwd:target.projectPath,
        approvalPolicy:'never',sandbox:'read-only',environments:[],dynamicTools:[],baseInstructions:request.system,serviceName:'AIYOUcodex Previz'});
      if(!thread?.id||key(await store.read())!==binding.stateKey)throw changed();
      const input=request.messages[0].content.map(b=>b.type==='text'?{type:'text',text:b.text}:{type:'image',url:'data:image/png;base64,'+b.data});
      signal?.throwIfAborted();
      const {turn}=await rpc.request('turn/start',{threadId:thread.id,input});
      let text='';
      for(;;){
        const event=await rpc.next(signal),p=event.params||{};
        if(event.id!=null){rpc.reject(event.id);throw Error('预演规划不接受工具调用');}
        if(p.threadId&&p.threadId!==thread.id)continue;
        if(event.method==='item/completed'&&p.item?.type==='agentMessage')text=p.item.text;
        if(event.method==='turn/completed'&&p.turn?.id===turn.id){
          if(p.turn.status!=='completed'||!text)throw Error('规划未完成');
          if(key(await store.read())!==binding.stateKey)throw changed();
          return {text};
        }
      }
    });
  }
  return Object.assign(run,{capabilities,async dispose(){closed=true;await Promise.allSettled([...live].map(rpc=>rpc.dispose()));}});
}

async function connectNative(profile){
  const executablePath=await resolveNativeCodex().catch(error=>{if(process.platform==='win32')throw error;return findCodexExecutable();});
  const home=profile.codexHome;
  if(profile.id!=='default'&&await realpath(home)!==resolve(home))throw changed();
  return createCodexRpc({executablePath,cwd:home,timeoutMs:18000,spawnImpl(cmd,args,opts){
    const env={...opts.env,CODEX_HOME:home};
    for(const name of ['CODEX_APP_SERVER_URL','CODEX_THREAD_ID','CODEX_SQLITE_HOME','CODEX_CLI_PATH'])delete env[name];
    return spawn(cmd,['--enable','chatgpt_account_switching',...args.flatMap(a=>a==='--stdio'?['--listen','stdio://']:[a])],{...opts,env});
  }});
}

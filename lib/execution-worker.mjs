import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {realpath} from 'node:fs/promises';
import {sameProfilePath} from './account-profiles.mjs';

export async function startWorker({binary, env, profile, master, emit, lost, capabilities}) {
  if (profile.id === 'default') throw Error('独立账号目录不可用。');
  const actual = await realpath(profile.codexHome);
  if (sameProfilePath(actual, await realpath(master)) || !sameProfilePath(actual, profile.codexHome))
    throw Error('独立账号目录不可用。');
  const scoped = {...env, CODEX_HOME:profile.codexHome, CODEX_SQLITE_HOME:env.CODEX_SQLITE_HOME || master};
  for (const key of ['CODEX_CLI_PATH','CODEX_API_KEY','CODEX_ACCESS_TOKEN','OPENAI_API_KEY','OPENAI_BASE_URL',
    'CODEX_APP_SERVER_URL','CODEX_THREAD_ID','CODEX_AUTH_TOKEN','OPENAI_ORG_ID','OPENAI_ORGANIZATION']) delete scoped[key];
  const child = spawn(binary,['--enable','chatgpt_account_switching','app-server','--listen','stdio://',
    '-c','thread_unload_delay_secs=0'],{env:scoped,stdio:['pipe','pipe','ignore'],windowsHide:true});
  const pending=new Map();
  let seq=0, closed=false;
  function close(){
    if(closed)return;
    closed=true;
    for(const {timer,reject} of pending.values()){
      clearTimeout(timer);reject(Error('账号服务已断开，请检查登录状态。'));
    }
    pending.clear();
    child.stdin.end();
    if(child.exitCode===null)child.kill();
    lost?.();
  }
  const send=msg=>child.stdin.write(JSON.stringify(msg)+'\n');
  child.once('exit',close);
  child.once('error',close);
  child.stdin.on('error',close);
  createInterface({input:child.stdout}).on('line',line=>{
    let msg;
    try{msg=JSON.parse(line);}catch{return;}
    if(msg.method){ emit?.(msg); return; }
    const wait=pending.get(msg.id);
    if(!wait)return;
    pending.delete(msg.id);
    clearTimeout(wait.timer);
    if(msg.error)wait.reject(Object.assign(Error('独立账号未能完成操作，请检查账号与对话状态。'),{code:msg.error.code}));
    else wait.resolve(msg.result);
  });
  async function call(method,params={}){
    if(closed)throw Error('账号已断开，请刷新。');
    const id=++seq;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        pending.delete(id);
        reject(Error('账号响应超时，未自动重试。'));
      },method.startsWith('account')?12000:120000);
      pending.set(id,{resolve,reject,timer});
      send({id,method,params});
    });
  }
  try {
    await call('initialize',{clientInfo:{name:'aiyoucodex_profiles',version:'1.0.0'},capabilities:{...capabilities,experimentalApi:true}});
    send({method:'initialized',params:{}});
    return {call,send,close};
  } catch(error){close();throw error;}
}

export async function readLogin(worker) {
  const {sessions,activeSessionId}=await worker.call('accountSession/list',{refreshWorkspaceMetadata:false});
  if(!Array.isArray(sessions) || sessions.length>1)throw Error('该独立环境含多个登录，不能单独操作。');
  const login=sessions[0];
  const {account}=await worker.call('account/read',{refreshToken:false});
  if(!login && !account)return null;
  if(!login?.sessionId || !(login.isActive || activeSessionId===login.sessionId) ||
     !login.userId || !login.selectedWorkspaceAccountId || !account?.email ||
     account.email.trim().toLowerCase()!==login.email?.trim().toLowerCase() ||
     login.workspaces?.find(w=>w.accountId===login.selectedWorkspaceAccountId)?.isDeactivated)throw Error('独立登录状态不一致。');
  return {...login,planType:account.planType};
}

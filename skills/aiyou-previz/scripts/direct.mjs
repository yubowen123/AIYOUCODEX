// Only the active Codex conversation can address its own preview. No confirmation command.
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const threadId=process.env.CODEX_THREAD_ID;
const action=process.argv[2];
if(!/^[\w.-]{1,180}$/.test(threadId||'')||!['inspect','plan'].includes(action))throw Error('请从当前 Codex 对话调用 inspect 或 plan。');
let request={query:(process.argv[3]||'').slice(0,80)};
if(action==='plan'){
  let text='';
  for await (const chunk of process.stdin.setEncoding('utf8')){
    text+=chunk;if(text.length>100000)throw Error('方案过大');
  }
  const {revision,plan}=JSON.parse(text);
  if(!revision||!Array.isArray(plan?.operations))throw Error('需提供 revision 和 plan.operations');
  request={revision,plan};
}
const root=join(homedir(),'.aiyou','previz-codex','requests');
await mkdir(root,{recursive:true,mode:0o700});
const file=join(root,randomUUID());
try{
  await writeFile(file+'.tmp',JSON.stringify({action,threadId,...request}),{mode:0o600,flag:'wx'});
  await rename(file+'.tmp',file+'.req');
  for(let i=0;i<180;i++){
    await delay(200);
    try{
      const result=JSON.parse(await readFile(file+'.reply','utf8'));
      if(result.error)throw Error(result.error);
      console.log(JSON.stringify(result));break;
    }catch(e){
      if(e.code!=='ENOENT')throw e;
      if(i===179)throw Error('当前窗口没有响应，请检查预演台与对话。请先查看状态，勿重复提交。');
    }
  }
}finally{await Promise.all(['.req','.reply','.tmp'].map(s=>rm(file+s,{force:true})))}

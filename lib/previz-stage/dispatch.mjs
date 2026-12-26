import {watch} from 'node:fs';
import {mkdir,readFile,rename,stat,writeFile,rm} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';

export async function watchDirector(client,readContext,root=join(homedir(),'.aiyou','previz-codex','requests')){
  await mkdir(root,{recursive:true,mode:0o700});
  let stopped=false;
  const visiting=new Set();
  async function receive(name){
    if(stopped||!name||!/^[a-f0-9-]{36}\.req$/.test(name)||visiting.has(name))return;
    visiting.add(name);
    const file=join(root,name),base=file.slice(0,-4);
    let claimed=false;
    try{
      const info=await stat(file);
      if(info.size>400000||Date.now()-info.mtimeMs>12000)return;
      const data=JSON.parse(await readFile(file,'utf8'));
      if(!['inspect','plan'].includes(data.action)||!data.threadId||data.threadId!==(await readContext())?.threadId||stopped)return;
      await rename(file,base+'.busy');claimed=true;
      const result=await client.send('Runtime.evaluate',{
        expression:'window.__aiyouPrevizWorkspace__?.direct?.('+JSON.stringify(data)+')',
        awaitPromise:true,returnByValue:true,timeout:28000
      });
      const reply=result.result?.value || {error:'预演台连接未就绪，请重开菜单。'};
      await writeFile(base+'.out',JSON.stringify(reply),{mode:0o600,flag:'wx'});
      await rename(base+'.out',base+'.reply');
      setTimeout(()=>rm(base+'.reply',{force:true}).catch(()=>{}),40000).unref();
    }finally{
      visiting.delete(name);
      if(claimed)await rm(base+'.busy',{force:true});
    }
  }
  const watcher=watch(root,{persistent:false},(_,name)=>void receive(name).catch(()=>{}));
  watcher.on('error',()=>watcher.close());
  return ()=>{stopped=true;watcher.close()};
}

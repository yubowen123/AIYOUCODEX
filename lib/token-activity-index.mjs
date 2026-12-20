// Read-only rollout indexing. No prompt, reply, path or credential is persisted.
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {appendFile,readFile,writeFile,rename,mkdir,readdir,stat} from 'node:fs/promises';
import * as zlib from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import {createAccountProfileStore} from './account-profiles.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex').slice(0,32);
const safeId=id=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id);
const routeKey=(thread,turn)=>digest(thread+'\n'+turn);
const dayOf=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
const folder=store=>path.join(store.paths.dataRoot,'Token Activity');
export async function recordTurn(thread,turn,account,store=createAccountProfileStore()){
  if(!thread || !turn || !(safeId(account)||account==='external'))return;
  const root=folder(store);
  await mkdir(root,{recursive:true,mode:0o700});
  await appendFile(path.join(root,'routes.log'),routeKey(thread,turn)+' '+account+'\n',{mode:0o600});
}
async function readRoutes(root){
  const routes=new Map();
  const text=await readFile(path.join(root,'routes.log'),'utf8').catch(()=> '');
  for(const line of text.split('\n')){
    const [key,id]=line.split(' ');
    if(safeId(key) && (safeId(id)||id==='external'))routes.set(key,id);
  }
  return routes;
}
const fields=['total_tokens','input_tokens','cached_input_tokens','output_tokens','reasoning_output_tokens'];
const count=n=>Number.isSafeInteger(n)&&n>=0;
const counters=v=>fields.map(k=>count(v[k])?v[k]:0);
function add(values,delta){
  for(let i=0;i<delta.length;i++)values[i]+=delta[i];
}
export function consume(s,entry){
  const p=entry?.payload;
  if(!p)return;
  if(entry.type==='session_meta'){
    s.owner=p.creator_user_id && p.creator_account_id?digest(p.creator_user_id+'\n'+p.creator_account_id):'unknown';
    s.fork=p.forked_from_id?Date.parse(p.timestamp || entry.timestamp):null;
    s.provider=p.model_provider;
    return;
  }
  if(entry.type==='turn_context'){
    s.external=String(p.model||'').startsWith('deepseek');
    if(p.turn_id)s.turn=routeKey(s.thread,p.turn_id);
    return;
  }
  if(entry.type!=='event_msg')return;
  if(p.type==='task_started'){
    s.turn=p.turn_id?routeKey(s.thread,p.turn_id):null;
    s.external=false;
    return;
  }
  if(p.type!=='token_count'||!p.info)return;
  const when=new Date(entry.timestamp);
  if(!Number.isFinite(+when))return;
  const full=p.info.total_token_usage,last=p.info.last_token_usage;
  const current=count(full?.total_tokens)?counters(full):null;
  const request=count(last?.total_tokens)?counters(last):null;
  const prev=s.prev;
  if(current)s.prev=current;
  if(s.fork && +when<s.fork)return;
  // Repeated quota snapshots carry the same cumulative counters. After a
  // reset or fork a new series can start with an inherited running total.
  if(current && prev && current[0]===prev[0])return;
  const delta=current && prev && current[0]>prev[0]
    ? current.map((n,i)=>Math.max(0,n-prev[i])) : request || current;
  if(!delta?.[0])return;
  const owner=s.external||s.provider && s.provider!=='openai'?'external':s.owner||'unknown';
  const key=dayOf(when)+' '+owner+' '+(s.turn||'-');
  add(s.rows[key]??=[0,0,0,0,0],delta);
}

// Skip long tool outputs and images without buffering whole JSON lines.
async function scan(file,item,start){
  if(file.zst && !zlib.createZstdDecompress)throw Error("zstd");
  const source=createReadStream(file.path,{start,end:file.size-1,highWaterMark:512*1024});
  const streams=[source];
  if(file.zst){
    streams.push(zlib.createZstdDecompress({chunkSize:256*1024}));
  }
  let tail=Buffer.alloc(0),long=false,offset=start;
  await pipeline(...streams,async chunks=>{
    for await(const buf of chunks){
      let pos=0;
      while(pos<buf.length){
        const end=buf.indexOf(10,pos),part=buf.subarray(pos,end<0?buf.length:end);
        if(!long && tail.length+part.length<=524288){
          const line=tail.length?Buffer.concat([tail,part]):part;
          if(end<0)tail=Buffer.from(line);
          else {
            const head=line.subarray(0,224);
            if(head.includes('"token_count"')||head.includes('"session_meta"')||head.includes('"task_started"')||head.includes('"turn_context"')){
              try{consume(item,JSON.parse(line));}catch{item.invalid=true;}
            }
          }
        }else long=true;
        if(end<0)break;
        pos=end+1;
        item.offset=offset+pos;
        long=false;tail=Buffer.alloc(0);
      }
      offset+=buf.length;
    }
  });
  if(tail.length && !long){
    try{consume(item,JSON.parse(tail));item.offset=offset;}catch{} // concurrent partial write
  }
}
async function discover(dir,files,level=0){
  if(level>4)return;
  const entries=await readdir(dir,{withFileTypes:true}).catch(error=>{
    if(error.code!=='ENOENT')throw error;
    return [];
  });
  for(const entry of entries){
    const location=path.join(dir,entry.name);
    if(entry.isDirectory()){await discover(location,files,level+1);continue;}
    const match=entry.name.match(/^rollout-.*?([a-f0-9]{8}-[a-f0-9-]{27})\.jsonl(\.zst)?$/i);
    if(!entry.isFile()||!match)continue;
    const info=await stat(location).catch(()=>null);
    if(!info?.size)continue;
    const thread=match[1],zst=!!match[2],old=files.get(thread);
    if(!old || (old.zst&&!zst) || (old.zst===zst && info.mtimeMs>old.time))
      files.set(thread,{thread,path:location,size:info.size,time:info.mtimeMs,ino:info.ino,zst});
  }
}
export function summarize(index,routes){
  const totals=new Map();
  for(const item of Object.values(index))for(const [key,delta] of Object.entries(item.rows)){
    const [day,owner,turn]=key.split(' ');
    const exact=routes.get(turn);
    const account=owner==='external'?'external':exact||owner;
    const k=day+' '+account;
    if(!totals.has(k))totals.set(k,[0,0,0,0,0,0]);
    const v=totals.get(k);
    add(v,delta);
    if(!exact && safeId(owner))v[5]+=delta[0];
  }
  return [...totals].map(([key,values])=>[...key.split(' '),...values]);
}
export async function buildActivity({store=createAccountProfileStore(),progress=()=>{}}={}){
  const root=folder(store),file=path.join(root,'days-v1.json'),files=new Map();
  await mkdir(root,{recursive:true,mode:0o700});
  const registry=await store.read();
  for(const profile of registry.profiles)for(const dir of ['sessions','archived_sessions'])
    await discover(path.join(profile.codexHome,dir),files);
  const tz=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const saved=await readFile(file,'utf8').then(JSON.parse).catch(()=>null);
  const index=saved?.tz===tz?saved.index:{};
  const routes=await readRoutes(root);
  let done=0,failed=0,last=0,checkpoint=Date.now();
  let removed=false;
  for(const key of Object.keys(index))if(!files.has(key)){delete index[key];removed=true;}
  const pending=[];
  for(const f of files.values()){
    const old=index[f.thread];
    if(old && old.size===f.size && old.time===f.time && old.ino===f.ino && old.zst===f.zst){
      done++;if(old.invalid)failed++;
    }else pending.push(f);
  }
  async function save(){
    const tmp=file+'.'+randomUUID();
    await writeFile(tmp,JSON.stringify({tz,index}),{mode:0o600});
    await rename(tmp,file);
  }
  const snapshot=()=>({rows:summarize(index,routes),done,total:files.size,failed,updated:Date.now()});
  progress(snapshot());
  pending.sort((a,b)=>b.time-a.time);
  for(const f of pending){
    const old=index[f.thread];
    const append=!f.zst && old && !old.zst && old.ino===f.ino && f.size>old.size && f.time>=old.time;
    const item=append?structuredClone(old):{thread:f.thread,rows:{},offset:0};
    try{
      await scan(f,item,item.offset);
      Object.assign(item,{size:f.size,time:f.time,ino:f.ino,zst:f.zst});
      index[f.thread]=item;
      if(item.invalid)failed++;
    }catch{failed++;}
    done++;
    if(Date.now()-last>2100){progress(snapshot());last=Date.now();}
    if(Date.now()-checkpoint>12000){await save();checkpoint=Date.now();}
  }
  if(pending.length||removed)await save();
  return snapshot();
}

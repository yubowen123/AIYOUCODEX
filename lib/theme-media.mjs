import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,readFile,writeFile,rename,stat,open,rm} from 'node:fs/promises';

const prefix='https://aiyou-theme.invalid/';
const types={png:'image/png',jpg:'image/jpeg',gif:'image/gif',webp:'image/webp',mp4:'video/mp4',webm:'video/webm'};
const directory=root=>path.join(root,'themes','.media-v1');
// A live upgrade must replace previously mounted data URLs, even for the same skin.
function catalogSource(source,files){
  if(!files.length)return source;
  return source.replace(/(__AIYOUCODEX_GENERATED_THEME_CATALOG_HASH__ (?:!==|=) ")([0-9a-f]{64})"/g,
    (_,key,hash)=>key+createHash('sha256').update(hash+'-media-v1').digest('hex')+'"');
}
const stamp=s=>s.size+'-'+s.mtimeMs+'-'+s.ino;
async function publish(file,bytes){
  const tmp=file+'.'+randomUUID();
  try{await writeFile(tmp,bytes,{mode:0o600});await rename(tmp,file);}
  finally{await rm(tmp,{force:true});}
}

// Preserve the portable catalog on disk. Only its compact executable portion
// is sent to Chromium. Buffer at most one embedded asset, never all themes.
export async function readCompactTheme(root){
  const file=path.join(root,'themes','active-theme.js'),dir=directory(root);
  const info=await stat(file);
  if(info.size<512*1024)return readFile(file,'utf8');
  const cache=path.join(dir,'catalog.json');
  const old=await readFile(cache,'utf8').then(JSON.parse).catch(()=>null);
  if(old?.stamp===stamp(info) && typeof old.source==='string' && Array.isArray(old.files) && old.files.every(f=>typeof f==='string' && /^[a-f0-9]{64}\.[a-z0-9]+$/.test(f)) &&
    (await Promise.all(old.files.map(f=>stat(path.join(dir,f)).catch(()=>null)))).every(s=>s?.isFile()))return catalogSource(old.source,old.files);
  await mkdir(dir,{recursive:true,mode:0o700});
  const files=new Set(),parts=[];
  let carry='',media=null,base=[];
  const start=/data:(image\/(?:png|jpeg|gif|webp)|video\/(?:mp4|webm));base64,/;
  for await(const chunk of createReadStream(file,{encoding:'utf8',highWaterMark:256*1024})){
    let text=carry+chunk;carry='';
    while(text){
      if(!media){
        const match=start.exec(text);
        if(!match){parts.push(text.slice(0,-32));carry=text.slice(-32);break;}
        parts.push(text.slice(0,match.index));media=match;
        text=text.slice(match.index+match[0].length);
      }
      const end=text.search(/[^a-zA-Z0-9+/=]/);
      if(end<0){base.push(text);break;}
      base.push(text.slice(0,end));
      const encoded=base.join('');
      if(encoded.length<16384)parts.push(media[0],encoded);
      else{
        const bytes=Buffer.from(encoded,'base64');
        const ext=Object.keys(types).find(k=>types[k]===media[1]);
        const name=createHash('sha256').update(bytes).digest('hex')+'.'+ext;
        if(!files.has(name))await publish(path.join(dir,name),bytes);
        files.add(name);parts.push(prefix,name);
      }
      media=null;base=[];text=text.slice(end);
    }
  }
  if(media)parts.push(media[0],...base);
  const source=parts.join('')+carry;
  if(stamp(await stat(file))!==stamp(info))throw Error('Theme changed during preparation');
  new Function(source);
  await publish(cache,JSON.stringify({stamp:stamp(info),source,files:[...files]}));
  return catalogSource(source,[...files]);
}

// Dedicated CDP session so editor proxies can install and release their own
// Fetch patterns. Never forward requests to the network or accept local paths.
export async function serveThemeMedia(client,root){
  let queue=Promise.resolve();
  client.on('Fetch.requestPaused',event=>{
    const {requestId,request}=event;
    queue=queue.then(async()=>{
      const name=request.url.slice(prefix.length);
      if(!request.url.startsWith(prefix)||!/^([a-f0-9]{64})\.(png|jpg|gif|webp|mp4|webm)$/.test(name)
        || !['HEAD','GET'].includes(request.method))throw Error('Invalid theme resource');
      const handle=await open(path.join(directory(root),name),'r');
      try{
        const size=(await handle.stat()).size;
        const range=/^bytes=(\d+)-(\d*)$/.exec(request.headers.Range||request.headers.range||'');
        const first=range?Number(range[1]):0;
        const last=range?Math.min(size-1,Number(range[2]||size-1),first+1024*1024-1):size-1;
        if(first>last||!Number.isSafeInteger(first))throw Error('Invalid range');
        const bytes=Buffer.alloc(request.method==='HEAD'?0:last-first+1);
        for(let offset=0;offset<bytes.length;){
          const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,first+offset);
          if(!bytesRead)throw Error('Short media read');
          offset+=bytesRead;
        }
        const headers={'Content-Type':types[name.split('.')[1]],'Content-Length':String(last-first+1),'Accept-Ranges':'bytes','Cache-Control':'private, max-age=86400','X-Content-Type-Options':'nosniff'};
        if(range)headers['Content-Range']='bytes '+first+'-'+last+'/'+size;
        await client.send('Fetch.fulfillRequest',{requestId,responseCode:range?206:200,
          responseHeaders:Object.entries(headers).map(([name,value])=>({name,value})),body:bytes.toString('base64')});
      }finally{await handle.close();}
    }).catch(()=>client.send('Fetch.failRequest',{requestId,errorReason:'Failed'}).catch(()=>{}));
    return queue;
  });
  await client.send('Fetch.enable',{patterns:[{urlPattern:prefix+'*',requestStage:'Request'}]});
}

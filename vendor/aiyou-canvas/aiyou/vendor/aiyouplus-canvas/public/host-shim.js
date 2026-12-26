import {downloadOwnedFile} from './download.js';
const query=new URLSearchParams(location.search);
export const identity=Object.freeze({panelId:query.get('panelId')||crypto.randomUUID(),sessionId:query.get('sessionId')||'',projectId:query.get('projectId')||'',...(query.get('writerToken')?{writerToken:query.get('writerToken')}:{})});
if(!identity.projectId)throw Error('画布缺少宿主 projectId');
export const route='/aiyoucodex-dsh/canvas';
const nativeFetch=window.fetch.bind(window),callbacks=new Map(),listeners=new Map();let callbackId=1,eventId=1;
function scopedStorage(storage){const prefix='dsh-canvas:'+encodeURIComponent(identity.projectId)+':';const keys=()=>Array.from({length:storage.length},(_,i)=>storage.key(i)).filter(k=>k?.startsWith(prefix)).map(k=>k.slice(prefix.length));const api={getItem:k=>storage.getItem(prefix+k),setItem:(k,v)=>storage.setItem(prefix+k,String(v)),removeItem:k=>storage.removeItem(prefix+k),clear:()=>keys().forEach(k=>storage.removeItem(prefix+k)),key:i=>keys()[i]??null};const nativeMethods={...api};return new Proxy(api,{getPrototypeOf:()=>nativeMethods,get:(t,k)=>k==='length'?keys().length:k in t?t[k]:typeof k==='string'?api.getItem(k):undefined,set:(t,k,v)=>k in t?(Reflect.set(t,k,v),true):(api.setItem(k,v),true),ownKeys:keys,getOwnPropertyDescriptor:()=>({enumerable:true,configurable:true})});}
for(const key of ['localStorage','sessionStorage'])Object.defineProperty(window,key,{value:scopedStorage(window[key]),configurable:true});
const idb=window.indexedDB,prefix='dsh-canvas:'+encodeURIComponent(identity.projectId)+':';Object.defineProperty(window,'indexedDB',{value:new Proxy(idb,{get:(target,key)=>key==='open'?(name,...args)=>target.open(prefix+name,...args):key==='deleteDatabase'?name=>target.deleteDatabase(prefix+name):key==='databases'?async()=>((await target.databases()).filter(d=>d.name?.startsWith(prefix)).map(d=>({...d,name:d.name.slice(prefix.length)}))):typeof target[key]==='function'?target[key].bind(target):target[key]}),configurable:true});
export async function rpc(command,args={}){const response=await nativeFetch(route+'/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args,...identity})});const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error?.message||data.error||'宿主调用失败 '+command);return decode(data.value);}
function decode(value){if(value?.__bytesBase64){const raw=atob(value.__bytesBase64);return Uint8Array.from(raw,c=>c.charCodeAt(0));}if(value?.type==='Buffer'&&Array.isArray(value.data))return Uint8Array.from(value.data);return value;}
// Keep the media suffix and /thumbnails/ visible to the canvas' local
// preview classifier. Encode query delimiters and spaces inside the file path.
export function fileUrl(path){
 const url=new URL(route+'/file',location.origin);
 for(const [key,value]of Object.entries(identity))url.searchParams.set(key,value);
 return url.href+'&path='+encodeURIComponent(String(path)).replace(/%2F/gi,'/');
}
export function emit(event,payload){for(const entry of [...listeners.values()])if(entry.event===event)callbacks.get(entry.handler)?.({event,id:entry.id,payload});window.dispatchEvent(new CustomEvent(event,{detail:payload}));}
const pendingExports=new Map();let downloadsPanel;
function extensionsOf(options={}){const items=(options.filters||[]).flatMap(f=>f.extensions||[]);for(const item of items)if(typeof item!=='string'||! /^(?:[A-Za-z0-9][A-Za-z0-9+-]*|\*)$/.test(item))throw Error('不支持此文件筛选格式');return items.includes('*')?[]:[...new Set(items.map(x=>x.toLowerCase()))];}
export async function uploadBrowserFile(file){const begun=await rpc('canvas_upload_begin',{name:file.name||'file.bin',size:file.size});try{for(let offset=0;offset<file.size;offset+=begun.chunkBytes){const bytes=new Uint8Array(await file.slice(offset,offset+begun.chunkBytes).arrayBuffer());let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));const next=await rpc('canvas_upload_chunk',{uploadId:begun.uploadId,offset,dataBase64:btoa(binary)});if(next.offset!==offset+bytes.length)throw Error('本地文件上传进度不一致');}return await rpc('canvas_upload_complete',{uploadId:begun.uploadId});}catch(error){await rpc('canvas_upload_cancel',{uploadId:begun.uploadId}).catch(()=>{});throw error;}}
async function chooseFiles(options={}){if(options.directory)throw Error('浏览器嵌入画布不能选择本机目录；请选择文件或使用统一素材库');const extensions=extensionsOf(options),input=document.createElement('input');input.type='file';input.multiple=!!options.multiple;input.accept=extensions.map(x=>'.'+x).join(',');input.dataset.dshFilePicker='true';input.style.display='none';document.body.append(input);return new Promise((resolve,reject)=>{let done=false;const finish=(fn,value)=>{if(done)return;done=true;input.remove();fn(value);};input.addEventListener('cancel',()=>finish(resolve,null),{once:true});input.addEventListener('change',async()=>{try{const files=[...input.files];if(!files.length)return finish(resolve,null);for(const file of files)if(extensions.length&&!extensions.some(ext=>file.name.toLowerCase().endsWith('.'+ext)))throw Error('所选文件类型不符合筛选要求');const paths=[];for(const file of files)paths.push((await uploadBrowserFile(file)).path);finish(resolve,options.multiple?paths:paths[0]);}catch(error){finish(reject,error);}},{once:true});input.click();});}
async function exportName(options={}){const suggested=String(options.defaultPath||options.suggestedName||'导出文件').split(/[\\/]/).pop(),extensions=extensionsOf(options);const dialog=document.createElement('dialog');dialog.dataset.dshSaveDialog='true';dialog.style.cssText='background:#202226;color:#f5f5f5;border:1px solid #65686d;border-radius:12px;padding:24px;min-width:300px;max-width:80vw;z-index:2147483647';dialog.innerHTML='<form method="dialog"><h3>保存到本项目并下载</h3><label>文件名 <input data-dsh-export-name required maxlength="240"></label><p data-dsh-export-error role="alert"></p><p>导出完成后可在“导出文件”中下载。</p><button value="cancel" type="button" data-cancel>取消</button> <button value="save" type="submit">保存</button></form>';dialog.querySelector('input').value=suggested;document.body.append(dialog);return new Promise((resolve,reject)=>{let settled=false;const finish=value=>{if(settled)return;settled=true;dialog.close();dialog.remove();resolve(value);};dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});dialog.querySelector('[data-cancel]').onclick=()=>finish(null);dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();const name=dialog.querySelector('input').value.trim();if(!name||/[\\/\x00-\x1f]/.test(name)||['.','..'].includes(name)){dialog.querySelector('[role=alert]').textContent='请填写有效文件名';return;}if(extensions.length&&!extensions.some(ext=>name.toLowerCase().endsWith('.'+ext))){dialog.querySelector('[role=alert]').textContent='文件名需要以 '+extensions.map(x=>'.'+x).join(' 或 ')+' 结尾';return;}try{const target=await rpc('canvas_export_begin',{name});pendingExports.set(target.path,target);finish(target);}catch(error){dialog.querySelector('[role=alert]').textContent=error.message;}};dialog.showModal();dialog.querySelector('input').focus();});}
function appendDownload(value,auto=false){
 mountDownloads();
 const row=document.createElement('p'),link=document.createElement('a'),status=document.createElement('span'),name=String(value.name||value.path.split('/').pop());
 link.href='#';link.download=name;link.textContent=name+' · '+value.bytes+' 字节';link.style.color='var(--dsh-readable-accent-text,#b9f1db)';
 status.setAttribute('role','status');status.style.cssText='display:block;white-space:pre-wrap;font-size:12px';
 let downloading=false;
 async function download(){
  if(downloading)return;downloading=true;link.setAttribute('aria-busy','true');status.textContent='正在读取完整导出文件…';
  try{
   const result=await downloadOwnedFile(fileUrl(value.path),{fetchImpl:nativeFetch,origin:location.origin,expectedBytes:value.bytes,onProgress:progress=>{status.textContent='读取导出文件：'+progress.bytes+' / '+progress.total+' 字节';}});
   const url=URL.createObjectURL(result.blob),anchor=document.createElement('a');anchor.href=url;anchor.download=name;anchor.hidden=true;document.body.append(anchor);
   try{anchor.click();status.textContent='已准备完整文件 · '+result.bytes+' 字节';}finally{anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }catch(error){status.textContent='下载未完成：'+error.message;}
  finally{downloading=false;link.removeAttribute('aria-busy');}
 }
 link.addEventListener('click',event=>{event.preventDefault();void download();});
 row.append(link,status);downloadsPanel.querySelector('[data-dsh-export-list]').prepend(row);downloadsPanel.hidden=false;
 if(auto)void download();
}
function mountDownloads(){if(downloadsPanel)return;const button=document.createElement('button');button.type='button';button.textContent='导出文件';button.dataset.dshExports='true';button.style.cssText='position:fixed;right:16px;bottom:16px;z-index:2147483600;background:#252a2c;color:#f3f4f4;border:1px solid #626c69;border-radius:8px;padding:8px 12px';downloadsPanel=document.createElement('section');downloadsPanel.hidden=true;downloadsPanel.dataset.dshExportPanel='true';downloadsPanel.style.cssText='position:fixed;right:16px;bottom:60px;z-index:2147483600;max-width:460px;max-height:50vh;overflow:auto;padding:16px;background:#202629;color:#fff;border:1px solid #626c69;border-radius:8px';downloadsPanel.innerHTML='<strong>本项目导出文件</strong><div data-dsh-export-list></div>';button.onclick=async()=>{if(!downloadsPanel.hidden){downloadsPanel.hidden=true;return;}try{const files=await rpc('canvas_list_exports');downloadsPanel.querySelector('[data-dsh-export-list]').textContent=files.length?'':'还没有导出文件';for(const file of files)appendDownload(file);downloadsPanel.hidden=false;}catch(error){downloadsPanel.querySelector('[data-dsh-export-list]').textContent=error.message;downloadsPanel.hidden=false;}};document.body.append(button,downloadsPanel);}
async function notifyWrittenFile(command,args){args=args?.args&&Object.keys(args).length===1?args.args:args;const path=args.path||args.filePath||args.outputPath||decodeURIComponent(args.__headers?.['x-file-path']||args.__headers?.path||'');if(!pendingExports.has(path)||! /write|export|copy/.test(command))return;try{const value=await rpc('canvas_export_stat',{exportId:pendingExports.get(path).exportId});appendDownload(value);}catch{/* A multi-part writer may not have finished its target yet. The export list reads only actual files. */}}
// Browser-equivalent save handles keep the original ZIP/JSON exporter, then download only real completed bytes.
window.showSaveFilePicker=async options=>{const filters=(options?.types||[]).map(type=>({extensions:Object.values(type.accept||{}).flat().map(ext=>ext.replace(/^\./,''))}));const target=await exportName({...options,filters});if(!target)throw new DOMException('用户取消保存','AbortError');return{name:target.name,kind:'file',async createWritable(){let chunks=[],closed=false;return{async write(value){if(closed)throw Error('文件已关闭');if(value&&typeof value==='object'&&value.type==='write'){if(value.position!==undefined)throw Error('浏览器导出不支持随机定位写入');value=value.data;}if(!(typeof value==='string'||value instanceof Blob||value instanceof ArrayBuffer||ArrayBuffer.isView(value)))throw Error('不支持的导出数据类型');chunks.push(value);},async close(){if(closed)throw Error('文件已关闭');closed=true;const file=new File(chunks,target.name);chunks=[];const uploaded=await uploadBrowserFile(file);const completed=await rpc('canvas_export_commit',{exportId:target.exportId,uploadId:uploaded.uploadId});await rpc('canvas_upload_cancel',{uploadId:uploaded.uploadId});appendDownload(completed,true);},async abort(){closed=true;chunks=[];}};}};};
async function downloadLocalMedia(args){
 const source=typeof args.url==='string'?args.url:'',url=new URL(source,location.href),maxBytes=512*1024*1024;
 const localBlob=url.protocol==='blob:'&&url.origin===location.origin;
 const mediaData=url.protocol==='data:'&&/^data:(?:image\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+|application\/octet-stream)(?:;[^,]*)?,/i.test(source);
 const ownedFile=url.origin===location.origin&&url.pathname===route+'/file'&&!url.username&&!url.password;
 if(!localBlob&&!mediaData&&!ownedFile)throw Error('只允许读取当前画布的本地媒体或DSH原件，不支持远程下载');
 const response=await nativeFetch(url.href,{redirect:'error'});
 if(!response.ok)throw Error('本地媒体读取失败：HTTP '+response.status);
 const declared=response.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>maxBytes)){await response.body?.cancel().catch(()=>{});throw Error('本地媒体超过512MiB读取上限');}
 const chunks=[];let size=0;
 if(response.body){const reader=response.body.getReader();try{while(true){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>maxBytes){await reader.cancel().catch(()=>{});throw Error('本地媒体超过512MiB读取上限');}chunks.push(item.value);}}finally{reader.releaseLock();}}
 else{const bytes=new Uint8Array(await response.arrayBuffer());size=bytes.byteLength;if(size>maxBytes)throw Error('本地媒体超过512MiB读取上限');chunks.push(bytes);}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}return bytes;
}
async function invoke(command,args={},options={}){
 if(command==='download_file_bypass_cors')return downloadLocalMedia(args);
 if(command==='plugin:dialog|open')return chooseFiles(args.options||{});
 if(command==='plugin:dialog|save')return (await exportName(args.options||{}))?.path||null;
 if(command==='plugin:event|listen'){const id=eventId++;listeners.set(id,{id,event:args.event,handler:args.handler});return id;}
 if(command==='plugin:event|unlisten'){listeners.delete(args.eventId??args.event_id);return null;}
 if(command==='plugin:event|emit'||command==='plugin:event|emit_to'){emit(args.event,args.payload);return null;}
 if(command==='plugin:window|is_focused')return document.hasFocus();
 if(command==='plugin:window|is_maximized')return false;
 if(command==='plugin:window|set_theme'){if(!['dark','light',null].includes(args.theme))throw Error('Unsupported iframe theme');document.documentElement.style.colorScheme=args.theme||'normal';return null;}
 if(command==='plugin:window|inner_size')return{width:innerWidth,height:innerHeight};
 if(command==='plugin:window|scale_factor')return devicePixelRatio;
 if(command==='plugin:app|version')return 'DSH embedded canvas 1.3.1';
 // An array of byte numbers can exceed the RPC body limit even for a 20 MiB
 // video. Stage in bounded chunks and commit only the completed cache file.
 const raw=args instanceof ArrayBuffer||ArrayBuffer.isView(args);
 if(raw && command==='plugin:fs|write_file' && args.byteLength>=1024*1024 && options.headers?.path && !options.headers?.options){
  const target=decodeURIComponent(options.headers.path);
  const upload=await uploadBrowserFile(new File([args],'media.bin'));
  try{
   await rpc('plugin:fs|rename',{fromPath:upload.path,toPath:target});
   await notifyWrittenFile(command,{path:target});
   return null;
  }finally{await rpc('canvas_upload_cancel',{uploadId:upload.uploadId}).catch(()=>{});}
 }
 if(raw)args={__raw:Array.from(new Uint8Array(args.buffer||args,args.byteOffset||0,args.byteLength)),__headers:options.headers||{}};
 const value=await rpc(command,args);await notifyWrittenFile(command,args);return /^plugin:fs\|read_(file|text_file)$|^read_file_bytes$/.test(command)&&Array.isArray(value)?Uint8Array.from(value):value;
}
window.__TAURI_INTERNALS__={invoke,transformCallback(fn,once=false){const id=callbackId++;callbacks.set(id,value=>{if(once)callbacks.delete(id);return fn(value);});return id;},unregisterCallback:id=>callbacks.delete(id),runCallback:(id,value)=>callbacks.get(id)?.(value),convertFileSrc:fileUrl,metadata:{currentWindow:{label:identity.panelId},currentWebview:{label:identity.panelId,windowLabel:identity.panelId}}};
window.__TAURI_EVENT_PLUGIN_INTERNALS__={unregisterListener:(_event,id)=>listeners.delete(id)};
window.__LINGO_ELECTRON_NATIVE_SHELL__=true;
window.__AIYOUPLUS_LOCAL_CONFIG__={bridgePort:0,receiverPort:0,staticPort:Number(location.port),bridgeBaseUrl:location.origin+route,receiverBaseUrl:location.origin+route,staticBaseUrl:location.origin+route+'/ui'};
window.__LINGO_CODEX_CHAT__={run:(_requestId,request,onEvent)=>rpc('dsh_canvas_chat',{request}).then(value=>{onEvent?.({type:'completed',...value});return value;}),cancel:requestId=>rpc('aiyouplus_model_stop',{requestId})};
// No old renderer-owned supplier routes. All generation must cross host RPC.
window.fetch=async(input,options)=>{const url=new URL(typeof input==='string'?input:input.url,location.href);if(url.pathname.startsWith('/api/platform-proxy/'))throw Error('旧独立平台接口已停用；画布模型与资产请使用 Codex 宿主接口');if(url.protocol==='asset:'&&url.hostname==='localhost')return nativeFetch(fileUrl(decodeURIComponent(url.pathname)),options);if(url.origin!==location.origin&&['http:','https:'].includes(url.protocol))throw Error('嵌入画布只通过宿主接口访问模型与资产');if(url.pathname===route+'/agent/state'&&options?.method==='POST'){const current=window.__DSH_CANVAS__?.snapshot();if(!current)throw Error('宿主画布状态尚未就绪');return nativeFetch(route+'/panel',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...identity,revision:Number(current.stateVersion),snapshot:current,documentRef:current.projectId?'project:'+current.projectId:null})});}return nativeFetch(input,options);};
export async function bootstrap(){const value=await rpc('canvas_bootstrap');localStorage.setItem('qiaodoumayi_cache_directory_config',JSON.stringify({enabled:true,directoryPath:value.cacheDirectory}));document.body.dataset.dshEmbedded='true';mountDownloads();return value;}
export function disposeShim(){listeners.clear();callbacks.clear();pendingExports.clear();downloadsPanel?.remove();document.querySelector('[data-dsh-exports]')?.remove();}

import {createServer} from 'node:http';
import {createReadStream,realpathSync} from 'node:fs';
import {readFile,writeFile,mkdir,rename,rm,stat,realpath} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {createProjectStore,CanvasError} from '../aiyou/lib/canvas/project-store.mjs';
import {createCommandService} from '../aiyou/lib/canvas/command-service.mjs';
import {createAssetGateway} from '../aiyou/lib/canvas/asset-gateway.mjs';
import {createCanvasBackend} from '../aiyou/lib/canvas/runtime-host.mjs';
import {createModelServices} from '../aiyou/lib/model-services/registry.mjs';
import {createModelService} from '../aiyou/lib/canvas/model-service.mjs';

export const CANVAS_BASE_PATH='/aiyoucodex-dsh/canvas';
export const CANVAS_CONNECTION_PATH=path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'canvas','controller.json');
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const frontendRoot=path.join(root,'aiyou','vendor','aiyouplus-canvas','public');
const modelSettingsRoot=path.join(root,'aiyou','vendor','canvas-model-settings');
const workspaceRoot=path.join(root,'workspace');
const ACTIONS=new Set(['snapshot','flush_save','import_asset','create_node','update_node','delete_node','connect_nodes','connect_multi_refs','select_node','execute_node','run_generation','undo','redo','write_text','batch_actions','create_image_series','gen_image','cleanup_orphan_nodes']);
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2','.wasm':'application/wasm','.mp4':'video/mp4','.mov':'video/quicktime','.mp3':'audio/mpeg','.wav':'audio/wav','.txt':'text/plain; charset=utf-8','.md':'text/markdown; charset=utf-8'};
const fail=(code,message,status=409)=>new CanvasError(code,message,status);
const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_.-]{1,200}$/.test(value);
const inside=(base,file)=>{const rel=path.relative(base,file);return rel===''||!rel.startsWith('..')&&!path.isAbsolute(rel);};
function canonicalRoot(value) {
  const target = path.resolve(value);
  // Match fs.promises.realpath in the backend, including Windows short names
  // and on-disk casing. Only resolve the trusted state root, never a project link.
  let ancestor = target;
  while (true) {
    try {
      return path.join(realpathSync.native(ancestor), path.relative(ancestor, target));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw error;
      ancestor = parent;
    }
  }
}
function sameSecret(a,b){const left=Buffer.from(a||''),right=Buffer.from(b||'');return left.length===right.length&&timingSafeEqual(left,right);}
function json(res,status,value){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(value));}
async function body(req,limit=16*1024*1024){let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>limit)throw fail('REQUEST_TOO_LARGE','画布请求过大',413);chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{throw fail('INVALID_JSON','JSON 格式无效',400);}}
function requirePost(req){if(req.method!=='POST')throw fail('METHOD_NOT_ALLOWED','此操作需要 POST',405);}
async function streamFile(req,res,file){
  const info=await stat(file);if(!info.isFile())throw fail('NOT_FOUND','文件不存在',404);
  const headers={'content-type':MIME[path.extname(file)]||'application/octet-stream','cache-control':'no-store','accept-ranges':'bytes','x-content-type-options':'nosniff'};
  let start=0,end=info.size-1,status=200;
  if(req.headers.range){const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);if(!match||!match[1]&&!match[2]){res.writeHead(416,{'content-range':'bytes */'+info.size});res.end();return;}
    if(!match[1])start=Math.max(0,info.size-Number(match[2]));else{start=Number(match[1]);if(match[2])end=Math.min(Number(match[2]),end);}
    if(start>end||start>=info.size||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)){res.writeHead(416,{'content-range':'bytes */'+info.size});res.end();return;}
    status=206;headers['content-range']=`bytes ${start}-${end}/${info.size}`;
  }
  headers['content-length']=Math.max(0,end-start+1);res.writeHead(status,headers);if(req.method==='HEAD'||!info.size){res.end();return;}
  await new Promise((resolve,reject)=>{const input=createReadStream(file,{start,end});input.once('error',reject);res.once('finish',resolve);res.once('close',()=>{input.destroy();resolve();});input.pipe(res);});
}

/** Codex owns identity, original assets and UI; the recovered renderer remains
 * the only graph writer. This host has no Electron or Cordis dependency. */
export function createCanvasController({stateRoot=path.join(os.homedir(),'.codex','canvas'),assetConnection,assets:givenAssets,llm,mediaTools={},credentials,onEvent,
  connectionPath=CANVAS_CONNECTION_PATH,host='127.0.0.1',port=0,allowedOrigins=[],commandTimeoutMs=45000,modelServices=createModelServices()}={}){
  stateRoot=canonicalRoot(stateRoot);
  const projects=createProjectStore({rootDir:stateRoot});
  const assets=givenAssets||createAssetGateway({connect:async()=>{const value=typeof assetConnection==='function'?await assetConnection():assetConnection;if(!value)throw fail('ASSET_SERVICE_UNAVAILABLE','AIYOUcodex 素材服务尚未连接',503);return value;}});
  const listeners=new Set(onEvent?[onEvent]:[]),backends=new Map(),openRequests=[];
  let server,origin,token,serial=0,disposed=false,startPromise;
  const emit=event=>{const value={...event,at:Date.now()};for(const fn of listeners)try{fn(value);}catch{}};
  const requestOpen=async c=>{openRequests.push({id:++serial,...c});if(openRequests.length>100)openRequests.shift();emit({type:'open',threadId:c.sessionId,sessionId:c.sessionId,projectId:c.projectId,documentId:c.documentId,showProjects:c.showProjects===true,takeControl:c.takeControl===true});};
  const coordinator=createCommandService({projects,requestOpen,timeoutMs:commandTimeoutMs,journalDir:path.join(stateRoot,'receipts'),verifyReceipt:async(value,c)=>{
    const p=await projects.get(c.projectId),receipt=value.saveReceipt,match=/^project:([A-Za-z0-9_-]+)$/.exec(String(value.documentRef||''));
    if(!p||!match||receipt?.projectId!==p.id||receipt.documentRef!==value.documentRef||value.snapshot?.projectId!==match[1]||typeof receipt.path!=='string')throw fail('INVALID_RECEIPT','保存回执与当前项目文档不一致');
    const expected=path.join(p.rootDir,'MediaCache','project management',match[1],'payload.json'),file=await realpath(receipt.path);
    if(file!==await realpath(expected)||path.resolve(receipt.path)!==path.resolve(expected))throw fail('INVALID_RECEIPT','保存位置不属于当前画布文档');
    const bytes=await readFile(file);if(!bytes.length||bytes.length!==receipt.bytes||createHash('sha256').update(bytes).digest('hex')!==receipt.sha256)throw fail('INVALID_RECEIPT','保存内容校验失败');
    let patch=null;try{patch=await readFile(path.join(path.dirname(expected),'autosave-patch.json'));}catch(error){if(error.code!=='ENOENT')throw error;}
    if((patch?createHash('sha256').update(patch).digest('hex'):null)!==receipt.patchSha256)throw fail('INVALID_RECEIPT','增量保存内容校验失败');
    await projects.recordDocument(p.id,{documentRef:value.documentRef,revision:value.revision});
  }});
  const nativeEmit=(event,payload,c={})=>{if(c.projectId)coordinator.emit(c,event,payload);};
  const unavailableLlm=Object.assign(async()=>{throw fail('HOST_MODEL_UNAVAILABLE','当前 Codex 模型连接尚未就绪',503);},{capabilities:async()=>({available:false,provider:'host',name:'Codex 当前模型',inputModalities:['text']})});
  const hostLlm=llm||unavailableLlm;
  const modelTools={...mediaTools,invoke:async(command,args,c)=>{const p=await projects.get(c.projectId);if(!p)throw fail('PROJECT_NOT_FOUND','画布项目不存在',404);const b=await backend(p);return b.media?b.media(command,args,c):b.invoke(command,args,c);},async probe(file,c){return this.invoke('aiyouplus_media_probe',{inputPath:file},c);}};
  const models=createModelService({stateDir:path.join(stateRoot,'models'),assets,llm:hostLlm,mediaTools:modelTools,credentials,emit:nativeEmit,modelServices});
  async function backend(project){
    if(!backends.has(project.id))backends.set(project.id,createCanvasBackend({rootDir:project.rootDir,assets,models,emit:(event,payload)=>nativeEmit(event,payload,{projectId:project.id}),mediaTools,
      host:{toolSend:async(args,c)=>{
        const selected=await projects.forSession(c.sessionId);if(selected.id!==c.projectId)throw fail('PROJECT_MISMATCH','创作工具与当前已选画布项目不一致');
        const ids=Array.isArray(args.assets)?args.assets:[];if(ids.length>100||ids.some(id=>typeof id!=='string'||!id)||args.text!==undefined&&typeof args.text!=='string')throw fail('INVALID_CONTENT','发送素材参数无效');
        if(!ids.length&&!args.text)throw fail('EMPTY_CONTENT','没有可发送到画布的内容');
        let state=await coordinator.execute(c,{requestId:randomUUID(),action:'snapshot'},{signal:c.signal});const receipts=[];
        for(const assetId of ids){const asset=await assets.get(assetId);if(!asset||asset.id!==assetId)throw fail('ASSET_NOT_FOUND','发送素材必须使用稳定原件 assetId',404);state=await coordinator.execute(c,{requestId:randomUUID(),expectedRevision:state.revision,action:'import_asset',payload:{assetId}},{signal:c.signal});receipts.push(state);}
        if(args.text){state=await coordinator.execute(c,{requestId:randomUUID(),expectedRevision:state.revision,action:'write_text',payload:{nodeName:'创作工具文本',content:args.text}},{signal:c.signal});receipts.push(state);}
        return{status:'completed',projectId:c.projectId,revision:state.revision,documentRef:state.documentRef,receipts};
      },production:async(args,c)=>{const state=await coordinator.execute(c,{requestId:randomUUID(),action:'snapshot'},{signal:c.signal});const result=await coordinator.execute(c,{requestId:args.requestId||randomUUID(),expectedRevision:state.revision,action:'production',payload:{method:args.method,args:args.args||[]}},{signal:c.signal});return result.actionResult?.result;}}}));
    return backends.get(project.id);
  }
  function session(input){const id=input.threadId||input.sessionId;if(!validId(id))throw fail('THREAD_REQUIRED','请指定当前 Codex 对话 threadId',400);if(input.threadId&&input.sessionId&&input.threadId!==input.sessionId)throw fail('THREAD_MISMATCH','画布请求与当前对话不一致');return id;}
  async function context(input){const sessionId=session(input),p=await projects.forSession(sessionId);if(input.projectId&&input.projectId!==p.id)throw fail('PROJECT_MISMATCH','当前对话绑定了其他画布项目');const panelId=input.panelId||'';if(panelId&&!/^[A-Za-z0-9_-]{8,100}$/.test(panelId))throw fail('INVALID_PANEL','画布面板标识无效',400);return{sessionId,projectId:p.id,project:p,panelId,...(typeof input.writerToken==='string'?{writerToken:input.writerToken}:{})};}
  async function publicProject(p){return{projectId:p.id,title:p.title,cwd:p.cwd,createdAt:p.createdAt,updatedAt:p.updatedAt,lastOpenedAt:p.lastOpenedAt,documentRef:p.documentRef,revision:p.revision,documents:await projects.documents(p.id)};}
  const transitions=new Map();
  function transition(id,operation){const before=transitions.get(id)||Promise.resolve(),next=before.catch(()=>{}).then(operation);transitions.set(id,next);next.finally(()=>{if(transitions.get(id)===next)transitions.delete(id);}).catch(()=>{});return next;}
  async function openProject(input){const id=session(input);return transition(id,async()=>{
    const target=await projects.get(input.projectId);if(!target)throw fail('PROJECT_NOT_FOUND','画布项目不存在',404);
    if(input.documentId&&!(await projects.documents(target.id)).some(d=>d.documentId===input.documentId))throw fail('DOCUMENT_NOT_FOUND','原画布文档不存在',404);
    const shared=coordinator.describeProject(target.id);if(input.documentId&&shared.documentRef&&shared.documentRef!=='project:'+input.documentId&&shared.panels.some(p=>p.sessionId!==id))throw fail('SHARED_DOCUMENT_OPEN','该项目正在协同打开其他原文档，请先打开当前共享文档或关闭其余面板');
    const previous=await projects.selected(id);if(previous&&(previous.id!==target.id||input.documentId&&previous.documentRef!=='project:'+input.documentId))await coordinator.release({sessionId:id,projectId:previous.id});
    const p=await projects.select({sessionId:id,projectId:target.id,documentId:input.documentId});return{...await publicProject(p),sessionId:id,threadId:id,documentId:input.documentId||p.documentRef?.replace(/^project:/,'')||''};
  });}
  async function status(input={}){const selected=input.threadId||input.sessionId?await projects.selected(session(input),{explicitOnly:true}):null;return{available:true,modelsReady:true,hostModel:await hostLlm.capabilities?.(selected?{sessionId:input.threadId||input.sessionId,projectId:selected.id}:{}),assetLibrary:'AIYOUcodex',projects:(await projects.list()).length,storage:'local',standaloneApplication:false,selectedProjectId:selected?.id||null,...(selected?{project:await publicProject(selected)}:{})};}
  async function apply(input,c){if(!ACTIONS.has(input.action))throw fail('UNSUPPORTED_ACTION','画布操作不受支持',400);if(input.action!=='snapshot'&&(!Number.isSafeInteger(input.expectedRevision)||typeof input.requestId!=='string'||!input.requestId))throw fail('INVALID_COMMAND','写操作需要 expectedRevision 和唯一 requestId',400);return coordinator.execute(c,input);}
  async function request(input={}){
    if(disposed)throw fail('DISPOSED','画布控制器已关闭',503);const action=input.action;
    if(action==='status')return status(input);
    if(action==='view'||action==='settings-view'){const id=session(input);if(!origin)await start();return{state:'ready',threadId:id,editorUrl:origin+CANVAS_BASE_PATH+(action==='settings-view'?'/model-settings/?':'/workspace/?')+new URLSearchParams({sessionId:id})};}
    if(action==='projects'){const id=session(input);if(input.operation==='create')return publicProject(await projects.create({title:input.title,cwd:input.cwd||''}));if(input.operation==='rename')return publicProject(await projects.rename(input.projectId,input.title));if(input.operation&&input.operation!=='list')throw fail('INVALID_OPERATION','不支持此项目操作',400);const selected=await projects.selected(id,{explicitOnly:true});return{projects:await Promise.all((await projects.list()).map(publicProject)),selectedProjectId:selected?.id||null};}
    if(action==='open'){const id=session(input);if(!input.projectId){await requestOpen({sessionId:id,showProjects:true});return{status:'project_list_requested',...(await request({...input,action:'projects',operation:'list'}))};}const selected=await openProject(input);await requestOpen(selected);return{status:'open_requested',...selected};}
    if(action==='models'&&['config','catalog',undefined].includes(input.operation)){const c={sessionId:session(input),projectId:null};if(input.operation==='config')return models.invoke('aiyouplus_model_config',{},c);if(input.provider)return models.invoke('aiyouplus_model_catalog',{provider:input.provider},c);const config=await models.invoke('aiyouplus_model_config',{},c);return{modelCatalog:Object.values(config.profiles).flatMap(p=>(p.modelCatalog||[]).map(m=>({...m,provider:p.provider,enabled:p.enabled!==false,available:p.provider!=='host'||p.available}))),hostModel:config.hostModel,liveDiscovery:false};}
    const c=await context(input);
    if(action==='capabilities')return{contract:JSON.parse(await readFile(path.join(frontendRoot,'actions.json'),'utf8')),canvas:await coordinator.snapshot(c),llm:await hostLlm.capabilities?.(c),assetLibrary:'AIYOUcodex unified originals'};
    if(action==='snapshot'){const current=await coordinator.snapshot(c);return current.status==='ready'?coordinator.execute(c,{requestId:randomUUID(),action:'snapshot'}):current;}
    if(action==='apply')return apply({...input,action:input.canvasAction||input.operation||input.command?.action||input.payload?.action, ...(input.command||{})},c);
    if(action==='assets')return assets.list({projectId:c.projectId,kind:input.kind,query:input.query});
    if(action==='models'){
      if(input.operation==='capabilities')return hostLlm.capabilities?.(c);
      if(input.operation==='config')return models.invoke('aiyouplus_model_config',{},c);
      if(input.operation==='jobs')return models.invoke('aiyouplus_model_jobs',{},c);
      if(input.operation==='catalog'||!input.operation){if(input.provider)return models.invoke('aiyouplus_model_catalog',{provider:input.provider},c);const config=await models.invoke('aiyouplus_model_config',{},c);return{modelCatalog:Object.values(config.profiles).flatMap(p=>(p.modelCatalog||[]).map(m=>({...m,provider:p.provider,enabled:p.enabled!==false,available:p.provider!=='host'||p.available}))),hostModel:config.hostModel,liveDiscovery:false};}
      throw fail('INVALID_OPERATION','不支持此模型操作',400);
    }
    throw fail('UNSUPPORTED_ACTION','不支持的画布操作',400);
  }
  async function rpc(input){
    if(typeof input.command!=='string')throw fail('INVALID_COMMAND','缺少命令',400);
    // Provider configuration belongs to the module, not a canvas document.
    // Keep media generation and project writes on the full project context.
    if(['aiyouplus_model_config','aiyouplus_model_configure','aiyouplus_model_autoconfigure','aiyouplus_model_delete','aiyouplus_model_catalog','aiyouplus_model_discover'].includes(input.command))return models.invoke(input.command,input.args||{},{sessionId:session(input),projectId:null});
    const c=await context(input);
    if(input.command.startsWith('dsh_codex_')){
      if(input.command==='dsh_codex_status')return{connected:Boolean((await hostLlm.capabilities?.(c))?.available),source:'Codex host',managedByHost:true};
      throw fail('HOST_MANAGED','模型连接由 Codex 管理，请使用当前宿主模型',400);
    }
    if(input.writerToken||coordinator.hasPanel(c))return coordinator.withWriterRpc(c,async()=>(await backend(c.project)).invoke(input.command,input.args||{},c));
    return(await backend(c.project)).invoke(input.command,input.args||{},c);
  }
  const routes=new Map();const route=(name,handler)=>routes.set(CANVAS_BASE_PATH+name,handler);
  route('/status',(_req,_res,url)=>status(Object.fromEntries(url.searchParams)));
  route('/projects',async(req,_res,url)=>{if(!['GET','POST'].includes(req.method))throw fail('METHOD_NOT_ALLOWED','此接口只接受 GET 或 POST',405);return request(req.method==='POST'?{...await body(req),action:'projects'}:{...Object.fromEntries(url.searchParams),action:'projects',operation:'list'});});
  route('/projects/open',async req=>{requirePost(req);return openProject(await body(req));});
  route('/projects/leave',async req=>{requirePost(req);const c=await context(await body(req));return transition(c.sessionId,()=>coordinator.release(c));});
  route('/bind',async req=>{requirePost(req);const c=await context(await body(req));return{projectId:c.projectId,title:c.project.title,sessionId:c.sessionId};});
  route('/join',async req=>{requirePost(req);const input=await body(req);return coordinator.join({...await context(input),documentId:input.documentId});});
  route('/collaboration',async(_req,_res,url)=>coordinator.collaboration(await context(Object.fromEntries(url.searchParams))));
  route('/take-control',async req=>{requirePost(req);return coordinator.takeControl(await context(await body(req)));});
  route('/panel',async req=>{requirePost(req);const input=await body(req),c=await context(input);if(!coordinator.hasPanel(c))throw fail('PANEL_REQUIRED','请先登记当前画布面板');return coordinator.panel(input);});
  route('/events',async(req,res,url)=>{const input=Object.fromEntries(url.searchParams);await context(input);const abort=new AbortController();res.once('close',()=>abort.abort());return coordinator.poll(input,{signal:abort.signal});});
  route('/reply',async req=>{requirePost(req);const input=await body(req);await context(input);return coordinator.reply(input);});
  route('/close',async req=>{requirePost(req);const input=await body(req);await context(input);return coordinator.close(input);});
  route('/open-requests',async(_req,_res,url)=>{const id=session(Object.fromEntries(url.searchParams));return{cursor:serial,requests:openRequests.filter(r=>r.id>(Number(url.searchParams.get('cursor'))||0)&&r.sessionId===id)};});
  route('/snapshot',async(_req,_res,url)=>coordinator.snapshot(await context(Object.fromEntries(url.searchParams))));
  route('/command',async req=>{requirePost(req);const input=await body(req);return apply(input,await context(input));});
  route('/rpc',async req=>{requirePost(req);return rpc(await body(req,64*1024*1024));});
  route('/assets',async(_req,_res,url)=>{const c=await context(Object.fromEntries(url.searchParams));return assets.list({projectId:url.searchParams.get('scope')==='all'?undefined:c.projectId,kind:url.searchParams.get('kind')||undefined,query:url.searchParams.get('query')||undefined});});
  route('/file',async(req,res,url)=>{const c=await context(Object.fromEntries(url.searchParams));let file;if(url.searchParams.has('assetId')){const asset=await assets.get(url.searchParams.get('assetId'));if(!asset)throw fail('ASSET_NOT_FOUND','素材不存在',404);file=asset.path;}else file=await(await backend(c.project)).authorizeFile(url.searchParams.get('path')||'',c);res.setHeader('content-security-policy',"sandbox; default-src 'none'; img-src data: blob: 'self'; style-src 'unsafe-inline'");await streamFile(req,res,file);});
  async function serveStatic(req,res,url){for(const[prefix,directory]of[[CANVAS_BASE_PATH+'/ui/',frontendRoot],[CANVAS_BASE_PATH+'/model-settings/',modelSettingsRoot],[CANVAS_BASE_PATH+'/workspace/',workspaceRoot]])if(url.pathname.startsWith(prefix)){const suffix=decodeURIComponent(url.pathname.slice(prefix.length))||'index.html';const file=await realpath(path.resolve(directory,suffix)).catch(()=>null),base=await realpath(directory).catch(()=>null);if(!file||!base||!inside(base,file))throw fail('NOT_FOUND','画布资源不存在',404);if(!['GET','HEAD'].includes(req.method))throw fail('METHOD_NOT_ALLOWED','静态资源只接受 GET 或 HEAD',405);await streamFile(req,res,file);return true;}return false;}
  async function start(){if(disposed)throw fail('DISPOSED','画布控制器已关闭',503);if(startPromise)return startPromise;startPromise=(async()=>{
    token=randomBytes(32).toString('base64url');
    server=createServer(async(req,res)=>{try{
      const url=new URL(req.url||'/',origin||'http://127.0.0.1');
      if(url.pathname==='/health'&&req.method==='GET'){json(res,200,{ok:true,pid:process.pid});return;}
      if(!sameSecret(req.headers['x-aiyou-canvas-token']||String(req.headers.authorization||'').replace(/^Bearer /,''),token)){json(res,401,{ok:false,error:'Unauthorized',code:'UNAUTHORIZED'});return;}
      if(req.headers.origin&&req.headers.origin!==origin&&!allowedOrigins.includes(req.headers.origin)){json(res,403,{ok:false,error:'请求来源不受信任',code:'ORIGIN_REJECTED'});return;}
      if(!['GET','HEAD','OPTIONS'].includes(req.method)&&!/^application\/json(?:;|$)/i.test(String(req.headers['content-type']||'')))throw fail('CONTENT_TYPE','写操作仅接受 application/json',415);
      if(url.pathname==='/request'){requirePost(req);const value=await request(await body(req));json(res,200,{ok:true,data:value,value});return;}
      if(await serveStatic(req,res,url))return;
      const handler=routes.get(url.pathname);if(!handler)throw fail('NOT_FOUND','画布接口不存在',404);
      const value=await handler(req,res,url);if(!res.headersSent)json(res,200,{ok:true,value});
    }catch(error){if(!res.headersSent)json(res,error.status||500,{ok:false,error:error.message||String(error),code:error.code||'CANVAS_ERROR'});else res.destroy(error);}});
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,resolve);});origin=`http://${host}:${server.address().port}`;
    if(connectionPath){await mkdir(path.dirname(connectionPath),{recursive:true,mode:0o700});const staged=connectionPath+'.'+randomUUID()+'.tmp';await writeFile(staged,JSON.stringify({version:1,url:origin,token,pid:process.pid}),{mode:0o600,flag:'wx'});await rename(staged,connectionPath);}
    return{origin,url:origin,token,connectionPath};
  })();return startPromise;}
  async function dispose(){if(disposed)return;disposed=true;coordinator.dispose();await Promise.allSettled([models.dispose(),...backends.values()].map(v=>typeof v?.dispose==='function'?v.dispose():v));await projects.dispose();if(server){server.closeIdleConnections?.();await new Promise(resolve=>server.close(resolve));}if(connectionPath)try{const current=JSON.parse(await readFile(connectionPath,'utf8'));if(current.pid===process.pid&&current.token===token)await rm(connectionPath,{force:true});}catch{}listeners.clear();}
  return{start,request,status,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},dispose,get origin(){return origin;},get connectionPath(){return connectionPath;}};
}

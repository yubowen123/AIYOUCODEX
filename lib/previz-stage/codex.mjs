import {readFile,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,sep} from 'node:path';
import {guide} from './plan.mjs';

const mime={html:'text/html; charset=utf-8',js:'text/javascript',css:'text/css',wasm:'application/wasm',glb:'model/gltf-binary'};
function reply(status,data,type='application/json'){
  return {status,headers:{'content-type':type,'cache-control':'no-store'},body:Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data))};
}
export function createPrevizService({selectModel,invokeModel}){
  const dist=fileURLToPath(new URL('../../vendor/previz-codex/dist/',import.meta.url));
  const running=new Map();
  async function request({path,method='GET',sessionId,body,signal}){
    const url=new URL(path,'http://localhost');
    const route=url.pathname;
    if(method==='GET' && route==='/agent/health')return reply(200,{ok:true,instance:'aiyou-previz',harness:'codex',models:[{key:'codex',name:'Codex · 当前默认模型'}],vision:true});
    if(method==='POST' && route==='/agent/cancel'){
      running.get(sessionId)?.abort();return reply(200,{ok:true});
    }
    if(method==='POST' && route==='/agent/plan'){
      if(!sessionId || running.has(sessionId))return reply(409,{error:'本对话已有预演规划在进行'});
      const ctl=new AbortController();
      running.set(sessionId,ctl);
      try{
        const stop=AbortSignal.any([ctl.signal,AbortSignal.timeout(240000),...(signal?[signal]:[])]);
        const data=JSON.parse(Buffer.from(body).toString());
        const text=JSON.stringify({task:data.task,targets:data.targets,detail:data.detail,aspect:data.aspect,duration:data.duration,scene:data.scene});
        if(text.length>85000)return reply(413,{error:'场景过大，请先缩小选择范围'});
        const model=await selectModel(sessionId,{signal:stop});
        if(!model)return reply(503,{error:'请检查 Codex 登录和默认模型，或在当前 Codex 对话中直接规划。'});
        const content=[{type:'text',text}];
        if(data.images?.length && !model.vision)return reply(400,{error:'当前 Codex 模型不支持参考图'});
        for(const image of data.images||[]){
          if(typeof image!=='string'||!image.startsWith('data:image/png;base64,'))return reply(400,{error:'参考图需为 PNG'});
          content.push({type:'image',mediaType:'image/png',data:image.split(',')[1]});
        }
        const result=await invokeModel({system:guide,messages:[{role:'user',content}]},{selection:model.selection,sessionId,signal:stop});
        stop.throwIfAborted();
        const plan=JSON.parse(result.text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''));
        return reply(200,{plan});
      }catch(error){
        return reply(422,{error:ctl.signal.aborted||signal?.aborted?'已取消':error.code==='PREVIZ_ACCOUNT_CHANGED'?'执行账号已变化，请核对当前账号后重新规划。':error instanceof SyntaxError?'Codex 未返回有效方案，请重试。':'Codex 规划未完成，请检查模型连接并重试。'});
      }finally{running.delete(sessionId);}
    }
    const file=route==='/'?'index.html':route.slice(1);
    if(method==='GET' && /^(?:index\.html|assets\/[\w.-]+\.(?:css|js)|scenes\/[\w.-]+\.glb|draco\/[\w.-]+\.(?:js|wasm))$/.test(file)){
      try{
        const root=await realpath(dist),location=await realpath(join(root,file));
        if(location.startsWith(root+sep))return reply(200,await readFile(location),mime[file.split('.').pop()]);
      }catch{}
    }
    return reply(404,{error:'预演资源不存在'});
  }
  return {request,cancel(id){running.get(id)?.abort();},dispose(){for(const c of running.values())c.abort();}};
}

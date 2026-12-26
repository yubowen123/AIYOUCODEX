import {readFile, realpath, stat} from 'node:fs/promises';
import path from 'node:path';
import {createModelServices} from './registry.mjs';
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const json = (res, status, value) => {res.writeHead(status, {'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(value));};
// Authentication remains with the existing native/asset host. This module
// registers no listener, accepts no foreign proxy target and exposes no resolve.
export function createModelServicesHandler({services, modelServices, basePath = '/model-services', staticRoot} = {}) {
  services ||= modelServices || createModelServices();
  if (!/^\/[a-zA-Z0-9_/-]+$/.test(basePath) || basePath.includes('..')) throw new Error('Invalid model-services route');
  basePath = basePath.replace(/\/+$/, '');
  async function serve(req, res, relative) {
    if (!staticRoot) { json(res, 200, {ok:true,value:await services.snapshot()}); return; }
    const root = await realpath(staticRoot), file = await realpath(path.resolve(root, relative || 'index.html')).catch(() => null);
    if (!file || !file.startsWith(root + path.sep) || !(await stat(file)).isFile() || !types[path.extname(file)]) {json(res,404,{ok:false,code:'NOT_FOUND',error:'页面资源不存在。'});return;}
    const bytes = await readFile(file); res.writeHead(200,{'content-type':types[path.extname(file)],'cache-control':'no-store','x-content-type-options':'nosniff'});res.end(req.method==='HEAD'?undefined:bytes);
  }
  return async function handler(req, res, url) {
    url ||= new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== basePath && !url.pathname.startsWith(basePath + '/')) return false;
    try {
      if ((url.pathname === basePath || url.pathname === basePath + '/') && ['GET','HEAD'].includes(req.method)) json(res,200,{ok:true,value:await services.snapshot()});
      else if (url.pathname === basePath + '/api' && req.method === 'POST') {
        let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>512*1024)throw Object.assign(new Error('配置请求过大。'),{code:'MODEL_SERVICES_INVALID'});chunks.push(chunk);}
        let body;try{body=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw Object.assign(new Error('配置请求不是有效 JSON。'),{code:'MODEL_SERVICES_INVALID'});}
        json(res,200,{ok:true,value:await services.request(body)});
      } else if (url.pathname.startsWith(basePath+'/ui/') && ['GET','HEAD'].includes(req.method)) await serve(req,res,decodeURIComponent(url.pathname.slice((basePath+'/ui/').length)));
      else json(res,405,{ok:false,code:'METHOD_NOT_ALLOWED',error:'不支持的模型服务接口。'});
    } catch(error) {
      const safe = /^MODEL_SERVICES_[A-Z_]+$/.test(error.code||'');
      json(res,error.code==='MODEL_SERVICES_CONFLICT'?409:400,{ok:false,code:safe?error.code:'MODEL_SERVICES_UNAVAILABLE',error:safe?error.message:'模型服务操作未确认完成，请刷新后核对。'});
    }
    return true;
  };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import vm from 'node:vm';

const source=await readFile(new URL('../vendor/aiyou-canvas/aiyou/vendor/aiyouplus-canvas/public/embedded.js',import.meta.url),'utf8');
const begin=source.indexOf('window.__DSH_CANVAS_PICK_TIMELINE_ASSET__=async()=>{'),end=source.indexOf('\nwindow.__DSH_CANVAS_OPEN_ASSET_LIBRARY__=',begin);
assert.ok(begin>=0&&end>begin);
function fixture(t){
  const listeners=new Map(),requests=[],rpcCalls=[],identity={sessionId:'session-one',projectId:'project-one',panelId:'panel-one'};
  const parent={postMessage:value=>requests.push(value)},window={addEventListener:(type,fn)=>{if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener:(type,fn)=>listeners.get(type)?.delete(fn),__TAURI_INTERNALS__:{convertFileSrc:path=>'owned-original:'+path}};
  const context={window,parent,identity,location:{origin:'https://owned.fixture'},crypto:{randomUUID},setTimeout,clearTimeout,disposed:false,
    rpc:async(command,args)=>{rpcCalls.push({command,args});if(command==='canvas_get_asset')return{id:args.assetId,path:'/original/source.wav',name:'原始声音.wav',kind:'audio'};if(command==='aiyouplus_media_probe')return{kind:'audio',duration:2.5};throw Error('Unexpected RPC');}};
  vm.runInNewContext(source.slice(begin,end),context);
  const dispatch=async(type,value)=>{for(const fn of [...listeners.get(type)||[]])await fn(value);};
  t.after(()=>dispatch('pagehide',{}));
  return{window,parent,identity,requests,rpcCalls,dispatch};
}

test('original timeline picker accepts only its exact parent, origin, request and bound identities',async t=>{
  const f=fixture(t);let settled=false;
  const pending=f.window.__DSH_CANVAS_PICK_TIMELINE_ASSET__().then(value=>{settled=true;return value;});
  const request=f.requests[0],data={type:'aiyou-canvas:pick-asset-result',requestId:request.requestId,...f.identity,assetId:'canonical-audio'};
  assert.deepEqual(Array.from(request.kinds),['video','audio']);assert.equal(request.writerToken,undefined);
  for(const bad of [{source:{}},{origin:'https://foreign.invalid'},{data:{...data,requestId:'other'}},{data:{...data,projectId:'other'}},{data:{...data,sessionId:'other'}},{data:{...data,panelId:'other'}}]){
    await f.dispatch('message',{source:f.parent,origin:'https://owned.fixture',data,...bad});
    assert.equal(settled,false);assert.equal(f.rpcCalls.length,0);
  }
  await f.dispatch('message',{source:f.parent,origin:'https://owned.fixture',data});
  const result=await pending;assert.equal(result.assetId,'canonical-audio');assert.equal(result.duration,2.5);assert.equal(result.localFilePath,'/original/source.wav');assert.equal(result.url,'owned-original:/original/source.wav');
  assert.deepEqual(f.rpcCalls.map(call=>call.command),['canvas_get_asset','aiyouplus_media_probe']);
});

test('canceling the original timeline picker resolves null without choosing or importing an original',async t=>{
  const f=fixture(t),pending=f.window.__DSH_CANVAS_PICK_TIMELINE_ASSET__();
  await f.dispatch('message',{source:f.parent,origin:'https://owned.fixture',data:{type:'aiyou-canvas:pick-asset-result',requestId:f.requests[0].requestId,...f.identity,assetId:null}});
  assert.equal(await pending,null);assert.equal(f.rpcCalls.length,0);
});

test('unmounting the original timeline view cancels the pending selection without an automatic asset',async t=>{
  const f=fixture(t),pending=f.window.__DSH_CANVAS_PICK_TIMELINE_ASSET__();await f.dispatch('pagehide',{});assert.equal(await pending,null);assert.equal(f.rpcCalls.length,0);
});

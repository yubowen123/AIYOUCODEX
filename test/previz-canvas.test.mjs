import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {Blob, File} from 'node:buffer';

function extract(path, begin, end, context) {
  const source = readFileSync(new URL('../vendor/aiyou-canvas/' + path, import.meta.url), 'utf8');
  const start = source.indexOf(begin), stop = source.indexOf(end, start);
  assert.ok(start >= 0 && stop > start, begin);
  vm.runInNewContext(source.slice(start, stop), context);
  return context;
}

const renderer = 'aiyou/vendor/aiyouplus-canvas/public/';
const png = new Blob([Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,13)], {type:'image/png'});
const mp4 = new Blob([Uint8Array.of(0,0,0,32,102,116,121,112,0,0,0,0)], {type:'video/mp4'});

async function importShot({active='active', selected='other', role='writer', blob=png, cancel=false,
  saved=true, switchWriter=false, wrongAsset=false} = {}) {
  const calls = [], replies = [], files = [];
  const port = {
    postMessage(data) {
      replies.push(data);
      if (data.prepared) {
        if (switchWriter) context.collaboration.role='viewer';
        this.onmessage({data:cancel ? {cancel:true} : {commit:true}});
      }
    },
    close() { calls.push('closed'); }
  };
  const writer = {
    async stagePreviz(file, check, id) { check(); assert.equal(id,'shot-1'); files.push(file); return 'asset'; },
    releasePreviz(id) { assert.equal(id,'shot-1'); calls.push('release'); }
  };
  const context = {
    File, Blob, Uint8Array, crypto:webcrypto, setTimeout, clearTimeout,
    disposed:false, collaboration:{role}, current:active ? {projectId:active,title:'当前画布'} : null,
    writerFrame:{isConnected:true,contentWindow:{__DSH_CANVAS__:writer}},
    loadProjects:async () => ({selectedProjectId:selected}),
    openProject:async projectId => { calls.push('open-'+projectId); context.current={projectId,title:'新画布'}; },
    closeUtility(){},publish(){},notice(){},
    async api(route,command) {
      if (route === '/projects') {
        assert.equal(command.title,'3D 预演 · 海港');
        calls.push('create'); return {projectId:'new'};
      }
      assert.equal(route,'/command'); calls.push(command.action);
      if (command.action==='snapshot') return {revision:12};
      assert.equal(command.expectedRevision,12);
      assert.equal(command.payload.assetId,'asset');
      return {projectId:command.projectId,status:'completed',snapshot:{nodes:[{id:'node'}]},
        actionResult:{nodeId:'node',importedAssetId:wrongAsset?'unrelated':'asset'},saveReceipt:{bytes:saved ? 20 : 0}};
    }
  };
  extract('workspace/app.js','async function acceptPreviz(', 'async function importAsset(',context);
  await context.acceptPreviz({blob,projectName:'海港',name:'片段.tmp',requestId:'shot-1'},port);
  assert.equal(calls.at(-1),'closed');
  return {calls,files,result:replies.at(-1)};
}

test('active canvas receives the PNG before any stored project preference',async()=>{
  const {calls, files, result}=await importShot();
  assert.deepEqual(calls,['snapshot','import_asset','release','closed']);
  assert.equal(result.ok,true); assert.equal(result.projectId,'active');assert.equal(result.nodeId,'node');
  assert.equal(files[0].name,'片段.png');
});
test('video reuses the conversation selection, or creates a named canvas if none is selected', async()=>{
  const selected=await importShot({active:null,blob:mp4});
  assert.equal(selected.result.projectId,'other'); assert.equal(selected.files[0].name,'片段.mp4');
  const fresh=await importShot({active:null,selected:null});
  assert.equal(fresh.result.projectId,'new');assert.deepEqual(fresh.calls.slice(0,2),['create','open-new']);
});
test('mismatched media type is rejected before creating a project',async()=>{
  const {calls,result}=await importShot({active:null,selected:null,blob:new Blob([png],{type:'video/mp4'})});
  assert.ok(result.error); assert.deepEqual(calls,['closed']);
});
test('cancelled exports and changed edit permissions never commit',async()=>{
  for (const opts of [{cancel:true},{role:'viewer'},{switchWriter:true}]) {
    const {calls,result}=await importShot(opts);
    assert.ok(result.error); assert.ok(!calls.includes('import_asset'));
    if (!opts.role) assert.ok(calls.includes('release'));
  }
});
test('an unrelated node or missing save receipt cannot acknowledge the export',async()=>{
  for (const opts of [{saved:false},{wrongAsset:true}]) {
    const {calls,result}=await importShot(opts);
    assert.ok(result.error); assert.ok(calls.includes('release')); assert.ok(!result.ok);
  }
});
test('reopened preview URLs keep the media extension, directory and exact project identity',()=>{
  const identity={projectId:'项目1',panelId:'p',sessionId:'s'};
  const {fileUrl}=extract(renderer+'host-shim.js','function fileUrl(', 'export function emit(',{
    URL, identity, route:'/canvas',location:{origin:'https://canvas.test'}
  });
  for (const name of ['a.mp4','帧 #1&2?.png']) {
    const path='/缓存/thumbnails/'+name, url=new URL(fileUrl(path));
    assert.match(url.href,/\/thumbnails\/[^/]+\.(mp4|png)$/);
    assert.equal(url.searchParams.get('path'),path); assert.equal(url.searchParams.get('projectId'),identity.projectId);
  }
});
test('large binary cache writes use upload and release staging even if commit fails',async()=>{
  for(const fail of [false,true]){
    const calls=[];
    const {invoke}=extract(renderer+'host-shim.js','async function invoke(', 'window.__TAURI_INTERNALS__=',{
      ArrayBuffer,File,uploadBrowserFile: async file=>{assert.equal(file.size,2**21);return {uploadId:'tmp',path:'source'};},
      rpc:async(command,args)=>{calls.push(command);if(command==='plugin:fs|rename'){
        assert.equal(args.toPath,'项目/a.mp4'); if(fail) throw Error('disk full');
      }},
      notifyWrittenFile:async()=>calls.push('written')
    });
    const task=invoke('plugin:fs|write_file',new Uint8Array(2**21),{headers:{path:encodeURIComponent('项目/a.mp4')}});
    if(fail) await assert.rejects(task,/disk full/); else await task;
    assert.deepEqual(calls,['plugin:fs|rename',...(fail?[]:['written']),'canvas_upload_cancel']);
  }
});
test('two landscape shots stay separate in a narrow panel and normal asset drops keep their coordinates',()=>{
  const {mediaDropPoint}=extract(renderer+'embedded.js','function mediaDropPoint(', 'const stagedMedia=',{});
  const boxes=[],target={querySelectorAll:()=>boxes,getBoundingClientRect:()=>({left:0,top:0,width:760,height:690,right:760,bottom:690})};
  const {clientX:x,clientY:y}=mediaDropPoint(target,true);
  boxes.push({getBoundingClientRect:()=>({left:x,top:y,right:x+490,bottom:y+250})});
  const next=mediaDropPoint(target,true);
  assert.ok(next.clientY>=y+290 && next.clientY+250<=690);
  assert.equal(mediaDropPoint(target,false).clientY,345);
});

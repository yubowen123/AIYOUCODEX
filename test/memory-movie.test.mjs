import {test} from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {movieTool,windowsEndpoint} from '../plugins/openchatcut/server/movie.mjs';
import {readCompactTheme,serveThemeMedia} from '../lib/theme-media.mjs';
import {PersistentAssetIndex} from '../vendor/codex-workspace-enhancer/asset-browser/persistent-asset-index.js';

async function scratch(t){
  const root=await mkdtemp(path.join(os.tmpdir(),'movie-memory-'));
  t.after(()=>rm(root,{force:true,recursive:true}));
  return root;
}
test('compact catalog deduplicates across chunks, supports partial reads and rebuilds missing files',async t=>{
  const root=await scratch(t);
  await mkdir(path.join(root,'themes'));
  const media=Buffer.alloc(301000,47);
  const url='data:video/mp4;base64,'+media.toString('base64');
  const source=' '.repeat(262130)+'window.clips=["'+url+'","'+url+'"];';
  await writeFile(path.join(root,'themes/active-theme.js'),source);
  const compact=await readCompactTheme(root);
  assert.equal(compact.includes('base64,'),false);
  const w={};
  Function('window',compact)(w);
  assert.equal(w.clips[0],w.clips[1]);
  let listener,reply;
  await serveThemeMedia({on:(type,fn)=>listener=fn,send:async (method,params)=>reply={method,params}},root);
  await listener({requestId:'a',request:{url:w.clips[0],headers:{Range:'bytes=123-150'},method:'GET'}});
  assert.equal(reply.params.responseCode,206);
  assert.deepEqual(Buffer.from(reply.params.body,'base64'),media.subarray(123,151));
  await listener({requestId:'b',request:{url:'https://aiyou-theme.invalid/../config',headers:{},method:'GET'}});
  assert.equal(reply.method,'Fetch.failRequest');
  await rm(path.join(root,'themes/.media-v1',path.basename(w.clips[0])));
  assert.equal(await readCompactTheme(root),compact);
});
test('index release respects writes, clears resolved promises and reloads persisted rows',async t=>{
  const filePath=path.join(await scratch(t),'index.json');
  const index=new PersistentAssetIndex({filePath});
  const write=index.replaceProject({id:'a',name:'素材',folders:[]},[{id:'x',name:'hero.png'}]);
  assert.equal(index.releaseIdle(),false);
  await write;
  assert.equal(index.releaseIdle(),true);
  assert.equal((await index.getProjectSnapshot('a')).assets[0].name,'hero.png');
  assert.equal(index.loadPromise,null);
  assert.equal(index.releaseIdle(),true);
  assert.equal(index.state,null);
});
test('movie bridge rejects changed documents even with identical names, unknown tools and legacy writes',async()=>{
  let document='a',calls=[],plans=false;
  const get=async()=>({target:{scope:document,url:'local'},tools:['get_project','add_clip',...(plans?['begin_edit_plan','submit_edit_plan','get_edit_plan_status']:[])].map(name=>({name})),send:async(_,args)=>{
    calls.push(args.name);
    return {content:[{text:JSON.stringify({title:'demo'})}]};
  }});
  const {projectKey}=JSON.parse((await movieTool('movie_project',{},get)).content[0].text);
  const edit=name=>movieTool('movie_edit',{projectKey,name,arguments:{}},get);
  await assert.rejects(edit('add_clip'),/旧版/);
  plans=true;
  await assert.rejects(edit('approve_edit_plan'),/未提供/);
  document='b';
  await assert.rejects(edit('begin_edit_plan'),/变化/);
  assert.ok(calls.every(n=>n==='get_project'));
  document='a';
  await edit('begin_edit_plan');
  assert.equal(calls.at(-1),'begin_edit_plan');
  assert.throws(()=>windowsEndpoint({url:'https://example.com/movie-agent',token:'a'.repeat(64)}));
});

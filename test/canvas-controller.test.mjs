import test from 'node:test';
import assert from 'node:assert/strict';
import {lstat,mkdir,mkdtemp,readFile,realpath,rm,symlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createCanvasController} from '../lib/canvas-controller.mjs';
import {canvasMediaPaths} from '../lib/canvas-runtime.mjs';

test('Windows canvas leaves missing tools unset for PATH discovery and honors independent executable overrides', async () => {
  const options = {platform:'win32', env:{}};
  assert.deepEqual(await canvasMediaPaths(options), {});
  options.env.AIYOUCODEX_FFMPEG_PATH = process.execPath;
  options.env.AIYOUCODEX_FFPROBE_PATH = path.dirname(process.execPath);
  assert.deepEqual(await canvasMediaPaths(options), {ffmpegPath:process.execPath});
  options.env.AIYOUCODEX_FFMPEG_PATH = 'ffmpeg';
  options.env.AIYOUCODEX_FFPROBE_PATH = process.execPath;
  assert.deepEqual(await canvasMediaPaths(options), {ffprobePath:process.execPath});
});

async function fixture(t) {
  const directory=await mkdtemp(path.join(process.env.AIYOUCODEX_TEST_OUTPUT_DIRECTORY||os.tmpdir(),'canvas-controller-'));
  const events=[];
  const controller=createCanvasController({stateRoot:directory,connectionPath:path.join(directory,'controller.json'),onEvent:e=>events.push(e),
    assets:{list:async()=>[],get:async()=>null}});
  const started=await controller.start();
  t.after(async()=>{await controller.dispose();await rm(directory,{recursive:true,force:true});});
  const descriptor=JSON.parse(await readFile(path.join(directory,'controller.json'),'utf8'));
  const api=async(route,input,headers={})=>{
    const response=await fetch(started.origin+'/aiyoucodex-dsh/canvas'+route,{method:input===undefined?'GET':'POST',headers:{'x-aiyou-canvas-token':descriptor.token,...(input===undefined?{}:{'content-type':'application/json'}),...headers},...(input===undefined?{}:{body:JSON.stringify(input)})});
    return{response,body:await response.json()};
  };
  return{controller,directory,events,started,descriptor,api};
}

test('canvas starts with project selection, preserves explicit conversation bindings and emits open requests',async t=>{
  const f=await fixture(t);
  const settings=await f.controller.request({action:'settings-view',threadId:'chat-a'});
  assert.ok(new URL(settings.editorUrl).pathname.endsWith('/model-settings/'));
  assert.equal(new URL(settings.editorUrl).searchParams.get('sessionId'),'chat-a');
  const configWithoutProject=await f.api('/rpc',{sessionId:'chat-a',command:'aiyouplus_model_config'});
  assert.equal(configWithoutProject.response.status,200,'Global provider configuration does not require a new canvas project');
  const generationWithoutProject=await f.api('/rpc',{sessionId:'chat-a',command:'aiyouplus_model_generate',args:{kind:'image',prompt:'must not submit'}});
  assert.equal(generationWithoutProject.response.status,409,'Generation still requires an actual project binding');
  assert.deepEqual((await f.controller.request({action:'projects',threadId:'chat-a'})).projects,[]);
  await assert.rejects(f.controller.request({action:'snapshot',threadId:'chat-a'}),{code:'PROJECT_NOT_BOUND'});
  const created=await f.controller.request({action:'projects',operation:'create',threadId:'chat-a',title:'实际画布'});
  assert.ok(created.projectId);
  await assert.rejects(f.controller.request({action:'snapshot',threadId:'chat-a'}),{code:'PROJECT_NOT_BOUND'});
  const opened=await f.controller.request({action:'open',threadId:'chat-a',projectId:created.projectId});
  assert.equal(opened.projectId,created.projectId);assert.equal(f.events.at(-1).threadId,'chat-a');
  assert.equal((await f.controller.request({action:'projects',threadId:'chat-a'})).selectedProjectId,created.projectId);
  assert.equal((await f.controller.request({action:'projects',threadId:'chat-b'})).selectedProjectId,null);
  const snapshot=await f.controller.request({action:'snapshot',threadId:'chat-a'});
  assert.equal(snapshot.status,'closed','A requested but unmounted project is not an empty ready canvas');
});

test('private controller authenticates RPC and has no inherited media Key or APIAI default',async t=>{
  const f=await fixture(t);
  assert.equal((await fetch(f.started.origin+'/request',{method:'POST',headers:{'content-type':'application/json'},body:'{}'})).status,401);
  assert.equal((await f.api('/projects',undefined,{'x-aiyou-canvas-token':'wrong'})).response.status,401);
  assert.equal((await f.api('/projects',undefined,{origin:'https://foreign.invalid'})).response.status,403);
  const p=await f.controller.request({action:'projects',operation:'create',threadId:'chat-a',title:'模型验证'});
  await f.controller.request({action:'open',threadId:'chat-a',projectId:p.projectId});
  const config=await f.api('/rpc',{sessionId:'chat-a',projectId:p.projectId,command:'aiyouplus_model_config'});
  assert.equal(config.response.status,200,JSON.stringify(config.body));
  assert.equal(config.body.value.chatProvider,'host');
  assert.equal(config.body.value.defaultMediaChannel.provider,'custom-media');
  assert.equal(config.body.value.hostModel.available,false);
  assert.equal(config.body.value.profiles.apiai,undefined);
  const descriptor = await lstat(path.join(f.directory, 'controller.json'));
  assert.ok(descriptor.isFile(), 'Controller descriptor must be a regular file, not a link');
  // Windows reports writability through mode bits, not the file ACL.
  if (process.platform !== 'win32') assert.equal(descriptor.mode & 0o777, 0o600);
});

test('original static canvas, models and command contract are served without allowing path escapes',async t=>{
  const f=await fixture(t);
  for(const file of ['/ui/','/ui/embedded.js','/ui/host-shim.js','/ui/actions.json','/model-settings/']){
    const response=await fetch(f.started.origin+'/aiyoucodex-dsh/canvas'+file,{headers:{'x-aiyou-canvas-token':f.descriptor.token}});
    assert.equal(response.status,200,file);assert.ok((await response.arrayBuffer()).byteLength>0);
  }
  const response=await fetch(f.started.origin+'/aiyoucodex-dsh/canvas/ui/%2e%2e%2f%2e%2e%2fhost/controller.mjs',{headers:{'x-aiyou-canvas-token':f.descriptor.token}});
  assert.equal(response.status,404);
  const p=await f.controller.request({action:'projects',operation:'create',threadId:'chat-a',title:'能力'});
  await f.controller.request({action:'open',threadId:'chat-a',projectId:p.projectId});
  const caps=await f.controller.request({action:'capabilities',threadId:'chat-a'});
  assert.ok(caps.contract.supportedActions.includes('create_node'));
  assert.ok(caps.contract.nodeTypes.includes('director-3d'));
});

test('HTTP context cannot read or write another conversation project or forge a writer',async t=>{
  const f=await fixture(t),a=await f.controller.request({action:'projects',operation:'create',threadId:'a',title:'甲'}),b=await f.controller.request({action:'projects',operation:'create',threadId:'b',title:'乙'});
  await f.controller.request({action:'open',threadId:'a',projectId:a.projectId});
  await f.controller.request({action:'open',threadId:'b',projectId:b.projectId});
  assert.equal((await f.api('/rpc',{sessionId:'a',projectId:b.projectId,command:'canvas_bootstrap'})).response.status,409);
  const joined=await f.api('/join',{sessionId:'a',projectId:a.projectId,panelId:'panel_test_12345'});
  assert.equal(joined.response.status,200);
  const rejected=await f.api('/rpc',{sessionId:'a',projectId:a.projectId,panelId:'panel_test_12345',writerToken:'forged',command:'canvas_bootstrap'});
  assert.equal(rejected.response.status,409);
  assert.equal(rejected.body.code,'WRITER_REVOKED');
});

test('the recovered writer must persist its actual document before a command receipt becomes replayable',async t=>{
  const f=await fixture(t),created=await f.controller.request({action:'projects',operation:'create',threadId:'writer',title:'真实保存'});
  await f.controller.request({action:'open',threadId:'writer',projectId:created.projectId});
  const identity={sessionId:'writer',projectId:created.projectId,panelId:'panel_writer_12345'};
  const joined=await f.api('/join',identity);identity.writerToken=joined.body.value.writerToken;
  const bootstrap = await f.api('/rpc', { ...identity, command: 'canvas_bootstrap' });
  assert.equal(bootstrap.response.status, 200, bootstrap.body.error);
  const cache = bootstrap.body.value.cacheDirectory;
  assert.equal(cache, path.join(await realpath(f.directory), 'projects', created.projectId, 'MediaCache'));
  const snapshot={projectId:'document-test',nodes:[],edges:[]};
  assert.equal((await f.api('/panel',{...identity,revision:0,snapshot,documentRef:'project:document-test'})).response.status,200);
  const command={action:'apply',canvasAction:'write_text',threadId:'writer',requestId:'durable-request',expectedRevision:0,payload:{nodeName:'内容',content:'已保存内容'}};
  const executing=f.controller.request(command);
  const pending=await f.api('/events?'+new URLSearchParams({...identity,cursor:'0'}));
  assert.equal(pending.body.value.events[0].command.action,'write_text');
  const next={...snapshot,nodes:[{id:'node-one',type:'text-node',text:'已保存内容'}]};
  const incomplete=await f.api('/reply',{...identity,requestId:command.requestId,ok:true,value:{revision:1,snapshot:next,documentRef:'project:document-test'}});
  assert.equal(incomplete.response.status,409);assert.equal(incomplete.body.code,'UNSAVED_RECEIPT');
  const file=path.join(cache,'project management','document-test','payload.json');
  assert.equal((await f.api('/rpc',{...identity,command:'write_text_file_atomic',args:{path:file,body:JSON.stringify(next)}})).response.status,200);
  const receipt=await f.api('/rpc',{...identity,command:'canvas_save_receipt',args:{documentRef:'project:document-test',snapshot:next}});
  assert.equal(receipt.response.status,200,JSON.stringify(receipt.body));
  assert.equal((await f.api('/reply',{...identity,requestId:command.requestId,ok:true,value:{revision:1,snapshot:next,documentRef:'project:document-test',saveReceipt:receipt.body.value}})).response.status,200);
  const result=await executing;assert.equal(result.status,'completed');assert.ok(result.saveReceipt.bytes>0);
  assert.deepEqual(await f.controller.request(command),result,'The exact request is durable and not executed again');
  await assert.rejects(f.controller.request({...command,requestId:'stale-write'}),{code:'STALE_REVISION'});
  const stored=JSON.parse(await readFile(file,'utf8'));assert.equal(stored.nodes[0].text,'已保存内容');
});

test('joining one shared project gives exactly one writer while another conversation remains isolated',async t=>{
  const f=await fixture(t),project=await f.controller.request({action:'projects',operation:'create',threadId:'a',title:'共享'});
  for(const threadId of ['a','b'])await f.controller.request({action:'open',threadId,projectId:project.projectId});
  const a=await f.api('/join',{sessionId:'a',projectId:project.projectId,panelId:'panel_shared_a'});
  const b=await f.api('/join',{sessionId:'b',projectId:project.projectId,panelId:'panel_shared_b'});
  assert.equal(a.body.value.role,'writer');assert.equal(b.body.value.role,'follower');assert.equal(b.body.value.writerToken,undefined);
  const error=await f.api('/rpc',{sessionId:'b',projectId:project.projectId,panelId:'panel_shared_b',command:'canvas_bootstrap'});
  assert.equal(error.body.code,'READ_ONLY_PANEL');
  const initial=await f.controller.request({action:'view',threadId:'unselected'});
  assert.match(initial.editorUrl,/workspace\/\?sessionId=unselected$/);
  assert.equal((await f.controller.request({action:'projects',threadId:'unselected'})).selectedProjectId,null);
  assert.equal((await f.api('/projects?sessionId=a&operation=create&title=unwanted')).body.value.projects.length,1,'GET query cannot mutate projects');
});

test('canvas refuses a redirected project root before creating its cache', async t => {
  const f = await fixture(t);
  const threadId = 'isolated-project';
  const { projectId } = await f.controller.request({ action: 'projects', operation: 'create', threadId, title: 'Linked project' });
  await f.controller.request({ action: 'open', threadId, projectId });
  const outside = path.join(f.directory, 'outside');
  const projects = path.join(f.directory, 'projects');
  await mkdir(outside);
  await mkdir(projects, { recursive: true });
  await symlink(outside, path.join(projects, projectId), process.platform === 'win32' ? 'junction' : 'dir');
  const result = await f.api('/rpc', { sessionId: threadId, projectId, command: 'canvas_bootstrap' });
  assert.equal(result.response.status, 500);
  assert.match(result.body.error, /symbolic link/);
  await assert.rejects(lstat(path.join(outside, 'MediaCache')), { code: 'ENOENT' });
});

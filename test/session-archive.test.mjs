import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,rm,readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import {startWorker} from '../lib/execution-worker.mjs';
import {createExecutionRouter} from '../lib/execution-router.mjs';
import {createAccountProfileStore} from '../lib/account-profiles.mjs';
import {archiveLocation,recoverProfileArchive} from '../lib/session-archive.mjs';

const binary = process.env.AIYOU_TEST_CODEX_CLI;
for (const historyMode of ['legacy','paginated']) test('registered profile archive, restart and restore / '+historyMode,
  {skip:!binary && 'requires official CLI',timeout:30000},async t => {
    const temp=await realpath(await mkdtemp(path.join(os.tmpdir(),'aiyou-archive-')));
    const store=createAccountProfileStore({home:temp,localAppData:null});
    const master=store.paths.defaultCodexHome;
    const env={HOME:temp,USERPROFILE:temp,LOCALAPPDATA:path.join(temp,'AppData','Local'),PATH:process.env.PATH};
    await mkdir(master,{recursive:true});
    const {profile}=await store.add({expectedActiveId:'default'});
    const workers=[];
    let router;
    t.after(async()=>{
      router?.close();
      for(const worker of workers)worker.close();
      await delay(200);
      await rm(temp,{recursive:true,force:true,maxRetries:3});
    });
    const b=await startWorker({binary,env,profile,master});workers.push(b);
    const {thread}=await b.call('thread/start',{cwd:temp,historyMode,approvalPolicy:'never',sandbox:'read-only'});
    const threadId=thread.id;
    const {section}=await b.call('threadSection/create',{name:'Temporary'});
    await b.call('thread/section/move',{threadId,sectionId:section.id});
    await b.call('thread/unsubscribe',{threadId});
    await delay(300);b.close();
    const location=archived=>archiveLocation(store,master,threadId,archived);
    const initial=await location(false);
    assert.equal(initial.profile.id,profile.id);
    const bytes=await readFile(initial.file);
    const a=await startWorker({binary,env:{...env,CODEX_SQLITE_HOME:master},profile:{id:'host',codexHome:master},master:temp});workers.push(a);
    await assert.rejects(a.call('thread/archive',{threadId}));
    assert.deepEqual(await recoverProfileArchive(threadId,{store,binary,env}),{archived:true});
    assert.equal((await location(true)).profile.id,profile.id);
    await assert.rejects(recoverProfileArchive(threadId,{store,binary,env}));
    const make=()=>createExecutionRouter({env:{...env,CODEX_HOME:master},binary,native:a.call,host:{request:a.call,notification:()=>true},write:()=>{}});
    router=make();
    const restored=await router.request('thread/unarchive',{threadId});
    assert.equal(restored.thread.id,threadId);
    assert.deepEqual(await readFile((await location(false)).file),bytes);
    router.close();router=make();
    await router.request('thread/archive',{threadId});
    assert.equal((await location(true)).profile.id,profile.id);
    await router.request('thread/unarchive',{threadId});
    assert.equal((await location(false)).file,initial.file);
  });

test('an active thread cannot be detached for archive', async()=>{
  let count=0;
  const router=createExecutionRouter({host:{notification:()=>true},accountsFactory:()=>({archiveTarget(){count++},close(){}})});
  router.notification({method:'turn/started',params:{threadId:'active',turn:{}}});
  await assert.rejects(router.request('thread/archive',{threadId:'active'}),/执行/);
  assert.equal(count,0);
  router.close();
});

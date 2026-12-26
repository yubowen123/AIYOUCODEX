import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,realpath,mkdir,rm,readFile,writeFile,unlink} from 'node:fs/promises';
import * as zlib from 'node:zlib';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import os from 'node:os';
import {startWorker} from '../lib/execution-worker.mjs';
import {createExecutionRouter} from '../lib/execution-router.mjs';
import {createAccountProfileStore} from '../lib/account-profiles.mjs';
import {archiveLocation,recoverProfileArchive} from '../lib/session-archive.mjs';
import {threadHasBackingStorage} from '../lib/codex-model-proxy.mjs';

const binary = process.env.AIYOU_TEST_CODEX_CLI;
for (const [historyMode, storage] of [['legacy','plain'],['paginated','plain'],['paginated','sibling'],['paginated','explicit']])
test('registered profile archive, restart and restore / '+historyMode+' / '+storage,
  {skip:!binary ? 'requires official CLI' : storage !== 'plain' && !zlib.zstdCompressSync && 'requires zstd',timeout:30000},async t => {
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
    // Unsubscribe acknowledges the request before the CLI has unloaded the
    // writer. Closing it early can leave a live lease in the shared database.
    const deadline=Date.now()+10000;
    while ((await b.call('thread/loaded/list',{limit:100})).data.includes(threadId)) {
      assert.ok(Date.now()<deadline,'native writer did not unload before restart');
      await delay(50);
    }
    b.close();
    const location=archived=>archiveLocation(store,master,threadId,archived);
    const initial=await location(false);
    assert.equal(initial.profile.id,profile.id);
    const bytes=await readFile(initial.file);
    if (storage !== 'plain') {
      await writeFile(initial.file+'.zst', zlib.zstdCompressSync(bytes));
      await unlink(initial.file);
      if (storage === 'explicit') {
        const db = new DatabaseSync(path.join(master,'state_5.sqlite'));
        try { db.prepare('UPDATE threads SET rollout_path=? WHERE id=?').run(initial.file+'.zst',threadId); }
        finally { db.close(); }
      }
      assert.equal(await threadHasBackingStorage({id:threadId,path:initial.file}),true);
      assert.equal((await location(false)).profile.id,profile.id);
    }
    async function assertRestored() {
      const file=(await location(false)).file;
      assert.equal(file.replace(/\.zst$/, ''),initial.file);
      const actual=await readFile(file);
      assert.deepEqual(file.endsWith('.zst') ? zlib.zstdDecompressSync(actual) : actual, bytes);
    }
    const a=await startWorker({binary,env:{...env,CODEX_SQLITE_HOME:master},profile:{id:'host',codexHome:master},master:temp});workers.push(a);
    await assert.rejects(a.call('thread/archive',{threadId}));
    assert.deepEqual(await recoverProfileArchive(threadId,{store,binary,env}),{archived:true});
    assert.equal((await location(true)).profile.id,profile.id);
    await assert.rejects(recoverProfileArchive(threadId,{store,binary,env}));
    const make=()=>createExecutionRouter({env:{...env,CODEX_HOME:master},binary,native:a.call,host:{request:a.call,notification:()=>true},write:()=>{}});
    router=make();
    const restored=await router.request('thread/unarchive',{threadId});
    assert.equal(restored.thread.id,threadId);
    await assertRestored();
    router.close();router=make();
    await router.request('thread/archive',{threadId});
    assert.equal((await location(true)).profile.id,profile.id);
    await router.request('thread/unarchive',{threadId});
    await assertRestored();
  });

test('an active thread cannot be detached for archive', async()=>{
  let count=0;
  const router=createExecutionRouter({host:{notification:()=>true},accountsFactory:()=>({archiveTarget(){count++},close(){}})});
  router.notification({method:'turn/started',params:{threadId:'active',turn:{}}});
  await assert.rejects(router.request('thread/archive',{threadId:'active'}),/执行/);
  assert.equal(count,0);
  router.close();
});

test('a secondary account cannot point its sessions or entire home at another directory',async t=>{
  const {registeredRollout}=await import('../lib/session-rollout.mjs');
  const {symlink}=await import('node:fs/promises');
  const root=await mkdtemp(path.join(os.tmpdir(),'aiyou-alias-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=createAccountProfileStore({home:root,localAppData:null});
  const {profile}=await store.add({expectedActiveId:'default'});
  const id='21e82553-69bd-4b60-bf69-c8d9477e2055';
  const filename='rollout-'+id+'.jsonl';
  const other=path.join(root,'other');
  await mkdir(path.join(other,'sessions'),{recursive:true});
  await writeFile(path.join(other,'sessions',filename),'{}\n');
  const linkType=process.platform==='win32'?'junction':'dir';
  const sessions=path.join(profile.codexHome,'sessions');
  const target=path.join(sessions,filename);
  const probe=()=>registeredRollout([profile],target,id);
  await mkdir(profile.codexHome,{recursive:true});
  await symlink(path.join(other,'sessions'),sessions,linkType);
  await assert.rejects(probe,/mismatch/);
  await rm(profile.codexHome,{recursive:true});
  await symlink(other,profile.codexHome,linkType);
  await assert.rejects(probe,/mismatch/);
});

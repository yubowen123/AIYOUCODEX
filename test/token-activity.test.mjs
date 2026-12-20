import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,mkdir,writeFile,appendFile,readFile,copyFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import * as zlib from 'node:zlib';
import {createAccountProfileStore} from '../lib/account-profiles.mjs';
import {createExecutionRouter} from '../lib/execution-router.mjs';
import {loginId} from '../lib/execution-accounts.mjs';
import {buildActivity,recordTurn} from '../lib/token-activity-index.mjs';

const thread='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const filename='rollout-2026-01-01T00-00-00-'+thread+'.jsonl';
const id=userId=>loginId({userId,selectedWorkspaceAccountId:'test-workspace'});
const entry=(type,payload,day=1)=>JSON.stringify({type,timestamp:new Date(2026,0,day,12).toISOString(),payload})+'\n';
const count=(n,day=1)=>entry('event_msg',{type:'token_count',info:{total_token_usage:{total_tokens:n,input_tokens:n*.8,cached_input_tokens:n*.4,output_tokens:n*.2,reasoning_output_tokens:n*.1}}},day);
async function fixture(t){
  const home=await mkdtemp(path.join(os.tmpdir(),'token-test-'));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const store=createAccountProfileStore({home,localAppData:home});
  const dir=store.paths.defaultCodexHome;
  for(const folder of ['sessions','archived_sessions'])await mkdir(path.join(dir,folder),{recursive:true});
  return {store,file:path.join(dir,'sessions',filename),archived:path.join(dir,'archived_sessions',filename)};
}
test('turn attribution overrides the creator even after caching, without double counting snapshots or subsets',async t=>{
  const {store,file,archived}=await fixture(t);
  const part=count(300,2);
  await writeFile(file,entry('session_meta',{creator_user_id:'first-user',creator_account_id:'test-workspace'})+
    entry('response_item',{text:'private-content'})+count(100)+count(100)+entry('event_msg',{type:'task_started',turn_id:'turn-b'})+part.slice(0,22));
  const a=['2026-01-01',id('first-user'),100,80,40,20,10,100];
  assert.deepEqual((await buildActivity({store})).rows,[a]);
  await appendFile(file,part.slice(22));
  await copyFile(file,archived);
  const before=await buildActivity({store});
  assert.equal(before.total,1);
  assert.equal(before.rows[1][7],200);
  await recordTurn(thread,'turn-b',id('second-user'),store);
  const result=await buildActivity({store});
  assert.deepEqual(result.rows,[a,['2026-01-02',id('second-user'),200,160,80,40,20,0]]);
  for(const name of ['days-v1.json','routes.log']){
    const raw=await readFile(path.join(store.paths.dataRoot,'Token Activity',name),'utf8');
    assert.doesNotMatch(raw,/private-content|first-user|second-user|test-workspace|turn-b/);
  }
  await rm(file);await rm(archived);
  assert.deepEqual((await buildActivity({store})).rows,[]);
});
test('compressed archived records separate unknown, provider and reset usage', {skip:!zlib.zstdCompressSync},async t=>{
  const {store,archived}=await fixture(t);
  await writeFile(archived+'.zst',zlib.zstdCompressSync(count(100)+count(100)+count(50)+entry('turn_context',{model:'deepseek-flash'})+count(150)));
  assert.deepEqual((await buildActivity({store})).rows,[
    ['2026-01-01','unknown',150,120,60,30,15,0],['2026-01-01','external',100,80,40,20,10,0]]);
});

test('owner follows the worker even when another account is selected for the next request',async()=>{
  const logged=[];
  const router=createExecutionRouter({
    host:{notification:()=>true},accountsFactory:()=>({selection:'next',idForKey:k=>k??'desktop'}),
    logUsage:(...args)=>{logged.push(args);throw Error('index unavailable');},
  });
  assert.equal(router.notification({method:'turn/started',params:{threadId:thread,turn:{id:'turn'}}}),true);
  await Promise.resolve();
  assert.deepEqual(logged,[[thread,'turn','desktop']]);
});

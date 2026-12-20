import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, mkdir, rm, writeFile, appendFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {PreviewRepository} from '../lib/preview-data.mjs';
import {CdpClient} from '../scripts/cdp-client.mjs';

test('media and tool rows cannot displace message text or leak into adjacent pooled readers',async t=>{
  const codexHome=await mkdtemp(path.join(os.tmpdir(),'aiyou-tail-'));
  t.after(()=>rm(codexHome,{recursive:true,force:true}));
  const root=path.join(codexHome,'sessions');
  await mkdir(root);
  const row=(type,payload)=>JSON.stringify({timestamp:'2026-08-20T12:00:00Z',ordinal:42,type,payload})+'\n';
  const ids=await Promise.all(Array.from({length:7}, async (_,i)=>{
    const id='11111111-1111-4111-8111-11111111111'+i;
    const msg='对话'+i+'跨块'.repeat(i===0?153000:3);
    const file=path.join(root,id+'.jsonl');
    await writeFile(file,row('response_item',{type:'message',role:'user',id:'msg',content:[{type:'input_text',text:msg}]})+
      row('response_item',{type:'custom_tool_call_output',output:'x'.repeat(520000)})+
      row('event_msg',{type:'turn_aborted',turn_id:'turn-'+i,reason:'z'.repeat(2500)}));
    return {id,msg,file};
  }));
  const r=new PreviewRepository({codexHome});
  const previews=await r.readMany(ids);
  for(const [i,item] of previews.entries()){
    assert.ok(item.recentInput.startsWith('对话'+i));
    assert.equal(item.execution.turnId,'turn-'+i);
  }
  const entry=ids[0];
  const text=row('response_item',{type:'message',role:'assistant',id:'second',content:[{type:'output_text',text:'测试新消息'}]});
  const bytes=Buffer.from(text);
  const split=bytes.indexOf('新')+1;
  await appendFile(entry.file,bytes.subarray(0,split));
  const first=await r.readConversationHistory(entry.id);
  assert.equal(first.messages.length,1);
  assert.equal(first.messages[0].text,entry.msg);
  await appendFile(entry.file,bytes.subarray(split));
  const next=await r.readConversationHistory(entry.id);
  assert.equal(next.messages[1].text,'测试新消息');
  assert.equal(next.totalCount,2);
  await rm(entry.file);await r.refreshIndex();
  assert.equal(r.conversationHistoryCache.has(entry.id),false);
  assert.equal(r.cache.has(entry.id),false);
});

test('CDP releases the sidebar handle even after a rejected update and sends data outside evaluated code',async()=>{
  const client=new CdpClient('ws://localhost');
  const calls=[];
  client.send=async(method,params)=>{
    calls.push(method);
    if(method==='Runtime.evaluate')return {result:{objectId:'owned'}};
    if(method==='Runtime.callFunctionOn'){
      assert.ok(!params.functionDeclaration.includes('sensitive-text'));
      assert.equal(params.arguments[1].value.text,'sensitive-text');
      return {exceptionDetails:{}};
    }
  };
  await assert.rejects(client.deliverSidebar('setSnapshot',{text:'sensitive-text'}),/rejected/);
  assert.deepEqual(calls,['Runtime.evaluate','Runtime.callFunctionOn','Runtime.releaseObject']);
});

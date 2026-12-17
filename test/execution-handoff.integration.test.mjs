import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {threadHasBackingStorage} from '../lib/codex-model-proxy.mjs';
import {createExecutionRouter} from '../lib/execution-router.mjs';
import {startWorker} from '../lib/execution-worker.mjs';

// Opt in with the installed official CLI. Never inherit the caller's auth,
// model configuration or user history. Observe the actual outbound model input.
const binary=process.env.AIYOU_TEST_CODEX_CLI;
for(const historyMode of ['legacy','paginated']){
  test('official stdio handoff preserves project, section and context: '+historyMode,
    {skip:!binary && 'Set AIYOU_TEST_CODEX_CLI to the official CLI',timeout:45000},async t=>{
      const temp=await realpath(await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(),'aiyou-handoff-')));
      const sent=[],completed=new Set(),profiles={};
      let router,selected,notify;
      const server=createServer(async(req,res)=>{
        if(!req.url.endsWith('/responses')){res.writeHead(404);res.end();return;}
        const chunks=[];
        for await(const buf of req)chunks.push(buf);
        let data=Buffer.concat(chunks);
        if(req.headers['content-encoding']==='zstd'){
          const {zstdDecompressSync}=await import('node:zlib');
          data=zstdDecompressSync(data);
        }
        sent.push({account:req.url.split('/')[1],input:data.toString()});
        const id='response_'+randomUUID();
        const events=[
          {type:'response.created',response:{id,status:'in_progress'}},
          {type:'response.output_item.done',item:{type:'message',role:'assistant',id:'msg_'+randomUUID(),
            phase:'final_answer',content:[{type:'output_text',text:'retained_response_'+sent.length}]}},
          {type:'response.completed',response:{id,status:'completed',output:[]}},
        ];
        res.writeHead(200,{'content-type':'text/event-stream'});
        for(const event of events)res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
        res.end();
      });
      t.after(async()=>{
        router?.close();
        for(const w of Object.values(profiles))w.close();
        server.closeAllConnections();server.close();
        await rm(temp,{recursive:true,force:true,maxRetries:3});
      });
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
      const forward=m=>{if(m.method==='turn/completed' && m.params.turn.status==='completed')completed.add(m.params.turn.id);};
      for(const id of ['A','B']){
        const home=path.join(temp,id);
        await mkdir(home);
        await writeFile(path.join(home,'config.toml'),[
          'model_provider="localtest"','model="gpt-5.4"','[model_providers.localtest]','name="localtest"',
          'base_url="http://127.0.0.1:'+server.address().port+'/'+id+'/v1"','wire_api="responses"',
          'requires_openai_auth=false','supports_websockets=false',
        ].join('\n'));
        profiles[id]=await startWorker({binary,master:temp,profile:{id,codexHome:home},
          env:{HOME:temp,USERPROFILE:temp,PATH:process.env.PATH},
          emit:m=>{if(id==='B')notify?.(id,m);else if(router?.notification(m))forward(m);}});
      }
      router=createExecutionRouter({provider:'localtest',native:profiles.A.call,host:{request:profiles.A.call,notification:()=>true},
        write:forward,isPersisted:threadHasBackingStorage,accountsFactory:({emit})=>{
          notify=emit;
          return {get selection(){return selected;},target:async s=>s==='B'?{key:s,worker:profiles.B}:null,close(){}};
        }});
      const rpc=router.request;
      const {project}=await rpc('project/create',{name:'Fixture',idempotencyKey:randomUUID(),roots:[{path:temp}]});
      const {section}=await rpc('threadSection/create',{name:'Fixture section'});
      const {thread}=await rpc('thread/start',{cwd:temp,projectId:project.id,historyMode,approvalPolicy:'never',sandbox:'read-only'});
      const threadId=thread.id;
      await rpc('thread/section/move',{threadId,sectionId:section.id});
      const initial=(await rpc('thread/read',{threadId,includeTurns:false})).thread;
      assert.ok(initial.section);
      const order=historyMode==='legacy'?['B','A','B']:['A','B','A'];
      for(const [i,id] of order.entries()){
        selected=id;
        const {turn}=await rpc('turn/start',{threadId,input:[{type:'text',text:'marker_index_'+i}]});
        for(let k=0;k<200 && !completed.has(turn.id);k++)await delay(40);
        assert.ok(completed.has(turn.id));
        const {thread:after}=await rpc('thread/read',{threadId,includeTurns:true});
        assert.equal(after.id,threadId);
        assert.equal(after.path,initial.path);
        assert.deepEqual(after.section,initial.section);
        assert.equal(after.projectId,project.id);
        assert.equal(after.turns.length,i+1);
        assert.equal(sent.length,i+1);
        assert.equal(sent[i].account,id);
        for(let n=0;n<=i;n++)assert.ok(sent[i].input.includes('marker_index_'+n));
        if(i)assert.ok(sent[i].input.includes('retained_response_'+i));
      }
    });
}

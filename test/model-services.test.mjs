import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, mkdir, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createModelServices} from '../lib/model-services/registry.mjs';
import {createModelServicesHandler} from '../lib/model-services/http.mjs';
const connection = (extra = {}) => ({id:'fixture-service',providerId:'custom',name:'Fixture service',baseUrl:'https://fixture.example',protocol:'openai-compatible',authType:'bearer',models:[{id:'image-fixture',name:'Fixture image',capabilities:['image']}],...extra});
async function fixture(t, extra = {}) {const home=await mkdtemp(path.join(os.tmpdir(),'aiyou-model-services-'));t.after(()=>rm(home,{recursive:true,force:true}));const calls=[],env={};return{home,env,calls,services:createModelServices({home,env,consumers:['fixture-hub','fixture-editor'].map(id => ({
  id, name:id, integration:'runtime', capabilities:['image'], protocols:['openai-compatible']
})),fetcher:async(...args)=>{calls.push(args);throw Error('Unexpected network request');},...extra})};}

test('empty snapshots and resolution are read-only and never probe a provider',async t=>{
 const {home,services,calls}=await fixture(t);const state=await services.snapshot();assert.equal(state.revision,0);assert.equal(state.connections.length,0);assert.equal(await services.resolve({capability:'image',consumerId:'fixture-hub'}),null);assert.equal(calls.length,0);await assert.rejects(readFile(path.join(home,'.aiyou/model-services/connections.json')),{code:'ENOENT'});
});
test('one global binding resolves across consumers; keys stay only in the vault and rotations preserve in-flight references',async t=>{
 const{home,services,env,calls}=await fixture(t);const vault=path.join(home,'.codex/keys.md');await mkdir(path.dirname(vault),{recursive:true});await writeFile(vault,'## Existing user material\nUSER_EXISTING_KEY=fixture-existing-value\n## 禁用 七牛\n');
 let state=await services.request({action:'save-connection',expectedRevision:0,connection:connection(),apiKey:'fixture-secret-first'});const first=state.connections[0].credentialRef;
 state=await services.request({action:'set-defaults',expectedRevision:1,defaults:{image:{connectionId:'fixture-service',modelId:'image-fixture'}}});
 assert.equal((await services.resolve({capability:'image',consumerId:'fixture-hub'})).apiKey,'fixture-secret-first');assert.equal((await services.resolve({capability:'image',consumerId:'fixture-editor'})).connection.id,'fixture-service');
 assert.equal(JSON.stringify(state).includes('fixture-secret-first'),false);assert.equal((await readFile(path.join(home,'.aiyou/model-services/connections.json'),'utf8')).includes('fixture-secret-first'),false);assert.equal((await readFile(vault,'utf8')).includes('USER_EXISTING_KEY=fixture-existing-value'),true);
 state=await services.request({action:'save-connection',expectedRevision:2,connection:{id:'fixture-service'},apiKey:'fixture-secret-second'});const second=state.connections[0].credentialRef;assert.notEqual(second,first);assert.equal(await services.readCredential(first),'fixture-secret-first');assert.equal(await services.readCredential(second),'fixture-secret-second');
 env[second]='fixture-environment-key';assert.equal((await services.resolve({capability:'image',consumerId:'fixture-hub'})).apiKey,'fixture-environment-key');assert.equal((await services.snapshot()).connections[0].credentialSource,'environment');
 await assert.rejects(services.request({action:'delete-connection',expectedRevision:0,id:'fixture-service'}),{code:'MODEL_SERVICES_CONFLICT'});assert.equal(calls.length,0);
});
test('explicit incompatible bindings fail and unknown capabilities or secret metadata are not stored',async t=>{
 const {services}=await fixture(t);let state=await services.request({action:'save-connection',expectedRevision:0,connection:connection({protocol:'google-genai'}),apiKey:'fixture-secret-value'});
 state=await services.request({action:'set-defaults',expectedRevision:state.revision,defaults:{image:{connectionId:'fixture-service',modelId:'image-fixture'}}});await assert.rejects(services.resolve({capability:'image',consumerId:'fixture-hub'}),{code:'MODEL_SERVICES_INCOMPATIBLE'});
 await assert.rejects(services.request({action:'save-connection',expectedRevision:2,connection:connection({baseUrl:'https://qbox.invalid'})}),{code:'MODEL_SERVICES_INVALID'});
 await assert.rejects(services.request({action:'save-connection',expectedRevision:2,connection:connection({models:[{id:'image-fixture',capabilities:['image'],request:{headers:{Authorization:'secret-value'}}}]})}),{code:'MODEL_SERVICES_INVALID'});
 await assert.rejects(services.request({action:'set-defaults',expectedRevision:2,defaults:{image:{connectionId:'fixture-service',modelId:''}}}),{code:'MODEL_SERVICES_INVALID'});
 assert.equal((await services.snapshot()).revision,2);
});
async function childSave(options,payload){
 const module=new URL('../lib/model-services/registry.mjs',import.meta.url).href,script=`import{createModelServices}from ${JSON.stringify(module)};let input='';for await(const part of process.stdin)input+=part;const{options,payload}=JSON.parse(input);try{const result=await createModelServices({...options,env:{}}).request(payload);console.log(JSON.stringify({ok:true,revision:result.revision}));}catch(error){console.log(JSON.stringify({ok:false,code:error.code}));}`;
 return new Promise((resolve,reject)=>{const child=spawn(process.execPath,['--input-type=module','-e',script],{stdio:['pipe','pipe','pipe']});let output='';child.stdout.on('data',value=>output+=value);child.stderr.resume();child.once('error',reject);child.once('close',()=>{try{resolve(JSON.parse(output));}catch(error){reject(error);}});child.stdin.end(JSON.stringify({options,payload}));});
}
test('cross-process expected revisions serialize writes, and a shared keys vault preserves independent registry appends',async t=>{
 const {home,services}=await fixture(t),payload={action:'save-connection',expectedRevision:0,connection:connection(),apiKey:'fixture-child-secret'};
 const result=await Promise.all([childSave({home},payload),childSave({home},payload)]);assert.equal(result.filter(row=>row.ok).length,1);assert.equal(result.find(row=>!row.ok).code,'MODEL_SERVICES_CONFLICT');assert.equal((await services.snapshot()).connections.length,1);
 const keyFile=path.join(home,'.codex/keys.md');const others=await Promise.all(['a','b'].map(id=>childSave({home,configRoot:path.join(home,id),keyFile},{...payload,connection:connection({id:'service-'+id}),apiKey:'fixture-other-'+id})));assert.equal(others.every(row=>row.ok),true);const stored=await readFile(keyFile,'utf8');assert.equal(stored.includes('fixture-child-secret'),true);assert.equal(stored.includes('fixture-other-a'),true);assert.equal(stored.includes('fixture-other-b'),true);
});
test('model discovery is a single explicit GET with bounded redacted results, never a generation or save',async t=>{
 const calls=[],{services}=await fixture(t,{fetcher:async(url,options)=>{calls.push({url,method:options.method});return new Response(JSON.stringify({data:[{id:'image-fixture',capabilities:['image']}]}),{status:200});}});
 await services.request({action:'save-connection',expectedRevision:0,connection:connection(),apiKey:'fixture-discovery-secret'});assert.equal(calls.length,0);
 const result=await services.request({action:'discover-models',expectedRevision:1,id:'fixture-service'});assert.equal(result.models[0].id,'image-fixture');assert.equal(JSON.stringify(result).includes('fixture-discovery-secret'),false);assert.deepEqual(calls,[{url:'https://fixture.example/v1/models',method:'GET'}]);assert.equal((await services.snapshot()).revision,1);
});
test('GET metadata and UI routes remain distinct; authenticated host can mount HTTP without exposing backend secrets',async t=>{
 const {home,services}=await fixture(t);await services.request({action:'save-connection',expectedRevision:0,connection:connection(),apiKey:'fixture-http-secret'});const root=path.join(home,'public');await mkdir(root);await writeFile(path.join(root,'index.html'),'<title>Shared model services</title>');
 const handler=createModelServicesHandler({modelServices:services,basePath:'/model-services',staticRoot:root}),server=createServer((req,res)=>{void handler(req,res,new URL(req.url,'http://fixture'));});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));const origin='http://127.0.0.1:'+server.address().port;
 const state=await(await fetch(origin+'/model-services/')).json();assert.equal(state.ok,true);assert.equal(state.value.connections[0].configured,true);assert.equal(JSON.stringify(state).includes('fixture-http-secret'),false);assert.match(await(await fetch(origin+'/model-services/ui/')).text(),/Shared model services/);
 const response=await fetch(origin+'/model-services/api',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'resolve',capability:'image',consumerId:'fixture-hub'})});assert.equal(response.status,400);assert.equal((await response.text()).includes('fixture-http-secret'),false);
});
test('trusted plugins register capability adapters without overriding builtins or exposing registration over HTTP',async t=>{
 const descriptor={id:'future-editor',name:'Future editor',integration:'runtime',capabilities:['image'],protocols:['openai-compatible'],capabilityProtocols:{image:['openai-compatible']},adapterConstraints:{image:{'openai-compatible':{modelIds:['image-fixture'],authTypes:['bearer']}}}};
 const {home,services}=await fixture(t);await services.request({action:'save-connection',expectedRevision:0,connection:connection(),apiKey:'fixture-plugin-key'});await services.request({action:'set-defaults',expectedRevision:1,defaults:{image:{connectionId:'fixture-service',modelId:'image-fixture'}}});
 const dispose=services.registerConsumer(descriptor);assert.equal((await services.resolve({capability:'image',consumerId:'future-editor'})).apiKey,'fixture-plugin-key');assert.equal((await services.snapshot()).consumers.find(row=>row.id==='future-editor').requestVerified,false);
 assert.throws(()=>services.registerConsumer({...descriptor,id:'arena'}),{code:'MODEL_SERVICES_CONSUMER_CONFLICT'});assert.throws(()=>services.registerConsumer(descriptor),{code:'MODEL_SERVICES_CONSUMER_CONFLICT'});assert.throws(()=>services.registerConsumer({...descriptor,id:'malformed',protocols:['unimplemented']}),{code:'MODEL_SERVICES_INVALID'});
 dispose();dispose();await assert.rejects(services.resolve({capability:'image',consumerId:'future-editor'}),{code:'MODEL_SERVICES_INCOMPATIBLE'});
 const another=createModelServices({home,env:{},consumers:[descriptor]});assert.equal((await another.snapshot()).consumers.some(row=>row.id==='future-editor'),true);
 await assert.rejects(services.request({action:'register-consumer',descriptor}),{code:'MODEL_SERVICES_INVALID'});
 const unimplemented=(await services.snapshot()).consumers.find(row=>row.id==='arena');assert.equal(unimplemented.status,'declared');await assert.rejects(services.resolve({capability:'image',consumerId:'arena'}),{code:'MODEL_SERVICES_INCOMPATIBLE'});
});
test('connection-only setup, vault rotation and corrupt metadata preserve user files without leaking discovery echoes',async t=>{
 const {home,services}=await fixture(t,{fetcher:async()=>new Response(JSON.stringify({data:[{id:'fixture-echo-secret',name:'fixture-echo-secret',capabilities:['image']}]}))});
 let state=await services.request({action:'save-connection',expectedRevision:0,connection:connection({models:[]}),apiKey:'fixture-echo-secret'});assert.equal(state.connections[0].configured,true);assert.equal(state.connections[0].models.length,0);assert.equal((await services.snapshot()).revision,1);
 state=await services.request({action:'save-connection',expectedRevision:1,connection:connection()});const discovered=await services.request({action:'discover-models',expectedRevision:2,id:'fixture-service'});assert.equal(discovered.models.length,0);assert.equal(JSON.stringify(discovered).includes('fixture-echo-secret'),false);
 const file=path.join(home,'.aiyou/model-services/connections.json'),before=await readFile(file,'utf8'),invalid=JSON.parse(before);invalid.connections[0].authHeader='Cookie';await writeFile(file,JSON.stringify(invalid));
 await assert.rejects(services.snapshot(),{code:'MODEL_SERVICES_STORAGE'});await assert.rejects(services.request({action:'delete-connection',expectedRevision:2,id:'fixture-service'}),{code:'MODEL_SERVICES_STORAGE'});assert.equal((await readFile(file,'utf8')),JSON.stringify(invalid));
});

test('future module host declarations are validated, normalized and enforced only by trusted constructor identity',async t=>{
 const{home,env}=await fixture(t);const descriptor={id:'fixture-native-consumer',name:'Future native module',integration:'runtime',capabilities:['chat'],protocols:['openai-compatible'],hosts:['third-host','third-host']};
 const a=createModelServices({home,env,hostId:'third-host',consumers:[descriptor]}),b=createModelServices({home,env,hostId:'codex',consumers:[descriptor]});
 assert.deepEqual((await a.snapshot()).consumers.find(row=>row.id===descriptor.id).hosts,['third-host']);assert.equal((await b.snapshot()).consumers.some(row=>row.id===descriptor.id),false);
 await assert.rejects(b.resolve({capability:'chat',consumerId:descriptor.id}),{code:'MODEL_SERVICES_INCOMPATIBLE'});assert.equal(await a.resolve({capability:'chat',consumerId:descriptor.id}),null);
 for(const hosts of [[],['*'],['bad host'],[7],null,'codex'])assert.throws(()=>createModelServices({home,env,consumers:[{...descriptor,hosts}]}),{code:'MODEL_SERVICES_INVALID'});
 for(const hostId of ['',null,'bad host','*',7])assert.throws(()=>createModelServices({home,env,hostId}),{code:'MODEL_SERVICES_INVALID'});
});

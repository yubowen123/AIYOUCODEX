import {createRequire} from 'node:module';
const {normalizeModelCatalog}=createRequire(import.meta.url)('./providers/aiyouplus-provider-registry.cjs');
/** Shared user registry -> existing canvas transport vocabulary. Secrets only
 * appear on a resolved backend call, never in publicConfig or stored jobs. */
export const CANVAS_GLOBAL_PROTOCOLS=Object.freeze(['openai-compatible','anthropic','minimax-native','custom']);
const protocols={'openai-compatible':'openai-compatible',anthropic:'anthropic-messages','minimax-native':'minimax-native',custom:'http-json'};
const capabilities={chat:'chat',image:'image',video:'video',audio:'tts',music:'music'};
const kinds={chat:'chat',vision:'chat',image:'image',video:'video',tts:'audio',music:'music'};
const fail=message=>Object.assign(Error(message),{code:'MODEL_SERVICES_INCOMPATIBLE'});
export const sharedProvider=id=>'shared_'+id;
export const sharedConnection=id=>typeof id==='string'&&id.startsWith('shared_')?id.slice(7):null;
export const sharedCapability=kind=>capabilities[kind];
export function connectionProfile(connection,{revision=0,model}={}){
 if(!protocols[connection.protocol])throw fail('全局服务协议尚未接入画布，未切回旧通道');
 const catalog=[],seen=new Set();
 for(const item of connection.models||[])for(const capability of item.capabilities||[]){const kind=kinds[capability],key=item.id+'\0'+kind;if(!kind||seen.has(key))continue;seen.add(key);const limits=Object.fromEntries(['maxReferences','maskSupported','referencePurpose'].filter(key=>item.limits?.[key]!==undefined).map(key=>[key,item.limits[key]]));catalog.push({...structuredClone(item),...limits,kind});}
 const selected={};for(const item of catalog)if(!selected[item.kind])selected[item.kind]=item.id;if(model){for(const capability of model.capabilities||[]){const kind=kinds[capability];if(kind)selected[kind]=model.id;}}
 return{provider:sharedProvider(connection.id),name:connection.name,baseUrl:connection.baseUrl,protocol:protocols[connection.protocol],authType:connection.authType,authHeader:connection.authHeader,enabled:connection.enabled!==false,scope:'production',docsUrl:'',models:selected,modelCatalog:catalog,globalConnectionId:connection.id,globalRevision:revision,credentialRef:connection.credentialRef||null,configured:connection.configured,credentialManagedByGlobal:true};
}
export function profileConnection(profile,{id,providerId='custom'}={}){
 const models=new Map();
 for(const item of profile.modelCatalog||[]){const capability=sharedCapability(item.kind);if(!capability)continue;const previous=models.get(item.id);
  if(previous&&JSON.stringify(previous.request)!==JSON.stringify(item.request))throw fail('同一模型在不同能力下使用不同请求合同，请在全局配置中分别建立模型');
  const row={id:item.id,name:item.name||item.id,capabilities:[...new Set([...(previous?.capabilities||[]),capability])]};
  for(const key of ['request','response','polling','parameters','parameterSchema','description','family','aliases','inputModalities'])if(item[key]!==undefined)row[key]=structuredClone(item[key]);
  const limits={...(item.limits||{})};for(const key of ['maxReferences','maskSupported','referencePurpose'])if(item[key]!==undefined)limits[key]=item[key];if(Object.keys(limits).length)row.limits=limits;models.set(item.id,row);
 }
 const protocol=Object.entries(protocols).find(([,value])=>value===profile.protocol)?.[0];if(!protocol)throw fail('此旧服务协议不能写入统一配置，原配置保留');
 return{...(id?{id}:{}),providerId,name:profile.name,baseUrl:profile.baseUrl,protocol,authType:profile.authType,authHeader:profile.authHeader,enabled:profile.enabled,models:[...models.values()],capabilities:[...new Set([...models.values()].flatMap(row=>row.capabilities))]};
}
export async function resolveCanvasService(services,args,{metadataOnly=false,previous}={}){
 if(!services)return null;
 if(previous?.globalBinding){const saved=previous.globalBinding,profile=connectionProfile(saved.connection,{revision:saved.revision,model:saved.model});return{...profile,apiKey:metadataOnly||!saved.credentialRef?'':await services.readCredential(saved.credentialRef),globalBinding:structuredClone(saved)};}
 // A pre-existing legacy job retains its original provider; a new default
 // cannot silently change the polling identity of an already submitted task.
 if(previous)return null;
 const capability=args.capability||sharedCapability(args.kind);if(!capability)return null;
 const snapshot=await services.snapshot();
 // Capability defaults own new calls. Legacy renderer's single media provider
 // cannot accidentally override another capability's explicit global default.
 const defaultBinding=snapshot.defaults?.[capability]||(capability==='vision'?snapshot.defaults?.chat:undefined);
 const connectionId=args.connectionId||(capability==='vision'&&!snapshot.defaults?.vision?defaultBinding?.connectionId:undefined)||(!defaultBinding?sharedConnection(args.provider):undefined);
 if(metadataOnly&&connectionId){const snapshot=await services.snapshot(),connection=snapshot.connections.find(row=>row.id===connectionId);if(!connection?.enabled)throw fail('全局服务不存在或已停用');return connectionProfile(connection,{revision:snapshot.revision});}
 let modelId=args.model&&!['host','dsh-current'].includes(args.model)?args.model:capability==='vision'&&!snapshot.defaults?.vision?defaultBinding?.modelId:undefined;
 if(connectionId&&!modelId){const snapshot=await services.snapshot(),connection=snapshot.connections.find(row=>row.id===connectionId);modelId=snapshot.defaults?.[capability]?.connectionId===connectionId?snapshot.defaults[capability].modelId:connection?.models.find(row=>row.capabilities.includes(capability))?.id;}
 const resolved=await services.resolve({capability,consumerId:'canvas',...(connectionId?{connectionId}:{}),...(modelId?{modelId}:{}),protocols:['chat','vision'].includes(capability)?CANVAS_GLOBAL_PROTOCOLS.filter(p=>p!=='minimax-native'):CANVAS_GLOBAL_PROTOCOLS});if(!resolved)return null;
 if(resolved.connection.protocol==='custom'&&(!resolved.model?.request||!resolved.model?.response))throw fail('自定义画布模型需要明确的请求与响应合同，未猜测生成接口');
 const profile=connectionProfile({...resolved.connection,models:resolved.model?[resolved.model]:[]},{revision:resolved.revision,model:resolved.model});
 try{profile.modelCatalog=normalizeModelCatalog(profile.modelCatalog);}catch(error){throw fail('全局模型的画布请求映射无效：'+error.message);}
 return{...profile,apiKey:resolved.apiKey,globalBinding:{revision:resolved.revision,capability,connection:{...resolved.connection,models:resolved.model?[resolved.model]:[]},model:resolved.model,credentialRef:resolved.credentialRef}};
}

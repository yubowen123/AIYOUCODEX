// Stable plugin installation ID, new native editor transport. No Agent process,
// background editor, credentials or models are started during tool discovery.
import {readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';

export function windowsEndpoint(value){
  if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/movie-agent$/.test(value?.url)||!/^[a-f0-9]{64}$/.test(value?.token))throw Error('工程连接无效');
  return {url:value.url,headers:{Authorization:'Bearer '+value.token},scope:value.projectId};
}
async function endpoint(){
  return windowsEndpoint(JSON.parse(await readFile(path.join(os.homedir(),'.aiyoucodex','movie','codex-session.json'),'utf8')));
}
let sequence=0;
export function transport(connection){
  let session;
  return async(method,params={},timeout=600000)=>{
    const id=++sequence;
    const result=await fetch(connection.url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
      headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',...connection.headers,...(session?{'Mcp-Session-Id':session}:{})},
      body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
    if(!result.ok)throw Error('请在 AIYOUcodex 内重新打开剪辑工程。');
    session=result.headers.get('mcp-session-id')||session;
    const data=await result.json();
    if(data.id!==id||data.error||!data.result)throw Error(data.error?.message||'编辑器响应无效');
    return data.result;
  };
}
const hint='请在 AIYOUcodex 左侧打开内嵌 AIYOUMOVIE，并新建或选中工程。';
async function connect(){
  const target=await endpoint(),send=transport(target);
  // Generic health checks use tools/list without creating persistent client sessions.
  const catalog=await send('tools/list',{},3000);
  if(!catalog.tools?.some(t=>t.name==='get_project'))throw Error(hint);
  return {target,send,tools:catalog.tools};
}
const canPlan=tools=>['begin_edit_plan','submit_edit_plan','get_edit_plan_status'].every(name=>tools.some(tool=>tool.name===name));
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const tools=[
  {name:'movie_open',description:'Check the embedded AIYOUcodex movie workspace. Ask the user to open its sidebar and select a project when disconnected. Never launch another application.',inputSchema:schema()},
  {name:'movie_project',description:'Read the active project, available tool names and projectKey. Check the intended project with the user before changing it.',inputSchema:schema()},
  {name:'movie_tools',description:'Get native AIYOUMOVIE tool schemas, optionally filtered by name.',inputSchema:schema({names:{type:'array',items:{type:'string'}}})},
  {name:'movie_edit',description:'Call an advertised tool in the inspected project. Stage changes with begin_edit_plan and plan_id, submit_edit_plan once for native user confirmation. Only the user can approve. Read get_edit_plan_status to verify. Check user approval for exports, destructive edits and paid operations.',inputSchema:schema({projectKey:{type:'string'},name:{type:'string'},arguments:{type:'object'}},['projectKey','name','arguments'])},
];
const text=data=>({content:[{type:'text',text:JSON.stringify(data)}]});
export async function movieTool(name,args={},get=connect){

  const {target,send,tools}=await get().catch(()=>{throw Error(hint);});
  if(name==='movie_open')return text({connected:true,message:'已连接 AIYOUcodex 内嵌剪辑工作区。'});
  if(name==='movie_tools')return text(args.names?.length?tools.filter(t=>args.names.includes(t.name)):tools);
  if(!['movie_project','movie_edit'].includes(name))throw Error('未知操作');
  const read=()=>send('tools/call',{name:'get_project',arguments:{}});
  const info=await read();
  if(info.isError)return info;
  const project=JSON.parse(info.content[0].text);
  const label=project.name||project.title;
  if(!label)throw Error('请先打开有名称的剪辑工程。');
  const projectKey=createHash('sha256').update(JSON.stringify([target.scope,label,target.url])).digest('hex').slice(0,24);
  if(name==='movie_project')return text({projectKey,project,tools:tools.map(t=>t.name)});
  if(args.projectKey!==projectKey)throw Error('工程已变化，请重新读取并确认。');
  if(!tools.some(t=>t.name===args.name))throw Error('当前编辑器未提供该工具。');
  if(!canPlan(tools)&&!['get_project','list_media','get_frame','list_looks'].includes(args.name))throw Error('请升级 AIYOUMOVIE 后再提交剪辑计划。旧版仅可查看工程。');
  return send('tools/call',{name:args.name,arguments:args.arguments});
}
export async function serve(){
  for await(const line of createInterface({input:process.stdin,crlfDelay:Infinity})){
    let request;try{request=JSON.parse(line);}catch{continue;}
    if(request?.id==null)continue;
    const response={jsonrpc:'2.0',id:request.id};
    switch(request.method){
      case 'initialize':response.result={protocolVersion:request.params?.protocolVersion||'2025-03-26',serverInfo:{name:'aiyoumovie',version:'1.2.0'},capabilities:{tools:{}}};break;
      case 'ping':response.result={};break;
      case 'tools/list':response.result={tools};break;
      case 'tools/call':
        try{response.result=await movieTool(request.params?.name,request.params?.arguments);}
        catch(error){response.result={...text(error.message||hint),isError:true};}
        break;
      default:response.error={code:-32601,message:'Method not found'};
    }
    process.stdout.write(JSON.stringify(response)+'\n');
  }
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await serve();

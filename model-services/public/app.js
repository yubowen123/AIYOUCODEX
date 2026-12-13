const LABELS = {chat:'对话 / LLM',image:'图片生成',video:'视频生成',tts:'语音合成',music:'音乐生成',transcription:'语音转写',vision:'视觉理解',stock:'素材检索',storage:'存储',network:'网络代理',tools:'工具服务'};
const MODEL_REQUIRED = new Set(['chat','image','video','tts','music','transcription','vision']);
const MODEL_METADATA = ['request','response','polling','parameters','parameterSchema','limits','description','family','aliases','inputModalities'];
const PROTOCOL_LABELS = {'openai-compatible':'OpenAI 兼容','openai':'OpenAI','responses':'Responses API','openai-responses':'Responses API','chat-completions':'Chat Completions','anthropic':'Anthropic 原生','gemini':'Google Gemini 原生','google-genai':'Google Gemini 原生','minimax-native':'MiniMax 原生','volcengine-native':'火山方舟原生','dashscope':'阿里云百炼原生','http-proxy':'HTTP 代理','s3-compatible':'S3 兼容存储','mcp-http':'HTTP MCP 工具','custom':'自定义请求映射'};
const THEME_TOKENS = new Set(['text','muted','link','success','danger','warning','bg','surface','panel','card','message','composer','control','menu','border','shadow','radius-control','radius-card','radius-message','space-message-x','space-message-y','font-family','font-size','line-height','space-stack','space-unit'].map(name=>'--aiyou-ui-'+name));
const params = new URLSearchParams(location.search);
const panelId = params.get('panelId') || '';
const state = {snapshot:null,drafts:new Map(),defaults:null,capability:'chat',selected:null,mode:'defaults',listMode:'connections',query:'',busy:false,destroyed:false,sequence:0,dirty:false,status:'',tone:'',discovery:new Map(),returnPending:false,navigationInitialized:false};
const app = document.getElementById('app');
let apiBase, loadController;
try {
  const url = new URL(params.get('apiBase') || '../', location.href);
  const here=new URL(location.href);
  if(url.protocol!==here.protocol || url.host!==here.host || !['http:','https:','dsh-app:','app:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Error('统一配置接口必须位于当前应用。');
  apiBase = url.href.replace(/\/$/,'');
} catch(error) { state.status=error.message; state.tone='error'; }
function ownedReturnTarget(raw) {
  if(!raw || !raw.startsWith('/') || raw.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(raw))return null;
  try {
    const current=new URL(location.href),target=new URL(raw,current);
    if(target.protocol!==current.protocol || target.host!==current.host || target.username || target.password || /%(?:2f|5c|00)/i.test(target.pathname))return null;
    const proxy=current.pathname.match(/^\/__codex_asset_console__\/[a-f0-9]{32,128}\//i)?.[0];
    const root=proxy || (current.pathname.startsWith('/aiyoucodex-dsh/')?'/aiyoucodex-dsh/':null);
    return root && target.pathname.startsWith(root) ? target.href : null;
  }catch{return null;}
}
const returnTarget=ownedReturnTarget(params.get('returnTo'));
const returnLabel=returnTarget?(params.get('returnLabel')||'返回上一页').slice(0,50):'返回设置';
function requestClose() {
  if(!returnTarget){post('close',{dirty:hasDirty()});return;}
  if(hasDirty()){state.returnPending=true;render();return;}
  location.assign(returnTarget);
}
function authDefaults(protocol) {
  return protocol==='anthropic'?{authType:'api-key',authHeader:'x-api-key'}:['gemini','google-genai'].includes(protocol)?{authType:'api-key',authHeader:'x-goog-api-key'}:{authType:'bearer',authHeader:'Authorization'};
}

function el(tag, attrs={}, children=[]) {
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(attrs)) {
    if(value===undefined || value===null)continue;
    if(key.startsWith('on'))node.addEventListener(key.slice(2).toLowerCase(),value);
    else if(key==='class')node.className=value;
    else if(key==='text')node.textContent=value;
    else if(key==='checked' || key==='disabled')node[key]=Boolean(value);
    else if(key==='value')node.value=value;
    else node.setAttribute(key,String(value));
  }
  for(const child of [children].flat(Infinity))if(child!==null && child!==undefined && child!==false)node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  return node;
}
function button(text, action, attrs={}) { return el('button',{type:'button',onclick:action,...attrs},text); }
function post(type, extra={}) {
  if(parent===window)return;
  parent.postMessage({type:'aiyou-model-services:'+type,...(panelId?{panelId}:{}),...extra},'*');
}
const clone = value=>JSON.parse(JSON.stringify(value));
const label = id=>state.snapshot?.categories.find(item=>item.id===id)?.label || LABELS[id] || id;
const protocolLabel = id=>PROTOCOL_LABELS[id] || '其他协议（'+id+'）';
const provider = id=>state.snapshot?.providers.find(item=>item.id===id);
const connection = id=>state.snapshot?.connections.find(item=>item.id===id);
const connectionKey = id=>'connection:'+id;
function models(value) {
  return (Array.isArray(value)?value:[]).filter(item=>item && typeof item.id==='string').map(item=>({id:item.id,name:typeof item.name==='string'?item.name:item.id,capabilities:Array.isArray(item.capabilities)?[...item.capabilities]:[],...Object.fromEntries(MODEL_METADATA.filter(key=>item[key]!==undefined).map(key=>[key,clone(item[key])]))}));
}
function normalizeSnapshot(value) {
  const snapshot=value?.snapshot || value;
  if(snapshot?.schemaVersion!==1 || snapshot.revision===undefined || !Array.isArray(snapshot.providers) || !Array.isArray(snapshot.connections) || !Array.isArray(snapshot.categories))throw Error('统一配置接口返回的数据格式不完整。');
  return {
    schemaVersion:1,revision:snapshot.revision,
    categories:snapshot.categories.filter(item=>item && typeof item.id==='string').map(item=>({id:item.id,label:item.label||LABELS[item.id]||item.id,group:item.group||'能力'})),
    providers:snapshot.providers.filter(item=>item && typeof item.id==='string').map(item=>({id:item.id,name:item.name||item.id,defaultBaseUrl:item.defaultBaseUrl||'',protocols:Array.isArray(item.protocols)?item.protocols:[],capabilities:Array.isArray(item.capabilities)?item.capabilities:[],credentialNames:Array.isArray(item.credentialNames)?item.credentialNames:Array.isArray(item.credentialHints)?item.credentialHints:[],credentials:(Array.isArray(item.credentials)?item.credentials:[]).filter(value=>typeof value.ref==='string').map(value=>({ref:value.ref,configured:value.configured===true,source:value.source||''})),description:item.description||''})),
    connections:snapshot.connections.filter(item=>item && typeof item.id==='string').map(item=>({id:item.id,providerId:item.providerId,name:item.name||item.id,baseUrl:item.baseUrl||'',protocol:item.protocol||'',authType:item.authType||'bearer',authHeader:item.authHeader||'',enabled:item.enabled!==false,credentialRef:item.credentialRef||null,configured:item.configured===true,credentialSource:item.credentialSource||'',capabilities:Array.isArray(item.capabilities)?[...item.capabilities]:[],models:models(item.models),updatedAt:item.updatedAt||''})),
    defaults:clone(snapshot.defaults||{}),
    consumers:(Array.isArray(snapshot.consumers)?snapshot.consumers:[]).map(item=>({id:item.id,name:item.name||item.id,capabilities:Array.isArray(item.capabilities)?item.capabilities:[],protocols:Array.isArray(item.protocols)?item.protocols:[],inherit:item.inherit,status:item.status,integration:item.integration,integrationNote:typeof item.integrationNote==='string'?item.integrationNote:'',bindings:(Array.isArray(item.bindings)?item.bindings:[]).map(value=>({capability:value.capability,connectionId:value.connectionId,modelId:value.modelId||'',configured:value.configured===true,compatible:value.compatible===true}))})),
  };
}
function editable(item) {
  return {providerId:item.providerId,name:item.name,baseUrl:item.baseUrl,protocol:item.protocol,authType:item.authType||'bearer',authHeader:item.authHeader||'',enabled:item.enabled!==false,credentialRef:item.credentialRef||null,capabilities:item.capabilities?.length?[...item.capabilities]:[...(provider(item.providerId)?.capabilities||[])],models:models(item.models)};
}
const stamp = value=>JSON.stringify(value);
function draftDirty(draft) { return draft.isNew&&!draft.pristineNew || stamp(draft.form)!==stamp(draft.originalForm) || Boolean(draft.apiKey) || draft.clearKey; }
function defaultsDirty() { return state.defaults && stamp(state.defaults.value)!==stamp(state.defaults.original); }
function hasDirty() { return Boolean(defaultsDirty() || [...state.drafts.values()].some(draftDirty)); }
function capabilities(item) {
  return [...new Set([...(item.capabilities||[]),...(item.models||[]).flatMap(model=>model.capabilities||[])])];
}
function supports(item,capability) { return capability==='all' || capabilities(item).includes(capability); }
function currentDraft() { return state.selected ? state.drafts.get(state.selected) : null; }
function isGlobalConflict(draft) { return Boolean(draft?.stale); }
function syncDirty() {
  const dirty=hasDirty();
  if(dirty!==state.dirty) { state.dirty=dirty; post('dirty',{dirty}); }
  app.querySelectorAll('[data-save-connection]').forEach(node=>node.disabled=state.busy || !currentDraft() || !draftDirty(currentDraft()) || isGlobalConflict(currentDraft()));
  app.querySelectorAll('[data-save-defaults]').forEach(node=>node.disabled=state.busy || !defaultsDirty() || state.defaults.stale);
  app.querySelectorAll('[data-dirty-message]').forEach(node=>node.textContent=dirty?'有未保存的修改':'');
  app.querySelectorAll('[data-discover]').forEach(node=>node.disabled=state.busy || !currentDraft() || currentDraft().isNew || draftDirty(currentDraft()));
}
function busy(value) {
  state.busy=value;
  app.querySelectorAll('[data-edit-control]').forEach(node=>node.disabled=value || node.dataset.permanentDisabled==='true');
  app.querySelectorAll('[data-refresh]').forEach(node=>node.disabled=value);
  syncDirty();
}
function setStatus(message='',tone='') {
  state.status=message;state.tone=tone;
  const node=app.querySelector('[data-global-status]');
  if(node){node.textContent=message;node.dataset.tone=tone;node.setAttribute('role',tone==='error'?'alert':'status');}
}
function safeError(error) {
  let text=error?.message || String(error);
  for(const draft of state.drafts.values())if(draft.apiKey)text=text.split(draft.apiKey).join('[凭证已隐藏]');
  return text;
}
async function request(action, data={}, revision=state.snapshot?.revision) {
  const response=await fetch(action?apiBase+'/api':apiBase,{method:action?'POST':'GET',cache:'no-store',...(action?{headers:{'content-type':'application/json'},body:JSON.stringify({action,expectedRevision:revision,...data})}:{signal:loadController?.signal})});
  let value;try{value=await response.json();}catch{throw Error(`配置服务返回了无法读取的数据（HTTP ${response.status}）。`);}
  if(!response.ok || value?.ok===false)throw Error(`HTTP ${response.status}：${typeof value?.error==='string'?value.error:value?.error?.message||'配置服务拒绝了本次操作。'}`);
  return value?.value ?? value;
}
function applySnapshot(value) {
  const next=normalizeSnapshot(value);
  for(const draft of state.drafts.values()) {
    const latest=next.connections.find(item=>item.id===draft.id);
    if(draft.isNew || !draftDirty(draft) || stamp(latest)===draft.originalStamp) { draft.baseRevision=next.revision;draft.stale=false; }
    else draft.stale=true;
  }
  if(!state.defaults || !defaultsDirty())state.defaults={value:clone(next.defaults),original:clone(next.defaults),baseRevision:next.revision,stale:false};
  else if(stamp(next.defaults)===stamp(state.defaults.original)){state.defaults.baseRevision=next.revision;state.defaults.stale=false;}
  else state.defaults.stale=true;
  state.snapshot=next;
  if(!state.navigationInitialized){
    state.navigationInitialized=true;
    state.capability=next.categories.some(item=>item.id==='chat')?'chat':next.categories[0]?.id||'chat';
    if(!next.connections.length && !state.selected && !state.drafts.size){
      state.listMode='providers';
      const first=next.providers.find(item=>item.capabilities.includes(state.capability));
      if(first)chooseProvider(first.id,false,true);
    }
  }
}
async function refresh() {
  if(!apiBase || state.busy)return;
  const sequence=++state.sequence;loadController?.abort();loadController=new AbortController();
  setStatus('正在读取共享配置…');
  try {
    const value=await request();if(state.destroyed || sequence!==state.sequence)return;
    const initial=!state.snapshot;applySnapshot(value);setStatus(initial?'':'配置已刷新，未调用模型。');render();
  }catch(error){if(state.destroyed || sequence!==state.sequence || error.name==='AbortError')return;setStatus(safeError(error),'error');if(!state.snapshot)render();}
}
function chooseConnection(id) {
  const saved=connection(id);if(!saved)return;
  const key=connectionKey(id);
  if(!state.drafts.has(key))state.drafts.set(key,{id,key,isNew:false,form:editable(saved),originalForm:editable(saved),originalStamp:stamp(saved),baseRevision:state.snapshot.revision,apiKey:'',clearKey:false,reveal:false,stale:false});
  state.selected=key;state.mode='connection';render();
}
function chooseProvider(id,force=false,pristineNew=false) {
  const entry=provider(id);if(!entry)return;
  const existing=!force&&[...state.drafts.values()].find(draft=>draft.isNew && draft.form.providerId===id);
  if(existing){state.selected=existing.key;state.mode='connection';render();return;}
  const protocol=entry.protocols[0]||'openai-compatible';
  const key='new:'+crypto.randomUUID(),form={providerId:id,name:entry.name,baseUrl:entry.defaultBaseUrl,protocol,...authDefaults(protocol),enabled:true,credentialRef:entry.credentials.find(item=>item.configured)?.ref||null,capabilities:[...entry.capabilities],models:[]};
  if(id==='deepseek') form.models.push({id:'deepseek-flash',name:'DeepSeek Flash',capabilities:['chat']});
  state.drafts.set(key,{key,isNew:true,pristineNew,form,originalForm:clone(form),originalStamp:null,baseRevision:state.snapshot.revision,apiKey:'',clearKey:false,reveal:false,stale:false});
  state.selected=key;state.mode='connection';render();syncDirty();
}
function selectCapability(id) { state.capability=id;state.mode='defaults';render(); }
function optionsSelect(options,value,onChange,attrs={}) {
  const select=el('select',{onchange:event=>onChange(event.target.value),...attrs});
  for(const option of options)select.append(el('option',{value:option.value,disabled:option.disabled},option.label));
  select.value=value;
  return select;
}
function field(text,control,hint='') { return el('label',{class:'ms-field'},[el('span',{class:'ms-field-label'},text),control,hint?el('small',{},hint):null]); }
function editAttrs(extra={}) { return {'data-edit-control':'',...extra}; }
function input(value,onChange,attrs={}) { return el('input',{type:'text',value,oninput:event=>{onChange(event.target.value);syncDirty();},...editAttrs(attrs)}); }
function badge(text,tone='') { return el('span',{class:'ms-badge','data-tone':tone},text); }
function categoryOptions() { return [{value:'all',label:'全部能力'},...state.snapshot.categories.map(item=>({value:item.id,label:item.label}))]; }
function filteredConnections() { const needle=state.query.trim().toLowerCase();return state.snapshot.connections.filter(item=>supports(item,state.capability)&&(!needle || [item.name,provider(item.providerId)?.name,item.baseUrl].join(' ').toLowerCase().includes(needle))); }
function filteredProviders() { const needle=state.query.trim().toLowerCase();return state.snapshot.providers.filter(item=>(state.capability==='all'||item.capabilities.includes(state.capability))&&(!needle || [item.name,item.description].join(' ').toLowerCase().includes(needle))); }
function renderCapabilities() {
  const nav=app.querySelector('[data-capabilities]');nav.replaceChildren();
  nav.append(button('全部能力',()=>selectCapability('all'),{class:'ms-capability','aria-selected':state.capability==='all','data-capability':'all'}));
  let previous;
  for(const entry of state.snapshot.categories){if(entry.group!==previous){nav.append(el('p',{class:'ms-group-label'},entry.group));previous=entry.group;}nav.append(button(entry.label,()=>selectCapability(entry.id),{class:'ms-capability','aria-selected':state.capability===entry.id,'data-capability':entry.id}));}
}
function renderConnectionList() {
  const list=app.querySelector('[data-connection-list]');list.replaceChildren();
  const entries=state.listMode==='providers'?filteredProviders():filteredConnections();
  if(!entries.length)list.append(el('p',{class:'ms-list-empty'},state.listMode==='providers'?'此能力暂无已登记的服务商。':'还没有匹配的连接，可在“服务商”中添加。'));
  for(const entry of entries) {
    const isProvider=state.listMode==='providers';
    const active=state.mode==='connection' && (isProvider?currentDraft()?.isNew && currentDraft().form.providerId===entry.id:state.selected===connectionKey(entry.id));
    const row=button('',()=>isProvider?chooseProvider(entry.id):chooseConnection(entry.id),{class:'ms-connection','data-provider':isProvider?entry.id:null,'data-connection':isProvider?null:entry.id,'aria-current':Boolean(active)});
    row.append(el('div',{class:'ms-connection-title'},[el('strong',{},entry.name),isProvider?null:el('span',{class:'ms-dot','data-configured':entry.enabled&&(entry.configured||entry.authType==='none')})]));
    row.append(el('small',{},isProvider?entry.capabilities.map(label).join(' · '):`${provider(entry.providerId)?.name||entry.providerId} · ${entry.enabled?(entry.authType==='none'?'无需凭证':entry.configured?'凭证已保存':'未配置凭证'):'已停用'}`));
    if(!isProvider && state.drafts.has(connectionKey(entry.id)) && draftDirty(state.drafts.get(connectionKey(entry.id))))row.append(el('small',{},'● 未保存修改'));
    list.append(row);
  }
}
function renderMobile() {
  const target=app.querySelector('[data-mobile-controls]');target.replaceChildren();
  target.append(field('能力',optionsSelect(categoryOptions(),state.capability,selectCapability,{'aria-label':'选择能力'})));
  const select=el('select',{'aria-label':'选择连接或服务商',onchange:event=>{const value=event.target.value;if(value.startsWith('connection:'))chooseConnection(value.slice(11));else if(value.startsWith('provider:'))chooseProvider(value.slice(9));else{state.mode='defaults';render();}}});
  select.append(el('option',{value:''},'默认路由'));
  const connections=el('optgroup',{label:'已有连接'}),providers=el('optgroup',{label:'添加服务商'});
  for(const item of filteredConnections())connections.append(el('option',{value:'connection:'+item.id},item.name));
  for(const item of filteredProviders())providers.append(el('option',{value:'provider:'+item.id},item.name));
  select.append(connections,providers);select.value=state.mode==='connection'?(currentDraft()?.isNew?'provider:'+currentDraft().form.providerId:state.selected):'';
  target.append(el('label',{class:'ms-mobile-connection'},[el('span',{},'连接 / 服务商'),select]));
}
function snapshotCompatibleConnections(capability) { return state.snapshot.connections.filter(item=>item.enabled && supports(item,capability)); }
function modelChoices(item,capability) { return (item?.models||[]).filter(model=>!model.capabilities.length || model.capabilities.includes(capability)); }
function renderConsumers(target) {
  const card=el('section',{class:'ms-card','aria-label':'插件共享配置状态'});card.append(el('h3',{},'插件共享状态'));
  const entries=state.snapshot.consumers.filter(item=>state.capability==='all'||item.capabilities.includes(state.capability));
  if(!entries.length)card.append(el('p',{class:'ms-routing-note'},'当前能力尚无插件适配回读。配置仍可保存，连接状态不会冒充实际调用结果。'));
  for(const item of entries) {
    const status=typeof item.status==='string'?item.status:typeof item.status?.message==='string'?item.status.message:'尚未核验';
    const statusLabels={'ready':'共享配置可用','inherited':'已继承共享配置','configured':'共享配置已登记','declared':'待适配','unbound':'尚未设置默认','incompatible':'能力或协议不兼容','credential-required':'需要配置凭证','unsupported-protocol':'协议不支持','unsupported':'当前适配不支持','adapter-required':'等待适配','unavailable':'尚未连接','unknown':'尚未核验'};
    const declared=status==='declared'||item.integration==='declared';
    const visibleBindings=item.bindings.filter(value=>state.capability==='all'||value.capability===state.capability);
    card.append(el('div',{class:'ms-consumer','data-consumer':item.id},[
      el('div',{class:'ms-consumer-title'},[el('strong',{},item.name),el('span',{},declared?'待适配':statusLabels[status]||status)]),
      el('p',{},`${declared?'尚未接入全局连接':item.inherit===true?(status==='inherited'?'继承全局连接':'支持共享配置'):typeof item.inherit==='string'?item.inherit:'继承状态未确认'} · ${item.capabilities.map(label).join(' / ')||'未声明能力'}`),
      declared||item.integrationNote?el('p',{},(declared?'当前仅登记能力，尚未实际接入共享配置。':'')+item.integrationNote):null,
      item.protocols.length?el('p',{},`支持协议：${item.protocols.map(protocolLabel).join('、')}`):null,
      ...(declared?[]:visibleBindings).map(value=>{const selected=connection(value.connectionId),unsupported=selected&&!item.protocols.includes(selected.protocol);return el('p',{},`${label(value.capability)} → ${selected?.name||value.connectionId}${value.modelId?' / '+value.modelId:''} · ${unsupported?'协议不支持':value.compatible?'配置匹配':'能力或连接不匹配'}`);}),
    ]));
  }
  target.append(card);
}
function staleNotice(draft,rebase) {
  if(!draft.stale)return null;
  return el('section',{class:'ms-card'},[el('p',{class:'ms-error'},'后台配置已有变化。当前草稿保留，请先核对最新配置。'),button('保留草稿，采用当前版本',()=>{rebase();renderEditor();},{class:'ms-link'}),el('small',{},'仅更新保存版本；仍需点击保存才会写入。')]);
}
function renderDefaults(target) {
  target.append(el('div',{class:'ms-detail-heading'},[el('div',{},[el('h2',{},state.capability==='all'?'默认路由':label(state.capability)+' · 默认路由'),el('p',{},'先添加连接，再选择各能力的默认模型。')])]));
  const stale=staleNotice(state.defaults,()=>{state.defaults.original=clone(state.snapshot.defaults);state.defaults.baseRevision=state.snapshot.revision;state.defaults.stale=false;});if(stale)target.append(stale);
  const card=el('section',{class:'ms-card'});
  const categories=state.snapshot.categories.filter(item=>state.capability==='all'||item.id===state.capability);
  for(const entry of categories) {
    const chosen=state.defaults.value[entry.id]||{connectionId:'',modelId:''},item=connection(chosen.connectionId),row=el('section',{class:'ms-default-row','data-default-capability':entry.id});if(state.capability==='all')row.append(el('h3',{},entry.label));
    const available=snapshotCompatibleConnections(entry.id),connectionOptions=[{value:'',label:'未设置共享默认'},...available.map(item=>({value:item.id,label:item.name}))];
    if(chosen.connectionId && !available.some(item=>item.id===chosen.connectionId))connectionOptions.push({value:chosen.connectionId,label:(item?.name||chosen.connectionId)+'（当前不可用）',disabled:true});
    const select=optionsSelect(connectionOptions,chosen.connectionId,value=>{state.defaults.value[entry.id]={connectionId:value,modelId:''};renderEditor();syncDirty();},editAttrs({'aria-label':entry.label+'默认连接'}));
    const grid=el('div',{class:'ms-grid'},[field('连接',select)]);
    if(MODEL_REQUIRED.has(entry.id)) {
      const choices=[{value:'',label:item?'请选择模型':'先选择连接'},...modelChoices(item,entry.id).map(model=>({value:model.id,label:model.name===model.id?model.id:`${model.name} · ${model.id}`}))];
      if(chosen.modelId&&!choices.some(option=>option.value===chosen.modelId))choices.push({value:chosen.modelId,label:chosen.modelId+'（不在当前目录）'});
      grid.append(field('模型',optionsSelect(choices,chosen.modelId,value=>{if(!chosen.connectionId)return;state.defaults.value[entry.id]={connectionId:chosen.connectionId,modelId:value};syncDirty();},editAttrs({'aria-label':entry.label+'默认模型','data-permanent-disabled':!item,disabled:!item})),item&&!modelChoices(item,entry.id).length?'请在连接详情中添加模型或读取目录。':''));
    }
    row.append(grid);card.append(row);
  }
  target.append(card);renderConsumers(target);
  target.append(el('div',{class:'ms-actions'},[el('small',{'data-dirty-message':''}),button('取消修改',()=>{state.defaults={value:clone(state.snapshot.defaults),original:clone(state.snapshot.defaults),baseRevision:state.snapshot.revision,stale:false};renderEditor();syncDirty();},editAttrs()),button('保存默认路由',saveDefaults,{class:'ms-primary','data-save-defaults':'','data-edit-control':''})]));
}
function renderModelList(container,draft) {
  const entries=draft.form.models;
  if(!entries.length)container.append(el('p',{class:'ms-routing-note'},'可先保存连接，再添加模型或读取目录。'));
  entries.forEach((model,index)=>{
    const card=el('section',{class:'ms-model','data-model-index':index});
    const remove=button('移除',()=>{entries.splice(index,1);renderEditor();syncDirty();},{class:'ms-remove','aria-label':'移除模型 '+(model.id||String(index+1)),'data-edit-control':''});
    card.append(el('div',{class:'ms-grid'},[field('模型 ID',input(model.id,value=>model.id=value,{'aria-label':'模型 ID '+(index+1),spellcheck:'false'})),field('显示名称',input(model.name,value=>model.name=value,{'aria-label':'模型名称 '+(index+1)})),remove]));
    const supported=[...new Set([...(provider(draft.form.providerId)?.capabilities||[]),...model.capabilities])];
    const details=el('details',{},[el('summary',{},'适用能力：'+(model.capabilities.map(label).join('、')||'尚未指定'))]);
    const checks=el('div',{class:'ms-model-capabilities'});
    for(const id of supported)checks.append(el('label',{class:'ms-check'},[el('input',{type:'checkbox',checked:model.capabilities.includes(id),...editAttrs(),onchange:event=>{model.capabilities=event.target.checked?[...new Set([...model.capabilities,id])]:model.capabilities.filter(value=>value!==id);details.querySelector('summary').textContent='适用能力：'+(model.capabilities.map(label).join('、')||'尚未指定');syncDirty();}}),label(id)]));
    details.append(checks);card.append(details);container.append(card);
    const advanced=el('details',{},[el('summary',{},'高级请求映射（可选）')]);
    const metadata=Object.fromEntries(MODEL_METADATA.filter(key=>model[key]!==undefined).map(key=>[key,model[key]]));
    advanced.append(field('请求、响应与参数 JSON',el('textarea',{rows:7,spellcheck:'false',maxlength:32000,'aria-label':'模型高级映射 '+(index+1),...editAttrs(),oninput:event=>{model._advancedText=event.target.value;syncDirty();}},model._advancedText??JSON.stringify(metadata,null,2)),'保留已有请求与响应映射；仅填写结构和参数，Key 由共享连接注入。'));
    card.append(advanced);
  });
}
function renderDiscovery(target,draft) {
  const result=state.discovery.get(draft.key);if(!result)return;
  const section=el('div',{class:'ms-discovery'},[el('h3',{},`读取到 ${result.models.length} 个模型`),el('p',{class:'ms-routing-note'},'目录读取不会保存，也不代表生成或账号额度已验证。选择后只加入当前草稿。')]);
  const list=el('div',{class:'ms-discovery-list'});
  for(const model of result.models)list.append(el('label',{class:'ms-check'},[el('input',{type:'checkbox',checked:result.selected.has(model.id),...editAttrs(),onchange:event=>event.target.checked?result.selected.add(model.id):result.selected.delete(model.id)}),`${model.name||model.id}${model.name&&model.name!==model.id?' · '+model.id:''}`]));
  section.append(list,button('加入所选模型',()=>{const ids=new Set(draft.form.models.map(item=>item.id));for(const item of result.models)if(result.selected.has(item.id)&&!ids.has(item.id)){draft.form.models.push({...clone(item),capabilities:item.capabilities.length?item.capabilities:[...(provider(draft.form.providerId)?.capabilities||[])]});ids.add(item.id);}state.discovery.delete(draft.key);renderEditor();syncDirty();},editAttrs()));target.append(section);
}
function renderConnection(target,draft) {
  const form=draft.form,owner=provider(form.providerId),saved=connection(draft.id);
  target.append(el('div',{class:'ms-detail-heading'},[el('div',{},[el('h2',{},draft.isNew?'新增共享连接':form.name),el('p',{},owner?.description||'一次保存连接，多种能力共用凭证。')])]));
  const stale=staleNotice(draft,()=>{draft.originalStamp=stamp(connection(draft.id));draft.baseRevision=state.snapshot.revision;draft.stale=false;});if(stale)target.append(stale);
  const editor=el('form',{'data-connection-form':'',onsubmit:event=>{event.preventDefault();void saveConnection();}});
  const settings=el('section',{class:'ms-card'});
  const enabled=el('label',{class:'ms-check ms-enabled'},[el('input',{type:'checkbox',checked:form.enabled,...editAttrs(),onchange:event=>{form.enabled=event.target.checked;syncDirty();},'aria-label':'启用此连接'}),'启用此连接']);
  const statuses=el('div',{class:'ms-badges'},[enabled,badge(form.authType==='none'?'无需凭证':saved?.configured?'凭证已保存':'尚未保存凭证'),badge('调用未验证')]);
  settings.append(statuses);
  settings.append(el('div',{class:'ms-grid'},[
    field('连接名称',input(form.name,value=>form.name=value,{'aria-label':'连接名称',required:'',maxlength:100})),
    field('服务商',optionsSelect(state.snapshot.providers.map(item=>({value:item.id,label:item.name})),form.providerId,value=>{const selected=provider(value);form.providerId=value;form.baseUrl=selected?.defaultBaseUrl||'';form.protocol=selected?.protocols[0]||'openai-compatible';Object.assign(form,authDefaults(form.protocol));form.capabilities=[...(selected?.capabilities||[])];form.credentialRef=selected?.credentials.find(item=>item.configured)?.ref||null;renderConnectionList();renderMobile();renderEditor();syncDirty();},editAttrs({'aria-label':'服务商','data-permanent-disabled':!draft.isNew,disabled:!draft.isNew}))),
  ]));
  settings.append(field('API 服务地址',input(form.baseUrl,value=>form.baseUrl=value,{'aria-label':'API 服务地址',type:'url',placeholder:owner?.defaultBaseUrl||'https://…',spellcheck:'false'}),'填写 API 前缀，保存时不会测试连接。'));
  const protocols=[...new Set([...(owner?.protocols||[]),form.protocol].filter(Boolean))];
  settings.append(el('div',{class:'ms-grid'},[
    field('接口协议',optionsSelect(protocols.map(id=>({value:id,label:protocolLabel(id)})),form.protocol,value=>{form.protocol=value;if(draft.isNew){Object.assign(form,authDefaults(value));renderEditor();}syncDirty();},editAttrs({'aria-label':'接口协议'}))),
    field('认证方式',optionsSelect([{value:'bearer',label:'Bearer Token'},{value:'api-key',label:'API Key 请求头'},{value:'none',label:'无需认证'}],form.authType,value=>{const previous=form.authType;form.authType=value;if(previous!==value)form.authHeader=value==='api-key'?'X-API-Key':value==='bearer'?'Authorization':'';if(value==='none'){draft.apiKey='';draft.clearKey=false;form.credentialRef=null;}renderEditor();syncDirty();},editAttrs({'aria-label':'认证方式'}))),
  ]));
  if(form.authType==='api-key')settings.append(field('认证请求头',input(form.authHeader,value=>form.authHeader=value,{'aria-label':'认证请求头',placeholder:'X-API-Key',spellcheck:'false'})));
  if(form.authType!=='none') {
    const availableRefs=owner?.credentials.filter(item=>item.configured)||[],refs=[{value:'',label:'输入新 Key，或保持当前未配置状态'},...availableRefs.map(item=>({value:item.ref,label:item.ref+' · '+(item.source||'已配置')}))];
    if(form.credentialRef&&!refs.some(item=>item.value===form.credentialRef))refs.push({value:form.credentialRef,label:'当前连接已保存的凭证'});
    if(availableRefs.length||form.credentialRef)settings.append(field('凭证来源',optionsSelect(refs,form.credentialRef||'',value=>{form.credentialRef=value||null;draft.apiKey='';renderEditor();syncDirty();},editAttrs({'aria-label':'凭证来源'})),'只引用已有凭证，输入新 Key 并保存将替换引用。'));
    if(form.providerId==='custom')settings.append(field('既有凭证引用（可选）',input(form.credentialRef||'',value=>{form.credentialRef=value.trim()||null;},{'aria-label':'既有凭证引用',placeholder:'MY_SERVICE_KEY',spellcheck:'false',maxlength:160}),'只填写环境变量或私有凭证文档中的引用名称，不填写 Key 值；保存时由后台检查引用。'));
    const key=input(draft.apiKey,value=>{draft.apiKey=value;},{type:draft.reveal?'text':'password','aria-label':'API Key',autocomplete:'off',spellcheck:'false',placeholder:saved?.configured?'留空保留原 Key':'输入 API Key','data-key-input':'','data-permanent-disabled':draft.clearKey,disabled:draft.clearKey});
    const show=button(draft.reveal?'隐藏':'显示',()=>{draft.reveal=!draft.reveal;key.type=draft.reveal?'text':'password';show.textContent=draft.reveal?'隐藏':'显示';},editAttrs({'aria-label':'切换新输入凭证的可见性'}));
    settings.append(field('API Key',el('div',{class:'ms-key-field'},[key,show]),saved?.configured?`原 Key 来自${saved.credentialSource||'共享凭证存储'}，不回显。`:'凭证只在点击保存时提交，不写入浏览器持久化存储。'));
    if(saved?.configured)settings.append(el('label',{class:'ms-check'},[el('input',{type:'checkbox',checked:draft.clearKey,...editAttrs(),onchange:event=>{draft.clearKey=event.target.checked;if(draft.clearKey)draft.apiKey='';renderEditor();syncDirty();},'aria-label':'清除已保存的 Key'}),'清除已保存的 Key（点击保存后生效）']));
  }
  const declared=el('div',{class:'ms-model-capabilities'});
  for(const id of owner?.capabilities||[])declared.append(el('label',{class:'ms-check'},[el('input',{type:'checkbox',checked:form.capabilities.includes(id),...editAttrs(),onchange:event=>{form.capabilities=event.target.checked?[...new Set([...form.capabilities,id])]:form.capabilities.filter(value=>value!==id);syncDirty();},'aria-label':'连接能力 '+label(id)}),label(id)]));
  settings.append(el('div',{class:'ms-field'},[el('span',{class:'ms-field-label'},'连接声明的能力'),declared,el('small',{},'实际可用性取决于模型与插件。')]));
  editor.append(settings);
  const modelSection=el('section',{class:'ms-card'},[el('div',{class:'ms-card-heading'},[el('h3',{},'模型目录'),button('添加模型',()=>{form.models.push({id:'',name:'',capabilities:state.capability==='all'?[...(owner?.capabilities||[])]:[state.capability]});renderEditor();syncDirty();},editAttrs())])]);
  renderModelList(modelSection,draft);
  modelSection.append(button('读取服务商模型目录',()=>discover(draft),{'data-discover':'','data-edit-control':''}),el('small',{style:'display:block;margin-top:6px'},draft.isNew||draftDirty(draft)?'保存连接后，可显式读取目录。':'仅在点击后读取目录，不提交生成任务。'));
  renderDiscovery(modelSection,draft);editor.append(modelSection);
  if(draft.deletePending){const affected=Object.entries(state.snapshot.defaults).filter(([,route])=>route.connectionId===draft.id).map(([id])=>label(id));editor.append(el('section',{class:'ms-card'},[el('p',{class:'ms-error'},`即将删除“${saved.name}”。${affected.length?'受影响的默认能力：'+affected.join('、')+'。':''}点击“确认删除”才会提交。`),button('保留连接',()=>{draft.deletePending=false;renderEditor();},{class:'ms-link'})]));}
  editor.append(el('div',{class:'ms-actions'},[!draft.isNew?button(draft.deletePending?'确认删除':'删除连接',()=>deleteConnection(draft),{class:'ms-danger','data-edit-control':''}):null,el('small',{'data-dirty-message':''}),button('取消修改',()=>{state.drafts.delete(draft.key);state.discovery.delete(draft.key);if(draft.isNew){state.selected=null;state.mode='defaults';render();}else chooseConnection(draft.id);syncDirty();},editAttrs()),el('button',{type:'submit',class:'ms-primary','data-save-connection':'','data-edit-control':''},'保存连接')]));
  target.append(editor);
}
function renderEditor() {
  if(!state.snapshot)return;
  const node=app.querySelector('[data-editor]');node.replaceChildren();
  const inner=el('div',{class:'ms-detail-inner'});node.append(inner);
  const draft=currentDraft();if(state.mode==='connection' && draft)renderConnection(inner,draft);else renderDefaults(inner);
  busy(state.busy);syncDirty();
}
function render() {
  if(state.destroyed)return;
  app.replaceChildren();
  const shell=el('div',{class:'ms-shell'});
  const header=el('header',{class:'ms-header'},[el('div',{},[el('h1',{},'模型与 API'),el('p',{},'插件按能力共享连接与模型。')]),el('div',{class:'ms-header-actions'},[state.snapshot?button('默认路由',()=>{state.mode='defaults';render();},{'data-open-defaults':''}):null,button('刷新配置',refresh,{'data-refresh':'',disabled:!apiBase}),button(returnLabel,requestClose,{'data-close':''})])]);
  shell.append(header,el('p',{'data-global-status':'',class:'ms-global-status','data-tone':state.tone,role:state.tone==='error'?'alert':'status'},state.status));
  if(state.returnPending)shell.append(el('section',{class:'ms-card','data-return-review':'',role:'status'},[el('p',{},'当前页面有未保存的修改。返回将丢弃这些草稿，不会提交配置。'),el('div',{class:'ms-header-actions'},[button('继续编辑',()=>{state.returnPending=false;render();}),button('放弃修改并返回',()=>location.assign(returnTarget),{class:'ms-danger','data-confirm-return':''})])]));
  if(!state.snapshot) {
    shell.append(el('div',{class:'ms-loading'},[el('p',{},state.tone==='error'?'共享配置尚未连接':'正在读取共享配置…'),state.tone==='error'?button('重试',refresh,{disabled:!apiBase}):null]));app.append(shell);return;
  }
  shell.append(el('div',{class:'ms-mobile-controls','data-mobile-controls':''}));
  const layout=el('div',{class:'ms-layout'}),capabilities=el('nav',{class:'ms-capabilities','data-capabilities':'','aria-label':'能力分类'});
  const sidebar=el('aside',{class:'ms-connections','aria-label':'服务商与共享连接'});
  const segments=el('div',{class:'ms-segments'},[button('连接',()=>{state.listMode='connections';render();},{'aria-pressed':state.listMode==='connections','data-list-mode':'connections'}),button('服务商',()=>{state.listMode='providers';render();},{'aria-pressed':state.listMode==='providers','data-list-mode':'providers'})]);
  sidebar.append(el('div',{class:'ms-connections-head'},[segments,el('input',{type:'search',value:state.query,placeholder:'搜索连接或服务商','aria-label':'搜索连接或服务商',oninput:event=>{state.query=event.target.value;renderConnectionList();}}),button('＋ 新增连接',()=>{state.listMode='providers';render();},{'data-new-connection':''})]),el('div',{'data-connection-list':''}));
  layout.append(capabilities,sidebar,el('section',{class:'ms-detail','data-editor':'','aria-label':'配置详情'}));shell.append(layout);app.append(shell);
  renderCapabilities();renderConnectionList();renderMobile();renderEditor();
}
function validateConnection(draft) {
  const form=draft.form;
  if(!form.name.trim())throw Error('请填写连接名称。');
  if(!provider(form.providerId))throw Error('请选择已登记的服务商。');
  if(form.baseUrl){let url;try{url=new URL(form.baseUrl);}catch{throw Error('API 服务地址格式无效。');}if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('API 服务地址须为不含凭证和查询参数的 HTTP(S) 地址。');}
  const ids=new Set();for(const model of form.models){if(!model.id.trim())throw Error('请填写模型 ID，或移除空白模型。');if(ids.has(model.id.trim()))throw Error('模型 ID 重复：'+model.id.trim());ids.add(model.id.trim());}
  if(!form.capabilities.length)throw Error('请至少选择一项连接能力。');
  for(const model of form.models){if(!model.capabilities.length)throw Error('请为模型 '+model.id+' 选择适用能力。');modelMetadata(model);}
  if(form.authType==='api-key'&&!/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/.test(form.authHeader))throw Error('认证请求头格式无效。');
  if(form.credentialRef&&!/^[A-Z][A-Z0-9_]{2,159}$/.test(form.credentialRef))throw Error('凭证引用须为大写环境变量名称；不要在这里填写 Key 值。');
}
function modelMetadata(model) {
  const metadata=model._advancedText===undefined?Object.fromEntries(MODEL_METADATA.filter(key=>model[key]!==undefined).map(key=>[key,clone(model[key])])):(()=>{try{return model._advancedText.trim()?JSON.parse(model._advancedText):{};}catch{throw Error('模型 '+model.id+' 的高级映射不是有效 JSON。');}})();
  if(!metadata||typeof metadata!=='object'||Array.isArray(metadata)||Object.keys(metadata).some(key=>!MODEL_METADATA.includes(key)))throw Error('高级映射只接受请求、响应、轮询、参数和模型描述字段。');
  return metadata;
}
async function saveConnection() {
  const draft=currentDraft();if(!draft || state.busy || !draftDirty(draft) || draft.stale)return;
  try{validateConnection(draft);}catch(error){setStatus(safeError(error),'error');return;}
  const key=draft.key,oldIds=new Set(state.snapshot.connections.map(item=>item.id));busy(true);setStatus('正在保存连接…');
  try {
    const item=clone(draft.form);item.name=item.name.trim();item.baseUrl=item.baseUrl.trim();item.models=item.models.map(model=>({id:model.id.trim(),name:model.name.trim()||model.id.trim(),capabilities:model.capabilities,...modelMetadata(model)}));
    const value=await request('save-connection',{connection:{...(draft.id?{id:draft.id}:{}),...item},apiKey:draft.apiKey,clearKey:draft.clearKey},draft.baseRevision);
    if(state.destroyed)return;
    state.drafts.delete(key);state.discovery.delete(key);applySnapshot(value);
    const savedId=draft.id || state.snapshot.connections.find(item=>!oldIds.has(item.id))?.id;
    setStatus('连接已保存。插件按默认路由继承；实际调用尚未验证。','success');
    if(state.selected===key && savedId)chooseConnection(savedId);else {renderConnectionList();renderMobile();}
  }catch(error){if(!state.destroyed)setStatus(safeError(error),'error');}
  finally{if(!state.destroyed){busy(false);syncDirty();}}
}
async function deleteConnection(draft) {
  if(state.busy)return;
  const saved=connection(draft.id);if(!saved)return;
  if(!draft.deletePending){draft.deletePending=true;renderEditor();return;}
  busy(true);setStatus('正在删除连接…');
  try{const value=await request('delete-connection',{id:saved.id});if(state.destroyed)return;state.drafts.delete(draft.key);state.discovery.delete(draft.key);applySnapshot(value);state.selected=null;state.mode='defaults';setStatus('连接已删除。请核对受影响的默认路由。','success');render();}catch(error){if(!state.destroyed)setStatus(safeError(error),'error');}finally{if(!state.destroyed)busy(false);}
}
async function saveDefaults() {
  if(state.busy || !defaultsDirty() || state.defaults.stale)return;
  for(const [capability,route]of Object.entries(state.defaults.value)) {
    if(!route.connectionId)continue;
    const item=connection(route.connectionId);
    if(!item || !item.enabled || !supports(item,capability)){setStatus(label(capability)+'选择的连接当前不可用。','error');return;}
    if(MODEL_REQUIRED.has(capability)&&!route.modelId){setStatus('请为'+label(capability)+'选择明确的模型。','error');return;}
  }
  busy(true);setStatus('正在保存默认路由…');
  try{const value=await request('set-defaults',{defaults:clone(state.defaults.value)},state.defaults.baseRevision);if(state.destroyed)return;state.defaults=null;applySnapshot(value);setStatus('全局默认路由已保存。','success');renderEditor();}catch(error){if(!state.destroyed)setStatus(safeError(error),'error');}finally{if(!state.destroyed)busy(false);}
}
async function discover(draft) {
  if(state.busy || draft.isNew || draftDirty(draft))return;
  busy(true);setStatus('正在读取服务商模型目录…');
  try{const value=await request('discover-models',{id:draft.id},draft.baseRevision);if(state.destroyed)return;const list=models(value.models||value.value?.models||[]);state.discovery.set(draft.key,{models:list,selected:new Set()});setStatus(`已读取 ${list.length} 个模型；尚未加入或保存。`);if(state.selected===draft.key)renderEditor();}catch(error){if(!state.destroyed)setStatus(safeError(error),'error');}finally{if(!state.destroyed)busy(false);}
}
const inheritedParentTokens=new Set();
function onTheme(event) {
  if(event.source!==parent || ![location.origin,'app://-','null'].includes(event.origin) || event.data?.type!=='aiyou-model-services:theme' || panelId&&event.data.panelId!==panelId)return;
  for(const [name,value] of Object.entries(event.data.variables||{}))if(THEME_TOKENS.has(name)&&typeof value==='string'&&value.length<500&&!/[{};<>]|url\s*\(|@import/i.test(value)){document.documentElement.style.setProperty(name,value);inheritedParentTokens.delete(name);}
}
window.addEventListener('message',onTheme);
let parentThemeObserver;
function inheritParentTheme() {
  if(parent===window)return;
  try {
    const computed=parent.getComputedStyle(parent.document.documentElement);
    for(const name of THEME_TOKENS){const value=computed.getPropertyValue(name).trim();if(value){document.documentElement.style.setProperty(name,value);inheritedParentTokens.add(name);}else if(inheritedParentTokens.has(name)){document.documentElement.style.removeProperty(name);inheritedParentTokens.delete(name);}}
    for(const[name,value]of [['font-family',computed.fontFamily],['font-size',computed.fontSize],['line-height',computed.lineHeight]])if(value)document.documentElement.style.setProperty('--aiyou-ui-'+name,value);
  }catch{/* Cross-origin hosts supply the same semantic roles through the parent-only message bridge. */}
}
try{if(parent!==window){parentThemeObserver=new MutationObserver(inheritParentTheme);parentThemeObserver.observe(parent.document.documentElement,{attributes:true,attributeFilter:['class','style','data-theme','data-aiyou-theme','data-aiyou-harness-theme']});if(parent.document.head)parentThemeObserver.observe(parent.document.head,{subtree:true,childList:true,characterData:true});inheritParentTheme();}}catch{parentThemeObserver?.disconnect();}
const onKey=event=>{if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(state.mode==='connection')void saveConnection();else void saveDefaults();}};
window.addEventListener('keydown',onKey);
window.__AIYOU_MODEL_SERVICES_UI__={
  refresh,getState:()=>({revision:state.snapshot?.revision,capability:state.capability,mode:state.mode,selected:state.selected,dirty:hasDirty(),busy:state.busy,connections:state.snapshot?.connections.length||0}),
  destroy(){state.destroyed=true;state.sequence++;loadController?.abort();parentThemeObserver?.disconnect();window.removeEventListener('message',onTheme);window.removeEventListener('keydown',onKey);state.drafts.clear();state.discovery.clear();app.replaceChildren();delete window.__AIYOU_MODEL_SERVICES_UI__;},
};
render();post('ready');if(apiBase)void refresh();

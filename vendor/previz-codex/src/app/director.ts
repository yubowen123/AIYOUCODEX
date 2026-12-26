import { applyBatch, saveNow, stage, toast } from './controller.ts';
import { rememberCanvasHost } from './canvas-export.ts';
import { harbor, lighthouse } from './samples.ts';
import { ui } from './store.ts';
import { routeOf } from './route.ts';
import { applyOperations } from '../protocol/ops.ts';
import type { Operation } from '../protocol/ops.ts';
import { describeIssues } from '../protocol/validate.ts';

type Plan = { title:string; operations:(Operation & { minDetail?:number })[] };
const levels = ['草模', '标准', '精细'];
const route = routeOf();
const project = route.page === 'editor' ? route.project : '';
const identity = new URLSearchParams(location.search).get('sessionId');
const key = 'previz-detail:'+identity+':'+project;
let detail = Math.min(3,Math.max(1,Number(localStorage.getItem(key)) || 2));
let recent:string[]=[];
let pending = false;
let outcome = '待规划';
const safeOps = new Set(['stage.set','node.add.shape','light.add','camera.add','camera.rig','camera.activate','camera.lens','timeline.set','mesh.paint','node.move','node.keys','node.remove','node.visible','node.rename','path.set','node.follow']);
const describe = (e:unknown) => e instanceof Error ? e.message : String(e);
const wait = (ms:number) => new Promise(resolve => setTimeout(resolve,ms));
export function setDetail(value:number) {
  if (![1,2,3].includes(value)) return;
  detail=value;
  localStorage.setItem(key,String(detail));
  document.querySelectorAll<HTMLSelectElement>('[data-detail]').forEach(el=>el.value=String(detail));
}
export const getDetail=()=>detail;
function current(){
  const engine=stage();
  if(!engine || ui.get().status!=='ready' || ui.get().readOnly || !project)throw Error('请先打开可编辑的预演工程');
  return engine;
}
// Keep context bounded even for the 667-node sample town. Retain referenced
// nodes, the full camera list and the stage hierarchy before loose geometry.
export function overview(targets:string[]=[],query=''){
  const scene=current().outline();
  const keep=new Set([...targets,...recent,...scene.shots.map(s=>s.camera)]);
  if(query)scene.nodes=scene.nodes.filter(n=>(n.name+' '+n.id).toLowerCase().includes(query.toLowerCase()));
  const score=(n:typeof scene.nodes[number])=>keep.has(n.id)?0:n.type==='camera'?1:n.type==='group'||n.type==='path'||n.type==='light'?2:3;
  const nodes=scene.nodes.sort((a,b)=>score(a)-score(b)).slice(0,120)
    .map(({id,type,name,parent,position,aim})=>({id,type,name:name?.slice(0,52),parent,position,aim}));
  return {...scene,nodes,omitted:scene.nodes.length-nodes.length,tracks:scene.tracks.slice(0,32),shots:scene.shots.slice(0,60)};
}
export function version(){
  const scene=JSON.stringify(current().serialize());
  let hash=2166136261;
  for(let i=0;i<scene.length;i++)hash=Math.imul(hash^scene.charCodeAt(i),16777619);
  return project+'-'+(hash>>>0).toString(16);
}
function lane(op:string){
  return /^(node.keys|camera.rig|path.set|node.follow|timeline.set)/.test(op)?2:op.startsWith('camera.')?1:0;
}
const names=['美术','摄影','运镜'];
export function compile(plan:Plan){
  if(!Array.isArray(plan?.operations)||plan.operations.length>100||JSON.stringify(plan).length>100000)throw Error('方案过长或缺少操作清单');
  let shadowKey=false;
  const operations=plan.operations.filter(o=>(o.minDetail??1)<=detail).map(o=>{
    const {minDetail,...item}=structuredClone(o);
    if(!safeOps.has(item.op))throw Error('该操作未开放给对话控制');
    if(item.op==='light.add' && item.light.kind!=='point'){
      item.light.castShadow ??= !shadowKey;
      shadowKey ||= item.light.castShadow;
    }
    if(item.op==='node.add.shape'){
      const steps=[8,24,48][detail-1];
      if(item.shape.kind==='sphere')item.shape.segments=steps;
      if(item.shape.kind==='cylinder'||item.shape.kind==='cone')item.shape.sides=steps;
    }
    return item;
  });
  if(!operations.length)throw Error('这个精度下没有可执行的操作');
  const result=applyOperations(current().serialize(),operations);
  if(!result.doc)throw Error(describeIssues(result.errors,3));
  return operations;
}
async function perform(ops:Operation[],title:string){
  const engine=current();
  engine.setPlaying(false);engine.setMode('stage');engine.setView({kind:'orbit'});
  const error=await applyBatch(ops,'agent',{task:title});
  if(error)throw Error(error);
  await saveNow();
  const duration=engine.outline().duration;
  const overlay=document.createElement('dialog');
  overlay.className='director-run';
  overlay.innerHTML='<aside><span></span><button>跳过演示</button></aside>';
  document.body.append(overlay);
  const groups=names.map((_,i)=>ops.filter(o=>lane(o.op)===i));
  let skip=matchMedia('(prefers-reduced-motion:reduce)').matches;
  overlay.querySelector('button')!.onclick=()=>{skip=true};
  overlay.oncancel=e=>{e.preventDefault();skip=true};
  const hidden=ops.flatMap(o=>o.op==='node.add.shape'&&o.id?[o.id]:[]);
  const restore=engine.directorReveal(hidden);
  try {
    overlay.showModal();
    const cursors=names.map((name,i)=>{
      const node=document.createElement('b');node.style.setProperty('--ink',['#74e7bc','#69baff','#ffbe71'][i]);
      node.append(document.createElement('span'));overlay.append(node);node.hidden=!groups[i].length;return node;
    });
    const count=Math.max(...groups.map(g=>g.length));
    engine.setTime(0);
    for(let i=0;!skip&&i<count;i++){
      overlay.querySelector('span')!.textContent='搭建场景  '+(i+1)+' / '+count;
      for(const [k,group] of groups.entries()){
        const o=group[Math.floor(i*group.length/count)];
        if(!o)continue;
        const id='id' in o?o.id:undefined;
        const point=engine.directorPoint(id);
        const box=engine.directorBounds();
        const x=Math.min(box.right-48,Math.max(box.left+44,point?.x??box.left+box.width*(0.29+0.19*k)));
        let y=Math.min(box.bottom-102,Math.max(125,point?.y??box.height*(k===2?.74:.34)));
        if(x<box.left+300&&y>box.bottom-185)y=box.bottom-190;
        const node=cursors[k];
        node.style.left=x+'px';node.style.top=y+'px';
        const dx=Math.min(box.right-157-x,Math.max(box.left+10-x,k===0?-145:24));
        const dy=Math.min(box.bottom-44-y,Math.max(56-y,[-58,-35,17][k]));
        node.style.setProperty('--lx',dx+'px');node.style.setProperty('--ly',dy+'px');
        node.querySelector('span')!.textContent=names[k]+' · '+('name' in o && o.name || id || (k===2?'时间线':'环境'));
      }
      await wait(Math.max(95,Math.min(560,7300/count)));
      const piece=groups[0][Math.floor(i*groups[0].length/count)];
      if(piece?.op==='node.add.shape'&&piece.id)restore.show(piece.id);
    }
    restore.all();
    if(groups[2].length&&!skip){
      overlay.querySelector('span')!.textContent='预览运动轨迹';
      cursors.forEach(c=>c.hidden=true);
      const start=performance.now();
      while(!skip && performance.now()-start<3000){
        engine.setTime(duration*(performance.now()-start)/3000);
        await wait(32);
      }
      engine.setTime(0);
    }
  } finally {restore.all();overlay.remove();}
  recent=ops.flatMap(o=>'id' in o && o.id?[o.id]:[]);
  outcome='已应用 '+ops.length+' 项'+(ui.get().saveState==='failed'?'，本地保存失败，请手动保存':'');
  toast(outcome+' · 可一次撤销','ok');
}
function details(o:Operation):string{
  const pos='position' in o&&o.position?'位置 '+o.position.join(' / ')+' m':'';
  switch(o.op){
    case 'node.add.shape':{
      const shape=o.shape;
      const size='radius' in shape?'半径 '+shape.radius+' m':'size' in shape?'尺寸 '+shape.size.join(' × ')+' m':'';
      return [size,'height' in shape?'高 '+shape.height+' m':'',pos].filter(Boolean).join('  ·  ');
    }
    case 'camera.add':return [pos,'视角 '+(o.camera?.fov??50)+'°',o.lookAt?'朝向 '+o.lookAt.join(' / '):''].filter(Boolean).join('  ·  ');
    case 'timeline.set':return [o.duration?o.duration+' 秒':'',...o.shots?.map(s=>s.camera+'  '+s.start+'–'+s.end+' 秒')||[]].filter(Boolean).join('  ·  ');
    case 'camera.rig':return [o.path?.points?o.path.points.length+' 个路径点':o.path?.preset?.id||'调整路径',o.aim?'跟拍 '+o.aim:'',o.follow?String(o.follow.start??0)+'–'+(o.follow.end??'结束')+' 秒':''].filter(Boolean).join('  ·  ');
    case 'light.add':return [pos,o.light.color,'强度 '+(o.light.intensity??1)].filter(Boolean).join('  ·  ');
    case 'node.keys':return (o.keys?.times.length||0)+' 个关键帧';
    case 'node.remove':return '将从当前场景中移除，可撤销';
    case 'node.visible':return o.visible?'显示':'隐藏';
    case 'stage.set':return [o.background,'环境光 '+(o.ambient??'保持')].filter(Boolean).join('  ·  ');
    case 'mesh.paint':return o.color||'修改材质';
    case 'camera.lens':return o.fov?'视角 '+o.fov+'°':'改变焦距';
    default:return pos;
  }
}
// Keep unconfirmed work in this desktop tab only. Never execute it on restore.
const draftKey='previz-review:'+JSON.stringify([identity,project]);
function clearReview(){try{sessionStorage.removeItem(draftKey)}catch{}}
export function restoreReview(){
  if(!identity||pending)return;
  try{
    const saved=sessionStorage.getItem(draftKey);
    if(!saved)return;
    const {plan,revision}=JSON.parse(saved);
    propose(plan,revision);
  }catch{
    clearReview();
    toast('待确认方案与当前工程不匹配，请重新规划','error');
  }
}
function sampleForScene(){
  const state=ui.get();
  if(state.status!=='ready'||state.readOnly||!project)return null;
  if(!state.tree.length)return lighthouse;
  if(project==='demo'&&state.tree.some(n=>n.id==='town')&&!state.tree.some(n=>n.id.startsWith('Harbor'))){
    const scene=state;
    if(scene.duration===15&&scene.shots.length===1&&scene.shots[0].camera==='follow-camera'&&scene.shots[0].start===0&&scene.shots[0].end===15&&scene.shots[0].name==='跟拍海鸥')return harbor;
  }
  return null;
}
export function publishTools(){
  if(!identity||window.parent===window||!project)return;
  const state=ui.get();
  window.parent.postMessage({type:'aiyou.previz.tools',threadId:identity,sample:!!sampleForScene(),busy:pending||state.agentBusy||state.status!=='ready'||state.readOnly},'*');
}
window.addEventListener('message',event=>{
  if(!identity||!project||window.parent===window||event.source!==window.parent||event.data?.type!=='aiyou.previz.tool'||event.data.threadId!==identity)return;
  const action=event.data.action;
  if (action === 'status') {
    rememberCanvasHost(event);
    return publishTools();
  }
  if(pending||ui.get().agentBusy||ui.get().readOnly||ui.get().status!=='ready')return;
  if(action==='compose'){
    ui.set({composerOpen:true,annotating:false});
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('.request-box textarea')?.focus());
  }else if(action==='sample'){
    try{
      const sample=sampleForScene();
      if(!sample)return publishTools();
      propose(sample as Plan,version());
    }catch(e){toast(describe(e),'error')}
  }
});
export function propose(plan:Plan,revision:string){
  if(pending)throw Error('请先处理已经打开的方案');
  if(revision!==version())throw Error('工程已变化，请读取当前场景后重新规划');
  const title=String(plan.title||'场景方案').slice(0,110);
  const dlg=document.createElement('dialog');
  dlg.className='director-review';
  dlg.innerHTML='<header>CODEX　/　场景规划</header><h2></h2><label>建模精度<select data-detail><option value="1">草模 · 8 段</option><option value="2">标准 · 24 段</option><option value="3">精细 · 48 段</option></select></label><section></section><ol></ol><footer><button>取消</button><button class="apply">确认并演示</button></footer>';
  dlg.querySelector('h2')!.textContent=title;
  const select=dlg.querySelector('select')!,apply=dlg.querySelector<HTMLButtonElement>('.apply')!;
  const list=dlg.querySelector('ol')!,summary=dlg.querySelector('section')!;
  select.value=String(detail);
  function render(){
    const ops=compile(plan);
    summary.textContent=names.map((name,i)=>name+' '+ops.filter(o=>lane(o.op)===i).length).join('　·　');
    list.replaceChildren();
    for(const o of ops){
      const li=document.createElement('li');
      const {op}=o;
      li.textContent=names[lane(op)]+'　'+(labels[op]||op)+' '+('name' in o&&o.name||'id' in o&&o.id||'');
      const info=document.createElement('small');
      info.textContent=details(o);
      li.style.setProperty('--dot',['#74e7bc','#69baff','#ffbe71'][lane(op)]);
      li.append(info);list.append(li);
    }
    apply.disabled=false;
    return ops.length;
  }
  const count=render();
  pending=true;outcome='等待用户确认';
  if(identity)try{sessionStorage.setItem(draftKey,JSON.stringify({revision,plan}))}catch{}
  publishTools();
  select.onchange=()=>{
    setDetail(+select.value);
    try{render();}catch(e){apply.disabled=true;summary.textContent=describe(e);list.replaceChildren();}
  };
  const cancel=()=>{pending=false;outcome='已取消';clearReview();dlg.remove();publishTools()};
  dlg.oncancel=cancel;
  dlg.querySelector('button')!.onclick=cancel;
  apply.onclick=async()=>{
    apply.disabled=true;
    try{
      if(version()!==revision)throw Error('场景已变化，未执行，请重新规划');
      const ops=compile(plan);
      clearReview();dlg.remove();outcome='演示中';
      await perform(ops,title);
    }catch(e){outcome=describe(e);toast(outcome,'error');}
    finally{pending=false;dlg.remove();publishTools()}
  };
  document.body.append(dlg);dlg.showModal();
  return {status:outcome,count};
}
const labels:Record<string,string>={'stage.set':'环境','node.add.shape':'搭建','camera.add':'机位','camera.rig':'运镜路径','camera.activate':'选用机位','camera.lens':'镜头','light.add':'布光','timeline.set':'镜头时间线','node.keys':'关键帧','node.move':'移动','node.remove':'移除','mesh.paint':'材质'};
window.addEventListener('message',async e=>{
  if(window.parent===window||e.source!==window.parent||e.data?.type!=='aiyou.director'||!e.ports[0]||!identity||e.data.threadId!==identity)return;
  const port=e.ports[0];
  try{
    for(let i=0;i<75&&ui.get().status==='loading';i++)await wait(120);
    const {action,plan,revision}=e.data;
    if(action==='inspect'){
      const scene=overview([],String(e.data.query||'').slice(0,80));
      port.postMessage({ok:true,project,revision:version(),scene,detail,outcome});
    }else if(action==='plan'&&!ui.get().agentBusy){
      port.postMessage({ok:true,...propose(plan,revision)});
    }else throw Error('预演台正忙或操作无效');
  }catch(error){port.postMessage({error:describe(error)})}
  finally{port.close()}
});

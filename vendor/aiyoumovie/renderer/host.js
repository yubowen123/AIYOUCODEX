'use strict'
;(()=>{
  const listeners=new Map()
  const $=id=>document.getElementById(id)
  async function call(name,args){
    const res=await fetch('rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args})})
    if(!res.ok)throw Error('工作区暂时断开，请重新打开剪辑面板。')
    const reply=await res.json()
    if(reply.error)throw Error(reply.error)
    return reply.value
  }
  window.movie={
    call,
    on:(key,fn)=>listeners.set(key,fn),
    importDroppedMedia:async()=>{throw Error('请点「导入素材」选择本机文件。')}
  }
  let plan,running=false,paused=false
  const card=$('codexPlan')
  function paint(){
    const active=plan?.phase==='executing',waiting=plan?.phase==='awaiting_confirmation'
    $('planGoal').textContent=plan?.goal||'用当前 Codex 对话规划剪辑'
    $('planSteps').replaceChildren(...(active?[]:plan?.steps||[]).map(step=>{
      const row=document.createElement('li');row.textContent=step;return row
    }))
    $('planState').textContent=active?'正在演示 · '+plan.progress.completed+' / '+plan.progress.total:
      waiting?'共 '+plan.steps.length+' 步，确认前原时间线保持不变。':
      plan?.phase==='cancelled'?'计划已取消，原时间线未改动。':plan?.message||'导入素材，回到对话描述剪辑要求。计划提交后会在这里显示。'
    card.classList.toggle('running',active)
    $('runPlan').hidden=!waiting
    $('dropPlan').hidden=!(active||waiting)
    $('dropPlan').textContent=active?'停止执行':'取消计划'
  }
  $('toggleAgent').onclick=()=>{paint();card.hidden=!card.hidden}
  $('minPlan').onclick=()=>{card.hidden=true}
  for(const [id,action] of [['runPlan','execute'],['dropPlan','cancel']]){
    $(id).onclick=async e=>{
      if(!e.isTrusted||!plan)return
      $(id).disabled=true
      try{await call('review',{id:plan.id,action})}catch(error){$('planState').textContent=error.message}
      finally{$(id).disabled=false}
    }
  }
  listeners.set('plans',list=>{
    const next=list.find(p=>p.phase==='executing')||list.find(p=>p.phase==='awaiting_confirmation')||list.at(-1)
    if(next&&(next.id!==plan?.id||next.phase!==plan?.phase))card.hidden=false
    plan=next;paint()
  })
  let timer
  async function poll(){
    if(running||paused)return
    running=true
    try{
      for(const [key,data] of await call('events'))listeners.get(key)?.(data)
    }catch(error){$('planState').textContent=error.message}
    finally{
      running=false
      if(!paused)timer=setTimeout(poll,plan?.phase==='executing'?55:300)
    }
  }
  addEventListener('message',e=>{
    if(e.source!==parent||e.data?.type!=='aiyoumovie:view')return
    paused=!e.data.visible
    clearTimeout(timer)
    if(paused){for(const media of document.querySelectorAll('video,audio'))media.pause()}
    else poll()
  })
  addEventListener('DOMContentLoaded',poll)
})()

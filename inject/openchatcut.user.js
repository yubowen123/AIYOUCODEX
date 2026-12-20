// Keep the registered ID so existing shortcuts and the workspace dock migrate in place.
;(()=>{
  const key='__aiyouOpenChatCut__'
  window[key]?.destroy?.()
  const api=()=>window.__AIYOU_OPENCHATCUT_HOST__?.api||window.__codexConversationPreviewInjection__
  let panel,frame,section,idle,settingsButton
  const pending=new Map()
  function request(action){
    return new Promise((resolve,reject)=>{
      const requestId='movie-'+crypto.randomUUID()
      const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('剪辑服务连接超时，请重试。'))},10000)
      pending.set(requestId,{resolve,reject,timer})
      try{window.__AIYOUCODEX_OPENCHATCUT_REQUEST__(JSON.stringify({action,requestId}))}
      catch{clearTimeout(timer);pending.delete(requestId);reject(Error('剪辑服务尚未加载。'))}
    })
  }
  function resolve(reply){
    const p=pending.get(reply?.requestId)
    if(!p)return
    pending.delete(reply.requestId);clearTimeout(p.timer)
    if(reply.ok)p.resolve(reply.data)
    else p.reject(Error('无法载入内嵌编辑器，请重试。'))
  }
  function signal(){
    frame?.contentWindow?.postMessage({type:'aiyoumovie:view',visible:!panel.hidden},new URL(frame.src).origin)
  }
  function close(){
    if(!panel||panel.hidden)return
    panel.hidden=true;panel.open=false;signal()
    clearTimeout(idle)
    idle=setTimeout(async()=>{
      if(!panel?.hidden)return
      const result=await request('movie-idle').catch(()=>null)
      if(result?.released&&panel?.hidden){frame?.remove();frame=null;settingsButton.disabled=true}
    },120000)
  }
  function reveal(){
    if(!panel)return
    clearTimeout(idle)
    api()?.closeOtherWorkspacePanels?.('openchatcut')
    window.postMessage({type:'codex-workspace-panel:open',panel:'openchatcut'},location.origin)
    panel.hidden=false;panel.open=true;signal()
  }
  function message(e){
    if(e.source===window&&e.data?.type==='codex-workspace-panel:open'&&e.data.panel!=='openchatcut')close()
    if(frame&&e.source===frame.contentWindow&&e.origin===new URL(frame.src).origin&&e.data?.type==='aiyoumovie:ready'){
      panel.querySelector('[data-wait]').hidden=true
      settingsButton.disabled=false
      signal()
    }
  }
  window.addEventListener('message',message)
  let opening=false
  async function open(){
    if(opening)return
    const mount=api()?.getWorkspacePanelMount?.()
    if(!panel){
      panel=document.createElement('section')
      panel.id='aiyoucodex-openchatcut'
      panel.setAttribute('aria-label','AIYOUMOVIE 剪辑')
      panel.innerHTML=`<header>
        <img width="26" height="26" alt="" src="data:image/png;base64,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">
        <strong>AIYOUMOVIE</strong><span class="movie-mode">Codex 协作</span>
        <button type="button" data-movie-settings aria-label="剪辑设置" aria-haspopup="dialog" title="剪辑设置" disabled>
          <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h4m4 0h8M4 17h8m4 0h4"/><circle cx="10" cy="7" r="2.5"/><circle cx="14" cy="17" r="2.5"/></svg>
          <span>设置</span>
        </button>
        <button type="button" data-movie-close aria-label="关闭剪辑面板" title="收起，回到当前对话">×</button>
      </header><div data-wait role="status"></div>`
      panel.querySelector('[data-movie-close]').onclick=close
      settingsButton=panel.querySelector('[data-movie-settings]')
      settingsButton.onclick=()=>frame?.contentWindow?.postMessage({type:'aiyoumovie:settings'},new URL(frame.src).origin)
      panel.close=close
      const style=document.createElement('style')
      style.textContent=`#aiyoucodex-openchatcut{display:flex;flex-direction:column;overflow:hidden;background:#101a24;color:#e5f1ff;min-height:0;--codex-workspace-panel-width:780px}
      #aiyoucodex-openchatcut[hidden],#aiyoucodex-openchatcut [hidden]{display:none!important}
      #aiyoucodex-openchatcut>header{display:flex;align-items:center;gap:8px;min-height:44px;padding:0 10px;container-type:inline-size;white-space:nowrap;border-bottom:1px solid #344b5e;font-size:13px}
      #aiyoucodex-openchatcut>header .movie-mode{color:#98bad2;font-size:12px}
      #aiyoucodex-openchatcut button{cursor:pointer;padding:5px 9px}
      #aiyoucodex-openchatcut [data-movie-settings]{display:inline-flex;align-items:center;gap:5px;justify-content:center;height:34px;margin-left:auto;border-radius:8px;border:1px solid var(--aiyou-card-border,#42576a);background:var(--aiyou-fill-control,#182634);-webkit-app-region:no-drag}
      #aiyoucodex-openchatcut [data-aiyou-panel-header-actions]{margin-left:0}
      /* Codex mounts its browser outside the isolated workspace at body level. */
      body:has(webview) [data-app-shell-workspace-row]:has([data-aiyou-workspace-dock] > #aiyoucodex-openchatcut:not([hidden])){z-index:1}
      #aiyoucodex-openchatcut [data-movie-settings]:hover{border-color:#72bfff}
      #aiyoucodex-openchatcut [data-movie-settings]:disabled{opacity:.55;cursor:default}
      @container(max-width:440px){#aiyoucodex-openchatcut .movie-mode{display:none}}
      @container(max-width:345px){#aiyoucodex-openchatcut [data-movie-settings] span{display:none}}
      @container(max-width:275px){#aiyoucodex-openchatcut header>img{display:none}}
      #aiyoucodex-openchatcut iframe{border:0;display:block;width:100%;flex:1;min-height:0}
      #aiyoucodex-openchatcut [data-wait]{padding:24px;color:#a6c3db}
      #aiyoucodex-openchatcut[data-floating]{position:fixed;inset:54px 12px 12px 10%;border-radius:15px;z-index:2147483000}`
      panel.append(style)
    }
    const surface=mount?.surface||document.body
    if(panel.parentElement!==surface)surface.append(panel)
    panel.toggleAttribute('data-floating',!mount?.surface)
    if(mount?.surface)api()?.initializeWorkspacePanel?.(panel,'openchatcut')
    reveal()
    if(frame)return
    opening=true
    const wait=panel.querySelector('[data-wait]')
    wait.textContent='正在载入剪辑工作区…';wait.hidden=false
    try{
      const result=await request('movie-open')
      if(!panel)return
      const url=new URL(result.url)
      if(url.origin!=='https://web-sandbox.oaiusercontent.com'||!/^\/__codex_asset_console__\/[a-f0-9]{32,128}\/(index\.html)?$/.test(url.pathname))throw Error('工作区地址未通过校验。')
      frame=document.createElement('iframe')
      frame.title='AIYOUMOVIE · 剪辑时间线'
      frame.referrerPolicy='no-referrer'
      frame.src=url.href
      panel.append(frame)
    }catch(error){
      wait.textContent=error.message
      const retry=document.createElement('button');retry.textContent='重试';retry.onclick=open;wait.append(retry)
    }finally{opening=false}
  }
  function renderSettings(root){
    if(!root)return
    section=root
    root.innerHTML='<h3>AIYOUMOVIE · 内嵌剪辑</h3><p>在工作区打开工程并导入素材，回到当前对话提出剪辑要求。核对计划后，可在时间线上查看多光标执行。光标数量和速度可在编辑器设置中调整。</p><button type="button">打开剪辑工作区</button>'
    root.querySelector('button').onclick=()=>{root.closest('dialog')?.close();open()}
  }
  window[key]={open,reveal,close,resolve,renderSettings,destroy(){
    clearTimeout(idle);window.removeEventListener('message',message)
    for(const p of pending.values())clearTimeout(p.timer)
    pending.clear();panel?.remove();panel=frame=section=null
  }}
})();

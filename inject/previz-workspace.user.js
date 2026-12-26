(() => {
  'use strict';
  const KEY = '__aiyouPrevizWorkspace__', ID = 'aiyoucodex-previz-workspace', VERSION = 4;
  if (window[KEY]?.version === VERSION) return;
  window[KEY]?.destroy?.();
  const origin = 'https://web-sandbox.oaiusercontent.com';
  const requests = new Map();
  let panel, frame, ownerId, threadId, focus, error = '', generation = 0, pending = false, destroyed = false;
  const api = () => window.__codexConversationPreviewInjection__;
  const activeThread = () => api()?.getActiveTaskContext?.()?.threadId || '';
  const validThread = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,180}$/u.test(value);

  function call(action, values) {
    return new Promise((resolve, reject) => {
      const bind = window.__AIYOUCODEX_PREVIZ_REQUEST__;
      if (typeof bind !== 'function') return reject(new Error('3D 预演台后台正在连接。'));
      const requestId = 'previz-' + crypto.randomUUID();
      const timer = setTimeout(() => {
        requests.delete(requestId);
        reject(new Error('3D 预演台连接超时，请重试。'));
      }, 15000);
      requests.set(requestId, { resolve, reject, timer });
      try { bind(JSON.stringify({ action, requestId, ...values })); }
      catch (failure) { clearTimeout(timer); requests.delete(requestId); reject(failure); }
    });
  }
  function resolve(value) {
    const task = requests.get(value?.requestId); if (!task) return;
    requests.delete(value.requestId); clearTimeout(task.timer);
    if (value.ok) task.resolve(value.data);
    else task.reject(new Error(value.error || '3D 预演台尚未连接。'));
  }
  function release(id) { if (id) void call('close', { ownerId: id }).catch(() => {}); }

  function makePanel() {
    if (panel) return panel;
    panel = document.createElement('section');
    panel.id = ID; panel.hidden = true;
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', '3D 预演台');
    panel.innerHTML = '<header><strong>3D 预演台</strong><span>搭景 · 机位 · 运镜</span><div class="previz-actions" hidden><button type="button" data-previz-tool="compose">Codex 规划</button><button type="button" data-previz-tool="sample" hidden>▶ 多光标示例</button></div><button type="button" data-previz-close aria-label="关闭 3D 预演台">×</button></header><div class="aiyou-previz-content"><div data-previz-status role="status"><p></p><button type="button" data-previz-retry>重新连接</button></div></div>';
    panel.querySelector('[data-previz-close]').onclick = close;
    panel.querySelector('[data-previz-retry]').onclick = () => open(true);
    for(const btn of panel.querySelectorAll('[data-previz-tool]')) btn.onclick=()=>{
      if(frame && activeThread()===threadId) frame.contentWindow.postMessage({type:'aiyou.previz.tool',action:btn.dataset.previzTool,threadId},origin);
    };
    panel.close = close;
    api()?.initializeWorkspacePanel?.(panel, 'previz-workspace');
    return panel;
  }
  let transferring = false;
  const transfers = new Set();
  async function sendToCanvas(event) {
    const target = frame, id = threadId, data = event.data, port = event.ports?.[0];
    if (!target || event.source !== target.contentWindow || event.origin !== origin ||
        data?.type !== 'aiyou.previz.canvas' || !port) return;
    const active = () => !destroyed && target === frame && !panel.hidden && id === activeThread() && id === threadId;
    let acquired = false;
    try {
      if (!active() || !validThread(id) || data.threadId !== id) throw Error('对话已变化，请重新打开预演台。');
      const { requestId, blob, name, projectName } = data;
      if (!validThread(requestId) || transfers.has(requestId) || transferring) throw Error('请勿重复发送同一次导出。');
      if (!(blob instanceof Blob) || !blob.size || blob.size > 128 * 1024 * 1024 ||
          !/^(image\/png|video\/(mp4|webm))(;|$)/i.test(blob.type)) throw Error('仅支持 128 MiB 以内的预演图片或视频。');
      const canvas = window.__aiyouCanvasWorkspace__;
      if (!canvas?.importPreviz) throw Error('请先启用并更新 AIYOUcodex 创作画布。');
      transferring = acquired = true;
      transfers.add(requestId);
      if (transfers.size > 32) transfers.delete(transfers.values().next().value);
      const receipt = await canvas.importPreviz({ threadId: id, requestId, blob, name, projectName }, active);
      port.postMessage({ requestId, ok: true, projectName: receipt.projectName });
    } catch (failure) {
      port.postMessage({ requestId: data.requestId, error: failure.message || '画布导入失败，请重试。' });
    } finally {
      if (acquired) transferring = false;
      port.close();
    }
  }
  window.addEventListener('message', sendToCanvas);
  function editorState(event) {
    if(!frame || event.source!==frame.contentWindow || event.origin!==origin || event.data?.type!=='aiyou.previz.tools' || event.data.threadId!==threadId)return;
    const tools=panel.querySelector('.previz-actions');
    tools.hidden=false;
    tools.querySelector('[data-previz-tool="sample"]').hidden=!event.data.sample;
    for(const btn of tools.children)btn.disabled=Boolean(event.data.busy);
  }
  window.addEventListener('message',editorState);
  function draw() {
    if (!panel) return;
    const status = panel.querySelector('[data-previz-status]');
    status.hidden = !pending && !error && Boolean(frame);
    status.querySelector('p').textContent = error || '正在打开 3D 预演台…';
    status.querySelector('button').hidden = !error;
  }
  function mountEditor(value, id) {
    const url = new URL(value);
    if (url.origin !== origin || url.username || url.password
      || !/^\/__codex_asset_console__\/[0-9a-f]{48}\/aiyoucodex-previz\/$/u.test(url.pathname)
      || url.searchParams.get('sessionId') !== id || url.searchParams.get('embed') !== 'codex') {
      throw new Error('3D 预演台未返回当前对话的受控页面。');
    }
    frame?.remove();
    frame = document.createElement('iframe');
    frame.title = 'AIYOUcodex 3D 预演台';
    frame.dataset.aiyouPrevizFrame = 'true';
    frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-downloads');
    frame.setAttribute('allow', 'clipboard-write; fullscreen');
    frame.addEventListener('load',e=>{e.currentTarget.dataset.loaded='1'});
    frame.addEventListener('load',()=>{panel.querySelector('.previz-actions').hidden=true;frame?.contentWindow?.postMessage({type:'aiyou.previz.tool',action:'status',threadId:id},origin)});
    frame.src = url.href;
    panel.querySelector('.aiyou-previz-content').append(frame);
  }
  async function connect(id, intent) {
    try {
      const value = await call('open', { threadId: id });
      if (destroyed || generation !== intent || panel.hidden || activeThread() !== id || value.threadId !== id) {
        release(value?.ownerId); return;
      }
      try { mountEditor(value.editorUrl, id); }
      catch (failure) { release(value?.ownerId); throw failure; }
      ownerId = value.ownerId;
    } catch (failure) {
      if (!destroyed && generation === intent) error = failure?.message || '3D 预演台连接未完成。';
    } finally {
      if (!destroyed && generation === intent) { pending = false; draw(); }
    }
  }
  function open(force = false) {
    if (destroyed) return false;
    const host = api(), mount = host?.getWorkspacePanelMount?.();
    if (!mount?.surface) return false;
    const id = activeThread();
    makePanel();
    if (panel.parentElement !== mount.surface) mount.surface.append(panel);
    if (panel.hidden) focus = document.activeElement;
    host.closeOtherWorkspacePanels?.('previz-workspace');
    panel.hidden = false; panel.open = true;
    if (!force && id === threadId && (frame || pending)) return true;
    const intent = ++generation;
    release(ownerId); ownerId = null;
    frame?.remove(); frame = null;
    threadId = id;
    error = validThread(id) ? '' : '请先打开本机 Codex 对话，再使用 3D 预演台。';
    pending = !error; draw();
    if (pending) void connect(id, intent);
    return true;
  }
  function close(restoreFocus = true) {
    if (!panel || panel.hidden) return;
    generation++; pending = false; threadId = ''; error = '';
    panel.hidden = true; panel.open = false;
    panel.querySelector('.previz-actions').hidden=true;
    frame?.remove(); frame = null;
    release(ownerId); ownerId = null;
    if (restoreFocus) focus?.focus?.({ preventScroll: true });
    focus = null;
  }
  const timer = setInterval(() => {
    if (panel && !panel.hidden && activeThread() !== threadId) close(false);
  }, 500);
  const css = document.createElement('style');
  css.id = 'aiyou-previz-workspace-style';
  css.textContent = `#${ID}{display:flex;flex-direction:column;overflow:hidden!important}#${ID}[hidden]{display:none!important}
  #${ID} header{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--aiyou-card-border,var(--color-border-default,#8884));background:var(--aiyou-fill-panel,var(--color-background-surface,Canvas));color:var(--aiyou-text,var(--color-text-primary,CanvasText))}
  #${ID} strong{font-size:14px;white-space:nowrap}#${ID} header span{color:var(--aiyou-muted,var(--color-text-secondary,#888));font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #${ID} button{font:inherit;cursor:pointer;color:inherit;padding:6px 10px;border:1px solid var(--aiyou-card-border,var(--color-border-default,#8884));border-radius:var(--aiyou-radius-button,8px);background:var(--aiyou-fill-control,var(--color-background-control-opaque,Canvas))}
  #${ID} .previz-actions:not([hidden]){display:flex;gap:8px;margin-left:auto;align-items:center}
  #${ID} [data-previz-tool]{font-size:12px;white-space:nowrap;height:32px;font-weight:600}
  #${ID} [data-previz-tool="sample"]{background:#83d6ff;color:#092439;border-color:transparent}
  #${ID} [data-previz-tool]:hover{filter:brightness(1.12)}
  #${ID} [data-previz-tool]:disabled{opacity:.58;cursor:default}
  #${ID} [data-aiyou-panel-header-actions]{margin-left:0!important}
  #${ID} header>span{flex:1}
  #${ID} header{flex-wrap:wrap;gap:8px}
  #${ID} [data-previz-close]{min-width:34px;min-height:34px;padding:0;font-size:20px}
  #${ID} .aiyou-previz-content{position:relative;flex:1;min-height:0;overflow:hidden}
  #${ID} iframe{display:block;width:100%;height:100%;border:0}
  #${ID} [data-previz-status]{position:absolute;inset:0;display:grid;align-content:center;justify-items:center;padding:24px;text-align:center}
  #${ID} [data-previz-status][hidden],#${ID} [data-previz-retry][hidden]{display:none}`;
  document.head.append(css);
  window[KEY] = {
    version: VERSION, open, close, resolve, isOpen:()=>Boolean(panel?.isConnected && !panel.hidden),
    async direct(request) {
      const id=activeThread();
      if(!id||request.threadId!==id||!['inspect','plan'].includes(request.action))return {error:'对话不匹配'};
      if(!open())return {error:'请先打开本机工作区'};
      for(let i=0;i<110&&pending;i++)await new Promise(r=>setTimeout(r,100));
      if(!frame||threadId!==id||activeThread()!==id)return {error:error||'预演台未打开'};
      const target=frame;
      if(!target.dataset.loaded)await new Promise(done=>{
        const timer=setTimeout(done,5500);
        target.addEventListener('load',()=>{clearTimeout(timer);done()},{once:true});
      });
      if(target!==frame||activeThread()!==id)return {error:'已离开预演台'};
      return new Promise(done=>{
        const channel=new MessageChannel();
        const timer=setTimeout(()=>finish({error:'未收到预演台回执，请检查面板'}),10500);
        function finish(value){clearTimeout(timer);channel.port1.close();done(value)}
        channel.port1.onmessage=e=>finish(activeThread()===id&&target===frame?e.data:{error:'已切换对话'});
        target.contentWindow.postMessage({...request,type:'aiyou.director'},origin,[channel.port2]);
      });
    },
    onBridgeReady() { if (panel && !panel.hidden) open(true); },
    destroy() {
      close(false); destroyed = true;
      clearInterval(timer); window.removeEventListener('message', sendToCanvas); window.removeEventListener('message',editorState);
      for (const task of requests.values()) { clearTimeout(task.timer); task.reject(new Error('3D 预演台已关闭。')); }
      requests.clear(); panel?.remove(); css.remove();
    },
  };
})();

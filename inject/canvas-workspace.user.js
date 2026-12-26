(() => {
  'use strict';
  const KEY = '__aiyouCanvasWorkspace__', ID = 'aiyoucodex-canvas-workspace', VERSION = '2026-12-26.1';
  const prior = window[KEY], retained = document.getElementById(ID);
  if (prior?.version === VERSION && retained) { prior.onBridgeReady?.(); return; }
  prior?.destroy?.({ retainPanel: true });
  const records = new Map(), requests = new Map();
  let panel = retained, generation = 0, visibleThreadId = '', disposed = false, pending = false, error = '', returnFocus;
  const api = () => window.__codexConversationPreviewInjection__;
  const context = () => api()?.getActiveTaskContext?.() || {};
  const validThread = value => typeof value === 'string' && /^[A-Za-z0-9_.-]{1,200}$/.test(value);
  const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="15" y="15" width="6" height="6" rx="1.5"/><path d="M6 9v6h9M15 18H9M18 15V9H9"/></svg>';
  function safeUrl(value) {
    try {
      const url = new URL(value);
      const controlled = url.protocol === 'https:' && url.hostname === 'web-sandbox.oaiusercontent.com' && /^\/__codex_asset_console__\/[a-f0-9]{32,128}\//i.test(url.pathname);
      const fixture = location.protocol === 'http:' && url.origin === location.origin && ['127.0.0.1', 'localhost'].includes(url.hostname);
      if ((!controlled && !fixture) || url.username || url.password) return '';
      url.searchParams.set('hostOrigin', location.origin);
      return url.href;
    } catch { return ''; }
  }
  function ensurePanel() {
    if (!panel) {
      panel = document.createElement('section'); panel.id = ID; panel.hidden = true;
      panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', '创作画布');
      panel.innerHTML = `<header class="aiyou-canvas-head"><strong>${icon}<span>创作画布</span></strong><span data-canvas-sync role="status" aria-live="polite"></span><button type="button" data-canvas-close aria-label="关闭创作画布">×</button></header><div class="aiyou-canvas-content"><div data-canvas-loading role="status" aria-live="polite"><strong>正在打开创作画布</strong><p>项目、素材和画布会显示在这里。</p><button type="button" data-canvas-retry hidden>重新连接</button></div></div>`;
    }
    panel.querySelector('[data-canvas-close]').onclick = close;
    panel.querySelector('[data-canvas-retry]').onclick = open;
    panel.close = close;
    api()?.initializeWorkspacePanel?.(panel, 'canvas-workspace');
    for (const frame of panel.querySelectorAll('iframe[data-canvas-thread]')) {
      const threadId = frame.dataset.canvasThread;
      if (!records.has(threadId)) records.set(threadId, { frame, url: frame.src, previz: frame.dataset.previz === 'true', loaded: frame.dataset.canvasReady === 'true', state: {} });
    }
    return panel;
  }
  function record() { return records.get(visibleThreadId); }
  function render() {
    if (!panel || disposed) return;
    const active = record();
    panel.dataset.canvasThread = visibleThreadId;
    for (const [threadId, item] of records) {
      item.frame.hidden = threadId !== visibleThreadId;
      const visible = !panel.hidden && !item.frame.hidden;
      if (item.loaded && item.visible !== visible) {
        send(item, {type:'aiyou-canvas:visibility', visible});
        item.visible = visible;
      }
    }
    const loading = panel.querySelector('[data-canvas-loading]');
    loading.hidden = Boolean(active?.loaded && !error && !pending);
    loading.querySelector('strong').textContent = error ? '画布尚未连接' : pending ? '正在连接创作画布' : '正在加载画布工作区';
    loading.querySelector('p').textContent = error || '载入项目、素材和画布，请稍候。';
    loading.querySelector('button').hidden = !error;
    panel.querySelector('[data-canvas-sync]').textContent = error ? '连接需要重试' : active?.state?.projectTitle || (active?.loaded ? '本地项目 · 实时保存' : '正在连接');
  }
  const themeNames = {
    bg: ['--aiyou-fill-chat', '--aiyou-bg', '--color-background-surface'],
    surface: ['--aiyou-fill-panel', '--aiyou-panel', '--color-background-panel'],
    'surface-raised': ['--aiyou-fill-control', '--aiyou-elevated', '--color-background-control-opaque'],
    ink: ['--aiyou-text', '--color-text-primary'], muted: ['--aiyou-muted', '--color-text-secondary'],
    line: ['--aiyou-card-border', '--aiyou-border', '--color-border-default'],
    accent: ['--aiyou-accent', '--color-text-accent', '--color-text-primary'],
    danger: ['--color-text-danger'], warning: ['--color-text-warning'], success: ['--color-text-success'],
  };
  function theme() {
    const css = getComputedStyle(document.documentElement), values = {};
    for (const [name, tokens] of Object.entries(themeNames)) {
      const value = tokens.map(token => css.getPropertyValue(token).trim()).find(Boolean);
      if (value) values[name] = value;
    }
    const mode = css.colorScheme === 'dark' || document.documentElement.classList.contains('dark') || document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    return { mode, themeId: document.documentElement.dataset.aiyouTheme || 'system', palette: values };
  }
  function send(item, value) {
    if (!item?.frame?.isConnected || !safeUrl(item.frame.src)) return;
    item.frame.contentWindow?.postMessage(value, new URL(item.frame.src).origin);
  }
  function syncTheme(force = false) {
    if (disposed || !records.size || (!force && panel?.hidden)) return;
    const value = theme(), stamp = JSON.stringify(value);
    for (const item of records.values()) if (force || item.themeStamp !== stamp) {
      item.themeStamp = stamp; send(item, { type: 'aiyou-canvas:theme', ...value });
    }
  }
  function mountEditor(threadId, value) {
    const url = safeUrl(value);
    if (!url) throw new Error('画布未返回有效的受控工作区地址。');
    let item = records.get(threadId);
    if (item?.url === url && item.frame.isConnected) return item;
    item?.frame.remove();
    const frame = document.createElement('iframe'); frame.title = 'AIYOUcodex 创作画布';
    frame.dataset.canvasThread = threadId; frame.dataset.aiyouCanvasFrame = 'true'; frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('allow', 'clipboard-read; clipboard-write; fullscreen');
    item = { frame, url, loaded: false, state: {}, themeStamp: '' }; records.set(threadId, item);
    frame.onload = () => { syncTheme(true); render(); };
    frame.onerror = () => { if (visibleThreadId === threadId) { error = '画布界面加载失败，请重新连接。'; render(); } };
    frame.src = url; panel.querySelector('.aiyou-canvas-content').append(frame); syncTheme(true);
    return item;
  }
  function request(threadId, action = 'view', {signal} = {}) {
    return new Promise((resolve, reject) => {
      const binding = window.__AIYOUCODEX_CANVAS_REQUEST__;
      if (typeof binding !== 'function') return reject(new Error('本地画布后台尚未连接，请稍后重试。'));
      const requestId = `canvas-${crypto.randomUUID()}`;
      const cleanup = () => signal?.removeEventListener('abort', abort);
      const abort = () => { clearTimeout(timer); cleanup(); requests.delete(requestId); reject(new Error('画布设置读取已取消。')); };
      const timer = setTimeout(() => { cleanup(); requests.delete(requestId); reject(new Error('画布连接尚未完成，请重新连接。')); }, 30000);
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, {once: true});
      requests.set(requestId, { resolve, reject, timer, cleanup });
      binding(JSON.stringify({ requestId, action, threadId }));
    });
  }
  function resolve(value) {
    const task = requests.get(value?.requestId); if (!task) return;
    requests.delete(value.requestId); clearTimeout(task.timer); task.cleanup?.();
    value.ok ? task.resolve(value.data) : task.reject(new Error(value.error || '画布连接未完成。'));
  }
  async function mountModelSettings(container, {signal, context: expectedContext} = {}) {
    const threadId = context().threadId;
    const captured = expectedContext || context();
    if (!validThread(threadId)) throw new Error('请先打开一个对话，再配置画布模型。');
    const result = await request(threadId, 'settings-view', {signal});
    if (disposed || signal?.aborted || context().threadId !== threadId || !container.isConnected) throw new Error('当前对话已变化，请重新打开模型设置。');
    if (String(context().projectId || '') !== String(captured.projectId || '') || String(context().hostId || 'local') !== String(captured.hostId || 'local')) throw new Error('当前项目已变化，请重新打开模型设置。');
    const url = safeUrl(result?.editorUrl);
    if (!url) throw new Error('画布模型设置地址未通过本机适配校验。');
    const frame = document.createElement('iframe');
    frame.title = '画布媒体模型与 API'; frame.src = url;
    frame.dataset.aiyouCanvasSettings = threadId;
    frame.setAttribute('allow', 'clipboard-read; clipboard-write');
    container.replaceChildren(frame);
    return frame;
  }
  // Warm the real editor behind the stage. Do not close the stage or replace a
  // retained document until the writer confirms that the new node is on disk.
  let importing = false;
  async function importPreviz({threadId, requestId, blob, name, projectName}, stageActive) {
    const intent = generation, surface = api()?.getWorkspacePanelMount?.()?.surface;
    const active = () => !disposed && intent === generation && context().threadId === threadId &&
      surface?.isConnected && stageActive();
    if (importing || !validThread(threadId) || !active()) throw Error('当前工作区已变化或正在导入。');
    importing = true;
    const channel = new MessageChannel();
    let timer, item;
    try {
      const descriptor = await request(threadId);
      if (!active() || descriptor.threadId !== threadId) throw Error('对话已切换，导出已取消。');
      const url = new URL(safeUrl(descriptor.editorUrl));
      if (url.searchParams.get('sessionId') !== threadId || !url.pathname.endsWith('/aiyoucodex-dsh/canvas/workspace/')) throw Error('无法确认目标画布。');
      ensurePanel();
      if (panel.parentElement !== surface) surface.append(panel);
      if (!panel.hidden) throw Error('当前画布已变化，请重新导出。');
      visibleThreadId = threadId;
      panel.dataset.canvasPreparing = 'true';
      item = mountEditor(threadId, url.href);
      render();
      const deadline = Date.now() + 15000;
      while (!item.loaded) {
        if (!active() || !item.frame.isConnected || Date.now() > deadline) throw Error('未能连接创作画布，请重新导出。');
        await new Promise(resolve => setTimeout(resolve, 60));
      }
      if (!item.previz) throw Error('画布版本已更新，请保存工作并重新加载 AIYOUcodex。');
      const valid = () => active() && item === record() && item.frame.isConnected;
      if (!valid()) throw Error('已离开原对话，导出已取消。');
      const receipt = await new Promise((resolve, reject) => {
        const until = Date.now() + 65000;
        timer = setInterval(() => {
          if (!valid() || Date.now() > until) {
            channel.port1.postMessage({ cancel: true });
            reject(Error('导出中断，请先在原画布核对保存结果。'));
          }
        }, 250);
        channel.port1.onmessage = ({data}) => {
          if (!valid() || data?.requestId !== requestId) return reject(Error('目标画布已变化。'));
          if (data.prepared) { channel.port1.postMessage({ commit: true }); return; }
          if (!data.ok || !data.nodeId || !data.projectId) return reject(Error(data.error || '画布未确认保存。'));
          resolve(data);
        };
        item.frame.contentWindow.postMessage({ type: 'aiyou-canvas:previz', sessionId: threadId, requestId,
          blob, name, projectName }, url.origin, [channel.port2]);
      });
      if (valid()) {
        error = ''; pending = false;
        delete panel.dataset.canvasPreparing;
        show(threadId);
        syncTheme(true);
      }
      return receipt;
    } finally {
      clearInterval(timer);
      channel.port1.close(); channel.port2.close();
      if (panel) delete panel.dataset.canvasPreparing;
      importing = false;
    }
  }
  function show(threadId) {
    if (!validThread(threadId)) { error = '请先打开一个对话，再使用创作画布。'; return false; }
    const mount = api()?.getWorkspacePanelMount?.(); if (!mount) return false;
    ensurePanel(); if (panel.parentElement !== mount.surface) mount.surface.append(panel);
    api()?.closeOtherWorkspacePanels?.('canvas-workspace');
    window.postMessage({ type: 'codex-workspace-panel:open', panel: 'canvas-workspace' }, location.origin);
    returnFocus = document.activeElement; visibleThreadId = threadId; panel.hidden = false; panel.open = true;
    render(); return true;
  }
  async function connect(threadId, intent) {
    pending = true; error = ''; render();
    try {
      const value = await request(threadId);
      if (disposed || intent !== generation || panel?.hidden || context().threadId !== threadId) return;
      update({ ...value, threadId, autoOpen: false });
    } catch (failure) { if (!disposed && intent === generation) error = failure.message; }
    finally { if (!disposed && intent === generation) { pending = false; render(); } }
  }
  function open(value = {}) {
    const threadId = context().threadId;
    generation++; if (!show(threadId)) return false;
    if (value.projectId || value.showProjects) send(record(), { type: 'aiyou-canvas:open', ...value, sessionId: threadId });
    void connect(threadId, generation); return true;
  }
  function update(value) {
    if (disposed || !value || typeof value !== 'object') return;
    const threadId = value.threadId || value.sessionId || value.session?.threadId;
    if (!validThread(threadId)) return;
    const shouldOpen = value.autoOpen === true || ['open', 'open-request', 'open_requested'].includes(value.type);
    if (threadId !== context().threadId) return;
    if (shouldOpen && panel?.hidden !== false) { generation++; if (!show(threadId)) return; }
    if (!panel || panel.hidden || visibleThreadId !== threadId) return;
    const url = value.editorUrl || value.workspaceUrl || value.session?.editorUrl;
    let item = record(); if (url) item = mountEditor(threadId, url);
    if (item && (value.projectId || value.showProjects)) {
      const target = { type: 'aiyou-canvas:open', sessionId: threadId, projectId: value.projectId, documentId: value.documentId, showProjects: value.showProjects };
      item.pendingOpen = target; if (item.loaded) { send(item, target); item.pendingOpen = null; }
    }
    render();
  }
  function close() {
    generation++; pending = false;
    if (panel) { panel.hidden = true; panel.open = false; }
    render();
    returnFocus?.focus?.({ preventScroll: true }); returnFocus = null;
  }
  function onMessage(event) {
    if (disposed) return;
    if (event.source === window && event.origin === location.origin && event.data?.type === 'codex-workspace-panel:open' && event.data.panel !== 'canvas-workspace') { close(); return; }
    const item = [...records.values()].find(row => row.frame.contentWindow === event.source && new URL(row.url).origin === event.origin);
    if (!item) return;
    if (event.data?.type === 'aiyou-canvas:ready') {
      item.previz = event.data.previz === true && event.data.sessionId === item.frame.dataset.canvasThread;
      item.frame.dataset.previz = String(item.previz);
      item.loaded = true; item.visible = undefined; item.frame.dataset.canvasReady = 'true'; syncTheme(true);
      if (item.pendingOpen) { send(item, item.pendingOpen); item.pendingOpen = null; }
      render();
    }
    if (event.data?.type === 'aiyou-canvas:theme-settings' && item === record() && !panel?.hidden) {
      if (window.__AIYOUCODEX_THEME__?.openSettings) window.__AIYOUCODEX_THEME__.openSettings();
      else api()?.openShortcutSettings?.();
    }
    if (event.data?.type === 'aiyou-canvas:state') { item.state = { projectTitle: String(event.data.projectTitle || '').slice(0, 200), role: event.data.role }; render(); }
  }
  window.addEventListener('message', onMessage);
  const observer = new MutationObserver(() => syncTheme());
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme', 'data-aiyou-theme'] });
  if (document.head) observer.observe(document.head, { subtree: true, childList: true, characterData: true });
  const timer = setInterval(() => {
    if (panel && !panel.hidden && context().threadId !== visibleThreadId) close();
    syncTheme();
  }, 1000);
  const style = document.createElement('style'); style.id = 'aiyou-canvas-workspace-style';
  document.getElementById(style.id)?.remove();
  style.textContent = `#${ID}{display:flex;flex-direction:column;overflow:hidden!important;--codex-workspace-panel-width:760px}#${ID}[hidden]{display:none!important}#${ID} .aiyou-canvas-head{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--aiyou-card-border,var(--color-border-default,#8884));flex:none;background:var(--aiyou-fill-panel,var(--color-background-panel,Canvas));color:var(--aiyou-text,var(--color-text-primary,CanvasText))}#${ID} .aiyou-canvas-head strong{display:flex;gap:9px;align-items:center;font-size:14px;white-space:nowrap}#${ID} svg{width:19px;height:19px}#${ID} [data-canvas-sync]{font-size:11px;color:var(--aiyou-muted,var(--color-text-secondary,#888));flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#${ID} button{color:inherit;font:inherit;cursor:pointer;border:1px solid var(--aiyou-card-border,var(--color-border-default,#8884));border-radius:var(--aiyou-radius-button,8px);background:var(--aiyou-fill-control,var(--color-background-panel,Canvas));padding:7px 10px}#${ID} [data-canvas-close]{min-width:32px;font-size:20px;padding:2px 8px}#${ID} .aiyou-canvas-content{flex:1;min-height:0;position:relative;overflow:hidden}#${ID} iframe{display:block;width:100%;height:100%;border:0}#${ID} iframe[hidden]{display:none!important}#${ID} [data-canvas-loading]{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;gap:8px;padding:30px;background:var(--aiyou-fill-panel,var(--color-background-panel,Canvas));color:var(--aiyou-text,var(--color-text-primary,CanvasText))}#${ID} [data-canvas-loading][hidden]{display:none!important}#${ID} [data-canvas-loading] p{font-size:13px;max-width:32em;line-height:1.6;color:var(--aiyou-muted,var(--color-text-secondary,#888))}`;
  style.textContent += '#' + ID + '[hidden][data-canvas-preparing]{display:flex!important;position:fixed!important;inset:0!important;width:min(100%,var(--codex-workspace-panel-width,760px))!important;height:100%!important;opacity:0.001!important;z-index:-1!important;pointer-events:none!important}';
  document.head.append(style);
  function destroy({ retainPanel = false } = {}) {
    disposed = true; generation++; observer.disconnect(); clearInterval(timer); window.removeEventListener('message', onMessage);
    for (const task of requests.values()) { clearTimeout(task.timer); task.cleanup?.(); task.reject(new Error('画布连接已更新。')); } requests.clear();
    if (!retainPanel) panel?.remove(); style.remove();
  }
  if (panel) { ensurePanel(); visibleThreadId = panel.dataset.canvasThread || ''; }
  window[KEY] = { version: VERSION, open, close, update, resolve, destroy, importPreviz, mountModelSettings, onBridgeReady() { if (panel && !panel.hidden) void connect(visibleThreadId, generation); }, snapshot() { return { version: VERSION, threadId: visibleThreadId, visible: Boolean(panel && !panel.hidden), pending, error, frames: records.size, state: record()?.state || {} }; } };
})();

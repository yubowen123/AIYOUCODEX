let panelVisible = true;
const BASE = '/aiyoucodex-dsh/canvas';
const query = new URLSearchParams(location.search);
const sessionId = query.get('sessionId') || '';
const hostOrigin = query.get('hostOrigin') || location.origin;
const $ = id => document.getElementById(id);
const svgNS = 'http://www.w3.org/2000/svg';
let projects = [], current = null, collaboration = null, writerFrame = null, writerKey = '', panelId = crypto.randomUUID(), cursor = 0;
let busy = false, disposed = false, chain = Promise.resolve(), themeValue, collaborationBusy = false, requestsBusy = false;
const assetAttempts = new Map(), utilityFrames = new Map();
let utilityReturnFocus;
let assetPickerGeneration = 0, assetSelection = null;
let mirrorState = { zoom: 1, x: 0, y: 0 }, mirrorDrag = null;
function element(tag, props = {}, text = '') {
  const value = document.createElement(tag);
  for (const [key, data] of Object.entries(props)) if (data !== undefined) value.setAttribute(key, String(data));
  if (text) value.textContent = text; return value;
}
function button(text, action, props = {}) {
  const result = element('button', { type: 'button', ...props }, text);
  result.addEventListener('click', () => void perform(action)); return result;
}
function notice(message = '', error = false) {
  $('notice').textContent = message; $('notice').hidden = !message; $('notice').dataset.error = String(error);
}
async function api(route, value) {
  const response = await fetch(BASE + route, { ...(value === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...value, sessionId }) }), cache: 'no-store' });
  const data = await response.json();
  if (!response.ok || !data.ok) throw Object.assign(new Error(data.error?.message || data.error || '画布请求未完成。'), { code: data.code });
  return data.value;
}
function updateBusy() {
  $('workspace').setAttribute('aria-busy', String(busy));
  for (const target of document.querySelectorAll('[data-busy-control],#create-project button,#project-name,#refresh-projects,#back-projects,#take-control')) target.disabled = busy;
}
function perform(action) {
  const task = chain.catch(() => {}).then(async () => {
    if (disposed) return;
    busy = true; updateBusy(); notice();
    try { return await action(); } catch (error) { if (!disposed) notice(error.message, true); }
    finally { busy = false; updateBusy(); }
  });
  chain = task; return task;
}
function publish() {
  if (window.parent !== window) window.parent.postMessage({ type: 'aiyou-canvas:state', sessionId, projectId: current?.projectId || '', projectTitle: current?.title || '', role: collaboration?.role || '' }, hostOrigin);
}
function relativePage(route, context = {}) {
  const url = new URL(route, location.href);
  for (const [key, value] of Object.entries({ sessionId, ...context })) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  return url.href;
}
async function loadProjects() {
  const value = await api('/projects?' + new URLSearchParams({ sessionId }));
  projects = Array.isArray(value.projects) ? value.projects : [];
  renderProjects(); return value;
}
function projectDate(project) {
  const at = project.lastOpenedAt || project.updatedAt || project.createdAt;
  return at ? new Date(at).toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚未打开';
}
function renderProjects() {
  const root = $('project-list'); root.replaceChildren(); $('project-count').textContent = String(projects.length);
  if (!projects.length) {
    const empty = element('div', { class: 'empty-state' }); empty.append(element('strong', {}, '从一个项目开始'), element('span', {}, '创建画布，将文字、图片、视频和参考素材放在一起。'));
    root.append(empty); return;
  }
  for (const project of projects) {
    const card = element('article', { class: 'project-card', 'data-project-id': project.projectId });
    const top = element('div', { class: 'project-card-top' });
    top.append(element('span', { class: 'project-mark', 'aria-hidden': 'true' }, '▧'), element('h3', {}, project.title || '未命名项目'));
    card.append(top, element('p', { class: 'project-meta' }, `${project.documents?.length || 0} 个画布文档 · ${projectDate(project)}`));
    const actions = element('div', { class: 'project-actions' });
    actions.append(button('打开项目 →', () => openProject(project.projectId), { 'data-busy-control': '', 'data-open-project': project.projectId }), button('重命名', () => renameProject(project, card), { class: 'quiet', 'data-busy-control': '', 'data-rename-project': project.projectId }));
    card.append(actions);
    if (project.documents?.length > 1) {
      const details = element('details', { class: 'project-documents' }); details.append(element('summary', {}, '已有画布文档'));
      for (const document of project.documents) details.append(button((document.active ? '当前 · ' : '') + (document.title || document.documentId), () => openProject(project.projectId, document.documentId), { 'data-busy-control': '' }));
      card.append(details);
    }
    root.append(card);
  }
}
async function renameProject(project, card) {
  const previous = card.querySelector('.project-card-top');
  if (!previous || card.querySelector('form')) return;
  const form = element('form', { class: 'rename-form' });
  const input = element('input', { 'aria-label': '项目名称', maxlength: 120, required: '' }); input.value = project.title || '';
  const save = element('button', { type: 'submit' }, '保存名称');
  const cancel = element('button', { type: 'button', class: 'quiet' }, '取消');
  cancel.onclick = () => { form.replaceWith(previous); };
  form.append(input, save, cancel); previous.replaceWith(form); input.focus(); input.select();
  form.onsubmit = event => { event.preventDefault(); if (!input.value.trim()) return; void perform(async () => { await api('/projects', { operation: 'rename', projectId: project.projectId, title: input.value.trim() }); await loadProjects(); }); };
}
async function openProject(projectId, documentId = '', takeControl = false) {
  if (!projectId) return;
  if (current?.projectId === projectId && (!documentId || documentId === current.documentId)) {
    if (takeControl) collaboration = await api('/take-control', { sessionId, projectId, panelId });
    renderEditor(); return;
  }
  closeUtility();
  const previousProjectId = current?.projectId;
  const next = await api('/projects/open', { sessionId, projectId, ...(documentId ? { documentId } : {}), ...(previousProjectId ? { previousProjectId } : {}) });
  const nextPanel = crypto.randomUUID();
  const joined = await api('/join', { sessionId, projectId: next.projectId, panelId: nextPanel, ...(next.documentId ? { documentId: next.documentId } : {}) });
  current = next; panelId = nextPanel; collaboration = joined; mirrorState = { zoom: 1, x: 0, y: 0 }; writerKey = '';
  $('projects-view').hidden = true; $('editor-view').hidden = false; renderEditor(); publish();
}
async function showProjects() {
  const project = current;
  if (project) await api('/projects/leave', { sessionId, projectId: project.projectId, panelId });
  closeUtility(); current = null; collaboration = null; writerFrame?.remove(); writerFrame = null; writerKey = '';
  $('canvas-view').replaceChildren(); $('editor-view').hidden = true; $('projects-view').hidden = false;
  publish(); await loadProjects();
}
function renderEditor() {
  if (!current) return;
  const writer = collaboration?.role === 'writer';
  $('project-title').textContent = current.title || '未命名项目';
  $('collaboration-state').textContent = writer ? `正在编辑 · ${collaboration?.panels?.length || 1} 个协同视图` : `协同查看 · 版本 ${collaboration?.revision || 0}`;
  $('take-control').hidden = writer; $('take-control').disabled = busy;
  $('canvas-view').dataset.canvasRole = writer ? 'writer' : 'follower';
  if (writer) {
    const documentId = collaboration.writerDocumentRef?.replace(/^project:/, '') || current.documentId;
    const key = JSON.stringify([current.projectId, documentId, collaboration.writerToken]);
    if (key !== writerKey || !writerFrame?.isConnected) {
      writerKey = key; writerFrame?.remove();
      writerFrame = element('iframe', { title: '创作画布', 'data-native-canvas': '', sandbox: 'allow-scripts allow-forms allow-same-origin allow-downloads' });
      writerFrame.src = relativePage('../ui/', { projectId: current.projectId, documentId, panelId, writerToken: collaboration.writerToken || '', baseRevision: collaboration.baseRevision || 0 });
      writerFrame.onload = () => applyThemeToFrame(writerFrame);
      $('canvas-view').replaceChildren(writerFrame);
    }
  } else {
    writerFrame?.remove(); writerFrame = null; writerKey = ''; if (panelVisible) renderMirror();
  }
}
function svgElement(tag, props) { const node = document.createElementNS(svgNS, tag); for (const [key, value] of Object.entries(props)) node.setAttribute(key, String(value)); return node; }
function renderMirror() {
  const nodes = collaboration?.snapshot?.nodes || [], edges = collaboration?.snapshot?.connections || collaboration?.snapshot?.edges || [];
  let container = $('canvas-view').querySelector('.mirror');
  if (!container) {
    container = element('div', { class: 'mirror', 'data-canvas-mirror': '' });
    const controls = element('div', { class: 'mirror-controls' });
    const control = (label, action, aria) => { const el = element('button', { type: 'button', 'aria-label': aria || label }, label); el.onclick = action; return el; };
    controls.append(control('＋', () => { mirrorState.zoom = Math.min(8, mirrorState.zoom * 1.25); renderMirror(); }, '放大共享画布'), control('−', () => { mirrorState.zoom = Math.max(.2, mirrorState.zoom / 1.25); renderMirror(); }, '缩小共享画布'), control('全图', () => { mirrorState = { zoom: 1, x: 0, y: 0 }; renderMirror(); }));
    container.append(controls, svgElement('svg', { 'aria-label': '共享画布实时只读视图', role: 'img' })); $('canvas-view').replaceChildren(container);
  }
  const graph = container.querySelector('svg'), position = n => ({ x: Number(n.x ?? n.position?.x) || 0, y: Number(n.y ?? n.position?.y) || 0, width: Math.max(120, Number(n.width) || 300), height: Math.max(90, Number(n.height) || 220) });
  const positions = new Map(nodes.map(n => [n.id, position(n)]));
  const left = nodes.length ? Math.min(...nodes.map(n => positions.get(n.id).x)) - 60 : 0;
  const top = nodes.length ? Math.min(...nodes.map(n => positions.get(n.id).y)) - 60 : 0;
  const right = nodes.length ? Math.max(...nodes.map(n => { const p = positions.get(n.id); return p.x + p.width; })) + 60 : 1200;
  const bottom = nodes.length ? Math.max(...nodes.map(n => { const p = positions.get(n.id); return p.y + p.height; })) + 60 : 800;
  const width = (right - left) / mirrorState.zoom, height = (bottom - top) / mirrorState.zoom;
  graph.setAttribute('viewBox', `${left + mirrorState.x} ${top + mirrorState.y} ${width} ${height}`);
  const children = [];
  for (const edge of edges) {
    const a = positions.get(edge.from || edge.source), b = positions.get(edge.to || edge.target); if (!a || !b) continue;
    const x1 = a.x + a.width, y1 = a.y + a.height / 2, x2 = b.x, y2 = b.y + b.height / 2;
    children.push(svgElement('path', { d: `M${x1} ${y1}C${x1 + 80} ${y1},${x2 - 80} ${y2},${x2} ${y2}`, stroke: 'var(--dsh-canvas-edge,var(--line))', 'stroke-width': 2, fill: 'none' }));
  }
  for (const node of nodes) {
    const p = positions.get(node.id), group = svgElement('g', { transform: `translate(${p.x} ${p.y})`, 'data-shared-node-id': node.id });
    group.append(svgElement('rect', { width: p.width, height: p.height, rx: 12, fill: 'var(--dsh-canvas-node,var(--surface))', stroke: node.isSelected ? 'var(--accent)' : 'var(--line)', 'stroke-width': 2 }));
    const label = svgElement('text', { x: 12, y: 24, fill: 'var(--ink)', 'font-size': 14 }); label.textContent = node.nodeName || node.type || '节点'; group.append(label);
    const media = node.referenceAssetId;
    if (media) {
      const href = BASE + '/file?' + new URLSearchParams({ sessionId, projectId: current.projectId, assetId: media });
      if (['video', 'audio'].includes(node.mediaKind)) {
        const foreign = svgElement('foreignObject', { x: 10, y: 36, width: p.width - 20, height: p.height - 46 });
        const control = element(node.mediaKind, { src: href, controls: '', preload: 'none', 'aria-label': node.nodeName || node.mediaKind });
        control.style.cssText = 'width:100%;height:100%;object-fit:contain;opacity:1'; foreign.append(control); foreign.onpointerdown = e => e.stopPropagation(); group.append(foreign);
      } else group.append(svgElement('image', { href, x: 10, y: 36, width: p.width - 20, height: p.height - 46, preserveAspectRatio: 'xMidYMid meet' }));
    } else {
      const foreign = svgElement('foreignObject', { x: 12, y: 38, width: p.width - 24, height: p.height - 48 });
      foreign.append(element('div', { class: 'mirror-node-text', xmlns: 'http://www.w3.org/1999/xhtml' }, node.textPreview || node.outputPreview || node.promptPreview || node.errorMsg || node.type || '')); group.append(foreign);
    }
    children.push(group);
  }
  graph.replaceChildren(...children);
  graph.onpointerdown = event => { graph.setPointerCapture?.(event.pointerId); mirrorDrag = { x: event.clientX, y: event.clientY, viewX: mirrorState.x, viewY: mirrorState.y }; };
  graph.onpointermove = event => { if (!mirrorDrag) return; const rect = graph.getBoundingClientRect(); mirrorState.x = mirrorDrag.viewX - (event.clientX - mirrorDrag.x) * width / Math.max(1, rect.width); mirrorState.y = mirrorDrag.viewY - (event.clientY - mirrorDrag.y) * height / Math.max(1, rect.height); graph.setAttribute('viewBox', `${left + mirrorState.x} ${top + mirrorState.y} ${width} ${height}`); };
  graph.onpointerup = graph.onpointercancel = () => { mirrorDrag = null; };
  let empty = container.querySelector('.mirror-empty');
  if (!nodes.length) { if (!empty) { empty = element('p', { class: 'mirror-empty', role: 'status' }); container.append(empty); } empty.textContent = collaboration?.snapshot ? '当前画布尚无节点。' : '等待编辑画布载入实际项目…'; } else empty?.remove();
}
async function pollCollaboration() {
  if (disposed || !current || collaborationBusy || busy) return;
  collaborationBusy = true; const projectId = current.projectId, requestPanel = panelId;
  try {
    const value = await api('/collaboration?' + new URLSearchParams({ sessionId, projectId, panelId }));
    if (!disposed && current?.projectId === projectId && panelId === requestPanel) { collaboration = value; renderEditor(); publish(); }
  } catch (error) { if (!disposed && current?.projectId === projectId) notice(error.message, true); }
  finally { collaborationBusy = false; }
}
function frameContext() { return { projectId: current.projectId }; }
function showUtilitySurface(title) {
  if ($('utility-view').hidden) utilityReturnFocus = document.activeElement;
  $('utility-view').hidden = false; $('utility-title').textContent = title;
  $('editor-view').inert = true; $('projects-view').inert = true; $('utility-close').focus({ preventScroll: true });
}
function openUtility(kind) {
  if (!current) return;
  showUtilitySurface(kind === 'tools' ? '创作工具' : '模型与服务'); $('asset-picker').hidden = true;
  const url = relativePage(kind === 'tools' ? '../ui/creative-tools.html' : '../model-settings/', frameContext());
  let frame = utilityFrames.get(url);
  const previous = $('utility-frame');
  if (!frame) {
    frame = previous && !previous.src ? previous : element('iframe', { sandbox: 'allow-scripts allow-forms allow-same-origin allow-downloads' });
    frame.title = kind === 'tools' ? 'AIYOUcodex 创作工具' : 'AIYOUcodex 模型设置';
    frame.onload = () => applyThemeToFrame(frame); frame.src = url; utilityFrames.set(url, frame);
    if (!frame.isConnected) $('utility-view').append(frame);
  }
  if (previous && previous !== frame) { previous.removeAttribute('id'); previous.hidden = true; }
  frame.id = 'utility-frame'; frame.hidden = false; applyThemeToFrame(frame);
}
function closeUtility() {
  settleAssetSelection(null);
  assetPickerGeneration++; $('utility-view').hidden = true; $('editor-view').inert = false; $('projects-view').inert = false;
  if (utilityReturnFocus?.isConnected) utilityReturnFocus.focus({ preventScroll: true }); utilityReturnFocus = null;
}
function settleAssetSelection(assetId) {
  const selection = assetSelection; assetSelection = null;
  if (selection) selection.source.postMessage({ type: 'aiyou-canvas:pick-asset-result', requestId: selection.requestId, projectId: selection.projectId, sessionId: selection.sessionId, panelId: selection.panelId, assetId }, location.origin);
}
async function openAssets(selection = null) {
  if (!current) return;
  settleAssetSelection(null); assetSelection = selection;
  showUtilitySurface(selection ? '选择时间线素材' : '插入素材'); if ($('utility-frame')) $('utility-frame').hidden = true; $('asset-picker').hidden = false;
  await loadAssets();
}
async function loadAssets() {
  if (!current || $('asset-picker').hidden) return;
  const target = current.projectId, requestGeneration = ++assetPickerGeneration;
  const parameters = new URLSearchParams({ sessionId, projectId: target, query: $('asset-query').value.trim(), scope: $('asset-scope').value });
  $('asset-list').replaceChildren(element('p', { class: 'project-meta', role: 'status' }, '正在读取素材原件…'));
  const value = await api('/assets?' + parameters);
  if (disposed || current?.projectId !== target || requestGeneration !== assetPickerGeneration) return;
  const list = (Array.isArray(value) ? value : value.assets || []).filter(asset => !assetSelection?.kinds || assetSelection.kinds.includes(asset.kind));
  $('asset-list').replaceChildren();
  if (!list.length) {
    const empty = element('div', { class: 'empty-state' }); empty.append(element('strong', {}, '暂无匹配素材'), element('span', {}, $('asset-scope').value === 'project' ? '可切换到全部素材，或先在 AIYOUcodex 素材库添加文件夹。' : '先在 AIYOUcodex 素材库添加文件夹并扫描原件。')); $('asset-list').append(empty); return;
  }
  for (const asset of list) {
    const card = element('article', { class: 'asset-card', 'data-asset-id': asset.id });
    if (asset.kind === 'image') card.append(element('img', { src: BASE + '/file?' + new URLSearchParams({ sessionId, projectId: target, assetId: asset.id }), alt: asset.name || '图片素材', loading: 'lazy' }));
    else card.append(element('span', { class: 'asset-kind', 'aria-hidden': 'true' }, { video: '▷', audio: '♫', text: 'T' }[asset.kind] || '▧'));
    card.append(element('strong', {}, asset.name || asset.id), element('span', { class: 'project-meta' }, ({ image: '图片', video: '视频', audio: '音频', text: '文本' }[asset.kind] || asset.kind || '素材') + (asset.size ? ' · ' + (asset.size / 1024 / 1024).toFixed(1) + ' MB' : '')));
    card.append(button(assetSelection ? '使用此素材' : '插入画布', () => assetSelection ? selectAsset(asset.id, target, asset.kind) : importAsset(asset.id, target), { 'data-busy-control': '', 'data-import-asset': asset.id })); $('asset-list').append(card);
  }
}
function selectAsset(assetId, projectId, kind) {
  if (!assetSelection || !assetSelection.kinds.includes(kind) || assetSelection.projectId !== projectId || current?.projectId !== projectId || assetSelection.source !== writerFrame?.contentWindow) throw new Error('素材选择目标已变化，请重新选择。');
  settleAssetSelection(assetId); closeUtility();
}
// Import through the selected document's native writer. Never infer a destination
// from the global project list, or take editing rights from another window.
async function acceptPreviz(data, port) {
  const { requestId, blob } = data;
  const extensions = new Map([['image/png', 'png'], ['video/mp4', 'mp4'], ['video/webm', 'webm']]);
  const mime = blob instanceof Blob ? blob.type.split(';')[0].toLowerCase() : '';
  const ext = extensions.get(mime);
  const reply = result => port.postMessage({ requestId, ...result });
  let cancelled = false, confirm, writer;
  port.onmessage = ({data}) => {
    if (data?.cancel) cancelled = true;
    if (data?.cancel || data?.commit) confirm?.(data.commit && !cancelled);
  };
  function check() {
    if (cancelled || disposed) throw Error('已取消本次预演导出。');
  }
  try {
    if (!ext || !blob.size || blob.size > 128 * 1024 * 1024 ||
        typeof requestId !== 'string' || !/^[a-zA-Z0-9_.-]{1,180}$/.test(requestId)) throw Error('预演文件格式或大小不正确。');
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const signature = { png: [137,80,78,71,13,10,26,10], webm: [26,69,223,163], mp4: [102,116,121,112] }[ext];
    if (!signature.every((byte, i) => header[i + (ext === 'mp4' ? 4 : 0)] === byte)) throw Error('预演媒体文件不完整。');
    check();
    if (!current) {
      const { selectedProjectId } = await loadProjects();
      check();
      const title = ('3D 预演 · ' + (String(data.projectName || '').trim() || '新场景')).slice(0, 100);
      const target = selectedProjectId || (await api('/projects', { operation: 'create', title })).projectId;
      check();
      await openProject(target);
    }
    const frame = writerFrame, projectId = current?.projectId;
    if (!frame || !projectId || collaboration?.role !== 'writer') throw Error('该画布正在其他窗口编辑，请先在创作画布取得编辑权。');
    const verify = () => {
      check();
      if (collaboration?.role !== 'writer' || !frame.isConnected || frame !== writerFrame || projectId !== current?.projectId) throw Error('画布项目已切换。');
    };
    const deadline = Date.now() + 18000;
    while (!frame.contentWindow.__DSH_CANVAS__?.stagePreviz) {
      verify();
      if (Date.now() > deadline) throw Error('画布编辑器未就绪，请重新打开画布。');
      await new Promise(resolve => setTimeout(resolve, 70));
    }
    writer = frame.contentWindow.__DSH_CANVAS__;
    const stem = String(data.name || '3D 预演').replace(/\.[^.]*$/, '').replace(/[\x00-\x1f\\/:*?"<>|]/g,'_').slice(0, 70);
    const assetId = await writer.stagePreviz(new File([blob], (stem || '3D 预演') + '.' + ext, {type:mime}), verify, requestId);
    verify();
    const before = await api('/command', { projectId, action: 'snapshot', requestId: crypto.randomUUID() });
    verify();
    const proceed = await new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 3500);
      confirm = value => { clearTimeout(timer); resolve(value); };
      reply({prepared:true});
    });
    if (!proceed) throw Error('预演台已关闭或对话已切换。');
    verify();
    const result = await api('/command', { projectId, action: 'import_asset', payload:{assetId}, expectedRevision: before.revision, requestId });
    const nodeId = result.actionResult?.nodeId;
    if (result.status !== 'completed' || result.projectId !== projectId || result.actionResult?.importedAssetId !== assetId ||
        !nodeId || !result.snapshot?.nodes?.some(node => node.id === nodeId) || !result.saveReceipt?.bytes) {
      throw Error('画布未确认节点保存，请先核对原项目。');
    }
    closeUtility();
    publish();
    notice(ext === 'png' ? '预演图片已插入并保存。' : '预演视频已插入并保存。');
    reply({ok:true, projectId, nodeId, projectName: current.title});
  } catch (error) {
    reply({error: error.message || '导入预演失败。'});
  } finally { writer?.releasePreviz?.(requestId); port.close(); }
}
async function importAsset(assetId, projectId) {
  if (current?.projectId !== projectId) throw new Error('项目已切换，请重新选择素材。');
  const key = projectId + ':' + assetId;
  if (!assetAttempts.has(key)) {
    const before = await api('/command', { sessionId, projectId, action: 'snapshot', requestId: crypto.randomUUID() });
    if (current?.projectId !== projectId) throw new Error('项目已切换，请重新选择素材。');
    assetAttempts.set(key, { sessionId, projectId, action: 'import_asset', payload: { assetId }, expectedRevision: before.revision, requestId: crypto.randomUUID() });
  }
  try { await api('/command', assetAttempts.get(key)); assetAttempts.delete(key); notice('素材已插入并保存。'); closeUtility(); }
  catch (error) { if (error.code && !['RECEIPT_TIMEOUT', 'ABORTED', 'REQUEST_UNCERTAIN', 'CANVAS_CLOSED', 'DISPOSED'].includes(error.code)) assetAttempts.delete(key); throw error; }
}
const paletteTokens = ['bg', 'surface', 'surface-raised', 'ink', 'muted', 'line', 'accent', 'danger', 'warning', 'success'];
function setTheme(root, value) {
  const mode = value.mode === 'dark' ? 'dark' : 'light'; root.style.colorScheme = mode;
  root.dataset.aiyouHarnessMode = mode; root.dataset.aiyouHarnessTheme = String(value.themeId || 'system').slice(0, 80);
  root.classList.toggle('dark', mode === 'dark');
  for (const name of paletteTokens) {
    const color = value.palette?.[name];
    if (typeof color === 'string' && color.length < 500 && CSS.supports('color', color)) root.style.setProperty('--' + name, color);
  }
  const css = getComputedStyle(document.documentElement), canvas = { bg: 'bg', node: 'surface', panel: 'surface', toolbar: 'surface-raised', text: 'ink', muted: 'muted', border: 'line', accent: 'accent', grid: 'line', edge: 'accent' };
  for (const [name, palette] of Object.entries(canvas)) {
    const color = value.palette?.[palette] || css.getPropertyValue('--' + palette).trim();
    if (color && CSS.supports('color', color)) root.style.setProperty('--dsh-canvas-' + name, color);
  }
  // Surface transparency belongs to chrome, never the media pixels.
  root.style.setProperty('--dsh-canvas-image-opacity', '1'); root.style.setProperty('--dsh-canvas-grid-size', '20');
}
function applyThemeToFrame(frame) {
  if (!themeValue || !frame?.isConnected || !frame.src || new URL(frame.src).origin !== location.origin) return;
  try { if (frame.contentDocument?.documentElement) setTheme(frame.contentDocument.documentElement, themeValue); } catch { /* Native browser isolates an unowned document. */ }
}
function applyTheme(value) {
  themeValue = value; setTheme(document.documentElement, value);
  for (const frame of document.querySelectorAll('iframe')) applyThemeToFrame(frame);
}
async function pollOpenRequests() {
  if (disposed || requestsBusy) return; requestsBusy = true;
  try {
    const value = await api('/open-requests?' + new URLSearchParams({ sessionId, cursor: String(cursor) }));
    if (disposed) return; cursor = value.cursor;
    for (const request of value.requests || []) if (request.sessionId === sessionId) await perform(() => request.showProjects ? showProjects() : openProject(request.projectId, request.documentId || '', request.takeControl));
  } catch { /* Next poll resumes from the last confirmed cursor. */ }
  finally { requestsBusy = false; }
}
window.addEventListener('message', event => {
  const data = event.data;
  if (!data || typeof data !== 'object') return;
  if (event.source === window.parent && event.origin === hostOrigin) {
    if (data.type === 'aiyou-canvas:visibility' && typeof data.visible === 'boolean') {
      panelVisible = data.visible;
      // Retain the editor, drafts, commands and collaboration lease. A hidden
      // read-only mirror can be rebuilt from the most recent collaboration data.
      if (!panelVisible) $('canvas-view').querySelector('.mirror')?.remove();
      else if (current && collaboration?.role !== 'writer') renderEditor();
    }
    if (data.type === 'aiyou-canvas:previz' && data.sessionId === sessionId && event.ports[0] && window.parent !== window) {
      void perform(() => acceptPreviz(data, event.ports[0]));
    }
    if (data.type === 'aiyou-canvas:theme') applyTheme(data);
    if (data.type === 'aiyou-canvas:open' && data.sessionId === sessionId) void perform(() => data.showProjects ? showProjects() : openProject(data.projectId, data.documentId || '', data.takeControl));
    return;
  }
  if (!writerFrame || event.source !== writerFrame.contentWindow || event.origin !== location.origin || data.projectId !== current?.projectId) return;
  if (data.type === 'dsh-canvas-show-projects' || data.type === 'aiyouplus:project-manager') void perform(showProjects);
  if (data.type === 'dsh-canvas-open-project') void perform(() => openProject(data.targetProjectId || data.projectId, data.documentId || ''));
  if (data.type === 'aiyou-canvas:pick-asset' && data.sessionId === sessionId && data.panelId === panelId && typeof data.requestId === 'string' && /^[A-Za-z0-9_.-]{1,200}$/.test(data.requestId) && Array.isArray(data.kinds) && data.kinds.length && data.kinds.every(kind => ['video', 'audio'].includes(kind))) {
    const selection = { source: event.source, projectId: current.projectId, sessionId, panelId, requestId: data.requestId, kinds: data.kinds };
    void perform(() => openAssets(selection));
  }
  if (data.type === 'dsh-canvas-open-asset-library') void perform(openAssets);
  if (data.type === 'dsh-canvas-open-theme-settings') window.parent.postMessage({ type: 'aiyou-canvas:theme-settings', sessionId }, hostOrigin);
  if (data.type === 'dsh-canvas-import-result') notice(data.ok ? '素材已插入并保存。' : data.error || '素材插入失败。', !data.ok);
});
$('create-project').onsubmit = event => { event.preventDefault(); const title = $('project-name').value.trim(); if (!title) return; void perform(async () => { const created = await api('/projects', { operation: 'create', title }); $('project-name').value = ''; await loadProjects(); await openProject(created.projectId); }); };
$('refresh-projects').onclick = () => void perform(loadProjects);
$('back-projects').onclick = () => void perform(showProjects);
$('take-control').onclick = () => void perform(async () => { collaboration = await api('/take-control', { sessionId, projectId: current.projectId, panelId }); renderEditor(); publish(); });
$('assets').onclick = () => void perform(() => openAssets());
$('asset-search-form').onsubmit = event => { event.preventDefault(); void perform(loadAssets); };
$('asset-scope').onchange = () => void perform(loadAssets);
$('tools').onclick = () => openUtility('tools'); $('models').onclick = () => openUtility('models'); $('utility-close').onclick = closeUtility;
const collaborationTimer = setInterval(() => void pollCollaboration(), 900), openTimer = setInterval(() => void pollOpenRequests(), 1000);
window.addEventListener('pagehide', () => {
  disposed = true; clearInterval(collaborationTimer); clearInterval(openTimer);
  if (current) void fetch(BASE + '/close', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true, body: JSON.stringify({ sessionId, projectId: current.projectId, panelId }) }).catch(() => {});
}, { once: true });
if (!sessionId) notice('缺少当前对话标识，请从 AIYOUcodex 侧栏重新打开。', true);
else void perform(async () => { await loadProjects(); const initial = query.get('projectId'); if (initial) await openProject(initial, query.get('documentId') || ''); });
if (window.parent !== window) window.parent.postMessage({ type: 'aiyou-canvas:ready', previz: true, sessionId }, hostOrigin);

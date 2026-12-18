import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { connectFixtureBrowser, waitForBrowserState } from "./helpers/browser-state.mjs";

const source = await readFile(new URL("../inject/conversation-preview.user.js", import.meta.url), "utf8");
const candidates = [process.env.AIYOUCODEX_TEST_BROWSER, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium",
  ...[process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).map(root => path.join(root, "Google/Chrome/Application/chrome.exe"))].filter(Boolean);
let executable;
for (const candidate of candidates) { try { await access(candidate); executable = candidate; break; } catch {} }

// The installed host conditionally removes quick chat. Its new-chat button is
// also wrapped for drag/drop; the next ancestor with two buttons is then the
// ENTIRE header (product picker + search), not a new-chat action row.
function header(quick = false, wrapped = true) {
  const chat = '<button aria-label="New chat"><span class="text-fade-truncate">New chat</span></button>';
  return `<div id="native-header" class="header">
    <div id="native-toolbar" class="toolbar"><button>Codex</button><div class="controls"><span><button aria-label="Search">Search</button></span><span><button aria-label="Notifications">Bell</button></span></div></div>
    <div class="action-group"><div class="chat-row">${wrapped ? `<div class="drag-wrapper">${chat}</div>` : chat}${quick ? '<div><button aria-label="Start an instant chat">Quick</button></div>' : ''}</div></div>
  </div>`;
}

test("shortcut grid stays above conversations with optional quick chat, rerenders and sidebar resizing", {
  timeout: 40_000,
  skip: !executable && process.env.AIYOUCODEX_REQUIRE_BROWSER !== "1" && "Requires isolated Chrome/Chromium",
}, async t => {
  assert.ok(executable);
  const root = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || tmpdir(), "aiyoucodex-shortcut-placement-"));
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "text/html;charset=utf-8");
    response.end(`<style>
      *{box-sizing:border-box}body{margin:0;display:flex;height:100vh;font:13px sans-serif;background:#f8fafc}button{min-height:28px}aside{width:520px;height:100%;padding-top:36px;display:flex;flex-direction:column;border-right:1px solid #ddd}nav{display:flex;flex-direction:column;flex:1;min-height:0}.header{flex-shrink:0;display:flex;flex-direction:column;gap:8px;padding:8px}.toolbar,.controls,.chat-row{display:flex;align-items:center}.controls{margin-left:auto}.drag-wrapper{flex:1}[data-app-action-sidebar-scroll]{flex:1;min-height:0;overflow:auto;padding:8px}footer{height:40px;flex-shrink:0;border-top:1px solid #ddd}main{flex:1}.thread-content{height:1200px}
    </style><aside id="app-shell-sidebar"><nav aria-label="Scheduled task folders">${header()}
      <div data-app-action-sidebar-scroll><div id="destinations"><button aria-label="Pull requests">Pull requests</button><button aria-label="Scheduled">Scheduled</button><button aria-label="Plugins">Plugins</button></div><div id="project-content" class="thread-content">Projects and conversations</div></div>
    </nav><footer><button id="profile">Profile</button><button id="footer-new-chat" aria-label="New chat">Footer new chat</button></footer></aside><main><div contenteditable="true">Keep my draft</div></main>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = path.join(root, "browser");
  const browser = spawn(executable, ["--headless=new", "--no-sandbox", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--window-size=1200,1000", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let client;
  t.after(async () => {
    client?.close(); browser.kill("SIGTERM");
    await Promise.race([new Promise(resolve => browser.once("exit", resolve)), delay(2000)]);
    if (browser.exitCode == null) browser.kill("SIGKILL");
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  ({ client } = await connectFixtureBrowser({ browser, profile, url: `http://127.0.0.1:${server.address().port}/` }));
  await client.evaluate(`window.__CODEX_SIDEBAR_MANAGED_SHORTCUTS__=[{id:'private-example',name:'Private tool',url:'https://example.test',icon:'tv',openMode:'in-app'}];window.chatClicks=0;document.addEventListener('click',e=>{if(e.target.closest('#native-header [aria-label="New chat"],#native-header [aria-label="新聊天"]')&&!e.target.closest('#codex-sidebar-shortcut-grid'))window.chatClicks++;});`);
  await client.evaluate(source);
  const grid = "document.getElementById('codex-sidebar-shortcut-grid')";
  await waitForBrowserState(client, `!!${grid}`, "Shortcut grid exists");

  async function verifyPosition(label) {
    const state = await client.evaluate(`(()=>{const grid=${grid},header=document.getElementById('native-header'),toolbar=document.getElementById('native-toolbar'),content=document.querySelector('[data-app-action-sidebar-scroll]'),footer=document.querySelector('footer'),r=grid?.getBoundingClientRect(),h=toolbar.getBoundingClientRect(),c=content.getBoundingClientRect(),f=footer.getBoundingClientRect();return {insideHeader:header.contains(grid),headerVisible:h.height>0,gridTop:r?.top,gridBottom:r?.bottom,toolbarBottom:h.bottom,contentTop:c.top,footerTop:f.top,count:document.querySelectorAll('#codex-sidebar-shortcut-grid').length,quickCount:grid?.querySelectorAll('[data-codex-sidebar-shortcut-quick]').length,quickLabel:grid?.querySelector('[data-codex-sidebar-shortcut-quick]')?.getAttribute('aria-label'),hiddenHeader:!!toolbar.closest('[data-codex-sidebar-shortcut-source-hidden],[data-codex-sidebar-shortcut-source-group-hidden]'),privateCount:grid?.querySelectorAll('[data-codex-sidebar-shortcut-managed="private-example"]').length,draft:document.querySelector('[contenteditable]').textContent};})()`);
    assert.equal(state.insideHeader, true, `${label}: mount in header, never append at nav bottom`);
    assert.equal(state.headerVisible, true, `${label}: product/usage/search header stays visible`);
    assert.equal(state.hiddenHeader, false, `${label}: do not hide a toolbar ancestor`);
    assert.ok(state.gridTop >= state.toolbarBottom, `${label}: below native toolbar`);
    assert.ok(state.gridBottom <= state.contentTop, `${label}: above scrolling conversations`);
    assert.ok(state.gridBottom <= state.footerTop, `${label}: no overlap with profile/voice`);
    assert.equal(state.count, 1);
    assert.equal(state.privateCount, 1);
    assert.equal(state.draft, "Keep my draft");
    return state;
  }
  assert.equal((await verifyPosition("without quick chat")).quickCount, 0, "Do not mistake the product picker for quick chat");
  // Recover from a previous runtime's misplaced grid and hidden titlebar.
  await client.evaluate(`document.querySelector('nav').append(${grid});document.getElementById('native-header').setAttribute('data-codex-sidebar-shortcut-source-hidden','true')`);
  await waitForBrowserState(client, `document.getElementById('native-header').contains(${grid})&&!document.getElementById('native-header').hasAttribute('data-codex-sidebar-shortcut-source-hidden')`, "Recover wrong-parent mount and stale hiding");
  await verifyPosition("recovered old placement");
  await client.evaluate(`document.querySelector('.chat-row').insertAdjacentHTML('beforeend','<button id="optional-quick" aria-label="Start an instant chat">Quick</button>')`);
  await waitForBrowserState(client, `!!${grid}?.querySelector('[data-codex-sidebar-shortcut-quick]')`, "Optional quick chat can appear without replacing the native new-chat button");
  await client.evaluate(`document.getElementById('optional-quick').remove()`);
  await waitForBrowserState(client, `!${grid}?.querySelector('[data-codex-sidebar-shortcut-quick]')`, "Optional quick chat can disappear without replacing the native new-chat button");
  await verifyPosition("conditional quick chat removed");
  for (const variant of [{ quick: true, wrapped: true }, { quick: false, wrapped: false }, { quick: false, wrapped: true }]) {
    await client.evaluate(`document.getElementById('native-header').outerHTML=${JSON.stringify(header(variant.quick, variant.wrapped))}`);
    await waitForBrowserState(client, `document.getElementById('native-header').contains(${grid})`, "Native header replacement remounts one grid");
    const state = await verifyPosition(JSON.stringify(variant));
    assert.equal(state.quickCount, variant.quick ? 1 : 0);
    if (variant.quick) assert.equal(state.quickLabel, "Start an instant chat");
  }
  await client.evaluate(`document.querySelector('[data-codex-sidebar-shortcut-name="新对话"]').click()`);
  assert.equal(await client.evaluate("window.chatClicks"), 1, "Resolve the replacement native action at click time");
  for (const width of [340, 520, 700]) {
    await client.evaluate(`document.getElementById('app-shell-sidebar').style.width='${width}px'; document.querySelector('[data-app-action-sidebar-scroll]').scrollTop=250; window.dispatchEvent(new Event('resize'))`);
    await verifyPosition(`width ${width}`);
  }
  // A host update must not nominate the footer's similarly named action.
  await client.evaluate(`document.getElementById('native-header').remove()`);
  await waitForBrowserState(client, `!${grid}`, "Missing header does not create shortcuts in footer", 5000);
  assert.equal(await client.evaluate("document.getElementById('profile').getBoundingClientRect().height>0"), true);

  // New host fixture: independent icon rail, including a shorter native group.
  const rail = `<div id="native-rail" style="width:72px;flex:0 0 72px;height:calc(100vh - 36px);margin-top:36px"><div id="native-rail-actions">${['Home', 'History', 'Library', 'Images', 'More'].map(name => `<button aria-label="${name}" style="display:block;width:48px;height:44px;margin:0 auto">${name}</button>`).join('')}</div></div>`;
  await client.evaluate(`document.body.insertAdjacentHTML('afterbegin',${JSON.stringify(rail)});document.querySelector('#app-shell-sidebar nav').insertAdjacentHTML('afterbegin',${JSON.stringify(header().replaceAll('New chat', '新聊天'))});window.__codexTaskboardInjection__={open(){document.documentElement.setAttribute('data-codex-taskboard-open','true')},close(){document.documentElement.removeAttribute('data-codex-taskboard-open')}}`);
  await waitForBrowserState(client, `${grid}?.dataset.codexShortcutLayout==='rail'`, "Upgrade mounts in icon rail");
  async function verifyRail() {
    const state = await client.evaluate(`(()=>{const g=${grid},r=document.getElementById('native-rail').getBoundingClientRect(),b=g.getBoundingClientRect();return{parent:g.parentElement.id,top:b.top,bottom:b.bottom,railBottom:r.bottom,native:document.querySelectorAll('#native-rail-actions button').length,names:[...g.querySelectorAll('[data-codex-sidebar-shortcut-name]')].map(b=>b.dataset.codexSidebarShortcutName),health:window.__codexConversationPreviewInjection__.getHealth(),headerControls:document.querySelectorAll('#native-toolbar #codex-conversation-view-toggle,#native-toolbar #codex-sidebar-shortcut-settings-button').length}})()`);
    assert.equal(state.parent, 'native-rail', 'Use full-height rail, not inner native group');
    assert.ok(state.bottom <= state.railBottom + 1, JSON.stringify(state));
    assert.equal(state.native, 5, 'Preserve host rail actions');
    for (const name of ['新对话', 'Private tool', 'MOKE AIGC', '模型竞技场', 'Skills 分组', '项目管理']) assert.ok(state.names.includes(name), name);
    assert.equal(state.names.includes('设置'), false, 'Settings must stay outside the sortable tools');
    assert.equal(state.headerControls, 0);
    assert.equal(state.health.components.header, 'ready', 'Settings-only toggle is not a missing header');
  }
  const gear = "document.querySelector('[data-codex-sidebar-shortcut-settings]')";
  async function verifyPinnedSettings() {
    const state = await client.evaluate(`(() => {
      const rail = document.querySelector('[data-aiyoucodex-icon-rail]'), tools = ${grid}, button = ${gear};
      const r = rail.getBoundingClientRect(), b = button.getBoundingClientRect();
      const before = tools.scrollTop;
      tools.scrollTop = tools.scrollHeight;
      const pinned = b.top === button.getBoundingClientRect().top;
      tools.scrollTop = before;
      return {
        single: document.querySelectorAll('[data-codex-sidebar-shortcut-settings]').length === 1,
        fixed: pinned && rail.contains(button) && !tools.contains(button) && !button.hasAttribute('data-codex-shortcut-sort-key'),
        last: b.bottom <= r.bottom + 1 && r.bottom - b.bottom <= 16 && b.height >= 25,
        hit: button.contains(document.elementFromPoint(b.left+b.width/2, b.top+b.height/2)),
      };
    })()`);
    assert.deepEqual(state, {single:true,fixed:true,last:true,hit:true});
  }
  await verifyRail();
  await verifyPinnedSettings();
  const shot = '[data-codex-sidebar-shortcut-name="截屏与标注"]';
  const capture = await client.evaluate(`(() => {
    const buttons = document.querySelectorAll('${shot}');
    const calls = [];
    window.__AIYOUCODEX_APP_REQUEST__ = raw => calls.push(JSON.parse(raw));
    buttons[0].click(); buttons[0].click();
    const first = calls[0];
    const api = window.__codexConversationPreviewInjection__;
    api.resolveAppLifecycleRequest({requestId:first.requestId,ok:true,data:{canceled:true}});
    buttons[0].click();
    api.resolveAppLifecycleRequest({requestId:calls.at(-1).requestId,ok:true,data:{opened:true}});
    delete window.__AIYOUCODEX_APP_REQUEST__;
    return {count:buttons.length, actions:calls.map(x=>x.action),draft:document.querySelector('[contenteditable]').textContent};
  })()`);
  assert.deepEqual(capture, {count:1, actions:["screenshot","screenshot"],draft:"Keep my draft"});
  // A public default uses the native browser even on a fresh private profile.
  await client.evaluate(`window.__CODEX_SIDEBAR_MANAGED_SHORTCUTS__=[];window.electronBridge={sendMessageFromView(){}};window.mokeMessages=[];window.addEventListener('message',e=>{if(e.data?.type==='toggle-browser-panel')window.mokeMessages.push(e.data)});document.getElementById('project-content').insertAdjacentHTML('beforeend','<a data-app-action-sidebar-thread-id="11111111-1111-4111-8111-111111111111" data-app-action-sidebar-thread-active="true">Active task</a>')`);
  await waitForBrowserState(client, `!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="Private tool"]')`, 'Private configuration can be empty');
  await client.evaluate(`document.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"]').click()`);
  await waitForBrowserState(client, 'window.mokeMessages.length===1', 'MOKE dispatches native browser open');
  const moke = await client.evaluate(`({messages:window.mokeMessages,frames:[...document.querySelectorAll('iframe')].map(e=>e.src),logo:document.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"] img')?.getAttribute('data-aiyou-brand-logo'),logoLoaded:document.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"] img')?.naturalWidth})`);
  assert.equal(moke.messages[0].url, 'https://www.mokeaigc.ai/');
  assert.equal(moke.messages[0].conversationId, '11111111-1111-4111-8111-111111111111');
  assert.equal(moke.messages[0].presentationIntent, 'split');
  assert.equal(moke.logo, 'moke-aigc');
  assert.equal(moke.logoLoaded, 309);
  assert.equal(moke.frames.some(url=>url.includes('mokeaigc.ai')), false);
  assert.equal('browserTabId' in moke.messages[0], false, 'Let the native host activate a matching URL');
  await client.evaluate(`document.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"]').click();document.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"]').click()`);
  await waitForBrowserState(client, 'window.mokeMessages.length===3', 'Repeated MOKE clicks always open the website');
  const reveals = await client.evaluate('window.mokeMessages.slice(1)');
  for (const message of reveals) {
    assert.equal(message.open, true, 'MOKE must never toggle a loaded panel closed');
    assert.equal(message.url, 'https://www.mokeaigc.ai/', 'Pass the URL even after a previously opened tab is closed');
    assert.equal(message.presentationIntent, 'split');
    assert.equal('browserTabId' in message, false, 'Avoid stale tab identities; host reuses or recreates the URL');
  }
  await client.evaluate(`window.__CODEX_SIDEBAR_MANAGED_SHORTCUTS__=[{id:'private-example',name:'Private tool',url:'https://example.test',icon:'tv',openMode:'in-app'}]; window.__codexConversationPreviewInjection__.refresh()`);
  await waitForBrowserState(client, `!!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="Private tool"]')`, 'Private entry preserved');
  await client.evaluate(`document.querySelector('[data-codex-sidebar-shortcut-name="项目管理"]').click()`);
  assert.equal(await client.evaluate("document.documentElement.getAttribute('data-codex-taskboard-open')"), 'true');
  await client.evaluate(`document.querySelector('[data-codex-sidebar-shortcut-name="项目管理"]').click()`);
  assert.equal(await client.evaluate("document.documentElement.hasAttribute('data-codex-taskboard-open')"), false);
  await client.evaluate(await readFile(new URL("../inject/settings-hub.user.js",import.meta.url),"utf8"));
  await client.evaluate(`window.settingsCalls=[]; window.translationState='missing'; window.translationRequests=[];
  window.__AIYOUCODEX_APP_REQUEST__=raw=>{
    const {action,requestId}=JSON.parse(raw); settingsCalls.push(action);
    if(action==='screenshot-configure') window.waitForSave=2;
    if(action==='screenshot-status' && window.waitForSave>0)window.waitForSave--;
    const translation = action.startsWith('screenshot-translation-');
    if (translation) translationRequests.push(Object.keys(JSON.parse(raw)).sort());
    if (action === 'screenshot-translation-install') translationState='installing';
    queueMicrotask(()=>__codexConversationPreviewInjection__.resolveAppLifecycleRequest({
      requestId,ok:true,data:translation ? {state:translationState,message:'仅在本机处理'} :
        {supported:true,shortcut:window.waitForSave===0?'⌘A':'Ctrl + Shift + A',active:true,configuring:window.waitForSave>0}
    }));
  }`);
  await client.evaluate(`document.querySelector('[data-codex-sidebar-shortcut-settings]').scrollIntoView();document.querySelector('[data-codex-sidebar-shortcut-settings]').click()`);
  await waitForBrowserState(client,`document.querySelector('[data-aiyou-screenshot-key]')?.textContent==='Ctrl + Shift + A'`,'Existing hotkey is visible');
  assert.equal(await client.evaluate(`document.querySelector('[data-aiyou-app-quit]').getClientRects().length`),0);
  await client.evaluate(`document.querySelector('[data-aiyou-screenshot-configure]').click()`);
  await client.evaluate(`document.querySelector('${shot}').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
  assert.equal(await client.evaluate(`settingsCalls.filter(action=>action==='screenshot-configure').length`),2);
  assert.equal(await client.evaluate(`settingsCalls.includes('screenshot')`),false,'Opening settings and configuring shortcuts never activate capture');
  await waitForBrowserState(client, `document.querySelector('[data-aiyou-screenshot-key]')?.textContent==='⌘A' &&
    document.querySelector('[data-aiyou-screenshot-help]').textContent.includes('全选')`,
    'Shortcut status keeps polling while the native picker is open, then shows the saved Command+A conflict');
  const model = "document.querySelector('[data-aiyou-shot-translation]')";
  await waitForBrowserState(client,`${model}?.dataset.state==='missing'`, 'Opening settings reads the local model status');
  assert.equal(await client.evaluate(`settingsCalls.includes('screenshot-translation-install')`),false);
  await client.evaluate(`document.querySelector('[data-aiyou-screenshot-start]').click()`);
  assert.equal(await client.evaluate(`settingsCalls.filter(action=>action==='screenshot').length`),1,'Test capture requires a click');
  await client.evaluate(`const installModel=document.querySelector('[data-aiyou-shot-install]'); installModel.click(); installModel.click()`);
  await waitForBrowserState(client,`${model}.dataset.state==='installing' && installModel.hidden`, 'Installation cannot be double-submitted');
  assert.equal(await client.evaluate(`settingsCalls.filter(action=>action==='screenshot-translation-install').length`),1);
  assert.equal(await client.evaluate(`translationRequests.every(keys=>keys.join(',')==='action,requestId')`),true, 'No clipboard text, images or other payloads');
  await client.evaluate(`const field=document.querySelector('.aiyou-settings-finder input'); field.focus();
    field.value='主题';field.dispatchEvent(new Event('input'));field.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}))`);
  assert.equal(await client.evaluate(`document.querySelector('.aiyou-settings-results').hidden`),false,'IME confirmation does not navigate');
  await client.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  await client.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
  assert.equal(await client.evaluate(`document.querySelector('[data-aiyou-settings-hub]').open && document.querySelector('.aiyou-settings-results').hidden`),true,'Escape clears search first');
  await client.evaluate(`window.findSetting = value => {
    const q = document.querySelector('.aiyou-settings-finder input'); q.focus(); q.value=value;
    q.dispatchEvent(new Event('input')); q.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
  }; findSetting('退出')`);
  assert.equal(await client.evaluate(`document.querySelector('[data-aiyou-app-quit]').getClientRects().length`),1);
  assert.equal(await client.evaluate(`settingsCalls.includes('quit')`),false);
  const reads = await client.evaluate('translationRequests.length');
  await delay(2150);
  assert.equal(await client.evaluate('translationRequests.length'),reads,'Hidden settings do not poll the installer');
  await client.evaluate(`findSetting('OCR')`);
  await waitForBrowserState(client,`${model}.hasAttribute('data-aiyou-found') && translationRequests.length>${reads}`, 'OCR search jumps to translation and resumes status reads');
  await client.evaluate(`translationState='error'`);
  await waitForBrowserState(client,`${model}.dataset.state==='error' && !installModel.disabled && !installModel.hidden`, 'A failed download exposes retry without resubmitting');
  assert.equal(await client.evaluate(`settingsCalls.filter(action=>action==='screenshot-translation-install').length`),1);
  await client.evaluate(`installModel.click(); translationState='ready'`);
  await waitForBrowserState(client,`${model}.dataset.state==='ready' && installModel.hidden`, 'Retry reads the ready state');
  assert.equal(await client.evaluate(`settingsCalls.filter(action=>action==='screenshot-translation-install').length`),2);
  await client.evaluate(`findSetting('新建快捷入口');document.querySelector('[data-codex-shortcut-custom-form] input[name=name]').value='未保存的网站';findSetting('截图')`);
  assert.equal(await client.evaluate(`document.querySelector('[data-aiyou-screenshot-settings]').getClientRects().length`),1);
  assert.equal(await client.evaluate(`document.querySelector('[data-codex-shortcut-custom-form] input[name=name]').value`),'未保存的网站');
  await client.evaluate(`document.querySelector('.aiyou-settings-menu-add').click()`);
  await client.evaluate(`document.querySelector('[aria-label="显示截屏与标注"]').click()`);
  await waitForBrowserState(client, `!document.querySelector('${shot}')`, 'Screenshot shortcut can be hidden');
  await client.evaluate(`document.querySelector('[aria-label="显示截屏与标注"]').click()`);
  await waitForBrowserState(client, `document.querySelectorAll('${shot}').length===1`, 'Screenshot shortcut can be restored');
  assert.equal(await client.evaluate("document.querySelector('#codex-conversation-view-toggle').closest('[data-codex-workspace-side-panel]').open"), true);
  await client.evaluate(`document.querySelector('[aria-label="显示MOKE AIGC"]').click()`);
  await waitForBrowserState(client, `!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"]')`, 'MOKE visibility is configurable');
  await client.evaluate(`document.querySelector('[aria-label="显示MOKE AIGC"]').click()`);
  await waitForBrowserState(client, `!!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="MOKE AIGC"]')`, 'MOKE can be restored');
  const view = await client.evaluate("document.documentElement.getAttribute('data-codex-conversation-view')");
  await client.evaluate("document.getElementById('codex-conversation-view-toggle').click()");
  assert.notEqual(await client.evaluate("document.documentElement.getAttribute('data-codex-conversation-view')"), view);
  await client.evaluate(`document.querySelector('[aria-label="显示模型竞技场"]').click()`);
  await waitForBrowserState(client, `!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="模型竞技场"]')`, 'Settings hides optional entry');
  await client.evaluate(`document.querySelector('[aria-label="显示模型竞技场"]').click();document.querySelector('[data-codex-shortcut-settings-close]').click()`);
  await waitForBrowserState(client, `!!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="模型竞技场"]')`, 'Settings restores optional entry');
  await client.evaluate(`document.getElementById('native-rail').outerHTML=${JSON.stringify(rail)}`);
  await waitForBrowserState(client, `document.querySelectorAll('#native-rail #codex-sidebar-shortcut-grid').length===1`, 'Host redraw restores rail entries');
  await verifyRail();
  await client.send('Emulation.setDeviceMetricsOverride', {width:1000,height:600,deviceScaleFactor:1,mobile:false});
  await client.evaluate('window.__codexConversationPreviewInjection__.refresh()');
  await verifyRail();

  await client.evaluate(`document.head.insertAdjacentHTML('beforeend','<style>#rail-scroll::-webkit-scrollbar{width:15px}</style>')`);
  // Source-backed September host shape: labelled sr-only children (NOT
  // aria-label on destination buttons), an inner flexing scroll area and a
  // fixed profile/help footer. Geometry alone cannot identify this rail.
  const markedRail = `<nav id="native-rail" data-app-navigation-rail="true" aria-label="App navigation" style="display:flex;flex-direction:column;align-items:center;flex:0 0 52px;width:52px;height:calc(100vh - 36px);margin-top:36px;padding:4px 8px;gap:8px">
    <div aria-hidden="true" style="position:absolute;pointer-events:none"></div>
    <div id="rail-scroll" style="display:flex;flex-direction:column;align-items:center;flex:1;min-height:0;overflow-y:auto;width:100%;gap:8px">
      ${['Home','History','Library','Images','More'].map(name => `<div style="flex-shrink:0"><button data-sidebar-destination="${name}" style="position:relative;display:block;width:36px;height:36px"><svg width="20" height="20"></svg><span class="sr-only" style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">${name}</span></button></div>`).join('')}
    </div><div id="rail-footer" style="flex-shrink:0"><button aria-label="Help" style="width:36px;height:36px">?</button><button aria-label="Profile" style="width:36px;height:36px">P</button></div></nav>`;
  await client.evaluate(`document.getElementById('native-rail').outerHTML=${JSON.stringify(markedRail)}`);
  await waitForBrowserState(client, `${grid}?.dataset.codexShortcutLayout==='rail'&&document.getElementById('rail-scroll').contains(${grid})`, 'Real host semantic rail and scrolling slot are recognized without aria-labelled destinations');
  // Zoom rounds clientWidth differently across Chromium builds. A fully clipped,
  // absolutely positioned label is invisible and cannot widen the flex rail.
  // Nested zoom can round parent/child bounds to adjacent device pixels.
  async function verifyMarkedRail(label) {
    const state = await client.evaluate(`(()=>{const g=${grid},rail=document.getElementById('native-rail'),scroll=document.getElementById('rail-scroll'),footer=document.getElementById('rail-footer');const r=rail.getBoundingClientRect(),f=footer.getBoundingClientRect();return{parent:g.parentElement.id,count:document.querySelectorAll('#codex-sidebar-shortcut-grid').length,horizontal:document.querySelectorAll('#app-shell-sidebar #codex-sidebar-shortcut-grid').length,footerVisible:f.bottom<=r.bottom+1&&f.top>=r.top,scrollBottom:scroll.getBoundingClientRect().bottom,footerTop:f.top,railOverflow:rail.scrollHeight>rail.clientHeight+1,railBounds:{left:r.left,right:r.right},buttonBounds:[...g.querySelectorAll('[data-codex-sidebar-shortcut-card]')].map(b=>{const q=b.getBoundingClientRect();return{name:b.dataset.codexSidebarShortcutName,left:q.left,right:q.right}}),buttonFits:[...g.querySelectorAll('[data-codex-sidebar-shortcut-card]')].every(b=>{const q=b.getBoundingClientRect();return q.left>=r.left-1&&q.right<=r.right+1}),labelsHidden:[...g.querySelectorAll('.codex-sidebar-shortcut-label')].every(b=>getComputedStyle(b).position==='absolute'&&getComputedStyle(b).clipPath==='inset(50%)'),nativeCount:rail.querySelectorAll('[data-sidebar-destination]').length,draft:document.querySelector('[contenteditable]').textContent}})()`);
    assert.equal(state.parent, 'rail-scroll', label);
    assert.equal(state.count, 1, label);
    assert.equal(state.horizontal, 0, 'Never leave a duplicate horizontal row');
    assert.ok(state.footerVisible && !state.railOverflow, `${label}: keep account/help anchored ${JSON.stringify(state)}`);
    assert.ok(state.scrollBottom <= state.footerTop + 1, label);
    assert.ok(state.buttonFits && state.labelsHidden, `${label}: icon-only and no widening ${JSON.stringify(state)}`);
    assert.equal(state.nativeCount, 5);
    assert.equal(state.draft, 'Keep my draft');
  }
  await verifyMarkedRail('semantic rail');
  await verifyPinnedSettings();
  for (const zoom of [0.8, 1.5, 2.2]) {
    await client.evaluate(`document.getElementById('native-rail').style.zoom='${zoom}';document.getElementById('native-rail').style.height='calc((100vh - 36px) / ${zoom})';window.__codexConversationPreviewInjection__.refresh()`);
    await verifyMarkedRail(`host zoom ${zoom}`);
  }
  await client.evaluate(`document.getElementById('native-rail').style.zoom='1';document.getElementById('native-rail').style.height='calc(100vh - 36px)';${grid}.replaceWith(${grid}.cloneNode(true))`);
  await waitForBrowserState(client, `typeof ${grid}?.querySelector('[data-codex-sidebar-shortcut-name="新对话"]')?.onclick==='function'`, 'Cloned rail gets working handlers');
  await client.evaluate(`${grid}.querySelector('[data-codex-sidebar-shortcut-name="新对话"]').click()`);
  assert.equal(await client.evaluate('window.chatClicks'), 2);
  await client.evaluate(`${gear}.click()`);
  assert.equal(await client.evaluate("document.querySelector('#codex-conversation-view-toggle').closest('[data-codex-workspace-side-panel]').open"), true);
  await client.evaluate("document.querySelector('[data-codex-shortcut-settings-close]').click()");
  await client.evaluate(`${grid}.querySelector('[data-codex-sidebar-shortcut-name="模型竞技场"]').remove()`);
  await waitForBrowserState(client, `!!${grid}?.querySelector('[data-codex-sidebar-shortcut-name="模型竞技场"]')`, 'Partial rail removal self-heals');
  await client.evaluate(`document.getElementById('native-rail').outerHTML=${JSON.stringify(markedRail)}`);
  await waitForBrowserState(client, `document.getElementById('rail-scroll').contains(${grid})`, 'Whole semantic rail replacement self-heals');
  await verifyMarkedRail('redrawn semantic rail');

  // November host: the navigation flag is false and the native rail is absent.
  // The sidebar keeps an ordinary horizontal lane around its content.
  await client.evaluate(`(() => {
    document.body.setAttribute('data-app-shell-frame', 'true');
    document.body.setAttribute('data-app-shell-feature-navigation','false');
    document.getElementById('native-rail').remove();
    const sidebar = document.getElementById('app-shell-sidebar');
    sidebar.style.width = '390px';
    const nav = sidebar.querySelector('nav');
    const lane = document.createElement('div');
    lane.id = 'sidebar-content-lane';
    lane.style.cssText = 'display:flex;flex:1;min-height:0;min-width:0';
    nav.before(lane); lane.append(nav);
  })()`);
  const fallback = '[data-aiyoucodex-fallback-icon-rail]';
  const fallbackRail = `document.querySelector('${fallback}')`;
  const insideFallback = `${fallbackRail}?.contains(${grid})`;
  await client.send('Emulation.setDeviceMetricsOverride', {width:1000,height:400,deviceScaleFactor:1,mobile:false});
  await waitForBrowserState(client, insideFallback, 'Current shell without native rail mounts a persistent left rail');
  async function verifyFallback() {
    const state = await client.evaluate(`(() => {
      const rail=${fallbackRail}, g=${grid}, area=document.querySelector('[data-app-action-sidebar-scroll]');
      const header=document.getElementById('native-header'), profile=document.getElementById('profile');
      const r=rail.getBoundingClientRect(), c=area.getBoundingClientRect(), h=header.getBoundingClientRect();
      const search=header.querySelector('button[aria-label="Search"]').getBoundingClientRect();
      const usage=header.querySelector('#codex-conversation-usage-status').getBoundingClientRect();
      return {railCount:document.querySelectorAll('${fallback}').length, gridCount:document.querySelectorAll('#codex-sidebar-shortcut-grid').length,
        railWidth:r.width, sideBySide:r.right<=c.left+1, headerAbove:h.bottom<=c.top+1, headerGrid:header.contains(g),
        scrollable:g.scrollHeight>g.clientHeight, toolbar:!!header.querySelector('#aiyoucodex-reset-notice')&&!!header.querySelector('#codex-conversation-usage-status'),
        searchFits:usage.right<=search.left+1 && search.right<=h.right+1,
        profile:profile.getBoundingClientRect().height>0, draft:document.querySelector('[contenteditable]').textContent};
    })()`);
    assert.deepEqual(state, {railCount:1, gridCount:1, railWidth:46, sideBySide:true, headerAbove:true, headerGrid:false, scrollable:true, toolbar:true, searchFits:true, profile:true, draft:'Keep my draft'});
  }
  await verifyFallback();
  await client.evaluate(`document.getElementById('app-shell-sidebar').style.width='315px'`);
  await verifyFallback();
  await client.evaluate(`${fallbackRail}.remove()`);
  await waitForBrowserState(client, insideFallback, 'Host redraw restores the owned left rail');
  await verifyFallback();
  await client.evaluate(`${grid}.querySelector('[data-codex-sidebar-shortcut-name="新对话"]').click()`);
  assert.equal(await client.evaluate('window.chatClicks'), 3, 'Owned rail reaches the current native new-chat action');
  await client.evaluate(`document.body.insertAdjacentHTML('afterbegin',${JSON.stringify(markedRail)})`);
  await waitForBrowserState(client, `!${fallbackRail} && document.getElementById('rail-scroll').contains(${grid})`, 'Prefer the restored native rail without duplication');
  await client.evaluate(`document.getElementById('native-rail').style.display='none'`);
  await waitForBrowserState(client, insideFallback, 'A retained but hidden native rail must not capture shortcuts');
  await verifyFallback();
  await client.evaluate(`(() => {
    const scroller = document.querySelector('[data-app-action-sidebar-scroll]');
    scroller.insertAdjacentHTML('afterbegin', '<div id="updated-nav" data-sidebar-nav-list><button data-sidebar-destination="builtin:space">资料空间</button><button data-sidebar-destination="builtin:pull-requests">代码审查</button><button data-sidebar-destination="builtin:skills">插件</button><button id="native-more" aria-haspopup="menu" aria-expanded="false" aria-controls="native-more-menu">更多</button></div>');
    const profile = document.getElementById('profile');
    profile.setAttribute('aria-label','打开个人资料菜单');
    profile.setAttribute('aria-haspopup','menu');
    profile.insertAdjacentHTML('afterend','<button aria-label="用量" aria-description="每周用量：剩余 41%" aria-haspopup="menu">Usage</button>');
    document.querySelector('#native-header').insertAdjacentHTML('beforeend','<button id="aiyou-theme-trigger">主题与动效</button>');
    window.nativeRailClicks = [];
    for (const button of document.querySelectorAll('#updated-nav [data-sidebar-destination]')) {
      button.onclick = () => nativeRailClicks.push(button.dataset.sidebarDestination);
    }
    const more = document.getElementById('native-more');
    more.onkeydown = event => {
      if (event.key !== 'ArrowDown') return;
      more.setAttribute('aria-expanded','true');
      document.body.insertAdjacentHTML('beforeend','<div data-radix-popper-content-wrapper style="position:fixed;top:0;left:0"><div id="native-more-menu" role="menu">Original menu</div></div>');
    };
  })()`);
  await waitForBrowserState(client, `!!${fallbackRail}.querySelector('[data-aiyou-rail-native-button="usage"]')`, 'Current host mounts account and usage in the rail');
  const currentNav = await client.evaluate(`(() => {
    const rail=${fallbackRail};
    return { keys:[...rail.querySelectorAll('[data-aiyou-rail-native-button]')].map(e=>e.dataset.aiyouRailNativeButton),
      oldNavHidden:document.getElementById('updated-nav').getBoundingClientRect().height===0,
      oldUsageBar:!!document.getElementById('codex-conversation-usage-status'),
      usage:rail.querySelector('[data-aiyou-rail-usage-value]').textContent };
  })()`);
  assert.deepEqual(currentNav, {keys:['space','review','plugins','more','profile','usage'],oldNavHidden:true,oldUsageBar:false,usage:'41%'});
  await client.evaluate(`for (const key of ['space','review','plugins','more']) document.querySelector(\`[data-aiyou-rail-native-button="\${key}"]\`).click()`);
  assert.deepEqual(await client.evaluate('nativeRailClicks'), ['builtin:space','builtin:pull-requests','builtin:skills']);
  await waitForBrowserState(client, `!!document.querySelector('[data-aiyou-rail-menu] #native-more-menu')`, 'Original overflow menu is anchored to its rail button');
  await client.evaluate(`document.getElementById('native-more').setAttribute('aria-expanded','false');document.getElementById('native-more-menu').parentElement.remove()`);
  // December shell: the feature flag disappeared. The flat navigation root
  // (including its footer) is the single flex item in the horizontal lane.
  await client.evaluate(`(() => {
    document.body.removeAttribute('data-app-shell-feature-navigation');
    document.body.setAttribute('data-app-shell-page-sidebar','true');
    const lane = document.getElementById('sidebar-content-lane');
    const content = document.createElement('div');
    content.setAttribute('data-sidebar-navigation-root','true');
    content.style.cssText='display:flex;flex-direction:column;flex:1;min-width:0;min-height:0';
    content.append(lane.querySelector('nav[aria-label="Scheduled task folders"]'),document.querySelector('footer'));
    lane.append(content);
    document.getElementById('updated-nav').insertAdjacentHTML('beforeend','<button hidden id="codex-taskboard-entry" data-sidebar-destination="builtin:skills">Tasks</button>');
    const launcher = document.createElement('button');
    launcher.setAttribute('data-skydive-launcher', '');
    launcher.setAttribute('aria-label', '打开 Skydive');
    launcher.setAttribute('aria-expanded', 'false');
    launcher.onclick = () => window.launcherClicks = (window.launcherClicks || 0) + 1;
    const update = document.createElement('button');
    update.setAttribute('aria-label','更新');
    update.setAttribute('aria-busy','false');
    update.innerHTML = '<svg viewBox="0 0 16 16"></svg>';
    update.onclick = () => window.updateClicks = (window.updateClicks || 0) + 1;
    document.querySelector('footer').append(launcher, update);
    window.__codexConversationPreviewInjection__.refresh();
  })()`);
  assert.equal(await client.evaluate(`${grid}?.dataset.codexShortcutLayout`), 'rail', 'Missing feature flag must not restore the six-column header');
  const verifyFlatRail = async () => {
    await verifyPinnedSettings();
    const state = await client.evaluate(`(() => {
      const rail = ${fallbackRail}, tools = ${grid};
      const footer = rail.querySelector('[data-aiyou-rail-native-controls="footer"]');
      const box = node => node.getBoundingClientRect();
      const content = document.querySelector('[data-sidebar-navigation-root]');
      return {
        oneRail: document.querySelectorAll('${fallback}').length === 1 && rail.parentElement === content.parentElement,
        aligned: box(rail).right <= box(content).left + 1 && box(rail).width === 46,
        tools: rail.contains(tools) && tools.scrollHeight > tools.clientHeight && tools.clientHeight > 0,
        noHeaderGrid: !document.getElementById('native-header').contains(tools),
        navHidden: box(document.getElementById('updated-nav')).height === 0,
        footer: !box(document.getElementById('aiyou-theme-trigger')).height && !document.getElementById('codex-conversation-usage-status')
          && !box(document.querySelector('footer [aria-label="更新"]')).height
          && box(tools).height >= 40 && box(tools).bottom <= box(footer).top && box(footer).bottom <= box(${gear}).top
          && [...footer.children].every(b => {
            const r = box(b);
            return r.height >= 32 && b.contains(document.elementFromPoint(r.left+r.width/2, r.top+r.height/2));
          }),
        proxies: [...rail.querySelectorAll('[data-aiyou-rail-native-button]')].map(b=>b.dataset.aiyouRailNativeButton)
      };
    })()`);
    assert.deepEqual(state, {oneRail:true,aligned:true,tools:true,noHeaderGrid:true,navHidden:true,footer:true,
      proxies:['space','review','plugins','more','update','skydive','profile','usage']});
  };
  await verifyFlatRail();
  await client.evaluate(`document.querySelector('[data-aiyou-rail-native-button="skydive"]').click()`);
  assert.equal(await client.evaluate('window.launcherClicks'), 1);
  await client.evaluate(`document.querySelector('[data-aiyou-rail-native-button="update"]').click()`);
  assert.equal(await client.evaluate('window.updateClicks'), 1);
  await client.evaluate(`document.querySelector('footer [aria-label="更新"]').setAttribute('aria-busy','true')`);
  await waitForBrowserState(client, `document.querySelector('[data-aiyou-rail-native-button="update"]')?.disabled`, 'Busy updates cannot be repeated');
  await client.evaluate(`${gear}.replaceWith(${gear}.cloneNode(true))`);
  await waitForBrowserState(client, `typeof ${gear}?.onclick==='function'`, 'Cloned fixed settings recovers');
  await client.evaluate(`(() => {
    const lane = document.getElementById('sidebar-content-lane');
    const wrapper = document.createElement('div');
    wrapper.style.cssText='display:flex;flex-direction:column;flex:1;min-height:0';
    lane.before(wrapper); wrapper.append(lane);
    document.getElementById('app-shell-sidebar').style.width='520px';
    ${fallbackRail}.remove();
  })()`);
  await waitForBrowserState(client, insideFallback, 'Restore the rail through a new sidebar wrapper');
  await verifyFlatRail();
  await client.evaluate(`document.getElementById('app-shell-sidebar').style.display='none'`);
  await waitForBrowserState(client, `!${fallbackRail} && !${grid}`, 'No legacy grid while collapsed');
  await client.evaluate(`document.getElementById('app-shell-sidebar').style.display='flex'`);
  await waitForBrowserState(client, insideFallback, 'Restore after expanding the sidebar');
  await verifyFlatRail();
  // Measure the uncompressed navigation before sizing the flexing tool strip.
  await client.send('Emulation.setDeviceMetricsOverride', {width:1000,height:1100,deviceScaleFactor:1,mobile:false});
  const fitHeight = await client.evaluate(`(() => {
    const g = ${grid};
    return innerHeight - g.clientHeight + g.children.length * 36 + 8;
  })()`);
  await client.send('Emulation.setDeviceMetricsOverride', {width:1000,height:fitHeight,deviceScaleFactor:1,mobile:false});
  assert.equal(await client.evaluate(`(() => {
    const g = ${grid}, last = g.lastElementChild.querySelector('button').getBoundingClientRect();
    return g.clientHeight === g.scrollHeight && last.height >= 32 && last.bottom <= g.getBoundingClientRect().bottom;
  })()`), true, 'All tool icons fit without clipping at an intermediate height');
  if (process.env.AIYOUCODEX_TEST_SCREENSHOT) {
    const { data } = await client.send('Page.captureScreenshot', {format:'png'});
    await writeFile(process.env.AIYOUCODEX_TEST_SCREENSHOT, Buffer.from(data, 'base64'));
  }
  // A different desktop identity must not overwrite the execution footer.
  const stripSource=await readFile(new URL('../inject/account-strip.user.js',import.meta.url),'utf8');
  await client.evaluate(`(()=>{
    document.body.insertAdjacentHTML('beforeend','<header data-app-shell-titlebar="true"><div data-app-shell-header-slot="start" style="position:fixed;top:0;left:160px;width:300px;height:46px"></div></header>');
    const profiles=[{id:'a',name:'A',remaining:99},{id:'b',name:'B',remaining:1}].map(p=>({...p,plan:'pro',period:'本周',canLogout:true}));
    window.__aiyouNativeAccounts__={bind({sync}){
      window.simulatedResets=[];
      const select=(id,routing={version:2,guardedSwitch:true})=>sync({profiles:profiles.map(p=>({...p,checkedAt:new Date().toISOString(),resetWindows:[{minutes:300,remaining:80,resetsAt:Math.floor(Date.now()/1000)+3000},{minutes:10080,remaining:p.remaining,resetsAt:Math.floor(Date.now()/1000)+50000}],resetCount:p.id==='b'?2:0,canReset:p.id==='b'})),max:4,canSwitch:true,execution:true,desktopId:'a',currentId:id,version:1,routing});
      window.mockAccountSelection=select;
      select('b');
      return {action:async(op,id)=>{if(op==='switch')select(id);if(op==='reset')window.simulatedResets.push(id);return ''},inspect(){},adding:()=>false,destroy(){}};
    }};
    document.getElementById('profile').onkeydown=e=>{if(e.key==='ArrowDown')window.profileOpened=true};
  })()`);
  await client.evaluate(stripSource);
  const accountRoot="document.getElementById('aiyoucodex-account-strip').shadowRoot";
  const footerState=`[document.querySelector('[data-execution-avatar]')?.textContent,document.querySelector('[data-aiyou-rail-usage-value]')?.textContent,${accountRoot}.querySelector('.chip[aria-current=true] small')?.textContent]`;
  await waitForBrowserState(client,`JSON.stringify(${footerState})==='["B","1%","1%"]'`,'Execution avatar and both quotas update together');
  await client.evaluate(`document.querySelector('[data-aiyou-rail-native-button="profile"]').click()`);
  assert.equal(await client.evaluate(`!window.profileOpened && !${accountRoot}.querySelector('.panel').hidden && ${accountRoot}.querySelector('.panel').getBoundingClientRect().bottom<=innerHeight`),true);
  const identityName=`${accountRoot}.querySelector('.selectedIdentity bdi')?.textContent`;
  assert.equal(await client.evaluate(identityName),'B','The settings footer follows execution, not desktop login A');
  assert.equal(await client.evaluate(`${accountRoot}.querySelector('.desktopTools button').textContent`),'桌面设置');
  assert.equal(await client.evaluate(`${accountRoot}.querySelectorAll('.quotaTimes').length`),2);
  assert.match(await client.evaluate(`${accountRoot}.querySelector('.row[data-current=false] .quotaTimes').textContent`),/可用重置 0 次/);
  await client.evaluate(`window.mockAccountSelection('b',{version:2})`);
  const chooseA=`${accountRoot}.querySelector('[data-target="a"]')`;
  assert.equal(await client.evaluate(`${chooseA}.disabled`),false);
  assert.equal(await client.evaluate(`${accountRoot}.querySelector(".reset")===null`),true);
  await client.evaluate(`${chooseA}.click()`);
  await waitForBrowserState(client,`${identityName}==='A'`,'Legacy account button still works');
  await client.evaluate(`window.__codexConversationPreviewInjection__.getActiveTaskContext=()=>({threadId:'sample-active'});
    window.mockAccountSelection('b',{version:2,guardedSwitch:true,active:true,runningId:'a',threadId:'sample-active'})`);
  assert.equal(await client.evaluate(`${accountRoot}.querySelector('.chip[data-running=true]').dataset.chip`),'a');
  assert.match(await client.evaluate(`${accountRoot}.querySelector('.hint').textContent`),/本轮执行 · A.*下轮使用 B/);
  assert.equal(await client.evaluate(`${chooseA}.disabled`),false);
  await client.evaluate(`${accountRoot}.querySelector('.chip[data-chip="a"]').click()`);
  await waitForBrowserState(client,`${identityName}==='A'`,'Active task permits selecting the next account');
  await client.evaluate(`window.mockAccountSelection('b')`);
  const resetRoot=`${accountRoot}.querySelector('.row[data-current=true]')`;
  assert.equal(await client.evaluate(`${resetRoot}.querySelectorAll("time").length`),2);
  assert.equal(await client.evaluate(`${accountRoot}.querySelectorAll(".reset").length`),1);
  await client.evaluate(`${resetRoot}.querySelector(".reset").click()`);
  assert.equal(await client.evaluate(`window.simulatedResets.length`),0);
  await client.evaluate(`${resetRoot}.querySelector(".resetPrompt button").click()`);
  assert.equal(await client.evaluate(`window.simulatedResets.length`),0);
  await client.evaluate(`${resetRoot}.querySelector(".reset").click();${resetRoot}.querySelector(".accept").click()`);
  assert.deepEqual(await client.evaluate("window.simulatedResets"),["b"]);
  await client.evaluate(`${accountRoot}.querySelector('[data-target="a"]').click()`);
  await waitForBrowserState(client,`JSON.stringify(${footerState})==='["A","99%","99%"]'`,'Switch from footer follows the top strip');
  assert.equal(await client.evaluate(identityName),'A','The previous selection is removed immediately');
  assert.equal(await client.evaluate(`${accountRoot}.querySelectorAll(".reset").length`),0);
  await client.evaluate(`document.querySelector('[data-aiyou-rail-native-button="usage"]').click();
    Array.from(${accountRoot}.querySelectorAll('button')).find(b=>b.textContent.includes('桌面设置')).click()`);
  assert.equal(await client.evaluate('window.profileOpened'),true);
  await client.evaluate('window.__aiyouAccountStrip__.destroy()');
  await client.evaluate('window.__codexConversationPreviewInjection__.destroy()');
  assert.equal(await client.evaluate("document.querySelectorAll('[data-aiyoucodex-icon-rail]').length"), 0);
  assert.equal(await client.evaluate(`document.querySelectorAll('${fallback}').length`), 0);
  assert.equal(await client.evaluate(`document.querySelectorAll('[data-aiyou-rail-native-source]').length`), 0);
  assert.equal(await client.evaluate(`!${gear} && document.getElementById('aiyou-theme-trigger').getBoundingClientRect().height > 0`), true);
  assert.equal(await client.evaluate(`document.getElementById('native-header').contains(document.getElementById('aiyou-theme-trigger'))`), true);
});

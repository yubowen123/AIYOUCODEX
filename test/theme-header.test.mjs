import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {access} from 'node:fs/promises';
import {buildThemePackage} from '../lib/theme-build.mjs';
import {buildThemeCatalog} from '../lib/theme-catalog.mjs';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {connectFixtureBrowser,waitForBrowserState} from './helpers/browser-state.mjs';

let browserPath;
for (const file of [process.env.AIYOUCODEX_TEST_BROWSER,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean)) {
  try { await access(file); browserPath=file; break; } catch {}
}
const captures = process.env.AIYOU_THEME_SCREENSHOTS;
test('theme toolbar and close guard use real theme transactions', {timeout:90000,skip:!browserPath && !process.env.AIYOUCODEX_REQUIRE_BROWSER && 'Chrome unavailable'}, async t=>{
  assert.ok(browserPath);
  const themes=['pink-candy','beach-vacation'];
  if(process.env.AIYOU_TEST_ALL_THEMES) themes.push('mecha-control','yoyo-tilt-collection','spongebob-beach-motion','island-affection','crayon-shinchan-four-scenes-xixi');
  const entries=[];
  for (const id of themes) {
    const {manifest,prefKey,compiled,frameSource}=await buildThemePackage(fileURLToPath(new URL('../themes/'+id, import.meta.url)));
    entries.push({id,name:manifest.name,prefKey,source:compiled,frameSource});
  }
  const catalog=buildThemeCatalog(entries).source;
  const profile=await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT||tmpdir(),'aiyou-theme-header-'));
  const server=createServer((req,res)=>{
    if(req.url==='/themes.js') {
      res.setHeader('Content-Type','text/javascript');
      res.end(catalog);return;
    }
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(`<!doctype html><style>
    *{box-sizing:border-box}body{margin:0;font:14px system-ui;background:#243346;color:#eee}
    #codex-sidebar-shortcut-settings-dialog{height:100vh;display:flex;flex-direction:column;color:var(--aiyou-ui-text,#eee);background:var(--aiyou-ui-panel,#122334);overflow:hidden}
    #codex-sidebar-shortcut-settings-dialog[hidden]{display:none}
    .codex-shortcut-settings-header,[data-aiyou-panel-header-actions]{display:flex;gap:8px;align-items:center;flex:none}
    .codex-shortcut-settings-header{padding:18px 18px 12px;justify-content:space-between}
    h2{font-size:17px;margin:0}button{font:inherit;cursor:pointer}
    .codex-shortcut-settings-body{flex:1 1 0;min-height:0}
    [data-aiyou-panel-header-actions]{margin-left:auto}
    </style><section id="codex-sidebar-shortcut-settings-dialog">
      <header class="codex-shortcut-settings-header"><h2>AIYOUcodex 设置</h2>
      <div data-aiyou-panel-header-actions><button data-aiyou-panel-expand>⛶</button><button data-codex-shortcut-settings-close>×</button></div></header>
      <div class="codex-shortcut-settings-body"></div></section>
      <button data-codex-sidebar-shortcut-card data-codex-shortcut-sort-key="enhancement:skills-grouping">plugin</button>`);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=spawn(browserPath,['--headless=new','--no-first-run','--disable-background-networking','--no-default-browser-check','--disable-extensions','--mute-audio','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','pipe']});
  let client;
  t.after(async()=>{client?.close();browser.kill('SIGTERM');await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),delay(1500)]);if(browser.exitCode==null)browser.kill('SIGKILL');server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(profile,{force:true,recursive:true,maxRetries:3});});
  ({client}=await connectFixtureBrowser({browser,profile,url:'http://127.0.0.1:'+server.address().port+'/'}));
  const run=js=>client.evaluate(js);
  const resize=width=>client.send('Emulation.setDeviceMetricsOverride',{width,height:760,mobile:false,deviceScaleFactor:1});
  const check=async(condition,label)=>{assert.equal(await run('!!('+condition+')'),true,label);if(captures)console.log('PASS',label)};
  const shot=async name=>{if(captures){await delay(120);const {data}=await client.send('Page.captureScreenshot',{format:'png'});await writeFile(path.join(captures,name+'.png'),Buffer.from(data,'base64'));}};
  await resize(1190);
  await run(`window.faults=[];window.addEventListener('error',e=>faults.push(String(e.message).slice(0,180)));
    window.q=s=>document.querySelector(s);window.shell=q('section');window.closedCount=0;window.opens=0;
    shell.close=()=>{if(window.__AIYOU_SETTINGS_HUB__.beforeClose(shell)===false)return;shell.hidden=true;closedCount++};
    q('[data-codex-shortcut-settings-close]').onclick=()=>shell.close();
    window.__codexConversationPreviewInjection__={openShortcutSettings(){shell.hidden=false;window.__AIYOU_SETTINGS_HUB__.mount(shell)}};
    q('[data-codex-sidebar-shortcut-card]').onclick=()=>{opens++;shell.close()};
    window.topAction=id=>q('.aiyou-theme-actions [data-action='+id+']');
    window.choice=id=>q('.aiyou-theme-confirm [data-action='+id+']');
    window.modal=()=>q('.aiyou-theme-confirm:modal');
    window.theme=()=>q('#aiyou-theme-settings[open]');
    window.current=()=>__AIYOUCODEX_THEME_CATALOG__.getState();
    window.edit=()=>__AIYOU_SETTINGS_HUB__.openDetail('theme');
    window.switchTo=id=>{const sel=q('[data-theme-select]');sel.value=id;sel.dispatchEvent(new Event('change',{bubbles:true}))};
    window.motion=()=>q('[data-motion]').click();
    window.exit=()=>q('[data-codex-shortcut-settings-close]').click();
    window.box=n=>n.getBoundingClientRect();`);
  const hub=await readFile(new URL('../inject/settings-hub.user.js',import.meta.url),'utf8');
  await run(hub);
  client.requestTimeoutMs=35000;
  await run(`new Promise((resolve,reject)=>{const s=document.createElement('script');s.src='/themes.js';s.onload=()=>resolve(1);s.onerror=reject;document.head.append(s)})`);
  assert.deepEqual(await run('faults'), []);
  await run("__AIYOU_SETTINGS_HUB__.open('appearance');q('[data-aiyou-settings-adapter=theme] button').click()");
  await check('theme() && topAction("save") && !box(q("#aiyou-theme-settings footer")).height','native footer replaced by header');
  await run(`window.initialY=box(topAction('save')).y;window.scroller=q('.aiyou-settings-content');scroller.scrollTop=scroller.scrollHeight`);
  await check('scroller.scrollTop>250 && box(topAction("save")).y===initialY','fixed while scrolling');
  await shot('top');
  await run('motion();motion();exit()');
  await check('!modal() && shell.hidden && closedCount===1','reverted changes close directly');
  await run('edit()');
  await run('window.original=q("[data-motion]").checked; motion(); exit();exit()');
  await check("modal() && document.querySelectorAll('.aiyou-theme-confirm').length===1 && !shell.hidden && document.activeElement===choice('stay')",'single confirmation with safe default');
  await shot('prompt');
  await run("choice('stay').click();");
  await check('!modal() && theme() && q("[data-motion]").checked!==original','stay preserves preview');
  await run(`q('[data-motion]').dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Escape'}))`);
  await check('modal()','escape from input');
  await run("__AIYOU_SETTINGS_HUB__.back(shell);topAction('cancel').click();choice('discard').click()");
  await check("!modal() && !theme() && !shell.hidden && !current().preview",'discard returns to settings');
  await run('edit()');
  await check('q("[data-motion]").checked===original','preview rolled back');
  await run('motion();exit();choice("save").click()');
  await waitForBrowserState(client,'shell.hidden && !modal() && !current().preview','save then close',2000);
  await run('edit()');
  await check('q("[data-motion]").checked!==original','save persists');
  await run("topAction('reset').click();q('[data-aiyou-settings-detail=theme]>button').click()");
  await check('modal()','reset is guarded on back');
  await run("choice('discard').click();edit()");
  await run(`motion();q('[data-aiyou-settings-category=agents]').click();choice('stay').click();q('[data-aiyou-settings-category=workspace]').click();choice('discard').click()`);
  await check("!theme() && q('[data-aiyou-settings-panel=workspace]').hidden===false",'resume intended category');
  await run('edit()');
  await run("motion();q('[data-codex-sidebar-shortcut-card]').click()");
  await check("modal()&&opens===0",'plugin switch waits');
  await run("choice('discard').click()");
  await check("opens===1 && shell.hidden",'plugin resumes once');
  await run('edit()');
  await run("window.first=current().selected;switchTo('beach-vacation')");
  await check("theme() && current().selected==='beach-vacation' && current().preview && document.querySelectorAll('.aiyou-theme-actions').length===1",'theme owner replaced');
  await resize(360); await delay(110);
  await check('box(topAction("save")).right<=360 && box(topAction("save")).y>=box(q("header h2")).bottom && box(topAction("save")).bottom<=box(q(".codex-shortcut-settings-body")).top','narrow layout');
  await shot('narrow');
  await run('exit()');
  await check('modal()','theme switch is dirty');
  await run("choice('discard').click()");
  await check('current().selected===first && !current().preview && shell.hidden','switch rollback restores selection');
  await resize(1190);
  await run('edit()');
  await run(`window.hex=q('[data-hex]');hex.value='#g';hex.dispatchEvent(new Event('input',{bubbles:true}));exit();choice('save').click()`);
  await check("!shell.hidden && theme() && current().preview && !topAction('save').disabled",'invalid input does not dismiss');
  await run("exit();choice('discard').click();edit()");
  await run(`window.originalSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('aiyoucodex.theme.'))throw Error('disk full');return originalSet.call(this,k,v)};motion();exit();choice('save').click();Storage.prototype.setItem=originalSet`);
  await check("!shell.hidden && current().preview && !topAction('save').disabled && q('.aiyou-theme-error').textContent",'disk error leaves editor open');
  await run("topAction('save').click()");
  await waitForBrowserState(client,"!theme() && !topAction('save') && !shell.hidden",'successful retry',2000);
  await run('edit()');
  await run("switchTo('default');topAction('reset').click()");
  await check('current().selected===q("[data-theme-select]").value','reset synchronizes catalog selection');
  await run("if(theme()){exit();choice('discard')?.click()}");
  await run('edit()');
  await run("q('[data-theme-close]').disabled=true;exit()");
  await check('modal() && choice("save").disabled && topAction("save").disabled','cannot save an incomplete upload');
  await run("q('[data-theme-close]').disabled=false");
  await check('!choice("save").disabled && !topAction("save").disabled','save re-enabled after upload');
  await run("choice('stay').click();motion();const search=q('.aiyou-settings-finder input');search.value='系统';search.dispatchEvent(new Event('input'));q('.aiyou-settings-results button').click()");
  await check('modal() && theme()','search result waits for unsaved changes');
  await run("choice('save').click()");
  await waitForBrowserState(client,"!theme() && !q('[data-aiyou-settings-panel=system]').hidden",'save then go to search result',2000);
  await run('edit()');
  await run("motion();q('[data-aiyou-settings-category=appearance]').click()");
  await check('modal()','clicking active category prompts');
  await run("choice('stay').click();__AIYOU_SETTINGS_HUB__.open('workspace');choice('discard').click()");
  await check("!theme() && !q('[data-aiyou-settings-panel=workspace]').hidden",'programmatic navigation guarded');
  await run('edit()');
  await run(`Storage.prototype.setItem=function(k,v){if(k==='aiyoucodex.theme.catalog.v1')throw Error('selection write failed');return originalSet.call(this,k,v)};motion();exit();choice('save').click();Storage.prototype.setItem=originalSet`);
  await check("current().preview && !shell.hidden && !topAction('save').disabled",'catalog write failure preserves the draft');
  await run("exit();choice('discard').click()");
  const options=await run('current().themes.map(t=>t.id)');
  for (const id of options) {
    await run("edit()");
    if(await run('current().selected')!==id) await run('switchTo('+JSON.stringify(id)+')');
    await check("theme() && topAction('save') && !box(q('#aiyou-theme-settings footer')).height && current().selected==="+JSON.stringify(id),'theme toolbar '+id);
    if(id==='beach-vacation'){await run('scroller.scrollTop=scroller.scrollHeight');await shot('beach');}
    await run("motion();exit();choice('discard').click()");
    await check('!current().preview && shell.hidden','close '+id);
  }
  await run("edit()");
  await run("motion();__AIYOU_SETTINGS_HUB__.back(shell)");
  await check('modal() && theme()','host Escape invokes guard');
  await run("choice('stay').click();exit();choice('discard').click()");
  await run(hub);
  await run("edit()");
  await check("document.querySelectorAll('.aiyou-theme-actions').length===1",'repeat injection does not duplicate actions');
  await run("exit()");
  await check("shell.hidden && !modal() && !topAction('save')",'close removes toolbar and prompt');
  assert.deepEqual(await run('faults'),[]);
});

import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {access,mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {buildThemePackage} from '../lib/theme-build.mjs';
import {buildThemeCatalog} from '../lib/theme-catalog.mjs';
import {createThemeCustomization} from '../lib/theme-package.mjs';
import {normalizeThemeStartup} from '../lib/theme-startup.mjs';
import {evaluateRendererSource,themeCatalogActivationSource} from '../lib/renderer-source.mjs';
import {connectFixtureBrowser,waitForBrowserState} from './helpers/browser-state.mjs';

const candidates = [
 process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
 '/usr/bin/google-chrome', '/usr/bin/chromium',
 ...[process.env.PROGRAMFILES,process.env['PROGRAMFILES(X86)'],process.env.LOCALAPPDATA].filter(Boolean)
   .map(root=>path.join(root,'Google/Chrome/Application/chrome.exe')),
].filter(Boolean);
let executable;
for (const file of candidates) { try { await access(file); executable=file; break; } catch {} }

test('startup settings are bounded and opt-in for packages without an intro',()=>{
 assert.equal(normalizeThemeStartup(undefined),null);
 for(const invalid of [{file:'../../private.png'},{file:'assets/a.png',type:'video'},{durationMs:Infinity},{durationMs:16000},{fadeMs:-1}])
  assert.throws(()=>normalizeThemeStartup(invalid));
 const old=createThemeCustomization();
 assert.equal(old.normalize({startup:{enabled:true}}).startup.enabled,false);
 const configured=createThemeCustomization({startupDefaults:normalizeThemeStartup({})});
 assert.deepEqual(configured.normalize({startup:{enabled:true,durationMs:1000,fit:'contain'}}).startup,
  {enabled:true,durationMs:1000,muted:true,fit:'contain'});
});

test('a second injector cannot interrupt the production Mecha startup frame', {
 timeout:45_000, skip:!executable&&'Chrome/Chromium required',
},async t=>{
 const profile=await mkdtemp(path.join(os.tmpdir(),'aiyoucodex-startup-'));
 const server=createServer((_,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end('<meta charset="utf-8"><title>Startup fixture</title><main><textarea id="draft">保留草稿</textarea></main>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=spawn(executable,['--headless=new','--no-sandbox','--no-first-run','--disable-extensions',
  '--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'],{stdio:['ignore','ignore','pipe']});
 let client;
 t.after(async()=>{
  client?.close();
  browser.kill('SIGTERM');
  if(browser.exitCode==null)await Promise.race([new Promise(resolve=>browser.once('exit',resolve)),delay(1000)]);
  if(browser.exitCode==null)browser.kill('SIGKILL');
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
 });
 ({client}=await connectFixtureBrowser({browser,profile,url:`http://127.0.0.1:${server.address().port}`}));
 await client.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 const theme=await buildThemePackage('themes/mecha-control');
 const {source}=buildThemeCatalog([{id:theme.manifest.id,name:theme.manifest.name,prefKey:theme.prefKey,source:theme.compiled,frameSource:theme.frameSource}]);
 await client.evaluate(`localStorage.setItem(${JSON.stringify(theme.prefKey)},JSON.stringify({startup:{durationMs:3000}}));document.getElementById('draft').focus();`);
 await evaluateRendererSource(client,themeCatalogActivationSource(source));
 await waitForBrowserState(client,"window.__AIYOUCODEX_STARTUP_PLAYER__?.getState().reason==='playing'",'The image reaches the playing phase');
 const picture=await client.evaluate(`(()=>{
  const image=document.querySelector('[data-aiyou-startup] img'), r=image?.parentElement.getBoundingClientRect();
  window.initialStartup=image?.parentElement;
  return {decoded:image?.naturalWidth>0,coversViewport:r?.width===innerWidth&&r?.height===innerHeight};
 })()`);
 assert.deepEqual(picture,{decoded:true,coversViewport:true});
 await client.evaluate("window.__AIYOUCODEX_THEME_CATALOG_HASH__='legacy-worker'");
 await evaluateRendererSource(client,source);
 assert.equal(await client.evaluate("window.initialStartup===document.querySelector('[data-aiyou-startup]')"),true);
 await waitForBrowserState(client,"!document.querySelector('[data-aiyou-startup]') && window.__AIYOUCODEX_STARTUP_PLAYER__.getState().reason==='complete'",'The startup reaches normal completion');
 assert.equal(await client.evaluate("document.getElementById('draft').value"),'保留草稿');
 await evaluateRendererSource(client,source);
 assert.equal(await client.evaluate("!document.querySelector('[data-aiyou-startup]')"),true);
});

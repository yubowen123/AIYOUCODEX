import assert from 'node:assert/strict';
import { writeFile, access, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { EfficiencyBridge } from '../lib/efficiency-bridge.mjs';

import { connectFixtureBrowser, waitForBrowserState } from './helpers/browser-state.mjs';

const source = await readFile(new URL('../inject/token-activity.user.js', import.meta.url), 'utf8');
let executable;
for (const candidate of [process.env.AIYOUCODEX_TEST_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean).map(root => path.join(root, 'Google/Chrome/Application/chrome.exe'))].filter(Boolean)) {
  try { await access(candidate); executable = candidate; break; } catch {}
}
test('desktop usage opens from the account strip, filters independently of switching and preserves native usage', {
  timeout: 40_000, skip: !executable && process.env.AIYOUCODEX_REQUIRE_BROWSER !== '1' && 'Chrome/Chromium required',
}, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aiyou-token-view-'));
  const profile = path.join(root, 'browser');
  const fixture = '<!doctype html><style>:root{color-scheme:dark;--aiyou-surface:#101e2b;--aiyou-text:#edf5ff;--aiyou-muted:#a5bacb;--aiyou-accent:#56adff}</style><header data-app-shell-titlebar="true"><div data-app-shell-header-slot="start" style="position:fixed;top:0;left:160px;width:300px;height:46px"></div></header>';
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html;charset=utf-8'); res.end(fixture); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = spawn(executable, ['--headless=new', '--no-sandbox', '--no-first-run', '--disable-extensions', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  let client, bridge;
  const calls = [];
  t.after(async () => {
    bridge?.dispose(); client?.close(); browser.kill('SIGTERM');
    await Promise.race([new Promise(r => browser.once('exit', r)), delay(1500)]);
    if (browser.exitCode == null) browser.kill('SIGKILL');
    server.closeAllConnections(); await new Promise(r => server.close(r));
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  ({ client } = await connectFixtureBrowser({ browser, profile, url: `http://127.0.0.1:${server.address().port}` }));
  const year=new Date().getFullYear()-1;
  const rows=[];
  for(let i=0;i<365;i++){
    const date=new Date(Date.UTC(year,0,i+1)).toISOString().slice(0,10);
    for(const [name,factor] of [['a',1],['b',3]]){
      const total=(i*29%101+1)*1000*factor;
      if(i%9!==1 && i%13!==3)rows.push([date,name,total,total*.7,total*.5,total*.3,total*.1,0]);
    }
  }
  rows.push([(year-1)+'-01-01','unknown',123456789,123456789,0,0,0,0]);
  bridge=new EfficiencyBridge({request:async payload=>{
    calls.push(payload.refresh);
    return {rows,updated:Date.now(),done:5,total:5};
  }},{binding:'__AIYOU_TOKEN_ACTIVITY__',resolver:'resolveTokenActivity'});
  await bridge.install(client);
  const resize=width=>client.send('Emulation.setDeviceMetricsOverride',{width,height:950,deviceScaleFactor:1.5,mobile:false});
  await resize(1100);
  await client.evaluate(`(()=>{
    window.__codexConversationPreviewInjection__={openDesktopAccountMenu:kind=>window.nativeOpened=kind};
    window.__aiyouNativeAccounts__={bind({sync}){
      sync({profiles:['a','b'].map(id=>({id,name:'账号 '+id.toUpperCase(),remaining:60,plan:'pro',period:'本周'})),max:4,canSwitch:true,execution:true,desktopId:'a',currentId:'b',version:1,routing:{version:2,guardedSwitch:true}});
      return {action(){window.didSwitch=true},inspect(){},adding:()=>false,destroy(){}};
    }};
  })()`);
  await client.evaluate(source);
  await client.evaluate(await readFile(new URL('../inject/account-strip.user.js',import.meta.url),'utf8'));
  const run=code=>client.evaluate(`(()=>{const root=document.getElementById('aiyoucodex-account-strip').shadowRoot,q=s=>root.querySelector(s); ${code}})()`);
  await run("q('.desktopTools button:last-child').click()");
  await waitForBrowserState(client,"document.getElementById('aiyoucodex-account-strip').shadowRoot.querySelectorAll('dialog tbody tr').length===4",'waiting for aggregate data');
  await run(`const y=q('select[aria-label="统计年份"]');y.value='${year}';y.dispatchEvent(new Event('change'))`);
  const amount=()=>run("return Number(q('.metric').dataset.tokens)");
  const hover=selector=>run(`q('${selector}').dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:520,clientY:150}));return q('.tokenHint').hidden?'':q('.tokenHint').textContent`);
  const total=rows.filter(row=>row[0].startsWith(String(year))).reduce((sum,row)=>sum+row[2],0);
  assert.equal(await amount(),total);
  assert.equal(await run("return q('dialog').open && q('.grid').children.length>=365 && q('.grid').offsetHeight<150 && q('.grid').offsetHeight>70"),true);
  if(process.env.AIYOU_TOKEN_PREVIEW){
    const clip=await run("const {x,y,width,height}=q('dialog').getBoundingClientRect();return {x,y,width,height,scale:1}");
    const {data}=await client.send('Page.captureScreenshot',{format:'png',clip});
    await writeFile(process.env.AIYOU_TOKEN_PREVIEW,Buffer.from(data,'base64'));
  }
  assert.equal(await run("return q('tbody tr:last-child td:last-child').textContent"),'1.23 亿');
  assert.match(await run("return q('tbody td:nth-child(2)').textContent"),/万$/);
  assert.match(await hover('tbody tr:last-child td:last-child'),/1.23 亿 Token（123,456,789）/);
  assert.match(await hover('.metric strong'),/万 Token（[0-9,]+）/);
  assert.match(await hover('tbody td:nth-child(2)'),/万 Token/);
  assert.match(await hover('.grid button:nth-of-type(3)'),/万 Token/);
  await run("q('[data-account=a]').click();q('[data-day]').click()");
  assert.match(await run("return q('.tip').textContent"),/1,000 Token/);
  assert.equal(await amount(),total/4);
  assert.equal(await run("q('.modes button:nth-child(2)').click();return q('.graph').querySelectorAll('rect').length>=52"),true);
  assert.equal(await run("q('.modes button:last-child').click();return !!q('.graph path')&&!window.didSwitch"),true);
  await resize(420);
  assert.equal(await run("q('.modes button').click();return q('dialog').scrollWidth<=q('dialog').clientWidth+1"),true);
  await run("q('.reload').click()");
  await waitForBrowserState(client,"!document.getElementById('aiyoucodex-account-strip').shadowRoot.querySelector('.reload').disabled",'refresh completes');
  assert.deepEqual(calls,[false,true]);
  assert.equal(await run("q('.bottom button').click();return !q('dialog')&&window.nativeOpened==='usage'"),true);
});

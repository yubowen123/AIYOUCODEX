import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { connectFixtureBrowser, waitForBrowserState } from "./helpers/browser-state.mjs";

const source = await readFile(process.env.AIYOUCODEX_INJECTION_FILE
  || new URL("../inject/conversation-preview.user.js", import.meta.url), "utf8");
const candidates = [process.env.AIYOUCODEX_TEST_BROWSER,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium",
  ...[process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean)
    .map((root) => path.join(root, "Google/Chrome/Application/chrome.exe"))].filter(Boolean);
let executable;
for (const candidate of candidates) { try { await access(candidate); executable = candidate; break; } catch {} }

test("reset notice fits header, opens once, updates locally, and never rewrites quota", {
  timeout: 40000, skip: !executable && process.env.AIYOUCODEX_REQUIRE_BROWSER !== "1" && "Chrome not available",
}, async (t) => {
  assert.ok(executable);
  const profile = await mkdtemp(path.join(tmpdir(), "aiyou-reset-ui-"));
  const html = `<style>body{margin:0;font-family:Arial}.contents{display:contents}#header{display:flex;align-items:center;gap:8px;width:510px;box-sizing:border-box;padding:8px}#title{margin-right:auto;min-width:60px}button{width:28px;height:28px;border:0;background:#eee}</style>
    <header id="header"><span id="title">Codex</span><div class="contents"><span class="contents"><button aria-label="搜索">搜</button></span></div><button id="notify" aria-label="通知">铃</button></header><main style="height:700px;display:flex"><div id="chat" style="flex:1;min-width:0"><div contenteditable="true" id="composer">用户未发送的草稿</div></div></main>`;
  const server = createServer((_, res) => { res.setHeader("content-type", "text/html;charset=utf-8"); res.end(html); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const browser = spawn(executable, ["--headless=new", "--no-sandbox", "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--window-size=1200,900", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let client;
  t.after(async () => {
    client?.close(); browser.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => browser.once("exit", resolve)), delay(2000)]);
    if (browser.exitCode == null) browser.kill("SIGKILL");
    await new Promise((resolve) => server.close(resolve));
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  ({ client } = await connectFixtureBrowser({ browser, profile, url: `http://127.0.0.1:${server.address().port}/` }));
  await client.evaluate(source);
  const api = "window.__codexConversationPreviewInjection__";
  await waitForBrowserState(client, "!!document.getElementById('aiyoucodex-reset-notice')", "Header notice mounted");
  const initialNow = Date.parse("2026-11-02T02:00:00Z");
  await client.evaluate(`window.__clock=${initialNow};Date.now=()=>window.__clock;window.__notifyClicks=0;document.getElementById('notify').onclick=()=>window.__notifyClicks++`);
  const usage = { text:"本周剩余 94%",remainingPercent:94,tone:"normal",ariaLabel:"本周剩余 94%",resetNotice:{
    checkStatus:"ok",lastSuccessAt:new Date(initialNow).toISOString(),lastCheckAt:new Date(initialNow).toISOString(),
    probability:{value:18,estimated:true,range:{low:6,high:35},confidence:"low",stale:false,reason:"近期没有新的明确承诺，历史间隔仅提供参考。",method:"历史间隔与公开帖子规则估计",asOf:new Date(initialNow).toISOString(),baseline:{medianIntervalHours:168},
      reasons:[{kind:"baseline",label:"历史间隔",detail:"记录内轮次间隔约7天，当前距离上次重置3天。"},{kind:"reply",label:"最近回复",detail:'<img src=x onerror="window.__unsafe=true">',sourceUrl:"https://x.com/thsottiaux/status/2116405414921384099"},{label:"无效外部来源",detail:"不接受危险地址",sourceUrl:"javascript:window.__unsafe=true"}]},
    analysis:{counts:{completed:7},metrics:{confirmedResets:7,announcedResets:3,monthResets:1,monthAnnouncedResets:1,monthLabel:"2026年11月",latestResetAt:"2026-10-30T12:00:00Z",latestPostAt:"2026-11-01T12:00:00Z",latestReplyAt:"2026-11-01T13:00:00Z"},
      accuracy:{value:null,total:0,hits:0,reason:"尚无成熟的事前预测样本"},announcementFulfillment:{value:67,hits:2,total:3},coverage:{posts:30,replies:12,startAt:"2026-09-01T00:00:00Z",complete:false},patternSummary:"已有7次公开完成记录；重复声明合并为同一轮次。",
      resetHistory:[{status:"completed",publishedAt:"2026-10-30T12:00:00Z",summary:"作者确认处理完成",sourceUrl:"https://x.com/thsottiaux/status/2116405414921384099"}]},
    recent:[{status:"completed",postKind:"post",publishedAt:"2026-10-30T12:00:00Z",summary:"作者确认处理完成",evidence:"All resets processed.",sourceUrl:"https://x.com/thsottiaux/status/2116405414921384099"}],monitor:{enabled:true,running:true,intervalMinutes:15}
  }};
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);
  for (const width of [510,450,420]) {
    await client.evaluate(`document.getElementById('header').style.width='${width}px'`);
    const boxes=await client.evaluate(`['title','aiyoucodex-reset-notice','codex-conversation-usage-status','notify'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return{id,x:r.x,right:r.right,width:r.width}})`);
    for(let i=1;i<boxes.length;i++)assert.ok(boxes[i].x>=boxes[i-1].right-1,`No overlaps at ${width}px: ${JSON.stringify(boxes)}`);
    assert.ok(boxes.at(-1).right<=width,`Header fits ${width}px: ${JSON.stringify(boxes)}`);
    const row=await client.evaluate(`(()=>{const b=document.getElementById('aiyoucodex-reset-notice'),a=b.querySelector(':scope > span'),v=b.querySelector(':scope > strong');return{label:a.textContent,value:v.textContent,top:a.getBoundingClientRect().top,valueTop:v.getBoundingClientRect().top,labelFits:a.scrollWidth<=a.clientWidth}})()`);
    assert.equal(row.label,"Tibo 重置概率");assert.equal(row.value,"≈18%");assert.ok(Math.abs(row.top-row.valueTop)<1,"Label and probability share one row");assert.equal(row.labelFits,true,"Label is not truncated");
  }
  async function click(selector) {
    // Additional settings sections can put monitor actions below the viewport.
    // Scroll those controls into view before issuing an actual mouse click.
    if (selector.includes("data-reset-monitor") || selector.includes("data-reset-time-mode") || selector.includes("data-reset-check-now") || selector.includes("关闭重置公告")) {
      await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:"center",inline:"nearest"})`);
      assert.equal(await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`), true, `Monitor action receives the mouse click: ${selector}`);
    }
    const point = await client.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
    await client.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
    await client.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
  }
  await click("#aiyoucodex-reset-notice");
  assert.equal(await client.evaluate("document.getElementById('aiyoucodex-reset-dialog').open"),true);
  assert.equal(await client.evaluate("document.getElementById('aiyoucodex-reset-dialog').tagName"),"SECTION");
  assert.equal(await client.evaluate("(()=>{const chat=document.getElementById('chat').getBoundingClientRect(),p=document.getElementById('aiyoucodex-reset-dialog').getBoundingClientRect();return chat.right<=p.left+.5})()"),true);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-hero-value]').textContent"),"≈18%");
  assert.match(await client.evaluate("document.querySelector('[data-reset-range]').textContent"),/6%–35%/);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-meta-card=resets] strong').textContent"),"7 次");
  assert.equal(await client.evaluate("document.querySelector('[data-reset-meta-card=month] strong').textContent"),"1 次");
  assert.equal(await client.evaluate("document.querySelector('[data-reset-meta-card=fulfillment] strong').textContent"),"67%");
  assert.equal(await client.evaluate("document.querySelector('[data-reset-meta-card=accuracy] strong').textContent"),"暂无样本","No fabricated accuracy");
  assert.match(await client.evaluate("document.querySelector('[data-reset-meta-card=latest-post] strong').textContent"),/11.*1/);
  assert.match(await client.evaluate("document.querySelector('[data-reset-coverage]').textContent"),/30.*12/);
  assert.equal(await client.evaluate("getComputedStyle(document.querySelector('[data-reset-meta]')).display"),"grid","Dock stylesheet must not hide core statistics");
  assert.equal(await client.evaluate("document.querySelector('[data-reset-diagnostics]').open"),false);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-posts]').open"),false);
  assert.match(await client.evaluate("document.querySelector('[data-reset-rounds]').textContent"),/作者确认完成/);
  assert.equal(await client.evaluate("window.__unsafe===true||!!document.querySelector('#aiyoucodex-reset-dialog img')||!!document.querySelector('#aiyoucodex-reset-dialog a[href^=javascript]')"),false);
  for(const [theme,ink,muted,fill] of [["mecha-control","#edf4fc","#afbfce","#192b38"],["pink-candy","#44313a","#725b67","#fff3f7"],["default","#171717","#626262","#ffffff"]]){
    await client.evaluate(`document.documentElement.dataset.aiyouTheme=${JSON.stringify(theme)};document.documentElement.style.setProperty('--aiyou-text',${JSON.stringify(ink)});document.documentElement.style.setProperty('--aiyou-muted',${JSON.stringify(muted)});document.documentElement.style.setProperty('--aiyou-fill-card',${JSON.stringify(fill)});`);
    const colors=await client.evaluate("(()=>{const e=document.querySelector('[data-reset-meta-card=resets]');return{card:getComputedStyle(e).backgroundColor,ink:getComputedStyle(e.querySelector('strong')).color}})()");
    assert.notEqual(colors.ink,colors.card,`${theme} keeps readable themed metrics`);
  }
  assert.equal(await client.evaluate("document.querySelector('[data-reset-check-now]').hidden"),true);
  assert.match(await client.evaluate("document.querySelector('[data-reset-details]').textContent"), /RSS 转发原帖/);
  usage.resetNotice.monitor.supportsRefresh = true;
  usage.resetNotice.confidence = { value: 84 };
  usage.resetNotice.active = {status:"scheduled",precision:"deadline",targetAt:new Date(initialNow+3600000).toISOString()};
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh();
    window.__checks=[]; window.__aiyoucodexResetMonitorRequest__=raw=>window.__checks.push(JSON.parse(raw));`);
  assert.match(await client.evaluate("document.querySelector('[data-reset-freshness]').textContent"), /每 15 分钟自动检查.*上次成功/);
  assert.match(await client.evaluate("document.querySelector('[data-reset-deadline]').textContent"), /预告截止/);
  assert.equal(await client.evaluate("(()=>{const b=document.querySelector('[data-reset-check-now]');return b.clientWidth >= b.scrollWidth && b.clientHeight >= b.scrollHeight})()"),true,"Button stays on one line under host button width limits");
  assert.match(await client.evaluate("document.querySelector('[data-reset-details]').textContent"), /来源证据置信度 84%/);
  await click("[data-reset-check-now]");
  await client.evaluate("document.querySelector('[data-reset-check-now]').click()");
  assert.deepEqual(await client.evaluate("window.__checks.map(r=>r.action)"), ["refresh"]);
  await client.evaluate(`${api}.resolveResetMonitorRequest({requestId:window.__checks[0].requestId,ok:true,data:{available:true,configured:true,enabled:true,running:true,supportsRefresh:true,checking:true}})`);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-check-now]').disabled"),true);
  usage.resetNotice.monitor.enabled=false;
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);
  assert.match(await client.evaluate("document.querySelector('[data-reset-freshness]').textContent"), /已暂停/);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-check-now]').disabled"),true);
  usage.resetNotice.monitor.enabled=true;
  delete usage.resetNotice.active;
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-check-now]').disabled"),false);
  await client.evaluate("document.querySelector('[data-reset-posts]').open=true");await click("button[data-reset-time-mode=relative]");
  assert.equal(await client.evaluate("document.querySelector('button[data-reset-time-mode=relative]').getAttribute('aria-pressed')"),"true");
  assert.equal(await client.evaluate("document.querySelectorAll('[data-reset-history-cell]').length"), 84);
  assert.match(await client.evaluate("document.querySelector('[data-reset-history-caption]').textContent"), /最近 12 周/);
  const dialogBounds = await client.evaluate("(()=>{const r=document.getElementById('aiyoucodex-reset-dialog').getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom}})()");
  assert.ok(dialogBounds.x >= 0 && dialogBounds.y >= 0 && dialogBounds.right <= 1200 && dialogBounds.bottom <= 900, `Reset dialog fits viewport: ${JSON.stringify(dialogBounds)}`);
  await click("[aria-label='关闭重置公告']");
  assert.equal(await client.evaluate("document.getElementById('aiyoucodex-reset-dialog').open"), false);
  usage.resetNotice.probability={...usage.resetNotice.probability,stale:true};usage.resetNotice.checkStatus="partial";
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);await click("#aiyoucodex-reset-notice");
  assert.match(await client.evaluate("document.querySelector('[data-reset-quality]').textContent"),/未采到新帖不等于没有重置/);
  assert.equal(await client.evaluate("document.querySelector('[data-reset-hero-value]').textContent"),"≈18%","Historical estimate survives a collection failure without pretending fresh evidence");
  await click("[aria-label='关闭重置公告']");
  usage.resetNotice.active = { ...usage.resetNotice.active, status: "tentative", resetType: "banked", deliveryStatus: "delivered" };
  usage.resetNotice.probability = {value:null,reason:"最近重置已完成"};
  usage.resetNotice.accountReset = { source: "codex-rate-limits", directCount: 0, bankedCount: 2, totalCount: 2 };
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);
  assert.match(await client.evaluate("document.getElementById('aiyoucodex-reset-notice').textContent"), /样本不足/);
  await click("#aiyoucodex-reset-notice");
  assert.equal(await client.evaluate("document.querySelector('[data-reset-hero-value]').textContent"), "样本不足");
  assert.match(await client.evaluate("document.querySelector('[data-reset-details]').textContent"), /当前账号可读次数.*banked 2/);
  await click("[aria-label='关闭重置公告']");
  usage.resetNotice.accountReset = null;
  usage.resetNotice.active = { ...usage.resetNotice.active, status: "scheduled", targetAt:new Date(initialNow + 26*3600000).toISOString(), resetType: "direct", deliveryStatus: "unknown" };
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);
  const colors = [];
  for (const remainingHours of [26, 12, 3, 0.25, 0]) {
    await client.evaluate(`window.__clock=${Date.parse(usage.resetNotice.active.targetAt)}-${remainingHours}*3600000;document.dispatchEvent(new Event('visibilitychange'))`);
    colors.push(await client.evaluate("document.getElementById('aiyoucodex-reset-notice').style.color"));
  }
  assert.equal(new Set(colors).size, 1, `No alert based on elapsed time alone: ${JSON.stringify(colors)}`);
  assert.match(await client.evaluate("document.getElementById('aiyoucodex-reset-notice').textContent"), /样本不足/);
  assert.equal(await client.evaluate("document.querySelector('.codex-conversation-usage-value').textContent"), "94%");
  await click("#notify");
  assert.equal(await client.evaluate("window.__notifyClicks"), 1);
  assert.equal(await client.evaluate("document.getElementById('composer').textContent"), "用户未发送的草稿");
  usage.resetNotice.active = { status: "tentative", verification: "rss", targetAt: null };
  await client.evaluate(`${api}.setUsage(${JSON.stringify(usage)});${api}.refresh()`);
  assert.match(await client.evaluate("document.getElementById('aiyoucodex-reset-notice').textContent"), /样本不足/);
  const completed = {...usage, resetNotice: {...usage.resetNotice, monitor:{enabled:true,running:true,intervalMinutes:1}, active:{status:"completed",verification:"rss",resetType:"direct",publishedAt:"2026-09-13T02:17:54Z",sourceUrl:"https://x.com/thsottiaux/status/2103911959544610829",summary:"作者宣布重置完成"}}};
  await client.evaluate(`window.__clock=${initialNow};${api}.setUsage(${JSON.stringify(completed)});${api}.refresh()`);
  assert.equal(await client.evaluate("document.querySelector('#aiyoucodex-reset-notice strong').textContent"), "样本不足");
  assert.equal(await client.evaluate("document.querySelector('#aiyoucodex-reset-notice').dataset.alertLevel"), "none");
  assert.match(await client.evaluate("document.querySelector('#aiyoucodex-reset-notice').title"), /最近检查：.*每 1 分钟/);
  await click("#aiyoucodex-reset-notice");
  assert.match(await client.evaluate("document.querySelector('[data-reset-freshness]').textContent"), /每 1 分钟/);
  await click("#aiyoucodex-reset-dialog button[aria-label='关闭重置公告']");
  await client.evaluate(`${api}.destroy()`);
  assert.equal(await client.evaluate("document.querySelectorAll('#aiyoucodex-reset-notice,#aiyoucodex-reset-dialog').length"), 0);
  await client.evaluate(source);
  await waitForBrowserState(client, "document.querySelectorAll('#aiyoucodex-reset-notice').length===1", "Reinstall is idempotent");
  assert.equal(await client.evaluate("document.querySelectorAll('#header #codex-conversation-view-toggle,#header #codex-sidebar-shortcut-settings-button').length"), 0);
  if (process.env.AIYOUCODEX_INJECTION_FILE) {
    t.diagnostic("Installed renderer uses the legacy settings form; next-reset display and click behavior were verified above.");
    return;
  }
  // Exercise the real settings form; only local monitor I/O is substituted.
  await client.evaluate(`window.__monitorCalls=[];window.__monitor={available:true,configured:true,running:true,id:'fixture',revision:'v1',enabled:true,intervalMinutes:1,nextRunAt:Date.now()+60000};
    window.__aiyoucodexResetMonitorRequest__=raw=>{const p=JSON.parse(raw);window.__monitorCalls.push(p);
      setTimeout(()=>{if(window.__monitorFail){${api}.resolveResetMonitorRequest({requestId:p.requestId,ok:false,error:'计划未确认，请刷新'});return;}
        if(p.action==='save')window.__monitor={...window.__monitor,intervalMinutes:p.intervalMinutes,enabled:p.enabled,revision:'v2'};
        ${api}.resolveResetMonitorRequest({requestId:p.requestId,ok:true,data:window.__monitor});},30);};`);
  await client.evaluate(`${api}.openShortcutSettings()`);
  await waitForBrowserState(client, "!document.querySelector('[data-reset-monitor-form] button[type=submit]').disabled", "Native monitor loaded");
  assert.equal(await client.evaluate("document.querySelector('[name=intervalMinutes]').value"), "1");
  await client.evaluate("document.querySelector('[name=intervalMinutes]').value='6';document.querySelector('[name=intervalMinutes]').dispatchEvent(new Event('input',{bubbles:true}))");
  await click("[data-reset-monitor-form] button[type=submit]");
  await waitForBrowserState(client, "document.querySelector('[data-reset-monitor-message]').textContent.includes('后台状态已核对')", "Saved schedule is acknowledged");
  assert.match(await client.evaluate("document.querySelector('[data-reset-monitor-summary]').textContent"), /每 6 分钟/);
  await client.evaluate("document.querySelector('[name=intervalMinutes]').value='9';document.querySelector('[name=intervalMinutes]').dispatchEvent(new Event('input',{bubbles:true}));window.__monitorFail=true");
  await click("[data-reset-monitor-form] button[type=submit]");
  await waitForBrowserState(client, "document.querySelector('[data-reset-monitor-message]').dataset.error==='true'", "Failure is not success");
  assert.equal(await client.evaluate("document.querySelector('[name=intervalMinutes]').value"), "9");
  await client.evaluate("window.__monitorFail=false");
  await click("[data-reset-monitor-refresh]");
  await waitForBrowserState(client, "!document.querySelector('[data-reset-monitor-refresh]').disabled", "Refresh completed");
  assert.equal(await client.evaluate("document.querySelector('[name=intervalMinutes]').value"), "9", "Refresh preserves unsaved draft");
  await click("[data-codex-shortcut-settings-close]");
  await client.evaluate(`${api}.openShortcutSettings()`);
  await waitForBrowserState(client, "document.querySelector('[name=intervalMinutes]').value==='6'&&!document.querySelector('[data-reset-monitor-refresh]').disabled", "Reopen uses saved schedule");
  await client.evaluate("document.querySelector('[name=intervalMinutes]').value='0';document.querySelector('[name=intervalMinutes]').dispatchEvent(new Event('input',{bubbles:true}))");
  const saves = await client.evaluate("window.__monitorCalls.filter(p=>p.action==='save').length");
  await click("[data-reset-monitor-form] button[type=submit]");
  assert.equal(await client.evaluate("window.__monitorCalls.filter(p=>p.action==='save').length"), saves, "Invalid interval is not sent");
  await client.evaluate("window.__monitor.running=false;document.querySelector('[name=intervalMinutes]').value='4';document.querySelector('[name=intervalMinutes]').dispatchEvent(new Event('input',{bubbles:true}))");
  await click("[data-reset-monitor-form] button[type=submit]");
  await waitForBrowserState(client, "document.querySelector('[data-reset-monitor-message]').textContent.includes('尚未开始采集')", "Saving without worker is not reported as running");
  await client.evaluate(`${api}.destroy()`);
});

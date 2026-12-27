import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { acquireResetWorkerLock, createInternalResetMonitorController, nextResetMonitorRun, pendingResetRefresh,
  readResetMonitorConfig, readResetMonitorStatus, requestResetRefresh, sharedResetMonitorEnvironment,
  writeMonitorJson } from '../lib/reset-monitor-store.mjs';
import { createResetMonitorServicePlan, startResetMonitor } from '../lib/reset-monitor-service.mjs';
import { createRuntimePlan } from '../lib/runtime-plan.mjs';
import { tickResetMonitor } from '../lib/reset-monitor-worker.mjs';

const NOW = Date.parse('2026-12-27T14:00:00+08:00');
async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), 'aiyou-reset-boot-'));
  t.after(() => rm(home, {recursive:true,force:true}));
  const filePath = path.join(home, 'schedule & custom.json');
  const announcementPath = path.join(home, 'public.json');
  const environment = { AIYOUCODEX_RESET_MONITOR_PATH:filePath, AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH:announcementPath };
  const options = { environment, home, now:NOW, installDir:process.cwd(), platform:'darwin', domain:'gui/test',
    run:() => { throw Error('No real service access in tests'); } };
  const control = createInternalResetMonitorController({filePath,now:()=>NOW});
  return { home, filePath, announcementPath, options, control };
}

test('old macOS launcher repairs an absent login agent without replacing a healthy agent or its settings', async t => {
  const {options,filePath,control} = await fixture(t);
  const calls = [];
  const run = (_, args) => {
    calls.push(args.join(' '));
    return {status:args[0] === 'print' ? 1 : 0};
  };
  assert.equal(await startResetMonitor({...options, run}), true);
  const plan = createResetMonitorServicePlan(options);
  assert.match(await readFile(plan.plistPath,'utf8'), /schedule &amp; custom.json/);
  assert.deepEqual(calls.map(c=>c.split(' ')[0]), ['enable','print','bootstrap','kickstart']);
  const initial = await control.snapshot();
  assert.equal(initial.intervalMinutes,15);
  assert.equal(initial.supportsRefresh,true);
  assert.equal(initial.checking,true);
  const signal = await readFile(filePath+'.refresh','utf8');
  await writeFile(plan.plistPath,'custom');
  calls.length = 0;
  await startResetMonitor({...options,now:NOW+3000,run:(_,args)=>{calls.push(args.join(' '));return {status:0};}});
  assert.deepEqual(calls.map(c=>c.split(' ')[0]), ['enable','print','kickstart']);
  assert.ok(!calls.some(c=>c.includes(' -k ')));
  assert.equal(await readFile(plan.plistPath,'utf8'),'custom');
  assert.equal(await readFile(filePath+'.refresh','utf8'),signal);
});

test('legacy hours, deliberate pause and custom config survive launch and manual clicks', async t => {
  const {options,filePath,control} = await fixture(t);
  const old = JSON.stringify({schemaVersion:1,revision:'legacy',enabled:false,intervalHours:9});
  await writeFile(filePath,old);
  assert.equal(await startResetMonitor(options),false);
  await assert.rejects(control.request({action:'refresh'}),{code:'RESET_MONITOR_ERROR'});
  assert.equal(await readFile(filePath,'utf8'),old);
  const paused = await control.snapshot();
  assert.equal(paused.intervalMinutes,540);
  assert.equal(paused.checking,false);
  const resumed = await control.request({...paused,action:'save',enabled:true});
  assert.equal(resumed.checking,true);
  const pausedAgain = await control.request({...resumed,action:'save',enabled:false});
  assert.equal(pausedAgain.checking,false);
});

test('startup or refresh preempts a future schedule exactly once and coalesces clicks during checks', async t => {
  const {filePath, announcementPath, options, control} = await fixture(t);
  const initial = await control.snapshot();
  const saved = await control.request({...initial,action:'save',intervalMinutes:360});
  const state = {schemaVersion:1,configRevision:saved.revision,lastRunAt:NOW-90_000,nextRunAt:NOW+600_000};
  await writeMonitorJson(filePath+'.status',state);
  assert.equal((await control.snapshot()).checking,false);
  assert.equal(await startResetMonitor({...options,platform:'win32'}),true);
  const force = await pendingResetRefresh(filePath, saved, state, NOW);
  assert.equal(force,true);
  let calls=0;
  const fetchImpl = async()=>{
    calls++;
    assert.equal((await control.request({action:'refresh'})).checking,true);
    return new Response('<rss><channel><link>https://x.com/thsottiaux</link><item><link>https://x.com/thsottiaux/status/2100000000000000000</link><pubDate>'+ new Date(NOW).toUTCString()+'</pubDate><description>We will reset Codex usage for Pro users in two hours.</description></item></channel></rss>');
  };
  const result = await tickResetMonitor({filePath,announcementPath,now:NOW,force,fetchImpl,translationFetchImpl:async()=>new Response('[]')});
  assert.equal(calls,1);
  assert.equal(result.lastStatus,'ok');
  assert.equal(result.nextRunAt,NOW+360*60_000);
  assert.equal((await control.snapshot()).checking,false);
  assert.equal(await requestResetRefresh({filePath,reason:'startup',now:NOW+59_000}),false);
  assert.equal(await requestResetRefresh({filePath,now:NOW+5000}),true);
  const final = await readResetMonitorStatus(filePath);
  assert.equal(await pendingResetRefresh(filePath,saved,final,NOW+6000),true);
  assert.equal(await pendingResetRefresh(filePath,saved,final,NOW+306_000),false);
  assert.equal((await control.snapshot()).intervalMinutes,360);
});

test('platform runtime keeps public evidence together while leaving account homes distinct', () => {
  const home='C:\\Users\\Tester';
  const shared=sharedResetMonitorEnvironment({CODEX_HOME:'D:\\Public'}, {platform:'win32',home});
  assert.equal(shared.AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH,'D:\\Public\\aiyoucodex\\reset-announcements.json');
  const environment={...shared,CODEX_HOME:'D:\\Account02'};
  const plan=createRuntimePlan({platform:'win32',home,root:'C:\\AIYOU',environment});
  for (const name of ['sidebar','reset-monitor']) {
    const {env}=plan.children.find(c=>c.name===name);
    assert.equal(env.AIYOUCODEX_RESET_MONITOR_PATH,'D:\\Public\\aiyoucodex\\reset-monitor.json');
    assert.equal(env.CODEX_HOME,'D:\\Account02');
  }
});

test('parallel first startup produces one configuration and a backward clock jump can recover',async t=>{
  const {filePath}=await fixture(t);
  const configs=await Promise.all(Array.from({length:5},()=>readResetMonitorConfig(filePath,NOW)));
  assert.equal(new Set(configs.map(c=>c.revision)).size,1);
  const config=configs[0];
  assert.equal(nextResetMonitorRun(config,{configRevision:config.revision,lastRunAt:NOW+3_600_000,nextRunAt:NOW+4_500_000},NOW),NOW);
});

test('--once delegates to the existing owner without a duplicate network request', async t => {
  const {filePath,options,home}=await fixture(t);
  const release=await acquireResetWorkerLock(filePath);
  assert.ok(release);
  const stub=path.join(home,'deny-network.mjs');
  await writeFile(stub, 'globalThis.fetch=()=>{throw Error("unexpected network access")};');
  try {
    const result=spawnSync(process.execPath, ['--import',pathToFileURL(stub).href,'scripts/reset-monitor-worker.mjs','--once'], {
      timeout:8000,encoding:'utf8',env:{ ...options.environment, HOME:home, USERPROFILE:home,
        SystemRoot: process.env.SystemRoot, AIYOUCODEX_ENHANCEMENT_STATE_FILE:path.join(home,'switch.json') },
    });
    assert.equal(result.status,0,result.stderr);
    assert.match(result.stdout,/delegated/);
    assert.equal(await pendingResetRefresh(filePath,await readResetMonitorConfig(filePath),null),true);
    assert.equal(await readResetMonitorStatus(filePath),null);
  } finally { await release(); }
});

test('an older supervisor can reload the sidebar without isolating public Tibo data per execution account', () => {
  for (const platform of ['darwin','win32']) {
    const api = platform === 'win32' ? path.win32 : path.posix;
    const home = platform === 'win32' ? 'C:\\Users\\demo' : '/Users/demo';
    const scoped = {CODEX_HOME:api.join(home,'Account Profiles','a','codex-home'),AIYOUCODEX_PROFILE_ID:'account-a'};
    const paths = sharedResetMonitorEnvironment(scoped, {home,platform});
    assert.equal(paths.AIYOUCODEX_RESET_ANNOUNCEMENTS_PATH,api.join(home,'.codex','aiyoucodex','reset-announcements.json'));
    assert.equal(paths.AIYOUCODEX_RESET_MONITOR_PATH,api.join(home,'.codex','aiyoucodex','reset-monitor.json'));
    const override = api.join(home,'shared','monitor.json');
    assert.equal(sharedResetMonitorEnvironment({...scoped,AIYOUCODEX_RESET_MONITOR_PATH:override},{home,platform}).AIYOUCODEX_RESET_MONITOR_PATH,override);
  }
});

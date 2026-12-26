import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import {mkdtemp,rm,mkdir,writeFile,unlink} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {readRendererSource,rendererFiles} from '../scripts/renderer-manifest.mjs';
import {rendererReadiness} from '../lib/renderer-health.mjs';

test('missing optional files, syntax and mount failures stay isolated from the shell',async t=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'aiyou-mount-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await mkdir(path.join(root,'inject'));
  const [shell,sessions,strip,claude,agents,cut,canvas,previz,settings,tokens]=rendererFiles(root);
  await Promise.all([writeFile(tokens,'window.tokens = true;'),writeFile(shell,'window.loaded=["shell"];'),writeFile(strip,'window.loaded.push("partial");'),
    writeFile(claude,'const invalid = ;'),writeFile(agents,'throw Error("private");'),
    writeFile(canvas,'window.loaded.push("canvas");'),writeFile(previz,'window.loaded.push("previz");'),
    writeFile(cut,'window.loaded.push("cut");'),writeFile(settings,'window.loaded.push("settings");')]);
  const window={};
  for (const readTheme of [async()=>{throw Error('unreadable');},async()=>'throw Error("theme");']){
    const source=await readRendererSource(root,readTheme);
    vm.runInNewContext(source,{window});
    assert.deepEqual([...window.loaded],['shell','cut','canvas','previz','settings']);
    assert.deepEqual([...window.__AIYOUCODEX_RENDERER_FAILURES__],['account-strip','claude-code','agent-workspace','theme']);
    const report=rendererReadiness({optionalFailures:window.__AIYOUCODEX_RENDERER_FAILURES__});
    assert.ok(report.failures.includes('theme-mount-failed'));
  }
  await writeFile(sessions,'window.loaded.push("account");');
  vm.runInNewContext(await readRendererSource(root,async()=>''),{window});
  assert.ok(window.loaded.includes('account'));
  assert.ok(!window.__AIYOUCODEX_RENDERER_FAILURES__.includes('account-strip'));
  await unlink(canvas);
  await unlink(previz);
  vm.runInNewContext(await readRendererSource(root,async()=>''),{window});
  assert.deepEqual([...window.loaded], ['shell','account','partial','cut','settings']);
  assert.ok(window.__AIYOUCODEX_RENDERER_FAILURES__.includes('canvas-workspace'));
  assert.ok(window.__AIYOUCODEX_RENDERER_FAILURES__.includes('previz-workspace'));
  await unlink(shell);
  await assert.rejects(readRendererSource(root,async()=>''),{code:'ENOENT'});
});

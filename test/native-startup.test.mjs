import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { modelAdapterEnabled } from '../lib/model-adapter-enabled.mjs';
import { registerRendererSource } from '../lib/renderer-source.mjs';
import { guardEnhancementSource } from '../lib/enhancement-state.mjs';

test('new installations use the native CLI, respecting explicit configuration and custom paths', async t => {
  const CODEX_HOME = await mkdtemp(path.join(tmpdir(), 'aiyou-clean-home-'));
  t.after(() => rm(CODEX_HOME, { recursive: true, force: true }));
  assert.equal(await modelAdapterEnabled({ CODEX_HOME }), false);
  const optedIn = { CODEX_HOME, AIYOUCODEX_MODEL_ROUTER_ENABLED: '1' };
  assert.equal(await modelAdapterEnabled(optedIn), true);
  assert.equal(await modelAdapterEnabled({ ...optedIn, CODEX_CLI_PATH: '/custom' }), false);
  assert.equal(await modelAdapterEnabled({ CODEX_HOME, AIYOUCODEX_MODEL_ROUTER_ENABLED: '0' }), false);
});

test('a new desktop document cannot evaluate the previous window’s large theme preload before approval', async () => {
  const parts = [];
  const window = {};
  window.top = window;
  const context = vm.createContext({window, location:{protocol:'app:'}, localStorage:{getItem: () => null}});
  await registerRendererSource({send: async (_, {source}) => {
    parts.push(source); return {identifier:String(parts.length)};
  }}, guardEnhancementSource('/*' + 'x'.repeat(640 * 1024) + '*/window.mounted=true;'));
  assert.ok(parts.length > 2);
  for (const part of parts) {
    vm.runInContext(part, context);
    assert.deepEqual(Object.keys(window), ['top']);
  }
  window.__aiyouNativeStartup = {ready:true,paused:true};
  for (const part of parts) vm.runInContext(part, context);
  assert.equal(window.mounted, undefined);
  window.__aiyouNativeStartup.paused = false;
  for (const part of parts) vm.runInContext(part, context);
  assert.equal(window.mounted, true);
});

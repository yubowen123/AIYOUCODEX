import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cRZkAAAAASUVORK5CYII=', 'base64');
const legacyId = file => Buffer.from(path.resolve(file)).toString('base64url');
const serverPath = new URL('../vendor/codex-workspace-enhancer/asset-browser/server.js', import.meta.url);

async function fixture(t) {
  const output = process.env.AIYOUCODEX_TEST_OUTPUT_DIRECTORY || os.tmpdir();
  const root = await mkdtemp(path.join(output, 'codex-canvas-assets-'));
  const legacy = path.join(root, 'legacy'), foreign = path.join(root, 'foreign'), home = path.join(root, 'home');
  await Promise.all([mkdir(legacy), mkdir(foreign), mkdir(home)]);
  const original = path.join(legacy, 'original.png'), outside = path.join(foreign, 'outside.png');
  await Promise.all([writeFile(original, PNG), writeFile(outside, PNG)]);
  const configPath = path.join(root, 'config.json'), tokenPath = path.join(root, 'token');
  const token = 'fixture-canvas-assets-local-token-0000000000000000';
  await writeFile(tokenPath, token);
  await writeFile(configPath, JSON.stringify({ projects: [{ id: 'legacy', name: 'Legacy', folders: [legacy] }],
    assetMetadata: { [original]: { category: '角色', tags: ['retain'] } },
    deduplication: { enabled: false, automaticSweep: false }, automation: { enabled: false } }));
  const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const env = { ...process.env, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home,
    CODEX_HOME: path.join(home, '.codex'), PORT: String(port), ASSET_BROWSER_TOKEN_FILE: tokenPath, ASSET_BROWSER_CONFIG: configPath };
  for (const key of ['ASSET_BROWSER_LEDGER', 'GENERATION_TICKETS', 'GENERATION_THREAD_BINDINGS', 'CODEX_PROMPT_ASSOCIATIONS',
    'ASSET_LIBRARY_INDEX', 'DUPLICATE_CLEANUP_LEDGER', 'RHYTHM_CONTROL_REGISTRY', 'THREE_D_TASKS', 'CODEX_GLOBAL_STATE', 'CODEX_SESSION_INDEX']) env[key] = path.join(root, key + '.json');
  for (const key of ['CODEX_SESSIONS_ROOT', 'CODEX_GENERATED_IMAGES_ROOT', 'DUPLICATE_QUARANTINE', 'PROMPT_LIBRARY_ROOT', 'ASSET_ACTION_TRASH']) env[key] = path.join(root, key);
  let child, stderr = '';
  async function start() {
    child = spawn(process.execPath, [fileURLToPath(serverPath)], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error('Fixture service exited: ' + stderr);
      try { const response = await fetch(origin + '/api/library?project=legacy', { headers: { 'x-asset-console-token': token } }); if (response.ok) return; } catch {}
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    throw new Error('Fixture startup timed out: ' + stderr);
  }
  async function stop() {
    if (child && child.exitCode === null) { const exited = once(child, 'exit'); child.kill('SIGTERM'); await exited; }
  }
  const origin = 'http://127.0.0.1:' + port;
  t.after(async () => { await stop(); await rm(root, { recursive: true, force: true }); });
  await start();
  async function api(route, { method = 'GET', data, headers = {} } = {}) {
    const response = await fetch(origin + route, { method,
      headers: { 'x-asset-console-token': token, 'content-type': 'application/json', ...headers },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    const raw = await response.text(); let value;
    try { value = JSON.parse(raw); } catch { value = { error: raw }; }
    if (!response.ok) throw Object.assign(new Error(value.error), { status: response.status, code: value.code });
    return value;
  }
  const gateway = async (action, args = {}) => (await api('/api/canvas-assets', { method: 'POST', data: { action, args }, headers: { 'x-aiyou-canvas-gateway': '1' } })).value;
  return { root, legacy, original, outside, configPath, origin, token, api, gateway, restart: async () => { await stop(); await start(); } };
}

test('canvas originals share the existing asset library, preserve old metadata and survive restart', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const old = await f.gateway('get', { assetId: legacyId(f.original) });
  const result = await f.gateway('ingestBytes', { base64: PNG.toString('base64'), options: { name: 'same.png', projectId: 'canvas-a', requestId: 'ingest-1', alias: 'node-original' } });
  assert.equal(result.id, old.id); assert.equal(result.path, f.original);
  assert.equal((await f.gateway('get', { assetId: 'node-original' })).id, old.id);
  const library = await f.api('/api/library?project=canvas-a');
  assert.equal(library.assets.length, 1); assert.equal(library.assets[0].canonicalAssetId, old.id);
  assert.deepEqual(JSON.parse(await readFile(f.configPath, 'utf8')).assetMetadata[f.original].tags, ['retain']);
  await f.restart();
  assert.equal((await f.gateway('get', { assetId: old.id })).path, f.original);
  assert.equal((await f.api('/api/library?project=canvas-a')).assets[0].canonicalAssetId, old.id);
});

test('canvas-owned originals are isolated in the existing library by canonical project membership', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const a = await f.gateway('ingestBytes', { base64: PNG.toString('base64'), options: { name: 'a.png', projectId: 'canvas-a', requestId: 'a' } });
  await f.gateway('ingestBytes', { base64: Buffer.from('only b text').toString('base64'), options: { name: 'b.md', projectId: 'canvas-b', requestId: 'b' } });
  const listA = await f.gateway('list', { projectId: 'canvas-a' }), listB = await f.gateway('list', { projectId: 'canvas-b' });
  assert.deepEqual(listA.map(asset => asset.id), [a.id]); assert.equal(listB.length, 1); assert.equal(listB[0].name, 'b.md');
  assert.equal((await f.api('/api/library?project=canvas-a')).assets.some(asset => asset.name === 'b.md'), false);
  assert.equal((await f.api('/api/library?project=canvas-b')).assets.some(asset => asset.name === 'a.png'), false);
  assert.equal(await f.gateway('get', { assetId: legacyId(f.outside) }), null, 'Unmanaged files never resolve to an original');
});

test('both canvas and ordinary asset deletion preserve referenced originals until release', { timeout: 20000 }, async t => {
  const f = await fixture(t), asset = await f.gateway('get', { assetId: legacyId(f.original) });
  const options = { projectId: 'canvas-a', nodeId: 'node-1', slot: 'image' };
  await f.gateway('addReference', { assetId: asset.id, options });
  await assert.rejects(f.gateway('remove', { assetId: asset.id }), { code: 'ASSET_REFERENCED' });
  await assert.rejects(f.api('/api/assets/delete', { method: 'DELETE', data: { assetId: legacyId(f.original), confirmName: 'original.png' } }), /引用/);
  await assert.rejects(f.api('/api/trash-assets', { method: 'POST', data: { items: [{ projectId: 'legacy', sourcePath: 'original.png' }] } }), /引用/);
  assert.equal((await stat(f.original)).isFile(), true);
  await f.gateway('removeReference', { assetId: asset.id, options });
  const removed = await f.api('/api/assets/delete', { method: 'DELETE', data: { assetId: legacyId(f.original), confirmName: 'original.png' } });
  assert.equal(removed.result.deleted, true);
  await assert.rejects(stat(f.original), { code: 'ENOENT' });
});

test('deleting an image cannot indirectly remove its prompt sidecar when that text is a referenced original', { timeout: 20000 }, async t => {
  const f = await fixture(t), sidecar = path.join(f.legacy, 'original.prompt.md'); await writeFile(sidecar, 'referenced original prompt');
  const text = await f.gateway('get', { assetId: legacyId(sidecar) });
  await f.gateway('addReference', { assetId: text.id, options: { projectId: 'canvas-a', nodeId: 'text-node', slot: 'text' } });
  await assert.rejects(f.api('/api/assets/delete', { method: 'DELETE', data: { assetId: legacyId(f.original), confirmName: 'original.png' } }), /引用/);
  await assert.rejects(f.api('/api/trash-assets', { method: 'POST', data: { items: [{ projectId: 'legacy', sourcePath: 'original.png' }] } }), /引用/);
  const image = await f.gateway('get', { assetId: legacyId(f.original) });
  await assert.rejects(f.gateway('remove', { assetId: image.id }), /引用/);
  assert.equal(await readFile(sidecar, 'utf8'), 'referenced original prompt'); assert.deepEqual(await readFile(f.original), PNG);
  await f.api('/api/assets/rename', { method: 'POST', data: { assetId: image.id, name: 'kept.png' } });
  const movedText = await f.gateway('get', { assetId: text.id });
  assert.equal(movedText.path, path.join(f.legacy, 'kept.prompt.md'));
  assert.equal(await readFile(movedText.path, 'utf8'), 'referenced original prompt');
});

test('ordinary rename preserves canonical identity and reference protection', { timeout: 20000 }, async t => {
  const f = await fixture(t), asset = await f.gateway('get', { assetId: legacyId(f.original) });
  await f.gateway('addReference', { assetId: asset.id, options: { projectId: 'canvas-a', nodeId: 'node-1', slot: 'image' } });
  const result = await f.api('/api/assets/rename', { method: 'POST', data: { assetId: legacyId(f.original), name: 'renamed.png' } });
  assert.equal(result.result.canonicalAssetId, asset.id);
  const renamed = await f.gateway('get', { assetId: asset.id });
  assert.equal(renamed.path, path.join(f.legacy, 'renamed.png'));
  assert.equal((await f.gateway('get', { assetId: legacyId(f.original) })).id, asset.id);
  await assert.rejects(f.gateway('remove', { assetId: asset.id }), { code: 'ASSET_REFERENCED' });
});

test('gateway requires both local API authentication and the owned host header', { timeout: 20000 }, async t => {
  const f = await fixture(t), data = { action: 'list', args: {} };
  await assert.rejects(f.api('/api/canvas-assets', { method: 'POST', data }), error => error.status === 403);
  await assert.rejects(f.api('/api/canvas-assets', { method: 'POST', data, headers: { 'x-aiyou-canvas-gateway': '1', 'x-asset-console-token': 'incorrect' } }), error => error.status === 403);
  const result = await f.gateway('list'); assert.equal(result.length, 1);
});

test('physical move and folder rename keep original aliases, sidecars and protected canvas references', { timeout: 20000 }, async t => {
  const f = await fixture(t), asset = await f.gateway('get', { assetId: legacyId(f.original) });
  await writeFile(path.join(f.legacy, 'original.prompt.md'), 'retained sidecar');
  await f.gateway('addReference', { assetId: asset.id, options: { projectId: 'canvas-a', nodeId: 'node-1', slot: 'image' } });
  const moved = await f.api('/api/move-asset', { method: 'POST', data: { sourceProjectId: 'legacy', sourcePath: 'original.png', targetProjectId: 'legacy', targetDirectory: 'shots', fileName: 'moved.png' } });
  assert.equal((await f.gateway('get', { assetId: asset.id })).path, moved.result.destinationPath);
  await f.api('/api/folders', { method: 'PATCH', data: { projectId: 'legacy', path: 'shots', name: 'renamed' } });
  const after = await f.gateway('get', { assetId: asset.id });
  assert.equal(after.path, path.join(f.legacy, 'renamed', 'moved.png')); assert.equal(after.sha256, asset.sha256);
  assert.equal((await f.gateway('get', { assetId: legacyId(f.original) })).id, asset.id);
  assert.equal(await readFile(path.join(f.legacy, 'renamed', 'moved.prompt.md'), 'utf8'), 'retained sidecar');
  await f.restart(); await assert.rejects(f.gateway('remove', { assetId: asset.id }), { code: 'ASSET_REFERENCED' });
  assert.equal((await f.api('/api/library?project=canvas-a')).assets[0].sourcePath, after.path);
});

test('concurrent ingestion has one canonical result and a reused request cannot change its bytes', { timeout: 20000 }, async t => {
  const f = await fixture(t);
  const results = await Promise.all(Array.from({ length: 6 }, (_, index) => f.gateway('ingestBytes', {
    base64: Buffer.from('shared original').toString('base64'), options: { name: 'same.md', projectId: index % 2 ? 'canvas-a' : 'canvas-b', requestId: 'parallel-' + index, alias: 'original-' + index },
  })));
  assert.equal(new Set(results.map(row => row.id)).size, 1); assert.equal(new Set(results.map(row => row.path)).size, 1);
  const original = await f.gateway('get', { assetId: results[0].id });
  assert.deepEqual(new Set(original.projectIds), new Set(['canvas-a', 'canvas-b']));
  const replay = await f.gateway('ingestBytes', { base64: Buffer.from('shared original').toString('base64'), options: { name: 'same.md', projectId: 'canvas-b', requestId: 'parallel-0', alias: 'original-0' } });
  assert.equal(replay.id, original.id);
  await assert.rejects(f.gateway('ingestBytes', { base64: Buffer.from('different original').toString('base64'), options: { name: 'same.md', projectId: 'canvas-b', requestId: 'parallel-0', alias: 'original-0' } }), { code: 'ASSET_REQUEST_CONFLICT' });
  assert.equal(await readFile(original.path, 'utf8'), 'shared original');
});

test('ordinary trash and restart undo restore the same unreferenced canonical original', { timeout: 20000 }, async t => {
  const f = await fixture(t), original = await f.gateway('get', { assetId: legacyId(f.original) });
  const sidecar = path.join(f.legacy, 'original.prompt.md'); await writeFile(sidecar, 'independent prompt');
  const text = await f.gateway('get', { assetId: legacyId(sidecar) });
  const trashed = await f.api('/api/trash-assets', { method: 'POST', data: { items: [{ projectId: 'legacy', sourcePath: 'original.png' }] } });
  assert.equal(await f.gateway('get', { assetId: original.id }), null);
  await f.restart(); await f.api('/api/restore-trash', { method: 'POST', data: { token: trashed.result.token } });
  const restored = await f.gateway('get', { assetId: original.id });
  assert.equal(restored.id, original.id); assert.equal(restored.sha256, original.sha256); assert.deepEqual(await readFile(restored.path), PNG);
  assert.equal((await f.gateway('get', { assetId: text.id })).id, text.id);
});

test('original validation rejects symlink escapes, thumbnail substitutes and changed bytes', { timeout: 20000 }, async t => {
  const f = await fixture(t), linked = path.join(f.legacy, 'linked.png'); await symlink(f.outside, linked);
  assert.equal(await f.gateway('get', { assetId: legacyId(linked) }), null, 'Symlink escapes never resolve to an original');
  await assert.rejects(f.gateway('ingestBytes', { base64: PNG.toString('base64'), options: { name: 'preview.thumbnail.png' } }), { code: 'THUMBNAIL_NOT_ORIGINAL' });
  await assert.rejects(f.gateway('ingestBytes', { base64: Buffer.from('<html>not image</html>').toString('base64'), options: { name: 'fake.png' } }), /内容与格式/);
  const original = await f.gateway('get', { assetId: legacyId(f.original) }); await writeFile(f.original, Buffer.from('changed'));
  await assert.rejects(f.gateway('get', { assetId: original.id }), /内容已变化|内容与格式/);
});

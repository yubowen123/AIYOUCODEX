import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { canvasAssetRoute, createCanvasAssetStore } from '../vendor/codex-workspace-enhancer/asset-browser/canvas-asset-store.js';
import { ExactDuplicateCleaner } from '../vendor/codex-workspace-enhancer/asset-browser/duplicate-cleaner.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+cRZkAAAAASUVORK5CYII=', 'base64');
const idOf = file => Buffer.from(file).toString('base64url');

test('automatic duplicate cleanup preserves registered originals but can still quarantine unregistered copies', async t => {
  const root = await mkdtemp(path.join(process.env.AIYOUCODEX_TEST_OUTPUT_DIRECTORY || os.tmpdir(), 'canvas-duplicate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'library'); await mkdir(folder);
  const originals = ['original.png', 'registered-copy.png', 'unregistered-copy-99.png'].map(name => path.join(folder, name));
  for (const file of originals) { await writeFile(file, PNG); await utimes(file, new Date(0), new Date(Date.now() - 60000)); }
  let config = { projects: [{ id: 'library', path: folder, folders: [folder] }], assetAssignments: {}, assetMetadata: {} };
  const store = createCanvasAssetStore({ root, loadConfig: async () => config,
    updateConfig: async mutate => { mutate(config); }, listLegacy: async () => [],
    resolveLegacy: async id => {
      const filePath = Buffer.from(id, 'base64url').toString();
      if (!originals.includes(filePath)) throw new Error('素材不属于任何本地项目');
      return { filePath };
    }, renameLegacy: async () => { throw Error('not used'); }, deleteLegacy: async () => { throw Error('not used'); } });
  const original = await store.get(idOf(originals[0])), protectedCopy = await store.get(idOf(originals[1]));
  await store.addReference(protectedCopy.id, { projectId: 'canvas', nodeId: 'node-1', slot: 'image' });
  const cleaner = new ExactDuplicateCleaner({ ledgerPath: path.join(root, 'duplicates.json'),
    guardMutation: (filePath, operation) => store.mutateLegacyFiles({ paths: [filePath], mode: 'quarantine' }, operation) });
  const result = await cleaner.inspectCandidate(originals[0], { id: 'library', path: folder }, { enabled: true, settleSeconds: 2, quarantinePath: path.join(root, 'quarantine') });
  assert.deepEqual(result.quarantined.map(item => item.sourcePath), [originals[2]]);
  assert.equal((await stat(originals[0])).isFile(), true); assert.equal((await stat(originals[1])).isFile(), true);
  assert.deepEqual(await readFile(originals[1]), PNG);
  assert.equal((await store.get(protectedCopy.id)).id, protectedCopy.id);
  assert.equal((await store.get(original.id)).id, original.id);
});

test('canvas asset operations require the host gateway and POST', async () => {
  const handle = canvasAssetRoute({ list: async () => ['fixture'] });
  async function call(method, headers) {
    const req = { method, headers, async *[Symbol.asyncIterator]() { yield Buffer.from('{"action":"list"}'); } };
    const res = { writeHead(status) { this.status = status; }, end(body) { this.data = JSON.parse(body); } };
    assert.equal(await handle(req, res, new URL('http://localhost/api/canvas-assets')), true);
    return res;
  }
  const host = { 'x-aiyou-canvas-gateway': '1' };
  assert.equal((await call('GET', host)).status, 405);
  assert.equal((await call('POST', {})).status, 403);
  assert.deepEqual((await call('POST', host)).data.value, ['fixture']);
});

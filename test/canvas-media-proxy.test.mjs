import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { requestCanvas, CANVAS_BASE } from '../lib/canvas-embed.mjs';
import { requestOpenChatCut } from '../lib/openchatcut-embed.mjs';
import { MAX_MEDIA_CHUNK_BYTES } from '../lib/asset-console-media.mjs';
import { downloadOwnedFile } from '../vendor/aiyou-canvas/aiyou/vendor/aiyouplus-canvas/public/download.js';

const token = 'isolated-canvas-media-token-32-characters';
async function fixture(t, { size = 65 * 1024 * 1024 + 257, type = 'video/mp4', ignoreRange = false } = {}) {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, range: req.headers.range, token: req.headers['x-aiyou-canvas-token'] });
    const match = !ignoreRange && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    const start = match ? Number(match[1]) : 0, end = match ? Math.min(match[2] ? Number(match[2]) : size - 1, size - 1) : size - 1;
    const length = end - start + 1;
    res.writeHead(match ? 206 : 200, { 'content-type': type, 'content-length': length, 'accept-ranges': 'bytes',
      ...(match ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) });
    res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(length, 0x5a));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return { origin: 'http://127.0.0.1:' + server.address().port, seen, size };
}

test('open-ended canvas video ranges stay bounded even for originals larger than 64MiB', async t => {
  const f = await fixture(t);
  const result = await requestCanvas(f.origin, { token, route: CANVAS_BASE + 'file?assetId=fixture-video', headers: { Range: 'bytes=0-' } });
  assert.equal(result.status, 206); assert.equal(result.body.length, MAX_MEDIA_CHUNK_BYTES);
  assert.equal(result.headers['content-range'], `bytes 0-${MAX_MEDIA_CHUNK_BYTES - 1}/${f.size}`);
  assert.equal(f.seen[0].range, `bytes=0-${MAX_MEDIA_CHUNK_BYTES - 1}`); assert.equal(f.seen[0].token, token);
});

test('canvas exported files use bounded arbitrary-offset ranges without treating them as full downloads', async t => {
  const f = await fixture(t, { type: 'application/zip' }), start = 7 * MAX_MEDIA_CHUNK_BYTES;
  const result = await requestCanvas(f.origin, { token, route: CANVAS_BASE + 'file?path=project-export.zip', headers: { range: `bytes=${start}-` } });
  assert.equal(result.status, 206); assert.equal(result.body.length, MAX_MEDIA_CHUNK_BYTES);
  assert.equal(result.headers['content-range'], `bytes ${start}-${start + MAX_MEDIA_CHUNK_BYTES - 1}/${f.size}`);
});

test('unranged image previews preserve the complete original rather than its first media chunk', async t => {
  const size = MAX_MEDIA_CHUNK_BYTES + 127, f = await fixture(t, { size, type: 'image/png' });
  const result = await requestCanvas(f.origin, { token, route: CANVAS_BASE + 'file?assetId=fixture-image' });
  assert.equal(result.status, 200); assert.equal(result.body.length, size); assert.equal(result.body.at(-1), 0x5a);
  assert.equal(f.seen.find(row => row.method === 'GET').range, undefined);
});

test('unranged audio previews inspect MIME before requesting a bounded initial range', async t => {
  const f = await fixture(t, { type: 'audio/wav' });
  const result = await requestCanvas(f.origin, { token, route: CANVAS_BASE + 'file?assetId=fixture-audio' });
  assert.equal(result.status, 206); assert.equal(result.body.length, MAX_MEDIA_CHUNK_BYTES);
  assert.deepEqual(f.seen.map(row => row.method), ['HEAD', 'GET']);
  assert.equal(f.seen[1].range, `bytes=0-${MAX_MEDIA_CHUNK_BYTES - 1}`);
});

test('a canvas server that ignores an explicit chunk range cannot force an oversized buffered response', async t => {
  const f = await fixture(t, { size: MAX_MEDIA_CHUNK_BYTES + 1, type: 'application/zip', ignoreRange: true });
  await assert.rejects(requestCanvas(f.origin, { token, route: CANVAS_BASE + 'file?path=export.zip', headers: { range: 'bytes=0-' } }), /limit|上限/u);
});

test('HEAD retains full byte size and old nonmedia OpenChatCut requests retain their original behavior', async t => {
  const f = await fixture(t, { size: MAX_MEDIA_CHUNK_BYTES + 23, type: 'image/png' });
  const head = await requestCanvas(f.origin, { token, route: CANVAS_BASE + 'file?assetId=fixture-image', method: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(head.body.length, 0); assert.equal(Number(head.headers['content-length']), f.size);
  const old = await requestOpenChatCut(f.origin, { route: '/ordinary-file', headers: {} });
  assert.equal(old.status, 200); assert.equal(old.body.length, f.size); assert.equal(f.seen.at(-1).range, undefined);
});

test('the browser export helper and production canvas proxy recover a complete export above 64MiB', async t => {
  const f = await fixture(t, { type: 'application/zip' });
  const result = await downloadOwnedFile(f.origin + CANVAS_BASE + 'file?path=owned-export.zip', {
    origin: f.origin, expectedBytes: f.size,
    fetchImpl: async (value, options = {}) => {
      const url = new URL(value), response = await requestCanvas(f.origin, { token, route: url.pathname + url.search, method: options.method || 'GET', headers: options.headers || {}, signal: options.signal });
      return new Response(options.method === 'HEAD' ? null : response.body, { status: response.status, headers: response.headers });
    },
  });
  assert.equal(result.bytes, f.size); assert.equal(result.blob.size, f.size);
  const actual = createHash('sha256').update(Buffer.from(await result.blob.arrayBuffer())).digest('hex');
  assert.equal(actual, createHash('sha256').update(Buffer.alloc(f.size, 0x5a)).digest('hex'));
  assert.equal(f.seen.filter(row => row.method === 'GET').length, 33);
});

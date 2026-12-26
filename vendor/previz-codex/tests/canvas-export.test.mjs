import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { rememberCanvasHost, sendToCanvas } from '../src/app/canvas-export.ts';
import { StageEngine } from '../src/engine/StageEngine.ts';

function host(origin, postMessage) {
  globalThis.window = { parent: { postMessage }, location: { search: '?sessionId=thread-one', ancestorOrigins: [origin] } };
}
afterEach(() => { delete globalThis.window; delete globalThis.document; });

for (const [type, extension, origin] of [
  ['image/png', 'png', 'app://-'],
  ['video/mp4', 'mp4', 'https://chatgpt.com'],
  ['video/webm', 'webm', 'http://127.0.0.1:5555'],
]) {
  test(`${type} goes to the direct parent, with a private acknowledgement`, async () => {
    const blob = new Blob(['asset'], { type });
    host(origin, (payload, targetOrigin, [reply]) => {
      assert.equal(targetOrigin, origin);
      const { requestId } = payload;
      assert.match(requestId, /^[0-9a-f-]{36}$/);
      assert.deepEqual(payload, { type: 'aiyou.previz.canvas', threadId: 'thread-one', requestId,
        name: `海港.${extension}`, projectName: '海港', blob });
      reply.postMessage({ ok: true, requestId, projectName: '镜头板' });
      reply.close();
    });
    assert.equal(await sendToCanvas(blob, '海港', '海港'), '镜头板');
  });
}

const send = () => sendToCanvas(new Blob(['asset'], { type: 'image/png' }), '海港', '海港');

test('rejects missing, ambiguous, or mismatched parents and sessions before sharing pixels', () => {
  for (const origin of ['', undefined, '*', 'null', 'http://example.com']) {
    host(origin, assert.fail);
    assert.throws(send, /重新打开/);
  }
  host('app://-', assert.fail);
  window.location.search += '&hostOrigin=https://example.com';
  assert.throws(send, /重新打开/);
  window.location.search = '';
  assert.throws(send, /重新打开/);
  host('app://-', assert.fail);
  window.parent = window;
  assert.throws(send, /重新打开/);
});

test('rejects empty media, unsupported files and oversized videos before posting', () => {
  host('app://-', assert.fail);
  for (const blob of [new Blob([], { type: 'image/png' }), new Blob(['html'], { type: 'text/html' }),
    { type: 'video/webm', size: 128 * 1024 * 1024 + 1 }]) {
    assert.throws(() => sendToCanvas(blob, '海港', '海港'), /没有可导出|超过/);
  }
});

test('rejects save failures and stale receipts', async () => {
  for (const data of [{ error: '磁盘空间不足' }, { ok: true, requestId: 'stale' }, null]) {
    host('app://-', (_, __, [reply]) => { reply.postMessage(data); reply.close(); });
    await assert.rejects(send(), /磁盘空间不足|画布未确认/);
  }
});

test('no response times out instead of reporting success', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  host('app://-', (_, __, [reply]) => reply.close());
  const result = assert.rejects(send(), /长时间未确认/);
  t.mock.timers.tick(120_001);
  await result;
});

test('framed PNG crops the shot in device pixels, and restores the editor overlay', async () => {
  const calls = [];
  const stage = Object.assign(Object.create(StageEngine.prototype), {
    canvas: { width: 2000, height: 1600 }, width: 1000, height: 800, aspect: '16:9',
    mainShot: () => true, renderer: { getPixelRatio: () => 2 }, drawMain: (helpers = true) => calls.push(helpers),
  });
  globalThis.document = { createElement: () => ({
    getContext: () => ({ drawImage: (_, ...bounds) => calls.push(bounds) }),
    toBlob: (done, type) => done(new Blob(['frame'], { type })),
  }) };
  const result = await stage.capturePng();
  assert.equal(result.type, 'image/png');
  assert.deepEqual(calls, [false, [200, 350, 1600, 900, 0, 0, 1600, 900], true]);
  stage.mainShot = () => null;
  assert.deepEqual(stage.imageBounds(), { x: 0, y: 0, width: 2000, height: 1600 });
  stage.filming = true;
  await assert.rejects(stage.capturePng(), /视频导出/);
});


test('a scoped handshake from the real parent also works in a referrer-redacted frame', async () => {
  host('null', (_, targetOrigin, [reply]) => {
    assert.equal(targetOrigin, 'app://-');
    reply.postMessage({ ok: true });
    reply.close();
  });
  rememberCanvasHost({ source: {}, origin: 'https://wrong-host.invalid' });
  assert.throws(send, /重新打开/);
  rememberCanvasHost({ source: window.parent, origin: 'app://-' });
  assert.equal(await send(), '');
});

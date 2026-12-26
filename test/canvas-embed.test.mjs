import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { canvasEmbedRoute, transformCanvasBody, requestCanvas, existingCanvasEmbed, canvasOwnsFrame } from '../lib/canvas-embed.mjs';
import { AssetConsoleBridge } from '../lib/asset-console-bridge.mjs';
import { assetConsoleEmbedUrl } from '../lib/asset-console-embed.mjs';

const token = 'a7'.repeat(24), base = assetConsoleEmbedUrl(token);
test('canvas proxy only serves its own routes and restores its exact owned workspace', () => {
  const url = base + 'aiyoucodex-dsh/canvas/workspace/?sessionId=current-chat';
  assert.equal(canvasEmbedRoute(url, { token }), '/aiyoucodex-dsh/canvas/workspace/?sessionId=current-chat');
  assert.equal(canvasEmbedRoute('https://web-sandbox.oaiusercontent.com/aiyoucodex-dsh/canvas/events?panelId=x', { token, editorSession: true }), '/aiyoucodex-dsh/canvas/events?panelId=x');
  assert.equal(canvasEmbedRoute(base + 'api/arena/models', { token }), null);
  assert.equal(canvasEmbedRoute('https://external.test/aiyoucodex-dsh/canvas/rpc', { token, editorSession: true }), null);
  assert.equal(canvasEmbedRoute('https://web-sandbox.oaiusercontent.com/aiyoucodex-dsh/canvas/rpc', { token }), null);
  assert.equal(existingCanvasEmbed(url).token, token);
  assert.equal(existingCanvasEmbed(base + 'aiyoucodex-dsh/canvas/model-settings/?sessionId=current-chat').token, token);
  assert.equal(existingCanvasEmbed(base + '?sessionId=chat'), null);
});
test('relative nested canvas documents retain the scoped proxy base', () => {
  const result = transformCanvasBody('/aiyoucodex-dsh/canvas/ui/?projectId=x', Buffer.from('<!doctype html><html><head><meta charset="utf-8"></head><body><script src="./embedded.js"></script></body></html>'), 'text/html', token).toString();
  const href = result.match(/<base href="([^"]+)"/)[1];
  assert.equal(new URL('./embedded.js', 'https://web-sandbox.oaiusercontent.com' + href).href, base + 'aiyoucodex-dsh/canvas/ui/embedded.js');
  const bytes = Buffer.from('binary');
  assert.equal(transformCanvasBody('/aiyoucodex-dsh/canvas/ui/a.wasm', bytes, 'application/wasm', token), bytes);
});
test('a nested frame must descend from the actual owned canvas frame', () => {
  const tree = { frame: { id: 'host' }, childFrames: [{ frame: { id: 'canvas' }, childFrames: [{ frame: { id: 'graph' } }] }, { frame: { id: 'unrelated' } }] };
  assert.equal(canvasOwnsFrame('canvas', 'graph', tree), true);
  assert.equal(canvasOwnsFrame('canvas', 'unrelated', tree), false);
  assert.equal(canvasOwnsFrame('canvas', 'host', tree), false);
  assert.equal(canvasOwnsFrame(null, 'graph', tree), false);
});
test('canvas transport injects its private controller token without forwarding host credentials', async t => {
  const server = createServer((req, res) => {
    assert.equal(req.headers['x-aiyou-canvas-token'], 'private-canvas-transport-fixture');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.url, '/aiyoucodex-dsh/canvas/status');
    res.setHeader('content-type', 'application/json'); res.end('{"ok":true}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await requestCanvas(`http://127.0.0.1:${server.address().port}`, { token: 'private-canvas-transport-fixture', route: '/aiyoucodex-dsh/canvas/status', headers: { Authorization: 'never-forward-host-secret', Cookie: 'private-cookie' } });
  assert.equal(response.status, 200); assert.deepEqual(JSON.parse(response.body), { ok: true });
  await assert.rejects(requestCanvas('https://external.test', { token, route: '/aiyoucodex-dsh/canvas/status' }));
});

test('workspace, settings and previz proxies keep separate owners across conversation changes', async () => {
  const bridge = new AssetConsoleBridge();
  bridge.client = { on: () => () => {}, evaluate: async () => null, send: async () => ({}) };
  const open = (view, session) => bridge.embedCanvas(
    'http://127.0.0.1:5199/aiyoucodex-dsh/canvas/' + view + '/?sessionId=' + session, { token });
  const first = await open('workspace', 'one');
  const settings = await open('model-settings', 'one');
  const second = await open('workspace', 'two');
  assert.equal(new Set([first, settings, second].map(url => existingCanvasEmbed(url).token)).size, 3);
  const oldOwner = 'a'.repeat(36), newOwner = 'b'.repeat(36);
  const requestScoped = async () => assert.fail('no editor request expected');
  await bridge.embedPreviz({ threadId: 'one', ownerId: oldOwner, requestScoped });
  await bridge.embedPreviz({ threadId: 'two', ownerId: newOwner, requestScoped });
  await bridge.closePreviz(oldOwner);
  assert.equal(bridge.previzProxy.ownerId, newOwner);
  await bridge.closePreviz(newOwner);
  assert.equal(bridge.previzProxy, null);
  assert.equal(await open('workspace', 'one'), first);
  for (const proxy of [...bridge.proxies]) await bridge.disposeProxy(proxy);
  assert.equal(bridge.canvasProxies.size, 0);
});

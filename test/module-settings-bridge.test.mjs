import assert from 'node:assert/strict';
import test from 'node:test';
import { AssetConsoleBridge } from '../lib/asset-console-bridge.mjs';
import { assetConsoleEmbedUrl, assetConsoleRoute, existingModelServicesEmbed } from '../lib/asset-console-embed.mjs';

test('only the settings iframe can access global configuration and only via its own route', () => {
  const token = '01'.repeat(24), base = assetConsoleEmbedUrl(token);
  const settings = { token, kind: 'model-services', assetSession: true };
  for (const route of ['model-services', 'model-services/ui/', 'model-services/ui/app.js', 'model-services/ui/style.css']) {
    assert.equal(assetConsoleRoute(base + route, settings), '/' + route);
    assert.equal(assetConsoleRoute(base + route, { token }), null);
  }
  assert.equal(assetConsoleRoute(base + 'model-services/api', { ...settings, method: 'POST' }), '/model-services/api');
  for (const route of ['model-services/api', 'model-services/ui/other.html', 'api/projects', 'model-arena/', 'media']) {
    assert.equal(assetConsoleRoute(base + route, settings), null);
  }
  assert.equal(assetConsoleRoute(new URL('/api/library', base), settings), null);
  assert.equal(assetConsoleRoute(base + 'model-services/ui/', { ...settings, token: 'a'.repeat(48) }), null);
  assert.equal(existingModelServicesEmbed(base + 'model-arena/'), null);
  assert.equal(existingModelServicesEmbed(base.replace('web-sandbox.oaiusercontent.com', 'example.invalid') + 'model-services/ui/'), null);
});

test('settings open and reconnect without navigating drafts or replacing asset transports', async t => {
  const bridge = new AssetConsoleBridge();
  t.after(() => bridge.dispose());
  const calls = [], responses = [];
  let url;
  bridge.client = {
    on() { return () => {}; },
    async send(method, params) { calls.push({ method, params }); },
    async evaluate(expression) { assert.match(expression, /iframe\[data-aiyou-model-services\]/); return url; },
  };
  bridge.waitForService = async () => {};
  bridge.publish = async (value, method) => responses.push({ value, method });
  const asset = await bridge.setupProxy(bridge.generation);
  await bridge.handleBinding(JSON.stringify({ action: 'settings', kind: 'unrelated', requestId: 'invalid' }));
  assert.equal(responses.pop().value.ok, false);
  assert.equal(bridge.proxies.size, 1);
  await bridge.handleBinding(JSON.stringify({ action: 'settings', kind: 'model-services', requestId: 'settings-1', threadId: 'unused' }));
  const { value, method } = responses.pop();
  assert.equal(method, 'resolveModuleSettings');
  assert.equal(value.ok, true);
  assert.equal(value.requestId, 'settings-1');
  url = value.data.url;
  assert.equal(new URL(url).searchParams.has('threadId'), false);
  const token = existingModelServicesEmbed(url).token;
  assert.notEqual(asset.token, token);
  assert.equal(bridge.modelServicesProxy.token, token);
  assert.equal(bridge.proxy, asset);
  await bridge.disposeProxy(bridge.modelServicesProxy);
  await bridge.restoreModelServicesTransport();
  assert.equal(bridge.modelServicesProxy.token, token);
  assert.equal(bridge.proxies.size, 2);
  assert.equal(calls.some(c => c.method === 'Fetch.enable' && c.params.patterns.length === 2), true);
  await bridge.handleBinding(JSON.stringify({ action: 'close' }));
  assert.equal(bridge.modelServicesProxy.token, token);
  assert.equal(bridge.proxies.size, 1);
});

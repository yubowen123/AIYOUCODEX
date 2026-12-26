import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvasStdioServer, CANVAS_TOOLS } from '../plugins/aiyou-canvas/server/index.mjs';

test('canvas MCP keeps dispatcher, graph action, project revision and request identity distinct', async () => {
  const sent = [], requests = [];
  const server = createCanvasStdioServer({ request: async payload => { requests.push(payload); return { status: 'completed', revision: 5, saveReceipt: { sha256: 'fixture' } }; }, output: value => sent.push(value) });
  await server.receive({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(sent.at(-1).result.tools.length, 7);
  await server.receive({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'canvas_apply', arguments: { threadId: 'current-chat', projectId: 'selected-project', action: 'create_node', requestId: 'new-node-once', expectedRevision: 4, payload: { type: 'text-node', text: 'Hello' } } } });
  assert.deepEqual(requests[0], { action: 'apply', threadId: 'current-chat', projectId: 'selected-project', command: { action: 'create_node', requestId: 'new-node-once', expectedRevision: 4, payload: { type: 'text-node', text: 'Hello' } } });
  assert.equal(sent.at(-1).result.structuredContent.revision, 5);
  assert.ok(CANVAS_TOOLS.find(t => t.name === 'canvas_snapshot').annotations.readOnlyHint);
});
test('canvas MCP refuses injected identity fields and never retries an uncertain write', async () => {
  const sent = []; let calls = 0;
  const server = createCanvasStdioServer({ request: async () => { calls++; throw Object.assign(new Error('Unknown save outcome'), { code: 'REQUEST_UNCERTAIN' }); }, output: value => sent.push(value) });
  await server.receive({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'canvas_snapshot', arguments: { threadId: 'current', sessionId: 'another-chat' } } });
  assert.equal(calls, 0); assert.equal(sent.at(-1).result.isError, true);
  await server.receive({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'canvas_apply', arguments: { threadId: 'current', action: 'create_node', requestId: 'once', expectedRevision: 3 } } });
  assert.equal(calls, 1); assert.equal(sent.at(-1).result.structuredContent.code, 'REQUEST_UNCERTAIN');
});

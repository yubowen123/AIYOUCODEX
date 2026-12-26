import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { requestController } from './controller-client.mjs';

const text = { type: 'string' }, object = { type: 'object', additionalProperties: true };
const thread = { type: 'string', description: 'Current Codex conversation threadId; never substitute another conversation.' };
const definition = (name, description, properties, required = [], readOnly = false) => ({ name, description,
  inputSchema: { type: 'object', properties: { threadId: thread, ...properties }, required: ['threadId', ...required], additionalProperties: false },
  annotations: { readOnlyHint: readOnly, destructiveHint: false } });
export const CANVAS_TOOLS = [
  definition('canvas_projects', 'List local canvas projects, or explicitly create/rename a project. This never copies a DSH project or changes the selected canvas implicitly.', { operation: { enum: ['list', 'create', 'rename'] }, projectId: text, title: text }),
  definition('canvas_open', 'Open the project list, or select a real project and open it beside this Codex conversation. Multiple conversations may share a project; existing write ownership and unsaved work are protected.', { projectId: text, documentId: text }),
  definition('canvas_capabilities', 'Read the actual node/action/tool capabilities and their availability before operating.', {}, [], true),
  definition('canvas_snapshot', 'Read the actual graph, selected project and revision. Read before applying changes; a closed view is not a saved-result claim.', {}, [], true),
  definition('canvas_apply', 'Apply one canvas action using the current project revision and a unique requestId. Returns actual saved receipt. Never automatically repeat a failed/uncertain mutation. Generation requires current user authorization and supplier/video-count rules.', { projectId: text, action: text, payload: object, requestId: text, expectedRevision: { type: 'integer', minimum: 0 } }, ['action', 'requestId', 'expectedRevision']),
  definition('canvas_assets', 'Read originals available from the existing AIYOUcodex asset library, without modifying shared files.', { kind: text, query: text }, [], true),
  definition('canvas_models', 'Read configured canvas model metadata. Credentials are never returned; listing does not call a paid model.', {}, [], true),
];
const actions = new Map(CANVAS_TOOLS.map(tool => [tool.name, tool.name.slice('canvas_'.length)]));
export function createCanvasStdioServer({ request = requestController, output = value => process.stdout.write(JSON.stringify(value) + '\n') } = {}) {
  async function receive(message) {
    if (!message || message.jsonrpc !== '2.0' || message.id === undefined) return;
    try {
      let result;
      if (message.method === 'initialize') result = { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'aiyoucodex-canvas', version: '1.0.1' },
        instructions: 'Read the canvas-workspace Skill. Use the actual current threadId. List/select a project, read snapshot/revision, then apply exact requested changes. Respect conflicts, real save receipts and generation authorization. Do not create a replacement graph or repeat uncertain writes.' };
      else if (message.method === 'ping') result = {};
      else if (message.method === 'tools/list') result = { tools: CANVAS_TOOLS };
      else if (message.method === 'tools/call') {
        const name = message.params?.name, args = message.params?.arguments || {}, action = actions.get(name);
        if (!action) throw new Error('Unknown canvas tool');
        const schema = CANVAS_TOOLS.find(tool => tool.name === name).inputSchema;
        if (Object.keys(args).some(key => !Object.hasOwn(schema.properties, key)) || schema.required.some(key => args[key] === undefined)) throw new Error('画布工具参数缺失或包含未声明字段');
        if (typeof args.threadId !== 'string' || !/^[a-zA-Z0-9_.-]{1,200}$/u.test(args.threadId)) throw new Error('请使用当前对话的真实 threadId');
        const value = await request(action === 'apply'
          ? { threadId: args.threadId, action, ...(args.projectId ? { projectId: args.projectId } : {}),
            command: { action: args.action, requestId: args.requestId, expectedRevision: args.expectedRevision, payload: args.payload || {} } }
          : { ...args, action });
        result = { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value && typeof value === 'object' && !Array.isArray(value) ? value : { result: value } };
      } else { output({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } }); return; }
      output({ jsonrpc: '2.0', id: message.id, result });
    } catch (error) {
      if (message.method === 'tools/call') output({ jsonrpc: '2.0', id: message.id, result: { isError: true, content: [{ type: 'text', text: error.message }], structuredContent: { code: error.code || 'CANVAS_ERROR', message: error.message } } });
      else output({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: error.message } });
    }
  }
  return { receive };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createCanvasStdioServer(), lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', line => { if (Buffer.byteLength(line) <= 2 * 1024 * 1024) { try { void server.receive(JSON.parse(line)); } catch {} } });
}

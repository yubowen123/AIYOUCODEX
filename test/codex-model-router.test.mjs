import assert from 'node:assert/strict';
import test from 'node:test';
import { createModelRouter } from '../lib/codex-model-router.mjs';

const deepseek = {
  id: 'deepseek-flash', model: 'deepseek-flash', displayName: 'DeepSeek V4.1 Flash',
  availableAccessPrograms: {cyber: [], daybreakAvailability:'unavailable_for_model'},
  supportedReasoningEfforts: [{reasoningEffort: 'low'}, {reasoningEffort: 'high'}, {reasoningEffort: 'max'}],
};

function fixture({ busy = false, status = 'idle', unloadError = false, onUnsubscribe,
  resolveContextWindow = async model => ({'gpt-6.1-sol': 500000, 'gpt-5.5': 272000}[model] ?? null)} = {}) {
  const calls = [], loaded = new Map(), stored = new Map();
  const call = async (method, params) => {
    calls.push({method, params: structuredClone(params)});
    if (method === 'model/list') return {data: [{id: 'gpt-6.1-sol', model: 'gpt-6.1-sol'}], nextCursor: null};
    if (method === 'thread/start') {
      const thread = {id: 'thread-one', modelProvider: params.modelProvider || 'openai', status: {type: 'idle'}};
      loaded.set(thread.id, thread); stored.set(thread.id, {...thread});
      return {thread, model: params.model, modelProvider: thread.modelProvider};
    }
    if (method === 'thread/read') return {thread: {...stored.get(params.threadId), status: {type: busy ? 'active' : status}}};
    if (method === 'thread/unsubscribe') {
      if (unloadError) throw new Error('unload failed');
      onUnsubscribe?.(params.threadId);
      loaded.delete(params.threadId); return {status: 'unsubscribed'};
    }
    if (method === 'thread/loaded/list') return {data: [...loaded.keys()]};
    if (method === 'thread/resume') {
      if (loaded.has(params.threadId)) return {thread: loaded.get(params.threadId), modelProvider: loaded.get(params.threadId).modelProvider};
      const thread = {...stored.get(params.threadId), modelProvider: params.modelProvider || 'openai'};
      stored.set(thread.id, thread); loaded.set(thread.id, thread);
      return {thread, model: params.model, modelProvider: thread.modelProvider};
    }
    if (method === 'turn/start') return {turn: {id: 'turn-one'}, provider: loaded.get(params.threadId)?.modelProvider};
    if (method === 'account/read') return {account: {type: 'chatgpt'}};
    return {ok: true};
  };
  const router = createModelRouter({call, extraModel: deepseek, catalogPath: '/private/models/deepseek-flash.json', resolveContextWindow, sleep: async () => {}});
  return {router, calls, loaded};
}

test('native model menu preserves GPT and appends one DeepSeek entry only on the last page', async () => {
  const {router} = fixture();
  const menu = await router.request('model/list', {});
  assert.deepEqual(menu.data.map(x => x.model), ['gpt-6.1-sol', 'deepseek-flash']);
  assert.equal(menu.data[1].displayName, 'DeepSeek V4.1 Flash');
});

test('ordinary GPT requests and account login requests pass through unchanged', async () => {
  const {router, calls} = fixture();
  const params = {model: 'gpt-6.1-sol', cwd: '/workspace', developerInstructions: 'keep context', config: {foo: 1}};
  await router.request('thread/start', params);
  assert.deepEqual(calls[0], {method: 'thread/start', params});
  assert.deepEqual(await router.request('account/read', {refreshToken: false}), {account: {type: 'chatgpt'}});
});

test('the first turn of a new cached thread does not require a rollout to already exist', async () => {
  const calls = [];
  const call = async (method, params) => {
    calls.push(method);
    if (method === 'thread/start') return {thread: {id: 'new', modelProvider: 'openai'}, modelProvider: 'openai', model: 'gpt-6.1-sol'};
    if (method === 'thread/read') throw new Error('No rollout exists yet');
    return {turn: {id: 'first'}};
  };
  const router = createModelRouter({call, extraModel: deepseek, catalogPath: '/catalog'});
  await router.request('thread/start', {model: 'gpt-6.1-sol'});
  assert.deepEqual(await router.request('turn/start', {threadId: 'new', model: 'gpt-6.1-sol', input: []}), {turn: {id: 'first'}});
  assert.deepEqual(calls, ['thread/start', 'turn/start']);
});

test('a new DeepSeek conversation selects the DeepSeek provider without changing global config', async () => {
  const {router, calls} = fixture();
  await router.request('thread/start', {model: 'deepseek-flash', cwd: '/workspace', config: {keep: 'yes'}});
  assert.equal(calls[0].params.modelProvider, 'deepseek');
  assert.deepEqual(calls[0].params.config, {
    keep: 'yes', model_catalog_json: '/private/models/deepseek-flash.json',
    web_search: 'disabled', model_reasoning_summary: 'none',
  });
});

test('GPT → DeepSeek → GPT unloads before reloading the same thread and preserves user settings', async () => {
  const {router, calls} = fixture();
  await router.request('thread/start', {model: 'gpt-6.1-sol', cwd: '/workspace', developerInstructions: 'keep context', config: {keep: true}});
  const result = await router.request('turn/start', {threadId: 'thread-one', model: 'deepseek-flash', input: [{type: 'text', text: 'synthetic'}], effort: 'xhigh', serviceTier: 'priority'});
  assert.equal(result.provider, 'deepseek');
  const firstResume = calls.find(x => x.method === 'thread/resume');
  assert.equal(firstResume.params.threadId, 'thread-one');
  assert.equal(firstResume.params.developerInstructions, 'keep context');
  assert.equal(firstResume.params.cwd, '/workspace');
  assert.equal(firstResume.params.config.keep, true);
  const dsTurn = calls.filter(x => x.method === 'turn/start').at(-1).params;
  assert.equal(dsTurn.effort, 'max');
  assert.equal(dsTurn.summary, 'none');
  assert.equal(dsTurn.serviceTier, null);
  const back = await router.request('turn/start', {threadId: 'thread-one', model: 'gpt-6.1-sol', input: []});
  assert.equal(back.provider, 'openai');
  const lastResume = calls.filter(x => x.method === 'thread/resume').at(-1).params;
  assert.deepEqual(lastResume.config, {keep: true, model_context_window: 500000});
  assert.ok(calls.findIndex(x => x.method === 'thread/unsubscribe') < calls.findIndex(x => x.method === 'thread/resume'));
});

test('returning from DeepSeek binds compaction to the actual GPT window and refreshes it for smaller GPT models', async () => {
  const {router, calls} = fixture();
  await router.request('thread/start', {model: 'deepseek-flash', config: {keep: true}});
  await router.request('turn/start', {threadId: 'thread-one', model: 'gpt-6.1-sol', input: []});
  let reload = calls.filter(x => x.method === 'thread/resume').at(-1).params;
  assert.equal(reload.config.model_context_window, 500000);
  await router.request('thread/settings/update', {threadId: 'thread-one', model: 'gpt-5.5'});
  reload = calls.filter(x => x.method === 'thread/resume').at(-1).params;
  assert.equal(reload.model, 'gpt-5.5');
  assert.equal(reload.config.model_context_window, 272000, 'A previous GPT override must not exceed a smaller model window');
  assert.equal(calls.filter(x => x.method === 'thread/unsubscribe').length, 2);
  await router.request('thread/settings/update', {threadId: 'thread-one', model: 'deepseek-flash'});
  reload = calls.filter(x => x.method === 'thread/resume').at(-1).params;
  assert.equal(reload.config.model_context_window, undefined, 'The router window must not leak into the DeepSeek baseline');
  assert.equal(reload.config.keep, true);
});

test('missing target window metadata rejects a return to GPT before releasing the original thread', async () => {
  const {router, calls} = fixture({resolveContextWindow: async () => null});
  await router.request('thread/start', {model: 'deepseek-flash'});
  await assert.rejects(router.request('turn/start', {threadId: 'thread-one', model: 'gpt-6.1-sol', input: []}), /上下文/);
  assert.equal(calls.some(x => x.method === 'thread/unsubscribe' || x.method === 'turn/start'), false);
});

test('a busy thread is never unloaded, interrupted or sent to a different provider', async () => {
  const {router, calls} = fixture({busy: true});
  await router.request('thread/start', {model: 'gpt-6.1-sol'});
  await assert.rejects(router.request('turn/start', {threadId: 'thread-one', model: 'deepseek-flash', input: []}), /生成|busy/);
  assert.ok(!calls.some(x => x.method === 'thread/unsubscribe' || x.method === 'turn/start'));
});

test('a finished provider error can recover by switching models while an active error cannot be unloaded', async () => {
  const {router, calls} = fixture({status: 'systemError'});
  await router.request('thread/start', {model: 'gpt-6.1-sol'});
  router.notification({method: 'turn/started', params: {threadId: 'thread-one'}});
  await assert.rejects(router.request('thread/settings/update', {threadId: 'thread-one', model: 'deepseek-flash'}), /生成/);
  assert.equal(calls.some(x => x.method === 'thread/unsubscribe'), false);
  router.notification({method: 'turn/completed', params: {threadId: 'thread-one', turn: {status: 'failed'}}});
  await router.request('thread/settings/update', {threadId: 'thread-one', model: 'deepseek-flash'});
  assert.equal(calls.filter(x => x.method === 'thread/resume').at(-1).params.modelProvider, 'deepseek');
});

test('failed unload fails closed and never submits the turn through the old provider', async () => {
  const {router, calls} = fixture({unloadError: true});
  await router.request('thread/start', {model: 'gpt-6.1-sol'});
  await assert.rejects(router.request('turn/start', {threadId: 'thread-one', model: 'deepseek-flash', input: []}), /unload failed/);
  assert.ok(!calls.some(x => x.method === 'turn/start'));
});

test('without a configured DeepSeek provider the original model menu is returned', async () => {
  let seen;
  const router = createModelRouter({call: async (method, params) => {seen = {method, params}; return {data: [{model: 'gpt-6.1-sol'}]};}});
  const menu = await router.request('model/list', {cursor: 'second'});
  assert.deepEqual(menu.data, [{model: 'gpt-6.1-sol'}]);
  assert.deepEqual(seen, {method: 'model/list', params: {cursor: 'second'}});
});

test('native provider-filtered history still includes conversations switched to DeepSeek', async () => {
  let captured;
  const router = createModelRouter({extraModel: deepseek, catalogPath: '/catalog', call: async (method, params) => {captured = params; return {data: []};}});
  await router.request('thread/list', {modelProviders: ['openai'], limit: 100});
  assert.deepEqual(captured, {modelProviders: ['openai', 'deepseek'], limit: 100});
});

test('desktop collaborationMode model takes precedence and its effort is normalized for DeepSeek', async () => {
  const {router, calls} = fixture();
  await router.request('thread/start', {model: 'gpt-6.1-sol'});
  const result = await router.request('turn/start', {threadId: 'thread-one', model: null, input: [],
    collaborationMode: {mode: 'default', settings: {model: 'deepseek-flash', reasoning_effort: 'ultra', developer_instructions: 'preserve mode'}}});
  assert.equal(result.provider, 'deepseek');
  const turn = calls.filter(x => x.method === 'turn/start').at(-1).params;
  assert.equal(turn.collaborationMode.settings.model, 'deepseek-flash');
  assert.equal(turn.collaborationMode.settings.reasoning_effort, 'max');
  assert.equal(turn.collaborationMode.settings.developer_instructions, 'preserve mode');
});

test('latest sticky workspace and named permissions survive a provider reload', async () => {
  const {router, calls} = fixture();
  await router.request('thread/start', {model: 'gpt-6.1-sol', cwd: '/first', runtimeWorkspaceRoots: ['/first'], permissions: ':workspace'});
  await router.request('turn/start', {threadId: 'thread-one', model: 'gpt-6.1-sol', cwd: '/latest', runtimeWorkspaceRoots: ['/latest'], permissions: ':read-only', input: []});
  await router.request('turn/start', {threadId: 'thread-one', model: 'deepseek-flash', input: []});
  const reload = calls.find(x => x.method === 'thread/resume').params;
  assert.equal(reload.cwd, '/latest');
  assert.deepEqual(reload.runtimeWorkspaceRoots, ['/latest']);
  assert.equal(reload.permissions, ':read-only');
  assert.equal(reload.sandbox, undefined);
});

test('an exact sandbox override is restored for the first model turn after reloading', async () => {
  const {router, calls} = fixture();
  const policy = {type: 'workspaceWrite', writableRoots: ['/latest'], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true};
  await router.request('thread/start', {model: 'gpt-6.1-sol', permissions: ':full-access'});
  await router.request('turn/start', {threadId: 'thread-one', model: 'gpt-6.1-sol', sandboxPolicy: policy, input: []});
  await router.request('turn/start', {threadId: 'thread-one', model: 'deepseek-flash', input: []});
  const reload = calls.find(x => x.method === 'thread/resume').params;
  assert.equal(reload.permissions, undefined);
  assert.equal(reload.sandbox, 'read-only');
  const turn = calls.filter(x => x.method === 'turn/start').at(-1).params;
  assert.deepEqual(turn.sandboxPolicy, policy);
  assert.equal(turn.permissions, undefined);
});

test('a provider switch does not expose internal thread/closed notifications to the native view', async () => {
  let duringReload, router;
  const setup = fixture({onUnsubscribe(threadId) {
    duringReload = router.notification({method: 'thread/closed', params: {threadId}});
    assert.equal(router.notification({method: 'thread/closed', params: {threadId: 'unrelated'}}), true);
  }});
  router = setup.router;
  await router.request('thread/start', {model: 'gpt-6.1-sol'});
  assert.equal(router.notification({method: 'thread/closed', params: {threadId: 'thread-one'}}), true);
  await router.request('turn/start', {threadId: 'thread-one', model: 'deepseek-flash', input: []});
  assert.equal(duringReload, false);
  assert.equal(router.notification({method: 'thread/closed', params: {threadId: 'thread-one'}}), true);
});

for (const historyMode of ['legacy', 'paginated']) test(`an empty ${historyMode} thread is materialized without adding a message before the model menu changes provider`, async () => {
  const thread = {id: 'empty', modelProvider: 'openai', historyMode, ephemeral: false, name: null, section: null, status: {type: 'idle'}};
  let persisted = false;
  const calls = [];
  const router = createModelRouter({extraModel: deepseek, catalogPath: '/catalog', sleep: async () => {}, isPersisted: async () => persisted,
    call: async (method, params) => {
      calls.push(method);
      if (method === 'thread/read') return {thread: {...thread}};
      if (method === 'thread/section/move') {assert.equal(params.sectionId, null); persisted = true; return {};}
      if (method === 'thread/unsubscribe') {assert.equal(persisted, true); return {status: 'unsubscribed'};}
      if (method === 'thread/loaded/list') return {data: []};
      if (method === 'thread/resume') {thread.modelProvider = params.modelProvider; return {thread: {...thread}, modelProvider: params.modelProvider};}
      return {};
    }});
  await router.request('thread/settings/update', {threadId: 'empty', model: 'deepseek-flash'});
  assert.equal(thread.modelProvider, 'deepseek');
  assert.ok(calls.indexOf('thread/section/move') < calls.indexOf('thread/unsubscribe'));
  assert.ok(!calls.includes('turn/start'));
  assert.equal(thread.name, null);
});

test('native path-based resume keeps its own resolution precedence without inspecting a placeholder thread ID', async () => {
  const calls = [];
  const router = createModelRouter({extraModel: deepseek, catalogPath: '/catalog', call: async (method, params) => {
    calls.push({method, params});
    return {thread: {id: 'actual', modelProvider: 'openai'}, modelProvider: 'openai'};
  }});
  const params = {threadId: 'placeholder', path: '/rollout.jsonl', model: 'gpt-6.1-sol'};
  await router.request('thread/resume', params);
  assert.deepEqual(calls, [{method: 'thread/resume', params}]);
});

test('both model menus preserve the native response on incompatible or incomplete metadata',async()=>{
  const valid={id:'gpt',model:'gpt',availableAccessPrograms:{cyber:['native-only'],daybreakAvailability:'test'}};
  for(const [sample,extra] of [
    [valid,{...deepseek,availableAccessPrograms:[]}],
    [valid,{...deepseek,availableAccessPrograms:{}}],
    [{...valid,availableAccessPrograms:{cyber:[],futureProgram:[]}},deepseek],
    [{...valid,newCapabilities:{features:[]}},deepseek],
    [{...valid,availableAccessPrograms:[]},deepseek],
    [valid,{...deepseek,supportedReasoningEfforts:null}],
    [null,deepseek]
  ]){
    const page={data:[sample],nextCursor:null};
    const router=createModelRouter({call:async()=>page,extraModel:extra,catalogPath:'test'});
    assert.equal(await router.request('model/list'),page);
    assert.equal(router.withDesktopModels(page),page);
  }
  const page={data:[valid]};
  const router=createModelRouter({call:async()=>page,extraModel:deepseek,catalogPath:'test'});
  for(const result of [await router.request('model/list'),router.withDesktopModels(page)]){
    assert.equal(result.data[0],valid);
    assert.deepEqual(result.data[1].availableAccessPrograms.cyber,[]);
    assert.equal(result.data[1].availableAccessPrograms?.cyber.includes('daybreakRed'),false);
    assert.equal(page.data.length,1);
  }
});

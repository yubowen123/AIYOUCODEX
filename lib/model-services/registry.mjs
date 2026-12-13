import {constants} from 'node:fs';
import {createHash, randomUUID} from 'node:crypto';
import {lstat, mkdir, open, readFile, rename, unlink} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {MODEL_SERVICE_CATEGORIES, MODEL_SERVICE_PROVIDERS, MODEL_SERVICE_PROTOCOLS, MODEL_SERVICE_CONSUMERS} from './catalog.mjs';

const CAPS = new Set(MODEL_SERVICE_CATEGORIES.map(row => row.id)), PROTOCOLS = new Set(MODEL_SERVICE_PROTOCOLS);
const MODEL_REQUIRED = new Set(['chat', 'vision', 'image', 'video', 'tts', 'music', 'transcription']);
const BLOCKED = /qiniu|qnaigc|qbox|qnssl|qiniucdn|七牛|^GEMINI_API_KEY$/i, ID = /^[a-z][a-z0-9-]{0,95}$/, REF = /^[A-Z][A-Z0-9_]{2,159}$/;
const secretFields = /^(?:api[-_]?key|authorization|password|secret|access[-_]?token|refresh[-_]?token|token|credentials?|encryptedKey)$/i;
const clone = value => JSON.parse(JSON.stringify(value));
const fail = (code, message) => Object.assign(new Error(message), {code});
const err = (message = '模型服务配置格式无效。') => fail('MODEL_SERVICES_INVALID', message);
const sha = value => createHash('sha256').update(value).digest('hex');
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
function compatible(consumer, capability, connection, model) {
  const constraint=consumer.adapterConstraints?.[capability]?.[connection?.protocol];
  return Boolean(consumer.integration === 'runtime' && connection?.enabled && (consumer.capabilityProtocols?.[capability] || consumer.protocols).includes(connection.protocol)
    && (!MODEL_REQUIRED.has(capability) || model?.capabilities.includes(capability))
    && (!constraint?.modelIds || constraint.modelIds.includes(model?.id)) && (!constraint?.authTypes || constraint.authTypes.includes(connection.authType))
    && (!constraint?.providerIds || constraint.providerIds.includes(connection.providerId)) && (!constraint?.baseUrls || constraint.baseUrls.includes(connection.baseUrl))
    && (!constraint?.authHeaders || constraint.authHeaders.includes(String(connection.authHeader).toLowerCase()))
    && (!constraint?.requiresRequestMapping || plain(model?.request) && plain(model?.response)));
}
const text = (value, max = 200) => typeof value === 'string' && value.trim() && value.trim().length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : (() => { throw err(); })();
const initial = () => ({schemaVersion: 1, revision: 0, connections: [], defaults: {}});
function safeValue(value, secret, depth = 0) {
  if (depth > 12) throw err();
  if (typeof value === 'string') { if (value.length > 32000 || BLOCKED.test(value) || secret && value.includes(secret) || /\$\{|\{\{\s*(?:process|global|require|eval)\b/.test(value)) throw err(); return value; }
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) { if (value.length > 500) throw err(); return value.map(item => safeValue(item, secret, depth + 1)); }
  if (plain(value)) { const output = {}; for (const [key, item] of Object.entries(value)) { if (['__proto__', 'prototype', 'constructor'].includes(key) || secretFields.test(key)) throw err('模型元数据不能保存密钥或鉴权头。'); output[key] = safeValue(item, secret, depth + 1); } return output; }
  throw err();
}
function capabilities(value) { if (!Array.isArray(value) || !value.length || value.some(id => !CAPS.has(id))) throw err('请选择服务支持的能力。'); return [...new Set(value)]; }
function normalizeConsumer(raw) {
  if (!plain(raw) || !ID.test(raw.id) || BLOCKED.test(raw.id)) throw err('插件模型适配声明无效。');
  const value={id:raw.id,name:text(raw.name,120),capabilities:capabilities(raw.capabilities),protocols:raw.protocols,integration:raw.integration || 'declared'};
  if (!Array.isArray(value.protocols) || (value.integration === 'runtime' && !value.protocols.length) || value.protocols.some(protocol => !PROTOCOLS.has(protocol)) || !['runtime','declared'].includes(value.integration)) throw err('插件模型适配协议无效。');
  value.protocols=[...new Set(value.protocols)];
  if (raw.hosts !== undefined) {
    if (!Array.isArray(raw.hosts) || !raw.hosts.length || raw.hosts.length > 50 || raw.hosts.some(host=>typeof host!=='string'||!ID.test(host)||BLOCKED.test(host))) throw err('插件平台声明无效。');
    value.hosts=[...new Set(raw.hosts)];
  }
  if (raw.version !== undefined) value.version=text(raw.version,80);
  if (raw.integrationNote !== undefined) value.integrationNote=text(raw.integrationNote,1000);
  if (raw.capabilityProtocols !== undefined) {
    if (!plain(raw.capabilityProtocols)) throw err(); value.capabilityProtocols={};
    for (const [capability,protocols] of Object.entries(raw.capabilityProtocols)) {
      if (!value.capabilities.includes(capability) || !Array.isArray(protocols) || !protocols.length || protocols.some(protocol => !value.protocols.includes(protocol))) throw err('插件能力与协议声明不一致。');
      value.capabilityProtocols[capability]=[...new Set(protocols)];
    }
  }
  if (raw.adapterConstraints !== undefined) {
    if (!plain(raw.adapterConstraints)) throw err(); value.adapterConstraints={};
    for (const [capability,protocols] of Object.entries(raw.adapterConstraints)) {
      if (!value.capabilities.includes(capability) || !plain(protocols)) throw err(); value.adapterConstraints[capability]={};
      for (const [protocol,constraint] of Object.entries(protocols)) {
        if (!(value.capabilityProtocols?.[capability] || value.protocols).includes(protocol) || !plain(constraint)) throw err();
        const item={};
        if (constraint.modelIds !== undefined) { if (!Array.isArray(constraint.modelIds) || !constraint.modelIds.length || constraint.modelIds.length > 500) throw err(); item.modelIds=constraint.modelIds.map(id => text(id,240)); }
        if (constraint.authTypes !== undefined) { if (!Array.isArray(constraint.authTypes) || !constraint.authTypes.length || constraint.authTypes.some(type => !['bearer','api-key','none'].includes(type))) throw err(); item.authTypes=[...new Set(constraint.authTypes)]; }
        if (constraint.requiresRequestMapping !== undefined) {if (typeof constraint.requiresRequestMapping !== 'boolean') throw err();item.requiresRequestMapping=constraint.requiresRequestMapping;}
        if (constraint.providerIds !== undefined) {if (!Array.isArray(constraint.providerIds) || !constraint.providerIds.length || constraint.providerIds.some(id=>!MODEL_SERVICE_PROVIDERS.some(provider=>provider.id===id))) throw err();item.providerIds=[...new Set(constraint.providerIds)];}
        if (constraint.baseUrls !== undefined) {if (!Array.isArray(constraint.baseUrls) || !constraint.baseUrls.length || constraint.baseUrls.length>50) throw err();item.baseUrls=constraint.baseUrls.map(value=>baseUrl(value,protocol));}
        if (constraint.authHeaders !== undefined) {if (!Array.isArray(constraint.authHeaders) || !constraint.authHeaders.length || constraint.authHeaders.some(value=>typeof value!=='string'||!/^[A-Za-z][A-Za-z0-9-]{0,79}$/.test(value))) throw err();item.authHeaders=constraint.authHeaders.map(value=>value.toLowerCase());}
        value.adapterConstraints[capability][protocol]=item;
      }
    }
  }
  safeValue(value); return value;
}
function baseUrl(value, protocol) {
  const raw = text(value, 1500); let url; try { url = new URL(raw); } catch { throw err('API 地址无效。'); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (BLOCKED.test(url.hostname) || url.username || url.password || url.search || url.hash || !['http:', 'https:'].includes(url.protocol)
    || url.protocol === 'http:' && !(loopback || protocol === 'http-proxy')) throw err('API 地址必须是 HTTPS，且不能包含密钥、查询参数或禁用供应商。');
  return url.href.replace(/\/+$/, '');
}
function normalizeModel(raw, secret) {
  if (!plain(raw)) throw err();
  const id = text(raw.id, 240); if (!/^[A-Za-z0-9_.:/-]+$/.test(id) || BLOCKED.test(id)) throw err();
  const value = {id, name: raw.name ? text(raw.name, 200) : id, capabilities: capabilities(raw.capabilities)};
  for (const field of ['request', 'response', 'polling', 'parameters', 'parameterSchema', 'limits']) if (raw[field] !== undefined) value[field] = safeValue(raw[field], secret);
  for (const field of ['description', 'family']) if (raw[field] !== undefined) value[field] = text(raw[field], field === 'description' ? 2000 : 100);
  for (const field of ['contextWindow','maxTokens']) if (raw[field] !== undefined) { if (!Number.isSafeInteger(raw[field]) || raw[field] <= 0 || raw[field] > 100000000) throw err('模型 Token 上限必须为有限正整数。'); value[field] = raw[field]; }
  for (const field of ['aliases', 'inputModalities']) if (raw[field] !== undefined) { if (!Array.isArray(raw[field]) || raw[field].length > 50) throw err(); value[field] = raw[field].map(item => text(item, 240)); }
  safeValue(value,secret); return value;
}
function normalizeConnection(raw, previous, secret) {
  if (!plain(raw)) throw err();
  const input = {...previous, ...raw}, id = input.id || `connection-${randomUUID()}`;
  if (!ID.test(id) || BLOCKED.test(id)) throw err();
  const provider = MODEL_SERVICE_PROVIDERS.find(row => row.id === input.providerId); if (!provider) throw err('请选择已注册服务商。');
  const protocol = input.protocol || provider.protocols[0]; if (!PROTOCOLS.has(protocol) || !provider.protocols.includes(protocol)) throw err('此服务商不支持所选协议。');
  const models = (input.models || []).map(model => normalizeModel(model, secret));
  if (models.length > 500 || new Set(models.map(model => model.id)).size !== models.length) throw err();
  const declared = input.capabilities ? Array.isArray(input.capabilities) && !input.capabilities.length ? [] : capabilities(input.capabilities) : [...new Set(models.flatMap(model => model.capabilities))];
  const authType = input.authType || 'bearer'; if (!['bearer', 'api-key', 'none'].includes(authType)) throw err();
  const authHeader = authType === 'none' ? '' : input.authHeader || (authType === 'api-key' ? 'X-API-Key' : 'Authorization');
  if (authType !== 'none' && (!/^[A-Za-z][A-Za-z0-9-]{0,79}$/.test(authHeader) || /cookie|host|origin|referer|proxy|content-length/i.test(authHeader))) throw err('鉴权请求头无效。');
  if (input.credentialRef && (!REF.test(input.credentialRef) || BLOCKED.test(input.credentialRef))) throw err('请选择有效凭证引用。');
  const value = {id, providerId: provider.id, name: text(input.name || provider.name, 120), baseUrl: baseUrl(input.baseUrl || provider.defaultBaseUrl, protocol), protocol,
    authType, authHeader, enabled: input.enabled !== false, credentialRef: authType === 'none' ? null : input.credentialRef || null,
    capabilities: declared, models, updatedAt: new Date().toISOString()};
  if (input.discoveryPath !== undefined) { if (!/^\/(?!\/)[A-Za-z0-9_./-]+$/.test(input.discoveryPath)) throw err(); value.discoveryPath = input.discoveryPath; }
  safeValue(value, secret); return value;
}
async function regularFile(file) {
  try { const info = await lstat(file); if (!info.isFile() || info.isSymbolicLink()) throw err('配置或凭证文件不是常规文件，已保留。'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
async function readText(file) { await regularFile(file); try { return await readFile(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return ''; throw fail('MODEL_SERVICES_STORAGE', '模型服务文件暂时无法读取。'); } }
async function atomic(file, bytes) {
  await mkdir(path.dirname(file), {recursive: true, mode: 0o700}); await regularFile(file);
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.aiyou-${randomUUID()}.tmp`); let handle;
  try { handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600); await handle.writeFile(bytes); await handle.sync(); await handle.close(); handle = null; await regularFile(file); await rename(temporary, file); }
  finally { await handle?.close(); await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
async function locked(root, operation, basename = '.connections.lock') {
  await mkdir(root, {recursive: true, mode: 0o700}); const file = path.join(root, basename); let handle;
  for (let attempt = 0; attempt < 80; attempt++) {
    try { handle = await open(file, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw fail('MODEL_SERVICES_STORAGE', '模型服务锁无法创建。');
      await regularFile(file); let owner; try { owner = JSON.parse(await readFile(file, 'utf8')); } catch {}
      if (Number.isSafeInteger(owner?.pid) && owner.pid > 0) { let alive = true; try { process.kill(owner.pid, 0); } catch (e) { alive = e.code !== 'ESRCH'; } if (!alive) { await unlink(file).catch(() => {}); continue; } }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  if (!handle) throw fail('MODEL_SERVICES_BUSY', '另一处正在保存模型服务，请刷新后重试。');
  try { await handle.writeFile(JSON.stringify({pid: process.pid})); return await operation(); }
  finally { await handle.close(); await unlink(file).catch(() => {}); }
}
function refValue(source, ref) {
  let section = '', value, found = 0;
  for (const line of source.split(/\r?\n/)) {
    if (/^#{1,6}\s/.test(line)) section = line;
    if (BLOCKED.test(section)) continue;
    const assignment = line.match(new RegExp('^\\s*(?:[-*]\\s*)?`?' + ref + '`?\\s*[:=：]\\s*[`"\']?([^`"\'\\s]+)'));
    if (assignment) { value = assignment[1]; found++; continue; }
    if (line.trim().startsWith('|')) { const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim().replace(/^`|`$/g, '')); if (cells[1] === ref && !BLOCKED.test([cells[0], cells[3]].join(' ')) && cells[2] && !['值', '-', '—', '<redacted>'].includes(cells[2])) { value = cells[2]; found++; } }
  }
  if (found > 1) throw fail('MODEL_SERVICES_CREDENTIAL', '凭证引用存在重复定义，请在凭证文档中核对。');
  return value || '';
}

export function createModelServices({home = os.homedir(), env = process.env, configRoot = path.join(home, '.aiyou', 'model-services'), keyFile = path.join(home, '.codex', 'keys.md'), fetcher = fetch, consumers = [], hostId} = {}) {
  if (hostId !== undefined && (typeof hostId !== 'string' || !ID.test(hostId) || BLOCKED.test(hostId))) throw err('宿主平台标识无效。');
  const supportsHost=consumer=>hostId === undefined || !consumer.hosts || consumer.hosts.includes(hostId);
  const configFile = path.join(configRoot, 'connections.json');
  const registeredConsumers=new Map(MODEL_SERVICE_CONSUMERS.map(consumer => [consumer.id,normalizeConsumer(consumer)]));
  function registerConsumer(descriptor) {
    const consumer=normalizeConsumer(descriptor);
    if (registeredConsumers.has(consumer.id)) throw fail('MODEL_SERVICES_CONSUMER_CONFLICT','该插件已注册，不能覆盖已有适配器。');
    registeredConsumers.set(consumer.id,consumer);
    return () => {if (registeredConsumers.get(consumer.id) === consumer) registeredConsumers.delete(consumer.id);};
  }
  if (!Array.isArray(consumers)) throw err('插件适配声明列表无效。');
  for (const descriptor of consumers) registerConsumer(descriptor);
  async function load() {
    const bytes = await readText(configFile); if (!bytes) return initial();
    let store; try { store = JSON.parse(bytes); } catch { throw fail('MODEL_SERVICES_STORAGE', '模型服务记录损坏，未覆盖原文件。'); }
    if (store.schemaVersion !== 1 || !Number.isSafeInteger(store.revision) || store.revision < 0 || !Array.isArray(store.connections) || !plain(store.defaults)) throw fail('MODEL_SERVICES_STORAGE', '模型服务记录格式不兼容，未覆盖原文件。');
    try {
      safeValue(store); const ids=new Set();
      store.connections=store.connections.map(connection => {
        if (!connection.id || ids.has(connection.id)) throw err(); ids.add(connection.id);
        const normalized=normalizeConnection(connection);
        if (typeof connection.updatedAt !== 'string' || !Number.isFinite(Date.parse(connection.updatedAt))) throw err(); normalized.updatedAt=connection.updatedAt; return normalized;
      });
      for (const [capability,binding] of Object.entries(store.defaults)) if (!CAPS.has(capability) || !plain(binding) || !ID.test(binding.connectionId) || typeof binding.modelId !== 'string' || binding.modelId.length > 240) throw err();
    } catch {throw fail('MODEL_SERVICES_STORAGE','模型服务记录格式不兼容，原文件已保留。');}
    return store;
  }
  async function credential(ref) {
    if (!ref) return {apiKey: '', source: null}; if (!REF.test(ref) || BLOCKED.test(ref)) throw err('凭证引用无效。');
    if (typeof env[ref] === 'string' && env[ref].trim()) { const apiKey=env[ref].trim(); if(/[\r\n\0]/.test(apiKey))throw fail('MODEL_SERVICES_CREDENTIAL','环境凭证格式无效。'); return {apiKey, source: 'environment'}; }
    const apiKey = refValue(await readText(keyFile), ref); return {apiKey, source: apiKey ? 'keys.md' : null};
  }
  async function snapshotFor(store) {
    const connections = await Promise.all(store.connections.map(async connection => { const info = connection.authType === 'none' ? {source: 'none', apiKey: ''} : await credential(connection.credentialRef);
      return {...clone(connection), configured: connection.authType === 'none' || Boolean(info.apiKey), credentialSource: info.source}; }));
    const consumers = [...registeredConsumers.values()].filter(supportsHost).map(consumer => {
      const bindings = consumer.capabilities.filter(cap => store.defaults[cap]?.connectionId).map(capability => { const selected = store.defaults[capability], connection = connections.find(row => row.id === selected.connectionId), model = connection?.models.find(row => row.id === selected.modelId);
        return {capability, connectionId: selected.connectionId, modelId: selected.modelId || '', configured: Boolean(connection?.configured), compatible: compatible(consumer,capability,connection,model), requestVerified:false}; });
      return {...consumer, inherit: consumer.integration === 'runtime', status: consumer.integration !== 'runtime' ? 'declared' : !bindings.length ? 'unbound' : bindings.some(row => !row.compatible) ? 'incompatible' : bindings.some(row => !row.configured) ? 'credential-required' : 'inherited', requestVerified:false, bindings};
    });
    const providers=await Promise.all(MODEL_SERVICE_PROVIDERS.map(async provider=>({...clone(provider),credentials:await Promise.all(provider.credentialHints.map(async ref=>{const found=await credential(ref);return{ref,configured:Boolean(found.apiKey),source:found.source};}))})));
    return {schemaVersion: 1, revision: store.revision, categories: clone(MODEL_SERVICE_CATEGORIES), providers, connections, defaults: clone(store.defaults), consumers};
  }
  async function snapshot() { return snapshotFor(await load()); }
  async function resolve({capability, consumerId, connectionId, modelId, protocols} = {}) {
    if (!CAPS.has(capability)) throw err('未知模型能力。');
    const consumer = registeredConsumers.get(consumerId); if (!consumer || !supportsHost(consumer) || !consumer.capabilities.includes(capability) || consumer.integration !== 'runtime') throw fail('MODEL_SERVICES_INCOMPATIBLE', '此插件尚未接入该能力的统一配置。');
    const store = await load(), binding = connectionId ? {connectionId, modelId} : store.defaults[capability];
    if (!binding?.connectionId) return null;
    const connection = store.connections.find(row => row.id === binding.connectionId), selectedId = modelId || binding.modelId, model = connection?.models.find(row => row.id === selectedId);
    const accepted = protocols || consumer.protocols;
    if (!compatible(consumer,capability,connection,model) || !Array.isArray(accepted) || !accepted.includes(connection.protocol)
      || !MODEL_REQUIRED.has(capability) && !connection.capabilities.includes(capability)) throw fail('MODEL_SERVICES_INCOMPATIBLE', '全局服务与此插件或能力不兼容，请修改统一配置；未切换旧通道。');
    const auth = connection.authType === 'none' ? {apiKey: ''} : await credential(connection.credentialRef);
    if (connection.authType !== 'none' && !auth.apiKey) throw fail('MODEL_SERVICES_CREDENTIAL', '全局服务缺少凭证，请在统一模型服务中配置。');
    return {revision: store.revision, capability, connection: clone(connection), model: model ? clone(model) : null, credentialRef: connection.credentialRef, apiKey: auth.apiKey};
  }
  async function discover(store, id) {
    const connection = store.connections.find(row => row.id === id); if (!connection) throw err('服务不存在。');
    const auth = connection.authType === 'none' ? {apiKey: ''} : await credential(connection.credentialRef);
    if (connection.authType !== 'none' && !auth.apiKey) throw fail('MODEL_SERVICES_CREDENTIAL', '请先配置此服务的凭证。');
    const endpoint = connection.discoveryPath || (connection.protocol === 'google-genai' ? '/v1beta/models' : ['openai-compatible', 'anthropic'].includes(connection.protocol) ? '/v1/models' : null);
    if (!endpoint) throw fail('MODEL_SERVICES_DISCOVERY_UNSUPPORTED', '此协议未声明只读模型目录接口，请手动添加模型。');
    const base = new URL(connection.baseUrl), route = base.pathname.replace(/\/+$/, '') === '/v1' && endpoint.startsWith('/v1/') ? endpoint.slice(3) : endpoint;
    const headers = {accept: 'application/json'}; if (connection.authType !== 'none') headers[connection.authHeader] = connection.authType === 'api-key' ? auth.apiKey : 'Bearer ' + auth.apiKey;
    if (connection.protocol === 'anthropic') headers['anthropic-version'] = '2023-06-01';
    let response, data; try { response = await fetcher(connection.baseUrl + route, {method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(15000)}); if (!response.ok) throw new Error();
      const reader = response.body?.getReader(); if (reader) { let size = 0; const chunks = []; try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new Error(); } chunks.push(Buffer.from(part.value)); } } finally { reader.releaseLock(); } data = JSON.parse(Buffer.concat(chunks).toString()); } else data = await response.json();
    } catch { throw fail('MODEL_SERVICES_DISCOVERY_FAILED', '模型目录未读取成功；未发起生成或自动重试。'); }
    const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    const models = [];
    for (const row of rows.slice(0,500)) { try { const id = String(row.id || row.name || '').replace(/^models\//, ''), caps = Array.isArray(row.capabilities) ? row.capabilities.filter(cap => CAPS.has(cap)) : connection.capabilities; if (!caps.length) continue;
      const model = normalizeModel({id, name: row.displayName || row.name || id, capabilities: caps}, auth.apiKey); models.push({...model, capabilitiesSource: Array.isArray(row.capabilities) ? 'provider-declared' : 'connection-declared', capabilitiesVerified: Array.isArray(row.capabilities)}); } catch {} }
    return {...await snapshotFor(store), connectionId: id, models, discovered: true};
  }
  async function request(payload = {}) {
    if (payload.action === 'snapshot') return snapshot();
    if (!['save-connection', 'delete-connection', 'set-defaults', 'discover-models'].includes(payload.action)) throw err('不支持的模型服务操作。');
    if (!Number.isSafeInteger(payload.expectedRevision) || payload.expectedRevision < 0) throw err('保存需要当前 revision。');
    if (payload.action === 'discover-models') { const store = await load(); if (store.revision !== payload.expectedRevision) throw fail('MODEL_SERVICES_CONFLICT', '配置已更新，请刷新后重试。'); return discover(store, payload.id); }
    try { return await locked(configRoot, async () => {
      const store = await load(); if (store.revision !== payload.expectedRevision) throw fail('MODEL_SERVICES_CONFLICT', '配置已更新，请刷新后重试。');
      const next = clone(store);
      if (payload.action === 'save-connection') {
        const raw = payload.connection || {}, id = raw.id || payload.id, previous = next.connections.find(row => row.id === id), connection = normalizeConnection({...raw, ...(id ? {id} : {})}, previous, payload.apiKey);
        if (payload.apiKey !== undefined && payload.apiKey !== '') {
          if (typeof payload.apiKey !== 'string' || payload.apiKey.length < 8 || payload.apiKey.length > 16384 || /\s|\0/.test(payload.apiKey)) throw err('API Key 格式无效。');
          if (connection.authType === 'none') throw err('无需认证的服务不能保存 Key。');
          connection.credentialRef = `AIYOU_MODELS_${connection.id.toUpperCase().replaceAll('-', '_')}_${randomUUID().replaceAll('-', '').slice(0,16).toUpperCase()}`;
          // A fresh immutable reference protects in-flight jobs. Existing keys
          // are never renamed, deleted or copied into module settings.
          await locked(path.dirname(keyFile),async()=>{
            const before=await readText(keyFile),lastHeading=[...before.matchAll(/^#{1,6}\s+.+$/gm)].at(-1)?.[0];
            const heading='## AIYOU Global Model Services';
            const addition=(lastHeading===heading?'':heading+'\n')+`${connection.credentialRef}=${payload.apiKey}\n`;
            await atomic(keyFile,before+(before&&!before.endsWith('\n')?'\n':'')+addition);
          },'.'+path.basename(keyFile)+'.credentials.lock');
        } else if (payload.clearKey) connection.credentialRef = null;
        const index = next.connections.findIndex(row => row.id === connection.id); if (index < 0) next.connections.push(connection); else next.connections[index] = connection;
      } else if (payload.action === 'delete-connection') {
        if (!next.connections.some(row => row.id === payload.id)) throw err('服务不存在。');
        next.connections = next.connections.filter(row => row.id !== payload.id); for (const [cap, binding] of Object.entries(next.defaults)) if (binding.connectionId === payload.id) delete next.defaults[cap];
      } else {
        if (!plain(payload.defaults)) throw err();
        for (const [capability, binding] of Object.entries(payload.defaults)) {
          if (!CAPS.has(capability)) throw err('未知模型能力。');
          if (binding === null || binding?.connectionId === '') { delete next.defaults[capability]; continue; }
          if (!plain(binding)) throw err(); const connection = next.connections.find(row => row.id === binding.connectionId), model = connection?.models.find(row => row.id === binding.modelId);
          if (!connection?.enabled || MODEL_REQUIRED.has(capability) && !model?.capabilities.includes(capability) || !MODEL_REQUIRED.has(capability) && !connection.capabilities.includes(capability)) throw err('默认服务或模型未声明该能力。');
          next.defaults[capability] = {connectionId: connection.id, modelId: binding.modelId || ''};
        }
      }
      next.revision++; await atomic(configFile, JSON.stringify(next, null, 2) + '\n'); return snapshotFor(next);
    }); } catch(error) {if(/^MODEL_SERVICES_[A-Z_]+$/.test(error?.code||''))throw error;throw fail('MODEL_SERVICES_STORAGE','模型服务尚未确认保存，原有配置和凭证已保留，请刷新核对。');}
  }
  return {snapshot, request, resolve, registerConsumer, readCredential: async ref => (await credential(ref)).apiKey};
}

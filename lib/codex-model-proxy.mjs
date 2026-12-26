import {backingFile} from './session-rollout.mjs';
import {hasExecutionProfiles} from './account-profiles.mjs';
import {createExecutionRouter} from './execution-router.mjs';
import {spawn} from 'node:child_process';
import {access, readFile, realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {randomUUID, createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {fileURLToPath} from 'node:url';
import {createModelRouter} from './codex-model-router.mjs';
import {DEEPSEEK_CATALOG_PATH, readBundledDeepSeekModel, deepSeekProviderOverrides} from './deepseek-config.mjs';

/** Only the already-supported DeepSeek Responses codec is adapted. This is
 * additive routing, never a replacement for the native subscription provider. */
export function createGlobalDeepSeekBindingResolver({services, env = process.env,
  command = process.execPath, authScript = fileURLToPath(new URL('../scripts/model-service-auth.mjs',import.meta.url))} = {}) {
  return async () => {
    // Keep the optional registry outside the startup path for a native-only install.
    services ??= (await import('./model-services/registry.mjs')).createModelServices({env, hostId: 'codex'});
    const binding=await services.resolve({capability:'chat',consumerId:'deepseek',protocols:['openai-compatible']});
    if (!binding) return null;
    const {connection,model,credentialRef}=binding;
    if (connection.providerId !== 'deepseek' || connection.baseUrl !== 'https://api.deepseek.com' || connection.authType !== 'bearer'
      || String(connection.authHeader).toLowerCase() !== 'authorization' || model?.id !== 'deepseek-flash' || !credentialRef) throw new Error('全局对话模型不符合当前 DeepSeek Responses 适配；原生 GPT 与旧通道未被替换。');
    const provider={name:'DeepSeek · AIYOU 统一配置',base_url:connection.baseUrl,wire_api:'responses',requires_openai_auth:false,
      auth:{command,args:[authScript,'--ref',credentialRef],timeout_ms:10000,refresh_interval_ms:0}};
    return {identity:createHash('sha256').update(JSON.stringify(provider)).digest('hex'),revision:binding.revision,credentialRef,provider};
  };
}

export function isStdioAppServer(args) {
  const takesValue = new Set(['-c', '--config', '--enable', '--disable', '-p', '--profile', '-C', '--cd', '--remote', '--remote-auth-token-env']);
  let index = 0;
  for (; index < args.length; index++) {
    if (takesValue.has(args[index])) { index++; continue; }
    if (args[index].startsWith('-')) continue;
    break;
  }
  if (args[index] !== 'app-server') return false;
  const remaining = args.slice(index + 1);
  if (remaining.some(value => ['daemon', 'proxy', 'generate-ts', 'generate-json-schema', 'help', '--help', '-h', '--version', '-V'].includes(value))) return false;
  const inlineListen = remaining.find(value => value.startsWith('--listen='));
  if (inlineListen) return inlineListen === '--listen=stdio://';
  const listen = remaining.findIndex(value => value === '--listen');
  return listen < 0 || remaining[listen + 1] === 'stdio://';
}

export function nativeModelFromCatalog(model) {
  return {
    id: model.slug, model: model.slug, displayName: model.display_name,
    description: model.description || '', modelSpecialty: null, hidden: false,
    upgrade: null, upgradeInfo: null, availabilityNux: null,
    supportedReasoningEfforts: model.supported_reasoning_levels.map(level => ({reasoningEffort: level.effort, description: level.description})),
    defaultReasoningEffort: model.default_reasoning_level,
    inputModalities: model.input_modalities || ['text'], supportsPersonality: false,
    multiAgentVersion: model.multi_agent_version || null,
    additionalSpeedTiers: [], serviceTiers: [], defaultServiceTier: null,
    availableAccessPrograms: {cyber: [], daybreakAvailability: 'unavailable_for_model'}, isDefault: false,
  };
}

/** Resolve only published, exact-slug model metadata; never guess a provider's token budget. */
export function createContextWindowResolver({home = path.join(os.homedir(), '.codex'), globalContextWindow} = {}) {
  const positiveInteger = value => Number.isSafeInteger(value) && value > 0;
  return async (model, overrides = {}) => {
    if (typeof model !== 'string' || !model) return null;
    try {
      const cache = JSON.parse(await readFile(path.join(home, 'models_cache.json'), 'utf8'));
      if (!Array.isArray(cache?.models)) return null;
      const matches = cache.models.filter(entry => entry?.slug === model);
      if (matches.length !== 1) return null;
      const entry = matches[0];
      if (!positiveInteger(entry.context_window)) return null;
      const maximum = entry.max_context_window;
      if (maximum !== undefined && (!positiveInteger(maximum) || entry.context_window > maximum)) return null;
      const requested = overrides && Object.hasOwn(overrides, 'model_context_window')
        ? overrides.model_context_window : globalContextWindow;
      if (requested === undefined) return entry.context_window;
      return positiveInteger(requested) && positiveInteger(maximum) && requested <= maximum ? requested : null;
    } catch { return null; }
  };
}

export async function configuredExtraModel(env, args = []) {
  if (env.AIYOUCODEX_MODEL_ROUTER_ENABLED === '0') return {};
  const home = env.CODEX_HOME || path.join(os.homedir(), '.codex');
  try {
    // Some desktop-only installs have the bundled Node runtime but no npm.
    // The optional router must never prevent the native GPT process starting.
    const {parse} = await import('smol-toml');
    const configText = await readFile(path.join(home, 'config.toml'), 'utf8').catch(error => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    const config = parse(configText);
    let selectedProfile = config.profile;
    let providerOverride;
    for (let index = 0; index < args.length; index++) {
      const arg = args[index];
      if (arg === '-p' || arg === '--profile') selectedProfile = args[++index];
      else if (arg.startsWith('--profile=')) selectedProfile = arg.slice('--profile='.length);
      else if (arg === '-c' || arg === '--config' || arg.startsWith('--config=')) {
        const value = arg.startsWith('--config=') ? arg.slice('--config='.length) : args[++index];
        // An explicitly supplied provider definition owns its configuration.
        if (/^\s*model_providers\s*(\.|=)/.test(value || '')) return {};
        try {
          const override = parse(value);
          if (Object.hasOwn(override, 'model_provider')) providerOverride = override.model_provider;
        } catch {}
      }
    }
    if (selectedProfile && !config.profiles?.[selectedProfile]) return {};
    const profile = config.profiles?.[selectedProfile] || {};
    if ((providerOverride || profile.model_provider || config.model_provider || 'openai') !== 'openai') return {};
    const provider = config.model_providers?.deepseek;
    if (provider && (provider.base_url !== 'https://api.deepseek.com' || provider.wire_api !== 'responses')) return {};
    const model = await readBundledDeepSeekModel();
    return {catalogPath: DEEPSEEK_CATALOG_PATH, extraModel: nativeModelFromCatalog(model),
      providerArgs: provider ? ['-c', 'thread_unload_delay_secs=0'] : deepSeekProviderOverrides(),
      resolveContextWindow: createContextWindowResolver({home, globalContextWindow: profile.model_context_window ?? config.model_context_window})};
  } catch { return {}; }
}

export async function resolveNativeCodex(env = process.env, proxyPath = process.argv[1]) {
  const candidates = env.AIYOUCODEX_NATIVE_CODEX_BINARY ? [env.AIYOUCODEX_NATIVE_CODEX_BINARY] : [
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
    '/Applications/Codex.app/Contents/Resources/codex',
    '/Applications/ChatGPT.app/Contents/Resources/codex'];
  const ownPath = proxyPath ? await realpath(proxyPath).catch(() => proxyPath) : null;
  for (const candidate of candidates) {
    try {
      await access(candidate, constants.X_OK);
      if (await realpath(candidate) !== ownPath) return candidate;
    } catch {}
  }
  throw new Error('Native Codex CLI is unavailable; no provider or login configuration was changed.');
}

export async function threadHasBackingStorage(thread) {
  if (thread.ephemeral || !thread.path) return false;
  return Boolean(await backingFile(thread.path));
}

/** JSON-RPC stdio adapter. Account traffic and approvals stay in the native process. */
export async function runModelProxy({args = process.argv.slice(2), env = process.env, input = process.stdin,
  output = process.stdout, errorOutput = process.stderr, spawnProcess = spawn, nativeBinary, modelServices} = {}) {
  nativeBinary ||= await resolveNativeCodex(env);
  const wrapping = isStdioAppServer(args);
  const independent = wrapping && await hasExecutionProfiles(env);
  // A restored execution login alone must not advertise an unconfigured provider.
  let routing = wrapping ? await configuredExtraModel(env, args) : {};
  if (independent && routing.extraModel && env.AIYOUCODEX_MODEL_ROUTER_ENABLED !== '1') {
    try {
      const {createDeepSeekSettingsController} = await import('./deepseek-settings.mjs');
      const settings = createDeepSeekSettingsController({env});
      const local = await settings.request({action: 'snapshot'});
      if (!local.configured && !await createGlobalDeepSeekBindingResolver({services: modelServices, env})()) routing = {};
    } catch { routing = {}; }
  }
  const childArgs = routing.extraModel ? [...args, ...routing.providerArgs]
    : independent ? [...args, '-c', 'thread_unload_delay_secs=0'] : args;
  const child = spawnProcess(nativeBinary, childArgs, {env, stdio: wrapping ? ['pipe', 'pipe', 'pipe'] : 'inherit'});
  if (!wrapping) return new Promise((resolve, reject) => {
    child.once('error', reject); child.once('exit', code => resolve(code ?? 1));
  });
  // Never log protocol bodies, HTTP headers, configuration layers or credential-helper output.
  child.stderr.pipe(errorOutput, {end: false});
  const nonce = randomUUID(), pending = new Map();
  let sequence = 0, ended = false;
  const writeChild = message => child.stdin.write(JSON.stringify(message) + '\n');
  const writeClient = message => { if (!ended) output.write(JSON.stringify(message) + '\n'); };
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = `aiyou-model-${nonce}-${++sequence}`;
    const timer = setTimeout(() => {
      pending.delete(id); reject(Object.assign(new Error('Codex model request timed out'), {code: -32000}));
    }, method === 'thread/resume' || method === 'thread/start' ? 120000 : 30000);
    pending.set(id, {resolve, reject, timer});
    writeChild({id, method, params});
  });
  const host = createModelRouter({call, ...routing, isPersisted: threadHasBackingStorage,
    resolveDeepSeekBinding: createGlobalDeepSeekBindingResolver({services: modelServices, env})});
  const router = createExecutionRouter({host, native: call, write: writeClient, env,
    binary: nativeBinary, isPersisted: threadHasBackingStorage});
  const childLines = readline.createInterface({input: child.stdout});
  childLines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const waiter = pending.get(message.id);
    if (waiter && !message.method) {
      clearTimeout(waiter.timer); pending.delete(message.id);
      if (message.error) waiter.reject(Object.assign(new Error(message.error.message), message.error));
      else waiter.resolve(message.result);
    } else if (router.notification(message)) writeClient(message);
  });
  const inputLines = readline.createInterface({input});
  inputLines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { writeClient({id: null, error: {code: -32700, message: 'Invalid JSON-RPC'}}); return; }
    if (!message.method || message.id === undefined) { if (!router.reply(message)) writeChild(message); return; }
    router.request(message.method, message.params || {}).then(
      result => writeClient({id: message.id, result}),
      error => writeClient({id: message.id, error: {code: Number.isInteger(error.code) ? error.code : -32000,
        message: String(error.message || 'Model routing failed')}}),
    );
  });
  inputLines.on('close', () => { child.stdin.end(); });
  const terminate = () => child.kill('SIGTERM');
  process.once('SIGTERM', terminate); process.once('SIGINT', terminate);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      ended = true; router.close(); inputLines.close(); childLines.close();
      process.off('SIGTERM', terminate); process.off('SIGINT', terminate);
      for (const waiter of pending.values()) {clearTimeout(waiter.timer); waiter.reject(new Error('Native Codex process exited'));}
      pending.clear();
    };
    child.once('error', error => {cleanup(); reject(error);});
    child.once('exit', code => {cleanup(); resolve(code ?? 1);});
  });
}

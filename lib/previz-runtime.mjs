import { watchDirector } from './previz-stage/dispatch.mjs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createPrevizModel } from './previz-stage/model.mjs';
import { EfficiencyBridge } from './efficiency-bridge.mjs';

const BINDING = '__AIYOUCODEX_PREVIZ_REQUEST__';
const threadIdIsValid = id => typeof id === 'string' && /^[A-Za-z0-9_.-]{1,180}$/u.test(id);
const changed = () => Object.assign(new Error('当前对话已变化或不在本机，请重新打开 3D 预演台。'), { code: 'PREVIZ_TARGET_CHANGED' });
const notReady = () => Object.assign(new Error('3D 预演台组件尚未就绪，请重新连接。'), { code: 'PREVIZ_UNAVAILABLE' });
const unavailable = () => Object.assign(new Error('Codex 本机默认模型暂不可用，请在 Codex 中检查模型及登录状态。'), { code: 'PREVIZ_MODEL_UNAVAILABLE' });
const response = (status, message) => ({
  status, headers: { 'content-type': 'application/json; charset=utf-8' },
  body: Buffer.from(JSON.stringify({ ok: false, problem: message })),
});

export function createCodexPrevizRuntime({
  repository, loadService = () => import('./previz-stage/codex.mjs'),
  createModel = createPrevizModel, logger = () => {},
} = {}) {
  const resolveContext = async id => {
    if (!threadIdIsValid(id)) return null;
    const target = await repository.resolveEfficiencyThread(id);
    return target?.threadId === id && path.isAbsolute(target.projectPath || '') ? target : null;
  };
  let service, model, starting, stopped = false;
  function start() {
    if (stopped) throw notReady();
    starting ||= (async () => {
      const { createPrevizService } = await loadService();
      if (stopped) throw notReady();
      model = createModel({ resolveContext });
      service = await createPrevizService({
        hostId: 'codex',
        async selectModel(sessionId, { signal } = {}) {
          signal?.throwIfAborted();
          if (!await resolveContext(sessionId)) throw changed();
          const details = await model.capabilities({signal});
          signal?.throwIfAborted();
          if (!details.available || details.selected?.provider !== 'codex-cli' || !details.selected.model || /deepseek/i.test(details.selected.model)) return null;
          return {
            model: details.selected.model,
            name: 'Codex 本机默认 · ' + details.selected.model,
            vision: details.inputModalities?.includes('image') === true,
            selection: Object.freeze({
              provider: details.selected.provider, model: details.selected.model, binding: details.binding, runScope: randomUUID(), sessionId,
            }),
          };
        },
        async invokeModel(request, { sessionId, selection, signal } = {}) {
          if (selection?.sessionId !== sessionId || selection?.provider !== 'codex-cli' || !selection?.runScope) throw unavailable();
          return model(request, { sessionId, signal, pinnedSelection: selection, runScope: selection.runScope });
        },
      });
      if (stopped || typeof service?.request !== 'function') throw notReady();
      return service;
    })().catch(async error => {
      await Promise.allSettled([service?.dispose?.(), model?.dispose?.()]);
      starting = null; service = null; model = null;
      logger(`Previz service unavailable (${error?.code === 'ERR_MODULE_NOT_FOUND' ? 'MODULE_MISSING' : 'START_FAILED'})`);
      throw notReady();
    });
    return starting;
  }
  function bridge({ assetConsoleBridge, readContext }) {
    let activeOwner, openGeneration = 0, disposed = false;
    const topFrame = new EfficiencyBridge({ request: async input => {
      if (disposed) throw notReady();
      if (input.action === 'close') {
        if (activeOwner?.id === input.ownerId) {
          const owner = activeOwner; activeOwner = null;
          service?.cancel?.(owner.threadId);
          await assetConsoleBridge.closePreviz(owner.id);
        }
        return { closed: true };
      }
      if (input.action !== 'open') throw notReady();
      const generation = ++openGeneration, current = await readContext();
      if (input.threadId !== current?.threadId || !await resolveContext(current?.threadId)) throw changed();
      const runtime = await start();
      if (disposed || generation !== openGeneration || (await readContext())?.threadId !== current.threadId) throw changed();
      const owner = { id: randomUUID(), threadId: current.threadId };
      const editorUrl = await assetConsoleBridge.embedPreviz({
        threadId: owner.threadId, ownerId: owner.id,
        async requestScoped(request) {
          if (disposed || activeOwner?.id !== owner.id || (await readContext())?.threadId !== owner.threadId || activeOwner?.id !== owner.id) {
            return response(409, changed().message);
          }
          return runtime.request({ ...request, sessionId: owner.threadId });
        },
      });
      if (disposed || generation !== openGeneration || (await readContext())?.threadId !== owner.threadId) {
        await assetConsoleBridge.closePreviz(owner.id);
        throw changed();
      }
      activeOwner = owner;
      return { threadId: owner.threadId, editorUrl, ownerId: owner.id };
    } }, {
      binding: BINDING, resolver: 'resolvePrevizRequest',
      publicErrorCodes: ['PREVIZ_TARGET_CHANGED', 'PREVIZ_UNAVAILABLE'],
      fallbackError: '3D 预演台尚未连接，请重新打开。',
    });
    const install = topFrame.install.bind(topFrame), dispose = topFrame.dispose.bind(topFrame);
    let stopWatching;
    topFrame.install = async target => {
      await install(target);
      disposed=false;
      try{stopWatching=await watchDirector(target,readContext);}
      catch{logger('3D 预演对话控制不可用，仍可从面板规划');}
    };
    topFrame.dispose = async () => {
      stopWatching?.();stopWatching=null;
      disposed = true; openGeneration++;
      const owner = activeOwner; activeOwner = null;
      dispose();
      if (owner) {service?.cancel?.(owner.threadId);await assetConsoleBridge.closePreviz(owner.id);}
    };
    return topFrame;
  }
  return { bridge, async dispose() {
    stopped = true;
    await starting?.catch(() => {});
    await service?.dispose?.();
    await model?.dispose?.();
    service = null; model = null; starting = null;
  } };
}

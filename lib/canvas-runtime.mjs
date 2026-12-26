import { readFile, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCanvasController } from './canvas-controller.mjs';
import { createCanvasLlm } from './canvas-llm.mjs';
import { createCanvasCredentials } from './canvas-credentials.mjs';
import { EfficiencyBridge } from './efficiency-bridge.mjs';

export async function canvasMediaPaths({ env = process.env, platform = process.platform } = {}) {
  const result = {};
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const candidates = [env[`AIYOUCODEX_${tool.toUpperCase()}_PATH`]];
    if (platform !== 'win32') {
      for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) candidates.push(path.join(dir, tool));
    }
    for (const file of candidates) {
      if (!file || !path.isAbsolute(file)) continue;
      const info = await stat(file).catch(() => null);
      if (!info?.isFile() || (platform !== 'win32' && !(info.mode & 0o111))) continue;
      result[`${tool}Path`] = file;
      break;
    }
    // An explicit bare name disables PATH discovery in the local media engine.
    // Leave missing tools unset so Windows can resolve ffmpeg.exe / ffprobe.exe.
  }
  return result;
}

export function createCanvasRuntime({ repository, assetConsoleOptions, logger = () => {} } = {}) {
  let controller, ready, llm; const targets = new Map();
  async function start() {
    ready ||= (async () => {
      llm = createCanvasLlm({ resolveContext: id => repository.resolveEfficiencyThread(id) });
      controller = createCanvasController({
        stateRoot: path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'canvas'), llm,
        credentials: createCanvasCredentials({ identity: process.env.CODEX_HOME || path.join(os.homedir(), '.codex') }),
        assetConnection: async () => ({ origin: `http://127.0.0.1:${assetConsoleOptions.port}`,
          token: String(await readFile(assetConsoleOptions.tokenPath, 'utf8')).trim() }),
        mediaTools: await canvasMediaPaths(),
      });
      controller.subscribe(event => {
        if (event.type !== 'open') return;
        for (const client of targets.values()) void client.evaluate(`window.__aiyouCanvasWorkspace__?.update?.(${JSON.stringify(event)})`).catch(() => {});
      });
      return controller.start();
    })().catch(error => { ready = null; logger('canvas backend unavailable: ' + (error.code || 'START_FAILED')); throw error; });
    return ready;
  }
  function bridge({ client, assetConsoleBridge, readContext }) {
    const native = new EfficiencyBridge({ request: async payload => {
      const active = await readContext();
      if (!active?.threadId || payload.threadId !== active.threadId) throw Object.assign(new Error('当前对话已变化，请重新打开画布。'), { code: 'CANVAS_TARGET_CHANGED' });
      const descriptor = await start();
      const result = await controller.request(payload);
      return result?.editorUrl ? { ...result, editorUrl: await assetConsoleBridge.embedCanvas(result.editorUrl, { token: descriptor.token }) } : result;
    } }, { binding: '__AIYOUCODEX_CANVAS_REQUEST__', resolver: 'resolveCanvasRequest', publicErrorCodes: ['CANVAS_TARGET_CHANGED'],
      fallbackError: '画布尚未确认连接；已有项目保留，可重新打开。', actionPayloadLimits: { apply: 1_000_000 } });
    const install = native.install.bind(native), dispose = native.dispose.bind(native);
    native.install = async target => { await install(target); targets.set(target.url, target); };
    native.dispose = () => { targets.delete(client.url); dispose(); };
    return native;
  }
  return { start, bridge, descriptor: start, async dispose() { targets.clear(); await controller?.dispose(); await llm?.dispose(); } };
}

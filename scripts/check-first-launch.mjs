import { readTargets, selectMainCodexTargets, connectCodexTarget } from './cdp-client.mjs';
import { RENDERER_HEALTH_EXPRESSION, rendererReadiness } from '../lib/renderer-health.mjs';
import { setTimeout as delay } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';

// Multiple windows may coexist. A healthy secondary tab must not mask an
// error screen. Require two consecutive snapshots of the same live document.
const port = Number(process.argv[2] || 9231);
const end = Date.now() + 30000;
let state = 'starting';
let previous;
const phases = [];
let verified = false;
while (Date.now() < end) {
  let good;
  state = 'starting';
  try {
    const targets = selectMainCodexTargets(await readTargets(port));
    for (const target of targets) {
      if (Date.now() >= end) break;
      const client = await connectCodexTarget(target);
      try {
        client.requestTimeoutMs = 2400;
        const view = await client.evaluate(RENDERER_HEALTH_EXPRESSION);
        state = view.native || 'waiting';
        if (state === 'boundary' || state === 'native-only') {
          good = undefined;
          break;
        }
        if (state === 'ready' && rendererReadiness(view).ready) {
          good ||= target.id + ':' + view.documentEpoch;
        }
      } finally { client.close(); }
    }
  } catch { state = 'starting'; good = undefined; }
  if (good) state = 'ready';
  else if (state === 'ready') state = 'waiting-enhancements';
  if (phases.at(-1) !== state) phases.push(state);
  if (good && good === previous) { verified = true; break; }
  if (state === 'native-only') break;
  previous = good;
  await delay(1000);
}
if (verified) {
  console.log('已验证原生窗口和 AIYOUcodex 侧栏正常加载。');
} else if (state === 'native-only') {
  console.log('已检测到原生首页，本窗口已暂停增强。新开窗口时会重新检查。');
} else if (state === 'boundary') {
  console.error('检测到官方应用启动异常，已停止向错误页加载插件。请保留首启检查记录。');
  process.exitCode = 2;
} else {
  console.log('文件已安装，尚未验证侧栏加载。请在官方应用登录并进入 Codex，后台会继续检查。');
}
// Deliberately exclude window IDs, titles, URLs, conversations and accounts.
const receipt = path.join(homedir(), 'Library', 'Logs', 'CodexSidebarEnhancer', 'startup-' + randomUUID() + '.json');
try {
  await writeFile(receipt, JSON.stringify({ checkedAt: new Date().toISOString(), verified, phases }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (!verified) console.log('首启检查记录：' + receipt);
} catch { /* Diagnostics must not turn a good installation into a failure. */ }

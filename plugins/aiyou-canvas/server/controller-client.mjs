import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function requestController(payload, { env = process.env, fetchImpl = fetch, timeoutMs = 120000 } = {}) {
  const file = env.AIYOUCODEX_CANVAS_CONNECTION || path.join(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'canvas', 'controller.json');
  let current;
  try { current = JSON.parse(await readFile(file, 'utf8')); }
  catch { throw Object.assign(new Error('创作画布后台尚未连接，请启动 AIYOUcodex。'), { code: 'CANVAS_HOST_REQUIRED' }); }
  const url = new URL(current.url || current.origin);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || typeof current.token !== 'string' || current.token.length < 32) throw new Error('创作画布的本机连接记录无效。');
  let response;
  try {
    response = await fetchImpl(url.origin + '/request', { method: 'POST', headers: { Authorization: `Bearer ${current.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
  } catch { throw Object.assign(new Error('创作画布连接中断；没有自动重复任何写入或生成，请恢复连接后先读取状态。'), { code: 'CANVAS_HOST_REQUIRED' }); }
  const result = await response.json();
  if (!response.ok || result.ok !== true) throw Object.assign(new Error(result.error?.message || result.error || '画布操作未完成'), { code: result.code || result.error?.code || 'CANVAS_UNAVAILABLE' });
  return result.data ?? result.value;
}

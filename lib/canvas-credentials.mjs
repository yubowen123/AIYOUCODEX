import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

// Only application-entered media credentials are kept here. No host login,
// CLI token or DSH settings are read or copied. Nothing is written to the repo.
export function createCanvasCredentials({ platform = process.platform, identity = process.env.CODEX_HOME || '', spawnImpl = spawn } = {}) {
  if (platform !== 'darwin') return undefined; // The model facade reports session-only storage elsewhere.
  const service = 'AIYOUcodex.Canvas.' + createHash('sha256').update(identity).digest('hex').slice(0, 20);
  const quote = value => '"' + String(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"') + '"';
  function execute(args, input) {
    return new Promise((resolve, reject) => {
      const child = spawnImpl('/usr/bin/security', args, { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let data = '', bytes = 0; const timer = setTimeout(() => child.kill('SIGTERM'), 10000);
      child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes > 131072) child.kill('SIGTERM'); else data += chunk.toString(); });
      child.stderr.resume();
      child.once('error', () => { clearTimeout(timer); reject(new Error('系统凭证服务不可用')); });
      child.once('close', code => { clearTimeout(timer); resolve({ code, data }); });
      child.stdin.end(input || '');
    });
  }
  async function readRecord(key) {
    const result = await execute(['find-generic-password', '-s', service, '-a', key, '-w']);
    if (result.code === 44) return null;
    if (result.code !== 0) throw new Error('系统钥匙串尚未允许读取该媒体服务凭证');
    try { return JSON.parse(result.data.trim()); } catch { throw new Error('系统钥匙串中的媒体服务记录无效'); }
  }
  return {
    readRecord,
    async describeRecord(key) { return { configured: Boolean(await readRecord(key)) }; },
    async modifyRecord(key, mutate) {
      if (typeof key !== 'string' || !/^[a-zA-Z0-9_./-]{1,300}$/u.test(key)) throw new Error('凭证记录标识无效');
      const value = await mutate(await readRecord(key));
      const serialized = JSON.stringify(value);
      if (serialized.length > 65536 || /[\r\n\0]/u.test(serialized)) throw new Error('媒体服务凭证格式无效');
      // Feed the secret to security's interpreter through a private stdin pipe;
      // it never enters the process arguments, logs or a temporary file.
      const command = `add-generic-password -U -s ${quote(service)} -a ${quote(key)} -w ${quote(serialized)}\n`;
      const result = await execute(['-i'], command);
      if (result.code !== 0) throw new Error('未确认媒体服务凭证已保存到系统钥匙串');
      const stored = await readRecord(key);
      if (JSON.stringify(stored) !== serialized) throw new Error('系统钥匙串未返回本次保存的媒体服务凭证');
      return value;
    },
    async deleteRecord(key) {
      const result = await execute(['delete-generic-password', '-s', service, '-a', key]);
      if (![0, 44].includes(result.code)) throw new Error('未确认媒体服务凭证已从系统钥匙串移除');
    },
  };
}

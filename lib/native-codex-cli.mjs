import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { sameProfilePath } from './account-profiles.mjs';

// Never probe an unqualified "codex.exe" on Windows. The desktop, background
// workers and the CLI can all have that name. Prefer the selected bundle.
export function nativeCodexCandidates({env = process.env, platform = process.platform,
  appPath = env.AIYOUCODEX_DESKTOP_PATH, arch = process.arch} = {}) {
  const isWin = platform === 'win32';
  const api = isWin ? path.win32 : path.posix;
  const candidates = [env.AIYOUCODEX_NATIVE_CODEX_BINARY];
  if (isWin) {
    const chosen = appPath && api.isAbsolute(appPath) && /^(codex|chatgpt)\.exe$/i.test(api.basename(appPath));
    const roots = chosen ? [api.dirname(appPath)] :
      [env.LOCALAPPDATA && api.join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles || env.PROGRAMFILES]
        .filter(Boolean).flatMap(dir => ['ChatGPT','Codex'].map(name => api.join(dir, name)));
    for (const root of roots) {
      for (const rel of ['codex-cli/bin/codex.exe','codex.exe','codex-cli/codex.exe']) {
        candidates.push(api.join(root, 'resources', rel));
      }
    }
    const target = {x64:'x86_64', arm64:'aarch64'}[arch];
    if (env.APPDATA && target) {
      const npm = api.join(env.APPDATA, 'npm/node_modules/@openai/codex');
      for (const dir of [api.join(npm,'node_modules/@openai/codex-win32-' + arch), npm]) {
        candidates.push(api.join(dir, 'vendor', target + '-pc-windows-msvc', 'codex/codex.exe'));
      }
    }
  } else if (platform === 'darwin') {
    const bundles = appPath && api.isAbsolute(appPath) && /^(ChatGPT|Codex)\.app$/i.test(api.basename(appPath))
      ? [appPath] : ['/Applications/ChatGPT.app','/Applications/Codex.app'];
    for (const root of bundles) {
      for (const rel of ['codex-cli/bin/codex', 'codex-cli/CodexCLI.app/Contents/MacOS/codex','codex']) {
        candidates.push(api.join(root, 'Contents/Resources', rel));
      }
    }
  }
  return [...new Set(candidates.filter(file => typeof file === 'string' && api.isAbsolute(file) &&
    !/^codex-model-proxy(?:\.mjs|\.exe)?$/i.test(api.basename(file))))];
}

export async function resolveNativeCodex(env = process.env, proxyPath = process.argv[1], options = {}) {
  const desktop = options.appPath || env.AIYOUCODEX_DESKTOP_PATH;
  const excluded = await Promise.all([proxyPath, desktop, process.execPath].filter(Boolean)
    .map(file => realpath(file).catch(() => file)));
  for (const file of nativeCodexCandidates({...options, env})) {
    try {
      const physical = await realpath(file);
      if (excluded.some(other => sameProfilePath(other, physical))) continue;
      if (/^codex-model-proxy(?:\.mjs|\.exe)?$/i.test(path.basename(physical))) continue;
      if (!(await stat(physical)).isFile()) continue;
      await access(physical, constants.X_OK);
      return file;
    } catch {}
  }
  throw new Error('Native Codex CLI is unavailable; no provider or login configuration was changed.');
}

import {lstat, realpath} from 'node:fs/promises';
import path from 'node:path';
import {nativeProfilePath, sameProfilePath} from './account-profiles.mjs';

// The CLI can retain a logical .jsonl path after moving its contents into
// the adjacent .jsonl.zst file. Never substitute an unrelated path.
export async function backingFile(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return;
  try {
    return (await lstat(file)).isFile() ? file : undefined;
  } catch (error) {
    if (error.code !== 'ENOENT' || !file.endsWith('.jsonl')) return;
    const compressed = file + '.zst';
    if ((await lstat(compressed).catch(() => null))?.isFile()) return compressed;
  }
}

export function sameRollout(left, right) {
  const logical = file => file.replace(/\.zst$/, '');
  return typeof left === 'string' && typeof right === 'string' &&
    path.isAbsolute(left) && path.isAbsolute(right) && sameProfilePath(logical(left), logical(right));
}

// The caller supplies only the native catalog row and the registered profiles.
// Match the ID and the whole path, including the physical parents, before use.
export async function registeredRollout(profiles, raw, threadId, archived = false) {
  if (typeof raw !== 'string' || !path.isAbsolute(raw)) return;
  const file = nativeProfilePath(raw);
  const name = path.basename(file).replace(/\.zst$/, '');
  if (!name.toLowerCase().endsWith('-' + threadId.toLowerCase() + '.jsonl')) return;
  const folder = archived ? 'archived_sessions' : 'sessions';
  const profile = profiles.find(p => {
    const relative = path.relative(path.join(p.codexHome, folder), file);
    return relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep);
  });
  if (!profile) return;
  const stored = await backingFile(file);
  if (!stored) throw Error('Rollout unavailable');
  const [home, resolved] = await Promise.all([realpath(profile.codexHome), realpath(stored)]);
  if (profile.id !== 'default') {
    // Honor OS aliases above the data directory (e.g. /var -> /private/var)
    // while refusing a redirected profile, codex-home or Account Profiles root.
    const dataRoot = path.resolve(profile.codexHome, '../../..');
    const expected = path.join(await realpath(dataRoot), 'Account Profiles', profile.id, 'codex-home');
    if (!sameProfilePath(home, expected)) throw Error('Rollout profile mismatch');
  }
  if (!sameProfilePath(resolved, path.join(home, path.relative(profile.codexHome, stored)))) {
    throw Error('Rollout directory mismatch');
  }
  return {profile, file:stored};
}

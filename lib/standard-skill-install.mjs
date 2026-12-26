import {createHash, randomUUID} from 'node:crypto';
import {lstat, mkdir, open, readFile, readdir, realpath, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';

const STANDARD_SKILL_IDS = Object.freeze(['aiyou-previz']);
const hash = data => createHash('sha256').update(data).digest('hex');
const fail = (code, message) => Object.assign(new Error(message), {code});
const missing = error => error?.code === 'ENOENT';
async function metadata(file) { try { return await lstat(file); } catch (error) { if (missing(error)) return null; throw error; } }
async function assertPathChain(file) {
  const absolute = path.resolve(file), parsed = path.parse(absolute); let current = parsed.root;
  for (const part of absolute.slice(parsed.root.length).split(path.sep)) {
    current = path.join(current, part); const info = await metadata(current); if (!info) break;
    if (info.isSymbolicLink()) {
      // macOS system aliases are canonical OS paths, not user-owned redirects.
      const systemAlias = process.platform === 'darwin' && ['/var', '/tmp', '/etc'].includes(current)
        && await realpath(current) === `/private${current}`;
      if (!systemAlias) throw fail('SKILL_UNSAFE_PATH', 'Skill paths cannot pass through a user symlink');
    }
  }
}
const recordsHash = records => hash(JSON.stringify([...records].sort((a, b) => a.file.localeCompare(b.file, 'en'))));
function safeRelative(file) {
  return typeof file === 'string' && file && !path.isAbsolute(file) && !file.includes('\\') && !file.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.'));
}
function sensitiveName(file) { return /^(?:auth|credentials?|secrets?|tokens?|keys)(?:\.|$)/i.test(path.basename(file)); }

async function tree(directory, {source = false} = {}) {
  const root = await metadata(directory);
  if (!root) return null;
  if (!root.isDirectory() || root.isSymbolicLink()) throw fail('SKILL_UNSAFE_TREE', 'Skill directory must be an owned regular directory');
  const records = [];
  async function visit(relative = '') {
    const entries = await readdir(path.join(directory, relative), {withFileTypes: true});
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const file = relative ? `${relative}/${entry.name}` : entry.name;
      if (!safeRelative(file) || source && sensitiveName(file)) throw fail('SKILL_UNSAFE_TREE', 'Skill bundle contains a sensitive or unsupported file');
      const absolute = path.join(directory, file), info = await lstat(absolute);
      if (info.isSymbolicLink()) throw fail('SKILL_UNSAFE_TREE', 'Skill symlinks are never followed');
      if (info.isDirectory()) await visit(file);
      else if (info.isFile()) records.push({file, sha256: hash(await readFile(absolute))});
      else throw fail('SKILL_UNSAFE_TREE', 'Skill bundle contains a non-regular file');
    }
  }
  await visit();
  records.sort((a, b) => a.file.localeCompare(b.file, 'en'));
  return {sha256: hash(JSON.stringify(records)), files: records};
}

async function inspectBundle({bundleRoot, requireAll = true} = {}, ids) {
  if (!bundleRoot) throw fail('SKILL_BUNDLE_REQUIRED', 'Skill bundle root is required');
  await assertPathChain(path.join(bundleRoot, 'skills'));
  const skills = [], absent = [];
  for (const id of ids) {
    const directory = path.join(bundleRoot, 'skills', id), snapshot = await tree(directory, {source: true});
    if (!snapshot) { absent.push(id); continue; }
    if (!snapshot.files.some(record => record.file === 'SKILL.md')) throw fail('SKILL_ENTRY_MISSING', `Skill entry is missing: ${id}`);
    const entry = await readFile(path.join(directory, 'SKILL.md'), 'utf8');
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(entry)?.[1];
    const name = frontmatter && /^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/m.exec(frontmatter)?.[1];
    if (name !== id) throw fail('SKILL_ID_MISMATCH', `Skill entry name must match its directory: ${id}`);
    skills.push({id, directory: `skills/${id}`, ...snapshot});
  }
  if (requireAll && absent.length) throw fail('SKILL_BUNDLE_INCOMPLETE', 'The aiyou-previz Skill must be bundled');
  return {schemaVersion: 1, skills, missing: absent};
}

async function receiptAt(file, ids) {
  const info = await metadata(file);
  if (!info) return {schemaVersion: 1, skills: {}};
  if (!info.isFile() || info.isSymbolicLink()) throw fail('SKILL_RECEIPT_INVALID', 'Skill receipt must be a regular file');
  let value;
  try { value = JSON.parse(await readFile(file, 'utf8')); } catch { throw fail('SKILL_RECEIPT_INVALID', 'Skill receipt cannot be read safely'); }
  if (value?.schemaVersion !== 1 || !value.skills || typeof value.skills !== 'object' || Array.isArray(value.skills)
    || Object.keys(value.skills).some(id => !ids.includes(id) || !/^[a-f0-9]{64}$/.test(value.skills[id]?.sha256 || ''))) {
    throw fail('SKILL_RECEIPT_INVALID', 'Skill receipt does not match the fixed standard Skill registry');
  }
  return value;
}

function destinationOptions({skillsHome, receiptFile}) {
  if (!skillsHome || !path.isAbsolute(skillsHome)) throw fail('SKILL_HOME_REQUIRED', 'An absolute host-owned Skill directory is required');
  const home = path.resolve(skillsHome);
  if (home === path.parse(home).root) throw fail('SKILL_HOME_REQUIRED', 'The filesystem root cannot be a Skill directory');
  return {home, receiptFile: receiptFile ? path.resolve(receiptFile) : path.join(home, '.aiyoucodex-previz.json')};
}
async function destinationTree(directory) {
  try { return {snapshot: await tree(directory)}; }
  catch (error) { if (error.code === 'SKILL_UNSAFE_TREE') return {snapshot: null, unsafe: true}; throw error; }
}
function summary(file) { return {installed: [], updated: [], unchanged: [], preserved: [], missing: [], changed: false, receiptFile: file}; }
function assertReceiptScope(receipt, {home}, owner) {
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(owner)) throw fail('SKILL_RECEIPT_OWNER_MISMATCH', 'A public host owner identifier is required');
  if (!Object.keys(receipt.skills).length) return;
  if (receipt.owner !== owner) throw fail('SKILL_RECEIPT_OWNER_MISMATCH', 'Another host owns this Skill receipt; existing files were preserved');
  if (receipt.skillsHome !== home) throw fail('SKILL_RECEIPT_HOME_MISMATCH', 'This receipt belongs to another Skill directory; existing files were preserved');
}
async function atomicReceipt(file, value) {
  await assertPathChain(path.dirname(file));
  await mkdir(path.dirname(file), {recursive: true});
  const temporary = `${file}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', {mode: 0o600, flag: 'wx'}); await rename(temporary, file); }
  finally { await rm(temporary, {force: true}).catch(() => {}); }
}
async function locked(file, operation) {
  await assertPathChain(path.dirname(file));
  await mkdir(path.dirname(file), {recursive: true});
  let handle;
  try { handle = await open(`${file}.lock`, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw fail('SKILL_INSTALL_BUSY', 'Another standard Skill installation is already in progress'); throw error; }
  try { await handle.writeFile(JSON.stringify({pid: process.pid})); return await operation(); }
  finally { await handle.close(); await rm(`${file}.lock`, {force: true}); }
}

export function installStandardSkills(options) {
  return installBundle(options, STANDARD_SKILL_IDS);
}

async function installBundle({bundleRoot, skillsHome, receiptFile, receiptOwner = 'AIYOUcodex', dryRun = false, requireAll = true} = {}, ids) {
  const target = destinationOptions({skillsHome, receiptFile});
  await assertPathChain(target.home); await assertPathChain(path.dirname(target.receiptFile));
  const bundle = await inspectBundle({bundleRoot, requireAll}, ids);
  if (!bundle.skills.length) return {...summary(target.receiptFile), missing: bundle.missing};
  const apply = async () => {
    const receipt = await receiptAt(target.receiptFile, ids), result = summary(target.receiptFile), operations = [];
    assertReceiptScope(receipt, target, receiptOwner);
    result.missing = bundle.missing;
    for (const source of bundle.skills) {
      const directory = path.join(target.home, source.id), current = await destinationTree(directory), previous = receipt.skills[source.id];
      if (current.unsafe) { result.preserved.push({id: source.id, reason: 'symlink-or-unsupported-tree'}); continue; }
      if (current.snapshot && !previous) { result.preserved.push({id: source.id, reason: 'unmanaged-existing-skill'}); continue; }
      if (current.snapshot && current.snapshot.sha256 !== previous.sha256) { result.preserved.push({id: source.id, reason: 'user-modified-skill'}); continue; }
      if (current.snapshot?.sha256 === source.sha256) { result.unchanged.push(source.id); continue; }
      operations.push({source, directory, previous: current.snapshot?.sha256 || null});
      result[current.snapshot ? 'updated' : 'installed'].push(source.id);
    }
    result.changed = operations.length > 0;
    if (dryRun || !operations.length) return result;
    await mkdir(target.home, {recursive: true});
    const committed = [];
    try {
      for (const operation of operations) {
        const {source, directory, previous} = operation;
        const current = await destinationTree(directory);
        if (current.unsafe || (current.snapshot?.sha256 || null) !== previous) throw fail('SKILL_TARGET_CHANGED', 'A Skill changed during installation; existing files were preserved');
        const stage = path.join(target.home, `.${source.id}.aiyou-new-${randomUUID()}`);
        const backup = previous ? path.join(target.home, `.${source.id}.aiyou-previous-${randomUUID()}`) : null;
        const entry = {id: source.id, directory, stage, backup, created: false, moved: false, copied: []}; committed.push(entry);
        await mkdir(stage);
        for (const record of source.files) {
          const file = path.join(bundleRoot, source.directory, record.file), info = await lstat(file);
          if (!info.isFile() || info.isSymbolicLink()) throw fail('SKILL_SOURCE_CHANGED', 'Skill source changed during installation');
          const bytes = await readFile(file);
          if (hash(bytes) !== record.sha256) throw fail('SKILL_SOURCE_CHANGED', 'Skill source changed during installation');
          const destination = path.join(stage, record.file); await mkdir(path.dirname(destination), {recursive: true});
          await writeFile(destination, bytes, {mode: info.mode & 0o111 ? 0o755 : 0o644, flag: 'wx'});
        }
        // Staging may take time. Recheck both sides of the old-directory move
        // before publishing so concurrent user additions are never discarded.
        const beforePublish = await destinationTree(directory);
        if (beforePublish.unsafe || (beforePublish.snapshot?.sha256 || null) !== previous) throw fail('SKILL_TARGET_CHANGED', 'A Skill changed while staging; existing files were preserved');
        if (previous) {
          await rename(directory, backup); entry.moved = true;
          if ((await tree(backup))?.sha256 !== previous) throw fail('SKILL_TARGET_CHANGED', 'A Skill changed during replacement; its backup was preserved');
        }
        // mkdir is exclusive. Never rename a staged directory over a newly
        // created user directory. Publish SKILL.md last so catalogs cannot
        // discover a partially installed entry.
        await mkdir(directory); entry.created = true;
        const files = [...source.files].sort((a, b) => Number(a.file === 'SKILL.md') - Number(b.file === 'SKILL.md'));
        for (const record of files) {
          const destination = path.join(directory, record.file); await assertPathChain(path.dirname(destination));
          await mkdir(path.dirname(destination), {recursive: true});
          const bytes = await readFile(path.join(stage, record.file));
          await writeFile(destination, bytes, {flag: 'wx', mode: (await lstat(path.join(stage, record.file))).mode & 0o777});
          entry.copied.push(record);
        }
        if ((await tree(directory))?.sha256 !== source.sha256) throw fail('SKILL_TARGET_CHANGED', 'The published Skill was changed concurrently; user files were preserved');
      }
      const next = {...receipt, schemaVersion: 1, owner: receiptOwner, skillsHome: target.home, skills: {...receipt.skills}, updatedAt: new Date().toISOString()};
      for (const {source} of operations) next.skills[source.id] = {sha256: source.sha256, files: source.files};
      await atomicReceipt(target.receiptFile, next);
      for (const item of committed) if (item.backup) {
        try {
          if ((await tree(item.backup))?.sha256 === receipt.skills[item.id]?.sha256) await rm(item.backup, {recursive: true, force: true});
          else result.preserved.push({id: item.id, reason: 'previous-version-edited-during-install', backupDirectory: item.backup});
        } catch { result.preserved.push({id: item.id, reason: 'previous-version-backup-retained', backupDirectory: item.backup}); }
      }
      return result;
    } catch (error) {
      const conflicts = [];
      for (const item of [...committed].reverse()) {
        if (item.created) {
          const current = await destinationTree(item.directory);
          if (!current.unsafe && current.snapshot?.sha256 === recordsHash(item.copied)) {
            const retired = path.join(target.home, `.${item.id}.aiyou-rollback-${randomUUID()}`);
            await rename(item.directory, retired);
            if ((await tree(retired))?.sha256 === recordsHash(item.copied)) await rm(retired, {recursive: true, force: true});
            else { if (!await metadata(item.directory)) await rename(retired, item.directory); conflicts.push(item.id); }
          } else if (current.snapshot || current.unsafe) conflicts.push(item.id);
        }
        if (item.moved) {
          if (!await metadata(item.directory)) await rename(item.backup, item.directory);
          else conflicts.push(item.id);
        }
      }
      if (conflicts.length) throw Object.assign(fail('SKILL_ROLLBACK_CONFLICT', 'User edits were preserved; owned backups were retained for review'), {preserved: [...new Set(conflicts)]});
      throw error;
    } finally { for (const item of committed) await rm(item.stage, {recursive: true, force: true}).catch(() => {}); }
  };
  return dryRun ? apply() : locked(target.receiptFile, apply);
}

export function uninstallStandardSkills(options) {
  return uninstallBundle(options, STANDARD_SKILL_IDS);
}

async function uninstallBundle({skillsHome, receiptFile, receiptOwner = 'AIYOUcodex', dryRun = false} = {}, ids) {
  const target = destinationOptions({skillsHome, receiptFile});
  await assertPathChain(target.home); await assertPathChain(path.dirname(target.receiptFile));
  if (!await metadata(target.receiptFile)) return {...summary(target.receiptFile), removed: []};
  const apply = async () => {
    const receipt = await receiptAt(target.receiptFile, ids), result = summary(target.receiptFile), operations = [];
    assertReceiptScope(receipt, target, receiptOwner);
    result.removed = [];
    for (const id of ids) {
      const directory = path.join(target.home, id), current = await destinationTree(directory), previous = receipt.skills[id];
      if (!previous) { if (current.snapshot || current.unsafe) result.preserved.push({id, reason: 'unmanaged-existing-skill'}); continue; }
      if (!current.snapshot && !current.unsafe) { result.missing.push(id); continue; }
      if (current.unsafe || current.snapshot.sha256 !== previous.sha256) { result.preserved.push({id, reason: 'user-modified-skill'}); continue; }
      operations.push({id, directory, sha256: previous.sha256}); result.removed.push(id);
    }
    result.changed = operations.length > 0;
    if (dryRun || !operations.length) return result;
    const retired = [];
    try {
      for (const operation of operations) {
        const current = await destinationTree(operation.directory);
        if (current.unsafe || current.snapshot?.sha256 !== operation.sha256) throw fail('SKILL_TARGET_CHANGED', 'A Skill changed during uninstall and was preserved');
        const backup = path.join(target.home, `.${operation.id}.aiyou-retired-${randomUUID()}`);
        await rename(operation.directory, backup); retired.push({...operation, backup});
        if ((await tree(backup))?.sha256 !== operation.sha256) throw fail('SKILL_TARGET_CHANGED', 'A Skill changed during uninstall and was preserved');
      }
      const next = {...receipt, skills: {...receipt.skills}, updatedAt: new Date().toISOString()};
      for (const item of retired) delete next.skills[item.id];
      await atomicReceipt(target.receiptFile, next);
    } catch (error) {
      const conflicts = [];
      for (const item of [...retired].reverse()) {
        if (!await metadata(item.directory)) await rename(item.backup, item.directory);
        else conflicts.push(item.id);
      }
      if (conflicts.length) throw Object.assign(fail('SKILL_ROLLBACK_CONFLICT', 'User edits and owned backups were preserved'), {preserved: conflicts});
      throw error;
    }
    for (const item of retired) {
      try {
        if ((await tree(item.backup))?.sha256 === item.sha256) await rm(item.backup, {recursive: true, force: true});
        else result.preserved.push({id: item.id, reason: 'previous-version-edited-during-uninstall', backupDirectory: item.backup});
      } catch { result.preserved.push({id: item.id, reason: 'previous-version-backup-retained', backupDirectory: item.backup}); }
    }
    return result;
  };
  return dryRun ? apply() : locked(target.receiptFile, apply);
}

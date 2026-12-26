import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {access, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const id = 'aiyou-previz';

async function fixture(t) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), 'preview skill ')));
  t.after(() => rm(home, {recursive: true, force: true}));
  const bundle = path.join(home, 'runtime');
  for (const source of ['lib/standard-skill-install.mjs', 'scripts/install-standard-skills.mjs', 'skills/' + id]) {
    await cp(path.join(root, source), path.join(bundle, source), {recursive: true});
  }
  const skills = path.join(home, '.agents', 'skills');
  const dest = path.join(skills, id);
  const config = path.join(home, 'isolated-profile');
  const theme = path.join(config, 'skills', 'aiyoucodex-theme-builder', 'SKILL.md');
  await mkdir(path.dirname(theme), {recursive: true});
  await writeFile(theme, 'existing theme');
  const sync = async (...args) => {
    const {stdout} = await run(process.execPath, [path.join(bundle, 'scripts/install-standard-skills.mjs'), ...args], {
      cwd: bundle, env: {HOME: home, USERPROFILE: home, CODEX_HOME: config, SystemRoot: process.env.SystemRoot},
    });
    return JSON.parse(stdout);
  };
  return {sync, home, skills, dest, theme, source: path.join(bundle, 'skills', id)};
}

test('fresh install and upgrades register the shared preview skill and leave the theme builder alone', async t => {
  const {sync, skills, dest, source, theme} = await fixture(t);
  assert.deepEqual((await sync('--dry-run')).installed, [id]);
  await assert.rejects(access(skills), {code: 'ENOENT'});
  assert.deepEqual((await sync()).installed, [id]);
  assert.deepEqual(await readFile(path.join(dest, 'SKILL.md')), await readFile(path.join(source, 'SKILL.md')));
  assert.deepEqual((await sync()).unchanged, [id]);
  await writeFile(path.join(source, 'scripts/direct.mjs'), 'updated');
  assert.deepEqual((await sync()).updated, [id]);
  assert.equal(await readFile(path.join(dest, 'scripts/direct.mjs'), 'utf8'), 'updated');
  assert.deepEqual((await sync('--uninstall')).removed, [id]);
  await assert.rejects(access(dest), {code: 'ENOENT'});
  assert.deepEqual((await sync('--uninstall')).removed, []);
  assert.equal(await readFile(theme, 'utf8'), 'existing theme');
});

test('an unmanaged skill with identical contents is never adopted', async t => {
  const {sync, dest, source} = await fixture(t);
  await cp(source, dest, {recursive: true});
  assert.equal((await sync()).preserved[0].reason, 'unmanaged-existing-skill');
  assert.deepEqual((await sync('--uninstall')).removed, []);
  await access(path.join(dest, 'SKILL.md'));
});

test('local additions and edits survive updates and removal', async t => {
  const {sync, dest} = await fixture(t);
  await sync();
  await writeFile(path.join(dest, 'notes.txt'), 'added');
  await writeFile(path.join(dest, 'SKILL.md'), 'edited');
  for (const args of [[], ['--uninstall']]) {
    assert.equal((await sync(...args)).preserved[0].reason, 'user-modified-skill');
  }
  assert.equal(await readFile(path.join(dest, 'notes.txt'), 'utf8'), 'added');
  assert.equal(await readFile(path.join(dest, 'SKILL.md'), 'utf8'), 'edited');
});

test('linked skills directories cannot redirect registration', async t => {
  const {sync, home, skills} = await fixture(t);
  const outside = path.join(home, 'other');
  await mkdir(outside);
  await mkdir(path.dirname(skills));
  await symlink(outside, skills, process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(sync(), /SKILL_UNSAFE_PATH/);
  await assert.rejects(access(path.join(outside, id)), {code: 'ENOENT'});
});

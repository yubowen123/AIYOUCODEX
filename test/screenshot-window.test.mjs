import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const run = promisify(execFile);
test('macOS picker, menu association, Z order, Retina, hover, click jitter and drag selection', {
  skip: process.platform !== 'darwin' && 'Requires AppKit',
  timeout: 120000,
}, async t => {
  const source = await readFile(new URL('../packaging/macos/ScreenshotMenu.swift', import.meta.url), 'utf8');
  const harness = await readFile(new URL('./helpers/screenshot-window.swift', import.meta.url), 'utf8');
  const entry = source.indexOf('let arguments = CommandLine.arguments');
  assert.ok(entry > 0);
  const dir = await mkdtemp(path.join(process.env.AIYOU_TEST_OUTPUT || os.tmpdir(), 'window-pick-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  await writeFile(path.join(dir, 'main.swift'), source.slice(0, entry) + harness);
  await run('/usr/bin/xcrun', ['swiftc','-target',(process.arch==='arm64'?'arm64':'x86_64')+'-apple-macos13.0','main.swift','-o','fixture'], {cwd:dir, timeout:100000});
  const {stdout} = await run(path.join(dir, 'fixture'), [], {cwd:dir, timeout:10000});
  assert.equal(stdout.trim(), 'PASS');
});

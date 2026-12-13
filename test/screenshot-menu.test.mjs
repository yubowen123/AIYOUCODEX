import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { createInstallPlan } from '../lib/install-config.mjs';

const execute = promisify(execFile);
const bridge = fileURLToPath(new URL('../scripts/snow-shot-capture.mjs', import.meta.url));

test('macOS plan starts the screenshot menu in the graphical user session', () => {
  const plan = createInstallPlan({ home: '/tmp/Example & Home', nodePath: '/custom/bin/node' });
  const { label, bundle, plistPath, launchPlist } = plan.screenshotMenu;
  assert.equal(label, 'com.yubowen.aiyoucodex-screenshot-menu');
  assert.equal(bundle, path.join(plan.launcherPath, 'Contents', 'Helpers', 'AIYOUcodex 截图.app'));
  assert.ok(plan.launcherScript.includes(plistPath));
  assert.match(launchPlist, /Example &amp; Home/);
  assert.match(launchPlist, /<key>LimitLoadToSessionType<\/key><string>Aqua<\/string>/);
  assert.ok(launchPlist.includes('/custom/bin/node'));
  assert.ok(launchPlist.includes(path.join('scripts', 'snow-shot-capture.mjs')));
});

test('the Snow Shot bridge opens a visible session, or signals that its service is disabled', {
  skip: process.platform === 'win32',
}, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aiyou-snow-shot-'));
  try {
    const server = path.join(directory, 'mock server');
    // This fixture rejects unexpected tool calls without capturing the screen.
    await writeFile(server + '.mjs', `
import assert from 'node:assert/strict';
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const disabled = process.argv[2] === 'disabled';
const expected = [
  ['snow_shot_mcp_status', {}, { reachable: !disabled, mcp_enabled: !disabled }],
  ['snow_shot_screenshot_begin', { presentation: 'visible' }, { ok: true, session_id: 'active' }],
  ['snow_shot_screenshot_state', { session_id: 'active' }, { ok: false }],
];
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: {} }));
  } else if (method === 'notifications/initialized') {
    console.log(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message' }));
  } else {
    const [name, args, data] = expected.shift();
    assert.equal(params.name, name);
    assert.deepEqual(params.arguments, args);
    if (disabled) assert.equal(name, 'snow_shot_mcp_status');
    appendFileSync(process.argv[1] + '.' + process.argv[2], name + '\\n');
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: { structuredContent: data } }));
  }
}
`);
    const writeServer = mode => writeFile(server, `#!/bin/sh\nexec '${process.execPath}' "$0.mjs" ${mode}\n`, { mode: 0o755 });
    await writeServer('enabled');
    await execute(process.execPath, [bridge, server], { timeout: 12000 });
    assert.equal(await readFile(server + '.mjs.enabled', 'utf8'),
      'snow_shot_mcp_status\nsnow_shot_screenshot_begin\nsnow_shot_screenshot_state\n');
    await writeServer('disabled');
    await assert.rejects(execute(process.execPath, [bridge, server], { timeout: 12000 }), { code: 2 });
    assert.equal(await readFile(server + '.mjs.disabled', 'utf8'), 'snow_shot_mcp_status\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

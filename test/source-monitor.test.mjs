import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createSourceMonitor } from "../lib/source-monitor.mjs";

test("idle health checks share validation, notice new themes and recover from partial writes", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "renderer-monitor-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, "source.js"), theme = path.join(root, "theme.js");
  await writeFile(source, "true");
  let loads = 0;
  const check = createSourceMonitor([source, theme], async () => {
    loads++;
    new Function(await readFile(source, "utf8"));
    if (loads === 2) await writeFile(theme, "replacement");
    return loads;
  }, { interval: 0 });
  assert.deepEqual(await Promise.all([check(), check()]), [1, 1]);
  assert.equal(await check(), 1);
  await writeFile(theme, "theme");
  assert.equal(await check(), null);
  assert.equal(await check(), 3);
  await writeFile(source, "(");
  assert.equal(await check(), null);
  await writeFile(source, "false");
  assert.equal(await check(), 5);
  assert.equal(await check(), 5);
});

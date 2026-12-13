import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PersistentAssetIndex } from "../vendor/codex-workspace-enhancer/asset-browser/persistent-asset-index.js";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "asset-stream-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "index.json");
  const project = { id: 'a"\\]图', name: "图像", folders: [root] };
  const rows = Array.from({ length: 700 }, (_, n) => ({
    id: String(n), preview: '中文🌊"\\[]{}:,'.repeat(100),
    metadata: { tags: ["", "a,b", 'q"uote', "\\", [1, null]], assets: [{ n }] },
  }));
  return { root, filePath, project, rows };
}

// A small test ceiling exercises the same failure as V8's string limit without
// allocating hundreds of MiB. Both the on-disk JSON and legacy format stay valid.
function limitSingleJson(t) {
  const { parse, stringify } = JSON;
  t.mock.method(JSON, "stringify", function (...args) {
    const result = stringify(...args);
    if (result?.length > 300_000) throw new RangeError("Invalid string length");
    return result;
  });
  t.mock.method(JSON, "parse", function (input, ...args) {
    if (input.length > 300_000) throw new RangeError("Invalid string length");
    return parse(input, ...args);
  });
  return { parse, stringify };
}

test("asset calibration writes and reopens a single oversized project without a full JSON string", async (t) => {
  const { filePath, project, rows } = await fixture(t);
  const { parse } = limitSingleJson(t);
  const index = new PersistentAssetIndex({ filePath });
  await index.replaceProject(project, rows, "t0");
  const next = new PersistentAssetIndex({ filePath });
  await next.patchProject(project, { upserts: [{ ...rows.at(-1), changed: true }] }, "t1");
  const assets = parse(await readFile(filePath, "utf8")).projects[project.id].assets;
  assert.equal(assets.length, rows.length);
  assert.deepEqual(assets.at(-1), { ...rows.at(-1), indexedAt: "t0", changed: true });
  assert.equal((await new PersistentAssetIndex({ filePath }).getProject(project.id)).revision, 2);
});

test("asset index streams legacy JSON with nested strings, BOM, numeric keys and multiple projects", async (t) => {
  const { filePath, project, rows } = await fixture(t);
  const projects = { [project.id]: { assets: rows, folders: project.folders }, "3": { folders: [], assets: [{ id: "b" }] } };
  await writeFile(filePath, "\uFEFF" + JSON.stringify({ schemaVersion: 1, projects }, null, 2));
  limitSingleJson(t);
  const index = new PersistentAssetIndex({ filePath });
  assert.deepEqual((await index.getProject(project.id)).assets, rows);
  assert.deepEqual((await index.getProject(project.id)).folders, project.folders);
  assert.deepEqual((await index.getProject("3")).assets, [{ id: "b" }]);
});

test("a corrupt streamed index and a late serialization failure both preserve the prior file", async (t) => {
  const { root, filePath, project, rows } = await fixture(t);
  const broken = '{"schemaVersion":1,"projects":{"p":{"assets":[' + rows.map(row => JSON.stringify(row)).join(",") + ',]}}}';
  await writeFile(filePath, broken);
  const index = new PersistentAssetIndex({ filePath });
  await assert.rejects(index.replaceProject(project, []));
  assert.equal(await readFile(filePath, "utf8"), broken);
  const original = '{"schemaVersion":1,"projects":{}}';
  await writeFile(filePath, original);
  await assert.rejects(index.replaceProject(project, [...rows, { id: "bad", impossible: 1n }]), /BigInt/);
  assert.equal(await readFile(filePath, "utf8"), original);
  assert.equal(await index.getProject(project.id), null);
  assert.deepEqual(await readdir(root), ["index.json"]);
});

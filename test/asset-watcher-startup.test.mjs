import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import path from "node:path";
import { RecoveringAssetWatchers } from "../vendor/codex-workspace-enhancer/asset-browser/asset-index-reconciliation.js";

test("startup calibration skips only synthetic attach scans, keeping real events and recovery", async (t) => {
  const first = path.resolve("first");
  const second = path.resolve("second");
  const added = path.resolve("added");
  const dirty = [];
  const changes = [];
  let firstInode = 1;
  const watchers = new RecoveringAssetWatchers({
    stat: async root => {
      // The first watcher is active while the second root is being attached.
      if (root === second && !watchers.handles.has(root)) {
        const watcher = watchers.handles.get(first).watcher;
        watcher.dispatch("change", "during.png");
        watcher.dispatch("rename", null);
      }
      return { dev: 1, ino: root === first ? firstInode : 2, isDirectory: () => true };
    },
    watch: (_root, _options, dispatch) => {
      const handle = new EventEmitter();
      handle.dispatch = dispatch;
      handle.close = () => handle.emit("close");
      return handle;
    },
    onChange: file => changes.push(file),
    onDirty: root => dirty.push(root),
  });
  t.after(() => watchers.closeAll());
  await watchers.reconcile([first, second], { startupCalibration: true });
  assert.deepEqual(dirty, [first], "keep the filename-less event, omit both synthetic attach scans");
  watchers.handles.get(second).watcher.dispatch("change", "after.png");
  assert.deepEqual(changes, [path.join(first, "during.png"), path.join(second, "after.png")]);

  dirty.length = 0;
  await watchers.reconcile([first, second, added]);
  assert.deepEqual(dirty, [added]);
  watchers.handles.get(first).watcher.emit("error", new Error("lost"));
  await watchers.reconcile([first, second, added]);
  assert.deepEqual(dirty, [added, first, first], "loss and recovery both require catch-up scans");
  firstInode++;
  await watchers.reconcile([first, second, added]);
  assert.deepEqual(dirty, [added, first, first, first], "a replaced root must be rescanned");
});

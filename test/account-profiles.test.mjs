import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {createAccountProfileStore} from "../lib/account-profiles.mjs";
import {modelAdapterEnabled} from "../lib/model-adapter-enabled.mjs";


test("five isolated profile paths preserve the legacy default and reject a sixth", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "账户 测试-"));
  try {
    const store = createAccountProfileStore({ home, localAppData: null });
    const initial = await store.read();
    assert.equal(initial.activeId, "default");
    assert.equal(initial.profiles[0].codexHome, path.join(home, ".codex"));
    const dataDir = process.platform === "darwin" ? ["Library", "Application Support"] :
      process.platform === "win32" ? ["AppData", "Local"] : [".config"];
    assert.equal(initial.profiles[0].userDataDir, path.join(home, ...dataDir, "Codex"));
    assert.equal(store.environmentFor(initial.profiles[0], {}).CODEX_SIDEBAR_TASKBOARD_DATA_DIR, undefined);
    const env = { CODEX_HOME: initial.profiles[0].codexHome, HOME: home, USERPROFILE: home, LOCALAPPDATA: path.join(home, "AppData", "Local") };
    assert.equal(await modelAdapterEnabled(env), false);
    let state = initial;
    for (let i = 0; i < 4; i += 1) {
      const added = await store.add({ expectedActiveId: state.activeId });
      state = added.state;
      assert.equal((await stat(added.profile.codexHome)).isDirectory(), true);
      assert.equal((await stat(added.profile.userDataDir)).isDirectory(), true);
      assert.notEqual(added.profile.codexHome, initial.profiles[0].codexHome);
      assert.notEqual(added.profile.userDataDir, initial.profiles[0].userDataDir);
      const environment = store.environmentFor(added.profile, {});
      assert.equal(environment.CODEX_HOME, added.profile.codexHome);
      assert.equal(environment.AIYOUCODEX_USER_DATA_DIR, added.profile.userDataDir);
      assert.ok(environment.CODEX_SIDEBAR_TASKBOARD_DATA_DIR.startsWith(added.profile.enhancerDataRoot));
    }
    await assert.rejects(store.add({ expectedActiveId: "default" }), /最多可添加 5 个账号/u);
    assert.equal(await modelAdapterEnabled(env), true);
    assert.equal(await modelAdapterEnabled({...env, AIYOUCODEX_MODEL_ROUTER_ENABLED: "0"}), false);
    assert.equal(await modelAdapterEnabled({...env, CODEX_CLI_PATH: "external"}), false);
    const second = state.profiles[1];
    state = await store.activate({ id: second.id, expectedActiveId: "default" });
    assert.equal(state.activeId, second.id);
    await assert.rejects(store.activate({ id: "default", expectedActiveId: "default" }), /当前账号已变化/u);
    const parsed = JSON.parse(await readFile(store.paths.registryPath, "utf8"));
    assert.equal(parsed.profiles.length, 5);
    assert.equal(JSON.stringify(parsed).includes("auth.json"), false);
    if (process.platform !== "win32") assert.equal((await stat(store.paths.registryPath)).mode & 0o777, 0o600);
  } finally { await rm(home, { recursive: true, force: true }); }
});

import assert from "node:assert/strict";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import { isPrivateConfigPath } from "../scripts/verify-public-boundary.mjs";
import { findNpmCli } from "../scripts/setup-claude-dependencies.mjs";

const projectRoot = path.resolve(".");
const macOnly = { skip: process.platform !== "darwin" };
// Reuse the populated package cache without sharing the isolated Codex profile.
const dependencyCache = process.env.npm_config_cache || path.join(os.homedir(), ".npm");

test("public installer copies a portable runtime and activates it under the current user", macOnly, async () => {
  const testHome = await mkdtemp(path.join(os.tmpdir(), "codex-sidebar-public-install-"));
  const installDir = path.join(testHome, "Library", "Application Support", "Codex Sidebar Enhancer");
  try {
    const result = spawnSync("/bin/bash", ["install.sh"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: testHome,
        npm_config_cache: dependencyCache,
        npm_config_prefer_offline: "true",
        CODEX_HOME: path.join(testHome, ".codex"),
        CODEX_SIDEBAR_SOURCE_DIR: projectRoot,
        CODEX_SIDEBAR_INSTALL_DIR: installDir,
        CODEX_SIDEBAR_NODE: process.execPath,
        CODEX_SIDEBAR_SKIP_LAUNCHCTL: "1",
        CODEX_SIDEBAR_SKIP_OPEN: "1",
      },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /AIYOUcodex installed/);
    const previewSkill = path.join(testHome, ".agents", "skills", "aiyou-previz");
    await access(path.join(previewSkill, "SKILL.md"));
    await access(path.join(previewSkill, "scripts", "direct.mjs"));
    await access(path.join(testHome, "Applications", "AIYOUcodex.app"));
    if (spawnSync("/usr/bin/xcode-select", ["-p"]).status === 0) {
      const helper = path.join(testHome, "Applications", "AIYOUcodex.app", "Contents", "Helpers", "AIYOUcodex 截图.app");
      const signature = spawnSync("/usr/bin/codesign", ["--verify", helper], { encoding: "utf8" });
      assert.equal(signature.status, 0, signature.stderr);
      await access(path.join(testHome, "Library", "LaunchAgents", "com.yubowen.aiyoucodex-screenshot-menu.plist"));
    }
    await access(path.join(installDir, "scripts", "injector.mjs"));
    await access(path.join(installDir, "scripts", "runtime.mjs"));
    await access(path.join(installDir, "lib", "conversation-folders.mjs"));
    const hooks = JSON.parse(await readFile(path.join(testHome, ".codex", "hooks.json"), "utf8"));
    assert.ok(hooks.hooks.UserPromptSubmit[0].hooks[0].command.includes(installDir));
    await access(path.join(installDir, "inject", "conversation-preview.user.js"));
    await access(path.join(installDir, "inject", "claude-code.user.js"));
    for (const file of [
      "inject/settings-hub.user.js",
      "inject/account-sessions.user.js", "inject/account-strip.user.js",
      "lib/account-profiles.mjs", "lib/execution-accounts.mjs", "lib/execution-router.mjs", "lib/execution-worker.mjs",
      "scripts/renderer-manifest.mjs",
      "scripts/model-service-auth.mjs",
      ...["catalog", "registry", "http"].map(name => `lib/model-services/${name}.mjs`),
      ...["index.html", "app.js", "style.css"].map(name => `model-services/public/${name}`),
    ]) await access(path.join(installDir, file));
    await access(path.join(installDir, "plugins", "moke-aigc", ".mcp.json"));
    // CI and a fresh desktop may not have a plugin-capable Codex CLI yet.
    // The portable plugin must ship either way; registration is deferred explicitly.
    if (/"status":\s*"requires-codex-cli"/.test(result.stdout)) {
      assert.match(result.stdout, /Install a Codex CLI with plugin support/);
    } else {
      const installedConfig = await readFile(path.join(testHome, ".codex", "config.toml"), "utf8");
      assert.match(installedConfig, /\[plugins\."moke-aigc@aiyoucodex-bundled"\]\s*enabled = true/);
    }
    if (await findNpmCli()) {
      await access(path.join(installDir, "node_modules", "@anthropic-ai", "claude-agent-sdk", "package.json"));
      await access(path.join(installDir, "node_modules", "smol-toml", "package.json"));
    }
    await access(path.join(installDir, "vendor", "codex-taskboard", "dist", "web", "index.html"));
    await access(path.join(installDir, "vendor", "codex-taskboard", "server", "index.mjs"));
    await access(path.join(installDir, "vendor", "codex-taskboard", "inject", "codex-taskboard.user.js"));
    const taskboardManifest = JSON.parse(await readFile(
      path.join(installDir, "vendor", "codex-taskboard", "VERSION.json"),
      "utf8",
    ));
    assert.equal(taskboardManifest.version, "0.2.0-codexoptimiz.20260831");
    assert.equal(taskboardManifest.snapshotSource, "019fe64a-ace1-7793-92aa-4d91195005ec");
    const publicRuntime = [
      await readFile(path.join(installDir, "scripts", "injector.mjs"), "utf8"),
      await readFile(path.join(installDir, "inject", "conversation-preview.user.js"), "utf8"),
    ].join("\n");
    assert.match(publicRuntime, /readManagedShortcuts\(\)/,
      "the public runtime must keep loading normalized shortcuts from the external local profile");
    const installedPaths = await readdir(installDir, { recursive: true });
    assert.deepEqual(installedPaths.filter(isPrivateConfigPath).filter(relative =>
      relative !== ".aiyoucodex-private" && relative !== ".aiyoucodex-private/bundled-plugins"
      && !relative.startsWith(".aiyoucodex-private/bundled-plugins/")), [],
      "source private profiles must not be copied; only generated native plugin configuration is allowed");
    assert.match(publicRuntime, /HIDDEN_SHORTCUT_NAMES = new Set\(\)/,
      "The public UI must expose every native shortcut, including bundled project management");
    const plistPath = path.join(testHome, "Library", "LaunchAgents", "com.yubowen.codex-sidebar-enhancer.plist");
    const plist = await readFile(plistPath, "utf8");
    assert.match(plist, new RegExp(installDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(plist, /scripts\/runtime\.mjs/);
    assert.doesNotMatch(plist, /\/Users\/yubowen/);
    await assert.rejects(access(path.join(installDir, ".git")));
    await assert.rejects(access(path.join(installDir, "codex-folder-switcher-verification.png")));
    const previousRuntime = await readFile(path.join(installDir, "scripts", "runtime.mjs"), "utf8");
    const mechaCss = path.join("themes", "mecha-control", "customization.css");
    const bundledCss = await readFile(path.join(projectRoot, mechaCss));
    await writeFile(path.join(installDir, mechaCss), "/* CSS from the earlier installed release */\n");
    const personalMedia = path.join("themes", "personal-media.marker");
    await writeFile(path.join(installDir, personalMedia), "personal");
    // Simulate upgrading from a release that did not register the preview skill.
    await rm(previewSkill, { recursive: true });
    await rm(path.join(testHome, ".agents", "skills", ".aiyoucodex-previz.json"));
    const upgraded = spawnSync("/bin/bash", ["install.sh"], {
      cwd: projectRoot, encoding: "utf8", env: { ...process.env, HOME: testHome, CODEX_HOME: path.join(testHome, ".codex"),
        npm_config_cache: dependencyCache, npm_config_prefer_offline: "true",
        CODEX_SIDEBAR_SOURCE_DIR: projectRoot, CODEX_SIDEBAR_INSTALL_DIR: installDir,
        CODEX_SIDEBAR_NODE: process.execPath, CODEX_SIDEBAR_SKIP_LAUNCHCTL: "1", CODEX_SIDEBAR_SKIP_OPEN: "1" },
    });
    assert.equal(upgraded.status, 0, upgraded.stderr);
    await access(path.join(previewSkill, "SKILL.md"));
    assert.deepEqual(await readFile(path.join(installDir, mechaCss)), bundledCss);
    assert.equal(await readFile(path.join(installDir, personalMedia), "utf8"), "personal");
    const backups = (await readdir(path.dirname(installDir))).filter((name) => name.startsWith(".codex-sidebar-enhancer-previous-"));
    assert.equal(backups.length, 1, "An update must retain the previous runtime until live acceptance");
    assert.equal(await readFile(path.join(path.dirname(installDir), backups[0], "scripts", "runtime.mjs"), "utf8"), previousRuntime);
  } finally {
    await rm(testHome, { recursive: true, force: true });
  }
});

test("public uninstaller removes only the installed runtime, LaunchAgent, launcher, and logs", macOnly, async () => {
  const testHome = await mkdtemp(path.join(os.tmpdir(), "codex-sidebar-public-uninstall-"));
  const installDir = path.join(testHome, "Library", "Application Support", "Codex Sidebar Enhancer");
  const sharedEnv = {
    ...process.env,
    HOME: testHome,
    npm_config_cache: dependencyCache,
    npm_config_prefer_offline: "true",
    CODEX_HOME: path.join(testHome, ".codex"),
    CODEX_SIDEBAR_SOURCE_DIR: projectRoot,
    CODEX_SIDEBAR_INSTALL_DIR: installDir,
    CODEX_SIDEBAR_NODE: process.execPath,
    CODEX_SIDEBAR_SKIP_LAUNCHCTL: "1",
    CODEX_SIDEBAR_SKIP_OPEN: "1",
  };
  try {
    const installed = spawnSync("/bin/bash", ["install.sh"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: sharedEnv,
    });
    assert.equal(installed.status, 0, installed.stderr);

    const removed = spawnSync("/bin/bash", ["uninstall.sh"], {
      cwd: projectRoot,
      encoding: "utf8",
      env: sharedEnv,
    });
    assert.equal(removed.status, 0, removed.stderr);
    assert.match(removed.stdout, /AIYOUcodex uninstalled/);
    await assert.rejects(access(path.join(testHome, ".agents", "skills", "aiyou-previz")), { code: "ENOENT" });
    const remainingHooks = JSON.parse(await readFile(path.join(testHome, ".codex", "hooks.json"), "utf8"));
    assert.deepEqual(remainingHooks.hooks, {}, "Uninstall must not leave dangling native command handlers");
    await assert.rejects(access(installDir));
    await assert.rejects(access(path.join(testHome, "Library", "LaunchAgents", "com.yubowen.codex-sidebar-enhancer.plist")));
    await assert.rejects(access(path.join(testHome, "Library", "LaunchAgents", "com.yubowen.aiyoucodex-screenshot-menu.plist")));
    await assert.rejects(access(path.join(testHome, "Applications", "AIYOUcodex.app")));
    await assert.rejects(access(path.join(testHome, "Applications", "Codex Sidebar Enhancer.app")));
    await assert.rejects(access(path.join(testHome, "Library", "Logs", "CodexSidebarEnhancer")));
  } finally {
    await rm(testHome, { recursive: true, force: true });
  }
});

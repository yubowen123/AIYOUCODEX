import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

test("public package contains every managed runtime and excludes local-only output", () => {
  const packageMetadata = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(packageMetadata.name, "aiyoucodex");
  assert.match(packageMetadata.description, /^AIYOUcodex\b/);
  const result = JSON.parse(execFileSync(npm, ["pack", "--dry-run", "--json"], {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32",
  }))[0];
  const files = new Set(result.files.map((entry) => entry.path));
  const taskboardIndex = readFileSync(path.join(root, "vendor/codex-taskboard/dist/web/index.html"), "utf8");
  const taskboardEntry = taskboardIndex.match(/src="(?:\.\/|\/)assets\/([^"]+\.js)"/)?.[1];
  assert.ok(taskboardEntry, "built Taskboard entry script must be referenced by index.html");
  const previz = "vendor/previz-codex/dist";
  const previzIndex = readFileSync(path.join(root, previz, "index.html"), "utf8");
  const previzAssets = [...previzIndex.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map(match => match[1]);
  assert.ok(previzAssets.some(name => name.endsWith(".js")), "Previsualization entry script is missing");
  // Include lazy-loaded chunks, scenes, decoder data and canvas resources.
  function runtimeFiles(directory) {
    return readdirSync(path.join(root, directory), { withFileTypes: true })
      .filter(entry => !["node_modules", ".DS_Store"].includes(entry.name))
      .flatMap(entry => {
        const name = directory + "/" + entry.name;
        return entry.isDirectory() ? runtimeFiles(name) : [name];
      });
  }
  const required = [
    "skills/aiyou-previz/SKILL.md",
    "skills/aiyou-previz/scripts/direct.mjs",
    "lib/previz-runtime.mjs",
    "lib/previz-embed.mjs",
    "inject/previz-workspace.user.js",
    ...["codex", "dispatch", "plan", "model"].map(name => `lib/previz-stage/${name}.mjs`),
    ...previzAssets.map(name => `${previz}/${name}`),
    `${previz}/draco/draco_decoder.wasm`,
    ...runtimeFiles(previz),
    ...["controller", "runtime", "embed", "credentials", "llm"].map(name => `lib/canvas-${name}.mjs`),
    "inject/canvas-workspace.user.js",
    "plugins/aiyou-canvas/plugin.json",
    "plugins/aiyou-canvas/.codex-plugin/plugin.json",
    "plugins/aiyou-canvas/.mcp.json",
    "plugins/aiyou-canvas/mcp.json",
    "plugins/aiyou-canvas/server/index.mjs",
    "plugins/aiyou-canvas/server/controller-client.mjs",
    "plugins/aiyou-canvas/skills/canvas-workspace/SKILL.md",
    "vendor/aiyou-canvas/host/controller.mjs",
    "vendor/aiyou-canvas/workspace/index.html",
    "vendor/aiyou-canvas/aiyou/vendor/aiyouplus-canvas/public/assets/canvas.js",
    ...runtimeFiles("vendor/aiyou-canvas"),
    "inject/conversation-preview.user.js",
    "inject/account-sessions.user.js", "inject/account-strip.user.js", "inject/token-activity.user.js",
    "lib/token-activity.mjs", "lib/token-activity-index.mjs",
    "inject/openchatcut.user.js",
    "inject/settings-hub.user.js",
    "scripts/renderer-manifest.mjs",
    "scripts/model-service-auth.mjs",
    ...["catalog", "registry", "http"].map(name => `lib/model-services/${name}.mjs`),
    ...["index.html", "app.js", "style.css"].map(name => `model-services/public/${name}`),
    "lib/app-lifecycle.mjs",
    "lib/laya-document-search.mjs",
    "lib/skill-search.mjs",
    "lib/renderer-source.mjs",
    "lib/native-startup.mjs",
    "lib/model-adapter-enabled.mjs",
    "scripts/check-first-launch.mjs",
    "lib/codex-model-proxy.mjs",
    "lib/codex-model-router.mjs",
    'lib/account-profiles.mjs', 'lib/execution-accounts.mjs', 'lib/execution-router.mjs', 'lib/execution-worker.mjs',
    "lib/deepseek-settings.mjs",
    "lib/deepseek-config.mjs",
    "models/deepseek-flash.json",
    "scripts/deepseek-auth.mjs",
    "scripts/codex-model-proxy.mjs",
    "scripts/laya-search-worker.py",
    "vendor/codex-workspace-enhancer/asset-browser/asset-library-search.js",
    "lib/openchatcut-background.mjs",
    "lib/openchatcut-process.mjs",
    "inject/agent-workspace.user.js",
    "docs/AGENT-WORKSPACE.md",
    ...["discovery", "conversations", "session-import", "workspace"].map(name => `lib/agent-${name}.mjs`),
    "lib/openchatcut-controller.mjs",
    "lib/openchatcut-install.mjs",
    "lib/openchatcut-import.mjs",
    "lib/openchatcut-mcp.mjs",
    "lib/openchatcut-embed.mjs",
    "lib/openchatcut-settings.mjs",
    "lib/openchatcut-routing-hook.mjs",
    "lib/bundled-plugin-install.mjs",
    "scripts/install-bundled-plugins.mjs",
    "plugins/.agents/plugins/marketplace.json",
    "plugins/openchatcut/.codex-plugin/plugin.json",
    "plugins/openchatcut/.mcp.json",
    "plugins/openchatcut/server/index.mjs",
    "plugins/openchatcut/server/movie.mjs",
    "lib/theme-media.mjs",
    "lib/movie-workspace.mjs",
    "vendor/aiyoumovie/engine.cjs",
    "vendor/aiyoumovie/renderer/app.js",
    "plugins/openchatcut/server/controller-client.mjs",
    "plugins/openchatcut/skills/edit-video/SKILL.md",
    "plugins/openchatcut/skills/edit-video/references/workflows.md",
    "scripts/runtime.mjs",
    "lib/macos-screenshot-menu.mjs",
    "scripts/snow-shot-capture.mjs",
    "packaging/macos/ScreenshotMenu.swift",
    "windows/screenshot-menu.ps1",
    "windows/ScreenshotShortcut.cs",
    "windows/ScreenshotEditor.cs",
    "windows/ScreenshotOcr.ps1",
    "lib/screenshot-translation.mjs",
    "scripts/screenshot-translate.mjs",
    "scripts/screenshot-translate.py",
    "scripts/reset-announcements.mjs",
    "lib/reset-announcements.mjs",
    "lib/reset-monitor.mjs",
    "lib/reset-monitor-store.mjs",
    "lib/reset-monitor-worker.mjs",
    "lib/reset-monitor-service.mjs",
    "lib/reset-classifier.mjs",
    "lib/reset-analysis.mjs",
    "lib/reset-forecast-ledger.mjs",
    "lib/reset-translation.mjs",
    "scripts/reset-monitor-worker.mjs",
    "scripts/install-reset-monitor.mjs",
    "lib/reset-rss.mjs",
    "docs/RESET-MONITOR.md",
    ...["index.html", "app.js", "style.css"].map(name => `model-arena/public/${name}`),
    ...["catalog", "providers", "local-extension", "media", "service", "http"].map(name => `lib/model-arena/${name}.mjs`),
    "vendor/codex-taskboard/VERSION.json",
    "vendor/codex-taskboard/dist/web/index.html",
    `vendor/codex-taskboard/dist/web/assets/${taskboardEntry}`,
    "vendor/codex-workspace-enhancer/asset-browser/asset-library-filter.js",
    "vendor/codex-workspace-enhancer/asset-browser/image-dimensions.js",
    "vendor/codex-workspace-enhancer/asset-browser/asset-scan-coordinator.js",
    "vendor/codex-workspace-enhancer/asset-browser/persistent-asset-index.js",
    "vendor/codex-workspace-enhancer/asset-browser/codex-prompt-associations.js",
    "vendor/codex-workspace-enhancer/asset-browser/codex-production-project-sync.js",
    "vendor/codex-workspace-enhancer/asset-browser/server.js",
    "vendor/codex-workspace-enhancer/asset-console/public/index.html",
    "vendor/codex-workspace-enhancer/asset-console/public/asset-metadata-ui.js",
    "install.sh",
    "install.ps1",
    "uninstall.sh",
    "uninstall.ps1",
  ];

  assert.deepEqual(required.filter((entry) => !files.has(entry)), []);
  assert.equal([...files].some((entry) => entry.startsWith("output/")), false);
  assert.equal([...files].some((entry) => entry.includes("node_modules/")), false);
});

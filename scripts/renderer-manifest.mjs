import { optionalRenderer } from '../lib/renderer-source.mjs';
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { readOptionalThemeSource } from "../lib/theme-package.mjs";

// The loader, source watcher and strict health check must agree on both order
// and separators. The optional theme runs last, after the settings owner exists.
export function rendererFiles(root) {
  return ["conversation-preview", "account-sessions", "account-strip", "claude-code", "agent-workspace", "openchatcut", "canvas-workspace", "previz-workspace", "settings-hub", "token-activity"]
    .map(name => path.join(root, "inject", name + ".user.js"));
}

export async function readRendererSource(root, readTheme = readOptionalThemeSource) {
  const [core, sessions, strip, ...others] = rendererFiles(root);
  const read = file => readFile(file, 'utf8');
  async function optional(id, load) {
    try { return optionalRenderer(id, await load()); }
    catch { return optionalRenderer(id); }
  }
  // The account facade depends on its client. Either install both or skip both.
  const parts = await Promise.all([
    ';window.__AIYOUCODEX_RENDERER_FAILURES__=[];',
    read(core),
    optional('account-strip', async () => (await Promise.all([read(sessions),read(strip)])).join('\n')),
    ...others.map(file => optional(path.basename(file,'.user.js'), () => read(file))),
    optional('theme', () => readTheme(root)),
  ]);
  return parts.join('\n');
}

export function rendererSourceHash(source, shortcuts) {
  return createHash("sha256").update(source).update(JSON.stringify(shortcuts)).digest("hex");
}

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { readOptionalThemeSource } from "../lib/theme-package.mjs";

// The loader, source watcher and strict health check must agree on both order
// and separators. The optional theme runs last, after the settings owner exists.
export function rendererFiles(root) {
  return ["conversation-preview", "account-sessions", "account-strip", "claude-code", "agent-workspace", "openchatcut", "settings-hub"]
    .map(name => path.join(root, "inject", name + ".user.js"));
}

export async function readRendererSource(root, readTheme = readOptionalThemeSource) {
  const parts = await Promise.all([
    ...rendererFiles(root).map(file => readFile(file, "utf8")),
    readTheme(root),
  ]);
  return parts.join("\n");
}

export function rendererSourceHash(source, shortcuts) {
  return createHash("sha256").update(source).update(JSON.stringify(shortcuts)).digest("hex");
}

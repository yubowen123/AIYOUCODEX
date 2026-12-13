import { fileURLToPath } from "node:url";
import { registerBundledThemes } from "../lib/bundled-theme-install.mjs";

// Resolve the staged payload independently of the caller's working directory.
const installed = await registerBundledThemes(fileURLToPath(new URL("../", import.meta.url)));
process.stdout.write(JSON.stringify({ installed }) + "\n");

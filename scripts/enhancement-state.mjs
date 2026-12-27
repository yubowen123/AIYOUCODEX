#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { isEnhancementEnabled, setEnhancementEnabled } from '../lib/enhancement-state.mjs';
import { modelAdapterEnabled } from '../lib/model-adapter-enabled.mjs';
const action = process.argv[2];
if (action === 'enable') {
  await setEnhancementEnabled(true);
  // Older macOS and Windows launchers also run this before focusing a live
  // desktop. A monitor failure must never prevent the native host opening.
  try {
    const { startResetMonitor } = await import('../lib/reset-monitor-service.mjs');
    await startResetMonitor({ installDir: fileURLToPath(new URL('../', import.meta.url)) });
  } catch (error) { console.error(`[reset-monitor] startup skipped: ${error.message}`); }
}
else if (action === 'status') process.exitCode = await isEnhancementEnabled() ? 0 : 2;
else if (action === 'model-adapter') process.exitCode = await modelAdapterEnabled() ? 0 : 2;
else throw new Error('Usage: enhancement-state.mjs enable|status|model-adapter');

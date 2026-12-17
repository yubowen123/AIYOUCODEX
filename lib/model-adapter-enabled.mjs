import {createDeepSeekSettingsController} from './deepseek-settings.mjs';

// Use the vendor's default daemon/CLI for a new profile. A configured
// optional model (or explicit preference) opts into the adapter on launch.
export async function modelAdapterEnabled(env = process.env) {
  if (env.AIYOUCODEX_MODEL_ROUTER_ENABLED === '0' || env.CODEX_CLI_PATH) return false;
  if (env.AIYOUCODEX_MODEL_ROUTER_ENABLED === '1') return true;
  try {
    const {hasExecutionProfiles}=await import('./account-profiles.mjs');
    if(await hasExecutionProfiles(env))return true;
  } catch {} // Older minimal installers can still use the native login.
  try {
    const settings = createDeepSeekSettingsController({env});
    return (await settings.request({action:'snapshot'})).configured === true;
  } catch { return false; }
}

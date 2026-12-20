/* Hot-reload decoration without interrupting Codex or its running tasks. */
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const rootOption = process.argv.indexOf('--runtime-root');
const root = rootOption === -1 ? path.dirname(here) : process.argv[rootOption + 1];
const { readTargets, selectMainCodexTargets, connectCodexTarget } = await import(path.join(root, 'scripts/cdp-client.mjs'));
const {
  guardEnhancementSource, isEnhancementEnabled, ENHANCEMENT_TEARDOWN_EXPRESSION,
  ENHANCEMENT_RESUME_EXPRESSION,
} = await import(path.join(root, 'lib/enhancement-state.mjs'));
const { themeCatalogActivationSource, registerRendererSource, evaluateRendererSource, removeRendererScripts } =
  await import(path.join(root, 'lib/renderer-source.mjs'));

const { readCompactTheme } = await import(pathToFileURL(path.join(root,'lib/theme-media.mjs')));
const themeFile = path.join(root, 'themes/active-theme.js');
const frameFile = path.join(root, 'themes/frame-theme.js');
const taskboardOrigins = ['http://127.0.0.1:47823', 'http://localhost:47823'];
const assetOrigin = 'https://web-sandbox.oaiusercontent.com';
const managedOrigins = new Set(['app://-', assetOrigin, ...taskboardOrigins]);
const sessions = new Map();
let bundle;
let stopped = false;

function managedIframe(target) {
  if (target.type !== 'iframe') return false;
  try {
    const url = new URL(target.url);
    if (url.origin === assetOrigin) {
      return /^\/__codex_asset_console__\/[a-f0-9]{32,128}\/(?:model-arena\/)?(?:index\.html)?$/i.test(url.pathname);
    }
    return taskboardOrigins.includes(url.origin) && ['/', '/index.html'].includes(url.pathname);
  } catch { return false; }
}

async function readBundle() {
  const [theme, frame] = await Promise.all([
    stat(themeFile), stat(frameFile).catch(error => { if (error.code !== 'ENOENT') throw error; }),
  ]);
  const stamp = `${theme.mtimeMs}:${theme.size}:${frame?.mtimeMs}:${frame?.size}`;
  if (bundle?.stamp === stamp) return bundle;
  const [themeSource, frameSource] = await Promise.all([
    readCompactTheme(root), frame ? readFile(frameFile, 'utf8') : '',
  ]);
  new Function(themeSource);
  new Function(frameSource);
  const hash = JSON.stringify(createHash('sha256').update(themeSource).update(frameSource).digest('hex'));
  const main = guardEnhancementSource(`if (window.top === window) {
    ${themeCatalogActivationSource(themeSource)}
    window.__AIYOUCODEX_THEME_WORKER_HASH__ = ${hash};
  }`);
  const frames = guardEnhancementSource(`if (window.top !== window && window.__AIYOUCODEX_FRAME_WORKER_HASH__ !== ${hash}) {
    ${frameSource}
    window.__AIYOUCODEX_FRAME_WORKER_HASH__ = ${hash};
  }`);
  bundle = { stamp, hash, main, frames };
  return bundle;
}

async function syncTarget(target, sources) {
  let session = sessions.get(target.id);
  if (!session) {
    const client = await connectCodexTarget(target);
    session = { client, identifiers: [], hash: null, contexts: new WeakMap() };
    sessions.set(target.id, session);
    await client.send('Page.enable');
    await client.send('Runtime.enable');
  }
  const { client } = session;
  const isFrame = managedIframe(target);
  // The main owner approves the current document. A reconnect or another
  // window's settings must not re-enable a window in native recovery.
  if (!isFrame && !await client.evaluate("location.protocol !== 'app:' || (window.__aiyouNativeStartup?.ready && !window.__aiyouNativeStartup.paused && !!window.__codexConversationPreviewInjection__)")) return;
  const sentinel = isFrame ? '__AIYOUCODEX_FRAME_WORKER_HASH__' : '__AIYOUCODEX_THEME_WORKER_HASH__';
  if (session.hash !== sources.hash) {
    const frameScript = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: sources.frames });
    const identifiers = [frameScript.identifier];
    try {
      if (!isFrame) identifiers.push(...await registerRendererSource(client, sources.main));
    } catch (error) {
      await removeRendererScripts(client, identifiers);
      throw error;
    }
    await removeRendererScripts(client, session.identifiers, { except: identifiers });
    session.identifiers = identifiers;
    session.hash = sources.hash;
  }
  if (await client.evaluate(`window.${sentinel} !== ${sources.hash}`)) {
    if (!await isEnhancementEnabled()) return;
    await client.evaluate(ENHANCEMENT_RESUME_EXPRESSION);
    if (isFrame) await client.evaluate(sources.frames);
    else await evaluateRendererSource(client, sources.main);
    if (await client.evaluate(`window.${sentinel} === ${sources.hash}`)) {
      console.log(isFrame ? 'Frame palette applied' : 'Theme decoration applied', target.id);
    }
  }
  for (const context of client.executionContexts.values()) {
    if (isFrame || !context.auxData?.isDefault || !managedOrigins.has(context.origin)
        || session.contexts.get(context) === sources.hash) continue;
    const result = await client.send('Runtime.evaluate', { expression: sources.frames, contextId: context.id });
    if (!result.exceptionDetails) session.contexts.set(context, sources.hash);
  }
}

for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => {
  stopped = true;
  for (const { client } of sessions.values()) client.close();
});

while (!stopped) {
  try {
    if (!await isEnhancementEnabled()) {
      for (const { client, identifiers } of sessions.values()) {
        await removeRendererScripts(client, identifiers);
        await client.evaluate(ENHANCEMENT_TEARDOWN_EXPRESSION).catch(() => {});
        client.close();
      }
      sessions.clear();
    } else {
      const sources = await readBundle();
      const inventory = await readTargets();
      const targets = [...selectMainCodexTargets(inventory), ...inventory.filter(managedIframe)];
      const ids = new Set(targets.map(target => target.id));
      for (const [id, session] of sessions) {
        if (ids.has(id)) continue;
        session.client.close();
        sessions.delete(id);
      }
      for (const target of targets) {
        if (stopped) break;
        try {
          await syncTarget(target, sources);
        } catch (error) {
          const session = sessions.get(target.id);
          if (session) {
            await removeRendererScripts(session.client, session.identifiers);
            session.client.close();
            sessions.delete(target.id);
          }
          if (!stopped) console.error('Theme attach deferred:', error.message);
        }
      }
    }
  } catch (error) {
    if (!stopped) console.error('Theme service waiting:', error.message);
  }
  if (!stopped) await new Promise(resolve => setTimeout(resolve, 1500));
}

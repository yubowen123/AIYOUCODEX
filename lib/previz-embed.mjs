import { ASSET_CONSOLE_EMBED_ORIGIN, assetConsoleEmbedPrefix } from './asset-console-embed.mjs';

export const PREVIZ_BASE = '/aiyoucodex-previz/';
const MAX_BODY = 24 * 1024 * 1024;
const STATIC_PATH = /^\/(?:assets|scenes|draco)\/[A-Za-z0-9_-][A-Za-z0-9_.-]*$/u;
const RUN_ID = '[A-Za-z0-9_.-]{1,180}';
const RUN_PATH = new RegExp('^/agent/runs/' + RUN_ID + '/(poll|cancel|results/' + RUN_ID + ')$', 'u');
const SESSION_PATH = new RegExp('^/agent/sessions/' + RUN_ID + '/run$', 'u');
const CSP = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "connect-src 'self'",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "media-src 'self' blob: data:",
  "worker-src 'self' blob:", "font-src 'self'", "frame-src 'none'", "form-action 'none'", "base-uri 'none'",
].join('; ');

export function previzEmbedRoute(raw, { token, method = 'GET' } = {}) {
  let url;
  try { url = new URL(raw); } catch { return null; }
  const prefix = assetConsoleEmbedPrefix(token) + PREVIZ_BASE.slice(1);
  if (url.origin !== ASSET_CONSOLE_EMBED_ORIGIN || url.username || url.password || !url.pathname.startsWith(prefix)) return null;
  const route = '/' + url.pathname.slice(prefix.length);
  if (method === 'GET' && (route === '/' || route === '/index.html' || STATIC_PATH.test(route))) return route + url.search;
  if (!url.search && ((method === 'GET' && (route === '/agent/health' || SESSION_PATH.test(route))) || (method === 'POST' && ['/agent/run','/agent/plan','/agent/cancel'].includes(route)))) return route;
  const action = RUN_PATH.exec(route)?.[1];
  if (method === 'GET' && action === 'poll' && /^\?cursor=\d{1,12}$/u.test(url.search)) return route + url.search;
  if (method === 'POST' && action && action !== 'poll' && !url.search) return route;
  return null;
}

export async function readPrevizPostData(event, client, sessionId) {
  if (event.request.method !== 'POST') return null;
  const size = Number(Object.entries(event.request.headers || {}).find(([name]) => name.toLowerCase() === 'content-length')?.[1]);
  if (size > MAX_BODY) throw new Error('Previz body too large');
  const { postDataEntries, postData, hasPostData } = event.request;
  let body;
  if (postDataEntries?.length && postDataEntries.every(item => typeof item.bytes === 'string')) {
    if (postDataEntries.reduce((sum, item) => sum + item.bytes.length, 0) > MAX_BODY * 4 / 3 + postDataEntries.length * 4) throw new Error('Previz body too large');
    body = Buffer.concat(postDataEntries.map(item => Buffer.from(item.bytes, 'base64')));
  } else if (typeof postData === 'string') body = Buffer.from(postData);
  if ((!body || size > body.length) && (hasPostData || size > 0 || postDataEntries?.length)) {
    if (!event.networkId) throw new Error('Previz body unavailable');
    const result = await client.send('Network.getRequestPostData', { requestId: event.networkId }, sessionId);
    if (typeof result.postData !== 'string') throw new Error('Previz body unavailable');
    body = Buffer.from(result.postData);
  }
  if (body?.length > MAX_BODY || Number.isFinite(size) && size > (body?.length || 0)) throw new Error('Previz body unavailable');
  return body || null;
}

// A token identifies the route, while the app-owned iframe identifies its
// consumer. An unrelated or top-level frame cannot claim this proxy first.
export async function ownsPrevizFrame(client, frameId, entryUrl) {
  let objectId;
  try {
    const { backendNodeId } = await client.send('DOM.getFrameOwner', { frameId });
    const { object } = await client.send('DOM.resolveNode', { backendNodeId });
    objectId = object?.objectId;
    if (!objectId) return false;
    const result = await client.send('Runtime.callFunctionOn', {
      objectId, returnByValue: true, arguments: [{ value: entryUrl }],
      functionDeclaration: `function (expected) {
        return this.matches('#aiyoucodex-previz-workspace iframe[data-aiyou-previz-frame]') &&
          this.isConnected && this.src === expected;
      }`,
    });
    return result.result?.value === true;
  } catch { return false; }
  finally { if (objectId) await client.send('Runtime.releaseObject', { objectId }).catch(() => {}); }
}

export function previzResponseHeaders(headers = {}) {
  const result = Object.fromEntries(Object.entries(headers).filter(([name]) => ['content-type', 'content-length', 'cache-control'].includes(name.toLowerCase())));
  result['cache-control'] = 'no-store';
  result['referrer-policy'] = 'no-referrer';
  result['x-content-type-options'] = 'nosniff';
  result['content-security-policy'] = CSP;
  return result;
}

import { ASSET_CONSOLE_EMBED_ORIGIN, ASSET_CONSOLE_EMBED_PREFIX, assetConsoleEmbedPrefix } from './asset-console-embed.mjs';
import { requestOpenChatCut } from './openchatcut-embed.mjs';
import { MAX_MEDIA_CHUNK_BYTES } from './asset-console-media.mjs';

export const CANVAS_BASE = '/aiyoucodex-dsh/canvas/';
export function canvasEmbedRoute(value, { token, editorSession = false } = {}) {
  const url = new URL(value);
  if (url.origin !== ASSET_CONSOLE_EMBED_ORIGIN) return null;
  const prefix = assetConsoleEmbedPrefix(token);
  const route = url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length - 1) : editorSession ? url.pathname : '';
  return route.startsWith(CANVAS_BASE) ? route + url.search : null;
}
export function existingCanvasEmbed(value) {
  try {
    const url = new URL(value), match = /^([a-f0-9]{32,128})\/aiyoucodex-dsh\/canvas\/(?:workspace|model-settings)\/(?:index\.html)?$/iu.exec(url.pathname.slice(ASSET_CONSOLE_EMBED_PREFIX.length));
    if (url.origin !== ASSET_CONSOLE_EMBED_ORIGIN || !url.pathname.startsWith(ASSET_CONSOLE_EMBED_PREFIX) || !match) return null;
    return { token: match[1], url };
  } catch { return null; }
}
export function transformCanvasBody(route, body, type, token) {
  if (!type?.includes('text/html')) return body;
  const pathname = new URL(route, 'http://canvas.internal').pathname;
  const directory = pathname.endsWith('/') ? pathname : pathname.slice(0, pathname.lastIndexOf('/') + 1);
  const base = assetConsoleEmbedPrefix(token) + directory.slice(1);
  return Buffer.from(body.toString('utf8').replace(/<head\b[^>]*>/iu, head => `${head}<meta charset="UTF-8"><base href="${base}">`));
}
export function canvasOwnsFrame(rootId, frameId, tree) {
  if (!rootId || !frameId || !tree?.frame) return false;
  const includes = node => node?.frame?.id === frameId || (node?.childFrames || []).some(includes);
  if (tree.frame.id === rootId) return includes(tree);
  return (tree.childFrames || []).some(child => canvasOwnsFrame(rootId, frameId, child));
}
export async function requestCanvas(origin, { token, headers = {}, route, ...options } = {}) {
  if (typeof token !== 'string' || token.length < 16 || /[\r\n]/u.test(token)) throw new Error('Canvas controller authentication is unavailable');
  if (typeof route !== 'string' || !route.startsWith(CANVAS_BASE)) throw new Error('Canvas route is out of scope');
  const forwarded = Object.fromEntries(Object.entries(headers).filter(([key]) => /^(?:accept|content-type|range|if-none-match)$/iu.test(key))
    .map(([key,value]) => [key.toLowerCase(),value]));
  forwarded['x-aiyou-canvas-token'] = token;
  const file = new URL(route, 'http://canvas.internal').pathname === CANVAS_BASE + 'file';
  const method = String(options.method || 'GET').toUpperCase();
  if (file && method === 'GET' && !forwarded.range) {
    // Original images must remain whole. Identify audio/video through the
    // authenticated same file route before selecting its first bounded chunk.
    const metadata = await requestOpenChatCut(origin, { ...options, method: 'HEAD', route, headers: forwarded, media: true });
    if (metadata.status < 200 || metadata.status >= 300) return metadata;
    if (/^(?:audio|video)\//iu.test(metadata.headers['content-type'] || '')) forwarded.range = `bytes=0-${MAX_MEDIA_CHUNK_BYTES - 1}`;
  }
  return requestOpenChatCut(origin, { ...options, method, route, headers: forwarded,
    ...(file ? { media: true, ...(forwarded.range ? { maxResponseBytes: MAX_MEDIA_CHUNK_BYTES } : {}) } : {}) });
}

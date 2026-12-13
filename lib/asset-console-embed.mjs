export const ASSET_CONSOLE_EMBED_ORIGIN = "https://web-sandbox.oaiusercontent.com";
export const ASSET_CONSOLE_EMBED_PREFIX = "/__codex_asset_console__/";

export function assetConsoleEmbedPrefix(token) {
  if (!/^[a-f0-9]{32,128}$/i.test(token || "")) throw new Error("Invalid Asset Console embed token");
  return `${ASSET_CONSOLE_EMBED_PREFIX}${token}/`;
}

export function assetConsoleEmbedUrl(token) {
  return `${ASSET_CONSOLE_EMBED_ORIGIN}${assetConsoleEmbedPrefix(token)}`;
}

export function existingAssetConsoleEmbed(value) {
  try {
    const url = new URL(value);
    if (url.origin !== ASSET_CONSOLE_EMBED_ORIGIN || url.username || url.password || !url.pathname.startsWith(ASSET_CONSOLE_EMBED_PREFIX)) return null;
    const suffix = url.pathname.slice(ASSET_CONSOLE_EMBED_PREFIX.length);
    const match = /^([a-f0-9]{32,128})\/(?:model-arena\/)?(?:index\.html)?$/i.exec(suffix);
    if (!match) return null;
    return { token: match[1], embedUrl: assetConsoleEmbedUrl(match[1]) };
  } catch { return null; }
}

export function existingModelServicesEmbed(value) {
  try {
    const url = new URL(value);
    if (url.origin !== ASSET_CONSOLE_EMBED_ORIGIN || url.username || url.password) return null;
    const match = /^\/__codex_asset_console__\/([a-f0-9]{32,128})\/model-services\/ui\/(?:index\.html)?$/.exec(url.pathname);
    if (!match) return null;
    return { token: match[1], embedUrl: assetConsoleEmbedUrl(match[1]) };
  } catch { return null; }
}

export function assetConsoleRoute(requestUrl, { token, assetSession = false, kind = "asset", method = "GET" } = {}) {
  const url = new URL(requestUrl);
  if (url.origin !== ASSET_CONSOLE_EMBED_ORIGIN || url.username || url.password) return null;
  const embedPrefix = assetConsoleEmbedPrefix(token);
  let pathname = url.pathname;
  if (pathname.startsWith(embedPrefix)) {
    pathname = pathname.slice(embedPrefix.length - 1) || "/";
  } else if (!assetSession || (!pathname.startsWith("/api/") && pathname !== "/media")) {
    return null;
  }
  // Settings use a dedicated iframe. Neither the asset library nor an
  // unprefixed request from a child session may reach the settings API.
  if (kind === "model-services") {
    if (!url.pathname.startsWith(embedPrefix)) return null;
    if (method === "POST") return pathname === "/model-services/api" ? pathname : null;
    if (!["GET", "HEAD"].includes(method)
      || !/^\/model-services(?:\/?|\/ui\/(?:index\.html|app\.js|style\.css)?)$/.test(pathname)) return null;
  } else if (pathname === "/model-services" || pathname.startsWith("/model-services/")) return null;
  return `${pathname}${url.search}`;
}

export function transformAssetConsoleBody(requestUrl, body, { token } = {}) {
  const pathname = new URL(requestUrl).pathname;
  const embedPrefix = assetConsoleEmbedPrefix(token);
  if (pathname === embedPrefix || pathname === `${embedPrefix}index.html`) {
    return Buffer.from(body.toString("utf8")
      .replaceAll('href="/', `href="${embedPrefix}`)
      .replaceAll('src="/', `src="${embedPrefix}`));
  }
  if (pathname.endsWith("/app.js")) {
    return Buffer.from(`window.__CODEX_ASSET_CONSOLE_EMBEDDED__ = true;\n${body.toString("utf8")}`);
  }
  return body;
}

export function responseHeadersForCdp(headers, bodyLength, { method = "GET" } = {}) {
  const blocked = new Set(["content-length", "transfer-encoding", "content-encoding", "connection"]);
  const result = Object.entries(headers || {}).flatMap(([name, value]) => {
    if (value == null || blocked.has(name.toLowerCase())) return [];
    return [{ name, value: Array.isArray(value) ? value.join(", ") : String(value) }];
  });
  const originalLength = Object.entries(headers || {}).find(([name]) => name.toLowerCase() === "content-length")?.[1];
  result.push({ name: "content-length", value: method === "HEAD" && /^\d+$/.test(String(originalLength)) ? String(originalLength) : String(bodyLength) });
  return result;
}

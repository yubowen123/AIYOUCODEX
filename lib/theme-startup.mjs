/* Shared by AIYOUcodex and AIYOUDSH. Decoration only; never controls host startup. */
export function normalizeThemeStartup(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid startup module');
  const allowed = ['enabled', 'type', 'file', 'poster', 'durationMs', 'fadeMs', 'muted', 'fit'];
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error('Unknown startup field: ' + key);
  const result = { enabled: true, type: 'image', durationMs: 2200, fadeMs: 450, muted: true, fit: 'cover' };
  for (const key of ['enabled', 'muted']) if (key in value) {
    if (typeof value[key] !== 'boolean') throw new Error('Invalid startup ' + key);
    result[key] = value[key];
  }
  for (const [key, choices] of [['type', ['image', 'video']], ['fit', ['cover', 'contain']]]) if (key in value) {
    if (!choices.includes(value[key])) throw new Error('Invalid startup ' + key);
    result[key] = value[key];
  }
  for (const [key, min, max] of [['durationMs', 500, 15000], ['fadeMs', 0, 1500]]) if (key in value) {
    if (!Number.isFinite(value[key]) || value[key] < min || value[key] > max) throw new Error('Invalid startup ' + key);
    result[key] = value[key];
  }
  for (const key of ['file', 'poster']) if (key in value) {
    if (typeof value[key] !== 'string' || !/^assets\/[a-zA-Z0-9/_-]+\.(png|jpe?g|webp|gif|mp4|webm)$/.test(value[key]) || value[key].includes('..')) throw new Error('Invalid startup asset: ' + key);
    result[key] = value[key];
  }
  if (result.file && !new RegExp(result.type === 'video' ? '\\.(mp4|webm)$' : '\\.(png|jpe?g|webp|gif)$').test(result.file)) throw new Error('Startup media type mismatch');
  if (result.poster && !/\.(png|jpe?g|webp|gif)$/.test(result.poster)) throw new Error('Invalid startup poster');
  return result;
}

// Self-contained so the same function can be embedded in Codex theme bundles.
export function createThemeStartupPlayer({ window: win, document: doc = win.document, storageKey = 'aiyou.theme.startup.v1', launchId = 'window' }) {
  let disposed = false, active = null, selection = null, fingerprint = '', serial = 0, reason = 'idle', pendingReady = null;
  const seenKey = storageKey + ':' + launchId;
  const seen = win.__AIYOU_THEME_STARTUP_SEEN__ ||= new Set();
  const wasSeen = () => { try { return seen.has(seenKey) || win.sessionStorage.getItem(seenKey) === '1'; } catch { return seen.has(seenKey); } };
  const markSeen = () => { seen.add(seenKey); try { win.sessionStorage.setItem(seenKey, '1'); } catch {} };
  const cancelReady = () => { if (pendingReady) doc.removeEventListener('DOMContentLoaded', pendingReady); pendingReady = null; };
  const clamp = (value, fallback, min, max) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
  function safeSource(source, video = false) {
    if (typeof source !== 'string' || !source) return false;
    if (new RegExp(video ? '^data:video/(mp4|webm);base64,' : '^data:image/(png|jpeg|webp|gif);base64,').test(source)) return true;
    if (/^blob:/.test(source)) return true;
    try {
      const url = new win.URL(source, win.location.href), here = new win.URL(win.location.href);
      if (['app:', 'dsh-app:'].includes(here.protocol)) return url.protocol === here.protocol && url.host === here.host;
      return ['http:', 'https:'].includes(url.protocol) && url.origin === here.origin;
    } catch { return false; }
  }
  function stop(why = 'stopped') {
    cancelReady(); serial++; reason = why;
    const item = active; active = null;
    if (!item) return;
    for (const timer of item.timers) win.clearTimeout(timer);
    item.cleanups.forEach(fn => fn());
    item.media.onended = item.media.onerror = item.media.onload = item.media.onloadeddata = null;
    if (item.media.tagName === 'VIDEO') item.media.pause();
    item.media.removeAttribute('src');
    if (item.media.tagName === 'VIDEO') item.media.load();
    item.root.remove();
    if (item.ownedFocus && item.focus?.isConnected) item.focus.focus({ preventScroll: true });
  }
  function play(descriptor, preview) {
    stop('replaced');
    if (disposed || !descriptor?.startup?.enabled || ['default', 'system'].includes(descriptor.themeId) || !doc.body || doc.hidden || (win.top && win.top !== win)) return false;
    const config = descriptor.startup, video = config.type === 'video';
    if (!safeSource(descriptor.src, video)) { reason = 'invalid-media'; return false; }
    const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (reduced?.matches) { reason = 'reduced-motion'; return false; }
    const token = serial, root = doc.createElement('div'), media = doc.createElement(video ? 'video' : 'img');
    root.dataset.aiyouStartup = descriptor.themeId;
    root.dataset.startupPreview = String(preview);
    root.setAttribute('role', 'region'); root.setAttribute('aria-label', '主题启动动画');
    root.style.cssText = 'position:fixed;inset:0;z-index:2147483000;overflow:hidden;isolation:isolate;opacity:1;pointer-events:auto;-webkit-app-region:no-drag;';
    root.style.backgroundColor = /^#[a-f0-9]{6}$/i.test(descriptor.backgroundColor || '') ? descriptor.backgroundColor : '#111820';
    root.style.color = /^#[a-f0-9]{6}$/i.test(descriptor.textColor || '') ? descriptor.textColor : '#ffffff';
    media.style.cssText = 'width:100%;height:100%;position:absolute;inset:0;pointer-events:none;transform:scale(1.025);';
    media.style.objectFit = ['cover', 'contain'].includes(config.fit) ? config.fit : 'cover';
    media.style.objectPosition = clamp(descriptor.x, 50, 0, 100) + '% ' + clamp(descriptor.y, 50, 0, 100) + '%';
    if (video) {
      media.muted = config.muted !== false; media.defaultMuted = media.muted; media.playsInline = true; media.preload = 'auto';
      if (safeSource(descriptor.poster)) media.poster = descriptor.poster;
    } else media.alt = '';
    const caption = doc.createElement('div'); caption.textContent = descriptor.label || '欢迎回来';
    caption.style.cssText = 'position:absolute;bottom:8%;left:8%;right:8%;text-align:center;font:600 22px system-ui;text-shadow:0 1px 8px #0009;pointer-events:none;';
    const skip = doc.createElement('button'); skip.type = 'button'; skip.textContent = '跳过动画 · Esc'; skip.setAttribute('aria-label', '跳过启动动画');
    skip.style.cssText = 'position:absolute;right:24px;top:48px;min-height:40px;padding:8px 14px;border:1px solid #fff8;border-radius:12px;background:#14202cdd;color:#fff;font:14px system-ui;cursor:pointer;';
    const item = { root, media, focus: doc.activeElement, ownedFocus: false, timers: [], cleanups: [], finishing: false };
    active = item;
    const later = (fn, ms) => item.timers.push(win.setTimeout(() => { if (active === item && token === serial) fn(); }, ms));
    const on = (target, event, fn) => { target.addEventListener(event, fn); item.cleanups.push(() => target.removeEventListener(event, fn)); };
    function finish(why) {
      if (active !== item || item.finishing) return;
      item.finishing = true; reason = why;
      const fade = clamp(config.fadeMs, 450, 0, 1500);
      root.style.transition = `opacity ${fade}ms ease`;
      media.style.transition = `transform ${fade}ms ease`;
      media.style.transform = 'scale(1)'; root.style.opacity = '0'; root.style.pointerEvents = 'none';
      on(root, 'transitionend', event => { if (event.target === root && event.propertyName === 'opacity') stop(why); });
      later(() => stop(why), fade + 100);
    }
    let ready = false;
    function loaded() {
      if (ready || active !== item) return; ready = true; reason = preview ? 'preview' : 'playing';
      if (video) {
        try { const pending = media.play(); pending?.catch(() => { if (active === item) stop('playback-rejected'); }); } catch { stop('playback-rejected'); return; }
      }
      later(() => finish('complete'), clamp(config.durationMs, 2200, 500, 15000));
    }
    skip.onclick = () => { item.ownedFocus = true; stop('skipped'); };
    on(doc, 'keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop('skipped'); } });
    on(doc, 'visibilitychange', () => { if (doc.hidden) stop('hidden'); });
    if (reduced?.addEventListener) on(reduced, 'change', () => { if (reduced.matches) stop('reduced-motion'); });
    media.onerror = () => { if (active === item) stop('media-error'); };
    if (video) { media.onloadeddata = loaded; media.onended = () => finish('complete'); }
    else media.onload = loaded;
    root.append(media, caption, skip); doc.body.append(root);
    // Preview can be opened over a settings dialog in the browser top layer.
    if (preview && root.showPopover) { try { root.setAttribute('popover', 'manual'); root.style.margin = '0'; root.style.padding = '0'; root.style.border = '0'; root.style.width = '100vw'; root.style.height = '100vh'; root.showPopover(); } catch {} }
    if (preview) { item.ownedFocus = true; skip.focus({ preventScroll: true }); }
    later(() => stop('load-timeout'), 5000);
    const loadWatchdog = item.timers[item.timers.length - 1];
    // Clear only the load watchdog once bytes are usable, keeping playback bounded.
    const originalLoaded = video ? media.onloadeddata : media.onload;
    const readyHandler = () => { if (active !== item) return; win.clearTimeout(loadWatchdog); originalLoaded(); };
    if (video) media.onloadeddata = readyHandler; else media.onload = readyHandler;
    reason = 'loading';
    media.src = descriptor.src;
    return true;
  }
  const api = {
    select(descriptor, { preview = false } = {}) {
      if (disposed) return false;
      const next = JSON.stringify(descriptor || null);
      if (next !== fingerprint) { stop('selection-changed'); fingerprint = next; }
      selection = descriptor;
      if (preview) { cancelReady(); return false; }
      if (wasSeen()) return false;
      if (!doc.body) {
        if (!pendingReady) {
          pendingReady = () => { cancelReady(); if (!disposed) api.select(selection); };
          doc.addEventListener('DOMContentLoaded', pendingReady, { once: true });
        }
        reason = 'waiting-document'; return false;
      }
      markSeen(); return play(selection, false);
    },
    preview(descriptor = selection) { return play(descriptor, true); },
    stop,
    destroy() { stop('destroyed'); disposed = true; selection = null; },
    getState() { return { themeId: selection?.themeId || null, playing: Boolean(active), reason, seen: wasSeen() }; },
  };
  return api;
}

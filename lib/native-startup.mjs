// Main-renderer only. This function is serialized into the desktop page,
// so it must not depend on module state or read user conversation text.
export function nativeStartup(prepare = false) {
  if (typeof location === 'undefined' || location.protocol !== 'app:') return 'ready';
  if (window.top !== window || location.hostname !== '-' || location.pathname !== '/index.html') return 'other';
  const recoveryKey = 'aiyoucodex.native-recovery.v1';
  const active = node => node && !node.closest('[hidden],[inert],[aria-hidden="true"],[data-app-shell-active-page="false"]') &&
    node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden';
  const isBoundary = node => {
    if (!active(node) || node.closest('[contenteditable],[data-thread-find-target],[role="dialog"],[data-message-id]')) return false;
    const box = node.getBoundingClientRect();
    if (box.width < innerWidth * .6 || box.height < innerHeight * .6) return false;
    const alert = node.querySelector('[role="alert"]');
    if (!active(alert) || !alert.querySelector('h1') || !alert.querySelector('p')) return false;
    const image = node.querySelector('img[draggable="false"]');
    if (!image) return false;
    const signature = /(?:^|\/)fallen-pet\./i.test(image.getAttribute('src') || '') ||
      /出了点问题|出了點問題|something went wrong/i.test(alert.querySelector('p').textContent);
    return signature && [...node.querySelectorAll('button')].some(isHome);
  };
  const isHome = button => !button.disabled && active(button) &&
    /^(?:前往首页|前往首頁|返回首页|go (?:to )?home|go to homepage)$/i.test(button.textContent.trim());
  const screen = [...document.querySelectorAll('.bg-surface-recovery')].find(isBoundary);
  const state = window.__aiyouNativeStartup || {};
  if (prepare) window.__aiyouNativeStartup = state;
  let last = state.attempt || 0;
  try { last ||= Number(sessionStorage.getItem(recoveryKey)) || 0; } catch {}
  const recent = last > 0 && Date.now() - last < 600000;
  if (screen) {
    if (!prepare) return 'boundary';
    state.ready = false;
    if (state.boundary !== screen) {
      const mounted = !!(state.started || window.__codexConversationPreviewInjection__ || window.__AIYOUCODEX_THEME__ || window.__codexTaskboardInjection__);
      state.hadEnhancements ||= mounted;
      if (recent && mounted) state.paused = true;
      state.boundary = screen;
      state.seen = performance.now();
      return mounted ? 'quarantine' : 'boundary';
    }
    if (recent || performance.now() - state.seen < 600 || document.visibilityState !== 'visible') return 'boundary';
    // The official home action is only for a confirmed, persistent startup
    // error. Never navigate a previously working session during normal use.
    if (performance.now() - (state.started || 0) > 45000) return 'boundary';
    const home = [...screen.querySelectorAll('button')].find(isHome);
    if (!home) return 'boundary';
    state.attempt = Date.now();
    try { sessionStorage.setItem(recoveryKey, String(state.attempt)); } catch {}
    // A pre-mount failure may recover on the same document. Give that
    // shell a longer probation. Never reattach after a post-mount error.
    state.paused = !!state.hadEnhancements;
    state.retryAfterHome = !state.paused;
    home.click();
    return 'recovering';
  }
  if (document.readyState !== 'complete' || !document.body) return 'loading';
  const anchor = [...document.querySelectorAll('#app-shell-sidebar nav, [data-app-action-sidebar-scroll], [data-sidebar-navigation-root], [data-app-shell-frame][data-app-shell-sidebar-open="false"]')].find(active)
    || [...document.querySelectorAll('[data-app-action-sidebar-thread-id]')].find(active);
  if (!anchor) {
    if (prepare && !state.ready) delete state.anchor;
    return 'waiting';
  }
  if (state.paused || (recent && !state.retryAfterHome)) return 'native-only';
  if (!prepare) return state.ready ? 'ready' : 'settling';
  if (state.ready) return 'ready';
  if (state.anchor !== anchor || state.boundary) {
    state.anchor = anchor;
    state.boundary = null;
    state.seen = performance.now();
    return 'settling';
  }
  if (performance.now() - state.seen < (state.retryAfterHome ? 4000 : 900)) return 'settling';
  state.started = performance.now();
  state.ready = true;
  delete state.anchor;
  return 'ready';
}
export const READ_NATIVE_STARTUP = `(${nativeStartup.toString()})(false)`;
export const PREPARE_NATIVE_STARTUP = `(${nativeStartup.toString()})(true)`;
export const WINDOW_MAY_MOUNT = `(typeof location === 'undefined' || location.protocol !== 'app:' || window.top !== window || (window.__aiyouNativeStartup?.ready === true && !window.__aiyouNativeStartup.paused))`;

/** Platform-neutral extension materials; native selectors and stored preferences stay host-owned. */
export const THEME_SHARED_TOKEN_ROLES = Object.freeze([
  'text', 'muted', 'link', 'success', 'danger', 'warning', 'bg', 'surface',
  'panel', 'card', 'message', 'composer', 'control', 'menu', 'border', 'shadow',
  'radius-control', 'radius-card', 'radius-message', 'space-message-x', 'space-message-y',
]);

export function themeAdapterProfile(platform) {
  if (!['codex', 'dsh'].includes(platform)) throw new Error('Unknown theme adapter platform');
  const codex = {
    text: '--aiyou-text', muted: '--aiyou-muted', link: '--aiyou-ink-link',
    success: '--aiyou-ink-success', danger: '--aiyou-ink-danger', warning: '--aiyou-ink-warning',
    bg: '--aiyou-bg', surface: '--aiyou-surface', panel: '--aiyou-fill-panel', card: '--aiyou-fill-card',
    message: '--aiyou-fill-message', composer: '--aiyou-fill-composer', control: '--aiyou-fill-control',
    menu: '--aiyou-fill-menu', border: '--aiyou-card-border', shadow: '--aiyou-custom-shadow',
    'radius-control': '--aiyou-radius-control', 'radius-card': '--aiyou-radius-card', 'radius-message': '--aiyou-radius-message',
    'space-message-x': '--aiyou-space-message-x', 'space-message-y': '--aiyou-space-message-y',
  };
  const dsh = {
    text: '--dsw-alias-label-primary', muted: '--dsw-alias-label-secondary', link: '--dsw-alias-link',
    success: '--dsw-alias-state-success-primary', danger: '--dsw-alias-state-error-primary', warning: '--dsw-alias-state-warn-primary',
    bg: '--aiyou-harness-bg', surface: '--aiyou-harness-card-fill', panel: '--aiyou-harness-panel-fill', card: '--aiyou-harness-card-fill',
    message: '--aiyou-harness-message-fill', composer: '--aiyou-harness-composer-fill', control: '--aiyou-harness-control-fill',
    menu: '--aiyou-harness-menu-fill', border: '--aiyou-harness-border', shadow: '--aiyou-harness-shadow',
    'radius-control': '--aiyou-harness-control-radius', 'radius-card': '--aiyou-harness-card-radius', 'radius-message': '--aiyou-harness-message-radius',
    'space-message-x': '--aiyou-harness-message-x', 'space-message-y': '--aiyou-harness-message-y',
  };
  return {
    schemaVersion: 1, platform, settingsCategory: 'appearance',
    application: platform === 'codex' ? 'renderer-and-managed-frames' : 'native-theme-plugin-and-owned-frames',
    tokens: Object.fromEntries(Object.entries(platform === 'codex' ? codex : dsh).map(([role, token]) => ['--aiyou-ui-' + role, token])),
    structure: {navigation: 'left', conversation: 'center', extensions: 'right', preserveHostReadingWidth: true,
      preserveScrollAnchors: true, messageGeometry: 'paired', textAndSurfaceOpacity: 'independent', resize: true, expand: true},
    transactions: {perThemeIdentity: true, previewIsLocal: true, cancelRestoresSaved: true, explicitSave: true, preserveOtherThemes: true},
    startup: {optional: true, media: ['image', 'video'], durationMs: [500, 15000], defaultMuted: true,
      skip: true, reducedMotion: true, mediaFailureReleasesWorkspace: true, oncePerWindow: true, controlsHostStartup: false},
    events: ['idle', 'enter', 'click', 'send', 'running', 'complete', 'error'],
    // DSH currently observes native state colors and wallpaper, without claiming
    // all Codex event clips are implemented by the native plugin.
    eventMedia: platform === 'codex' ? 'native-observed-slots' : 'static-or-background-loop',
  };
}

export function validateThemeAdapter(profile) {
  if (profile?.schemaVersion !== 1 || !/^[a-z][a-z0-9-]*$/.test(profile.platform || '') || profile.settingsCategory !== 'appearance') throw new Error('Invalid theme adapter identity');
  for (const role of THEME_SHARED_TOKEN_ROLES) {
    if (!/^--[a-z][a-z0-9-]*$/.test(profile.tokens?.['--aiyou-ui-' + role] || '')) throw new Error('Missing shared theme token: ' + role);
  }
  const structure = profile.structure;
  if (structure?.navigation !== 'left' || structure.conversation !== 'center' || structure.extensions !== 'right'
      || !structure.preserveHostReadingWidth || !structure.preserveScrollAnchors || structure.messageGeometry !== 'paired'
      || structure.textAndSurfaceOpacity !== 'independent' || !structure.resize || !structure.expand) throw new Error('Invalid theme adapter structure');
  for (const field of ['perThemeIdentity', 'previewIsLocal', 'cancelRestoresSaved', 'explicitSave', 'preserveOtherThemes']) {
    if (profile.transactions?.[field] !== true) throw new Error('Invalid theme transaction: ' + field);
  }
  for (const field of ['optional', 'defaultMuted', 'skip', 'reducedMotion', 'mediaFailureReleasesWorkspace', 'oncePerWindow']) {
    if (profile.startup?.[field] !== true) throw new Error('Invalid startup safeguard: ' + field);
  }
  if (profile.startup.controlsHostStartup !== false || JSON.stringify(profile.startup.durationMs) !== '[500,15000]') throw new Error('Invalid startup boundary');
  return profile;
}

export function themeAdapterCss(platform, {scope = ':root'} = {}) {
  const profile = validateThemeAdapter(themeAdapterProfile(platform));
  if (typeof scope !== 'string' || !scope || /[{};<>\\]/.test(scope)) throw new Error('Invalid theme adapter scope');
  return scope + '{' + Object.entries(profile.tokens).map(([alias, native]) => alias + ':var(' + native + ');').join('') + '}';
}

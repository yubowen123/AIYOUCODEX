import {themeAdapterCss} from './theme-adapter-contract.mjs';

// Catalog upgrade for the shared AIYOU theme runtime. Keep the exported
// packages (including media) byte-for-byte intact and keep all styles owned
// by the active theme. No second player, observer or persistent stylesheet.
const legacyIds = new Set([
  'mecha-control', 'pink-candy', 'crayon-shinchan-four-scenes-xixi',
  'island-affection', 'beach-vacation', 'yoyo-tilt-collection', 'spongebob-beach-motion'
]);
const preset = {
  chrome: .4, sidebar: .18, chat: .08, card: .28, message: .75,
  composer: .63, control: .5, shadow: .22, 'composer-area': 0
};

// Runs in the renderer only on reading pre-upgrade storage. Never reapply
// this migration on slider input, preset edits, or after an explicit save.
export function upgradeWorkspacePrefs(input, previous, current) {
  if (!input?.alpha || input.workspaceVersion >= 1) return input;
  const alpha = {...input.alpha};
  for (const [key, value] of Object.entries(current)) {
    if (key === 'image' && input.background?.source === 'custom') continue;
    if (Number.isFinite(previous[key]) && Number.isFinite(alpha[key]) &&
        Math.abs(previous[key] - alpha[key]) < 1e-7) alpha[key] = value;
  }
  return {...input, alpha, workspaceVersion: 1};
}

// Keep the image slider monotonic. For very transparent text surfaces,
// soften the brightest part of its range, without changing stored alpha,
// tinting text, sampling a live video or blocking full-strength opt-out.
export function workspaceMediaAlpha(p, mode) {
  const {image, card, message, overall} = p.alpha;
  if (!p.workspaceGuard) return image;
  const cover = Math.min(card, message) * overall;
  const knee = (mode === 'dark' ? .41 : .30) + .5 * cover;
  if (image <= knee) return image;
  return knee + (image - knee) * (.09 + .74 * cover);
}

function workspaceCss({id,mode}) {
  const root = `html[data-aiyou-theme="${id}"]`;
  const tint = mode === 'dark' ? '3 12 22' : '255 255 255';
  return `
${themeAdapterCss("codex", {scope: root})}
${root} {
  --aiyou-workspace-ink:0 1px 1px rgb(${tint} / var(--aiyou-workspace-shadow,.5)),
    0 0 3px rgb(${tint} / calc(.78 * var(--aiyou-workspace-shadow,.5)));
}
/* The Electron shell forces the navigation root transparent with a more
   specific selector than old themes. Paint once on the navigation surface. */
${root}:root [data-aiyou-workspace] .app-shell-left-panel[data-aiyou-workspace-path] [data-sidebar-navigation-root] {
  background:var(--aiyou-fill-sidebar)!important;
}
/* The backing is a sibling of main. Only clear a direct backing of the
   workspace or of its marked page path, never of a nested pane or dialog. */
${root} :is([data-aiyou-workspace],
   [data-aiyou-workspace] [data-app-shell-page-surface][data-aiyou-workspace-path])
   > [data-app-shell-surface-backing] {
  background:transparent!important;
  &::before {background:transparent!important}
}
${root} main[data-aiyou-theme-host] [data-app-shell-main-pane]
  [data-aiyou-workspace-path] > [data-app-shell-fade="true"].top-0 {
  background:transparent!important;
  & ~ [data-app-shell-focus-area] [data-app-action-timeline-scroll].thread-scroll-container {
    --ws-edge:var(--thread-scroll-edge,0px);
    --ws-title:max(0px,calc(var(--app-shell-scroll-header-height,var(--app-shell-header-height,0px)) - var(--ws-edge)));
    --ws-end:max(var(--ws-title),calc(var(--app-shell-content-fade-height,var(--app-shell-header-height,0px)) - var(--ws-edge)));
    mask-image:linear-gradient(to bottom,transparent var(--ws-title),#000 var(--ws-end));
  }
}
/* Cached conversations are painted before the host marker moves. */
${root} main[data-app-shell-main-surface] [data-app-shell-main-pane]
  :is([data-app-action-timeline-scroll],.thread-scroll-container) > :has(> [data-thread-scroll-footer]) {
  background:var(--aiyou-fill-composer-area)!important;
  box-shadow:none!important;
  &::before, &::after {background:transparent!important}
}
${root} :where(
  [data-aiyou-titlebar],[data-app-shell-header-toolbar],.sidebar-navigation,
  .codex-conversation-card-content,.codex-conversation-core-summary,
  .codex-conversation-card-title,.codex-conversation-card-summary,
  .codex-conversation-card-time,.codex-conversation-card-tags,
  [data-app-action-timeline-scroll],[data-user-message-bubble],
  [data-markdown-text-style=assistant-message],article[data-codex-recovered-history-message],
  .thread-pane .message-bubble,.thread-pane .message-text,[data-claude-bubble],
  #aiyoucodex-claude-panel article:not([data-role=tool]),[data-composer-body],
  [data-claude-compose],.thread-pane .composer
),
${root} :where(
  [data-aiyou-titlebar],[data-app-shell-header-toolbar],.sidebar-navigation,
  #aiyoucodex-agent-launchers,#codex-sidebar-section-tabs,#codex-sidebar-folder-switcher,
  [data-composer-body],[data-claude-compose],.thread-pane .composer
) :is(button,textarea,[contenteditable=true],input[type=text],input[type=search]) {
  text-shadow:var(--aiyou-workspace-ink);
}
${root} :is(svg,pre,code,kbd,samp,math,.katex,.monaco-editor,.cm-editor,.xterm,
  [data-execution-output],[data-claude-process-content],[data-terminal],
  [role=menu],[role=dialog],dialog,[role=tooltip],.primary,.primary-button,.danger-button) {
  text-shadow:none;
}
${root} #aiyou-theme-settings [data-workspace-preset] {width:fit-content;margin-block:4px 8px}
${id === 'yoyo-tilt-collection' ? `
${root} #aiyou-theme-backdrop:not([data-custom-slot]) {
  --yoyo-chat-left:0px!important;
  & > .aiyou-motion-art, & .yoyo-turntable-row {
    top:50%;transform:translateY(-50%);max-height:92%;
  }
}` : ''}
/* Keep the Skill actions legible even with a fully transparent workspace.
   The reading pane still uses the user's panel fill and text settings. */
${root} #aiyoucodex-skill-details {
  --ws-skill-bar:color-mix(in srgb,var(--aiyou-surface) 80%,transparent);
  --ws-skill-key:color-mix(in srgb,var(--aiyou-elevated) max(72%,calc(100% * var(--aiyou-alpha-control,0))),transparent);
  --ws-skill-line:color-mix(in srgb,var(--aiyou-border) 30%,transparent);

  & > :is(header,footer) {
    background:var(--ws-skill-bar);
    border-color:var(--ws-skill-line);
    color:var(--aiyou-ui-text);
  }
  & > header > [data-aiyou-panel-header-actions] {flex:none}
  & > header p, & [data-skill-detail-status] {
    color:var(--aiyou-ui-text);
    overflow-wrap:anywhere;
  }
  & [data-skill-detail-body] {text-shadow:var(--aiyou-workspace-ink)}
  & :is([data-skill-detail-reveal],[data-skill-detail-retry],[data-skill-detail-close],
        [data-aiyou-panel-expand],.codex-skill-sources select,[data-skill-detail-use]) {
    --ws-key-bg:var(--ws-skill-key);
    --ws-key-fg:var(--aiyou-ui-text);
    --ws-key-edge:var(--ws-skill-line);
    --ws-key-feedback:var(--ws-key-fg);
    background:var(--ws-key-bg)!important;
    color:var(--ws-key-fg)!important;
    border-color:var(--ws-key-edge)!important;
    text-shadow:none;
    &:enabled:hover {background:color-mix(in srgb,var(--ws-key-bg) 90%,var(--ws-key-feedback))!important}
    &:enabled:active {background:color-mix(in srgb,var(--ws-key-bg) 82%,var(--ws-key-feedback))!important}
    &:focus-visible {outline:2px solid var(--aiyou-ink-link)!important;outline-offset:2px}
    &:disabled {opacity:.72;cursor:not-allowed}
  }
  & footer [data-skill-detail-use] {
    --ws-key-bg:var(--aiyou-ink-link);
    --ws-key-fg:var(--aiyou-ink-inverse);
    --ws-key-edge:transparent;
    --ws-key-feedback:var(--aiyou-ui-text);
    font-weight:600;
  }
  & [data-skill-detail-close] {width:34px;height:34px;line-height:1}
  & .codex-skill-sources option {color:var(--aiyou-ui-text);background:var(--aiyou-elevated)}
}
@media (prefers-reduced-transparency:reduce) {
  ${root} #aiyoucodex-skill-details {
    --ws-skill-bar:var(--aiyou-surface);
    --ws-skill-key:var(--aiyou-elevated);
  }
}
@media (forced-colors:active), (prefers-reduced-transparency:reduce) {
  ${root} {--aiyou-workspace-ink:none}
  ${root} #aiyou-theme-backdrop {visibility:hidden}
  ${root} [data-aiyou-workspace] {background:var(--aiyou-bg)!important}
}
`;
}


// The runtime is shipped as JS, not imported into the renderer. Keep this
// transform restricted to the generated customization ABI. A proprietary
// runtime or a theme managing its own workspace continues to run as shipped.
export function workspaceTheme(source) {
  const marker = source.indexOf('window.__AIYOUCODEX_THEME_BUNDLE__={');
  if (marker < 0) return source;
  const head = source.slice(0, marker).trimEnd();
  const start = head.lastIndexOf('\n})({');
  if (start < 0 || !head.endsWith('});') || head.includes('result.workspaceVersion=')) return source;
  let options;
  try { options = JSON.parse(head.slice(start + 4, -2)); } catch { return source; }
  if (typeof options?.id !== 'string' || !/^[a-z0-9-]+$/.test(options.id) || options.id === 'clear-flow-glass' ||
      !options.alphaDefaults || !head.includes('function createThemeCustomization(') || !head.includes('function css(input){')) return source;
  const end = source.indexOf(';\n', marker);
  if (end < 0) return source;
  const body = source.slice(end + 2);
  if (!body.includes('style.textContent=config.css;') || !head.includes('const result=clone(defaults);') ||
      !body.includes('data-aiyou-workspace-path') || body.includes('[data-workspace-preset]')) return source;

  const previous = options.alphaDefaults;
  const updates = {};
  if (legacyIds.has(options.id)) {
    const image = options.mode === 'dark' ? .41 : .52;
    for (const [key, cap] of Object.entries({...preset, image})) {
      if (previous[key] > cap) updates[key] = cap;
    }
    options.alphaDefaults = {...previous, ...updates};
  }
  const controls = head.slice(0, start + 4)
    .replace('function css(input){', () => workspaceMediaAlpha.toString() + '\n  function css(input){')
    .replace('const result=clone(defaults);',
      'const result=clone(defaults);result.workspaceVersion=1;result.workspaceGuard=input.workspaceGuard!==false;result.workspaceInk=bounded(input.workspaceInk,.55);')
    .replace('--aiyou-image-alpha:${a.image}', '--aiyou-image-alpha:${workspaceMediaAlpha(p,mode)}')
    .replace('const p=normalize(input),rgb=h=>', 'const p=normalize(input);p.alpha.image=workspaceMediaAlpha(p,mode);const rgb=h=>')
    .replace('rules.push(`--aiyou-text:',
      "rules.push('--aiyou-workspace-shadow:'+p.workspaceInk*a.text);rules.push(`--aiyou-text:");
  const style = 'style.textContent=config.css+' + JSON.stringify(workspaceCss(options)) + ';';
  const migrate = `const readWorkspacePrefs=value=>(${upgradeWorkspacePrefs})(JSON.parse(value),${JSON.stringify(previous)},${JSON.stringify(updates)});\n`;
  const runtime = body
    .replace("&&e!==document.querySelector('main')", '')
    .replace('style.textContent=config.css;', () => style)
    .replace('prefs=controls.normalize(JSON.parse(', 'prefs=controls.normalize(readWorkspacePrefs(')
    .replace('apply();tick();timer=', 'apply(false);tick();timer=')
    .replace('prefs=before;transient=null;apply();', 'prefs=before;transient=null;apply(false);');
  const editor = [
    '<legend>其他分层透明度</legend>',
    'function refresh(){',
    'const t=e.target;if(t.matches(',
    "dialog.querySelector('[data-reset]').addEventListener"
  ];
  let adapted = runtime;
  if (editor.every(anchor => runtime.includes(anchor)) &&
      controls.includes('result.workspaceInk=') && controls.includes('--aiyou-workspace-shadow:')) {
    const presetValues = {overall:1,...preset};
    adapted = runtime
      .replace(editor[0], editor[0] +
        '<button type="button" data-workspace-preset>应用通透预设</button>' +
        '<label title="底色较透明时减弱过亮或过暗的壁纸，关闭后按原始强度显示">壁纸对比保护<input type="checkbox" data-workspace-guard></label>' +
        '<label>文字阴影<input type="range" min="0" max="100" step="1" data-workspace-ink><output data-workspace-strength></output></label>')
      .replace(editor[1], editor[1] +
        "dialog.querySelector('[data-workspace-guard]').checked=prefs.workspaceGuard;const depth=Math.round(prefs.workspaceInk*100);dialog.querySelector('[data-workspace-ink]').value=depth;dialog.querySelector('[data-workspace-strength]').textContent=depth+'%';")
      .replace(editor[2], "const t=e.target;if(t.matches('[data-workspace-guard]'))prefs.workspaceGuard=t.checked;else if(t.matches('[data-workspace-ink]'))prefs.workspaceInk=Number(t.value)/100;else if(t.matches(")
      .replace(editor[3], `dialog.querySelector('[data-workspace-preset]').addEventListener('click',()=>{
        Object.assign(prefs.alpha,${JSON.stringify(presetValues)});
        prefs.workspaceGuard=true;prefs.workspaceInk=.55;apply(false);refresh();
      });${editor[3]}`);
  }
  return controls + JSON.stringify(options) + ');\n' + source.slice(marker, end+2) + migrate + adapted;
}


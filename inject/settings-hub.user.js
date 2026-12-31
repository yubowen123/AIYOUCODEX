(() => {
  const KEY = '__AIYOU_SETTINGS_HUB__';
  const VERSION = '2.4.0';
  if (window[KEY]?.version === VERSION) { window[KEY].refresh(); return; }
  const existing = document.querySelector('[data-aiyou-settings-hub]');
  window[KEY]?.dispose?.();
  const states = new Map(), listeners = [], requests = new Map();
  let activeDialog = null, disposed = false;
  const node = (tag, text, className) => { const value = document.createElement(tag); if (text) value.textContent = text; if (className) value.className = className; return value; };
  const groups = [
    {id:'appearance',label:'外观与布局',description:'主题、截屏、快捷键、菜单和视图'},
    {id:'api',label:'模型与 API',description:'模型服务、API 通道与连接配置'},
    {id:'agents',label:'Agent 与协作',description:'Agent 工作区与 Claude 连接'},
    {id:'modules',label:'功能模块',description:'安装和连接状态'},
    {id:'workspace',label:'工作区与对话',description:'输出目录、默认 Skills 与输出偏好'},
    {id:'system',label:'系统与数据',description:'监控、诊断与应用管理'}
  ];
  const legacy = () => window.__codexConversationPreviewInjection__;
  const style = document.createElement('style'); style.id = 'aiyou-settings-hub-style';
  style.textContent = `
    [data-aiyou-settings-hub]{
      container:settings / inline-size;
      --hub-text:var(--aiyou-ui-text,var(--aiyou-text,var(--color-text-primary,CanvasText)));
      --hub-muted:var(--aiyou-ui-muted,var(--aiyou-muted,var(--color-text-secondary,color-mix(in srgb,var(--hub-text) 70%,transparent))));
      --hub-line:var(--aiyou-ui-border,var(--color-border-default,color-mix(in srgb,var(--hub-text) 14%,transparent)));
      --hub-base:var(--aiyou-ui-card,var(--aiyou-fill-card,color-mix(in srgb,var(--hub-text) 3%,transparent)));
      --hub-accent:var(--aiyou-ui-link,var(--aiyou-accent,var(--color-text-info,#3984dc)));
      --hub-selected:color-mix(in srgb,var(--hub-accent) 13%,transparent);
      --hub-hover:color-mix(in srgb,var(--hub-text) 6%,transparent);
      --hub-r:var(--aiyou-ui-radius-control,9px);
      --hub-pad:clamp(12px,2.3cqi,24px)
    }
    #codex-sidebar-shortcut-settings-dialog[data-aiyou-settings-hub]{
      --hub-control:var(--aiyou-ui-control,var(--hub-hover));--hub-danger:var(--aiyou-ui-danger,var(--color-text-danger,#e46161))
    }
    [data-aiyou-settings-hub] [hidden]{display:none!important}
    [data-aiyou-settings-hub] .codex-shortcut-settings-body{
      display:grid!important;grid-template-columns:166px minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);
      grid-template-areas:"search search" "nav content";gap:14px 0;min-height:0;min-width:0;
      overflow:hidden!important;padding:0!important;scrollbar-gutter:auto!important;
      color:var(--hub-text);font-size:13px;line-height:1.5
    }
    .aiyou-settings-finder,.aiyou-settings-nav,.aiyou-settings-results,.aiyou-settings-content{min-width:0;min-height:0;box-sizing:border-box}
    .aiyou-settings-finder{grid-area:search;display:flex;gap:9px;align-items:center;padding:0 10px 0 12px;margin-inline:var(--hub-pad);color:var(--hub-muted);border:1px solid var(--hub-line);border-radius:var(--hub-r);background:var(--hub-base)}
    .aiyou-settings-finder:focus-within{border-color:var(--hub-accent);box-shadow:0 0 0 3px var(--hub-selected)}
    [data-aiyou-settings-hub] .aiyou-settings-finder input{flex:1;min-width:0;width:100%;padding:8px 0;height:36px;background:transparent!important;border:none!important;outline:none!important;box-shadow:none!important;font:inherit;color:var(--hub-text)}
    .aiyou-settings-finder input::placeholder{color:var(--hub-muted)}
    [data-aiyou-settings-hub] :is(.aiyou-settings-finder,.aiyou-settings-nav,.aiyou-settings-results) button{
      display:flex;align-items:center;gap:10px;min-width:0;box-sizing:border-box;padding:10px 11px;text-align:left;
      background:transparent;border:1px solid transparent;border-radius:var(--hub-r);font:inherit;color:inherit;cursor:pointer
    }
    [data-aiyou-settings-hub] .aiyou-settings-finder button{padding:0 6px;font-size:18px}
    .aiyou-settings-nav{grid-area:nav;display:flex;flex-direction:column;gap:5px;padding:0 12px 12px;overflow:auto;border-inline-end:1px solid var(--hub-line);color:var(--hub-muted)}
    .aiyou-settings-nav svg,.aiyou-settings-finder svg{flex:none;width:17px;height:17px}
    [data-aiyou-settings-hub] :is(.aiyou-settings-nav,.aiyou-settings-results) button:hover{color:var(--hub-text);background:var(--hub-hover)}
    [data-aiyou-settings-hub] .aiyou-settings-nav button[aria-selected=true]{background:var(--hub-selected);border-color:color-mix(in srgb,var(--hub-accent) 32%,transparent);font-weight:650;color:var(--hub-text)}
    .aiyou-settings-nav [aria-selected=true] svg{color:var(--hub-accent)}
    .aiyou-settings-content,.aiyou-settings-results{grid-area:content;overflow:auto;overscroll-behavior:contain;scroll-padding:5px;padding:0 var(--hub-pad) 16px;scrollbar-width:thin}
    .aiyou-settings-results>button{width:100%;justify-content:space-between;overflow-wrap:anywhere}
    .aiyou-settings-results small{color:var(--hub-muted);flex:none}
    [data-aiyou-settings-panel]{max-width:860px;margin:0 auto}
    [data-aiyou-settings-panel=api]{max-width:none}
    .aiyou-settings-content :is(p,h3){overflow-wrap:anywhere}
    .aiyou-settings-content :is(.aiyou-settings-card,[data-aiyou-settings-group])>p,.aiyou-settings-status,.aiyou-settings-module p,.aiyou-settings-content [data-aiyou-enhancement-help]{
      font-size:12px;line-height:1.6;color:var(--hub-muted);margin:5px 0 0
    }
    .aiyou-settings-status:empty,.aiyou-settings-content [role=alert]:empty,.aiyou-settings-content [data-aiyou-settings-group]:empty{display:none}
    .aiyou-settings-content [role=alert]:not(:empty){color:var(--aiyou-ui-danger,var(--color-text-danger,#dc5050))}
    [data-aiyou-settings-hub] [data-aiyou-settings-panel]>:is(.aiyou-settings-card,[data-aiyou-settings-group],.codex-shortcut-settings-footer,.aiyou-settings-module){
      padding:15px 17px;margin:0 0 10px;border:1px solid var(--hub-line);border-radius:var(--aiyou-ui-radius-card,13px);background:var(--hub-base);box-sizing:border-box
    }
    .aiyou-settings-content :is(.aiyou-settings-card,[data-aiyou-settings-owner=conversations]){
      display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:16px
    }
    .aiyou-settings-content :is(.aiyou-settings-card,[data-aiyou-settings-owner=conversations])>button{grid-column:2;grid-row:1/3;align-self:center}
    .aiyou-settings-card strong,[data-aiyou-settings-hub] [data-aiyou-settings-group]>h3{font-size:14px;font-weight:620;line-height:1.5}
    .aiyou-settings-content button{max-width:100%;white-space:normal}
    .aiyou-settings-content :is(input:not([type=checkbox]):not([type=radio]),select){box-sizing:border-box;max-width:100%;min-width:0}
    .aiyou-settings-content :is(.aiyou-settings-card>button,[data-aiyou-screenshot-settings] button,[data-aiyou-settings-detail]>button){
      padding:7px 12px;font:inherit;font-weight:550;border:1px solid var(--hub-line);background:var(--hub-hover);border-radius:var(--hub-r);color:inherit;cursor:pointer
    }
    .aiyou-settings-content :is(.aiyou-settings-card>button,[data-aiyou-screenshot-settings] button,[data-aiyou-settings-detail]>button):hover{border-color:var(--hub-accent);background:var(--hub-selected)}
    .aiyou-settings-content [data-aiyou-screenshot-settings]{display:grid;align-items:center;gap:0 14px;grid-template-columns:minmax(0,1fr) auto}
    .aiyou-settings-content [data-aiyou-screenshot-settings]>p{grid-column:1;grid-row:2}
    .aiyou-settings-content [data-aiyou-screenshot-start]{grid-column:2;grid-row:1/3;background:var(--hub-selected);border-color:color-mix(in srgb,var(--hub-accent) 48%,transparent)}
    .aiyou-settings-content [data-aiyou-screenshot-settings] button:disabled{opacity:.65;cursor:wait}
    .aiyou-settings-content .aiyou-shot-row{grid-column:1/-1;display:flex;align-items:center;justify-content:space-between;gap:9px 15px;min-width:0;border-top:1px solid var(--hub-line);margin-top:13px;padding-top:13px}
    .aiyou-shot-row>div{min-width:0}
    .aiyou-shot-row button{flex-shrink:0}
    .aiyou-shot-row p{font-size:12px;line-height:1.6;margin:5px 0 0;color:var(--hub-muted)}
    .aiyou-shot-row p:empty{display:none}
    .aiyou-shot-row kbd,.aiyou-shot-row [data-aiyou-shot-state]{display:inline-block;vertical-align:middle;margin-inline-start:6px;background:var(--hub-hover);padding:2px 7px;border-radius:calc(var(--hub-r) * .65);font:inherit;font-size:12px;color:var(--hub-muted);max-width:100%;overflow-wrap:anywhere;box-sizing:border-box}
    .aiyou-shot-row[data-state=ready] [data-aiyou-shot-state],.aiyou-shot-row[data-state=installing] [data-aiyou-shot-state]{background:var(--hub-selected);color:var(--hub-accent)}
    .aiyou-shot-row[data-state=error] [data-aiyou-shot-state],.aiyou-shot-row[data-state=error] [data-aiyou-shot-message]{color:var(--hub-danger)}
    #codex-sidebar-shortcut-settings-dialog [data-aiyou-settings-panel] .codex-shortcut-settings-list{margin-bottom:0;grid-template-columns:repeat(auto-fit,minmax(min(100%,175px),1fr))}
    #codex-sidebar-shortcut-settings-dialog [data-aiyou-settings-panel] .codex-shortcut-settings-row{gap:6px;cursor:pointer;min-height:35px;padding:7px 9px}
    #codex-sidebar-shortcut-settings-dialog [data-aiyou-settings-panel] .codex-shortcut-settings-row:hover{background:var(--hub-hover)}
    #codex-sidebar-shortcut-settings-dialog [data-aiyou-settings-panel] input[type=checkbox]{appearance:auto;accent-color:var(--hub-accent);width:14px;height:14px;margin:0;flex:none}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-settings-footer{height:auto;justify-content:flex-start}
    .aiyou-settings-content .codex-shortcut-settings-footer h3{flex:1 0 100%}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-settings-footer :is([data-aiyou-enhancement-disable],[data-aiyou-app-quit],[data-error="true"]){color:var(--hub-danger)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content [data-aiyou-enhancement-help]{color:var(--hub-muted)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content :is([data-reset-monitor-form],[data-codex-shortcut-custom-form]){background:var(--hub-base);border-color:var(--hub-line)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-field{color:var(--hub-muted);font-size:12px}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-field :is(input[type=text],input[type=url],input[type=number],[data-codex-shortcut-icon]){color:var(--hub-text);background:var(--hub-control);border-color:var(--hub-line)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-field :is(input:focus-visible,[aria-pressed=true]){background:var(--hub-selected);border-color:var(--hub-accent)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content :is([data-reset-monitor-form],[data-codex-shortcut-custom-form]) button[type=submit]{color:var(--hub-text);background:var(--hub-selected);border:1px solid var(--hub-accent);border-radius:var(--hub-r)}
    .aiyou-settings-menu-add{float:right;cursor:pointer;font:inherit;border:0;background:none;color:var(--hub-accent);padding:0 2px 4px 8px}
    .aiyou-settings-content [data-codex-shortcut-sort-help]{clear:both}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-settings-list .codex-shortcut-settings-row{border:1px solid transparent;background:var(--hub-hover);border-radius:var(--hub-r)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content .codex-shortcut-settings-list .codex-shortcut-settings-row:is(:hover,:focus-within){border-color:var(--hub-line);background:var(--hub-selected)}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content [data-codex-shortcut-drag-handle]{min-height:20px;color:var(--hub-muted)}
    .aiyou-settings-content [data-codex-shortcut-custom-form]{margin-top:10px!important}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content [data-aiyou-efficiency-open]{font:inherit;font-weight:600;padding:0;margin:0;background:none;border:none;color:inherit}
    #codex-sidebar-shortcut-settings-dialog .aiyou-settings-content [data-aiyou-efficiency-open]:hover{color:var(--hub-accent)}
    #codex-sidebar-shortcut-settings-dialog[data-aiyou-settings-hub] .codex-shortcut-settings-header :is([data-aiyou-panel-expand],[data-codex-shortcut-settings-close]){
      width:34px;height:34px;border:1px solid var(--hub-line)!important;border-radius:var(--hub-r)!important;background:var(--hub-control)!important;color:var(--hub-text)!important
    }
    #codex-sidebar-shortcut-settings-dialog[data-aiyou-settings-hub] .codex-shortcut-settings-header :is([data-aiyou-panel-expand],[data-codex-shortcut-settings-close]):hover{background:var(--hub-selected)!important}
    .aiyou-settings-content [data-conversation-digest-settings]>h3{margin-bottom:8px!important}
    .aiyou-settings-content [data-aiyou-settings-panel]>.aiyou-settings-module{padding:0 14px;margin-bottom:6px}
    .aiyou-settings-module summary{cursor:pointer;padding-block:11px}
    .aiyou-settings-module summary span{float:right;font-size:12px;color:var(--hub-muted)}
    .aiyou-settings-module summary span[data-error=true]{color:var(--aiyou-ui-warning,var(--hub-accent))}
    .aiyou-settings-module summary:after{content:"";display:block;clear:both}
    .aiyou-settings-module p:last-child{margin-bottom:12px}
    [data-aiyou-settings-panel=api],.aiyou-global-services{height:100%;min-width:0;min-height:280px}
    [data-aiyou-settings-panel=api]{display:flex;flex-direction:column;gap:10px}
    [data-aiyou-settings-panel=api]>.aiyou-global-services{flex:1 0 280px;height:auto}
    [data-aiyou-settings-panel=api]>details{flex:none}
    [data-aiyou-settings-panel=api]>details[open]{order:-1}
    [data-aiyou-settings-panel=api] [data-deepseek-settings-form] input{width:100%;height:34px;color:var(--hub-text);background:var(--hub-control);border:1px solid var(--hub-line);border-radius:var(--hub-r);padding:6px 9px}
    [data-aiyou-settings-panel=api] [data-deepseek-settings-form] button{font:inherit;color:inherit;border:1px solid var(--hub-line);border-radius:var(--hub-r);padding:6px 10px;background:var(--hub-control);cursor:pointer}
    .aiyou-global-services>iframe{display:block;width:100%;height:100%;border:0;border-radius:var(--aiyou-ui-radius-card,12px);background:transparent}
    /* Keep actions in the shell header, outside the scrolling theme editor. */
    #codex-sidebar-shortcut-settings-dialog[data-aiyou-settings-hub] {
      .codex-shortcut-settings-header:has(.aiyou-theme-actions){flex-wrap:wrap;gap:8px}
      .aiyou-theme-actions,.aiyou-theme-choices{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-left:auto}
      .aiyou-theme-actions+[data-aiyou-panel-header-actions]{margin-left:0}
      :is(.aiyou-theme-actions,.aiyou-theme-choices) button{
        min-height:34px;width:auto;padding:6px 12px;white-space:nowrap;cursor:pointer;
        border:1px solid var(--hub-line)!important;border-radius:var(--hub-r)!important;
        background:var(--hub-control)!important;color:var(--hub-text)!important;font:500 13px/1.4 system-ui
      }
      :is(.aiyou-theme-actions,.aiyou-theme-choices) button:first-child{background:transparent!important;border-color:transparent!important}
      :is(.aiyou-theme-actions,.aiyou-theme-choices) button[data-action=save]{
        color:var(--aiyou-ink-inverse,var(--aiyou-inverse,#fff))!important;text-shadow:none!important;
        background:var(--hub-accent)!important;border-color:var(--hub-accent)!important;font-weight:650
      }
      :is(.aiyou-theme-actions,.aiyou-theme-choices) button:hover:not(:disabled){filter:brightness(1.1);box-shadow:0 0 0 2px var(--hub-selected)}
      :is(.aiyou-theme-actions,.aiyou-theme-choices) button:disabled{opacity:.55;cursor:wait}
      .aiyou-theme-error{order:3;flex-basis:100%;color:var(--hub-danger);font-size:13px;text-align:right}
      .aiyou-theme-error:empty{display:none}
      #aiyou-theme-settings[data-header-actions]>footer{display:none!important}
      .aiyou-theme-confirm[open]{
        position:fixed!important;inset:0!important;margin:auto!important;box-sizing:border-box;
        width:min(400px,calc(100vw - 32px));max-width:100%;height:fit-content;
        padding:22px!important;border-radius:16px;border:1px solid var(--hub-line);
        color:var(--hub-text)!important;background:linear-gradient(var(--aiyou-ui-panel,var(--hub-base)),var(--aiyou-ui-panel,var(--hub-base))),Canvas!important;
        box-shadow:0 16px 60px rgb(0 0 0 / .26)
      }
      .aiyou-theme-confirm::backdrop{background:rgb(4 10 20 / .46);backdrop-filter:blur(4px)}
      .aiyou-theme-confirm strong{display:block;font:650 17px/1.5 system-ui}
      .aiyou-theme-confirm p{margin:7px 0 20px;color:var(--hub-muted);font:13px/1.6 system-ui}
      @container settings (max-width:540px){
        .aiyou-theme-actions{order:2;flex-basis:100%;justify-content:flex-end}
        .aiyou-theme-actions+[data-aiyou-panel-header-actions]{margin-left:auto}
        :is(.aiyou-theme-actions,.aiyou-theme-choices) button{padding-inline:8px}
      }
    }
    [data-aiyou-settings-detail=theme]>button{margin-bottom:12px}
    [data-aiyou-settings-detail=theme] #aiyou-theme-settings[data-aiyou-settings-embedded]{
      overflow:visible!important;box-shadow:none!important;box-sizing:border-box;
      .aiyou-settings-scroll{max-height:none!important;overflow:visible!important;padding-right:0!important}
      container:theme-editor / inline-size;
      padding:clamp(14px,2.5cqi,22px)!important;
      --editor-field:min(57%,360px);
      --editor-line:color-mix(in srgb,currentColor 16%,transparent);
      font-size:14px;line-height:1.5;overflow-wrap:anywhere;

      h2{margin:0;font-size:17px;line-height:1.45}
      .aiyou-settings-note{font-size:12px;line-height:1.65;margin:5px 0 16px;text-wrap:balance}
      fieldset{margin:16px 0 0;padding:16px 0 0;min-inline-size:0;border:0;border-top:1px solid var(--editor-line);border-radius:0}
      legend{float:left;width:100%;padding:0;margin-bottom:8px;font-size:15px;line-height:1.5}
      legend+*{clear:both}
      fieldset>small,.aiyou-settings-scroll>small{display:block;margin:0 0 12px;font-size:12px;line-height:1.65;text-wrap:pretty}
      label:where(:not([hidden])){
        display:grid;align-items:center;grid-template-columns:minmax(0,1fr) auto;
        min-height:30px;gap:6px 12px;margin:0 0 9px;
      }
      label:last-child{margin-bottom:0}
      label:has(>select){grid-template-columns:minmax(0,1fr) var(--editor-field)}
      label:has(>input[type=range]){grid-template-columns:minmax(0,1fr) calc(var(--editor-field) - 54px) 42px}
      label:has(>input[type=color]){grid-template-columns:minmax(0,1fr) 44px 100px}
      label:has(>input[type=file]){grid-template-columns:minmax(0,1fr)}
      input,select{min-width:0;max-width:100%;box-sizing:border-box}
      select,input[type=range]{width:100%;margin:0}
      select{min-height:34px;padding-block:5px;padding-inline:12px 8px;text-overflow:ellipsis}
      input[type=number]{width:100px;padding:5px 8px;border:1px solid var(--editor-line);border-radius:6px;background:transparent;color:inherit}
      output{white-space:nowrap;font-variant-numeric:tabular-nums}
      [data-card-style]{margin:14px 0;padding-top:14px;border-top:1px solid var(--editor-line)}
      [data-card-style] h3{margin:0 0 10px;font-size:14px}
      .aiyou-custom-slot>div,footer{display:flex;gap:8px;flex-wrap:wrap}
      .aiyou-custom-slot button{margin:0}
      .aiyou-theme-sample,footer{margin-top:16px}
      footer button{min-height:34px}

      @container theme-editor (max-width:400px){
        label:has(>select){grid-template-columns:minmax(0,1fr)}
        label:has(>input[type=range]){grid-template-columns:minmax(0,1fr) 42px;row-gap:3px;margin-bottom:14px}
        input[type=range]{grid-area:2 / 1 / 3 / -1}
        output{grid-area:1 / 2}
        label:has(>input[type=color]){grid-template-columns:minmax(0,1fr) 44px 85px;column-gap:6px}
        footer button{padding-inline:8px}
      }
    }
    [data-aiyou-settings-hub] :is(button,summary,[tabindex="-1"]):focus-visible,.aiyou-settings-content [data-aiyou-found]{outline:2px solid var(--hub-accent);outline-offset:-2px}
    @container settings (max-width:680px){
      [data-aiyou-settings-hub] .codex-shortcut-settings-body{grid-template-columns:minmax(0,1fr);grid-template-rows:auto auto minmax(0,1fr);grid-template-areas:"search" "nav" "content";gap:10px}
      .aiyou-settings-nav{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border:0;padding:0 var(--hub-pad);gap:4px}
      [data-aiyou-settings-hub] .aiyou-settings-nav button{justify-content:center;padding:7px 2px;gap:5px;font-size:12px}
      [data-aiyou-settings-hub] [data-aiyou-settings-panel]>:is(.aiyou-settings-card,[data-aiyou-settings-group],.codex-shortcut-settings-footer){padding:12px 13px}
    }
    @media(max-height:520px){
      [data-aiyou-settings-hub] .aiyou-settings-nav button{padding-block:4px}
    }
    @container settings (max-width:480px){
      .aiyou-settings-nav svg{display:none}
      .aiyou-settings-content [data-aiyou-screenshot-start]{grid-row:1}
      .aiyou-settings-content [data-aiyou-screenshot-settings]>p{grid-column:1/-1}
      .aiyou-settings-content .aiyou-shot-row{flex-wrap:wrap;margin-top:10px;padding-top:10px}
      .aiyou-shot-row>div{flex:1 1 180px}
      .aiyou-shot-row kbd{max-width:calc(100% - 6px)}
      .aiyou-settings-content .aiyou-settings-card{column-gap:7px}
    }
  `;
  document.head.append(style);

  const paths = {
    appearance:'M3 5h18v14H3zM3 10h18M9 10v9',
    api:'M8 6l-6 6 6 6m8-12 6 6-6 6M14 4l-4 16',
    agents:'M15 21v-2a6 6 0 0 0-12 0v2M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4a4 4 0 0 1 0 7m0 3a5 5 0 0 1 4 5v2',
    modules:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    workspace:'M3 7V5h7l2 3h9v12H3V7M7 14h10',
    system:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4h4v4H8zM14 10h4v4h-4zM6 16h4v4H6z',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6'
  };
  function icon(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
    const path = document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d', paths[id] || paths.modules);
    for (const [name,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'})) svg.setAttribute(name,value);
    svg.append(path); return svg;
  }

  function clearSearch(state) {
    state.input.value = ''; state.clear.hidden = true;
    state.results.hidden = true; state.results.replaceChildren(); state.content.hidden = false;
    if (state.searchScroll != null) { state.content.scrollTop = state.searchScroll; state.searchScroll = null; }
  }

  // The catalog replaces the owner dialog on theme changes. Keep the initial
  // normalized preferences until the entire preview transaction ends.
  function themeSnapshot() {
    const theme = window.__AIYOUCODEX_THEME__?.getState?.();
    const selected = window.__AIYOUCODEX_THEME_CATALOG__?.getState?.().selected;
    return JSON.stringify([selected ?? theme?.themeId, theme?.prefs]);
  }
  function themeDirty(editor) {
    return editor.owner.open && (editor.save.disabled || !!editor.owner.querySelector('input:invalid') || themeSnapshot() !== editor.initial);
  }
  function actionButton(parent, action, label, click) {
    const button = node('button', label);
    button.type = 'button'; button.dataset.action = action; button.onclick = click;
    parent.append(button); return button;
  }
  function saveTheme(editor, next) {
    if (editor.saving || editor.save.disabled || !editor.owner.open) return;
    editor.error.textContent = '';
    // Let the owner validate, persist and finish pending media cleanup. A
    // rejected save leaves its preview active and must never trigger navigation.
    const catalog = window.__AIYOUCODEX_THEME_CATALOG__;
    const inPreview = catalog?.getState?.().preview;
    editor.save.click();
    if (editor.owner.open && (editor.owner.querySelector('input:invalid') || (inPreview && catalog.getState().preview))) {
      editor.error.textContent = editor.owner.querySelector('input:invalid')
        ? '请修正标出的输入后再保存。' : '保存未完成，请检查背景素材或本机存储空间。';
      return;
    }
    editor.saving = true;
    editor.next = next;
    editor.sync();
    // A legacy owner may reject a write without reporting preview state.
    // Never navigate on a timer; only an actual close can resume the action.
    editor.timeout = setTimeout(() => {
      if (!editor.owner.open) return;
      editor.saving = false; editor.next = null; editor.sync();
      editor.error.textContent = '保存尚未完成，请检查后重试。';
    }, 3000);
  }
  function guardThemeExit(state, next = () => {}) {
    const editor = state?.themeEditor;
    if (!editor) return false;
    if (editor.prompt || editor.saving) return true;
    if (!themeDirty(editor)) return false;
    const prompt = node('dialog', '', 'aiyou-theme-confirm');
    prompt.setAttribute('aria-labelledby', 'aiyou-theme-confirm-title');
    prompt.setAttribute('aria-describedby', 'aiyou-theme-confirm-info');
    const title = node('strong', '当前配置未保存，是否保存？');
    title.id = 'aiyou-theme-confirm-title';
    const info = node('p', '不保存将撤销本次修改，恢复上次保存的主题。');
    info.id = 'aiyou-theme-confirm-info';
    const choices = node('div', '', 'aiyou-theme-choices');
    const dismiss = () => {
      editor.prompt = null;
      prompt.close(); prompt.remove();
    };
    const stay = actionButton(choices, 'stay', '继续编辑', dismiss);
    actionButton(choices, 'discard', '不保存', () => { dismiss(); closeDetail(state); next(); });
    const save = actionButton(choices, 'save', '保存并关闭', () => { dismiss(); saveTheme(editor, next); });
    prompt.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
    prompt.append(title, info, choices); state.dialog.append(prompt);
    editor.prompt = {dismiss,save}; editor.sync();
    prompt.showModal(); stay.focus();
    return true;
  }
  function mountThemeActions(state, owner, initial) {
    const header = state.dialog.querySelector('.codex-shortcut-settings-header');
    const save = owner?.querySelector('[data-theme-close]'), reset = owner?.querySelector('[data-reset]');
    if (!header || !save || !reset) return;
    const actions = node('div', '', 'aiyou-theme-actions'), error = node('div', '', 'aiyou-theme-error');
    actions.setAttribute('role', 'group'); actions.setAttribute('aria-label','主题设置操作');
    error.setAttribute('role','alert');
    const editor = state.themeEditor = {initial, owner, save, error};
    const cancel = () => { if (!guardThemeExit(state)) closeDetail(state); };
    const resetButton = actionButton(actions, 'reset', '恢复默认', () => {
      error.textContent = ''; reset.click();
      // Reset can re-enable the active theme when 系统默认 was selected.
      const selector = owner.querySelector('[data-theme-select]');
      const selected = window.__AIYOUCODEX_THEME_CATALOG__?.getState?.().selected;
      if (selected && selector?.value && selector.value !== selected) selector.dispatchEvent(new Event('change',{bubbles:true}));
    });
    actionButton(actions, 'cancel', '取消', cancel);
    const saveButton = actionButton(actions, 'save', '保存并完成', () => saveTheme(editor));
    header.insertBefore(actions, header.querySelector(':scope > [data-aiyou-panel-header-actions],:scope > [data-codex-shortcut-settings-close]'));
    header.append(error);
    // Native buttons must stay in the owner. Its upload and validation logic
    // looks them up by selector on every refresh.
    owner.dataset.headerActions = '';
    editor.sync = () => {
      saveButton.disabled = save.disabled || !!editor.saving;
      resetButton.disabled = reset.disabled || !!editor.saving;
      if (editor.prompt) editor.prompt.save.disabled = saveButton.disabled;
    };
    const observer = new MutationObserver(editor.sync);
    for (const control of [save,reset]) observer.observe(control,{attributes:true,attributeFilter:['disabled']});
    editor.sync();
    const controller = new AbortController();
    const capture = {capture:true,signal:controller.signal};
    owner.addEventListener('input', () => { error.textContent = ''; }, capture);
    owner.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return;
      event.preventDefault(); event.stopImmediatePropagation(); cancel();
    }, capture);
    owner.addEventListener('click', event => {
      if (!event.target.closest('[data-cancel]')) return;
      event.preventDefault(); event.stopImmediatePropagation(); cancel();
    }, capture);
    // A workspace shortcut would otherwise open on top of the unsaved panel.
    document.addEventListener('click', event => {
      const target = event.target.closest?.('[data-codex-sidebar-shortcut-card][data-codex-shortcut-sort-key^="enhancement:"]');
      if (!target || target.dataset.codexShortcutSortKey === 'enhancement:screenshot') return;
      if (guardThemeExit(state, () => { if (target.isConnected) target.click(); })) {
        event.preventDefault(); event.stopImmediatePropagation();
      }
    }, capture);
    editor.dispose = () => {
      clearTimeout(editor.timeout); controller.abort(); observer.disconnect(); editor.prompt?.dismiss();
      actions.remove(); error.remove(); delete owner.dataset.headerActions;
    };
  }


  function closeDetail(state) {
    const view = state.themeView;
    if (!view) return;
    const editor = state.themeEditor;
    state.themeView = state.themeEditor = null;
    editor?.dispose();
    if (view.owner?.open) view.owner.close();
    view.detail.remove();
    for (const child of view.parked) child.hidden = false;
    state.content.scrollTop = view.scroll;
    view.focus?.focus({preventScroll:true});
  }
  function openDetail(id) {
    if (id !== 'theme') return false;
    const theme = window.__AIYOUCODEX_THEME__;
    if (!theme?.openSettings) throw new Error('主题尚未载入，请先启用主题。');
    const current = states.get(activeDialog);
    if (!current?.themeView && !open('appearance')) throw new Error('请先打开 AIYOUcodex 设置。');
    const state = states.get(activeDialog);
    let view = state.themeView;
    if (view?.owner?.open && view.owner.isConnected) return true;
    if (!view) {
      const panel = state.panels.get('appearance');
      const detail = node('section'), back = node('button','← 返回外观与布局');
      detail.dataset.aiyouSettingsDetail = 'theme'; back.type = 'button';
      back.onclick = () => { if (!guardThemeExit(state)) closeDetail(state); };
      view = state.themeView = {detail, initial:themeSnapshot(), scroll:state.content.scrollTop,
        focus:document.activeElement, parked:[...panel.children].filter(child => !child.hidden)};
      for (const child of view.parked) child.hidden = true;
      detail.append(back); panel.append(detail); state.content.scrollTop = 0;
    }
    // Preview switches replace the native dialog but share one baseline.
    state.themeEditor?.dispose(); state.themeEditor = null;
    try {
      const owner = view.owner = theme.openSettings({container:view.detail});
      if (!owner?.open || !view.detail.contains(owner)) { closeDetail(state); return false; }
      mountThemeActions(state, owner, view.initial);
      owner.addEventListener('close', () => {
        if (state.themeView?.owner !== owner) return;
        const next = state.themeEditor?.next;
        closeDetail(state);
        next?.();
      }, {once:true});
      return true;
    } catch (error) {
      closeDetail(state); throw error;
    }
  }

  function jump(state, id, target) {
    if (guardThemeExit(state, () => jump(state, id, target))) return;
    closeDetail(state);
    select(state,id);
    if (target?.tagName === 'DETAILS') target.open = true;
    if (target && target === state.addShortcut?.form) state.addShortcut.reveal(true);
    const item = target || state.panels.get(id);
    item.tabIndex = -1;
    item.focus({preventScroll:true});
    if (!target) state.content.scrollTop = 0;
    else target.scrollIntoView({block:'nearest'});
    if (target) {
      state.found?.removeAttribute('data-aiyou-found'); clearTimeout(state.highlight);
      state.found = target; target.dataset.aiyouFound = '';
      state.highlight = setTimeout(() => target.removeAttribute('data-aiyou-found'), 1400);
    }
  }

  // Only index the names of settings. No field values, status messages or iframe contents.
  function search(state) {
    const query = state.input.value.trim().toLowerCase();
    if (!query) { clearSearch(state); return; }
    const hits = [];
    const match = (group, title, target, aliases = '') => {
      const label = title.toLowerCase(), terms = (label + ' ' + aliases).toLowerCase();
      if (!query.split(/\s+/).every(word => terms.includes(word))) return;
      const rank = label === query ? 0 : label.includes(query) ? 1 : 2;
      hits.push({group,title,target,rank});
    };
    for (const group of groups) {
      const panel = state.panels.get(group.id);
      match(group, group.label, null, group.description + (group.id === 'api' ? ' 密钥 key provider deepseek 通道 服务商 路由' : ''));
      const targets = [...panel.children];
      if (group.id === 'appearance' && state.addShortcut) targets.push(state.addShortcut.form);
      for (const section of targets) {
        const title = section.querySelector(':scope > h3,:scope > header > strong,:scope > summary > strong,:scope > [data-aiyou-efficiency-open] > span')?.textContent || section.getAttribute('aria-label');
        if (!title) continue;
        const aliases = section.hasAttribute('data-aiyou-screenshot-settings') ? '截图 截图并复制 截屏与标注 试截屏 全局快捷键 热键 截图快捷键 screenshot 标注 钉图 马赛克'
          : section.dataset.aiyouSettingsAdapter === 'theme' ? '皮肤 颜色 透明度 气泡 启动动画 字体'
          : section.dataset.aiyouSettingsOwner === 'conversations' ? '卡片 列表 视图 对话展示'
          : section.dataset.aiyouSettingsOwner === 'shortcuts' ? '侧栏 侧边栏 图标 拖动 拖拽'
          : section.dataset.aiyouSettingsOwner === 'reset-monitor' ? 'Tibo RSS'
          : section.dataset.aiyouSettingsOwner === 'app' ? '关闭插件 退出 AIYOUcodex'
          : section.dataset.aiyouSettingsOwner === 'efficiency' ? '目录 文件夹 路径' : '';
        match(group,title,section,aliases);
        if (section.hasAttribute('data-aiyou-screenshot-settings')) {
          const translation = section.querySelector('[data-aiyou-shot-translation]');
          if (translation) match(group, '截屏 · 中英离线翻译', translation, '截图翻译 截屏翻译 中英互译 翻译小模型 模型安装 识别文字 提取文字 OCR translation');
        }
      }
    }
    if (!state.content.hidden) state.searchScroll = state.content.scrollTop;
    state.content.hidden = true; state.results.hidden = false; state.clear.hidden = false;
    state.results.replaceChildren(); state.results.scrollTop = 0;
    for (const {group,title,target} of hits.sort((a,b) => a.rank - b.rank)) {
      const button = node('button'); button.type = 'button';
      button.append(node('span',title),node('small',target ? group.label + '  ›' : '进入分类  ›'));
      button.onclick = () => jump(state,group.id,target); state.results.append(button);
    }
    if (!hits.length) state.results.append(node('p','没有匹配的设置，试试「截屏」「主题」或「模型」。','aiyou-settings-status'));
  }

  function mountSearch(state) {
    const finder = node('div','','aiyou-settings-finder');
    const input = state.input = node('input'), clear = state.clear = node('button','×');
    const results = state.results = node('div','','aiyou-settings-results');
    input.type = 'text'; input.autocomplete = 'off'; input.placeholder = '搜索设置，如截屏、主题、API';
    input.setAttribute('aria-label','搜索全部设置'); results.setAttribute('aria-label','设置搜索结果');
    clear.type = 'button'; clear.setAttribute('aria-label','清空搜索'); results.hidden = clear.hidden = true;
    clear.onclick = () => { clearSearch(state); input.focus(); };
    input.oninput = () => search(state);
    input.onkeydown = event => {
      if (event.isComposing || event.keyCode === 229 || results.hidden) return;
      if (event.key === 'Enter' || event.key === 'ArrowDown') {
        event.preventDefault(); event.stopPropagation();
        if (event.key === 'Enter') results.querySelector('button')?.click();
        else results.querySelector('button')?.focus();
      }
    };
    results.onkeydown = event => {
      if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'ArrowUp' ? event.target.previousElementSibling || input : event.target.nextElementSibling;
      next?.focus();
    };
    finder.append(icon('search'),input,clear); state.body.prepend(finder); state.body.append(results);
  }

  function back(dialog) {
    const state = states.get(dialog); if (!state) return false;
    if (state.themeEditor?.prompt) { state.themeEditor.prompt.dismiss(); return true; }
    if (!state.results.hidden) { clearSearch(state); state.input.focus(); return true; }
    if (state.themeView) { if (!guardThemeExit(state)) closeDetail(state); return true; }
    if (state.group === 'appearance' && state.addShortcut && !state.addShortcut.form.hidden) {
      state.addShortcut.reveal(false); state.addShortcut.button.focus(); return true;
    }
    return false;
  }

  function release(state) {
    closeDetail(state);
    clearTimeout(state.highlight); state.api?.controller?.abort(); state.api?.frame?.remove();
    if (state.addShortcut) { state.addShortcut.button.remove(); state.addShortcut.form.hidden = false; state.addShortcut.form.removeAttribute('id'); }
    if (state.footer) { state.footer.removeAttribute('data-aiyou-settings-owner'); state.body.after(state.footer); }
    state.body.replaceChildren(...state.originalChildren); delete state.dialog.dataset.aiyouSettingsHub;
  }

  function card(title, description, action, label = '配置') {
    const element = node('section', '', 'aiyou-settings-card');
    const header = node('header'); header.append(node('strong', title)); element.append(header, node('p', description));
    if (action) { const button = node('button', label); button.type = 'button'; button.onclick = () => Promise.resolve().then(action).catch(error => showError(error.message)); element.append(button); }
    return element;
  }
  function showError(text) {
    const state = states.get(activeDialog); if (state) { state.status.textContent = text; state.status.setAttribute('role', 'alert'); }
  }
  function sendServicesTheme(state) {
    const frame = state.api?.frame; if (!frame?.isConnected) return;
    const computed = getComputedStyle(document.documentElement), variables = {};
    for (const role of ['text','muted','link','success','danger','warning','bg','surface','panel','card','message','composer','control','menu','border','shadow','radius-control','radius-card','radius-message','space-message-x','space-message-y']) {
      const key = '--aiyou-ui-' + role, value = computed.getPropertyValue(key).trim(); if (value) variables[key] = value;
    }
    for (const [key, role] of Object.entries({text:'text',muted:'muted',link:'accent',surface:'surface',card:'fill-card',control:'fill-control',border:'card-border'})) {
      const value = computed.getPropertyValue('--aiyou-' + role).trim();
      if (value) variables['--aiyou-ui-' + key] ||= value;
    }
    // A partial dark palette must not be paired with the iframe's light defaults.
    const surface = variables['--aiyou-ui-surface'] || variables['--aiyou-ui-card'];
    if (surface) {
      variables['--aiyou-ui-bg'] ||= surface;
      variables['--aiyou-ui-panel'] ||= surface;
    }
    frame.contentWindow?.postMessage({type: 'aiyou-model-services:theme', variables}, new URL(frame.src).origin);
  }
  async function ensureGlobalServices(state, {retry = false} = {}) {
    const api = state.api; if (!api || disposed || api.pending || api.mounted && !retry) return;
    api.controller?.abort(); api.controller = new AbortController(); api.pending = true;
    const generation = ++api.generation; api.container.replaceChildren(node('p', '正在加载全局模型与 API…'));
    try {
      const frame = await mountGlobalServicesFrame(api.container, {signal: api.controller.signal});
      if (disposed || generation !== api.generation || api.controller.signal.aborted) { frame.remove(); return; }
      api.frame = frame; api.mounted = true; frame.addEventListener('load', () => sendServicesTheme(state)); sendServicesTheme(state);
    } catch (error) {
      if (disposed || generation !== api.generation || api.controller.signal.aborted) return;
      api.container.replaceChildren(node('p', error.message)); const retryButton = node('button', '重试连接'); retryButton.type = 'button'; retryButton.onclick = () => ensureGlobalServices(state, {retry: true}); api.container.append(retryButton);
    } finally { if (generation === api.generation) api.pending = false; }
  }
  function select(state, id) {
    if (!state.panels.has(id)) return false;
    if (state.group !== id && guardThemeExit(state, () => select(state, id))) return true;
    if (!state.results.hidden) clearSearch(state);
    const changed = state.group !== id;
    if (changed && state.group) {
      closeDetail(state);
      if (id === 'api') state.api.previous = state.group;
      state.scroll.set(state.group,state.content.scrollTop);
    }
    state.group = id;
    for (const [key, panel] of state.panels) panel.hidden = key !== id;
    for (const button of state.nav.querySelectorAll('button')) { const chosen = button.dataset.aiyouSettingsCategory === id; button.setAttribute('aria-selected', String(chosen)); button.tabIndex = chosen ? 0 : -1; }
    if (changed) state.content.scrollTop = state.scroll.get(id) || 0;
    state.status.textContent = '';
    if (id === 'appearance' && changed) state.panels.get(id).querySelector('[data-aiyou-screenshot-settings]')?.dispatchEvent(new Event('aiyou:settings-visible'));
    if (id === 'api') void ensureGlobalServices(state);
    try { localStorage.setItem('aiyou.platform.settings.navigation.v1', JSON.stringify({group: id})); } catch {}
    return true;
  }
  function refresh() {
    for (const state of states.values()) {
      const version = legacy()?.getHealth?.()?.runtimeVersion;
      state.runtime.textContent = version ? '界面版本 ' + version : '等待界面载入';
      for (const entry of state.moduleStatus) {
        const ready = entry.ready();
        entry.element.textContent = ready ? '已加载' : '尚未加载';
        entry.element.dataset.error = String(!ready);
      }
    }
  }
  function resolveModuleSettings(response) {
    const pending = requests.get(response?.requestId); if (!pending) return false;
    clearTimeout(pending.timer); requests.delete(response.requestId);
    response.ok === true ? pending.resolve(response.data) : pending.reject(new Error(response.error || '模型设置未连接'));
    return true;
  }
  async function mountGlobalServicesFrame(container, {signal} = {}) {
    const kind = 'model-services';
    const binding = window.codexSidebarOpenAssetConsole;
    if (typeof binding !== 'function') throw new Error('资产与竞技场模块尚未连接。');
    const requestId = `settings-${kind}-${crypto.randomUUID()}`;
    const result = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { requests.delete(requestId); reject(new Error('全局 API 配置连接超时，请重试。')); }, 30000);
      const abort = () => { clearTimeout(timer); requests.delete(requestId); reject(new Error('设置读取已取消。')); };
      if (signal?.aborted) return abort();
      signal?.addEventListener('abort', abort, {once: true});
      requests.set(requestId, {resolve: value => { signal?.removeEventListener('abort', abort); resolve(value); }, reject: error => { signal?.removeEventListener('abort', abort); reject(error); }, timer});
      try { binding(JSON.stringify({action: 'settings', kind, requestId})); }
      catch (error) { clearTimeout(timer); requests.delete(requestId); reject(error); }
    });
    if (disposed || signal?.aborted || !container.isConnected) throw new Error('设置视图已关闭。');
    const url = new URL(result?.url);
    const controlled = url.protocol === 'https:' && url.hostname === 'web-sandbox.oaiusercontent.com' && new RegExp('^/__codex_asset_console__/[a-f0-9]{32,128}/'+kind+'/ui/','i').test(url.pathname);
    const fixture = location.protocol === 'http:' && url.origin === location.origin && ['127.0.0.1', 'localhost'].includes(url.hostname)&&url.pathname.endsWith('/'+kind+'/ui/');
    if ((!controlled && !fixture) || url.username || url.password) throw new Error('全局配置地址不受信任。');
    const frame = document.createElement('iframe');
    frame.title = '全局模型与 API'; frame.dataset.aiyouModelServices = '';
    frame.src = url.href;
    container.replaceChildren(frame); return frame;
  }
  function open(group) {
    legacy()?.openShortcutSettings?.();
    const dialog = document.querySelector('[data-aiyou-settings-hub]');
    if (!dialog) return false;
    const state = states.get(dialog); activeDialog = dialog;
    return state && select(state, group || state.group);
  }
  function mount(dialog) {
    if (disposed || !dialog) return false;
    for (const [previous, state] of states) if (!previous.isConnected) { release(state); states.delete(previous); }
    if (states.has(dialog)) { activeDialog = dialog; refresh(); return true; }
    const body = dialog.querySelector('.codex-shortcut-settings-body'); if (!body) return false;
    const children = [...body.children];
    const nav = node('nav', '', 'aiyou-settings-nav'); nav.setAttribute('aria-label', '设置分类'); nav.setAttribute('role', 'tablist'); nav.setAttribute('aria-orientation', 'vertical');
    const content = node('div', '', 'aiyou-settings-content'), panels = new Map();
    for (const group of groups) {
      const button = node('button'); button.append(icon(group.id),node('span',group.label)); button.type = 'button'; button.dataset.aiyouSettingsCategory = group.id; button.setAttribute('role', 'tab');
      const panel = node('section'); panel.dataset.aiyouSettingsPanel = group.id; panel.setAttribute('role', 'tabpanel');
      panel.id = `aiyou-settings-${group.id}`; button.setAttribute('aria-controls', panel.id);
      button.title = group.description; panel.setAttribute('aria-label',group.label);
      panels.set(group.id, panel); content.append(panel); nav.append(button);
    }
    for (const child of children) {
      const group = panels.has(child.dataset.aiyouSettingsGroup) ? child.dataset.aiyouSettingsGroup : 'system';
      if (group !== 'api') panels.get(group).append(child);
    }
    const appearance = panels.get('appearance');
    const shot = appearance.querySelector('[data-aiyou-screenshot-settings]');
    if (shot) appearance.prepend(shot);
    body.replaceChildren(nav, content); dialog.dataset.aiyouSettingsHub = 'codex';
    const status = node('p', '', 'aiyou-settings-status'); status.setAttribute('role', 'status'); content.append(status);
    const runtime = node('p', '', 'aiyou-settings-status');
    const diagnostics = node('details','','aiyou-settings-module'), heading = node('summary');
    heading.append(node('strong','运行信息')); diagnostics.append(heading,runtime);
    const footer = dialog.querySelector('.codex-shortcut-settings-footer');
    const state = {dialog, body, originalChildren: children, nav, content, panels, status, runtime, group: null, moduleStatus: [], scroll: new Map(), footer};
    mountSearch(state);
    const menu = appearance.querySelector('[data-codex-shortcut-visibility-list]')?.parentElement;
    const form = appearance.querySelector('[data-codex-shortcut-custom-form]');
    if (menu && form) {
      const button = node('button','','aiyou-settings-menu-add'); button.type = 'button';
      form.id = 'aiyou-new-shortcut-form'; button.setAttribute('aria-controls',form.id);
      const reveal = visible => {
        form.hidden = !visible;
        button.setAttribute('aria-expanded',String(visible));
        button.textContent = visible ? '收起表单' : '＋ 新建入口';
      };
      button.onclick = () => {
        reveal(form.hidden);
        if (!form.hidden) { form.scrollIntoView({block:'nearest'}); form.elements.name.focus({preventScroll:true}); }
      };
      reveal(false); menu.prepend(button); menu.querySelector('[data-codex-shortcut-visibility-list]').before(form);
      state.addShortcut = {button,form,reveal};
    }
    states.set(dialog, state); activeDialog = dialog;
    for (const button of nav.querySelectorAll('button')) button.onclick = () => {
      if (state.group === button.dataset.aiyouSettingsCategory) {
        if (guardThemeExit(state, () => button.click())) return;
        closeDetail(state); state.content.scrollTop = 0;
      }
      select(state, button.dataset.aiyouSettingsCategory);
    };
    nav.onkeydown = event => {
      if (!['ArrowDown','ArrowUp','ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return;
      const buttons = [...nav.querySelectorAll('button')], index = buttons.indexOf(document.activeElement);
      const step = getComputedStyle(nav).display === 'grid' && ['ArrowUp','ArrowDown'].includes(event.key) ? 3 : 1;
      const move = ['ArrowDown','ArrowRight'].includes(event.key) ? step : -step;
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 : (index + move + buttons.length) % buttons.length;
      event.preventDefault(); buttons[next].click(); buttons[next].focus();
    };
    const onClose = () => { clearSearch(state); closeDetail(state); }; dialog.addEventListener('close', onClose); listeners.push(() => dialog.removeEventListener('close', onClose));
    const agentActions = [
      ['Agent 工作区', '连接与管理不同平台 Agent，查看上下文接力、资源迁移和回执。', () => window.__aiyouAgentWorkspace__],
      ['Claude 连接', '使用本机 Claude Code 的登录与模型配置，不复制宿主凭证。', () => window.__aiyouClaudeInjection__],
    ];
    for (const [label, description, getter] of agentActions) panels.get('agents').append(card(label, description, async () => { const owner = getter(); if (typeof owner?.open !== 'function' || await owner.open() === false) throw new Error('Agent 模块尚未连接'); }, '打开'));
    const servicesContainer = node('div', '', 'aiyou-global-services'); servicesContainer.dataset.aiyouGlobalServices = ''; panels.get('api').append(servicesContainer); state.api = {container: servicesContainer, pending: false, mounted: false, dirty: false, generation: 0};
    const theme = card('主题与开机动画','调整配色、透明度、对话气泡和开机动画。',() => openDetail('theme'));
    theme.dataset.aiyouSettingsAdapter = 'theme';
    if (shot) shot.after(theme); else appearance.prepend(theme);
    // Keep the original DeepSeek owner available even when the model service is offline.
    const oldProvider = children.find(child => child.matches('[data-deepseek-settings-form]'));
    if (oldProvider) {
      const advanced = node('details','','aiyou-settings-module');
      const toggle = node('summary'); toggle.append(node('strong','原有 DeepSeek 密钥'));
      advanced.append(toggle,oldProvider); panels.get('api').append(advanced);
    }
    const modules = [
      ['Agent 工作区', () => !!window.__aiyouAgentWorkspace__?.open, '管理本机 Agent 与可迁移的资源。'],
      ['Claude Code', () => !!window.__aiyouClaudeInjection__?.open, '需要本机 Claude Code 及有效登录。'],
      ['AIYOUMOVIE', () => !!window.__aiyouOpenChatCut__?.open, '可在上方管理剪辑工具的安装与连接。'],
      ['截屏与快捷键', () => typeof window.__AIYOUCODEX_APP_REQUEST__ === 'function', '在外观与布局中配置截屏快捷键。'],
    ];
    panels.get('modules').append(node('p','界面加载状态 · 展开查看说明','aiyou-settings-status'));
    for (const [name,ready,description] of modules) {
      const element = node('details','','aiyou-settings-module'), summary = node('summary');
      const indicator = node('span'); summary.append(node('strong',name),indicator);
      element.append(summary,node('p',description));
      panels.get('modules').append(element); state.moduleStatus.push({ready,element:indicator});
    }
    panels.get('system').append(diagnostics);
    if (footer) { footer.dataset.aiyouSettingsOwner = 'app'; panels.get('system').append(footer); }
    let selected; try { selected = JSON.parse(localStorage.getItem('aiyou.platform.settings.navigation.v1'))?.group; } catch {}
    select(state, panels.has(selected) ? selected : 'appearance'); refresh(); return true;
  }
  const onServicesMessage = event => {
    for (const state of states.values()) {
      const frame = state.api?.frame;
      if (!frame || event.source !== frame.contentWindow || event.origin !== new URL(frame.src).origin) continue;
      if (event.data?.type === 'aiyou-model-services:ready') sendServicesTheme(state);
      else if (event.data?.type === 'aiyou-model-services:dirty') state.api.dirty = event.data.dirty === true;
      else if (event.data?.type === 'aiyou-model-services:close' && state.group === 'api') select(state, state.api.previous || 'appearance');
    }
  };
  window.addEventListener('message', onServicesMessage); listeners.push(() => window.removeEventListener('message', onServicesMessage));
  const servicesThemeObserver = new MutationObserver(() => {
    for (const state of states.values()) if (state.api?.mounted) sendServicesTheme(state);
  });
  servicesThemeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-aiyou-theme','style','class']});
  servicesThemeObserver.observe(document.head,{childList:true,subtree:true});
  window[KEY] = {
    version:VERSION, mount, open, openDetail, refresh, resolveModuleSettings, back,
    beforeClose(dialog) {
      const state = states.get(dialog);
      if (!state) return true;
      if (guardThemeExit(state, () => dialog.close())) return false;
      clearSearch(state); closeDetail(state); return true;
    },
    dispose() {
      disposed = true; servicesThemeObserver.disconnect();
      for (const state of states.values()) release(state);
      for (const pending of requests.values()) { clearTimeout(pending.timer); pending.reject(new Error('设置视图已重新加载。')); }
      requests.clear(); states.clear(); listeners.splice(0).forEach(close => close()); style.remove();
      if (window[KEY]?.mount === mount) delete window[KEY];
    }
  };
  if (existing) mount(existing);
})();

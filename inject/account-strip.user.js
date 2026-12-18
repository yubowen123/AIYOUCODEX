;(() => {
  function install(){
    const native = window.__aiyouNativeAccounts__;
    const host = window.__codexConversationPreviewInjection__;
    if (!native || !host || window.__AIYOUCODEX_ENHANCEMENT_DISABLED__ || window.top !== window) return;
    window.__aiyouAccountStrip__?.destroy();
    const mount = document.createElement("div");
    mount.id = "aiyoucodex-account-strip";
    const shadow = mount.attachShadow({mode:"open"});
    const style = document.createElement("style");
    style.textContent = [
      ":host{all:initial;position:fixed;top:0;left:0;z-index:2147483000;pointer-events:none;--ink:var(--aiyou-text,CanvasText);--muted:var(--aiyou-muted,color-mix(in srgb,CanvasText 63%,Canvas));--edge:var(--aiyou-card-border,color-mix(in srgb,CanvasText 20%,Canvas));--surface:var(--aiyou-surface,Canvas);--accent:var(--aiyou-accent,#4e93e8);color:var(--ink);font:12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-variant-numeric:tabular-nums}",
      "*,*::after{box-sizing:border-box} [hidden]{display:none!important} .bar,.panel,.bar *,.panel *{-webkit-app-region:no-drag;app-region:no-drag;pointer-events:auto}",
      ".bar,.panel{position:fixed;display:flex;gap:5px;align-items:center} button{font:inherit;color:inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;background:none;border:1px solid transparent;padding:0;border-radius:9px;outline-offset:2px} button:disabled{cursor:default} button:focus-visible{outline:2px solid var(--accent)}",
      ".chip,.more,.add{height:28px;flex:none;border-color:var(--edge);background:var(--aiyou-fill-control,color-mix(in srgb,var(--surface) 85%,transparent))} .chip{padding:0 7px 0 4px;gap:5px;border-radius:15px;font-weight:600;font-size:11px;letter-spacing:-.15px} .chip[aria-current=true]{border-color:color-mix(in srgb,var(--accent) 82%,var(--edge));background:color-mix(in srgb,var(--surface) 91%,var(--accent))}",
      ".bar.compact{gap:2px} .compact .chip{width:25px;height:36px;flex-direction:column;gap:0;padding:1px 0;border-radius:9px;font-size:9px} .compact .chip small{min-width:0;line-height:11px} .compact .more{width:25px;font-size:10px}",
      ".chip[data-running=true]{position:relative;box-shadow:inset 0 0 0 1px #33be8e}.chip[data-running=true]::after{content:'';position:absolute;top:0;right:1px;width:7px;height:7px;border-radius:50%;background:#33be8e;box-shadow:0 0 0 1px var(--surface)}",
      ".chip{width:62px} .chip small{font:inherit;min-width:25px;text-align:center} .chip[data-low=true] small,.down{color:color-mix(in srgb,#f06048 85%,var(--ink))} .add,.more{border-radius:50%;width:26px;height:26px;color:var(--muted)} .more{font-weight:600;font-size:11px} .add{font:18px/1 sans-serif;border-style:dashed}",
      ".avatar{display:grid;place-items:center;overflow:hidden;border-radius:50%;width:19px;height:19px;flex:none;color:white;background:var(--tint);font-size:10px;font-weight:600} .avatar img{width:100%;height:100%;object-fit:cover} .panel .avatar{width:34px;height:34px;font-size:14px}",
      ".panel{display:block;width:min(364px,calc(100vw - 16px));color:var(--ink);background:color-mix(in srgb,var(--surface) 97%,transparent);border:1px solid var(--edge);border-radius:16px;box-shadow:0 10px 32px #0004,0 2px 6px #0002;backdrop-filter:blur(24px);padding:10px;overflow-y:auto;overscroll-behavior:contain}",
      ".heading,.row,.info,.actions{display:flex;align-items:center;gap:9px} .heading{margin:0 4px 8px;font-weight:600;font-size:13px} .heading small{font-weight:400;color:var(--muted)} .heading button{margin-left:auto;gap:4px;color:var(--muted);font-weight:400;font-size:11px;height:24px;padding:0 6px}",
      ".row{padding:11px 8px;border:1px solid transparent;border-radius:11px;margin:2px 0} .row[data-current=true]{background:color-mix(in srgb,var(--accent) 6%,transparent)} .row[data-highlight=true]{border-color:var(--edge);background-color:color-mix(in srgb,var(--ink) 6%,transparent)}",
      ".body{flex:1;min-width:0} .info{justify-content:space-between;gap:5px} .name{font-size:13px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis} .pct{white-space:nowrap;font-size:11px;font-weight:600} .stamp,.hint{font-size:11px;color:var(--muted)} .meter{height:4px;overflow:hidden;background:color-mix(in srgb,var(--muted) 20%,transparent);border-radius:3px;margin:6px 0 4px} .meter i{display:block;height:100%;background:var(--accent);border-radius:3px}",
      ".rowBtns{display:grid;gap:3px}.exit{font-size:11px;color:var(--muted);height:21px}.exit:hover{color:#ec6654!important}.choose{font-size:12px;border-color:var(--edge);height:28px;width:48px;flex:none} .choose[aria-current=true]{background:none;border-color:transparent;color:var(--muted)} .actions{flex-wrap:wrap;border-top:1px solid var(--edge);margin-top:6px;padding:9px 2px 0;justify-content:space-between} .actions button{height:30px;font-weight:600;padding:0 7px} button:hover:not(:disabled){color:var(--ink);background:color-mix(in srgb,var(--ink) 12%,var(--surface));border-color:var(--edge)} .notice{padding:6px;font-size:12px;color:var(--ink)}",
      ".desktopTools{gap:4px 6px} .desktopTools button{font-size:11px;flex:none;padding:0 5px} .selectedIdentity{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 138px;padding:0 4px;font-size:12px;font-weight:600} .selectedIdentity .avatar{width:22px;height:22px;font-size:11px} .selectedIdentity bdi{overflow:hidden;white-space:nowrap;text-overflow:ellipsis} .selectedIdentity small{flex:none;color:var(--muted);font-size:11px;font-weight:400}",
      ".quotaTimes{display:grid;gap:4px;margin:7px 0 3px;font-size:11px;line-height:1.45;font-variant-numeric:tabular-nums;color:var(--muted)} .quotaTimes>div{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:2px 6px} .quotaTimes time{color:var(--ink)} .quotaTimes .usable{color:var(--accent);font-weight:600} .quotaTimes .reset{height:24px;font-size:11px;font-weight:600;padding:0 8px;border-color:var(--accent);color:var(--accent)} .quotaTimes .reset:disabled{opacity:.55} .resetPrompt{padding:8px 0;line-height:1.5} .resetPrompt button{height:28px;padding:0 10px;font-size:12px;border-color:var(--edge)} .resetPrompt .accept{background:var(--accent);color:var(--surface);font-weight:600} .resetPrompt .actions{border:none;padding-top:0} .notice[role=status]{overflow-wrap:anywhere}"
    ].join("\n");
    shadow.append(style);
    function element(tag, parent, className="", text="") {
      const node = document.createElement(tag);
      node.className = className;
      node.textContent = text;
      parent.append(node);
      return node;
    }
    const abort = new AbortController();
    const on = (el,type,fn,options={}) => el.addEventListener(type,fn,{...options,signal:abort.signal});
    const bar = element("div",shadow,"bar");
    bar.setAttribute("role","group");
    bar.setAttribute("aria-label","切换 Codex 账号");
    const panel = element("section",shadow,"panel");
    panel.setAttribute("aria-label","账号详情");
    panel.hidden = bar.hidden = true;
    const heading = element("div",panel,"heading");
    const label=element("span",heading,"","我的账号");
    const count = element("small",heading);
    const refresh = element("button",heading,"","↻  刷新额度");
    const list = element("div",panel,"list");
    const limits = element("div",panel,"notice hint","执行服务未连接。更新后请完全退出 ChatGPT，再从 AIYOUcodex 启动一次。");
    const foot = element("div",panel,"actions");
    const add = element("button",foot,"","＋ 添加账号");
    const retry = element("button",foot,"","重新授权");
    retry.title="作废本次请求并在系统浏览器中打开新的授权页";
    retry.hidden=true;
    const isolated = element("button",foot,"","独立窗口授权");
    isolated.title="登录会话失效时，结束未完成的请求并在临时浏览器窗口重新授权。已有账号不受影响。";
    const cancel = element("button",foot,"","取消添加");
    cancel.hidden=true;
    const desktop=element("div",panel,"actions desktopTools");
    const selectedIdentity=element("div",desktop,"selectedIdentity");
    const settings=element("button",desktop,"","桌面设置");
    const desktopUsage=element("button",desktop,"","桌面用量");
    desktop.hidden=true;
    let anchor=null;
    for(const [button,key] of [[settings,"profile"],[desktopUsage,"usage"]]){
      button.onclick=()=>{hide();host.openDesktopAccountMenu?.(key);};
    }
    const confirm = element("div",panel,"notice");
    const explanation=element("div",confirm);
    confirm.hidden=true;
    const buttons=element("div",confirm,"actions");
    const dismiss=element("button",buttons,"","取消");
    const leaveAccount=element("button",buttons,"down","确认退出");
    let confirming=null, resetPrompt=null;
    const notice = element("div",panel,"notice");
    notice.setAttribute("role","status");
    notice.hidden = true;
    let service, model, pending, lastSlot, frame, closing, highlight, lastSize="", photo="", photoSrc=null;
    const colors = ["#586da4","#357e76","#97669d","#9d663c","#577397"];
    const percent = p => p.remaining == null ? "—" : p.remaining+"%";
    function avatar(parent,p) {
      const face = element("span",parent,"avatar",Array.from(p.name)[0]?.toUpperCase() || "?");
      face.style.setProperty("--tint",colors[model.profiles.indexOf(p)%colors.length]);
      if (p.avatar) {
        face.textContent="";
        const img=element("img",face);
        img.alt="";
        img.referrerPolicy="no-referrer";
        img.src=p.avatar;
        img.onerror=()=>{ face.textContent=Array.from(p.name)[0] || "?"; };
      }
    }
    function time(p) {
      if (!model.execution && p.id!==model.currentId && !p.checkedAt) return model.canSwitch ? "切换后读取额度" : "仅当前账号可查额度";
      if (!model.execution && p.id!==model.currentId && p.checkedAt) p={...p,stale:true};
      if (!p.checkedAt) return p.refreshing ? "正在读取额度…" : "额度暂不可用";
      const stamp = new Date(p.checkedAt);
      const fmt = n => String(n).padStart(2,"0");
      return (p.stale ? "上次数据 " : "更新于 ") + fmt(stamp.getMonth()+1)+"/"+fmt(stamp.getDate())+" "+fmt(stamp.getHours())+":"+fmt(stamp.getMinutes());
    }
    function hide() {
      clearTimeout(closing);
      if(anchor)schedule();
      anchor?.setAttribute("aria-expanded","false");
      anchor=null;
      resetPrompt?.remove();resetPrompt=null;
      panel.hidden=true;
      confirm.hidden=true;confirming=null;
      highlight=null;
      if(!pending) notice.hidden=true;
    }
    function show(id,fromRail=false) {
      clearTimeout(closing);
      if(anchor && !fromRail && !pending){hide();layout();}
      if (bar.hidden && !anchor) return;
      if(panel.hidden && !pending) {
        feedback(service?.adding()?"请在最新打开的浏览器页面继续。若提示无法启动登录，请点「独立窗口授权」。":"");
        if(model?.routing?.version>=2)service?.inspect();
      }
      highlight=id;
      panel.hidden=false;
      if(anchor)positionRailPanel();
      else if(panel.style.top==="auto")layout();
      for(const row of list.children) row.dataset.highlight=String(row.dataset.id===id);
    }
    function leave() {
      if(anchor)return;
      clearTimeout(closing);
      closing=setTimeout(()=>{if (!pending && !panel.matches(":hover") && !bar.matches(":hover") && !shadow.activeElement?.matches(":focus-visible")) hide();},240);
    }
    function feedback(message) {
      notice.textContent=message;
      notice.hidden=!message;
    }
    async function request(action,id) {
      if(pending || !model) return;
      show(id,!!anchor);
      pending=true;
      feedback(({refresh:"正在刷新…",add:"正在请求官方授权…",retry:"正在重新请求授权…",isolated:"正在打开独立窗口…",isolatedRetry:"正在重新申请独立授权…",switch:"正在切换账号…",logout:"正在退出…",cancel:"正在取消…",reset:"正在核对账号并提交重置，请勿重复点击…"})[action]);
      try {
        const message=await service.action(action,id,model.version);
        feedback(message);
        if(action==="reset" && message && !panel.hidden)notice.scrollIntoView({block:"nearest"});
        if(!message && (action==="switch" || action==="logout")) hide();
      } finally {
        pending=false;
        retry.hidden=cancel.hidden=!service.adding();
        add.hidden=service.adding() || !model || model.profiles.length>=model.max;
        isolated.hidden=cancel.hidden && add.hidden;
      }
    }
    function positionRailPanel(){
      if(!anchor?.isConnected){hide();return;}
      const rect=anchor.getBoundingClientRect();
      panel.style.top="auto";
      panel.style.bottom=Math.max(8,innerHeight-rect.bottom)+"px";
      panel.style.maxHeight=Math.max(40,rect.bottom-8)+"px";
      panel.style.left=Math.max(8,Math.min(innerWidth-372,rect.right+8))+"px";
    }
    function showRail(button){
      if(!model?.execution)return false;
      if(anchor===button && !panel.hidden){hide();return true;}
      hide();
      anchor=button;
      button.setAttribute("aria-expanded","true");
      show(model.currentId,true);
      refresh.focus({preventScroll:true});
      return true;
    }
    function plan(p){
      return p?.plan && p.plan!=="unknown"?p.plan.replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase()):"";
    }
    const railPhotos=new WeakMap();
    function renderRail(key,button){
      if(!model?.execution || (!model.currentId && !model.profiles.length))return false;
      const p=model.profiles.find(x=>x.id===model.currentId);
      const value=p?percent(p):"—";
      const label=p?[selectionLabel()+"执行账号",p.name,plan(p),p.period+"剩余 "+value,time(p)].filter(Boolean).join(" · "):"请选择执行账号";
      button.dataset.aiyouExecution=p?.remaining!=null && p.remaining<=10?"low":"normal";
      button.disabled=false;
      button.title=label;
      button.setAttribute("aria-label",label);
      button.removeAttribute("aria-description");
      button.setAttribute("aria-haspopup","dialog");
      button.setAttribute("aria-expanded",String(anchor===button));
      if(key==="usage"){
        const text=button.querySelector("[data-aiyou-rail-usage-value]");
        if(text && text.textContent!==value)text.textContent=value;
      }else{
        let face=button.querySelector("[data-execution-avatar]");
        if(!face){
          face=document.createElement("span");
          face.dataset.executionAvatar="";
          face.setAttribute("aria-hidden","true");
          button.append(face);
        }
        const initial=Array.from(p?.name||"?")[0]?.toUpperCase()||"?";
        face.style.backgroundColor=p?colors[model.profiles.indexOf(p)%colors.length]:colors[0];
        if(p?.avatar){
          if(railPhotos.get(face)!==p.avatar){
            const image=document.createElement("img");
            image.alt="";
            image.referrerPolicy="no-referrer";
            image.onerror=()=>{if(image.parentElement===face)face.textContent=initial;};
            image.src=p.avatar;
            railPhotos.set(face,p.avatar);
            face.replaceChildren(image);
          }
        }else {
          railPhotos.delete(face);
          if(face.firstElementChild || face.textContent!==initial)face.textContent=initial;
        }
      }
      return true;
    }
    function route(){
      const r=model.routing;
      return r?.threadId && r.threadId===host.getActiveTaskContext?.()?.threadId?r:null;
    }
    function selectionLabel(){
      if(!model.execution)return "当前";
      const r=route();
      if(!model.routing?.guardedSwitch)return "待核验";
      if(!r?.active || r.external)return "已选";
      return r.runningId===model.currentId?"本轮":"下轮";
    }
    function resetTime(seconds){
      const at=new Date(seconds*1000), now=new Date();
      if(!Number.isFinite(at.getTime()))return "";
      if(at<=now)return "等待刷新";
      const two=x=>String(x).padStart(2,"0");
      const date=at.toDateString()===now.toDateString()?"今天":two(at.getMonth()+1)+"/"+two(at.getDate());
      return date+" "+two(at.getHours())+":"+two(at.getMinutes());
    }
    function renderQuota(parent,p,current){
      const group=element("div",parent,"quotaTimes");
      const times=(p.resetWindows||[]).filter(w=>Number.isFinite(w.resetsAt)&&w.resetsAt>0)
        .sort((a,b)=>a.minutes-b.minutes);
      for(const w of times){
        const period=w.minutes===300?"5 小时":w.minutes>=10000&&w.minutes<=11520?"每周":w.minutes&&w.minutes%1440===0?w.minutes/1440+" 天":w.minutes?w.minutes+" 分钟":"额度";
        const line=element("div",group);
        element("span",line,"",period+"自动重置");
        const at=element("time",line,"",resetTime(w.resetsAt));
        at.title=new Date(w.resetsAt*1000).toLocaleString()+" · 剩余 "+w.remaining+"%";
      }
      const known=Number.isSafeInteger(p.resetCount)&&p.resetCount>=0;
      if(!times.length && !current && !known){group.remove();return;}
      if(!times.length && current && !p.refreshing)element("div",group,"",model.legacyReset?"重启后可查自动重置时间":"自动重置时间未返回");
      if(!known && !current)return;
      const credits=element("div",group);
      const checked=Date.parse(p.resetCheckedAt||p.checkedAt);
      const stale=p.stale||!Number.isFinite(checked)||Date.now()-checked>300000;
      element("span",credits,known&&p.resetCount>0&&!stale?"usable":"",
        (known?"可用重置 "+p.resetCount+" 次":p.refreshing?"正在查询重置次数…":"重置次数未返回")+(known&&stale?" · 待刷新":""));
      if(p.resetCheckedAt)element("span",credits,"","核对于 "+new Date(checked).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit",hour12:false}));
      if(!current || (model.execution && !model.routing?.guardedSwitch) || !p.canReset || !known || p.resetCount===0 || stale || p.refreshing || service?.adding())return;
      const run=element("button",credits,"reset","立即重置");
      run.setAttribute("aria-label","重置 "+p.name+" 的额度");
      run.onclick=()=>{
        if(pending || model.currentId!==p.id || resetPrompt?.isConnected)return;
        const version=model.version;
        confirm.hidden=true;confirming=null;
        const prompt=resetPrompt=element("div",parent,"resetPrompt");
        element("div",prompt,"","使用「"+p.name+"」的 1 次重置？当前可用 "+p.resetCount+" 次。");
        const bar=element("div",prompt,"actions");
        const cancel=element("button",bar,"","取消");
        const ok=element("button",bar,"accept","确认使用 1 次");
        cancel.onclick=()=>{prompt.remove();resetPrompt=null;run.focus({preventScroll:true});};
        ok.onclick=()=>{
          if(!prompt.isConnected || pending || model.currentId!==p.id || model.version!==version)return;
          prompt.remove();resetPrompt=null;run.disabled=true;
          void request("reset",p.id).finally(()=>{run.disabled=false;});
        };
        cancel.focus();prompt.scrollIntoView({block:"nearest"});
      };
    }
    function renderRows() {
      resetPrompt=null;
      const active=shadow.activeElement?.dataset?.target;
      count.textContent=model.profiles.length+" / "+model.max;
      label.textContent=model.execution?"执行账号":"我的账号";
      desktop.hidden=!model.execution || !host.openDesktopAccountMenu;
      // The selection follows execution. The two native commands still
      // belong to the signed-in desktop session, independently of selection.
      const selected=model.profiles.find(p=>p.id===model.currentId);
      selectedIdentity.replaceChildren();
      selectedIdentity.title=selected?"已选执行账号 · "+selected.name:"未选择执行账号";
      if(selected){
        avatar(selectedIdentity,selected);
        element("small",selectedIdentity,"",selectionLabel());
        element("bdi",selectedIdentity,"",selected.name);
      }else selectedIdentity.textContent="未选择执行账号";
      for(const button of [settings,desktopUsage]){
        button.title="打开桌面登录账号的"+(button===settings?"设置":"用量")+"，不会切换执行账号";
        button.setAttribute("aria-label",button.title);
      }
      limits.hidden=!model.execution && (model.canSwitch || model.profiles.length<=1);
      if(model.execution){
        const r=route();
        limits.textContent=!model.profiles.length?"尚无执行账号，请添加账号。":
          !model.currentId?"请选择执行账号后再发送消息。":
          !model.routing?.guardedSwitch?"旧后台无法核验实际请求账号，已暂停切换。请完全退出 ChatGPT，再从 AIYOUcodex 启动。重置数据仅供查看。":
          r?.active && !r.external?"本轮执行 · "+(model.profiles.find(p=>p.id===r.runningId)?.name||"身份待核验")+"。请在本轮结束后再切换。":
          !model.routing?.version?"切换仅对新一轮生效。请完全退出 ChatGPT，从 AIYOUcodex 重启以启用模型联动。":
          model.pickerFailed?"模型列表未刷新，请点击上方刷新重试。":
          r?.external?"本轮使用独立配置的 DeepSeek。所选账号用于 GPT。":
          model.unavailable?"部分账号暂时无法连接，请刷新。":
          "GPT 模型随所选账号更新，原对话和分区保留。";
      }
      retry.hidden=cancel.hidden=!service?.adding();
      add.hidden=!cancel.hidden || model.profiles.length>=model.max;
      isolated.hidden=cancel.hidden && add.hidden;
      refresh.disabled=model.profiles.some(p=>p.refreshing);
      refresh.textContent=refresh.disabled ? "正在刷新…" : "↻  刷新额度";
      list.replaceChildren();
      for(const p of model.profiles) {
        const current=p.id===model.currentId;
        const row=element("div",list,"row");
        row.dataset.id=p.id;
        row.dataset.current=String(current);
        row.dataset.highlight=String(p.id===highlight);
        avatar(row,p);
        const body=element("div",row,"body");
        const info=element("div",body,"info");
        element("strong",info,"name",p.name).title=p.name;
        const low = p.remaining!=null && p.remaining<=10;
        element("span",info,"pct"+(low?" down":""),p.signedIn===false ? "未登录" : p.period+"剩余 "+percent(p));
        const meter=element("div",body,"meter");
        meter.hidden=p.remaining==null;
        const fill=element("i",meter);
        fill.style.width=(p.remaining || 0)+"%";
        if (low) fill.style.background="#ee694c";
        const tag=route()?.runningId===p.id?"本轮执行 · ":model.execution && !p.canLogout?"桌面登录 · ":"";
        element("div",body,"stamp",tag+(plan(p)?plan(p)+" · ":"")+time(p));
        renderQuota(body,p,current);
        const group=element("div",row,"rowBtns");
        const choose=element("button",group,"choose",current?selectionLabel():p.signedIn===false?"登录":"切换");
        if(model.execution && p.canLogout){
          const exit=element("button",group,"exit","退出");
          exit.setAttribute("aria-label","退出 "+p.name);
          exit.onclick=()=>{
            resetPrompt?.remove();resetPrompt=null;
            confirming={id:p.id,version:model.version};
            explanation.textContent="只退出「"+p.name+"」的执行登录，保留桌面登录、其他账号和本地对话。"+(current?"退出后请重新选择执行账号。":"");
            confirm.hidden=false;
            dismiss.focus();
          };
        }
        choose.dataset.target=p.id;
        choose.setAttribute("aria-current",String(current));
        const locked=model.execution && (!model.routing?.guardedSwitch || !!route()?.active);
        choose.disabled=current || !model.canSwitch || locked;
        if(!current && locked){
          choose.textContent="暂不可切";
          choose.style.width="auto";
          choose.title=limits.textContent;
        }
        if(!current && !model.canSwitch) {
          choose.textContent="已保存";
          choose.title=limits.textContent;
          choose.style.opacity=".7";
        }
        choose.onclick=()=>request("switch",p.id);
        if(active===p.id) choose.focus({preventScroll:true});
      }
    }
    function renderBar(width) {
      const focused=shadow.activeElement?.dataset?.chip;
      bar.replaceChildren();
      const n=model.profiles.length;
      if(!n){
        const plus=element("button",bar,"add","+");
        plus.setAttribute("aria-label","添加执行账号");
        plus.onpointerenter=plus.onfocus=()=>show();
        plus.onclick=()=>request("add");
        return;
      }
      const compact=width<n*60-5;
      bar.classList.toggle("compact",compact);
      const reserveAdd=n<model.max && width>=(compact?n*27+28:n*60+26);
      const space=width-(reserveAdd?31:0);
      const step=Math.min(67,Math.floor((space+5)/n));
      const slots=Math.floor((space+2)/27);
      const limit=compact && slots<n ? Math.max(0,slots-1) : n;
      const visible=model.profiles.slice(0,limit);
      if(limit && model.currentId && !visible.some(p=>p.id===model.currentId)) visible[limit-1]=model.profiles.find(p=>p.id===model.currentId);
      for(const p of visible) {
        const current=p.id===model.currentId;
        const chip=element("button",bar,"chip");
        if(!compact && limit===n && step<67) {
          chip.style.width=(step-5)+"px";
          chip.style.gap="2px";
          chip.style.padding="0 3px";
        }
        chip.dataset.chip=p.id;
        chip.dataset.low=String(p.remaining!=null && p.remaining<=10);
        chip.setAttribute("aria-current",String(current));
        const running=route()?.runningId===p.id;
        chip.dataset.running=String(running);
        const role=running?"本轮执行":current?selectionLabel()+"账号":model.execution && (!model.routing?.guardedSwitch || route()?.active)?"暂不可切换":model.canSwitch?"切换账号":"已保存";
        chip.setAttribute("aria-label",p.name+"，"+(p.signedIn===false?"待登录":p.period+"剩余 "+percent(p))+"，"+role);
        chip.title=p.name+" · "+role;
        avatar(chip,p);
        element("small",chip,"",p.signedIn===false?"登录":percent(p));
        chip.onpointerenter=chip.onfocus=()=>show(p.id);
        chip.onclick=()=>current || !model.canSwitch || (model.execution && (!model.routing?.guardedSwitch || route()?.active)) ? show(p.id) : request("switch",p.id);
        if(focused===p.id && !panel.hidden) chip.focus({preventScroll:true});
      }
      if(limit<n) {
        const more=element("button",bar,"more",limit?"+"+(n-limit):String(n));
        more.setAttribute("aria-label","查看全部账号");
        more.onclick=more.onpointerenter=more.onfocus=()=>show(model.currentId);
      }
      if(reserveAdd) {
        const plus=element("button",bar,"add","+");
        plus.setAttribute("aria-label","添加账号");
        plus.onpointerenter=plus.onfocus=()=>show();
        plus.onclick=()=>request("add");
      }
    }
    const resize=new ResizeObserver(schedule);
    const replacement=new MutationObserver(()=>{
      if(!lastSlot?.isConnected || bar.hidden) schedule();
    });
    const controlsObserver=new MutationObserver(schedule);
    replacement.observe(document.getElementById("root") || document.body,{childList:true,subtree:true});
    on(document,"visibilitychange",schedule);
    on(window,"focus",schedule);
    function schedule() { if (!frame) frame=requestAnimationFrame(()=>{frame=0;layout();}); }
    function layout() {
      if(!model) return;
      if(anchor)positionRailPanel();
      else panel.style.bottom="auto";
      const slot=[...document.querySelectorAll('header[data-app-shell-titlebar="true"] [data-app-shell-header-slot="start"]')]
        .find(el=>el.offsetWidth>0 && el.offsetHeight>0);
      if(lastSlot!==slot) {
        resize.disconnect();
        controlsObserver.disconnect();
        if(slot) {
          resize.observe(slot);
          controlsObserver.observe(slot,{childList:true,subtree:true});
        }
        lastSlot=slot;
      }
      if(!slot) {bar.hidden=true;if(!anchor)hide();return;}
      const r=slot.getBoundingClientRect();
      const mac=/Mac/i.test(navigator.platform);
      let start=Math.max(r.left,mac ? 78 : 0), end=Math.min(r.right,innerWidth);
      const gaps=[];
      const controls=[...slot.querySelectorAll('button,a,[role=button],input,[data-no-drag]')]
        .map(b=>b.getBoundingClientRect()).filter(b=>b.width>0 && b.height>0).sort((a,b)=>a.left-b.left);
      for(const b of controls) {
        if(b.left>start) gaps.push([start,Math.min(b.left,end)]);
        start=Math.max(start,b.right);
      }
      gaps.push([start,end]);
      const [x,y]=gaps.sort((a,b)=>(b[1]-b[0])-(a[1]-a[0]))[0];
      const width=Math.floor(y-x-(y-x<146 ? 14 : 26));
      if(width<26 || r.height<28 || r.top<0) {bar.hidden=true;if(!anchor)hide();return;}
      bar.hidden=false;
      if(lastSize!==width) {lastSize=width;renderBar(width);}
      const center=Math.round((x+y)/2);
      bar.style.left=center+"px";
      bar.style.transform="translateX(-50%)";
      bar.style.top=Math.round(r.top+(r.height-bar.offsetHeight)/2)+"px";
      if(anchor)return;
      panel.style.top=Math.round(r.bottom+3)+"px";
      panel.style.left=Math.max(8,Math.min(innerWidth-372,center-182))+"px";
      panel.style.maxHeight=Math.max(40,innerHeight-r.bottom-12)+"px";
    }
    function identity() {
      if(window.__AIYOUCODEX_ENHANCEMENT_DISABLED__ || !mount.isConnected) { destroy(); return false; }
      schedule();
      const btn=[...document.querySelectorAll('#app-shell-sidebar button[aria-haspopup="menu"]')]
        .find(b=>/profile menu|个人资料/i.test(b.getAttribute("aria-label")) && !b.closest("[data-aiyou-rail]") && b.textContent.trim());
      const img=btn?.querySelector("img");
      if(!img?.naturalWidth) {photo="";photoSrc=null;}
      else if(img.currentSrc!==photoSrc) {
        photoSrc=img.currentSrc;photo="";
        if(/^https:\/\/cdn\.auth0\.com\/avatars\/[a-zA-Z0-9]{1,2}\.png$/.test(photoSrc)) photo=photoSrc;
        else try {
          const canvas=document.createElement("canvas");
          canvas.width=canvas.height=64;
          canvas.getContext("2d").drawImage(img,0,0,64,64);
          photo=canvas.toDataURL("image/jpeg",.83);
        } catch {}
      }
      const fiber=Object.keys(btn || {}).find(k=>k.startsWith("__reactFiber"));
      let node=btn?.[fiber];
      for(let i=0;node && i<64;i++,node=node.return){
        const props=node.memoizedProps?.usage?.props;
        if(!props?.usage?.account_id || props.currentAccount?.id!==props.usage.account_id) continue;
        return {name:btn.textContent.trim().slice(0,40),avatar:photo,email:props.usage.email,workspace:props.usage.account_id};
      }
      return null;
    }
    function sync(next) {
      if(!next){hide();bar.hidden=true;model=null;lastSize="";bar.replaceChildren();list.replaceChildren();host.refreshAccountRail?.();return;}
      if(model?.currentId!==next.currentId || model?.version!==next.version){confirm.hidden=true;confirming=null;}
      if(JSON.stringify(next)===JSON.stringify(model)){schedule();return;}
      if(!Array.isArray(next.profiles) || (next.currentId && !next.profiles.some(p=>p.id===next.currentId)) || (model && next.version<model.version)) return;
      const keys=data=>data?.profiles.map(p=>[p.id,p.name,p.avatar,p.signedIn,p.remaining,p.period]);
      if(model?.currentId!==next.currentId || model?.canSwitch!==next.canSwitch || JSON.stringify(model?.routing)!==JSON.stringify(next.routing) || JSON.stringify(keys(model))!==JSON.stringify(keys(next))) lastSize="";
      model=next;
      host.refreshAccountRail?.();
      renderRows();
      layout();
    }
    function destroy() {
      abort.abort();
      service?.destroy();
      clearTimeout(closing);
      cancelAnimationFrame(frame);
      resize.disconnect();
      replacement.disconnect();
      controlsObserver.disconnect();
      mount.remove();

      if(window.__aiyouAccountStrip__?.destroy===destroy) delete window.__aiyouAccountStrip__;
    }
    on(bar,"pointerleave",leave);
    on(panel,"pointerleave",leave);
    on(panel,"pointerenter",()=>clearTimeout(closing));
    on(mount,"focusout",leave);
    on(document,"pointerdown",e=>{if(!e.composedPath().includes(mount) && !e.composedPath().includes(anchor))hide();},true);
    on(document,"keydown",e=>{if(!panel.hidden&&e.key==="Escape"){e.stopPropagation();shadow.activeElement?.blur();hide();}},true);
    on(window,"resize",schedule);
    on(window,"blur",hide);
    on(add,"click",()=>request("add"));
    on(refresh,"click",()=>request("refresh"));
    on(dismiss,"click",()=>{confirm.hidden=true;confirming=null;});
    on(leaveAccount,"click",()=>{if(confirming && confirming.version===model?.version)void request("logout",confirming.id);confirm.hidden=true;confirming=null;});
    on(isolated,"click",()=>request(cancel.hidden?"isolated":"isolatedRetry"));
    on(retry,"click",()=>request("retry"));
    on(cancel,"click",()=>request("cancel"));
    document.body.append(mount);
    window.__aiyouAccountStrip__={destroy,renderRail,showRail};
    service=native.bind({sync,identity,feedback});
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded",install,{once:true});
  else install();
})();

;(() => {
  // Use the running desktop's local account service. Never start another host or
  // switch CODEX_HOME: the project catalog, partitions and selected thread stay put.
  async function localClient() {
    // The desktop can put dozens of vendor chunks before the runtime entry.
    // Check newest first and stop as soon as the local service resolves.
    const sources = new Set([...document.scripts].map(script=>script.src).reverse());
    for (const url of sources) {
      if (!/^app:\/\/-\/assets\/[\w.-]+\.js$/.test(url)) continue;
      let runtime;
      try {
        const response=await fetch(url);
        if (!response.ok || !(await response.text()).includes("__webpack_require__")) continue;
        runtime=(await import(url)).__webpack_require__;
      } catch { continue; } // An unavailable chunk cannot rule out other entries.
      if (!runtime?.c || !runtime.m) continue;
      const module = Object.entries(runtime.c).find(([key])=>{
        const factory = String(runtime.m[key]);
        return factory.includes("Desktop app server service is unavailable") && factory.includes("AppServerRequestError");
      });
      const atom = Object.values(module?.[1]?.exports || {}).find(v=>v?.resolve && v.scope?.id);
      if (!atom) continue;
      const root = document.getElementById("root");
      const queue = [root?.[Object.keys(root || {}).find(k=>k.startsWith("__reactContainer"))]];
      for (let i=0;i<256 && queue.length;i++) {
        const f=queue.shift(), scopes=f?.memoizedProps?.value;
        const scope=scopes instanceof Map && scopes.get(atom.scope.id);
        if (scope) try {
          const client=(scope.graph || scope.store).get(atom.resolve(scope, scopes, "local"));
          if (client?.hostId==="local" && typeof client.sendRequest==="function") return client;
        } catch {}
        if(f?.child) queue.push(f.child);
        if(f?.sibling) queue.push(f.sibling);
      }
    }
    throw Error("本机账号服务尚未连接。");
  }

  const normalize = s=>typeof s==="string" ? s.trim().toLowerCase() : "";
  function uniqueAccounts(result) {
    const rows=[], users=new Set(), emails=new Set();
    for (const s of result.sessions || []) {
      if (!s.sessionId) continue;
      const active=s.sessionId===result.activeSessionId || (!result.activeSessionId && s.isActive);
      if (active) rows.unshift(s); else rows.push(s);
    }
    return rows.filter(s=>{
      const email=normalize(s.email);
      if ((s.userId && users.has(s.userId)) || (email && emails.has(email))) return false;
      if(s.userId) users.add(s.userId);
      if(email) emails.add(email);
      return true;
    });
  }

  function quotaFor(result, accountId) {
    if(result?.accountId && result.accountId!==accountId) return null;
    const b=result?.rateLimitsByLimitId?.codex || result?.rateLimits;
    const windows=[b?.primary,b?.secondary].filter(w=>Number.isFinite(w?.usedPercent) && w.usedPercent>=0 && w.usedPercent<=100);
    const weekly=windows.find(w=>w.windowDurationMins>=10000 && w.windowDurationMins<=11520);
    const bucket=weekly || windows[0];
    if(!bucket) return null;
    const raw=result.rateLimitResetCredits?.availableCount;
    const count=typeof raw==="bigint" || (typeof raw==="string" && /^\d+$/.test(raw))?Number(raw):raw;
    const resetCount=Number.isSafeInteger(count)&&count>=0?count:null;
    const resetWindows=windows.filter(w=>Number.isSafeInteger(w.resetsAt)&&w.resetsAt>Date.now()/1000&&w.resetsAt<8640000000000)
      .map(w=>({minutes:w.windowDurationMins,resetsAt:w.resetsAt,remaining:Math.round(100-w.usedPercent)}));
    const credits=result.rateLimitResetCredits?.credits;
    const eligible=credits==null || (Array.isArray(credits) && credits.some(c=>c?.resetType==="codexRateLimits" &&
      c.status==="available" && typeof c.id==="string" && c.id.trim() && (c.expiresAt==null || c.expiresAt>Date.now()/1000)));
    const canReset=eligible && !!accountId && accountId===result.accountId && resetCount>0 &&
      windows.some(w=>w.usedPercent>0 && (!w.resetsAt || w.resetsAt>Date.now()/1000));
    return {resetCount,resetWindows,canReset,period:weekly?"本周":bucket.windowDurationMins===300?"5 小时":bucket.windowDurationMins===43200?"30 天":"", remaining:Math.round(100-bucket.usedPercent), checkedAt:new Date().toISOString()};
  }

  const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  async function digest(value) {
    const bytes=await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
    return [...new Uint8Array(bytes)].slice(0,16).map(v=>v.toString(16).padStart(2,"0")).join("");
  }
  const saved="aiyoucodex.native-account-display.v1";
  const safePhoto=value=>typeof value==="string" && (
    /^data:image\/jpeg;base64,[\da-zA-Z+/=]{1,16000}$/.test(value) ||
    /^https:\/\/cdn\.auth0\.com\/avatars\/[a-zA-Z0-9]{1,2}\.png$/.test(value)) ? value : "";
  function readCache() {
    try {return new Map(JSON.parse(localStorage.getItem(saved)||"[]"));} catch {return new Map();}
  }
  function currentThread(){
    try{return window.__codexConversationPreviewInjection__?.getActiveTaskContext?.()?.threadId || null;}
    catch{return null;}
  }
  // Share the host query lookup without traversing private account data.
  function desktopQueryClient(accept){
    const root=document.getElementById?.("root");
    const queue=[root?.[Object.keys(root||{}).find(k=>k.startsWith("__reactContainer"))]];
    for(let i=0;i<300 && queue.length;i++){
      const node=queue.shift(),props=node?.memoizedProps;
      for(const q of [props?.client,props?.value]){
        if(typeof q?.getQueryCache==="function"&&accept(q))return q;
      }
      if(node?.child)queue.push(node.child);
      if(node?.sibling)queue.push(node.sibling);
    }
  }
  // The desktop query key contains the host but not the execution login.
  // Reset just this picker so a late response cannot repopulate the old list.
  async function refreshPicker(){
    const filters={queryKey:["models","list","local"]};
    const qc=desktopQueryClient(q=>typeof q.resetQueries==="function"&&q.getQueryCache().findAll(filters).length);
    if(!qc)return false;
    await qc.resetQueries(filters,{cancelRefetch:true,throwOnError:true});
    return true;
  }
  // Project folders are local. Starting a desktop conversation can still
  // require the host's own account check. Never supply policy/usage data
  // ourselves, change permissions, or dispatch a composer action.
  function workspaceNotice(){
    let client,unsubscribe,note,frame=0,disposed=false;
    const recovered=new WeakSet();
    const titles=["无法加载工作空间设置","无法加载工作区设置","Couldn’t load workspace settings","Couldn't load workspace settings"];
    function activeCheck(){
      const list=client?.getQueryCache().findAll({queryKey:["usage-settings","accounts-check"],type:"active"})||[];
      return list.length===1?list[0]:null;
    }
    function warning(){
      for(const el of document.querySelectorAll('main [role="status"]')){
        if(!el.getClientRects().length||el.closest('[hidden],[inert],dialog,[contenteditable=true],[data-user-message-bubble],[data-markdown-text-style],article,pre'))continue;
        const text=el.textContent||"";
        if(!titles.some(t=>text.includes(t)))continue;
        if(![...el.querySelectorAll('button')].some(b=>/^(重试|Retry)$/.test(b.textContent.trim())))continue;
        return el;
      }
    }
    function clear(){note?.remove();note=null;}
    function render(){
      frame=0;
      if(disposed||document.hidden)return;
      const q=activeCheck(),s=q?.state;
      if(!s||s.status!=="error"||s.data!=null)return clear();
      const banner=warning();
      if(!banner)return clear();
      const english=/Retry to continue chatting/.test(banner.textContent);
      const error=s.error,code=Number(error?.status??error?.response?.status);
      const text=code===403?
        (english?"Account check returned 403. Retry when access is restored.":"桌面账号校验被拒绝（403），访问恢复后可重试。"):
        code===401?(english?"Check your desktop sign-in, then retry.":"请检查桌面账号的登录状态后重试。"):
        (english?"Desktop account check failed. Retry after reconnecting.":"桌面账号校验未完成，连接恢复后可重试。");
      if(note?.isConnected&&banner.contains(note)&&note.textContent===text)return;
      clear();
      const parent=[...banner.querySelectorAll("span,div,p,small")].find(e=>!e.querySelector("button")&&
        /^(请重试以继续聊天[。.]?|Retry to continue chatting\.?)$/.test(e.textContent.trim()));
      if(!parent)return;
      note=document.createElement("span");
      note.dataset.aiyouWorkspaceHint="";
      note.style.cssText="display:block;color:inherit;font:inherit;white-space:normal;overflow-wrap:anywhere;pointer-events:none";
      note.textContent=text;
      parent.append(note);
    }
    function schedule(){
      if(!frame&&!disposed&&!document.hidden)frame=window.requestAnimationFrame(()=>{try{render();}catch{clear();}});
    }
    // Only after a genuine reconnection or a successful account refresh.
    // Reuse the exact active read, once per error episode, without resetting
    // the query or retrying a rejected policy, auth, or message operation.
    function onRecovery(){
      try{
        if(disposed||document.hidden||!client||window.navigator?.onLine===false)return;
        const q=activeCheck(),s=q?.state;
        if(!s||recovered.has(q)||s.status!=="error"||s.data!=null||s.fetchStatus!=="idle")return;
        const code=Number(s.error?.status??s.error?.response?.status);
        if(code===401||code===429)return;
        if(!warning()?.querySelector('button:not(:disabled)'))return;
        recovered.add(q);
        void client.refetchQueries({queryKey:q.queryKey,exact:true,type:"active"},{cancelRefetch:false}).catch(()=>{});
      }catch{}
    }
    function attach(){
      if(disposed||document.hidden||!window.requestAnimationFrame||!document.getElementById)return;
      try{
        if(!client){
          const qc=desktopQueryClient(q=>typeof q.refetchQueries==="function"&&typeof q.getQueryCache()?.subscribe==="function");
          if(!qc)return;
          unsubscribe=qc.getQueryCache().subscribe(({query:q,type,action})=>{
            if(disposed||type!=="updated"||!q)return;
            const [a,b]=q.queryKey||[];
            if(a==="usage-settings"&&b==="accounts-check"){
              if(action?.type==="success"&&q.state.data!=null)recovered.delete(q);
              schedule();
            }else if(a==="accounts"&&b==="check"&&action?.type==="success"&&!action.manual&&q.state.data!=null){
              onRecovery();
            }
          });
          client=qc;
        }
        if(note||activeCheck()?.state?.status==="error")schedule();
      }catch{}
    }
    window.addEventListener("online",onRecovery);
    attach();
    return {attach,destroy(){
      disposed=true;
      window.removeEventListener("online",onRecovery);
      if(frame)window.cancelAnimationFrame(frame);
      unsubscribe?.();clear();
    }};
  }

  function bind({sync,identity,feedback,connect=localClient}) {
    let client,activeId,version=0,signature="",model,disposed=false,changing=false,reading,adding;
    let execution, revision, nextProbe=0, probeDelay=12000;
    const attempts=new Map();
    let legacyQuota, startupRetry, startupFailures=0;
    let quotaAt=0, lastAttempt=0, timer, loginTimer;
    const cache=readCache(), accounts=new Map();
    const send=(method,params)=>client.sendRequest(method,params,{timeoutMs:15000});
    const list=()=>send("accountSession/list",{refreshWorkspaceMetadata:false});
    const activeSession=result=>result.activeSessionId || result.sessions.find(s=>s.isActive)?.sessionId;
    const persist=()=>{try{
      const value=JSON.stringify([...cache].map(([id,item])=>{
        const {canReset,...display}=item;
        return [id,display];
      }));
      if(localStorage.getItem(saved)!==value) localStorage.setItem(saved,value);
    }catch{}};
    async function connectHost(){
      client=await connect();
      if(disposed) return;
      // Process-local opt-in for the host's built-in saved logins. No config
      // files, feature overrides for other settings or credential stores.
      try {
        await send("experimentalFeature/enablement/set",{enablement:{chatgpt_account_switching:true}});
      } catch (error) {
        // A host may drop this optional toggle while the local proxy is usable.
        if (![-32600,-32601,-32602].includes(error?.code))throw error;
      }
    }
    const exec=(op,params)=>client.sendRequest("aiyou/accounts/"+op,params,{timeoutMs:45000});
    const readQuota=async(account,details=false)=>quotaFor(await send("account/rateLimits/read",
      {excludeResetCreditDetails:!details}),account);
    // Older running proxies omit reset metadata. Only enrich the exact desktop
    // identity, never apply its limits to a selected independent login.
    async function desktopSession(id){
      const sessions=await list(), sid=activeSession(sessions);
      const user=sessions.sessions?.find(s=>s.sessionId===sid);
      if(!user?.selectedWorkspaceAccountId || !user.userId)return null;
      const key=await digest(user.userId+"\n"+user.selectedWorkspaceAccountId);
      return key===id?user:null;
    }
    async function enrichLegacy(state,force){
      const desktop=state.profiles.find(p=>p.id===state.desktopId);
      if(!desktop || "resetCount" in desktop)return;
      if(force || legacyQuota?.id!==desktop.id || Date.now()-legacyQuota.at>=120000){
        const user=await desktopSession(desktop.id);
        if(!user)return;
        const q=await readQuota(user.selectedWorkspaceAccountId);
        if(!q || (await desktopSession(desktop.id))?.sessionId!==user.sessionId)return;
        legacyQuota={id:desktop.id,at:Date.now(),q};
      }
      const {resetWindows,resetCount,checkedAt,period,remaining}=legacyQuota.q;
      Object.assign(desktop,{resetWindows,resetCount,checkedAt,period,remaining,canReset:false});
    }
    async function updateExecution(force) {
      const threadId=currentThread();
      const state=await exec("list",{force,threadId});
      if(!state?.execution || !Array.isArray(state.profiles))throw Error("账号服务未连接。");
      if(disposed)return;
      const face=identity();
      if(face?.email){
        // Profile decoration must not block the verified execution snapshot.
        const savedLogins=await list().catch(()=>null);
        const u=savedLogins?.sessions?.find(s=>s.sessionId===activeSession(savedLogins));
        if(u && normalize(u.email)===normalize(face.email) && (!face.workspace || face.workspace===u.selectedWorkspaceAccountId)){
          const key=await digest((u.userId || normalize(u.email))+"\n"+(u.selectedWorkspaceAccountId || ""));
          state.desktopId??=key;
          if(state.profiles.some(p=>p.id===key)){
            const item=cache.get(key)||{};
            if(face.name && !face.name.includes("@"))item.name=face.name.slice(0,40);
            item.avatar=safePhoto(face.avatar)||item.avatar||"";
            cache.set(key,item);
          }
        }
      }
      if(disposed)return;
      if(state.profiles.some(p=>!("resetCount" in p))){
        state.legacyReset=true;
        await enrichLegacy(state,force).catch(()=>{});
        if(disposed)return;
      }
      for(const key of cache.keys())if(!state.profiles.some(p=>p.id===key))cache.delete(key);
      for(const profile of state.profiles){
        const item=cache.get(profile.id)||{};
        // A hot-updated UI may still be attached to a running older proxy.
        // Reuse only the same identity's dated display data, never permission.
        if("resetCount" in profile && !profile.stale && profile.checkedAt){
          item.resetWindows=profile.resetWindows;
          item.resetCount=profile.resetCount;
          item.resetCheckedAt=profile.checkedAt;
        }else if(!("resetCount" in profile) && Array.isArray(item.resetWindows)){
          const age=Date.now()-Date.parse(item.resetCheckedAt);
          if(age>=0 && age<86400000){
            profile.resetWindows=item.resetWindows.filter(w=>Number.isSafeInteger(w?.resetsAt) && w.resetsAt>Date.now()/1000);
            profile.resetCount=item.resetCount;
            profile.resetCheckedAt=item.resetCheckedAt;
            profile.canReset=false;
          }
        }
        profile.name=item.name||profile.name;
        profile.avatar=safePhoto(item.avatar)||safePhoto(profile.avatar);
        if(profile.checkedAt)Object.assign(item,{remaining:profile.remaining,period:profile.period,checkedAt:profile.checkedAt,stale:profile.stale});
        else if(item.checkedAt)Object.assign(profile,{remaining:item.remaining,period:item.period,checkedAt:item.checkedAt,stale:true});
        cache.set(profile.id,item);
      }
      persist();
      if(state.adding && !loginTimer)loginTimer=setInterval(()=>{if(!changing)void refresh();},2500);
      if(!state.adding){clearInterval(loginTimer);loginTimer=null;}
      adding=state.adding;
      const changed=!execution || activeId!==state.currentId;
      activeId=state.currentId;
      if(!execution || revision!==state.version)version++;
      revision=state.version;
      execution=true;
      if(state.routing && state.routing.threadId!==currentThread()){
        state.routing={version:state.routing.version};
      }
      let pickerFailed=model?.pickerFailed;
      if((changed || force || pickerFailed) && state.routing?.version>=2){
        pickerFailed=!await refreshPicker().catch(()=>false);
        if(disposed)return;
      }
      model={...state,version,pickerFailed};
      sync(model);
      if(state.message)feedback(state.message);
    }
    async function update(force) {
      if(!client) await connectHost();
      if(disposed) return;
      // The host can reject the first request while the execution bridge starts.
      // Re-probe on visible refreshes, without interrupting native authorization.
      if(execution || (!adding && (force || Date.now()>=nextProbe))){
        try{return await updateExecution(force);}
        catch(error){
          if(execution || ![-32600,-32601].includes(error?.code))throw error;
          nextProbe=Date.now()+probeDelay;
          probeDelay=Math.min(120000,probeDelay*2);
        }
      }
      const result=await list();
      if(disposed) return;
      const selected=activeSession(result), users=uniqueAccounts(result);
      if(!selected || !users.length) {
        accounts.clear();cache.clear();persist();activeId=null;model=null;signature="";
        sync(null);return;
      }
      const next=new Map();
      for(const user of users){
        const key=await digest((user.userId || normalize(user.email) || user.sessionId)+"\n"+(user.selectedWorkspaceAccountId || ""));
        next.set(key,user);
      }
      const id=[...next.keys()].find(key=>next.get(key).sessionId===selected);
      if(!id || disposed) return;
      const changed=id!==activeId;
      if(changed) {quotaAt=0;lastAttempt=0;}
      activeId=id;
      // Keep the visual order stable even when the host puts the current login first.
      const keys=[...new Set([...cache.keys(),...next.keys()])].filter(key=>next.has(key));
      const current=next.get(id);
      const sig=[selected,...keys.map(k=>next.get(k).sessionId)].join("|");
      if(sig!==signature){signature=sig;version++;}
      accounts.clear();
      for(const key of keys) accounts.set(key,next.get(key));
      for(const key of cache.keys()) if(!next.has(key)) cache.delete(key);
      for(const key of keys) if(!cache.has(key)) cache.set(key,{});
      const previous=cache.get(id);
      const face=identity();
      if(face && normalize(face.email) && normalize(face.email)===normalize(current.email) &&
         (!face.workspace || current.selectedWorkspaceAccountId===face.workspace)) {
        if(face.name && !face.name.includes("@")) previous.name=face.name.slice(0,40);
        previous.avatar=safePhoto(face.avatar)||previous.avatar||"";
      }
      function paint(refreshing=false){
        if(disposed)return;
        const canSwitch=result.supportsChatgptAccountSwitching===true;
        model={currentId:id,version,canSwitch,max:canSwitch?5:2,profiles:keys.map((key,index)=>{
          const account=next.get(key),item=cache.get(key);
          return {id:key, name:item?.name || account.displayName?.slice(0,40) || normalize(account.email).split("@")[0].slice(0,32) || "账号 "+(index+1),
            avatar:safePhoto(item?.avatar)||safePhoto(account.imageUrl), signedIn:true, refreshing:refreshing && key===id,
            remaining:item?.remaining??null,period:item?.period||"",checkedAt:item?.checkedAt||null,
            resetWindows:item?.resetWindows||[],resetCount:item?.resetCount??null,
            canReset:key===id && !!item?.canReset && !refreshing,
            stale:!!item?.checkedAt && (item.stale || Date.now()-Date.parse(item.checkedAt)>300000)};
        })};
        sync(model);
      }
      const due=previous.resetWindows?.some(w=>w.resetsAt*1000>Date.parse(previous.checkedAt) && w.resetsAt*1000<=Date.now());
      if(force || ((due || Date.now()-quotaAt>=120000) && Date.now()-lastAttempt>15000)){
        lastAttempt=Date.now();
        paint(true);
        try {
          const q=await readQuota(current.selectedWorkspaceAccountId);
          if(disposed || activeSession(await list())!==selected) return;
          if(q){Object.assign(previous,q,{stale:false});quotaAt=Date.now();}
          else previous.stale=true;
        } catch {previous.stale=true;}
      }
      if(disposed) return;
      persist();
      paint();
    }
    async function refresh(force=false){
      if(reading) return reading;
      reading=update(force).catch(()=>{
        client=null;
        // First mount can precede the host graph. Retry reads only, then use
        // the normal visible-window poll. Never replay a switch or redemption.
        if(!disposed && !model && !startupRetry && startupFailures<2){
          startupRetry=setTimeout(()=>{
            startupRetry=null;
            if(!disposed && !model && !changing && !document.hidden)void refresh();
          },[1000,3000][startupFailures++]);
        }
        if(force)feedback("未能更新账号数据，已保留上次结果。");
      }).finally(()=>{reading=null;});
      return reading;
    }
    async function switchTo(id) {
      const target=accounts.get(id), current=accounts.get(activeId);
      const before=await list();
      if(before.supportsChatgptAccountSwitching!==true) return "此版本仅支持切换同一账号的工作区。";
      const live=uniqueAccounts(before).find(s=>s.sessionId===target?.sessionId);
      if(!live || !current || live.sessionId===current.sessionId || activeSession(before)!==current.sessionId)
        return "账号列表已变化，请重新选择。";
      const workspace=live.workspaces?.find(w=>w.accountId===live.selectedWorkspaceAccountId && !w.isDeactivated);
      if(!workspace) return "账号工作区暂不可用，请刷新后重试。";
      const result=await send("accountSession/switch",{sessionId:live.sessionId,accountId:workspace.accountId,allowBrowserLogin:false});
      if(result?.authUrl || result?.auth_url) return "登录已过期，请在官方页面重新验证。";
      for(let i=0;i<10 && !disposed;i++){
        if(activeSession(await list())===live.sessionId) return "";
        await pause(200);
      }
      return "尚未确认切换，已保留原页面。";
    }
    // The host intercepts target=_blank and opens its embedded webview.
    // Deliver the one-time URL only to the local OS launcher. Never persist it.
    const host=window.__codexConversationPreviewInjection__;
    let opening;
    function resolveAccountAuthorization(reply) {
      if(!opening || opening.id!==reply?.requestId)return;
      const {finish,timer,isolated}=opening;
      opening=null;
      clearTimeout(timer);
      finish(reply.ok===true && reply.data?.opened===true && (!isolated || reply.data.isolated===true));
    }
    if(host)host.resolveAccountAuthorization=resolveAccountAuthorization;
    const browserReady=()=>!disposed && host?.resolveAccountAuthorization===resolveAccountAuthorization &&
      typeof window.__AIYOUCODEX_ACCOUNT_AUTHORIZATION__==="function";
    const notConnected="外部浏览器服务尚未连接，请稍后重试。";
    const failedOpen="未能打开系统默认浏览器，请检查浏览器设置后重试。";
    const stillPending="未确认浏览器已打开。请点「重新授权」重试，或「取消添加」。";
    async function openAuthorization(raw,isolated) {
      if(!browserReady() || typeof raw!=="string" || opening)return false;
      try{
        const url=new URL(raw);
        if(url.origin!=="https://auth.openai.com" || url.username || url.password ||
           url.pathname!=="/oauth/authorize" || !url.search || url.hash)return false;
        const requestId=crypto.randomUUID();
        return await new Promise(finish=>{
          const timer=setTimeout(()=>resolveAccountAuthorization({requestId}),12000);
          opening={id:requestId,finish,timer,isolated};
          try{window.__AIYOUCODEX_ACCOUNT_AUTHORIZATION__(JSON.stringify({requestId,url:raw,isolated}));}
          catch{resolveAccountAuthorization({requestId});}
        });
      }catch{return false;}
    }
    const privateHint="请只在新开的独立窗口完成授权，结束后关闭该窗口。";
    const privateFailed="独立窗口未打开。请检查浏览器安装情况，或改用普通授权。";
    async function addAccount(isolated) {
      if(adding) return "已有登录请求，请先完成或取消。";
      if(accounts.size>=model.max) return "已达到当前版本的账号上限。";
      const before=await list();
      if(activeSession(before)!==accounts.get(activeId)?.sessionId) return "当前账号已变化，请重试。";
      if(uniqueAccounts(before).length>=model.max) return "已达到当前版本的账号上限。";
      const response=await send("accountSession/add",{switchToAddedAccount:false});
      if(!response?.loginId)return "官方登录入口暂不可用。";
      adding={id:response.loginId,start:Date.now(),count:uniqueAccounts(before).length,seen:before.sessions.map(s=>s.sessionId+"|"+s.lastUsedAt).sort().join(",")};
      const opened=await openAuthorization(response.authUrl,isolated);
      if(!opened){
        try{
          await send("account/login/cancel",{loginId:response.loginId});
          adding=null;
          return isolated?privateFailed:failedOpen;
        }catch{ /* Keep the pending request cancellable. */ }
      }
      if(!disposed)loginTimer=setInterval(checkLogin,2500);
      return opened?(isolated?privateHint:"请在系统默认浏览器中完成官方授权，重复账号不会添加。"):stillPending;
    }
    async function checkLogin(){
      if(!adding || adding.expiring || disposed || changing) return;
      const pending=adding;
      try {
        const result=await list();
        if(adding!==pending || pending.expiring || disposed || changing)return;
        const after=result.sessions.map(s=>s.sessionId+"|"+s.lastUsedAt).sort().join(",");
        if(after===pending.seen && Date.now()-pending.start<300000)return;
        if(after===pending.seen){
          pending.expiring=true;
          try{await send("account/login/cancel",{loginId:pending.id});}catch{}
          if(adding!==pending || disposed)return;
        }
        clearInterval(loginTimer);
        loginTimer=null;
        adding=null;
        await refresh();
        feedback(after===pending.seen?"本次授权已超时，请点「添加账号」重新开始。":uniqueAccounts(result).length<=pending.count?"该账号已登录，未重复添加。":"账号已添加，可直接切换。");
      } catch {}
    }
    async function perform(type,id,isolated=false){
      const switchThread=type==="switch"?currentThread():undefined;
      const result=await exec(type,{id,expected:revision,...(type==="switch"?{threadId:switchThread}:{})});
      if(type==="add"){
        if(await openAuthorization(result?.authUrl,isolated))return isolated?privateHint:"请在系统默认浏览器中完成官方授权。";
        // Allocating the worker can change the registry revision. Keep the
        // pending request visible until the user cancels with the latest revision.
        adding=true;
        return isolated?privateFailed+" 请先取消添加。":stillPending;
      }
      if(type==="switch" && result.currentId!==id)return "未能确认执行账号，请刷新。";
      if(type==="logout" && result.removed!==id)return "尚未确认退出，请刷新。";
      return "";
    }
    async function resetQuota(id){
      const profile=model?.profiles.find(p=>p.id===id);
      if(!id || id!==activeId || !profile?.canReset || !(profile.resetCount>0) || profile.stale ||
         profile.refreshing || adding || !Number.isFinite(Date.parse(profile.checkedAt)) || Date.now()-Date.parse(profile.checkedAt)>300000)
        return "请刷新额度后确认当前账号及重置次数。";
      const attemptId=attempts.get(id)?.key || crypto.randomUUID();
      let outcome="unknown";
      try {
        if(execution){
          attempts.set(id,{key:attemptId,count:profile.resetCount});
          outcome=(await exec("reset",{id,expected:revision,attemptId}))?.outcome;
        }else{
          const session=await desktopSession(id);
          if(!session || session.sessionId!==accounts.get(id)?.sessionId)return "账号已变化，请重新确认。";
          const q=await readQuota(session.selectedWorkspaceAccountId,true);
          if(!q?.canReset || q.resetCount!==profile.resetCount || disposed ||
             (await desktopSession(id))?.sessionId!==session.sessionId)
            return "账号或额度已变化，请刷新后重新确认。";
          attempts.set(id,{key:attemptId,count:profile.resetCount});
          outcome=(await send("account/rateLimitResetCredit/consume",{idempotencyKey:attemptId}))?.outcome;
        }
      }catch{ /* Never automatically replay a consume request. */ }
      finally{if(!disposed)await refresh(true);}
      const messages={
        reset:"已使用 1 次重置，额度以官方刷新结果为准。",
        noCredit:"当前账号已没有可用重置次数。",
        nothingToReset:"当前没有需要重置的用量。",
        alreadyRedeemed:"该次重置已使用，请核对最新额度。",
        unavailable:"暂时无法重置，请检查当前账号和额度。"
      };
      if(Object.hasOwn(messages,outcome)){attempts.delete(id);return messages[outcome];}
      return "重置结果尚未确认，未自动重试。请刷新后核对剩余次数。";
    }
    async function action(type,id,expected) {
      if(disposed || changing) return "请等待当前操作完成。";
      changing=true;
      try {
        if(reading)await reading;
        if(!client)await connectHost();
        if(expected!==version) return "账号已变化，请重试。";
        if(type==="refresh"){
          await refresh(true);
          if(!client)return "暂时无法刷新，请稍后重试。";
          for(const [key,attempt] of attempts){
            const fresh=model?.profiles.find(p=>p.id===key);
            if(fresh && !fresh.stale && fresh.resetCount!=null && fresh.resetCount!==attempt.count)attempts.delete(key);
          }
          return "";
        }
        if(type==="reset")return await resetQuota(id);
        const isolated=type==="isolated" || type==="isolatedRetry";
        if(isolated)type=type==="isolatedRetry"?"retry":"add";
        if((type==="add" || type==="retry") && !browserReady())return notConnected;
        if(type==="add" && adding)return "请在新打开的浏览器页面继续。若登录失败，请点「独立窗口授权」。";
        if(type==="retry"){
          if(!adding || adding.expiring)return "本次授权已结束，请刷新账号列表。";
          const priorId=activeId, previous=model.profiles.map(p=>p.id).join(",");
          const wasExecution=execution;
          if(execution){
            await perform("cancel");
          }else{
            await send("account/login/cancel",{loginId:adding.id});
            clearInterval(loginTimer);loginTimer=null;adding=null;
          }
          await refresh();
          if(disposed || !client || adding || wasExecution!==execution || !model ||
             activeId!==priorId || previous!==model.profiles.map(p=>p.id).join(","))
            return "账号状态已变化，请检查账号列表后重试。";
          if(!browserReady())return notConnected;
          type="add";
        }
        if(execution){
          const result=await perform(type,id,isolated);
          await refresh();
          if(type==="switch" && result)return result;
          if(type==="switch" && (!client || activeId!==id))return "未确认切换，请刷新后核对当前账号。";
          if(type==="switch"){
            const r=model.routing;
            const name=model.profiles.find(p=>p.id===id)?.name;
            const warning=model.pickerFailed?" 模型列表刷新失败，请点刷新重试。":"";
            if(!r?.guardedSwitch || !r.threadId || r.threadId!==currentThread())
              return "已选「"+name+"」，下一轮生效。正在执行的请求不会换号。"+warning;
            if(r.active && !r.external && r.runningId!==id)
              return "本轮仍由「"+(model.profiles.find(p=>p.id===r.runningId)?.name||"原账号")+"」执行，下一轮使用「"+name+"」。"+warning;
            if(warning)return "已选「"+name+"」。"+warning;
          }
          if(type==="logout" && model.profiles.some(p=>p.id===id && p.canLogout))return "尚未确认退出，请刷新。";
          return result;
        }
        if(type==="switch")return await switchTo(id);
        if(type==="add")return await addAccount(isolated);
        if(type==="cancel" && adding){
          const {id:loginId}=adding;
          await send("account/login/cancel",{loginId});
          clearInterval(loginTimer);loginTimer=null;adding=null;
          return "已取消本次添加。";
        }
        if(type==="logout")return "当前桌面服务不支持单独退出，请启用执行账号。";
        return "请选择可用的账号。";
      } catch (error) {
        if(execution && /^(该账号仍有任务|对话正在执行|请完成或取消|执行账号已变化|请等待账号操作)/.test(error?.message||""))return error.message;
        return type==="switch" ? "宿主未确认切换，请刷新账号状态。" : "未能完成账号操作，请稍后重试。";
      } finally {
        changing=false;
        if(!disposed && !execution && type!=="refresh" && type!=="reset")void refresh();
      }
    }
    // The strip renders execution quotas from the host snapshot. Never poll,
    // seed or overwrite the native rate-limit cache on empty/error responses.
    const notice=workspaceNotice();
    const tick=()=>{if(!disposed&&!changing&&!document.hidden){notice.attach();void refresh();}};
    document.addEventListener?.("visibilitychange",tick);
    timer=setInterval(tick,12000);
    window.addEventListener("focus",tick);
    void refresh();
    return {action,adding:()=>!!adding,inspect:tick,destroy(){
      disposed=true;notice.destroy();clearTimeout(startupRetry);clearInterval(timer);clearInterval(loginTimer);
      if(opening)resolveAccountAuthorization({requestId:opening.id});
      if(host?.resolveAccountAuthorization===resolveAccountAuthorization)delete host.resolveAccountAuthorization;
      window.removeEventListener("focus",tick);
      document.removeEventListener?.("visibilitychange",tick);
    }};
  }
  window.__aiyouNativeAccounts__={bind,uniqueAccounts,quotaFor};
})();

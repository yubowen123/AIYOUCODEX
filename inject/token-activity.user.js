;(() => {
  const css=`
  .ta{--line:color-mix(in srgb,var(--ink) 14%,transparent);--soft:color-mix(in srgb,var(--ink) 4%,transparent);--blue:var(--aiyou-accent,#499aff);--ice:color-mix(in srgb,var(--blue) 16%,var(--surface));--r:14px;
    box-sizing:border-box;margin:auto;padding:0;width:min(934px,96vw);max-width:96vw;max-height:92vh;overflow:auto;overscroll-behavior:contain;border-radius:20px;border:1px solid var(--edge);
    background:color-mix(in srgb,var(--surface) 94%,Canvas);color:var(--ink);font:inherit;font-variant-numeric:tabular-nums;pointer-events:auto;box-shadow:0 26px 100px #0006}
  .ta::backdrop{background:#04132288;backdrop-filter:blur(5px)}
  .ta *{box-sizing:border-box;-webkit-app-region:no-drag;app-region:no-drag}
  .ta button,.ta select{color:inherit;font:inherit;min-width:0;border:1px solid transparent;border-radius:8px;cursor:pointer;background:none;padding:6px 10px;height:31px;white-space:nowrap}
  .ta button:hover,.ta select:hover{background:var(--soft);border-color:var(--line)}
  .ta button:focus-visible,.ta select:focus-visible{outline:2px solid var(--blue);outline-offset:1px}
  .ta select{border-color:var(--line);max-width:210px;background:var(--surface)}
  .ta button:disabled{opacity:.6;cursor:default}
  .ta .top,.ta .flex,.ta .modes,.ta .legend,.ta .keys,.ta .who,.ta .bottom{display:flex;align-items:center;gap:8px}
  .ta .top{position:sticky;top:0;z-index:2;background:var(--surface);padding:17px 24px;border-bottom:1px solid var(--line);flex-wrap:wrap}
  .ta h2,.ta h3{font-weight:620;line-height:1.4;margin:0 auto 0 0;letter-spacing:.01em}
  .ta h2{font-size:18px}.ta h3{font-size:14px}
  .ta .close,.ta .reload{width:31px;padding:0;border-color:var(--line);font-size:18px}
  .ta .bodybox{padding:20px 24px;display:grid;min-width:0;gap:16px;grid-template-columns:minmax(0,1fr)}
  .ta .card{min-width:0;border:1px solid var(--line);border-radius:var(--r);padding:16px 18px;background:var(--soft)}
  .ta .metrics{display:grid;grid-template-columns:1.3fr 1fr 1fr 1fr;gap:8px}
  .ta .metric{min-width:0;padding:2px 8px 2px 18px;border-left:1px solid var(--line)}
  .ta .metric:first-child{padding-left:0;border:0}
  .ta .figure{display:block;white-space:nowrap;font-size:clamp(18px,2.5vw,27px);font-weight:620;margin:5px 0;line-height:1.16;letter-spacing:-.035em}
  .ta .metric:first-child .figure{color:var(--blue)}
  .ta .sub,.ta .legend,.ta .bottom,.ta .tip,.ta .metric>span,.ta .note{font-size:11.5px;line-height:1.55;color:var(--muted)}
  .ta .modes{gap:2px;padding:3px;border-radius:10px;background:color-mix(in srgb,CanvasText 5%,transparent)}
  .ta .modes button{color:var(--muted);height:27px;padding:3px 11px;border-radius:7px}
  .ta button[aria-pressed=true]{color:var(--ink);background:var(--ice);border-color:color-mix(in srgb,var(--blue) 40%,transparent)}
  .ta .flex{flex-wrap:wrap}.ta .plot{overflow-x:auto;padding:6px 0 2px;scrollbar-width:thin}
  .ta .grid{display:grid;gap:3px;grid-auto-flow:column;grid-template-rows:repeat(7,1fr);min-width:579px;padding:3px}
  .ta .grid button,.ta .grid i{display:block;aspect-ratio:1;min-width:0;width:100%;height:auto;padding:0;border:0;border-radius:3.5px}
  .ta .grid button:hover,.ta .grid button[data-focus]{outline:1.5px solid var(--ink);outline-offset:1px}
  .ta .months{display:grid;gap:3px;padding:2px 3px;color:var(--muted);min-width:579px;font-size:11px}
  .ta .months span{white-space:nowrap}
  .ta .legend{flex-wrap:wrap;margin-top:6px;justify-content:space-between;min-height:22px}
  .ta .keys{gap:4px}.ta .keys i{height:11px;width:11px;border-radius:3px}
  .ta .tip b{color:var(--ink)}
  .ta .table{overflow-x:auto;margin-top:9px}
  .ta table{border-collapse:collapse;width:100%;font-size:12px;text-align:right}
  .ta td,.ta th{white-space:nowrap;padding:9px 6px;border-top:1px solid var(--line)}
  .ta th{color:var(--muted);font-weight:450;font-size:11px;border:0}
  .ta td:first-child,.ta th:first-child{text-align:left;padding-left:0}
  .ta td:last-child,.ta th:last-child{padding-right:0}
  .ta .who{justify-content:flex-start;padding:2px 5px;height:30px;width:100%}
  .ta .who bdi{max-width:150px;overflow:hidden;text-overflow:ellipsis}
  .ta .face{display:grid;place-items:center;border-radius:50%;width:21px;height:21px;flex:none;font-size:11px;color:white}
  .ta .share{width:60px;display:inline-block;vertical-align:middle;margin-right:8px;background:var(--line);border-radius:5px;overflow:hidden;height:5px}
  .ta .share i{display:block;height:100%;background:var(--blue)}
  .ta .note{margin-top:8px}
  .ta .bottom{justify-content:space-between;flex-wrap:wrap}
  .ta .bottom button{border-color:var(--line);color:var(--ink)}
  .ta .tokenHint{position:fixed;width:max-content;pointer-events:none;z-index:5;padding:8px 12px;border:1px solid var(--edge);border-radius:10px;background:var(--surface);color:var(--ink);box-shadow:0 6px 20px #0004;white-space:pre-line;line-height:1.6;max-width:calc(96vw - 24px);overflow-wrap:anywhere;font-size:12px}
  .ta .tokenHint::first-line{font-weight:650;font-size:13px;color:var(--blue)}
  .ta .graph{display:block;width:100%;height:129px;min-width:579px}
  .ta .graph rect{cursor:pointer}.ta .graph rect:hover,.ta .graph rect:focus{opacity:.65;outline:none}
  @media(max-width:735px){.ta .metrics{grid-template-columns:1fr 1fr;gap:15px}.ta .metric:nth-child(3){border:0;padding-left:0}.ta .bodybox{padding:12px;gap:12px}.ta .top{padding:12px;gap:6px}.ta .card{padding:13px}.ta .share{display:none}.ta td{font-size:11px}.ta .who bdi{max-width:105px}}
  @media(max-width:500px){.ta .top h2{width:calc(100% - 85px)}.ta .top select{order:2}.ta .modes button{padding-inline:6px}.ta .card{padding:10px}.ta .figure{font-size:18px}}
  `;
  const fmt=n=>n.toLocaleString('zh-CN');
  function short(n){
    for(const [unit,label] of [[1e8,'亿'],[1e4,'万']])if(n>=unit){
      return (n/unit).toLocaleString('zh-CN',{maximumFractionDigits:2})+' '+label;
    }
    return fmt(n);
  }
  const day=date=>[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  const blank=()=>[0,0,0,0,0,0];
  function sum(out,vals){for(let i=0;i<out.length;i++)out[i]+=vals[i];return out;}
  function open({shadow,host,profiles,nativeUsage}){
    const el=(type,parent,cls='',text='')=>{
      const node=document.createElement(type);node.className=cls;node.textContent=text;parent.append(node);return node;
    };
    const dialog=el('dialog',shadow,'ta');
    dialog.setAttribute('aria-label','桌面用量');
    el('style',dialog,'',css);
    const top=el('div',dialog,'top');
    el('h2',top,'','桌面用量');
    const account=el('select',top),years=el('select',top);
    account.setAttribute('aria-label','统计账号');years.setAttribute('aria-label','统计年份');
    const reload=el('button',top,'reload','↻'),close=el('button',top,'close','×');
    reload.setAttribute('aria-label',reload.title='刷新用量');close.setAttribute('aria-label',close.title='关闭');
    const body=el('div',dialog,'bodybox');
    const metrics=el('div',body,'metrics card');
    const chart=el('div',body,'card');
    const line=el('div',chart,'flex');
    el('h3',line,'','Token 活动');
    const modes=el('div',line,'modes');
    const plot=el('div',chart,'plot');
    const legend=el('div',chart,'legend'),tip=el('div',legend,'tip'),keys=el('div',legend,'keys');
    const tableCard=el('div',body,'card');
    const title=el('div',tableCard,'flex');
    el('h3',title,'','账号明细');
    const caption=el('span',title,'sub','选择账号查看趋势，不会切换执行账号');
    const table=el('table',el('div',tableCard,'table'));
    const note=el('div',tableCard,'note');
    const bottom=el('div',body,'bottom'),status=el('span',bottom);
    status.setAttribute('role','status');
    const hint=el('div',dialog,'tokenHint');
    hint.hidden=true;hint.setAttribute('aria-hidden','true');
    function annotate(node,n,label){
      node.dataset.tokens=String(n);
      node.dataset.tokenLabel=label;
      node.setAttribute('aria-label',label+' · '+short(n)+' Token'+(n>=10000?'（'+fmt(n)+'）':''));
    }
    let lastTarget;
    function showHint(e){
      const target=e.target.closest('[data-tokens]');
      if(!target){hint.hidden=true;return;}
      if(lastTarget===target && !hint.hidden)return;
      lastTarget=target;
      const n=Number(target.dataset.tokens);
      const text=short(n)+' Token'+(n>=10000?'（'+fmt(n)+'）':'')+'\n'+target.dataset.tokenLabel;
      if(hint.textContent!==text)hint.textContent=text;
      hint.hidden=false;
      const keyboard=e.type==='focusin',bounds=keyboard?target.getBoundingClientRect():null;
      const x=keyboard?bounds.left+bounds.width/2:e.clientX,y=keyboard?bounds.top:e.clientY;
      const {offsetWidth:w,offsetHeight:h}=hint;
      const box=dialog.getBoundingClientRect();
      hint.style.left=Math.max(box.left+8,Math.min(box.right-w-8,x-w/2))+'px';
      hint.style.top=Math.max(box.top+8,y>box.top+h+20?y-h-12:Math.min(box.bottom-h-8,(bounds?.bottom||y)+14))+'px';
    }
    dialog.onpointermove=dialog.onfocusin=showHint;
    dialog.onpointerleave=dialog.onfocusout=()=>{hint.hidden=true;};
    dialog.addEventListener('scroll',()=>{hint.hidden=true;},true);
    const original=el('button',bottom,'','查看原生额度 ↗');
    original.hidden=!host.openDesktopAccountMenu;
    let now=new Date(),today=day(now);
    let selected='all',year=now.getFullYear(),mode=0,data=null,closed=false,timer,id,waiting=false,lastProfiles='',accountRows=[];
    const colors=['var(--line)','#c3e1ff','#79b9f6','#3395ee','#0768ba','#034882'];
    const palette=['#8261ae','#328479','#527db5','#ae7245','#67798e'];
    for(const [i,text] of ['每天','每周','累计总量'].entries()){
      el('button',modes,'',text).onclick=()=>{mode=i;render();};
    }
    function draw(days){
      const weeks=[];let total=0;
      const first=new Date(year,0,1),offset=(first.getDay()+6)%7;
      for(let i=0;i<offset;i++)weeks.push(null);
      for(let d=first;d.getFullYear()===year;d.setDate(d.getDate()+1)){
        const key=day(d),val=days.get(key)?.[0]||0;
        total+=val;
        weeks.push({key,val,total,month:d.getMonth()+1,date:d.getDate(),future:key>today});
      }
      const cols=Math.ceil(weeks.length/7);
      const scale='repeat('+cols+',minmax(0,1fr))';
      const prev=plot.scrollLeft;
      plot.replaceChildren();keys.replaceChildren();
      const dates=weeks.filter(d=>d&&!d.future);
      const values=dates.map(d=>d.val).filter(Boolean).sort((a,b)=>a-b);
      const pick=v=>!v?0:values.length===1?4:1+[.2,.4,.6,.8].filter(t=>v>values[Math.floor((values.length-1)*t)]).length;
      tip.textContent=values.length?'活跃 '+values.length+' 天 · 日均 '+short(Math.round(total/values.length))+' Token（活跃日）':'所选时间内暂无记录';
      for(const [i,b] of [...modes.children].entries())b.setAttribute('aria-pressed',String(i===mode));
      function bind(node,date,n){
        annotate(node,n,date);
        const label=date+' · '+short(n)+' Token';
        const show=()=>{plot.querySelector('[data-focus]')?.removeAttribute('data-focus');node.setAttribute('data-focus','');tip.textContent=label;};
        node.onpointerenter=node.onfocus=node.onclick=show;
      }
      if(mode===0){
        const grid=el('div',plot,'grid');grid.style.gridTemplateColumns=scale;
        for(const x of weeks){
          if(!x || x.future){el('i',grid);continue;}
          const cell=el('button',grid);
          cell.style.background=colors[pick(x.val)];
          cell.dataset.day=x.key;
          cell.tabIndex=x===dates.at(-1)?0:-1;
          bind(cell,x.key,x.val);
        }
        grid.onkeydown=e=>{
          const step={ArrowUp:-1,ArrowDown:1,ArrowLeft:-7,ArrowRight:7}[e.key];
          if(!step)return;
          e.preventDefault();
          const buttons=[...grid.querySelectorAll('button')],next=buttons[buttons.indexOf(e.target)+step];
          if(next){e.target.tabIndex=-1;next.tabIndex=0;next.focus();}
        };
        el('span',keys,'','少');for(const color of colors)el('i',keys).style.background=color;el('span',keys,'','多');
      }else{
        const ns='http://www.w3.org/2000/svg';
        const svg=(tag,parent,props)=>{
          const n=document.createElementNS(ns,tag);
          for(const [k,v] of Object.entries(props))n.setAttribute(k,v);
          parent.append(n);return n;
        };
        const graph=svg('svg',plot,{class:'graph',viewBox:'0 0 800 128',preserveAspectRatio:'none'});
        const points=[];
        if(mode===1){
          for(let i=0;i<weeks.length;i+=7){
            const a=weeks.slice(i,i+7).filter(d=>d&&!d.future);
            if(a.length)points.push({val:a.reduce((s,d)=>s+d.val,0),label:a[0].key.slice(5)+' 至 '+a.at(-1).key.slice(5)});
          }
        }else for(const d of dates)points.push({val:d.total,label:d.key+' 累计'});
        const max=Math.max(1,...points.map(p=>p.val)),w=800/(mode===1?cols:cols*7);
        for(let y=12;y<=120;y+=36)svg('line',graph,{x1:0,x2:800,y1:y,y2:y,stroke:'var(--line)','stroke-dasharray':'3 5'});
        const xy=points.map((p,i)=>[(i+(mode===2?offset:0)+.5)*w,120-108*p.val/max]);
        if(mode===2&&points.length){
          const path='M'+xy.map(a=>a.join(',')).join(' L');
          svg('path',graph,{d:path+' L'+xy.at(-1)[0]+',120 L'+xy[0][0]+',120Z',fill:'var(--blue)',opacity:.16});
          svg('path',graph,{d:path,stroke:'var(--blue)','stroke-width':2,fill:'none'});
        }
        points.forEach((p,i)=>{
          const [x,y]=xy[i],bar=mode===1;
          const rect=svg('rect',graph,{x:x-w/2+Number(bar),y:bar?Math.min(y,118):0,width:bar?w-2:w,height:bar?Math.max(2,120-y):123,rx:bar?3:0,fill:bar?(p.val?'var(--blue)':'var(--line)'):'transparent',tabindex:bar?0:-1});
          bind(rect,p.label,p.val);
        });
        keys.textContent=(mode===1?'最高周用量 ':'年内累计 ')+short(mode===1?Math.max(0,...points.map(p=>p.val)):total);
      }
      const months=el('div',plot,'months');months.style.gridTemplateColumns=scale;
      for(const [i,x]of weeks.entries())if(x?.date===1)el('span',months,'',x.month+'月').style.gridColumn=String(Math.floor(i/7)+1);
      plot.scrollLeft=prev;
    }
    function render(){
      if(closed)return;
      hint.hidden=true;
      const all=profiles(),known=new Set(all.map(p=>p.id));
      lastProfiles=JSON.stringify(all.map(p=>[p.id,p.name]));
      const groups=new Map(all.map((p,i)=>[p.id,{name:p.name,color:palette[i%palette.length],stats:blank(),year:blank()}]));
      const total={name:'全部账号',stats:blank(),year:blank()};
      const yearsSet=new Set([now.getFullYear()]),days=new Map();
      const labels={external:'外部模型',unknown:'归属未知',other:'其他历史账号'};
      if(!known.has(selected)&&!labels[selected])selected='all';
      for(const [date,owner,...values]of data?.rows||[]){
        if(date>today)continue;
        const y=Number(date.slice(0,4));yearsSet.add(y);
        const key=known.has(owner)?owner:labels[owner]?owner:'other';
        if(!groups.has(key))groups.set(key,{name:labels[key],color:'#67798e',stats:blank(),year:blank()});
        const item=groups.get(key);
        sum(item.stats,values);sum(total.stats,values);
        if(y!==year)continue;
        sum(item.year,values);sum(total.year,values);
        if(selected==='all'||selected===key)days.set(date,sum(days.get(date)||blank(),values));
      }
      accountRows=[['all',total],...groups];
      if(!groups.has(selected)&&selected!=='all'){selected='all';return render();}
      const view=selected==='all'?total:groups.get(selected);
      const addOption=(box,key,text)=>{el('option',box,'',text).value=key;};
      account.replaceChildren();years.replaceChildren();
      for(const [key,item] of accountRows)addOption(account,key,item.name);
      for(const y of [...yearsSet].sort((a,b)=>b-a))addOption(years,y,y+' 年');
      account.value=selected;years.value=year;
      metrics.replaceChildren();
      const [n,input,cached,output,reasoning]=view.year;
      const items=[[year+' 年用量',n,selected!=='all'&&view.year[5]?'Token · 含估算归属':'Token'],['输入',input,'含缓存 '+short(cached)],['输出',output,'含推理 '+short(reasoning)],['历史累计',view.stats[0],'全部年份']];
      for(const [k,v,detail] of items){
        const m=el('div',metrics,'metric');
        el('span',m,'',k);
        el('strong',m,'figure',view.stats[0]?short(v):'—');
        const sub=el('div',m,'sub',detail);
        if(view.stats[0]){
          annotate(m,v,k);
          if(k==='输入')annotate(sub,cached,'缓存输入');
          if(k==='输出')annotate(sub,reasoning,'推理输出');
        }
      }
      draw(days);
      table.replaceChildren();
      const head=el('tr',el('thead',table));
      for(const name of ['账号',year+' 年用量','占比','历史累计'])el('th',head,'',name);
      const tbody=el('tbody',table);
      for(const [key,item] of accountRows){
        const tr=el('tr',tbody);
        const b=el('button',el('td',tr),'who');
        b.dataset.account=key;b.setAttribute('aria-pressed',String(key===selected));
        el('span',b,'face',key==='all'?'Σ':Array.from(item.name)[0]?.toUpperCase()||'?').style.background=item.color||'#387ebd';
        el('bdi',b,'',item.name);
        if(key!=='all'&&item.year[5])el('small',b,'sub','含估算');
        b.title=item.name;
        b.onclick=()=>{selected=key;render();account.focus();};
        const amount=item.year[0],percent=total.year[0]?100*amount/total.year[0]:0;
        const tracked=data?.done && item.stats[0]>0;
        const yearCell=el('td',tr,'',tracked?short(amount):data?.done?'暂无可归属记录':'—');
        const share=el('td',tr);
        el('i',el('span',share,'share')).style.width=percent+'%';
        el('span',share,'',!tracked?'—':percent>0&&percent<.1?'<0.1%':+percent.toFixed(1)+'%');
        const allCell=el('td',tr,'',tracked?short(item.stats[0]):'—');
        if(tracked){
          annotate(yearCell,amount,item.name+' · '+year+' 年用量');
          annotate(share,amount,item.name+' · '+year+' 年用量');
          annotate(allCell,item.stats[0],item.name+' · 历史累计');
        }
      }
      note.textContent='按本机会话记录统计，含归档。全部合计包含未归属记录和外部模型，与官方额度分开计算。'+(view.year[5]?' 所选范围内有 '+short(view.year[5])+' Token 缺少逐轮记录，按对话创建账号估算，切换过账号的对话可能存在偏差。':'');
      caption.textContent='点账号查看趋势，不切换执行账号';
    }
    function read(refresh=false){
      if(closed||waiting)return;
      clearTimeout(timer);
      waiting=true;reload.disabled=true;
      id='tokens-'+crypto.randomUUID();
      const send=window.__AIYOU_TOKEN_ACTIVITY__;
      const fail=()=>resolve({requestId:id,ok:false});
      timer=setTimeout(fail,12000);
      if(typeof send!=='function'){fail();return;}
      try{Promise.resolve(send(JSON.stringify({requestId:id,refresh}))).catch(fail);}catch{fail();}
    }
    function resolve(reply){
      if(closed||!waiting||reply?.requestId!==id)return;
      clearTimeout(timer);waiting=false;reload.disabled=false;
      const next=reply.data;
      if(!reply.ok||!Array.isArray(next?.rows)||next.error){
        status.textContent='本机统计暂不可用，请刷新或从 AIYOUcodex 重新启动。';return;
      }
      now=new Date();const newDay=day(now);
      if(newDay!==today&&year===Number(today.slice(0,4)))year=now.getFullYear();
      const changed=newDay!==today||!data||data.done!==next.done||JSON.stringify(data.rows)!==JSON.stringify(next.rows);
      today=newDay;data=next;if(changed)render();
      status.textContent=(next.busy?'正在统计 · '+next.done+' / '+next.total+' 份记录，数据仍在更新':
        next.total?'本机时间 · 更新于 '+new Date(next.updated).toLocaleTimeString('zh-CN'):'本机暂无会话记录')+
        (next.failed?' · '+next.failed+' 份记录未完整读取':'');
      timer=setTimeout(()=>read(),next.busy?3200:60000);
    }
    function destroy(){
      if(closed)return;
      closed=true;clearTimeout(timer);
      if(host.resolveTokenActivity===resolve)delete host.resolveTokenActivity;
      if(dialog.open)dialog.close();
      dialog.remove();
    }
    account.onchange=()=>{selected=account.value;render();};
    years.onchange=()=>{year=Number(years.value);render();};
    reload.onclick=()=>read(true);
    close.onclick=dialog.oncancel=destroy;
    original.onclick=()=>{destroy();nativeUsage();};
    dialog.onclick=e=>{if(e.target!==dialog)return;const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)destroy();};
    host.resolveTokenActivity=resolve;
    status.textContent='正在读取本机记录…';
    render();dialog.showModal();read();
    return {destroy,updateProfiles(){if(!closed&&lastProfiles!==JSON.stringify(profiles().map(p=>[p.id,p.name])))render();}};
  }
  window.__aiyouTokenActivity__={open};
})();

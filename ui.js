/* Crypto Intelligence Dashboard - ui.js (v6.3)
 * Rendering, charts, settings and the app controller. Needs engine.js to be loaded first.
 *   Controller  loadAll (refresh cycle), boot (browser + ?server=1 headless mode), stTick
 *   Views       setView: Decisions (action matrix, analyst summary) · Coin (analyst report, chart with crosshair) ·
 *               X feed · Model & track record · Settings
 *   Panels      render, detail, gCard, revCard, posCard, patCard, sfpCard, volCard, lqCard, advCard,
 *               pfCard, ctxCard, healthCard (+ learnBlock/hhBlock), srvHtml
 *   Charts      drawChart (main), drawOF/drawOFD/drawOFC (order flow), drawVC (volume), drawLQ (valuation),
 *               drawPF (portfolio); view state VW, layers lay(), label placement
 *   Settings    GitHub sync (ghDo), device sync panel (uiSyncInit), phone alerts (uiNotify, ntfy test), event handlers
 */
function learnBlock(){
  const F=ST_.fl,ws=[];
  for(const s in BT)for(const hz of['ST','MT']){
    const w=BT[s].wf&&BT[s].wf[hz];
    if(w)ws.push({s,hz,w})
  }
  const wa=ws.length?`<div class="mu" style="margin-top:6px"><b>Walk-forward G (refit on rolling ${Math.round(WFP.tr/30.4)} months, tested on each next ${Math.round(WFP.te/30.4)} months):</b> ${ws.map(q=>`${q.s} ${q.hz} ${q.w.score}${q.w.sig?'\u2713':''}`).join(' \u00b7 ')} \u00b7 average ${Math.round(mean(ws.map(q=>q.w.score)))}/100 (\u2713 = statistically significant, p&lt;0.10)</div>`:'';
  if(!F||!F.hz)return wa+'<div class="mu" style="margin-top:6px">Scoring-weight learning starts once calls have been checked (after 48 hours).</div>';
  const hr=hz=>{
    const q=F.hz[hz];
    if(!q)return'';
    const f_=o=>o?`IC ${o.ic.toFixed(3)}, hit ${Math.round(o.hit*100)}% (n=${o.n})`:'too few yet';
    return`<li>${hz==='ST'?'Short-term score vs the next 48h':'Medium-term score vs the next 7 days'}: ${q.n} checked calls \u00b7 default weights ${f_(q.champ)} \u00b7 learned weights ${f_(q.chall)} \u2192 <b>${q.adopt?'learned weights in use':'default weights kept'}</b></li>`
  };
  const keys=Object.keys(W.ST).concat(Object.keys(W.MT).filter(k=>!(k in W.ST))),rows=keys.map(k=>{
    const a=(F.tab.ST||[]).find(q=>q.k===k),b=(F.tab.MT||[]).find(q=>q.k===k),c=o=>o?`${o.ic==null?'-':o.ic.toFixed(3)} (${o.n})`:'',m=o=>o&&o.m!==1?'\u00d7'+o.m.toFixed(2):'';
    return`<tr><td>${k}</td><td class="n">${c(a)}</td><td class="n">${m(a)}</td><td class="n">${c(b)}</td><td class="n">${m(b)}</td></tr>`
  }).join('');
  return wa+`<div style="margin-top:8px"><b>Self-learning scoring matrix (champion vs challenger)</b></div><ul style="margin:4px 0;padding-left:18px">${hr('ST')}${hr('MT')}</ul><div class="mu">Each component's information coefficient (IC: correlation with the later, volatility-adjusted move) is measured on the oldest 70% of checked calls. Re-weighted scores are used only if they beat the default weights on the newest 30%. Weights stay within \u00d70.4 to \u00d71.6 and are re-tested every refresh.</div><details><summary class="mu" style="cursor:pointer">Component table</summary><div class="sc"><table><tr><th>Component</th><th>IC 48h (n)</th><th>ST weight</th><th>IC 7d (n)</th><th>MT weight</th></tr>${rows}</table></div></details>${hhBlock()}`
}
function hhBlock(){
  const H=HHIST&&HHIST.days;
  if(!H||!H.length)return'';
  const L=H.slice(-10).reverse();
  return`<div style="margin-top:8px"><b>Model health over time (server log)</b></div><div class="sc"><table><tr><th>Day</th><th>Matrix ST/MT/LT</th><th>Walk-fwd G-ST</th><th>Walk-fwd G-MT</th><th>Brier</th><th>Learned weights</th><th>Advice vs hold</th></tr>${L.map(d=>`<tr><td>${d.d}</td><td class="n">${d.mx?['ST','MT','LT'].map(k=>(d.mx[k]&&d.mx[k].score!=null)?d.mx[k].score:'-').join('/'):'-'}</td><td class="n">${d.wfST==null?'-':d.wfST}</td><td class="n">${d.wfMT==null?'-':d.wfMT}</td><td class="n">${d.brier==null?'-':d.brier.toFixed(3)}</td><td>${d.flST||d.flMT?[d.flST?'ST':'',d.flMT?'MT':''].filter(Boolean).join(' + '):'default'}</td><td class="n">${d.pfA==null?'-':pc(d.pfA*100)+' vs '+pc((d.pfH||0)*100)}</td></tr>`).join('')}</table></div>`
}
const sgp=s=>`<span class="pill" style="background:${s>0?'#1d4a46':s<0?'#5a2a35':'#2b3448'}">${s>0?'BUY':s<0?'SELL':'NEUTRAL'}</span>`;
const gp=(s,hz)=>{
  const g=GX[s]?.[hz];
  return g?`${sgp(g.s)} <span class="mu">${BT[s].wf&&BT[s].wf[hz]?BT[s].wf[hz].score:BT[s].res[hz].OOS.score}</span>`:'<span class="mu">n/a</span>'
};
const rate=o=>o.n<6?'insufficient data':o.score>=70?'reliable':o.score>=50?'moderate':'unproven';
const stx=o=>o.n?`${o.n} signals, hit ${Math.round(o.hit*100)}%, avg net ${pc(o.avg*100)}, PF ${o.pf.toFixed(2)}`:'no signals';
function gCard(a){
  const b=BT[a.s]?.res,g=GX[a.s];
  if(!b||!g)return'<div class="card mu">G indicator needs at least 260 daily candles; not enough history for this asset yet.</div>';
  const box=hz=>{
    const t=b[hz],l=g[hz];
    return`<div class="k hz"><b>G-${hz} · ${hz==='ST'?'1–7 days (5-day hold)':'1–4 weeks (20-day hold)'}</b><div class="big n" style="font-size:20px">${l.g==null?'n/a':(l.g>=0?'+':'')+l.g.toFixed(2)} ${sgp(l.s)}</div><div class="mu">Threshold ±${l.th.toFixed(2)} (fixed split ${t.th.toFixed(2)}${t.f?', MT filter on':''}${t.v?', VWAP/VP on':', VWAP/VP off'}, live tune ${l.ad>=0?'+':''}${l.ad.toFixed(3)})</div><div style="margin-top:6px">Fixed split, out-of-sample last 12m: ${stx(t.OOS)}<br>In-sample, prior 24m: ${stx(t.IS)}</div><div class="mu">Extra features: ${t.fs?FN.filter((q,i)=>t.fs>>i&1).join(', ')+' (OOS score '+t.OOS.score+' vs '+t.base.OOS.score+' without)':'none selected'}</div><div class="mu">Fibonacci: ${t.fib.value?'adds value':'no measurable edge, hidden on chart in auto mode'} (in-sample ${t.fib.isW} vs ${t.fib.isO}, out-of-sample ${t.fib.oosW} vs ${t.fib.oosO}, with vs without)</div><div class="mu">Quality ${t.OOS.score}/100 · ${rate(t.OOS)} · avg ${HZ[hz].H}-day move any day ${pc(t.bl*100)}</div>${(()=>{const w=BT[a.s].wf&&BT[a.s].wf[hz];if(!w)return'<div class="mu" style="margin-top:6px">Walk-forward: not enough history yet (needs 24 months plus one test quarter).</div>';const lv=w.live;return`<div style="margin-top:6px"><b>Walk-forward</b> (${w.folds.length} rolling folds: refit on ${Math.round(w.tr/30.4)} months, test the next ${Math.round(w.te/30.4)}): ${stx(w.all)} \u00b7 ${w.all.ne} independent \u00b7 t ${w.all.t.toFixed(2)} (p ${w.all.p.toFixed(2)}) \u00b7 ${Math.round(w.pos*100)}% of folds profitable \u2192 <b>${w.score}/100, ${wfRate(w)}</b></div><div class="mu">Per test quarter: ${w.folds.map(q=>q.oos.n?(q.oos.avg>0?'\u25b2':'\u25bc')+pc(q.oos.avg*100):'\u2013').join(' ')}</div><div class="mu">Live settings (refit on the latest ${Math.round(w.tr/30.4)} months): threshold \u00b1${lv.t}${lv.f?', MT filter':''}, ${lv.v?'VWAP/VP on':'VWAP/VP off'}, features: ${lv.fs?FN.filter((q,i)=>lv.fs>>i&1).join(', '):'none'}</div>`})()}<div class="mu">Live-scored signals: ${liveQ(a.s,hz)}${cfQ(a.s,hz)}</div><div class="mu">Derivatives check: ${l.cf==null?'n/a':l.cf>0?'confirms signal':l.cf<0?'conflicts with signal':'neutral'}</div></div>`
  };
  const rs=((ST_.g||{}).sig||[]).filter(r=>r.s===a.s).slice(-6).reverse();
  return`<div class="card"><h2>G indicator</h2><div class="g">${box('ST')}${box('MT')}</div><div class="mu" style="margin-top:8px">Backtest window ${b.days} days of Binance daily closes, 0.2% round-trip cost. Values on the current candle are provisional until the daily close.</div>${rs.length?'<table style="margin-top:6px"><tr><th>When</th><th>Horizon</th><th>Signal</th><th>Entry</th><th>Result</th><th>Score</th></tr>'+rs.map(r=>`<tr><td>${new Date(r.t).toLocaleDateString()}</td><td>${r.hz}</td><td>${sgp(r.dir)}</td><td class="n">${f(r.p)}</td><td class="n">${r.r==null?'pending':pc(r.r*100)}</td><td>${r.q==null?'-':r.q<0?'expired':r.q}</td></tr>`).join('')+'</table>':''}</div>`
}
function gScore(){
  $('gsc').innerHTML='<tr><th>Asset</th><th>Days</th><th>G-ST fixed split</th><th>G-MT fixed split</th><th>G-ST walk-forward</th><th>G-MT walk-forward</th><th>Live ST</th><th>Live MT</th><th>Live LT</th></tr>'+A.map(a=>{
    const b=BT[a.s]?.res;
    if(!b)return`<tr><td>${a.s}</td><td colspan=8 class="mu">not enough history</td></tr>`;
    return`<tr><td>${a.s}</td><td>${b.days}</td><td>${b.ST.OOS.score} · ${rate(b.ST.OOS)}</td><td>${b.MT.OOS.score} · ${rate(b.MT.OOS)}</td>${['ST','MT'].map(hz=>{const w=BT[a.s].wf&&BT[a.s].wf[hz];return`<td>${w?w.score+' · '+wfRate(w)+(w.sig?' ✓':''):'n/a'}</td>`}).join('')}<td>${liveQ(a.s,'ST')}</td><td>${liveQ(a.s,'MT')}</td><td>${ltQ(a.s)}</td></tr>`
  }).join('')
}
const fm=v=>v>=1e6?(v/1e6).toFixed(2)+'M':v>=1e3?(v/1e3).toFixed(0)+'K':v.toFixed(0);
function lqTxt(s){
  const c=Date.now()-864e5,r=(LQ[s]||[]).filter(x=>x[0]>c),l=sum(r.filter(x=>x[1]==='SELL').map(x=>x[2])),sh=sum(r.filter(x=>x[1]==='BUY').map(x=>x[2]));
  return LQ_ON?`longs $${fm(l)} / shorts $${fm(sh)} (since app opened)`:'stream not connected'
}
const cfQ=(s,hz)=>{
  const q=((ST_.g||{}).sig||[]).filter(r=>r.s===s&&r.hz===hz&&r.q!=null&&r.q>=0),a=q.filter(r=>r.cf>0),b=q.filter(r=>!(r.cf>0));
  return a.length&&b.length?` · confirmed ${Math.round(mean(a.map(r=>r.q)))} (n=${a.length}) vs other ${Math.round(mean(b.map(r=>r.q)))} (n=${b.length})`:''
};
function revCard(a){
  const g=GX[a.s];
  if(!g||!g.rev)return'';
  const rv=g.rev,b=BT[a.s].res,fc=o=>`${o.g==null?'':(o.g>=0?'+':'')+o.g.toFixed(2)} ${o.s>0?'BUY':o.s<0?'SELL':'–'}`,sc=rv.filter(r=>r.ST.s&&r.ST.done),hit=sc.filter(r=>r.ST.res>0).length,pend=rv.filter(r=>r.MT.s&&!r.MT.done).length;
  return`<div class="card sc"><h2>Two-week review</h2><div class="mu" style="margin-bottom:6px">G-ST: ${sc.length?`${hit} of ${sc.length} completed 5-day signals profitable after costs (${Math.round(hit/sc.length*100)}%); backtest out-of-sample hit rate ${b.ST.OOS.n?Math.round(b.ST.OOS.hit*100)+'%':'n/a'}`:'no completed 5-day signals in this window'}. G-MT: ${pend} signals are still inside their 20-day hold, so they cannot be judged yet. Built from daily closes; the composite ST/MT/LT scores are tracked in the attribution matrix because their derivatives inputs have no history.</div><table><tr><th>Day</th><th>Close</th><th>G-ST</th><th>5d result</th><th>G-MT</th><th>MT so far</th></tr>${rv.map(r=>`<tr><td>${new Date(r.t).toLocaleDateString([],{month:'short',day:'numeric'})}</td><td class="n">${f(r.c)}</td><td>${fc(r.ST)}</td><td class="n">${r.ST.s?pc(r.ST.res*100)+(r.ST.done?'':' (so far)'):'–'}</td><td>${fc(r.MT)}</td><td class="n">${r.MT.s?pc(r.MT.res*100):'–'}</td></tr>`).join('')}</table></div>`
}
let ght_;
const ghSchedule=()=>{
  if(!(CFG.gh&&CFG.gh.tok&&CFG.gh.repo))return;
  clearTimeout(ght_);
  ght_=setTimeout(ghDo,1500)
};
async function ghDo(){
  const g=CFG.gh,st=$('gst'),set=t=>{
    if(st)st.textContent=t
  };
  if(!g||!g.tok||!g.repo)return;
  set('Syncing…');
  try{
    const api=`https://api.github.com/repos/${g.repo}/contents/config.json`,hd={Authorization:'Bearer '+g.tok,Accept:'application/vnd.github+json'},br=g.br||'main';
    let sha;
    const r0=await fetch(api+'?ref='+encodeURIComponent(br),{headers:hd});
    if(r0.ok)sha=(await r0.json()).sha;
    else if(r0.status!==404)throw new Error('GitHub '+r0.status+' (check repo name and token)');
    const body={assets:A.map(a=>[a.s,a.n,a.a]),fib:CFG.fib||'auto',events:evList().map(q=>q.d+'|'+q.n),alerts:CFG.alt||{},xfeed:CFG.xf||[]};
    if(CFG.syncPos&&!(CFG.sy&&CFG.sy.on))body.positions=CFG.pos||{};
    if(CFG.pfInit)body.pfInit=CFG.pfInit;
    const put=await fetch(api,{method:'PUT',headers:hd,body:JSON.stringify({message:'Update dashboard config',content:btoa(unescape(encodeURIComponent(JSON.stringify(body,null,2)))),sha,branch:br})});
    if(!put.ok)throw new Error('GitHub '+put.status+' (token needs Contents write)');
    let ran='';
    if(g.run){
      const d=await fetch(`https://api.github.com/repos/${g.repo}/actions/workflows/loop.yml/dispatches`,{method:'POST',headers:hd,body:JSON.stringify({ref:br})});
      ran=d.ok?' · server run started':' · could not start the run (token needs Actions write)'
    }
    set('Synced '+new Date().toLocaleTimeString()+ran)
  }catch(e){
    set('Sync failed: '+e.message)
  }
}
const VW0={n:120,off:-14,pz:1,pc:0};
let VW={...VW0};
const IVMS={'5m':3e5,'15m':9e5,'1h':36e5,'4h':144e5,'1d':864e5,'1w':6048e5,'1M':2592e6};
let rqf=0;
const redraw=()=>{
  if(rqf||typeof requestAnimationFrame!=='function')return;
  rqf=requestAnimationFrame(()=>{
    rqf=0;
    const x=AN[SEL];
    if(x){
      drawChart(x);
      drawOF(x);
      drawVC(x)
    }
  })
};
function vwDo(k){
  const V=VW;
  if(k==='t+')V.n*=.75;
  else if(k==='t-')V.n*=1.33;
  else if(k==='p+')V.pz*=1.3;
  else if(k==='p-')V.pz/=1.3;
  else if(k==='pu')V.pc+=.15/V.pz;
  else if(k==='pd')V.pc-=.15/V.pz;
  else if(k==='l')V.off+=V.n*.25;
  else if(k==='r')V.off-=V.n*.25;
  else if(k==='rs')VW={...VW0};
  redraw()
}
const ACOL={EXIT:'#e5677a','TAKE PROFIT':'#3fb6a8',ADD:'#6c9cff',REDUCE:'#e8b04a',HOLD:'#8e9bb3',WAIT:'#5b6882'};
const posCell=a=>{
  const x=AN[a.s],v=x&&posAct(a,x);
  return v?`<span class="pill" style="background:${ACOL[v.act]};color:#0e1420">${v.act}</span> <span class="n ${cs(v.pnl)}">${pc(v.pnl*100)}</span>`:'<span class="mu">-</span>'
};
function posCard(a,x){
  const P=(CFG.pos||{})[a.s],v=posAct(a,x),PS=ST_.pos||{log:[],tune:{}},lg=PS.log.filter(r=>r.s===a.s),sc=lg.filter(r=>r.q!=null&&r.q>=0),tn=PS.tune[a.s];
  const inp=(id,ph,val,w)=>`<input id="${id}" placeholder="${ph}" value="${val==null?'':val}" inputmode="decimal" style="max-width:${w}px">`;
  return`<div class="card"><h2>Your position</h2><div class="g"><div class="k"><b>Entry</b>${inp('pe','Entry price',P&&P.e,130)} ${inp('pq','Quantity (optional)',P&&P.q,150)}<br><select id="ps" style="margin-top:6px"><option value="L" ${P&&P.sd==='S'?'':'selected'}>Long</option><option value="S" ${P&&P.sd==='S'?'selected':''}>Short</option></select> <input id="pd" type="date" value="${P&&P.t?new Date(P.t).toISOString().slice(0,10):''}" style="max-width:150px"><br><button data-pos="${a.s}" style="margin-top:6px">Save</button> <button data-posclr="${a.s}">Clear</button></div>
${v?`<div class="k"><b>Performance and action</b><span class="big n" style="font-size:20px;color:${v.pnl>=0?'var(--up)':'var(--dn)'}">${pc(v.pnl*100)}</span> <span class="pill" style="background:${ACOL[v.act]};color:#0e1420">${v.act}</span><div class="mu">${v.atrm.toFixed(1)} ATR${v.val==null?'':' · '+(v.val>=0?'+':'')+v.val.toFixed(2)+' USDT'}</div><div style="margin-top:6px">${v.why}</div><div class="mu n">Target 1 ${f(v.tp1)} · target 2 ${f(v.tp2)} · stop ${f(v.stop)}</div></div>`:'<div class="k mu">Enter your entry price to track P&amp;L and get take-profit, add, reduce, exit or wait signals for it, marked on the chart.</div>'}</div>
${lg.length?`<div class="sc"><table style="margin-top:8px"><tr><th>When</th><th>Call</th><th>Price</th><th>Score</th></tr>${lg.slice(-5).reverse().map(r=>`<tr><td>${new Date(r.t).toLocaleDateString()}</td><td>${r.act}</td><td class="n">${f(r.p)}</td><td>${r.q==null?'pending':r.q<0?'n/a':r.q}</td></tr>`).join('')}</table></div><div class="mu">Calls scored after 5 days: ${sc.length?Math.round(mean(sc.map(r=>r.q)))+'/100 (n='+sc.length+')':'pending'}${tn?` · learned shifts: take-profit ${tn.tp>=0?'+':''}${tn.tp.toFixed(2)} ATR, stop ${tn.st>=0?'+':''}${tn.st.toFixed(2)} ATR`:''}</div>`:''}</div>`
}
let ofl=0,oft=0,ofcl=0;
function ofRedraw(){
  const n=Date.now();
  if(n-ofl<350){
    if(!oft)oft=setTimeout(()=>{
      oft=0;
      ofRedraw()
    },360);
    return
  }
  ofl=n;
  const x=AN[SEL];
  if(!x)return;
  drawOFD(x);
  if(n-ofcl>5e3){
    ofcl=n;
    drawOFC(x)
  }
}
const LAY0={mwa:1,dmwa:1,zones:1,sr:1,walls:1,vwap:1,vp:1,pos:1,sig:1,gb:1,detail:0,h:1,ofc3:0,pat:1,sfp:1,ofau:1,vcv:1,vcr:1,vcc:1,lqb:1,lqm:1,lqp:1,hc:1,lqh:1,ofdl:1,ofcv:1,ofoi:1,ofpv:1,ofperp:1,ofsg:1,ofdd:1,oftr:1,ofwl:1,ofpoc:1},CHH=[420,520,640];
const lay=k=>(CFG.lay&&CFG.lay[k]!=null)?CFG.lay[k]:LAY0[k];
const chips=l=>l.map(([k,t,col])=>`<button data-ly="${k}" class="${lay(k)?'on':''}" style="padding:3px 8px;font-size:12px">${col?`<i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${col};margin-right:5px"></i>`:''}${t}</button>`).join('');
function placeLabels(items,y0,y1,gap){
  const pl=[];
  items.sort((a,b)=>b.pri-a.pri);
  for(const it of items){
    let ok=null;
    for(const o of[0,-1,1,-2,2,-3,3,-4,4,-5,5,-6,6]){
      const ly=it.y+o*gap;
      if(ly<y0||ly>y1)continue;
      if(pl.every(p=>Math.abs(p.ly-ly)>=gap-.5)){
        ok=ly;
        break
      }
    }
    if(ok!=null){
      it.ly=ok;
      pl.push(it)
    }
  }
  return pl
}
function pillAt(g,txt,x,y,col,right){
  const w=g.measureText(txt).width+8,x0=right?x-w:x;
  g.fillStyle='rgba(14,20,32,.88)';
  g.fillRect(x0,y-7,w,14);
  g.fillStyle=col;
  g.textAlign='left';
  g.fillText(txt,x0+4,y+3.5);
  return x0
}
function drawLabels(g,items,xEdge,right,y0,y1){
  placeLabels(items,y0,y1,13).forEach(it=>{
    g.font='10.5px system-ui';
    const x0=pillAt(g,it.txt,xEdge,it.ly,it.col,right);
    if(it.y!=null&&Math.abs(it.ly-it.y)>2){
      g.strokeStyle=it.col;
      g.globalAlpha=.5;
      g.beginPath();
      g.moveTo(right?x0:xEdge,it.ly);
      g.lineTo(right?x0-6:xEdge-6,it.y);
      g.stroke();
      g.globalAlpha=1
    }
  })
}
const OFT={'Buy absorption':'ABS','Sell absorption':'ABS','Bullish CVD divergence':'DIV','Bearish CVD divergence':'DIV','Flow breakout up':'BRK','Flow breakdown':'BRK'};
function ofCard(){
  return`<div class="card"><h2>Order flow</h2><div class="tabs" style="margin:0 0 8px"><button data-of="live" class="${OF.live?'on':''}">Live: ${OF.live?'on':'off'}</button><button data-of="r-">Range −</button><button data-of="r+">Range +</button></div>
<div id="ofcall" style="margin-bottom:10px"></div>
<div class="tabs wrap" style="margin:0 0 8px">${chips([['ofsg','Signals','#e8b04a'],['ofc3','Weak signals','#5b6882'],['ofau','Auction delta','#ff9ff3'],['sfp','SFP','#ff9ff3'],['pat','Patterns','#7cd6ff'],['ofpv','Levels','#ffffff'],['ofdl','Delta','#3fb6a8'],['ofcv','CVD','#6c9cff'],['ofperp','Perp','#ffa94d'],['ofoi','Open interest','#b98cf0']])}</div>
<canvas id="ofc" style="height:470px;touch-action:pan-y"></canvas><div id="xh2" class="mu" style="margin:6px 0;min-height:18px"></div>
<div class="lg"><span>Markers: ABS absorption · DIV CVD divergence · BRK flow breakout, with grade A/B (hollow P = awaiting confirmation)</span><span>Panes follow the chart interval, zoom and pan above</span></div>
<div id="ofs" class="g" style="margin:10px 0"></div><div id="oft" style="margin-bottom:6px"></div>
<h2 style="margin-top:10px">Depth and trades by price (live, ±${(OF.rg*100).toFixed(1)}% around price)</h2>
<div class="tabs wrap" style="margin:0 0 8px">${chips([['ofdd','Depth','#6c9cff'],['oftr','Trades','#3fb6a8'],['ofwl','Walls','#e5677a'],['ofpoc','POC','#e8b04a']])}</div><canvas id="ofd" style="height:480px"></canvas>
<div class="mu">Left: cumulative resting orders. Right: executed volume by price from the latest trades, sells to the left and buys to the right; solid bars mark a 3:1 imbalance. Spot data from Binance; perp delta and open interest cover about the last 30 days and are unavailable on weekly and monthly intervals. Signals are rule-based reads of order flow, not guarantees.</div></div>`
}
function drawOF(x){
  drawOFD(x);
  drawOFC(x)
}
function drawOFD(x){
  const c=$('ofd');
  if(!c)return;
  const dpr=devicePixelRatio||1,W=c.clientWidth,H=c.clientHeight;
  c.width=W*dpr;
  c.height=H*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  g.font='10.5px system-ui';
  const p=x.p,lo=p*(1-OF.rg),hi=p*(1+OF.rg),T=16,B=6,Rr=64,Y=v=>T+(hi-v)/(hi-lo)*(H-T-B),wD=(W-Rr)*.42,x0=wD+14,wT=W-Rr-x0,xc=x0+wT/2;
  g.strokeStyle='#25314a';
  g.lineWidth=1;
  g.fillStyle='#8e9bb3';
  for(let i=0;i<=6;i++){
    const v=lo+(hi-lo)*i/6;
    g.beginPath();
    g.moveTo(0,Y(v));
    g.lineTo(W-Rr,Y(v));
    g.stroke();
    g.fillText(f(v),W-Rr+4,Y(v)+4)
  }
  if(lay('ofdd'))g.fillText('Depth (cumulative USDT)',4,11);
  if(lay('oftr'))g.fillText('Trades by price: sell | buy',x0,11);
  const d=OF.depth;
  let bid=[],ask=[],bw=null,aw=null;
  if(d){
    let s=0;
    bid=d.bids.map(b=>{
      s+=+b[0]*+b[1];
      return[+b[0],s,+b[0]*+b[1]]
    }).filter(b=>b[0]>=lo);
    s=0;
    ask=d.asks.map(b=>{
      s+=+b[0]*+b[1];
      return[+b[0],s,+b[0]*+b[1]]
    }).filter(b=>b[0]<=hi);
    bid.forEach(b=>{
      if(!bw||b[2]>bw[2])bw=b
    });
    ask.forEach(b=>{
      if(!aw||b[2]>aw[2])aw=b
    })
  }
  const bN=bid.length?bid[bid.length-1][1]:0,aN=ask.length?ask[ask.length-1][1]:0,mx=Math.max(1,bN,aN);
  const area=(arr,col)=>{
    if(!arr.length)return;
    g.fillStyle=col;
    g.beginPath();
    g.moveTo(0,Y(p));
    let py=Y(p);
    arr.forEach(([v,s])=>{
      const yy=Y(v);
      g.lineTo(wD*s/mx,py);
      g.lineTo(wD*s/mx,yy);
      py=yy
    });
    g.lineTo(0,py);
    g.closePath();
    g.fill()
  };
  if(lay('ofdd')){
    area(bid,'rgba(63,182,168,.35)');
    area(ask,'rgba(229,103,122,.35)')
  }
  const nb=48,st=(hi-lo)/nb,bu=new Array(nb).fill(0),se=new Array(nb).fill(0);
  let nB=0,nS=0,r5=0,r5b=0;
  const now=Date.now();
  for(const q of OF.tr){
    if(q[1]<lo||q[1]>=hi)continue;
    const j=Math.floor((q[1]-lo)/st);
    if(q[3]){
      bu[j]+=q[2];
      nB+=q[2]
    }else{
      se[j]+=q[2];
      nS+=q[2]
    }
    if(now-q[0]<3e5){
      r5+=q[2];
      if(q[3])r5b+=q[2]
    }
  }
  const mt=Math.max(1e-12,...bu,...se);
  let pj=0;
  for(let j=1;j<nb;j++)if(bu[j]+se[j]>bu[pj]+se[pj])pj=j;
  if(lay('oftr')){
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(xc,T);
    g.lineTo(xc,H-B);
    g.stroke();
    for(let j=0;j<nb;j++){
      const yT=Y(lo+(j+1)*st),hh=Math.max(1,Y(lo+j*st)-yT-1);
      g.fillStyle=bu[j]>3*se[j]&&bu[j]>0?'#3fb6a8':'rgba(63,182,168,.55)';
      g.fillRect(xc,yT,wT/2*bu[j]/mt,hh);
      g.fillStyle=se[j]>3*bu[j]&&se[j]>0?'#e5677a':'rgba(229,103,122,.55)';
      g.fillRect(xc-wT/2*se[j]/mt,yT,wT/2*se[j]/mt,hh)
    }
    if(nB+nS>0){
      if(lay('ofpoc')){
        g.strokeStyle='#e8b04a';
        g.strokeRect(x0,Y(lo+(pj+1)*st),wT,Math.max(1,Y(lo+pj*st)-Y(lo+(pj+1)*st)))
      }
    }else{
      g.fillStyle='#8e9bb3';
      g.fillText(OF.live?'Waiting for trades…':'Live is off',xc-45,H/2)
    }
  }
  const LB=[];
  if(lay('ofwl')){
    if(bw)LB.push({y:Y(bw[0]),txt:'Buy wall '+fmtK(bw[2])+' @ '+f(bw[0]),col:'#3fb6a8',pri:5});
    if(aw)LB.push({y:Y(aw[0]),txt:'Sell wall '+fmtK(aw[2])+' @ '+f(aw[0]),col:'#e5677a',pri:5})
  }
  if(lay('ofpoc')&&lay('oftr')&&nB+nS>0)LB.push({y:Y(lo+(pj+.5)*st),txt:'POC '+f(lo+(pj+.5)*st),col:'#e8b04a',pri:4});
  drawLabels(g,LB,4,false,T+4,H-B-4);
  const y=Y(p);
  g.setLineDash([4,3]);
  g.strokeStyle='#e9edf5';
  g.beginPath();
  g.moveTo(0,y);
  g.lineTo(W-Rr,y);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle='#e9edf5';
  g.fillRect(W-Rr,y-9,Rr,18);
  g.fillStyle='#0e1420';
  g.fillText(f(p),W-Rr+4,y+4);
  OF.sum={nB,nS,bN,aN,r5,r5b,n:OF.tr.length,rg:OF.rg}
}
async function drawOFC(x){
  const a=x.a;
  let K,fv;
  try{
    K=await chartData(a,CIV);
    fv=await ofFut(a,CIV)
  }catch(e){
    return
  }
  const c=$('ofc');
  if(!c||SEL!==a.s)return;
  const F=K.map(k=>({...k}));
  F[F.length-1].c=x.p;
  const N=cl_(Math.round(VW.n),15,F.length),eo=cl_(Math.round(VW.off),-Math.round(N*.75),F.length-N),fut=Math.max(0,-eo),end=F.length-Math.max(0,eo),s0=end-(N-fut),V=F.slice(s0,end),SG=ofSig(F),SFo=(lay('sfp')||lay('ofau'))?sfpScan(F,{extra:SFPX[a.s]||[]}):null;
  const panes=['price',lay('ofdl')&&'delta',lay('ofau')&&'auc',lay('ofcv')&&'cvd',lay('ofoi')&&'oi'].filter(Boolean),hw={price:1.5,delta:1,auc:1.1,cvd:1,oi:.8},tw=sum(panes.map(q=>hw[q])),fac=[.85,1,1.25,1.7][lay('h')]||1;
  c.style.height=Math.round((200+120*(panes.length-1))*fac)+'px';
  const dpr=devicePixelRatio||1,Wd=c.clientWidth,Ht=c.clientHeight;
  c.width=Wd*dpr;
  c.height=Ht*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  g.font='10.5px system-ui';
  g.lineWidth=1;
  const L=6,Rr=70,B=16,cw=(Wd-L-Rr)/N,X=i=>L+i*cw+cw/2,ivm=IVMS[CIV],hg=Ht-B,pb={};
  let acc=0;
  panes.forEach(q=>{
    pb[q]=[acc/tw*hg,(acc+hw[q])/tw*hg];
    acc+=hw[q]
  });
  const xt=t=>{
    let i=-1;
    for(let j=0;j<V.length;j++){
      if(V[j].t<=t)i=j;
      else break
    }
    if(i<0||t>=V[i].t+ivm)return null;
    return L+i*cw+(t-V[i].t)/ivm*cw
  };
  const pane=(k,title)=>{
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(L,pb[k][1]);
    g.lineTo(Wd-Rr,pb[k][1]);
    g.stroke();
    g.fillStyle='#8e9bb3';
    g.fillText(title,L+4,pb[k][0]+11)
  };
  const msg=(k,t)=>{
    g.fillStyle='#5b6882';
    g.textAlign='center';
    g.fillText(t,(L+Wd-Rr)/2,(pb[k][0]+pb[k][1])/2+4);
    g.textAlign='left'
  };
  const dl=V.map(k=>2*k.tb-k.v),dm=Math.max(1e-12,...dl.map(Math.abs)),cs=SG.cs,base=s0>0?cs[s0-1]:0,cv=V.map((k,i)=>cs[s0+i]-base);
  let oiTxt='n/a';
  {
    const y0=pb.price[0]+14,y1=pb.price[1]-4;
    let lo=Math.min(...V.map(k=>k.l)),hi=Math.max(...V.map(k=>k.h));
    const pd_=(hi-lo)*.06||1;
    lo-=pd_;
    hi+=pd_;
    const Y=v=>y0+(hi-v)/(hi-lo)*(y1-y0);
    pane('price','Price');
    const RL=[];
    if(lay('ofpv'))[[x.vww,'VWAP W','#f78c6b'],[x.vp30&&x.vp30.poc,'POC','#ffffff'],[x.vp30&&x.vp30.val,'VAL','#a0a8b8'],[x.vp30&&x.vp30.vah,'VAH','#a0a8b8'],[x.sup[0]&&x.sup[0].v,'S1','#3fb6a8'],[x.res[0]&&x.res[0].v,'R1','#e5677a']].forEach(([v,t,col])=>{
      if(v==null||v<lo||v>hi)return;
      g.setLineDash([2,4]);
      g.strokeStyle=col;
      g.globalAlpha=.75;
      g.beginPath();
      g.moveTo(L,Y(v));
      g.lineTo(Wd-Rr,Y(v));
      g.stroke();
      g.setLineDash([]);
      g.globalAlpha=1;
      RL.push({y:Y(v),txt:t+' '+f(v),col,pri:t[0]==='S'||t[0]==='R'?6:4})
    });
    if(lay('pat')){
      const pp=patDetect(F)[0];
      if(pp)patDraw(g,pp,s0,N,X,Y,L,Wd-Rr,y0,y1)
    }
    V.forEach((k,i)=>{
      const u=k.c>=k.o;
      g.strokeStyle=g.fillStyle=u?'#3fb6a8':'#e5677a';
      g.beginPath();
      g.moveTo(X(i),Y(k.h));
      g.lineTo(X(i),Y(k.l));
      g.stroke();
      g.fillRect(X(i)-cw*.35,Math.min(Y(k.o),Y(k.c)),Math.max(1,cw*.7),Math.max(1,Math.abs(Y(k.o)-Y(k.c))))
    });
    if(lay('ofsg'))SG.sg.filter(q=>q.i>=s0&&q.i<s0+V.length&&(q.g!=='C'||lay('ofc3'))).forEach(q=>{
      const i=q.i-s0,k=V[i],up=q.dir>0,xx=X(i),yy=up?Y(k.l)+8:Y(k.h)-8,col=up?'#3fb6a8':'#e5677a';
      g.fillStyle=col;
      g.strokeStyle=col;
      g.beginPath();
      if(up){
        g.moveTo(xx,yy-6);
        g.lineTo(xx-5,yy+3);
        g.lineTo(xx+5,yy+3)
      }else{
        g.moveTo(xx,yy+6);
        g.lineTo(xx-5,yy-3);
        g.lineTo(xx+5,yy-3)
      }
      g.closePath();
      q.g==='P'?g.stroke():g.fill();
      g.font='9px system-ui';
      g.textAlign='center';
      g.fillText(OFT[q.type]+q.g,xx,up?yy+13:yy-8);
      g.textAlign='left';
      g.font='10.5px system-ui'
    });
    if(SFo&&lay('sfp'))SFo.ev.filter(e=>e.state!=='failed'&&(e.g!=='C'||e.state!=='confirmed')).forEach(e=>{
      const sj=e.j-s0,rj=e.r!=null?e.r-s0:null;
      if(e.P>=lo&&e.P<=hi&&e.pi-s0<V.length&&(e.r!=null?e.r:e.j)-s0>=0){
        g.strokeStyle='rgba(255,159,243,.7)';
        g.setLineDash([5,3]);
        g.beginPath();
        g.moveTo(X(Math.max(e.pi-s0,0)),Y(e.P));
        g.lineTo(X(Math.min((e.r!=null?e.r:e.j+3)-s0+2,V.length-1)),Y(e.P));
        g.stroke();
        g.setLineDash([])
      }
      if(rj!=null&&rj>=0&&rj<V.length){
        const k=V[rj],xx=X(rj),up=e.side>0,yy=up?Y(k.l)+8:Y(k.h)-8;
        g.fillStyle='#ff9ff3';
        g.beginPath();
        if(up){
          g.moveTo(xx,yy-6);
          g.lineTo(xx-5,yy+3);
          g.lineTo(xx+5,yy+3)
        }else{
          g.moveTo(xx,yy+6);
          g.lineTo(xx-5,yy-3);
          g.lineTo(xx+5,yy-3)
        }
        g.fill();
        g.font='9px system-ui';
        g.textAlign='center';
        g.fillText('SFP'+e.g,xx,up?yy+13:yy-8);
        g.textAlign='left';
        g.font='10.5px system-ui'
      }
    });
    const py=Y(x.p);
    g.fillStyle='#e9edf5';
    g.fillRect(Wd-Rr,py-8,Rr,16);
    g.fillStyle='#0e1420';
    g.fillText(f(x.p),Wd-Rr+4,py+4);
    g.fillStyle='#8e9bb3';
    g.fillText(f(hi),Wd-Rr+4,y0+8);
    g.fillText(f(lo),Wd-Rr+4,y1);
    drawLabels(g,RL,Wd-Rr-3,true,y0+4,y1-4)
  }
  if(pb.delta){
    const y0=pb.delta[0]+14,y1=pb.delta[1]-3,zy=(y0+y1)/2;
    pane('delta','Delta: spot taker buy − sell (bars)'+(lay('ofperp')?' and perp (line)':''));
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(L,zy);
    g.lineTo(Wd-Rr,zy);
    g.stroke();
    dl.forEach((d,i)=>{
      g.fillStyle=d>=0?'#3fb6a8':'#e5677a';
      const hh=Math.abs(d)/dm*(y1-y0)/2;
      g.fillRect(X(i)-cw*.35,d>=0?zy-hh:zy,Math.max(1,cw*.7),Math.max(1,hh))
    });
    if(lay('ofperp')){
      if(fv&&fv.tk.length){
        const pts=fv.tk.map(q=>[xt(q.t),q.b-q.s]).filter(q=>q[0]!=null);
        if(pts.length){
          const m2=Math.max(1e-12,...pts.map(q=>Math.abs(q[1])));
          g.strokeStyle='#ffa94d';
          g.lineWidth=1.4;
          g.beginPath();
          pts.forEach((q,i)=>{
            const yy=zy-q[1]/m2*(y1-y0)/2;
            i?g.lineTo(q[0],yy):g.moveTo(q[0],yy)
          });
          g.stroke();
          g.lineWidth=1
        }
      }else msg('delta',PM[CIV]?'Perp data unavailable':'Perp history not offered on this interval')
    }
    g.fillStyle='#8e9bb3';
    g.fillText('±'+fmtK(dm),Wd-Rr+4,y0+8)
  }
  if(pb.auc){
    const y0=pb.auc[0]+14,y1=pb.auc[1]-3,zy=(y0+y1)/2;
    pane('auc','OrderFlow_Auction_Delta: delta z-score per bar · pink = sweep bars, ring = reclaim');
    const dA=F.map(k=>k.v?(2*k.tb-k.v)/k.v:0),zA=i=>{
      if(i<32)return 0;
      const w=dA.slice(i-31,i-1);
      return(dA[i]-mean(w))/sd(w)
    },zs=V.map((k,i)=>zA(s0+i));
    [1,-1].forEach(t=>{
      const yy=zy-t/3*(y1-y0)/2;
      g.setLineDash([2,4]);
      g.strokeStyle='#5b6882';
      g.beginPath();
      g.moveTo(L,yy);
      g.lineTo(Wd-Rr,yy);
      g.stroke();
      g.setLineDash([])
    });
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(L,zy);
    g.lineTo(Wd-Rr,zy);
    g.stroke();
    (SFo?SFo.ev.filter(e=>e.state!=='failed'||e.cW>=1.5):[]).forEach(e=>{
      const a0=e.j-s0,a1=(e.r!=null?(e.r>e.j?e.r-1:e.j):Math.min(e.j+3,F.length-1))-s0;
      if(a1<0||a0>=V.length)return;
      const xa=X(Math.max(a0,0))-cw/2,xb=X(Math.min(a1,V.length-1))+cw/2;
      g.fillStyle='rgba(255,159,243,.16)';
      g.fillRect(xa,y0,Math.max(4,xb-xa),y1-y0)
    });
    zs.forEach((z,i)=>{
      const hh=cl_(z,-3,3)/3*(y1-y0)/2;
      g.fillStyle=z>=0?'rgba(63,182,168,.85)':'rgba(229,103,122,.85)';
      g.fillRect(X(i)-cw*.35,z>=0?zy-hh:zy,Math.max(1,cw*.7),Math.max(1,Math.abs(hh)))
    });
    (SFo?SFo.ev.filter(e=>e.state!=='failed'||e.cW>=1.5):[]).forEach(e=>{
      const a0=e.j-s0,a1=(e.r!=null?(e.r>e.j?e.r-1:e.j):Math.min(e.j+3,F.length-1))-s0;
      if(a1<0||a0>=V.length)return;
      const xa=X(Math.max(a0,0))-cw/2;
      g.fillStyle='#ff9ff3';
      g.font='9px system-ui';
      g.fillText((e.side>0?(e.sellers?'sellers committed':'weak selling'):(e.sellers?'buyers committed':'weak buying'))+' z'+e.z.toFixed(1)+(e.r!=null?(e.r<F.length-1?' · reclaimed':' · reclaiming'):' · no reclaim yet'),Math.max(xa,L+2),y0+8);
      g.font='10.5px system-ui';
      if(e.r!=null){
        const ri=e.r-s0;
        if(ri>=0&&ri<V.length){
          g.strokeStyle='#ff9ff3';
          g.beginPath();
          g.arc(X(ri),zy,5,0,6.283);
          g.stroke()
        }
      }
    });
    g.fillStyle='#8e9bb3';
    g.fillText('±3σ',Wd-Rr+4,y0+8)
  }
  if(pb.cvd){
    const y0=pb.cvd[0]+14,y1=pb.cvd[1]-3,zy=(y0+y1)/2;
    pane('cvd','Cumulative volume delta (each line scaled to its own range)');
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(L,zy);
    g.lineTo(Wd-Rr,zy);
    g.stroke();
    const m1=Math.max(1e-12,...cv.map(Math.abs));
    g.strokeStyle='#6c9cff';
    g.lineWidth=1.6;
    g.beginPath();
    cv.forEach((v,i)=>{
      const yy=zy-v/m1*(y1-y0)/2;
      i?g.lineTo(X(i),yy):g.moveTo(X(i),yy)
    });
    g.stroke();
    g.lineWidth=1;
    g.fillStyle='#6c9cff';
    g.fillText('spot '+fmtK(cv[cv.length-1]),Wd-Rr+4,y0+8);
    if(lay('ofperp')){
      if(fv&&fv.tk.length){
        let s=0;
        const all=fv.tk.map(q=>{
          s+=q.b-q.s;
          return[xt(q.t),s]
        }),vis=all.filter(q=>q[0]!=null);
        if(vis.length){
          const b0=vis[0][1],pts=vis.map(q=>[q[0],q[1]-b0]),m2=Math.max(1e-12,...pts.map(q=>Math.abs(q[1])));
          g.strokeStyle='#ffa94d';
          g.lineWidth=1.6;
          g.beginPath();
          pts.forEach((q,i)=>{
            const yy=zy-q[1]/m2*(y1-y0)/2;
            i?g.lineTo(q[0],yy):g.moveTo(q[0],yy)
          });
          g.stroke();
          g.lineWidth=1;
          g.fillStyle='#ffa94d';
          g.fillText('perp '+fmtK(pts[pts.length-1][1]),Wd-Rr+4,y0+20)
        }
      }else msg('cvd',PM[CIV]?'Perp data unavailable':'Perp history not offered on this interval')
    }
  }
  if(pb.oi){
    const y0=pb.oi[0]+14,y1=pb.oi[1]-3;
    pane('oi','Open interest (perp, USD)');
    const pts=fv?fv.oi.map(q=>[xt(q.t),q.v]).filter(q=>q[0]!=null):[];
    if(pts.length>1){
      const mn=Math.min(...pts.map(q=>q[1])),mxv=Math.max(...pts.map(q=>q[1])),rg=(mxv-mn)||1;
      g.strokeStyle='#b98cf0';
      g.lineWidth=1.6;
      g.beginPath();
      pts.forEach((q,i)=>{
        const yy=y1-(q[1]-mn)/rg*(y1-y0);
        i?g.lineTo(q[0],yy):g.moveTo(q[0],yy)
      });
      g.stroke();
      g.lineWidth=1;
      const ch=pts[pts.length-1][1]/pts[0][1]-1;
      oiTxt=fmtK(pts[pts.length-1][1])+' ('+pc(ch*100)+' in window)';
      g.fillStyle='#b98cf0';
      g.fillText(fmtK(pts[pts.length-1][1]),Wd-Rr+4,y0+8)
    }else msg('oi',PM[CIV]?'OI unavailable':'OI history not offered on this interval')
  }
  const intra=['5m','15m','1h','4h'].includes(CIV);
  g.fillStyle='#8e9bb3';
  [0,.33,.66,.98].forEach(q=>{
    const k=V[Math.floor((V.length-1)*q)];
    g.fillText(new Date(k.t).toLocaleString([],intra?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}:{year:'2-digit',month:'short',day:'numeric'}),L+q*(Wd-Rr-L)-(q>.9?90:0),Ht-3)
  });
  {
    const xi=XH==null?-1:V.findIndex(k=>k.t<=XH&&XH<k.t+ivm),x2=$('xh2');
    if(xi>=0){
      g.strokeStyle='rgba(233,237,245,.55)';
      g.setLineDash([3,3]);
      g.beginPath();
      g.moveTo(X(xi),0);
      g.lineTo(X(xi),hg);
      g.stroke();
      g.setLineDash([]);
      const k=V[xi],at=a=>a&&a.find(q=>q.t>=k.t&&q.t<k.t+ivm),pt=fv&&at(fv.tk),po=fv&&at(fv.oi),sn=SG.sg.filter(q=>q.i===s0+xi).map(q=>q.type).join(', ');
      if(x2)x2.innerHTML=`<b>${new Date(k.t).toLocaleString([],intra?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}:{year:'numeric',month:'short',day:'numeric'})}</b> · Spot delta ${fmtK(dl[xi])} · CVD ${fmtK(cv[xi])}${pt?` · Perp delta ${fmtK(pt.b-pt.s)}`:''}${po?` · OI ${fmtK(po.v)}`:''}${sn?` · Signal: ${sn}`:''} <button data-xhc="1" style="padding:1px 7px;font-size:11px">Clear</button>`
    }else if(x2)x2.textContent='Tap or hover a candle to read its order-flow values.'
  }
  // recommendation, summary cards, track record
  let pool=null,mtf=null;
  try{
    [pool,mtf]=await Promise.all([ofPool(a),ofMTF(a)])
  }catch(e){
  }
  if(SEL!==a.s||$('ofc')!==c)return;
  const call=ofCall(x,F,SG,fv,{pool,mtf}),oc_=$('ofcall');
  OFSC[a.s]={score:call.score,act:call.act,t:Date.now()};
  if(Date.now()-(OFLT[a.s]||0)>3e4){
    OFLT[a.s]=Date.now();
    try{
      ofLog(a,x,call)
    }catch(e){
    }
  }
  if(oc_){
    const col=call.act.includes('BUY')?'#3fb6a8':call.act.includes('SELL')?'#e5677a':'#5b6882',gc=call.grade==='A'?'#3fb6a8':call.grade==='B'?'#e8b04a':'#5b6882';
    oc_.innerHTML=`<div class="k" style="border-left:3px solid ${col}"><b>Order-flow signal</b><span class="pill" style="background:${col};color:#0e1420;font-weight:600">${call.act}</span> <span class="pill" style="background:${gc};color:#0e1420">Grade ${call.grade}${call.verified?' · verified':''}</span> ${call.conf==null?'':`<span class="n" style="color:var(--go)">${call.conf}% estimated win probability</span>`}<div style="margin-top:6px">${call.txt}</div><div class="mu" style="margin-top:4px">${call.why.length?'Because: '+call.why.join('; ')+'.':'No strong driver right now.'}</div><div class="mu">${call.agree} of ${call.fams} signal families agree${call.near?' · price is at the '+call.near:' · not at a key level'}</div></div>`
  }
  const so=$('ofs');
  if(so){
    const n20=Math.min(20,V.length),ds=sum(dl.slice(-n20)),vs=sum(V.slice(-n20).map(k=>k.v))||1,pr=V[V.length-1].c/V[0].c-1,cvE=cv[cv.length-1],wv=sum(V.map(k=>k.v))||1,
    div=Math.abs(pr)>x.atrp*.5&&Math.abs(cvE)/wv>.02&&Math.sign(pr)!==Math.sign(cvE),S=OF.sum||{},tot=(S.bN||0)+(S.aN||0),tape=(S.nB||0)+(S.nS||0);
    let pdl='n/a';
    if(fv&&fv.tk.length)pdl=fmtK(sum(fv.tk.slice(-20).map(q=>q.b-q.s)));
    so.innerHTML=`<div class="k"><b>Spot delta (last ${n20} bars)</b>${fmtK(ds)} (${(ds/vs*100).toFixed(1)}% of volume) · ${ds>0?'buyers':'sellers'} in control</div>
<div class="k"><b>Price vs CVD in view</b>${div?(pr>0?'<span class="dn">Bearish divergence: price up, CVD down</span>':'<span class="up">Bullish divergence: price down, CVD up</span>'):'Price and CVD move together'}<div class="mu">Perp delta (last 20): ${pdl}</div></div>
<div class="k"><b>Tape (live)</b>${tape?`Buys ${(S.nB/tape*100).toFixed(0)}% of ${S.n} recent trades${S.r5?` · last 5 min ${(S.r5b/S.r5*100).toFixed(0)}% buys`:''}`:'Waiting for trades'}<div class="mu">Depth ±${((S.rg||OF.rg)*100).toFixed(1)}%: ${tot?`bids ${(S.bN/tot*100).toFixed(0)}% / asks ${(S.aN/tot*100).toFixed(0)}%`:'n/a'}</div></div>
<div class="k"><b>Open interest</b>${oiTxt}</div>`
  }
  const ot=$('oft');
  if(ot){
    const fm_=(n,s)=>s?`${n}-grade: ${s.n} confirmed signals, ${Math.round(s.hit*100)}% hit (95% lower bound ${Math.round(s.lb*100)}%), avg ${pc(s.avg*100)}, halves ${s.h1>0?'✓':'✗'}${s.h2>0?'✓':'✗'} → <b>${s.verified?'VERIFIED':s.cand?'candidate':'unverified'}</b>`:`${n}-grade: no completed signals`,L_=ofLive(a.s);
    ot.innerHTML=`<div class="k"><b>Signal verification</b><div class="mu">Pooled over 1h, 4h and 1d candles. A signal counts only after the next bar confirms it; 5-bar hold, 0.1% costs. VERIFIED needs 20+ signals, a 95% lower bound above 50%, positive average and both halves profitable.</div><div style="margin-top:4px">${fm_('A',pool&&pool.A)}</div><div>${fm_('B',pool&&pool.B)}</div><div class="mu" style="margin-top:4px">Live forward record of calls on this device: ${L_?`${L_.n} scored, ${Math.round(L_.hit*100)}% hit, avg score ${Math.round(L_.q)}/100`:'none scored yet (each is scored after 24 hours)'} · learned strictness +${ofOff(a.s).toFixed(2)}</div></div>`
  }
}
let XH=null;
const chh=()=>{
  const k=lay('h');
  return k<3?CHH[k]:Math.round((typeof innerHeight==='number'?innerHeight:800)*.78)
};
function setXH(e,tap){
  const c=e.target,K=CH[SEL+CIV]&&CH[SEL+CIV].K;
  if(!K||!c||!c.getBoundingClientRect)return;
  const N=cl_(Math.round(VW.n),15,K.length),eo=cl_(Math.round(VW.off),-Math.round(N*.75),K.length-N),fut=Math.max(0,-eo),i=Math.floor((e.clientX-c.getBoundingClientRect().left-6)/((c.clientWidth-76)/N));
  if(i<0||i>=N-fut){
    XH=null
  }else{
    const t=K[K.length-Math.max(0,eo)-(N-fut)+i].t;
    XH=(tap&&XH===t)?null:t
  }
  redraw()
}
const patVText=v=>{
  const t=(n,s)=>s?`${n}: ${s.n} events, ${Math.round(s.hit*100)}% hit (lower bound ${Math.round(s.lb*100)}%), avg ${pc(s.avg*100)}`:`${n}: no completed events`;
  return`Historical reliability (this asset, pooled 1h/4h/1d, quality 50+, 10-bar hold after costs). ${t('Breakouts',v.breakout)} · ${t('Retests',v.retest)}. Small samples; treat as context.`
};
function patCard(a){
  const P=PAT[a.s];
  if(!P)return'';
  const rows=['1h','4h','1d','1w'].map(iv=>{
    const p=(P.res[iv]||[])[0];
    return p?`<tr><td>${iv}</td><td>${p.name}</td><td>${patLbl(p)}${['breakout','retest','held'].includes(p.state)&&p.age!=null?' ('+p.age+' bars ago)':''}</td><td class="${p.bias>0?'up':p.bias<0?'dn':''}">${p.bias>0?'bullish':p.bias<0?'bearish':'neutral'}</td><td class="n">${p.quality}</td><td class="n">${f(p.level)}</td><td class="n">${f(p.target)}</td><td class="n">${f(p.stop)}</td></tr>`:`<tr><td>${iv}</td><td colspan="7" class="mu">no clear pattern</td></tr>`
  }).join('');
  const reads=['4h','1d'].map(iv=>{
    const p=(P.res[iv]||[])[0];
    return p&&p.quality>=50?`<div style="margin-top:4px"><b>${iv}:</b> ${patRead(p,iv)}</div>`:''
  }).join('');
  return`<div class="card sc"><h2>Chart patterns</h2>${reads||'<div class="mu">No high-quality pattern on 4h or 1d right now.</div>'}<table style="margin-top:8px"><tr><th>TF</th><th>Pattern</th><th>State</th><th>Bias</th><th>Quality</th><th>Level</th><th>Target</th><th>Stop</th></tr>${rows}</table><div id="patv" class="mu" style="margin-top:6px">Checking historical reliability…</div><div class="mu">Drawn on the chart for the selected interval when the Patterns layer is on. Detection is rule-based and approximate; quality combines touches, line fit, containment, convergence and volume. Wedges, triangles, flags and trend channels; the chart marks the break (▲/▼), the retest, and whether the retest held (✓) or failed (✗).</div></div>`
}
function patDraw(g,p,off,N,X,Y,L,xr,top,bot,faint){
  const col=p.bias>0?'124,214,255':p.bias<0?'255,170,120':'210,210,210',j1=off+N-1,at=(ln,j)=>ln.v0+(ln.v1-ln.v0)*(j-ln.i0)/((ln.i1-ln.i0)||1),j0=Math.max(p.U.i0,off),al=faint?.55:1;
  g.save();
  g.beginPath();
  g.rect(L,top,xr-L,bot-top);
  g.clip();
  g.fillStyle=`rgba(${col},${faint?.03:.06})`;
  g.beginPath();
  [[j0,at(p.U,j0)],[j1,at(p.U,j1)],[j1,at(p.L,j1)],[j0,at(p.L,j0)]].forEach(([j,v],k)=>{
    const x=X(j-off),y=Y(v);
    k?g.lineTo(x,y):g.moveTo(x,y)
  });
  g.closePath();
  g.fill();
  g.strokeStyle=`rgba(${col},${.95*al})`;
  g.lineWidth=faint?1.1:1.6;
  [p.U,p.L].forEach(ln=>{
    g.beginPath();
    g.moveTo(X(j0-off),Y(at(ln,j0)));
    g.lineTo(X(j1-off),Y(at(ln,j1)));
    g.stroke()
  });
  if(p.M){
    g.setLineDash([5,4]);
    g.lineWidth=1;
    g.strokeStyle=`rgba(${col},${.5*al})`;
    g.beginPath();
    g.moveTo(X(j0-off),Y(at(p.M,j0)));
    g.lineTo(X(j1-off),Y(at(p.M,j1)));
    g.stroke();
    g.setLineDash([])
  }
  if(p.pole&&p.pole.i1>=off){
    g.setLineDash([4,3]);
    g.lineWidth=1.2;
    g.beginPath();
    g.moveTo(X(Math.max(p.pole.i0,off)-off),Y(p.pole.v0));
    g.lineTo(X(p.pole.i1-off),Y(p.pole.v1));
    g.stroke();
    g.setLineDash([])
  }
  // events: ▲/▼ break, retest, ✓ retest held, ✗ failed (drawn at the bar where each happened)
  const d=p.dirB||1,MK_={B:[d>0?'▲ break':'▼ break','#e9edf5'],R:['retest','#ffd166'],H:['✓ held','#3fb6a8'],F:[p.rt!=null?'✗ retest failed':'✗ failed','#e5677a']},drawn=[];
  if(!faint)(p.ev||[]).forEach(e=>{
    if(e.i<off||e.i>j1||!MK_[e.k])return;
    const x_=X(e.i-off),y_=Y(e.v),[t_,c_]=MK_[e.k],up_=e.k==='B'?d>0:e.k==='F'?d<0:d>0,ty=up_?y_-8:y_+14;
    g.fillStyle=c_;
    g.beginPath();
    g.arc(x_,y_,3.5,0,Math.PI*2);
    g.fill();
    g.font='10.5px system-ui';
    g.fillText(t_,x_+5,ty+(drawn.filter(q=>Math.abs(q-x_)<40).length*12)*(up_?-1:1));
    drawn.push(x_)
  });
  g.restore();
  g.lineWidth=1;
  return{col,y:Y(at(p.U,j1)),yl:Y(at(p.L,j1)),marks:drawn.length}
}
const sfpVText=v=>{
  const t=(n,s)=>s?`${n}: ${s.n} setups, ${Math.round(s.hit*100)}% winners (lower bound ${Math.round(s.lb*100)}%, break-even ${Math.round(s.be*100)}%), avg ${s.avg>=0?'+':''}${s.avg.toFixed(2)}R → ${s.verified?'VERIFIED':s.cand?'candidate':'unverified'}`:`${n}: no completed setups`;
  return`Historical reliability (this asset, pooled 1h/4h/1d, internal zones only, stop/target or 10-bar exit, 0.2% costs). ${t('A-grade',v.A)} · ${t('B-grade',v.B)}. Small samples; treat as context.`
};
function sfpCard(a){
  const S=SFPD[a.s];
  if(!S)return'';
  const rows=['1h','4h','1d'].map(iv=>{
    const r=S.res[iv],e=r&&r.now;
    if(!e)return`<tr><td>${iv}</td><td colspan="8" class="mu">no setup in play</td></tr>`;
    return`<tr><td>${iv}</td><td>${sfpLabel(e)}</td><td>${e.side>0?'long':'short'}</td><td>${e.zones.map(z=>z.kind).join(' + ')||'none'}</td><td class="n">${f(e.P)}</td><td class="n">${e.entry!=null?f(e.entry):'-'}</td><td class="n">${e.stop!=null?f(e.stop):'-'}</td><td class="n">${e.tp1!=null?f(e.tp1):'-'}</td><td class="n">${e.rr!=null?e.rr.toFixed(1):'-'}</td></tr>`
  }).join('');
  const reads=['4h','1d','1h'].map(iv=>{
    const e=S.res[iv]&&S.res[iv].now;
    return e?`<div style="margin-top:4px"><b>${iv}:</b> ${sfpRead(e,iv)}</div>`:''
  }).join('');
  return`<div class="card sc"><h2>SFP / Failed Auction Finder</h2>${reads||'<div class="mu">No sweep setup is in play. The finder watches swing lows and highs that sit in confluence zones (VAH/VAL, nPOC, daily support, trendline, MWAs), then needs an aggressive sweep followed by a reclaim within 1–3 candles. If the conditions are not met, stay out.</div>'}<table style="margin-top:8px"><tr><th>TF</th><th>Status</th><th>Side</th><th>Confluence</th><th>Swept level</th><th>Entry</th><th>Stop</th><th>Target</th><th>R:R</th></tr>${rows}</table><div id="sfpv" class="mu" style="margin-top:6px">Checking historical reliability…</div></div>`
}
function sfpK(a){
  const S=SFPD[a.s],e=S&&S.res['4h']&&S.res['4h'].now;
  if(!e)return'<div class="k"><b>SFP failed auction (4h)</b>No setup in play<div class="mu">Watches swing lows and highs in confluence zones for a sweep and reclaim.</div></div>';
  const below=OF.sym===a.s&&OF.tr.length?OF.tr.filter(q=>e.side>0?q[1]<e.P:q[1]>e.P):[],bv=sum(below.map(q=>q[2]));
  return`<div class="k"><b>SFP failed auction (4h)</b>${sfpLabel(e)} · ${e.side>0?'long':'short'} side<br>Level ${f(e.P)} · ${e.zones.map(z=>z.kind).join(' + ')||'no confluence'}${e.drS!=null?`<div class="mu">Delta during sweep ${(e.drS*100).toFixed(1)}% of volume (z ${e.z.toFixed(1)}) · ${e.sellers?(e.side>0?'aggressive sellers committed':'aggressive buyers committed'):'no aggressive commitment'}</div>`:''}${below.length>=10?`<div class="mu">Live tape beyond the level: ${(sum(below.filter(q=>e.side>0?!q[3]:q[3]).map(q=>q[2]))/(bv||1)*100).toFixed(0)}% aggressive ${e.side>0?'selling':'buying'}</div>`:''}</div>`
}
const sfpCell=a=>{
  const S=SFPD[a.s],e=S&&S.res['4h']&&S.res['4h'].now;
  if(!e)return'<span class="mu">-</span>';
  const t=e.state==='confirmed'?(e.g==='C'?'C':(e.side>0?'LONG ':'SHORT ')+e.g):e.state==='failed'?'FAILED':e.state==='watching'?'WATCH':e.state==='sweeping'?'SWEEP':'RECLAIM',c=e.state==='confirmed'&&e.g!=='C'?(e.side>0?'#3fb6a8':'#e5677a'):'#5b6882';
  return`<span class="pill" style="background:${c};color:#0e1420">${t}</span>`
};
function advTrack(a){
  const A_=ST_.adv||{log:[]},rows=A_.log.filter(r=>r.s===a.s).slice(-5).reverse(),mk=(r,k)=>{
    const o=r[k];
    return!o?'…':o.v==='right'?'✓ right':o.v==='wrong'?'✗ wrong':o.v==='mixed'?'~ unclear':'–'
  },S=advStats(),t=(n,s,l)=>s?`${l}: right ${Math.round(s.hit*s.n)} of ${s.n} (${Math.round(s.hit*100)}%), while we stated about ${Math.round(s.cert)}% certainty`:`${l}: not enough results yet`;
  return`<div class="mu" style="margin-top:8px"><b>Advice scorecard.</b> Each report is saved and checked later against what the price actually did. ${t('w1',S.w1,'Trading advice after 1 week')} · ${t('m1',S.m1,'after 1 month')} · ${t('m3',S.m3,'Investment advice after 3 months')}. When results differ from the stated certainty, the certainty is adjusted.</div>${rows.length?`<div class="sc"><table style="margin-top:4px"><tr><th>Date</th><th>Investment</th><th>Trading</th><th>Price then</th><th>Now</th><th>1 week</th><th>1 month</th><th>3 months</th></tr>${rows.map(r=>`<tr><td>${new Date(r.t).toLocaleDateString()}</td><td>${r.inv}</td><td>${r.trd}</td><td class="n">${f(r.p)}</td><td class="n ${(AN[a.s]&&AN[a.s].p>=r.p)?'up':'dn'}">${AN[a.s]?pc((AN[a.s].p/r.p-1)*100):''}</td><td>${mk(r,'o7')}</td><td>${mk(r,'o30')}</td><td>${mk(r,'o90')}</td></tr>`).join('')}</table></div>`:'<div class="mu">The first reports are being recorded now; results appear after a week.</div>'}`
}
function advBody(a,x,plain){
  const d=advCompute(a,x),bar=(v,c)=>plain?'':`<div class="bar"><div style="width:${v}%;background:${c}"></div></div>`,rc={Low:'var(--up)',Medium:'var(--go)',High:'var(--dn)',['Very high']:'var(--dn)'}[d.rl],li=l=>l.length?'<ul style="margin:4px 0 0;padding-left:18px">'+l.map(q=>`<li>${q}</li>`).join('')+'</ul>':'<div class="mu">Nothing notable.</div>';
  return`<div class="big" style="font-size:20px;margin:4px 0 10px">${d.bottom}</div>
<div class="g"><div class="k"><b>Investment view (months)</b><div style="font-size:16px"><b>${d.inv.act}</b></div><div>${d.inv.txt}</div><div class="mu">Certainty ${d.cL.v}%${d.cL.cal?'':' (not yet checked against results)'}</div>${bar(d.cL.v,'var(--go)')}</div>
<div class="k"><b>Trading view (next 1 to 4 weeks)</b><div style="font-size:16px"><b>${d.trd.act}</b></div><div>${d.trd.txt}</div><div class="mu">Certainty ${d.cM.v}%${d.cM.cal?'':' (not yet checked against results)'} · Model up-probability, next ~2 days: about ${d.prob}%${(PUC.B||[]).some(b=>b.n>=10)?' (calibrated)':' (not yet calibrated)'}</div>${bar(d.cM.v,'var(--go)')}</div>
<div class="k"><b>Risk</b><div style="font-size:16px"><b>${d.rl}</b> (${d.rk} out of 10)</div><div class="mu">${d.rwhy.join('; ')||'calm conditions'}.</div><div style="margin-top:4px">Position size: ${d.size}.</div>${d.phase?`<div class="mu">Market phase: ${d.phase}.</div>`:''}${bar(d.rk*10,rc)}</div></div>
<div class="g" style="margin-top:10px"><div class="k"><b>What supports this view</b>${li(d.sup)}</div><div class="k"><b>What argues against it</b>${li(d.opp)}</div></div>
<div class="k" style="margin-top:10px"><b>What to do</b><ul style="margin:4px 0 0;padding-left:18px"><li>${d.own}</li><li>${d.notOwn}</li><li>${d.near}</li>${d.evNote?`<li>${d.evNote}</li>`:''}</ul></div>
${d.pos?`<div class="k" style="margin-top:10px"><b>Your position</b><div style="margin-top:4px">${d.pos.txt}</div></div>`:''}
<div class="k" style="margin-top:10px"><b>Key prices</b><div class="n" style="margin-top:4px">Buy area: ${f(d.buyLo)} to ${f(d.buyHi)} · Profit-taking area: around ${f(d.R1)} · Safety line: ${f(d.safety)}${d.m200!=null?` · Long-term line: ${f(d.m200)}`:''}</div></div>
<div class="k" style="margin-top:10px"><b>What would change my mind</b>${li(d.change)}</div>
${advTrack(a)}
<div class="mu" style="margin-top:8px">This report is produced by the dashboard's own model from price, volume and positioning data. It is general information, not personal financial advice, and no outcome is guaranteed. Only invest money you can afford to lose.</div>`
}
function advCard(a,x){
  const d=advCompute(a,x),col=d.dL>0&&d.dM>=0?'var(--up)':d.dL<0||d.dM<0?'var(--dn)':'var(--go)';
  return`<div class="card" style="border-left:3px solid ${col}"><div class="hd" style="margin:0 0 4px"><h2 style="margin:0">Advisor report · ${a.n} (${a.s})</h2><span class="mu">${new Date().toLocaleDateString()} · <button data-rep="${a.s}" style="padding:2px 8px;font-size:12px">Download</button></span></div>${advBody(a,x,false)}</div>`
}
const advCell=a=>{
  const x=AN[a.s];
  if(!x)return'';
  const d=advCompute(a,x),c=d.dL>0&&d.dM>=0?'#1d4a46':d.dL<0||d.dM<0?'#5a2a35':'#2b3448';
  return`<span class="pill" style="background:${c};min-width:0">${d.inv.act}</span>`
};
function repDownload(a){
  const x=a&&AN[a.s];
  if(!x)return;
  const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(a.n)+' analyst report</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:760px;margin:18px auto;padding:0 14px;color:#111}h1{font-family:Georgia,serif}.k{border:1px solid #ddd;border-radius:8px;padding:10px;margin:10px 0}.g{display:block}.mu{color:#666;font-size:13px}.big{font-family:Georgia,serif}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #eee;padding:4px;text-align:left;font-size:13px}.n{font-variant-numeric:tabular-nums}.up{color:#0a7d6e}.dn{color:#c0392b}</style><h1>'+esc(a.n)+' ('+a.s+') crypto analyst report</h1><div class="mu">'+new Date().toLocaleString()+' · price '+f(x.p)+' USDT</div>'+anBody(a,x,true),b=new Blob([html],{type:'text/html'}),u=URL.createObjectURL(b),l=document.createElement('a');
  l.href=u;
  l.download=a.s+'-analyst-report-'+new Date().toISOString().slice(0,10)+'.html';
  document.body.appendChild(l);
  l.click();
  setTimeout(()=>{
    URL.revokeObjectURL(u);
    l.remove()
  },800)
}
function volRead(m){
  if(!m)return[];
  const L=[],tx=(v)=>usd(v);
  L.push(`Spot volume yesterday was ${tx(m.spot.y)}, ${m.rv.toFixed(2)} times its 30-day daily average${m.rv>1.3?' (busier than usual)':m.rv<.7?' (quieter than usual)':''}.`);
  L.push(`${(m.buyS.y*100).toFixed(0)}% of spot volume was aggressive buying (over 50% means buyers were in control; the 30-day figure is ${(m.buyS.a30*100).toFixed(0)}%).`);
  if(m.ratio)L.push(`Futures volume was ${m.ratio.y.toFixed(1)} times spot volume (30-day typical: ${m.ratio.a30.toFixed(1)}).${m.ratio.y>m.ratio.a30*1.4?' That is unusually leveraged trading, so moves are less reliable.':''}`);
  L.push(`Net buying on spot (CVD) was ${m.cvd.s7>=0?'+':''}${tx(m.cvd.s7)} over 7 days and ${m.cvd.s30>=0?'+':''}${tx(m.cvd.s30)} over 30 days.`);
  return L
}
function volCard(a){
  const V=VOLM[a.s],m=V&&V.m;
  const row=(n,o,fmt,vs)=>o?`<tr><td>${n}</td><td class="n">${fmt(o.y)}</td><td class="n">${fmt(o.a7)}</td><td class="n">${fmt(o.a30)}</td><td class="n">${vs?(o.y/(o.a30||1)).toFixed(2)+'x':''}</td></tr>`:`<tr><td>${n}</td><td colspan="4" class="mu">not available here</td></tr>`;
  const p1=v=>(v*100).toFixed(1)+'%',r1=v=>v.toFixed(2)+'x';
  return`<div class="card sc"><h2>Volume and spot CVD</h2>${m?`<div>${volRead(m).map(t=>`<div style="margin-bottom:3px">${t}</div>`).join('')}</div><table style="margin-top:8px"><tr><th>Metric (closed days)</th><th>Yesterday</th><th>7-day avg</th><th>30-day avg</th><th>vs 30-day</th></tr>
${row('Spot volume (USD)',m.spot,usd,1)}${row('Futures volume (USD)',m.perp,usd,1)}${row('Total, spot + futures',m.tot,usd,1)}${row('Futures ÷ spot',m.ratio,r1,0)}${row('Spot buyer share',m.buyS,p1,0)}${row('Futures buyer share',m.buyP,p1,0)}
<tr><td>Spot net buying, CVD (USD per day)</td><td class="n">${usd(m.cvd.y)}</td><td class="n">${usd(m.cvd.a7)}</td><td class="n">${usd(m.cvd.a30)}</td><td></td></tr></table>`:'<div class="mu">Volume metrics load with the next refresh.</div>'}
<div class="tabs wrap" style="margin:10px 0 8px">${chips([['vcv','Spot volume','#6c9cff'],['vcr','Futures ÷ spot','#ffa94d'],['vcc','Spot CVD','#3fb6a8']])}</div><canvas id="vc" style="height:420px;touch-action:pan-y"></canvas><div id="vcs" class="mu" style="margin:6px 0"></div>
${AN[a.s]&&AN[a.s].noTk?'<div class="mu" style="margin:4px 0"><b>Note:</b> prices currently come from '+(MK_NAME[AN[a.s].src.spot]||AN[a.s].src.spot)+', which does not publish the taker buy/sell split. Buyer shares show 50% and CVD stays flat until Binance answers again.</div>':''}<div class="mu">Aggregate here means Binance spot plus Binance USDT futures. Volumes are in USD (quote currency). CVD = aggressive buying minus aggressive selling. The chart follows the interval, zoom and pan above.</div></div>`
}
function lqCard(a){
  const q=LTQ[a.s];
  if(!q)return`<div class="card mu">200-week MA and quantile regression: loading weekly history…</div>`;
  const vd=lqVerdict(q),pr=v=>f(v);
  const short=!q.has200?`<div class="mu" style="margin-bottom:6px">Only ${q.n} weeks of history, fewer than 200, so the average shown is the average since listing. Treat the valuation as less reliable.</div>`:'';
  return`<div class="card sc"><h2>200-week MA and quantile regression</h2>${short}<div>${q.ma!=null?`The price is <b>${q.ratio>=1?((q.ratio-1)*100).toFixed(0)+'% above':((1-q.ratio)*100).toFixed(0)+'% below'}</b> its ${q.has200?'200-week':'since-listing'} average (${pr(q.ma)}), a multiple of ${q.ratio.toFixed(2)}x. Historically that multiple has been lower ${q.pct!=null?(q.pct*100).toFixed(0):'?'}% of the time.`:''}</div>
<div style="margin-top:4px">Along its long-term growth channel (5% to 95% quantile lines), the price sits at about the <b>${(q.qpos*100).toFixed(0)}th</b> level${vd?`, so the long-term valuation looks <b>${vd}</b>`:''}.</div>
<table style="margin-top:8px"><tr><th>Quantile line</th><th>5%</th><th>25%</th><th>50%</th><th>75%</th><th>95%</th><th>200W MA</th></tr><tr><td>Price today</td>${q.vals.map(v=>`<td class="n">${pr(v)}</td>`).join('')}<td class="n">${q.ma!=null?pr(q.ma):'n/a'}</td></tr></table>
<div class="tabs wrap" style="margin:10px 0 8px">${chips([['lqb','Quantile bands','#7cd6ff'],['lqm','200W MA','#f2c94c'],['lqp','Projection','#8e9bb3']].concat(a.s==='BTC'?[['lqh','Halving cycle','#3fb6a8']]:[]))}</div><canvas id="lq" style="height:380px"></canvas>
<div class="mu">Quantile regression fits lines through the weekly closing prices so that about 5%, 25%, 50%, 75% and 95% of weeks fall below each line (log price against log time). Dashed lines extend 26 weeks ahead as a rough guide, not a forecast. The chart uses a logarithmic price scale.</div></div>`
}
async function drawVC(x){
  const a=x.a;
  let K,PK=null;
  try{
    K=await chartData(a,CIV)
  }catch(e){
    return
  }
  try{
    PK=await perpKl(a,CIV,500)
  }catch(e){
  }
  const c=$('vc');
  if(!c||SEL!==a.s)return;
  const F=K.map(k=>({...k}));
  F[F.length-1].c=x.p;
  const N=cl_(Math.round(VW.n),15,F.length),eo=cl_(Math.round(VW.off),-Math.round(N*.75),F.length-N),fut=Math.max(0,-eo),end=F.length-Math.max(0,eo),s0=end-(N-fut),V=F.slice(s0,end),panes=[lay('vcv')&&'vol',lay('vcr')&&'ratio',lay('vcc')&&'cvd'].filter(Boolean);
  c.style.height=Math.max(120,Math.round((115*panes.length+26)*[.85,1,1.25,1.7][lay('h')]))+'px';
  const dpr=devicePixelRatio||1,Wd=c.clientWidth,Ht=c.clientHeight;
  c.width=Wd*dpr;
  c.height=Ht*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  g.font='10.5px system-ui';
  g.lineWidth=1;
  if(!panes.length)return;
  const L=6,Rr=70,B=16,cw=(Wd-L-Rr)/N,X=i=>L+i*cw+cw/2,hg=Ht-B,ph=hg/panes.length,pb={};
  panes.forEach((p,i)=>pb[p]=[i*ph,(i+1)*ph]);
  const pane=(k,t)=>{
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(L,pb[k][1]);
    g.lineTo(Wd-Rr,pb[k][1]);
    g.stroke();
    g.fillStyle='#8e9bb3';
    g.fillText(t,L+4,pb[k][0]+11)
  },msg=(k,t)=>{
    g.fillStyle='#5b6882';
    g.textAlign='center';
    g.fillText(t,(L+Wd-Rr)/2,(pb[k][0]+pb[k][1])/2+4);
    g.textAlign='left'
  };
  const S=F.map(qv_),Tq=F.map(tq_),dl=F.map((k,i)=>2*Tq[i]-S[i]),avg20=S.map((_,i)=>i>=19?mean(S.slice(i-19,i+1)):null),cs=[];
  let cc=0;
  dl.forEach(d=>{
    cc+=d;
    cs.push(cc)
  });
  if(pb.vol){
    const y0=pb.vol[0]+14,y1=pb.vol[1]-3;
    pane('vol','Spot volume (USD): green = buyers aggressive, red = sellers; line = 20-bar average');
    const mx=Math.max(1,...V.map((k,i)=>S[s0+i]));
    V.forEach((k,i)=>{
      const v=S[s0+i],hh=v/mx*(y1-y0);
      g.fillStyle=Tq[s0+i]/(S[s0+i]||1)>=.5?'rgba(63,182,168,.8)':'rgba(229,103,122,.8)';
      g.fillRect(X(i)-cw*.35,y1-hh,Math.max(1,cw*.7),Math.max(1,hh))
    });
    g.strokeStyle='#e8b04a';
    g.lineWidth=1.5;
    g.beginPath();
    let st=0;
    V.forEach((k,i)=>{
      const v=avg20[s0+i];
      if(v==null){
        st=0;
        return
      }
      const yy=y1-v/mx*(y1-y0);
      st?g.lineTo(X(i),yy):g.moveTo(X(i),yy);
      st=1
    });
    g.stroke();
    g.lineWidth=1;
    g.fillStyle='#8e9bb3';
    g.fillText(usd(mx),Wd-Rr+4,y0+8)
  }
  if(pb.ratio){
    const y0=pb.ratio[0]+14,y1=pb.ratio[1]-3;
    pane('ratio','Futures volume ÷ spot volume (dashed = 30-bar average)');
    if(!PK)msg('ratio','Futures volume unavailable (Binance futures not reachable here)');
    else{
      const pm=new Map(PK.map(k=>[k.t,qv_(k)])),rt=F.map((k,i)=>pm.has(k.t)&&S[i]?pm.get(k.t)/S[i]:null),vis=V.map((k,i)=>rt[s0+i]),ok=vis.filter(v=>v!=null);
      if(ok.length<3)msg('ratio','Not enough overlapping futures history');
      else{
        const lo=Math.min(...ok),hi=Math.max(...ok),rg=(hi-lo)||1,Yy=v=>y1-(v-lo)/rg*(y1-y0);
        g.strokeStyle='#ffa94d';
        g.lineWidth=1.5;
        g.beginPath();
        let st=0;
        vis.forEach((v,i)=>{
          if(v==null){
            st=0;
            return
          }
          st?g.lineTo(X(i),Yy(v)):g.moveTo(X(i),Yy(v));
          st=1
        });
        g.stroke();
        g.lineWidth=1;
        const av=mean(ok);
        g.setLineDash([3,3]);
        g.strokeStyle='#8e9bb3';
        g.beginPath();
        g.moveTo(L,Yy(av));
        g.lineTo(Wd-Rr,Yy(av));
        g.stroke();
        g.setLineDash([]);
        g.fillStyle='#ffa94d';
        g.fillText(ok[ok.length-1].toFixed(1)+'x',Wd-Rr+4,y0+8);
        g.fillStyle='#8e9bb3';
        g.fillText('avg '+av.toFixed(1)+'x',Wd-Rr+4,y0+20)
      }
    }
  }
  let dvg='';
  if(pb.cvd){
    const y0=pb.cvd[0]+14,y1=pb.cvd[1]-3,zy=(y0+y1)/2;
    pane('cvd','Spot CVD (USD, from the left edge); gray = price (rescaled)');
    const base=s0>0?cs[s0-1]:0,cv=V.map((k,i)=>cs[s0+i]-base),m1=Math.max(1,...cv.map(Math.abs)),pl=Math.min(...V.map(k=>k.c)),ph_=Math.max(...V.map(k=>k.c)),pr=(ph_-pl)||1;
    g.strokeStyle='#25314a';
    g.beginPath();
    g.moveTo(L,zy);
    g.lineTo(Wd-Rr,zy);
    g.stroke();
    g.strokeStyle='#8e9bb3';
    g.beginPath();
    V.forEach((k,i)=>{
      const yy=y1-(k.c-pl)/pr*(y1-y0);
      i?g.lineTo(X(i),yy):g.moveTo(X(i),yy)
    });
    g.stroke();
    g.strokeStyle='#3fb6a8';
    g.lineWidth=1.8;
    g.beginPath();
    cv.forEach((v,i)=>{
      const yy=zy-v/m1*(y1-y0)/2;
      i?g.lineTo(X(i),yy):g.moveTo(X(i),yy)
    });
    g.stroke();
    g.lineWidth=1;
    g.fillStyle='#3fb6a8';
    g.fillText(usd(cv[cv.length-1]),Wd-Rr+4,y0+8);
    const pch=V[V.length-1].c/V[0].c-1,wv=sum(V.map((k,i)=>S[s0+i]))||1;
    dvg=Math.abs(pch)>x.atrp*.5&&Math.abs(cv[cv.length-1])/wv>.02&&Math.sign(pch)!==Math.sign(cv[cv.length-1])?(pch>0?'Price is rising but spot CVD is falling: buyers are not confirming the move.':'Price is falling but spot CVD is rising: buyers are quietly absorbing the selling.'):'Price and spot CVD agree on direction.'
  }
  const intra=['5m','15m','1h','4h'].includes(CIV);
  g.fillStyle='#8e9bb3';
  [0,.33,.66,.98].forEach(q=>{
    const k=V[Math.floor((V.length-1)*q)];
    g.fillText(new Date(k.t).toLocaleString([],intra?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}:{year:'2-digit',month:'short',day:'numeric'}),L+q*(Wd-Rr-L)-(q>.9?90:0),Ht-3)
  });
  const xi=XH==null?-1:V.findIndex(k=>k.t<=XH&&XH<k.t+IVMS[CIV]);
  if(xi>=0){
    g.strokeStyle='rgba(233,237,245,.55)';
    g.setLineDash([3,3]);
    g.beginPath();
    g.moveTo(X(xi),0);
    g.lineTo(X(xi),hg);
    g.stroke();
    g.setLineDash([])
  }
  const vs=$('vcs');
  if(vs)vs.textContent=(dvg?dvg+' ':'')+(xi>=0?`Selected: spot volume ${usd(S[s0+xi])}, net buying ${usd(dl[s0+xi])}.`:'')
}
function drawLQ(x){
  const c=$('lq'),q=LTQ[x.a.s];
  if(!c||!q)return;
  const dpr=devicePixelRatio||1,Wd=c.clientWidth,Ht=c.clientHeight;
  c.width=Wd*dpr;
  c.height=Ht*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  g.font='10.5px system-ui';
  g.lineWidth=1;
  const n=q.n,proj=lay('lqp')?26:0,tot=n+proj,L=6,Rr=70,T=8,B=16,cw=(Wd-L-Rr)/tot,X=i=>L+(i+.5)*cw,cols=['#3fb6a8','#7cd6ff','#e9edf5','#ffaa78','#e5677a'];
  let lo=Math.log(Math.min(...q.closes)),hi=Math.log(Math.max(...q.closes));
  if(lay('lqb'))q.qr.forEach(k=>{
    [0,n-1,tot-1].forEach(i=>{
      const y=k.a+k.b*q.X(i);
      lo=Math.min(lo,y);
      hi=Math.max(hi,y)
    })
  });
  const pd=(hi-lo)*.06||.1;
  lo-=pd;
  hi+=pd;
  const Y=lv=>T+(hi-lv)/(hi-lo)*(Ht-T-B);
  g.strokeStyle='#25314a';
  g.fillStyle='#8e9bb3';
  for(let i=0;i<=5;i++){
    const lv=lo+(hi-lo)*i/5;
    g.beginPath();
    g.moveTo(L,Y(lv));
    g.lineTo(Wd-Rr,Y(lv));
    g.stroke();
    g.fillText(f(Math.exp(lv)),Wd-Rr+4,Y(lv)+4)
  }
  if(lay('lqb')){
    const curve=k=>{
      const pts=[];
      for(let i=0;i<tot;i+=Math.max(1,Math.floor(tot/80)))pts.push([i,k.a+k.b*q.X(i)]);
      pts.push([tot-1,k.a+k.b*q.X(tot-1)]);
      return pts
    },fill=(k1,k2,col)=>{
      const p1=curve(k1),p2=curve(k2).reverse();
      g.fillStyle=col;
      g.beginPath();
      p1.forEach(([i,v],j)=>{
        j?g.lineTo(X(i),Y(v)):g.moveTo(X(i),Y(v))
      });
      p2.forEach(([i,v])=>g.lineTo(X(i),Y(v)));
      g.closePath();
      g.fill()
    };
    fill(q.qr[0],q.qr[4],'rgba(124,214,255,.05)');
    fill(q.qr[1],q.qr[3],'rgba(124,214,255,.07)');
    q.qr.forEach((k,j)=>{
      g.strokeStyle=cols[j];
      g.globalAlpha=.85;
      g.lineWidth=j===2?1.6:1.1;
      g.beginPath();
      curve(k).forEach(([i,v],m)=>{
        m?g.lineTo(X(i),Y(v)):g.moveTo(X(i),Y(v))
      });
      g.stroke()
    });
    g.globalAlpha=1;
    g.lineWidth=1
  }
  if(lay('lqm')){
    g.strokeStyle='#f2c94c';
    g.lineWidth=1.8;
    g.beginPath();
    let st=0;
    q.maArr.forEach((v,i)=>{
      if(v==null){
        st=0;
        return
      }
      st?g.lineTo(X(i),Y(Math.log(v))):g.moveTo(X(i),Y(Math.log(v)));
      st=1
    });
    g.stroke();
    g.lineWidth=1
  }
  g.strokeStyle='#e9edf5';
  g.lineWidth=1.4;
  g.beginPath();
  q.closes.forEach((v,i)=>{
    i?g.lineTo(X(i),Y(Math.log(v))):g.moveTo(X(i),Y(Math.log(v)))
  });
  g.stroke();
  g.lineWidth=1;
  const cx=X(n-1),cy=Y(Math.log(q.closes[n-1]));
  g.fillStyle='#e9edf5';
  g.beginPath();
  g.arc(cx,cy,3.5,0,6.283);
  g.fill();
  g.fillRect(Wd-Rr,cy-8,Rr,16);
  g.fillStyle='#0e1420';
  g.fillText(f(q.closes[n-1]),Wd-Rr+4,cy+4);
  if(proj){
    g.fillStyle='rgba(255,255,255,.03)';
    g.fillRect(X(n-1),T,Wd-Rr-X(n-1),Ht-T-B);
    g.fillStyle='#5b6882';
    g.fillText('projection →',X(n-1)+4,Ht-B-4)
  }
  const lb=[];
  if(lay('lqb'))q.qr.forEach((k,j)=>lb.push({y:Y(k.a+k.b*q.X(tot-1)),txt:Math.round(k.t*100)+'% '+f(Math.exp(k.a+k.b*q.X(n-1))),col:cols[j],pri:5}));
  if(lay('lqm')&&q.ma!=null)lb.push({y:Y(Math.log(q.ma)),txt:'200W MA '+f(q.ma),col:'#f2c94c',pri:8});
  drawLabels(g,lb,Wd-Rr-3,true,T+4,Ht-B-4);
  g.fillStyle='#8e9bb3';
  [0,.33,.66,1].forEach(r=>{
    const i=Math.min(n-1,Math.floor((n-1)*r));
    g.fillText(new Date(q.t[i]).toLocaleDateString([],{year:'2-digit',month:'short'}),L+r*(Wd-Rr-L)*(n/tot)-(r===1?40:0),Ht-3)
  })
  if(lay('lqh')&&x.a.s==='BTC')hvLQ(g,q,X,Y,L,Wd-Rr,T,Ht-B,tot)
}
// ----- Bitcoin halving cycle (v6.3): card, cycle chart, overlays for the main and long-term charts, report lines
const hvPill=(ph,small)=>`<span class="pill" style="background:${HVPH[ph].col};color:#0e1420;font-weight:600;${small?'font-size:11px;padding:1px 6px;min-width:0':''}">${HVPH[ph].lab}</span>`;
const hvMon=t=>new Date(t).toLocaleDateString('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}).toUpperCase();
const hvPc=v=>v==null?'n/a':(v>=0?'+':'')+(v*100).toFixed(0)+'%';
function hvSvg(X){
  const W=760,Hh=64,t0=X.H0,t1=X.H1,xs=t=>8+(t-t0)/(t1-t0)*(W-16),segs=[];
  let prev=null,st=t0;
  for(let t=t0;t<=t1;t+=3*HVDAY){
    const ph=hvPhaseAt(t,X.H0,X.H1,X.w);
    if(ph!==prev){
      if(prev)segs.push([st,t,prev]);
      prev=ph;
      st=t
    }
  }
  segs.push([st,t1,prev]);
  const now=xs(Math.min(t1,Math.max(t0,X.t)));
  return`<svg viewBox="0 0 ${W} ${Hh}" style="width:100%;height:auto;display:block;margin:8px 0" role="img" aria-label="Halving cycle timeline">${segs.map(([a,b,ph])=>`<rect x="${xs(a).toFixed(1)}" y="18" width="${Math.max(1,xs(b)-xs(a)).toFixed(1)}" height="16" fill="${HVPH[ph].col}" opacity="${ph===X.ph?1:.55}"><title>${HVPH[ph].lab}: ${hvFmt(a)} – ${hvFmt(b)}</title></rect>`).join('')}
<line x1="${now}" y1="10" x2="${now}" y2="40" stroke="#ffffff" stroke-width="2"/><text x="${Math.min(W-60,Math.max(4,now-22))}" y="9" fill="#e9edf5" font-size="10">today</text>
<text x="8" y="52" fill="#8e9bb3" font-size="10">Halving ${hvFmt(t0)}</text><text x="${W-8}" y="52" fill="#8e9bb3" font-size="10" text-anchor="end">Next halving ~${hvFmt(t1)}</text>
${X.w.sell?`<text x="${xs((X.w.sell[0]+X.w.sell[1])/2)}" y="62" fill="#e5677a" font-size="10" text-anchor="middle">sell window</text>`:''}${X.w.buy?`<text x="${xs((X.w.buy[0]+X.w.buy[1])/2)}" y="62" fill="#3fb6a8" font-size="10" text-anchor="middle">buy window</text>`:''}</svg>`
}
function hcCard(where){
  const X=HC;
  if(!X||!X.ok)return`<div class="card mu">Bitcoin halving cycle: loading weekly history…</div>`;
  const S=X.stats,rng=a=>a.length?Math.min(...a)+'–'+Math.max(...a):'n/a',bt=X.bt||[];
  const conf=X.ph==='sell'||X.ph==='sellA'||X.ph==='bull'?X.sellC:X.buyC,confT=conf.length?conf.join(' · '):'none yet';
  const nextW=(X.ph==='buyA'||X.ph==='bear')?`Buy window opens ${hvFmt(X.w.buy[0])}`:X.ph==='buy'?`Buy window open until ${hvFmt(X.w.buy[1])}`:(X.ph==='bull'||X.ph==='sellA')&&X.w.sell?`Sell window opens ${hvFmt(X.w.sell[0])}`:X.ph==='sell'?`Sell window open until ${hvFmt(X.w.sell[1])}`:`Next halving ${hvFmt(X.H1)}`;
  const read={buy:`Historically this is the time to buy: in the last three cycles the low came ${rng(S.pb)} days after the peak and ${rng(S.bh)} days before the next halving.`,buyA:'The historical buy window is close. Past lows came about a year after the cycle peak.',acc:'The buy window has passed. Historically, prices rose from the cycle low into the next halving, so this phase favoured accumulating or holding.',halv:'Halving period. Historically the strongest gains came in the 12-18 months after a halving.',bull:'Post-halving bull phase. Historically the time to hold, with the sell window still ahead.',sellA:'The historical sell window is close. Past cycle peaks came 526-548 days after the halving.',sell:'Historically this is the time to take profits: the last cycle peaks came 526-548 days after the halving.',bear:'Bear phase after the cycle peak. Historically bounces were sold until about a year after the peak.'}[X.ph];
  const rows=X.cycles.map((c,i)=>{
    const n=X.cycles[i+1],cur=i===3,pT=c.P!=null?hvFmt(c.P):'n/a',bT=c.B!=null&&(!cur||(X.low&&X.low.ok))?hvFmt(c.B):cur&&X.low?hvFmt(X.low.t)+' (lowest so far)':'–',dd=c.bp&&c.pp?c.bp/c.pp-1:null;
    return`<tr><td>${new Date(c.H).getUTCFullYear()}</td><td>${hvFmt(c.H)}</td><td>${pT}${cur&&!X.peak.ok?' (not confirmed)':''}</td><td class="n">${c.P!=null?hvDays(c.H,c.P):'–'}</td><td class="n">${hvUsd(c.pp)}</td><td>${bT}</td><td class="n">${c.B!=null&&c.P!=null?hvDays(c.P,c.B):'–'}</td><td class="n ${dd!=null?'dn':''}">${dd!=null?hvPc(dd):'–'}</td><td class="n">${c.B!=null&&n?hvDays(c.B,n.H):cur?'~'+hvDays(c.B||X.t,X.H1)+' to go':'–'}</td><td class="n">${c.bp&&n&&n.hp?hvPc(n.hp/c.bp-1):'–'}</td></tr>`
  }).join('');
  const btRows=bt.map(r=>`<tr><td>${r.h.slice(0,4)} cycle</td><td>${r.peak.win?hvRng(r.peak.win):'no earlier cycle'}</td><td>${r.peak.d||'–'}</td><td>${r.peak.hit==null?'–':r.peak.hit?'<span class="up">inside</span>':'<span class="dn">outside</span>'}</td><td>${r.low&&r.low.win?hvRng(r.low.win):'–'}</td><td>${r.low?r.low.d:'–'}</td><td>${r.low&&r.low.hit!=null?(r.low.hit?'<span class="up">inside</span>':'<span class="dn">outside</span>'):'–'}</td><td class="n">${r.trade?hvPc(r.trade.ret):'–'}</td></tr>`).join('');
  const hits=bt.filter(r=>r.peak.hit!=null),hitL=bt.filter(r=>r.low&&r.low.hit!=null);
  const log=((ST_.hc||{}).log||[]).slice(-6).reverse().map(q=>`${new Date(q.t).toISOString().slice(0,10)} ${HVPH[q.ph]?HVPH[q.ph].lab:q.ph} (${hvUsd(q.p)})`).join(' · ');
  return`<div class="card"><h2>Bitcoin halving cycle</h2>
<div class="hd" style="margin:0;align-items:center"><div>${hvPill(X.ph)} ${X.strong?`<span class="pill" style="background:${X.strong==='buy'?'#3fb6a8':'#e5677a'};color:#0e1420;font-weight:600">${X.strong==='buy'?'BUY':'SELL'} confluence</span>`:''}</div><div class="mu">Day ${X.day.toLocaleString('en-US')} of about ${X.len.toLocaleString('en-US')} · ${nextW}</div></div>
<div style="margin-top:6px"><b>${X.act}.</b> ${read}</div>
${hvSvg(X)}
<div class="g">
<div class="k"><b>Timing windows</b>Sell ${hvRng(X.w.sell)}<br>Buy ${hvRng(X.w.buy)}<div class="mu">From earlier cycles only, ±${HVM} days. Next halving ~${hvFmt(X.H1)} (${esc(X.h1src)}).</div></div>
<div class="k"><b>Price vs past lows</b>${X.dd!=null?`${hvUsd(X.p)} is <b>${(-X.dd*100).toFixed(0)}%</b> below the cycle peak (${hvUsd(X.peak.p)}).`:'n/a'}<div class="mu">Past lows 78.6–87% below the peak: ${X.zone?hvUsd(X.zone[0])+' – '+hvUsd(X.zone[1]):'n/a'}${X.zoneE?`. Shrinking drawdowns point to about ${(-X.ddE*100).toFixed(0)}%: ${hvUsd(X.zoneE[0])} – ${hvUsd(X.zoneE[1])}`:''}.${X.rec?` Recovery target into the halving (50–61.8% of the bear range): ${hvUsd(X.rec[0])} – ${hvUsd(X.rec[1])}.`:''}</div></div>
<div class="k"><b>Confirmation</b>${esc(confT)}<div class="mu">Weekly RSI ${X.rsiW!=null?X.rsiW.toFixed(0):'n/a'} · IFISH ${X.ifish!=null?X.ifish.toFixed(2):'n/a'} · vs 200-day average ${X.dist!=null?hvPc(X.dist):'n/a'}</div></div>
</div>
<canvas id="hcv${where}" style="height:420px;margin-top:10px"></canvas>
<div class="lg"><span><i style="background:rgba(176,40,120,.6)"></i>Bear phase (peak to low)</span><span><i style="background:rgba(47,163,154,.6)"></i>Low to halving, halving to peak</span><span><i style="background:rgba(63,182,168,.9)"></i>Buy window</span><span><i style="background:rgba(229,103,122,.9)"></i>Sell window</span><span><i style="background:#7cd6ff"></i>Halving</span></div>
<details style="margin-top:8px"><summary class="mu" style="cursor:pointer">Past cycles and walk-forward check</summary><div class="sc"><table style="margin-top:6px"><tr><th>Cycle</th><th>Halving</th><th>Peak</th><th>Days after halving</th><th>Peak price</th><th>Low</th><th>Days after peak</th><th>Drawdown</th><th>Days to next halving</th><th>Low to next halving</th></tr>${rows}</table></div>
<div class="sc"><table style="margin-top:8px"><tr><th>Cycle</th><th>Predicted sell window</th><th>Actual peak</th><th>Result</th><th>Predicted buy window</th><th>Actual low</th><th>Result</th><th>Buy in window, sell in next sell window</th></tr>${btRows}</table></div>
<div class="mu" style="margin-top:6px">Each window was computed only from cycles finished at the time. Peaks inside the predicted window: ${hits.filter(r=>r.peak.hit).length} of ${hits.length}; lows: ${hitL.filter(r=>r.low.hit).length} of ${hitL.length}. Trade returns use average weekly closes inside each window (exchange data starts in 2017). Only 3-4 cycles exist, so treat this as a rough guide.</div>${log?`<div class="mu" style="margin-top:4px">Phase log: ${log}</div>`:''}</details>
<div class="mu" style="margin-top:8px">Based on your halving charts: cycle low about 520-545 days before a halving, peak about 526-548 days after it, past lows in the 78.6–87% Fibonacci zone. Momentum uses weekly candles (your charts use 5-day candles). Counted in the long-term score with a small weight. Historical timing, not a guarantee and not financial advice.</div></div>`
}
// Cycle chart: weekly candles on a log scale with the boxes, Fibonacci zones and windows from the halving charts.
function drawHC(id){
  const c=$(id),X=HC,K=HCK;
  if(!c||!X||!X.ok||!K||K.length<20||!c.clientWidth)return;
  const dpr=devicePixelRatio||1,Wd=c.clientWidth,Ht=c.clientHeight;
  c.width=Wd*dpr;
  c.height=Ht*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  g.font='10.5px system-ui';
  const PB=Ht>300?64:0,t0=K[0].t,t1=Math.max(X.H1+90*HVDAY,X.t+120*HVDAY),L=6,Rr=70,T=8,B=18+PB,xs=t=>L+(t-t0)/(t1-t0)*(Wd-Rr-L);
  let lo=Math.log(Math.min(...K.map(k=>k.l))),hi=Math.log(Math.max(...K.map(k=>k.h)));
  if(X.zone)lo=Math.min(lo,Math.log(X.zone[0]));
  hi+=.15;
  lo-=.1;
  const Y=v=>T+(hi-Math.log(v))/(hi-lo)*(Ht-T-B),inX=t=>t>=t0&&t<=t1,cx0=L,cx1=Wd-Rr;
  g.strokeStyle='#25314a';
  g.fillStyle='#8e9bb3';
  for(let i=0;i<=6;i++){
    const v=Math.exp(lo+(hi-lo)*i/6);
    g.beginPath();
    g.moveTo(L,Y(v));
    g.lineTo(cx1,Y(v));
    g.stroke();
    g.fillText(f(v),cx1+4,Y(v)+4)
  }
  for(let y=new Date(t0).getUTCFullYear()+1;Date.UTC(y,0,1)<t1;y++){
    const x=xs(Date.UTC(y,0,1));
    g.fillStyle='#5b6882';
    g.fillText(String(y),x+2,Ht-4)
  }
  if(PB&&X.fiArr&&X.fiArr.length===K.length){
    const y0=Ht-B+8,ph=PB-14,yv=v=>y0+(1-v)/2*ph;
    g.strokeStyle='#25314a';
    [1,.8,0,-.8,-1].forEach(v=>{
      g.setLineDash(Math.abs(v)===.8?[2,3]:[]);
      g.beginPath();
      g.moveTo(L,yv(v));
      g.lineTo(cx1,yv(v));
      g.stroke()
    });
    g.setLineDash([]);
    g.lineWidth=1.3;
    let st=0;
    for(let i=0;i<K.length;i++){
      const v=X.fiArr[i];
      if(v==null){
        st=0;
        continue
      }
      const x=xs(K[i].t+3*HVDAY),y=yv(v),pv=i?X.fiArr[i-1]:null;
      g.strokeStyle=pv!=null&&v<pv?'#e05fb0':'#5fd3e8';
      if(st){
        g.lineTo(x,y);
        g.stroke();
        g.beginPath();
        g.moveTo(x,y)
      }else{
        g.beginPath();
        g.moveTo(x,y)
      }
      st=1
    }
    g.lineWidth=1;
    g.fillStyle='#8e9bb3';
    g.fillText('IFISH (weekly) '+(X.ifish!=null?X.ifish.toFixed(2):''),L+4,y0+2);
    g.fillText('+1',cx1+4,yv(1)+4);
    g.fillText('-1',cx1+4,yv(-1)+4)
  }
  const box=(a,b,v0,v1,col)=>{
    const x0=Math.max(cx0,xs(a)),x1=Math.min(cx1,xs(b));
    if(x1<=x0)return null;
    g.fillStyle=col;
    g.fillRect(x0,Y(v1),x1-x0,Y(v0)-Y(v1));
    return[x0,x1]
  },tag=(x,y,txt,col)=>{
    g.font='10px system-ui';
    const w=Math.max(...txt.map(s=>g.measureText(s).width))+8;
    g.fillStyle='rgba(14,20,32,.85)';
    g.fillRect(x-w/2,y-12,w,txt.length*12+4);
    g.fillStyle=col;
    txt.forEach((s,i)=>{
      g.textAlign='center';
      g.fillText(s,x,y+i*12-1);
      g.textAlign='left'
    });
    g.font='10.5px system-ui'
  },vline=(t,col,txt,dash)=>{
    if(!inX(t))return;
    const x=xs(t);
    g.strokeStyle=col;
    g.setLineDash(dash||[]);
    g.beginPath();
    g.moveTo(x,T);
    g.lineTo(x,Ht-B);
    g.stroke();
    g.setLineDash([]);
    g.save();
    g.translate(x-3,Ht-B-4);
    g.rotate(-Math.PI/2);
    g.fillStyle=col;
    g.font='9.5px system-ui';
    g.fillText(txt,0,0);
    g.restore()
  };
  // windows of the current cycle
  if(X.w.sell)box(X.w.sell[0],X.w.sell[1],Math.exp(lo),Math.exp(hi),'rgba(229,103,122,.13)');
  if(X.w.buy)box(X.w.buy[0],X.w.buy[1],Math.exp(lo),Math.exp(hi),'rgba(63,182,168,.16)');
  const Cy=X.cycles;
  Cy.forEach((cy,i)=>{
    const n=Cy[i+1],cur=i===3,P=cy.P,pp=cy.pp,B=cur?(X.low&&X.low.ok?X.low.t:null):cy.B,bp=cur?(X.low&&X.low.ok?X.low.p:null):cy.bp;
    if(P!=null&&pp){
      const endB=B!=null?B:X.t;
      const r=box(P,endB,(bp||pp*.13)*.9,pp,'rgba(176,40,120,.16)');
      box(P,cur&&X.w.buy?Math.max(endB,X.w.buy[1]):endB,pp*.13,pp*.214,'rgba(229,103,122,.22)');
      if(r&&r[1]-r[0]>40){
        g.fillStyle='#d36fa8';
        g.font='9.5px system-ui';
        g.fillText('78.6%–87%',r[0]+3,Y(pp*.214)-3);
        g.font='10.5px system-ui'
      }
    }
    if(B!=null&&bp&&n){
      const hN=n.H,hp=n.hp||null;
      const r=box(B,hN,bp,bp+.618*(pp-bp),'rgba(47,163,154,.12)');
      box(B,hN,bp+.5*(pp-bp),bp+.618*(pp-bp),'rgba(47,163,154,.22)');
      if(r&&hp)tag((r[0]+r[1])/2,Y(bp+.618*(pp-bp))-16,[hvPc(hp/bp-1),hvDays(B,hN)+'d'],'#8fd3c8')
    }
    if(P!=null&&cy.hp&&P>cy.H){
      const r=box(cy.H,P,cy.hp,pp,'rgba(47,163,154,.08)');
      if(r)tag((r[0]+r[1])/2,Y(pp)-16,[hvPc(pp/cy.hp-1),hvDays(cy.H,P)+'d'],'#8fd3c8')
    }
    vline(cy.H,'#7cd6ff','HALVING '+hvMon(cy.H));
    if(B!=null)vline(B,'#3fb6a8','CYCLE BOTTOM '+hvMon(B));
    if(P!=null)vline(P,'#d36fa8','PEAK '+hvMon(P),[2,3])
  });
  vline(X.H1,'#7cd6ff','NEXT HALVING ~'+hvMon(X.H1),[6,4]);
  // weekly candles
  const cw=Math.max(1,(xs(K[0].t+6048e5)-xs(K[0].t))*.7);
  K.forEach((k,i)=>{
    const x=xs(k.t+3*HVDAY),c_=i===K.length-1?X.p:k.c,up=c_>=k.o;
    g.strokeStyle=g.fillStyle=up?'#3fb6a8':'#e5677a';
    g.beginPath();
    g.moveTo(x,Y(k.h));
    g.lineTo(x,Y(k.l));
    g.stroke();
    g.fillRect(x-cw/2,Math.min(Y(k.o),Y(c_)),cw,Math.max(1,Math.abs(Y(k.o)-Y(c_))))
  });
  const nx=xs(X.t);
  g.strokeStyle='rgba(233,237,245,.5)';
  g.setLineDash([3,3]);
  g.beginPath();
  g.moveTo(nx,T);
  g.lineTo(nx,Ht-B);
  g.stroke();
  g.setLineDash([]);
  const y=Y(X.p);
  g.fillStyle='#e9edf5';
  g.fillRect(cx1,y-8,Rr,16);
  g.fillStyle='#0e1420';
  g.fillText(f(X.p),cx1+4,y+4);
  g.font='bold 11px system-ui';
  const tx='Halving cycle: '+X.lab+' · day '+X.day;
  g.fillStyle='rgba(14,20,32,.85)';
  g.fillRect(L,T+2,g.measureText(tx).width+12,16);
  g.fillStyle=X.col;
  g.fillText(tx,L+6,T+14);
  g.font='10.5px system-ui'
}
// Main chart: shading for windows and cycle phases, halving lines, cycle levels, and a status badge on every interval.
function hvShade(g,V,X,Y,x0,x1,T,Bt,lo,hi,iv){
  const H=HC,ms=IVMS[iv],t0=V[0].t,xt=t=>X((t-t0)/ms),inR=(a,b)=>b>=t0&&a<=t0+(V.length+400)*ms;
  if(!H||!H.ok)return;
  const band=(a,b,col,txt)=>{
    if(!inR(a,b))return;
    const xa=Math.max(x0,xt(a)),xb=Math.min(x1,xt(b));
    if(xb<=xa)return;
    g.fillStyle=col;
    g.fillRect(xa,T,xb-xa,Bt-T);
    if(txt&&xb-xa>50){
      g.fillStyle='rgba(233,237,245,.75)';
      g.font='bold 10px system-ui';
      g.fillText(txt,xa+4,Bt-6);
      g.font='10.5px system-ui'
    }
  },vl=(t,col,txt,dash)=>{
    const x=xt(t);
    if(x<x0||x>x1)return;
    g.strokeStyle=col;
    g.setLineDash(dash||[]);
    g.beginPath();
    g.moveTo(x,T);
    g.lineTo(x,Bt);
    g.stroke();
    g.setLineDash([]);
    g.save();
    g.translate(x-3,Bt-4);
    g.rotate(-Math.PI/2);
    g.fillStyle=col;
    g.font='9.5px system-ui';
    g.fillText(txt,0,0);
    g.restore()
  },rect=(a,b,v0,v1,col)=>{
    if(!inR(a,b))return;
    const xa=Math.max(x0,xt(a)),xb=Math.min(x1,xt(b)),ya=Y(Math.min(hi,Math.max(lo,v1))),yb=Y(Math.min(hi,Math.max(lo,v0)));
    if(xb>xa&&yb>ya){
      g.fillStyle=col;
      g.fillRect(xa,ya,xb-xa,yb-ya)
    }
  };
  if(H.w.sell)band(H.w.sell[0],H.w.sell[1],'rgba(229,103,122,.10)','SELL WINDOW');
  if(H.w.buy)band(H.w.buy[0],H.w.buy[1],'rgba(63,182,168,.13)','BUY WINDOW');
  H.cycles.forEach((cy,i)=>{
    const n=H.cycles[i+1],cur=i===3,B=cur?(H.low&&H.low.ok?H.low.t:null):cy.B,bp=cur?(H.low&&H.low.ok?H.low.p:null):cy.bp;
    if(cy.P!=null&&cy.pp)rect(cy.P,B!=null?B:H.t,(bp||cy.pp*.13)*.9,cy.pp,'rgba(176,40,120,.08)');
    if(B!=null&&bp&&n)rect(B,n.H,bp,bp+.618*(cy.pp-bp),'rgba(47,163,154,.07)');
    if(cy.P!=null&&cy.hp)rect(cy.H,cy.P,cy.hp,cy.pp,'rgba(47,163,154,.05)');
    vl(cy.H,'#7cd6ff','HALVING '+hvMon(cy.H));
    if(B!=null&&(!cur||(H.low&&H.low.ok)))vl(B,'#3fb6a8','CYCLE BOTTOM '+hvMon(B));
    if(cy.P!=null)vl(cy.P,'#d36fa8','CYCLE PEAK '+hvMon(cy.P),[2,3])
  });
  vl(H.H1,'#7cd6ff','NEXT HALVING ~'+hvMon(H.H1),[6,4])
}
function hvLevels(line,intra,lo,hi){
  const H=HC;
  if(!H||!H.ok)return;
  const L=(v,t,col,p)=>{
    if(v==null)return;
    if(intra&&(v<lo||v>hi))return;
    line(v,t+' '+f(v),col,p,{w:1,a:.7,dash:[4,4]})
  };
  if(H.zone){
    L(H.zone[1],'Cycle low zone 78.6%','#d36fa8',4);
    L(H.zone[0],'Cycle low zone 87%','#d36fa8',3)
  }
  if(H.zoneE)L((H.zoneE[0]+H.zoneE[1])/2,'Trend-adjusted cycle low','#ff9ff3',3);
  if(H.rec){
    L(H.rec[0],'Halving target 50%','#3fb6a8',3);
    L(H.rec[1],'Halving target 61.8%','#3fb6a8',3)
  }
}
function hvBadge(g,x,y){
  const H=HC;
  if(!H||!H.ok)return;
  const end=H.ph==='buy'&&H.w.buy?' until '+hvFmt(H.w.buy[1]):H.ph==='sell'&&H.w.sell?' until '+hvFmt(H.w.sell[1]):(H.ph==='buyA'||H.ph==='bear')&&H.w.buy?' · buy window from '+hvFmt(H.w.buy[0]):'';
  const tx=`Halving cycle: ${H.lab}${end} · day ${H.day}`;
  g.font='bold 11px system-ui';
  g.fillStyle='rgba(14,20,32,.85)';
  g.fillRect(x,y,g.measureText(tx).width+12,16);
  g.fillStyle=H.col;
  g.fillText(tx,x+6,y+12);
  g.font='10.5px system-ui'
}
// Long-term (200-week) chart: halving lines and the current windows.
function hvLQ(g,q,X,Y,x0,x1,T,Bt,tot){
  const H=HC;
  if(!H||!H.ok||!q.t||q.t.length<2)return;
  const t0=q.t[0],wk=6048e5,xt=t=>X((t-t0)/wk),band=(a,b,col)=>{
    const xa=Math.max(x0,xt(a)),xb=Math.min(x1,xt(b));
    if(xb>xa){
      g.fillStyle=col;
      g.fillRect(xa,T,xb-xa,Bt-T)
    }
  };
  if(H.w.sell)band(H.w.sell[0],H.w.sell[1],'rgba(229,103,122,.10)');
  if(H.w.buy)band(H.w.buy[0],H.w.buy[1],'rgba(63,182,168,.14)');
  H.cycles.forEach((cy,i)=>{
    const cur=i===3,B=cur?(H.low&&H.low.ok?H.low.t:null):cy.B;
    if(cy.P!=null)band(cy.P,B!=null?B:Math.min(H.t,cy.P+400*HVDAY),'rgba(176,40,120,.07)');
    [[cy.H,'#7cd6ff','Halving'],[B,'#3fb6a8','Cycle low'],[cy.P,'#d36fa8','Peak']].forEach(([t,col,tx])=>{
      if(t==null)return;
      const x=xt(t);
      if(x<x0||x>x1)return;
      g.strokeStyle=col;
      g.setLineDash(tx==='Halving'?[]:[2,3]);
      g.beginPath();
      g.moveTo(x,T);
      g.lineTo(x,Bt);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle=col;
      g.font='9.5px system-ui';
      g.fillText(tx+' '+new Date(t).getUTCFullYear(),x+3,T+10+(tx==='Peak'?12:tx==='Cycle low'?24:0));
      g.font='10.5px system-ui'
    })
  });
  const xn=xt(H.H1);
  g.fillStyle='#7cd6ff';
  g.font='9.5px system-ui';
  if(xn>x1)g.fillText('next halving ~'+hvMon(H.H1)+' →',x1-140,T+10);
  else{
    g.strokeStyle='#7cd6ff';
    g.setLineDash([6,4]);
    g.beginPath();
    g.moveTo(xn,T);
    g.lineTo(xn,Bt);
    g.stroke();
    g.setLineDash([])
  }
  g.font='10.5px system-ui'
}
// Analyst report: one line in the long- and medium-term boxes, plus a short section.
function anHcLine(a,hz){
  if(a.s!=='BTC'||!HC.ok||hz==='ST')return'';
  const X=HC,sg=HVPH[X.ph].s;
  return`<div style="margin-top:6px"><b>Halving cycle:</b> <span class="${sg>0?'up':sg<0?'dn':''}">${X.lab}</span> (day ${X.day}). ${X.act}.${X.strong?` Price and momentum confirm the ${X.strong} window.`:''}</div>`
}
function anHc(a,plain){
  if(a.s!=='BTC'||!HC.ok)return'';
  const X=HC,conf=(X.ph==='sell'||X.ph==='sellA')?X.sellC:X.buyC;
  return`<div class="k" style="margin-top:10px;border-left:3px solid ${X.col}"><b>Bitcoin halving cycle</b><div style="margin:4px 0">${plain?'<b>'+X.lab+'</b>':hvPill(X.ph)} <span class="mu">day ${X.day} of about ${X.len} · next halving ~${hvFmt(X.H1)}</span></div><div><b>What history suggests:</b> ${X.act}. Sell window ${hvRng(X.w.sell)}; buy window ${hvRng(X.w.buy)}.</div><div style="margin-top:4px">${X.dd!=null?`The price is ${(-X.dd*100).toFixed(0)}% below this cycle's peak of ${hvUsd(X.peak.p)}. `:''}Past cycle lows were 77-87% below the peak (${X.zone?hvUsd(X.zone[0])+' – '+hvUsd(X.zone[1]):'n/a'})${X.zoneE?`; with shrinking drawdowns about ${hvUsd(X.zoneE[0])} – ${hvUsd(X.zoneE[1])}`:''}.</div><div style="margin-top:4px"><b>Confirmation:</b> ${conf.length?conf.join(', '):'none yet'}.</div><div class="mu" style="margin-top:4px">Historical timing from ${X.cycles.length} halvings; small sample, not a guarantee.</div></div>`
}
let PFH=null;
function pfRead(P){
  const sA=pfStats(P.curve,'A',P.init),sG=pfStats(P.curve,'G',P.init),sH=pfStats(P.curve,'H',P.init);
  if(!sA||P.curve.length<3)return'The portfolio has just started. Results become meaningful after a few weeks.';
  const p=v=>(v>=0?'+':'')+(v*100).toFixed(1)+'%';
  const beat=sA.ret>sH.ret?'It is ahead of':'It is behind';
  return`Over ${Math.round(sA.days)} day${Math.round(sA.days)===1?'':'s'}, the portfolio that follows our advice returned ${p(sA.ret)} (now ${usdf(sA.final)}), compared with ${p(sH.ret)} for simply buying all coins equally and holding. ${beat} buy-and-hold by ${(Math.abs(sA.ret-sH.ret)*100).toFixed(1)} percentage points. Its worst drop was ${(sA.dd*100).toFixed(0)}% versus ${(sH.dd*100).toFixed(0)}% for buy-and-hold${sG?`; following only the G indicator returned ${p(sG.ret)}`:''}. ${Math.round(sA.days)<60?'This is a short period, so treat it as a first impression, not proof.':'One market phase can flatter or punish any strategy, so keep watching over more months.'}`
}
function pfData(){
  return CFG.pfm==='hist'?PFH:ST_.pf
}
function pfCard(){
  const m=CFG.pfm==='hist',P=pfData(),init=CFG.pfInit||10000,btn=(k,t,on)=>`<button data-pf="${k}" class="${on?'on':''}" style="padding:3px 9px;font-size:12px">${t}</button>`;
  let body='';
  if(m&&!P)body='<div class="mu">Press “Run historical replay” to simulate the last 12 months with the G indicator and trend rules. It takes a few seconds.</div>';
  else if(!P)body='<div class="mu">The portfolio is created at the next data refresh.</div>';
  else{
    const rows=[['A','Advice portfolio'],['G','G indicator only'],['H','Equal-weight buy and hold'],['B','Bitcoin only']].map(([k,n])=>{
      const s=pfStats(P.curve,k,P.init);
      return s?`<tr><td>${n}</td><td class="n ${cs(s.ret)}">${pc(s.ret*100)}</td><td class="n">${usdf(s.final)}</td><td class="n">${(s.dd*100).toFixed(0)}%</td><td class="n">${s.sh==null?'n/a':s.sh.toFixed(2)}</td><td class="n">${k==='A'||k==='G'||k==='H'?P.S[k].trades.length:'-'}</td><td class="n">${k==='B'?'-':usdf(P.S[k].fees)}</td></tr>`:''
    }).join('');
    const eq=pfEquity(P.S.A,P.px||{}),hold=Object.keys(P.S.A.pos).map(s=>{
      const o=P.S.A.pos[s],px=(P.px||{})[s]||o.last,v=o.q*px,sg=(m?null:pfSig()[s]);
      return`<tr><td>${s}</td><td class="n">${(v/eq*100).toFixed(1)}%</td><td class="n">${usdf(v)}</td><td class="n ${cs(px/o.cost-1)}">${pc((px/o.cost-1)*100)}</td><td>${sg?sg.inv+' / '+sg.trd:'-'}</td></tr>`
    }).join('');
    const acc=['A','G'].map(k=>{
      const a=pfAcc(P,k);
      return`${k==='A'?'Advice':'G-only'}: ${a.d7?`${Math.round(a.d7.hit*100)}% of ${a.d7.n} trades right after 1 week`:'1-week check pending'}, ${a.d30?`${Math.round(a.d30.hit*100)}% of ${a.d30.n} after 1 month`:'1-month check pending'}`
    }).join(' · '),
    tr=P.S.A.trades.slice(-6).reverse().map(t=>`<tr><td>${new Date(t.t).toLocaleDateString()}</td><td>${t.side==='buy'?'Bought':'Sold'} ${t.s}</td><td class="n">${f(t.p)}</td><td class="n">${usdf(t.v)}</td><td>${t.why}</td></tr>`).join('');
    body=`<div style="margin-bottom:8px">${pfRead(P)}</div>${P.scale!=null&&P.scale<.99?`<div class="mu" style="margin-bottom:6px">Total exposure is scaled to ${Math.round(P.scale*100)}% because the holdings tend to move together (average correlation ${P.rho.toFixed(2)})${evNote_()?' and a major event is close':''}.</div>`:''}<div class="sc"><table><tr><th>Strategy</th><th>Return</th><th>Value now</th><th>Worst drop</th><th>Sharpe</th><th>Trades</th><th>Fees paid</th></tr>${rows}</table></div>
<div class="sc"><table style="margin-top:8px"><tr><th>Advice portfolio holds</th><th>Share</th><th>Value</th><th>Gain</th><th>Current advice</th></tr>${hold||'<tr><td colspan="5" class="mu">All cash: the advice does not favour buying right now.</td></tr>'}<tr><td>Cash</td><td class="n">${(P.S.A.cash/eq*100).toFixed(1)}%</td><td class="n">${usdf(P.S.A.cash)}</td><td></td><td></td></tr></table></div>
<canvas id="pfc" style="height:300px;margin-top:8px"></canvas><div class="lg"><span><i style="background:#e8b04a"></i>Advice portfolio</span><span><i style="background:#6c9cff"></i>G indicator only</span><span><i style="background:#8e9bb3"></i>Equal-weight buy and hold</span><span><i style="background:#e9edf5"></i>Bitcoin only</span></div>
<div class="mu" style="margin-top:6px"><b>How accurate was the advice?</b> ${acc}.</div>${tr?`<div class="sc"><table style="margin-top:6px"><tr><th>Date</th><th>Trade</th><th>Price</th><th>Size</th><th>Why</th></tr>${tr}</table></div>`:''}`
  }
  return`<div class="card sc" id="pfcard"><h2>Sample portfolio: does the advice work?</h2><div class="mu" style="margin-bottom:6px">A paper portfolio (no real money) that starts with your chosen amount and trades all tracked coins by our advice. Fees of 0.15% per trade are included. It is compared with a G-indicator-only portfolio and with buy-and-hold. ${m?'Historical replay uses only price and volume signals (G indicator, trend, risk caps) over the last 12 months. The G settings were chosen on earlier data, so this period was not used to fit them.':'The live portfolio follows the full advice from the moment it started and keeps updating, also while the page is closed if the server loop is on.'}</div>
<div class="tabs wrap" style="margin:0 0 8px">${btn('live','Live portfolio',!m)}${btn('replay','Historical replay (12 months)',m)}<input id="pfi" value="${init}" inputmode="decimal" style="max-width:110px"><button data-pf="reset" style="padding:3px 9px;font-size:12px">Start with this amount</button></div>${body}</div>`
}
function drawPF(){
  const c=$('pfc'),P=pfData();
  if(!c||!P||!P.curve||P.curve.length<2)return;
  const dpr=devicePixelRatio||1,W=c.clientWidth,H=c.clientHeight;
  c.width=W*dpr;
  c.height=H*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  g.font='10.5px system-ui';
  g.lineWidth=1;
  const keys=[['A','#e8b04a'],['G','#6c9cff'],['H','#8e9bb3'],['B','#e9edf5']],cv=P.curve,L=6,Rr=56,T=8,B=16,vals=[];
  keys.forEach(([k])=>cv.forEach(q=>{
    if(q[k]!=null)vals.push(q[k]/P.init-1)
  }));
  let lo=Math.min(0,...vals),hi=Math.max(0,...vals);
  const pd=(hi-lo)*.08||.02;
  lo-=pd;
  hi+=pd;
  const t0=cv[0].t,t1=cv[cv.length-1].t,X=t=>L+(t-t0)/((t1-t0)||1)*(W-L-Rr),Y=v=>T+(hi-v)/(hi-lo)*(H-T-B);
  g.strokeStyle='#25314a';
  g.fillStyle='#8e9bb3';
  for(let i=0;i<=4;i++){
    const v=lo+(hi-lo)*i/4;
    g.beginPath();
    g.moveTo(L,Y(v));
    g.lineTo(W-Rr,Y(v));
    g.stroke();
    g.fillText((v*100).toFixed(0)+'%',W-Rr+4,Y(v)+4)
  }
  g.strokeStyle='#5b6882';
  g.setLineDash([3,3]);
  g.beginPath();
  g.moveTo(L,Y(0));
  g.lineTo(W-Rr,Y(0));
  g.stroke();
  g.setLineDash([]);
  keys.forEach(([k,col])=>{
    g.strokeStyle=col;
    g.lineWidth=k==='A'?2:1.3;
    g.beginPath();
    let s=0;
    cv.forEach(q=>{
      if(q[k]==null){
        s=0;
        return
      }
      const x=X(q.t),y=Y(q[k]/P.init-1);
      s?g.lineTo(x,y):g.moveTo(x,y);
      s=1
    });
    g.stroke()
  });
  g.lineWidth=1;
  const lb=keys.map(([k,col])=>{
    const q=cv[cv.length-1];
    return q[k]==null?null:{y:Y(q[k]/P.init-1),txt:pc((q[k]/P.init-1)*100),col,pri:k==='A'?9:5}
  }).filter(Boolean);
  drawLabels(g,lb,W-Rr-3,true,T+4,H-B-4);
  g.fillStyle='#8e9bb3';
  [0,.5,1].forEach(r=>{
    const t=t0+(t1-t0)*r;
    g.fillText(new Date(t).toLocaleDateString([],{year:'2-digit',month:'short',day:'numeric'}),L+r*(W-L-Rr)-(r===1?60:0),H-3)
  })
}
function ctxCard(){
  const c=CTX,ev=evNext(),cls=c.fng==null?'':c.fng<=25?'extreme fear: often a better time to buy, but it can last':c.fng<=45?'fear':c.fng<55?'neutral':c.fng<=75?'greed':'extreme greed: often a time for caution',r=(l,v)=>`<tr><td>${l}</td><td>${v}</td></tr>`;
  return`<div class="card sc"><h2>Market context</h2><table>${r('Fear and Greed',c.fng!=null?`${c.fng} (${c.fngCls}); a week ago ${c.fng7}, a month ago ${c.fng30}<div class="mu">${cls}</div>`:'n/a')}${r('Bitcoin dominance',c.dom!=null?c.dom.toFixed(1)+'% of the crypto market · total market '+pc(c.mcapChg)+' in 24h':'n/a')}${r('Stablecoin supply (fresh money)',c.stable30!=null?`${usd(c.stableNow)} · ${pc(c.stable30*100)} over 30 days`:'n/a')}${r('Bitcoin implied volatility (options)',c.dvol!=null?`${c.dvol.toFixed(0)} · higher than ${(c.dvolPct*100).toFixed(0)}% of the last 90 days`:'n/a')}${r('ETH versus BTC',c.ethbtc!=null?`${c.ethbtc.toFixed(5)} · ${pc(c.ethbtc30*100)} over 30 days (rising favours altcoins)`:'n/a')}${r('Market breadth',c.breadth!=null?`${Math.round(c.breadth*c.nB)} of ${c.nB} tracked coins are above their 50-day average`:'n/a')}${r('Next big event',ev?`${ev.n} on ${ev.d} (${ev.h>0?'in '+(ev.h<48?Math.round(ev.h)+' hours':Math.round(ev.h/24)+' days'):'just now'})${ev.h<48&&ev.h>-6?' · exposure is reduced around it':''}`:'none listed')}</table><div class="mu" style="margin-top:6px">Free sources: alternative.me, CoinGecko, DefiLlama, Deribit and Binance. Missing rows mean a source could not be reached from this device.</div></div>`
}
function chainK(a,x){
  const c=CHN[a.s]||{},L=[];
  if(c.mvrv!=null)L.push(`MVRV ${c.mvrv.toFixed(2)} (cheaper than ${((1-c.mvrvPct)*100).toFixed(0)}% of days since ~3 years ago; below 1 = holders in loss, above 3 = stretched)`);
  if(c.adr30!=null)L.push(`Active addresses ${pc(c.adr30*100)} vs the 90-day average`);
  if(c.tx30!=null)L.push(`Transactions ${pc(c.tx30*100)} vs the 90-day average`);
  if(c.tvl30!=null)L.push(`Value locked on the network ${pc(c.tvl30*100)} over 30 days (${usd(c.tvl)})`);
  if(c.st30!=null)L.push(`Stablecoins on the network ${pc(c.st30*100)} over 30 days`);
  if(x.prem!=null)L.push(`Futures premium to spot ${x.prem.toFixed(3)}% ${x.prem>.12?'(crowded longs)':x.prem<-.05?'(shorts paying a premium)':'(normal)'}`);
  return`<div class="k"><b>On-chain and ecosystem (free sources)</b>${L.length?L.map(t=>`<div class="mu" style="margin-top:3px">${t}</div>`).join(''):'<div class="mu">No free on-chain feed covers this coin, or it could not be reached.</div>'}${x.reg?`<div style="margin-top:6px">Market phase: <b>${REGN[x.reg.code]}</b></div>`:''}</div>`
}
const histBlock=()=>{
  const n=HIST.rows.length;
  if(n<48)return`<div class="mu" style="margin-top:8px"><b>Derivatives history:</b> ${n} hourly snapshots logged so far. About two weeks of data are needed before funding, positioning and order-flow signals can be tested against what happened next. Logging runs through the server loop and, optionally, the Cloudflare logger.</div>`;
  const ev=histEval();
  return`<div class="sc"><table style="margin-top:8px"><tr><th>Logged signal (${n} hourly snapshots)</th><th>Samples</th><th>24h after highest third</th><th>24h after lowest third</th></tr>${ev.map(q=>`<tr><td>${q.nm}</td><td class="n">${q.n}</td><td class="n">${q.top==null?'-':pc(q.top*100)}</td><td class="n">${q.bot==null?'-':pc(q.bot*100)}</td></tr>`).join('')}</table></div><div class="mu">A signal is only useful if the two columns clearly differ. Pooled over all assets; small samples can mislead.</div>`
};
function healthCard(){
  const cs=calibStats(),ft=featTable(),pf=ST_.pf,sA=pf&&pfStats(pf.curve,'A',pf.init),sH=pf&&pfStats(pf.curve,'H',pf.init),G=((ST_.g||{}).sig||[]).filter(r=>r.q!=null&&r.q>=0&&r.r!=null),regs={};
  for(const s in BT)for(const hz of['ST','MT']){
    const r=BT[s].res&&BT[s].res[hz];
    if(r&&r.reg)for(const k in r.reg){
      const o=regs[k]||(regs[k]={n:0,w:0});
      o.n+=r.reg[k].n;
      o.w+=r.reg[k].hit*r.reg[k].n
    }
  }
  const chk=(ok,t)=>`<li>${ok===null?'<span class="mu">…</span>':ok?'<span class="up">✓</span>':'<span class="dn">!</span>'} ${t}</li>`,gh=G.length?G.filter(r=>r.r>0).length/G.length:null;
  return`<div class="card sc"><h2>Model health and validation</h2><ul style="margin:0 0 8px;padding-left:18px;list-style:none">${chk(cs?cs.brier<.25:null,cs?`Calibration: Brier score ${cs.brier.toFixed(3)} over ${cs.n} checked statements (0.25 = coin flip, lower is better)`:'Calibration: waiting for the first checked statements')}${chk(sA&&sH&&sA.days>20?sA.ret>=sH.ret:null,sA&&sH?`Sample portfolio: advice ${pc(sA.ret*100)} vs buy-and-hold ${pc(sH.ret*100)} over ${Math.round(sA.days)} days`:'Sample portfolio: just started')}${chk(gh==null?null:gh>=.5,gh==null?'G signals checked live: none completed yet':`G signals checked live: ${Math.round(gh*100)}% profitable (${G.length} completed)`)}${chk(ft.filter(q=>q.v==='not holding up').length===0,`Features: ${ft.filter(q=>q.v==='holds across assets').length} hold across assets, ${ft.filter(q=>q.v==='not holding up').length} not holding up`)}</ul>
${cs?`<div class="sc"><table><tr><th>We said</th>${cs.B.map(b=>`<td class="n">${Math.round(b.lo*100)}–${Math.min(100,Math.round(b.hi*100))}%</td>`).join('')}</tr><tr><th>It was right</th>${cs.B.map(b=>`<td class="n">${b.n?Math.round(b.hit*100)+'% ('+b.n+')':'-'}</td>`).join('')}</tr></table></div><div class="mu">If the second row is below the first, the system is over-confident; displayed certainties are pulled towards the real hit rate once a bucket has 8+ results.</div>`:''}
${Object.keys(regs).length?`<div class="mu" style="margin-top:6px"><b>G indicator by market phase (out-of-sample):</b> ${Object.keys(regs).map(k=>`${REGN[k]||k} ${Math.round(regs[k].w/regs[k].n*100)}% right (${regs[k].n})`).join(' · ')}</div>`:''}
${learnBlock()}<div class="sc"><table style="margin-top:8px"><tr><th>Optional G feature</th><th>Cases helped in-sample</th><th>Avg out-of-sample change</th><th>Verdict</th></tr>${ft.map(q=>`<tr><td>${q.nm}</td><td class="n">${q.n}</td><td class="n">${q.avg==null?'-':(q.avg>=0?'+':'')+q.avg.toFixed(1)}</td><td>${q.v}</td></tr>`).join('')}</table></div><div class="mu">A feature is only kept for an asset if it also holds up across the other assets; ones that do not are switched off automatically.</div>${histBlock()}</div>`
}
function uiNotify(m,tx,cat){
  if(CFG.ntl)ntfyPush(tx,cat);
  const b=document.createElement('div');
  b.className='card al';
  b.innerHTML=m+' <button>Dismiss</button>';
  b.querySelector('button').onclick=()=>b.remove();
  $('al').prepend(b);
  if(CFG.al&&'Notification'in window&&Notification.permission==='granted'){
    try{
      new Notification('Zone alert',{body:m,icon:'icon.svg'})
    }catch(e){
      navigator.serviceWorker&&navigator.serviceWorker.ready.then(r=>r.showNotification('Zone alert',{body:m,icon:'icon.svg'}))
    }
  }
}
let LOADING=false,LASTOK=0;
async function loadAll(){
  if(LOADING)return;
  LOADING=true;
  const rb=$('rf');
  if(rb){
    rb.classList.add('busy');
    rb.textContent='Updating…'
  }
  try{
    await loadAll_()
  }finally{
    LOADING=false;
    if(rb){
      rb.classList.remove('busy');
      rb.textContent='Refresh'
    }
  }
}
async function loadAll_(){
  $('st').textContent='Updating from Binance Spot…';
  $('st').classList.remove('stale');
  let err=0;
  LASTERR=[];
  await Promise.all(A.map(async a=>{
    try{
      RAW[a.s]=await fetchAsset(a);
      try{
        await patLoad(a)
      }catch(e3){
      }
      try{
        await sfpLoad(a)
      }catch(e4){
      }
      try{
        await volLoad(a)
      }catch(e6){
      }
      try{
        await chainLoad(a)
      }catch(e9){
      }
      try{
        await hcLoad(a,Date.now())
      }catch(e12){
        console.warn('halving cycle',e12)
      }
      const now=Date.now(),x=analyze(a,RAW[a.s],'1d',ST_.bias[a.s]||0);
      XD[a.s]=x;
      feedback(a,x,now);
      ltTrack(a,x,now);
      alertCheck(a,x);
      try{
        await gRun(a,now,x)
      }catch(e2){
        console.error(e2)
      }
      posTrack(a,x,now);
      try{
        advLog(a,x,now)
      }catch(e5){
      }
    }catch(e){
      err++;
      LASTERR.push(a.s+': '+((e&&e.message)||e))
    }
  }));
  $('st').textContent=err?`${A.length-err}/${A.length} coins loaded · ${LASTERR[0]||'unknown error'}${err>1?' (and '+(err-1)+' more)':''}`:`Market data · updated ${new Date().toLocaleTimeString()}`;
  if(err===A.length)cidErr('No coin could be loaded: '+(LASTERR[0]||'unknown error')+'. Check the internet connection; if this stays, open Settings and tap Refresh.');
  if(!HEADLESS)srvKick().then(r=>{
    if(r==='started')console.log('server data was stale: started a server run')
  }).catch(()=>{
  });
  try{
    const k0=ST_.patbt&&ST_.patbt.key,B_=await patBTAll();
    if(B_&&B_.key!==k0)A.forEach(a=>{
      if(RAW[a.s])XD[a.s]=analyze(a,RAW[a.s],'1d',ST_.bias[a.s]||0)
    })
  }catch(e13){
    console.warn('pattern track record',e13)
  }
  try{
    await ctxLoad()
  }catch(e10){
  }
  try{
    mxRefresh(Date.now())
  }catch(e12){
    console.error(e12)
  }
  if(!HEADLESS&&(CFG.xf||[]).length&&Date.now()-XF.t>3e5)xfLoad().then(()=>{
    if(VIEW==='xfeed')render()
  });
  try{
    pfUpdate(Date.now())
  }catch(e7){
    console.error(e7)
  }
  try{
    fLearn()
  }catch(e11){
    console.error(e11)
  }
  lqSave();
  saveNow();
  if(SVERR)$('st').textContent+=' · '+SVERR;
  if(err<A.length)LASTOK=Date.now();
  try{
    render()
  }catch(e){
    cidErr('Display error: '+((e&&e.message)||e));
    console.error(e)
  }
}
function render(){
  if(!A.some(a=>a.s===SEL))SEL=A[0].s;
  A.forEach(a=>{
    if(RAW[a.s])AN[a.s]=analyze(a,RAW[a.s],TF,ST_.bias[a.s]||0)
  });
  if(HEADLESS)return;
  const hzS=mxHz(),rows=A.filter(a=>AN[a.s]).sort((p,q)=>{
    const P=MX[p.s]&&MX[p.s][hzS],Q_=MX[q.s]&&MX[q.s][hzS];
    return P&&Q_?(Q_.x+Q_.y)-(P.x+P.y):AN[q.s].s.ST-AN[p.s].s.ST
  });
  const pill=v=>`<span class="pill" style="background:${v>.1?'#1d4a46':v<-.1?'#5a2a35':'#2b3448'}">${v>0?'+':''}${v.toFixed(2)}</span>`;
  const act=(s,hz,v)=>MX[s]&&MX[s][hz]?mxPill(MX[s][hz].a,1)+` <span class="mu n" style="font-size:11px">${v>0?'+':''}${v.toFixed(2)}</span>`:pill(v);
  $('ov').innerHTML='<tr><th>#</th><th>Coin</th><th>Price</th><th>24h</th><th>Short term</th><th>Medium term</th><th>Long term</th><th>Halving cycle</th><th>G-ST</th><th>G-MT</th><th>Position</th><th>Up/Down 48h</th></tr>'+rows.map((a,i)=>{
    const x=AN[a.s];
    return`<tr class="r ${a.s===SEL?'sel':''}" data-s="${a.s}" data-open="1"><td>${i+1}</td><td>${a.s}</td><td class="n">${f(x.p)}</td><td class="n ${cs(x.chg)}">${pc(x.chg)}</td><td>${act(a.s,'ST',x.s.ST)}</td><td>${act(a.s,'MT',x.s.MT)}</td><td>${act(a.s,'LT',x.s.LT)}</td><td>${a.s==='BTC'&&HC.ok?hvPill(HC.ph,1)+(HC.strong?' <b class="'+(HC.strong==='buy'?'up':'dn')+'" style="font-size:11px">confirmed</b>':''):'<span class="mu">–</span>'}</td><td>${gp(a.s,'ST')}</td><td>${gp(a.s,'MT')}</td><td>${posCell(a)}</td><td class="n">${x.pUp}/${100-x.pUp}</td></tr>`
  }).join('');
  const mxe=$('mxc');
  if(mxe)mxe.innerHTML=mxCard();
  const ase=$('ans');
  if(ase)ase.innerHTML=ansCard();
  const pte=$('ptr');
  if(pte)pte.innerHTML=ptrCard();
  const hce=$('hcc');
  if(hce){
    hce.innerHTML=A.some(a=>a.s==='BTC')?hcCard('d'):'';
    if(VIEW==='decide')setTimeout(()=>drawHC('hcvd'),0)
  }
  const pqe=$('ptq');
  if(pqe&&VIEW==='model')pqe.innerHTML=ptqCard();
  const mqe=$('mxq');
  if(mqe&&VIEW==='model')mqe.innerHTML=mxqCard();
  const xfe=$('xf');
  if(xfe&&VIEW==='xfeed'){
    const ae3=document.activeElement;
    if(!(ae3&&ae3.id==='xfi'&&ae3.value)){
      xfe.innerHTML=xfCard();
      xfInit()
    }
  }
  $('tabs').innerHTML=A.map(a=>`<button class="${a.s===SEL?'on':''}" data-s="${a.s}">${a.s}</button>`).join('');
  const x=AN[SEL];
  if(!x&&$('det'))$('det').innerHTML=`<div class="card mu">Loading ${SEL} from Binance… If this stays, the pair may be unavailable or the connection is blocked.</div>`;
  const ae=document.activeElement,typing=!!(ae&&ae.closest&&ae.closest('#det')&&['INPUT','SELECT'].includes(ae.tagName));
  if(x&&!typing){
    const dt=$('det');
    dt.style.minHeight=dt.offsetHeight+'px';
    detail(x);
    setTimeout(()=>{
      dt.style.minHeight=''
    },2e3);
    if(VIEW==='coin'){
      drawChart(x);
      if(x.a.s==='BTC')drawHC('hcvc');
      if(CFG.advx){
        ofAttach(x.a);
        drawOF(x);
        drawVC(x);
        drawLQ(x)
      }else ofStop()
    }else ofStop();
    if(CFG.advx)patVerify(x.a).then(v=>{
      const e=$('patv');
      if(e&&v&&SEL===x.a.s)e.textContent=patVText(v)
    }).catch(()=>{
    });
    if(CFG.advx)sfpVerify(x.a).then(v=>{
      const e=$('sfpv');
      if(e&&v&&SEL===x.a.s)e.textContent=sfpVText(v)
    }).catch(()=>{
    })
  }
  $('srv').innerHTML=srvHtml();
  {
    const ae2=document.activeElement;
    if(!(ae2&&ae2.closest&&ae2.closest('#pf')&&ae2.tagName==='INPUT')){
      $('pf').innerHTML=pfCard()+ctxCard()+healthCard();
      if(VIEW==='model')drawPF()
    }
  }
  gScore();
  $('alog').innerHTML=AL.log.length?AL.log.map(r=>`<tr><td class="mu">${new Date(r.t).toLocaleString()}</td><td style="text-align:left">${r.m}</td></tr>`).join(''):'<tr><td>No zone entries yet. Alerts fire when price moves into S1 or R1.</td></tr>';
  $('fb').innerHTML='<tr><th>Asset</th><th>Calls</th><th>24h hit</th><th>48h hit</th><th>7d hit</th><th>Bias</th><th>α</th></tr>'+A.map(a=>{
    const rs=ST_.rec.filter(r=>r.s===a.s),h=k=>{
      const e=rs.map(r=>r.ev[k]).filter(v=>v&&!v.skip);
      return e.length?Math.round(mean(e.map(v=>v.hit))*100)+'% (n='+e.length+')':'pending'
    };
    return`<tr><td>${a.s}</td><td>${rs.length}</td><td>${h('24h')}</td><td>${h('48h')}</td><td>${h('7d')}</td><td class="n">${(ST_.bias[a.s]||0).toFixed(3)}</td><td>${a.a}</td></tr>`
  }).join('')
}
function detail(x){
  const r=recs(x),a=x.a,tr=x.comp.trend==null?'n/a':x.comp.trend>.4?'Uptrend':x.comp.trend<-.4?'Downtrend':'Range / transition',u=x.sup[0]?.v??x.p-1.5*x.atr,d=x.res[0]?.v??x.p+1.5*x.atr;
  const cv=v=>Math.abs(v)<.03?'Neutral':v>0?'Buy-side':'Sell-side',z=v=>v==null?'n/a (no perp)':v.toFixed(2);
  const H=(h,l)=>`<div class="k hz"><b>${l}</b>${r[h]}<div class="mu" style="margin-top:4px">Confidence <span class="n" style="color:var(--go)">${x.cf[h]}%</span> · score ${x.s[h].toFixed(2)}</div>${h==='LT'?'<div class="mu">Live-scored (90-day): '+ltQ(a.s)+'</div>':''}</div>`;
  $('det').innerHTML=`${anCard(a,x)}<div class="card"><div class="hd" style="margin:0"><div><h2>${a.n} (${a.s}/USDT) <button data-rm="${a.s}" style="font-size:11px;padding:2px 7px">Remove</button></h2><span class="big n">${f(x.p)}</span> <span class="n ${cs(x.chg)}">${pc(x.chg)}</span></div><div style="text-align:right"><div>${tr}</div><div class="mu">ATR(14) ${f(x.atr)} · 7d ${pc(x.ret7*100)}</div><div class="mu">${mkSummary(a.s)}</div></div></div>
<div class="tabs wrap" style="margin:8px 0">${IVS.map(v=>`<button data-iv="${v}" class="${v===CIV?'on':''}">${v}</button>`).join('')}<button data-fib="1">Fib: ${CFG.fib||'auto'}</button></div><div class="tabs wrap" style="margin:0 0 8px">${[['t+','Time +'],['t-','Time −'],['p+','Price +'],['p-','Price −'],['pu','↑'],['pd','↓'],['l','◀'],['r','▶'],['rs','Reset']].map(([k,t])=>`<button data-vz="${k}" style="padding:4px 9px">${t}</button>`).join('')}</div><div style="position:relative"><div class="tabs wrap" style="margin:0 0 8px">${chips([['mwa','MWA','#e8b04a'],['dmwa','Daily MWA','#6c9cff'],['zones','Zones','#3fb6a8'],['sr','S/R','#e5677a'],['sfp','SFP','#ff9ff3'],['pat','Patterns','#7cd6ff'],['hc','Halving cycle','#7cd6ff'],['vwap','VWAP','#ffd166'],['vp','Profile','#a0a8b8'],['walls','Walls','#8e9bb3'],['pos','Position','#ffffff'],['sig','Signals','#3fb6a8'],['gb','G badge','#e8b04a'],['detail','Names','#8e9bb3']])}<button data-lp="clean" style="padding:3px 8px;font-size:12px">Clean</button><button data-lp="all" style="padding:3px 8px;font-size:12px">All</button><button data-lp="none" style="padding:3px 8px;font-size:12px">None</button><button data-ly="h" style="padding:3px 8px;font-size:12px">Size ${['S','M','L','XL'][lay('h')]}</button></div><div style="position:relative"><canvas id="cv" style="touch-action:pan-y;height:${chh()}px"></canvas><canvas id="cvx" style="position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none"></canvas></div><div id="axz" style="position:absolute;right:0;top:0;bottom:0;width:70px;touch-action:none"></div></div><div class="lg"><span><i style="background:#e8b04a"></i>50</span><span><i style="background:#6c9cff"></i>100</span><span><i style="background:#b98cf0"></i>200 MWA (chart interval)</span><span id="cvn"></span><span id="cvf"></span><span id="cvs"></span></div><div id="xh" class="mu" style="margin-top:6px;min-height:18px"></div></div>${posCard(a,x)}<div class="card sc"><h2>Zones</h2><table><tr><th>Resistance</th><th>Price</th><th>Support</th><th>Price</th></tr>${[0,1,2].map(i=>`<tr><td>${x.res[i]?.l??'-'}</td><td class="n dn">${x.res[i]?f(x.res[i].v):'-'}</td><td>${x.sup[i]?.l??'-'}</td><td class="n up">${x.sup[i]?f(x.sup[i].v):'-'}</td></tr>`).join('')}${[0,1].map(i=>`<tr><td>Sell zone ${i+1}</td><td class="n dn">${x.res[i]?f(x.res[i].v-.25*x.atr)+' – '+f(x.res[i].v+.5*x.atr):'-'}</td><td>Buy zone ${i+1}</td><td class="n up">${x.sup[i]?f(x.sup[i].v-.5*x.atr)+' – '+f(x.sup[i].v+.25*x.atr):'-'}</td></tr>`).join('')}</table></div>${a.s==='BTC'?hcCard('c'):''}<div class="card" style="text-align:center"><button data-advx="1">${CFG.advx?'Hide':'Show'} advanced analysis</button> <span class="mu">order flow, volume and CVD, valuation bands, G indicator, patterns, failed auctions, classic advisor and raw scores</span></div><div class="advx">${advCard(a,x)}${ofCard()}${volCard(a)}${lqCard(a)}
<div class="card"><h2>Directional probability</h2><div class="bar"><div style="width:${x.pUp}%;background:var(--up)"></div><div style="width:${100-x.pUp}%;background:var(--dn)"></div></div><div class="hd" style="margin:0"><span class="up n">${x.pUp}% upside to ${f(d)}</span><span class="dn n">${100-x.pUp}% retest of ${f(u)}</span></div></div>
<div class="g" style="margin-bottom:12px">${H('ST','Short-term · 1–7 days')}${H('MT','Medium-term · 1–4 weeks')}${H('LT','Long-term · 1–6 months+')}</div>
<div class="g" style="margin-bottom:12px">
<div class="k"><b>Moving weighted averages (${TF==='1d'?'daily':'weekly'})</b><span class="n">50: ${f(x.m[50])}<br>100: ${f(x.m[100])}<br>200: ${f(x.m[200])}</span></div>
<div class="k"><b>Cumulative volume delta</b>7d ${(x.c7*100).toFixed(1)}% of volume (${cv(x.c7)})<br>30d ${(x.c30*100).toFixed(1)}% (${cv(x.c30)})<div class="mu">${x.noTk?'Not available: '+(MK_NAME[x.src.spot]||x.src.spot)+' does not publish the taker buy/sell split, so flow inputs are left out of the score':'Flow proxy: taker-buy share today '+(x.tk*100).toFixed(1)+'%'}</div></div>
<div class="k"><b>Order book (±${(x.rg*100).toFixed(2)}%)</b>Buy orders ${(x.bN/1e6).toFixed(2)}M vs sell orders ${(x.aN/1e6).toFixed(2)}M USDT<br>Imbalance ${(x.imb*100).toFixed(1)}%<div class="mu n">Buy wall ${f(x.bw[0])} · sell wall ${f(x.aw[0])}</div></div>
<div class="k"><b>Funding and open interest</b>Funding ${x.fl==null?'n/a':x.fl.toFixed(4)+'%'} (z ${z(x.fz)})<br>OI z ${z(x.oz)}${x.oc==null?'':' · 7d '+pc(x.oc*100)}<br>${x.nfz===undefined?'Netflow: add a Glassnode key in Settings':x.nfl==null?'Netflow: unavailable for this asset or key':'Exchange netflow 24h '+Math.round(x.nfl).toLocaleString('en-US')+' · 7d '+Math.round(x.nf7).toLocaleString('en-US')+' (z '+z(x.nfz)+')'}</div>
<div class="k"><b>Derivatives positioning (Binance perps)</b>${x.topr==null?'Perp data unavailable for this asset':`Top traders L/S ${x.topr.toFixed(2)} · crowd L/S ${x.gr==null?'n/a':x.gr.toFixed(2)} (z ${z(x.gz)})<br>Perp taker flow 7d ${x.pt7==null?'n/a':(x.pt7*100).toFixed(1)+'%'}${x.div?' · <span class="dn">diverges from spot CVD</span>':''}`}<br>Liquidations 24h: ${lqTxt(a.s)}</div>
<div class="k"><b>VWAP and volume profile</b>VWAP day ${f(x.vwd)} · week ${f(x.vww)}<br>Anchored VWAP (90d low) ${f(x.avw)}<br>30d: POC ${f(x.vp30&&x.vp30.poc)} · VAL ${f(x.vp30&&x.vp30.val)} · VAH ${f(x.vp30&&x.vp30.vah)}<br>90d: POC ${f(x.vp90&&x.vp90.poc)} · VAL ${f(x.vp90&&x.vp90.val)} · VAH ${f(x.vp90&&x.vp90.vah)}<div class="mu">${x.vpos==null?'':x.vpos>.5?'Price is accepted above the 30d value area':x.vpos<-.5?'Price is below the 30d value area':'Price is inside the 30d value area'}</div></div>${sfpK(a)}${chainK(a,x)}</div>
${sfpCard(a)}${patCard(a)}${gCard(a)}${revCard(a)}</div>`
}
let CIV='1d';
async function drawChart(x){
  let K;
  try{
    K=await chartData(x.a,CIV)
  }catch(e){
    return
  }
  const c=$('cv');
  if(!c||SEL!==x.a.s)return;
  const F=K.map(k=>({...k})),Ln=F[F.length-1];
  Ln.c=x.p;
  Ln.h=Math.max(Ln.h,x.p);
  Ln.l=Math.min(Ln.l,x.p);
  const cl=F.map(k=>k.c),N=cl_(Math.round(VW.n),15,F.length),eo=cl_(Math.round(VW.off),-Math.round(N*.75),F.length-N),fut=Math.max(0,-eo),endI=F.length-Math.max(0,eo),V=F.slice(endI-(N-fut),endI),off=endI-(N-fut),dpr=devicePixelRatio||1,Wd=c.clientWidth,Ht=c.clientHeight;
  VW.n=N;
  VW.off=eo;
  c.width=Wd*dpr;
  c.height=Ht*dpr;
  const g=c.getContext('2d');
  g.scale(dpr,dpr);
  let lo=Math.min(...V.map(k=>k.l)),hi=Math.max(...V.map(k=>k.h));
  const rg=(hi-lo)||x.p*.01,u=Math.min(x.atr,.25*rg),ON=lay;
  const zn=ON('zones')?[...x.sup.slice(0,2).map((l,i)=>({...l,t:'BUY ZONE '+(i+1),c:'63,182,168',a:i?.07:.15,b0:-.5*u,b1:.25*u})),...x.res.slice(0,2).map((l,i)=>({...l,t:'SELL ZONE '+(i+1),c:'229,103,122',a:i?.07:.15,b0:-.25*u,b1:.5*u}))]:[];
  zn.forEach(l=>{
    if(l.v>lo-rg&&l.v<hi+rg){
      lo=Math.min(lo,l.v+l.b0);
      hi=Math.max(hi,l.v+l.b1)
    }
  });
  const pad=(hi-lo)*.04;
  lo-=pad;
  hi+=pad;
  {
    const r0=hi-lo,md=(lo+hi)/2+VW.pc*r0,hf=r0/2/VW.pz;
    lo=md-hf;
    hi=md+hf
  }
  const L=6,Rr=70,T=6,B=18,cw=(Wd-L-Rr)/N,Y=v=>T+(hi-v)/(hi-lo)*(Ht-T-B),X=i=>L+i*cw+cw/2;
  CHM={lo,hi,T,B,Ht,Wd,L,Rr,N,cw,V,intra:['5m','15m','1h','4h'].includes(CIV),iv:CIV,s:x.a.s,p:x.p};
  g.font='10.5px system-ui';
  g.lineWidth=1;
  g.strokeStyle='#25314a';
  g.fillStyle='#8e9bb3';
  for(let i=0;i<=5;i++){
    const v=lo+(hi-lo)*i/5,y=Y(v);
    g.beginPath();
    g.moveTo(L,y);
    g.lineTo(Wd-Rr,y);
    g.stroke();
    g.fillText(f(v),Wd-Rr+4,y+4)
  }
  const intra=['5m','15m','1h','4h'].includes(CIV);
  [0,.33,.66,.98].forEach(q=>{
    const k=V[Math.floor((V.length-1)*q)];
    g.fillStyle='#8e9bb3';
    g.fillText(new Date(k.t).toLocaleString([],intra?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}:{year:'2-digit',month:'short',day:'numeric'}),L+q*(Wd-Rr-L)-(q>.9?90:0),Ht-4)
  });
  // ---- collect levels and labels ----
  const LN=[],RL=[],LL=[],line=(v,txt,col,pri,o)=>{
    if(v==null)return;
    if(v<lo||v>hi){
      RL.push({y:v>hi?T+8:Ht-B-8,txt:(v>hi?'▲ ':'▼ ')+txt,col,pri:pri-1});
      return
    }
    LN.push({v,col,...o});
    RL.push({y:Y(v),txt,col,pri})
  };
  const SR=[...x.sup.slice(0,3).map((l,i)=>({...l,k:'S'+(i+1),c:'63,182,168'})),...x.res.slice(0,3).map((l,i)=>({...l,k:'R'+(i+1),c:'229,103,122'}))];
  if(ON('sr'))SR.forEach(l=>line(l.v,`${l.k} ${f(l.v)}${ON('detail')?' · '+l.l:''}`,`rgb(${l.c})`,{1:8,2:6,3:4}[+l.k[1]],{w:1.1,a:.7,dash:[]}));
  const dup=v=>ON('sr')&&SR.some(s=>Math.abs(s.v/v-1)<5e-4),tf=x.tf==='1d'?'D':'W',oth=[];
  if(ON('dmwa'))[[50,'#e8b04a'],[100,'#6c9cff'],[200,'#b98cf0']].forEach(([n,col])=>{
    if(x.m[n]!=null)oth.push([x.m[n],tf+n,col,5])
  });
  if(ON('walls'))oth.push([x.bw[0],'Buy wall','#3fb6a8',3],[x.aw[0],'Sell wall','#e5677a',3]);
  if(ON('vwap'))[[x.vwd,'VWAP D','#ffd166'],[x.vww,'VWAP W','#f78c6b'],[x.avw,'aVWAP','#9ad0ff']].forEach(([v,t,col])=>{
    if(v!=null)oth.push([v,t,col,5])
  });
  if(ON('vp')&&x.vp30)[[x.vp30.poc,'POC','#ffffff'],[x.vp30.val,'VAL','#a0a8b8'],[x.vp30.vah,'VAH','#a0a8b8']].forEach(([v,t,col])=>oth.push([v,t,col,4]));
  if(x.fibOn)x.fibL.forEach(q=>oth.push([q.v,q.l,'#ff6fb5',3]));
  if(ON('dmwa')&&LTQ[x.a.s]){
    const lq_=LTQ[x.a.s];
    if(lq_.ma!=null)oth.push([lq_.ma,lq_.has200?'W200':'Avg since listing','#f2c94c',5]);
    oth.push([lq_.vals[0],'QR 5%','#3fb6a8',3])
  }
  oth.forEach(([v,t,col,pri])=>{
    if(!dup(v))line(v,`${t} ${f(v)}`,col,pri,{w:1,a:.75,dash:[2,4]})
  });
  const PTS=ON('pat')?patDetect(F).filter((p,i)=>i===0||p.quality>=55).slice(0,2):[],PT0=PTS[0]||null;
  if(PT0){
    const pc_=PT0.bias>0?'#7cd6ff':PT0.bias<0?'#ffaa78':'#d2d2d2',live=['about','breakout','retest','held','lower','upper'].includes(PT0.state);
    if(live){
      line(PT0.level,'Pattern level '+f(PT0.level),pc_,6,{w:1.2,a:.9,dash:[6,3]});
      line(PT0.target,'Pattern target '+f(PT0.target),pc_,5,{w:1,a:.8,dash:[3,3]});
      line(PT0.stop,'Pattern stop '+f(PT0.stop),'#e5677a',5,{w:1,a:.8,dash:[3,3]})
    }
  }
  const HVON=ON('hc')&&x.a.s==='BTC'&&HC.ok;
  if(HVON)hvLevels(line,intra,lo,hi);
  const SF0=ON('sfp')?sfpScan(F,{extra:SFPX[x.a.s]||[]}):null,sfN=SF0&&SF0.now;
  if(sfN){
    const sc_='#ff9ff3',zk=sfN.zones.map(z=>z.kind).join('+');
    if(sfN.state==='watching')line(sfN.P,'SFP watch '+f(sfN.P)+(zk?' · '+zk:''),sc_,6,{w:1.1,a:.85,dash:[6,3]});
    else{
      line(sfN.P,'SFP level '+f(sfN.P)+(zk?' · '+zk:''),sc_,6,{w:1.1,a:.85,dash:[6,3]});
      if((sfN.state==='confirmed'&&sfN.res==='open')||sfN.state==='reclaiming'){
        if(sfN.entry!=null)line(sfN.entry,'SFP entry '+f(sfN.entry),'#ffffff',8,{w:1.2,a:.9,dash:[]});
        line(sfN.stop,'SFP stop '+f(sfN.stop),'#e5677a',7,{w:1,a:.85,dash:[3,3]});
        line(sfN.tp1,'SFP T1 '+f(sfN.tp1)+' (R:R '+sfN.rr.toFixed(1)+')','#3fb6a8',7,{w:1,a:.85,dash:[3,3]})
      }
    }
  }
  const P=ON('pos')?posAct(x.a,x):null;
  if(P)[[P.e,'Entry '+f(P.e)+' ('+pc(P.pnl*100)+')','#ffffff',[]],[P.tp1,'Target 1 '+f(P.tp1),'#3fb6a8',[3,3]],[P.tp2,'Target 2 '+f(P.tp2),'#3fb6a8',[3,3]],[P.stop,'Stop '+f(P.stop),'#e5677a',[3,3]]].forEach(([v,t,col,d])=>line(v,t,col,9,{w:1.4,a:.95,dash:d}));
  if(x.p<lo||x.p>hi)RL.push({y:x.p>hi?T+8:Ht-B-8,txt:(x.p>hi?'▲ ':'▼ ')+'Price '+f(x.p),col:'#e9edf5',pri:10});
  // ---- draw: shading and bands, lines, candles, MWA ----
  if(fut>0){
    const fx=X(V.length-1)+cw/2;
    g.fillStyle='rgba(255,255,255,.02)';
    g.fillRect(fx,T,Wd-Rr-fx,Ht-T-B);
    g.fillStyle='#5b6882';
    g.fillText('future →',fx+4,Ht-B-4)
  }
  if(HVON)hvShade(g,V,X,Y,L,Wd-Rr,T,Ht-B,lo,hi,CIV);
  if(ON('vp')&&x.vp30){
    const a=Math.max(lo,x.vp30.val),b=Math.min(hi,x.vp30.vah);
    if(b>a){
      g.fillStyle='rgba(160,168,184,.06)';
      g.fillRect(L,Y(b),Wd-Rr-L,Y(a)-Y(b))
    }
  }
  zn.forEach(l=>{
    const a0=l.v+l.b0,a1=l.v+l.b1;
    if(a1<lo||a0>hi)return;
    g.fillStyle=`rgba(${l.c},${l.a})`;
    g.fillRect(L,Y(a1),Wd-Rr-L,Math.max(2,Y(a0)-Y(a1)));
    LL.push({y:Y(a1)+8,txt:l.t,col:`rgb(${l.c})`,pri:7})
  });
  LN.forEach(o=>{
    g.setLineDash(o.dash||[]);
    g.globalAlpha=o.a||.8;
    g.strokeStyle=o.col;
    g.lineWidth=o.w||1;
    g.beginPath();
    g.moveTo(L,Y(o.v));
    g.lineTo(Wd-Rr,Y(o.v));
    g.stroke()
  });
  g.setLineDash([]);
  g.globalAlpha=1;
  g.lineWidth=1;
  let PTL=null;
  PTS.slice().reverse().forEach(p=>{
    const r_=patDraw(g,p,off,N,X,Y,L,Wd-Rr,T,Ht-B,p!==PT0);
    if(p===PT0)PTL=r_
  });
  V.forEach((k,i)=>{
    const up=k.c>=k.o;
    g.strokeStyle=g.fillStyle=up?'#3fb6a8':'#e5677a';
    g.beginPath();
    g.moveTo(X(i),Y(k.h));
    g.lineTo(X(i),Y(k.l));
    g.stroke();
    g.fillRect(X(i)-cw*.35,Math.min(Y(k.o),Y(k.c)),Math.max(1,cw*.7),Math.max(1,Math.abs(Y(k.o)-Y(k.c))))
  });
  if(ON('mwa'))[[50,'#e8b04a'],[100,'#6c9cff'],[200,'#b98cf0']].forEach(([n,col])=>{
    g.strokeStyle=col;
    g.globalAlpha=.9;
    g.lineWidth=1.4;
    g.beginPath();
    let s=0;
    V.forEach((k,i)=>{
      const v=wmaAt(cl,off+i,n);
      if(v==null||v<lo||v>hi){
        s=0;
        return
      }
      s?g.lineTo(X(i),Y(v)):g.moveTo(X(i),Y(v));
      s=1
    });
    g.stroke()
  });
  g.globalAlpha=1;
  g.lineWidth=1;
  // ---- price tag, markers ----
  const y=Y(x.p);
  if(x.p>=lo&&x.p<=hi){
    g.setLineDash([4,3]);
    g.strokeStyle='#e9edf5';
    g.beginPath();
    g.moveTo(L,y);
    g.lineTo(Wd-Rr,y);
    g.stroke();
    g.setLineDash([])
  }
  g.fillStyle='#e9edf5';
  g.fillRect(Wd-Rr,y-9,Rr,18);
  g.fillStyle='#0e1420';
  g.fillText(f(x.p),Wd-Rr+4,y+4);
  const idxAt=ts=>{
    let r=-1;
    for(let i=0;i<V.length;i++){
      if(V[i].t<=ts)r=i;
      else break
    }
    return r>=0&&ts<V[r].t+IVMS[CIV]?r:-1
  };
  const mark=(i,up,col,txt)=>{
    if(i<0)return;
    const k=V[i],xx=X(i),yy=up?Y(k.l)+9:Y(k.h)-9;
    g.fillStyle=col;
    g.beginPath();
    if(up){
      g.moveTo(xx,yy-6);
      g.lineTo(xx-5,yy+3);
      g.lineTo(xx+5,yy+3)
    }else{
      g.moveTo(xx,yy+6);
      g.lineTo(xx-5,yy-3);
      g.lineTo(xx+5,yy-3)
    }
    g.fill();
    if(txt){
      g.font='9px system-ui';
      g.textAlign='center';
      g.fillText(txt,xx,up?yy+16:yy-9);
      g.textAlign='left';
      g.font='10.5px system-ui'
    }
  };
  if(ON('sig'))for(const r of((ST_.g||{}).sig||[]))if(r.s===x.a.s)mark(idxAt(r.t),r.dir>0,r.dir>0?'#3fb6a8':'#e5677a',r.hz);
  if(SF0)SF0.ev.filter(e=>e.state==='sweeping'||e.state==='reclaiming'||(e.state==='confirmed'&&e.g!=='C')||(e.state==='failed'&&e.cW>=1.5)).slice(-6).forEach(e=>{
    const sj=e.j-off,rj=e.r!=null?e.r-off:null;
    const x0=X(Math.max(e.pi-off,0)),x1=X(Math.min((e.r!=null?e.r:e.j+3)-off+2,V.length-1+Math.max(0,fut)));
    if(x1>x0&&e.P>=lo&&e.P<=hi){
      g.strokeStyle='rgba(255,159,243,.7)';
      g.setLineDash([5,3]);
      g.beginPath();
      g.moveTo(x0,Y(e.P));
      g.lineTo(x1,Y(e.P));
      g.stroke();
      g.setLineDash([])
    }
    e.zones.forEach(z=>{
      if(z.price<lo||z.price>hi)return;
      const zx0=X(Math.max(sj-6,0)),zx1=X(Math.min(sj+10,V.length+Math.max(0,fut)-1));
      g.fillStyle='rgba(255,159,243,.10)';
      g.fillRect(zx0,Y(z.price+.2*e.atr),Math.max(4,zx1-zx0),Math.max(2,Y(z.price-.2*e.atr)-Y(z.price+.2*e.atr)))
    });
    if(sj>=0&&sj<V.length){
      const k=V[sj];
      g.strokeStyle='#ff9ff3';
      g.beginPath();
      g.arc(X(sj),e.side>0?Y(k.l):Y(k.h),3.5,0,6.283);
      g.stroke()
    }
    if(rj!=null&&rj>=0&&rj<V.length)mark(rj,e.side>0,'#ff9ff3','SFP'+(e.side>0?'▲':'▼')+e.g)
  });
  if(PT0&&PTL){
    const dd=PT0.dirB||0,sl_=j=>j-off;
    if(PTL.y>T&&PTL.y<Ht-B)RL.push({y:PTL.y,txt:PT0.name+' · '+patLbl(PT0)+' ('+PT0.quality+')',col:PTL.col.includes('124')?'#7cd6ff':PTL.col.includes('255,170')?'#ffaa78':'#d2d2d2',pri:7})
  }
  if(P){
    mark(idxAt(P.t),P.long,'#ffffff','E');
    for(const r of((ST_.pos||{}).log||[]))if(r.s===x.a.s&&r.e===P.e)mark(idxAt(r.t),false,'#e8b04a',({'TAKE PROFIT':'TP',ADD:'+',REDUCE:'-',EXIT:'X',HOLD:'H',WAIT:'W'})[r.act])
  }
  // ---- labels last, with collision avoidance ----
  const xi=XH==null?-1:idxAt(XH),xh=$('xh');
  if(xi>=0){
    g.strokeStyle='rgba(233,237,245,.55)';
    g.setLineDash([3,3]);
    g.beginPath();
    g.moveTo(X(xi),T);
    g.lineTo(X(xi),Ht-B);
    g.stroke();
    g.setLineDash([]);
    const k=V[xi],ii=off+xi,mw=n=>{
      const v=wmaAt(cl,ii,n);
      return v==null?'n/a':f(v)
    };
    if(xh)xh.innerHTML=`<b>${new Date(k.t).toLocaleString([],intra?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}:{year:'numeric',month:'short',day:'numeric'})}</b> · O ${f(k.o)} H ${f(k.h)} L ${f(k.l)} C ${f(k.c)} (${pc((k.c/k.o-1)*100)}) · Vol ${fmtK(k.v)} · Delta ${fmtK(2*k.tb-k.v)} · MWA 50 ${mw(50)} · 100 ${mw(100)} · 200 ${mw(200)} <button data-xhc="1" style="padding:1px 7px;font-size:11px">Clear</button>`
  }else if(xh)xh.textContent='Move the cursor over the chart (or tap it) for a crosshair with price and time; tap again to clear.';
  drawLabels(g,RL,Wd-Rr-3,true,T+6,Ht-B-6);
  drawLabels(g,LL,L+3,false,T+28,Ht-B-6);
  let bx=L;
  g.font='bold 11px system-ui';
  if(P){
    const bw=g.measureText(P.act).width+14;
    g.fillStyle=ACOL[P.act];
    g.fillRect(bx,T+2,bw,16);
    g.fillStyle='#0e1420';
    g.fillText(P.act,bx+7,T+14);
    bx+=bw+6
  }
  g.font='10.5px system-ui';
  const gx=GX[x.a.s];
  if(ON('gb')&&gx){
    const tx=`G-ST ${gx.ST.s>0?'BUY':gx.ST.s<0?'SELL':'NEUTRAL'} ${gx.ST.g==null?'':(gx.ST.g>=0?'+':'')+gx.ST.g.toFixed(2)}  ·  G-MT ${gx.MT.s>0?'BUY':gx.MT.s<0?'SELL':'NEUTRAL'} ${gx.MT.g==null?'':(gx.MT.g>=0?'+':'')+gx.MT.g.toFixed(2)}`;
    g.fillStyle='rgba(14,20,32,.85)';
    g.fillRect(bx,T+2,g.measureText(tx).width+10,16);
    g.fillStyle='#e8b04a';
    g.fillText(tx,bx+5,T+14)
  }
  if(HVON)hvBadge(g,L,T+20);
  const sfs=$('cvs');
  if(sfs)sfs.textContent=sfN?'SFP ('+CIV+'): '+sfpLabel(sfN)+' · '+(sfN.side>0?'long':'short')+' side':'';
  const nt=$('cvn');
  if(nt){
    const ms=[50,100,200].filter(n=>F.length<n);
    nt.textContent=ms.length?`${ms.join('/')} MWA need more candles than this interval offers (${F.length})`:''
  }
  const cf=$('cvf');
  if(cf){
    const m=CFG.fib||'auto';
    cf.textContent=x.fibOn?(m==='auto'?'Fibonacci shown: backtest found an edge':''):(m==='off'?'Fibonacci off':'Fibonacci hidden: no backtest edge for this asset')
  }
  if(CXH)xhDraw()
}
document.addEventListener('click',e=>{
  const go=e.target.closest('[data-go]');
  if(go){
    e.preventDefault();
    const t=$(go.dataset.go);
    if(t){
      if(t.tagName==='DETAILS')t.open=true;
      (t.closest('.card')||t).scrollIntoView({behavior:'smooth',block:'start'})
    }
    return
  }
  const fbn=e.target.closest('[data-fib]');
  if(fbn){
    CFG.fib={auto:'on',on:'off',off:'auto'}[CFG.fib||'auto'];
    cfgSave();
    render();
    return
  }
  const iv=e.target.closest('[data-iv]');
  if(iv){
    CIV=iv.dataset.iv;
    VW={...VW0};
    render();
    return
  }
  const fa=document.activeElement;
  if(fa&&fa.blur&&!e.target.closest('input,select,textarea'))fa.blur();
  const evb=e.target.closest('[data-ev]');
  if(evb){
    CFG.events=$('evt').value.split('\n').map(s=>s.trim()).filter(s=>/^\d{4}-\d{2}-\d{2}/.test(s));
    cfgSave();
    ghSchedule();
    render();
    return
  }
  const pfb=e.target.closest('[data-pf]');
  if(pfb){
    const k=pfb.dataset.pf;
    if(k==='live'){
      CFG.pfm='live';
      cfgSave();
      render()
    }else if(k==='replay'){
      CFG.pfm='hist';
      cfgSave();
      PFH=null;
      $('pf').innerHTML='<div class="card mu">Running the historical replay…</div>';
      pfReplay().then(r=>{
        PFH=r;
        render()
      }).catch(()=>{
        render()
      })
    }else if(k==='reset'){
      const v=parseFloat($('pfi').value);
      if(v>=100){
        CFG.pfInit=v;
        cfgSave();
        ST_.pf=null;
        PFH=null;
        try{
          pfUpdate(Date.now())
        }catch(e8){
        }
        if(CFG.pfm==='hist')pfReplay().then(r=>{
          PFH=r;
          render()
        });
        else render();
        ghSchedule()
      }else alert('Enter an amount of at least 100.')
    }
    return
  }
  const rpb=e.target.closest('[data-rep]');
  if(rpb){
    repDownload(A.find(q=>q.s===rpb.dataset.rep));
    return
  }
  const xcb=e.target.closest('[data-xhc]');
  if(xcb){
    XH=null;
    CXH=null;
    xhDraw();
    redraw();
    return
  }
  const vwb=e.target.closest('nav [data-view]');
  if(vwb){
    e.preventDefault();
    setView(vwb.dataset.view);
    return
  }
  const mxb=e.target.closest('[data-mxh]');
  if(mxb){
    CFG.mxh=mxb.dataset.mxh;
    try{
      localStorage.setItem('cid_cfg',JSON.stringify(CFG))
    }catch(_){
    }
    render();
    return
  }
  const avb=e.target.closest('[data-advx]');
  if(avb){
    CFG.advx=!CFG.advx;
    try{
      localStorage.setItem('cid_cfg',JSON.stringify(CFG))
    }catch(_){
    }
    if(document.body&&document.body.classList)document.body.classList.toggle('advon',!!CFG.advx);
    render();
    return
  }
  const xdb=e.target.closest('[data-xfdel]');
  if(xdb){
    CFG.xf=(CFG.xf||[]).filter(h=>h!==xdb.dataset.xfdel);
    cfgSave();
    ghSchedule();
    render();
    return
  }
  const lyb=e.target.closest('[data-ly]');
  if(lyb){
    const k=lyb.dataset.ly;
    CFG.lay=CFG.lay||{};
    CFG.lay[k]=k==='h'?((lay('h')+1)%4):(lay(k)?0:1);
    cfgSave();
    render();
    return
  }
  const lpb=e.target.closest('[data-lp]');
  if(lpb){
    const ks=['mwa','dmwa','zones','sr','sfp','walls','vwap','vp','pos','sig','pat','gb','hc'],on={clean:['mwa','zones','sr','sfp','pos','sig','pat','gb','hc'],all:ks,none:[]}[lpb.dataset.lp];
    CFG.lay=CFG.lay||{};
    ks.forEach(k=>{
      CFG.lay[k]=on.includes(k)?1:0
    });
    cfgSave();
    render();
    return
  }
  const ofb=e.target.closest('[data-of]');
  if(ofb){
    const k=ofb.dataset.of;
    if(k==='live'){
      OF.live=!OF.live;
      if(!OF.live){
        const w=OF.ws;
        OF.ws=null;
        if(w)try{
          w.close()
        }catch(_){
        }
      }else OF.sym=null
    }else OF.rg=cl_(OF.rg*(k==='r+'?1.5:1/1.5),.002,.1);
    render();
    return
  }
  const vz=e.target.closest('[data-vz]');
  if(vz){
    vwDo(vz.dataset.vz);
    return
  }
  const ps=e.target.closest('[data-pos]');
  if(ps){
    const s=ps.dataset.pos,e0=parseFloat($('pe').value);
    if(!(e0>0)){
      alert('Enter a valid entry price.');
      return
    }
    const q=parseFloat($('pq').value),d=$('pd').value;
    CFG.pos=CFG.pos||{};
    CFG.pos[s]={e:e0,q:q>0?q:undefined,sd:$('ps').value,t:d?new Date(d+'T12:00:00Z').getTime():Date.now()};
    cfgSave();
    ghSchedule();
    render();
    return
  }
  const pcl=e.target.closest('[data-posclr]');
  if(pcl){
    delete (CFG.pos||{})[pcl.dataset.posclr];
    cfgSave();
    ghSchedule();
    render();
    return
  }
  const rm=e.target.closest('[data-rm]');
  if(rm){
    if(A.length<2)return;
    saveList(A.filter(a=>a.s!==rm.dataset.rm).map(a=>[a.s,a.n,a.a]));
    delete RAW[rm.dataset.rm];
    delete AN[rm.dataset.rm];
    render();
    return
  }
  const t=e.target.closest('[data-s]');
  if(t){
    if(SEL!==t.dataset.s){
      XH=null;
      VW={...VW0}
    }
    SEL=t.dataset.s;
    if(t.dataset.open&&VIEW!=='coin'){
      setView('coin');
      return
    }
    render();
    return
  }
});
$('t1').onclick=()=>{
  TF='1d';
  $('t1').className='on';
  $('t2').className='';
  render()
};
$('t2').onclick=()=>{
  TF='1w';
  $('t2').className='on';
  $('t1').className='';
  render()
};
$('gk').value=CFG.gk||'';
$('an').textContent=CFG.al?'Notifications on':'Enable notifications';
$('nt').value=CFG.nt||'';
$('ntl').checked=!!CFG.ntl;
document.querySelectorAll('[data-alt]').forEach(b=>{
  b.checked=altOn(b.dataset.alt);
  b.onchange=()=>{
    CFG.alt=CFG.alt||{};
    CFG.alt[b.dataset.alt]=b.checked?1:0;
    cfgSave();
    ghSchedule()
  }
});
$('nt').onchange=()=>{
  CFG.nt=$('nt').value.trim()||undefined;
  cfgSave()
};
$('ntl').onchange=()=>{
  CFG.ntl=$('ntl').checked;
  cfgSave()
};
$('ntx').onclick=async()=>{
  CFG.nt=$('nt').value.trim()||undefined;
  cfgSave();
  if(!CFG.nt){
    alert('Enter your ntfy topic first.');
    return
  }
  $('nts').textContent='Sending…';
  const ok=await ntfyPush('Test alert from your Crypto Intelligence Dashboard. Alerts are working.','test',1);
  $('nts').textContent=ok?'Sent. Check your phone.':'Could not reach ntfy.sh.'
};
$('sv').onclick=()=>{
  CFG.gk=$('gk').value.trim()||undefined;
  cfgSave();
  loadAll()
};
$('an').onclick=async()=>{
  if(!('Notification'in window)){
    alert('Notifications are not supported in this browser.');
    return
  }
  const p=await Notification.requestPermission();
  CFG.al=p==='granted';
  cfgSave();
  $('an').textContent=CFG.al?'Notifications on':'Notifications blocked'
};
$('ad').onclick=async()=>{
  const s=$('na').value.trim().toUpperCase().replace(/USDT$/,'');
  if(!s||A.some(a=>a.s===s))return;
  try{
    await sp(`/api/v3/ticker/24hr?symbol=${s}USDT`)
  }catch(e){
    alert(s+' was not found on Binance, Coinbase, OKX, Bybit or Kraken.');
    return
  }
  saveList([...A.map(a=>[a.s,a.n,a.a]),[s,s,.12]]);
  $('na').value='';
  loadAll()
};
$('rs').onclick=()=>{
  saveList(DEF);
  loadAll()
};
$('ghr').value=(CFG.gh||{}).repo||'';
$('ghb').value=(CFG.gh||{}).br||'';
$('ght').value=(CFG.gh||{}).tok||'';
$('ghp').checked=!!CFG.syncPos;
$('ghx').checked=!!(CFG.gh||{}).run;
$('ghs').onclick=async()=>{
  CFG.gh={repo:$('ghr').value.trim(),br:$('ghb').value.trim()||'main',tok:$('ght').value.trim(),run:$('ghx').checked};
  CFG.syncPos=$('ghp').checked;
  cfgSave();
  await ghDo()
};
const PT=new Map();
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    ofStop();
    saveNow()
  }else{
    const x=AN[SEL];
    if(x)ofAttach(x.a);
    if(!HEADLESS&&Date.now()-LASTOK>6e4)loadAll();
    if(CFG.sy&&CFG.sy.on)syncNow()
  }
});
addEventListener('pagehide',()=>saveNow());
document.addEventListener('pointerdown',e=>{
  const id=e.target.id;
  if(id!=='cv'&&id!=='axz'&&id!=='ofc'&&id!=='vc')return;
  PT.set(e.pointerId,{x:e.clientX,y:e.clientY,id,mv:0});
  try{
    e.target.setPointerCapture(e.pointerId)
  }catch(_){
  }
});
document.addEventListener('pointermove',e=>{
  const p=PT.get(e.pointerId);
  if(!p){
    if(e.pointerType==='mouse'&&e.target.id==='cv')xhAt(e,false);
    else if(e.pointerType==='mouse'&&(e.target.id==='ofc'||e.target.id==='vc'))setXH(e);
    return
  }
  const dx=e.clientX-p.x,dy=e.clientY-p.y;
  p.mv=(p.mv||0)+Math.abs(dx)+Math.abs(dy);
  if(PT.size===2){
    const o=[...PT.entries()].find(([k])=>k!==e.pointerId)[1],bx=Math.max(24,Math.abs(p.x-o.x)),by=Math.max(24,Math.abs(p.y-o.y));
    p.x=e.clientX;
    p.y=e.clientY;
    VW.n*=bx/Math.max(24,Math.abs(p.x-o.x));
    VW.pz*=Math.max(24,Math.abs(p.y-o.y))/by;
    redraw();
    return
  }
  p.x=e.clientX;
  p.y=e.clientY;
  const c=$(p.id==='ofc'||p.id==='vc'?p.id:'cv');
  if(!c)return;
  if(p.id==='axz')VW.pz*=Math.exp(-dy/150);
  else{
    VW.off+=dx/((c.clientWidth-76)/VW.n);
    if(p.id!=='ofc'&&p.id!=='vc')VW.pc+=dy/c.clientHeight/VW.pz
  }
  redraw()
});
const pend=e=>{
  const p=PT.get(e.pointerId);
  PT.delete(e.pointerId);
  if(e.type==='pointerup'&&p&&p.id==='cv'&&(p.mv||0)<8&&PT.size===0)xhAt(e,true);
  else if(e.type==='pointerup'&&p&&(p.id==='ofc'||p.id==='vc')&&(p.mv||0)<8&&PT.size===0)setXH(e,1)
};
document.addEventListener('pointerout',e=>{
  if(e.pointerType==='mouse'&&e.target.id==='cv'&&CXH&&!CXH.lock){
    CXH=null;
    xhDraw()
  }
});
document.addEventListener('pointerup',pend);
document.addEventListener('pointercancel',pend);
document.addEventListener('wheel',e=>{
  const id=e.target.id;
  if(id!=='cv'&&id!=='axz'&&id!=='ofc'&&id!=='vc')return;
  e.preventDefault();
  const k=e.deltaY>0?1.12:1/1.12;
  if(id==='axz'||e.shiftKey)VW.pz/=k;
  else VW.n*=k;
  redraw()
},{passive:false});
$('evt').value=evList().map(q=>q.d+'|'+q.n).join('\n');
$('rf').onclick=loadAll;
let RZT=0;
addEventListener('resize',()=>{
  clearTimeout(RZT);
  RZT=setTimeout(()=>{
    const x=AN[SEL];
    if(x){
      drawChart(x);
      drawOF(x);
      drawVC(x);
      drawLQ(x)
    }
    drawHC('hcvd');
    drawHC('hcvc');
    drawPF()
  },200)
});
function srvHtml(){
  if(!SRV)return'<div class="card mu"><b>Server loop:</b> not connected yet. In Settings > Sync to server, enter your repo and token, tap <i>Install / update server workflows</i>, then start <i>Server loop</i> once in the GitHub Actions tab. Signals then keep being scored and alerts keep firing while this page is closed.</div>';
  const L=SRV.L,age=(Date.now()-new Date(L.updated))/36e5,rows=Object.keys(L.assets||{}).map(s=>{
    const o=L.assets[s],g=o.G||{},lv=o.live||{};
    return`<tr><td>${s}</td><td>${g.ST?sgp(g.ST.s):'-'}</td><td>${g.MT?sgp(g.MT.s):'-'}</td><td>${lv.ST||'-'}</td><td>${lv.MT||'-'}</td><td>${lv.LT||'-'}</td></tr>`
  }).join('');
  return`<div class="card sc"><h2>Server loop</h2><div class="mu" style="margin-bottom:6px">Last run ${new Date(L.updated).toLocaleString()}${L.source?' on '+({vps:'your EU server',github:'GitHub (US)',local:'a local computer'}[L.source]||L.source):''}${L.cov?' · derivatives data for '+L.cov.deriv+' of '+L.cov.n+' coins'+(L.cov.fund!=null?' (funding '+L.cov.fund+', open interest '+L.cov.oi+', long/short '+L.cov.ls+')':'')+(L.cov.spotFb?' · '+L.cov.spotFb+' coin(s) priced from a fallback exchange':''):''}${L.sync&&L.sync.keys?' · uses your synced settings':L.sync&&L.sync.error?' · <span class="dn">synced settings not readable ('+L.sync.error+')</span>':''} (${age<1?Math.round(age*60)+' min':age.toFixed(1)+' h'} ago)${age>3?' — <span class="dn">stale, check the Action</span>':''}${L.errors&&L.errors.length?' · '+L.errors.length+' asset error(s)':''}. Scoring history and tuned thresholds on this page come from the server state.</div><table><tr><th>Asset</th><th>G-ST</th><th>G-MT</th><th>Live ST</th><th>Live MT</th><th>Live LT</th></tr>${rows}</table></div>`
}
function stTick(){
  const e=$('st');
  if(!e||!LASTOK||LOADING)return;
  const m=(Date.now()-LASTOK)/6e4;
  if(m>3){
    e.classList.add('stale');
    e.textContent='Data is '+Math.round(m)+' min old — tap Refresh'
  }
}
async function boot(){
  await srvLoad();
  if(HEADLESS){
    try{
      syInboxApply()
    }catch(e){
    }
    window.__CID={done:false};
    try{
      await loadAll()
    }catch(e){
      console.error(e)
    }
    saveNow();
    let d=null;
    try{
      d=cidExport()
    }catch(e){
      d={error:String(e)}
    }
    window.__CID={done:true,data:d};
    return
  }
  setView(VIEW,true);
  if((CFG.xf||[]).length)xfLoad();
  lqStart();
  loadAll();
  setInterval(()=>{
    if(!document.hidden)loadAll()
  },6e4);
  setInterval(stTick,3e4);
  if(CFG.sy&&CFG.sy.on){
    syncNow();
    setInterval(()=>{
      if(!document.hidden)syncNow()
    },3e5)
  }
  uiSyncInit();
  uiWorkflowsInit();
  histLoad().then(()=>{
    try{
      render()
    }catch(e){
    }
  })
}
boot();
if(!HEADLESS&&'serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{
});

// ===== device sync: settings panel =====
const DEVN=()=>{
  const u=(typeof navigator!=='undefined'&&navigator.userAgent)||'';
  return /iPhone/.test(u)?'iPhone':/iPad|Macintosh.*Mobile/.test(u)||(/Macintosh/.test(u)&&typeof navigator!=='undefined'&&navigator.maxTouchPoints>1)?'iPad':/Android/.test(u)?'Android':/Windows/.test(u)?'Windows PC':/Mac/.test(u)?'Mac':'device'
};
function uiSyncStatus(){
  const e=$('sys');
  if(!e)return;
  const S=CFG.sy;
  if(!S||!S.on){
    e.innerHTML='Sync is off on this device.';
    return
  }
  if(SY.st==='error'){
    e.innerHTML='<span class="dn">Sync problem: '+SY.err+'</span>';
    return
  }
  e.innerHTML=SY.t?`Synced ${new Date(SY.t).toLocaleTimeString()} as <b>${S.dev}</b>${SY.from&&SY.from!==S.dev?' · latest shared change came from '+SY.from:''}${SY.last&&SY.last.length?' · just updated: '+SY.last.join(', '):''}${S.inbox?' · history handed to the server '+new Date(S.inbox).toLocaleDateString():''}`:'Syncing…'
}
function uiSynced(keys){
  ['gk','nt','ntl'].forEach(k=>{
    if(keys.includes(k)){
      const el={gk:'gk',nt:'nt',ntl:'ntl'}[k],v=CFG[k];
      if($(el)){
        if(k==='ntl')$(el).checked=!!v;
        else $(el).value=v||''
      }
    }
  });
  if(keys.includes('gh')){
    $('ghr').value=(CFG.gh||{}).repo||'';
    $('ghb').value=(CFG.gh||{}).br||'';
    $('ght').value=(CFG.gh||{}).tok||'';
    $('ghx').checked=!!(CFG.gh||{}).run
  }
  if(keys.includes('events'))$('evt').value=evList().map(q=>q.d+'|'+q.n).join('\n');
  if(keys.includes('alt'))document.querySelectorAll('[data-alt]').forEach(b=>{
    b.checked=altOn(b.dataset.alt)
  });
  if(keys.includes('list')){
    if(!A.some(a=>a.s===SEL))SEL=A[0].s;
    loadAll()
  }else render()
}
function uiSyncInit(){
  if(!$('syp'))return;
  $('syd').value=(CFG.sy&&CFG.sy.dev)||DEVN();
  $('syt').checked=!(CFG.sy&&CFG.sy.tok===false);
  if(CFG.sy&&CFG.sy.pass)$('syp').value=CFG.sy.pass;
  const run=async(fn,label)=>{
    const st=$('sys');
    if(st)st.textContent=label;
    try{
      await fn()
    }catch(e){
      SY.st='error';
      SY.err=String((e&&e.message)||e)
    }
    uiSyncStatus()
  };
  $('syon').onclick=()=>run(async()=>{
    CFG.gh=CFG.gh||{};
    if($('ghr').value.trim())CFG.gh.repo=$('ghr').value.trim();
    if($('ght').value.trim())CFG.gh.tok=$('ght').value.trim();
    CFG.gh.br=$('ghb').value.trim()||CFG.gh.br||'main';
    if(!CFG.gh.repo||!CFG.gh.tok)throw new Error('fill in owner/repo and the token under "Sync to server (GitHub)" first');
    await syEnable($('syp').value,$('syd').value.trim()||DEVN(),$('syt').checked)
  },'Encrypting and saving your settings…');
  $('syjoin').onclick=()=>run(async()=>{
    if($('ghr').value.trim()){
      CFG.gh=Object.assign({},CFG.gh||{},{repo:$('ghr').value.trim(),br:$('ghb').value.trim()||'main'});
      if($('ght').value.trim())CFG.gh.tok=$('ght').value.trim()
    }
    await syJoin($('syp').value,$('syd').value.trim()||DEVN())
  },'Loading your settings…');
  if($('syjk'))$('syjk').onclick=()=>run(async()=>{
    if($('ghr').value.trim()){
      CFG.gh=Object.assign({},CFG.gh||{},{repo:$('ghr').value.trim(),br:$('ghb').value.trim()||'main'});
      if($('ght').value.trim())CFG.gh.tok=$('ght').value.trim()
    }
    await syJoin($('syp').value,$('syd').value.trim()||DEVN(),true)
  },'Joining and sharing this device\'s coins and positions…');
  $('syoff').onclick=()=>{
    syOff();
    uiSyncStatus()
  };
  $('syh').onclick=()=>run(async()=>{
    if(!(await syInbox()))throw new Error('nothing to send, or no token on this device')
  },'Sending this device\'s history…');
  uiSyncStatus()
}

// ===== install / update the GitHub workflows from setup/workflows/ (the web upload cannot add the hidden .github folder) =====
async function ghWorkflows(){
  const g=CFG.gh||{};
  if(!g.repo||!g.tok)throw new Error('fill in owner/repo and the token first');
  const br=g.br||'main',hd={Authorization:'Bearer '+g.tok,Accept:'application/vnd.github+json'},api=p=>`https://api.github.com/repos/${g.repo}/contents/${p}`,out=[];
  for(const f of['loop.yml','test.yml']){
    const s=await fetch(api('setup/workflows/'+f)+'?ref='+encodeURIComponent(br),{headers:hd});
    if(!s.ok)throw new Error('setup/workflows/'+f+' is not in the repo yet - upload the v5 files first');
    const src=String((await s.json()).content||'').replace(/\s/g,'');
    const d=await fetch(api('.github/workflows/'+f)+'?ref='+encodeURIComponent(br),{headers:hd});
    let sha=null,cur='';
    if(d.ok){
      const j=await d.json();
      sha=j.sha;
      cur=String(j.content||'').replace(/\s/g,'')
    }
    if(cur===src){
      out.push(f+' up to date');
      continue
    }
    const body={message:'Install workflow '+f,content:src,branch:br};
    if(sha)body.sha=sha;
    const put=await fetch(api('.github/workflows/'+f),{method:'PUT',headers:hd,body:JSON.stringify(body)});
    if(!put.ok)throw new Error('GitHub '+put.status+(put.status===403||put.status===404||put.status===422?' - the token needs "Workflows: Read and write"':''));
    out.push(f+(sha?' updated':' installed'))
  }
  return out.join(', ')
}
function uiWorkflowsInit(){
  const b=$('ghw');
  if(!b)return;
  b.onclick=async()=>{
    const st=$('gst');
    CFG.gh=Object.assign({},CFG.gh||{},{repo:$('ghr').value.trim()||(CFG.gh||{}).repo,br:$('ghb').value.trim()||(CFG.gh||{}).br||'main',tok:$('ght').value.trim()||(CFG.gh||{}).tok});
    cfgSave();
    if(st)st.textContent='Installing workflows…';
    try{
      const r=await ghWorkflows();
      if(st)st.textContent='Workflows: '+r+'. Next: Actions tab > Server loop > Run workflow.'
    }catch(e){
      if(st)st.textContent='Workflows not installed: '+((e&&e.message)||e)
    }
  }
}

// ===== views: Decisions · Coin · X feed · Model · Settings =====
let VIEW=(typeof CFG!=='undefined'&&CFG.view)||'decide';
const VIEWS=['decide','coin','xfeed','model','set'];
function setView(v,quiet){
  if(!VIEWS.includes(v))v='decide';
  VIEW=v;
  CFG.view=v;
  try{
    localStorage.setItem('cid_cfg',JSON.stringify(CFG))
  }catch(e){
  }
  const b=document.body;
  if(b){
    if(b.dataset)b.dataset.page=v;
    if(b.classList)b.classList.toggle('advon',!!CFG.advx)
  }
  document.querySelectorAll('nav [data-view]').forEach(e=>e.classList.toggle('on',e.dataset.view===v));
  if(v==='set'){
    const s=$('set');
    if(s)s.open=true
  }
  if(!quiet){
    render();
    if(typeof scrollTo==='function')try{
      scrollTo(0,0)
    }catch(e){
    }
  }
}
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const mxPill=(a,small)=>`<span class="pill" style="background:${MXCOL[a]};color:#0e1420;font-weight:600;${small?'font-size:11px;padding:1px 6px;min-width:0':''}">${MXREC[a]}</span>`;
const mxHz=()=>CFG.mxh||'MT';
const pct=v=>v==null?'–':Math.round(v*100)+'%';

// ----- the matrix chart (SVG, so it is sharp on iPad/iPhone and every coin is tappable)
function mxSvg(hz){
  const W_=640,H_=450,P={l:48,r:18,t:18,b:44},iw=W_-P.l-P.r,ih=H_-P.t-P.b,X=v=>P.l+(cl_(v,-1,1)+1)/2*iw,Y=v=>P.t+(1-cl_(v,-1,1))/2*ih,t=mxTh(hz);
  const xb=[-1,-t.tx,t.tx,1],yb=[-1,-t.ty,t.ty,1];
  let s=`<svg viewBox="0 0 ${W_} ${H_}" width="100%" style="max-width:780px;display:block;margin:0 auto;font-family:system-ui,sans-serif" role="img" aria-label="Action matrix, ${MXH[hz].lab}">`;
  for(let i=0;i<3;i++)for(let j=0;j<3;j++){
    const x0=xb[i],x1=xb[i+1],y0=yb[j],y1=yb[j+1],a=mxCls((x0+x1)/2,(y0+y1)/2,t);
    s+=`<rect x="${X(x0)}" y="${Y(y1)}" width="${X(x1)-X(x0)}" height="${Y(y0)-Y(y1)}" fill="${MXCOL[a]}" fill-opacity="${a==='HOLD'?.06:.13}" stroke="#25314a"/>`;
    s+=`<text x="${X(x0)+6}" y="${Y(y1)+15}" font-size="11" fill="${MXCOL[a]}" fill-opacity=".9" font-weight="600">${MXREC[a].toUpperCase()}</text>`
  }
  s+=`<line x1="${X(0)}" y1="${P.t}" x2="${X(0)}" y2="${H_-P.b}" stroke="#3a4766" stroke-dasharray="3 4"/><line x1="${P.l}" y1="${Y(0)}" x2="${W_-P.r}" y2="${Y(0)}" stroke="#3a4766" stroke-dasharray="3 4"/>`;
  s+=`<text x="${P.l}" y="${H_-12}" font-size="11" fill="#8e9bb3">◀ downtrend</text><text x="${W_-P.r}" y="${H_-12}" font-size="11" fill="#8e9bb3" text-anchor="end">uptrend ▶</text><text x="${(P.l+W_-P.r)/2}" y="${H_-12}" font-size="12" fill="#e9edf5" text-anchor="middle">Trend</text>`;
  s+=`<text transform="translate(16 ${(P.t+H_-P.b)/2}) rotate(-90)" font-size="12" fill="#e9edf5" text-anchor="middle">Momentum / breakout</text><text x="${P.l-6}" y="${P.t+10}" font-size="10" fill="#8e9bb3" text-anchor="end">strong</text><text x="${P.l-6}" y="${H_-P.b}" font-size="10" fill="#8e9bb3" text-anchor="end">falling</text>`;
  const pts=[];
  for(const a of A){
    const P_=MX[a.s]&&MX[a.s][hz];
    if(!P_)continue;
    const M=MXC[a.s],n=M?M.c.length:0,tr=[];
    if(M&&P_.core)for(const k of MXH[hz].trail){
      const i=n-1-k,x=M.core[hz].x[i],y=M.core[hz].y[i];
      if(x!=null&&y!=null)tr.push([cl_(x+(P_.x-P_.cx),-1,1),cl_(y+(P_.y-P_.cy),-1,1)])
    }
    pts.push({s:a.s,P:P_,tr})
  }
  for(const q of pts)if(q.tr.length){
    const pl=[...q.tr,[q.P.x,q.P.y]].map(([x,y])=>X(x).toFixed(1)+','+Y(y).toFixed(1)).join(' ');
    s+=`<polyline points="${pl}" fill="none" stroke="${MXCOL[q.P.a]}" stroke-opacity=".55" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    q.tr.forEach(([x,y],k)=>{
      s+=`<circle cx="${X(x)}" cy="${Y(y)}" r="${2+k*.4}" fill="${MXCOL[q.P.a]}" fill-opacity=".45"/>`
    })
  }
  const used=[];
  for(const q of pts.sort((a,b)=>b.P.y-a.P.y)){
    const cx=X(q.P.x),cy=Y(q.P.y);
    let ly=cy+4;
    for(let k=0;k<6&&used.some(u=>Math.abs(u.x-cx)<60&&Math.abs(u.y-ly)<13);k++)ly+=13*(k%2?-(k+1):(k+1));
    used.push({x:cx,y:ly});
    const st=mxSince(q.s,hz,q.P.a);
    s+=`<g data-s="${q.s}" data-open="1" style="cursor:pointer"><title>${q.s}: ${MXREC[q.P.a]} · trend ${q.P.x.toFixed(2)} · momentum ${q.P.y.toFixed(2)}${st?' · since '+new Date(st).toLocaleDateString():''} (tap for the report)</title><circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/><circle cx="${cx}" cy="${cy}" r="7.5" fill="${MXCOL[q.P.a]}" stroke="#0e1420" stroke-width="2"/><text x="${cx+11}" y="${ly}" font-size="12" font-weight="600" fill="#e9edf5">${q.s}</text></g>`
  }
  return s+'</svg>'
}
function mxCard(){
  const hz=mxHz(),B=MXB.res[hz],T=(ST_.mx&&ST_.mx.tune&&ST_.mx.tune[hz])||{},L=mxLive(null,hz);
  if(!Object.keys(MX).length)return'<div class="card mu">Action matrix: loading market data…</div>';
  const rows=A.filter(a=>MX[a.s]&&MX[a.s][hz]).map(a=>({a,P:MX[a.s][hz]})).sort((p,q)=>(q.P.x+q.P.y)-(p.P.x+p.P.y)).map(({a,P:P_})=>{
    const b=B&&B.per[a.s]&&B.per[a.s].by[P_.a],lv=mxLive(a.s,hz),st=mxSince(a.s,hz,P_.a);
    return`<tr class="r" data-s="${a.s}" data-open="1"><td>${a.s}</td><td>${mxPill(P_.a)}</td><td class="n ${cs(P_.x)}">${P_.x>=0?'+':''}${P_.x.toFixed(2)}</td><td class="n ${cs(P_.y)}">${P_.y>=0?'+':''}${P_.y.toFixed(2)}</td><td class="mu">${st?new Date(st).toLocaleDateString([],{month:'short',day:'numeric'}):'new'}</td><td class="n">${b&&b.n>=3?pct(b.hit)+' <span class="mu">(n='+b.n+')</span>':'<span class="mu">–</span>'}</td><td class="n">${lv?Math.round(lv.q)+'/100 <span class="mu">(n='+lv.n+')</span>':'<span class="mu">pending</span>'}</td></tr>`
  }).join('');
  const btn=k=>`<button data-mxh="${k}" class="${k===hz?'on':''}">${MXH[k].lab} · ${MXH[k].per}</button>`;
  return`<div class="card" id="mxcard"><div class="hd" style="margin:0 0 6px"><h2 style="margin:0">Action matrix</h2><div class="tabs" style="margin:0">${btn('ST')}${btn('MT')}${btn('LT')}</div></div>
<div class="mu" style="margin-bottom:6px">Every coin is placed by the combined result of all indicators for this horizon: <b>trend</b> (moving averages, range position, G indicator, valuation and context) to the right, <b>momentum and breakout pressure</b> (momentum, buying vs selling, breakouts, derivatives, patterns and failed auctions) to the top. The dashed tail shows where it came from. Tap a coin for its report.</div>
${mxSvg(hz)}
<div class="lg" style="justify-content:center">${MXA.map(a=>`<span><i style="background:${MXCOL[a]};height:9px;width:9px;border-radius:50%"></i>${MXREC[a]}</span>`).join('')}</div>
<div class="sc"><table style="margin-top:8px"><tr><th>Coin</th><th>Recommendation</th><th>Trend</th><th>Momentum</th><th>Since</th><th>Backtest: this call right</th><th>Live score</th></tr>${rows}</table></div>
<div class="mu" style="margin-top:6px">Matrix quality, ${MXH[hz].lab.toLowerCase()}: ${B&&B.score!=null?`<b>${B.score}/100</b> out-of-sample over the last 12 months (${B.os.n} calls · accumulate calls right ${pct(B.os.upHit)} · trim/sell calls right ${pct(B.os.dnHit)})`:'backtest needs more history'} · live ${L?Math.round(L.q)+'/100 over '+L.n+' checked calls':'results start after '+MXH[hz].H+' days'} · grid ${mxThSrc(hz)} (trend ±${mxTh(hz).tx}, momentum ±${mxTh(hz).ty}).</div></div>`
}
// ----- analyst summary across coins (Decisions view)
function ansCard(){
  if(!Object.keys(MX).length)return'';
  const by=hz=>{
    const g={BREAKOUT:[],BUY:[],HOLD:[],TRIM:[],SELL:[]};
    A.forEach(a=>{
      const P_=MX[a.s]&&MX[a.s][hz];
      if(P_)g[P_.a].push(a.s)
    });
    const acc=[...g.BREAKOUT.map(s=>s+' (breakout)'),...g.BUY];
    return`<div class="k"><b>${MXH[hz].lab} · ${MXH[hz].per}</b><div><span class="up">Accumulate:</span> ${acc.join(', ')||'–'}</div><div><span class="mu">Hold:</span> ${g.HOLD.join(', ')||'–'}</div><div><span style="color:var(--go)">Trim:</span> ${g.TRIM.join(', ')||'–'}</div><div><span class="dn">Sell:</span> ${g.SELL.join(', ')||'–'}</div><div class="mu" style="margin-top:4px">${(()=>{
      const B=MXB.res[hz],L=mxLive(null,hz);
      return'Track record: backtest '+(B&&B.score!=null?B.score+'/100':'n/a')+' · live '+(L?Math.round(L.q)+'/100 (n='+L.n+')':'pending')
    })()}</div></div>`
  };
  const rows=A.filter(a=>MX[a.s]).map(a=>`<tr class="r" data-s="${a.s}" data-open="1"><td>${a.s}</td>${['ST','MT','LT'].map(hz=>{
    const P_=MX[a.s][hz];
    return`<td>${P_?mxPill(P_.a,1):'–'}</td>`
  }).join('')}<td class="n">${f(AN[a.s]?AN[a.s].p:XD[a.s]&&XD[a.s].p)}</td></tr>`).join('');
  return`<div class="card"><h2>Analyst summary: what to accumulate, hold, trim or sell</h2><div class="g">${by('ST')}${by('MT')}${by('LT')}</div><div class="sc"><table style="margin-top:8px"><tr><th>Coin</th><th>Short term</th><th>Medium term</th><th>Long term</th><th>Price</th></tr>${rows}</table></div><div class="mu" style="margin-top:6px">Tap a coin for its full analyst report with entry, stop and target levels. Model output from public data; not financial advice.</div></div>`
}
// ----- per-coin analyst report (Coin view + download)
const DRV={sE:'price vs its 20-day average',votes:'moving-average structure (50/100/200)',dp20:'position in the 20-day range',dp55:'position in the 55-day range',m7:'7-day momentum',m30:'30-day momentum',m90:'90-day momentum',f7:'aggressive buying vs selling (7 days)',f30:'aggressive buying vs selling (30 days)',gS:'G indicator (short term)',gM:'G indicator (medium term)',b20:'20-day breakout',b55:'55-day breakout',b90:'90-day breakout',slope:'direction of the 200-day average',ext:'stretch above the 200-day average',val:'volume-profile value area',vw:'weekly VWAP',avw:'anchored VWAP',ctx:'market context (sentiment, stablecoins, breadth)',chain:'on-chain activity',q200:'200-week valuation',mvrv:'on-chain valuation (MVRV)',fund:'funding rate (crowding)',oi:'open interest',book:'order book',top:'top-trader positioning',crowd:'crowd positioning',basis:'futures premium',lev:'leverage',sfp4:'failed-auction setup (4h)',sfph:'failed-auction setup (1h)',sfp1:'failed-auction setup (daily)',pat4:'chart pattern (4h)',pat1:'chart pattern (daily)',hc:'Bitcoin halving cycle timing'};
function anDrivers(P_,hz){
  const L=[],S=MXS[hz],bx=.3*P_.ex.cov,by=.35*P_.ey.cov,F=P_.F||{};
  if(P_.core){
    const sw=a=>sum(a.filter(([k])=>F[k]!=null).map(([,w])=>w))||1,wx=sw(S.x),wy=sw(S.y);
    S.x.forEach(([k,w])=>{
      if(F[k]!=null)L.push({k,c:(1-bx)*w/wx*F[k],ax:'trend'})
    });
    S.y.forEach(([k,w])=>{
      if(F[k]!=null)L.push({k,c:(1-by)*w/wy*F[k],ax:'momentum'})
    });
    S.ya.forEach(([k,w])=>{
      if(F[k])L.push({k,c:(1-by)*w*F[k],ax:'momentum'})
    })
  }
  const ex=P_.ex.L,ey=P_.ey.L,tx=sum(ex.map(q=>q.w))||1,ty=sum(ey.map(q=>q.w))||1;
  ex.forEach(q=>L.push({k:q.k,c:bx*q.w/tx*q.v,ax:'trend'}));
  ey.forEach(q=>L.push({k:q.k,c:by*q.w/ty*q.v,ax:'momentum'}));
  const lab=q=>`${DRV[q.k]||q.k} <span class="mu">(${q.ax})</span>`;
  return{pro:L.filter(q=>q.c>.02).sort((a,b)=>b.c-a.c).slice(0,3).map(lab),con:L.filter(q=>q.c<-.02).sort((a,b)=>a.c-b.c).slice(0,3).map(lab)}
}
function anWhy(P_){
  const t=P_.th,a=P_.a;
  if(a==='BREAKOUT')return P_.x>t.tx?'Trend up and momentum strong: a breakout or trend continuation.':'Momentum is breaking out of a sideways range.';
  if(a==='BUY')return'Trend up while momentum has cooled: a pullback inside an uptrend.';
  if(a==='HOLD')return P_.x<-t.tx?'Trend still down, but momentum has turned up: possible bottoming, not confirmed yet.':'No clear trend and no strong momentum.';
  if(a==='TRIM')return P_.x<-t.tx?'Trend down and bounces are weak.':'Sideways with momentum turning down.';
  return'Trend down and momentum falling.'
}
function anLevels(x,hz){
  const p=x.p,at=x.atr,s=x.sup,r=x.res,q=LTQ[x.a.s];
  if(hz==='ST'){
    const S=s[0]?s[0].v:p-1.5*at,R=r[0]?r[0].v:p+1.5*at;
    return{S,R,T2:r[1]?r[1].v:R+at,lo:S-.5*at,hi:S+.25*at,stop:S-.5*at}
  }
  if(hz==='MT'){
    const S=s[1]?s[1].v:(s[0]?s[0].v:p-2.5*at),R=r[1]?r[1].v:(r[0]?r[0].v:p+2.5*at);
    return{S,R,T2:r[2]?r[2].v:R+2*at,lo:S-.5*at,hi:(s[0]?s[0].v:S+at),stop:S-.75*at}
  }
  const c=[x.m[200],q&&q.ma,q&&q.vals&&q.vals[1]].filter(v=>v!=null&&v<p),S=c.length?Math.max(...c):(q&&q.vals?q.vals[0]:p*.75),R=q&&q.vals&&q.vals[3]>p?q.vals[3]:Math.max(x.hi||p*1.3,p*1.15);
  return{S,R,T2:q&&q.vals&&q.vals[4]>R?q.vals[4]:R*1.2,lo:S,hi:Math.min(p,S*1.08),stop:S*.9}
}
function anPlan(x,hz,a){
  const L=anLevels(x,hz),cl=MXH[hz].close;
  return{BREAKOUT:`Buy strength in small steps: a ${cl} above ${f(L.R)} confirms the breakout; add on a retest of that level. Invalidation below ${f(L.stop)}. Next target ${f(L.T2)}.`,
    BUY:`Accumulate in 2–3 tranches between ${f(Math.min(L.lo,L.hi))} and ${f(Math.max(L.lo,L.hi))}. Invalidation below ${f(L.stop)}. First target ${f(L.R)}.`,
    HOLD:`Keep existing holdings; no new buying for now. Buy only after a ${cl} above ${f(L.R)}; reduce on a ${cl} below ${f(L.S)}.`,
    TRIM:`Take 20–30% off into strength near ${f(L.R)}. Keep the rest with a stop below ${f(L.stop)}. Re-add only after a ${cl} above ${f(L.R)}.`,
    SELL:`Sell most of the position or stay out. Re-entry only after a ${cl} back above ${f(L.R)}. Next support ${f(L.S)}.`}[a]
}
function anConf(P_,hz,s){
  const t=P_.th,ds=[Math.abs(P_.x-t.tx),Math.abs(P_.x+t.tx),Math.abs(P_.y-t.ty),Math.abs(P_.y+t.ty)],m=Math.min(...ds),B=MXB.res[hz],b=B&&B.os&&B.os.by[P_.a],lv=mxLive(s,hz,P_.a);
  let c=48+34*Math.min(1,m/.3);
  if(b&&b.n>=10)c=(c*10+b.hit*100*b.n)/(10+b.n);
  if(lv&&lv.n>=6)c=(c*6+lv.hit*100*lv.n)/(6+lv.n);
  return Math.round(cl_(c,35,90))
}
function anTrack(s,hz,a){
  const B=MXB.res[hz],b=B&&B.per[s]&&B.per[s].by[a],bp=B&&B.os&&B.os.by[a],lv=mxLive(s,hz,a),la=mxLive(s,hz),H=MXH[hz].H;
  const bt=b&&b.n>=3?`${MXREC[a]} calls on ${s} were right ${pct(b.hit)} of the time (n=${b.n}, avg ${pc(b.avg*100)} after ${H} days)`:bp&&bp.n>=5?`${MXREC[a]} calls on all coins were right ${pct(bp.hit)} (n=${bp.n}, avg ${pc(bp.avg*100)} after ${H} days)`:'not enough history for this call yet';
  return`Backtest, last 12 months (unseen data): ${bt}.<br>Live: ${lv?`${Math.round(lv.hit*lv.n)} of ${lv.n} ${MXREC[a].toLowerCase()} calls right`:'no checked calls of this type yet'}${la?` · all ${s} calls ${Math.round(la.q)}/100 (n=${la.n})`:` · first results after ${H} days`}.`
}
function anBody(a,x,plain){
  const R=MX[a.s];
  if(!R)return'<div class="mu">The analyst report appears after the first refresh.</div>';
  const d=advCompute(a,x),box=hz=>{
    const P_=R[hz],dr=anDrivers(P_,hz),li=l=>l.length?'<ul style="margin:2px 0 0;padding-left:18px">'+l.map(q=>`<li>${q}</li>`).join('')+'</ul>':'<div class="mu">nothing notable</div>';
    return`<div class="k" style="border-left:3px solid ${MXCOL[P_.a]}"><b>${MXH[hz].lab} · ${MXH[hz].per}</b><div style="margin:4px 0">${plain?'<b>'+MXREC[P_.a]+'</b>':mxPill(P_.a)} <span class="mu">confidence ${anConf(P_,hz,a.s)}%</span></div>${anConf(P_,hz,a.s)<45?'<div class="dn" style="font-size:13px">Low confidence: this type of call has not worked well recently. Prefer smaller size or wait for confirmation.</div>':''}<div>${anWhy(P_)} <span class="mu">(trend ${P_.x>=0?'+':''}${P_.x.toFixed(2)}, momentum ${P_.y>=0?'+':''}${P_.y.toFixed(2)})</span></div><div style="margin-top:6px"><b>What to do:</b> ${anPlan(x,hz,P_.a)}</div>${anPat(a,hz)}${anHcLine(a,hz)}<div style="margin-top:6px"><b>Supports</b>${li(dr.pro)}<b>Argues against</b>${li(dr.con)}</div><div class="mu" style="margin-top:6px">${anTrack(a.s,hz,P_.a)}</div></div>`
  };
  return`<div class="big" style="font-size:19px;margin:4px 0 10px">Short term: ${MXREC[R.ST.a]} · Medium term: ${MXREC[R.MT.a]} · Long term: ${MXREC[R.LT.a]}</div><div class="g">${box('ST')}${box('MT')}${box('LT')}</div>${anHc(a,plain)}
<div class="k" style="margin-top:10px"><b>Risk</b> ${d.rl} (${d.rk}/10): ${d.rwhy.join('; ')||'calm conditions'}. Position size: ${d.size}.${d.evNote?' '+d.evNote:''}</div>
<div class="mu" style="margin-top:8px">Generated by the dashboard's own model from price, volume, derivatives, on-chain and sentiment data. Every recommendation is logged, checked after its hold period (5, 20 and 90 days) and fed back into the matrix grid. General information, not personal financial advice.</div>`
}
// Chart pattern line in the analyst report: short term reads the 4-hour chart, medium daily, long weekly.
const ANPTF={ST:'4h',MT:'1d',LT:'1w'};
function anPat(a,hz){
  const tf=ANPTF[hz],p=patBest(a.s,tf);
  if(!p||p.quality<50||p.state==='forming')return'';
  const sg=Math.sign(patScore(p)||0);
  return`<div style="margin-top:6px"><b>Chart pattern (${TFL[tf]}):</b> <span class="${sg>0?'up':sg<0?'dn':''}">${esc(p.name)} · ${patLbl(p)}</span>. ${patRead(p,tf)}</div>`
}
// ----- chart patterns across all coins (Decisions view)
const ptBadge=p=>{
  if(!p||p.quality<50)return'<span class="mu">–</span>';
  const sg=Math.sign(patScore(p)||0),live=['breakout','retest','held','failed','lower','upper','about'].includes(p.state);
  return`<span class="${sg>0?'up':sg<0?'dn':''}" style="${live?'font-weight:600':''}">${esc(p.name)}</span><br><span class="mu">${patLbl(p)} · ${p.quality}</span>`
};
function ptrCard(){
  if(!Object.keys(PAT).length)return'';
  const rows=A.filter(a=>PAT[a.s]).map(a=>`<tr data-s="${a.s}" data-open="1" style="cursor:pointer"><td><b>${a.s}</b></td>${['4h','1d','1w'].map(iv=>`<td style="text-align:left">${ptBadge(patBest(a.s,iv))}</td>`).join('')}</tr>`).join('');
  const live=[];
  A.forEach(a=>['4h','1d','1w'].forEach(iv=>{
    const p=patBest(a.s,iv);
    if(p&&p.quality>=60&&['breakout','retest','held','failed'].includes(p.state))live.push({a,iv,p})
  }));
  live.sort((x,y)=>({held:0,failed:1,retest:2,breakout:3}[x.p.state]-{held:0,failed:1,retest:2,breakout:3}[y.p.state])||y.p.quality-x.p.quality);
  const li=live.slice(0,6).map(({a,iv,p})=>`<li><b>${a.s}</b> ${TFL[iv]}: ${patRead(p,iv)}</li>`).join('');
  return`<div class="card sc" id="ptrc"><h2>Chart patterns across your coins</h2>${li?`<ul style="margin:0 0 8px;padding-left:18px">${li}</ul>`:'<div class="mu" style="margin-bottom:6px">No breakout or retest in play right now.</div>'}<table><tr><th>Coin</th><th>4-hour</th><th>Daily</th><th>Weekly</th></tr>${rows}</table><div class="mu" style="margin-top:6px">Wedges, triangles, flags and trend channels, found automatically. Green points up, red down. Tap a coin to see the pattern on its chart. A pattern only counts after a close beyond its line; the retest decides whether it held or failed.</div></div>`
}
// ----- chart pattern track record (Model view)
function ptqCard(){
  const B=ST_.patbt;
  if(!B||!B.res)return'<div class="card sc" id="ptqc"><h2>Chart patterns: track record</h2><div class="mu">Calculated after the first full refresh.</div></div>';
  const R=B.res,ev=['breakout','held','rfail','bfail','lower','upper'],cell=(r,j)=>r?`${Math.round(r.hit[j]*100)}% <span class="mu">(${r.avg[j]>=0?'+':''}${(r.avg[j]*100).toFixed(1)}%)</span>`:'–';
  const tbl=tf=>`<tr><th colspan="6" style="text-align:left">${tf==='4h'?'4-hour':'Daily'} charts</th></tr>`+ev.map(e=>{
    const r=R[tf+'|all|'+e],fams=['wedge','triangle','flag','channel'].map(fm=>R[tf+'|'+fm+'|'+e]).map((q,k)=>q&&q.n>=8?`${['wedges','triangles','flags','channels'][k]} ${Math.round(q.hit[1]*100)}% (${q.n})`:null).filter(Boolean).join(' · ');
    return`<tr><td style="text-align:left">${PEVN[e][0].toUpperCase()+PEVN[e].slice(1)}</td><td class="n">${r?r.n:0}</td><td class="n">${cell(r,0)}</td><td class="n">${cell(r,1)}</td><td class="n">${r&&r.n>=8?(cl_(1+3*(r.hs[1]-.5),.25,1.5)).toFixed(2)+'×':'1.00× (too few)'}</td><td style="text-align:left" class="mu">${fams||'–'}</td></tr>`
  }).join('');
  return`<div class="card sc" id="ptqc"><h2>Chart patterns: track record and weighting</h2><table><tr><th style="text-align:left">Event</th><th>Cases</th><th>Right after short hold</th><th>Right after long hold</th><th>Weight in the model</th><th style="text-align:left">By pattern type (long hold)</th></tr>${tbl('4h')}${tbl('1d')}</table><div class="mu" style="margin-top:6px">Every pattern event on every coin's history (${B.n} events, ${B.coins} coins), found bar by bar with only the data available at that bar. "Right" means price moved the expected way: up after a bullish break or a held retest, against the break after a failure, up from channel support, down from channel resistance. Holds: 4-hour 1 and 5 days, daily 5 and 20 days; returns after 0.2% costs. The live pattern signal is multiplied by the weight shown (0.25× when such events usually failed, up to 1.5×). Updated daily ${new Date(B.t).toLocaleString()}.</div></div>`
}
function anCard(a,x){
  return`<div class="card" id="ancard"><div class="hd" style="margin:0 0 4px"><h2 style="margin:0">Crypto analyst report · ${esc(a.n)} (${a.s})</h2><span class="mu">${new Date().toLocaleDateString()} · ${f(x.p)} USDT <button data-rep="${a.s}" style="padding:2px 8px;font-size:12px">Download</button></span></div>${anBody(a,x,false)}</div>`
}
// ----- matrix track record and learning (Model view)
function mxqCard(){
  const row=hz=>{
    const B=MXB.res[hz],T=(ST_.mx&&ST_.mx.tune&&ST_.mx.tune[hz])||{},th_=mxTh(hz),by=B&&B.os?B.os.by:{};
    const cells=MXA.map(a=>{
      const b=by[a],lv=mxLive(null,hz,a);
      return`<td class="n">${b?pct(b.hit)+' <span class="mu">('+b.n+', '+pc(b.avg*100)+')</span>':'–'}<br><span class="mu">live ${lv?pct(lv.hit)+' ('+lv.n+')':'–'}</span></td>`
    }).join('');
    return`<tr><td><b>${MXH[hz].lab}</b><br><span class="mu">${MXH[hz].H}-day check</span></td><td class="n">${B&&B.score!=null?B.score+'/100':'–'}<br><span class="mu">IC ${B&&B.os?B.os.ic.toFixed(3):'–'} vs default grid ${B&&B.base?B.base.ic.toFixed(3):'–'}</span></td>${cells}<td>±${th_.tx} / ±${th_.ty}<br><span class="mu">${mxThSrc(hz)}${T.n?' · '+T.n+' live checks'+(T.icNew!=null?', learned '+T.icNew.toFixed(3)+' vs '+T.icBase.toFixed(3):''):''}</span></td></tr>`
  };
  return`<div class="card sc" id="mxq"><h2>Action matrix and analyst reports: track record and self-learning</h2><table><tr><th>Horizon</th><th>Quality (unseen 12 months)</th>${MXA.map(a=>`<th>${MXREC[a]}</th>`).join('')}<th>Grid (trend / momentum)</th></tr>${row('ST')}${row('MT')}${row('LT')}</table><div class="mu" style="margin-top:6px">Each cell: share of calls that were right in the backtest (number of calls, average move after the hold period), then the live result. A buy-type call is right when the price rose, a trim/sell call when it fell, and hold when no large move followed. The grid is chosen on all history before the last 12 months and scored on the last 12 months, which it has never seen. Live: every recommendation is logged, checked after 5, 20 or 90 days, and a new grid is adopted only if it beats the current one on the newest 30% of checked calls.</div></div>`
}
// ----- X feed view
function xfCard(){
  const hs=CFG.xf||[],D=XF.data,who=CFG.xfp||'',coin=CFG.xfc||'',mode=CFG.xfm||'person',age=D&&D.updated?(Date.now()-Date.parse(D.updated))/6e4:null;
  let posts=xfPosts(who||null,48).filter(p=>hs.some(h=>h.toLowerCase()===p.h.toLowerCase()));
  posts.forEach(p=>p.m=xfMentions(p.text||''));
  if(coin)posts=posts.filter(p=>p.m.includes(coin));
  const cnt={};
  posts.forEach(p=>p.m.forEach(s=>cnt[s]=(cnt[s]||0)+1));
  const hl=t=>{
    let o=esc(t).replace(/https?:\/\/\S+/g,u=>`<a href="${u.replace(/"/g,'')}" target="_blank" rel="noopener noreferrer">${u.length>40?u.slice(0,38)+'…':u}</a>`);
    for(const a of A)o=o.replace(new RegExp('(^|[^A-Za-z0-9>])(\\$?'+a.s+')(?![A-Za-z0-9])','g'),'$1<b style="color:var(--go)">$2</b>');
    return o
  };
  const ago=t=>{
    const m=(Date.now()-t)/6e4;
    return m<60?Math.round(m)+' min':m<1440?Math.round(m/60)+' h':Math.round(m/1440)+' d'
  };
  const post=p=>`<div class="k" style="margin-bottom:8px"><div class="mu"><b style="color:var(--tx)">${esc(p.name)}</b> @${esc(p.h)} · ${ago(p.ts)} ago · ${new Date(p.ts).toLocaleString([],{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}${p.m.length?' · '+p.m.map(s=>`<span class="pill" style="min-width:0;padding:0 6px;background:#2b3448">${s}</span>`).join(' '):''}</div><div style="margin-top:4px;white-space:pre-wrap;word-break:break-word">${hl(p.text||'')}</div><div class="mu" style="margin-top:4px">♥ ${p.likes||0} · ↻ ${p.rts||0} · 💬 ${p.replies||0}${/^\d+$/.test(String(p.id))?` · <a href="https://x.com/${esc(p.h)}/status/${p.id}" target="_blank" rel="noopener noreferrer">open on X</a>`:''}</div></div>`;
  let body;
  if(!hs.length)body='<div class="mu">Add the X accounts you want to follow above.</div>';
  else if(!D)body=`<div class="mu">${XF.err?'Feed not available yet: '+esc(XF.err)+'. ':'Loading the feed…'} The server loop fetches it hourly once the X_BEARER_TOKEN secret is set (see the box below).</div>`;
  else if(mode==='person')body=hs.filter(h=>!who||h.toLowerCase()===who.toLowerCase()).map(h=>{
    const U=(D.users||{})[Object.keys(D.users||{}).find(k=>k.toLowerCase()===h.toLowerCase())]||null,P_=posts.filter(p=>p.h.toLowerCase()===h.toLowerCase());
    return`<h2 style="margin:14px 0 6px">${esc(U&&U.name||h)} <span class="mu">@${esc(h)} · ${P_.length} post${P_.length===1?'':'s'} in 48 h${U&&U.error?' · <span class="dn">'+esc(U.error)+'</span>':''}${!U?' · waiting for the next server run':''}</span></h2>${P_.map(post).join('')||'<div class="mu">No posts in the last 48 hours.</div>'}`
  }).join('');
  else body=posts.map(post).join('')||'<div class="mu">No posts in the last 48 hours.</div>';
  const chip=h=>`<span class="pill" style="background:#2b3448;min-width:0;padding:3px 8px;margin:2px">@${esc(h)} <button data-xfdel="${esc(h)}" style="padding:0 5px;font-size:11px;margin-left:4px">✕</button></span>`;
  return`<div class="card"><h2>X feed · last 48 hours</h2><div class="g"><div class="k"><b>Accounts</b><input id="xfi" placeholder="@handle or x.com/handle" autocomplete="off" style="max-width:220px"> <button id="xfa">Add</button><div style="margin-top:6px">${hs.map(chip).join('')||'<span class="mu">none yet</span>'}</div></div>
<div class="k"><b>Show</b><select id="xfp" style="max-width:200px"><option value="">Everyone</option>${hs.map(h=>`<option value="${esc(h)}" ${h===who?'selected':''}>@${esc(h)}</option>`).join('')}</select> <select id="xfc" style="max-width:150px"><option value="">All posts</option>${A.map(a=>`<option value="${a.s}" ${a.s===coin?'selected':''}>mentions ${a.s}</option>`).join('')}</select><br><label class="mu"><input type="radio" name="xfm" value="person" ${mode==='person'?'checked':''} style="width:auto"> by person</label> <label class="mu"><input type="radio" name="xfm" value="time" ${mode!=='person'?'checked':''} style="width:auto"> newest first</label></div>
<div class="k"><b>Status</b>${D&&D.updated?`Fetched ${age<60?Math.round(age)+' min':(age/60).toFixed(1)+' h'} ago by the server`:'Not fetched yet'}${D&&D.cost?` · ~$${(+D.cost.month_usd||0).toFixed(2)} this month on X`:''}<br><button id="xfr" style="margin-top:6px">Refresh now</button> <span id="xfs" class="mu">${esc(XF.msg||'')}</span><div class="mu">Refreshes hourly with the server loop. "Refresh now" starts a quick feed-only run (about 1–2 minutes).</div></div></div>
${Object.keys(cnt).length?`<div class="mu" style="margin:6px 0">Mentions in the last 48 h: ${Object.entries(cnt).sort((a,b)=>b[1]-a[1]).map(([s,n])=>`<b>${s}</b> ${n}`).join(' · ')}</div>`:''}
${body}
<details class="k" style="margin-top:10px"><summary class="mu" style="cursor:pointer">Set up the X connection (one time)</summary><div class="mu" style="margin-top:6px">X sells API access per use: about $0.005 per post read and $0.01 per account lookup. The loop only fetches posts that are new since the last run, so 10 accounts posting 10 times a day cost roughly $15 a month. 1) Create a developer account at console.x.com, create an app, buy a small amount of credits and set a monthly spending limit. 2) Copy the app's Bearer Token. 3) Add it in GitHub: Settings → Secrets and variables → Actions → New repository secret → <b>X_BEARER_TOKEN</b>. 4) Add accounts above and press "Save and sync now" under Settings → Sync to server, so the server knows the list. Posts are public, so data/xfeed.json in your repo is public too.</div></details></div>`
}
function xfInit(){
  const add=()=>{
    const h=XFH($('xfi').value);
    if(!xfOk(h)){
      alert('That is not a valid X handle.');
      return
    }
    CFG.xf=[...new Set([...(CFG.xf||[]),h])];
    cfgSave();
    ghSchedule();
    $('xfi').value='';
    render()
  };
  const a=$('xfa');
  if(a)a.onclick=add;
  const i=$('xfi');
  if(i)i.onkeydown=e=>{
    if(e.key==='Enter')add()
  };
  const p=$('xfp');
  if(p)p.onchange=()=>{
    CFG.xfp=p.value;
    render()
  };
  const c=$('xfc');
  if(c)c.onchange=()=>{
    CFG.xfc=c.value;
    render()
  };
  document.querySelectorAll('input[name="xfm"]').forEach(r=>r.onchange=()=>{
    CFG.xfm=r.value;
    render()
  });
  const r=$('xfr');
  if(r)r.onclick=async()=>{
    XF.msg='Starting the feed refresh on GitHub…';
    const s=$('xfs');
    if(s)s.textContent=XF.msg;
    try{
      const ok=await xfRefresh();
      XF.msg=ok?'Updated '+new Date().toLocaleTimeString():'Still running on GitHub; it will appear shortly.'
    }catch(e){
      XF.msg='Could not refresh: '+((e&&e.message)||e)
    }
    render()
  }
}
// ----- chart crosshair: dotted lines to the cursor, price on the right axis, time at the bottom
let CHM=null,CXH=null;
function xhDraw(){
  const c=$('cvx'),b=$('cv');
  if(!c||!b)return null;
  const dpr=devicePixelRatio||1,W_=b.clientWidth,H_=b.clientHeight;
  c.width=Math.round(W_*dpr);
  c.height=Math.round(H_*dpr);
  const g=c.getContext('2d');
  g.setTransform(dpr,0,0,dpr,0,0);
  g.clearRect(0,0,W_,H_);
  const M=CHM;
  if(!CXH||!M||M.s!==SEL)return null;
  const px=CXH.px,py=cl_(CXH.py,M.T,M.Ht-M.B);
  if(px<M.L||px>M.Wd-M.Rr)return null;
  const i=cl_(Math.floor((px-M.L)/M.cw),0,M.N-1),xc=M.L+i*M.cw+M.cw/2,price=M.hi-(py-M.T)/(M.Ht-M.T-M.B)*(M.hi-M.lo),k=M.V[i];
  g.save();
  g.setLineDash([4,4]);
  g.strokeStyle='rgba(233,237,245,.75)';
  g.lineWidth=1;
  g.beginPath();
  g.moveTo(xc,M.T);
  g.lineTo(xc,M.Ht-M.B);
  g.stroke();
  g.beginPath();
  g.moveTo(M.L,py);
  g.lineTo(M.Wd-M.Rr,py);
  g.stroke();
  g.restore();
  g.font='10.5px system-ui';
  g.fillStyle='#e8b04a';
  g.fillRect(M.Wd-M.Rr,py-9,M.Rr,18);
  g.fillStyle='#0e1420';
  g.fillText(f(price),M.Wd-M.Rr+4,py+4);
  const t=k?k.t:M.V[M.V.length-1].t+(i-M.V.length+1)*IVMS[M.iv],ts=new Date(t).toLocaleString([],M.intra?{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}:{year:'2-digit',month:'short',day:'numeric'}),tw=g.measureText(ts).width+10,tx=cl_(xc-tw/2,M.L,M.Wd-M.Rr-tw);
  g.fillStyle='#e8b04a';
  g.fillRect(tx,M.Ht-M.B+1,tw,16);
  g.fillStyle='#0e1420';
  g.fillText(ts,tx+5,M.Ht-M.B+13);
  if(k){
    const yc=M.T+(M.hi-k.c)/(M.hi-M.lo)*(M.Ht-M.T-M.B);
    g.fillStyle='#e9edf5';
    g.beginPath();
    g.arc(xc,yc,3,0,6.283);
    g.fill()
  }
  const xh=$('xh');
  if(xh)xh.innerHTML=k?`<b>${ts}</b> · O ${f(k.o)} H ${f(k.h)} L ${f(k.l)} C ${f(k.c)} (${pc((k.c/k.o-1)*100)}) · Vol ${fmtK(k.v)} · <span style="color:var(--go)">cursor ${f(price)} (${pc((price/M.p-1)*100)} vs now)</span>${CXH.lock?' <button data-xhc="1" style="padding:1px 7px;font-size:11px">Clear</button>':''}`:`<b>${ts}</b> (future) · <span style="color:var(--go)">cursor ${f(price)} (${pc((price/M.p-1)*100)} vs now)</span>`;
  return{i,price,t}
}
function xhAt(e,lock){
  const c=$('cv');
  if(!c||!c.getBoundingClientRect)return;
  const r=c.getBoundingClientRect(),px=e.clientX-r.left,py=e.clientY-r.top;
  if(lock&&CXH&&CXH.lock&&Math.abs(CXH.px-px)<8&&Math.abs(CXH.py-py)<8){
    CXH=null;
    XH=null;
    xhDraw();
    redraw();
    return
  }
  if(!lock&&CXH&&CXH.lock)return;
  CXH={px,py,lock:!!lock};
  const hit=xhDraw();
  if(lock&&hit&&hit.t!=null){
    XH=hit.t;
    redraw()
  }
}

// ===== visible error banner (so a problem is never just an empty page) =====
function cidErr(m){
  if(HEADLESS)return;
  const b=$('cid-err');
  if(!b)return;
  b.style.display='block';
  const t=String(m).slice(0,400);
  if(!(b.dataset.last===t)){
    b.dataset.last=t;
    const d=document.createElement('div');
    d.textContent=t;
    b.appendChild(d)
  }
}
const CID_UI_VER='6.3';

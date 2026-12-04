/* Crypto Intelligence Dashboard - engine.js (v6.3)
 * Models, data and learning. No rendering: everything here also runs headless on the server (run.py).
 *   Data        Binance spot/futures fetch + caching, free on-chain/market context, liquidation & trade streams
 *   Scoring     analyze(): ST/MT/LT composite (W matrix; tflow = merged taker-flow factor), confidence, zones
 *   G indicator gInd/gBack (fixed split), gWalk (rolling walk-forward), gTrack (live signals + scoring)
 *   Learning    feedback/ltTrack/advLog/posTrack/ofLog (live scoring), fLearn (champion/challenger weights),
 *               pupCal/calAdj (probability calibration), featOK (cross-asset feature check)
 *   Advice      recs, advCompute, posAct, pfUpdate/pfReplay (paper portfolio follows the action matrix)
 *   Matrix      mxCore (backtestable trend/momentum per horizon), mxPoint (live), mxBacktest, mxRefresh/mxTune (loop)
 *   X feed      xfLoad/xfPosts/xfRefresh (data/xfeed.json written by the server loop)
 *   Detectors   patDetect (wedges/triangles/flags/trend channels, breakout-retest-held/failed), patBTAll (track record), sfpScan (failed auctions), ofSig/ofCall (order flow)
 *   Data        sp()/fu() ask Binance first, then the fallback exchanges in markets.js (loaded before this file)
 *   Sync        syncNow/syEnable/syJoin: encrypted settings in data/sync.json; syInbox: device history to the server
 *   Alerts      notify(m,cat) -> window.__NOTES (+ uiNotify hook in ui.js when present)
 *   Server      srvLoad/mergeState (sync with data/state.json), cidExport/hExp (headless export)
 * Load order: engine.js, then ui.js. ui.js may call anything here; engine.js only calls ui.js through
 * typeof-guarded hooks (uiNotify, ofRedraw, ghSchedule), so it loads and runs on its own.
 */
const HEADLESS=/[?&]server=1(&|$)/.test(location.search);
window.__NOTES=[];
const DEF=[['BTC','Bitcoin',.08],['ETH','Ethereum',.08],['SOL','Solana',.12],['XRP','XRP',.12],['ONDO','Ondo',.12],['SUI','Sui',.12],['SEI','Sei',.12],['HBAR','Hedera',.12]];
const CFG=JSON.parse(localStorage.getItem('cid_cfg')||'{}'),mk=([s,n,a])=>({s,n,a,p:s+'USDT'});
let A=(CFG.list||DEF).map(mk);
const SP=['https://api.binance.com','https://data-api.binance.vision'],FU='https://fapi.binance.com',$=i=>document.getElementById(i);
const cl_=(x,a,b)=>Math.max(a,Math.min(b,x)),th=Math.tanh,sum=a=>a.reduce((x,y)=>x+y,0),mean=a=>sum(a)/a.length,sd=a=>{
  const m=mean(a);
  return Math.sqrt(mean(a.map(x=>(x-m)**2)))||1e-12
},zs=(a,x)=>a.length>=5?(x-mean(a))/sd(a):null;
const pd=x=>x>=1000?2:x>=1?4:5,f=x=>x==null?'n/a':x.toLocaleString('en-US',{minimumFractionDigits:pd(x),maximumFractionDigits:pd(x)}),pc=x=>x==null?'n/a':(x>=0?'+':'')+x.toFixed(2)+'%',cs=x=>x>=0?'up':'dn';
const pk=k=>({t:k[0],o:+k[1],h:+k[2],l:+k[3],c:+k[4],v:+k[5],tb:+k[9],qv:+k[7],tq:+k[10]});
let SPI=0;
// Spot data: Binance first; if it does not answer, markets.js asks Coinbase, OKX, Bybit and Kraken.
// only = a provider name keeps one price series on one exchange (no mixing within a chart or history).
async function sp(p,only){
  if(!only||only==='binance'){
    let hard=false;
    if(!mkPaused('binance'))for(let k=0;k<SP.length;k++){
      const i=(SPI+k)%SP.length;
      try{
        const r=await fetch(SP[i]+p);
        if(r.ok){
          SPI=i;
          const j=await r.json(),q=mkParse(p).q;
          if(q.symbol)mkMark(mkPair(q.symbol).b,mkKind(mkParse(p).ep),'binance');
          return mkTag(j,'binance')
        }
        if(r.status===400)break;
        hard=true
      }catch(e){
        hard=true
      }
    }
    if(hard)mkFail('binance',true);
    if(only==='binance')throw new Error('Binance Spot unreachable')
  }
  return mkSpot(p,only&&only!=='binance'?only:null)
}
const CG={},cget=async(k,ttl,fn)=>{
  const c=CG[k];
  if(c&&Date.now()-c.t<ttl)return c.v;
  const v=await fn();
  CG[k]={t:Date.now(),v};
  return v
};
// Derivatives data: Binance Futures first, then Bybit, OKX, Kraken Futures and Hyperliquid (see markets.js).
async function fu(p){
  if(!mkPaused('binancef')){
    try{
      const r=await fetch(FU+p);
      if(r.ok){
        const j=await r.json(),q=mkParse(p).q;
        if(q.symbol)mkMark(mkPair(q.symbol).b,mkKind(mkParse(p).ep),'binancef');
        return mkTag(j,'binancef')
      }
      if(r.status!==400&&r.status!==404)mkFail('binancef',true)
    }catch(e){
      mkFail('binancef',true)
    }
  }
  try{
    return await mkDeriv(p)
  }catch(e){
    return null
  }
}
const spotOf=a=>{
  const R=RAW[a.s],s=R&&R.src&&R.src.spot;
  return s&&s!=='binance'?s:null
};
function wmaAt(c,e,n){
  if(e+1<n)return null;
  let s=0;
  for(let i=0;i<n;i++)s+=(i+1)*c[e-n+1+i];
  return s/(n*(n+1)/2)
}
async function nfetch(a){
  if(!CFG.gk)return null;
  try{
    const r=await fetch(`https://api.glassnode.com/v1/metrics/transactions/transfers_volume_exchanges_net?a=${a.s}&i=24h&s=${Math.floor(Date.now()/1e3)-40*86400}&api_key=${encodeURIComponent(CFG.gk)}`);
    if(!r.ok)return null;
    const j=await r.json();
    return Array.isArray(j)&&j.length>=8?j.map(x=>x.v):null
  }catch(e){
    return null
  }
}
const KLC={};
async function kl(a){
  const kc=KLC[a.p];
  if(kc&&Date.now()-kc.t<3e5)return kc.r;
  const r1=await sp(`/api/v3/klines?symbol=${a.p}&interval=1d&limit=1000`);
  let r2=[];
  try{
    if(r1.length>=1000)r2=await sp(`/api/v3/klines?symbol=${a.p}&interval=1d&limit=600&endTime=${r1[0][0]-1}`,r1._src||'binance')
  }catch(e){
  }
  const rr=mkTag(r2.concat(r1),r1._src||'binance');
  KLC[a.p]={t:Date.now(),r:rr};
  return rr
}
const H1={};
async function h1(a,only){
  const c=H1[a.s];
  if(c&&Date.now()-c.t<6e5)return c.K;
  try{
    const r=await sp(`/api/v3/klines?symbol=${a.p}&interval=1h&limit=720`,only);
    H1[a.s]={t:Date.now(),K:r.map(pk)};
    return H1[a.s].K
  }catch(e){
    return c?c.K:null
  }
}
async function fetchAsset(a){
  const cf=(k,u)=>cget(a.p+'|'+k,3e5,()=>fu(u));
  const k1=await kl(a),ss=k1._src&&k1._src!=='binance'?k1._src:null;
  const [kw,t,d,fr,oi,nv,tl,gl,tk,kh,pm]=await Promise.all([cget(a.p+'|1w|'+(ss||'b'),6e5,()=>sp(`/api/v3/klines?symbol=${a.p}&interval=1w&limit=300`,ss||'binance')),sp(`/api/v3/ticker/24hr?symbol=${a.p}`,ss),sp(`/api/v3/depth?symbol=${a.p}&limit=500`,ss),cf('fr',`/fapi/v1/fundingRate?symbol=${a.p}&limit=100`),cf('oi',`/futures/data/openInterestHist?symbol=${a.p}&period=1d&limit=30`),cget(a.p+'|nf',18e5,()=>nfetch(a)),cf('tl',`/futures/data/topLongShortPositionRatio?symbol=${a.p}&period=1d&limit=30`),cf('gl',`/futures/data/globalLongShortAccountRatio?symbol=${a.p}&period=1d&limit=30`),cf('tk',`/futures/data/takerlongshortRatio?symbol=${a.p}&period=1d&limit=30`),h1(a,ss||'binance'),fu(`/fapi/v1/premiumIndex?symbol=${a.p}`)]);
  const der={};
  [['funding',fr],['oi',oi],['top',tl],['ls',gl],['taker',tk],['premium',pm]].forEach(([k,v])=>{
    if(v&&v._src)der[k]=v._src
  });
  return{k1:k1.map(pk),kw:kw.map(pk),t,d,fr,oi,nv,tl,gl,tk,kh,pm,src:{spot:k1._src||'binance',der}}
}
const W={ST:{ctx:.05,basis:.04,lev:.04,sfp4:.10,sfph:.05,pat4:.08,trend:.08,mom:.18,tflow:.22,fund:.10,oi:.07,book:.07,top:.10,crowd:.06,flow:.06,val:.08,vw:.08},MT:{ctx:.08,chain:.05,mvrv:.03,q200:.05,lev:.03,sfp1:.10,sfp4:.04,pat1:.08,pat4:.04,trend:.36,mom:.20,tflow:.15,fund:.04,oi:.04,book:.03,top:.08,crowd:.05,flow:.05,val:.06,avw:.08},LT:{ctx:.05,chain:.06,mvrv:.15,q200:.20,hc:.10,trend:.55,mom:.10,tflow:.10}};
// Taker-flow factor: one input instead of three overlapping ones (spot CVD 7d, perp taker 7d, USD CVD x volume activity).
function tflowOf(c7,pt7,vm){
  const sp_=th(c7*8),pp=pt7==null?null:th(pt7*8);
  let v=pp==null?sp_:(Math.sign(sp_)===Math.sign(pp)?.6*sp_+.4*pp:.5*(.6*sp_+.4*pp));
  if(vm&&vm.cvd&&vm.spot&&vm.spot.a7){
    v=.8*v+.2*th(vm.cvd.s7/((vm.spot.a7*7)||1)*6);
    v*=vm.rv>1.3?1.15:vm.rv<.7?.85:1
  }
  return cl_(v,-1,1)
}
function vprof(B,nb){
  let lo=1e18,hi=-1e18;
  for(const k of B){
    if(k.l<lo)lo=k.l;
    if(k.h>hi)hi=k.h
  }
  const st=(hi-lo)/nb||1e-9,vol=new Array(nb).fill(0);
  for(const k of B){
    const b0=Math.min(nb-1,Math.floor((k.l-lo)/st)),b1=Math.min(nb-1,Math.floor((k.h-lo)/st)),s=k.v/(b1-b0+1);
    for(let j=b0;j<=b1;j++)vol[j]+=s
  }
  let pc=0;
  for(let j=1;j<nb;j++)if(vol[j]>vol[pc])pc=j;
  const tot=sum(vol);
  let acc=vol[pc],a=pc,b=pc;
  while(acc<.7*tot&&(a>0||b<nb-1)){
    const u=b<nb-1?vol[b+1]:-1,d=a>0?vol[a-1]:-1;
    if(u>=d){
      b++;
      acc+=vol[b]
    }else{
      a--;
      acc+=vol[a]
    }
  }
  return{poc:lo+(pc+.5)*st,val:lo+a*st,vah:lo+(b+1)*st}
}
const tpv=B=>{
  const s=sum(B.map(k=>k.v));
  return s?sum(B.map(k=>(k.h+k.l+k.c)/3*k.v))/s:null
};
function fibSwing(B){
  let hi=0,li=0;
  B.forEach((k,i)=>{
    if(k.h>B[hi].h)hi=i;
    if(k.l<B[li].l)li=i
  });
  return{hh:B[hi].h,ll:B[li].l,up:li<hi}
}
function fibLevels(s){
  const r=s.hh-s.ll;
  if(!(r>0))return[];
  const o=[];
  for(const q of[.382,.5,.618,.786])o.push({l:'Fib '+(q*100).toFixed(1)+'%',v:s.up?s.hh-q*r:s.ll+q*r});
  for(const e of[.272,.618])o.push({l:'Fib '+((1+e)*100).toFixed(1)+'% ext',v:s.up?s.hh+e*r:s.ll-e*r});
  return o
}
function fibShow(s){
  const m=CFG.fib||'auto';
  if(m==='on')return true;
  if(m==='off')return false;
  const b=BT[s]&&BT[s].res;
  return !!b&&['ST','MT'].some(hz=>b[hz].fib&&b[hz].fib.value)
}
let PUC={t:0,B:null};
function pupCal(p){
  if(Date.now()-PUC.t>6e5){
    PUC.t=Date.now();
    const pts=((typeof ST_!=='undefined'&&ST_.rec)||[]).filter(r=>r.pu!=null&&r.ev&&r.ev['48h']&&r.ev['48h'].ret!=null).map(r=>({p:r.pu,y:r.ev['48h'].ret>0?1:0}));
    PUC.B=[[0,40],[40,50],[50,60],[60,70],[70,101]].map(([lo,hi])=>{
      const s=pts.filter(q=>q.p>=lo&&q.p<hi);
      return{lo,hi,n:s.length,hit:s.length?mean(s.map(q=>q.y))*100:null}
    })
  }
  const b=PUC.B&&PUC.B.find(q=>p>=q.lo&&p<q.hi);
  return b&&b.n>=10?Math.round((p*10+b.hit*b.n)/(10+b.n)):p
}
function analyze(a,R,tf,bias){
  const noTk=!!(R.src&&R.src.spot&&R.src.spot!=='binance');
  const p=+R.t.lastPrice,D=R.k1,n=D.length,K=(tf==='1w'?R.kw:R.k1).map(k=>({...k}));
  K[K.length-1].c=p;
  const c=K.map(k=>k.c),e=c.length-1;
  const m={50:wmaAt(c,e,50),100:wmaAt(c,e,100),200:wmaAt(c,e,200)};
  const tr=[];
  for(let i=n-14;i<n;i++)tr.push(Math.max(D[i].h-D[i].l,Math.abs(D[i].h-D[i-1].c),Math.abs(D[i].l-D[i-1].c)));
  const atr=mean(tr),atrp=atr/p;
  const ret7=p/D[n-8].c-1,v7=sum(D.slice(-7).map(k=>k.v)),v30=sum(D.slice(-30).map(k=>k.v));
  const c7=sum(D.slice(-7).map(k=>2*k.tb-k.v))/v7,c30=sum(D.slice(-30).map(k=>2*k.tb-k.v))/v30,tk=D[n-1].tb/D[n-1].v;
  const bids=R.d.bids.map(x=>[+x[0],+x[1]]),asks=R.d.asks.map(x=>[+x[0],+x[1]]),rg=Math.min(.02,(p-bids[bids.length-1][0])/p,(asks[asks.length-1][0]-p)/p);
  const bN=sum(bids.filter(b=>b[0]>=p*(1-rg)).map(b=>b[0]*b[1])),aN=sum(asks.filter(b=>b[0]<=p*(1+rg)).map(b=>b[0]*b[1])),imb=(bN+aN)?(bN-aN)/(bN+aN):0;
  const wall=(L)=>L.reduce((x,y)=>y[0]*y[1]>x[0]*x[1]?y:x);
  const bw=wall(bids),aw=wall(asks);
  let fz=null,fl=null,oz=null,oc=null;
  if(R.fr&&R.fr.length>10){
    const r=R.fr.map(x=>+x.fundingRate);
    fl=r[r.length-1]*100;
    fz=zs(r.slice(0,-1),r[r.length-1])
  }
  if(R.oi&&R.oi.length>10){
    const o=R.oi.map(x=>+x.sumOpenInterestValue);
    oz=zs(o.slice(0,-1),o[o.length-1]);
    oc=o[o.length-1]/o[Math.max(0,o.length-8)]-1
  }
  let nfz,nfl=null,nf7=null;
  if(CFG.gk){
    nfz=null;
    if(R.nv){
      nfl=R.nv[R.nv.length-1];
      nf7=sum(R.nv.slice(-7));
      nfz=zs(R.nv.slice(0,-1),nfl)
    }
  }
  let topr=null,gr=null,gz=null,pt7=null;
  const lg=v=>Math.log(Math.max(+v,1e-6));
  if(R.tl&&R.tl.length)topr=+R.tl[R.tl.length-1].longShortRatio;
  if(R.gl&&R.gl.length>=8){
    const r=R.gl.map(x=>lg(x.longShortRatio));
    gr=+R.gl[R.gl.length-1].longShortRatio;
    gz=zs(r.slice(0,-1),r[r.length-1])
  }
  if(R.tk&&R.tk.length>=7){
    const t7=R.tk.slice(-7),bb=sum(t7.map(x=>+x.buyVol)),ss=sum(t7.map(x=>+x.sellVol));
    pt7=bb+ss?(bb-ss)/(bb+ss):null
  }
  const div=pt7!=null&&Math.sign(c7)!==Math.sign(pt7)&&Math.abs(c7)>.02&&Math.abs(pt7)>.02;
  let vwd=null,vww=null,avw=null,vp30=null,vp90=null;
  const KH=R.kh,D9=D.slice(-90);
  if(KH&&KH.length>100){
    const ds=KH[KH.length-1].t-KH[KH.length-1].t%864e5,ws=ds-((new Date(ds).getUTCDay()+6)%7)*864e5;
    vwd=tpv(KH.filter(k=>k.t>=ds));
    vww=tpv(KH.filter(k=>k.t>=ws));
    vp30=vprof(KH,48)
  }
  if(D9.length>=60){
    let mi=0;
    D9.forEach((k,i)=>{
      if(k.l<D9[mi].l)mi=i
    });
    if(D9.length-mi>=2)avw=tpv(D9.slice(mi));
    vp90=vprof(D9,40)
  }
  const fsw=D9.length>=60?fibSwing(D9):null,fibL=fsw?fibLevels(fsw):[],fibOn=fibShow(a.s);
  const vpos=vp30?(p-vp30.poc)/Math.max(vp30.vah-vp30.val,p*1e-4):null;
  const votes=[];
  [[p,m[50]],[p,m[100]],[p,m[200]],[m[50],m[100]],[m[100],m[200]]].forEach(([x,y])=>{
    if(x!=null&&y!=null)votes.push(x>y?1:0)
  });
  const hi=Math.max(...D.map(k=>k.h)),dd=p/hi-1,mom=th(ret7/(atrp*2.6));
  const comp={trend:votes.length?mean(votes)*2-1:null,mom,cvd:noTk?null:th(c7*8),tflow:noTk?(pt7==null?null:th(pt7*8)):tflowOf(c7,pt7,VOLM[a.s]&&VOLM[a.s].m),fund:fz==null?null:-th(fz/2),oi:oz==null?null:th(oz/2)*Math.sign(mom)*.6,book:th(imb*3),flow:nfz===undefined?undefined:nfz==null?null:-th(nfz/2),top:topr==null?null:th(lg(topr)*2),crowd:gz==null?null:-th(gz/2),ctx:ctxScore(a),chain:chainScore(a),mvrv:mvrvScore(a),hc:a.s==='BTC'&&HC.ok?HC.score:undefined,basis:R.pm&&+R.pm.indexPrice?-th(((+R.pm.markPrice/+R.pm.indexPrice-1)*100-.03)/.1):undefined,q200:LTQ[a.s]&&LTQ[a.s].pct!=null?(th((.5-LTQ[a.s].pct)*3)+th((.5-LTQ[a.s].qpos)*3))/2*Math.min(1,Math.sqrt(LTQ[a.s].n/200)):undefined,vol:VOLM[a.s]&&VOLM[a.s].m?th(VOLM[a.s].m.cvd.s7/((VOLM[a.s].m.spot.a7*7)||1)*6)*(VOLM[a.s].m.rv>1.3?1:VOLM[a.s].m.rv>.9?.6:.3):undefined,lev:VOLM[a.s]&&VOLM[a.s].m&&VOLM[a.s].m.ratio?-th((VOLM[a.s].m.ratio.a7/(VOLM[a.s].m.ratio.a30||1)-1)*1.5)*Math.sign(ret7)*.5:undefined,sfp4:SFPD[a.s]?(sfpScore((SFPD[a.s].res['4h']||{}).now)||0):undefined,sfph:SFPD[a.s]?(sfpScore((SFPD[a.s].res['1h']||{}).now)||0):undefined,sfp1:SFPD[a.s]?(sfpScore((SFPD[a.s].res['1d']||{}).now)||0):undefined,pat4:PAT[a.s]?(patLive(patBest(a.s,'4h'),'4h')||0):undefined,pat1:PAT[a.s]?(patLive(patBest(a.s,'1d'),'1d')||0):undefined,ptk:pt7==null?null:th(pt7*8),val:vpos==null?null:(q_=>(1-q_)*(-.4*vpos)+q_*th(vpos*1.5))(1/(1+Math.exp(-(Math.abs(vpos)-.5)*12))),vw:vww==null?null:th((p-vww)/(atr*2)),avw:avw==null?null:th((p-avw)/(atr*4))};
  const sc=(w,hz)=>{
    const M=(ST_.fl&&ST_.fl.M&&ST_.fl.M[hz])||{},mw=k=>w[k]*(M[k]!=null?M[k]:1),ks=Object.keys(w).filter(k=>comp[k]!==undefined),av=ks.filter(k=>comp[k]!=null&&isFinite(comp[k])),wA=sum(av.map(mw)),wT=sum(ks.map(mw));
    return wA?sum(av.map(k=>mw(k)*comp[k]))/wA*Math.sqrt(wA/wT)*Math.min(1,sum(ks.map(k=>w[k]))):0
  };
  const tilt=.15*th((-dd-.3)/.3);
  const s={ST:cl_(sc(W.ST,'ST')+bias,-1,1),MT:cl_(sc(W.MT,'MT')+bias*.5,-1,1),LT:cl_(sc(W.LT,'LT')+tilt+((ST_.lt&&ST_.lt.bias&&ST_.lt.bias[a.s])||0),-1,1)};
  const rgm=regNow(D);
  if(rgm&&rgm.code==='volatile'){
    s.ST*=.75;
    s.MT*=.85
  }
  const conf=(h,pen)=>{
    const w=W[h],ks=Object.keys(w).filter(k=>comp[k]!==undefined),av=ks.filter(k=>comp[k]!=null),miss=ks.length-av.length,sg=Math.sign(s[h]);
    const ag=sum(av.map(k=>Math.sign(comp[k])===sg?w[k]:0))/(sum(av.map(k=>w[k]))||1);
    return Math.round(cl_(50+38*Math.abs(s[h])+8*(ag-.5)-Math.min(12,3*miss)-pen,45,88))
  };
  const cf={ST:conf('ST',0),MT:conf('MT',3),LT:conf('LT',6)};
  const gs=(GX[a.s]&&GX[a.s].ST&&GX[a.s].ST.g)||0,pUp0=Math.round(100/(1+Math.exp(-2.6*(.5*s.ST+.3*s.MT+.2*gs*gRel(a.s,'ST'))))),pUp=pupCal(pUp0);
  const H30=D.slice(-30),H90=D.slice(-90),cand=[['50 MWA',m[50]],['100 MWA',m[100]],['200 MWA',m[200]],['30d high',Math.max(...H30.map(k=>k.h))],['30d low',Math.min(...H30.map(k=>k.l))],['90d high',Math.max(...H90.map(k=>k.h))],['90d low',Math.min(...H90.map(k=>k.l))],['Sell wall',aw[0]],['Buy wall',bw[0]],['+1.5 ATR',p+1.5*atr],['−1.5 ATR',p-1.5*atr],...(SFPX[a.s]||[]).filter(q=>q.kind==='nPOC').map(q=>['nPOC',q.price]),...[patBest(a.s,'4h'),patBest(a.s,'1d')].filter(q=>q&&q.quality>=55&&['about','breakout','retest','held','lower','upper'].includes(q.state)).flatMap(q=>[['Pattern level '+q.tf,q.level],['Pattern target '+q.tf,q.target],['Pattern stop '+q.tf,q.stop]]),['VWAP W',vww],['aVWAP 90d',avw],['POC 30d',vp30&&vp30.poc],['VAL 30d',vp30&&vp30.val],['VAH 30d',vp30&&vp30.vah],['POC 90d',vp90&&vp90.poc],['VAL 90d',vp90&&vp90.val],['VAH 90d',vp90&&vp90.vah],...(fibOn?fibL.map(q=>[q.l,q.v]):[])].filter(x=>x[1]!=null).map(([l,v])=>({l,v}));
  const ded=L=>L.filter((x,i)=>L.findIndex(y=>Math.abs(y.v/x.v-1)<.005)===i);
  const sup=ded(cand.filter(x=>x.v<p*.996).sort((x,y)=>y.v-x.v)),res=ded(cand.filter(x=>x.v>p*1.004).sort((x,y)=>x.v-y.v));
  const chg=+R.t.priceChangePercent;
  return{reg:rgm,prem:R.pm&&+R.pm.indexPrice?(+R.pm.markPrice/+R.pm.indexPrice-1)*100:null,npoc:(SFPX[a.s]||[]).filter(q=>q.kind==='nPOC').map(q=>q.price),fibL,fibOn,vwd,vww,avw,vp30,vp90,vpos,topr,gr,gz,pt7,div,nfz,nfl,nf7,a,p,chg,K,c,m,atr,atrp,ret7,c7,c30,tk,imb,rg,bw,aw,fz,fl,oz,oc,comp,s,cf,pUp,pUp0,sup,res,dd,hi,bN,aN,vol:+R.t.quoteVolume,tf,noTk,src:R.src||{spot:'binance',der:{}}}
}
function recs(x){
  const{p,m,atr,s,sup,res}=x,S=sup[0]?.v??p-1.5*atr,S2=sup[1]?.v??S-atr,Rz=res[0]?.v??p+1.5*atr,R2=res[1]?.v??Rz+atr;
  const mw=[[m[50]],[m[100]],[m[200]]].map(z=>z[0]).filter(v=>v!=null);
  const mS=Math.max(...mw.filter(v=>v<p),S),bd=v=>v>.35?0:v>.1?1:v>-.1?2:v>-.35?3:4;
  const ST=[`Bias long. Hold; add on dips to ${f(S)}. Take 20% profit at ${f(Rz)} and 30% more at ${f(R2)}. Invalidate on a close below ${f(S-.5*x.atr)}.`,`Mild long. Buy dips into ${f(S)}; take 15% at ${f(Rz)}. Stop ${f(S-.5*x.atr)}.`,`Neutral. Trade the range ${f(S)}–${f(Rz)} with small size; wait for a break of either edge.`,`Reduce risk. Trim 20% into bounces near ${f(Rz)}; scale short only on rejection, target ${f(S)}, stop ${f(Rz+.5*x.atr)}.`,`Defensive. Trim 30–40%; scale into shorts on bounces to ${f(Rz)}, targets ${f(S)} then ${f(S2)}, stop ${f(Rz+.5*x.atr)}.`];
  const MT=[`Trend-following long. Hold the swing; add on retests of ${f(mS)}. Trail stop under ${f(S2)}; scale out 25% at ${f(R2)}.`,`Constructive. Keep core; commit 25% of spare cash on pullbacks toward ${f(mS)}; trim 15% at ${f(Rz)}.`,`Range-bound. Rotate between ${f(S)} and ${f(Rz)}; hold about 40% cash for a confirmed break.`,`Reduce risk. Cut 20–30% into strength near ${f(Rz)}; keep cash ready for spot bids near ${f(mS)}.`,`Defensive. Stay mostly cash; bid in three tranches from ${f(S)} to ${f(S2)}. Re-enter after a daily close above ${f(Rz)}.`];
  const above=m[200]!=null&&p>m[200],w=s.LT>.2?'Overweight':s.LT>-.2?'Core weight':'Underweight';
  const LT=m[200]==null?`${w}. 200 MWA needs more history on this timeframe; use the daily view. Drawdown from 1000-day high: ${(x.dd*100).toFixed(1)}%.`:above?`${w}. Structure intact above the 200 MWA (${f(m[200])}). DCA on dips toward it; prior-high reference ${f(x.hi)} (${((x.hi/p-1)*100).toFixed(0)}% away).`:`${w}. Below the 200 MWA (${f(m[200])}). Accumulate in 3–4 tranches between ${f(S)} and ${f(S2)}; full re-risking needs a reclaim of ${f(m[200])}.`;
  const lqn=(()=>{
    const q=LTQ[x.a.s],v=q&&lqVerdict(q);
    return v?` Valuation: ${v} versus its ${q.has200?'200-week':'since-listing'} average and long-term growth channel (${(q.pct*100).toFixed(0)}th percentile).`:''
  })();
  const sn=iv=>{
    const e=((SFPD[x.a.s]||{}).res||{})[iv],n_=e&&e.now;
    return n_&&(n_.state!=='confirmed'||n_.g!=='C')?' SFP ('+iv+'): '+sfpRead(n_,iv):''
  };
  const pn=iv=>{
    const q=patBest(x.a.s,iv);
    return q&&q.quality>=50?' Pattern ('+iv+'): '+patRead(q,iv):''
  };
  return{ST:ST[bd(s.ST)]+sn('4h')+pn('4h'),MT:MT[bd(s.MT)]+sn('1d')+pn('1d'),LT:LT+lqn}
}
let RAW={},AN={},SEL='BTC',TF='1d',ST_=JSON.parse(localStorage.getItem('cid1')||'{"rec":[],"bias":{}}');
let SVT=0,SVERR='';
const saveNow=()=>{
  clearTimeout(SVT);
  SVT=0;
  try{
    localStorage.setItem('cid1',JSON.stringify(ST_));
    SVERR=''
  }catch(e){
    SVERR='browser storage full: learning data is not being saved';
    console.warn(e)
  }
};
const save=()=>{
  if(!SVT)SVT=setTimeout(saveNow,400)
};
function feedback(a,x,now){
  ST_.bias[a.s]??=0;
  const last=[...ST_.rec].reverse().find(r=>r.s===a.s);
  for(const r of ST_.rec){
    if(r.s!==a.s)continue;
    for(const[h,ms]of[['24h',864e5],['48h',1728e5],['7d',6048e5]]){
      if(r.ev[h]||now-r.t<ms)continue;
      if(now-r.t>ms*1.6){
        r.ev[h]={skip:1};
        continue
      }
      const ret=x.p/r.p-1,nm=th(ret/(r.atrp*Math.sqrt(ms/864e5)*1.5));
      r.ev[h]={ret,hit:Math.sign(ret)===Math.sign(r.sc)?1:0,nm:+nm.toFixed(3)};
      ST_.bias[a.s]=cl_(ST_.bias[a.s]*.98+a.a/3*(nm-r.sc),-.15,.15)
    }
  }
  if(!last||now-last.t>216e5)ST_.rec.push({s:a.s,t:now,p:x.p,sc:x.s.ST,pu:x.pUp0,atrp:x.atrp,cp:cpk(x.comp),ev:{}});
  ST_.rec=ST_.rec.slice(-700);
  save()
}
const HZ={ST:{H:5,gap:3},MT:{H:20,gap:7}},GRID=[.15,.25,.35,.45],BT={},GX={};
const em=(a,k)=>{
  const o=[a[0]];
  for(let i=1;i<a.length;i++)o.push(a[i]*k+o[i-1]*(1-k));
  return o
};
function gInd(D,BM){
  const n=D.length,c=D.map(k=>k.c),h=D.map(k=>k.h),l=D.map(k=>k.l),dl=D.map(k=>2*k.tb-k.v),vv=D.map(k=>k.v);
  const e12=em(c,2/13),e26=em(c,2/27),mc=e12.map((x,i)=>x-e26[i]),sg=em(mc,2/10),hs=mc.map((x,i)=>x-sg[i]);
  const tr=c.map((x,i)=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i]),atr=em(tr,1/14);
  const up=c.map((x,i)=>i?h[i]-h[i-1]:0),dn=c.map((x,i)=>i?l[i-1]-l[i]:0);
  const pa=em(up.map((u,i)=>u>dn[i]&&u>0?u:0),1/14),ma=em(dn.map((d,i)=>d>up[i]&&d>0?d:0),1/14),adx=em(pa.map((x,i)=>{
    const s=x+ma[i];
    return s?100*Math.abs(x-ma[i])/s:0
  }),1/14);
  const ga=em(c.map((x,i)=>i&&x>c[i-1]?x-c[i-1]:0),1/14),lo=em(c.map((x,i)=>i&&x<c[i-1]?c[i-1]-x:0),1/14),rsi=ga.map((x,i)=>lo[i]?100-100/(1+x/lo[i]):100);
  const Pd=[0],Pv=[0],Ptv=[0];
  for(let i=0;i<n;i++){
    Pd.push(Pd[i]+dl[i]);
    Pv.push(Pv[i]+vv[i]);
    Ptv.push(Ptv[i]+(h[i]+l[i]+c[i])/3*vv[i])
  }
  const vwp=(i,w)=>(Ptv[i+1]-Ptv[i+1-w])/((Pv[i+1]-Pv[i+1-w])||1);
  const fl=(i,w)=>i>=w-1?(Pd[i+1]-Pd[i+1-w])/(Pv[i+1]-Pv[i+1-w]):0;
  const dp=(i,w)=>{
    let H=-1e18,L=1e18;
    for(let j=i-w+1;j<=i;j++){
      H=Math.max(H,h[j]);
      L=Math.min(L,l[j])
    }
    return H>L?(c[i]-L)/(H-L):.5
  };
  const ST=new Array(n).fill(null),MT=new Array(n).fill(null),ST0=new Array(n).fill(null),MT0=new Array(n).fill(null);
  const REG=new Array(n).fill(null);
  const cS=[0,1,2,3,4,5,6,7].map(()=>new Array(n).fill(0)),cM=[0,1,2,3,4,5,6,7].map(()=>new Array(n).fill(0));
  const cPT=new Array(n).fill(0);
  {
    const key=D[0].t+'|'+D[n-2].t+'|'+D[n-2].c;
    let arr=PATM[key];
    if(!arr){
      if(Object.keys(PATM).length>12)for(const k in PATM)delete PATM[k];
      arr=new Array(n-1).fill(0);
      let lv=0;
      for(let i=200;i<n-1;i++){
        if(i%2===0)lv=patScore(patDetect(D.slice(Math.max(0,i-130),i+1))[0])||0;
        arr[i]=lv
      }
      PATM[key]=arr
    }
    for(let i=0;i<n-1;i++)cPT[i]=arr[i];
    cPT[n-1]=patScore(patDetect(D.slice(Math.max(0,n-131),n))[0])||0
  }
  const cSF=new Array(n).fill(0);
  {
    const key='s'+D[0].t+'|'+D[n-2].t+'|'+D[n-2].c;
    let arr=PATM[key];
    if(!arr){
      arr=new Array(n).fill(0);
      const raw=new Array(n).fill(0);
      sfpScan(D,null).ev.forEach(e=>{
        if(e.state==='confirmed'&&e.r!=null&&e.r<n-1&&(e.g==='A'||e.g==='B'))raw[e.r]+=e.side*(e.g==='A'?1:.6)*(e.q/100)
      });
      let pv=0;
      for(let i=0;i<n;i++){
        pv=raw[i]+.6*pv;
        arr[i]=cl_(pv,-1,1)
      }
      PATM[key]=arr
    }
    for(let i=0;i<n;i++)cSF[i]=arr[i]
  }
  const cVO=new Array(n).fill(0);
  {
    const sq=D.map(qv_),dq=D.map(k=>2*tq_(k)-qv_(k));
    for(let i=30;i<n;i++){
      const d7=sum(dq.slice(i-6,i+1)),v7=sum(sq.slice(i-6,i+1)),v30=sum(sq.slice(i-29,i+1))/30,rv=sq[i]/(v30||1);
      cVO[i]=cl_(.6*th(d7/(v7||1)*6)+.4*(rv>1.3?Math.sign(dq[i])*Math.min(rv-1,1):0),-1,1)
    }
  }
  const cOF=new Array(n).fill(0);
  {
    const sgs=ofSig(D),raw=new Array(n).fill(0);
    sgs.sg.forEach(q=>{
      const w=q.q/7,w0=(q.q-(q.conf?2:0))/7;
      raw[q.i]+=q.dir*.5*w0;
      if(q.conf===true&&q.i+1<n)raw[q.i+1]+=q.dir*w
    });
    let pv=0;
    for(let i=0;i<n;i++){
      pv=raw[i]+.6*pv;
      cOF[i]=cl_(pv,-1,1)
    }
  }
  let lastB=null;
  const bcl=D.map(k=>{
    const q=BM&&BM.get(k.t);
    if(q!=null)lastB=q;
    return lastB
  }),bok=!!BM&&bcl.every(q=>q!=null);
  const atr10=em(tr,1/10),fu=[],fb=[],sdr=[];
  for(let i=0;i<n;i++){
    const m2=(h[i]+l[i])/2,bu=m2+3*atr10[i],bl=m2-3*atr10[i];
    fu[i]=(i&&!(bu<fu[i-1]||c[i-1]>fu[i-1]))?fu[i-1]:bu;
    fb[i]=(i&&!(bl>fb[i-1]||c[i-1]<fb[i-1]))?fb[i-1]:bl;
    sdr[i]=i?(sdr[i-1]===1?(c[i]<fb[i]?-1:1):(c[i]>fu[i]?1:-1)):1
  }
  const mu20=[],sqz=new Array(n).fill(false);
  for(let i=19;i<n;i++){
    let s=0,q=0;
    for(let j=i-19;j<=i;j++)s+=c[j];
    const m=s/20;
    for(let j=i-19;j<=i;j++)q+=(c[j]-m)**2;
    mu20[i]=m;
    sqz[i]=4*Math.sqrt(q/20)<3*atr[i]
  }
  for(let i=200;i<n;i++){
    let s=0,q=0;
    for(let j=i-19;j<=i;j++)s+=c[j];
    const mu=s/20;
    for(let j=i-19;j<=i;j++)q+=(c[j]-mu)**2;
    const sd=Math.sqrt(q/20)||1e-9,pb=(c[i]-(mu-2*sd))/(4*sd);
    let s1=0,s2=0;
    for(let j=i-19;j<=i;j++)s1+=vv[j];
    const vm=s1/20;
    for(let j=i-19;j<=i;j++)s2+=(vv[j]-vm)**2;
    const vz=(vv[i]-vm)/(Math.sqrt(s2/20)||1e-9);
    let pth=0;
    for(let j=i-9;j<=i;j++)pth+=Math.abs(c[j]-c[j-1]);
    const er=pth?Math.abs(c[i]-c[i-10])/pth:0;
    const ar=[];
    for(let j=i-99;j<=i;j++)ar.push(atr[j]/c[j]);
    ar.sort((p,q)=>p-q);
    const chaos=atr[i]/c[i]>2.2*ar[50];
    const w=cl_(.5*(adx[i]-18)/12+.5*(er-.25)/.3,0,1),trend=(.5*th(3*hs[i]/atr[i])+.5*(2*dp(i,20)-1))*(1+.15*cl_(vz,-1,2)),rev=-.5*Math.pow(cl_(2*pb-1,-1,1),3)-.5*Math.pow(cl_((rsi[i]-50)/25,-1,1),3);
    ST0[i]=cl_((w*trend+(1-w)*rev+.2*th(fl(i,7)*8))*(chaos?.6:1),-1,1);
    const pf=vprof(D.slice(i-59,i+1),40),pos=(c[i]-pf.poc)/Math.max(pf.vah-pf.val,c[i]*1e-4),tV=c[i]>pf.vah?1:c[i]<pf.val?-1:0,rV=-Math.pow(cl_(pos*2,-1.5,1.5)/1.5,3),dv=(c[i]-vwp(i,20))/atr[i];
    ST[i]=cl_((w*(.8*trend+.2*tV)+(1-w)*(.7*rev+.15*rV-.15*th(dv/1.5))+.2*th(fl(i,7)*8))*(chaos?.6:1),-1,1);
    const w50=wmaAt(c,i,50),w100=wmaAt(c,i,100),w200=wmaAt(c,i,200),al=([c[i]>w50,c[i]>w100,c[i]>w200,w50>w100].filter(Boolean).length/4)*2-1,roc=c[i]/c[i-30]-1;
    const ext=c[i]/w200-1,rt=th(roc/(atr[i]/c[i]*Math.sqrt(30)*1.2)),ea=-(ext>.8?.25:0)+(ext<-.5?.15:0),mV=.5*th((c[i]-vwp(i,60))/(3*atr[i]))+.5*(c[i]>pf.vah?1:c[i]<pf.val?-1:cl_(pos*2,-1,1));
    if(bok){
      const rs=th((c[i]/c[i-20]-bcl[i]/bcl[i-20])/(atr[i]/c[i]*Math.sqrt(20)*1.2)),bt_=bcl[i]>wmaAt(bcl,i,50)?1:-1;
      cS[0][i]=.10*rs+.08*bt_;
      cM[0][i]=.12*rs+.10*bt_
    }
    let rel=0;
    for(let k=0;k<3;k++){
      if(!sqz[i-k]&&sqz[i-k-1]&&sqz[i-k-2]&&sqz[i-k-3]&&sqz[i-k-4]){
        rel=1;
        break
      }
    }
    const sq=rel*Math.sign(c[i]-mu20[i]);
    cS[1][i]=.22*sq;
    cM[1][i]=.10*sq;
    cS[2][i]=.15*sdr[i];
    cM[2][i]=.20*sdr[i];
    cS[4][i]=.20*cOF[i];
    cM[4][i]=.10*cOF[i];
    cS[5][i]=.18*cPT[i];
    cM[5][i]=.15*cPT[i];
    cS[6][i]=.22*cSF[i];
    cM[6][i]=.12*cSF[i];
    cS[7][i]=.12*cVO[i];
    cM[7][i]=.08*cVO[i];
    {
      let fh=i-89,fl2=i-89;
      for(let j=i-89;j<=i;j++){
        if(h[j]>h[fh])fh=j;
        if(l[j]<l[fl2])fl2=j
      }
      const frg=h[fh]-l[fl2];
      if(frg>3*atr[i]){
        const up=fl2<fh,retr=up?(h[fh]-c[i])/frg:(c[i]-l[fl2])/frg;
        let sp=0;
        for(const q of[.382,.5,.618])sp=Math.max(sp,Math.exp(-(((retr-q)/.06)**2)));
        const cf=[w50,w100,w200].some(m=>Math.abs(m-c[i])<atr[i])?1:.7,fv=cl_((up?1:-1)*sp*cf+(retr>.9?(up?-1:1)*.5:0),-1,1);
        cS[3][i]=.18*fv;
        cM[3][i]=.15*fv
      }
    }
    REG[i]=chaos?'volatile':(adx[i]>=22||er>=.35)?(c[i]>w50&&w50>w200?'trend-up':c[i]<w50&&w50<w200?'trend-down':'range'):'range';
    MT0[i]=cl_(.35*al+.25*(2*dp(i,55)-1)+.2*rt+.2*th(fl(i,30)*6)+ea,-1,1);
    MT[i]=cl_(.3*al+.2*(2*dp(i,55)-1)+.2*rt+.15*th(fl(i,30)*6)+.15*mV+ea,-1,1)
  }
  return{t:D.map(k=>k.t),c,atr,reg:REG,G:{ST,MT,ST0,MT0},C:{ST:cS,MT:cM},sc:{}}
}
function tradesR(I,hz,t,i0,i1,f,v,fs){
  const g=ser(I,hz,v,fs),M=ser(I,'MT',v,fs),c=I.c,{H,gap}=HZ[hz],o=[];
  let st=0,li=-99;
  for(let i=200;i<=i1;i++){
    const s=g[i]>t?1:g[i]<-t?-1:0;
    if(s!==0&&s!==st&&i-li>=gap&&(!f||s*M[i]>-.15)){
      li=i;
      if(i>=i0)o.push({i,r:s*(c[i+H]/c[i]-1)-.002})
    }
    st=s
  }
  return o
}
const FN=['BTC relative strength','Squeeze breakout','Supertrend','Fibonacci confluence','Order-flow signals','Chart patterns','SFP failed auction','Volume and spot CVD (USD)'];
function ser(I,hz,v,fs){
  fs=fs||0;
  const k=hz+v+'_'+fs;
  if(I.sc[k])return I.sc[k];
  const b=v?I.G[hz]:I.G[hz+'0'],C=I.C[hz],o=b.map((g,i)=>{
    if(g==null)return null;
    let s=g;
    for(let q=0;q<8;q++)if(fs>>q&1)s+=C[q][i];
    return cl_(s,-1,1)
  });
  I.sc[k]=o;
  return o
}
function trades(I,hz,t,i0,i1,f,v,fs){
  const g=ser(I,hz,v,fs),M=ser(I,'MT',v,fs),c=I.c,{H,gap}=HZ[hz],o=[];
  let st=0,li=-99;
  for(let i=200;i<=i1;i++){
    const s=g[i]>t?1:g[i]<-t?-1:0;
    if(s!==0&&s!==st&&i-li>=gap&&(!f||s*M[i]>-.15)){
      li=i;
      if(i>=i0)o.push(s*(c[i+H]/c[i]-1)-.002)
    }
    st=s
  }
  return o
}
const stats=t=>{
  const n=t.length;
  if(!n)return{n:0,hit:0,avg:0,pf:0,score:0};
  const w=sum(t.filter(x=>x>0)),l=-sum(t.filter(x=>x<=0)),hit=t.filter(x=>x>0).length/n,pf=l?Math.min(w/l,3):(w?3:0);
  return{n,hit,avg:mean(t),pf,score:Math.min(mean(t)>0?100:45,Math.round(100*(.45*cl_((hit-.45)/.25,0,1)+.35*cl_((pf-.8)/1.4,0,1)+.2*cl_(n/20,0,1))))}
};
function gBack(I){
  const nC=I.c.length-2,w0=Math.max(200,nC-1094),ie=w0+Math.min(729,Math.floor((nC-w0)*2/3)),res={days:nC-w0+1};
  for(const hz of['ST','MT']){
    const H=HZ[hz].H;
    let b=null;
    for(const v of[1,0])for(const f of hz==='ST'?[0,1]:[0])for(const t of GRID){
      const s=stats(trades(I,hz,t,w0,ie-H,f,v));
      if(!b||s.score>b.s.score||(s.score===b.s.score&&s.pf>b.s.pf))b={t,f,v,s}
    }
    let cu={...b,fs:0};
    for(let rd=0;rd<8;rd++){
      let bc=null;
      for(let k=0;k<8;k++){
        if(cu.fs>>k&1)continue;
        const nf=cu.fs|1<<k;
        for(const f of hz==='ST'?[0,1]:[0])for(const t of GRID){
          const s=stats(trades(I,hz,t,w0,ie-H,f,cu.v,nf));
          if(!bc||s.score>bc.s.score)bc={t,f,v:cu.v,s,fs:nf}
        }
      }
      if(bc&&bc.s.score>=cu.s.score+3&&featOK(Math.round(Math.log2(bc.fs^cu.fs))))cu=bc;
      else break
    }
    const fbest=fs0=>{
      let q=null;
      for(const f of hz==='ST'?[0,1]:[0])for(const t of GRID){
        const s=stats(trades(I,hz,t,w0,ie-H,f,cu.v,fs0));
        if(!q||s.score>q.s.score)q={t,f,s}
      }
      return q
    };
    const fW=fbest(cu.fs|8),fO=fbest(cu.fs&~8),oW=stats(trades(I,hz,fW.t,ie+1,nC-H,fW.f,cu.v,cu.fs|8)),oO=stats(trades(I,hz,fO.t,ie+1,nC-H,fO.f,cu.v,cu.fs&~8));
    const fib={isW:fW.s.score,isO:fO.s.score,oosW:oW.score,oosO:oO.score,nW:oW.n,value:fW.s.score>=fO.s.score+3};
    const byR={};
    tradesR(I,hz,cu.t,ie+1,nC-H,cu.f,cu.v,cu.fs).forEach(q=>{
      const k=I.reg[q.i]||'range';
      (byR[k]=byR[k]||[]).push(q.r)
    });
    const regS={};
    for(const k in byR)regS[k]=stats(byR[k]);
    const b0_=fbest(0),b0o=stats(trades(I,hz,b0_.t,ie+1,nC-H,b0_.f,cu.v,0)),fe=[];
    for(let k=0;k<8;k++){
      const wk=fbest(1<<k),ok=stats(trades(I,hz,wk.t,ie+1,nC-H,wk.f,cu.v,1<<k));
      fe.push({g:wk.s.score-b0_.s.score,o:ok.score-b0o.score,n:ok.n})
    }
    const fw=[];
    for(let i=ie+1;i<=nC-H;i++)fw.push(I.c[i+H]/I.c[i]-1);
    res[hz]={reg:regS,fe,fib,th:cu.t,f:cu.f,v:cu.v,fs:cu.fs,IS:cu.s,OOS:stats(trades(I,hz,cu.t,ie+1,nC-H,cu.f,cu.v,cu.fs)),base:{OOS:stats(trades(I,hz,b.t,ie+1,nC-H,b.f,b.v,0))},bl:fw.length?mean(fw):0}
  }
  return res
}
function gTrack(a,I,bt,now,ov){
  const GL=ST_.g||(ST_.g={sig:[],adj:{},last:{}}),o={},n=I.c.length-1,p=I.c[n];
  GL.adj[a.s]??={};
  for(const hz of['ST','MT']){
    const H=HZ[hz].H,ad=GL.adj[a.s][hz]||0,t=cl_(bt[hz].th+ad,.1,.6),g=ser(I,hz,bt[hz].v,bt[hz].fs)[n],s0=g==null?0:g>t?1:g<-t?-1:0,s=(hz==='ST'&&bt.ST.f&&s0*ser(I,'MT',bt.ST.v,bt.ST.fs)[n]<=-.15)?0:s0,cf=(ov==null||s===0)?null:(Math.sign(ov)===s&&Math.abs(ov)>.15)?1:(Math.sign(ov)===-s&&Math.abs(ov)>.15)?-1:0,k=a.s+hz;
    o[hz]={g,th:t,s,ad,cf};
    if(s!==0&&GL.last[k]!==s&&!GL.sig.some(r=>r.s===a.s&&r.hz===hz&&now-r.t<HZ[hz].gap*864e5)){
      GL.sig.push({s:a.s,hz,dir:s,p,t:now,atrp:I.atr[n]/p,q:null,r:null,cf:o[hz].cf});
      if(GL.last[k]!==undefined){
        const w_=BT[a.s]&&BT[a.s].wf&&BT[a.s].wf[hz];
        notify(`${a.s} G-${hz} ${s>0?'BUY':'SELL'} at ${f(p)} (${hz==='ST'?'5-day':'20-day'} hold${w_?', walk-forward quality '+w_.score+'/100, '+wfRate(w_):''}${o[hz].cf>0?', derivatives confirm':o[hz].cf<0?', derivatives disagree':''})`,'g')
      }
    }
    GL.last[k]=s;
    for(const r of GL.sig){
      if(r.s!==a.s||r.hz!==hz||r.q!=null)continue;
      const age=(now-r.t)/864e5;
      if(age<H)continue;
      if(age>H*1.6){
        r.q=-1;
        continue
      }
      r.r=r.dir*(p/r.p-1);
      r.q=Math.round(50+50*th(r.r/(r.atrp*Math.sqrt(H)*1.2)));
      GL.adj[a.s][hz]=cl_((GL.adj[a.s][hz]||0)+a.a*(.5-r.q/100)*.5,-.15,.15)
    }
  }
  GL.sig=GL.sig.slice(-400);
  save();
  return o
}
let BTCP=null,BTCT=0;
function btcMap(){
  if(BTCP&&Date.now()-BTCT<6e5)return BTCP;
  BTCT=Date.now();
  BTCP=(async()=>{
    try{
      const K=(await kl({p:'BTCUSDT'})).map(pk);
      return new Map(K.map(k=>[k.t,k.c]))
    }catch(e){
      BTCP=null;
      return null
    }
  })();
  return BTCP
}
function review(I,bt){
  const n=I.c.length-1,nC=n-1,rows=[];
  for(let k=0;k<14;k++){
    const i=nC-k;
    if(i<201)break;
    const r={t:I.t[i],c:I.c[i]};
    for(const hz of['ST','MT']){
      const b=bt[hz],g=ser(I,hz,b.v,b.fs)[i],s=g>b.th?1:g<-b.th?-1:0,H=HZ[hz].H;
      r[hz]={g,s,res:s?s*(I.c[Math.min(i+H,n)]/I.c[i]-1)-.002:null,done:i+H<=nC}
    }
    rows.push(r)
  }
  return rows
}
async function gRun(a,now,x){
  const R=RAW[a.s],p=+R.t.lastPrice,D=R.k1.map(k=>({...k})),L=D[D.length-1];
  if(D.length<260)return;
  L.c=p;
  L.h=Math.max(L.h,p);
  L.l=Math.min(L.l,p);
  let BM=a.s==='BTC'?null:await btcMap();
  if(BM&&RAW.BTC){
    BM=new Map(BM);
    BM.set(L.t,+RAW.BTC.t.lastPrice)
  }
  const I=gInd(D,BM),key=D[D.length-2].t+'|'+(BM?1:0);
  try{
    MXC[a.s]={key,core:mxCore(D,{ST:ser(I,'ST',1,0),MT:ser(I,'MT',1,0)}),t:I.t,c:I.c,atr:I.atr}
  }catch(e){
    console.error(e)
  }
  if(!BT[a.s]||BT[a.s].key!==key)BT[a.s]={key,res:gBack(I)};
  const WC=ST_.wf||(ST_.wf={});
  if(!WC[a.s]||WC[a.s].key!==key||WC[a.s].ver!==WFV)WC[a.s]={key,ver:WFV,res:await gWalk(I)};
  BT[a.s].wf=WC[a.s].res;
  const LP=lpOf(a.s);
  const cm=x?x.comp:null,has=cm&&(cm.top!=null||cm.ptk!=null||cm.crowd!=null);
  let ov=has?.5*(cm.top||0)+.3*(cm.ptk||0)+.2*(cm.crowd||0):null;
  const oc=OFSC[a.s];
  if(oc&&Date.now()-oc.t<6e5)ov=(ov==null?0:ov*.7)+.3*oc.score;
  GX[a.s]=gTrack(a,I,LP,now,ov);
  GX[a.s].rev=review(I,LP)
}
// ===== walk-forward (rolling) backtest of the G indicator =====
const WFV=1,WFP={tr:730,te:91,max:6,rd:3},yld=()=>new Promise(r=>setTimeout(r,0));
const ncdf=z=>{
  const t=1/(1+.2316419*Math.abs(z)),d=.3989423*Math.exp(-z*z/2),p=d*t*(.3193815+t*(-.3565638+t*(1.781478+t*(-1.821256+t*1.330274))));
  return z>0?1-p:p
};
function fitWin(I,hz,a,b){
  const H=HZ[hz].H,FS=hz==='ST'?[0,1]:[0],e=b-H;
  let best=null;
  for(const v of[1,0])for(const f of FS)for(const t of GRID){
    const s=stats(trades(I,hz,t,a,e,f,v,0));
    if(!best||s.score>best.s.score||(s.score===best.s.score&&s.pf>best.s.pf))best={t,f,v,fs:0,s}
  }
  for(let rd=0;rd<WFP.rd;rd++){
    let bc=null;
    for(let k=0;k<8;k++){
      if(best.fs>>k&1)continue;
      const nf=best.fs|1<<k;
      for(const f of FS)for(const t of GRID){
        const s=stats(trades(I,hz,t,a,e,f,best.v,nf));
        if(!bc||s.score>bc.s.score)bc={t,f,v:best.v,fs:nf,s}
      }
    }
    if(bc&&bc.s.score>=best.s.score+3)best=bc;
    else break
  }
  return best
}
function wfStats(Q,H){
  const r=Q.map(q=>q.r),s=stats(r);
  let last=-1e9,ne=0;
  [...Q].sort((p,q)=>p.i-q.i).forEach(q=>{
    if(q.i>=last+H){
      ne++;
      last=q.i
    }
  });
  const m=r.length?mean(r):0,sv=r.length>1?sd(r):1,tt=ne>1?m/(sv/Math.sqrt(ne)):0;
  return{...s,ne,t:tt,p:1-ncdf(tt)}
}
async function gWalk(I){
  const nC=I.c.length-2,out={};
  for(const hz of['ST','MT']){
    const H=HZ[hz].H,last=nC-H,first=Math.max(200+WFP.tr,last-WFP.te*WFP.max+1);
    if(last-first<WFP.te/2){
      out[hz]=null;
      continue
    }
    const folds=[],Q=[];
    for(let s0=first;s0<=last;s0+=WFP.te){
      const b=s0-1,a=Math.max(200,b-WFP.tr+1),p=fitWin(I,hz,a,b),e1=Math.min(s0+WFP.te-1,last),q=tradesR(I,hz,p.t,s0,e1,p.f,p.v,p.fs);
      folds.push({s:I.t[s0],e:I.t[e1],t:p.t,f:p.f,v:p.v,fs:p.fs,is:p.s.score,oos:stats(q.map(z=>z.r))});
      Q.push(...q);
      await yld()
    }
    const L=fitWin(I,hz,Math.max(200,nC-WFP.tr+1),nC),A_=wfStats(Q,H),act=folds.filter(q=>q.oos.n>0),pos=act.length?act.filter(q=>q.oos.avg>0).length/act.length:0,byR={};
    Q.forEach(q=>{
      const k=I.reg[q.i]||'range';
      (byR[k]=byR[k]||[]).push(q.r)
    });
    const reg={};
    for(const k in byR)reg[k]=stats(byR[k]);
    const fw=[];
    for(let i=first;i<=last;i++)fw.push(I.c[i+H]/I.c[i]-1);
    out[hz]={folds,all:A_,pos,score:Math.round(A_.score*(.6+.4*pos)),sig:A_.ne>=8&&A_.p<.1,reg,bl:fw.length?mean(fw):0,live:{t:L.t,f:L.f,v:L.v,fs:L.fs,is:L.s.score},tr:WFP.tr,te:WFP.te};
    await yld()
  }
  return out
}
const wfRate=w=>!w||w.all.n<6?'insufficient data':w.score>=65&&w.sig?'reliable':w.score>=50?'moderate':'unproven';
function gRel(s,hz){
  const w=BT[s]&&BT[s].wf&&BT[s].wf[hz];
  if(!w)return .5;
  return cl_((w.score-35)/40,0,1)*(w.sig?1:.7)
}
function lpOf(s){
  const b=BT[s].res,w=BT[s].wf,o={};
  for(const hz of['ST','MT']){
    const L=w&&w[hz]&&w[hz].live;
    o[hz]=L?{th:L.t,f:L.f,v:L.v,fs:L.fs,src:'wf'}:{th:b[hz].th,f:b[hz].f,v:b[hz].v,fs:b[hz].fs,src:'split'}
  }
  return o
}
// ===== self-learning scoring matrix (champion vs challenger) =====
const cpk=c=>{
  const o={};
  for(const k in c){
    const v=c[k];
    if(v!=null&&isFinite(v))o[k]=+v.toFixed(3)
  }
  return o
};
function pear(x,y){
  const n=x.length;
  if(n<3)return 0;
  const mx=mean(x),my=mean(y);
  let a=0,b=0,c=0;
  for(let i=0;i<n;i++){
    const u=x[i]-mx,v=y[i]-my;
    a+=u*v;
    b+=u*u;
    c+=v*v
  }
  return b&&c?a/Math.sqrt(b*c):0
}
function scW(cp,w,M){
  let s=0,wA=0,wT=0;
  for(const k in w){
    const ww=w[k]*(M&&M[k]!=null?M[k]:1);
    wT+=ww;
    const v=cp[k];
    if(v==null)continue;
    s+=ww*v;
    wA+=ww
  }
  return wA?s/wA*Math.sqrt(Math.min(1,wA/wT)):0
}
function fLearn(){
  const R=(ST_.rec||[]).filter(r=>r.cp&&r.ev).sort((p,q)=>p.t-q.t),o={at:Date.now(),M:{},hz:{},tab:{}};
  for(const[hz,h]of[['ST','48h'],['MT','7d']]){
    const w=W[hz],P=R.filter(r=>r.ev[h]&&r.ev[h].nm!=null),n=P.length,cut=Math.floor(n*.7),TR=P.slice(0,cut),TE=P.slice(cut);
    const fit=S=>{
      const M={};
      for(const k in w){
        const z=S.filter(r=>r.cp[k]!=null);
        if(z.length<30){
          M[k]=1;
          continue
        }
        const ic=pear(z.map(r=>r.cp[k]),z.map(r=>r.ev[h].nm));
        M[k]=+cl_(1+3*ic*z.length/(z.length+100),.4,1.6).toFixed(3)
      }
      return M
    };
    const ev=(S,M)=>{
      if(S.length<5)return null;
      const s=S.map(r=>scW(r.cp,w,M)),y=S.map(r=>r.ev[h].nm);
      return{n:S.length,ic:pear(s,y),hit:mean(s.map((v,i)=>v!==0&&Math.sign(v)===Math.sign(y[i])?1:0))}
    };
    const Mt=fit(TR),ch=ev(TE,null),cc=ev(TE,Mt),adopt=!!(ch&&cc&&TR.length>=60&&TE.length>=25&&cc.ic>=ch.ic+.01&&cc.ic>0);
    o.hz[hz]={n,champ:ch,chall:cc,adopt};
    o.M[hz]=adopt?fit(P):{};
    o.tab[hz]=Object.keys(w).map(k=>{
      const z=P.filter(r=>r.cp[k]!=null);
      return{k,n:z.length,ic:z.length>=10?pear(z.map(r=>r.cp[k]),z.map(r=>r.ev[h].nm)):null,m:o.M[hz][k]!=null?o.M[hz][k]:1}
    })
  }
  ST_.fl=o;
  return o
}
let HHIST=null;
function hExp(){
  const mxh=(()=>{
    try{
      return mxHealth()
    }catch(e){
      return null
    }
  })();
  const wf={};
  for(const s in BT){
    const w=BT[s].wf;
    if(w)wf[s]={ST:w.ST?w.ST.score:null,MT:w.MT?w.MT.score:null,sST:w.ST?w.ST.sig:null,sMT:w.MT?w.MT.sig:null}
  }
  const cs=calibStats(),pf=ST_.pf,sA=pf&&pfStats(pf.curve,'A',pf.init),sH=pf&&pfStats(pf.curve,'H',pf.init),F=ST_.fl||{};
  return{wf,brier:cs?cs.brier:null,nCal:cs?cs.n:0,fl:F.hz||null,pfA:sA?sA.ret:null,pfH:sH?sH.ret:null,pfDays:sA?sA.days:null,mx:mxh}
}
// ===== phone alerts =====
const ALC={zone:'Zone entries (support / resistance)',g:'G indicator BUY / SELL',adv:'Advisor changes',pos:'Your positions',pat:'Chart patterns (breakouts, retests held or failed, channel touches)',hc:'Bitcoin halving cycle (buy and sell windows)',sfp:'SFP failed auctions',health:'Model health warnings'},altOn=c=>!CFG.alt||CFG.alt[c]!==0;
function ntfyPush(m,cat,test){
  const t=(CFG.nt||'').trim();
  if(!t)return Promise.resolve(false);
  const pr={pos:'high',g:'high',health:'high'}[cat]||'default';
  return fetch('https://ntfy.sh/'+encodeURIComponent(t),{method:'POST',body:m,headers:{Title:'Crypto Intelligence'+(cat?' - '+cat:''),Priority:pr,Tags:test?'white_check_mark':'chart_with_upwards_trend'}}).then(r=>r.ok).catch(()=>false)
}
const liveQ=(s,hz)=>{
  const q=((ST_.g||{}).sig||[]).filter(r=>r.s===s&&r.hz===hz&&r.q!=null&&r.q>=0);
  return q.length?`avg ${Math.round(mean(q.map(r=>r.q)))}/100 (n=${q.length})`:'pending'
};
function saveList(l,ns){
  CFG.list=l;
  cfgSave(!!ns);
  A=l.map(mk);
  if(!ns&&typeof ghSchedule==='function')ghSchedule()
}
let LQ=JSON.parse(localStorage.getItem('cid_lq')||'{}'),LQ_ON=false,LQB=8e3;
function lqStart(){
  try{
    const w=new WebSocket('wss://fstream.binance.com/ws/!forceOrder@arr');
    w.onopen=()=>{
      LQ_ON=true;
      LQB=8e3
    };
    w.onmessage=m=>{
      try{
        const o=JSON.parse(m.data).o;
        if(!o||o.s.slice(-4)!=='USDT')return;
        const s=o.s.slice(0,-4);
        if(!A.some(a=>a.s===s))return;
        (LQ[s]=LQ[s]||[]).push([Date.now(),o.S,+o.ap*+o.z])
      }catch(e){
      }
    };
    w.onclose=()=>{
      LQ_ON=false;
      setTimeout(lqStart,LQB);
      LQB=Math.min(LQB*2,3e5)
    }
  }catch(e){
  }
}
function lqSave(){
  const c=Date.now()-864e5;
  for(const k in LQ)LQ[k]=LQ[k].filter(r=>r[0]>c).slice(-500);
  try{
    localStorage.setItem('cid_lq',JSON.stringify(LQ))
  }catch(e){
  }
}
function ltTrack(a,x,now){
  const L=ST_.lt||(ST_.lt={rec:[],bias:{}});
  L.bias[a.s]??=0;
  const last=[...L.rec].reverse().find(r=>r.s===a.s);
  for(const r of L.rec){
    if(r.s!==a.s||r.done)continue;
    const age=(now-r.t)/864e5;
    if(age<90)continue;
    if(age>150){
      r.done=1;
      r.q=-1;
      continue
    }
    const ret=x.p/r.p-1,nm=th(ret/(r.atrp*Math.sqrt(90)*1.2));
    r.done=1;
    r.ret=ret;
    r.q=Math.round(50+50*th(Math.sign(r.sc)*ret/(r.atrp*Math.sqrt(90)*1.2)));
    r.hit=Math.sign(ret)===Math.sign(r.sc)?1:0;
    L.bias[a.s]=cl_(L.bias[a.s]+a.a*(nm-r.sc)*.5,-.2,.2)
  }
  if(!last||now-last.t>6048e5)L.rec.push({s:a.s,t:now,p:x.p,sc:x.s.LT,atrp:x.atrp});
  L.rec=L.rec.slice(-300);
  save()
}
const ltQ=s=>{
  const r=((ST_.lt||{}).rec||[]).filter(q=>q.s===s),d=r.filter(q=>q.q!=null&&q.q>=0);
  if(d.length)return`avg ${Math.round(mean(d.map(q=>q.q)))}/100, hit ${Math.round(mean(d.map(q=>q.hit))*100)}% (n=${d.length})`;
  if(!r.length)return'pending';
  const age=(Date.now()-r[0].t)/864e5;
  return`pending (first result in ~${Math.max(1,Math.ceil(90-age))}d)`
};
const cfgSave=quiet=>{
  try{
    syTouch(quiet)
  }catch(e){
  }
  try{
    localStorage.setItem('cid_cfg',JSON.stringify(CFG))
  }catch(e){
  }
};
function posAct(a,x){
  const P=(CFG.pos||{})[a.s];
  if(!P||!(P.e>0))return null;
  const long=P.sd!=='S',e=P.e,p=x.p,at=x.atr,pnl=long?p/e-1:e/p-1;
  const tn=((ST_.pos||{}).tune||{})[a.s]||{tp:0,st:0},S1=x.sup[0]?x.sup[0].v:p-1.5*at,S2=x.sup[1]?x.sup[1].v:S1-at,R1=x.res[0]?x.res[0].v:p+1.5*at,R2=x.res[1]?x.res[1].v:R1+at;
  const gs=GX[a.s]||{},gST=gs.ST?gs.ST.s:0,gMT=gs.MT?gs.MT.s:0,sg=long?1:-1,ss=sg*x.s.ST,sm=sg*x.s.MT,sl=sg*x.s.LT,gm=sg*gMT,gsT=sg*gST;
  const stop=long?S1-(.5+tn.st)*at:R1+(.5+tn.st)*at,tp1=long?R1-(.25-tn.tp)*at:S1+(.25-tn.tp)*at,tp2=long?R2-(.25-tn.tp)*at:S2+(.25-tn.tp)*at;
  const hit=v=>long?p>=v:p<=v,brk=long?p<=stop:p>=stop,inAdd=long?p<=S1+.25*at:p>=R1-.25*at;
  let act='WAIT',why='No clear edge; keep your stop in place.';
  if(brk){
    act='EXIT';
    why='Price broke the protective level '+f(stop)+'.'
  }
  else if(pnl>0&&hit(tp2)){
    act='TAKE PROFIT';
    why='Price reached the second target zone: take 50% or more and trail the stop.'
  }
  else if(pnl>0&&hit(tp1)){
    act='TAKE PROFIT';
    why='Price reached the first target zone: take 25–40%.'
  }
  else if(pnl>=3*at/e&&(ss<0||gsT<0)){
    act='TAKE PROFIT';
    why='Profit above 3 ATR while short-term momentum is fading.'
  }
  else if((ss<-.35&&sm<0)||gm<0){
    act='REDUCE';
    why='Short- and medium-term signals now point against your position.'
  }
  else if(inAdd&&sm>.1&&gm>=0){
    act='ADD';
    why='Price is back in your buy zone with a supportive medium-term trend.'
  }
  else if(sm>.1||sl>.2){
    act='HOLD';
    why='The trend still supports the position.'
  }
  return{act,why,e,long,pnl,atrm:(long?p-e:e-p)/at,val:P.q>0?(long?p-e:e-p)*P.q:null,stop,tp1,tp2,t:P.t}
}
function posTrack(a,x,now){
  const PS=ST_.pos||(ST_.pos={log:[],tune:{}});
  const tn=PS.tune[a.s]=PS.tune[a.s]||{tp:0,st:0};
  for(const r of PS.log){
    if(r.s!==a.s||r.q!=null)continue;
    const age=(now-r.t)/864e5;
    if(age<5)continue;
    if(age>8||r.act==='WAIT'){
      r.q=-1;
      continue
    }
    const sr=(r.long?1:-1)*(x.p/r.p-1),nm=th(sr/(r.atrp*Math.sqrt(5)*1.2));
    r.q=Math.round(50+(r.act==='HOLD'||r.act==='ADD'?50:-50)*nm);
    if(r.act==='TAKE PROFIT')tn.tp=cl_(tn.tp+a.a*nm*.5,-.3,.5);
    if(r.act==='EXIT')tn.st=cl_(tn.st+a.a*nm*.5,-.3,.6)
  }
  const P=posAct(a,x);
  if(P){
    const last=[...PS.log].reverse().find(r=>r.s===a.s&&r.e===P.e);
    if(!last||(last.act!==P.act&&now-last.t>216e5)){
      PS.log.push({s:a.s,t:now,act:P.act,p:x.p,e:P.e,long:P.long,atrp:x.atrp,q:null});
      if(['TAKE PROFIT','EXIT','ADD','REDUCE'].includes(P.act))notify(a.s+' position: '+P.act+' at '+f(x.p)+'. '+P.why,'pos')
    }
  }
  PS.log=PS.log.slice(-300);
  save()
}
// ===== order flow charts =====
const ofUpd=()=>{
  if(typeof ofRedraw==='function')ofRedraw()
};
const OF={sym:null,ws:null,tr:[],dh:[],depth:null,rg:.015,live:true,tm:null},PM={'5m':'5m','15m':'15m','1h':'1h','4h':'4h','1d':'1d'},OFC={};
const fmtK=v=>{
  const a=Math.abs(v);
  return(v<0?'-':'')+(a>=1e9?(a/1e9).toFixed(2)+'B':a>=1e6?(a/1e6).toFixed(2)+'M':a>=1e3?(a/1e3).toFixed(1)+'K':a.toFixed(2))
};
async function ofFut(a,iv){
  const p=PM[iv];
  if(!p)return null;
  const k=a.s+iv,c=OFC[k];
  if(c&&Date.now()-c.t<6e4)return c.v;
  const [tk,oi]=await Promise.all([fu(`/futures/data/takerlongshortRatio?symbol=${a.p}&period=${p}&limit=500`),fu(`/futures/data/openInterestHist?symbol=${a.p}&period=${p}&limit=500`)]);
  const v=(tk||oi)?{tk:(tk||[]).map(q=>({t:+q.timestamp,b:+q.buyVol,s:+q.sellVol})),oi:(oi||[]).map(q=>({t:+q.timestamp,v:+q.sumOpenInterestValue}))}:null;
  OFC[k]={t:Date.now(),v};
  return v
}
function ofAdd(p,q,buy,t){
  OF.tr.push([t,p,q,buy]);
  if(OF.tr.length>8000)OF.tr.splice(0,OF.tr.length-6000)
}
async function ofSeed(a){
  try{
    const r=await sp(`/api/v3/aggTrades?symbol=${a.p}&limit=1000`,spotOf(a));
    if(OF.sym!==a.s)return;
    OF.tr=r.map(q=>[q.T,+q.p,+q.q,!q.m])
  }catch(e){
  }
}
async function ofDepth(a){
  try{
    const d=await sp(`/api/v3/depth?symbol=${a.p}&limit=1000`,spotOf(a));
    if(OF.sym!==a.s)return;
    OF.depth=d;
    const mid=(+d.bids[0][0]+ +d.asks[0][0])/2,bs=d.bids.filter(b=>+b[0]>=mid*.99),as=d.asks.filter(b=>+b[0]<=mid*1.01),bN=sum(bs.map(b=>+b[0]*+b[1])),aN=sum(as.map(b=>+b[0]*+b[1]));
    let bw=0,bwn=0;
    bs.forEach(b=>{
      if(+b[0]*+b[1]>bwn){
        bwn=+b[0]*+b[1];
        bw=+b[0]/mid
      }
    });
    OF.dh.push({t:Date.now(),imb:(bN-aN)/(bN+aN||1),bw});
    if(OF.dh.length>40)OF.dh.shift()
  }catch(e){
  }
}
function ofWS(a){
  const src=spotOf(a);
  if(src==='coinbase')return ofWSCoinbase(a);
  if(src)return;
  const hs=['wss://stream.binance.com:9443/ws/','wss://data-stream.binance.vision/ws/'];
  let hi=0;
  const open=()=>{
    if(OF.sym!==a.s||!OF.live)return;
    let w;
    try{
      w=new WebSocket(hs[hi]+a.p.toLowerCase()+'@aggTrade')
    }catch(e){
      return
    }
    OF.ws=w;
    let got=false;
    w.onmessage=m=>{
      try{
        if(OF.sym!==a.s)return;
        const d=JSON.parse(m.data);
        got=true;
        ofAdd(+d.p,+d.q,!d.m,d.T);
        ofUpd()
      }catch(e){
      }
    };
    w.onclose=()=>{
      if(OF.ws===w){
        OF.ws=null;
        if(OF.sym===a.s&&OF.live){
          if(!got)hi=(hi+1)%hs.length;
          setTimeout(open,got?1500:4000)
        }
      }
    };
    w.onerror=()=>{
      try{
        w.close()
      }catch(e){
      }
    }
  };
  open()
}
// Live trades from Coinbase when Binance is not the price source (other fallbacks are polled every 4 s).
function ofWSCoinbase(a){
  const open=()=>{
    if(OF.sym!==a.s||!OF.live)return;
    let w;
    try{
      w=new WebSocket('wss://ws-feed.exchange.coinbase.com')
    }catch(e){
      return
    }
    OF.ws=w;
    w.onopen=()=>{
      try{
        w.send(JSON.stringify({type:'subscribe',product_ids:[cbProd(mkPair(a.p))],channels:['matches']}))
      }catch(e){
      }
    };
    w.onmessage=m=>{
      try{
        if(OF.sym!==a.s)return;
        const d=JSON.parse(m.data);
        if(d.type!=='match'&&d.type!=='last_match')return;
        ofAdd(+d.price,+d.size,d.side==='sell',Date.parse(d.time));
        ofUpd()
      }catch(e){
      }
    };
    w.onclose=()=>{
      if(OF.ws===w){
        OF.ws=null;
        if(OF.sym===a.s&&OF.live)setTimeout(open,4000)
      }
    };
    w.onerror=()=>{
      try{
        w.close()
      }catch(e){
      }
    }
  };
  open()
}
function ofStop(){
  OF.sym=null;
  clearInterval(OF.tm);
  if(OF.ws){
    const w=OF.ws;
    OF.ws=null;
    try{
      w.close()
    }catch(e){
    }
  }
}
function ofAttach(a){
  if(OF.sym!==a.s){
    ofStop();
    OF.sym=a.s;
    OF.tr=[];
    OF.depth=null;
    OF.dh=[];
    ofSeed(a).then(ofUpd);
    ofDepth(a).then(ofUpd);
    if(OF.live)ofWS(a);
    OF.tm=setInterval(async()=>{
      if(OF.sym!==a.s||!OF.live)return;
      await ofDepth(a);
      if(!OF.ws)await ofSeed(a);
      ofUpd()
    },4000)
  }else if(OF.live&&!OF.ws)ofWS(a)
}
function ofSig(F){
  const n=F.length,cl=F.map(k=>k.c),dl=F.map(k=>2*k.tb-k.v),dr=F.map((k,i)=>k.v?dl[i]/k.v:0),cs=[];
  let s_=0;
  dl.forEach(d=>{
    s_+=d;
    cs.push(s_)
  });
  const tr=F.map((k,i)=>i?Math.max(k.h-k.l,Math.abs(k.h-F[i-1].c),Math.abs(k.l-F[i-1].c)):k.h-k.l),atr=em(tr,1/14),sg=[],last={};
  for(let i=30;i<n;i++){
    const w=dr.slice(i-30,i),z=(dr[i]-mean(w))/sd(w),vr=F[i].v/(mean(F.slice(i-20,i).map(k=>k.v))||1),rg=F[i].h-F[i].l||1e-9,cp=(F[i].c-F[i].l)/rg;
    let t=null;
    if(z<-1.2&&vr>1.1&&cp>.6)t=['Buy absorption',1];
    else if(z>1.2&&vr>1.1&&cp<.4)t=['Sell absorption',-1];
    else{
      const l10=Math.min(...F.slice(i-10,i).map(k=>k.l)),h10=Math.max(...F.slice(i-10,i).map(k=>k.h)),cw_=cs.slice(i-10,i),cmin=Math.min(...cw_),cmax=Math.max(...cw_),sp=(cmax-cmin)*.15;
      if(F[i].l<=l10&&cs[i]>cmin+sp)t=['Bullish CVD divergence',1];
      else if(F[i].h>=h10&&cs[i]<cmax-sp)t=['Bearish CVD divergence',-1];
      else if(z>1.5&&vr>1.3&&F[i].c>Math.max(...F.slice(i-20,i).map(k=>k.h)))t=['Flow breakout up',1];
      else if(z<-1.5&&vr>1.3&&F[i].c<Math.min(...F.slice(i-20,i).map(k=>k.l)))t=['Flow breakdown',-1]
    }
    if(t&&(last[t[0]]==null||i-last[t[0]]>=4)){
      last[t[0]]=i;
      const dir=t[1],a=atr[i],c=cl[i],lv=[dir>0?Math.min(...F.slice(i-20,i).map(k=>k.l)):Math.max(...F.slice(i-20,i).map(k=>k.h))];
      [50,100,200].forEach(m=>{
        if(i>=m){
          const v=wmaAt(cl,i,m);
          if(v!=null)lv.push(v)
        }
      });
      const vs=F.slice(i-19,i+1),vq=sum(vs.map(k=>k.v))||1;
      lv.push(sum(vs.map(k=>(k.h+k.l+k.c)/3*k.v))/vq-dir*a);
      const loc=lv.some(v=>Math.abs(c-v)<=.6*a),vol=vr>=1.3,b0=Math.max(0,i-99),ap=atr.slice(b0,i+1).map((v,j)=>v/cl[b0+j]).sort((p,q)=>p-q),calm=atr[i]/c<=2.2*ap[Math.floor(ap.length/2)];
      const m50=i>=50?wmaAt(cl,i,50):null,tOK=t[0].startsWith('Flow')?(m50==null||dir*(c-m50)>0):true;
      let cf=null;
      if(i+1<=n-2){
        const nx=F[i+1];
        cf=dir*(nx.c-c)>0&&dir*dr[i+1]>-.05
      }
      const q=(loc?2:0)+(vol?1:0)+(calm?1:0)+(tOK?1:0)+(cf?2:0),g=cf===null?(loc&&calm&&tOK?'P':'C'):(loc&&cf&&calm&&tOK&&q>=6?'A':q>=4?'B':'C');
      sg.push({i,dir,type:t[0],q,g,conf:cf,loc,vol,calm,tOK})
    }
  }
  return{sg,cs,dr,dl,n}
}
const wil=(k,n)=>{
  if(!n)return 0;
  const z=1.96,p=k/n,d=1+z*z/n,c=p+z*z/(2*n),a=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n));
  return(c-a)/d
};
function ofVerify(list){
  const H=5,rec=[];
  for(const{F,SG}of list){
    const n=F.length;
    for(const q of SG.sg){
      if(q.conf!==true)continue;
      const e=q.i+1;
      if(e+H>n-2)continue;
      rec.push({r:q.dir*(F[e+H].c/F[e].c-1)-.001,t:F[e].t,g:q.g})
    }
  }
  const st=a=>{
    if(!a.length)return null;
    const n=a.length,k=a.filter(v=>v.r>0).length,sr=[...a].sort((p,q)=>p.t-q.t),m=Math.floor(n/2),h1=mean(sr.slice(0,m).map(v=>v.r)),h2=mean(sr.slice(m).map(v=>v.r)),avg=mean(a.map(v=>v.r)),hit=k/n,lb=wil(k,n);
    return{n,k,hit,avg,lb,h1,h2,verified:n>=20&&lb>.5&&avg>0&&h1>0&&h2>0,cand:n>=10&&hit>.55&&avg>0}
  };
  return{A:st(rec.filter(v=>v.g==='A')),B:st(rec.filter(v=>v.g==='B')),all:st(rec)}
}
const OFV={},OFSC={},OFLT={};
async function ofPool(a){
  const ivs=['1h','4h','1d'],Ks=await Promise.all(ivs.map(iv=>chartData(a,iv).catch(()=>null))),key=a.s+Ks.map(K=>K?K[K.length-2].t:0).join('|');
  if(OFV[a.s]&&OFV[a.s].key===key)return OFV[a.s].v;
  const v=ofVerify(Ks.filter(Boolean).map(K=>{
    const F=K.map(k=>({...k}));
    return{F,SG:ofSig(F)}
  }));
  OFV[a.s]={key,v};
  return v
}
async function ofMTF(a){
  const r=[];
  for(const iv of['1h','4h','1d']){
    try{
      const K=await chartData(a,iv),b=K.slice(-11,-1),v=sum(b.map(k=>k.v))||1;
      r.push([iv,sum(b.map(k=>2*k.tb-k.v))/v])
    }catch(e){
    }
  }
  return r
}
const ofOff=s=>((ST_.of||{}).tune||{})[s]||0;
function ofLive(s){
  const q=((ST_.of||{}).sig||[]).filter(r=>r.s===s&&r.q!=null&&r.q>=0);
  return q.length?{n:q.length,hit:q.filter(r=>r.ret>0).length/q.length,q:mean(q.map(r=>r.q))}:null
}
function ofLog(a,x,call){
  const O=ST_.of||(ST_.of={sig:[],tune:{}});
  O.tune[a.s]=O.tune[a.s]||0;
  const now=Date.now();
  for(const r of O.sig){
    if(r.s!==a.s||r.q!=null)continue;
    const age=(now-r.t)/36e5;
    if(age<24)continue;
    if(age>48){
      r.q=-1;
      continue
    }
    r.ret=r.dir*(x.p/r.p-1)-.001;
    r.q=Math.round(50+50*th(r.ret/(r.atrp*1.2)));
    O.tune[a.s]=cl_(O.tune[a.s]+a.a*(.5-r.q/100)*.3,0,.2)
  }
  if(call.act!=='WAIT'&&(call.grade==='A'||call.grade==='B')){
    const last=[...O.sig].reverse().find(r=>r.s===a.s);
    if(!last||now-last.t>216e5||(last.act!==call.act&&now-last.t>36e5))O.sig.push({s:a.s,t:now,p:x.p,dir:call.score>0?1:-1,act:call.act,g:call.grade,atrp:x.atrp,pw:call.p,q:null})
  }
  O.sig=O.sig.slice(-300);
  save()
}
function ofCall(x,F,SG,fv,X_){
  X_=X_||{};
  const n=F.length,S=OF.sum||{},fam={},add=(f_,k,w,v,txt)=>{
    if(v==null||isNaN(v))return;
    (fam[f_]=fam[f_]||[]).push({k,w,v,txt})
  },off=ofOff(x.a.s);
  const n20=Math.min(20,n),dsum=sum(SG.dl.slice(-n20)),vs=sum(F.slice(-n20).map(k=>k.v))||1;
  add('flow','delta',.18,th(dsum/vs*6),`spot delta ${(dsum/vs*100).toFixed(1)}% of volume over ${n20} bars`);
  const tape=(S.nB||0)+(S.nS||0);
  if(tape>=100)add('flow','tape',.10,th((S.nB/tape-.5)*5),`tape ${(S.nB/tape*100).toFixed(0)}% buys`);
  if(OF.tr.length>=200){
    const qs=OF.tr.map(q=>q[2]).sort((a,b)=>a-b),thr=qs[Math.floor(qs.length*.95)],big=OF.tr.filter(q=>q[2]>=thr),bv=sum(big.filter(q=>q[3]).map(q=>q[2])),sv=sum(big.filter(q=>!q[3]).map(q=>q[2])),r=(bv-sv)/(bv+sv||1);
    add('flow','whale',.10,th(r*3),`large trades ${(r*100).toFixed(0)}% net ${r>0?'buying':'selling'}`)
  }
  const sfe=((SFPD[x.a.s]||{}).res||{})['4h'];
  if(sfe&&sfe.now&&sfe.now.state!=='watching')add('struct','sfp',.12,sfpScore(sfe.now),'SFP '+sfpLabel(sfe.now).toLowerCase());
  const rs=SG.sg.filter(s=>s.i>=n-3).slice(-1)[0];
  if(rs)add('struct','signal',.16,rs.dir*({A:1,B:.6,P:.4,C:.2}[rs.g]),`${rs.type} (grade ${rs.g}) on the latest bars`);
  else add('struct','signal',.16,0,'no fresh bar signal');
  const dh=OF.dh.slice(-12);
  if(dh.length>=6){
    const im=mean(dh.map(q=>q.imb)),sgn=Math.sign(im),pst=dh.filter(q=>Math.sign(q.imb)===sgn&&Math.abs(q.imb)>.05).length/dh.length,fl=new Set(dh.map(q=>Math.round(q.bw*1e4))).size>5?.5:1;
    add('depth','depth',.10*Math.max(.2,pst)*fl,th(im*3),`bids ${((.5+im/2)*100).toFixed(0)}% of near depth, held ${(pst*100).toFixed(0)}% of snapshots${fl<1?' (walls flickering)':''}`)
  }
  if(fv&&fv.tk.length>=20){
    const l=fv.tk.slice(-20),b=sum(l.map(q=>q.b)),s=sum(l.map(q=>q.s)),r=(b-s)/(b+s||1);
    add('deriv','perp',.10,th(r*8),`perp taker flow ${(r*100).toFixed(1)}%`)
  }
  if(fv&&fv.oi.length>=20){
    const o=fv.oi,oc=o[o.length-1].v/o[o.length-20].v-1,pr=F[n-1].c/F[Math.max(0,n-20)].c-1;
    add('deriv','oi',.08,Math.abs(oc)>.005&&Math.abs(pr)>x.atrp*.3&&oc>0?Math.sign(pr)*.5:0,`OI ${pc(oc*100)} with price ${pc(pr*100)}`)
  }
  if(X_.mtf&&X_.mtf.length)add('mtf','mtf',.14,mean(X_.mtf.map(q=>th(q[1]*6))),'delta '+X_.mtf.map(q=>q[0]+' '+(q[1]>0?'+':'')+(q[1]*100).toFixed(0)+'%').join(', '));
  add('ctx','trend',.06,x.s.ST,'composite short-term score '+x.s.ST.toFixed(2));
  const all=Object.values(fam).flat(),tw=sum(all.map(q=>q.w)),score=tw?sum(all.map(q=>q.w*q.v))/tw:0,sg=Math.sign(score);
  const fv_=Object.entries(fam).map(([k,a])=>[k,sum(a.map(q=>q.w*q.v))/(sum(a.map(q=>q.w))||1)]),agree=fv_.filter(([k,v])=>sg!==0&&Math.sign(v)===sg&&Math.abs(v)>.05).length,fams=fv_.length;
  const lv=[...x.sup.slice(0,2).map(l=>[l.v,'buy zone '+f(l.v)]),...x.res.slice(0,2).map(l=>[l.v,'sell zone '+f(l.v)]),[x.vww,'weekly VWAP'],[x.vp30&&x.vp30.val,'value-area low'],[x.vp30&&x.vp30.vah,'value-area high'],[x.vp30&&x.vp30.poc,'POC']].filter(q=>q[0]!=null),
  nr=lv.find(q=>Math.abs(x.p-q[0])<=.6*x.atr&&((sg>0&&q[0]<=x.p+.3*x.atr)||(sg<0&&q[0]>=x.p-.3*x.atr))),near=nr?nr[1]:null;
  const P=X_.pool||{},strong=.35+off,leanT=.15+off/2,ver=!!(P.A&&P.A.verified),grade=Math.abs(score)>=strong&&agree>=4&&near&&ver?'A':Math.abs(score)>=.2&&agree>=3?'B':'C';
  const act=grade==='A'?(score>0?'BUY':'SELL'):Math.abs(score)>=leanT?(score>0?'LEAN BUY':'LEAN SELL'):'WAIT';
  const st=grade==='A'?P.A:grade==='B'?P.B:null,lvv=ofLive(x.a.s);
  let p=st?(st.k+5)/(st.n+10):.5+Math.min(.06,Math.abs(score)*.1);
  if(lvv&&lvv.n>=8)p=(p*10+lvv.hit*lvv.n)/(10+lvv.n);
  if(grade!=='A')p=Math.min(p,.66);
  p=calAdj(p);
  const conf=act==='WAIT'?null:Math.round(100*cl_(p,.4,.9)),why=all.filter(q=>sg===0||Math.sign(q.v)===sg).sort((a,b)=>Math.abs(b.w*b.v)-Math.abs(a.w*a.v)).slice(0,3).map(q=>q.txt);
  const S1=x.sup[0]?x.sup[0].v:x.p-1.5*x.atr,R1=x.res[0]?x.res[0].v:x.p+1.5*x.atr,sm=act.startsWith('LEAN')?' Use smaller size; this setup is not verified at the top grade.':'';
  const txt=act.includes('BUY')?`Look to buy pullbacks into ${f(S1)}; invalid below ${f(S1-.5*x.atr)}; first target ${f(R1)}.${sm}`:act.includes('SELL')?`Sell or trim into bounces toward ${f(R1)}; invalid above ${f(R1+.5*x.atr)}; first target ${f(S1)}.${sm}`:'Flow is mixed or unconfirmed: wait until delta, tape, depth and higher timeframes agree.';
  return{score,act,conf,why,txt,grade,verified:ver,agree,fams,near,p}
}
// ===== chart patterns: wedges, triangles, flags and trend channels (v6.2) =====
// Lines are fitted through confirmed swing points only (3 bars on each side), so a pattern never uses a future bar.
// States: forming · about (pressing a line) · breakout · retest · held (the retest held and price moved on) ·
// failed (back inside; after a retest = "retest failed"). Channels add lower / upper / inside (position in the channel).
const PAT={},PATM={},PATV={},PSL={forming:'forming',about:'about to break',breakout:'broke out',retest:'retesting the break',held:'retest held',failed:'breakout failed',lower:'at channel support',upper:'at channel resistance',inside:'inside the channel'};
const patLbl=p=>p?(p.state==='failed'&&p.rt!=null?'retest failed':PSL[p.state]||p.state):'';
const patFam=p=>p.kind==='flag'?'flag':p.kind==='channel'?'channel':/wedge/i.test(p.name)?'wedge':'triangle';
const PFAM={wedge:'wedges',triangle:'triangles',flag:'flags',channel:'channels',all:'all patterns'};
const PEVN={breakout:'breakouts',held:'retests that held',rfail:'failed retests',bfail:'failed breakouts',lower:'touches of channel support',upper:'touches of channel resistance'};
const TFL={'1h':'1-hour','4h':'4-hour','1d':'daily','1w':'weekly'};
function patFit(P){
  const n=P.length,mi=sum(P.map(p=>p.i))/n,mv=sum(P.map(p=>p.v))/n;
  let sxx=0,sxy=0;
  P.forEach(p=>{
    sxx+=(p.i-mi)**2;
    sxy+=(p.i-mi)*(p.v-mv)
  });
  const sl=sxx?sxy/sxx:0,ic=mv-sl*mi,sst=sum(P.map(p=>(p.v-mv)**2)),sse=sum(P.map(p=>(p.v-(ic+sl*p.i))**2));
  return{sl,ic,r2:sst?1-sse/sst:0,mad:mean(P.map(p=>Math.abs(p.v-(ic+sl*p.i))))}
}
// Break, retest and outcome of a pattern whose last swing point is at `end`; C[ci] is the last complete bar.
function patState(C,a,U,Lw,end,ci){
  let bi=-1,dB=0;
  for(let i=Math.max(end+1,ci-14);i<=ci;i++){
    const c=C[i].c;
    if(c>U(i)+.25*a){
      bi=i;
      dB=1;
      break
    }
    if(c<Lw(i)-.25*a){
      bi=i;
      dB=-1;
      break
    }
  }
  if(bi<0){
    const c=C[ci].c,dU=U(ci)-c,dL=c-Lw(ci);
    if(dU<-.25*a||dL<-.25*a)return{state:'expired',dirB:0,ev:[]};
    return{state:Math.min(dU,dL)<.35*a?'about':'forming',dirB:0,near:dU<dL?1:-1,ev:[]}
  }
  const ln=i=>dB>0?U(i):Lw(i),vb=mean(C.slice(Math.max(0,bi-20),bi).map(k=>k.v))||1,volOK=C[bi].v>=1.2*vb,age=ci-bi,ev=[{i:bi,k:'B',v:ln(bi)}],out=j=>dB>0?C[j].c<ln(j)-.25*a:C[j].c>ln(j)+.25*a;
  let rt=-1,hd=-1;
  for(let j=bi+1;j<=ci;j++){
    if(out(j))break;
    if(dB>0?C[j].l<=ln(j)+.5*a&&C[j].c>=ln(j)-.15*a:C[j].h>=ln(j)-.5*a&&C[j].c<=ln(j)+.15*a){
      rt=j;
      break
    }
  }
  if(rt>=0){
    ev.push({i:rt,k:'R',v:ln(rt)});
    for(let j=rt+1;j<=ci;j++){
      if(out(j))break;
      if(dB>0?C[j].c>Math.max(ln(j)+.75*a,C[bi].c):C[j].c<Math.min(ln(j)-.75*a,C[bi].c)){
        hd=j;
        break
      }
    }
  }
  if(hd>=0)ev.push({i:hd,k:'H',v:C[hd].c});
  if(out(ci)){
    let fi=ci;
    while(fi>bi+1&&out(fi-1))fi--;
    ev.push({i:fi,k:'F',v:C[fi].c});
    return{state:'failed',dirB:dB,bi,age,volOK,rt:rt>=0&&rt<fi?rt:null,hd:hd>=0?hd:null,ev}
  }
  if(hd>=0)return{state:'held',dirB:dB,bi,age,volOK,rt,hd,ev};
  if(rt>=0&&ci-rt<=5)return{state:'retest',dirB:dB,bi,age,volOK,rt,hd:null,ev};
  return{state:'breakout',dirB:dB,bi,age,volOK,rt:rt>=0?rt:null,hd:null,ev}
}
function patDetect(F){
  const n=F.length;
  if(n<45)return[];
  const C=F.slice(0,-1),m=C.length,ci=m-1,tr=C.map((k,i)=>i?Math.max(k.h-k.l,Math.abs(k.h-C[i-1].c),Math.abs(k.l-C[i-1].c)):k.h-k.l),a=mean(tr.slice(-14))||1e-9,out=[];
  // volatility at the bar where a pattern ends: later bars (the breakout move itself) must not reshape the pattern
  const atrAt=e=>mean(tr.slice(Math.max(1,e-13),e+1))||a;
  const W=Math.min(m,160),b0=m-W,K=3,hi=[],lo=[];
  for(let i=b0+K;i<m-K;i++){
    let ph=true,pl=true;
    for(let j=1;j<=K;j++){
      if(C[i].h<=C[i-j].h||C[i].h<C[i+j].h)ph=false;
      if(C[i].l>=C[i-j].l||C[i].l>C[i+j].l)pl=false
    }
    if(ph)hi.push({i,v:C[i].h});
    if(pl)lo.push({i,v:C[i].l})
  }
  // ---- wedges and triangles: two converging lines through the last 3-4 swing highs and lows
  // The newest 1-2 swing points may belong to the move after a breakout, so older sets are tried too (newest first).
  const DROPS=[[0,0],[1,0],[0,1],[1,1],[2,0],[0,2],[2,1],[1,2],[2,2]];
  wedge:for(const[dh,dl]of DROPS){
  const Hs=hi.slice(Math.max(0,hi.length-dh-4),hi.length-dh),Ls=lo.slice(Math.max(0,lo.length-dl-4),lo.length-dl);
  if(Hs.length>=3&&Ls.length>=3&&Hs.length+Ls.length>=7){
    const st=Math.min(Hs[0].i,Ls[0].i),en=Math.max(Hs[Hs.length-1].i,Ls[Ls.length-1].i),span=en-st;
    if(span>=20&&span<=120){
      const a=atrAt(en);
      const fu=patFit(Hs),fl=patFit(Ls),U=i=>fu.ic+fu.sl*i,Lw=i=>fl.ic+fl.sl*i,su=fu.sl/a,sl=fl.sl/a,g0=U(st)-Lw(st),gE=U(ci)-Lw(ci),fl_=.02;
      let ins=0,cnt=0;
      for(let i=st;i<=en;i++){
        cnt++;
        if(C[i].h<=U(i)+.25*a&&C[i].l>=Lw(i)-.25*a)ins++
      }
      const frac=cnt?ins/cnt:0,conv=g0>0?gE/g0:1,okL=(f_,s_)=>f_.mad<=.35*a&&(Math.abs(s_)<=fl_||f_.r2>=.8);
      let name=null,bias=0;
      if(su<-fl_&&sl<-fl_&&su<sl){
        name='Falling wedge';
        bias=1
      }else if(su>fl_&&sl>fl_&&sl>su){
        name='Rising wedge';
        bias=-1
      }else if(su<-fl_&&sl>fl_){
        name='Symmetrical triangle'
      }
      else if(Math.abs(su)<=fl_&&sl>fl_){
        name='Ascending triangle';
        bias=1
      }else if(su<-fl_&&Math.abs(sl)<=fl_){
        name='Descending triangle';
        bias=-1
      }
      if(name&&okL(fu,su)&&okL(fl,sl)&&frac>=.93&&g0>=3*a&&conv>0&&conv<.85){
        const S=patState(C,a,U,Lw,en,ci);
        // a fit that uses swing points from after the break describes the breakout move, not the pattern: try older points
        if(S.bi!=null&&S.bi<=en)continue wedge;
        if(S.state!=='expired'){
          const tch=Math.min(4,Hs.length)+Math.min(4,Ls.length),fit=1-cl_((fu.mad+fl.mad)/2/(.35*a),0,1),t3=Math.max(2,Math.ceil(span/3)),v1=mean(C.slice(st,st+t3).map(k=>k.v)),v3=mean(C.slice(en-t3,en+1).map(k=>k.v)),vc=v1?cl_(1-v3/v1,0,.4)/.4:0;
          const quality=Math.round(30*tch/8+25*fit+15*frac+10*cl_((1-conv)/.5,0,1)+(span>=15&&span<=80?10:5)+10*vc),dir=S.dirB||(bias||S.near||1),lvl=S.bi!=null?(S.dirB>0?U(S.bi):Lw(S.bi)):(dir>0?U(ci):Lw(ci));
          out.push({name,kind:'wedge',bias,quality,state:S.state,dirB:S.dirB||0,age:S.age,volOK:S.volOK,level:lvl,target:lvl+dir*g0,stop:dir>0?Lw(ci)-.25*a:U(ci)+.25*a,U:{i0:st,v0:U(st),i1:ci,v1:U(ci)},L:{i0:st,v0:Lw(st),i1:ci,v1:Lw(ci)},bi:S.bi,rt:S.rt,hd:S.hd,ev:S.ev||[],bp:S.bi!=null?(S.dirB>0?U(S.bi):Lw(S.bi)):null,apex:gE>0&&g0>gE?Math.round(gE/((g0-gE)/(ci-st))):null});
          break wedge
        }
      }
    }
  }
  }
  // ---- trend channels: two parallel lines (one common slope) through the latest 3-5 swing highs and lows
  {
    let best=null;
    for(const[dh,dl]of DROPS){
    if(best)break;
    const hh=hi.slice(0,hi.length-dh),ll=lo.slice(0,lo.length-dl);
    for(const nh of[5,4,3])for(const nl of[5,4,3]){
      if(hh.length<nh||ll.length<nl||nh+nl<6)continue;
      const Hc=hh.slice(-nh),Lc=ll.slice(-nl),st=Math.min(Hc[0].i,Lc[0].i),en=Math.max(Hc[nh-1].i,Lc[nl-1].i),span=ci-st;
      if(span<30||span>155||ci-en>30)continue;
      const a=atrAt(en);
      const fu=patFit(Hc),fl=patFit(Lc),su=fu.sl/a,sl=fl.sl/a;
      if(Math.abs(su-sl)>Math.max(.02,.3*Math.max(Math.abs(su),Math.abs(sl))))continue;
      const s=(fu.sl+fl.sl)/2,cu=mean(Hc.map(p=>p.v-s*p.i)),cw=mean(Lc.map(p=>p.v-s*p.i)),U=i=>cu+s*i,Lw=i=>cw+s*i,w=cu-cw;
      if(w<3*a)continue;
      const du=mean(Hc.map(p=>Math.abs(p.v-U(p.i)))),dl=mean(Lc.map(p=>Math.abs(p.v-Lw(p.i))));
      if(du>.45*a||dl>.45*a)continue;
      let ins=0,cnt=0;
      for(let i=st;i<=en;i++){
        cnt++;
        if(C[i].h<=U(i)+.3*a&&C[i].l>=Lw(i)-.3*a)ins++
      }
      const frac=cnt?ins/cnt:0;
      if(frac<.9)continue;
      const fit=1-cl_((du+dl)/2/(.45*a),0,1),q=Math.round(30*Math.min(10,nh+nl)/10+25*fit+20*cl_((frac-.9)/.1,0,1)+(span>=40&&span<=130?15:8)+10*cl_(w/a/8,0,1)),S0=patState(C,a,U,Lw,en,ci);
      if(S0.state==='expired'||(S0.bi!=null&&S0.bi<=en))continue;
      if(!best||q>best.q)best={q,st,en,U,Lw,w,s,S0,a}
    }
    }
    if(best){
      const{st,en,U,Lw,w}=best,a=best.a,sa=best.s/a,bias=sa>.02?1:sa<-.02?-1:0,name=bias>0?'Ascending channel':bias<0?'Descending channel':'Horizontal channel';
      let S=best.S0;
      {
        let level,target,stop,pos=null;
        if(S.dirB){
          level=S.dirB>0?U(S.bi):Lw(S.bi);
          target=level+S.dirB*w;
          stop=S.dirB>0?U(ci)-.75*a:Lw(ci)+.75*a
        }else{
          pos=cl_((C[ci].c-Lw(ci))/w,0,1);
          S={...S,state:pos<=.2?'lower':pos>=.8?'upper':'inside'};
          if(pos<.5){
            level=Lw(ci);
            target=U(ci);
            stop=Lw(ci)-.5*a
          }else{
            level=U(ci);
            target=Lw(ci);
            stop=U(ci)+.5*a
          }
        }
        out.push({name,kind:'channel',bias,quality:best.q,state:S.state,dirB:S.dirB||0,age:S.age,volOK:S.volOK,level,target,stop,pos,width:w,U:{i0:st,v0:U(st),i1:ci,v1:U(ci)},L:{i0:st,v0:Lw(st),i1:ci,v1:Lw(ci)},M:{i0:st,v0:(U(st)+Lw(st))/2,i1:ci,v1:(U(ci)+Lw(ci))/2},bi:S.bi,rt:S.rt,hd:S.hd,ev:S.ev||[],bp:S.bi!=null?(S.dirB>0?U(S.bi):Lw(S.bi)):null,apex:null})
      }
    }
  }
  // ---- bull and bear flags: a sharp pole, then a short tight counter-trend channel. The flag may have ended up to
  // 12 bars ago (the bars after it are then the breakout and its retest), so the pole is searched before each flag end.
  for(const dir of[1,-1]){
    let found=false;
    for(let fe=ci-2;fe>=ci-12&&!found;fe-=2){
      const fromI=Math.max(0,fe-28),toI=fe-4;
      if(toI<=fromI+3)continue;
      let b=fromI;
      for(let i=fromI;i<=toI;i++){
        if(dir>0?C[i].h>C[b].h:C[i].l<C[b].l)b=i
      }
      const a0=Math.max(0,b-15),a1=b-3;
      if(a1<=a0||fe-b<4||fe-b>25)continue;
      let p0=a0;
      for(let i=a0;i<=a1;i++){
        if(dir>0?C[i].l<C[p0].l:C[i].h>C[p0].h)p0=i
      }
      const a=atrAt(fe),pole=dir>0?C[b].h-C[p0].l:C[p0].h-C[b].l;
      if(pole<3.5*a)continue;
      const Hp=[],Lp=[];
      for(let i=b+1;i<=fe;i++){
        Hp.push({i,v:C[i].h});
        Lp.push({i,v:C[i].l})
      }
      const fu=patFit(Hp),fl=patFit(Lp),U=i=>fu.ic+fu.sl*i,Lw=i=>fl.ic+fl.sl*i,su=fu.sl/a,sl=fl.sl/a,ok=dir>0?(su<=.02&&sl<=.02):(su>=-.02&&sl>=-.02);
      if(!ok||Math.abs(su-sl)>.06||fu.mad>.6*a||fl.mad>.6*a)continue;
      const fh=dir>0?Math.min(...Lp.map(p=>p.v)):Math.max(...Hp.map(p=>p.v)),retr=dir>0?(C[b].h-fh)/pole:(fh-C[b].l)/pole,wd=mean(Hp.map((p,j)=>p.v-Lp[j].v));
      if(retr>.5||wd>.6*pole)continue;
      let ins=0;
      for(let i=b+1;i<=fe;i++)if(C[i].h<=U(i)+.35*a&&C[i].l>=Lw(i)-.35*a)ins++;
      if(ins/(fe-b)<.9)continue;
      const S=patState(C,a,U,Lw,fe,ci);
      if(S.state==='expired'||(S.dirB&&S.dirB!==dir&&fe<ci-2))continue;
      const vp=mean(C.slice(p0,b+1).map(k=>k.v))||1,vf=mean(C.slice(b+1,fe+1).map(k=>k.v))||1,L_=fe-b;
      const quality=Math.round(25*cl_(pole/a/7,0,1)+20*(1-cl_(Math.abs(su-sl)/.06,0,1))+20*(1-cl_(retr/.5,0,1))+(L_>=5&&L_<=20?15:8)+20*cl_((1-vf/vp)/.4,0,1)),d=S.dirB||dir,lvl=S.bi!=null?(S.dirB>0?U(S.bi):Lw(S.bi)):(dir>0?U(ci):Lw(ci));
      out.push({name:dir>0?'Bull flag':'Bear flag',kind:'flag',bias:dir,quality,state:S.state,dirB:S.dirB||0,age:S.age,volOK:S.volOK,level:lvl,target:lvl+d*pole,stop:dir>0?fh-.25*a:fh+.25*a,U:{i0:b+1,v0:U(b+1),i1:ci,v1:U(ci)},L:{i0:b+1,v0:Lw(b+1),i1:ci,v1:Lw(ci)},pole:{i0:p0,v0:dir>0?C[p0].l:C[p0].h,i1:b,v1:dir>0?C[b].h:C[b].l},bi:S.bi,rt:S.rt,hd:S.hd,ev:S.ev||[],bp:S.bi!=null?(S.dirB>0?U(S.bi):Lw(S.bi)):null,apex:null});
      found=true
    }
  }
  const bonus={held:12,retest:10,breakout:8,about:6,lower:5,upper:5,inside:0,forming:0,failed:-5};
  return out.filter(p=>p.quality>=40).sort((x,y)=>(y.quality+(bonus[y.state]||0))-(x.quality+(bonus[x.state]||0))).slice(0,3)
}
// Raw pattern signal in [-1, 1] (direction x strength x quality). Used as-is for history (G indicator, no look-ahead);
// live values are additionally scaled by the pattern's own track record (patLive).
function patScore(p){
  if(!p)return null;
  const q=p.quality/100,d=p.dirB||p.bias;
  let v;
  switch(p.state){
    case'held':v=d;break;
    case'retest':v=.9*d;break;
    case'breakout':v=(p.volOK?1:.7)*d*(p.age<=6?1:.6);break;
    case'about':v=.4*p.bias;break;
    case'failed':v=-(p.rt!=null?.75:.6)*(p.dirB||p.bias);break;
    case'lower':v=.5+.25*p.bias;break;
    case'upper':v=-.5+.25*p.bias;break;
    case'inside':v=.2*p.bias;break;
    default:v=.15*p.bias
  }
  return v*q
}
const patBest=(s,iv)=>(((PAT[s]||{}).res||{})[iv]||[])[0]||null;
// ---- track record: every pattern event on every coin's 4-hour and daily history, checked after a fixed hold
const PBTH={'4h':[6,30],'1d':[5,20]},PBTL={'4h':['1 day','5 days'],'1d':['5 days','20 days']},PBTF={'1h':'4h','4h':'4h','1d':'1d','1w':'1d'};
function patEvt(p){
  if(!p)return null;
  if(p.state==='breakout'||p.state==='retest')return'breakout';
  if(p.state==='held')return'held';
  if(p.state==='failed')return p.rt!=null?'rfail':'bfail';
  if(p.state==='lower'||p.state==='upper')return p.state;
  return null
}
const patEvDir=(p,ev)=>ev==='lower'?1:ev==='upper'?-1:ev==='rfail'||ev==='bfail'?-(p.dirB||p.bias||1):(p.dirB||p.bias||1);
// Walks one candle series bar by bar. The decision at bar i sees bars up to i only (the slice ends at i; a copy of
// bar i stands in for the forming bar that patDetect drops). Returns after costs (0.2% round trip).
function patBTrun(K,H,step){
  const n=K.length,Hm=Math.max(...H),E_=[],seen=new Set(),lastT={};
  step=step||2;
  for(let i=160;i+Hm<n;i+=step){
    const off=i-159,P=patDetect(K.slice(off,i+1).concat([K[i]]));
    for(const p of P){
      if(p.quality<50)continue;
      const ev=patEvt(p);
      if(!ev)continue;
      if(p.bi!=null){
        const id=p.name+'|'+(p.bi+off)+'|'+ev;
        if(seen.has(id))continue;
        seen.add(id)
      }else{
        const id=p.name+'|'+ev,last=lastT[id];
        lastT[id]=i;
        if(last!=null&&i-last<10)continue
      }
      const d=patEvDir(p,ev),c0=K[i].c;
      E_.push({i,t:K[i].t,fam:patFam(p),name:p.name,ev,d,r:H.map(h=>d*(K[i+h].c/c0-1)-.002)})
    }
  }
  return E_
}
function patBTagg(evs){
  const res={},add=(k,e)=>{
    const o=res[k]||(res[k]={n:0,w:e.r.map(()=>0),s:e.r.map(()=>0)});
    o.n++;
    e.r.forEach((v,j)=>{
      o.s[j]+=v;
      if(v>0)o.w[j]++
    })
  };
  evs.forEach(e=>{
    add(e.tf+'|'+e.fam+'|'+e.ev,e);
    add(e.tf+'|all|'+e.ev,e)
  });
  for(const k in res){
    const o=res[k];
    o.hit=o.w.map(w=>+(w/o.n).toFixed(3));
    o.avg=o.s.map(s=>+(s/o.n).toFixed(4));
    o.hs=o.w.map(w=>+((w+3)/(o.n+6)).toFixed(3));
    delete o.s;
    delete o.w
  }
  return res
}
// Pooled over all coins; recomputed once a day (the server does it, devices reuse it from data/state.json).
async function patBTAll(force){
  const key=new Date().toISOString().slice(0,10)+'|'+A.map(a=>a.s).join(','),B=ST_.patbt;
  if(!force&&B&&B.key===key&&B.res)return B;
  const evs=[],stp=HEADLESS?2:3;   // the server checks every 2nd bar; a device computing it itself every 3rd (faster)
  for(const a of A){
    const R=RAW[a.s],D=R&&R.k1?R.k1.slice(-1100,-1):null;
    if(D&&D.length>220)patBTrun(D,PBTH['1d'],stp).forEach(e=>evs.push({...e,tf:'1d',s:a.s}));
    try{
      const K4=(await chartData(a,'4h')).slice(0,-1);
      if(K4.length>220)patBTrun(K4,PBTH['4h'],stp).forEach(e=>evs.push({...e,tf:'4h',s:a.s}))
    }catch(e){
    }
  }
  ST_.patbt={key,t:Date.now(),res:patBTagg(evs),n:evs.length,coins:A.length};
  return ST_.patbt
}
function patRel(p,tf){
  const B=ST_.patbt&&ST_.patbt.res,ev=patEvt(p);
  if(!B||!ev)return null;
  const t=PBTF[tf||p.tf]||'1d',fam=patFam(p),r=B[t+'|'+fam+'|'+ev],r2=B[t+'|all|'+ev],use=r&&r.n>=8?r:r2&&r2.n>=8?r2:null;
  return use?{...use,tf:t,ev,fam:use===r?fam:'all'}:null
}
// Live signal: the raw signal scaled by its track record (0.25x when such signals usually failed, up to 1.5x).
function patLive(p,tf){
  const v=patScore(p);
  if(v==null)return null;
  const r=patRel(p,tf);
  return r?v*cl_(1+3*(r.hs[1]-.5),.25,1.5):v
}
function patRelTxt(p,tf){
  const r=patRel(p,tf);
  if(!r)return'';
  return` Track record (${r.tf==='4h'?'4-hour':'daily'} charts, all coins): ${PEVN[r.ev]} of ${PFAM[r.fam]} were right ${Math.round(r.hit[1]*100)}% of the time after ${PBTL[r.tf][1]} (${r.n} cases, average ${r.avg[1]>=0?'+':''}${(r.avg[1]*100).toFixed(1)}% after costs).`
}
function patRead(p,iv){
  const up=(p.dirB||p.bias)>0,sd_=p.dirB?(p.dirB>0?'up':'down'):(p.bias>0?'up':p.bias<0?'down':'either way'),inv=f(p.stop),lv=f(p.level),tg=f(p.target),tr=patRelTxt(p,iv);
  if(p.kind==='channel'&&!p.dirB){
    const t={lower:`${p.name}: price is at the lower line (${lv}), the channel's buy zone${p.bias<0?' (against the falling trend, so keep it small)':''}. Target the upper line ${tg}; invalid on a close below ${inv}.`,
    upper:`${p.name}: price is at the upper line (${lv}), where rallies in this channel usually stall${p.bias>0?' (the trend is still up, so trim rather than sell)':''}. A close above ${f(p.level)} by a margin would be a breakout; the lower line is at ${tg}.`,
    inside:`${p.name}: price is inside the channel (${Math.round((p.pos||0)*100)}% of its width). Buy zone near ${f(p.L.v1)}, sell zone near ${f(p.U.v1)}.`,
    about:`${p.name}: price is pressing a channel line at ${lv}.`,forming:`${p.name} is forming.`}[p.state]||'';
    return t+` Quality ${p.quality}/100.`+tr
  }
  const base={forming:`${p.name} is still forming; a close beyond ${lv} (${sd_}) would trigger it.`,
  about:`${p.name}: price is pressing ${lv}; a break ${sd_} looks close. Wait for a close beyond it on rising volume.`,
  breakout:`${p.name}: broke ${sd_} ${p.age} bar${p.age===1?'':'s'} ago${p.volOK?' on strong volume':' on weak volume'}. ${up?'Buy a retest of':'Sell a retest of'} ${lv}; target ${tg}.`,
  retest:`${p.name}: broke ${sd_} and price is retesting ${lv} now. Wait for the retest to hold (a close back ${up?'above':'below'} the breakout bar) before acting; target ${tg}.`,
  held:`${p.name}: broke ${sd_}, retested ${lv} and the retest held. ${up?'Bullish':'Bearish'} continuation; target ${tg}.`,
  failed:p.rt!=null?`${p.name}: broke ${sd_}, but the retest of ${lv} failed and price is back inside: a ${up?'bull':'bear'} trap. Treat the opposite side as live.`:`${p.name}: the break ${sd_} failed and price is back inside, so treat the opposite side as live.`}[p.state]||'';
  return base+` Invalid ${up?'below':'above'} ${inv}. Quality ${p.quality}/100.`+tr
}
// Alerts: 4-hour, daily and weekly only (1-hour patterns are too noisy for the phone). Breakouts, retest outcomes and
// failures always; "about to break" and channel touches only on daily/weekly charts with quality 70+.
function patAlerts(s,res,M){
  const out=[];
  for(const iv of['4h','1d','1w']){
    const b=(res[iv]||[])[0];
    if(!b||b.quality<60)continue;
    const key=s+'|'+iv,sig=b.name+'|'+b.state+(b.rt!=null?'|r':''),big=iv!=='4h'&&b.quality>=70,ok=['breakout','held','failed'].includes(b.state)||(big&&['about','lower','upper'].includes(b.state));
    if(M[key]!==undefined&&M[key]!==sig&&ok)out.push(`${s} ${TFL[iv]}: ${b.name} ${patLbl(b)}. ${patRead(b,iv)}`);
    M[key]=sig
  }
  return out
}
async function patLoad(a){
  const p0=RAW[a.s]?+RAW[a.s].t.lastPrice:null,res={};
  for(const iv of['1h','4h','1d','1w']){
    try{
      const K=await chartData(a,iv),F=K.map(k=>({...k}));
      if(p0){
        const L=F[F.length-1];
        L.c=p0;
        L.h=Math.max(L.h,p0);
        L.l=Math.min(L.l,p0)
      }
      res[iv]=patDetect(F).map(p=>({...p,tf:iv}))
    }catch(e){
    }
  }
  PAT[a.s]={t:Date.now(),res};
  const M=ST_.pat||(ST_.pat={});
  delete M[a.s+'|1h'];
  patAlerts(a.s,res,M).forEach(m=>notify(m,'pat'))
}
async function patVerify(a){
  const ivs=['1h','4h','1d'],Ks=await Promise.all(ivs.map(iv=>chartData(a,iv).catch(()=>null))),key=a.s+Ks.map(K=>K?K[K.length-2].t:0).join('|');
  if(PATV[a.s]&&PATV[a.s].key===key)return PATV[a.s].v;
  const ev={breakout:[],retest:[]},H=10;
  Ks.forEach(K=>{
    if(!K)return;
    const F=K.map(k=>({...k})),seen=new Set();
    for(let i=140;i<F.length-H-1;i+=2){
      const p=patDetect(F.slice(i-130,i+1))[0];
      if(!p||p.quality<50||(p.state!=='breakout'&&p.state!=='retest'))continue;
      const id=p.name+'|'+(p.bi+i-130)+'|'+p.state;
      if(seen.has(id))continue;
      seen.add(id);
      const e=i-1;
      ev[p.state].push(p.dirB*(F[e+H].c/F[e].c-1)-.001)
    }
  });
  const st=a=>a.length?{n:a.length,hit:a.filter(v=>v>0).length/a.length,avg:mean(a),lb:wil(a.filter(v=>v>0).length,a.length)}:null,v={breakout:st(ev.breakout),retest:st(ev.retest)};
  PATV[a.s]={key,v};
  return v
}
// ===== SFP / failed auction finder =====
const SFPD={},SFPV={},SFPX={};
function sfpExtra(R){
  const ex=[],D=R.k1,n=D?D.length:0;
  if(n<60)return ex;
  const cl=D.map(k=>k.c);
  [50,100,200].forEach(m=>{
    const v=wmaAt(cl,n-1,m);
    if(v!=null)ex.push({kind:'MWA'+m,price:v})
  });
  const pl=[],ph=[];
  for(let i=4;i<n-4;i++){
    let a1=true,b1=true;
    for(let j=1;j<=4;j++){
      if(D[i].l>=D[i-j].l||D[i].l>D[i+j].l)a1=false;
      if(D[i].h<=D[i-j].h||D[i].h<D[i+j].h)b1=false
    }
    if(a1)pl.push(D[i].l);
    if(b1)ph.push(D[i].h)
  }
  pl.slice(-4).forEach(v=>ex.push({kind:'Daily support',price:v}));
  ph.slice(-4).forEach(v=>ex.push({kind:'Daily resistance',price:v}));
  const vp=vprof(D.slice(-90),40);
  ex.push({kind:'VAH',price:vp.vah},{kind:'VAL',price:vp.val});
  const KH=R.kh;
  if(KH&&KH.length>100){
    const v3=vprof(KH,48);
    ex.push({kind:'VAH 30d',price:v3.vah},{kind:'VAL 30d',price:v3.val});
    const days={};
    KH.forEach(k=>{
      const d=k.t-k.t%864e5;
      (days[d]=days[d]||[]).push(k)
    });
    const keys=Object.keys(days).map(Number).sort((a,b)=>a-b);
    keys.slice(0,-1).forEach(d=>{
      const bars=days[d];
      if(bars.length<12)return;
      const poc=vprof(bars,24).poc;
      let rev=false;
      for(const k of KH){
        if(k.t>=d+864e5&&k.l<=poc&&k.h>=poc){
          rev=true;
          break
        }
      }
      if(!rev)ex.push({kind:'nPOC',price:poc})
    })
  }
  return ex
}
function sfpScan(F,ctx){
  ctx=ctx||{};
  const n=F.length;
  if(n<80)return{ev:[],now:null,n};
  const Kp=3,dlt=F.map(k=>2*k.tb-k.v),dr=F.map((k,i)=>k.v?dlt[i]/k.v:0),cl=F.map(k=>k.c),tr=F.map((k,i)=>i?Math.max(k.h-k.l,Math.abs(k.h-F[i-1].c),Math.abs(k.l-F[i-1].c)):k.h-k.l),atr=em(tr,1/14);
  let pl=[],ph=[];
  for(let i=Kp;i<n-Kp;i++){
    let a1=true,b1=true;
    for(let j=1;j<=Kp;j++){
      if(F[i].l>=F[i-j].l||F[i].l>F[i+j].l)a1=false;
      if(F[i].h<=F[i-j].h||F[i].h<F[i+j].h)b1=false
    }
    if(a1)pl.push({i,v:F[i].l});
    if(b1)ph.push({i,v:F[i].h})
  }
  const prom=(q,s)=>{
    let e=s>0?0:1e18;
    for(let m=Math.max(0,q.i-8);m<=Math.min(n-1,q.i+Kp);m++)e=s>0?Math.max(e,F[m].h):Math.min(e,F[m].l);
    return Math.abs(e-q.v)>=1.5*atr[q.i]
  };
  pl=pl.filter(q=>prom(q,1));
  ph=ph.filter(q=>prom(q,-1));
  const blk=[];
  for(let b=0;b+10<=n;b+=10){
    const poc=vprof(F.slice(b,b+10),12).poc;
    let rev=1e9;
    for(let j=b+10;j<n;j++){
      if(F[j].l<=poc&&F[j].h>=poc){
        rev=j;
        break
      }
    }
    blk.push({end:b+9,poc,rev})
  }
  const cut=n-9,zonesFor=(j,P,ext,side,a)=>{
    const z=[],lo_=Math.min(P,ext)-.4*a,hi_=Math.max(P,ext)+.4*a,add=(kind,price)=>{
      if(price!=null&&isFinite(price)&&price>=lo_&&price<=hi_)z.push({kind,price,w:/^(nPOC|VAH|VAL|Daily|Channel)/.test(kind)?1:/^VWAP/.test(kind)?.5:.75})
    };
    const prof=vprof(F.slice(Math.max(0,j-60),j),30);
    add('VAH',prof.vah);
    add('VAL',prof.val);
    add('POC',prof.poc);
    blk.forEach(b=>{
      if(b.end<j-1&&b.rev>=j)add('nPOC',b.poc)
    });
    [50,100,200].forEach(m=>{
      if(j>=m){
        const v=wmaAt(cl,j-1,m);
        if(v!=null)add('MWA'+m,v)
      }
    });
    (side>0?pl:ph).filter(q=>q.i<j-Kp-4).slice(-6).forEach(q=>add(side>0?'Prior support':'Prior resistance',q.v));
    const tp=(side>0?pl:ph).filter(q=>q.i<j-Kp-1).slice(-4);
    if(tp.length>=3){
      const ft=patFit(tp);
      if(ft.r2>=.85&&ft.mad<=.35*a)add(side>0?'Channel trendline (lower)':'Channel trendline (upper)',ft.ic+ft.sl*j)
    }
    if(ctx.extra&&j>=cut)ctx.extra.forEach(q=>add(q.kind,q.price));
    const seen=new Set();
    return z.filter(q=>{
      const k=q.kind.replace(/ 30d$/,'');
      if(seen.has(k))return false;
      seen.add(k);
      return true
    })
  };
  const ev=[];
  let lastEnd=-1;
  for(let j=40;j<n;j++){
    if(j<=lastEnd)continue;
    const a=atr[j-1]||atr[j];
    for(const side of[1,-1]){
      const piv=(side>0?pl:ph).filter(q=>q.i<=j-Kp-2);
      if(!piv.length)continue;
      const q=piv[piv.length-1],P=q.v;
      let swept=false;
      for(let m=q.i+1;m<j;m++){
        if(side>0?F[m].l<P:F[m].h>P){
          swept=true;
          break
        }
      }
      if(swept)continue;
      const pierce=side>0?P-F[j].l:F[j].h-P;
      if(pierce<.15*a||pierce>2*a)continue;
      let r=-1;
      for(let k=0;k<=3&&j+k<n;k++){
        if(side>0?cl[j+k]>P:cl[j+k]<P){
          r=j+k;
          break
        }
      }
      const closedLast=n-2,state=r>=0?(r<=closedLast?'confirmed':'reclaiming'):(j+3<=closedLast?'failed':'sweeping'),lastB=r>=0?r:Math.min(j+3,n-1),sb=[];
      for(let m=j;m<=(r>=0?(r>j?r-1:j):lastB);m++)sb.push(m);
      let ext=P;
      for(let m=j;m<=lastB;m++)ext=side>0?Math.min(ext,F[m].l):Math.max(ext,F[m].h);
      const vsum=sum(sb.map(m=>F[m].v)),dsum=sum(sb.map(m=>dlt[m])),drS=vsum?dsum/vsum:0,w=dr.slice(Math.max(0,j-31),j-1),mu=mean(w),sg=sd(w),z=(drS-mu)/sg,pv=mean(F.slice(Math.max(0,j-21),j-1).map(k=>k.v))||1,vr=mean(sb.map(m=>F[m].v))/pv;
      const sellers=side>0?(drS<-.08&&z<-1):(drS>.08&&z>1),zones=zonesFor(j,P,ext,side,a),entry=r>=0?cl[r]:null,stop=side>0?ext-.25*a:ext+.25*a,ref=entry!=null?entry:P,risk=Math.abs(ref-stop)||a;
      const cand=[...(side>0?ph:pl).filter(p=>p.i<=j-Kp).slice(-6).map(p=>p.v),...zones.map(p=>p.price)],far=cand.filter(v=>side>0?v>ref+risk:v<ref-risk).sort((x,y)=>side>0?x-y:y-x),tp1=far.length?far[0]:ref+side*2*risk,rr=Math.abs(tp1-ref)/risk;
      const rb=r>=0?r-j:null,cW=sum(zones.map(p=>p.w)),qlt=Math.round(25*Math.min(cW,3)/3+25*(sellers?cl_((side>0?-z:z)/2.5,.3,1):0)+(r>=0?20*(rb<=0?1:rb===1?.8:rb===2?.6:.5):0)+15*(vr>=1.2?1:vr>=1?.6:.3)+15*cl_(rr/2.5,0,1)),
      waveOpp=r>=0&&!sellers&&(side>0?(dr[r]-mu)/sg>1.5:(mu-dr[r])/sg>1.5);
      let g='C';
      const major=zones.some(p=>p.w===1),strong=side>0?z<-1.5:z>1.5;
      if(r>=0&&sellers&&strong&&major&&cW>=1.75&&vr>=1.1&&rr>=1.5&&qlt>=65&&!waveOpp)g='A';
      else if(r>=0&&sellers&&major&&cW>=1.5&&rr>=1.2&&qlt>=45&&!waveOpp)g='B';
      ev.push({side,j,pi:q.i,P,ext,r:r>=0?r:null,rb,state,sb,drS,z,vr,sellers,waveOpp,zones,cW,entry,stop,tp1,rr,q:qlt,g,atr:a,t:F[j].t});
      lastEnd=r>=0?r+3:j+5;
      break
    }
  }
  ev.forEach(e=>{
    e.res='open';
    if(e.r==null||e.state!=='confirmed')return;
    for(let m=e.r+1;m<=n-2;m++){
      const hs=e.side>0?F[m].l<=e.stop:F[m].h>=e.stop,ht=e.side>0?F[m].h>=e.tp1:F[m].l<=e.tp1;
      if(hs){
        e.res='stopped';
        break
      }
      if(ht){
        e.res='target';
        break
      }
    }
  });
  const act=ev.filter(e=>e.state==='sweeping'||e.state==='reclaiming'||(e.state==='confirmed'&&e.res==='open'&&(n-2)-e.r<=8)||(e.state==='failed'&&(n-2)-(e.j+3)<=4&&e.cW>=1.5));
  let now=act.length?act[act.length-1]:null;
  if(!now){
    const p=cl[n-1],a=atr[n-1];
    let best=null;
    for(const side of[1,-1]){
      const piv=(side>0?pl:ph).filter(q=>q.i<=n-1-Kp);
      if(!piv.length)continue;
      const q=piv[piv.length-1],P=q.v;
      let swept=false;
      for(let m=q.i+1;m<n;m++){
        if(side>0?F[m].l<P:F[m].h>P){
          swept=true;
          break
        }
      }
      if(swept)continue;
      const dist=side>0?p-P:P-p;
      if(dist<0||dist>1.5*a)continue;
      const zs=zonesFor(n-1,P,P-side*.5*a,side,a);
      if(!zs.length)continue;
      if(!best||dist<best.dist)best={side,P,zones:zs,dist,state:'watching',atr:a,pi:q.i,j:n-1,r:null,entry:null,stop:null,tp1:null,rr:null,g:'-',q:0,res:'open'}
    }
    now=best
  }
  return{ev,now,n}
}
function sfpScore(e){
  if(!e)return null;
  if(e.state==='confirmed'&&e.res==='open')return e.side*(e.g==='A'?1:e.g==='B'?.6:.15)*(e.q/100);
  if(e.state==='reclaiming')return e.side*.25*(e.q/100+.3);
  if(e.state==='failed')return-e.side*.25;
  return 0
}
function sfpLabel(e){
  return{watching:'Watching',sweeping:'Sweep in progress',reclaiming:'Reclaiming (provisional)',failed:'Failed: no reclaim',confirmed:'Confirmed (grade '+e.g+')'+(e.res==='stopped'?' (stopped)':e.res==='target'?' (target hit)':'')}[e.state]
}
function sfpRead(e,iv){
  const L=e.side>0,sw=L?'swing low':'swing high',zk=e.zones.map(z=>z.kind).join(' + ')||'no confluence',ag=L?'sellers':'buyers',tr=L?'shorts':'longs',zs=e.z!=null?e.z.toFixed(1):'0';
  const m={watching:()=>`Watching the ${sw} at ${f(e.P)} (${zk}). Plan: wait for a sweep ${L?'below':'above'} it with aggressive ${ag}, then a reclaim within 1–3 candles. No entry yet; if the conditions are not met, stay out.`,
  sweeping:()=>`Sweep in progress ${L?'below':'above'} ${f(e.P)} (extreme ${f(e.ext)}; ${zk}). ${e.sellers?`Aggressive ${ag} are committing (delta z ${zs}).`:`No aggressive ${ag} yet (delta z ${zs}).`} Entry only if price closes back ${L?'above':'below'} ${f(e.P)} within 3 candles.`,
  reclaiming:()=>`Price is back ${L?'above':'below'} ${f(e.P)} after the sweep (provisional until the candle closes). ${e.sellers?`${ag[0].toUpperCase()+ag.slice(1)} committed (z ${zs}), so ${tr} are trapped.`:`${ag[0].toUpperCase()+ag.slice(1)} did not commit, so this is not the full setup.`}`,
  failed:()=>`The sweep of ${f(e.P)} did not reclaim within 3 candles: ${ag} got follow-through. Not the setup; stay out of the ${L?'long':'short'}.`,
  confirmed:()=>e.g==='C'?`Reclaim of ${f(e.P)} without both pieces (${e.sellers?'flow ok':'no aggressive '+ag}, ${e.zones.length} zone${e.zones.length===1?'':'s'}). Not the setup; stay out.`:`Failed ${L?'breakdown':'breakout'} confirmed (grade ${e.g}): swept ${f(e.P)} into ${zk}; ${e.sellers?`${ag} committed (z ${zs})`:'flow evidence partial'} and price reclaimed in ${e.rb+1} candle${e.rb?'s':''}. ${L?'Long':'Short'} idea: entry ~${f(e.entry)}, stop ${f(e.stop)}, target ${f(e.tp1)} (R:R ${e.rr.toFixed(1)}). Trapped ${tr} add fuel.${e.g==='B'?' Conditions only partly met: smaller size.':''}${e.res==='stopped'?' This setup has since been stopped out.':e.res==='target'?' This setup has since reached its target.':''}`}[e.state]();
  return m
}
async function sfpLoad(a){
  const R=RAW[a.s],p0=R?+R.t.lastPrice:null,res={},ex=R?sfpExtra(R):[];
  SFPX[a.s]=ex;
  for(const iv of['1h','4h','1d']){
    try{
      const K=await chartData(a,iv),F=K.map(k=>({...k}));
      if(p0){
        const L=F[F.length-1];
        L.c=p0;
        L.h=Math.max(L.h,p0);
        L.l=Math.min(L.l,p0)
      }
      res[iv]=sfpScan(F,{extra:ex})
    }catch(e){
    }
  }
  SFPD[a.s]={t:Date.now(),res};
  const M=ST_.sfp||(ST_.sfp={});
  for(const iv in res){
    const e=res[iv].now;
    if(!e)continue;
    const key=a.s+'|'+iv,sig=e.state+'|'+e.side+'|'+e.P.toFixed(6)+'|'+e.g;
    if(M[key]!==undefined&&M[key]!==sig&&((e.state==='confirmed'&&(e.g==='A'||e.g==='B'))||(e.state==='sweeping'&&e.cW>=1.5)))notify(`${a.s} ${iv}: SFP ${sfpLabel(e).replace(/^./,c=>c.toLowerCase())}. ${sfpRead(e,iv)}`,'sfp');
    M[key]=sig
  }
}
async function sfpVerify(a){
  const ivs=['1h','4h','1d'],Ks=await Promise.all(ivs.map(iv=>chartData(a,iv).catch(()=>null))),key=a.s+Ks.map(K=>K?K[K.length-2].t:0).join('|');
  if(SFPV[a.s]&&SFPV[a.s].key===key)return SFPV[a.s].v;
  const rec=[];
  Ks.forEach(K=>{
    if(!K)return;
    const F=K.map(k=>({...k})),{ev}=sfpScan(F,null);
    ev.forEach(e=>{
      if(e.state!=='confirmed')return;
      const risk=Math.abs(e.entry-e.stop);
      if(!(risk>0))return;
      let R_=null;
      for(let m=e.r+1;m<=Math.min(e.r+10,F.length-2);m++){
        const hs=e.side>0?F[m].l<=e.stop:F[m].h>=e.stop,ht=e.side>0?F[m].h>=e.tp1:F[m].l<=e.tp1;
        if(hs){
          R_=-1;
          break
        }
        if(ht){
          R_=e.rr;
          break
        }
      }
      if(R_==null){
        const m=e.r+10;
        if(m>F.length-2)return;
        R_=e.side*(F[m].c-e.entry)/risk
      }
      rec.push({R:R_-.002*e.entry/risk,g:e.g,rr:e.rr})
    })
  });
  const st=x=>{
    if(!x.length)return null;
    const n=x.length,w=x.filter(v=>v.R>0).length,be=1/(1+mean(x.map(v=>v.rr))),lb=wil(w,n),avg=mean(x.map(v=>v.R));
    return{n,hit:w/n,avg,lb,be,verified:n>=20&&lb>be&&avg>0,cand:n>=10&&avg>0}
  },v={A:st(rec.filter(q=>q.g==='A')),B:st(rec.filter(q=>q.g==='B')),all:st(rec.filter(q=>q.g!=='C'))};
  SFPV[a.s]={key,v};
  return v
}
// ===== advisor report =====
function advCalib(h_){
  const L=((ST_.adv||{}).log||[]),k=h_==='LT'?'o90':'o30',d=h_==='LT'?'dLT':'dMT',r=L.filter(q=>q[k]&&(q[k].v==='right'||q[k].v==='wrong')&&q[d]!==0);
  return{n:r.length,real:r.length?r.filter(q=>q[k].v==='right').length/r.length:null}
}
const advCert=(c,h_)=>{
  const k=advCalib(h_);
  return k.n>=8?{v:Math.round((c*8+k.real*100*k.n)/(8+k.n)),cal:true,n:k.n,real:k.real}:{v:c,cal:false,n:k.n}
};
function posText(v){
  const pcs=Math.abs(v.pnl*100).toFixed(1)+'%',base=v.pnl>=0?`You are up ${pcs} on this position.`:`You are down ${pcs} on this position.`;
  return{EXIT:`${base} Price has broken your safety line (${f(v.stop)}). Selling now limits the damage; waiting for a recovery is a gamble.`,'TAKE PROFIT':`${base} Consider selling part of it (about a quarter to a half) near ${f(v.tp1)} and moving your safety line up to ${f(v.stop)}.`,REDUCE:`${base} The signals have turned against you. Consider reducing by a third to a half.`,ADD:`${base} Price is back in a good buy area. A small addition is reasonable if you are comfortable with the extra risk.`,HOLD:`${base} The trend still supports holding. Keep your safety line at ${f(v.stop)}.`,WAIT:`${base} Nothing to do right now. Keep your safety line at ${f(v.stop)}.`}[v.act]
}
const evNote_=()=>{
  const e=evNext();
  return e&&e.h<72&&e.h>-6
};
function advCompute(a,x){
  const off=((ST_.adv||{}).tune||{})[a.s]||0,s=x.s,m=x.m,p=x.p,at=x.atr,S1=x.sup[0]?x.sup[0].v:p-1.5*at,R1=x.res[0]?x.res[0].v:p+1.5*at,a200=m[200]!=null?p>m[200]:null;
  let inv,dL;
  const tL=.35+off,hL=.12+off/2;
  if(s.LT>=tL&&a200!==false){
    inv={act:'Accumulate',txt:'Build or add to a position gradually, in several smaller purchases rather than all at once.'};
    dL=1
  }
  else if(s.LT>=hL){
    inv={act:'Hold and add on dips',txt:'Keep what you own. Add a little only when the price pulls back to the buy area below.'};
    dL=1
  }
  else if(s.LT>-.15){
    inv={act:'Hold, do not add',txt:'The long-term picture is mixed. Keep existing holdings but wait before buying more.'};
    dL=0
  }
  else if(s.LT>-.4){
    inv={act:'Be cautious',txt:'The long-term picture has weakened. Avoid new money for now and consider trimming if this coin is a large share of your portfolio.'};
    dL=-1
  }
  else{
    inv={act:'Reduce',txt:'The long-term picture is poor. Reducing exposure and waiting for a clear recovery is the safer path.'};
    dL=-1
  }
  let trd,dM;
  const tM=.35+off,hM=.12+off/2;
  if(s.MT>=tM){
    trd={act:'Buy dips',txt:`Look to buy pullbacks into the buy area (${f(S1-.5*at)} to ${f(S1+.25*at)}). First profit target near ${f(R1)}.`};
    dM=1
  }
  else if(s.MT>=hM){
    trd={act:'Small buys on dips',txt:`Only small purchases near ${f(S1)}, and take some profit near ${f(R1)}.`};
    dM=1
  }
  else if(s.MT>-.12){
    trd={act:'Wait',txt:`No clear edge. Price is likely to move between ${f(S1)} and ${f(R1)}; wait for a clearer signal.`};
    dM=0
  }
  else if(s.MT>-.35){
    trd={act:'Take profits on bounces',txt:`Sell part of a trade into rallies toward ${f(R1)}. Avoid buying until the trend improves.`};
    dM=-1
  }
  else{
    trd={act:'Stay out',txt:`The medium-term trend is down. Stay out or reduce; consider buying only after price reclaims ${f(R1)}.`};
    dM=-1
  }
  const near=Math.abs(s.ST)>.2&&dM!==0&&Math.sign(s.ST)!==Math.sign(s.MT)?'Over the next few days price may move against this view. Be patient and use limit orders instead of chasing.':s.ST>.2?'The next few days look supportive.':s.ST<-.2?'The next few days look weak; expect choppy or lower prices.':'The next few days look neutral.';
  const cM=advCert(x.cf.MT,'MT'),cL=advCert(x.cf.LT,'LT'),vol=x.atrp*100,disg=(Math.abs(s.ST-s.MT)+Math.abs(s.MT-s.LT))/2;
  let rk=1+cl_(vol/6,0,1)*4+cl_(-x.dd,0,.8)/.8*2+disg*2+(x.fz!=null&&Math.abs(x.fz)>2?1:0);
  rk=Math.round(cl_(rk+(x.reg&&x.reg.code==='volatile'?1:0)+(evNote_()?.5:0),1,10));
  const rl=rk<=3?'Low':rk<=6?'Medium':rk<=8?'High':'Very high';
  const rwhy=[`daily price swings average about ${vol.toFixed(1)}%`,x.dd<-.3?`the price is ${(-x.dd*100).toFixed(0)}% below its recent high`:null,disg>.35?'the short-, medium- and long-term signals disagree':null,x.fz!=null&&Math.abs(x.fz)>2?'many traders are crowded on one side':null].filter(Boolean);
  const size={Low:'a core holding is reasonable (roughly a quarter to a third of a crypto portfolio)',Medium:'a moderate holding of about 10 to 20% of a crypto portfolio',High:'keep it small, around 5 to 10% of a crypto portfolio',['Very high']:'treat it as speculative: 5% or less of a crypto portfolio'}[rl];
  const it=[],add=(w,sg,t)=>it.push({w,sg,t}),pT=patBest(a.s,'4h')||patBest(a.s,'1d'),sfE=(((SFPD[a.s]||{}).res||{})['4h']||{}).now,oc=OFSC[a.s],gx=GX[a.s];
  if(m[200]!=null)add(.9,a200?1:-1,a200?`The price is above its long-term average (${f(m[200])}), which usually means the bigger trend is up.`:`The price is below its long-term average (${f(m[200])}), which usually means the bigger trend is down.`);
  if(m[50]!=null&&m[100]!=null&&m[200]!=null&&((m[50]>m[100]&&m[100]>m[200])||(m[50]<m[100]&&m[100]<m[200])))add(.6,m[50]>m[100]?1:-1,m[50]>m[100]?'The short, medium and long-term averages are lined up upward.':'The short, medium and long-term averages are lined up downward.');
  if(Math.abs(x.ret7)>.03)add(.4,x.ret7>0?1:-1,`The price ${x.ret7>0?'rose':'fell'} ${Math.abs(x.ret7*100).toFixed(1)}% over the past week.`);
  if(Math.abs(x.c7)>.03)add(.5,x.c7>0?1:-1,x.c7>0?'Buyers have been more active than sellers recently.':'Sellers have been more active than buyers recently.');
  if(x.fz!=null&&Math.abs(x.fz)>1.5)add(.6,x.fz>0?-1:1,x.fz>0?'Many traders are betting on a rise (their borrowing costs are high), which raises the risk of a sharp pullback.':'Many traders are betting on a fall, which can fuel a bounce if they turn out to be wrong.');
  if(x.topr!=null&&(x.topr>1.3||x.topr<.8))add(.4,x.topr>1.3?1:-1,x.topr>1.3?'Large traders lean towards rising prices.':'Large traders lean towards falling prices.');
  if(x.dd<-.35)add(.5,1,`The price is ${(-x.dd*100).toFixed(0)}% below its recent high, so gradual buying is cheaper than at the peak.`);
  else if(x.dd>-.08)add(.3,-1,'The price is close to its recent high, so there is less room for error.');
  if(Math.abs(p-S1)<=.6*at)add(.5,1,`The price sits near a support area (${f(S1)}) where buyers have stepped in before.`);
  if(Math.abs(p-R1)<=.6*at)add(.5,-1,`The price is near a resistance area (${f(R1)}) where sellers have appeared before.`);
  if(gx&&gx.MT&&gx.MT.s)add(.6*(.4+gRel(a.s,'MT')),gx.MT.s,`Our G indicator signals ${gx.MT.s>0?'buying':'selling'} for the coming weeks (walk-forward reliability: ${wfRate(BT[a.s]&&BT[a.s].wf&&BT[a.s].wf.MT)}).`);
  if(pT&&pT.quality>=55&&['about','breakout','retest','held','failed','lower','upper'].includes(pT.state)){
    const sg_=Math.sign(patScore(pT)||0),rl_=patRel(pT,pT.tf);
    if(sg_)add(pT.state==='held'?.7:.5,sg_,`A ${pT.name.toLowerCase()} on the ${TFL[pT.tf]||pT.tf} chart (${patLbl(pT)}) points ${sg_>0?'up':'down'}${rl_?`; such signals were right ${Math.round(rl_.hit[1]*100)}% of the time (${rl_.n} cases)`:''}.`)
  }
  if(sfE&&sfE.state==='confirmed'&&sfE.g!=='C'&&sfE.res==='open')add(.7,sfE.side,`A reversal setup (a sweep of ${f(sfE.P)} that failed) is active and points ${sfE.side>0?'up':'down'}.`);
  if(oc&&Date.now()-oc.t<6e5&&Math.abs(oc.score)>.15)add(.4,oc.score>0?1:-1,`Live order flow leans towards ${oc.score>0?'buyers':'sellers'}.`);
  const lq_=LTQ[a.s],vm_=(VOLM[a.s]||{}).m;
  if(lq_&&lq_.pct!=null&&lq_.ma!=null){
    const mu_=lq_.ratio,nm=lq_.has200?'200-week':'since-listing';
    if(lq_.pct<.2)add(.8,1,`The price is ${mu_>=1?((mu_-1)*100).toFixed(0)+'% above':((1-mu_)*100).toFixed(0)+'% below'} its ${nm} average, one of the cheaper zones in its history.`);
    else if(lq_.pct>.85)add(.8,-1,`The price is ${mu_.toFixed(1)} times its ${nm} average, historically an expensive zone.`)
  }
  if(lq_&&lq_.qpos<.2)add(.5,1,'Along its long-term growth channel the price sits on the cheap side.');
  else if(lq_&&lq_.qpos>.85)add(.5,-1,'Along its long-term growth channel the price sits on the expensive side.');
  if(vm_&&vm_.rv>1.3)add(.5,vm_.cvd.s7>=0?1:-1,`Trading volume is ${vm_.rv.toFixed(1)} times its monthly average, mostly ${vm_.cvd.s7>=0?'from buyers':'from sellers'}.`);
  if(vm_&&vm_.ratio&&vm_.ratio.y>vm_.ratio.a30*1.4)add(.4,-1,'A large share of recent trading is leveraged (futures), which makes moves less reliable.');
  const cx_=CTX,ch_=CHN[a.s]||{},ev_=evNext();
  if(cx_.fng!=null&&(cx_.fng<=25||cx_.fng>=75))add(.4,cx_.fng<=25?1:-1,cx_.fng<=25?`Market sentiment is extreme fear (${cx_.fng}). Moments like this have often been decent long-term entry points, although fear can last a while.`:`Market sentiment is extreme greed (${cx_.fng}), which has often come before pullbacks.`);
  if(cx_.stable30!=null&&Math.abs(cx_.stable30)>.02)add(.3,cx_.stable30>0?1:-1,cx_.stable30>0?'The supply of stablecoins is growing, which means fresh money is available to enter crypto.':'The supply of stablecoins is shrinking, which means money is leaving crypto.');
  if(ch_.mvrvPct!=null&&(ch_.mvrvPct<.2||ch_.mvrvPct>.85))add(.7,ch_.mvrvPct<.2?1:-1,ch_.mvrvPct<.2?'On-chain, holders are on average close to break-even, a zone that has often been a good long-term entry.':'On-chain, holders are sitting on large paper gains, a zone that has often come before sell-offs.');
  if(a.s==='BTC'&&HC.ok){
    const hz_=HC;
    if(hz_.ph==='buy')add(hz_.strong==='buy'?1:.7,1,`Halving cycle: the historical buy window is open (day ${hz_.day} of the cycle, until ${hvFmt(hz_.w.buy[1])}). Past cycle lows came 513-542 days before a halving and 77-87% below the peak${hz_.inZone?'; the price is in that zone':hz_.dd!=null?'; the price is '+(-hz_.dd*100).toFixed(0)+'% below this cycle\'s peak':''}.`);
    else if(hz_.ph==='acc')add(.5,1,'Halving cycle: pre-halving accumulation phase; in past cycles the price rose strongly from the low into the next halving.');
    else if(hz_.ph==='buyA')add(.3,1,`Halving cycle: the historical buy window opens around ${hvFmt(hz_.w.buy[0])}.`);
    else if(hz_.ph==='sell')add(hz_.strong==='sell'?1:.7,-1,`Halving cycle: the historical sell window is open (past peaks came 526-548 days after the halving, until ${hvFmt(hz_.w.sell[1])}).`);
    else if(hz_.ph==='sellA')add(.4,-1,`Halving cycle: the historical sell window opens around ${hvFmt(hz_.w.sell[0])}.`);
    else if(hz_.ph==='bear')add(.4,-1,'Halving cycle: bear phase after the cycle peak; past bear markets bottomed about a year after the peak.');
    else if(hz_.ph==='bull')add(.3,1,'Halving cycle: post-halving bull phase.')
  }
  if(ch_.tvl30!=null&&Math.abs(ch_.tvl30)>.1)add(.35,ch_.tvl30>0?1:-1,`Money locked in this network's apps ${ch_.tvl30>0?'grew':'fell'} ${Math.abs(ch_.tvl30*100).toFixed(0)}% over 30 days.`);
  if(x.reg&&x.reg.code==='volatile')add(.5,-1,'The market is unusually volatile right now, so signals are less reliable and position sizes should be smaller.');
  const evNote=ev_&&ev_.h<72&&ev_.h>-6?`A major event (${ev_.n}) is due ${ev_.h<24?'within a day':ev_.h<60?'in about 2 days':'in about '+Math.round(ev_.h/24)+' days'}. Expect sharper swings; keep position sizes smaller and avoid chasing moves.`:null;
  const main=Math.sign(s.MT*.6+s.LT*.4)||1,top=(sg_)=>it.filter(q=>q.sg===sg_).sort((u,v)=>v.w-u.w).slice(0,3).map(q=>q.t),sup=top(main),opp=top(-main);
  const pv=posAct(a,x),pos=pv?{v:pv,txt:posText(pv)}:null,prob=x.pUp,
  bottom=`${inv.act} for the long term; ${trd.act.toLowerCase()} for the next 1 to 4 weeks.`,
  own=dL>0?`If you already own it: keep it, and ${dM>0?'add on dips to the buy area':'do not add yet'}.`:dL===0?'If you already own it: keep it, but do not add for now.':'If you already own it: consider trimming, especially if it is a large part of your portfolio.',
  notOwn=dM>0?`If you do not own it: start with a small first purchase near the buy area, not at the current price if it has just jumped.`:dM===0?'If you do not own it: wait. There is no clear advantage in buying today.':'If you do not own it: stay out for now and revisit when the picture improves.',
  change=[`A daily close below ${f(S1-.5*at)} would weaken the short-term view.`,m[200]!=null?`A daily close ${a200?'below':'above'} the long-term average (${f(m[200])}) would ${a200?'weaken':'improve'} the long-term view.`:null,`A move ${dM>=0?'above':'below'} ${f(dM>=0?R1:S1)} on strong buying volume would ${dM>=0?'strengthen':'confirm'} the view.`].filter(Boolean);
  return{inv,trd,dL,dM,near,cM,cL,rk,rl,rwhy,size,sup,opp,pos,prob,bottom,own,notOwn,change,S1,R1,buyLo:S1-.5*at,buyHi:S1+.25*at,safety:S1-.5*at,m200:m[200],evNote,phase:x.reg?REGN[x.reg.code]:null}
}
function advLog(a,x,now){
  const A_=ST_.adv||(ST_.adv={log:[],tune:{}});
  A_.tune[a.s]=A_.tune[a.s]||0;
  for(const r of A_.log){
    if(r.s!==a.s)continue;
    const age=(now-r.t)/864e5,ret=x.p/r.p-1;
    for(const[k,d,dk]of[['o7',7,'dMT'],['o30',30,'dMT'],['o90',90,'dLT']]){
      if(r[k]!=null||age<d)continue;
      if(age>d*1.7){
        r[k]={v:'na'};
        continue
      }
      const mv=ret/(r.atrp*Math.sqrt(d)*1.2),dir=r[dk];
      let v;
      if(dir>0)v=mv>.15?'right':mv<-.15?'wrong':'mixed';
      else if(dir<0)v=mv<-.15?'right':mv>.15?'wrong':'mixed';
      else v=Math.abs(mv)<=.5?'right':'wrong';
      r[k]={v,ret};
      if(k!=='o7'&&dir!==0&&v!=='mixed')A_.tune[a.s]=cl_(A_.tune[a.s]+a.a*(v==='wrong'?.5:-.2)*.3,0,.2)
    }
  }
  const ad=advCompute(a,x),last=[...A_.log].reverse().find(r=>r.s===a.s);
  if(!last||now-last.t>6048e5||((last.inv!==ad.inv.act||last.trd!==ad.trd.act)&&now-last.t>864e5)){
    A_.log.push({s:a.s,t:now,p:x.p,atrp:x.atrp,inv:ad.inv.act,trd:ad.trd.act,dLT:ad.dL,dMT:ad.dM,cL:ad.cL.v,cM:ad.cM.v,rk:ad.rk})
  }
  A_.log=A_.log.slice(-400);
  save()
}
function advStats(){
  const L=((ST_.adv||{}).log||[]),g=(k,d)=>{
    const r=L.filter(q=>q[k]&&(q[k].v==='right'||q[k].v==='wrong')&&q[d]!==0);
    return r.length?{n:r.length,hit:r.filter(q=>q[k].v==='right').length/r.length,cert:mean(r.map(q=>d==='dLT'?q.cL:q.cM))}:null
  };
  return{w1:g('o7','dMT'),m1:g('o30','dMT'),m3:g('o90','dLT')}
}
// ===== volume metrics, spot CVD in USD, 200-week MA quantile regression =====
const VOLM={},LTQ={},PKL={};
const qv_=k=>k.qv!=null&&!isNaN(k.qv)?k.qv:k.v*k.c,tq_=k=>k.tq!=null&&!isNaN(k.tq)?k.tq:k.tb*k.c;
const usd=v=>{
  const a=Math.abs(v),s=v<0?'-':'';
  return s+'$'+(a>=1e9?(a/1e9).toFixed(2)+'B':a>=1e6?(a/1e6).toFixed(1)+'M':a>=1e3?(a/1e3).toFixed(0)+'K':a.toFixed(0))
};
async function perpKl(a,iv,lim){
  const k=a.s+iv,c=PKL[k];
  if(c&&Date.now()-c.t<(TTL[iv]||6e4)*2)return c.K;
  const r=await fu(`/fapi/v1/klines?symbol=${a.p}&interval=${iv}&limit=${lim||500}`),K=r?r.map(pk):null;
  PKL[k]={t:Date.now(),K};
  return K
}
function volMetrics(D,pD){
  const n=D.length,e=n-2;
  if(e<35)return null;
  const S=D.map(qv_),T=D.map(tq_),dl=D.map((k,i)=>2*T[i]-S[i]),av=(a,w)=>mean(a.slice(e-w+1,e+1)),sh=(w)=>sum(T.slice(e-w+1,e+1))/(sum(S.slice(e-w+1,e+1))||1);
  const m={spot:{y:S[e],a7:av(S,7),a30:av(S,30)},buyS:{y:T[e]/(S[e]||1),a7:sh(7),a30:sh(30)},cvd:{y:dl[e],a7:av(dl,7),a30:av(dl,30),s7:sum(dl.slice(e-6,e+1)),s30:sum(dl.slice(e-29,e+1))}};
  if(pD&&pD.length>35){
    const pe=pD.length-2,PS=pD.map(qv_),PT=pD.map(tq_),pav=(a,w)=>mean(a.slice(pe-w+1,pe+1)),psh=w=>sum(PT.slice(pe-w+1,pe+1))/(sum(PS.slice(pe-w+1,pe+1))||1);
    m.perp={y:PS[pe],a7:pav(PS,7),a30:pav(PS,30)};
    m.buyP={y:PT[pe]/(PS[pe]||1),a7:psh(7),a30:psh(30)};
    m.ratio={y:m.perp.y/m.spot.y,a7:m.perp.a7/m.spot.a7,a30:m.perp.a30/m.spot.a30};
    m.tot={y:m.spot.y+m.perp.y,a7:m.spot.a7+m.perp.a7,a30:m.spot.a30+m.perp.a30}
  }
  m.rv=m.spot.y/(m.spot.a30||1);
  m.rv7=m.spot.a7/(m.spot.a30||1);
  return m
}
function qFit(x,y,t){
  const n=x.length,sx=sum(x),sy=sum(y),sxx=sum(x.map(v=>v*v)),sxy=sum(x.map((v,i)=>v*y[i]));
  let b=(n*sxy-sx*sy)/((n*sxx-sx*sx)||1),a=(sy-b*sx)/n;
  for(let it=0;it<80;it++){
    const w=x.map((v,i)=>{
      const r=y[i]-a-b*v;
      return(r>=0?t:1-t)/Math.max(Math.abs(r),1e-4)
    }),Sw=sum(w),Swx=sum(w.map((q,i)=>q*x[i])),Swxx=sum(w.map((q,i)=>q*x[i]*x[i])),Swy=sum(w.map((q,i)=>q*y[i])),Swxy=sum(w.map((q,i)=>q*x[i]*y[i])),d=Sw*Swxx-Swx*Swx;
    if(Math.abs(d)<1e-12)break;
    const nb=(Sw*Swxy-Swx*Swy)/d,na=(Swy-nb*Swx)/Sw,done=Math.abs(nb-b)<1e-8&&Math.abs(na-a)<1e-8;
    a=na;
    b=nb;
    if(done)break
  }
  return{a,b}
}
function lqCompute(W){
  const n=W.length;
  if(n<40)return null;
  const y=W.map(w=>Math.log(w.c)),X=i=>Math.log(i+14),x=W.map((w,i)=>X(i)),taus=[.05,.25,.5,.75,.95],qr=taus.map(t=>({t,...qFit(x,y,t)})),has200=n>=200,
  ma=W.map((w,i)=>{
    const L=Math.min(i+1,200);
    return(has200?i+1>=200:i+1>=26)?mean(W.slice(i-L+1,i+1).map(q=>q.c)):null
  }),rt=W.map((w,i)=>ma[i]?w.c/ma[i]:null).filter(v=>v!=null),cur=W[n-1].c,mn=ma[n-1],ratio=mn?cur/mn:null,pct=ratio!=null&&rt.length>10?rt.filter(v=>v<=ratio).length/rt.length:null;
  const xc=X(n-1),vals=qr.map(q=>Math.exp(q.a+q.b*xc)),yc=Math.log(cur);
  let qpos;
  if(yc<=Math.log(vals[0]))qpos=0;
  else if(yc>=Math.log(vals[4]))qpos=1;
  else{
    let k=0;
    while(k<3&&yc>Math.log(vals[k+1]))k++;
    qpos=taus[k]+(yc-Math.log(vals[k]))/((Math.log(vals[k+1])-Math.log(vals[k]))||1)*(taus[k+1]-taus[k])
  }
  return{n,has200,ma:mn,maArr:ma,ratio,pct,qr,vals,qpos,taus,X,closes:W.map(w=>w.c),t:W.map(w=>w.t)}
}
async function volLoad(a){
  const R=RAW[a.s];
  if(!R)return;
  let pD=null,W=null;
  try{
    pD=await perpKl(a,'1d',120)
  }catch(e){
  }
  try{
    W=await chartData(a,'1w')
  }catch(e){
  }
  VOLM[a.s]={t:Date.now(),m:volMetrics(R.k1,pD),perp:!!pD};
  if(W){
    const F=W.map(k=>({t:k.t,c:k.c}));
    F[F.length-1].c=+R.t.lastPrice||F[F.length-1].c;
    LTQ[a.s]=lqCompute(F)
  }
}
const lqVerdict=q=>{
  if(!q||q.pct==null)return null;
  const p=q.pct,qp=q.qpos;
  return p<.2&&qp<.4?'cheap':p>.85||qp>.85?'expensive':p<.4?'on the cheaper side':p>.7?'on the pricier side':'fair'
};
// ===== Bitcoin halving cycle (v6.3) =====
// Timing model from the halving charts: cycle low about 513-542 days before a halving, cycle peak about 526-548 days
// after it, the bear low about 363-410 days after the peak and 77-87% below it (the 78.6%-87% Fibonacci zone).
// Past cycles use fixed reference prices (daily highs and lows on major exchanges). The current cycle's peak and low are
// read from live weekly candles. Windows for a cycle only use cycles that were complete at the time (no look-ahead).
const HVDAY=864e5,HVM=30,hvD=s=>Date.parse(s+'T00:00:00Z');
const HVC=[
  {h:'2012-11-28',hp:12.35,pk:'2013-11-30',pp:1163,bt:'2015-01-14',bp:152.4},
  {h:'2016-07-09',hp:650.6,pk:'2017-12-17',pp:19666,bt:'2018-12-15',bp:3122},
  {h:'2020-05-11',hp:8566,pk:'2021-11-10',pp:69000,bt:'2022-11-21',bp:15476},
  {h:'2024-04-20',hp:63850,pk:'2025-10-06',pp:126200,bt:null,bp:null}
].map(c=>({...c,H:hvD(c.h),P:c.pk?hvD(c.pk):null,B:c.bt?hvD(c.bt):null}));
const HVPH={
  bull:{lab:'Post-halving bull phase',act:'Hold',col:'#6c9cff',s:.3},
  sellA:{lab:'Sell window approaching',act:'Hold, prepare to take profits',col:'#e8b04a',s:-.1},
  sell:{lab:'Historical SELL window',act:'Take profits in steps',col:'#e5677a',s:-.6},
  bear:{lab:'Bear phase',act:'Wait, do not chase bounces',col:'#b05a7a',s:-.3},
  buyA:{lab:'Buy window approaching',act:'Prepare cash, wait for the window',col:'#8fd3c8',s:.15},
  buy:{lab:'Historical BUY window',act:'Accumulate in steps',col:'#3fb6a8',s:.6},
  acc:{lab:'Pre-halving accumulation',act:'Accumulate or hold',col:'#2fa39a',s:.4},
  halv:{lab:'Halving',act:'Hold',col:'#7cd6ff',s:.3}
};
let HC={ok:false},HCK=null;
const hvDays=(a,b)=>Math.round((b-a)/HVDAY);
// Historical durations from cycles [0, upto): halving->peak (cycles from index 1 when possible: the 2013 cycle was much shorter),
// peak->low, low->next halving, peak drawdown.
function hvStats(C,upto){
  const done=C.slice(0,upto),hp=done.filter(c=>c.P!=null).map(c=>hvDays(c.H,c.P)),pick=hp.length>1?hp.slice(1):hp,pb=[],bh=[],dd=[];
  done.forEach((c,i)=>{
    if(c.B==null||c.P==null)return;
    pb.push(hvDays(c.P,c.B));
    dd.push(c.bp/c.pp-1);
    const n=C[i+1];
    if(n)bh.push(hvDays(c.B,n.H))
  });
  return{hp:pick,hpAll:hp,pb,bh,dd}
}
// Windows of cycle k (halving H, peak P if known, next halving H1) from earlier cycles only.
function hvWindows(C,k,H1){
  const c=C[k],S=hvStats(C,k),mn=a=>Math.min(...a),mx=a=>Math.max(...a),o={};
  if(S.hp.length)o.sell=[c.H+(mn(S.hp)-HVM)*HVDAY,c.H+(mx(S.hp)+HVM)*HVDAY];
  const P=c.P!=null?c.P:(o.sell?(o.sell[0]+o.sell[1])/2:null),r=[];
  if(P!=null&&S.pb.length)r.push(P+mn(S.pb)*HVDAY,P+mx(S.pb)*HVDAY);
  if(H1!=null&&S.bh.length)r.push(H1-mx(S.bh)*HVDAY,H1-mn(S.bh)*HVDAY);
  if(r.length)o.buy=[mn(r)-HVM*HVDAY,mx(r)+HVM*HVDAY];
  return o
}
function hvPhaseAt(t,H,H1,w){
  if(Math.abs(t-H)<=30*HVDAY||(H1!=null&&Math.abs(t-H1)<=30*HVDAY))return'halv';
  if(w.sell&&t<w.sell[0])return t>=w.sell[0]-60*HVDAY?'sellA':'bull';
  if(w.sell&&t<=w.sell[1])return'sell';
  if(w.buy&&t<w.buy[0])return t>=w.buy[0]-45*HVDAY?'buyA':'bear';
  if(w.buy&&t<=w.buy[1])return'buy';
  return w.buy?'acc':'bull'
}
// Inverse Fisher transform of RSI (Ehlers): RSI(5) rescaled, smoothed with a 9-period WMA, squashed to -1..+1.
function rsiArr(c,n){
  const o=new Array(c.length).fill(null);
  let g=0,l=0;
  for(let i=1;i<c.length;i++){
    const d=c[i]-c[i-1],up=Math.max(d,0),dn=Math.max(-d,0);
    if(i<=n){
      g+=up/n;
      l+=dn/n;
      if(i===n)o[i]=l?100-100/(1+g/l):100
    }else{
      g=(g*(n-1)+up)/n;
      l=(l*(n-1)+dn)/n;
      o[i]=l?100-100/(1+g/l):100
    }
  }
  return o
}
function ifish(c){
  const r=rsiArr(c,5),v=r.map(x=>x==null?null:.1*(x-50)),o=new Array(c.length).fill(null);
  for(let i=13;i<c.length;i++){
    const w=v.slice(i-8,i+1);
    if(w.some(q=>q==null))continue;
    const s=wmaAt(w,8,9);
    o[i]=Math.tanh(s)
  }
  return o
}
// Next halving (block 1,050,000): live block height when available, else about 1,443 days after the last halving.
async function hvNext(now){
  const S=ST_.hc||(ST_.hc={}),c=S.h1;
  if(c&&now-c.t<432e5&&c.d)return c;
  let tip=null;
  for(const u of['https://mempool.space/api/blocks/tip/height','https://blockstream.info/api/blocks/tip/height']){
    try{
      const r=await fetch(u);
      if(r&&r.ok){
        const v=parseInt(await r.text(),10);
        if(v>840000&&v<1100000){
          tip=v;
          break
        }
      }
    }catch(e){
    }
  }
  const H0=HVC[3].H;
  let d,src;
  if(tip){
    const rate=(tip-840000)/Math.max(1,(now-H0)/HVDAY);
    d=now+(1050000-tip)/Math.max(100,rate)*HVDAY;
    src='block '+tip.toLocaleString('en-US')
  }else{
    d=H0+1443*HVDAY;
    src='estimate'
  }
  S.h1={t:now,tip,d:Math.round(d),src};
  return S.h1
}
// Read the current cycle from weekly candles (peak, low so far) and score the timing with price and momentum confirmation.
function hcCompute(K,p,now,h1,ext){
  ext=ext||{};
  const C=HVC.map(c=>({...c})),c=C[3],H1=h1&&h1.d?h1.d:c.H+1443*HVDAY,live=K&&K.length?K.filter(k=>k.t>=c.H-7*HVDAY):[];
  let src='reference';
  if(live.length>=8){
    let ip=0;
    live.forEach((k,i)=>{
      if(k.h>live[ip].h)ip=i
    });
    const pk_=live[ip],d1=ext.d1&&ext.d1.length?ext.d1:null,day=(t0,best)=>{
      if(!d1)return null;
      const r=d1.filter(k=>k.t>=t0&&k.t<t0+7*HVDAY);
      return r.length?r.reduce((a,b)=>best(a,b)?a:b):null
    },pd=day(pk_.t,(a,b)=>a.h>=b.h);
    c.pp=Math.max(pk_.h,p||0);
    c.P=pk_.h>=(p||0)?(pd?pd.t:pk_.t+3*HVDAY):now;
    src='live';
    const after=live.slice(ip+1);
    if(after.length){
      let ib=0;
      after.forEach((k,i)=>{
        if(k.l<after[ib].l)ib=i
      });
      const bd=day(after[ib].t,(a,b)=>a.l<=b.l);
      c.bp=Math.min(after[ib].l,p||1e18);
      c.B=after[ib].l<=(p||1e18)?(bd?bd.t:after[ib].t+3*HVDAY):now
    }
  }
  const peakOk=c.P!=null&&now-c.P>=90*HVDAY&&p<=.7*c.pp,lowOk=c.B!=null&&now-c.B>=56*HVDAY&&p>=1.35*c.bp;
  const C2=C.map((q,i)=>i===3?{...q,B:lowOk?q.B:null,bp:lowOk?q.bp:null,P:peakOk||src==='reference'?q.P:null}:q);
  const w=hvWindows(C2,3,H1),ph=hvPhaseAt(now,c.H,H1,w),S=hvStats(C,3);
  // drawdown zone: the screenshot's 78.6%-87% Fibonacci levels, plus a trend estimate from shrinking drawdowns
  const zone=c.pp?[c.pp*(1-.87),c.pp*(1-.786)]:null;
  let ddE=null;
  if(S.dd.length>=2){
    const n=S.dd.length,xs=S.dd.map((_,i)=>i),mx_=mean(xs),my=mean(S.dd),b=sum(xs.map((x,i)=>(x-mx_)*(S.dd[i]-my)))/(sum(xs.map(x=>(x-mx_)**2))||1);
    ddE=cl_(my+b*(n-mx_),-.9,-.5)
  }
  const zoneE=ddE!=null&&c.pp?[c.pp*(1+ddE-.05),c.pp*(1+ddE+.05)]:null,dd=c.pp?p/c.pp-1:null;
  const rec=(lowOk&&c.bp!=null&&c.pp)?[c.bp+.5*(c.pp-c.bp),c.bp+.618*(c.pp-c.bp)]:null;
  // momentum on weekly closes (the screenshots use 5-day candles; weekly is the nearest interval the exchanges offer)
  const cl=K&&K.length?K.map(k=>k.c):[];
  if(cl.length)cl[cl.length-1]=p;
  const r=cl.length>20?rsiArr(cl,14):[],fi=cl.length>20?ifish(cl):[],n=cl.length,rsiW=n?r[n-1]:null,fNow=n?fi[n-1]:null,fPrev=n>1?fi[n-2]:null,fMin=n>4?Math.min(...fi.slice(-4).filter(v=>v!=null)):null,fMax=n>4?Math.max(...fi.slice(-4).filter(v=>v!=null)):null;
  const ma=ext.ma200d!=null?ext.ma200d:null,dist=ma?p/ma-1:null,mv=ext.mvrvPct,fg=ext.fng;
  const buyC=[],sellC=[];
  if(rsiW!=null&&rsiW<35)buyC.push(`weekly RSI ${rsiW.toFixed(0)} (oversold)`);
  if(fNow!=null&&fPrev!=null&&fMin<=-.5&&fNow>fPrev)buyC.push(`IFISH turning up from ${fMin.toFixed(2)}`);
  if(dist!=null&&dist<=-.25)buyC.push(`${(-dist*100).toFixed(0)}% below the 200-day average`);
  if(mv!=null&&mv<.2)buyC.push('on-chain MVRV in its cheapest 20%');
  if(fg!=null&&fg<=25)buyC.push(`extreme fear (${fg})`);
  if(rsiW!=null&&rsiW>70)sellC.push(`weekly RSI ${rsiW.toFixed(0)} (overbought)`);
  if(fNow!=null&&fPrev!=null&&fMax>=.9&&fNow<fPrev)sellC.push(`IFISH turning down from ${fMax.toFixed(2)}`);
  if(dist!=null&&dist>=.6)sellC.push(`${(dist*100).toFixed(0)}% above the 200-day average`);
  if(mv!=null&&mv>.85)sellC.push('on-chain MVRV in its most expensive 15%');
  if(fg!=null&&fg>=75)sellC.push(`extreme greed (${fg})`);
  const inZone=zone&&p<=zone[1]*1.05,inZoneE=zoneE&&p<=zoneE[1]*1.05;
  let sc=HVPH[ph].s;
  if(ph==='buy'||ph==='buyA'||ph==='acc')sc+=(inZone?.2:inZoneE?.1:0)+Math.min(.3,.1*buyC.length);
  if(ph==='sell'||ph==='sellA')sc-=Math.min(.3,.1*sellC.length);
  sc=cl_(sc,-1,1);
  const strong=(ph==='buy'&&(inZone||(inZoneE&&buyC.length>=1)||buyC.length>=2))?'buy':(ph==='sell'&&sellC.length>=2)?'sell':null;
  const day=hvDays(c.H,now),len=hvDays(c.H,H1);
  return{ok:true,t:now,p,ph,lab:HVPH[ph].lab,act:HVPH[ph].act,col:HVPH[ph].col,score:+sc.toFixed(3),strong,day,len,H0:c.H,H1,h1src:h1&&h1.src||'estimate',w,peak:{t:c.P,p:c.pp,ok:peakOk,src},low:c.B!=null?{t:c.B,p:c.bp,ok:lowOk}:null,dd,zone,zoneE,ddE,inZone:!!inZone,inZoneE:!!inZoneE,rec,rsiW,ifish:fNow,fiArr:fi,dist,buyC,sellC,stats:S,cycles:C}
}
// Walk-forward check of the timing rules on past cycles: each window only uses cycles that were complete at the time.
function hcBacktest(K){
  const C=HVC,out=[],avg=(a,b)=>{
    if(!K||!K.length)return null;
    const r=K.filter(k=>k.t>=a&&k.t<=b);
    return r.length?mean(r.map(k=>k.c)):null
  };
  for(let k=1;k<3;k++){
    const c=C[k],wPk=hvWindows(C.map((q,i)=>i===k?{...q,B:null}:q),k,C[k+1].H),wB=hvWindows(C,k,C[k+1].H);
    const peakHit=wPk.sell?c.P>=wPk.sell[0]&&c.P<=wPk.sell[1]:null,lowHit=wB.buy?c.B>=wB.buy[0]&&c.B<=wB.buy[1]:null;
    const nx=C[k+1],wN=hvWindows(C,k+1,null),buyAvg=wB.buy?avg(wB.buy[0],wB.buy[1]):null,sellAvg=wN.sell?avg(wN.sell[0],wN.sell[1]):null;
    out.push({k,h:c.h,peak:{d:c.pk,win:wPk.sell||null,hit:peakHit},low:{d:c.bt,win:wB.buy||null,hit:lowHit},trade:buyAvg&&sellAvg?{buy:buyAvg,sell:sellAvg,ret:sellAvg/buyAvg-1,sellWin:wN.sell}:null,next:nx.h})
  }
  const w3=hvWindows(C,3,null);
  out.push({k:3,h:C[3].h,peak:{d:C[3].pk,win:w3.sell||null,hit:w3.sell?C[3].P>=w3.sell[0]&&C[3].P<=w3.sell[1]:null},low:null,trade:null});
  return out
}
async function hcLoad(a,now){
  if(a.s!=='BTC')return;
  now=now||Date.now();
  let K=null;
  try{
    K=await chartData(a,'1w')
  }catch(e){
  }
  if(K)HCK=K.map(k=>({t:k.t,o:k.o,h:k.h,l:k.l,c:k.c}));
  const R=RAW[a.s],p=R?+R.t.lastPrice:(HCK&&HCK.length?HCK[HCK.length-1].c:null);
  if(!p)return;
  let h1=null;
  try{
    h1=await hvNext(now)
  }catch(e){
  }
  const D=R&&R.k1?R.k1.map(k=>k.c):[],ma200d=D.length>=200?mean(D.slice(-200)):null,ch=CHN[a.s]||{};
  HC=hcCompute(HCK,p,now,h1,{ma200d,mvrvPct:ch.mvrvPct,fng:CTX.fng,d1:R&&R.k1?R.k1.map(k=>({t:k.t,h:k.h,l:k.l})):null});
  HC.bt=hcBacktest(HCK);
  hcAlerts(HC,now).forEach(m=>notify(m,'hc'))
}
const hvFmt=t=>new Date(t).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const hvRng=w=>w?hvFmt(w[0])+' – '+hvFmt(w[1]):'n/a';
const hvUsd=v=>v==null?'n/a':'$'+Math.round(v).toLocaleString('en-US');
// Phone alerts: one message when the phase changes (window approaching, open, closed), one when price and momentum
// confirm the window, and a first status message after installing v6.3.
function hcAlerts(X,now){
  const S=ST_.hc||(ST_.hc={}),out=[];
  if(!X||!X.ok)return out;
  const zt=X.zone?`${hvUsd(X.zone[0])}–${hvUsd(X.zone[1])}`:'n/a',ddT=X.dd!=null?`${(-X.dd*100).toFixed(0)}% below the cycle peak`:'';
  const msg={
    buyA:`BTC halving cycle: the historical BUY window opens in about ${Math.max(1,hvDays(now,X.w.buy[0]))} days (${hvRng(X.w.buy)}). Price ${hvUsd(X.p)}, ${ddT}. Past cycle lows were 77-87% below the peak (zone ${zt}).`,
    buy:`BTC halving cycle: historical BUY window is open until ${X.w.buy?hvFmt(X.w.buy[1]):'n/a'}. Price ${hvUsd(X.p)}, ${ddT}; past lows ${zt}. Accumulate in steps rather than all at once.`,
    acc:`BTC halving cycle: the buy window has closed. Pre-halving accumulation phase until the next halving (${hvFmt(X.H1)}). In past cycles price rose about 175-330% from the low into the halving.`,
    halv:`BTC halving cycle: halving period (next halving about ${hvFmt(X.H1)}).`,
    bull:`BTC halving cycle: post-halving bull phase. Historical sell window ${hvRng(X.w.sell)}.`,
    sellA:`BTC halving cycle: the historical SELL window opens in about ${X.w.sell?Math.max(1,hvDays(now,X.w.sell[0])):'?'} days (${hvRng(X.w.sell)}). Past peaks came 526-548 days after the halving.`,
    sell:`BTC halving cycle: historical SELL window is open until ${X.w.sell?hvFmt(X.w.sell[1]):'n/a'}. Consider taking profits in steps. Price ${hvUsd(X.p)}.`,
    bear:`BTC halving cycle: the sell window has closed; bear phase. Historical buy window ${hvRng(X.w.buy)}.`
  };
  if(!S.init){
    out.push(`BTC halving cycle indicator is now active. Current phase: ${X.lab} (day ${X.day} of about ${X.len}). ${X.act}. ${X.w.buy?'Buy window '+hvRng(X.w.buy)+'.':''} Price ${hvUsd(X.p)}${ddT?', '+ddT:''}.`);
    S.init=1
  }else if(S.ph&&S.ph!==X.ph)out.push(msg[X.ph]);
  if(X.strong&&S.strong!==X.strong)out.push(X.strong==='buy'?`BTC halving cycle: BUY confluence. Timing window open and ${[X.inZone?'price in the historical low zone '+zt:X.inZoneE?'price in the trend-adjusted low zone':null,...X.buyC].filter(Boolean).join(', ')}. Historical timing, not a guarantee.`:`BTC halving cycle: SELL confluence. Timing window open and ${X.sellC.join(', ')}. Historical timing, not a guarantee.`);
  const L=S.log||(S.log=[]);
  if(!L.length||L[L.length-1].ph!==X.ph)L.push({t:now,ph:X.ph,d:X.day,p:+X.p.toPrecision(6)});
  S.log=L.slice(-40);
  S.ph=X.ph;
  S.strong=X.strong||null;
  S.t=now;
  return out
}
// ===== sample investment portfolio (paper trading) =====
const PF_FEE=.0015,usdf=v=>(v<0?'-':'')+'$'+Math.round(Math.abs(v)).toLocaleString('en-US');
const pfNew=init=>({cash:init,pos:{},fees:0,trades:[],real:{}});
const pfEquity=(P,px)=>{
  let v=P.cash;
  for(const s in P.pos)v+=P.pos[s].q*((px&&px[s])||P.pos[s].last||P.pos[s].cost);
  return v
};
function pfRebalance(P,tw,px,t,why,band){
  band=band==null?.03:band;
  const eq0=pfEquity(P,px);
  let moved=false;
  const syms=[...new Set([...Object.keys(P.pos),...Object.keys(tw)])];
  for(const s of syms){
    const p=px[s];
    if(!p||!P.pos[s])continue;
    const cur=P.pos[s].q*p/eq0,tgt=tw[s]||0;
    if(cur-tgt>band||(tgt===0&&cur>.005)){
      const q=Math.min(P.pos[s].q,(cur-tgt)*eq0/p),gross=q*p,fee=gross*PF_FEE;
      P.cash+=gross-fee;
      P.fees+=fee;
      P.real[s]=(P.real[s]||0)+(p-P.pos[s].cost)*q-fee;
      P.pos[s].q-=q;
      if(P.pos[s].q<1e-12)delete P.pos[s];
      P.trades.push({t,s,side:'sell',p,v:gross,why:why(s,'sell')});
      moved=true
    }
  }
  for(const s of syms){
    const p=px[s];
    if(!p)continue;
    const eq=pfEquity(P,px),cur=(P.pos[s]?P.pos[s].q*p:0)/eq,tgt=tw[s]||0;
    if(tgt-cur>band||(band===0&&tgt>cur+1e-9)){
      const buyV=Math.min((tgt-cur)*eq,P.cash/(1+PF_FEE));
      if(buyV<eq*.01)continue;
      const fee=buyV*PF_FEE,q=buyV/p;
      P.cash-=buyV+fee;
      P.fees+=fee;
      const o=P.pos[s]||(P.pos[s]={q:0,cost:p});
      o.cost=(o.cost*o.q+p*q)/(o.q+q);
      o.q+=q;
      P.trades.push({t,s,side:'buy',p,v:buyV,why:why(s,'buy')});
      moved=true
    }
  }
  for(const s in P.pos)if(px[s])P.pos[s].last=px[s];
  return moved
}
const pfCap=atrp=>cl_(.006/atrp,.05,.30);
function pfCorr(rets){
  const k=Object.keys(rets),cs=[];
  for(let i=0;i<k.length;i++)for(let j=i+1;j<k.length;j++){
    const a=rets[k[i]],b=rets[k[j]],n=Math.min(a.length,b.length);
    if(n<20)continue;
    const x=a.slice(-n),y=b.slice(-n),mx=mean(x),my=mean(y);
    let sxy=0,sxx=0,syy=0;
    for(let t=0;t<n;t++){
      sxy+=(x[t]-mx)*(y[t]-my);
      sxx+=(x[t]-mx)**2;
      syy+=(y[t]-my)**2
    }
    if(sxx&&syy)cs.push(sxy/Math.sqrt(sxx*syy))
  }
  return cs.length?mean(cs):0
}
function pfTargets(sig,brake,scale){
  const tw={};
  let sum_=0;
  for(const s in sig){
    const q=sig[s],w=q.c>=.12?q.cap*cl_(q.c/.5,0,1):0;
    tw[s]=w;
    sum_+=w
  }
  const k=sum_>1?1/sum_:1;
  for(const s in tw)tw[s]*=k*(brake?.5:1)*(scale==null?1:scale);
  return tw
}
function pfTargetsG(sig){
  const b=Object.keys(sig).filter(s=>sig[s].gm>0),tw={};
  b.forEach(s=>tw[s]=Math.min(.3,1/b.length));
  return tw
}
const MXE2={BREAKOUT:.9,BUY:.7,HOLD:.25,TRIM:-.1,SELL:-.6};
function pfSig(){
  const o={};
  for(const a of A){
    if(!RAW[a.s])continue;
    const x=analyze(a,RAW[a.s],'1d',(ST_.bias||{})[a.s]||0);
    x.a=a;
    const d=advCompute(a,x),g=GX[a.s],gm=g&&g.MT?g.MT.s:0;
    let c=cl_(.6*x.s.MT+.4*x.s.LT+gm*.1*(.5+gRel(a.s,'MT')),-1,1),inv=d.inv.act,trd=d.trd.act;
    if(d.dM<0&&d.dL<=0)c=Math.min(c,0);
    if(d.dL<0)c=Math.min(c,.15);
    const mx=MX[a.s];
    if(mx&&mx.MT&&mx.LT){
      c=cl_(.6*MXE2[mx.MT.a]+.4*MXE2[mx.LT.a],-1,1);
      inv=MXREC[mx.LT.a];
      trd=MXREC[mx.MT.a]
    }
    o[a.s]={c,cap:pfCap(x.atrp),p:x.p,inv,trd,gm,rl:d.rl}
  }
  return o
}
function pfUpdate(now){
  const init=CFG.pfInit||10000,sig=pfSig(),px={};
  for(const s in sig)px[s]=sig[s].p;
  if(!Object.keys(px).length)return;
  let P=ST_.pf;
  if(!P){
    P=ST_.pf={init,start:now,S:{A:pfNew(init),G:pfNew(init),H:pfNew(init)},curve:[],lastReb:0,peak:{A:init,G:init},b0:px.BTC||null};
    const sy=Object.keys(px),tw={};
    sy.forEach(s=>tw[s]=1/sy.length);
    pfRebalance(P.S.H,tw,px,now,()=>'Start: equal-weight buy and hold',0)
  }
  for(const k of['A','G','H'])for(const s in P.S[k].pos)if(!px[s])px[s]=P.S[k].pos[s].last||P.S[k].pos[s].cost;
  const eqA=pfEquity(P.S.A,px),eqG=pfEquity(P.S.G,px);
  P.peak.A=Math.max(P.peak.A,eqA);
  P.peak.G=Math.max(P.peak.G,eqG);
  if(now-P.lastReb>=6*36e5){
    const rets={};
    for(const s in sig)if(sig[s].c>=.12&&RAW[s]){
      const cl=RAW[s].k1.map(k=>k.c).slice(-61);
      rets[s]=cl.slice(1).map((v,i)=>v/cl[i]-1)
    }
    const rho=pfCorr(rets),ev=evNext(),scale=Math.max(.7,1-.5*Math.max(0,rho-.5))*(ev&&ev.h<48&&ev.h>-6?.8:1);
    P.scale=scale;
    P.rho=rho;
    const brake=(P.peak.A-eqA)/P.peak.A>.15,why=(k)=>(s,sd)=>k==='A'?`Advice for ${s}: ${sig[s]?sig[s].inv+' / '+sig[s].trd:'asset removed'} (conviction ${sig[s]?sig[s].c.toFixed(2):'0'})${brake?'; risk brake on':''}`:`G indicator ${sd==='buy'?'BUY':'no longer BUY'} for ${s}`;
    pfRebalance(P.S.A,pfTargets(sig,brake,scale),px,now,why('A'));
    pfRebalance(P.S.G,pfTargetsG(sig),px,now,why('G'));
    P.lastReb=now
  }
  const last=P.curve[P.curve.length-1];
  if(!last||now-last.t>=36e5){
    P.curve.push({t:now,A:pfEquity(P.S.A,px),G:pfEquity(P.S.G,px),H:pfEquity(P.S.H,px),B:P.b0&&px.BTC?P.init*px.BTC/P.b0:null});
    if(P.curve.length>2400){
      const c=P.curve,keep=c.filter((q,i)=>i%2===0||i>c.length-700);
      P.curve=keep
    }
  }
  for(const k of['A','G'])P.S[k].trades.forEach(t=>{
    const age=(now-t.t)/864e5;
    if(age>=7&&t.p7==null)t.p7=age<=10&&px[t.s]?px[t.s]:-1;
    if(age>=30&&t.p30==null)t.p30=age<=40&&px[t.s]?px[t.s]:-1
  });
  for(const k of['A','G','H'])if(P.S[k].trades.length>400)P.S[k].trades=P.S[k].trades.slice(-400);
  P.px=px;
  save()
}
function pfStats(curve,k,init){
  if(!curve||curve.length<2)return null;
  const pts=curve.filter(q=>q[k]!=null);
  if(pts.length<2)return null;
  const first=init||pts[0][k],lastV=pts[pts.length-1][k];
  let pk=first,dd=0;
  pts.forEach(q=>{
    pk=Math.max(pk,q[k]);
    dd=Math.max(dd,(pk-q[k])/pk)
  });
  const day={};
  pts.forEach(q=>{
    day[Math.floor(q.t/864e5)]=q[k]
  });
  const dv=Object.keys(day).sort((a,b)=>a-b).map(d=>day[d]),rets=dv.slice(1).map((v,i)=>v/dv[i]-1),sh=rets.length>10&&sd(rets)>0?mean(rets)/sd(rets)*Math.sqrt(365):null;
  return{ret:lastV/first-1,final:lastV,dd,sh,days:(pts[pts.length-1].t-pts[0].t)/864e5}
}
function pfAcc(P,k){
  const T=P.S[k].trades,r=(f_,key)=>{
    const q=T.filter(t=>t[key]!=null&&t[key]>0&&(t.side==='buy'||t.side==='sell'));
    if(!q.length)return null;
    const ok=q.filter(t=>t.side==='buy'?t[key]>t.p:t[key]<t.p).length;
    return{n:q.length,hit:ok/q.length}
  };
  return{d7:r(0,'p7'),d30:r(0,'p30')}
}
async function pfReplay(days){
  days=days||365;
  const as=A.filter(a=>RAW[a.s]&&RAW[a.s].k1.length>=260);
  if(!as.length)return null;
  let BM=null;
  try{
    BM=await btcMap()
  }catch(e){
  }
  const S={};
  for(const a of as){
    const D=RAW[a.s].k1.map(k=>({...k})),I=gInd(D,a.s==='BTC'?null:BM),bt=(BT[a.s]&&BT[a.s].res)||gBack(I);
    S[a.s]={D,I,g1:ser(I,'ST',bt.ST.v,bt.ST.fs),g2:ser(I,'MT',bt.MT.v,bt.MT.fs),th2:bt.MT.th,mp:new Map(D.map((k,i)=>[k.t,i])),mx:mxCore(D,{ST:ser(I,'ST',1,0),MT:ser(I,'MT',1,0)})};
    await new Promise(r=>setTimeout(r,0))
  }
  const ref=as.reduce((m,a)=>S[a.s].D.length>S[m.s].D.length?a:m,as[0]),dates=S[ref.s].D.map(k=>k.t),end=dates.length-2,st=Math.max(0,end-days),init=CFG.pfInit||10000,Pf={init,start:dates[st],S:{A:pfNew(init),G:pfNew(init),H:pfNew(init)},curve:[],lastReb:0,peak:{A:init,G:init},replay:true};
  let b0=null;
  for(let i=st;i<=end;i++){
    const t=dates[i],sig={},pxO={},pxC={},rets={};
    for(const a of as){
      const o=S[a.s],ix=o.mp.get(t);
      if(ix==null||ix<200||ix+1>=o.D.length)continue;
      const c=o.I.c[ix],m2=wmaAt(o.I.c,ix,200),trend=m2?th((c/m2-1)*3):0,atrp=o.I.atr[ix]/c,g1=o.g1[ix]||0,g2=o.g2[ix]||0,mxm=o.mx.MT,mxl=o.mx.LT;
      const cv=mxm.x[ix]!=null&&mxl.x[ix]!=null?cl_(.6*MXE2[mxCls(mxm.x[ix],mxm.y[ix],(MXB.th||{}).MT)]+.4*MXE2[mxCls(mxl.x[ix],mxl.y[ix],(MXB.th||{}).LT)],-1,1):cl_(.5*g2+.3*g1+.2*trend,-1,1);
      sig[a.s]={c:cv,cap:pfCap(atrp),gm:g2>o.th2?1:0};
      if(cv>=.12){
        const cl=o.D.slice(Math.max(0,ix-60),ix+1).map(k=>k.c);
        rets[a.s]=cl.slice(1).map((v,j)=>v/cl[j]-1)
      }
      pxO[a.s]=o.D[ix+1].o;
      pxC[a.s]=c
    }
    if(!Object.keys(sig).length)continue;
    const eqA=pfEquity(Pf.S.A,pxC),eqG=pfEquity(Pf.S.G,pxC);
    Pf.peak.A=Math.max(Pf.peak.A,eqA);
    Pf.peak.G=Math.max(Pf.peak.G,eqG);
    if(i===st||!Pf.S.H.trades.length){
      const sy=Object.keys(sig),tw={};
      sy.forEach(s=>tw[s]=1/sy.length);
      pfRebalance(Pf.S.H,tw,pxO,t,()=>'Start: equal-weight buy and hold',0)
    }
    const brake=(Pf.peak.A-eqA)/Pf.peak.A>.15;
    pfRebalance(Pf.S.A,pfTargets(sig,brake,Math.max(.7,1-.5*Math.max(0,pfCorr(rets)-.5))),pxO,t,s=>`Advice conviction ${sig[s]?sig[s].c.toFixed(2):'0'}`);
    pfRebalance(Pf.S.G,pfTargetsG(sig),pxO,t,s=>`G-MT ${sig[s]&&sig[s].gm?'BUY':'not BUY'}`);
    const btc=pxC.BTC;
    if(btc&&b0==null)b0=btc;
    Pf.curve.push({t,A:pfEquity(Pf.S.A,pxC),G:pfEquity(Pf.S.G,pxC),H:pfEquity(Pf.S.H,pxC),B:btc&&b0?init*btc/b0:null});
    Pf.px=pxC
  }
  return Pf.curve.length>5?Pf:null
}
// ===== market context, free on-chain data, regime, events, calibration, model health =====
let CTX={t:0};
const CHN={},CHAIN={ETH:'Ethereum',SOL:'Solana',XRP:'XRPL',SUI:'Sui',SEI:'Sei',HBAR:'Hedera'};
const FOMC=['2026-12-09','2027-01-27','2027-03-17','2027-04-28','2027-06-09','2027-07-28','2027-09-15','2027-10-27','2027-12-08'];
const jget=async u=>{
  const r=await fetch(u);
  if(!r.ok)throw new Error(r.status);
  return r.json()
};
function usDst(d){
  const y=+d.slice(0,4),m=+d.slice(5,7),dd=+d.slice(8,10);
  if(m<3||m>11)return false;
  if(m>3&&m<11)return true;
  const sun1=1+(7-new Date(Date.UTC(y,m-1,1)).getUTCDay())%7;
  return m===3?dd>=sun1+7:dd<sun1
}
function evList(){
  const L=Array.isArray(CFG.events)?CFG.events:FOMC.map(d=>d+'|FOMC rate decision');
  return L.map(s=>{
    const[p,n]=String(s).split('|');
    return{t:Date.parse(p.trim()+(usDst(p.trim())?'T18:00:00Z':'T19:00:00Z')),n:(n||'Event').trim(),d:p.trim()}
  }).filter(q=>!isNaN(q.t)).sort((a,b)=>a.t-b.t)
}
function evNext(){
  const now=Date.now(),e=evList().find(q=>q.t>now-6*36e5);
  return e?{...e,h:(e.t-now)/36e5}:null
}
async function ctxLoad(){
  if(Date.now()-CTX.t<18e5)return;
  const o={};
  await Promise.all([(async()=>{
    try{
      const j=await jget('https://api.alternative.me/fng/?limit=31');
      o.fng=+j.data[0].value;
      o.fngCls=j.data[0].value_classification;
      o.fng7=+j.data[7].value;
      o.fng30=+j.data[30].value
    }catch(e){
    }
  })(),
  (async()=>{
    try{
      const d=(await jget('https://api.coingecko.com/api/v3/global')).data;
      o.dom=d.market_cap_percentage.btc;
      o.mcapChg=d.market_cap_change_percentage_24h_usd
    }catch(e){
    }
  })(),
  (async()=>{
    try{
      const j=await jget('https://stablecoins.llama.fi/stablecoincharts/all'),n=j.length,v=q=>q.totalCirculatingUSD&&q.totalCirculatingUSD.peggedUSD;
      o.stable30=v(j[n-1])/v(j[n-31])-1;
      o.stableNow=v(j[n-1])
    }catch(e){
    }
  })(),
  (async()=>{
    try{
      const now=Date.now(),j=await jget(`https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${now-90*864e5}&end_timestamp=${now}&resolution=86400`),c=j.result.data.map(q=>q[4]);
      o.dvol=c[c.length-1];
      o.dvolPct=c.filter(v=>v<=o.dvol).length/c.length
    }catch(e){
    }
  })(),
  (async()=>{
    try{
      const K=await sp('/api/v3/klines?symbol=ETHBTC&interval=1d&limit=120'),c=K.map(k=>+k[4]);
      o.ethbtc=c[c.length-1];
      o.ethbtc30=c[c.length-1]/c[c.length-31]-1
    }catch(e){
    }
  })()]);
  let up=0,tot=0;
  for(const a of A){
    const R=RAW[a.s];
    if(!R)continue;
    const cl=R.k1.map(k=>k.c),m=wmaAt(cl,cl.length-1,50);
    if(m!=null){
      tot++;
      if(cl[cl.length-1]>m)up++
    }
  }
  o.breadth=tot?up/tot:null;
  o.nB=tot;
  CTX={...o,t:Date.now()}
}
async function chainLoad(a){
  const c=CHN[a.s];
  if(c&&Date.now()-c.t<216e5)return;
  const o={},ch=CHAIN[a.s];
  if(ch){
    try{
      const j=await jget(`https://api.llama.fi/v2/historicalChainTvl/${ch}`),n=j.length;
      if(n>40){
        o.tvl=j[n-1].tvl;
        o.tvl30=j[n-1].tvl/j[n-31].tvl-1;
        o.tvl7=j[n-1].tvl/j[n-8].tvl-1
      }
    }catch(e){
    }
    try{
      const j=await jget(`https://stablecoins.llama.fi/stablecoincharts/${ch}`),n=j.length,v=q=>q.totalCirculatingUSD&&q.totalCirculatingUSD.peggedUSD;
      if(n>35){
        o.st=v(j[n-1]);
        o.st30=v(j[n-1])/v(j[n-31])-1
      }
    }catch(e){
    }
  }
  if(a.s==='BTC'||a.s==='ETH'){
    try{
      const j=await jget(`https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=${a.s.toLowerCase()}&metrics=CapMVRVCur,AdrActCnt,TxCnt&frequency=1d&page_size=1000&start_time=${new Date(Date.now()-1100*864e5).toISOString().slice(0,10)}`),d=j.data,mv=d.map(q=>+q.CapMVRVCur).filter(v=>isFinite(v)&&v>0);
      if(mv.length>100){
        o.mvrv=mv[mv.length-1];
        o.mvrvPct=mv.filter(v=>v<=o.mvrv).length/mv.length;
        const ad=d.map(q=>+q.AdrActCnt).filter(isFinite);
        if(ad.length>90)o.adr30=mean(ad.slice(-30))/mean(ad.slice(-90))-1;
        const tx=d.map(q=>+q.TxCnt).filter(isFinite);
        if(tx.length>90)o.tx30=mean(tx.slice(-30))/mean(tx.slice(-90))-1
      }
    }catch(e){
    }
  }
  CHN[a.s]={t:Date.now(),...o}
}
function ctxScore(a){
  if(!CTX.t)return undefined;
  const v=[];
  if(CTX.fng!=null)v.push(th((50-CTX.fng)/25*.8));
  if(CTX.stable30!=null)v.push(th(CTX.stable30*20));
  if(CTX.dvolPct!=null)v.push(-th((CTX.dvolPct-.5)*2)*.5);
  if(CTX.breadth!=null)v.push(th((CTX.breadth-.5)*3));
  if(a.s!=='BTC'&&CTX.ethbtc30!=null)v.push(th(CTX.ethbtc30*8)*.5);
  return v.length?mean(v):undefined
}
const chainScore=a=>{
  const c=CHN[a.s];
  if(!c)return undefined;
  const v=[];
  if(c.tvl30!=null)v.push(th(c.tvl30*3));
  if(c.st30!=null)v.push(th(c.st30*5));
  if(c.adr30!=null)v.push(th(c.adr30*4));
  return v.length?mean(v):undefined
};
const mvrvScore=a=>{
  const c=CHN[a.s];
  return c&&c.mvrvPct!=null?th((.5-c.mvrvPct)*3):undefined
};
function regNow(D){
  const n=D.length;
  if(n<60)return null;
  const c=D.map(k=>k.c),hh=D.map(k=>k.h),ll=D.map(k=>k.l),tr=c.map((x,i)=>i?Math.max(hh[i]-ll[i],Math.abs(hh[i]-c[i-1]),Math.abs(ll[i]-c[i-1])):hh[i]-ll[i]),atr=em(tr,1/14),up=c.map((x,i)=>i?hh[i]-hh[i-1]:0),dn=c.map((x,i)=>i?ll[i-1]-ll[i]:0),pa=em(up.map((u,i)=>u>dn[i]&&u>0?u:0),1/14),ma=em(dn.map((d,i)=>d>up[i]&&d>0?d:0),1/14),adx=em(pa.map((x,i)=>{
    const s=x+ma[i];
    return s?100*Math.abs(x-ma[i])/s:0
  }),1/14),i=n-1;
  const ap=atr.slice(-100).map((v,j)=>v/c[n-100+j]).sort((a,b)=>a-b),chaos=atr[i]/c[i]>2.2*ap[Math.floor(ap.length/2)],m50=wmaAt(c,i,50),m200=wmaAt(c,i,200);
  let pth=0;
  for(let j=i-9;j<=i;j++)pth+=Math.abs(c[j]-c[j-1]);
  const er=pth?Math.abs(c[i]-c[i-10])/pth:0,trend=adx[i]>=22||er>=.35;
  return{code:chaos?'volatile':trend?(m50!=null&&c[i]>m50&&(m200==null||m50>m200)?'trend-up':m50!=null&&c[i]<m50&&(m200==null||m50<m200)?'trend-down':'range'):'range',adx:adx[i],er,chaos}
}
const REGN={'trend-up':'trending up','trend-down':'trending down',range:'moving sideways',volatile:'unusually volatile'};
function calibStats(){
  const pts=[],L=(ST_.adv||{}).log||[];
  L.forEach(q=>{
    if(q.o30&&(q.o30.v==='right'||q.o30.v==='wrong')&&q.dMT!==0)pts.push({p:q.cM/100,y:q.o30.v==='right'?1:0});
    if(q.o90&&(q.o90.v==='right'||q.o90.v==='wrong')&&q.dLT!==0)pts.push({p:q.cL/100,y:q.o90.v==='right'?1:0})
  });
  ((ST_.of||{}).sig||[]).forEach(r=>{
    if(r.q!=null&&r.q>=0&&r.pw!=null)pts.push({p:r.pw,y:r.ret>0?1:0})
  });
  if(!pts.length)return null;
  return{n:pts.length,brier:mean(pts.map(q=>(q.p-q.y)**2)),B:[[.4,.5],[.5,.6],[.6,.7],[.7,.8],[.8,1.01]].map(([lo,hi])=>{
    const s=pts.filter(q=>q.p>=lo&&q.p<hi);
    return{lo,hi,n:s.length,p:s.length?mean(s.map(q=>q.p)):null,hit:s.length?mean(s.map(q=>q.y)):null}
  })}
}
function calAdj(p){
  const c=calibStats();
  if(!c)return p;
  const b=c.B.find(q=>p>=q.lo&&p<q.hi);
  return b&&b.n>=8?(p*8+b.hit*b.n)/(8+b.n):p
}
function featOK(k){
  const rows=[];
  for(const s in BT)for(const hz of['ST','MT']){
    const r=BT[s].res&&BT[s].res[hz];
    if(r&&r.fe&&r.fe[k])rows.push(r.fe[k])
  }
  if(rows.length<4)return true;
  return mean(rows.map(q=>q.g))>=0&&rows.filter(q=>q.g>0).length/rows.length>=.4
}
function featTable(){
  return FN.map((nm,k)=>{
    const rows=[];
    for(const s in BT)for(const hz of['ST','MT']){
      const r=BT[s].res&&BT[s].res[hz];
      if(r&&r.fe&&r.fe[k]&&r.fe[k].g>=3)rows.push(r.fe[k])
    }
    const n=rows.length,avg=n?mean(rows.map(q=>q.o)):null,pos=n?rows.filter(q=>q.o>0).length/n:null;
    return{nm,n,avg,pos,v:n<4?'too few cases':avg>=2&&pos>=.5?'holds across assets':avg<-2||pos<.35?'not holding up':'unproven'}
  })
}
const HIST={rows:[],t:0};
async function histLoad(){
  if(Date.now()-HIST.t<36e5)return;
  HIST.t=Date.now();
  const rows=[];
  for(const base of['data/hist/','data/hist/derivs/']){
    try{
      const ix=await jget(base+'index.json?t='+Date.now()),days=(ix.days||[]).slice(-30),all=await Promise.all(days.map(d=>jget(base+d+'.json').catch(()=>[])));
      all.flat().forEach(r=>rows.push(r))
    }catch(e){
    }
  }
  const m=new Map();
  rows.sort((a,b)=>a.t-b.t).forEach(r=>{
    const k=Math.floor(r.t/36e5),o=m.get(k)||{t:r.t,a:{}};
    for(const s in r.a){
      const d=o.a[s]||(o.a[s]={});
      for(const f in r.a[s])if(r.a[s][f]!=null)d[f]=r.a[s][f]
    }
    m.set(k,o)
  });
  HIST.rows=[...m.values()]
}
function histEval(){
  const rows=HIST.rows,F=[['fr','Funding rate'],['oi24','Open interest change 24h'],['tl','Top-trader long/short'],['gl','Crowd long/short'],['tk','Futures taker buy/sell'],['pm','Futures premium'],['imb','Depth imbalance']],out=[],syms=[...new Set(rows.flatMap(r=>Object.keys(r.a)))];
  for(const[f,nm]of F){
    const pairs=[];
    for(const s of syms){
      const S=rows.map(r=>({q:r.a[s],t:r.t})).filter(z=>z.q&&z.q.p),xs=[];
      S.forEach(z=>{
        let v=z.q[f];
        if(f==='oi24'){
          const j=S.find(w=>w.t>=z.t-24*36e5);
          v=j&&j.q.oi&&z.q.oi?z.q.oi/j.q.oi-1:null
        }
        if(v==null)return;
        const k=S.find(w=>w.t>=z.t+24*36e5);
        if(k)xs.push({v,r:k.q.p/z.q.p-1})
      });
      if(xs.length<30)continue;
      const sv=xs.map(z=>z.v).sort((a,b)=>a-b),lo=sv[Math.floor(sv.length/3)],hi=sv[Math.floor(sv.length*2/3)];
      xs.forEach(z=>pairs.push({g:z.v>=hi?'top':z.v<=lo?'bot':'mid',r:z.r}))
    }
    const T=pairs.filter(p=>p.g==='top').map(p=>p.r),B=pairs.filter(p=>p.g==='bot').map(p=>p.r);
    out.push({nm,n:pairs.length,top:T.length?mean(T):null,bot:B.length?mean(B):null})
  }
  return out
}
const AL=JSON.parse(localStorage.getItem('cid_al')||'{"in":{},"t":{},"log":[]}');
function notify(m,cat){
  cat=cat||'zone';
  if(!altOn(cat))return;
  const tx=String(m).replace(/<[^>]+>/g,'');
  window.__NOTES.push({t:Date.now(),m:tx,cat});
  if(HEADLESS)return;
  if(typeof uiNotify==='function')uiNotify(m,tx,cat)
}
function alertCheck(a,x){
  for(const[side,l]of[['S1',x.sup[0]],['R1',x.res[0]]]){
    if(!l)continue;
    const k=a.s+':'+side,inz=Math.abs(x.p-l.v)<=.4*x.atr,was=AL.in[k];
    AL.in[k]=inz;
    if(inz&&was===false&&Date.now()-(AL.t[k]||0)>144e5){
      AL.t[k]=Date.now();
      const m=`${a.s} entered ${side==='S1'?'support':'resistance'} zone (${l.l} ${f(l.v)}), price ${f(x.p)}`;
      AL.log.unshift({t:Date.now(),m});
      AL.log=AL.log.slice(0,30);
      notify(m,'zone')
    }
  }
  try{
    localStorage.setItem('cid_al',JSON.stringify(AL))
  }catch(e){
  }
}
let LASTERR=[];
const CH={},IVS=['5m','15m','1h','4h','1d','1w','1M'],TTL={'5m':3e4,'15m':6e4,'1h':6e4,'4h':3e5,'1d':3e5,'1w':6e5,'1M':6e5};
async function chartData(a,iv){
  const k=a.s+iv,c=CH[k];
  if(c&&Date.now()-c.t<TTL[iv])return c.K;
  const r=await sp(`/api/v3/klines?symbol=${a.p}&interval=${iv}&limit=500`,spotOf(a));
  CH[k]={t:Date.now(),K:r.map(pk)};
  return CH[k].K
}
let SRV=null;
function mergeLog(a,b,key,dn){
  const m=new Map();
  (a||[]).forEach(r=>m.set(key(r),r));
  (b||[]).forEach(r=>{
    const k=key(r),o=m.get(k);
    if(!o||dn(r)>dn(o))m.set(k,r)
  });
  return[...m.values()].sort((p,q)=>p.t-q.t)
}
function mergeState(S,L){
  const o=S||{},kb=w=>r=>r.s+'|'+(r.hz||'')+'|'+Math.floor(r.t/w),dn=r=>(r.q!=null?3:0)+(r.ev?Object.keys(r.ev).length:0)+(r.done?3:0)+(r.o7?1:0)+(r.o30?1:0)+(r.o90?1:0);
  o.rec=mergeLog(o.rec,L.rec,kb(216e5),dn).slice(-700);
  o.bias=o.bias||L.bias||{};
  if(L.g){
    o.g=o.g||{sig:[],adj:{},last:{}};
    o.g.sig=mergeLog(o.g.sig,L.g.sig,kb(864e5),dn).slice(-400)
  }
  if(L.lt){
    o.lt=o.lt||{rec:[],bias:{}};
    o.lt.rec=mergeLog(o.lt.rec,L.lt.rec,kb(6048e5),dn).slice(-300)
  }
  if(L.adv){
    o.adv=o.adv||{log:[],tune:{}};
    o.adv.log=mergeLog(o.adv.log,L.adv.log,kb(864e5),dn).slice(-400)
  }
  if(L.of)o.of=L.of;
  if(L.pf&&(!o.pf||(L.pf.init===o.pf.init&&(L.pf.start||0)<(o.pf.start||0))))o.pf=L.pf;
  if(L.pos){
    o.pos=o.pos||{log:[],tune:{}};
    o.pos.log=mergeLog(o.pos.log,L.pos.log,r=>r.s+'|'+r.e+'|'+r.act+'|'+Math.floor(r.t/216e5),dn).slice(-300);
    o.pos.tune=Object.assign({},L.pos.tune||{},o.pos.tune||{})
  }
  if(L.wf){
    o.wf=o.wf||{};
    for(const s in L.wf){
      const a_=o.wf[s],b_=L.wf[s];
      if(b_&&(!a_||parseFloat(b_.key)>parseFloat(a_.key)))o.wf[s]=b_
    }
  }
  o.pat=Object.assign({},L.pat||{},o.pat||{});
  o.sfp=Object.assign({},L.sfp||{},o.sfp||{});
  return o
}
async function srvLoad(){
  try{
    const cr=await fetch('config.json?t='+Date.now());
    if(cr.ok){
      const c=await cr.json();
      if((HEADLESS||!CFG.list)&&Array.isArray(c.assets)&&c.assets.length)saveList(c.assets,1);
      if(HEADLESS){
        if(c.positions)CFG.pos=c.positions;
        if(c.pfInit)CFG.pfInit=c.pfInit;
        if(c.fib)CFG.fib=c.fib;
        if(Array.isArray(c.events)&&c.events.length)CFG.events=c.events;
        if(c.alerts&&typeof c.alerts==='object')CFG.alt=c.alerts
      }
    }
  }catch(e){
  }
  if(HEADLESS)await syServerApply();
  if(CFG.srv==='off')return;
  if(!HEADLESS)fetch('data/health.json?t='+Date.now()).then(r=>r.ok?r.json():null).then(j=>{
    HHIST=j
  }).catch(()=>{
  });
  try{
    const [s,l]=await Promise.all([fetch('data/state.json?t='+Date.now()),fetch('data/latest.json?t='+Date.now())]);
    if(!s.ok)return;
    const S=await s.json(),Lt=l.ok?await l.json():null;
    if(S&&S.cid1){
      ST_=mergeState(S.cid1,HEADLESS?{}:ST_);

      ST_.rec=ST_.rec||[];
      ST_.bias=ST_.bias||{};
      Object.assign(AL,S.cid_al||{});
      if(Lt)SRV={S,L:Lt};
      saveNow()
    }
  }catch(e){
    console.warn('server state',e)
  }
}
function cidExport(){
  const assets={},snap={};
  for(const a of A){
    const x=AN[a.s],R=RAW[a.s];
    if(!x||!R)continue;
    const g=GX[a.s];
    let ad=null;
    try{
      ad=advCompute(a,x)
    }catch(e){
    }
    const gb=h=>g&&g[h]?{s:g[h].s,g:g[h].g==null?null:+g[h].g.toFixed(4),th:+g[h].th.toFixed(3),cf:g[h].cf}:null;
    assets[a.s]={p:x.p,chg:x.chg,score:{ST:+x.s.ST.toFixed(3),MT:+x.s.MT.toFixed(3),LT:+x.s.LT.toFixed(3)},pUp:x.pUp,G:g?{ST:gb('ST'),MT:gb('MT')}:null,live:{ST:liveQ(a.s,'ST'),MT:liveQ(a.s,'MT'),LT:ltQ(a.s)},advice:ad?{inv:ad.inv.act,trd:ad.trd.act,risk:ad.rl}:null,S1:x.sup[0]?x.sup[0].v:null,R1:x.res[0]?x.res[0].v:null};
    const last=v=>Array.isArray(v)&&v.length?v[v.length-1]:null,oi=last(R.oi),tk=last(R.tk);
    assets[a.s].src=x.src;
    if(MX[a.s])assets[a.s].mx=mxExport()[a.s];
    assets[a.s].via=mkSummary(a.s);
    assets[a.s].pt=['4h','1d','1w'].map(iv=>{
      const q=patBest(a.s,iv);
      return q&&q.quality>=55&&!['forming','inside'].includes(q.state)?{tf:iv,n:q.name,st:patLbl(q),q:q.quality,lv:+q.level.toPrecision(6),tg:+q.target.toPrecision(6),sp:+q.stop.toPrecision(6),d:Math.sign(patScore(q)||0)}:null
    }).filter(Boolean);
    if(a.s==='BTC'&&HC.ok)assets[a.s].hc={ph:HC.ph,lab:HC.lab,act:HC.act,day:HC.day,len:HC.len,h1:new Date(HC.H1).toISOString().slice(0,10),buy:HC.w.buy?HC.w.buy.map(t=>new Date(t).toISOString().slice(0,10)):null,sell:HC.w.sell?HC.w.sell.map(t=>new Date(t).toISOString().slice(0,10)):null,dd:HC.dd==null?null:+HC.dd.toFixed(3),zone:HC.zone?HC.zone.map(v=>Math.round(v)):null,strong:HC.strong,score:HC.score};
    snap[a.s]={p:x.p,fr:x.fl==null?null:x.fl/100,oi:oi?+oi.sumOpenInterestValue:null,tl:x.topr,gl:x.gr,tk:tk?+tk.buySellRatio:null,pm:x.prem,imb:+x.imb.toFixed(4)}
  }
  return{cid1:ST_,cid_al:AL,latest:{updated:new Date().toISOString(),errors:LASTERR,assets,cov:{deriv:Object.values(snap).filter(q=>q.fr!=null||q.oi!=null||q.tl!=null).length,n:Object.keys(snap).length,fund:Object.values(snap).filter(q=>q.fr!=null).length,oi:Object.values(snap).filter(q=>q.oi!=null).length,ls:Object.values(snap).filter(q=>q.gl!=null).length,spotFb:Object.values(assets).filter(q=>q.src&&q.src.spot!=='binance').length,calls:MK.calls,paused:Object.keys(MK.health).filter(mkPaused)},sync:SY.applied||null},snap:{t:Date.now(),a:snap},notes:window.__NOTES,health:hExp()}
}

// ===== device sync (iPad, iPhone, ...) =====
// Settings, coins, positions and alert choices travel ENCRYPTED through the repo (data/sync.json, AES-GCM with a
// key derived from your passphrase via PBKDF2-SHA256, 250 000 rounds). Each setting carries its own timestamp, so
// the newest change wins per setting. Learning history comes from the server loop (data/state.json), and a device
// can hand its own history to the server once (data/inbox/), so every device ends up showing the same data.
const SY_KEYS=['list','pos','events','fib','pfInit','alt','nt','ntl','lay','gk','gh','xf'];
const SY={st:'off',err:'',t:0,busy:false,from:'',applied:null,last:[]};
let SY_SNAP=null,SYT=0;
const syCrypto=()=>{
  const C=typeof crypto!=='undefined'?crypto:null;
  if(!C||!C.subtle)throw new Error('this browser has no Web Crypto (needs https)');
  return C
};
const b64e=u8=>{
  let s='';
  for(let i=0;i<u8.length;i+=8192)s+=String.fromCharCode.apply(null,u8.subarray(i,i+8192));
  return typeof btoa==='function'?btoa(s):Buffer.from(s,'binary').toString('base64')
};
const b64d=s=>{
  const bin=typeof atob==='function'?atob(String(s).replace(/\s/g,'')):Buffer.from(String(s),'base64').toString('binary'),u=new Uint8Array(bin.length);
  for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
  return u
};
const utf8b64=str=>b64e(new TextEncoder().encode(str)),b64utf8=s=>new TextDecoder().decode(b64d(s));
function sySnap(){
  const o={};
  SY_KEYS.forEach(k=>{
    o[k]=JSON.stringify(CFG[k]===undefined?null:CFG[k])
  });
  return o
}
function syTouch(quiet){
  CFG.ts=CFG.ts||{};
  const now=sySnap();
  if(!SY_SNAP||quiet){
    SY_SNAP=now;
    return
  }
  let ch=false;
  SY_KEYS.forEach(k=>{
    if(now[k]!==SY_SNAP[k]){
      CFG.ts[k]=Date.now();
      ch=true
    }
  });
  SY_SNAP=now;
  if(ch&&CFG.sy&&CFG.sy.on&&!HEADLESS)sySchedule()
}
const SYKC={};
async function syKey(pass,salt,it){
  const id=b64e(salt)+'|'+(it||250000)+'|'+pass;
  if(SYKC[id])return SYKC[id];
  const C=syCrypto(),base=await C.subtle.importKey('raw',new TextEncoder().encode(pass),'PBKDF2',false,['deriveKey']);
  SYKC[id]=await C.subtle.deriveKey({name:'PBKDF2',salt,iterations:it||250000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  return SYKC[id]
}
async function syEnc(obj,pass){
  const C=syCrypto(),salt=C.getRandomValues(new Uint8Array(16)),iv=C.getRandomValues(new Uint8Array(12)),k=await syKey(pass,salt,250000);
  const ct=new Uint8Array(await C.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode(JSON.stringify(obj))));
  return{alg:'AES-256-GCM',kdf:'PBKDF2-SHA256',it:250000,salt:b64e(salt),iv:b64e(iv),ct:b64e(ct)}
}
async function syDec(env,pass){
  const C=syCrypto(),k=await syKey(pass,b64d(env.salt),env.it||250000);
  let pt;
  try{
    pt=await C.subtle.decrypt({name:'AES-GCM',iv:b64d(env.iv)},k,b64d(env.ct))
  }catch(e){
    throw new Error('wrong sync passphrase')
  }
  return JSON.parse(new TextDecoder().decode(new Uint8Array(pt)))
}
function syBundle(){
  const val={},ts={};
  SY_KEYS.forEach(k=>{
    if(CFG[k]===undefined)return;
    let v=CFG[k];
    if(k==='gh'&&v){
      v=Object.assign({},v);
      if(CFG.sy&&CFG.sy.tok===false)delete v.tok
    }
    val[k]=v;
    ts[k]=(CFG.ts||{})[k]||0
  });
  return{v:1,dev:(CFG.sy&&CFG.sy.dev)||'device',t:Date.now(),val,ts}
}
// Newest change wins per setting. Returns the keys taken over and whether this device has newer settings.
function syMerge(B){
  CFG.ts=CFG.ts||{};
  const ap=[],val=B.val||{},rts=B.ts||{};
  SY_KEYS.forEach(k=>{
    const rt=rts[k]||0,lt=CFG.ts[k]||0;
    if(rt>lt&&(k in val)){
      let v=val[k];
      if(k==='gh'){
        v=Object.assign({},v||{});
        if(!v.tok&&CFG.gh&&CFG.gh.tok)v.tok=CFG.gh.tok
      }
      CFG[k]=v;
      CFG.ts[k]=rt;
      ap.push(k)
    }
  });
  const newer=SY_KEYS.some(k=>CFG[k]!==undefined&&(CFG.ts[k]||0)>(rts[k]||0));
  if(ap.length){
    if(ap.includes('list'))A=(CFG.list||DEF).map(mk);
SY_SNAP=sySnap();
    try{
      localStorage.setItem('cid_cfg',JSON.stringify(CFG))
    }catch(e){
    }
  }
  return{ap,newer}
}
function syRepo(){
  const g=CFG.gh||{};
  if(g.repo)return{repo:g.repo,br:g.br||'main',tok:g.tok||null};
  const h=(typeof location!=='undefined'&&location.hostname)||'',m=h.match(/^([^.]+)\.github\.io$/i),seg=((typeof location!=='undefined'&&location.pathname)||'').split('/').filter(Boolean)[0];
  return m&&seg?{repo:m[1]+'/'+seg,br:'main',tok:null}:null
}
async function syRead(R,path){
  path=path||'data/sync.json';
  const hd={Accept:'application/vnd.github+json'};
  if(R.tok)hd.Authorization='Bearer '+R.tok;
  try{
    const r=await fetch(`https://api.github.com/repos/${R.repo}/contents/${path}?ref=${encodeURIComponent(R.br)}&t=${Date.now()}`,{headers:hd});
    if(r.status===404)return{env:null,sha:null};
    if(r.ok){
      const j=await r.json();
      return{env:JSON.parse(b64utf8(j.content||'')),sha:j.sha}
    }
  }catch(e){
  }
  try{
    const r=await fetch(path+'?t='+Date.now());
    if(r.ok)return{env:await r.json(),sha:null};
    if(r.status===404)return{env:null,sha:null}
  }catch(e){
  }
  throw new Error('could not read '+path)
}
async function syWrite(R,path,obj,sha,msg){
  if(!R.tok)throw new Error('a GitHub token is needed to save (Settings > Sync to server)');
  const body={message:msg,content:utf8b64(JSON.stringify(obj,null,1)),branch:R.br};
  if(sha)body.sha=sha;
  const r=await fetch(`https://api.github.com/repos/${R.repo}/contents/${path}`,{method:'PUT',headers:{Authorization:'Bearer '+R.tok,Accept:'application/vnd.github+json'},body:JSON.stringify(body)});
  if(r.status===409||r.status===422)return{conflict:true};
  if(!r.ok)throw new Error('GitHub '+r.status+(r.status===401||r.status===403?' (token needs Contents: Read and write)':''));
  const j=await r.json();
  return{sha:j.content&&j.content.sha}
}
// Pull, merge, push if this device has newer settings. Safe to call often; runs one at a time.
async function syncNow(force){
  const S=CFG.sy;
  if(HEADLESS||!S||!S.on||!S.pass||SY.busy)return SY;
  SY.busy=true;
  try{
    const R=syRepo();
    if(!R)throw new Error('enter owner/repo under "Sync to server (GitHub)"');
    for(let attempt=0;attempt<3;attempt++){
      const cur=await syRead(R);
      let res={ap:[],newer:true};
      if(cur.env&&cur.env.enc){
        const B=await syDec(cur.env.enc,S.pass);
        res=syMerge(B);
        SY.from=B.dev;
        SY.remoteT=B.t
      }else if(S.join)throw new Error('no synced settings found yet - turn sync on from your other device first');
      SY.last=res.ap;
      if(res.ap.length&&typeof uiSynced==='function')uiSynced(res.ap);
      if((res.newer||force)&&!S.join){
        const w=await syWrite(R,'data/sync.json',{v:1,t:Date.now(),enc:await syEnc(syBundle(),S.pass)},cur.sha,'Sync settings from '+(S.dev||'device'));
        if(w.conflict)continue
      }
      break
    }
    if(S.join){
      delete S.join;
      cfgSave(true)
    }
    SY.st='ok';
    SY.err='';
    SY.t=Date.now()
  }catch(e){
    SY.st='error';
    SY.err=String((e&&e.message)||e)
  }finally{
    SY.busy=false;
    if(typeof uiSyncStatus==='function')uiSyncStatus()
  }
  return SY
}
function sySchedule(){
  clearTimeout(SYT);
  SYT=setTimeout(()=>syncNow(),4000)
}
// First device: its settings become the shared ones, and its learning history is handed to the server once.
async function syEnable(pass,dev,tok){
  if(!pass||pass.length<12)throw new Error('use a passphrase of at least 12 characters');
  CFG.sy={on:true,pass,dev:dev||'device',tok:tok!==false};
  CFG.ts=CFG.ts||{};
  const now=Date.now();
  SY_KEYS.forEach(k=>{
    if(CFG[k]!==undefined)CFG.ts[k]=now
  });
  cfgSave(true);
  await syncNow(true);
  if(SY.st==='ok')await syInbox();
  return SY
}
// Further devices: take over the shared settings.
// keep=true: take the token and shared settings, but keep (and share) this device's coins, positions, alerts and layers.
// Use it on the device that holds your data when sync was started elsewhere (e.g. from a PC with default settings).
async function syJoin(pass,dev,keep){
  if(!pass)throw new Error('enter the sync passphrase');
  CFG.sy={on:true,pass,dev:dev||'device',tok:true,join:true};
  CFG.ts={};
  if(keep){
    const now=Date.now();
    ['list','pos','events','fib','pfInit','alt','lay','xf'].forEach(k=>{
      if(CFG[k]!==undefined)CFG.ts[k]=now
    })
  }
  cfgSave(true);
  await syncNow();
  if(keep&&SY.st==='ok'){
    await syncNow(true);
    if(SY.st==='ok')await syInbox()
  }
  return SY
}
function syOff(){
  delete CFG.sy;
  cfgSave(true);
  SY.st='off';
  SY.err=''
}
// Hand this device's learning history to the server loop; it is merged on the next run and the file is removed.
async function syInbox(){
  const R=syRepo();
  if(!R||!R.tok)return false;
  const st={rec:ST_.rec||[],g:{sig:((ST_.g||{}).sig)||[]},lt:{rec:((ST_.lt||{}).rec)||[]},adv:{log:((ST_.adv||{}).log)||[]}};
  const n=st.rec.length+st.g.sig.length+st.lt.rec.length+st.adv.log.length;
  if(!n)return false;
  const dev=String((CFG.sy&&CFG.sy.dev)||'device').replace(/[^A-Za-z0-9_-]/g,'').slice(0,24)||'device';
  const w=await syWrite(R,`data/inbox/${dev}-${Date.now()}.json`,{v:1,t:Date.now(),dev,st},null,'Device history from '+dev);
  if(!w.conflict){
    CFG.sy.inbox=Date.now();
    cfgSave(true)
  }
  return !w.conflict
}
// Server mode: read the encrypted settings with the CID_SYNC_KEY secret, so the hourly loop uses your positions,
// coins and alert choices without them ever being stored in plain text.
async function syServerApply(){
  const key=MK_ENV.key;
  if(!key)return;
  try{
    const r=await fetch('data/sync.json?t='+Date.now());
    if(!r.ok)return;
    const env=await r.json();
    if(!env||!env.enc)return;
    const B=await syDec(env.enc,key),v=B.val||{};
    if(Array.isArray(v.list)&&v.list.length)saveList(v.list,1);
    ['pos','events','fib','pfInit','alt'].forEach(k=>{
      if(v[k]!==undefined)CFG[k]=v[k]
    });
    SY.applied={t:B.t,dev:B.dev,keys:Object.keys(v).filter(k=>['list','pos','events','fib','pfInit','alt'].includes(k))}
  }catch(e){
    SY.applied={error:String((e&&e.message)||e)}
  }
}
// Server mode: merge device histories handed in through data/inbox/ (run.py passes them as window.__CID_INBOX).
function syInboxApply(){
  const L=(typeof window!=='undefined'&&Array.isArray(window.__CID_INBOX))?window.__CID_INBOX:[];
  let n=0;
  L.forEach(b=>{
    try{
      if(b&&b.st){
        ST_=mergeState(ST_,b.st);
        n++
      }
    }catch(e){
    }
  });
  return n
}
SY_SNAP=sySnap();

// ===== action matrix: every coin placed on trend (x) and momentum / breakout (y), per horizon =====
// Core coordinates come only from daily candles (moving averages, ranges, breakouts, momentum, taker flow, the G
// indicator with default settings), so they can be backtested over the full history without look-ahead. Live
// positions add derivatives, on-chain and context inputs (at most 30-35% of each axis). The grid thresholds are
// chosen on history before the last 12 months, tested on the last 12 months, and re-tuned on live results
// (champion vs challenger) once enough calls have been checked.
const MXH={ST:{H:5,gap:3,log:864e5,lab:'Short term',per:'1–7 days',trail:[5,3,2,1],close:'daily close'},MT:{H:20,gap:7,log:2592e5,lab:'Medium term',per:'1–4 weeks',trail:[20,15,10,5],close:'daily close'},LT:{H:90,gap:21,log:6048e5,lab:'Long term',per:'1–6 months',trail:[90,63,42,21],close:'weekly close'}};
const MXA=['BREAKOUT','BUY','HOLD','TRIM','SELL'];
const MXE={BREAKOUT:1,BUY:.75,HOLD:.25,TRIM:-.35,SELL:-1};
const MXCOL={BREAKOUT:'#6c9cff',BUY:'#3fb6a8',HOLD:'#8e9bb3',TRIM:'#e8b04a',SELL:'#e5677a'};
const MXREC={BREAKOUT:'Accumulate (breakout)',BUY:'Accumulate',HOLD:'Hold',TRIM:'Trim',SELL:'Sell'};
const MXG=[.1,.15,.2,.25,.3,.35,.4],MXT0={tx:.2,ty:.25};
const MXS={
  ST:{x:[['sE',.45],['votes',.35],['dp20',.2]],y:[['m7',.4],['f7',.25],['gS',.35]],ya:[['b20',.25]]},
  MT:{x:[['votes',.55],['dp55',.25],['gM',.2]],y:[['m30',.55],['f30',.25],['gS',.2]],ya:[['b55',.3]]},
  LT:{x:[['votes',.5],['slope',.35],['ext',.15]],y:[['m90',.7],['f30',.3]],ya:[['b90',.3]]}
};
const MXX={ST:{x:['val','vw','ctx'],y:['fund','oi','book','top','crowd','basis','lev','sfp4','sfph','pat4']},MT:{x:['val','avw','ctx','chain','q200','mvrv'],y:['fund','oi','top','crowd','lev','sfp1','sfp4','pat1','pat4']},LT:{x:['q200','mvrv','chain','ctx','hc'],y:[]}};
const MXC={},XD={};
let MX={},MXB={key:'',th:{},res:{}};
const wavg=L=>{
  let s=0,w=0;
  for(const[v,k]of L){
    if(v==null||!isFinite(v))continue;
    s+=v*k;
    w+=k
  }
  return w?s/w:null
};
function mxCls(x,y,t){
  t=t||MXT0;
  if(x>t.tx)return y>t.ty?'BREAKOUT':'BUY';
  if(x<-t.tx)return y<-t.ty?'SELL':y>t.ty?'HOLD':'TRIM';
  return y>t.ty?'BREAKOUT':y<-t.ty?'TRIM':'HOLD'
}
// Hysteresis: keep the previous action while the point sits within 0.05 of a boundary (no flip-flopping alerts).
function mxClsH(x,y,t,prev){
  const a=mxCls(x,y,t);
  if(!prev||a===prev)return a;
  const w=mxCls(x,y,{tx:t.tx+.05,ty:t.ty+.05}),n=mxCls(x,y,{tx:Math.max(.02,t.tx-.05),ty:Math.max(.02,t.ty-.05)});
  return prev===w||prev===n?prev:a
}
function mxCore(D,G){
  const n=D.length,c=D.map(k=>k.c),h=D.map(k=>k.h),l=D.map(k=>k.l),dl=D.map(k=>2*k.tb-k.v);
  const tk=D.some(k=>Math.abs(2*k.tb-k.v)>1e-9*Math.max(1,k.v));
  const tr=c.map((v,i)=>i?Math.max(h[i]-l[i],Math.abs(h[i]-c[i-1]),Math.abs(l[i]-c[i-1])):h[i]-l[i]),atr=em(tr,1/14),e20=em(c,2/21);
  const Pd=[0],Pv=[0];
  for(let i=0;i<n;i++){
    Pd.push(Pd[i]+dl[i]);
    Pv.push(Pv[i]+D[i].v)
  }
  const fl=(i,w)=>{
    const vv=Pv[i+1]-Pv[i+1-w];
    return vv?(Pd[i+1]-Pd[i+1-w])/vv:0
  };
  const dp=(i,w)=>{
    let H=-1e18,L=1e18;
    for(let j=i-w+1;j<=i;j++){
      H=Math.max(H,h[j]);
      L=Math.min(L,l[j])
    }
    return H>L?(c[i]-L)/(H-L):.5
  };
  const brk=(w,dec)=>{
    const o=new Array(n).fill(0);
    let pv=0;
    for(let i=w;i<n;i++){
      let H=-1e18,L=1e18;
      for(let j=i-w;j<i;j++){
        H=Math.max(H,h[j]);
        L=Math.min(L,l[j])
      }
      const raw=c[i]>H?1:c[i]<L?-1:0;
      pv=raw!==0?raw:pv*dec;
      o[i]=pv
    }
    return o
  };
  const b20=brk(20,.85),b55=brk(55,.9),b90=brk(90,.94),out={tk};
  for(const hz of['ST','MT','LT'])out[hz]={x:new Array(n).fill(null),y:new Array(n).fill(null)};
  const feats=i=>{
    const a=atr[i]/c[i]||1e-9,w50=wmaAt(c,i,50),w100=wmaAt(c,i,100),w200=wmaAt(c,i,200),w200p=wmaAt(c,i-20,200),ext=c[i]/w200-1;
    return{sE:th((c[i]-e20[i])/(atr[i]*1.5||1e-9)),votes:([c[i]>w50,c[i]>w100,c[i]>w200,w50>w100,w100>w200].filter(Boolean).length/5)*2-1,dp20:2*dp(i,20)-1,dp55:2*dp(i,55)-1,
      m7:th((c[i]/c[i-7]-1)/(a*2.6)),m30:th((c[i]/c[i-30]-1)/(a*Math.sqrt(30)*1.2)),m90:th((c[i]/c[i-90]-1)/(a*Math.sqrt(90)*1.2)),
      f7:tk?th(fl(i,7)*8):null,f30:tk?th(fl(i,30)*6):null,gS:G&&G.ST?G.ST[i]:null,gM:G&&G.MT?G.MT[i]:null,
      slope:th((w200/w200p-1)*20),ext:-cl_((ext-.6)/.8,0,1),b20:b20[i],b55:b55[i],b90:b90[i]}
  };
  for(let i=220;i<n;i++){
    const F=feats(i);
    for(const hz of['ST','MT','LT']){
      const S=MXS[hz],x=wavg(S.x.map(([k,w])=>[F[k],w])),y=wavg(S.y.map(([k,w])=>[F[k],w]));
      out[hz].x[i]=x==null?null:cl_(x,-1,1);
      out[hz].y[i]=y==null?null:cl_(y+sum(S.ya.map(([k,w])=>w*(F[k]||0))),-1,1)
    }
  }
  out.F=n>=221?feats(n-1):null;
  return out
}
function mxExtra(x,hz,ax){
  const w=W[hz],ks=MXX[hz][ax],L=[];
  let wa=0,wt=0;
  for(const k of ks){
    const ww=w[k]||.05,v=x.comp[k];
    if(k==='hc'&&v===undefined)continue;
    wt+=ww;
    if(v==null||!isFinite(v))continue;
    L.push({k,v,w:ww});
    wa+=ww
  }
  return{v:wavg(L.map(q=>[q.v,q.w]))||0,cov:wt?wa/wt:0,L}
}
function mxTh(hz){
  const T=ST_.mx&&ST_.mx.tune&&ST_.mx.tune[hz];
  return T&&T.adopt&&T.th?T.th:(MXB.th&&MXB.th[hz])||MXT0
}
const mxThSrc=hz=>{
  const T=ST_.mx&&ST_.mx.tune&&ST_.mx.tune[hz];
  return T&&T.adopt?'learned from live results':MXB.th&&MXB.th[hz]?'chosen by backtest':'default'
};
function mxPoint(a,x,hz,prev){
  const M=MXC[a.s],n=M?M.c.length:0,ok=M&&M.core[hz].x[n-1]!=null;
  const cx=ok?M.core[hz].x[n-1]:cl_(x.comp.trend==null?0:x.comp.trend,-1,1),cy=ok?M.core[hz].y[n-1]:cl_(x.comp.mom||0,-1,1);
  const ex=mxExtra(x,hz,'x'),ey=mxExtra(x,hz,'y'),bx=.3*ex.cov,by=.35*ey.cov;
  const px=cl_((1-bx)*cx+bx*ex.v,-1,1),py=cl_((1-by)*cy+by*ey.v,-1,1),t=mxTh(hz);
  return{x:px,y:py,a:mxClsH(px,py,t,prev),cx,cy,ex,ey,core:!!ok,F:ok?M.core.F:null,th:t}
}
const mxHit=(a,nm)=>a==='HOLD'?(Math.abs(nm)<.8?1:0):(MXE[a]>0?(nm>.1?1:0):(nm<-.1?1:0));
const mxQ=(a,nm)=>a==='HOLD'?Math.round(100*Math.exp(-nm*nm/1.2)):Math.round(50+50*th(Math.sign(MXE[a])*nm*1.2));
function mxEvents(M,hz,from,to){
  const{H,gap}=MXH[hz],n=M.c.length,o=[];
  for(let i=220;i+H<=n-2;i+=gap){
    const x=M.core[hz].x[i],y=M.core[hz].y[i];
    if(x==null||y==null||M.t[i]<from||M.t[i]>to)continue;
    const ret=M.c[i+H]/M.c[i]-1,atrp=M.atr[i]/M.c[i];
    o.push({i,t:M.t[i],x,y,ret,nm:ret/(atrp*Math.sqrt(H)*1.2)})
  }
  return o
}
function mxEval(E,t){
  const e=[],y=[],by={};
  let q=0;
  for(const r of E){
    const a=mxCls(r.x,r.y,t),b=by[a]||(by[a]={n:0,h:0,r:0,q:0});
    e.push(MXE[a]);
    y.push(r.nm);
    b.n++;
    b.h+=mxHit(a,r.nm);
    b.r+=r.ret;
    b.q+=mxQ(a,r.nm);
    q+=mxQ(a,r.nm)
  }
  for(const k in by){
    by[k].hit=by[k].h/by[k].n;
    by[k].avg=by[k].r/by[k].n;
    by[k].q=by[k].q/by[k].n
  }
  const up=E.filter((r,i)=>e[i]>.5),dn=E.filter((r,i)=>e[i]<0);
  return{n:E.length,ic:pear(e,y),q:E.length?q/E.length:null,by,
    upHit:up.length?mean(up.map(r=>r.nm>.1?1:0)):null,dnHit:dn.length?mean(dn.map(r=>r.nm<-.1?1:0)):null}
}
const mxScoreOf=R=>!R||R.n<12?null:Math.round(cl_(50+50*th(R.ic*5),0,100));
// Pooled over all coins: thresholds chosen on history before the last 12 months, scored on the last 12 months.
function mxBacktest(){
  const key=Object.keys(MXC).sort().map(s=>s+':'+MXC[s].key).join('|');
  if(MXB.key===key)return MXB;
  const res={},th_={};
  for(const hz of['ST','MT','LT']){
    const H=MXH[hz].H,IS=[],OS={};
    for(const s in MXC){
      const M=MXC[s],tl=M.t[M.t.length-2],cut=tl-365*864e5;
      IS.push(...mxEvents(M,hz,-Infinity,cut-H*864e5));
      OS[s]=mxEvents(M,hz,cut,Infinity)
    }
    let best=null;
    for(const tx of MXG)for(const ty of MXG){
      const r=mxEval(IS,{tx,ty});
      if(r.n<30)continue;
      if(!best||r.ic>best.r.ic)best={t:{tx,ty},r}
    }
    th_[hz]=best?best.t:MXT0;
    const all=[].concat(...Object.values(OS)),per={};
    for(const s in OS)per[s]=mxEval(OS[s],th_[hz]);
    const R=mxEval(all,th_[hz]);
    res[hz]={th:th_[hz],is:best?best.r:null,os:R,per,score:mxScoreOf(R),base:mxEval(all,MXT0)}
  }
  MXB={key,th:th_,res};
  return MXB
}
// Live loop: every call is checked after its hold period; better thresholds are adopted only if they beat the
// current ones on the newest 30% of checked calls.
function mxTune(){
  const M=ST_.mx;
  for(const hz of['ST','MT','LT']){
    const R=M.log.filter(r=>r.hz===hz&&r.q!=null&&r.q>=0&&r.nm!=null).sort((p,q)=>p.t-q.t),n=R.length,cut=Math.floor(n*.7),TR=R.slice(0,cut),TE=R.slice(cut),base=(MXB.th&&MXB.th[hz])||MXT0;
    const ev=(S,t)=>pear(S.map(r=>MXE[mxCls(r.x,r.y,t)]),S.map(r=>r.nm));
    const o={n,adopt:false,th:base};
    if(TR.length>=60&&TE.length>=25){
      let best=null;
      for(const tx of MXG)for(const ty of MXG){
        const ic=ev(TR,{tx,ty});
        if(!best||ic>best.ic)best={t:{tx,ty},ic}
      }
      o.icBase=ev(TE,base);
      o.icNew=ev(TE,best.t);
      o.cand=best.t;
      if(o.icNew>=o.icBase+.02&&o.icNew>0){
        o.adopt=true;
        o.th=best.t
      }
    }
    M.tune[hz]=o
  }
}
function mxLive(s,hz,a){
  const R=((ST_.mx||{}).log||[]).filter(r=>(!s||r.s===s)&&r.hz===hz&&(!a||r.a===a)&&r.q!=null&&r.q>=0);
  return R.length?{n:R.length,hit:mean(R.map(r=>r.hit)),q:mean(R.map(r=>r.q))}:null
}
function mxSince(s,hz,a){
  const L=((ST_.mx||{}).log||[]).filter(r=>r.s===s&&r.hz===hz).sort((p,q)=>p.t-q.t);
  let t=null;
  for(let i=L.length-1;i>=0;i--){
    if(L[i].a!==a)break;
    t=L[i].t
  }
  return t
}
function mxRefresh(now){
  mxBacktest();
  const M=ST_.mx||(ST_.mx={log:[],tune:{},last:{}});
  M.log=M.log||[];
  M.tune=M.tune||{};
  M.last=M.last||{};
  for(const r of M.log){
    if(r.q!=null)continue;
    const H=MXH[r.hz].H,age=(now-r.t)/864e5;
    if(age<H)continue;
    if(age>H*1.6){
      r.q=-1;
      continue
    }
    const x=XD[r.s];
    if(!x)continue;
    r.ret=+(x.p/r.p-1).toFixed(5);
    r.nm=+(r.ret/(r.atrp*Math.sqrt(H)*1.2)).toFixed(3);
    r.q=mxQ(r.a,r.nm);
    r.hit=mxHit(r.a,r.nm)
  }
  mxTune();
  const out={};
  for(const a of A){
    const x=XD[a.s];
    if(!x)continue;
    out[a.s]={};
    for(const hz of['ST','MT','LT']){
      const k=a.s+hz,prev=M.last[k],P=mxPoint(a,x,hz,prev);
      out[a.s][hz]=P;
      const ll=[...M.log].reverse().find(r=>r.s===a.s&&r.hz===hz);
      if(!ll||now-ll.t>=MXH[hz].log||(ll.a!==P.a&&now-ll.t>=216e5))M.log.push({s:a.s,hz,t:now,p:x.p,x:+P.x.toFixed(3),y:+P.y.toFixed(3),a:P.a,atrp:+x.atrp.toFixed(5),q:null});
      if(prev&&prev!==P.a&&(hz!=='ST'||P.a==='BREAKOUT'||P.a==='SELL'))notify(`${a.s} ${MXH[hz].lab.toLowerCase()}: ${MXREC[prev]} → ${MXREC[P.a]} (trend ${P.x>=0?'+':''}${P.x.toFixed(2)}, momentum ${P.y>=0?'+':''}${P.y.toFixed(2)}).`,'adv');
      M.last[k]=P.a
    }
  }
  const cap={ST:900,MT:450,LT:300},keep=[];
  for(const hz of['ST','MT','LT'])keep.push(...M.log.filter(r=>r.hz===hz).slice(-cap[hz]));
  M.log=keep.sort((p,q)=>p.t-q.t);
  MX=out;
  save();
  return out
}
function mxExport(){
  const o={};
  for(const s in MX){
    o[s]={};
    for(const hz in MX[s]){
      const P=MX[s][hz];
      o[s][hz]={a:P.a,x:+P.x.toFixed(3),y:+P.y.toFixed(3)}
    }
  }
  return o
}
function mxHealth(){
  const o={};
  for(const hz of['ST','MT','LT']){
    const r=MXB.res[hz],T=(ST_.mx&&ST_.mx.tune&&ST_.mx.tune[hz])||{},L=mxLive(null,hz);
    o[hz]={score:r?r.score:null,ic:r&&r.os?+(r.os.ic||0).toFixed(3):null,n:r&&r.os?r.os.n:0,adopt:!!T.adopt,live:L?Math.round(L.q):null,nLive:L?L.n:0}
  }
  return o
}

// ===== X (Twitter) feed: posts of the people you follow here, last 48 hours =====
// X charges per post read, so the server loop fetches the feed (X_BEARER_TOKEN secret, only new posts since the
// last run) and publishes data/xfeed.json. Devices read that file; "Refresh now" asks GitHub to run a feed-only cycle.
const XF={data:null,t:0,err:'',busy:false,msg:''};
const XFH=s=>String(s||'').trim().replace(/^@/,'').replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i,'').split(/[/?#\s]/)[0];
const xfOk=h=>/^[A-Za-z0-9_]{1,15}$/.test(h);
async function xfLoad(){
  try{
    const R=syRepo();
    let env=null;
    if(R){
      const r=await syRead(R,'data/xfeed.json');
      env=r.env
    }else{
      const r=await fetch('data/xfeed.json?t='+Date.now());
      if(r.ok)env=await r.json()
    }
    XF.data=env;
    XF.t=Date.now();
    XF.err=''
  }catch(e){
    XF.err=String((e&&e.message)||e)
  }
  return XF.data
}
function xfPosts(handle,hours){
  const D=XF.data,cut=Date.now()-(hours||48)*36e5,o=[];
  if(!D||!D.users)return o;
  for(const h in D.users){
    if(handle&&h.toLowerCase()!==handle.toLowerCase())continue;
    const U=D.users[h];
    for(const p of U.posts||[]){
      const t=Date.parse(p.t);
      if(t>=cut)o.push({...p,h,name:U.name||h,ts:t})
    }
  }
  return o.sort((a,b)=>b.ts-a.ts)
}
function xfMentions(text){
  const o=[];
  for(const a of A){
    const re=new RegExp('(^|[^A-Za-z0-9])(\\$'+a.s+'|'+a.s+')(?![A-Za-z0-9])',''),rn=a.n&&a.n.length>3&&a.n!==a.s?new RegExp('\\b'+a.n.replace(/[^A-Za-z0-9 ]/g,'')+'\\b','i'):null;
    if(re.test(text)||(rn&&rn.test(text))||new RegExp('\\$'+a.s+'(?![A-Za-z0-9])','i').test(text))o.push(a.s)
  }
  return o
}
// Ask GitHub to run the feed-only cycle now (token needs Actions: Read and write), then poll for the new file.
async function xfRefresh(){
  const g=CFG.gh||{};
  if(!g.repo||!g.tok)throw new Error('enter owner/repo and the token under Settings > Sync to server');
  const d=await fetch(`https://api.github.com/repos/${g.repo}/actions/workflows/loop.yml/dispatches`,{method:'POST',headers:{Authorization:'Bearer '+g.tok,Accept:'application/vnd.github+json'},body:JSON.stringify({ref:g.br||'main',inputs:{feed_only:'true'}})});
  if(!d.ok)throw new Error('GitHub '+d.status+(d.status===403||d.status===404?' - the token needs "Actions: Read and write" and the v6 workflow must be installed':''));
  const before=XF.data&&XF.data.updated;
  for(let i=0;i<16;i++){
    await new Promise(r=>setTimeout(r,i?15000:20000));
    await xfLoad();
    if(XF.data&&XF.data.updated&&XF.data.updated!==before)return true
  }
  return false
}
// Safety net for GitHub's best-effort schedule: when the server data is more than 100 minutes old, a device with the
// token starts one server run (at most once an hour per device). The workflow itself skips while your own server is active.
async function srvKick(now){
  now=now||Date.now();
  const g=CFG.gh||{},L=SRV&&SRV.L,up=L&&Date.parse(L.updated);
  if(HEADLESS||CFG.srv==='off')return'off';
  if(!g.repo||!g.tok)return'no-token';
  if(up&&now-up<100*6e4)return'fresh';
  const last=+(localStorage.getItem('cid_kick')||0);
  if(now-last<60*6e4)return'recent';
  try{
    localStorage.setItem('cid_kick',String(now))
  }catch(e){
  }
  try{
    const d=await fetch(`https://api.github.com/repos/${g.repo}/actions/workflows/loop.yml/dispatches`,{method:'POST',headers:{Authorization:'Bearer '+g.tok,Accept:'application/vnd.github+json'},body:JSON.stringify({ref:g.br||'main'})});
    return d.ok?'started':'failed '+d.status
  }catch(e){
    return'failed'
  }
}
const CID_ENGINE_VER='6.3';

// tests/engine_test.js - automated regression test for the dashboard (no network needed)
// Run locally or in GitHub Actions:  node tests/engine_test.js   (Node 20+)
// Loads the scripts listed in index.html (markets.js, engine.js, ui.js) and checks the full server and browser cycle on
// synthetic data, every exchange fallback (Coinbase, Kraken, Kraken Futures, Bybit, OKX, Hyperliquid), GitHub-server
// rules, circuit breakers, walk-forward integrity, NO LOOK-AHEAD, overfitting guard, self-learning weights, alert filters,
// encrypted device sync (iPad <-> iPhone <-> server), the workflow installer, the action matrix (no look-ahead, backtest,
// self-tuning grid), analyst reports, the chart crosshair, the X feed (48-hour window, HTML escaping) and chart patterns
// (wedges, channels, breakout -> retest -> held/failed, track record without look-ahead, alerts) and the Bitcoin halving
// cycle (timing windows without look-ahead, phases, IFISH, alerts, charts, reports).
'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const WCRYPTO=globalThis.crypto&&globalThis.crypto.subtle?globalThis.crypto:require('crypto').webcrypto;
const ROOT=path.join(__dirname,'..'),html=fs.readFileSync(path.join(ROOT,'index.html'),'utf8');
const BODYATTR=Object.fromEntries([...((html.match(/<body([^>]*)>/)||['',''])[1]).matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
const srcs=[...html.matchAll(/<script src="([^"?]+)[^"]*"><\/script>/g)].map(m=>m[1]);
for(const need of['markets.js','engine.js','ui.js'])if(!srcs.includes(need)){console.error('FAIL index.html must load '+need+', found: '+srcs.join(', '));process.exit(1)}
const code=Object.fromEntries(srcs.map(s=>[s,fs.readFileSync(path.join(ROOT,s),'utf8')]));

// ---------- deterministic synthetic market + exchange and GitHub stubs (no network) ----------
function rng(seed){let s=seed;return()=>{s=(s*1103515245+12345)%2147483648;return s/2147483648}}
const IV={'5m':3e5,'15m':9e5,'1h':36e5,'4h':144e5,'1d':864e5,'1w':6048e5,'1M':2592e6};
const NOW=Date.UTC(2026,11,1,19,0),BASE={BTCUSDT:90000,ETHUSDT:3000,SOLUSDT:140,ETHBTC:.033};
const SER={};
function series(sym,iv,limit,endTime){const key=sym+iv;let all=SER[key];if(!all){const ms=IV[iv],end=Math.floor(NOW/ms)*ms,r=rng(sym.length*977+ms%9973+(sym.charCodeAt(0)||0));let p=BASE[sym]||1;const total=2000,ps=[];all=[];const sig=.03*Math.sqrt(ms/864e5);
 for(let i=0;i<total;i++){p*=Math.exp((r()-.5)*2*sig+.0004*Math.sin(i/40));ps.push(p)}
 for(let i=0;i<total;i++){const t=end-(total-1-i)*ms,o=ps[i-1]||ps[i],c=ps[i],h=Math.max(o,c)*(1+r()*sig*.6),l=Math.min(o,c)*(1-r()*sig*.6),v=1000+r()*3000,tb=v*(.35+r()*.3);all.push([t,o+'',h+'',l+'',c+'',v+'',t+ms-1,(v*c)+'',100,tb+'',(tb*c)+'','0'])}SER[key]=all}
 let a=all;if(endTime)a=a.filter(k=>k[0]<=endTime);return a.slice(-limit)}
const resp=(ok,obj,st)=>({ok,status:st||(ok?200:404),json:async()=>obj});
const B64E=s=>typeof btoa==='function'?btoa(unescape(encodeURIComponent(s))):Buffer.from(s,'utf8').toString('base64');
const B64D=s=>typeof atob==='function'?decodeURIComponent(escape(atob(s.replace(/\s/g,'')))):Buffer.from(s,'base64').toString('utf8');
let SCN={},CALLS=0,HOSTS={},GH={},GHSHA=0;
function scn(o){SCN=Object.assign({binSpot:true,binFut:false,coinbase:false,kraken:false,krakenf:false,okx:false,bybit:false,hl:false},o||{});HOSTS={};CALLS=0}
scn();
const KRMAP={XBT:'BTC'};
const bsym=(b,q)=>(KRMAP[b]||b)+(q==='USD'||q==='USDT'?'USDT':(KRMAP[q]||q));
const blocked=(k)=>SCN[k]===403?resp(false,{},403):SCN[k]===451?resp(false,{},451):null;
function qs(U){const o={};U.searchParams.forEach((v,k)=>o[k]=v);return o}
const px=sym=>+series(sym,'1h',1)[0][4];
async function fetchStub(u,opt){CALLS++;u=String(u);
 const U=new URL(u.startsWith('http')?u:'http://local/'+u),h=U.hostname,q=qs(U);HOSTS[h]=(HOSTS[h]||0)+1;
 // ----- static files of the repo (server mode reads config.json, data/*)
 if(h==='local'){const p=U.pathname.slice(1);
  if(p==='config.json')return resp(true,{assets:[['BTC','Bitcoin',.08],['ETH','Ethereum',.08],['SOL','Solana',.12]],fib:'auto',pfInit:10000,alerts:{}});
  if(GH[p])return resp(true,JSON.parse(B64D(GH[p].content)));return resp(false,{})}
 // ----- GitHub contents API (fake repo me/cid)
 if(h==='api.github.com'){const m=U.pathname.match(/^\/repos\/me\/cid\/contents\/(.+)$/);if(!m)return resp(false,{});const p=decodeURIComponent(m[1]);
  if(!opt||!opt.method||opt.method==='GET'){const f=GH[p];return f?resp(true,{content:f.content,sha:f.sha}):resp(false,{message:'Not Found'},404)}
  if(opt.method==='PUT'){const auth=(opt.headers||{}).Authorization;if(auth!=='Bearer T')return resp(false,{},401);const b=JSON.parse(opt.body),f=GH[p];if(f&&b.sha!==f.sha)return resp(false,{},409);GH[p]={content:b.content,sha:'s'+(++GHSHA)};return resp(true,{content:{sha:GH[p].sha}})}}
 // ----- Binance
 if(h==='api.binance.com')return resp(false,{},451);
 if(h==='data-api.binance.vision'){if(!SCN.binSpot)return resp(false,{},451);const sym=q.symbol;
  if(U.pathname==='/api/v3/klines'){const iv=q.interval,lim=+q.limit,et=q.endTime;return resp(true,series(sym,iv,lim,et?+et:null))}
  const p=px(sym);
  if(U.pathname==='/api/v3/ticker/24hr')return resp(true,{lastPrice:p+'',priceChangePercent:'1.2',quoteVolume:'123456789'});
  if(U.pathname==='/api/v3/depth'){const bids=[],asks=[];for(let i=1;i<=500;i++){bids.push([(p*(1-i*1e-4))+'',(1+i%7)+'']);asks.push([(p*(1+i*1e-4))+'',(1+i%5)+''])}return resp(true,{bids,asks})}
  if(U.pathname==='/api/v3/aggTrades')return resp(true,[])}
 if(h==='fapi.binance.com')return SCN.binFut?resp(false,{},404):resp(false,{},451);
 // ----- Coinbase
 if(h==='api.exchange.coinbase.com'){const b=blocked('coinbase');if(b||!SCN.coinbase)return b||resp(false,{},451);
  const m=U.pathname.match(/^\/products\/([A-Z0-9]+)-([A-Z]+)\/(\w+)$/);if(!m)return resp(false,{},404);const sym=bsym(m[1],m[2]);if(!BASE[sym])return resp(false,{message:'NotFound'},404);
  if(m[3]==='candles'){const G=+q.granularity,iv={300:'5m',900:'15m',3600:'1h',86400:'1d'}[G],s=Date.parse(q.start),e=Date.parse(q.end);if((e-s)/1e3/G>300)return resp(false,{message:'too many'},400);
   return resp(true,series(sym,iv,2000).filter(k=>k[0]>=s&&k[0]<=e).reverse().map(k=>[k[0]/1e3,+k[3],+k[2],+k[1],+k[4],+k[5]]))}
  const p=px(sym);
  if(m[3]==='stats')return resp(true,{open:String(p/1.01),high:String(p*1.02),low:String(p*.97),last:String(p),volume:'1234.5'});
  if(m[3]==='book'){const bids=[],asks=[];for(let i=1;i<=300;i++){bids.push([String(p*(1-i*1e-4)),'1.5',3]);asks.push([String(p*(1+i*1e-4)),'1.2',2])}return resp(true,{bids,asks})}
  if(m[3]==='trades')return resp(true,Array.from({length:50},(_,i)=>({time:new Date(NOW-i*1e3).toISOString(),trade_id:i,price:String(p),size:'0.1',side:i%3?'buy':'sell'})));
  return resp(false,{},404)}
 // ----- Kraken spot
 if(h==='api.kraken.com'){const b=blocked('kraken');if(b||!SCN.kraken)return b||resp(false,{},451);const pair=q.pair||'',mm=pair.match(/^(XBT|[A-Z]+?)(USD|XBT)$/),sym=mm?bsym(mm[1],mm[2]):'';
  if(!BASE[sym])return resp(true,{error:['EQuery:Unknown asset pair'],result:{}});const key='X'+pair;
  if(U.pathname==='/0/public/OHLC'){const iv={5:'5m',15:'15m',60:'1h',240:'4h',1440:'1d'}[+q.interval];return resp(true,{error:[],result:{[key]:series(sym,iv,720).map(k=>[k[0]/1e3,k[1],k[2],k[3],k[4],k[4],k[5],10]),last:1}})}
  const p=px(sym);
  if(U.pathname==='/0/public/Ticker')return resp(true,{error:[],result:{[key]:{c:[String(p),'1'],o:String(p/1.01),v:['10','500'],p:[String(p),String(p)]}}});
  if(U.pathname==='/0/public/Depth'){const bids=[],asks=[];for(let i=1;i<=200;i++){bids.push([String(p*(1-i*1e-4)),'2',NOW/1e3]);asks.push([String(p*(1+i*1e-4)),'2',NOW/1e3])}return resp(true,{error:[],result:{[key]:{bids,asks}}})}
  if(U.pathname==='/0/public/Trades')return resp(true,{error:[],result:{[key]:Array.from({length:40},(_,i)=>[String(p),'0.2',NOW/1e3-i,i%2?'b':'s','l','',i]),last:'1'}});
  return resp(false,{},404)}
 // ----- Kraken Futures
 if(h==='futures.kraken.com'){const b=blocked('krakenf');if(b||!SCN.krakenf)return b||resp(false,{},451);
  if(U.pathname==='/derivatives/api/v3/tickers')return resp(true,{result:'success',tickers:['XBT','ETH','SOL'].map(b_=>{const p=px(bsym(b_,'USD'));return{tag:'perpetual',symbol:'PF_'+b_+'USD',markPrice:p*1.0004,indexPrice:p,fundingRate:1e-7,openInterest:1234}})});
  if(U.pathname==='/derivatives/api/v3/historical-funding-rates'){const r=rng(q.symbol.length*31);return resp(true,{result:'success',rates:Array.from({length:24*60},(_,i)=>({timestamp:new Date(Math.floor(NOW/36e5)*36e5-(24*60-1-i)*36e5).toISOString(),fundingRate:1e-9,relativeFundingRate:(r()-.45)*2e-5}))})}
  return resp(false,{},404)}
 // ----- Bybit
 if(h==='api.bybit.com'){const b=blocked('bybit');if(b||!SCN.bybit)return b||resp(false,{},403);const sym=q.symbol;if(!BASE[sym])return resp(true,{retCode:10001,retMsg:'Not supported symbols'});
  const ok=list=>resp(true,{retCode:0,result:{list}}),r=rng(sym.length*7+U.pathname.length);
  if(U.pathname==='/v5/market/funding/history')return ok(Array.from({length:200},(_,i)=>({symbol:sym,fundingRate:String((r()-.45)*2e-4),fundingRateTimestamp:String(Math.floor(NOW/288e5)*288e5-i*288e5)})));
  if(U.pathname==='/v5/market/open-interest'){const st={'5min':3e5,'15min':9e5,'30min':18e5,'1h':36e5,'4h':144e5,'1d':864e5}[q.intervalTime];return ok(Array.from({length:+q.limit},(_,i)=>({openInterest:String(50000+r()*5000),timestamp:String(Math.floor(NOW/st)*st-i*st)})))}
  if(U.pathname==='/v5/market/account-ratio')return ok(Array.from({length:+q.limit},(_,i)=>{const b_=.45+r()*.15;return{symbol:sym,buyRatio:String(b_),sellRatio:String(1-b_),timestamp:String(Math.floor(NOW/864e5)*864e5-i*864e5)}}));
  if(U.pathname==='/v5/market/tickers'){const p=px(sym);return ok([{symbol:sym,markPrice:String(p*1.0003),indexPrice:String(p),fundingRate:'0.0001',lastPrice:String(p),price24hPcnt:'0.012',turnover24h:'1000000'}])}
  if(U.pathname==='/v5/market/kline'){const iv={'5':'5m','15':'15m','60':'1h','240':'4h','D':'1d'}[q.interval];let a=series(sym,iv,2000);if(q.end)a=a.filter(k=>k[0]<=+q.end);return ok(a.slice(-1000).reverse().map(k=>[String(k[0]),k[1],k[2],k[3],k[4],k[5],k[7]]))}
  return resp(false,{},404)}
 // ----- OKX
 if(h==='www.okx.com'){const b=blocked('okx');if(b||!SCN.okx)return b||resp(false,{},403);const ok=data=>resp(true,{code:'0',msg:'',data}),inst=q.instId||'',ccy=q.ccy||inst.split('-')[0],sym=bsym(ccy,'USDT'),r=rng(ccy.length*13+U.pathname.length);
  if(!BASE[sym])return resp(true,{code:'51001',msg:'Instrument ID does not exist',data:[]});
  const per={'5m':3e5,'1H':36e5,'1D':864e5}[q.period];
  if(U.pathname==='/api/v5/public/funding-rate-history')return ok(Array.from({length:100},(_,i)=>({instId:inst,fundingRate:String((r()-.45)*2e-4),fundingTime:String(Math.floor(NOW/288e5)*288e5-i*288e5)})));
  if(U.pathname==='/api/v5/rubik/stat/contracts/open-interest-volume')return ok(Array.from({length:100},(_,i)=>[String(Math.floor(NOW/per)*per-i*per),String(4e9+r()*1e8),String(1e9)]));
  if(U.pathname==='/api/v5/rubik/stat/contracts/long-short-account-ratio')return ok(Array.from({length:100},(_,i)=>[String(Math.floor(NOW/per)*per-i*per),String(.8+r()*.5)]));
  if(U.pathname==='/api/v5/rubik/stat/taker-volume')return ok(Array.from({length:100},(_,i)=>[String(Math.floor(NOW/per)*per-i*per),String(1000+r()*300),String(1000+r()*300)]));
  if(U.pathname==='/api/v5/public/mark-price')return ok([{instId:inst,markPx:String(px(sym)*1.0002)}]);
  if(U.pathname==='/api/v5/market/index-tickers')return ok([{instId:inst,idxPx:String(px(sym))}]);
  if(U.pathname==='/api/v5/market/candles'||U.pathname==='/api/v5/market/history-candles'){const iv={'5m':'5m','15m':'15m','1H':'1h','4H':'4h','1Dutc':'1d'}[q.bar];let a=series(sym,iv,2000);if(q.after)a=a.filter(k=>k[0]<+q.after);return ok(a.slice(-(+q.limit)).reverse().map(k=>[String(k[0]),k[1],k[2],k[3],k[4],k[5],k[5],k[7],'1']))}
  return resp(false,{},404)}
 // ----- Hyperliquid
 if(h==='api.hyperliquid.xyz'){const b=blocked('hl');if(b||!SCN.hl)return b||resp(false,{},403);const body=JSON.parse((opt&&opt.body)||'{}');
  if(body.type==='metaAndAssetCtxs')return resp(true,[{universe:[{name:'BTC'},{name:'ETH'},{name:'SOL'}]},['BTC','ETH','SOL'].map(c=>({funding:'0.0000125',openInterest:'1000',markPx:String(px(c+'USDT')*1.0002),oraclePx:String(px(c+'USDT'))}))]);
  if(body.type==='fundingHistory'){const r=rng(body.coin.length*17);return resp(true,Array.from({length:480},(_,i)=>({coin:body.coin,fundingRate:String((r()-.45)*3e-5),premium:'0',time:Math.floor(NOW/36e5)*36e5-(479-i)*36e5})))}
  return resp(false,{},404)}
 return resp(false,{})}
const ctx2d=()=>new Proxy({},{get(t,k){if(k==='measureText')return()=>({width:10});return k in t?t[k]:()=>{}},set(t,k,v){t[k]=v;return true}});
const el=()=>({textContent:'',innerHTML:'',value:'',checked:false,style:{},dataset:{},className:'',tagName:'DIV',offsetHeight:500,clientWidth:900,clientHeight:400,classList:{add(){},remove(){},toggle(){}},closest(){return null},querySelector(){return el()},prepend(){},appendChild(){},remove(){},click(){},blur(){},setPointerCapture(){},getBoundingClientRect(){return{left:0,top:0}},getContext(){return ctx2d()}});
function env(search,winExtra){const store={},ELS={},LIS={},doc={getElementById:id=>ELS[id]||(ELS[id]=el()),querySelectorAll:()=>[],createElement:()=>el(),addEventListener:(t,f)=>{(LIS[t]=LIS[t]||[]).push(f)},activeElement:null,hidden:false,body:el()};
 return{LIS,doc,win:Object.assign({},winExtra||{}),ls:{getItem:k=>k in store?store[k]:null,setItem:(k,v)=>{store[k]=String(v)},removeItem:k=>{delete store[k]}},store,ELS,loc:{search,hostname:'',pathname:'/'}}}
const ARGS='document,window,localStorage,location,fetch,navigator,WebSocket,addEventListener,requestAnimationFrame,devicePixelRatio,innerHeight,setInterval,Notification,Blob,URL,crypto';
const EXPORTS=';return{loadAll,render,AN,RAW,GX,BT,get LASTOK(){return LASTOK},get ST_(){return ST_},set ST_(v){ST_=v},cidExport,gInd,gWalk,fLearn,pk,notify,CFG,W,MK,SY,syEnable,syJoin,syncNow,syInbox,cfgSave,get A(){return A},ghWorkflows,MX:()=>MX,MXB:()=>MXB,MXC,XD,mxCore,mxCls,mxClsH,mxRefresh,mxTune,mxBacktest,XF,xfCard,xfPosts,xfMentions,drawChart,xhDraw,setView,get CHM(){return CHM},set CXH(v){CXH=v},anBody,pfSig,pfReplay,MXREC,get VIEW(){return VIEW},patDetect,patScore,patLive,patBTrun,patBTAll,patAlerts,patDraw,patLbl,ptrCard,ptqCard,anPat,PAT,srvKick,get SRV(){return SRV},set SRV(v){SRV=v},hvStats,HVC,hvWindows,hcBacktest,hcCompute,hvRng,hvUsd,hvPhaseAt,ifish,rsiArr,hcAlerts,HC:()=>HC,hcCard,drawHC}';
let APP,ENGONLY;try{
 APP=vm.runInThisContext('(function('+ARGS+'){\n'+srcs.map(s=>code[s]).join('\n')+'\n'+EXPORTS+'})',{filename:'app-bundle.js'});
 ENGONLY=vm.runInThisContext('(function('+ARGS+'){\n'+code['markets.js']+'\n'+code['engine.js']+'\n;return{W,analyze}})',{filename:'engine.js'});
}catch(e){console.error('FAIL syntax error in markets.js, engine.js or ui.js:',e.message);process.exit(1)}

const RES=[];let FAIL=0;const ok=(c,name,info)=>{RES.push((c?'PASS ':'FAIL ')+name+(info!=null&&info!==''?'  ['+info+']':''));if(!c)FAIL++};
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),fin=v=>typeof v==='number'&&isFinite(v);
function start(search,winExtra){const E=env(search,winExtra),WS=function(){this.close=()=>{};this.send=()=>{};setTimeout(()=>this.onclose&&this.onclose(),10)};
 const api=APP(E.doc,E.win,E.ls,E.loc,fetchStub,{userAgent:'Mozilla/5.0 (iPad)'},WS,()=>{},cb=>setTimeout(cb,0),1,800,()=>0,undefined,function(){},{createObjectURL(){return''},revokeObjectURL(){}},WCRYPTO);return{api,E}}
async function headless(winExtra){const S=start('?server=1',winExtra);for(let i=0;i<800&&!(S.E.win.__CID&&S.E.win.__CID.done);i++)await sleep(250);return{S,D:S.E.win.__CID&&S.E.win.__CID.data}}
async function runTests(){
 if(typeof ENGONLY==='function'){let e1=null,r1=null;try{const E0=env('');r1=ENGONLY(E0.doc,E0.win,E0.ls,E0.loc,fetchStub,{},function(){},()=>{},cb=>setTimeout(cb,0),1,800,()=>0,undefined,function(){},{},WCRYPTO)}catch(e){e1=e.message}ok(!e1&&!!(r1&&r1.W&&r1.analyze),'markets.js + engine.js load on their own without ui.js',e1||'ok')}
 // ================= 1. normal cycle (Binance spot, no derivatives) =================
 scn();let t0=Date.now();const {S,D}=await headless();const secs=(Date.now()-t0)/1e3;
 ok(!!D&&!D.error,'headless cycle completes',D&&D.error);ok(secs<240,'headless cycle within time budget',secs.toFixed(1)+'s');
 const as=D&&D.latest?D.latest.assets:{};ok(Object.keys(as).length===3,'all 3 assets analysed',Object.keys(as).join(','));ok(D&&D.latest.errors.length===0,'no asset errors',D&&D.latest.errors.join('; '));
 for(const s in as){const a=as[s];ok(['ST','MT','LT'].every(h=>fin(a.score[h])&&Math.abs(a.score[h])<=1),s+' scores finite and within [-1,1]',JSON.stringify(a.score));ok(fin(a.pUp)&&a.pUp>=0&&a.pUp<=100,s+' up-probability in 0..100',a.pUp);ok(!!(a.G&&a.G.ST&&a.G.MT),s+' G indicator present');ok(!!(a.advice&&a.advice.inv&&a.advice.trd),s+' advice present',a.advice&&a.advice.inv+' / '+a.advice.trd);ok(a.src&&a.src.spot==='binance',s+' priced from Binance when Binance answers',a.via)}
 const bt=S.api.BT;for(const s in bt){for(const hz of['ST','MT']){const w=bt[s].wf&&bt[s].wf[hz];ok(!!w&&w.folds.length>=2,`${s} ${hz} walk-forward has folds`,w&&w.folds.length+' folds, score '+w.score);
  if(w){let mono=true;for(let i=1;i<w.folds.length;i++)if(!(w.folds[i].s>w.folds[i-1].e))mono=false;ok(mono,`${s} ${hz} walk-forward test windows are sequential and non-overlapping`);ok(fin(w.all.p)&&w.all.p>=0&&w.all.p<=1,`${s} ${hz} significance p-value valid`,w.all.p.toFixed(3));ok(!(w.score>=65&&w.sig),`${s} ${hz} random-walk data is not rated reliable (overfitting guard)`,w.score+(w.sig?' sig':''))}}}
 ok(D&&D.latest.cov&&D.latest.cov.n===3,'derivatives coverage exported for the server card',D&&JSON.stringify({deriv:D.latest.cov.deriv,fund:D.latest.cov.fund}));
 const Wt=S.api.W;ok(['ST','MT','LT'].every(h=>('tflow' in Wt[h])&&!('cvd' in Wt[h])&&!('ptk' in Wt[h])&&!('vol' in Wt[h])),'overlapping flow inputs merged into one tflow factor');
 for(const s in S.api.AN){const v=S.api.AN[s].comp.tflow;ok(fin(v)&&Math.abs(v)<=1,s+' tflow factor finite and within [-1,1]',fin(v)?v.toFixed(3):String(v))}
 ok(D&&D.health&&D.health.wf&&Object.keys(D.health.wf).length===3,'health export present');
 const bytes=JSON.stringify(D?D.cid1:{}).length;ok(bytes<4e6,'state size below browser limit',(bytes/1024).toFixed(0)+' KB');
 const raw=series('BTCUSDT','1d',1000).map(S.api.pk),full=S.api.gInd(raw,null);let mx=0,where='';
 for(const m of[700,850]){const tr=S.api.gInd(raw.slice(0,m),null);for(let i=210;i<m-12;i++){for(const k of['ST','MT','ST0','MT0']){const d=Math.abs((full.G[k][i]||0)-(tr.G[k][i]||0));if(d>mx){mx=d;where=k+'@'+i+'/'+m}}for(const hz of['ST','MT'])for(let q=0;q<8;q++){const d=Math.abs(full.C[hz][q][i]-tr.C[hz][q][i]);if(d>mx){mx=d;where=hz+' feature '+q+' @'+i+'/'+m}}}}
 ok(mx<1e-9,'no look-ahead in G indicator and its 8 optional features',mx?('max diff '+mx.toExponential(2)+' at '+where):'identical');
 const keep=S.api.ST_.rec,r=rng(7),rec=[];for(let i=0;i<320;i++){const mom=r()*2-1,book=r()*2-1,trend=r()*2-1,nm=.7*mom+.5*(r()*2-1);rec.push({s:'BTC',t:NOW-(320-i)*216e5,p:1,sc:0,atrp:.03,cp:{mom,book,trend},ev:{'48h':{ret:nm/10,hit:1,nm},'7d':{ret:nm/10,hit:1,nm}}})}
 S.api.ST_.rec=rec;const F=S.api.fLearn();ok(F.hz.ST.adopt===true,'learned ST weights adopted when they beat defaults on held-out calls',F.hz.ST.champ&&('IC '+F.hz.ST.champ.ic.toFixed(2)+' -> '+F.hz.ST.chall.ic.toFixed(2)));
 ok(F.M.ST.mom>1&&F.M.ST.mom>F.M.ST.book,'predictive component up-weighted, noise not',`mom x${F.M.ST.mom}, book x${F.M.ST.book}`);
 for(const q of rec)q.ev['48h'].nm=r()*2-1;const F2=S.api.fLearn();ok(F2.hz.ST.adopt===false,'pure-noise outcomes keep default weights');S.api.ST_.rec=keep;S.api.fLearn();
 const n0=S.E.win.__NOTES.length;S.api.CFG.alt={g:0};S.api.notify('test g','g');S.api.notify('test zone','zone');const nn=S.E.win.__NOTES.slice(n0).map(q=>q.cat).join(',');ok(nn==='zone','alert category filter respected',nn);S.api.CFG.alt={};
 scn();const B=start('');for(let i=0;i<600&&!B.api.LASTOK;i++)await sleep(250);ok(!!B.api.LASTOK,'browser cycle completes');
 let rerr=null;try{B.api.render()}catch(e){rerr=e.stack.split('\n').slice(0,3).join(' | ')}ok(!rerr,'full render without errors',rerr||('detail '+B.E.ELS.det.innerHTML.length+' chars'));
 ok(/Walk-forward/.test(B.E.ELS.det.innerHTML),'walk-forward shown in G card');ok(/Self-learning scoring matrix|Scoring-weight learning/.test(B.E.ELS.pf.innerHTML),'learning block shown in model health');
 ok(/prices from Binance/.test(B.E.ELS.det.innerHTML),'data source shown on the coin panel');

 // ================= 2. Binance completely unavailable -> Coinbase =================
 scn({binSpot:false,coinbase:true});const C2=await headless(),D2=C2.D,A2=D2&&D2.latest?D2.latest.assets:{};
 ok(Object.keys(A2).length===3&&D2.latest.errors.length===0,'Binance down: all coins analysed from Coinbase',Object.values(A2).map(a=>a.src&&a.src.spot).join(','));
 ok(Object.values(A2).every(a=>['ST','MT','LT'].every(h=>fin(a.score[h]))),'Binance down: scores finite');
 const R2=C2.S.api.RAW.BTC;ok(R2&&R2.k1.length>=1500,'Coinbase: about 1,600 daily candles stitched from pages',R2&&R2.k1.length);
 ok(R2&&R2.kw.every(k=>new Date(k.t).getUTCDay()===1&&k.t%864e5===0),'Coinbase: weekly candles built Monday-aligned from daily',R2&&R2.kw.length+' weeks');
 ok(R2&&R2.k1.every((k,i,a)=>!i||k.t-a[i-1].t===864e5),'Coinbase: daily series has no gaps or duplicates');
 const x2=C2.S.api.AN.BTC;ok(x2&&x2.noTk===true&&x2.comp.cvd==null&&x2.comp.tflow==null,'no taker split from Coinbase: flow inputs treated as missing, not as neutral');
 ok(!!(C2.S.api.BT.BTC&&C2.S.api.BT.BTC.wf&&C2.S.api.BT.BTC.wf.MT),'walk-forward still runs on Coinbase history');
 ok(D2.latest.cov.spotFb===3,'server card reports coins priced from a fallback exchange',D2.latest.cov.spotFb);

 // ================= 3. Coinbase also down -> Kraken (720 bars max) =================
 scn({binSpot:false,coinbase:451,kraken:true});const C3=await headless(),A3=C3.D&&C3.D.latest?C3.D.latest.assets:{};
 ok(Object.values(A3).length===3&&Object.values(A3).every(a=>a.src.spot==='kraken'),'Binance and Coinbase down: Kraken answers',Object.values(A3).map(a=>a.src&&a.src.spot).join(','));
 ok(Object.values(A3).every(a=>fin(a.score.ST)),'Kraken: scores finite');
 ok((C3.S.api.MK.calls.coinbase||0)<=6,'circuit breaker pauses a blocked exchange quickly',`${C3.S.api.MK.calls.coinbase} Coinbase calls`);

 // ================= 4. GitHub (US) server: only US-serving exchanges are asked =================
 scn({binSpot:true,binFut:false,krakenf:true,bybit:true,okx:true,hl:true});const C4=await headless({__CID_ENV:{src:'github'}}),x4=C4.S.api.AN.BTC,M4=C4.S.api.MK;
 ok(!M4.calls.bybit&&!M4.calls.okx&&!M4.calls.hl,'GitHub server never asks Bybit, OKX or Hyperliquid',JSON.stringify(M4.calls));
 ok(x4&&x4.fz!=null&&x4.prem!=null&&x4.comp.fund!=null,'GitHub server: funding and premium from Kraken Futures',x4&&('funding z '+(x4.fz==null?'-':x4.fz.toFixed(2))+', premium '+(x4.prem==null?'-':x4.prem.toFixed(3))+'%'));
 ok(C4.D.latest.cov.fund===3,'coverage counts funding for all coins',JSON.stringify({fund:C4.D.latest.cov.fund,oi:C4.D.latest.cov.oi}));
 ok(x4&&x4.src.der.funding==='krakenf','data source recorded per input',x4&&JSON.stringify(x4.src.der));

 // ================= 5. Device: Binance Futures blocked -> Bybit; Bybit blocked -> OKX =================
 scn({binSpot:true,bybit:true});const C5=await headless(),x5=C5.S.api.AN.BTC;
 ok(x5&&x5.oz!=null&&x5.gz!=null&&x5.fz!=null,'Bybit: funding, open-interest history and crowd long/short',x5&&`OI z ${x5.oz==null?'-':x5.oz.toFixed(2)}, crowd z ${x5.gz==null?'-':x5.gz.toFixed(2)}`);
 scn({binSpot:true,bybit:403,okx:true});const C6=await headless(),x6=C6.S.api.AN.BTC;
 ok(x6&&x6.pt7!=null&&x6.oz!=null&&x6.comp.tflow!=null,'Bybit blocked: OKX supplies taker flow, OI and long/short',x6&&`perp taker 7d ${x6.pt7==null?'-':(x6.pt7*100).toFixed(1)+'%'}`);
 ok((C6.S.api.MK.calls.bybit||0)<=6,'blocked Bybit is paused after a few failures',`${C6.S.api.MK.calls.bybit} Bybit calls`);
 scn({binSpot:true,hl:true});const C7=await headless(),x7=C7.S.api.AN.BTC;
 ok(x7&&x7.fz!=null&&x7.prem!=null,'Hyperliquid: funding and premium as last resort');

 // ================= 6. Encrypted sync across devices =================
 scn();GH={};const iPad=start(''),iPhone=start(''),PASS='correct horse battery staple';
 for(let i=0;i<600&&!iPad.api.LASTOK;i++)await sleep(100);
 iPad.api.CFG.gh={repo:'me/cid',br:'main',tok:'T'};iPad.api.CFG.pos={BTC:{e:61000,sd:'L',t:NOW-5*864e5}};iPad.api.CFG.nt='cid-secret-topic';iPad.api.cfgSave();
 await iPad.api.syEnable(PASS,'iPad',true);const file=GH['data/sync.json'],plain=file?B64D(file.content):'';
 ok(iPad.api.SY.st==='ok'&&!!file,'iPad: settings saved to data/sync.json',iPad.api.SY.err||'');
 ok(file&&!/61000|cid-secret-topic|"T"/.test(plain)&&/AES-256-GCM/.test(plain),'stored file is encrypted (no positions, topic or token readable)');
 ok(Object.keys(GH).some(k=>k.startsWith('data/inbox/iPad-')),'iPad history handed to the server inbox');
 iPhone.api.CFG.gh={repo:'me/cid',br:'main'};await iPhone.api.syJoin(PASS,'iPhone');
 ok(iPhone.api.SY.st==='ok'&&iPhone.api.CFG.pos&&iPhone.api.CFG.pos.BTC&&iPhone.api.CFG.pos.BTC.e===61000,'iPhone joins: positions arrive',iPhone.api.SY.err||'');
 ok(iPhone.api.CFG.gh.tok==='T'&&iPhone.api.CFG.nt==='cid-secret-topic','iPhone joins: token and alert topic arrive (only passphrase needed)');
 iPhone.api.CFG.pos.ETH={e:2500,sd:'L',t:NOW};iPhone.api.cfgSave();await sleep(20);await iPhone.api.syncNow();await iPad.api.syncNow();
 ok(iPad.api.CFG.pos.ETH&&iPad.api.CFG.pos.ETH.e===2500&&iPad.api.CFG.pos.BTC.e===61000,'change on iPhone reaches iPad, nothing else lost');
 iPad.api.CFG.nt='new-topic';iPad.api.cfgSave();await sleep(20);await iPad.api.syncNow();await iPhone.api.syncNow();
 ok(iPhone.api.CFG.nt==='new-topic'&&iPhone.api.CFG.pos.ETH.e===2500,'newest change wins per setting');
 const bad=start('');bad.api.CFG.gh={repo:'me/cid',br:'main'};await bad.api.syJoin('wrong passphrase!!','x');
 ok(bad.api.SY.st==='error'&&/wrong/.test(bad.api.SY.err)&&!bad.api.CFG.pos,'wrong passphrase is rejected and changes nothing',bad.api.SY.err);
 // server reads the encrypted settings with CID_SYNC_KEY and merges the inbox
 const inbox=Object.keys(GH).filter(k=>k.startsWith('data/inbox/')).map(k=>JSON.parse(B64D(GH[k].content)));
 inbox.push({st:{rec:[{s:'BTC',t:NOW-30*864e5,p:50000,sc:.3,atrp:.03,ev:{},tag:'from-device'}]}});
 const C8=await headless({__CID_ENV:{src:'github',key:PASS},__CID_INBOX:inbox}),D8=C8.D;
 ok(D8&&D8.latest.sync&&D8.latest.sync.keys&&D8.latest.sync.keys.includes('pos'),'server applies synced positions with CID_SYNC_KEY',D8&&JSON.stringify(D8.latest.sync));
 ok(C8.S.api.CFG.pos&&C8.S.api.CFG.pos.ETH&&C8.S.api.CFG.pos.ETH.e===2500,'server sees the same positions as the devices');
 ok(D8&&D8.cid1.rec.some(r=>r.tag==='from-device'),'device history merged into the shared server state');
 const C9=await headless({__CID_ENV:{src:'github',key:'not the key at all'}});
 ok(C9.D&&C9.D.latest.sync&&/wrong/.test(C9.D.latest.sync.error||''),'wrong CID_SYNC_KEY is reported, run still completes');

 // ================= 7. workflow installer =================
 GH['setup/workflows/loop.yml']={content:B64E('name: Server loop\n'),sha:'w1'};GH['setup/workflows/test.yml']={content:B64E('name: Tests\n'),sha:'w2'};
 const r1=await iPad.api.ghWorkflows(),r2=await iPad.api.ghWorkflows();
 ok(GH['.github/workflows/loop.yml']&&B64D(GH['.github/workflows/loop.yml'].content)==='name: Server loop\n'&&/installed/.test(r1),'dashboard installs the workflows into .github/workflows',r1);
 ok(/up to date/.test(r2)&&!/installed|updated/.test(r2),'second run finds them up to date',r2);
 GH['setup/workflows/loop.yml']={content:B64E('name: Server loop v2\n'),sha:'w3'};const r3=await iPad.api.ghWorkflows();
 ok(/loop.yml updated/.test(r3)&&B64D(GH['.github/workflows/loop.yml'].content)==='name: Server loop v2\n','changed workflow is updated in place',r3);

 // ================= 8. action matrix, analyst report, crosshair, X feed =================
 const MXA_=['BREAKOUT','BUY','HOLD','TRIM','SELL'];
 scn();const M1=await headless(),A1=M1.D&&M1.D.latest?M1.D.latest.assets:{},api=M1.S.api;
 ok(Object.keys(A1).length===3&&Object.values(A1).every(a=>a.mx&&['ST','MT','LT'].every(h=>a.mx[h]&&MXA_.includes(a.mx[h].a)&&Math.abs(a.mx[h].x)<=1&&Math.abs(a.mx[h].y)<=1)),'matrix: every coin has a position and recommendation per horizon',A1.BTC&&JSON.stringify(A1.BTC.mx));
 const MB=api.MXB();ok(['ST','MT','LT'].every(h=>MB.res[h]&&MB.res[h].os&&MB.res[h].os.n>0&&isFinite(MB.res[h].os.ic)),'matrix backtest scored on the unseen last 12 months',['ST','MT','LT'].map(h=>h+' n='+MB.res[h].os.n+' IC '+MB.res[h].os.ic.toFixed(3)).join(', '));
 ok(['ST','MT','LT'].every(h=>[.1,.15,.2,.25,.3,.35,.4].includes(MB.th[h].tx)&&[.1,.15,.2,.25,.3,.35,.4].includes(MB.th[h].ty)),'matrix grid chosen from the allowed range',JSON.stringify(MB.th));
 ok(['ST','MT','LT'].every(h=>!(MB.res[h].score>=70)),'random-walk data does not get a high matrix quality (overfitting guard)',['ST','MT','LT'].map(h=>MB.res[h].score).join('/'));
 {const raw=series('BTCUSDT','1d',1000).map(api.pk),Gf=api.gInd(raw,null),full=api.mxCore(raw,{ST:Gf.G.ST,MT:Gf.G.MT});let mx=0,where='';
  for(const m of[650,800,930]){const tr=raw.slice(0,m),Gt=api.gInd(tr,null),cut=api.mxCore(tr,{ST:Gt.G.ST,MT:Gt.G.MT});for(const hz of['ST','MT','LT'])for(let i=220;i<m;i++){for(const ax of['x','y']){const d=Math.abs((full[hz][ax][i]||0)-(cut[hz][ax][i]||0));if(d>mx){mx=d;where=hz+ax+'@'+i+'/'+m}}}}
  ok(mx<1e-9,'no look-ahead in the matrix coordinates',mx?('max diff '+mx.toExponential(2)+' at '+where):'identical')}
 ok(api.mxClsH(.22,0,{tx:.2,ty:.25},'HOLD')==='HOLD'&&api.mxClsH(.4,0,{tx:.2,ty:.25},'HOLD')==='BUY','hysteresis keeps a call near the boundary, switches when clearly crossed');
 {const now=Date.now(),p=api.XD.BTC.p;api.ST_.mx.log.push({s:'BTC',hz:'ST',t:now-6*864e5,p:p/1.05,x:.5,y:0,a:'BUY',atrp:.03,q:null,tag:'t1'},{s:'BTC',hz:'ST',t:now-6*864e5,p:p/1.05,x:-.5,y:-.5,a:'SELL',atrp:.03,q:null,tag:'t2'});api.mxRefresh(now);
  const r1=api.ST_.mx.log.find(r=>r.tag==='t1'),r2=api.ST_.mx.log.find(r=>r.tag==='t2');ok(r1&&r1.hit===1&&r1.q>50&&r2&&r2.hit===0&&r2.q<50,'live loop scores calls after the hold period (buy before a rise right, sell wrong)',r1&&('q '+r1.q+' / '+r2.q))}
 {const keep=api.ST_.mx,r=rng(11),L=[];for(let i=0;i<320;i++){const x=r()*2-1,y=r()*2-1,nm=(Math.abs(x)>.35?1.6*Math.sign(x):-.9*Math.sign(x))+(r()-.5)*.6;L.push({s:'BTC',hz:'ST',t:NOW-(320-i)*864e5,x,y,a:'HOLD',nm,q:50,hit:1})}
  api.MXB().th.ST={tx:.1,ty:.4};api.ST_.mx={log:L,tune:{},last:{}};api.mxTune();const T1=api.ST_.mx.tune.ST;
  ok(T1.adopt===true&&T1.th.tx>=.25,'live loop adopts a better grid when it wins on the newest calls',T1.icBase!=null?`IC ${T1.icBase.toFixed(3)} -> ${T1.icNew.toFixed(3)}, grid ±${T1.th.tx}/±${T1.th.ty}`:'');
  L.forEach(q=>q.nm=(r()-.5)*2);api.mxTune();ok(api.ST_.mx.tune.ST.adopt===false,'pure-noise results keep the current grid');api.ST_.mx=keep;api.mxBacktest()}
 {const sg=api.pfSig(),mxn=api.MX();ok(sg.BTC&&sg.BTC.inv===api.MXREC[mxn.BTC.LT.a]&&sg.BTC.trd===api.MXREC[mxn.BTC.MT.a],'paper portfolio follows the analyst recommendations',sg.BTC&&sg.BTC.inv+' / '+sg.BTC.trd)}
 {const Rp=await api.pfReplay(200);ok(!!Rp&&Rp.curve.length>100,'historical replay of the recommendations runs',Rp&&Rp.curve.length+' days')}
 scn();const V=start('');for(let i=0;i<600&&!V.api.LASTOK;i++)await sleep(250);
 ok(V.api.VIEW==='decide','dashboard opens in the simple Decisions view');
 ok(/<svg/.test(V.E.ELS.mxc.innerHTML)&&['BTC','ETH','SOL'].every(s=>V.E.ELS.mxc.innerHTML.includes('data-s="'+s+'"')),'action matrix chart with every coin (tappable)');
 ok(/Accumulate:/.test(V.E.ELS.ans.innerHTML)&&/Sell:/.test(V.E.ELS.ans.innerHTML),'analyst summary lists what to accumulate, hold, trim and sell');
 let ve=null;try{V.api.setView('coin')}catch(e){ve=e.stack.split('\n').slice(0,3).join(' | ')}ok(!ve,'switch to the coin view without errors',ve||'');
 const dh=V.E.ELS.det.innerHTML;ok(/Crypto analyst report/.test(dh)&&/Short term · 1–7 days/.test(dh)&&/Medium term · 1–4 weeks/.test(dh)&&/Long term · 1–6 months/.test(dh),'analyst report with short, medium and long term');
 ok(/What to do:/.test(dh)&&/Backtest, last 12 months/.test(dh)&&/confidence \d+%/.test(dh),'report has a plan, confidence and track record per horizon');
 ok(/class="advx"/.test(dh)&&/Show advanced analysis/.test(dh),'advanced analysis tucked behind a toggle');
 const xB=V.api.AN.BTC;await V.api.drawChart(xB);const CH_=V.api.CHM;ok(!!CH_&&CH_.s==='BTC','chart records its price/time mapping for the crosshair');
 if(CH_){V.api.CXH={px:300,py:CH_.T,lock:true};const h1=V.api.xhDraw();V.api.CXH={px:300,py:CH_.Ht-CH_.B,lock:true};const h2=V.api.xhDraw();V.api.CXH={px:300,py:(CH_.T+CH_.Ht-CH_.B)/2,lock:false};const h3=V.api.xhDraw();
  ok(h1&&Math.abs(h1.price/CH_.hi-1)<1e-9&&h2&&Math.abs(h2.price/CH_.lo-1)<1e-9&&h3&&Math.abs(h3.price/((CH_.hi+CH_.lo)/2)-1)<1e-9,'crosshair reads the exact price at the cursor height',h3&&h3.price.toFixed(2));
  ok(/cursor/.test(V.E.ELS.xh.innerHTML),'crosshair updates the readout line');V.api.CXH={px:CH_.Wd-5,py:50};ok(V.api.xhDraw()===null,'no crosshair over the price axis')}
 V.api.CFG.xf=['alice','bob'];V.api.XF.data={updated:new Date().toISOString(),users:{alice:{name:'Alice',posts:[{id:'111',t:new Date(Date.now()-36e5).toISOString(),text:'BTC breakout soon <script>alert(1)</script> and $ETH looks strong https://example.com/x',likes:3,rts:1,replies:0},{id:'112',t:new Date(Date.now()-50*36e5).toISOString(),text:'old post from three days ago'}]},bob:{name:'Bob',posts:[{id:'113',t:new Date(Date.now()-2*36e5).toISOString(),text:'Watching SOL'}]}}};
 V.api.setView('xfeed');const xh=V.E.ELS.xf.innerHTML,xt=xh.replace(/<[^>]+>/g,'');
 ok(!/<script>alert/.test(xh)&&/&lt;script&gt;/.test(xh),'X feed escapes post text (no script injection)');
 ok(!/old post/.test(xt)&&/BTC breakout soon/.test(xt)&&/Watching SOL/.test(xt)&&/Alice/.test(xt)&&/Bob/.test(xt),'X feed shows only the last 48 hours, per person');
 ok(V.api.xfMentions('BTC to the moon, $eth too').join(',')==='BTC,ETH'&&V.api.xfPosts('alice',48).length===1,'coin mentions detected; per-person filter works');
 ok(/x\.com\/alice\/status\/111/.test(xh),'each post links to X');

 // ================= 9. real taps: element nesting and the page's own click handler =================
 {const mkNode=(attrs,parent,tag)=>{const n={tagName:(tag||'DIV').toUpperCase(),attrs,parent,dataset:{}};for(const k in attrs)if(k.startsWith('data-'))n.dataset[k.slice(5).replace(/-([a-z])/g,(m,c)=>c.toUpperCase())]=attrs[k];
   n.matches=sel=>sel.split(',').some(s=>{s=s.trim();const nm=s.match(/^nav \[([\w-]+)\]$/);if(nm){let p=n.parent;for(;p;p=p.parent)if(p.tagName==='NAV')return nm[1] in n.attrs;return false}const m=s.match(/^\[([\w-]+)\]$/);return m?(m[1] in n.attrs):n.tagName===s.toUpperCase()});
   n.closest=sel=>{for(let p=n;p;p=p.parent)if(p.matches(sel))return p;return null};return n};
  const W=start('');for(let i=0;i<600&&!W.api.LASTOK;i++)await sleep(250);
  const tap=t=>{const ev={target:t,preventDefault(){},stopPropagation(){}};(W.E.LIS.click||[]).forEach(f=>f(ev))};
  const body=mkNode(BODYATTR,null,'body'),card=mkNode({},body),row=mkNode({'data-s':'ETH','data-open':'1'},card,'tr'),cell=mkNode({},row,'td');
  ok((W.E.LIS.click||[]).length>0,'page registers its click handler');
  tap(cell);ok(W.api.VIEW==='coin'&&W.api.CFG.view==='coin','tapping a coin row opens its report (tap is not swallowed by the page body)',W.api.VIEW);
  const hb=mkNode({'data-mxh':'LT'},card,'button');tap(hb);ok(W.api.CFG.mxh==='LT','short/medium/long switch responds to taps',W.api.CFG.mxh);
  const av=mkNode({'data-advx':'1'},card,'button');const was=!!W.api.CFG.advx;tap(av);ok(!!W.api.CFG.advx!==was,'"Show advanced analysis" responds to taps');
  const nav=mkNode({},body,'nav'),lk=mkNode({'data-view':'model'},nav,'a');tap(lk);ok(W.api.VIEW==='model','tab bar switches views',W.api.VIEW);
  const plain=mkNode({},card,'div');tap(plain);ok(W.api.VIEW==='model','tapping empty space does not change the view',W.api.VIEW)}

 // ================= 9. chart patterns: wedges, channels, breakout -> retest -> held / failed, track record =================
 {scn();const PW=start('');for(let i=0;i<600&&!PW.api.LASTOK;i++)await sleep(250);const pa=PW.api;
  const bars=path=>{let pv=path[0];return path.map((c,i)=>{const o=pv;pv=c;return{t:1.7e12+i*864e5,o,h:Math.max(o,c)+.05,l:Math.min(o,c)-.05,c,v:1000+(i%7)*10,tb:500,qv:1000*c,tq:500*c}})};
  const det=(B,n)=>{const s=B.slice(0,n);return pa.patDetect(s.concat([s[s.length-1]]))},find=(P,nm)=>P.find(p=>p.name===nm)||null;
  const Uw=i=>100-.3*i,Lwd=i=>80-.15*i,wed=[];for(let i=0;i<=96;i++)wed.push(Lwd(i)+(Uw(i)-Lwd(i))*(.5+.47*Math.cos(2*Math.PI*i/16)));
  const BU=bars([...wed,Uw(97)+1,Uw(98)+2,Uw(99)+2.4,Uw(100)+.1,Uw(101)+.15,Uw(102)+4,Uw(103)+4.6,Uw(104)+5.2]),BD=bars([...wed,Uw(97)+1,Uw(98)+2,Uw(99)+2.4,Uw(100)+.1,Uw(101)+.15,Uw(102)-1.2,Uw(103)-1.5]);
  const w0=find(det(BU,97),'Falling wedge');
  ok(!!w0&&w0.bias===1&&['about','forming'].includes(w0.state),'falling wedge recognised before the break',w0&&w0.state+' q'+w0.quality);
  const w1=find(det(BU,99),'Falling wedge');
  ok(!!w1&&w1.state==='breakout'&&w1.dirB===1&&w1.ev.some(e=>e.k==='B'),'falling wedge breakout detected (close above the upper line)',w1&&w1.state);
  const w2=find(det(BU,102),'Falling wedge');
  ok(!!w2&&w2.state==='retest'&&w2.rt!=null,'retest of the broken line detected',w2&&w2.state);
  const w3=find(det(BU,105),'Falling wedge');
  ok(!!w3&&w3.state==='held'&&pa.patLbl(w3)==='retest held'&&w3.ev.some(e=>e.k==='H')&&pa.patScore(w3)>pa.patScore(w1||w3)-1e-9,'retest held: price moved on, strongest bullish signal',w3&&w3.state+' '+(w3.ev||[]).map(e=>e.k).join(''));
  const w4=find(det(BD,104),'Falling wedge');
  ok(!!w4&&w4.state==='failed'&&w4.rt!=null&&pa.patLbl(w4)==='retest failed'&&pa.patScore(w4)<0,'retest failed: back inside, signal turns bearish',w4&&w4.state+' '+pa.patLbl(w4));
  const chs=[];for(let i=0;i<=110;i++)chs.push(95+.25*i+4.6*Math.cos(2*Math.PI*i/18));const CB=bars(chs);
  const c1=find(det(CB,100),'Ascending channel'),c2=find(det(CB,91),'Ascending channel');
  ok(!!c1&&c1.kind==='channel'&&c1.state==='lower'&&pa.patScore(c1)>0&&!!c1.M,'ascending trend channel recognised; price at channel support is a buy zone',c1&&c1.state+' pos '+(c1.pos!=null?c1.pos.toFixed(2):''));
  ok(!!c2&&c2.state==='upper'&&pa.patScore(c2)<0,'at channel resistance the signal turns cautious',c2&&c2.state);
  if(w3){const calls=[],g=new Proxy({},{get(t,k){if(k==='fillText')return s=>calls.push(String(s));if(k==='measureText')return()=>({width:10});return k in t?t[k]:()=>{}},set(t,k,v){t[k]=v;return true}});
   const r=pa.patDraw(g,w3,0,106,i=>i*8,v=>400-(v-60)*10,0,900,0,400);
   ok(r&&r.marks>=3&&calls.some(s=>/break/.test(s))&&calls.some(s=>/retest/.test(s))&&calls.some(s=>/held/.test(s)),'chart marks the break, the retest and whether it held',calls.join(' | '))}
  {const K=series('BTCUSDT','1d',1200).map(pa.pk),X=900,K2=K.map((k,i)=>i>X?{...k,o:k.o*1.3,h:k.h*1.3,l:k.l*1.3,c:k.c*1.3}:k),E1=pa.patBTrun(K,[5,20]),E2=pa.patBTrun(K2,[5,20]),pre=E=>JSON.stringify(E.filter(e=>e.i+20<X));
   ok(E1.filter(e=>e.i+20<X).length>0&&pre(E1)===pre(E2),'pattern track record has no look-ahead (changing later bars leaves earlier events unchanged)',E1.length+' events')}
  if(w3&&w4){const keep=pa.ST_.patbt;pa.ST_.patbt={key:'x',t:Date.now(),n:40,coins:1,res:{'1d|wedge|held':{n:40,hit:[.7,.75],avg:[.01,.03],hs:[.69,.74]}}};
   const s0=pa.patScore(w3),hi_=pa.patLive({...w3,tf:'1d'},'1d');pa.ST_.patbt.res['1d|wedge|held'].hs=[.3,.28];const lo_=pa.patLive({...w3,tf:'1d'},'1d');
   ok(hi_>s0&&lo_<s0&&lo_>0,'live pattern weight follows its track record (up when such signals worked, down but not flipped when they failed)',[hi_,s0,lo_].map(v=>v.toFixed(3)).join(' / '));
   pa.ST_.patbt.res['1d|wedge|held'].hs=[.69,.74];pa.PAT.BTC={t:Date.now(),res:{'4h':[],'1d':[{...w3,tf:'1d'}],'1w':[]}};
   const ap=pa.anPat(pa.A.find(a=>a.s==='BTC'),'MT');
   ok(/Chart pattern \(daily\)/.test(ap)&&/retest held/.test(ap)&&/Track record/.test(ap)&&/75%/.test(ap),'analyst report names the pattern, its state and its track record',ap.replace(/<[^>]+>/g,'').slice(0,160));
   const M={};pa.patAlerts('BTC',{'1h':[{...w1,tf:'1h',quality:80}],'4h':[{...w1,tf:'4h',quality:80}],'1d':[{...w2,tf:'1d',quality:80}]},M);
   const m1=pa.patAlerts('BTC',{'1h':[{...w3,tf:'1h',quality:80}],'4h':[{...w3,tf:'4h',quality:80}],'1d':[{...w4,tf:'1d',quality:80}]},M);
   ok(m1.length===2&&m1.some(s=>/4-hour: Falling wedge retest held/.test(s))&&m1.some(s=>/daily: Falling wedge retest failed/.test(s))&&!m1.some(s=>/1-hour/.test(s)),'pattern alerts: retest held / failed on 4-hour and daily charts, no 1-hour noise',m1.map(s=>s.slice(0,60)).join(' || '));
   ok(pa.patAlerts('BTC',{'4h':[{...w3,tf:'4h',quality:80}],'1d':[{...w4,tf:'1d',quality:80}]},M).length===0,'no repeated alert while the pattern state is unchanged');
   if(c1)pa.PAT.ETH={t:Date.now(),res:{'4h':[],'1d':[{...c1,tf:'1d'}],'1w':[]}};
   const rc=pa.ptrCard();ok(/Chart patterns across your coins/.test(rc)&&/data-s="BTC" data-open="1"/.test(rc)&&/retest held/.test(rc)&&(!c1||/channel support/.test(rc)),'Decisions view lists chart patterns across coins (tappable rows)');
   pa.ST_.patbt=keep}
  const t0=Date.now();await pa.patBTAll(true);const B=pa.ST_.patbt,dt=Date.now()-t0;
  ok(B&&B.res&&B.n>0&&Object.keys(B.res).some(k=>k.startsWith('1d|all|'))&&Object.keys(B.res).some(k=>k.startsWith('4h|all|')),'pattern track record pooled over all coins on 4-hour and daily charts',B&&(B.n+' events in '+dt+' ms'));
  ok(dt<20000,'pattern track record is quick enough for a phone (once a day)',dt+' ms');
  ok(B&&JSON.stringify(B).length<12000,'pattern track record stays small in the saved state',B&&JSON.stringify(B).length+' bytes');
  const qc=pa.ptqCard();ok(/track record and weighting/.test(qc)&&/Retests that held/.test(qc),'Model view shows the pattern track record and weights');
  const ex=pa.cidExport();ok(Array.isArray(ex.latest.assets.BTC.pt),'pattern summary exported for the daily phone briefing');
  {const g0=pa.CFG.gh,s0=pa.SRV,now=Date.now();pa.CFG.gh={repo:'me/cid',br:'main',tok:'T'};
   pa.SRV={L:{updated:new Date(now-30*6e4).toISOString()}};const r1=await pa.srvKick(now);
   pa.SRV={L:{updated:new Date(now-5*36e5).toISOString()}};const r2=await pa.srvKick(now),r3=await pa.srvKick(now+10*6e4),r4=await pa.srvKick(now+61*6e4);
   pa.CFG.gh={repo:'me/cid'};const r5=await pa.srvKick(now+200*6e4);
   ok(r1==='fresh'&&/^(started|failed)/.test(r2)&&r3==='recent'&&/^(started|failed)/.test(r4)&&r5==='no-token','stale server data: a device starts one server run, at most once an hour',[r1,r2,r3,r4,r5].join(' / '));
   pa.CFG.gh=g0;pa.SRV=s0}
  // sync: started from a PC with default settings; the iPad that holds the data joins and shares it
  const GHk=GH;GH={};const PC=start(''),TAB=start(''),PH2=start(''),PP='correct horse battery staple';for(let i=0;i<600&&!(PC.api.LASTOK&&TAB.api.LASTOK&&PH2.api.LASTOK);i++)await sleep(100);
  PC.api.CFG.gh={repo:'me/cid',br:'main',tok:'T'};PC.api.cfgSave();await PC.api.syEnable(PP,'PC',true);
  TAB.api.CFG.gh={repo:'me/cid',br:'main'};TAB.api.CFG.pos={SOL:{e:150,sd:'L',t:NOW}};TAB.api.CFG.list=[['BTC','Bitcoin',.08],['SOL','Solana',.12]];TAB.api.cfgSave();
  await TAB.api.syJoin(PP,'iPad',true);PH2.api.CFG.gh={repo:'me/cid',br:'main'};await PH2.api.syJoin(PP,'iPhone');
  ok(PC.api.SY.st==='ok'&&TAB.api.SY.st==='ok'&&TAB.api.CFG.gh.tok==='T'&&PH2.api.SY.st==='ok'&&PH2.api.CFG.pos&&PH2.api.CFG.pos.SOL&&PH2.api.CFG.pos.SOL.e===150&&PH2.api.CFG.list&&PH2.api.CFG.list.length===2,'join and share: the device with the data keeps its coins and positions, and they reach the other devices',[PC.api.SY.err,TAB.api.SY.err,PH2.api.SY.err].filter(Boolean).join(' / '));
  GH=GHk}
 // ================= 10. Bitcoin halving cycle: timing windows without look-ahead, phases, alerts, charts, reports =================
 {scn();const HB=start('');for(let i=0;i<600&&!HB.api.LASTOK;i++)await sleep(250);const ha=HB.api,DY=864e5,U=s=>Date.parse(s+'T00:00:00Z');
  const S3=ha.hvStats(ha.HVC,3);
  ok(JSON.stringify(S3.hp)==='[526,548]'&&JSON.stringify(S3.pb)==='[410,363,376]'&&JSON.stringify(S3.bh)==='[542,513,516]','halving history: 526-548 days halving to peak, 363-410 peak to low, 513-542 low to next halving',JSON.stringify(S3));
  ok(S3.dd.every(v=>v<-.75&&v>-.88),'past cycle lows were 77-87% below the peak (78.6%-87% Fibonacci zone)',S3.dd.map(v=>(v*100).toFixed(1)).join(' / '));
  // no look-ahead: windows of cycle k do not change when later cycles change
  let la=true;for(let k=1;k<4;k++){const w0=JSON.stringify(ha.hvWindows(ha.HVC,k,ha.HVC[k+1]?ha.HVC[k+1].H:U('2028-04-17')));
   const C2=ha.HVC.map((c,i)=>i>k?{...c,P:c.H+99*DY,B:c.H+199*DY,pp:1,bp:.5}:i===k?{...c}:c);const w1=JSON.stringify(ha.hvWindows(C2,k,ha.HVC[k+1]?ha.HVC[k+1].H:U('2028-04-17')));if(w0!==w1)la=false}
  ok(la,'halving windows use only cycles finished at the time (no look-ahead)');
  const BTk=ha.hcBacktest(null),pk=BTk.map(r=>r.peak.hit),lw=BTk.filter(r=>r.low).map(r=>r.low.hit);
  ok(pk[0]===false&&pk[1]===true&&pk[2]===true,'walk-forward: the 2017 peak was outside the window from the short 2013 cycle, the 2021 and 2025 peaks were inside',JSON.stringify(pk));
  ok(lw.length===2&&lw.every(Boolean),'walk-forward: the 2018 and 2022 lows were inside the predicted buy windows',JSON.stringify(lw));
  // a realistic path: halving Apr 2024 at 64k, peak Oct 2025 at 126k, now Dec 2026 at 50.5k
  const now=U('2026-12-04'),wk=6048e5,K=[];for(let t=U('2017-08-14');t<=now;t+=wk){const pth=t<U('2024-04-20')?20000+44000*(t-U('2017-08-14'))/(U('2024-04-20')-U('2017-08-14')):t<U('2025-10-06')?64000+62000*(t-U('2024-04-20'))/(U('2025-10-06')-U('2024-04-20')):126000-75500*(t-U('2025-10-06'))/(now-U('2025-10-06'));K.push({t,o:pth*.99,h:pth*1.02,l:pth*.97,c:pth})}
  const h1={d:U('2028-04-17'),src:'test'},X=ha.hcCompute(K,50500,now,h1,{ma200d:80000,fng:15});
  ok(X.ok&&X.ph==='buy','Dec 2026 falls in the historical BUY window',X.ph+' '+ha.hvRng(X.w.buy));
  ok(X.w.sell&&X.w.sell[0]===U('2024-04-20')+496*DY&&X.w.sell[1]===U('2024-04-20')+578*DY,'sell window = halving + 526-548 days ± 30',ha.hvRng(X.w.sell));
  ok(X.zone&&Math.abs(X.zone[1]/(X.peak.p*.214)-1)<1e-9&&X.dd<-.55&&X.dd>-.65,'price zone 78.6%-87% below the peak, drawdown measured from the live peak',ha.hvUsd(X.zone[0])+' - '+ha.hvUsd(X.zone[1])+', dd '+(X.dd*100).toFixed(0)+'%');
  ok(X.buyC.length>=2&&X.strong==='buy','timing window plus two confirmations (below 200-day average, extreme fear) gives a BUY confluence',X.buyC.join('; '));
  const phs=[['2025-06-01','bull'],['2025-08-10','sellA'],['2025-10-01','sell'],['2026-03-01','bear'],['2026-08-15','buyA'],['2027-06-01','acc'],['2028-04-10','halv']].map(([d,e])=>[d,e,ha.hvPhaseAt(U(d),X.H0,X.H1,X.w)]);
  ok(phs.every(q=>q[1]===q[2]),'phases through the cycle: bull, sell approaching, sell, bear, buy approaching, buy, accumulation, halving',phs.map(q=>q[0]+' '+q[2]).join(', '));
  const cl=K.map(k=>k.c),fi=ha.ifish(cl).filter(v=>v!=null),rs=ha.rsiArr(cl,14).filter(v=>v!=null);
  ok(fi.length>100&&fi.every(v=>v>=-1&&v<=1)&&rs.every(v=>v>=0&&v<=100),'IFISH stays within -1..+1 and RSI within 0..100');
  // alerts: one status message, nothing while the phase holds, one message per change, one confluence message
  const st0=ha.ST_.hc;ha.ST_.hc={};const a1=ha.hcAlerts(X,now),a2=ha.hcAlerts(X,now+36e5),Xs=ha.hcCompute(K,50500,U('2027-02-10'),h1,{}),a3=ha.hcAlerts(Xs,U('2027-02-10'));
  ok(a1.length===2&&/now active/.test(a1[0])&&/BUY confluence/.test(a1[1])&&a2.length===0&&a3.length===1&&/accumulation/.test(a3[0]),'halving alerts: status once, nothing repeated, one per phase change',[a1.length,a2.length,a3.length].join('/')+' '+(a3[0]||'').slice(0,60));
  ha.ST_.hc=st0;
  // live cycle in the app: score only for BTC, card, charts and reports render
  const hcB=ha.AN.BTC&&ha.AN.BTC.comp.hc,hcE=ha.AN.ETH&&ha.AN.ETH.comp.hc;
  ok(ha.HC().ok&&typeof hcB==='number'&&isFinite(hcB)&&Math.abs(hcB)<=1&&hcE===undefined,'halving cycle score feeds the BTC long-term score only',String(hcB)+' / '+String(hcE));
  const card=ha.hcCard('d');ok(/Bitcoin halving cycle/.test(card)&&!/undefined|NaN/.test(card),'halving cycle card renders without undefined or NaN');
  let de=null;try{ha.drawHC('hcvd');ha.drawHC('hcvc')}catch(e){de=e.message}ok(!de,'cycle chart draws',de||'ok');
  let ce=null;try{ha.setView('coin');await ha.drawChart(ha.AN.BTC)}catch(e){ce=e.message}ok(!ce,'main chart draws the halving layer',ce||'ok');
  ha.render();const ov=HB.E.ELS['ov'].innerHTML;ok(/Halving cycle/.test(ov),'All coins table has a Halving cycle column');
  const rep=ha.anBody(ha.A.find(a=>a.s==='BTC'),ha.AN.BTC,true);ok(/Bitcoin halving cycle/.test(rep)&&/Halving cycle:/.test(rep)&&!/undefined|NaN/.test(rep),'BTC analyst report and download include the halving cycle');
  const ex=ha.cidExport();ok(ex.latest.assets.BTC.hc&&ex.latest.assets.BTC.hc.ph&&!ex.latest.assets.ETH.hc,'halving cycle exported for the daily phone briefing (BTC only)',JSON.stringify(ex.latest.assets.BTC.hc||{}).slice(0,120));
 }
 await sleep(300);return{FAIL,RES}}

setTimeout(()=>{console.error('FAIL test suite timed out');process.exit(1)},290000).unref();
runTests().then(r=>{console.log(r.RES.join('\n'));console.log(r.FAIL?`\n${r.FAIL} TEST(S) FAILED`:`\nALL ${r.RES.length} TESTS PASSED`);
const sf=process.env.GITHUB_STEP_SUMMARY;if(sf)try{fs.appendFileSync(sf,`### Engine tests: ${r.FAIL?r.FAIL+' failed':'all '+r.RES.length+' passed'}\n\n`+r.RES.filter(x=>x.startsWith('FAIL')).map(x=>'- '+x).join('\n')+'\n')}catch(e){}
process.exit(r.FAIL?1:0)}).catch(e=>{console.error('FAIL',e&&e.stack||e);process.exit(1)});

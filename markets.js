/* Crypto Intelligence Dashboard - markets.js (v6.2)
 * Exchange data layer with automatic fallbacks. Every adapter returns data in Binance's format, so engine.js
 * works the same whichever exchange answers.
 *
 *   Spot (candles, 24h ticker, order book, trades):
 *       Binance -> Coinbase -> OKX -> Bybit -> Kraken
 *   Derivatives (funding, open interest, long/short, taker flow, premium, perp candles):
 *       Binance Futures -> Bybit -> OKX -> Kraken Futures -> Hyperliquid
 *
 *   On the GitHub server (US) only exchanges that serve US users are asked: Coinbase, Kraken and Kraken Futures.
 *   Bybit and OKX block US / cloud addresses and Hyperliquid's terms exclude US persons, so they are only used
 *   from your own devices (or your own server outside the US).
 *
 *   Each exchange has its own request pacing and a circuit breaker (3 failures -> paused for 15 minutes).
 *   MK.used records which exchange answered, per coin and data type; the dashboard and the server log show it.
 *   Candles from fallback exchanges have no taker buy/sell split, so engine.js treats flow inputs as missing.
 *
 *   window.__CID_ENV (set by run.py on the server): {src:'github'|'vps'|'local', proxy:'/proxy?u='}
 *   In server mode all fallback requests go through run.py's local proxy (no browser CORS limits).
 */
const MK_ENV = (typeof window !== 'undefined' && window.__CID_ENV) || {};
const MK = { used: {}, health: {}, calls: {}, tick: {} };
const MK_US = new Set(['binance', 'binancef', 'coinbase', 'kraken', 'krakenf']);
const MK_GAP = { coinbase: 110, kraken: 1050, krakenf: 150, okx: 110, bybit: 30, hl: 80 };
const MK_IV = { '5m': 3e5, '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5, '1w': 6048e5, '1M': 2592e6 };
const MK_Q = {};
const SPOT_FB = ['coinbase', 'okx', 'bybit', 'kraken'];
const DER_FB = ['bybit', 'okx', 'krakenf', 'hl'];
const MK_NAME = { binance: 'Binance', binancef: 'Binance Futures', coinbase: 'Coinbase', okx: 'OKX', bybit: 'Bybit',
  kraken: 'Kraken', krakenf: 'Kraken Futures', hl: 'Hyperliquid' };

const mkAllowed = p => MK_ENV.src !== 'github' || MK_US.has(p);
const mkPaused = p => { const h = MK.health[p]; return !!(h && Date.now() < h.until) };
function mkPace(p) {
  const g = MK_GAP[p] || 50, now = Date.now(), t = Math.max(now, MK_Q[p] || 0);
  MK_Q[p] = t + g;
  return t > now ? new Promise(r => setTimeout(r, t - now)) : Promise.resolve();
}
// Errors that say "this coin is not listed here" must not pause the whole exchange.
class MkSymErr extends Error {}
function mkFail(p, hard) {
  const h = MK.health[p] || (MK.health[p] = { f: 0, until: 0, ok: 0 });
  if (hard && ++h.f >= 3) { h.until = Date.now() + 9e5; h.f = 0 }
}
async function mkFetch(p, url, opt) {
  if (!mkAllowed(p)) throw new Error(p + ' is not used on this server');
  if (mkPaused(p)) throw new Error(p + ' paused after repeated failures');
  await mkPace(p);
  if (mkPaused(p)) throw new Error(p + ' paused after repeated failures');
  MK.calls[p] = (MK.calls[p] || 0) + 1;
  const viaProxy = !!MK_ENV.proxy && p !== 'binance' && p !== 'binancef';
  const u = viaProxy ? MK_ENV.proxy + encodeURIComponent(url) : url;
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const tm = ctl ? setTimeout(() => ctl.abort(), 10000) : 0;
  let r;
  try {
    r = await fetch(u, Object.assign({}, opt || {}, ctl ? { signal: ctl.signal } : {}));
  } catch (e) {
    mkFail(p, true);
    throw new Error(p + ' unreachable');
  } finally {
    if (tm) clearTimeout(tm);
  }
  if (r.status === 429) { (MK.health[p] = MK.health[p] || { f: 0, ok: 0 }).until = Date.now() + 6e4; throw new Error(p + ' rate limited') }
  if (r.status === 400 || r.status === 404) throw new MkSymErr(p + ' HTTP ' + r.status);
  if (!r.ok) { mkFail(p, true); throw new Error(p + ' HTTP ' + r.status) }
  const j = await r.json();
  const h = MK.health[p] || (MK.health[p] = { f: 0, until: 0, ok: 0 });
  h.f = 0; h.ok++;
  return j;
}
const mkPost = (p, url, body) => mkFetch(p, url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
function mkTag(r, p) {
  if (r && typeof r === 'object') { try { Object.defineProperty(r, '_src', { value: p, enumerable: false, configurable: true }) } catch (e) {} }
  return r;
}

// ---------------------------------------------------------------- symbols
function mkParse(path) {
  const i = path.indexOf('?'), ep = i < 0 ? path : path.slice(0, i), q = {};
  if (i >= 0) path.slice(i + 1).split('&').forEach(kv => { const j = kv.indexOf('='); if (j > 0) q[kv.slice(0, j)] = decodeURIComponent(kv.slice(j + 1)) });
  return { ep, q };
}
function mkPair(sym) {
  for (const q of ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'EUR']) if (sym.endsWith(q) && sym.length > q.length) return { b: sym.slice(0, -q.length), q };
  return { b: sym, q: 'USDT' };
}
const KRB = { BTC: 'XBT', DOGE: 'XDG' }, kr = b => KRB[b] || b;
const usdQ = q => (q === 'USDT' || q === 'USDC' || q === 'FDUSD') ? 'USD' : q;
const cbProd = P => `${P.b}-${usdQ(P.q)}`;
const krPair = P => `${kr(P.b)}${usdQ(P.q) === 'USD' ? 'USD' : kr(P.q)}`;
function mkMark(base, kind, p) { (MK.used[base] = MK.used[base] || {})[kind] = p }
const mkKind = ep => ({ '/api/v3/klines': 'spot', '/api/v3/ticker/24hr': 'ticker', '/api/v3/depth': 'book', '/api/v3/aggTrades': 'trades',
  '/fapi/v1/fundingRate': 'funding', '/futures/data/openInterestHist': 'oi', '/futures/data/topLongShortPositionRatio': 'top',
  '/futures/data/globalLongShortAccountRatio': 'ls', '/futures/data/takerlongshortRatio': 'taker', '/fapi/v1/premiumIndex': 'premium',
  '/fapi/v1/klines': 'perp' }[ep] || ep);

// ---------------------------------------------------------------- candles
function mkBucket(t, iv) {
  if (iv === '4h') return Math.floor(t / 144e5) * 144e5;
  if (iv === '1w') { const d = Math.floor(t / 864e5) * 864e5; return d - ((new Date(d).getUTCDay() + 6) % 7) * 864e5 }
  if (iv === '1M') { const D = new Date(t); return Date.UTC(D.getUTCFullYear(), D.getUTCMonth(), 1) }
  return t;
}
function mkAgg(B, iv) {
  const o = [];
  for (const b of B) {
    const k = mkBucket(b.t, iv), L = o[o.length - 1];
    if (L && L.t === k) { L.h = Math.max(L.h, b.h); L.l = Math.min(L.l, b.l); L.c = b.c; L.v += b.v; L.qv += b.qv; L.n++ }
    else o.push({ t: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, qv: b.qv, n: 1, first: b.t });
  }
  if (o.length > 1 && o[0].first > o[0].t) o.shift(); // first bucket is incomplete
  return o;
}
const mkRow = (b, iv) => [b.t, b.o, b.h, b.l, b.c, b.v, b.t + (MK_IV[iv] || 864e5) - 1, b.qv, 0, b.v / 2, b.qv / 2, '0'];
const mkSort = B => { const m = new Map(); B.forEach(b => { if (isFinite(b.t) && isFinite(b.c)) m.set(b.t, b) }); return [...m.values()].sort((a, b) => a.t - b.t) };

async function cbBars(prod, iv, need, end) {
  const G = { '5m': 300, '15m': 900, '1h': 3600, '1d': 86400 }[iv], g = G * 1e3, step = 290;
  const E = Math.floor((end || Date.now()) / g) * g + g, pages = Math.min(8, Math.ceil(need / step)), reqs = [];
  for (let k = 0; k < pages; k++) {
    const e = E - k * step * g, s = e - step * g;
    const url = `https://api.exchange.coinbase.com/products/${prod}/candles?granularity=${G}&start=${new Date(s).toISOString()}&end=${new Date(e - 1).toISOString()}`;
    reqs.push(mkFetch('coinbase', url).catch(err => { if (k === 0) throw err; return [] }));
  }
  const R = (await Promise.all(reqs)).flat().filter(Array.isArray);
  return mkSort(R.map(r => ({ t: r[0] * 1e3, l: +r[1], h: +r[2], o: +r[3], c: +r[4], v: +r[5], qv: +r[5] * +r[4] })));
}
function okOk(j) { if (!j || j.code !== '0') throw new MkSymErr('okx: ' + ((j && j.msg) || 'error')); return j }
async function okBars(inst, iv, need, end, swap) {
  const bar = { '5m': '5m', '15m': '15m', '1h': '1H', '4h': '4H', '1d': '1Dutc' }[iv], o = [];
  let after = end ? end + 1 : null;
  for (let pg = 0; pg < 20 && o.length < need; pg++) {
    const hist = pg > 0 || !!end, lim = hist ? 100 : 300;
    const j = okOk(await mkFetch('okx', `https://www.okx.com/api/v5/market/${hist ? 'history-candles' : 'candles'}?instId=${inst}&bar=${bar}&limit=${lim}${after ? '&after=' + after : ''}`));
    const d = j.data || [];
    if (!d.length) break;
    d.forEach(r => o.push({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: swap ? +r[6] : +r[5], qv: +r[7] || (+r[5] * +r[4]) }));
    after = +d[d.length - 1][0];
  }
  return mkSort(o);
}
function byOk(j) { if (!j || j.retCode !== 0) throw new MkSymErr('bybit: ' + ((j && j.retMsg) || 'error')); return j }
async function byBars(cat, sym, iv, need, end) {
  const I = { '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' }[iv], o = [];
  let e = end || null;
  for (let pg = 0; pg < 4 && o.length < need; pg++) {
    const L = (byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/kline?category=${cat}&symbol=${sym}&interval=${I}&limit=1000${e ? '&end=' + e : ''}`)).result || {}).list || [];
    if (!L.length) break;
    L.forEach(r => o.push({ t: +r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5], qv: +r[6] }));
    e = +L[L.length - 1][0] - 1;
  }
  return mkSort(o);
}
function krOk(j) { if (!j || (j.error && j.error.length)) throw new MkSymErr('kraken: ' + ((j && j.error && j.error.join(',')) || 'error')); return j }
const krRes = j => { const k = Object.keys(j.result || {}).find(x => x !== 'last'); if (!k) throw new MkSymErr('kraken: empty'); return j.result[k] };
async function krBars(pair, iv) {
  const I = { '5m': 5, '15m': 15, '1h': 60, '4h': 240, '1d': 1440 }[iv];
  const R = krRes(krOk(await mkFetch('kraken', `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${I}`)));
  return mkSort(R.map(r => ({ t: r[0] * 1e3, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[6], qv: +r[6] * +r[5] })));
}
async function mkKlines(p, sym, iv, limit, end) {
  const P = mkPair(sym), long = iv === '1w' || iv === '1M', base = long ? '1d' : (p === 'coinbase' && iv === '4h' ? '1h' : iv);
  if (!MK_IV[base] || base === '1w') throw new Error('interval ' + iv + ' not offered');
  const f = { '1w': 7, '1M': 31 }[iv] || (base !== iv ? 4 : 1), need = Math.min(limit * f + f, 2400);
  let B;
  if (p === 'coinbase') B = await cbBars(cbProd(P), base, need, end);
  else if (p === 'okx') B = await okBars(`${P.b}-${P.q}`, base, need, end);
  else if (p === 'bybit') B = await byBars('spot', P.b + P.q, base, need, end);
  else if (p === 'kraken') B = await krBars(krPair(P), base);
  else throw new Error('no candles from ' + p);
  if (end) B = B.filter(b => b.t <= end);
  if (base !== iv) B = mkAgg(B, iv);
  if (!B.length) throw new MkSymErr(p + ': no candles for ' + sym);
  return B.slice(-limit).map(b => mkRow(b, iv));
}

// ---------------------------------------------------------------- ticker, book, trades
const mkTk = (l, c, q) => ({ lastPrice: String(l), priceChangePercent: String(isFinite(c) ? c : 0), quoteVolume: String(isFinite(q) ? q : 0) });
async function mkTicker(p, sym) {
  const P = mkPair(sym);
  if (p === 'coinbase') { const s = await mkFetch('coinbase', `https://api.exchange.coinbase.com/products/${cbProd(P)}/stats`), L = +s.last, O = +s.open; return mkTk(L, O ? (L / O - 1) * 100 : 0, +s.volume * L) }
  if (p === 'okx') { const d = okOk(await mkFetch('okx', `https://www.okx.com/api/v5/market/ticker?instId=${P.b}-${P.q}`)).data[0]; return mkTk(+d.last, (+d.last / +d.open24h - 1) * 100, +d.volCcy24h) }
  if (p === 'bybit') { const d = byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/tickers?category=spot&symbol=${P.b}${P.q}`)).result.list[0]; return mkTk(+d.lastPrice, +d.price24hPcnt * 100, +d.turnover24h) }
  if (p === 'kraken') { const d = krRes(krOk(await mkFetch('kraken', `https://api.kraken.com/0/public/Ticker?pair=${krPair(P)}`))); return mkTk(+d.c[0], (+d.c[0] / +d.o - 1) * 100, +d.v[1] * +d.p[1]) }
  throw new Error('no ticker from ' + p);
}
async function mkDepth(p, sym, limit) {
  const P = mkPair(sym);
  let b, a;
  if (p === 'coinbase') { const j = await mkFetch('coinbase', `https://api.exchange.coinbase.com/products/${cbProd(P)}/book?level=2`); b = j.bids; a = j.asks }
  else if (p === 'okx') { const d = okOk(await mkFetch('okx', `https://www.okx.com/api/v5/market/books?instId=${P.b}-${P.q}&sz=400`)).data[0]; b = d.bids; a = d.asks }
  else if (p === 'bybit') { const r = byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${P.b}${P.q}&limit=200`)).result; b = r.b; a = r.a }
  else if (p === 'kraken') { const r = krRes(krOk(await mkFetch('kraken', `https://api.kraken.com/0/public/Depth?pair=${krPair(P)}&count=500`))); b = r.bids; a = r.asks }
  if (!b || !b.length || !a || !a.length) throw new MkSymErr(p + ': empty order book');
  const n = Math.min(limit || 500, 1000), cv = L => L.slice(0, n).map(x => [String(x[0]), String(x[1])]);
  return { bids: cv(b), asks: cv(a) };
}
async function mkTrades(p, sym) {
  const P = mkPair(sym);
  let T;
  if (p === 'coinbase') T = (await mkFetch('coinbase', `https://api.exchange.coinbase.com/products/${cbProd(P)}/trades?limit=1000`)).map(q => ({ T: Date.parse(q.time), p: q.price, q: q.size, m: q.side === 'buy' }));
  else if (p === 'okx') T = okOk(await mkFetch('okx', `https://www.okx.com/api/v5/market/trades?instId=${P.b}-${P.q}&limit=500`)).data.map(q => ({ T: +q.ts, p: q.px, q: q.sz, m: q.side === 'sell' }));
  else if (p === 'bybit') T = byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/recent-trade?category=spot&symbol=${P.b}${P.q}&limit=60`)).result.list.map(q => ({ T: +q.time, p: q.price, q: q.size, m: q.side === 'Sell' }));
  else if (p === 'kraken') T = krRes(krOk(await mkFetch('kraken', `https://api.kraken.com/0/public/Trades?pair=${krPair(P)}&count=1000`))).map(r => ({ T: r[2] * 1e3, p: r[0], q: r[1], m: r[3] === 's' }));
  else throw new Error('no trades from ' + p);
  return T.sort((x, y) => x.T - y.T);
}

// Spot entry point used by sp() in engine.js when Binance does not answer. `only` keeps one series on one exchange.
async function mkSpot(path, only) {
  const { ep, q } = mkParse(path), sym = q.symbol, kind = mkKind(ep), P = mkPair(sym || '');
  let err = null;
  for (const p of (only ? [only] : SPOT_FB)) {
    if (!mkAllowed(p) || mkPaused(p)) continue;
    try {
      let r;
      if (ep === '/api/v3/klines') r = await mkKlines(p, sym, q.interval, +q.limit || 500, q.endTime ? +q.endTime : null);
      else if (ep === '/api/v3/ticker/24hr') r = await mkTicker(p, sym);
      else if (ep === '/api/v3/depth') r = await mkDepth(p, sym, +q.limit);
      else if (ep === '/api/v3/aggTrades') r = await mkTrades(p, sym);
      else throw new Error('unsupported ' + ep);
      mkMark(P.b, kind, p);
      return mkTag(r, p);
    } catch (e) { err = e }
  }
  throw err || new Error('no spot exchange available for ' + sym);
}

// ---------------------------------------------------------------- derivatives
const MAPP = {
  bybitOI: { '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1d' },
  bybitLS: { '5m': '5min', '15m': '15min', '30m': '30min', '1h': '1h', '4h': '4h', '1d': '1d' },
  okx: { '5m': '5m', '1h': '1H', '1d': '1D' }
};
const asc = (L, f) => L.map(f).sort((a, b) => (a.timestamp || a.fundingTime) - (b.timestamp || b.fundingTime));
function mk8h(rows) {
  const m = new Map(), now = Date.now();
  rows.forEach(x => { if (!isFinite(x.r)) return; const k = Math.floor(x.t / 288e5) * 288e5; m.set(k, (m.get(k) || 0) + x.r) });
  return [...m.entries()].filter(([k]) => k + 288e5 <= now + 6e4).sort((a, b) => a[0] - b[0]).map(([k, v]) => ({ fundingTime: k, fundingRate: String(v) }));
}
async function byTick(P) {
  const k = 'by' + P.b, c = MK.tick[k];
  if (c && Date.now() - c.t < 6e4) return c.v;
  const v = byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${P.b}USDT`)).result.list[0];
  MK.tick[k] = { t: Date.now(), v };
  return v;
}
async function kfTick(P) {
  const c = MK.tick.kf;
  let L = c && Date.now() - c.t < 6e4 ? c.v : null;
  if (!L) { L = (await mkFetch('krakenf', 'https://futures.kraken.com/derivatives/api/v3/tickers')).tickers || []; MK.tick.kf = { t: Date.now(), v: L } }
  const s = ('PF_' + kr(P.b) + 'USD').toLowerCase(), t = L.find(x => (x.symbol || '').toLowerCase() === s);
  if (!t) throw new MkSymErr('krakenf: no perpetual for ' + P.b);
  return t;
}
async function hlCtx(P) {
  const c = MK.tick.hl;
  let v = c && Date.now() - c.t < 6e4 ? c.v : null;
  if (!v) { v = await mkPost('hl', 'https://api.hyperliquid.xyz/info', { type: 'metaAndAssetCtxs' }); MK.tick.hl = { t: Date.now(), v } }
  const U = (v[0] && v[0].universe) || [], i = U.findIndex(u => u.name === P.b || u.name === 'k' + P.b);
  if (i < 0) throw new MkSymErr('hyperliquid: no perpetual for ' + P.b);
  return { name: U[i].name, ...v[1][i] };
}
const DERIV = {
  bybit: {
    funding: async P => asc(byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/funding/history?category=linear&symbol=${P.b}USDT&limit=200`)).result.list, r => ({ fundingRate: r.fundingRate, fundingTime: +r.fundingRateTimestamp })),
    oi: async (P, q) => {
      const it = MAPP.bybitOI[q.period]; if (!it) return null;
      const px = +(await byTick(P)).markPrice, L = byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/open-interest?category=linear&symbol=${P.b}USDT&intervalTime=${it}&limit=${Math.min(+q.limit || 30, 200)}`)).result.list;
      return asc(L, r => ({ sumOpenInterest: r.openInterest, sumOpenInterestValue: String(+r.openInterest * px), timestamp: +r.timestamp }));
    },
    ls: async (P, q) => {
      const it = MAPP.bybitLS[q.period]; if (!it) return null;
      return asc(byOk(await mkFetch('bybit', `https://api.bybit.com/v5/market/account-ratio?category=linear&symbol=${P.b}USDT&period=${it}&limit=${Math.min(+q.limit || 30, 500)}`)).result.list,
        r => ({ longShortRatio: String(+r.buyRatio / (+r.sellRatio || 1e-9)), longAccount: r.buyRatio, shortAccount: r.sellRatio, timestamp: +r.timestamp }));
    },
    premium: async P => { const t = await byTick(P); return { markPrice: t.markPrice, indexPrice: t.indexPrice, lastFundingRate: t.fundingRate } },
    perp: async (P, q) => (await byBars('linear', P.b + 'USDT', q.interval, +q.limit || 500, null)).slice(-(+q.limit || 500)).map(b => mkRow(b, q.interval))
  },
  okx: {
    funding: async P => asc(okOk(await mkFetch('okx', `https://www.okx.com/api/v5/public/funding-rate-history?instId=${P.b}-USDT-SWAP&limit=100`)).data, r => ({ fundingRate: r.fundingRate, fundingTime: +r.fundingTime })),
    oi: async (P, q) => {
      const per = MAPP.okx[q.period]; if (!per) return null;
      const d = okOk(await mkFetch('okx', `https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${P.b}&period=${per}`)).data.slice(0, +q.limit || 30);
      return asc(d, r => ({ sumOpenInterest: r[1], sumOpenInterestValue: r[1], timestamp: +r[0] }));
    },
    ls: async (P, q) => {
      const per = MAPP.okx[q.period]; if (!per) return null;
      return asc(okOk(await mkFetch('okx', `https://www.okx.com/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy=${P.b}&period=${per}`)).data.slice(0, +q.limit || 30), r => ({ longShortRatio: r[1], timestamp: +r[0] }));
    },
    taker: async (P, q) => {
      const per = MAPP.okx[q.period]; if (!per) return null;
      return asc(okOk(await mkFetch('okx', `https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=${P.b}&instType=CONTRACTS&period=${per}`)).data.slice(0, +q.limit || 30),
        r => ({ sellVol: r[1], buyVol: r[2], buySellRatio: String(+r[2] / (+r[1] || 1e-9)), timestamp: +r[0] }));
    },
    premium: async P => {
      const [m, i] = await Promise.all([mkFetch('okx', `https://www.okx.com/api/v5/public/mark-price?instType=SWAP&instId=${P.b}-USDT-SWAP`), mkFetch('okx', `https://www.okx.com/api/v5/market/index-tickers?instId=${P.b}-USDT`)]);
      return { markPrice: okOk(m).data[0].markPx, indexPrice: okOk(i).data[0].idxPx };
    },
    perp: async (P, q) => (await okBars(`${P.b}-USDT-SWAP`, q.interval, +q.limit || 500, null, true)).slice(-(+q.limit || 500)).map(b => mkRow(b, q.interval))
  },
  krakenf: {
    funding: async P => {
      const j = await mkFetch('krakenf', `https://futures.kraken.com/derivatives/api/v3/historical-funding-rates?symbol=PF_${kr(P.b)}USD`);
      const R = (j.rates || []).map(r => ({ t: Date.parse(r.timestamp), r: +r.relativeFundingRate }));
      if (R.length < 12) throw new MkSymErr('krakenf: no funding history for ' + P.b);
      return mk8h(R.slice(-1200)).slice(-100);
    },
    premium: async P => { const t = await kfTick(P); return { markPrice: String(t.markPrice), indexPrice: String(t.indexPrice) } }
  },
  hl: {
    funding: async P => {
      const c = await hlCtx(P), R = await mkPost('hl', 'https://api.hyperliquid.xyz/info', { type: 'fundingHistory', coin: c.name, startTime: Date.now() - 20 * 864e5 });
      return mk8h((R || []).map(r => ({ t: +r.time, r: +r.fundingRate })));
    },
    premium: async P => { const c = await hlCtx(P); return { markPrice: String(c.markPx), indexPrice: String(c.oraclePx) } },
    perp: async (P, q) => {
      const c = await hlCtx(P), ms = MK_IV[q.interval]; if (!ms) return null;
      const n = +q.limit || 500, R = await mkPost('hl', 'https://api.hyperliquid.xyz/info', { type: 'candleSnapshot', req: { coin: c.name, interval: q.interval, startTime: Date.now() - n * ms, endTime: Date.now() } });
      return mkSort((R || []).map(r => ({ t: +r.t, o: +r.o, h: +r.h, l: +r.l, c: +r.c, v: +r.v, qv: +r.v * +r.c }))).slice(-n).map(b => mkRow(b, q.interval));
    }
  }
};
// Derivatives entry point used by fu() in engine.js when Binance Futures does not answer. Returns null if nobody has it.
async function mkDeriv(path) {
  const { ep, q } = mkParse(path), kind = mkKind(ep), P = mkPair(q.symbol || ''), u = MK.used[P.b] || {};
  const order = u._d ? [u._d, ...DER_FB.filter(x => x !== u._d)] : DER_FB;
  for (const p of order) {
    const fn = DERIV[p] && DERIV[p][kind];
    if (!fn || !mkAllowed(p) || mkPaused(p)) continue;
    try {
      const r = await fn(P, q);
      if (r == null || (Array.isArray(r) && !r.length)) continue;
      mkMark(P.b, kind, p); MK.used[P.b]._d = p;
      return mkTag(r, p);
    } catch (e) { /* try the next exchange */ }
  }
  return null;
}
// Short text for the dashboard: which exchanges answered for one coin.
function mkSummary(base) {
  const u = MK.used[base]; if (!u) return '';
  const sp = u.spot || 'binance', dk = ['funding', 'oi', 'ls', 'premium'].map(k => u[k]).filter(Boolean), dv = [...new Set(dk)];
  return `prices from ${MK_NAME[sp] || sp}` + (dv.length ? ` · derivatives from ${dv.map(x => MK_NAME[x] || x).join(' + ')}` : ' · no derivatives data');
}
const CID_MARKETS_VER='6.2';

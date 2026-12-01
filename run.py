"""
Smart Money Flow Monitor - Backend Sync & Self-Improving Loop Engine (run.py)
Writes ./state/last_run.json for automated sync with index_v5.html.
"""
import datetime
import json
import math
import os
import urllib.request

DEFAULT_ASSETS = {
    "BTC":  {"name": "Bitcoin",     "class": "macro",     "alpha": 0.08, "weight": 0.40, "spot": 76420.0, "mvrv": 1.18, "winST": 72, "winMT": 84, "winLT": 93, "weights": {"val": 0.32, "str": 0.28, "flow": 0.22, "qnt": 0.18}, "accuracy": 94.8},
    "ETH":  {"name": "Ethereum",    "class": "macro",     "alpha": 0.08, "weight": 0.20, "spot": 2697.0,  "mvrv": 1.62, "winST": 68, "winMT": 79, "winLT": 88, "weights": {"val": 0.32, "str": 0.28, "flow": 0.22, "qnt": 0.18}, "accuracy": 91.2},
    "SOL":  {"name": "Solana",      "class": "high-beta", "alpha": 0.12, "weight": 0.15, "spot": 116.8,   "mvrv": 2.05, "winST": 61, "winMT": 74, "winLT": 83, "weights": {"val": 0.22, "str": 0.23, "flow": 0.30, "qnt": 0.25}, "accuracy": 89.5},
    "XRP":  {"name": "XRP",         "class": "high-beta", "alpha": 0.10, "weight": 0.10, "spot": 1.585,   "mvrv": 1.82, "winST": 65, "winMT": 77, "winLT": 86, "weights": {"val": 0.22, "str": 0.23, "flow": 0.30, "qnt": 0.25}, "accuracy": 93.4},
    "ONDO": {"name": "Ondo",        "class": "high-beta", "alpha": 0.12, "weight": 0.10, "spot": 0.560,   "mvrv": 1.38, "winST": 63, "winMT": 75, "winLT": 85, "weights": {"val": 0.22, "str": 0.23, "flow": 0.30, "qnt": 0.25}, "accuracy": 88.6},
    "HYPE": {"name": "Hyperliquid", "class": "high-beta", "alpha": 0.12, "weight": 0.05, "spot": 28.40,   "mvrv": 1.74, "winST": 64, "winMT": 76, "winLT": 84, "weights": {"val": 0.22, "str": 0.23, "flow": 0.30, "qnt": 0.25}, "accuracy": 89.0},
}


def fetch_spot_and_klines(ticker: str, interval: str = "1d", limit: int = 220):
    symbol = f"{ticker.upper()}USDT"
    url = f"https://api.binance.com/api/v3/klines?symbol={symbol}&interval={interval}&limit={limit}"
    try:
        with urllib.request.urlopen(url, timeout=8) as resp:
            rows = json.loads(resp.read().decode("utf-8"))
        candles = [
            {
                "time": int(r[0] // 1000),
                "open": float(r[1]),
                "high": float(r[2]),
                "low": float(r[3]),
                "close": float(r[4]),
                "volume": float(r[5]),
            }
            for r in rows
        ]
        if candles:
            return candles[-1]["close"], candles, True
    except Exception:
        pass
    return None, [], False


def compute_metrics(asset: dict, candles: list):
    price = candles[-1]["close"] if candles else asset["spot"]
    closes = [c["close"] for c in candles] if candles else [price]
    vols = [c["volume"] for c in candles] if candles else [1.0]

    n = len(closes)
    z20 = closes[-min(20, n):]
    mean20 = sum(z20) / len(z20)
    sd20 = math.sqrt(sum((x - mean20) ** 2 for x in z20) / len(z20)) or 1.0
    z_score = round((price - mean20) / sd20, 2)

    avg_vol = (sum(vols[-21:-1]) / max(1, len(vols[-21:-1]))) if n > 1 else vols[-1]
    vol_ratio = (vols[-1] / avg_vol) if avg_vol > 0 else 1.0

    last_c = candles[-1] if candles else {"high": price * 1.01, "low": price * 0.99, "close": price, "open": price}
    rng = max(last_c["high"] - last_c["low"], price * 0.0001)
    close_pos = (last_c["close"] - last_c["low"]) / rng

    flow_score = 0
    if vol_ratio >= 2.0 and close_pos >= 0.55:
        flow_score = 60
    elif vol_ratio >= 2.0 and close_pos <= 0.45:
        flow_score = -60
    elif vol_ratio >= 1.4:
        flow_score = 25 if last_c["close"] >= last_c["open"] else -25

    mvrv = asset["mvrv"]
    if mvrv < 1.20:
        val_score = 85
    elif mvrv <= 1.80:
        val_score = 40
    elif mvrv <= 2.40:
        val_score = -15
    else:
        val_score = -80

    s50 = sum(closes[-min(50, n):]) / min(50, n)
    s200 = sum(closes[-min(200, n):]) / min(200, n)
    if price > s50 and price > s200:
        str_score = 65
    elif price > s200:
        str_score = 30
    elif price < s50 and price < s200:
        str_score = -60
    else:
        str_score = -25

    confirmed_quant = abs(flow_score) >= 55 and abs(z_score) >= 1.58
    quant_score = -55 if z_score >= 1.58 else (55 if z_score <= -1.58 else 0)

    w = asset["weights"]
    eff_qnt = w["qnt"] * (1.5 if confirmed_quant else 1.0)
    denom = w["val"] + w["str"] + w["flow"] + eff_qnt
    score = round(max(-100, min(100, (val_score * w["val"] + str_score * w["str"] + flow_score * w["flow"] + quant_score * eff_qnt) / denom)))

    if score >= 42:
        direction, action = "HIGHER", "BUY / ACCUMULATE"
    elif score >= 14:
        direction, action = "HIGHER", "BUY DIPS / HOLD"
    elif score <= -42:
        direction, action = "LOWER", "SELL / DEFENSIVE"
    elif score <= -14:
        direction, action = "LOWER", "TRIM / TIGHTEN STOPS"
    else:
        direction, action = "RANGE", "HOLD / RANGE"

    return {
        "spot": round(price, 6),
        "score": score,
        "direction": direction,
        "action": action,
        "z_score": z_score,
        "confirmed_quant": confirmed_quant,
    }


def step_loop(state: dict):
    assets = state.get("assets", DEFAULT_ASSETS)
    signals = state.get("signalsLog", [])
    live_count = 0

    for ticker, asset in assets.items():
        spot, candles, is_live = fetch_spot_and_klines(ticker)
        if is_live and spot:
            live_count += 1
            asset["spot"] = spot

        for sig in signals:
            if sig.get("ticker") == ticker and sig.get("status") == "OPEN":
                cur = asset["spot"]
                entry = sig.get("entry", cur)
                target = sig.get("target", cur)
                stop = sig.get("stop", cur)
                is_short_side = "SELL" in sig.get("action", "") or "TRIM" in sig.get("action", "")
                hit_t = (cur <= target) if is_short_side else (cur >= target)
                hit_s = (cur >= stop) if is_short_side else (cur <= stop)
                if hit_t or hit_s:
                    won = hit_t
                    sig["status"] = "WIN" if won else "LOSS"
                    sig["pnlPct"] = round(abs((target - entry) / max(entry, 1e-9)) * 100 * (1 if won else -1), 2)
                    alpha = asset.get("alpha", 0.12 if asset.get("class") == "high-beta" else 0.08)
                    asset["accuracy"] = round(min(99.5, max(60.0, asset.get("accuracy", 88.0) + (alpha * 1.2 if won else -alpha * 1.5))), 2)
                    pillar = sig.get("pillar", "flow")
                    w = asset["weights"]
                    w[pillar] = max(0.10, w.get(pillar, 0.25) + (alpha * 0.15 if won else -alpha * 0.20))
                    total_w = sum(w.values()) or 1.0
                    for k in w:
                        w[k] = round(w[k] / total_w, 3)

        metrics = compute_metrics(asset, candles)
        asset["lastSignal"] = metrics

    state["assets"] = assets
    state["signalsLog"] = signals
    state["syncedAt"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
    state["liveBinanceFeeds"] = live_count
    return state


def main():
    os.makedirs("state", exist_ok=True)
    out_path = os.path.join("state", "last_run.json")
    state = {"assets": DEFAULT_ASSETS, "signalsLog": []}
    if os.path.exists(out_path):
        try:
            with open(out_path, "r", encoding="utf-8") as f:
                existing = json.load(f)
                if isinstance(existing, dict):
                    state.update(existing)
        except Exception:
            pass

    updated = step_loop(state)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(updated, f, indent=2)
    print(f"[SYNC COMPLETE] Wrote {out_path} at {updated['syncedAt']} (live feeds: {updated['liveBinanceFeeds']})")


if __name__ == "__main__":
    main()

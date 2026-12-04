#!/usr/bin/env python3
"""
Crypto Intelligence Dashboard - server loop (run.py, v6.3)

Runs the *same* JavaScript (markets.js + engine.js + ui.js, loaded by index.html) in headless Chromium, so the server and the
browser can never drift apart (one source of truth for scores, G indicator, walk-forward
backtests, self-learning weights, advisor, paper portfolio and alerts).

One run:
  1. serves the repo on http://127.0.0.1:<port> and opens index.html?server=1 headless; the local server also
     relays requests to the fallback exchanges (/proxy, allow-listed hosts only), so the browser's CORS rules
     never block them
  2. the page loads config.json, data/state.json, your encrypted settings (data/sync.json, opened with the
     CID_SYNC_KEY secret) and device histories from data/inbox/, runs one full cycle, exposes window.__CID
  3. validates the result (finite scores, ranges, size) - a bad run never overwrites good state
  4. writes data/state.json, data/latest.json, data/hist/* (hourly snapshots),
     data/health.json (daily model-health log: walk-forward scores, calibration, learned weights,
     portfolio vs buy-and-hold)
  5. phone alerts via ntfy and/or Telegram: live signals, model-health warnings, a daily briefing
  6. writes a summary table to the GitHub Actions run page

Usage
  python run.py                 normal run
  python run.py --dry-run       analyse and write files, but send no notifications
  python run.py --test-alert    send one test notification and exit
  python run.py --notify-failure <url>   send "server loop failed" (used by the workflow)
  python run.py --feed-only     only refresh the X feed (data/xfeed.json), no market analysis

Environment (all optional; set as GitHub repository secrets / variables)
  NTFY_TOPIC, NTFY_SERVER (default https://ntfy.sh), NTFY_TOKEN (for protected topics)
  TELEGRAM_TOKEN, TELEGRAM_CHAT_ID
  DIGEST_HOUR      local hour for the daily briefing (default 8, "off" disables)
  DIGEST_TZ        default Europe/Berlin
  DASHBOARD_URL    link opened when you tap a notification (default: GitHub Pages URL of the repo)
  CID_TIMEOUT (420 s), CID_KEEP_DAYS (60), CID_PORT (8765), BROWSER_CHANNEL (e.g. chrome)
  X_BEARER_TOKEN   X API bearer token (pay-per-use) for the X feed tab; accounts come from config.json "xfeed"
  X_MAX_POSTS      cap on posts read per run (default 400) to bound the X bill
  CID_SYNC_KEY     your device-sync passphrase, so the server uses your synced coins, positions and alert choices
  CID_SOURCE       where this runs: github | vps | local (set automatically on GitHub; 'vps' on your own server)
  CID_TAKEOVER     set by loop.yml when your own server stopped reporting and GitHub took over
"""
from __future__ import annotations

import datetime as dt
import functools
import hashlib
import json
import math
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
HIST = DATA / "hist"
PORT = int(os.environ.get("CID_PORT", "8765"))
TIMEOUT_S = int(os.environ.get("CID_TIMEOUT", "420"))
KEEP_DAYS = int(os.environ.get("CID_KEEP_DAYS", "60"))
STATE_WARN_BYTES = 4_000_000
MAX_PUSH_PER_RUN = 12
SOURCE = os.environ.get("CID_SOURCE") or ("github" if os.environ.get("GITHUB_ACTIONS") == "true" else "local")
SOURCE_NAME = {"github": "GitHub (US)", "vps": "your own server", "local": "a local computer"}

PRIORITY = {"pos": "high", "g": "high", "health": "high", "adv": "default", "zone": "default",
            "sfp": "default", "pat": "default", "hc": "high", "digest": "default", "fail": "high", "test": "default"}
TAGS = {"pos": "moneybag", "g": "chart_with_upwards_trend", "health": "warning", "adv": "bulb",
        "zone": "dart", "sfp": "mag", "pat": "triangular_ruler", "hc": "hourglass", "digest": "newspaper",
        "fail": "rotating_light", "test": "white_check_mark"}


# ----------------------------------------------------------------------------- helpers
def log(msg: str) -> None:
    print(f"[{dt.datetime.now(dt.timezone.utc):%H:%M:%S}Z] {msg}", flush=True)


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except Exception as exc:
        log(f"WARNING: could not parse {path.name} ({exc}); backing it up and starting fresh")
        path.replace(path.with_suffix(path.suffix + ".bad"))
        return default


def write_json(path: Path, obj, pretty: bool = False) -> int:
    """Atomic write so a crashed run never leaves half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(obj, ensure_ascii=False, indent=1 if pretty else None,
                      separators=None if pretty else (",", ":"))
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)
    return len(text.encode("utf-8"))


def fin(v) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def dashboard_url() -> str:
    if os.environ.get("DASHBOARD_URL"):
        return os.environ["DASHBOARD_URL"]
    repo = os.environ.get("GITHUB_REPOSITORY", "")
    if "/" in repo:
        owner, name = repo.split("/", 1)
        return f"https://{owner.lower()}.github.io/{name}/"
    return ""


def local_now() -> dt.datetime:
    tz = os.environ.get("DIGEST_TZ", "Europe/Berlin")
    if ZoneInfo:
        try:
            return dt.datetime.now(ZoneInfo(tz))
        except Exception:
            pass
    return dt.datetime.now(dt.timezone.utc)


PROXY_HOSTS = {"api.exchange.coinbase.com", "api.kraken.com", "futures.kraken.com", "www.okx.com", "api.bybit.com",
               "api.hyperliquid.xyz", "data-api.binance.vision", "api.binance.com", "fapi.binance.com"}
PROXY_STATS: dict[str, list[int]] = {}


def proxy_target(path: str) -> str | None:
    """Return the upstream URL for /proxy?u=<url> if its host is allow-listed, else None."""
    if not path.startswith("/proxy?"):
        return None
    u = urllib.parse.parse_qs(urllib.parse.urlsplit(path).query).get("u", [""])[0]
    p = urllib.parse.urlsplit(u)
    return u if p.scheme == "https" and p.hostname in PROXY_HOSTS else None


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _proxy(self, method: str) -> bool:
        if not self.path.startswith("/proxy?"):
            return False
        url = proxy_target(self.path)
        if not url:
            self.send_error(403, "host not allowed")
            return True
        body = None
        if method == "POST":
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        req = urllib.request.Request(url, data=body, method=method, headers={
            "User-Agent": "cid-server-loop/5 (+github.com)", "Accept": "application/json",
            **({"Content-Type": self.headers.get("Content-Type", "application/json")} if body is not None else {})})
        host = urllib.parse.urlsplit(url).hostname or "?"
        st = PROXY_STATS.setdefault(host, [0, 0])
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                status, data = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, data = e.code, e.read() or b"{}"
        except Exception:
            status, data = 502, b'{"error":"upstream unreachable"}'
        st[0 if 200 <= status < 300 else 1] += 1
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
        return True

    def do_GET(self):
        if not self._proxy("GET"):
            super().do_GET()

    def do_POST(self):
        if not self._proxy("POST"):
            self.send_error(405)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


def start_server() -> ThreadingHTTPServer:
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    httpd = ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


# ----------------------------------------------------------------------------- notifications
def _post(url: str, data: bytes, headers: dict) -> bool:
    try:
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=15) as r:
            return 200 <= r.status < 300
    except Exception as exc:
        log(f"notification failed: {exc}")
        return False


def push(msg: str, cat: str = "zone", title: str = "Crypto Intelligence") -> bool:
    """Send one message to every configured channel. Returns True if any channel accepted it."""
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    tg_tok = os.environ.get("TELEGRAM_TOKEN", "").strip()
    tg_chat = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    ok = False
    if topic:
        server = os.environ.get("NTFY_SERVER", "https://ntfy.sh").rstrip("/")
        hdr = {"Title": title.encode("ascii", "ignore").decode(), "Priority": PRIORITY.get(cat, "default"),
               "Tags": TAGS.get(cat, "bell")}
        if dashboard_url():
            hdr["Click"] = dashboard_url()
        if os.environ.get("NTFY_TOKEN"):
            hdr["Authorization"] = "Bearer " + os.environ["NTFY_TOKEN"]
        ok = _post(f"{server}/{urllib.parse.quote(topic)}", msg.encode("utf-8"), hdr) or ok
    if tg_tok and tg_chat:
        body = urllib.parse.urlencode({"chat_id": tg_chat, "text": f"{title}\n{msg}",
                                       "disable_web_page_preview": "true"}).encode()
        ok = _post(f"https://api.telegram.org/bot{tg_tok}/sendMessage", body,
                   {"Content-Type": "application/x-www-form-urlencoded"}) or ok
    return ok


def channels_configured() -> bool:
    return bool(os.environ.get("NTFY_TOPIC") or (os.environ.get("TELEGRAM_TOKEN") and os.environ.get("TELEGRAM_CHAT_ID")))


def send_notes(notes: list[dict], dry: bool) -> int:
    """De-duplicated (24 h) delivery of the page's alerts plus server-side ones."""
    if dry or not notes or not channels_configured():
        return 0
    sent_path = DATA / "notify.json"
    sent = read_json(sent_path, {})
    now = time.time()
    sent = {k: v for k, v in sent.items() if k.startswith("digest:") or now - v < 86_400}
    sent = {k: v for k, v in sent.items() if not k.startswith("digest:") or now - v < 7 * 86_400}
    order = {"pos": 0, "hc": 1, "g": 2, "health": 3, "adv": 4, "zone": 5, "sfp": 6, "pat": 7}
    count = 0
    for n in sorted(notes, key=lambda q: order.get(q.get("cat"), 9)):
        if count >= MAX_PUSH_PER_RUN:
            break
        msg = str(n.get("m", "")).strip()
        if not msg:
            continue
        key = hashlib.sha1(msg.encode()).hexdigest()[:16]
        if key in sent:
            continue
        cat = n.get("cat", "zone")
        if push(msg, cat, "Crypto Intelligence - " + {"g": "G signal", "pos": "Position", "adv": "Advice",
                                                       "zone": "Zone", "pat": "Pattern", "sfp": "SFP",
                                                       "health": "Model health"}.get(cat, "Alert")):
            sent[key] = now
            count += 1
    write_json(sent_path, sent, pretty=True)
    return count



# ----------------------------------------------------------------------------- X feed (last 48 hours per account)
X_API = "https://api.x.com/2"
X_POST_USD, X_USER_USD = 0.005, 0.010
HANDLE_OK = re.compile(r"^[A-Za-z0-9_]{1,15}$")


def _x_get(url: str, token: str) -> tuple[int, dict]:
    req = urllib.request.Request(url, headers={"Authorization": "Bearer " + token, "User-Agent": "cid-server-loop/6"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            body = json.loads(e.read().decode("utf-8") or "{}")
        except Exception:
            body = {}
        return e.code, body
    except Exception as exc:
        return 0, {"error": str(exc)}


def fetch_xfeed(handles: list[str], hours: int = 48) -> dict:
    """Update data/xfeed.json. Only posts newer than the last run are read (since_id), so the X bill stays small."""
    path = DATA / "xfeed.json"
    old = read_json(path, {})
    users_old = old.get("users") or {}
    now = dt.datetime.now(dt.timezone.utc)
    month = now.strftime("%Y-%m")
    cost = old.get("cost") or {}
    if cost.get("month") != month:
        cost = {"month": month, "reads": 0, "users": 0, "month_usd": 0.0}
    token = os.environ.get("X_BEARER_TOKEN", "").strip()
    handles = [h for h in dict.fromkeys(h.strip().lstrip("@") for h in handles) if HANDLE_OK.match(h)][:40]
    out = {"updated": now.isoformat(), "window_h": hours, "users": {}, "cost": cost}
    if not handles:
        out["note"] = "no accounts configured"
        write_json(path, out, pretty=True)
        return out
    if not token:
        out["error"] = "X_BEARER_TOKEN secret is not set"
        out["users"] = {h: {**users_old.get(h, {}), "error": "waiting for the X_BEARER_TOKEN secret"} for h in handles}
        write_json(path, out, pretty=True)
        return out
    cut = now - dt.timedelta(hours=hours)
    cap = int(os.environ.get("X_MAX_POSTS", "400"))
    reads = 0
    # 1) resolve user ids once (cached in the file)
    need = [h for h in handles if not (users_old.get(h) or {}).get("id")]
    ids = {h: (users_old.get(h) or {}).get("id") for h in handles}
    names = {h: (users_old.get(h) or {}).get("name") for h in handles}
    errors: dict[str, str] = {}
    for i in range(0, len(need), 100):
        batch = need[i:i + 100]
        st, j = _x_get(f"{X_API}/users/by?usernames={','.join(batch)}&user.fields=name,username", token)
        if st != 200:
            for h in batch:
                errors[h] = f"X API error {st}: {(j.get('title') or j.get('detail') or j.get('error') or '')}"[:160]
            continue
        cost["users"] = cost.get("users", 0) + len(j.get("data") or [])
        found = {u["username"].lower(): u for u in j.get("data") or []}
        for h in batch:
            u = found.get(h.lower())
            if u:
                ids[h], names[h] = u["id"], u.get("name") or h
            else:
                errors[h] = "account not found"
    # 2) new posts since the last run, inside the 48-hour window
    for h in handles:
        prev = users_old.get(h) or {}
        posts = [p for p in prev.get("posts") or [] if _ts(p.get("t")) >= cut]
        rec = {"id": ids.get(h), "name": names.get(h) or prev.get("name") or h, "posts": posts}
        if not ids.get(h):
            rec["error"] = errors.get(h, "account not found")
            out["users"][h] = rec
            continue
        if reads >= cap:
            rec["note"] = "post cap reached this run"
            out["users"][h] = rec
            continue
        since = max((p["id"] for p in posts), key=int, default=None)
        params = {"max_results": "100", "tweet.fields": "created_at,public_metrics", "exclude": "retweets,replies"}
        if since:
            params["since_id"] = since
        else:
            params["start_time"] = cut.strftime("%Y-%m-%dT%H:%M:%SZ")
        nxt, got = None, []
        for _ in range(3):
            q = dict(params, **({"pagination_token": nxt} if nxt else {}))
            st, j = _x_get(f"{X_API}/users/{ids[h]}/tweets?" + urllib.parse.urlencode(q), token)
            if st != 200:
                rec["error"] = f"X API error {st}: {(j.get('title') or j.get('detail') or j.get('error') or '')}"[:160]
                break
            data = j.get("data") or []
            reads += len(data)
            for p in data:
                m = p.get("public_metrics") or {}
                got.append({"id": p["id"], "t": p.get("created_at"), "text": p.get("text", ""), "likes": m.get("like_count", 0),
                            "rts": m.get("retweet_count", 0), "replies": m.get("reply_count", 0), "quotes": m.get("quote_count", 0)})
            nxt = (j.get("meta") or {}).get("next_token")
            if not nxt or reads >= cap:
                break
        seen = {p["id"] for p in posts}
        posts = [p for p in got if p["id"] not in seen and _ts(p.get("t")) >= cut] + posts
        rec["posts"] = sorted(posts, key=lambda p: int(p["id"]), reverse=True)[:200]
        out["users"][h] = rec
    cost["reads"] = cost.get("reads", 0) + reads
    cost["month_usd"] = round(cost["reads"] * X_POST_USD + cost.get("users", 0) * X_USER_USD, 2)
    out["cost"] = cost
    out["reads_this_run"] = reads
    write_json(path, out, pretty=True)
    log(f"X feed: {len(handles)} accounts, {reads} new posts read (~${reads * X_POST_USD:.2f}), ~${cost['month_usd']:.2f} this month")
    return out


def _ts(s) -> dt.datetime:
    try:
        return dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except Exception:
        return dt.datetime(1970, 1, 1, tzinfo=dt.timezone.utc)


def xfeed_handles() -> list[str]:
    cfg = read_json(ROOT / "config.json", {})
    return [str(h) for h in (cfg.get("xfeed") or []) if isinstance(h, str)]

# ----------------------------------------------------------------------------- device inbox
INBOX_MAX_BYTES = 3_000_000


def read_inbox() -> tuple[list[dict], list[Path]]:
    """Device histories handed in through data/inbox/ (merged by the page, then removed)."""
    items, files, total = [], [], 0
    for f in sorted((DATA / "inbox").glob("*.json")):
        try:
            size = f.stat().st_size
            if total + size > INBOX_MAX_BYTES:
                break
            obj = json.loads(f.read_text(encoding="utf-8"))
            if isinstance(obj, dict) and isinstance(obj.get("st"), dict):
                items.append({"st": obj["st"], "dev": obj.get("dev")})
                total += size
            files.append(f)
        except Exception as exc:
            log(f"inbox file {f.name} skipped: {exc}")
            files.append(f)
    return items, files


# ----------------------------------------------------------------------------- headless run
def run_page(inbox: list[dict] | None = None) -> tuple[dict, list[str]]:
    from playwright.sync_api import sync_playwright

    url = f"http://127.0.0.1:{PORT}/index.html?server=1"
    logs: list[str] = []
    with sync_playwright() as pw:
        kwargs = {"headless": True}
        if os.environ.get("BROWSER_CHANNEL"):
            kwargs["channel"] = os.environ["BROWSER_CHANNEL"]
        browser = pw.chromium.launch(**kwargs)
        try:
            context = browser.new_context(service_workers="block", locale="en-US", timezone_id="UTC")
            env = {"src": SOURCE, "proxy": "/proxy?u=", "key": os.environ.get("CID_SYNC_KEY") or None}
            context.add_init_script(script="window.__CID_ENV=" + json.dumps(env) + ";window.__CID_INBOX="
                                    + json.dumps(inbox or []) + ";")
            page = context.new_page()
            page.on("console", lambda m: logs.append(f"[{m.type}] {m.text}") if m.type in ("error", "warning") else None)
            page.on("pageerror", lambda e: logs.append(f"[pageerror] {e}"))
            page.goto(url, wait_until="domcontentloaded", timeout=60_000)
            page.wait_for_function("() => window.__CID && window.__CID.done === true",
                                   timeout=TIMEOUT_S * 1000, polling=1000)
            raw = page.evaluate("() => JSON.stringify(window.__CID.data)")
        finally:
            browser.close()
    return json.loads(raw), logs


# ----------------------------------------------------------------------------- validation
def validate(res: dict) -> list[str]:
    """Return a list of problems; an empty list means the run may be saved."""
    if not isinstance(res, dict):
        return ["export is not an object"]
    if res.get("error"):
        return ["page export failed: " + str(res["error"])]
    problems = []
    assets = (res.get("latest") or {}).get("assets") or {}
    if not assets:
        problems.append("no asset could be analysed (Binance unreachable?)")
    for s, a in assets.items():
        sc = a.get("score") or {}
        for h in ("ST", "MT", "LT"):
            v = sc.get(h)
            if not fin(v) or abs(v) > 1.0001:
                problems.append(f"{s} {h} score invalid: {v}")
        if not fin(a.get("p")) or a["p"] <= 0:
            problems.append(f"{s} price invalid: {a.get('p')}")
        if a.get("pUp") is not None and (not fin(a["pUp"]) or not 0 <= a["pUp"] <= 100):
            problems.append(f"{s} up-probability invalid: {a.get('pUp')}")
    if not isinstance(res.get("cid1"), dict):
        problems.append("learning state missing")
    return problems


# ----------------------------------------------------------------------------- outputs
def append_history(snap: dict) -> int:
    if not snap or not snap.get("a"):
        return 0
    day = dt.datetime.fromtimestamp(snap["t"] / 1000, dt.timezone.utc).strftime("%Y-%m-%d")
    path = HIST / f"{day}.json"
    hour = snap["t"] // 3_600_000
    rows = [r for r in read_json(path, []) if r.get("t", 0) // 3_600_000 != hour] + [snap]
    write_json(path, rows)
    days = sorted(p.stem for p in HIST.glob("????-??-??.json"))
    for old in days[:-KEEP_DAYS]:
        (HIST / f"{old}.json").unlink(missing_ok=True)
    write_json(HIST / "index.json", {"days": days[-KEEP_DAYS:], "updated": dt.datetime.now(dt.timezone.utc).isoformat()}, pretty=True)
    return len(rows)


def _avg(vals):
    vals = [v for v in vals if fin(v)]
    return round(sum(vals) / len(vals)) if vals else None


def update_health(h: dict) -> tuple[dict, list[dict]]:
    """Daily model-health log + degradation warnings (continuous scoring of the model itself)."""
    path = DATA / "health.json"
    log_ = read_json(path, {"days": []})
    wf = h.get("wf") or {}
    fl = h.get("fl") or {}
    today = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d")
    row = {
        "d": today,
        "wfST": _avg([v.get("ST") for v in wf.values()]),
        "wfMT": _avg([v.get("MT") for v in wf.values()]),
        "sigST": sum(1 for v in wf.values() if v.get("sST")),
        "sigMT": sum(1 for v in wf.values() if v.get("sMT")),
        "brier": h.get("brier"), "nCal": h.get("nCal"),
        "flST": bool((fl.get("ST") or {}).get("adopt")), "flMT": bool((fl.get("MT") or {}).get("adopt")),
        "pfA": h.get("pfA"), "pfH": h.get("pfH"),
        "assets": {s: {"ST": v.get("ST"), "MT": v.get("MT")} for s, v in wf.items()},
        "mx": h.get("mx") or {},
    }
    days = [d for d in log_.get("days", []) if d.get("d") != today] + [row]
    log_ = {"days": days[-400:], "updated": dt.datetime.now(dt.timezone.utc).isoformat()}
    write_json(path, log_)

    warn = []
    old = [d for d in days[:-1] if d.get("d") and (dt.date.fromisoformat(today) - dt.date.fromisoformat(d["d"])).days >= 28]
    ref = old[-1] if old else None
    for k, name in (("wfMT", "medium-term"), ("wfST", "short-term")):
        if ref and fin(ref.get(k)) and fin(row[k]) and ref[k] - row[k] >= 10:
            warn.append({"cat": "health", "m": f"Model health: walk-forward quality of the {name} G indicator fell from {ref[k]} to {row[k]} over the last month. Trust its signals less until it recovers."})
    for k, name in (("ST", "short-term"), ("MT", "medium-term"), ("LT", "long-term")):
        a_ = ((ref or {}).get("mx") or {}).get(k) or {}
        b_ = (row.get("mx") or {}).get(k) or {}
        if fin(a_.get("score")) and fin(b_.get("score")) and a_["score"] - b_["score"] >= 12:
            warn.append({"cat": "health", "m": f"Model health: the {name} action matrix quality fell from {a_['score']} to {b_['score']} over the last month. Treat its recommendations with more caution until it recovers."})
    if fin(row["brier"]) and (row["nCal"] or 0) >= 30 and row["brier"] > 0.27:
        warn.append({"cat": "health", "m": f"Model health: calibration is weak (Brier {row['brier']:.3f} over {row['nCal']} checked statements; 0.25 is a coin flip). Stated certainties are being pulled toward the real hit rate."})
    if fin(row["pfA"]) and fin(row["pfH"]) and (h.get("pfDays") or 0) >= 60 and row["pfH"] - row["pfA"] > 0.15:
        warn.append({"cat": "health", "m": f"Model health: the advice portfolio trails buy-and-hold by {(row['pfH'] - row['pfA']) * 100:.0f} percentage points over {h.get('pfDays'):.0f} days."})
    return row, warn


def digest_text(latest: dict, hrow: dict) -> str:
    rec = {"BREAKOUT": "Accumulate (breakout)", "BUY": "Accumulate", "HOLD": "Hold", "TRIM": "Trim", "SELL": "Sell"}
    lines = []
    for s, a in (latest.get("assets") or {}).items():
        adv = a.get("advice") or {}
        mx = a.get("mx") or {}
        p = a.get("p") or 0
        hz = " · ".join(f"{k} {rec.get((mx.get(k) or {}).get('a'), '-')}" for k in ("ST", "MT", "LT"))
        pts = "; ".join(f"{ {'4h': '4h', '1d': 'daily', '1w': 'weekly'}.get(q.get('tf'), q.get('tf'))} {q.get('n')} {q.get('st')}"
                        for q in (a.get("pt") or []) if q.get("tf") in ("1d", "1w"))
        lines.append(f"{s} {p:,.{2 if p >= 1000 else 4}f} | {hz} | risk {adv.get('risk', '-')}" + (f" | {pts}" if pts else ""))
        hc = a.get("hc") or {}
        if hc.get("lab"):
            win = hc.get("buy") if hc.get("ph") in ("buyA", "buy", "bear") else hc.get("sell")
            lines.append(f"   halving cycle: {hc['lab']} (day {hc.get('day')}), {hc.get('act', '')}"
                         + (f", window {win[0]} to {win[1]}" if win else "") + (f", next halving ~{hc['h1']}" if hc.get("h1") else "")
                         + (" - price and momentum confirm" if hc.get("strong") else ""))
    pf = ""
    if fin(hrow.get("pfA")) and fin(hrow.get("pfH")):
        pf = f" | advice portfolio {hrow['pfA'] * 100:+.1f}% vs hold {hrow['pfH'] * 100:+.1f}%"
    mxq = hrow.get("mx") or {}
    model = (f"Matrix quality ST/MT/LT: {'/'.join(str((mxq.get(k) or {}).get('score', '-')) for k in ('ST', 'MT', 'LT'))} | "
             f"G walk-forward ST {hrow.get('wfST', '-')}, MT {hrow.get('wfMT', '-')}/100 | "
             f"weights: {'learned' if hrow.get('flST') or hrow.get('flMT') else 'default'}{pf}")
    return "\n".join(lines + ["", model, "Model output, not financial advice."])


def maybe_digest(latest: dict, hrow: dict, dry: bool) -> bool:
    hour = os.environ.get("DIGEST_HOUR", "8").strip().lower()
    if dry or hour in ("off", "no", "none", "") or not channels_configured():
        return False
    now = local_now()
    try:
        if now.hour < int(hour):
            return False
    except ValueError:
        return False
    sent_path = DATA / "notify.json"
    sent = read_json(sent_path, {})
    key = f"digest:{now:%Y-%m-%d}"
    if key in sent:
        return False
    if push(digest_text(latest, hrow), "digest", f"Crypto Intelligence - daily briefing {now:%d %b}"):
        sent[key] = time.time()
        write_json(sent_path, sent, pretty=True)
        return True
    return False


def step_summary(latest: dict, hrow: dict, problems: list[str], n_sent: int) -> None:  # noqa: C901
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    sig = lambda g, h: {1: "BUY", -1: "SELL"}.get(((g or {}).get(h) or {}).get("s"), "-")
    cov = latest.get("cov") or {}
    out = ["## Crypto Intelligence - server loop", "",
           f"Runs on **{SOURCE_NAME.get(SOURCE, SOURCE)}** · derivatives data for **{cov.get('deriv', '?')} of {cov.get('n', '?')}** coins"
           f" (funding {cov.get('fund', '?')}, open interest {cov.get('oi', '?')}, long/short {cov.get('ls', '?')})"
           f" · {cov.get('spotFb', 0)} coin(s) priced from a fallback exchange"
           + (" · uses your synced settings" if (latest.get("sync") or {}).get("keys") else ""), ""]
    if problems:
        out += ["**Run rejected, previous state kept:**", ""] + [f"- {p}" for p in problems] + [""]
    out += ["| Asset | Price | Short term | Medium term | Long term | G-ST | G-MT | Data |", "|---|---:|---|---|---|---|---|---|"]
    for s, a in (latest.get("assets") or {}).items():
        sc = a.get("score") or {}
        adv = a.get("advice") or {}
        mx = a.get("mx") or {}
        cell = lambda k: f"{(mx.get(k) or {}).get('a', '-')} ({sc.get(k, 0):+.2f})"
        out.append(f"| {s} | {a.get('p', 0):,.4f} | {cell('ST')} | {cell('MT')} | {cell('LT')} | "
                   f"{sig(a.get('G'), 'ST')} | {sig(a.get('G'), 'MT')} | {a.get('via', '')} |")
    if hrow:
        out += ["", f"Walk-forward G-ST **{hrow.get('wfST')}**, G-MT **{hrow.get('wfMT')}** / 100 · "
                    f"Brier {hrow.get('brier') if hrow.get('brier') is None else round(hrow['brier'], 3)} · "
                    f"learned weights ST {hrow.get('flST')}, MT {hrow.get('flMT')} · notifications sent: {n_sent}"]
    try:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write("\n".join(out) + "\n")
    except OSError:
        pass


def process_result(res: dict, dry: bool = False, inbox_files: list[Path] | None = None) -> int:
    problems = validate(res)
    latest = (res or {}).get("latest") or {}
    if problems:
        for p in problems:
            log("REJECTED: " + p)
        step_summary(latest, {}, problems, 0)
        return 1

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat()
    state = {"version": 5, "source": SOURCE, "updated": now_iso, "cid1": res["cid1"], "cid_al": res.get("cid_al") or {}}
    n_state = write_json(DATA / "state.json", state)
    latest["updated"] = now_iso
    latest["source"] = SOURCE
    write_json(DATA / "latest.json", latest, pretty=True)
    n_rows = append_history(res.get("snap") or {})

    cfg = read_json(ROOT / "config.json", {})
    alert_on = lambda c: (cfg.get("alerts") or {}).get(c, 1) != 0
    hrow, warns = update_health(res.get("health") or {})
    cov = latest.get("cov") or {}
    if cov.get("n") and cov.get("deriv", 0) == 0 and SOURCE != "github":
        warns.append({"cat": "health", "m": f"Your server ({SOURCE}) could not get derivatives data from Binance or any fallback exchange. Funding, open interest and long/short inputs are missing."})
    if cov.get("n") and cov.get("spotFb", 0) == cov.get("n"):
        warns.append({"cat": "health", "m": "Binance prices were not reachable this hour, so all coins were analysed with fallback exchange prices (Coinbase, OKX, Bybit or Kraken). Order-flow inputs are left out until Binance answers again."})
    sync = latest.get("sync") or {}
    if sync.get("error"):
        warns.append({"cat": "health", "m": f"The server could not open your synced settings ({sync['error']}). Check that the CID_SYNC_KEY secret matches your sync passphrase."})
    if os.environ.get("CID_TAKEOVER"):
        warns.append({"cat": "health", "m": "Your own server has stopped reporting, so GitHub's US runner took over the hourly loop (without derivatives data). Check it with: sudo systemctl status cid-loop.timer"})
    notes = list(res.get("notes") or []) + [w for w in warns if alert_on("health")]
    n_sent = send_notes(notes, dry)
    digest = maybe_digest(latest, hrow, dry)

    log(f"state.json {n_state / 1024:.0f} KB | {len(latest.get('assets', {}))} assets | "
        f"{len(latest.get('errors') or [])} asset errors | {n_rows} snapshots today | "
        f"{len(notes)} alerts, {n_sent} pushed{' + daily briefing' if digest else ''}{' (dry run)' if dry else ''}")
    log(f"runs on {SOURCE_NAME.get(SOURCE, SOURCE)} | derivatives data for {cov.get('deriv', '?')} of {cov.get('n', '?')} coins"
        f" (funding {cov.get('fund', '?')}, open interest {cov.get('oi', '?')}, long/short {cov.get('ls', '?')})"
        f" | {cov.get('spotFb', 0)} coin(s) priced from a fallback exchange"
        + (f" | synced settings from {sync.get('dev')}" if sync.get("keys") else ""))
    for s, a in (latest.get("assets") or {}).items():
        if a.get("via"):
            log(f"  {s}: {a['via']}")
    if PROXY_STATS:
        log("fallback requests: " + ", ".join(f"{h} {v[0]} ok / {v[1]} failed" for h, v in sorted(PROXY_STATS.items())))
    log(f"model health: walk-forward G-ST {hrow['wfST']} / G-MT {hrow['wfMT']} | Brier {hrow['brier']} | "
        f"learned weights ST={hrow['flST']} MT={hrow['flMT']}")
    if n_state > STATE_WARN_BYTES:
        log("WARNING: state.json is above 4 MB; browsers may refuse to store it.")
    for e in latest.get("errors") or []:
        log("asset error: " + e)
    step_summary(latest, hrow, [], n_sent)
    for f in inbox_files or []:
        f.unlink(missing_ok=True)
    if inbox_files:
        log(f"merged and removed {len(inbox_files)} device history file(s) from data/inbox/")
    return 0


# ----------------------------------------------------------------------------- main
def main(argv: list[str]) -> int:
    if "-h" in argv or "--help" in argv:
        print(__doc__)
        return 0
    if "--test-alert" in argv:
        if not channels_configured():
            log("no channel configured: set NTFY_TOPIC and/or TELEGRAM_TOKEN + TELEGRAM_CHAT_ID")
            return 1
        ok = push("Test alert from your Crypto Intelligence server loop. Phone alerts are working.", "test")
        log("test alert sent" if ok else "test alert FAILED")
        return 0 if ok else 1
    if "--notify-failure" in argv:
        i = argv.index("--notify-failure")
        url = argv[i + 1] if len(argv) > i + 1 else ""
        if channels_configured():
            push(f"The server loop failed. Signals were not updated this hour. {url}".strip(), "fail",
                 "Crypto Intelligence - server loop failed")
        return 0

    if "--feed-only" in argv:
        DATA.mkdir(exist_ok=True)
        fetch_xfeed(xfeed_handles())
        return 0

    dry = "--dry-run" in argv
    if not (ROOT / "index.html").exists():
        log("index.html not found next to run.py")
        return 2
    DATA.mkdir(exist_ok=True)
    try:
        fetch_xfeed(xfeed_handles())
    except Exception as exc:
        log(f"X feed skipped: {exc}")
    inbox, inbox_files = read_inbox()
    httpd = start_server()
    res, logs = None, []
    try:
        for attempt in (1, 2):
            try:
                t0 = time.time()
                res, logs = run_page(inbox)
                log(f"headless cycle finished in {time.time() - t0:.0f} s")
                break
            except Exception as exc:
                log(f"headless run failed (attempt {attempt}): {exc}")
                if attempt == 2:
                    return 1
                time.sleep(20)
    finally:
        httpd.shutdown()
    for line in logs[-25:]:
        log("page " + line[:300])
    return process_result(res, dry, inbox_files)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

# Crypto Intelligence Dashboard v6.3

A personal crypto dashboard (installable web app) on GitHub Pages, with an hourly **server loop** on GitHub Actions. It works the same on iPad and iPhone, keeps running when Binance is unavailable, and keeps testing and improving its own recommendations.

> Model output from public market data. This is not financial advice.

## New in v6.3: Bitcoin halving cycle

- **Separate halving-cycle indicator for BTC** (Decisions view, BTC coin view): phase (post-halving bull, sell window, bear,
  buy window, pre-halving accumulation, halving), day of the cycle, the next window and the next halving date (live block
  height from mempool.space, fallback estimate).
- **Timing rules from the halving charts:** cycle low 513-542 days before a halving and 363-410 days after the peak, peak
  526-548 days after the halving, lows 77-87% below the peak (78.6%-87% Fibonacci zone), recovery into the halving towards
  50%-61.8% of the bear range. Windows carry ±30 days and are computed only from cycles finished at the time.
- **Confirmation:** weekly RSI, IFISH (inverse Fisher transform of RSI), distance to the 200-day average, MVRV and Fear & Greed.
  Timing plus price zone or two confirmations = "BUY/SELL confluence".
- **Charts:** a cycle chart in the style of the screenshots (weekly candles, log scale, bear box, low-to-halving and
  halving-to-peak boxes with % and days, Fibonacci zones, windows, halving lines). The main chart and the 200-week chart show
  the windows, halving lines, cycle levels and a status badge (layer "Halving cycle").
- **Alerts** (category "Halving cycle", high priority): window approaching, open, closed, confluence, plus one status
  message after the update. **Reports:** a "Halving cycle" column in the All coins table, a section in the BTC analyst report
  and download, a line in the daily briefing, and a small weight in the long-term score.
- **Walk-forward check:** predicted windows vs actual peaks and lows for past cycles, and the return of buying in the buy
  window and selling in the next sell window.

## New in v6.2: chart patterns end to end

- **Recognised automatically** on 1-hour, 4-hour, daily and weekly charts: rising and falling wedges, ascending, descending and symmetrical triangles, bull and bear flags, and **trend channels** (ascending, descending and horizontal).
- **Full life cycle:** forming → about to break → **breakout** (a close beyond the line) → **retest** of the broken line → **retest held** (price moved on) or **retest failed** / breakout failed (back inside the pattern, a trap). In channels: at channel support, inside, at channel resistance.
- **Drawn on the chart** (Patterns layer): both lines, the channel midline, a flag's pole, and markers at the bar where it happened: ▲/▼ break, retest, ✓ held, ✗ failed. The strongest pattern is labelled; a second good one is drawn faintly.
- **Track record:** every pattern event on every coin's 4-hour and daily history is found bar by bar (using only data available at that bar) and checked after a fixed hold. The Model tab shows how often breakouts, held retests, failed retests and channel touches were right, per pattern type.
- **In the model:** the pattern signal feeds the short-term (4-hour) and medium-term (daily) scores and the action matrix's momentum axis, weighted by its own track record (0.25× when such events usually failed, up to 1.5×). A held retest is the strongest signal and a failed retest flips the signal.
- **In the recommendations:** the analyst report shows the pattern per horizon (short term 4-hour, medium daily, long weekly) with its track record. Pattern levels, targets and stops join the support and resistance zones, and the Decisions tab has a pattern overview across all coins.
- **Alerts:** breakouts, retests that held or failed, and failed breakouts on 4-hour, daily and weekly charts (1-hour is too noisy for the phone). Daily and weekly charts also alert when a high-quality pattern is about to break or price reaches a channel line. The daily briefing lists daily and weekly patterns.
- **Sync:** *Join and share this device's coins and positions* lets the device that holds your data join a sync started elsewhere without losing anything.
- Fixed: SFP alerts showed the grade in lower case ("confirmed a"); they now read "confirmed (grade A)".
- **Server safety net:** GitHub's hourly schedule is best effort and can skip runs. When the server data is more than 100 minutes old, a device that has the token starts one server run (at most once an hour).
- 148 automated checks, including no look-ahead in the pattern track record.

## Fixed in v6.1

- **Taps work again.** In v6 every tap inside the page was treated as "switch view", so coins, the short/medium/long switch and *Show advanced analysis* did nothing, and the chart (which is in the coin view) never appeared.
- **No more silent empty page.** A red box at the top now shows any error in plain words. If the uploaded files don't match (e.g. one file missing or still cached), it names the file.
- **Clearer status line:** if a coin can't be loaded, the reason is shown instead of a generic message.
- Removed a misplaced duplicate of an internal sync function.
- **127 automated checks**, including real tap tests that would have caught the v6 bug.

## What's new in v6

| | |
|---|---|
| **Simpler layout** | Five tabs: **Decisions** · **Coin report & chart** · **X feed** · **Model & track record** · **Settings**. The coin tab shows the report, chart, your position and zones; everything else sits behind *Show advanced analysis*. |
| **Action matrix** | Every coin plotted per horizon (short / medium / long term, switchable). **Trend** runs left to right and **momentum / breakout** runs bottom to top. The grid zones are **Accumulate (breakout)**, **Accumulate**, **Hold**, **Trim** and **Sell**, and a dashed tail shows where each coin came from. Tap a coin to open its report. |
| **Analyst summary** | Per horizon: which coins to accumulate, hold, trim or sell, with the track record. |
| **Crypto analyst report** | Per coin and horizon: the recommendation, a confidence %, why (what supports it and what argues against it), what to do (entry zone, confirmation level, invalidation, target), and how well this kind of call worked before (backtest plus live). Downloadable. |
| **Chart crosshair** | Dotted vertical and horizontal lines follow the cursor. The price at the cursor appears on the right axis and the time at the bottom, plus OHLC and the distance from the current price. On iPad/iPhone, tap to pin it and tap again to clear. |
| **X feed** | Add X accounts. You see their posts from the last 48 hours, per person or newest first, filterable by coin, with coin mentions highlighted. It refreshes hourly, and *Refresh now* starts a quick feed-only run. |
| **Self-improving recommendations** | Every recommendation is logged, checked after 5, 20 or 90 days and scored. The grid is chosen by backtest on history, tested on the last 12 months, and re-tuned only when a new grid wins on the newest live results. The paper portfolio now follows these recommendations too. |

## How the action matrix is built and tested

- **Core position** comes from daily candles only, so it can be backtested over the whole history:
  - **Trend:** moving-average structure, position in the 20/55-day range, the direction and stretch of the 200-day average, and the G indicator.
  - **Momentum:** 7/30/90-day momentum, aggressive buying vs selling, 20/55/90-day breakouts, and the G indicator.
- **Live adjustment:** derivatives (funding, open interest, positioning), patterns, failed auctions, valuation, on-chain and market context move each axis by at most 30–35%.
- **Grid:** the grid thresholds are chosen on all coins' history **before** the last 12 months and scored on the last 12 months, which the grid has never seen. The **Model** tab shows the hit rate per recommendation type.
- **Live loop:** calls are checked after their hold period. A new grid replaces the current one only if it beats it on the newest 30% of checked calls.
- **Hysteresis:** a coin must clearly cross a zone border before its recommendation changes, which prevents flip-flopping alerts.
- **Alerts:** changes in medium and long term recommendations, plus short term moves into *Accumulate (breakout)* or *Sell*, go to your phone as "Advisor changes".

## X feed setup (one time)

X sells API access per use: about $0.005 per post read and $0.01 per account lookup. The loop reads only posts that are new since the last run.

1. Go to **console.x.com** → create a developer account and an app → buy a small amount of credits and **set a monthly spending limit**.
2. Copy the app's **Bearer Token**.
3. In GitHub: **Settings → Secrets and variables → Actions → New repository secret** → `X_BEARER_TOKEN`.
4. In the dashboard's **X feed** tab, add the accounts. Then go to **Settings → Sync to server** and tap **Save and sync now**, so the server knows the list.
5. For an immediate fetch, tap **Refresh now** in the X feed tab (the token needs **Actions: Read and write**).

The tab shows the estimated monthly cost. Posts are public, so `data/xfeed.json` is public too.

## Install or update (upload, then one tap)

1. Unzip `crypto_dashboard_v6.zip`, open the folder, and upload **everything inside it** to your repo (**Add file → Upload files**, then **Commit**). Your `data/` folder and learning history stay as they are.
2. In the dashboard, go to **Settings → Sync to server (GitHub)** → **Install / update server workflows**. This is needed because the workflow changed (feed-only runs, the X token).
3. Optional: add the `X_BEARER_TOKEN` secret (above).
4. **Actions → Server loop → Run workflow** once.

The token needs **Contents**, **Workflows** and **Actions** permissions (all *Read and write*), limited to this repo.

## Repository layout

```
index.html        layout and styles (five views)
markets.js        exchange data with fallbacks
engine.js         scoring, G indicator, walk-forward, action matrix + loop, learning, advice, alerts, sync, X feed data
ui.js             views, matrix chart, analyst reports, chart crosshair, X feed tab, settings
run.py            server loop: analysis, X feed, alerts, health log
tests/            engine_test.js – 127 automated checks
setup/workflows/  loop.yml + test.yml (installed by the dashboard button)
server/           optional own server outside the US
data/             written by the server loop – never upload or edit
```

## Tests

`node tests/engine_test.js` (Node 20+) runs **127 checks** before every hourly cycle and on every code change. They include:
- the matrix has no look-ahead, is backtested on unseen data, never rates random data as high quality, adopts a better grid and rejects noise, and uses hysteresis
- the reports, the simple views and the crosshair price readout
- the X feed: 48-hour window, per-person view, script injection blocked
- everything from v5: exchange fallbacks, encrypted sync, walk-forward, learning weights and more

## Everything else

Phone alerts (ntfy / Telegram), the daily briefing (now listing short, medium and long term recommendations per coin), encrypted iPad ↔ iPhone sync, exchange fallbacks and the optional own server all work as before. See the **Model & track record** tab and `server/README_SERVER.md`.

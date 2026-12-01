# Crypto Intelligence Dashboard v5

A personal crypto dashboard (installable web app) on GitHub Pages, with an hourly **server loop** on GitHub Actions. The loop keeps testing, scoring and improving the model and sends alerts to your phone. It works on the **iPad and iPhone with the same data**, and keeps running when **Binance is unavailable**.

> Model output from public market data. This is not financial advice.

## What's in the repository

```
index.html        page layout and styles
markets.js        exchange data with fallbacks (Binance → Coinbase → OKX → Bybit → Kraken; derivatives → Kraken Futures, Hyperliquid)
engine.js         scoring, G indicator, walk-forward, learning, advice, alerts, encrypted device sync
ui.js             panels, charts, settings
run.py            server loop: runs the dashboard headless every hour, writes data/, sends alerts
requirements.txt  · sw.js · manifest.json · icons
tests/            engine_test.js – 95 automated checks
setup/workflows/  loop.yml + test.yml (the dashboard installs these into .github/workflows/)
setup/config.example.json
server/           optional: run the loop on your own machine outside the US
data/             written by the server loop – never upload or edit it
```

## Install or update: upload the files, then tap one button

GitHub's web upload refuses hidden folders such as `.github`. So the workflow files ship in `setup/workflows/`, and the dashboard copies them into place for you.

### 1. Upload (Windows PC or iPad)
1. Unzip `crypto_dashboard_v5.zip` and open the `crypto_dashboard_v5` folder.
2. Open your repo on github.com → **Add file → Upload files**.
3. Select **everything inside the folder**: all files plus the `tests`, `setup` and `server` folders.
   - On Windows, drag them into the browser window.
   - On iPad, tap *choose your files*. If folders can't be selected, upload the files first, then open each folder on GitHub and upload its files there.
4. Click **Commit changes**. Existing files are replaced; your `data/` folder and learning history are not touched.

### 2. Token (one time, or extend the existing one)
github.com → **Settings → Developer settings → Fine-grained tokens** → your token (or *Generate new*):
- *Only select repositories* → this repo
- **Contents: Read and write**, **Workflows: Read and write**, **Actions: Read and write**
- Set an expiry date

### 3. Install the workflows
Open the dashboard → **Settings → Sync to server (GitHub)**. Enter `owner/repo`, the branch (`main`) and the token, then tap **Install / update server workflows**. The status line reports "loop.yml installed, test.yml installed".

After later updates, tap it again. It only changes files that are different. The hourly run also warns you when `setup/workflows` is newer than the installed copy.

### 4. First run
**Actions → Server loop → Run workflow.** It takes about 4–6 minutes. Then reload the dashboard: the *Server loop* card shows where the prices and derivatives data came from.

> First-time setup only: **Settings → Pages** → deploy from branch `main`, folder `/(root)`. **Settings → Actions → General → Workflow permissions** → *Read and write*.

## iPad and iPhone with the same data

| What | How it stays the same on every device |
|---|---|
| Scores, G indicator, walk-forward, learning history, paper portfolio, alert log | Computed by the hourly **server loop** and published in `data/state.json`. Every device loads and merges it. |
| Coins, **positions**, alert choices, ntfy topic, chart layers, Glassnode key, GitHub repo and token | **Device sync**: stored **encrypted** in `data/sync.json` (AES-256-GCM; key from your passphrase via PBKDF2, 250,000 rounds). The newest change wins, per setting. |
| History this iPad collected before sync existed | Sent once to the server (`data/inbox/`), merged on the next run, then removed |

**Set up**
1. **iPad** (the device with your settings): *Settings → Sync across devices*. Choose a passphrase of **12+ characters**, keep "include the GitHub token" ticked, and tap **Turn on**.
2. **iPhone:** open the dashboard URL in Safari → **Share → Add to Home Screen**, then open the app. In *Settings → Sync across devices*, enter the **same passphrase** and tap **Join**. Coins, positions, alerts and the token arrive automatically.
3. **Server alerts about your positions:** add the repository secret **`CID_SYNC_KEY`** = the same passphrase.

Devices check for changes every 5 minutes and whenever the app is reopened.

**Good to know**
- The passphrase never leaves your devices or GitHub's secret store. Anyone without it sees only encrypted text.
- If you forget the passphrase, choose a new one on the iPad (*Turn on* again) and re-join on the iPhone.
- In a public repo, `data/state.json` (the learning history) is public. It contains no positions unless you set `CID_SYNC_KEY`. With that key set, it contains the server's log of position calls, including entry prices.

## When Binance is not available

| Data | Order tried | On the GitHub (US) server |
|---|---|---|
| Prices, candles, order book, trades | Binance → **Coinbase** → OKX → Bybit → **Kraken** | Binance (backup address) → Coinbase → Kraken |
| Funding rate, futures premium | Binance Futures → Bybit → OKX → **Kraken Futures** → Hyperliquid | **Kraken Futures**: new in v5, the server now gets funding and premium |
| Open interest, long/short, taker flow | Binance Futures → Bybit → OKX | not available (these exchanges block US servers) |

- A whole price history always comes from **one** exchange; exchanges are never mixed within a chart.
- A blocked exchange is paused for 15 minutes after 3 failures.
- Fallback candles have no taker buy/sell split, so flow inputs are **left out** of the score rather than counted as neutral. The coin panel says so.
- Every coin panel shows where its data came from, for example "prices from Binance · derivatives from Kraken Futures".
- If every coin had to use fallback prices, or the synced settings could not be opened, you get a phone warning.
- Bybit, OKX and Hyperliquid are only asked from your own devices. They block US/cloud servers, and Hyperliquid's terms exclude US persons.

## Phone alerts

These work as before: install the **ntfy** app, subscribe to a long random topic, and add it as the repository secret `NTFY_TOPIC`. The topic now also syncs between your devices.

## Tests

`node tests/engine_test.js` (Node 20+) runs **95 checks**. They also run before every hourly cycle and on every code change:
- every exchange fallback, using each exchange's real response format
- the GitHub-server rules and the circuit breakers
- encrypted sync from iPad to iPhone to server, including a wrong passphrase
- the workflow installer
- no look-ahead, walk-forward integrity, the overfitting guard, the self-learning weights and a full render

## Optional

`server/README_SERVER.md` covers running the loop on your own machine outside the US, which adds open interest and long/short data on the server. GitHub stays the automatic fallback.

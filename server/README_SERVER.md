# Running the server loop outside the US

## Why it matters

GitHub's free runners are in the US. Binance blocks the US as a "restricted location" and answers **HTTP 451** to US addresses. Spot prices still work through `data-api.binance.vision`, but **all Binance futures data is missing** on the server:

| Lost on a US runner | Where the model uses it |
|---|---|
| Funding rate, open interest, top-trader and crowd long/short, futures premium | **28% of the short-term score weights** and **15% of the medium-term weights** (fund, oi, top, crowd, basis, lev) |
| Perp taker flow | the perp half of the merged `tflow` factor |
| Futures volume | futures/spot volume ratio and leverage reading |
| Perp delta + OI | 2 of the 7 families in the order-flow signal |
| Positioning | the G indicator's "derivatives confirm / conflict" check |
| Hourly derivatives snapshots | the **derivatives evaluation table** in *Model health*. Binance keeps only about 30 days of this history, so it can only be tested if you log it yourself. A US runner logs empty values, so those signals can never be validated. |

There are two more side effects:

1. **Two different models.** Your iPad (in Germany) scores with derivatives and the server scores without them. Alerts, the paper portfolio and the learning records then come from inconsistent scores.
2. **The self-learning weights can't learn the derivatives components** from server-recorded calls, because those inputs are always empty there.

**Verdict:** worth it if you want the hourly loop to run the same full model as your iPad. Without it the dashboard still works, but the server half uses about 70–85% of the model.

## Which machine?

| Option | Binance futures access | Cost | Effort | Verdict |
|---|---|---|---|---|
| **Small always-on device at home** (e.g. Raspberry Pi 4/5, 4 GB+, 64-bit OS) | Very likely: a home connection in Germany is the same kind of address your iPad uses | One-off hardware, a few € of power per month | Medium | **Best data access** |
| **EU cloud server (VPS)**, Ubuntu 24.04, 2 GB RAM | **Not guaranteed**: Binance also blocks some datacenter IP ranges. The setup script checks this first. | A few € per month (many providers bill hourly) | Low | Good, **test first** |
| Self-hosted GitHub Actions runner | Same as the machine it runs on | Same | Higher | Not recommended for a **public** repo: a forked pull request can run code on your machine |
| Your Amazon work laptop | – | – | – | **Don't**: a company device shouldn't run a personal 24/7 trading server |

That's why the included scripts use a **plain systemd timer on your own Linux machine** rather than a self-hosted runner. Nothing on the machine accepts jobs from GitHub. It only pulls, runs and pushes, and GitHub Actions stays in place as an **automatic fallback**.

## How the fallback works

- Your server runs hourly at about **:07** and writes `"source": "vps"` into `data/latest.json`.
- The GitHub workflow at **:17** sees a fresh `vps` run and **skips** (about 20 seconds, free).
- If your server hasn't reported for **100 minutes**, GitHub runs the loop itself and pushes **"Your own server has stopped reporting…"** to your phone.
- If your server can reach Binance spot but not futures, it warns you: **"could not get Binance futures data"**.
- The *Server loop* card in the dashboard shows where the last run happened and how much derivatives data it had, for example "derivatives data for 8 of 8 coins".

## Setup (about 15 minutes, from the iPad)

1. **Get the machine.**
   - For a VPS, create an **Ubuntu 24.04** server (2 GB RAM, x86 or ARM) in an EU region, with your SSH key.
   - For a Raspberry Pi, flash **Raspberry Pi OS Lite 64-bit** and enable SSH.
2. **Create a token.** On github.com, go to **Settings → Developer settings → Fine-grained tokens → Generate**. Choose *Only this repository*, set **Contents: Read and write**, and give it an expiry date.
3. **Connect.** Connect from the iPad with an SSH app such as **Termius** or **Blink**.
4. **Run the setup:**
   ```
   curl -fsSL https://raw.githubusercontent.com/OWNER/REPO/main/server/setup_server.sh -o setup.sh
   sudo bash setup.sh
   ```
   The script **checks Binance access before installing anything**. If futures data is blocked (HTTP 451), it stops. On a VPS, delete the server; with hourly billing that costs a few cents. Then try another provider or region, or use a home device.
5. **Answer the questions:** repo, branch, token, ntfy topic (the same one as the `NTFY_TOPIC` secret), optional Telegram, and the briefing hour. The script installs everything, enables automatic security updates and a firewall, and runs the first cycle.
6. **Check it.** In the dashboard, the Server loop card should say "on your own server · derivatives data for N of N coins".

### Useful commands

```
systemctl list-timers cid-loop.timer         # next run
journalctl -u cid-loop.service -n 80         # last log
sudo systemctl start cid-loop.service        # run now
sudo nano /etc/cid-loop.env                  # alert settings
sudo systemctl disable --now cid-loop.timer  # stop; GitHub takes over within ~2 h
```

When the token expires, run `setup.sh` again with a new token. It reuses everything else.

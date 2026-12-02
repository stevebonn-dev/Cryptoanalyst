#!/usr/bin/env bash
# Crypto Intelligence Dashboard - one-time setup of the server loop on your own Linux machine OUTSIDE the US.
#
# Works on: Ubuntu 24.04 / Debian 12 / Raspberry Pi OS (64-bit, bookworm), x86_64 or arm64.
# Usage (on the server, e.g. via SSH from the iPad with Termius or Blink):
#   curl -fsSL https://raw.githubusercontent.com/OWNER/REPO/main/server/setup_server.sh -o setup.sh
#   sudo bash setup.sh
#
# What it does
#   1. checks FIRST that Binance spot AND futures data are reachable from this machine (stops if not)
#   2. installs git, Python, Node, headless Chromium; enables automatic security updates and a firewall
#   3. creates a locked-down user "cid", clones your repo with a fine-grained token (Contents read/write only)
#   4. installs an hourly systemd timer that runs server/cid-loop.sh (tests -> analysis -> commit -> alerts)
#   5. runs one cycle and shows the log
# GitHub Actions keeps running as an automatic fallback: it skips while this server is active.
set -euo pipefail

say()  { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
die()  { printf '\n\033[1;31mERROR: %s\033[0m\n' "$*"; exit 1; }
[ "$(id -u)" = 0 ] || die "run with sudo:  sudo bash setup.sh"
command -v apt-get >/dev/null || die "this script needs a Debian/Ubuntu based system"

APP_USER=cid
APP_HOME=/home/$APP_USER
APP_DIR=$APP_HOME/app
ENV_FILE=/etc/cid-loop.env

# ------------------------------------------------------------------ 1. Binance reachability (before installing anything)
say "1/6 Checking Binance access from this machine"
command -v curl >/dev/null || { apt-get update -qq && apt-get install -y -qq curl; }
check() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$1" || echo 000; }
SPOT=$(check "https://data-api.binance.vision/api/v3/ping")
SPOT2=$(check "https://api.binance.com/api/v3/ping")
FUT=$(check "https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT")
FUT2=$(check "https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=2")
echo "  spot (data-api.binance.vision) HTTP $SPOT"
echo "  spot (api.binance.com)         HTTP $SPOT2"
echo "  futures premium / funding      HTTP $FUT"
echo "  futures open-interest history  HTTP $FUT2"
[ "$SPOT" = 200 ] || [ "$SPOT2" = 200 ] || die "Binance spot data is not reachable from here."
if [ "$FUT" != 200 ] || [ "$FUT2" != 200 ]; then
  echo
  echo "  Binance FUTURES data is blocked from this machine (HTTP 451 = restricted location / datacenter block)."
  echo "  This server would give you no advantage over the free GitHub runner."
  echo "  Options: a machine on a home internet connection (e.g. Raspberry Pi), or another provider/region."
  read -rp "  Continue anyway? [y/N] " a; [ "${a,,}" = y ] || exit 1
else
  echo "  OK - this machine gets the full data set, including derivatives."
fi

# ------------------------------------------------------------------ questions
say "2/6 Your settings"
read -rp "GitHub repository (owner/repo): " REPO
[[ "$REPO" == */* ]] || die "use the form owner/repo"
read -rp "Branch [main]: " BRANCH; BRANCH=${BRANCH:-main}
echo "Fine-grained token: github.com > Settings > Developer settings > Fine-grained tokens >"
echo "  Repository access: only this repo · Permissions: Contents = Read and write · set an expiry date"
read -rsp "Token (input hidden): " TOKEN; echo
[ -n "$TOKEN" ] || die "a token is needed to commit data/"
read -rp "ntfy topic (same as the NTFY_TOPIC GitHub secret; blank = no ntfy): " NTFY
read -rp "Telegram bot token (blank = no Telegram): " TG_TOKEN
TG_CHAT=""; [ -n "$TG_TOKEN" ] && read -rp "Telegram chat id: " TG_CHAT
read -rp "Daily briefing hour, Berlin time [8, or off]: " DIGEST; DIGEST=${DIGEST:-8}
read -rsp "X API bearer token for the X feed (blank = no X feed): " XTOK; echo
read -rsp "Device-sync passphrase (same as CID_SYNC_KEY, blank = skip): " SYNCK; echo
OWNER_LC=$(echo "${REPO%%/*}" | tr '[:upper:]' '[:lower:]'); NAME=${REPO#*/}
DASH="https://${OWNER_LC}.github.io/${NAME}/"

# ------------------------------------------------------------------ packages
say "3/6 Installing packages, automatic security updates and firewall"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq git python3 python3-venv python3-pip nodejs unattended-upgrades ufw ca-certificates >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true
ufw allow OpenSSH >/dev/null 2>&1 || true
ufw --force enable >/dev/null 2>&1 || true
NODE_MAJOR=$(node -v 2>/dev/null | sed 's/v\([0-9]*\).*/\1/' || echo 0)
[ "${NODE_MAJOR:-0}" -ge 18 ] || echo "  note: Node $(node -v 2>/dev/null || echo missing) is older than 18; the engine self-test will be skipped."

# ------------------------------------------------------------------ user + repo
say "4/6 Creating user '$APP_USER' and cloning $REPO"
id "$APP_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$APP_USER"
printf 'https://x-access-token:%s@github.com\n' "$TOKEN" > "$APP_HOME/.git-credentials"
chmod 600 "$APP_HOME/.git-credentials"; chown "$APP_USER:$APP_USER" "$APP_HOME/.git-credentials"
sudo -u "$APP_USER" git config --global credential.helper store
sudo -u "$APP_USER" git config --global user.name  "cid-own-server"
sudo -u "$APP_USER" git config --global user.email "cid-own-server@users.noreply.github.com"
if [ -d "$APP_DIR/.git" ]; then
  sudo -u "$APP_USER" git -C "$APP_DIR" fetch -q origin "$BRANCH"
  sudo -u "$APP_USER" git -C "$APP_DIR" reset -q --hard "origin/$BRANCH"
else
  sudo -u "$APP_USER" git clone -q -b "$BRANCH" "https://github.com/$REPO.git" "$APP_DIR" || die "clone failed - check repo name and token"
fi
[ -f "$APP_DIR/run.py" ] && [ -f "$APP_DIR/engine.js" ] || die "run.py / engine.js not found in the repo - upload the dashboard files first"

say "5/6 Python environment and headless Chromium (takes a few minutes)"
sudo -u "$APP_USER" python3 -m venv "$APP_HOME/venv"
sudo -u "$APP_USER" "$APP_HOME/venv/bin/pip" install -q --upgrade pip
sudo -u "$APP_USER" "$APP_HOME/venv/bin/pip" install -q -r "$APP_DIR/requirements.txt"
"$APP_HOME/venv/bin/python" -m playwright install-deps chromium >/dev/null
sudo -u "$APP_USER" "$APP_HOME/venv/bin/python" -m playwright install chromium >/dev/null

cat > "$ENV_FILE" <<EOF
# Crypto Intelligence server loop settings (read by cid-loop.service)
CID_SOURCE=vps
CID_BRANCH=$BRANCH
NTFY_TOPIC=$NTFY
TELEGRAM_TOKEN=$TG_TOKEN
TELEGRAM_CHAT_ID=$TG_CHAT
DIGEST_HOUR=$DIGEST
X_BEARER_TOKEN=$XTOK
CID_SYNC_KEY=$SYNCK
DIGEST_TZ=Europe/Berlin
DASHBOARD_URL=$DASH
EOF
chmod 640 "$ENV_FILE"; chown root:"$APP_USER" "$ENV_FILE"

cat > /etc/systemd/system/cid-loop.service <<EOF
[Unit]
Description=Crypto Intelligence server loop (one cycle)
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=$APP_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
Environment=CID_PYTHON=$APP_HOME/venv/bin/python
ExecStart=/bin/bash $APP_DIR/server/cid-loop.sh
TimeoutStartSec=1500
Nice=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
EOF

cat > /etc/systemd/system/cid-loop.timer <<'EOF'
[Unit]
Description=Run the Crypto Intelligence server loop hourly

[Timer]
OnCalendar=*-*-* *:07:00
RandomizedDelaySec=90
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now cid-loop.timer >/dev/null

# ------------------------------------------------------------------ first run
say "6/6 First run (about 3-6 minutes)"
systemctl start cid-loop.service || true
journalctl -u cid-loop.service -n 30 --no-pager || true
echo
echo "Done. The loop now runs hourly at about :07. GitHub Actions stays as automatic fallback."
echo "Useful commands:"
echo "  systemctl list-timers cid-loop.timer      # next run"
echo "  journalctl -u cid-loop.service -n 80      # last log"
echo "  sudo systemctl start cid-loop.service     # run now"
echo "  sudo nano $ENV_FILE                       # change alert settings"
echo "  sudo systemctl disable --now cid-loop.timer   # stop (GitHub takes over within ~2 h)"

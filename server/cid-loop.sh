#!/usr/bin/env bash
# Crypto Intelligence Dashboard - one server-loop cycle on your own machine (called hourly by cid-loop.timer).
# Same guarantees as the GitHub workflow: self-test first, analysis, validated write, commit, alerts.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
BR="${CID_BRANCH:-main}"
PY="${CID_PYTHON:-$HOME/venv/bin/python}"
export CID_SOURCE="${CID_SOURCE:-vps}"

exec 9>/tmp/cid-loop.lock
flock -n 9 || { echo "previous run still active - skipping"; exit 0; }

fail() { echo "FAILED: $1"; "$PY" run.py --notify-failure "(your own server: $1)" || true; exit 1; }

# 1. latest code + data from GitHub (local changes from an aborted run are discarded)
git fetch -q origin "$BR" && git reset -q --hard "origin/$BR" || fail "could not update from GitHub"

# 2. engine self-test on synthetic data - a broken edit never touches your data
if node -e 'process.exit(+process.versions.node.split(".")[0]>=18?0:1)' 2>/dev/null; then
  node tests/engine_test.js > /tmp/cid-test.log 2>&1 || { tail -25 /tmp/cid-test.log; fail "engine self-test failed"; }
  echo "engine self-test passed"
else
  echo "Node 18+ not available - self-test skipped"
fi

# 3. analysis cycle (validated; a bad run keeps the previous state and exits non-zero)
"$PY" run.py || fail "analysis cycle failed"

# 4. commit and push data/ (the newest run wins on a conflict)
git add data
if git diff --cached --quiet; then echo "no data changes"; exit 0; fi
git commit -q -m "Own-server loop $(date -u +%Y-%m-%dT%H:%MZ)"
for i in 1 2 3; do
  if git push -q origin "HEAD:$BR"; then echo "pushed"; exit 0; fi
  git pull -q --rebase -X theirs origin "$BR" || git rebase --abort 2>/dev/null
  sleep $((i * 5))
done
fail "git push failed (token expired or missing Contents write?)"

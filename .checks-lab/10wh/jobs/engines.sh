#!/usr/bin/env bash
# In which order do the three engines ask for the front page's files? The finished build, served over HTTP/2 on a slow line; the same build with its files named in two other orders beside it.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed site_build after || exit 1
mkdir -p "$LAB/heads" && node "$LAB/pub/heads.mjs" "$LAB/build/after" "$LAB/heads" || exit 1
cp "$LAB/build/after/index.html" "$LAB/results/built-index.html"
wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null
wire_local || exit 1
declare -A AT=([now]=5660 [sheet]=5664 [behind]=5668)
for v in now sheet behind; do
  within lab node "$LAB/bench/site.mjs" --dist="$LAB/heads/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${AT[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
S="now=https://site.localhost:5660 sheet=https://site.localhost:5664 behind=https://site.localhost:5668"
for d in oldphone phone; do wire lab $(line_for $d); for e in webkit firefox chromium; do left 1020 && timed within lab node "$LAB/pub/ask.mjs" --engine=$e --goes=5 --line=$d $S; done; done
true

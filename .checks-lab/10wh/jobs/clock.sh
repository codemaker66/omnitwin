#!/usr/bin/env bash
# When does a visit begin? Every engine's page clock against the machine's own, and Safari's engine at a first and a second visit, on both phones' lines, counted by the machine's clock. The finished page and the page as it was in turns.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!; TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
declare -A H2=([before]=5760 [after]=5764) OWN=([before]=5768 [after]=5772)
for v in before after; do
  within lab node "$LAB/bench/site.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${H2[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
  within lab node "$LAB/pub/speak.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${OWN[$v]}" --speak=2 > "$LAB/logs/speak-$v.log" 2>&1 &
done; sleep 2
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=$1 --line=$2 "${@:3}" "before=https://site.localhost:${H2[before]}" "after=https://site.localhost:${H2[after]}"; }
ask webkit phone --goes=5 --as=-window
ask webkit phone --goes=5 --visits=2
ask chromium phone --goes=2; ask firefox phone --goes=2
ask webkit oldphone --goes=5 --visits=2
# The other little server, to see whether it is the server that makes the page later.
left 640 && timed within lab node "$LAB/pub/ask.mjs" --engine=webkit --line=phone --goes=2 --visits=2 --as=-other-server "before=https://site.localhost:${OWN[before]}" "after=https://site.localhost:${OWN[after]}"
left 640 && ask webkit oldphone --goes=2 --as=-window
rm -f "$LAB"/results/built-*.html; du -sh "$LAB/results"; true

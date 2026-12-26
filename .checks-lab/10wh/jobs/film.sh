#!/usr/bin/env bash
# The finished change in three engines: what each asks the server for at ten addresses, how often and when at "/" itself, and the moment the page takes the place of the first screen, filmed, frames kept.
source "$(dirname "$0")/../lab.sh"
source "$LAB/pub/wire.sh"
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
n=5700; declare -A AT
for e in firefox chromium webkit; do for v in before after; do
  node "$LAB/pub/hold.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & AT[$e-$v]=http://localhost:$n; n=$((n + 1))
done; done; sleep 1
# In which order the server hears of the files, over HTTP/2 on a slow line, and when the words, the page and the photograph stand: the site as it was and the finished one in turns, five goes each. Safari's engine on both phones.
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
declare -A H2=([before]=5760 [after]=5764)
for v in before after; do
  within lab node "$LAB/bench/site.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${H2[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=$1 --goes=5 --line=$2 "before=https://site.localhost:${H2[before]}" "after=https://site.localhost:${H2[after]}"; }
ask webkit phone; ask webkit oldphone; ask firefox phone; ask chromium phone
pids=(); for e in firefox chromium webkit; do timed node "$LAB/pub/elsewhere.mjs" --engine=$e "--before=${AT[$e-before]}" "--after=${AT[$e-after]}" 2>&1 & pids+=($!); done; wait "${pids[@]}"
for e in firefox chromium webkit; do left 960 && timed node "$LAB/pub/moment.mjs" --engine=$e --goes=5 "before=${AT[$e-before]}" "after=${AT[$e-after]}" 2>&1; done
# A mouse that rests on a way in as the page comes: how many colours has the link, frame by frame?
for e in firefox chromium webkit; do timed node "$LAB/pub/look.mjs" --engine=$e "--before=${AT[$e-before]}" "--after=${AT[$e-after]}" --out="$LAB/results/look" "--only=a mouse rests" 2>&1; done
for e in firefox webkit chromium; do left 1060 && timed node "$LAB/pub/film.mjs" --engine=$e "--site=${AT[$e-after]}" --out="$LAB/results/film" --name=after --goes=$([ $e = firefox ] && echo 8 || echo 6) 2>&1; done
rm -rf "$LAB"/results/film/films; du -sh "$LAB/results"; true

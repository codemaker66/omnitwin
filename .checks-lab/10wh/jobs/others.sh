#!/usr/bin/env bash
# The same three ways filmed in Chrome and Firefox, on a phone and a computer; then the first paint of the words and of the photograph on slow lines, a first visit and a second one, in turns.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"; source "$LAB/pub/round.sh"
browsers_in chromium firefox webkit & c=$!
trials || exit 1; wait $c || exit 1; up chromium firefox
pids=(); for w in "${WAYS[@]}"; do film chromium $w 1 --sizes=phone,desk --kinds=taken --goes=12 & pids+=($!); done; wait "${pids[@]}"; say chromium; tally chromium
# Firefox: the page's script alone is held back, and the typefaces are not, or it does not show the first screen.
pids=(); for w in "${WAYS[@]}"; do film firefox $w 1 --sizes=phone,desk --kinds=taken --goes=12 --fonts=free "--hold=$(basename "$(ls "$LAB/build/$w"/assets/RoomsHomePage-*.js | head -1)")" & pids+=($!); done; wait "${pids[@]}"; say firefox; tally firefox
echo "127.0.0.1 site.localhost api.localhost" | sudo tee -a /etc/hosts > /dev/null; wire_local || exit 1
declare -A H2=([A]=5760 [E]=5764 [F]=5768)
for v in A E F; do
  within lab node "$LAB/bench/site.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port="${H2[$v]}" --api=3626 --rtt=0 > "$LAB/logs/site-$v.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/site-$v.log" && break; sleep 0.25; done; grep -q '"ready":true' "$LAB/logs/site-$v.log" || { cat "$LAB/logs/site-$v.log"; exit 1; }
done
ask() { wire lab $(line_for $2) && timed within lab node "$LAB/pub/ask.mjs" --engine=$1 --goes=$3 --line=$2 "A=https://site.localhost:${H2[A]}" "E=https://site.localhost:${H2[E]}" "F=https://site.localhost:${H2[F]}"; }
ask webkit phone 9; left 780 && ask webkit oldphone 5; left 780 && ask chromium phone 5; left 840 && ask firefox phone 5
du -sh "$LAB/results"; true

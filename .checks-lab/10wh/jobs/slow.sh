#!/usr/bin/env bash
# The second visit on a computer, one go at a time so that nothing else runs on the machine (everything comes out of the browser's own store, so the line does not matter); a computer with 9 Mbit/s, somebody who looks for four seconds before each step. Before and after the change.
# Then how often the building's model comes down the line in Chromium, Firefox and WebKit, counted by the host: the change, and the same change with the fetched file left to the browser's own store.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
# The order turns from go to go, so that each version has each other as its neighbour.
turned() { [ $(( $1 % 2 )) = 0 ] && echo "after before" || echo "before after"; }
{ for go in 1 2 3 4 5 6 7 8; do for v in $(turned $go); do line $v middle $go "--bad=visits --steps=1"; done; done; } | timed goes 1 650
# One more pair with the browser's own trace, to see where the time goes should the change come later. A trace costs time itself, so it is kept away from the pairs above.
{ for v in after before; do line $v middle 9 "--bad=visits --steps=1 --trace"; done; } | timed goes 1 760
mkdir -p "$LAB/results/traced"; mv "$LAB"/results/middle-*-visits-9* "$LAB/results/traced/"
{ for go in 1 2 3 4 5; do for v in $(turned $go); do line $v narrow $go "--steps=6 --stay=4000"; done; done; } | timed goes 2 980
node "$LAB/sum.mjs" "$LAB/results"
mkdir -p "$LAB/results/once"
(cd "$TENX_TREE" && timed timeout 300 pnpm --filter @omnitwin/web exec playwright install --with-deps firefox webkit > "$LAB/logs/browsers.log" 2>&1) || tail -5 "$LAB/logs/browsers.log"
built store || exit 1
for turn in "after 2" "store 1"; do read -r v go <<< "$turn"; for kind in chromium firefox webkit; do [ $(( $(date +%s) - BEGAN )) -lt 1170 ] || { echo "left out for time: $kind $v $go"; continue; }
  timeout 130 xvfb-run --auto-servernum node "$LAB/once.mjs" --as=$v --site="${PORT[$v]}" --kind=$kind --go=$go || echo "stopped: $v $kind $go"; done; done

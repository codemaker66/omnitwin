#!/usr/bin/env bash
# The same filmed in Chrome and Firefox.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/round.sh"
browsers_in chromium firefox & c=$!
trials || exit 1; wait $c || exit 1; up chromium firefox
pids=(); for w in "${WAYS[@]}"; do film chromium $w 1 --sizes=phone,desk --kinds=taken --goes=12 & pids+=($!); done; wait "${pids[@]}"; say chromium; tally chromium
# Firefox: the page's script alone is held back, and the typefaces are not, or it does not show the first screen.
pids=(); for w in "${WAYS[@]}"; do b=$w; [ $w = H ] && b=G; film firefox $w 1 --sizes=phone,desk --kinds=taken --goes=12 --fonts=free "--hold=$(basename "$(ls "$LAB/build/$b"/assets/RoomsHomePage-*.js | head -1)")" & pids+=($!); done; wait "${pids[@]}"; say firefox; tally firefox
du -sh "$LAB/results"; true

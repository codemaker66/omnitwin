#!/usr/bin/env bash
# The page takes the first screen's place in Safari's engine, filmed in turns, four ways side by side. How often is the photograph missing from a frame?
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/still.sh"
browsers_in chromium webkit & c=$!
trials || exit 1; wait $c || exit 1; up webkit
for r in 1 2 3 4 5 6; do left 960 || break; pids=(); for w in "${WAYS[@]}"; do film webkit $w $r --sizes=phone --kinds=taken --goes=12 & pids+=($!); done; wait "${pids[@]}"; say "round $r"; done
tally webkit; du -sh "$LAB/results"; true

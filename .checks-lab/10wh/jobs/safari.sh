#!/usr/bin/env bash
# The page takes the first screen's place in Safari's engine, filmed in turns, three ways side by side, on a phone and a computer. How often is the photograph missing from a frame?
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/round.sh"
browsers_in chromium webkit & c=$!
trials || exit 1; wait $c || exit 1; up webkit
for r in 1 2 3 4 5 6 7 8; do left 720 || break; s=phone; [ $((r % 2)) = 0 ] && s=desk
  pids=(); for w in "${WAYS[@]}"; do film webkit $w $r --sizes=$s --kinds=taken --goes=12 & pids+=($!); done; wait "${pids[@]}"; say "round $r, $s"; done
tally webkit; du -sh "$LAB/results"; true

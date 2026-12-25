#!/usr/bin/env bash
# The tour on a computer, in turns: today (before), the change (after), and the change with the building's model asked for as today (model). A slow, a middling and an office line; the arrow key held down; a line that breaks or hangs.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after model; do built $v || exit 1; done
pictures || exit 1
timed node "$LAB/order-of-host.mjs" 5811 127.0.0.1:5900 9700; timed node "$LAB/order-of-host.mjs" 5811 twin.venviewer.com:443 9710
{ for v in before after model; do line $v narrow 1 --bad=cut; done; for v in before after; do line $v narrow 1 --bad=hang; done; } | timed goes 2 1050
{ for go in 1 2 3 4 5; do for v in before after model; do line $v narrow $go; line $v middle $go --steps=6; done
  for v in before after; do line $v office $go "$([ $go = 1 ] && echo --again)"; [ $go -le 3 ] && line $v office $go --held; done; done; } | timed goes 2 1090
line after office 9 "--shots --big --steps=3" | timed goes 1 1150
node "$LAB/sum.mjs" "$LAB/results"

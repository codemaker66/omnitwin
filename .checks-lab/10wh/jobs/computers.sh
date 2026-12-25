#!/usr/bin/env bash
# The tour on a computer, in turns: today (before), the change (after), and the change without its waiting for the building's model and for decoding ahead (order). A slow, a middling and an office line; the arrow key held down; a line that breaks or hangs.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
echo "the narrow line itself:"; node "$LAB/proxy-test.mjs" "$LAB/narrow.mjs"
for v in before after order; do built $v || exit 1; done
pictures || exit 1
timed node "$LAB/order-of-host.mjs" 5811 127.0.0.1:5900 9700 1; timed node "$LAB/order-of-host.mjs" 5811 twin.venviewer.com:443 9710 2
{ for v in before after; do line $v narrow 1 --bad=cut; line $v narrow 1 --bad=hang; done; } | timed goes 2 1100
{ for go in 1 2 3 4 5; do for v in before after order; do line $v narrow $go; line $v middle $go; done; done; } | timed goes 2 780
{ for go in 1 2 3 4 5; do for v in before after; do line $v office $go "$([ $go = 1 ] && echo --again)"; [ $go -le 3 ] && line $v office $go --held; done; done; } | timed goes 1 1100
{ for v in before after; do line $v office 9 "--shots --big --steps=3"; done; } | timed goes 2 1160
node "$LAB/sum.mjs" "$LAB/results"

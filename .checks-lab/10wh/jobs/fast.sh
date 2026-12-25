#!/usr/bin/env bash
# The tour on a computer with a middling and an office line, in turns, before and after the change, every step begun with a key: somebody who looks for four seconds before each step, and somebody in a hurry; a second visit.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5; do for v in before after; do line $v middle $go "--steps=6 --stay=4000"; line $v middle $go --bad=rush; line $v office $go "--stay=4000 $([ $go -le 3 ] && echo --again)"; line $v office $go --bad=rush; done; done; } | timed goes 2 1090
node "$LAB/sum.mjs" "$LAB/results"

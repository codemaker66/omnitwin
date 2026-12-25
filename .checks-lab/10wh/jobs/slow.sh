#!/usr/bin/env bash
# The tour on a computer with a slow line, in turns, before and after the change, every step begun with a key: somebody who looks for four seconds before each step, and somebody in a hurry; the model as early as on today's tour; then what goes wrong.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after model; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5; do for v in before after; do line $v narrow $go --stay=4000; line $v narrow $go --bad=rush; done; done
  for go in 1 2 3; do line model narrow $go --stay=4000; line model narrow $go --bad=rush; done
  for go in 1 2; do for v in before after; do for bad in cut hang modelcut modelpress; do line $v narrow $go --bad=$bad; done; done; done; } | timed goes 2 1090
node "$LAB/sum.mjs" "$LAB/results"

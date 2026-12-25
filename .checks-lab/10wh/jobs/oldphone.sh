#!/usr/bin/env bash
# The tour on an old phone with a weak line, in turns, before and after the change, every step begun with a key: somebody who looks for four seconds before each step, and somebody in a hurry.
# Then a third way: the neighbours' small previews before the view's own large picture; and a fourth: the nearest neighbour's large picture beside it.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after previews beside; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5; do for v in before after; do line $v oldphone $go "--steps=6 --stay=4000"; line $v oldphone $go --bad=rush; done; done
  for go in 1 2 3; do line previews oldphone $go --bad=rush; line previews oldphone $go "--steps=6 --stay=4000"; done
  for go in 1 2; do line beside oldphone $go "--steps=6 --stay=4000"; line beside oldphone $go --bad=rush; done; } | timed goes 2 1090
node "$LAB/sum.mjs" "$LAB/results"

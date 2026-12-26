#!/usr/bin/env bash
# An old phone, somebody who looks for four seconds before each step, and who presses Dollhouse after four seconds or at once; the dollhouse on a phone; and a phone whose line breaks in the middle of its first large picture. Before and after the change.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
# The order turns from go to go, so that each version has each other as its neighbour.
turned() { [ $(( $1 % 2 )) = 0 ] && echo "after before" || echo "before after"; }
{ for go in 1 2 3 4 5; do for v in $(turned $go); do line $v oldphone $go "--steps=6 --stay=4000"; line $v oldphone $go "--bad=dollhouse --stay=4000"; line $v phone $go --bad=dollhouse; line $v phone $go "--bad=dollhouse --stay=4000"; [ $go -le 3 ] && line $v oldphone $go --bad=dollhouse; done; done
  for go in 1 2; do for v in $(turned $go); do line $v phone $go --bad=cut; done; done; } | timed goes 2 1140
node "$LAB/sum.mjs" "$LAB/results"

#!/usr/bin/env bash
# The tour on a phone, in turns, before and after the change, every step begun with a key: somebody who looks for four seconds before each step, somebody in a hurry, a second visit; then what goes wrong.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after previews; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5; do for v in before after; do line $v phone $go "--stay=4000 $([ $go -le 3 ] && echo --again)"; line $v phone $go --bad=rush; done; done
  for v in before after; do for bad in cut hang modelpress; do line $v phone 1 --bad=$bad; done; done
  for go in 1 2 3; do line previews phone $go --stay=4000; line previews phone $go --bad=rush; done; } | timed goes 2 1060
{ for v in before after; do line $v phone 1 --bad=portal; done; line after phone 1 --bad=missing; } | timed goes 1 1120
node "$LAB/sum.mjs" "$LAB/results"

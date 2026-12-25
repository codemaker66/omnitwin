#!/usr/bin/env bash
# The tour on phones before and after the change, in turns: a line that breaks, hangs or answers with a sign-in page, a missing picture; an old phone on a weak line and a phone; somebody who does not wait.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after inturn; do built $v || exit 1; done
pictures || exit 1
{ for v in before after; do line $v phone 1 --bad=cut; line $v phone 1 --bad=hang; done; } | timed goes 2 1050
{ for v in before after; do line $v phone 1 --bad=portal; done; line after phone 1 --bad=missing; } | timed goes 1 1050
{ for go in 1 2 3 4 5; do for v in before after; do line $v phone $go "$([ $go = 1 ] && echo --again)"; line $v oldphone $go --steps=6; done
  line inturn oldphone $go --steps=0; line inturn phone $go --steps=0; [ $go -le 2 ] && for v in before after; do line $v phone $go --bad=rush; done; done; } | timed goes 2 1090
line after phone 9 "--shots --steps=3" | timed goes 1 1150
node "$LAB/sum.mjs" "$LAB/results"

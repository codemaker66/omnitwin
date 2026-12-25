#!/usr/bin/env bash
# The public tour on narrow lines: today, the change, and the change with one thing done otherwise.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after early drop arrive model; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3; do
  for v in before after early drop arrive; do line $v phone $go; done
  for v in before after early drop arrive; do line $v oldphone $go --steps=4; done
  for v in before after drop arrive model; do line $v narrow $go; done
done; } | timed goes 3 1020
node "$LAB/sum.mjs" "$LAB/results"

#!/usr/bin/env bash
# The second visit on all five lines, before and after the change: the page again out of the browser's own store, in a new tab when the line is quiet, and in a browser that was closed and started again. The order turns from go to go, so that each version has each other as its neighbour.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5; do A="before after"; [ $((go % 2)) = 0 ] && A="after before"; for l in phone office oldphone middle narrow; do for v in $A; do line $v $l $go "--bad=visits --steps=1"; done; done; done; } | timed goes 2 1000
{ for v in before after; do line $v phone 9 "--bad=visits --steps=1 --trace"; done; } | timed goes 1 1130
ls -la "$LAB/results" | grep -c trace

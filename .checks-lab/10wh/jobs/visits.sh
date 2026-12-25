#!/usr/bin/env bash
# The second visit, in turns, before and after the change: everything out of the browser's own store. On a phone and in an office; one go of each with the browser's own trace.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4; do for v in before after; do line $v phone $go --bad=visits; line $v office $go --bad=visits; done; done; } | timed goes 2 900
{ for v in before after; do line $v phone 9 "--bad=visits --trace"; line $v office 9 "--bad=visits --trace"; done; } | timed goes 1 1100
ls -la "$LAB/results" | grep trace

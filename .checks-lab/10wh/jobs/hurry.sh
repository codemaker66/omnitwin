#!/usr/bin/env bash
# In a hurry on a computer with 50 and 25 Mbit/s, ten goes each in turns: before the change, after it, and with the decoding ahead going on while the visitor walks.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after goeson; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5 6 7 8 9 10; do for v in before after goeson; do line $v office $go --bad=rush; done; if [ $go -le 6 ]; then for v in before after goeson; do line $v middle $go --bad=rush; done; fi; done; } | timed goes 2 1100

#!/usr/bin/env bash
# In a hurry on a computer with 25 and 50 Mbit/s: before the change; after it; and to tell its last two parts apart, without both, with the decoding ahead going on while the visitor walks, and with the building's model at low priority. Then Dollhouse is pressed. The order turns from go to go. And the same on 9 Mbit/s.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
V=(before after e9 goeson quiet); for v in "${V[@]}"; do built $v || exit 1; done
pictures || exit 1
{ for go in 1 2 3 4 5 6 7 8 9 10; do for l in middle office narrow; do for k in 0 1 2 3 4; do v="${V[$(( (k * (1 + go % 4) + go) % 5 ))]}"
  case $v in before|after) [ $l = narrow ] && [ $go -gt 5 ] && continue;; *) { [ $l = narrow ] || [ $go -gt 4 ]; } && continue;; esac; line $v $l $go "--bad=rush --press"; done; done; done; } | timed goes 2 1140

#!/usr/bin/env bash
# The dollhouse on a computer with 9, 25 and 50 Mbit/s, before and after the change: pressed as soon as something stands there, after looking at the sharp view for four seconds, and while the building's model is half here. Then on 25 Mbit/s somebody who looks for four seconds before each step, and, in a hurry, the change in a browser that does not know how to ask for the model at low priority.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after nopriority; do built $v || exit 1; done
pictures || exit 1
# Two goes at a time, the same visit before and after the change, begun together; which of the two is on which lane turns from go to go.
turned() { [ $(( $1 % 2 )) = 0 ] && echo "after before" || echo "before after"; }
both() { for v in $(turned $1); do line $v $2 $1 "$3"; done; }
half() { case $1 in narrow) echo 12000;; middle) echo 4700;; office) echo 3800;; esac; }
{ for go in 1 2 3 4 5; do for l in narrow middle office; do both $go $l --bad=dollhouse; both $go $l "--bad=dollhouse --stay=4000"; both $go $l "--bad=dollhouse --at=$(half $l)"; done
    both $go middle "--steps=4 --stay=4000"; [ $go -le 3 ] && for v in after nopriority; do line $v middle $go "--bad=rush --press"; done; done; } | timed pairs 1150
node "$LAB/sum.mjs" "$LAB/results"

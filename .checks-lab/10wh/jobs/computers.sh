#!/usr/bin/env bash
# The tour on a computer, in turns, before and after the change: a line that breaks two seconds into the building's model (also without the mend: bare), breaks in the view's own picture, hangs; then walks on a slow, a middling and an office line.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
for v in before after bare; do built $v || exit 1; done
pictures || exit 1
{ for v in before bare after; do line $v narrow 1 --bad=modelcut; line $v narrow 1 --bad=modelpress; done; for v in before after; do line $v narrow 2 --bad=modelcut; done; for v in before after; do line $v narrow 1 --bad=cut; line $v narrow 1 --bad=hang; done; } | timed goes 2 1050
{ for go in 1 2 3 4 5; do for v in before after; do line $v narrow $go; line $v middle $go --steps=6; line $v office $go "$([ $go = 1 ] && echo --again)"; done; done; } | timed goes 2 1090
node "$LAB/sum.mjs" "$LAB/results"

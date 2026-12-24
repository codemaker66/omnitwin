#!/usr/bin/env bash
# Opening, moving, undoing, typing, saving and resting in the planner, for 0 to 1,001 pieces.
HERE="$(cd "$(dirname "$0")" && pwd)"; source "$HERE/../lab.sh"; source "$HERE/../job-common.sh"; UNTIL=1260
begin
D="$LAB/build/base"
LIMIT=150 bench --label=smoke --plans=a2:22 --runs=1 --parts=open,act,rest --profile --dist="$D" --shot
LIMIT=$(LEFT) bench --label=wide --plans=a2:253,a2:1001,a2:495,a2:22,a2:0 --runs=3 --parts=open,act,rest --profile --dist="$D" --shot
[ "$(LEFT)" -gt 90 ] && LIMIT=$(LEFT) bench --label=hall --plans=a1:231,a1:0 --runs=2 --parts=open,act,rest --profile --dist="$D" --shot
true

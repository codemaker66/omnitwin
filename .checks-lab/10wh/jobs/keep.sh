#!/usr/bin/env bash
# What stays behind after ten visits to the planner, and the same work on a processor four times slower.
HERE="$(cd "$(dirname "$0")" && pwd)"; source "$HERE/../lab.sh"; source "$HERE/../job-common.sh"; UNTIL=1260
begin
D="$LAB/build/base"
LIMIT=400 bench --label=memory --plans=a2:253 --parts=memory --wait=30 --snapshot
LIMIT=300 bench --label=memory0 --plans=a2:0 --parts=memory --wait=30
[ "$(LEFT)" -gt 200 ] && LIMIT=$(LEFT) bench --label=slow --plans=a2:253,a2:22,a2:1001 --runs=1 --cpu=4 --parts=open,act --dist="$D"
true

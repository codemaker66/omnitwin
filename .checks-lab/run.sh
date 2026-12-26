#!/usr/bin/env bash
# T-1096: the project's own check of the whole change, as anybody runs it before a pull request: lint, types and the tests it touches.
set -uo pipefail
ROOT=$PWD; OUT=$ROOT/lab-out; LAB=$ROOT/.checks-lab; STARTED=$(date +%s); mkdir -p "$OUT"
BASE=$(tr -d '[:space:]' < "$LAB/base.txt")
git merge-base --is-ancestor "$BASE" HEAD || { echo "LAB wrong base: $BASE is not behind this tree"; exit 1; }
git update-ref refs/remotes/origin/master "$BASE" # check.sh compares with it
CHECK_SECONDS=1260 bash scripts/check.sh > "$OUT/check.log" 2>&1; code=$?
echo "LAB check.sh $code after $(( ($(date +%s) - STARTED) / 60 )) min"; sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/check.log" | grep -E '^(-- |Note|check\.sh| *Tests | *Test Files |  - )' | sed 's/^/LAB   /'
[ $code = 0 ] || tail -40 "$OUT/check.log" | sed 's/^/LAB   /'
exit $code

#!/usr/bin/env bash
# What the repository asks for before a pull request, on a machine of its own: scripts/check.sh, and every test of .github.
set -uo pipefail
OUT=$PWD/lab-out; mkdir -p "$OUT"; bad=0
CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; e=$?; echo "LAB check.sh ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || { bad=1; tail -60 "$OUT/check.log" | sed 's/^/LAB   /'; }
grep -aE "^-- |^Note: |^check.sh: |^  - |Tests  |Test Files " "$OUT/check.log" | sed -E 's/\x1b\[[0-9;]*m//g' | cut -c1-220 | sed 's/^/LAB /'
node --test --test-concurrency=4 .github/scripts/*.test.mjs .github/gpu/*.test.mjs > "$OUT/tooling.log" 2>&1; e=$?; echo "LAB the tests of .github ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || bad=1
grep -E "^# (tests|pass|fail|skipped)|^not ok" "$OUT/tooling.log" | sed 's/^/LAB /'
exit $bad

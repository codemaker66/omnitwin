#!/usr/bin/env bash
# The project's own checks before a pull request, on a machine of their own. What is red stays sealed; that something is red does not.
set -uo pipefail
mkdir -p out; bad=0
CHECK_SECONDS=1200 bash scripts/check.sh > out/check-sh.txt 2>&1; e=$?; echo "check.sh: exit $e"; [ $e -eq 0 ] || bad=1
grep -aE "^-- |^Note: |^check.sh: |^  - |Tests  |Test Files " out/check-sh.txt | sed -E 's/\x1b\[[0-9;]*m//g' | cut -c1-200
node --test --test-concurrency=4 .github/scripts/*.test.mjs .github/gpu/*.test.mjs > out/tooling.txt 2>&1; e=$?; echo "all tests of .github: exit $e"; [ $e -eq 0 ] || bad=1
grep -E "^# (tests|pass|fail|skipped)|^not ok" out/tooling.txt
bash .github/fuzz-lab/seal.sh checksh out
exit $bad

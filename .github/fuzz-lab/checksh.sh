#!/usr/bin/env bash
# The project's own checks before a pull request, on a machine of their own.
set -uo pipefail
mkdir -p out
CHECK_SECONDS=1200 bash scripts/check.sh > out/check-sh.txt 2>&1; echo "check.sh: exit $?"
grep -aE "^-- |^Note: |^check.sh: |^  - " out/check-sh.txt | cut -c1-200
node --test .github/gpu/reconcile-browser.test.mjs > out/reconcile.txt 2>&1; echo "browser inventory tests: exit $?"
bash .github/fuzz-lab/seal.sh checksh out

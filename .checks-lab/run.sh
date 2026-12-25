#!/usr/bin/env bash
# check: what the repository asks for before a pull request, and every test of .github. browser-N: the browser cases that came or
# changed since the whole suite last ran against the app built once, run as this branch's CI runs them.
set -uo pipefail
OUT=$PWD/lab-out; mkdir -p "$OUT"; bad=0
if [ "$1" = check ]; then
  CHECK_SECONDS=1200 bash scripts/check.sh > "$OUT/check.log" 2>&1; e=$?; echo "LAB check.sh ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || { bad=1; tail -60 "$OUT/check.log" | sed 's/^/LAB   /'; }
  grep -aE "^-- |^Note: |^check.sh: |^  - |Tests  |Test Files " "$OUT/check.log" | sed -E 's/\x1b\[[0-9;]*m//g' | cut -c1-220 | sed 's/^/LAB /'
  node --test --test-concurrency=4 .github/scripts/*.test.mjs .github/gpu/*.test.mjs > "$OUT/tooling.log" 2>&1; e=$?; echo "LAB the tests of .github ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || bad=1
  grep -E "^# (tests|pass|fail|skipped)|^not ok" "$OUT/tooling.log" | sed 's/^/LAB /'
  exit $bad
fi
n=${1#browser-}
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build.log" 2>&1; e=$?; echo "LAB build ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || { tail -30 "$OUT/build.log" | sed 's/^/LAB   /'; exit 1; }
{ cat .github/gpu/gpu-tests.txt; echo; cat .github/gpu/built-site-tests.txt; } > "$RUNNER_TEMP/not-cpu-tests.txt"
specs=$(sed 's|^|e2e/|; s|$|.spec.ts|' .checks-lab/specs.txt)
E2E_WEB_SERVER=built E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm --filter @omnitwin/web exec playwright test $specs --test-list-invert="$RUNNER_TEMP/not-cpu-tests.txt" --shard="$n/3" --retries=0 --update-snapshots=none --reporter=list > "$OUT/browser.log" 2>&1; e=$?
echo "LAB browser cases $n of 3 ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || bad=1
sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g' "$OUT/browser.log" | grep -aE "^ +(✘|x) |^ +[0-9]+ (passed|failed|flaky|skipped|did not run)" | cut -c1-220 | sed 's/^/LAB /'
[ $bad -eq 0 ] || { mkdir -p "$OUT/results"; cp -r packages/web/test-results/. "$OUT/results/" 2>/dev/null; }
exit $bad

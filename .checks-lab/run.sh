#!/usr/bin/env bash
# The navigation cases in the app built once and on the development server, three times each, with no second try; then types and lint of the cases.
set -uo pipefail
OUT=$PWD/lab-out; mkdir -p "$OUT"; bad=0
strip() { sed -E 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1" | grep -aE "^ +(✓|✘|x) .*first file|^ +[0-9]+ (passed|failed|flaky|skipped|did not run)" | cut -c1-220 | sed 's/^/LAB /'; }
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development > "$OUT/build.log" 2>&1; e=$?; echo "LAB build ended with $e after ${SECONDS}s"; [ $e -eq 0 ] || exit 1
E2E_WEB_SERVER=built E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm --filter @omnitwin/web exec playwright test e2e/navigation.spec.ts --repeat-each=3 --retries=0 --update-snapshots=none --reporter=list > "$OUT/built.log" 2>&1; e=$?
echo "LAB in the built app: $e after ${SECONDS}s"; [ $e -eq 0 ] || bad=1; strip "$OUT/built.log"
E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm --filter @omnitwin/web exec playwright test e2e/navigation.spec.ts --repeat-each=3 --retries=0 --update-snapshots=none --reporter=list > "$OUT/served.log" 2>&1; e=$?
echo "LAB on the development server: $e after ${SECONDS}s"; [ $e -eq 0 ] || bad=1; strip "$OUT/served.log"
pnpm --filter @omnitwin/web exec eslint e2e/navigation.spec.ts > "$OUT/lint.log" 2>&1; e=$?; echo "LAB lint: $e after ${SECONDS}s"; [ $e -eq 0 ] || { bad=1; tail -20 "$OUT/lint.log" | sed 's/^/LAB   /'; }
pnpm --filter @omnitwin/web typecheck > "$OUT/types.log" 2>&1; e=$?; echo "LAB types: $e after ${SECONDS}s"; [ $e -eq 0 ] || { bad=1; tail -20 "$OUT/types.log" | sed 's/^/LAB   /'; }
[ $bad -eq 0 ] || { mkdir -p "$OUT/results"; cp -r packages/web/test-results/. "$OUT/results/" 2>/dev/null; }
exit $bad

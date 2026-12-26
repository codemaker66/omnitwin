#!/usr/bin/env bash
# The finished change once more: the web app built as CI builds it with its size limits, the queue in that build beside the one that was measured, every test of the tour, its browser cases on the built app, and the project's own checks.
export CHECK_SECONDS=900
source "$(dirname "$0")/../lab.sh"
failed=0; WEB="$TENX_TREE/packages/web"; cd "$TENX_TREE" || exit 1
echo "the tour's files here:"; git ls-files -s packages/web/src/twin | git hash-object --stdin; git rev-parse HEAD:packages/web/src/twin/neighbour-warm.ts
VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck timed pnpm --filter @omnitwin/web build > "$LAB/logs/web-build.log" 2>&1 || { failed=1; tail -20 "$LAB/logs/web-build.log"; }
grep "ms, status" "$LAB/logs/web-build.log"; ls -l "$WEB"/dist/assets | grep -E "TwinPage" | awk '{print $5, $9}'
echo "=== the queue in this build beside the one measured on a graphics card"; (cd "$WEB" && node "$LAB/same.cjs" dist/assets/TwinPage-*.js "$LAB/card-run-queue.js") || failed=1
tests() { timed pnpm --filter @omnitwin/web exec vitest run "$@" 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "FAIL|×|Test Files|Tests |Unhandled|AssertionError|status [0-9]" | tail -30; return "${PIPESTATUS[0]}"; }
echo "=== the size limits"; REQUIRE_WEB_DIST=1 VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck tests src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts || failed=1
echo "=== every test of the tour"; tests src/twin || failed=1
timed chromium_in || exit 1
( cd "$WEB" || exit 1; unset CI; bad=0
  timed pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$LAB/logs/built-for-cases.log" 2>&1 || { bad=1; tail -20 "$LAB/logs/built-for-cases.log"; }
  # Drawing is done by the processor here, so the limits on frame times mean nothing and are lifted for this run only; the limits on pictures and bytes stay as they are.
  export TWIN_ORBIT_P95_MS=100000 TWIN_HOP_LONG_TASK_MS=100000 TWIN_ORBIT_MAX_SUSTAINED_STALL=100000 E2E_PORT=5198 E2E_WEB_SERVER=built
  played() { PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB/results/$1.txt" timed timeout "$2" xvfb-run --auto-servernum npx playwright test "${@:3}" --workers=1 --retries=0 --update-snapshots=none --reporter=json > "$LAB/logs/$1.log" 2>&1; local s=$?; tail -1 "$LAB/logs/$1.log" | grep "status" | cut -c1-40; node "$LAB/specs.mjs" "$LAB/results/$1.txt"; return $s; }
  echo "=== the tour in a browser: walk, tour, small screens, its kept pictures"; played behaviour 420 twin-walk twin-tour twin-tour-responsive twin-visual || bad=1
  echo "=== pictures and bytes"; played perf 200 twin-performance -g "arrival|hop" || bad=1
  E2E_START_SERVER=false npx playwright test e2e/twin-walk.spec.ts --list --project=chromium --update-snapshots=none --reporter=json > "$LAB/results/twin-walk-list.txt"; sha256sum "$LAB/results/twin-walk-list.txt" | cut -c1-64
  exit $bad ) || failed=1
git status --short | head -5
timed change_alone || exit 1
timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
[ $failed -eq 0 ] && echo "ALL OF IT passed (read the notes of check.sh above: they say what it left to CI)" || echo "SOMETHING FAILED"
exit $failed

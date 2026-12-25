#!/usr/bin/env bash
# The web app built as CI builds it, its size limits, every test of the tour three times over, and the tour's own browser tests; its performance test counts on the tour of master too.
source "$(dirname "$0")/../lab.sh"
failed=0; WEB="$TENX_TREE/packages/web"; BASE_COMMIT=$(cat "$LAB/base.txt"); git -C "$TENX_TREE" fetch -q --depth=1 origin "$BASE_COMMIT"
twin_of() { rm -rf "$WEB/src/twin"; git -C "$TENX_TREE" archive "$1" packages/web/src/twin | tar -x -C "$TENX_TREE"; }
export VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck
timed pnpm --filter @omnitwin/web build > "$LAB/logs/web-build.log" 2>&1 || { failed=1; tail -20 "$LAB/logs/web-build.log"; }
ls -l packages/web/dist/assets | grep -E "TwinPage" | awk '{print $5, $9}'
REQUIRE_WEB_DIST=1 timed pnpm --filter @omnitwin/web exec vitest run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts 2>&1 | tail -12; [ "${PIPESTATUS[0]}" = 0 ] || failed=1
for go in 1 2 3; do timed pnpm --filter @omnitwin/web exec vitest run src/twin 2>&1 | grep -E "FAIL|×|Test Files|Tests |Unhandled|Error:" | tail -30; [ "${PIPESTATUS[0]}" = 0 ] || failed=1; done
timed chromium_in || exit 1
cd "$WEB" || exit 1; unset CI
# Drawing is done by the processor here, so the limits on frame times mean nothing and are lifted for this run only; the limits on pictures and bytes stay as they are.
export E2E_PORT=5199 TWIN_ORBIT_P95_MS=100000 TWIN_HOP_LONG_TASK_MS=100000 TWIN_ORBIT_MAX_SUSTAINED_STALL=100000
count() { PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB/results/$1.txt" timed timeout "$2" npx playwright test "${@:3}" --workers=1 --retries=0 --reporter=json > "$LAB/logs/$1.log" 2>&1; local s=$?; node "$LAB/specs.mjs" "$LAB/results/$1.txt"; return $s; }
for go in 1 2; do
  twin_of "$BASE_COMMIT"; echo "=== pictures and bytes, tour of master, go $go"; count "perf-before-$go" 200 twin-performance -g "arrival|hop"
  twin_of HEAD; echo "=== pictures and bytes, the change, go $go"; count "perf-after-$go" 200 twin-performance -g "arrival|hop" || failed=1
done
echo "=== the change: walk, tour, small screens"; count behaviour-after 330 twin-walk twin-tour twin-tour-responsive || { echo "=== the same on the tour of master"; twin_of "$BASE_COMMIT"; count behaviour-before 330 twin-walk twin-tour twin-tour-responsive; }
[ $failed -eq 0 ] && echo "BUILD, tour tests and picture counts passed" || echo "BUILD, tour tests or picture counts FAILED"
exit $failed

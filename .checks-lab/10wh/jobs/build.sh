#!/usr/bin/env bash
# The web app built as CI builds it, its size limits, every test of the tour three times over, each part of the change taken out (a test must go red), and the tour's own browser tests; its performance test counts on the tour of master too.
source "$(dirname "$0")/../lab.sh"
began=$(date +%s); left() { [ $(( $(date +%s) - began )) -lt "$1" ]; }
failed=0; WEB="$TENX_TREE/packages/web"; BASE_COMMIT=$(cat "$LAB/base.txt"); git -C "$TENX_TREE" fetch -q --depth=1 origin "$BASE_COMMIT"
twin_of() { rm -rf "$WEB/src/twin"; git -C "$TENX_TREE" archive "$1" packages/web/src/twin | tar -x -C "$TENX_TREE"; }
export VITE_CLERK_PUBLISHABLE_KEY=pk_live_localbuildcheck
timed pnpm --filter @omnitwin/web build > "$LAB/logs/web-build.log" 2>&1 || { failed=1; tail -20 "$LAB/logs/web-build.log"; }
ls -l packages/web/dist/assets | grep -E "TwinPage" | awk '{print $5, $9}'
REQUIRE_WEB_DIST=1 timed pnpm --filter @omnitwin/web exec vitest run src/__tests__/twin-chunk-budget.test.ts src/__tests__/public-copy-sweep.test.ts src/__tests__/hud-chunk-isolation.test.ts 2>&1 | tail -12; [ "${PIPESTATUS[0]}" = 0 ] || failed=1
tests() { timed pnpm --filter @omnitwin/web exec vitest run "$@" 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -E "FAIL|×|Test Files|Tests |Unhandled|AssertionError" | sort -u | tail -30; return "${PIPESTATUS[0]}"; }
for go in 1 2 3; do tests src/twin || failed=1; done
for part in ahead-goes-on ahead-turned-round model-as-urgent-as-a-picture model-left-to-the-browsers-store file-kept-after-it-was-no-model file-kept-in-the-walk-after-it-was-read model-again-on-coming-back model-fetched-beside-its-loader model-handed-to-another-manager model-black-in-the-middle-of-a-step file-kept-when-the-page-is-left model-goes-on-when-the-page-is-left dollhouse-asks-beside-the-model-under-way hover-asks-beside-the-model-under-way model-asked-for-again-after-the-dollhouse missing-model-put-up lost-model-put-up old-failure-told warms-in-the-dollhouse put-up-anew-in-the-plan says-nothing-on-the-first-wait words-flash words-flash-after-an-old-failure words-stay-when-it-stands-there words-in-the-walk put-up-anew-when-it-comes focus-lost walk-asks-for-ever; do twin_of HEAD; echo "=== taken out: $part"; node "$LAB/variant.mjs" "$WEB" $part || { failed=1; continue; }; tests src/twin/__tests__/TwinViewer.line.test.tsx src/twin/__tests__/mesh-bytes.test.ts src/twin/__tests__/ParallaxStage.arrival.test.tsx && { echo "NO TEST WENT RED"; failed=1; }; done; twin_of HEAD
timed chromium_in || exit 1
cd "$WEB" || exit 1; unset CI VITE_CLERK_PUBLISHABLE_KEY
# CI's browser cases open the app built once and served as files, so the runs of the change do too. The gate with a graphics card plays the tour's performance test against the development server, so the two countings of pictures stay there, and so do the parts taken out and the tour of master, which would need a build each.
twin_of HEAD; git -C "$TENX_TREE" diff --stat HEAD -- packages/web/src packages/web/e2e
timed pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$LAB/logs/built-for-cases.log" 2>&1 || { failed=1; tail -20 "$LAB/logs/built-for-cases.log"; }
# As CI plays them: with a display, because the tour is drawn through the system's OpenGL.
# Drawing is done by the processor here, so the limits on frame times mean nothing and are lifted for this run only; the limits on pictures and bytes stay as they are.
export TWIN_ORBIT_P95_MS=100000 TWIN_HOP_LONG_TASK_MS=100000 TWIN_ORBIT_MAX_SUSTAINED_STALL=100000
# Two addresses, so that a run can never meet the other server: count = the development server, built = the app built above.
played() { PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB/results/$1.txt" timed timeout "$2" xvfb-run --auto-servernum npx playwright test "${@:3}" --workers=1 --retries=0 --update-snapshots=none --reporter=json > "$LAB/logs/$1.log" 2>&1; local s=$?; node "$LAB/specs.mjs" "$LAB/results/$1.txt"; return $s; }
count() { E2E_PORT=5199 played "$@"; }; built() { E2E_PORT=5198 E2E_WEB_SERVER=built played "$@"; }
echo "=== the lost model in a browser, the change, three times"; built lost-after 220 twin-walk -g "building model" --repeat-each=3 || failed=1
for part in bare old-failure-told; do twin_of HEAD; node "$LAB/variant.mjs" "$WEB" $part; echo "=== the same, taken out: $part"; count "lost-$part" 150 twin-walk -g "building model" && { echo "THE CASE DID NOT GO RED"; failed=1; }; done; twin_of HEAD
echo "=== pictures and bytes, tour of master"; twin_of "$BASE_COMMIT"; count perf-before 330 twin-performance -g "arrival|hop" --repeat-each=2
twin_of HEAD; echo "=== pictures and bytes, the change"; count perf-after 330 twin-performance -g "arrival|hop" --repeat-each=2 || failed=1
echo "=== the same on the built app, once"; built perf-after-built 200 twin-performance -g "arrival|hop" || failed=1
if left 900; then
echo "=== does the first drag meet a neighbour's picture on its way to the card? (for information: without a graphics card it says little) the change, then master"; count look-after 120 twin-performance -g "looking around" --repeat-each=3
twin_of "$BASE_COMMIT"; count look-before 120 twin-performance -g "looking around" --repeat-each=3; twin_of HEAD
fi
echo "=== the change: walk, tour, small screens, its pictures"; built behaviour-after 420 twin-walk twin-tour twin-tour-responsive twin-visual || failed=1
E2E_START_SERVER=false npx playwright test e2e/twin-walk.spec.ts --list --project=chromium --update-snapshots=none --reporter=json > "$LAB/results/twin-walk-list.txt"; sha256sum "$LAB/results/twin-walk-list.txt" | cut -c1-64
[ $failed -eq 0 ] && echo "BUILD, tour tests and picture counts passed" || echo "BUILD, tour tests or picture counts FAILED"
exit $failed

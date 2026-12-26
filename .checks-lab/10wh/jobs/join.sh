#!/usr/bin/env bash
# The join of the front door's first screen with the change that keeps the files' names over a release: types, the tests that both touch, what the build makes of both, and the looks once more.
source "$(dirname "$0")/../lab.sh"
export PW_TEST_SCREENSHOT_NO_FONTS_READY=1 CI=true
failed=0
(timed chromium_in) & c=$!
joined() { git -C "$TENX_TREE" apply --whitespace=nowarn "$LAB/join.patch" && (cd "$TENX_TREE" && pnpm --filter @omnitwin/types build > "$LAB/logs/types-join.log" 2>&1); }
timed second_tree alone alone.patch || exit 1
timed second_tree restyled restyled.patch || exit 1
timed joined || exit 1
cd "$TENX_TREE/packages/web" || exit 1
build() { (cd "$1/packages/web" && node "$LAB/bench/build-site.mjs" --out="$LAB/build/$2" "--release=$3"); }
(timed build "$TENX_TREE" one release-one && timed build "$TENX_TREE" two release-two) & a=$!
(timed build "$TREES/alone" alone release-one && timed build "$TREES/restyled" restyled release-one) & b=$!
wait $a || exit 1; wait $b || exit 1; wait $c || exit 1
node "$LAB/pub/join/facts.mjs" "$LAB/build/one" "$LAB/build/two" "$LAB/build/alone" "$LAB/build/restyled" || failed=1
timed pnpm typecheck || failed=1
go() { local name=$1; shift; "$@" > "$LAB/logs/$name.log" 2>&1; local s=$?; grep -E "✗|×|FAIL|Error:|Test Files|Tests |✓ +[0-9]|✘|^ +[0-9]+ (passed|failed|skipped|flaky)" "$LAB/logs/$name.log" | cut -c1-240 | head -60; return $s; }
timed go tests pnpm exec vitest run front-door RoomsHomePage RouteArrival route-documents home-route-preload shared-chunk page-release bundle-splitting client-surface-contrast first-file-fails planner-boot-prefetch startup-guardrails app-frame vite-config-env sspp-performance-budget || failed=1
cp -al "$LAB/build/one" dist && REQUIRE_WEB_DIST=1 timed go built pnpm exec vitest run hud-chunk-isolation public-copy-sweep twin-chunk-budget || failed=1
rm -rf dist
E2E_WARM_UP=1 timed go own pnpm exec playwright test front-door-first-screen --retries=0 --reporter=list || failed=1
for v in alone:5700 one:5701; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/${v%:*}" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=${v#*:} > "$LAB/logs/hold-${v%:*}.log" 2>&1 & done
sleep 1; timed node "$LAB/pub/join/look.mjs" --engine=chromium --before=http://localhost:5700 --after=http://localhost:5701 --out="$LAB/results/look" --only=look: || failed=1
[ $failed = 0 ] && echo "JOIN all passed (the looks are to be read)" || echo "JOIN FAILED"
exit $failed

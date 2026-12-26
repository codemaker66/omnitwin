#!/usr/bin/env bash
# The same four ways in Chrome and Firefox, on a phone and a computer; then the way that stays on top with its unit file, types, lint and browser case.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/still.sh"
browsers_in chromium firefox & c=$!
trials || exit 1; wait $c || exit 1; up chromium firefox
for e in chromium firefox; do pids=(); for w in "${WAYS[@]}"; do film $e $w 1 --sizes=phone,desk --kinds=taken --goes=12 & pids+=($!); done; wait "${pids[@]}"; say "$e"; tally $e; done
cd "$TREES/top/packages/web" || exit 1; failed=0
plain() { sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/$1.log" | grep -E "${2:-✗|×|FAIL|Error|error|Test Files|Tests |✘|passed|failed|Expected|Received|^ *[-+] +\"}" | cut -c1-260 | head -60; }
env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run --maxWorkers=2 src/pages/__tests__/front-door-first-screen.test.tsx src/pages/__tests__/RoomsHomePage.test.tsx src/lib/__tests__/home-route-preload-plugin.test.ts > "$LAB/logs/unit.log" 2>&1 & u=$!
pnpm typecheck > "$LAB/logs/types.log" 2>&1 & t=$!
pnpm exec eslint src/lib/front-door-block.ts src/pages/__tests__/front-door-first-screen.test.tsx e2e/front-door-first-screen.spec.ts src/lib/__tests__/home-route-preload-plugin.test.ts > "$LAB/logs/lint.log" 2>&1 & l=$!
wait $u && echo "TOP unit: green" || { echo "TOP unit: RED"; failed=1; }; plain unit
wait $l && echo "TOP lint: green" || { echo "TOP lint: RED"; failed=1; cut -c1-240 "$LAB/logs/lint.log"; }
wait $t && echo "TOP types: green" || { echo "TOP types: RED"; failed=1; plain types "error"; }
export CI=true; pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$LAB/logs/for-cases.log" 2>&1 || { tail -30 "$LAB/logs/for-cases.log"; exit 1; }
E2E_WEB_SERVER=built xvfb-run --auto-servernum pnpm exec playwright test front-door-first-screen --repeat-each=5 --retries=0 --reporter=list > "$LAB/logs/own.log" 2>&1 && echo "TOP case, five times: green" || { echo "TOP case: RED"; failed=1; }; plain own
xvfb-run --auto-servernum pnpm exec playwright test front-door-first-screen --retries=0 --reporter=list > "$LAB/logs/own-dev.log" 2>&1 && echo "TOP case on the development server: green" || { echo "TOP case on the development server: RED"; failed=1; }; plain own-dev
cp -r test-results "$LAB/results/" 2>/dev/null; exit $failed

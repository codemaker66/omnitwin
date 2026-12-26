#!/usr/bin/env bash
# The project's own checks on this change; the box with the tour's messages on a phone, before and after, at five sizes; and the browser tests of the other pages whose pictures are kept.
export CHECK_SECONDS=1020
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
failed=0
timed chromium_in || exit 1
for v in before after; do built $v || exit 1; done
pictures || exit 1
twin_of HEAD; git -C "$TENX_TREE" status --short | head -5
timed change_alone || exit 1
timed env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD bash scripts/check.sh || failed=1
for v in before after; do echo "=== the box with the messages, $v"; timed timeout 260 node "$LAB/box.mjs" "${PORT[$v]}" 5900 5901 "$v"; mkdir -p "$LAB/results/$v"; mv "$LAB"/results/box-*.png "$LAB/results/$v/"; done
echo "=== the other pages whose pictures are kept, played as CI plays them: on the app built once. Drawing is done by the processor here, so the limits on frame times mean nothing and are lifted for this run only."
export FRAME_BUDGET_PASS_P95_MS=100000 FRAME_BUDGET_MAX_SUSTAINED=100000 E2E_PORT=5198; cd "$WEB" || exit 1; unset CI VITE_CLERK_PUBLISHABLE_KEY
timed pnpm exec vite build --config e2e/vite.built.config.ts --mode development > "$LAB/logs/built-for-cases.log" 2>&1 || { failed=1; tail -20 "$LAB/logs/built-for-cases.log"; }
E2E_WEB_SERVER=built PLAYWRIGHT_JSON_OUTPUT_NAME="$LAB/results/kept.txt" timed timeout 420 xvfb-run --auto-servernum npx playwright test dashboard-state-visual operational-state-visual public-acquisition-visual --workers=2 --retries=0 --update-snapshots=none --reporter=json > "$LAB/logs/kept.log" 2>&1 || failed=1
node "$LAB/specs.mjs" "$LAB/results/kept.txt"
[ $failed -eq 0 ] && echo "CHECKS all passed (read the notes of check.sh above: they say what it left to CI)" || echo "CHECKS FAILED"
exit $failed

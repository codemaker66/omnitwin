#!/usr/bin/env bash
# The event-day board of an event in two rooms in a real browser on a computer and two phones, and the browser cases that already open that board.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
node .checks-lab/look.mjs || exit 8
cd packages/web || exit 8
E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/zz-look-rooms.spec.ts e2e/button-action-audit.spec.ts e2e/event-day-offline.spec.ts e2e/floor-work-its-author.spec.ts e2e/mission-control.spec.ts --reporter=list --retries=0
came=$?
rm -f e2e/zz-look-rooms.spec.ts
exit $came

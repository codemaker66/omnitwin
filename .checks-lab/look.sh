#!/usr/bin/env bash
# The changed pages in a real browser on a computer and a phone, and the browser cases that already open them.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
node .checks-lab/look.mjs || exit 8
cd packages/web || exit 8
E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/zz-look-hold.spec.ts e2e/zz-look-handoff.spec.ts e2e/enquiries-hand-offs.spec.ts e2e/diary-timetable.spec.ts e2e/ops-handoff-print.spec.ts --reporter=list --retries=0
came=$?
rm -f e2e/zz-look-hold.spec.ts e2e/zz-look-handoff.spec.ts
exit $came

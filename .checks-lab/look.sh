#!/usr/bin/env bash
# The changed pages in a real browser on a computer and a phone, and the browser cases that already open them.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
node .checks-lab/look.mjs || exit 8
cd packages/web || exit 8
E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/zz-look-mission.spec.ts e2e/zz-look-reviews.spec.ts e2e/mission-control.spec.ts e2e/reviews-desk.spec.ts e2e/staff-review.spec.ts e2e/living-timetable-slot.spec.ts e2e/living-timetable-three-identities.spec.ts --reporter=list --retries=0
came=$?
rm -f e2e/zz-look-mission.spec.ts e2e/zz-look-reviews.spec.ts
exit $came

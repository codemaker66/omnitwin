#!/usr/bin/env bash
# The changed board and the event layouts page in a real browser on a computer and two phones, and the browser cases that already open it.
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
node .checks-lab/look.mjs || exit 8
cd packages/web || exit 8
E2E_WARM_UP=1 xvfb-run --auto-servernum pnpm exec playwright test e2e/zz-look-passes.spec.ts e2e/zz-look-architect.spec.ts e2e/mission-control.spec.ts --reporter=list --retries=0
came=$?
rm -f e2e/zz-look-passes.spec.ts e2e/zz-look-architect.spec.ts
exit $came

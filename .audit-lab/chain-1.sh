#!/usr/bin/env bash
# The setup sheet's link back from the alert that says its checks now count on no event, chain 1: the sheet's cases
# on the changed code, once whole and three times more, with the other sheet suites beside them; then the web
# typecheck and the web package's own lint command whole. Every step exits 0.
set -u
. .audit-lab/lib.sh
CASES=src/pages/__tests__/HallkeeperPage.scope-moved.test.tsx
T=src/pages/__tests__
lab_note "the change: every step exits 0"
lab_step cases-whole-file - packages/web npx vitest run --reporter=verbose "$CASES"
lab_step cases-three-more-times - packages/web bash -c 'for n in 1 2 3; do npx vitest run "$0" || exit 1; done' "$CASES"
lab_step sheet-suites-beside - packages/web npx vitest run --reporter=verbose "$T/HallkeeperPage.test.tsx" "$T/HallkeeperPage.offline-queue.test.tsx" "$T/HallkeeperPage.release.test.tsx" src/components/hallkeeper/__tests__/InteractiveFloorPlan.test.tsx src/components/auth/__tests__/SetupSheetRoute.test.tsx src/components/auth/__tests__/GuardedPagePreload.test.tsx
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint - . pnpm --filter @omnitwin/web lint

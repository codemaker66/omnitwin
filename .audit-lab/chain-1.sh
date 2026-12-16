#!/usr/bin/env bash
# The public tour answers the keyboard and keeps what a guest typed: chain 1, the change itself. The changed test
# files case by case, and again in another order; every test under the tour's folder; the web typecheck; eslint on
# every changed file.
set -u
. .audit-lab/lib.sh
T=src/twin/__tests__
TESTS="$T/TravelControls.test.tsx $T/WalkControls.test.ts $T/tour-keys.test.ts $T/TwinEnquiryModal.test.tsx $T/TwinViewerControls.test.tsx $T/DollhouseStage.test.tsx $T/travel-route.test.ts src/twin/measure/__tests__/MeasureLayer.test.tsx src/twin/shell/__tests__/RoomSelector.test.tsx src/lib/__tests__/use-focus-trap.test.tsx"
W=packages/web/src/twin
SOURCES="$W/tour-keys.ts $W/enquiry-draft.ts $W/TravelControls.tsx $W/WalkControls.tsx $W/TwinEnquiryModal.tsx $W/TwinViewerControls.tsx $W/TwinViewer.tsx $W/DollhouseStage.tsx $W/travel-route.ts $W/measure/MeasureLayer.tsx $W/shell/RoomSelector.tsx packages/web/src/lib/use-focus-trap.ts"
CHANGED_TESTS=""
for f in $TESTS; do CHANGED_TESTS="$CHANGED_TESTS packages/web/$f"; done

lab_note "the change: every step exits 0"
lab_step changed-tests-case-by-case - packages/web npx vitest run --reporter=verbose $TESTS
lab_step changed-tests-in-another-order - packages/web npx vitest run --reporter=verbose --sequence.shuffle --sequence.seed=20261216 $TESTS
lab_step every-test-of-the-tour - packages/web npx vitest run src/twin
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - . npx eslint $SOURCES $CHANGED_TESTS

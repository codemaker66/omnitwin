#!/usr/bin/env bash
# The tape's new and edited cases and the suites beside them, on the candidate (every step exits 0), three times
# over; then the same cases on the default branch's two tape files (every step after the escape must fail, each
# on the case named for it).
set -u
. .audit-lab/lib.sh
BEFORE=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
S=packages/web/src
NEW="src/__tests__/public-claim-guard.test.ts src/components/__tests__/MeasurementTool.label.test.tsx src/lib/__tests__/measurement.test.ts src/components/editor/cockpit/__tests__/v1-copy-guard.test.tsx"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-tape - packages/web npx vitest run src/components/__tests__/TapeMeasure.test.ts src/lib/__tests__/guideline.test.ts src/stores/__tests__/measurement-store.test.ts src/stores/__tests__/guideline-store.test.ts src/stores/__tests__/tool-store.test.ts src/components/__tests__/Toolbar.test.ts src/lib/__tests__/planner-keymap.test.tsx src/components/editor/cockpit/__tests__/ToolPill.test.tsx src/components/planner-chrome/__tests__/placement-line.test.tsx src/components/planner-hud/__tests__/hud-room.test.tsx
lab_step cases-beside-the-scene - packages/web npx vitest run src/components/editor/__tests__/PlannerScene.test.tsx src/components/editor/__tests__/PlannerScene.recorded-hall.test.tsx src/components/editor/__tests__/PlannerScene.surveyed-room.test.tsx src/components/editor/__tests__/PlannerSceneLighting.test.tsx src/components/editor/cockpit/__tests__/banned-verdicts.test.tsx

lab_note "the escape: the default branch's guard over its own tape files passes, though the tape names an exit width (exits 0)"
lab_old "$BEFORE" $S/__tests__/public-claim-guard.test.ts $S/components/MeasurementTool.tsx $S/lib/measurement.ts
lab_step escape-before - packages/web npx vitest run src/__tests__/public-claim-guard.test.ts

lab_note "the default branch's tape files (${BEFORE:0:9}) under the new cases: every step must fail, on the case named"
lab_old "$BEFORE" $S/components/MeasurementTool.tsx $S/lib/measurement.ts
lab_step guard-finds-the-exit-words-before - packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "finds no verdict"
lab_old "$BEFORE" $S/components/MeasurementTool.tsx $S/lib/measurement.ts
lab_step tape-speaks-more-than-its-length-before - packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "shows and speaks its length"
lab_old "$BEFORE" $S/components/MeasurementTool.tsx $S/lib/measurement.ts
lab_step tape-looks-by-its-length-before - packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx -t "looks the same whatever its length"
lab_old "$BEFORE" $S/lib/measurement.ts
lab_step library-holds-a-threshold-before - packages/web npx vitest run src/lib/__tests__/measurement.test.ts -t "never a threshold"

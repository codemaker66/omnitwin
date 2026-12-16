#!/usr/bin/env bash
# The tape's and the hall's cases and the suites beside every file this round changes, three ways: on the candidate
# (every step exits 0); on the sources of d6550e07c, the pushed head, the files named taken as they were there
# (steps marked must-fail fail on the case named); and on the candidate with one fault planted for each repair
# (every step must fail). Then the hall as built under three's own raycast, written down.
set -u
. .audit-lab/lib.sh
BEFORE=d6550e07c7e4047d5efe3543c47038ccf961e981
S=packages/web/src
OLD_TAPE="$S/lib/measure-pick.ts $S/lib/raycast-gate.ts $S/components/PlacedFurniture.tsx $S/components/meshes/crafted/crafted-slugs.ts $S/components/MeasurementTool.tsx"
NEW="src/lib/__tests__/measure-pick.test.tsx src/lib/__tests__/measure-pick-round-pieces.test.tsx src/components/__tests__/PlacedFurniture.nameplates.test.tsx src/components/grand-hall/__tests__/hall-cut-raycast.test.ts src/__tests__/blueprint-status-ask.test.tsx"

lab_note "the candidate: every step exits 0"
lab_step changed-cases - packages/web npx vitest run $NEW
lab_step changed-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-tape - packages/web npx vitest run src/components/__tests__/MeasurementTool.surface.test.tsx src/components/__tests__/MeasurementTool.hand.test.tsx src/components/__tests__/TapeMeasure.test.ts src/lib/__tests__/raycast-gate.test.ts src/lib/__tests__/guideline.test.ts src/lib/__tests__/measurement.test.ts src/components/__tests__/PlacedFurniture src/__tests__/PlacedFurniture.test.ts src/components/editor/__tests__/InstancedFurnitureLayer src/components/editor/__tests__/FurnitureMotion src/components/__tests__/SelectionSystem src/components/__tests__/PlacementGhost src/lib/__tests__/furniture-selection-outline.test.ts
lab_step cases-beside-the-crafted-pieces - packages/web npx vitest run src/components/meshes/crafted src/lib/set-down
lab_step cases-beside-the-2d-view - packages/web npx vitest run src/__tests__/blueprint-from-store.test.tsx src/__tests__/blueprint-demo-keys.test.tsx src/components/truth/__tests__/TruthModeIndicator.test.tsx src/__tests__/public-claim-guard.test.ts src/__tests__/house-tokens.test.ts src/lib/blueprint/__tests__
lab_step cases-beside-the-hall - packages/web npx vitest run src/components/grand-hall src/components/editor/__tests__/PlannerScene.recorded-hall.test.tsx src/components/__tests__/GrandHallRoom.test.tsx

lab_note "the sources of ${BEFORE:0:9} under this round's cases"
lab_old "$BEFORE" $OLD_TAPE
lab_step flares-before-must-fail - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "flare"
lab_old "$BEFORE" $OLD_TAPE
lab_step covered-poseurs-before-must-fail - packages/web npx vitest run src/lib/__tests__/measure-pick-round-pieces.test.tsx -t "poseur-table-white|poseur-table-black"
lab_old "$BEFORE" $OLD_TAPE
lab_step every-round-piece-before - packages/web npx vitest run src/lib/__tests__/measure-pick-round-pieces.test.tsx
lab_old "$BEFORE" $OLD_TAPE
lab_step round-cases-before - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "real planner scene"

lab_note "one fault planted for each repair: every step must fail"
lab_step unflagged-fault tape-surface-unflagged packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "real planner scene"
lab_step box-again-fault round-box-measured-again packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "under its box's corner"
lab_step unturned-fault tape-surface-unturned packages/web npx vitest run src/lib/__tests__/measure-pick-round-pieces.test.tsx
lab_step unscaled-fault tape-surface-unscaled packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx src/lib/__tests__/measure-pick-round-pieces.test.tsx -t "scaled clothed round|every ray lands"
lab_step cover-left-out-fault poseur-cover-left-out packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "flare"
lab_step hall-every-hit-fault hall-raycast-keeps-every-hit packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "Room pose"

lab_note "the hall as built from its Room pose under three's own raycast and under the cuts, written down: it exits 0"
lab_probe zz-lab-hall-three-raycast.test.ts $S/components/grand-hall/__tests__/zz-lab-hall-three-raycast.test.ts
lab_step hall-three-raycast-numbers - packages/web npx vitest run src/components/grand-hall/__tests__/zz-lab-hall-three-raycast.test.ts
[ -f "$LAB_OUT/notes/hall-three-raycast.jsonl" ] && lab_note "$(tail -n 1 "$LAB_OUT/notes/hall-three-raycast.jsonl")"

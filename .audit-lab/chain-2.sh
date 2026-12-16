#!/usr/bin/env bash
# The branch's new and edited cases and the suites beside every file it changes, three ways: on the candidate
# (every step exits 0); on the pushed head's sources, the files named taken as they were there (steps marked
# must-pass exit 0, steps marked must-fail fail on the case named); and on the candidate with one fault planted
# for each rule (every step must fail). Then the hall as built under the planner's old raycast, written down.
set -u
. .audit-lab/lib.sh
BEFORE=45343e9b81910387907eb28f6d5abf426e4f1b26
S=packages/web/src
OLD_TAPE="$S/lib/measure-pick.ts $S/lib/raycast-gate.ts $S/components/PlacedFurniture.tsx $S/components/MeasurementTool.tsx"
NEW="src/lib/__tests__/measure-pick.test.tsx src/components/__tests__/PlacedFurniture.nameplates.test.tsx src/__tests__/blueprint-status-ask.test.tsx src/__tests__/blueprint-from-store.test.tsx src/components/__tests__/MeasurementTool.hand.test.tsx src/components/grand-hall/__tests__/hall-cut-raycast.test.ts"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-tape - packages/web npx vitest run src/components/__tests__/MeasurementTool.surface.test.tsx src/components/__tests__/TapeMeasure.test.ts src/lib/__tests__/raycast-gate.test.ts src/lib/__tests__/guideline.test.ts src/lib/__tests__/measurement.test.ts src/stores/__tests__/guideline-store.test.ts src/stores/__tests__/measurement-store.test.ts src/components/__tests__/PlacedFurniture.fidelity.test.tsx src/components/__tests__/PlacedFurniture.generated-proxy.test.ts src/components/__tests__/PlacedFurniture.table-settings.test.tsx src/__tests__/PlacedFurniture.test.ts src/components/editor/__tests__/InstancedFurnitureLayer.editable.test.tsx src/components/editor/__tests__/FurnitureMotion.instanced.test.tsx src/components/__tests__/SelectionSystem.template-pick.test.tsx src/components/__tests__/PlacementGhost.pointer.test.tsx src/lib/__tests__/furniture-selection-outline.test.ts
lab_step cases-beside-the-crafted-slugs - packages/web npx vitest run src/components/meshes/crafted src/lib/set-down
lab_step cases-beside-the-2d-view - packages/web npx vitest run src/__tests__/blueprint-demo-keys.test.tsx src/components/truth/__tests__/TruthModeIndicator.test.tsx src/components/editor/cockpit/__tests__/banned-verdicts.test.tsx src/components/editor/cockpit/__tests__/EvidenceLensPanel.test.tsx src/__tests__/public-claim-guard.test.ts src/__tests__/house-tokens.test.ts src/lib/blueprint/__tests__
lab_step cases-beside-the-hall - packages/web npx vitest run src/components/grand-hall src/components/editor/__tests__/PlannerScene.recorded-hall.test.tsx src/components/__tests__/GrandHallRoom.test.tsx

lab_note "the pushed head's sources (${BEFORE:0:9}) under the new cases"
lab_old "$BEFORE" $OLD_TAPE
lab_step round-box-corner-before-must-fail - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "under its box's corner"
lab_old "$BEFORE" $OLD_TAPE
lab_step tops-skirt-and-edge-before-must-pass - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "inside its circle|turned trestle|white-clothed round's skirt|bare round's edge band"
lab_old "$BEFORE" $OLD_TAPE
lab_step clothed-corner-before-must-fail - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "box corner, clear of its cloth"
lab_old "$BEFORE" $OLD_TAPE
lab_step under-a-bare-top-before-must-fail - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "under a bare round's top"
lab_old "$BEFORE" $OLD_TAPE
lab_step nameplate-takes-the-tape-before-must-fail - packages/web npx vitest run src/components/__tests__/PlacedFurniture.nameplates.test.tsx -t "no surface for the tape"
lab_old "$BEFORE" $S/pages/BlueprintPage.tsx
lab_step ask-hint-a-tooltip-before-must-fail - packages/web npx vitest run src/__tests__/blueprint-status-ask.test.tsx -t "says beside it"

lab_note "one fault planted for each rule: every step must fail"
lab_step side-never-met-fault round-side-never-met packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "white-clothed round's skirt|bare round's edge band"
lab_step box-met-whole-fault round-box-met-whole packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "real planner scene"
lab_step round-flag-fault round-piece-proxy-unflagged packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "under its box's corner"
lab_step every-box-round-fault every-pick-box-taken-round packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "turned trestle"
lab_step no-ray-fault measure-passes-no-ray packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "box corner, clear of its cloth"
lab_step bare-round-to-the-floor-fault bare-round-drawn-to-the-floor packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "under a bare round's top"
lab_step nameplate-flag-fault nameplate-unflagged packages/web npx vitest run src/components/__tests__/PlacedFurniture.nameplates.test.tsx -t "no surface for the tape"
lab_step not-measured-fault tape-ignores-not-measured packages/web npx vitest run src/components/__tests__/PlacedFurniture.nameplates.test.tsx -t "no surface for the tape"
lab_step ask-hint-fault ask-hint-only-a-tooltip packages/web npx vitest run src/__tests__/blueprint-status-ask.test.tsx -t "says beside it"
lab_step faint-ink-fault ask-hint-in-faint-ink packages/web npx vitest run src/__tests__/blueprint-status-ask.test.tsx -t "against the bar's paper"
lab_step faint-fallback-fault ask-fallback-in-faint-ink packages/web npx vitest run src/__tests__/blueprint-status-ask.test.tsx -t "no address to ask"
lab_step put-away-tape-fault t-tape-measures-while-put-away packages/web npx vitest run src/components/__tests__/MeasurementTool.hand.test.tsx -t "starts no guideline"
lab_step hall-every-hit-fault hall-raycast-keeps-every-hit packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "raycast under the cuts"
lab_step hall-corner-fault hall-corner-takes-its-own-cut packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "raycast under the cuts|walls' mask"
lab_step hall-ceiling-fault hall-ceiling-never-cut packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "raycast under the cuts"
lab_step hall-lintel-fault hall-lintel-rule-dropped packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "walls' mask"
lab_step hall-bay-fault hall-bay-rule-dropped packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "walls' mask"
lab_step bay-raycasts-swapped-fault hall-bay-raycasts-swapped packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "clears a cut bay for the walls"
lab_step cuts-read-once-fault hall-raycast-reads-the-cuts-once packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "reads the cuts at each cast"
lab_step wall-wiring-fault hall-wall-meshes-keep-three-raycast packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "is what GrandHallModel gives"
lab_step new-mesh-set-fault hall-new-mesh-set-keeps-three-raycast packages/web npx vitest run src/components/grand-hall/__tests__/hall-cut-raycast.test.ts -t "is what GrandHallModel gives"

lab_note "the hall as built under the planner's old raycast and under the cuts, written down: it exits 0"
lab_probe zz-lab-hall-three-raycast.test.ts $S/components/grand-hall/__tests__/zz-lab-hall-three-raycast.test.ts
lab_step hall-three-raycast-numbers - packages/web npx vitest run src/components/grand-hall/__tests__/zz-lab-hall-three-raycast.test.ts
[ -f "$LAB_OUT/notes/hall-three-raycast.jsonl" ] && lab_note "$(tail -n 1 "$LAB_OUT/notes/hall-three-raycast.jsonl")"

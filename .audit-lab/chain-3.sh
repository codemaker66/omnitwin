#!/usr/bin/env bash
# The new and edited cases and the suites beside them, three ways: on the candidate (every step exits 0); on
# the default branch's web sources, the files named taken as they were there (every step must fail, on the
# case named); and on the candidate with one fault planted for each rule (every step must fail).
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
S=packages/web/src
NEW="src/lib/__tests__/measure-pick.test.tsx src/components/__tests__/MeasurementTool.surface.test.tsx src/components/__tests__/MeasurementTool.hand.test.tsx src/components/__tests__/TapeMeasure.test.ts src/stores/__tests__/tool-store.test.ts src/__tests__/blueprint-from-store.test.tsx src/lib/blueprint/__tests__/geometry.test.ts src/__tests__/public-claim-guard.test.ts"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-tape - packages/web npx vitest run src/lib/__tests__/raycast-gate.test.ts src/lib/__tests__/guideline.test.ts src/lib/__tests__/measurement.test.ts src/lib/__tests__/room-floor.test.ts src/lib/__tests__/planner-interaction-floor.test.ts src/lib/__tests__/planner-keymap.test.tsx src/stores/__tests__/guideline-store.test.ts src/stores/__tests__/measurement-store.test.ts src/components/__tests__/PlacementGhost.pointer.test.tsx src/components/__tests__/PlacementGhost.chair-brush-floor.test.tsx src/components/__tests__/SelectionSystem.template-pick.test.tsx src/components/__tests__/PlacedFurniture.fidelity.test.tsx src/components/__tests__/PlacedFurniture.generated-proxy.test.ts src/components/__tests__/PlacedFurniture.nameplates.test.tsx src/components/__tests__/PlacedFurniture.table-settings.test.tsx src/components/editor/__tests__/InstancedFurnitureLayer.editable.test.tsx src/components/editor/__tests__/FurnitureMotion.instanced.test.tsx
lab_step cases-beside-the-stand-in - packages/web npx vitest run src/components/__tests__/SurfaceVisibilityGroup.test.ts src/components/__tests__/GrandHallOrnaments.merge.test.tsx src/components/__tests__/BrickWall.gesture.test.tsx src/components/__tests__/BrickWall.click-plane.test.tsx src/components/__tests__/GrandHallRoom.test.tsx src/components/editor/__tests__/RoomMesh.shell.test.tsx
lab_step cases-beside-the-2d-view - packages/web npx vitest run src/__tests__/blueprint-demo-keys.test.tsx src/lib/blueprint/__tests__/adapt.test.ts src/lib/blueprint/__tests__/reducer.test.ts src/components/editor/__tests__/ObjectNotePanel.test.tsx src/components/editor/cockpit/__tests__/banned-verdicts.test.tsx src/components/editor/cockpit/__tests__/EvidenceLensPanel.test.tsx src/components/editor/cockpit/__tests__/FlowLensPanel.test.tsx

lab_note "the default branch's web sources (${BEFORE:0:9}) under the new cases: every step must fail"
lab_old "$BEFORE" $S/components/MeasurementTool.tsx $S/components/TapeMeasure.tsx
lab_step tape-lands-on-lines-before - packages/web npx vitest run src/components/__tests__/MeasurementTool.surface.test.tsx
lab_old "$BEFORE" $S/stores/tool-store.ts
lab_step tape-keeps-the-hand-before - packages/web npx vitest run src/components/__tests__/MeasurementTool.hand.test.tsx
lab_old "$BEFORE" $S/stores/tool-store.ts
lab_step tape-keeps-the-hand-store-before - packages/web npx vitest run src/stores/__tests__/tool-store.test.ts -t "taking up"
lab_old "$BEFORE" $S/components/PlacedFurniture.tsx
lab_step tape-through-the-table-before - packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "real planner scene"
lab_old "$BEFORE" $S/stores/tool-store.ts
lab_step taken-piece-leaves-the-tape-up-before - packages/web npx vitest run src/components/__tests__/MeasurementTool.hand.test.tsx -t "with a tape up"
lab_old "$BEFORE" $S/lib/guideline.ts
lab_step guideline-spans-the-bounds-before - packages/web npx vitest run src/components/__tests__/TapeMeasure.test.ts -t "in a shaped room"
lab_old "$BEFORE" $S/pages/BlueprintPage.tsx $S/lib/blueprint/geometry.ts $S/lib/blueprint/types.ts
lab_step exits-look-clear-before - packages/web npx vitest run src/__tests__/blueprint-from-store.test.tsx src/lib/blueprint/__tests__/geometry.test.ts -t "verdict on the exits"
lab_old "$BEFORE" $S/pages/BlueprintPage.tsx
lab_step verdict-guard-before - packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "finds no verdict"
lab_old "$BEFORE" $S/pages/BlueprintPage.tsx
lab_step note-to-the-first-table-before - packages/web npx vitest run src/__tests__/blueprint-from-store.test.tsx -t "a note typed in 2D"

lab_note "one fault planted for each rule: every step must fail"
lab_step lines-fault tape-takes-lines-as-surfaces packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx src/components/__tests__/MeasurementTool.surface.test.tsx
lab_step hidden-fault tape-takes-hidden-meshes packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx src/components/__tests__/MeasurementTool.surface.test.tsx -t "hidden|pick box|faded|taken off"
lab_step floor-fault interaction-floor-refused packages/web npx vitest run src/components/__tests__/MeasurementTool.surface.test.tsx -t "captured room"
lab_step stand-in-fault stand-in-meshes-unflagged packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx -t "while the stand-in draws them"
lab_step wall-fault t-tape-takes-hidden-walls packages/web npx vitest run src/components/__tests__/MeasurementTool.surface.test.tsx src/lib/__tests__/measure-pick.test.tsx -t "faded wall|past a hidden wall"
lab_step measure-hand-fault measure-keeps-the-hand packages/web npx vitest run src/components/__tests__/MeasurementTool.hand.test.tsx -t "Measure puts the piece down"
lab_step t-tape-hand-fault t-tape-keeps-the-hand packages/web npx vitest run src/components/__tests__/MeasurementTool.hand.test.tsx -t "the T tape puts the piece down"
lab_step pick-box-fault instanced-pick-box-unflagged packages/web npx vitest run src/lib/__tests__/measure-pick.test.tsx src/components/__tests__/MeasurementTool.surface.test.tsx -t "real planner scene|instanced layer draws"
lab_step taken-piece-fault taken-piece-leaves-the-tape-up packages/web npx vitest run src/components/__tests__/MeasurementTool.hand.test.tsx src/stores/__tests__/tool-store.test.ts -t "with a tape up|a piece taken into the hand"
lab_step guideline-fault guideline-spans-the-bounds packages/web npx vitest run src/components/__tests__/TapeMeasure.test.ts -t "in a shaped room"
lab_step exits-fault exits-read-looks-clear packages/web npx vitest run src/__tests__/blueprint-from-store.test.tsx -t "verdict on the exits"
lab_step exits-guard-fault exits-read-looks-clear packages/web npx vitest run src/__tests__/public-claim-guard.test.ts -t "finds no verdict"
lab_step note-fault flat-view-pick-leaves-the-shared-selection packages/web npx vitest run src/__tests__/blueprint-from-store.test.tsx -t "a note typed in 2D"

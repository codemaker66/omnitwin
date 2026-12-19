#!/usr/bin/env bash
# The round-piece cases, the new case that holds the tape's copy of a round piece to the instanced layer's slot,
# and the suites beside the files this round touches (the tape, the furniture, the selection). On the candidate
# every step exits 0; with each fault planted the step must fail on the case named.
set -u
. .audit-lab/lib.sh
NEW="src/lib/__tests__/measure-pick-round-pieces.test.tsx src/lib/__tests__/measure-pick.test.tsx"

lab_note "the candidate: every step exits 0"
lab_step round-piece-cases - packages/web npx vitest run $NEW
lab_step round-piece-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-selection - packages/web npx vitest run src/components/__tests__/SelectionSystem src/components/__tests__/PlacementGhost src/lib/__tests__/raycast-gate.test.ts src/lib/__tests__/furniture-selection-outline.test.ts src/components/__tests__/CameraRig.test.ts
lab_step cases-beside-the-furniture - packages/web npx vitest run src/components/__tests__/PlacedFurniture src/__tests__/PlacedFurniture.test.ts src/components/editor/__tests__/InstancedFurnitureLayer src/components/editor/__tests__/FurnitureMotion src/components/__tests__/MeasurementTool src/components/__tests__/TapeMeasure.test.ts src/components/meshes/crafted

lab_note "one fault planted for each part of where the copy stands: every step must fail"
lab_step misplaced-fault tape-surface-misplaced packages/web npx vitest run src/lib/__tests__/measure-pick-round-pieces.test.tsx -t "instanced layer draws it"
lab_step unturned-fault tape-surface-unturned packages/web npx vitest run src/lib/__tests__/measure-pick-round-pieces.test.tsx -t "instanced layer draws it"
lab_step unscaled-fault tape-surface-unscaled packages/web npx vitest run src/lib/__tests__/measure-pick-round-pieces.test.tsx -t "instanced layer draws it"

lab_note "the measuring suites of the default branch, on the merged tree: every step exits 0"
lab_step measuring-suites - packages/web npx vitest run src/components/__tests__/MeasurementTool.label.test.tsx src/components/__tests__/TapeMeasure.test.ts src/lib/__tests__/measurement.test.ts src/observability/__tests__/measurement-choice.test.ts src/stores/__tests__/measurement-store.test.ts

#!/usr/bin/env bash
# The new and edited cases (once, then three times over), the opening show's whole suite and the suites beside
# it, and the look of shows that already came to rest, compared with the sources before the change. Every step
# exits 0.
set -u
. .audit-lab/lib.sh
BEFORE=ff4d8b1d526130a67fd7456c891ce19c26a653f5
S=packages/web/src
NEW="src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx src/floor/assembly/__tests__/accio-every-piece.test.ts src/floor/assembly/__tests__/GrandAssembly.test.tsx src/components/__tests__/SelectionSystem.assembly.test.tsx src/floor/assembly/__tests__/show.test.ts"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step opening-show-suite - packages/web npx vitest run src/floor
lab_step selection-suites - packages/web npx vitest run src/components/__tests__/SelectionSystem src/lib/__tests__/touch-arbiter.test.ts
lab_step planner-scene-suites - packages/web npx vitest run src/components/editor/__tests__/PlannerScene src/components/planner-chrome/__tests__/placement-line.test.tsx src/components/planner-hud/__tests__/hud-room.test.tsx src/components/__tests__/CameraRig src/__tests__/EditorPage.arrival-curtain.test.tsx src/__tests__/TwinPage.test.tsx
lab_step present-and-saves-beside - packages/web npx vitest run src/components/editor/__tests__/planner-present.test.ts src/components/editor/__tests__/PlannerCommandDeck.test.tsx src/components/editor/cockpit/__tests__/HallPresent.test.tsx src/components/editor/__tests__/InstancedFurnitureLayer.editable.test.tsx src/stores/__tests__/editor-store-conflict-choice.test.ts src/stores/__tests__/editor-store-save-facts.test.ts src/__tests__/editor-bridge.test.ts src/__tests__/editor-bridge-autosave.test.ts src/__tests__/editor-roundtrip.test.ts

lab_note "the look: every pose, light, candle and camera value, tick by tick, of shows that already came to rest (the 180-seat dinner at two seeds and on a tall screen, the three rounds the browser case opens, a round of twelve against the window wall), on the candidate and on the sources before the change; the last step exits 0 only when every digest is the same"
mkdir -p "$LAB_OUT/notes"
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-candidate - packages/web env LAB_POSES="$LAB_OUT/notes/poses-candidate.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_old "$BEFORE" $S/floor/assembly/accio.ts $S/floor/assembly/engine.ts
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-before - packages/web env LAB_POSES="$LAB_OUT/notes/poses-before.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-same - . node .audit-lab/same-poses.mjs "$LAB_OUT/notes/poses-candidate.json" "$LAB_OUT/notes/poses-before.json"

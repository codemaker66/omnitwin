#!/usr/bin/env bash
# The new and edited cases (once, then three times over), the opening show's whole suite and the suites beside it;
# how far each piece goes into the hall's walls, written to the notes; and the look of every show compared tick by
# tick with the sources before the change. Every step exits 0.
set -u
. .audit-lab/lib.sh
BEFORE=ff4d8b1d526130a67fd7456c891ce19c26a653f5
S=packages/web/src
NEW="src/components/editor/__tests__/PlannerScene.assembly-code.test.tsx src/floor/assembly/__tests__/accio.test.ts src/floor/assembly/__tests__/accio-every-piece.test.ts src/floor/assembly/__tests__/GrandAssembly.test.tsx src/components/__tests__/SelectionSystem.assembly.test.tsx src/floor/assembly/__tests__/show.test.ts"
mkdir -p "$LAB_OUT/notes"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web env ASSEMBLY_WALL_DEPTHS="$LAB_OUT/notes/wall-depths" npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step opening-show-suite - packages/web npx vitest run src/floor
lab_step selection-suites - packages/web npx vitest run src/components/__tests__/SelectionSystem src/lib/__tests__/touch-arbiter.test.ts
lab_step planner-scene-suites - packages/web npx vitest run src/components/editor/__tests__/PlannerScene src/components/planner-chrome/__tests__/placement-line.test.tsx src/components/planner-hud/__tests__/hud-room.test.tsx src/components/__tests__/CameraRig src/__tests__/EditorPage.arrival-curtain.test.tsx src/__tests__/TwinPage.test.tsx
lab_step present-and-saves-beside - packages/web npx vitest run src/components/editor/__tests__/planner-present.test.ts src/components/editor/__tests__/PlannerCommandDeck.test.tsx src/components/editor/cockpit/__tests__/HallPresent.test.tsx src/components/editor/__tests__/InstancedFurnitureLayer.editable.test.tsx src/stores/__tests__/editor-store-conflict-choice.test.ts src/stores/__tests__/editor-store-save-facts.test.ts src/__tests__/editor-bridge.test.ts src/__tests__/editor-bridge-autosave.test.ts src/__tests__/editor-roundtrip.test.ts
lab_note "how far each piece goes into a wall and how sharply its speed changes coming down: one line per piece in the new-and-edited-cases log ('wall depths for'), and notes/wall-depths/<piece>.json; how far a piece coming down meets a landed neighbour by the window wall: its 'contact with a landed neighbour' line, and notes/wall-depths/contact-with-landed-neighbours.json"

lab_note "the look: every pose, light, candle and camera value, tick by tick, and the window and start the plan chose for each piece by the arches, of the 180-seat dinner (two seeds, a tall screen), the browser case's three rounds, a round against the window wall, a 6 ft trestle at the very edge of the rest tolerance before each arch (both sides, two seeds), and trestles and lecterns flush before the arches, alone and with the dinner (two seeds); the last step exits 0 only when every show that came to rest before has the same digest and windows, and every other show now comes to rest with the windows it always chose"
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-candidate - packages/web env LAB_POSES="$LAB_OUT/notes/poses-candidate.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_old "$BEFORE" $S/floor/assembly/accio.ts $S/floor/assembly/engine.ts
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-before - packages/web env LAB_POSES="$LAB_OUT/notes/poses-before.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-same - . node .audit-lab/same-poses.mjs "$LAB_OUT/notes/poses-candidate.json" "$LAB_OUT/notes/poses-before.json"
lab_note "the same probe with the trial flights let out of the limit (a planted fault): it says whether any choice of window or start would then differ from before; exit 1 means the rule is held by the probe, exit 0 that no show here meets it"
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-trial-fault trial-flights-let-out-of-the-limit packages/web env LAB_POSES="$LAB_OUT/notes/poses-trial-fault.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-trial-fault-same - . node .audit-lab/same-poses.mjs "$LAB_OUT/notes/poses-trial-fault.json" "$LAB_OUT/notes/poses-before.json"

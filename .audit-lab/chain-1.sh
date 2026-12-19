#!/usr/bin/env bash
# The new and edited cases (once, then three times over), the opening show's whole suite and the suites beside it;
# how far each piece goes into the hall's walls, written to the notes; and the look of every show compared tick by
# tick with the sources before the change. Every step exits 0 but the variant for the owner's decision, which is not
# judged, and the trial fault, which must exit 1.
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
lab_note "how far each piece goes into a wall and how sharply its speed changes coming down: one line per piece in the new-and-edited-cases log ('wall depths for'), and notes/wall-depths/<piece>.json; by the window wall, for each layout and seed, how far a piece coming down meets a landed neighbour, which pieces were let out of the limit and through which window, and how many starts the plan found no clear moment for: the 'contact with a landed neighbour' line, and notes/wall-depths/contact-with-landed-neighbours.json with what met in the air"

lab_note "the figures by the window wall, per layout and seed (the in-air case's four layouts at two seeds, and the dinner with trestles and lecterns before the arches at two seeds): starts the plan found no clear moment for, the show's length until every piece is at rest in seconds, and how far a piece coming down goes into a neighbour already standing in millimetres; for the plain dinners (two seeds and a tall screen) the count and the length only: a count above nought there means the default branch's own fallback (the earliest start) is exercised and the look step shows it unchanged, at nought that branch is held by reading only; the 'figures,' lines in its log, and notes/window-wall-figures.json"
lab_probe window-wall-figures.test.ts $S/floor/assembly/__tests__/zz-lab-window-wall-figures.test.ts
lab_step window-wall-figures - packages/web env FIGURES_OUT="$LAB_OUT/notes/window-wall-figures.json" npx vitest run src/floor/assembly/__tests__/zz-lab-window-wall-figures.test.ts
lab_note "a variant for the owner's decision, neither a fault nor the candidate, its exit not judged: pieces let out of the limit let go at 0.97 of their way across instead of 0.85; the same figures ('figures,' lines, notes/window-wall-figures-released-later.json) and the in-air case's lines ('contact with a landed neighbour', 'met in the air', notes/wall-depths-released-later/), to set beside the candidate's contact millimetres"
lab_probe window-wall-figures.test.ts $S/floor/assembly/__tests__/zz-lab-window-wall-figures.test.ts
lab_step released-later-variant let-out-pieces-released-later packages/web env FIGURES_OUT="$LAB_OUT/notes/window-wall-figures-released-later.json" ASSEMBLY_WALL_DEPTHS="$LAB_OUT/notes/wall-depths-released-later" npx vitest run src/floor/assembly/__tests__/zz-lab-window-wall-figures.test.ts src/floor/assembly/__tests__/accio.test.ts -t "gives the figures|where pieces let out of the window's limit stand by the window wall"

lab_note "the look: every pose, light, candle and camera value, tick by tick, and the window and start the plan chose for each piece by the arches, of the 180-seat dinner (two seeds, a tall screen), the browser case's three rounds, a round against the window wall, a 6 ft trestle at the very edge of the rest tolerance before each arch (both sides, two seeds), trestles and lecterns flush before the arches, alone and with the dinner (two seeds), a buffet line of five trestles passing the middle arch and two trestles joined before it (two seeds); show-poses-same exits 0 only when every show that came to rest before has the same digest and windows, and every other show now comes to rest; each probe log's 'starts the plan found no clear moment for' line gives that count for every show"
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-candidate - packages/web env LAB_POSES="$LAB_OUT/notes/poses-candidate.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_old "$BEFORE" $S/floor/assembly/accio.ts $S/floor/assembly/engine.ts
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-before - packages/web env LAB_POSES="$LAB_OUT/notes/poses-before.json" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-same - . node .audit-lab/same-poses.mjs "$LAB_OUT/notes/poses-candidate.json" "$LAB_OUT/notes/poses-before.json"
lab_note "the plan's trial flights keep to the limit: the probe run again exactly as the candidate, which must give every digest again (it exits 0), then with the trial flights let out of the limit (a planted fault), which must change the dinner with trestles and lecterns before the arches (it exits 1)"
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-again-exact - packages/web bash -c "env LAB_POSES=\"$LAB_OUT/notes/poses-again.json\" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts && node ../../.audit-lab/same-poses.mjs --exact \"$LAB_OUT/notes/poses-again.json\" \"$LAB_OUT/notes/poses-candidate.json\""
lab_probe show-poses.test.ts $S/floor/assembly/__tests__/zz-lab-show-poses.test.ts
lab_step show-poses-trial-fault trial-flights-let-out-of-the-limit packages/web bash -c "env LAB_POSES=\"$LAB_OUT/notes/poses-trial-fault.json\" npx vitest run src/floor/assembly/__tests__/zz-lab-show-poses.test.ts && node ../../.audit-lab/same-poses.mjs --exact \"$LAB_OUT/notes/poses-trial-fault.json\" \"$LAB_OUT/notes/poses-candidate.json\""

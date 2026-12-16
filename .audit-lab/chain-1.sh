#!/usr/bin/env bash
# The new and edited cases and the suites beside them, on the candidate (every step exits 0); then the new
# cases on the default branch's web sources, the files named taken as they were there (every step must fail,
# on the cases named in the note before it).
set -u
. .audit-lab/lib.sh
BEFORE=ff4d8b1d526130a67fd7456c891ce19c26a653f5
S=packages/web/src
NEW="src/components/__tests__/MarkupPersistence.test.tsx src/components/__tests__/CameraRig.glide-takeover.test.tsx src/components/__tests__/CameraReferenceComposer.test.tsx"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-camera - packages/web npx vitest run src/components/__tests__/CameraRig.test.ts src/components/__tests__/CameraRig.damping.test.tsx src/components/__tests__/CameraRig.flow-recovery.test.tsx src/components/__tests__/CameraRig.pan-bounds.test.tsx src/components/__tests__/CameraRig.showcase.test.tsx src/components/__tests__/BookmarkPanel.test.ts src/stores/__tests__/bookmark-store.test.ts src/components/editor/__tests__/PlannerCommandDeck.test.tsx src/components/editor/__tests__/PlannerScene.test.tsx src/components/editor/__tests__/PlannerScene.recorded-hall.test.tsx src/components/editor/__tests__/PlannerScene.surveyed-room.test.tsx src/__tests__/planner-keyboard-owner.test.ts
lab_step cases-beside-the-drawing-and-the-label - packages/web npx vitest run src/stores/__tests__/markup-store.test.ts src/stores/__tests__/markup-store-action-log.test.ts src/components/planner-hud/__tests__/hud-room.test.tsx src/stores/__tests__/camera-reference-store.test.ts src/stores/__tests__/placement-store.test.ts src/components/editor/__tests__/ObjectNotePanel.test.tsx src/components/__tests__/PlacedFurniture.nameplates.test.tsx src/components/__tests__/SelectionSystem.test.ts src/__tests__/App.test.tsx src/__tests__/localstorage-cap.test.ts

lab_note "the default branch's web sources (${BEFORE:0:9}) under the new cases: every step must fail"
lab_note "storage: exactly five fail, each on its own line: blocked site data, a refused read and a full store on the error screen being shown; the two cases on each layout keeping its own drawing on the drawing kept; the ordinary path passes"
lab_old "$BEFORE" $S/components/MarkupPersistence.tsx
lab_step refused-storage-before - packages/web npx vitest run src/components/__tests__/MarkupPersistence.test.tsx
lab_note "Exit POV: Exit POV once arrived, deleting the viewpoint, Exit POV in flight, the preview, the plain view chosen from a viewpoint and Present fail; the two Escape cases pass"
lab_old "$BEFORE" $S/components/CameraRig.tsx
lab_step exit-pov-before - packages/web npx vitest run src/components/__tests__/CameraRig.glide-takeover.test.tsx -t "leaving a saved viewpoint"
lab_note "the name: all three cases fail (the label is left empty; the gone piece's form closes)"
lab_old "$BEFORE" $S/components/CameraReferenceComposer.tsx
lab_step name-during-first-save-before - packages/web npx vitest run src/components/__tests__/CameraReferenceComposer.test.tsx -t "first save lands"

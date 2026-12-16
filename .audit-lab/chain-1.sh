#!/usr/bin/env bash
# The new and changed cases and the suites beside them, on the candidate (every step exits 0); then the new
# cases on the pushed head's web sources, the files named taken as they were there (every step must fail, on
# the cases named in the note before it).
set -u
. .audit-lab/lib.sh
PUSHED=59e662f6fc7612f9e91044945ffa5db29b3f5ba5
S=packages/web/src
NEW="src/components/__tests__/MarkupPersistence.test.tsx src/components/__tests__/CameraRig.glide-takeover.test.tsx src/components/__tests__/CameraReferenceComposer.test.tsx src/components/editor/__tests__/PlannerCommandDeck.test.tsx"

lab_note "the candidate: every step exits 0"
lab_step new-and-changed-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step cases-beside-the-camera - packages/web npx vitest run src/components/__tests__/CameraRig.test.ts src/components/__tests__/CameraRig.damping.test.tsx src/components/__tests__/CameraRig.flow-recovery.test.tsx src/components/__tests__/CameraRig.pan-bounds.test.tsx src/components/__tests__/CameraRig.showcase.test.tsx src/components/__tests__/BookmarkPanel.test.ts src/stores/__tests__/bookmark-store.test.ts src/components/editor/__tests__/PlannerScene.test.tsx src/components/editor/__tests__/PlannerScene.recorded-hall.test.tsx src/components/editor/__tests__/PlannerScene.surveyed-room.test.tsx src/__tests__/planner-keyboard-owner.test.ts
lab_step cases-beside-the-drawing-and-the-label - packages/web npx vitest run src/stores/__tests__/markup-store.test.ts src/stores/__tests__/markup-store-action-log.test.ts src/components/planner-hud/__tests__/hud-room.test.tsx src/stores/__tests__/camera-reference-store.test.ts src/stores/__tests__/placement-store.test.ts src/components/editor/__tests__/ObjectNotePanel.test.tsx src/components/__tests__/PlacedFurniture.nameplates.test.tsx src/components/__tests__/SelectionSystem.test.ts src/__tests__/App.test.tsx src/__tests__/localstorage-cap.test.ts src/components/editor/__tests__/VerticalToolbox.test.tsx src/lib/__tests__/planner-keymap.test.tsx src/lib/__tests__/planner-undo-keys.test.tsx src/stores/__tests__/tool-store.test.ts

lab_note "the pushed head's web sources (${PUSHED:0:9}) under the new cases: every step must fail"
lab_note "the drawing: the cases through a remount where site data is blocked, where the storage is full and on another layout fail on the strokes lost; the case on the moment the storage refuses fails on the drawing said to be kept on the device; the case on opening fails on a write made; every other case passes, the case on letting go included"
lab_old "$PUSHED" $S/components/MarkupPersistence.tsx
lab_step drawing-stays-before - packages/web npx vitest run src/components/__tests__/MarkupPersistence.test.tsx
lab_note "the deck: its case fails on the old words"
lab_old "$PUSHED" $S/components/editor/PlannerCommandDeck.tsx
lab_step deck-words-before - packages/web npx vitest run src/components/editor/__tests__/PlannerCommandDeck.test.tsx -t "words for the drawing"
lab_note "the name form: its gone-piece case fails on the line that says the name was not saved"
lab_old "$PUSHED" $S/components/CameraReferenceComposer.tsx
lab_step name-not-saved-before - packages/web npx vitest run src/components/__tests__/CameraReferenceComposer.test.tsx -t "piece has gone from the room"
lab_note "the preview case: the pushed head has the guard it holds, so it passes there; its rule is shown by a planted fault in chain 2"
lab_old "$PUSHED" $S/components/CameraRig.tsx
lab_step preview-case-on-the-pushed-head - packages/web npx vitest run src/components/__tests__/CameraRig.glide-takeover.test.tsx -t "while a preview holds the camera"

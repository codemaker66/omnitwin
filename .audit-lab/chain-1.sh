#!/usr/bin/env bash
# The planner's side. What the note-places case sees, and what it cannot, when a gesture, the undo step's
# builder or the note panel's setter goes wrong; whether the contract file leans on the clock; whether every
# gesture reaches the change history when the undo timeline drops a step; and the web test files of this
# change that no other run has covered.
set -u
. .audit-lab/lib.sh
CONTRACT=src/__tests__/action-log-contract.test.tsx
NOTES_CASE="writes a piece"

lab_step contract - packages/web npx vitest run "$CONTRACT"
lab_step contract-on-a-busy-runner - packages/web bash ../../.audit-lab/under-load.sh 4 npx vitest run "$CONTRACT"

lab_note "planted, and the note-places case should fail"
for fault in note-used-as-a-member-name changed-piece-recorded-whole clearing-a-note-is-kept-out-of-the-history \
  moved-piece-loses-its-note listed-kind-never-made; do
  lab_step "notes-case-with-$fault" "$fault" packages/web npx vitest run "$CONTRACT" -t "$NOTES_CASE"
done

lab_note "planted, and the note-places case is expected to pass: the other test beside each is the one that should fail"
lab_step notes-case-with-clearing-a-note-does-nothing clearing-a-note-does-nothing packages/web npx vitest run "$CONTRACT" -t "$NOTES_CASE"
lab_step store-with-clearing-a-note-does-nothing clearing-a-note-does-nothing packages/web npx vitest run src/__tests__/editor-store.test.ts -t "clears the note"
lab_step notes-case-with-replace-carries-no-note replace-carries-no-note packages/web npx vitest run "$CONTRACT" -t "$NOTES_CASE"
lab_step replace-notes-with-replace-carries-no-note replace-carries-no-note packages/web npx vitest run src/__tests__/replace-notes-undo.test.tsx

lab_note "nothing planted: every gesture should reach the change history (each case that fails names one that does not)"
lab_probe gestures-missing-from-the-change-history.test.ts packages/web/src/stores/__tests__/zz-lab-gestures-missing-from-the-change-history.test.ts
lab_step gestures-in-the-change-history - packages/web npx vitest run src/stores/__tests__/zz-lab-gestures-missing-from-the-change-history.test.ts

lab_note "the sender's rule for copies a save kept, and the web test files of this change not yet run on this head"
lab_step sync-server-with-kept-copies-all-closed kept-copies-must-all-be-from-a-closed-log packages/web npx vitest run src/stores/__tests__/action-log-sync-server.test.ts
lab_step other-files-of-this-change - packages/web npx vitest run src/api/__tests__/action-log-api.test.ts \
  src/components/dashboard/__tests__/DashboardLayout.test.tsx src/components/editor/__tests__/EventDetailsPanel.action-log.test.tsx \
  src/components/editor/__tests__/EventDetailsPanel.whole-characters.test.tsx src/components/editor/__tests__/ObjectNotePanel.test.tsx \
  src/hooks/__tests__/use-change-history.test.tsx src/lib/__tests__/action-log-replay-bridge.test.ts \
  src/stores/__tests__/editor-store-whole-characters.test.ts src/stores/__tests__/placement-store.test.ts
lab_step files-that-drive-the-sender - packages/web npx vitest run src/stores/__tests__/editor-store-leaving.test.ts \
  src/__tests__/EditorPage.arrival-curtain.test.tsx src/__tests__/EditorPage.startup-requests.test.tsx \
  src/lib/__tests__/action-log.test.ts src/lib/__tests__/action-log-replay.test.ts src/lib/__tests__/replace.test.ts \
  src/__tests__/replace-notes-undo.test.tsx src/__tests__/held-note-layout-changes.test.tsx src/__tests__/editor-store.test.ts

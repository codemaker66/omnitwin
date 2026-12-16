#!/usr/bin/env bash
# The new cases on the pushed head's sources, each failing on the line named for it; the whole named file there; then
# the suites beside the store: the editor store's, the live room's, the bridge's and the device copy's, and a change
# made over a colleague's live change.
set -u
. .audit-lab/lib.sh
PUSHED=7e059547e6108d14f2bf7518018982d786ae2ca8
WEB=packages/web/src
S=src
NAMED=$S/lib/layout-live/__tests__/piece-identity.test.ts
LEAVING=$S/stores/__tests__/editor-store-leaving.test.ts
WAITING="keeps a person who waits for the save waiting while it goes again"
NOT_SENT="gives up nothing when the answer names the identity of a table taken away"
LATER_MOVE="keeps the person's move of the table they put back"
OTHER_DRAG="leaves the table to the colleague when the person drags another one on the page"
UNDO_CAUGHT_UP="puts back with Undo a table whose taking away was stored unheard, after the page has taken in the stored copy"
UNDO_CAUGHT_UP_HELD="stands once, where the colleague left it, when the person puts it back with Undo after taking in"
lab_note "the pushed head's store under this head's cases: every step below fails"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step waiting-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$WAITING"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step later-move-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$LATER_MOVE"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step other-drag-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$OTHER_DRAG"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step undo-caught-up-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$NAMED" -t "$UNDO_CAUGHT_UP|$UNDO_CAUGHT_UP_HELD"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts"
lab_step identities-not-sent-on-the-pushed-store - packages/web npx vitest run --reporter=verbose "$LEAVING" -t "$NOT_SENT"
lab_note "the whole named file on the pushed head's three sources: twelve cases fail (a held table, a put-back table, the stand-in, the three taken-id cases, the four sendings, the waiting person, the later move of a table put back, a drag of another table on the page, and the two Undos after the page took in its own stored removal); the rest pass"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts" "$WEB/lib/layout-live/__tests__/stand-in-layout.ts"
lab_step named-cases-on-the-pushed-sources - packages/web npx vitest run --reporter=verbose "$NAMED"
lab_note "the suites beside the store: every step exits 0"
lab_step editor-store-suites - packages/web npx vitest run $S/stores/__tests__/editor-store
lab_step live-room-suites - packages/web npx vitest run $S/lib/layout-live/__tests__/live-client.test.ts $S/lib/layout-live/__tests__/live-document.test.ts $S/lib/layout-live/__tests__/changed-over-colleague.test.ts
lab_step bridge-and-device-copy-suites - packages/web npx vitest run $S/components/editor/__tests__/editor-bridge-autosave.test.ts $S/components/editor/__tests__/editor-bridge-leave.test.tsx $S/components/editor/__tests__/restored-work-autosave.test.tsx $S/lib/__tests__/anonymous-planner-draft.test.ts $S/components/planner-chrome/__tests__/slate-refused-clear.test.tsx $S/components/planner-chrome/__tests__/slate-leaving.test.tsx

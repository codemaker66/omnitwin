#!/usr/bin/env bash
# The committed generated sessions, six hundred of each kind, with three of them told step by step (the step fails on
# those three, as it did before); then four parts of taking a lost answer removed one by one, against the committed
# cases alone. A step that exits 0 there found no case for that part.
set -u
. .audit-lab/lib.sh
COMMITTED="src/lib/layout-live/__tests__/live-unheard-save.test.ts src/lib/__tests__/unheard-save.test.ts src/lib/layout-live/__tests__/live-unheard-save-sessions.test.ts"
TOLD=src/lib/layout-live/__tests__/zz-lab-told-sessions.test.ts
lab_probe told-sessions.test.ts "packages/web/$TOLD"
lab_step three-sessions-told - packages/web timeout 900 npx vitest run --reporter=verbose "$TOLD"
lab_note "a part removed: a step that exits 0 found no case for it"
lab_step drag-not-told a-held-drag-not-told-the-new-ids packages/web npx vitest run $COMMITTED
lab_step room-not-told a-colleague-not-told-the-new-ids packages/web npx vitest run $COMMITTED
lab_step typed-words-left words-being-typed-left-behind packages/web npx vitest run $COMMITTED
lab_step selection-left a-selection-left-on-the-old-id packages/web npx vitest run $COMMITTED

#!/usr/bin/env bash
# The new cases, three times over: the editor store's two cases (Redo and Undo pressed with a carry open and nothing to
# apply, each ending the carry only when a step is then applied), the two cases for a step refused for a note this
# browser is not shown, the scene's four cases (Ctrl Y, Ctrl Shift Z and Ctrl Z pressed during the carry of a table
# stored outside the room, and a held + key's repeats) and the keymap's case for a held arrow. Then each of them on the
# sources of the previous head, where it must fail: first with the editor store as that head has it, then with the
# keymap as that head has it. Then one planted fault for each rule, each failing the case named for it.
# On the candidate every step but the previous-head and fault steps exits 0.
set -u
. .audit-lab/lib.sh
PREVIOUS=4188c79d6af9d16d76c7417ce6f694917b1bef1a
STORE_FILE=packages/web/src/stores/editor-store.ts
KEYMAP_FILE=packages/web/src/lib/planner-keymap.ts
HISTORY=src/stores/__tests__/editor-store-history.test.ts
NOTES=src/stores/__tests__/editor-store-guest-notes.test.ts
HAND=src/components/__tests__/SelectionSystem.room-edge.test.tsx
KEYMAP=src/lib/__tests__/planner-keymap.test.tsx
NEW="$HISTORY $NOTES $HAND $KEYMAP"

lab_note "the candidate: every step exits 0"
lab_step new-cases - packages/web npx vitest run --reporter=verbose $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_note "the neighbouring cases of undo and redo under a gesture, the plan replaced under a carry, and the keys beside a wall"
lab_step neighbouring-cases - packages/web npx vitest run src/components/__tests__/SelectionSystem.plan-replaced.test.tsx src/components/__tests__/SelectionSystem.history.test.tsx src/__tests__/editor-bridge.test.ts src/__tests__/editor-store.test.ts src/lib/__tests__/room-edge-keys.test.tsx

lab_note "the new cases with the editor store as the previous head has it: each step must fail, on that one case, by what it asserts (the carry's gesture reads as ended, or the table is not set back)"
lab_old "$PREVIOUS" $STORE_FILE
lab_step redo-with-nothing-on-previous-head - packages/web npx vitest run --reporter=verbose $HISTORY -t "redo with nothing to redo leaves the carry open"
lab_old "$PREVIOUS" $STORE_FILE
lab_step undo-with-nothing-on-previous-head - packages/web npx vitest run --reporter=verbose $HISTORY -t "undo with nothing to undo leaves the carry open"
lab_old "$PREVIOUS" $STORE_FILE
lab_step refused-undo-on-previous-head - packages/web npx vitest run --reporter=verbose $NOTES -t "changes nothing under a carry in the hand, which stays open"
lab_old "$PREVIOUS" $STORE_FILE
lab_step refused-redo-on-previous-head - packages/web npx vitest run --reporter=verbose $NOTES -t "leaves a carry in the hand open when Redo of that removal is refused"
lab_old "$PREVIOUS" $STORE_FILE
lab_step ctrl-y-on-previous-head - packages/web npx vitest run --reporter=verbose $HAND -t "Ctrl Y during the carry"
lab_old "$PREVIOUS" $STORE_FILE
lab_step ctrl-shift-z-on-previous-head - packages/web npx vitest run --reporter=verbose $HAND -t "Ctrl Shift Z during the carry"
lab_old "$PREVIOUS" $STORE_FILE
lab_step ctrl-z-on-previous-head - packages/web npx vitest run --reporter=verbose $HAND -t "Ctrl Z during the carry"

lab_note "the new cases with the keymap as the previous head has it: each step must fail, on that one case, by what it asserts (the repeat says the key's own line alone)"
lab_old "$PREVIOUS" $KEYMAP_FILE
lab_step held-plus-on-previous-head - packages/web npx vitest run --reporter=verbose $HAND -t "plus held down keeps the set-back line"
lab_old "$PREVIOUS" $KEYMAP_FILE
lab_step held-arrow-on-previous-head - packages/web npx vitest run --reporter=verbose $KEYMAP -t "an arrow: the first press says the set-back beside the key's refusal"

lab_note "one fault planted for each rule: every step must fail, on the cases named"
lab_step redo-ends-the-carry-fault-store redo-ends-the-carry-before-looking-for-a-step packages/web npx vitest run --reporter=verbose $HISTORY -t "redo with nothing to redo leaves the carry open"
lab_step redo-ends-the-carry-fault-hand redo-ends-the-carry-before-looking-for-a-step packages/web npx vitest run --reporter=verbose $HAND -t "Ctrl Y during the carry|Ctrl Shift Z during the carry"
lab_step undo-ends-the-carry-fault-store undo-ends-the-carry-before-looking-for-a-step packages/web npx vitest run --reporter=verbose $HISTORY -t "undo with nothing to undo leaves the carry open"
lab_step undo-ends-the-carry-fault-hand undo-ends-the-carry-before-looking-for-a-step packages/web npx vitest run --reporter=verbose $HAND -t "Ctrl Z during the carry"
lab_step refused-undo-fault refused-undo-ends-the-carry packages/web npx vitest run --reporter=verbose $NOTES -t "changes nothing under a carry in the hand, which stays open"
lab_step refused-redo-fault refused-redo-ends-the-carry packages/web npx vitest run --reporter=verbose $NOTES -t "leaves a carry in the hand open when Redo of that removal is refused"
lab_step held-key-drops-the-set-back-fault-hand held-key-repeat-drops-the-set-back packages/web npx vitest run --reporter=verbose $HAND -t "plus held down keeps the set-back line"
lab_step held-key-drops-the-set-back-fault-keymap held-key-repeat-drops-the-set-back packages/web npx vitest run --reporter=verbose $KEYMAP -t "an arrow: the first press says the set-back beside the key's refusal"
lab_step held-key-keeps-a-gone-line-fault held-key-brings-back-a-set-back-that-has-gone packages/web npx vitest run --reporter=verbose $KEYMAP -t "an arrow: the first press says the set-back beside the key's refusal"

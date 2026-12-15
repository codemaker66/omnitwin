#!/usr/bin/env bash
# The new and changed cases on the change as committed (must exit 0), then the planted faults for the locks
# taken as rows are read, the writes and the batches (each must FAIL; see the hand-back for the line).
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
NEW="first meet at its saved revisions|blanks it between|allergy statement that waits past|touching no more blocks"
lab_step new-cases - packages/api npx vitest run "$SUITE" -t "$NEW"
lab_step two-passes-at-once-all-forms - packages/api npx vitest run "$SUITE" -t "passes run at once|first meet at its saved revisions"
lab_step revisions-unlocked revisions-read-without-a-lock packages/api npx vitest run "$SUITE" -t "first meet at its saved revisions"
lab_step sheets-unlocked sheets-read-without-a-lock packages/api npx vitest run "$SUITE" -t "blanks it between"
lab_step revisions-write-asks-again revisions-write-checks-the-note-again packages/api npx vitest run "$SUITE" -t "touching no more blocks"
lab_step allergy-statements-wait allergy-statements-without-a-lock-timeout packages/api npx vitest run "$SUITE" -t "allergy statement that waits past"
lab_step a-write-for-the-whole-batch one-write-for-the-whole-batch packages/api npx vitest run "$SUITE" -t "heavy rows back"
lab_step a-write-for-each-row one-write-for-each-row packages/api npx vitest run "$SUITE" -t "a batch at a time|heavy rows back"
lab_step rows-chosen-before-locked log-rows-chosen-before-they-are-locked packages/api npx vitest run "$SUITE" -t "changed meanwhile"
lab_step reads-everything batch-loop-reads-everything packages/api npx vitest run "$SUITE" -t "a batch at a time|two batched passes"
lab_step cursor-stays cursor-never-moves-past-the-last-row packages/api npx vitest run "$SUITE" -t "a batch at a time"

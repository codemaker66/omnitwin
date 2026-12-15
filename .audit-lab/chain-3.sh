#!/usr/bin/env bash
# The new and changed cases on the change as committed (must exit 0), then the planted faults for the order
# of the work and for the batches (each must FAIL; see the hand-back for the line).
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
NEW="fail alone|scheduled clean-up as a failure|a batch at a time|heavy rows back|two batched passes|changed meanwhile|while the pass waited for it|before the piece notes|logged rows before its pieces|past the lock timeout|fails on a dry run|failure row cannot be written|one allergy statement fails|first meet at their grouped write"
lab_step new-cases - packages/api npx vitest run "$SUITE" -t "$NEW"
lab_step two-passes-at-once-both-sizes - packages/api npx vitest run "$SUITE" -t "passes run at once|first meet at their grouped write"
lab_step allergy-note-after-the-pieces allergy-note-after-the-piece-notes packages/api npx vitest run "$SUITE" -t "before the piece notes"
lab_step pieces-before-the-log pieces-locked-before-the-log packages/api npx vitest run "$SUITE" -t "logged rows before its pieces"
lab_step a-write-for-each-row one-write-for-each-row packages/api npx vitest run "$SUITE" -t "a batch at a time|heavy rows back"
lab_step a-write-for-the-whole-batch one-write-for-the-whole-batch packages/api npx vitest run "$SUITE" -t "heavy rows back"
lab_step rows-chosen-before-locked log-rows-chosen-before-they-are-locked packages/api npx vitest run "$SUITE" -t "changed meanwhile"
lab_step reads-everything batch-loop-reads-everything packages/api npx vitest run "$SUITE" -t "a batch at a time|two batched passes"
lab_step cursor-stays cursor-never-moves-past-the-last-row packages/api npx vitest run "$SUITE" -t "a batch at a time"

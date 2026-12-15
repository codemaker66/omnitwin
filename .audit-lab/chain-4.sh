#!/usr/bin/env bash
# The earlier planted faults whose text still stands (each must FAIL; see the hand-back for the line), then the
# reviewer's lock-order and whole-night probes on the final tree (each must exit 0).
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
lab_step allergy-note-after-the-pieces allergy-note-after-the-piece-notes packages/api npx vitest run "$SUITE" -t "before the piece notes"
lab_step pieces-before-the-log pieces-locked-before-the-log packages/api npx vitest run "$SUITE" -t "logged rows before its pieces"
lab_step a-write-for-each-row one-write-for-each-row packages/api npx vitest run "$SUITE" -t "a batch at a time|heavy rows back"
lab_step a-write-for-the-whole-batch one-write-for-the-whole-batch packages/api npx vitest run "$SUITE" -t "heavy rows back"
lab_step rows-chosen-before-locked log-rows-chosen-before-they-are-locked packages/api npx vitest run "$SUITE" -t "changed meanwhile"
lab_step reads-everything batch-loop-reads-everything packages/api npx vitest run "$SUITE" -t "a batch at a time|two batched passes"
lab_step cursor-stays cursor-never-moves-past-the-last-row packages/api npx vitest run "$SUITE" -t "a batch at a time"
lab_step no-lock-timeout lock-timeout-not-set packages/api npx vitest run "$SUITE" -t "row another writer holds past the lock timeout"
lab_step silent-message clean-up-message-silent-on-failure packages/api npx vitest run src/__tests__/admin-dietary-retention.test.ts -t "own sentences"
lab_step failure-row-on-a-dry-run failure-row-written-on-a-dry-run packages/api npx vitest run "$SUITE" -t "fails on a dry run"
lab_step failure-row-error-escapes failure-row-error-escapes packages/api npx vitest run "$SUITE" -t "failure row cannot be written"
lab_step revisions-unlocked revisions-read-without-a-lock packages/api npx vitest run "$SUITE" -t "first meet at its saved revisions"
lab_step sheets-unlocked sheets-read-without-a-lock packages/api npx vitest run "$SUITE" -t "blanks it between"
lab_step revisions-write-asks-again revisions-write-checks-the-note-again packages/api npx vitest run "$SUITE" -t "touching no more blocks"
lab_step allergy-statements-wait allergy-statements-without-a-lock-timeout packages/api npx vitest run "$SUITE" -t "held layout's own allergy note"
lab_step catch-removed per-layout-catch-removed packages/api npx vitest run "$SUITE" -t "fail alone|scheduled clean-up as a failure"
lab_step row-lock-removed log-row-lock-removed packages/api npx vitest run "$SUITE" -t "while the pass waited for it"
lab_step message-in-the-log database-message-in-the-log-line packages/api npx vitest run "$SUITE" -t "fail alone|scheduled clean-up as a failure"
probe_step lock-order - zz-lab-lock-order.test.ts
probe_step night - zz-lab-night.test.ts

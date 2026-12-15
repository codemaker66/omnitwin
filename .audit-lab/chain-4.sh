#!/usr/bin/env bash
# The planted faults for the lock timeout, the allergy statements' failures, the clean-up message, the failure
# row, the grouped write's check and the log's lock (each must FAIL; see the hand-back for the line), then the
# memory and read-time measurement, last, so no later step meets its large layouts. It must exit 0; its
# numbers are under $LAB_OUT/memory/.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
lab_step no-lock-timeout lock-timeout-not-set packages/api npx vitest run "$SUITE" -t "past the lock timeout"
lab_step allergy-failure-not-contained allergy-statements-not-contained packages/api npx vitest run "$SUITE" -t "one allergy statement fails"
lab_step silent-message clean-up-message-silent-on-failure packages/api npx vitest run src/__tests__/admin-dietary-retention.test.ts -t "own sentences"
lab_step failure-row-on-a-dry-run failure-row-written-on-a-dry-run packages/api npx vitest run "$SUITE" -t "fails on a dry run"
lab_step failure-row-error-escapes failure-row-error-escapes packages/api npx vitest run "$SUITE" -t "failure row cannot be written"
lab_step write-without-the-check grouped-write-without-the-note-check packages/api npx vitest run "$SUITE" -t "first meet at their grouped write"
lab_step catch-removed per-layout-catch-removed packages/api npx vitest run "$SUITE" -t "fail alone|scheduled clean-up as a failure"
lab_step row-lock-removed log-row-lock-removed packages/api npx vitest run "$SUITE" -t "while the pass waited for it"
lab_step message-in-the-log database-message-in-the-log-line packages/api npx vitest run "$SUITE" -t "fail alone|scheduled clean-up as a failure"
lab_step memory-and-read-times - packages/api bash ../../.audit-lab/memory/run.sh

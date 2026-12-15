#!/usr/bin/env bash
# The earlier planted faults whose text still stands: the order of the work, the lock timeouts, the allergy
# statements' failures, the clean-up message, the failure row, the per-layout catch, the log's lock and the log
# line (each must FAIL; see the hand-back for the line).
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
lab_step allergy-note-after-the-pieces allergy-note-after-the-piece-notes packages/api npx vitest run "$SUITE" -t "before the piece notes"
lab_step pieces-before-the-log pieces-locked-before-the-log packages/api npx vitest run "$SUITE" -t "logged rows before its pieces"
lab_step no-lock-timeout lock-timeout-not-set packages/api npx vitest run "$SUITE" -t "row another writer holds past the lock timeout"
lab_step allergy-failure-not-contained allergy-statements-not-contained packages/api npx vitest run "$SUITE" -t "one allergy statement fails"
lab_step silent-message clean-up-message-silent-on-failure packages/api npx vitest run src/__tests__/admin-dietary-retention.test.ts -t "own sentences"
lab_step failure-row-on-a-dry-run failure-row-written-on-a-dry-run packages/api npx vitest run "$SUITE" -t "fails on a dry run"
lab_step failure-row-error-escapes failure-row-error-escapes packages/api npx vitest run "$SUITE" -t "failure row cannot be written"
lab_step catch-removed per-layout-catch-removed packages/api npx vitest run "$SUITE" -t "fail alone|scheduled clean-up as a failure"
lab_step row-lock-removed log-row-lock-removed packages/api npx vitest run "$SUITE" -t "while the pass waited for it"
lab_step message-in-the-log database-message-in-the-log-line packages/api npx vitest run "$SUITE" -t "fail alone|scheduled clean-up as a failure"

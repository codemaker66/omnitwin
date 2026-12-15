#!/usr/bin/env bash
# The new cases and both two-passes-at-once cases on the change as committed (must exit 0), then each
# planted fault against the cases that should catch it (each must FAIL; see the hand-back for the line).
set -u
. .audit-lab/lib.sh
NEW="fail alone|scheduled clean-up as a failure|batch at a time|two batched passes"
lab_step new-cases - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "$NEW"
lab_step two-passes-at-once-both-sizes - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "passes run at once"
lab_step catch-removed per-layout-catch-removed packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "fail alone|scheduled clean-up as a failure"
lab_step allergy-note-skipped allergy-note-skipped-after-a-layout-fails packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "fail alone|scheduled clean-up as a failure"
lab_step reads-everything batch-loop-reads-everything packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "batch at a time|two batched passes"
lab_step cursor-stays cursor-never-moves-past-the-last-row packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "batch at a time"
lab_step row-lock-removed log-row-lock-removed packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "passes run at once"
lab_step message-in-the-log database-message-in-the-log-line packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "fail alone|scheduled clean-up as a failure"

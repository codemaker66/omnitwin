#!/usr/bin/env bash
# Each new case on the code before this change: the pass, the allergy-note pass that calls it and the
# scheduled clean-up script taken as master has them, the tests as committed. Every step here must FAIL,
# each on its own case's assertion (see the hand-back for the line).
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
CODE=(packages/api/src/services/piece-note-retention.ts packages/api/src/services/dietary-retention.ts packages/api/src/scripts/run-cleanup.ts)
lab_old "$BEFORE" "${CODE[@]}"
lab_step before-change-one-layout-fails-alone - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "fail alone"
lab_old "$BEFORE" "${CODE[@]}"
lab_step before-change-scheduled-cleanup-fails-after-every-pass - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "scheduled clean-up as a failure"
lab_old "$BEFORE" "${CODE[@]}"
lab_step before-change-reads-a-batch-at-a-time - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "batch at a time"
lab_old "$BEFORE" "${CODE[@]}"
lab_step before-change-two-batched-passes-at-once - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts -t "two batched passes"
lab_old "$BEFORE" "${CODE[@]}"
lab_step before-change-script-fails-the-job - packages/api npx vitest run src/__tests__/run-cleanup.test.ts -t "piece notes could not be removed"

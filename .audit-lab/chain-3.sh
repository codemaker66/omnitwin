#!/usr/bin/env bash
# Two faults in the new code that the committed suites are expected to miss (exit 0 = missed), and the added cases
# that notice them (must FAIL); then the case that reads the clean-up's answer, repaired: it must exit 0 on this
# tree and FAIL on the code as it was before, at the line about the job's count line.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
SUITES="$SUITE src/__tests__/dietary-retention-errors.test.ts src/__tests__/run-cleanup.test.ts src/__tests__/admin-dietary-retention.test.ts"
CODE="packages/api/src/services/dietary-retention.ts packages/api/src/services/piece-note-retention.ts packages/api/src/scripts/run-cleanup.ts packages/api/src/routes/admin.ts"
lab_step suites-beside-a-row-on-a-rehearsal kept-copy-recorded-on-a-dry-run packages/api npx vitest run $SUITES
lab_step added-case-notices-the-row cases-beside-a-row-on-a-rehearsal packages/api npx vitest run "$SUITE" -t "on a dry run which allergy copy"
lab_step suites-beside-a-late-second-try second-try-after-the-piece-notes packages/api npx vitest run $SUITES
lab_step added-case-notices-a-late-second-try cases-beside-a-late-second-try packages/api npx vitest run "$SUITE" -t "before it waits for a piece note"
probe_step rehearsal - zz-lab-dry-run-failure.test.ts
lab_step both-failures-case-repaired answer-read-with-care packages/api npx vitest run "$SUITE" -t "both fail in one night"
lab_old "$REVIEWED" $CODE
lab_step both-failures-case-repaired-on-the-code-before answer-read-with-care packages/api npx vitest run "$SUITE" -t "both fail in one night"

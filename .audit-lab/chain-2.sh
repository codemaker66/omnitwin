#!/usr/bin/env bash
# This round's new cases on the code before it (the four source files as the pushed head before this round had
# them, the tests as committed). Every step here must FAIL, each on its own case's line (see the hand-back).
set -u
. .audit-lab/lib.sh
BEFORE_CHANGE=56b8a3d7db0b6b9c8960b878c9fe6723692d8230
CODE=(packages/api/src/services/dietary-retention.ts packages/api/src/services/piece-note-retention.ts packages/api/src/scripts/run-cleanup.ts packages/api/src/routes/admin.ts)
SUITE=src/__tests__/dietary-retention-postgres.test.ts
before_change() {
  local label="$1"; shift
  lab_old "$BEFORE_CHANGE" "${CODE[@]}"
  lab_step "before-change-$label" - packages/api npx vitest run "$@"
}
before_change refused-copy-kept-alone "$SUITE" -t "keeps only the refused copy"
before_change held-layout-kept-alone "$SUITE" -t "held layout's own allergy note"
before_change held-sheet-kept-alone "$SUITE" -t "held sheet's allergy note"
before_change both-failures-said "$SUITE" -t "both fail in one night"
before_change job-says-the-kept-copies src/__tests__/run-cleanup.test.ts -t "allergy copy kept its note"
before_change clean-up-says-the-kept-copies src/__tests__/admin-dietary-retention.test.ts -t "which allergy copies kept their note"
before_change pass-goes-on-past-a-kept-copy src/__tests__/dietary-retention-errors.test.ts -t "when clearing a note fails"

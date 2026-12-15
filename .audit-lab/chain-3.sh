#!/usr/bin/env bash
# This round's new cases on the change as committed (must exit 0), then a planted fault for each rule this round
# adds (each must FAIL; see the hand-back for the line).
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
NEW="keeps only the refused copy|held layout's own allergy note|held sheet's allergy note|both fail in one night|a batch at a time|own row another writer holds FOR UPDATE|setup tasks once|dry run while another writer holds"
lab_step new-cases - packages/api npx vitest run "$SUITE" -t "$NEW"
lab_step not-run-again allergy-copies-not-run-again-one-layout-at-a-time packages/api npx vitest run "$SUITE" -t "held layout's own allergy note|held sheet's allergy note|keeps only the refused copy"
lab_step kept-copy-not-recorded allergy-failure-not-recorded packages/api npx vitest run "$SUITE" -t "held layout's own allergy note"
lab_step kept-copy-ends-the-pass allergy-failure-ends-the-pass packages/api npx vitest run "$SUITE" -t "keeps only the refused copy"
lab_step job-log-silent allergy-failures-missing-from-the-job-log packages/api npx vitest run "$SUITE" -t "both fail in one night"
lab_step job-log-silent-unit allergy-failures-missing-from-the-job-log packages/api npx vitest run src/__tests__/run-cleanup.test.ts -t "allergy copy kept its note"
lab_step job-green allergy-failures-not-failing-the-job packages/api npx vitest run src/__tests__/run-cleanup.test.ts -t "allergy copy kept its note"
lab_step answer-silent allergy-failures-missing-from-the-clean-up-answer packages/api npx vitest run "$SUITE" -t "both fail in one night"
lab_step answer-silent-unit allergy-failures-missing-from-the-clean-up-answer packages/api npx vitest run src/__tests__/admin-dietary-retention.test.ts -t "which allergy copies kept their note"
lab_step default-batch default-batch-not-applied packages/api npx vitest run "$SUITE" -t "a batch at a time"
lab_step timeout-after-the-layout lock-timeout-set-after-the-layout-lock packages/api npx vitest run "$SUITE" -t "own row another writer holds FOR UPDATE"
lab_step task-write-unchecked task-write-without-the-note-check packages/api npx vitest run "$SUITE" -t "setup tasks once"
lab_step dry-run-locks dry-run-takes-row-locks packages/api npx vitest run "$SUITE" -t "dry run while another writer holds"

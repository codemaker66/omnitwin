#!/usr/bin/env bash
# Every step here must FAIL on the case it names, but the two marked as passing: the new lines taken away one at a
# time, the code as it was before them, and the default branch's code.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
PUSHED=2f29cfdb89addaf89003f9d6a1308c1e7018afd6
DEFAULT_BRANCH=27c17a0b291e02cb71f9b199e312bbb680500f93
CODE=(packages/api/src/services/dietary-retention.ts packages/api/src/scripts/run-cleanup.ts)
ALL=(packages/api/src/services/dietary-retention.ts packages/api/src/services/piece-note-retention.ts packages/api/src/services/people-retention.ts packages/api/src/scripts/run-cleanup.ts packages/api/src/routes/admin.ts)
lab_step job-green-when-it-stops-early job-green-until-something-fails packages/api npx vitest run "$SUITE" -t "refuses every BEGIN"
lab_step job-always-red job-red-after-its-last-pass packages/api npx vitest run "$SUITE" -t "refuses every BEGIN"
lab_step sheets-flag-from-the-layout sheets-flag-copies-the-layouts packages/api npx vitest run "$SUITE" -t "keeps only the refused copy"
lab_step not-run-again allergy-copies-not-run-again-one-layout-at-a-time packages/api npx vitest run "$SUITE" -t "keeps only the refused copy"
lab_step kept-copy-not-recorded allergy-failure-not-recorded packages/api npx vitest run "$SUITE" -t "keeps only the refused copy"
lab_step kept-copy-ends-the-pass allergy-failure-ends-the-pass packages/api npx vitest run "$SUITE" -t "keeps only the refused copy"
lab_old "$PUSHED" "${CODE[@]}"
lab_step job-case-on-the-code-before - packages/api npx vitest run "$SUITE" -t "refuses every BEGIN"
lab_note "the next step passes: the code before this change already counted a refused sheet on a second night; only a case for it was missing"
lab_old "$PUSHED" "${CODE[@]}"
lab_step second-night-on-the-code-before - packages/api npx vitest run "$SUITE" -t "keeps only the refused copy"
lab_note "the next step passes: on the default branch each pass fails at its first refused BEGIN, so few are refused, the job reaches its end and ends red"
lab_old "$DEFAULT_BRANCH" "${ALL[@]}"
lab_step job-case-on-the-default-branch - packages/api npx vitest run "$SUITE" -t "refuses every BEGIN"
lab_old "$DEFAULT_BRANCH" "${ALL[@]}"
lab_step retention-suite-on-the-default-branch - packages/api npx vitest run --reporter=verbose "$SUITE"
lab_old "$DEFAULT_BRANCH" "${ALL[@]}"
lab_step suites-beside-it-on-the-default-branch - packages/api npx vitest run --reporter=verbose src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts

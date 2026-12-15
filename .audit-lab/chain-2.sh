#!/usr/bin/env bash
# One cause that stops every layout's allergy statement: on this tree (two steps expected to FAIL: layouts that held
# no such note are said to have kept one), then with the small correction in faults.json (everything must exit 0).
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
CASES="one cause stops every layout|on a dry run which allergy copy|before it waits for a piece note"
probe_step one-cause-as-committed - zz-lab-one-cause.test.ts
lab_step added-cases-as-committed three-cases-added packages/api npx vitest run "$SUITE" -t "$CASES"
probe_step one-cause-corrected second-try-only-where-the-note-is zz-lab-one-cause.test.ts
probe_step second-try-corrected second-try-only-where-the-note-is zz-lab-second-try.test.ts
lab_step retention-suite-corrected correction-with-its-cases packages/api npx vitest run "$SUITE"
lab_step three-suites-corrected correction-with-its-cases packages/api npx vitest run src/__tests__/dietary-retention-errors.test.ts src/__tests__/run-cleanup.test.ts src/__tests__/admin-dietary-retention.test.ts
lab_step typecheck-corrected correction-with-its-cases . pnpm --filter @omnitwin/api typecheck
lab_step eslint-corrected correction-with-its-cases packages/api node ./node_modules/eslint/bin/eslint.js src/services/dietary-retention.ts src/__tests__/dietary-retention-errors.test.ts "$SUITE"

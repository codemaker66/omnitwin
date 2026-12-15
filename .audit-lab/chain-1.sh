#!/usr/bin/env bash
# The change as committed: the whole allergy-note retention suite, every test file that drives the pass, the
# tooling tests (the nightly workflow changed), the API typecheck and eslint on every changed file. Every step
# here must exit 0.
set -u
. .audit-lab/lib.sh
lab_step retention-suite - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts
lab_step scheduled-cleanup-script - packages/api npx vitest run src/__tests__/run-cleanup.test.ts
lab_step retention-errors - packages/api npx vitest run src/__tests__/dietary-retention-errors.test.ts
lab_step admin-retention-routes - packages/api npx vitest run src/__tests__/admin-dietary-retention.test.ts
lab_step piece-note-filters-and-redactors - packages/api npx vitest run src/__tests__/piece-note-retention.test.ts
lab_step erasure-beside-piece-note-retention - packages/api npx vitest run src/__tests__/people-erasure-postgres.test.ts -t "piece-note retention"
lab_step diary-move-and-retention - packages/api npx vitest run src/__tests__/diary-move-reaches-event-postgres.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed-files - packages/api node ./node_modules/eslint/bin/eslint.js src/services/piece-note-retention.ts src/services/dietary-retention.ts src/services/people-retention.ts src/scripts/run-cleanup.ts src/routes/admin.ts src/__tests__/dietary-retention-postgres.test.ts src/__tests__/run-cleanup.test.ts src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts

#!/usr/bin/env bash
# The change history's branch and the note removal's branch together, the one test file both change resolved by
# keeping both: the suites of either side that meet there, the typecheck, eslint on the files, the tooling tests.
# Every step here must exit 0.
set -u
. .audit-lab/lib.sh
lab_step retention-suite - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts
lab_step retention-beside-it - packages/api npx vitest run src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts src/__tests__/signed-in-guest-notes-postgres.test.ts
lab_step action-log-postgres - packages/api npx vitest run src/__tests__/action-log-postgres.test.ts
lab_step action-log-routes - packages/api npx vitest run src/__tests__/action-log-routes.test.ts
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint - packages/api node ./node_modules/eslint/bin/eslint.js src/__tests__/dietary-retention-postgres.test.ts src/__tests__/action-log-postgres.test.ts src/routes/action-log.ts src/services/dietary-retention.ts src/services/piece-note-retention.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

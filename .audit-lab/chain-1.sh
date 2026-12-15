#!/usr/bin/env bash
# The change as it stands: its own suites, the typecheck, eslint on its files and the tooling tests. Every step
# here must exit 0.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
lab_step the-two-changed-cases - packages/api npx vitest run --reporter=verbose "$SUITE" -t "refuses every BEGIN|keeps only the refused copy"
lab_step retention-suite - packages/api npx vitest run --reporter=verbose "$SUITE"
lab_step suites-beside-it - packages/api npx vitest run --reporter=verbose src/__tests__/dietary-retention-errors.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts
lab_step signed-in-guest-notes - packages/api npx vitest run src/__tests__/signed-in-guest-notes-postgres.test.ts
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed-files - packages/api node ./node_modules/eslint/bin/eslint.js src/services/dietary-retention.ts src/scripts/run-cleanup.ts "$SUITE"
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

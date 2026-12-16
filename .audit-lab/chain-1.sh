#!/usr/bin/env bash
# The whole PostgreSQL gate in its own order, the layout allowances' suite on its list, then the typechecks and the
# linter. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step platform-gate - . pnpm --filter @omnitwin/api test:platform-db
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/scripts/run-platform-postgres-tests.ts src/routes/configurations.ts src/routes/placed-objects.ts src/__tests__/layout-traffic-limits-postgres.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

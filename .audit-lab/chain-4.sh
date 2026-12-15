#!/usr/bin/env bash
# The tooling tests, the API typecheck and eslint on the changed test file. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed-file - packages/api node ./node_modules/eslint/bin/eslint.js src/__tests__/dietary-retention-postgres.test.ts

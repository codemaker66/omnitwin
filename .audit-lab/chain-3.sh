#!/usr/bin/env bash
# Both typechecks, eslint on every test file this change touches, and the repository's tooling tests.
set -u
. .audit-lab/lib.sh
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/__tests__/dietary-retention-postgres.test.ts src/__tests__/action-log-postgres.test.ts
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/__tests__/action-log-contract.test.tsx
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

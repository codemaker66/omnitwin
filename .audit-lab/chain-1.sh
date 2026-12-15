#!/usr/bin/env bash
# The whole PostgreSQL gate as the pull request's checks run it, the API tests that walk the source tree, the
# typecheck, the linter and the tooling tests. Every step must exit 0.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_step platform-gate - . pnpm --filter @omnitwin/api test:platform-db
lab_note "API tests that walk the source: $(echo $API_WALKERS | wc -w) files"
lab_step api-source-walkers - packages/api npx vitest run --reporter=verbose $API_WALKERS
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed-files - packages/api node ./node_modules/eslint/bin/eslint.js "$SUITE" src/services/dietary-retention.ts src/scripts/run-cleanup.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

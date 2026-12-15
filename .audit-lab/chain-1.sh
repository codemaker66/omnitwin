#!/usr/bin/env bash
# The one case that names the database's address, the API tests that read the test folder's own sources, the whole
# retention suite, the typecheck and the linter. Every step must exit 0, but the one marked.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "API tests that walk the source: $(echo $API_WALKERS | wc -w) files"
lab_step api-source-walkers - packages/api npx vitest run --reporter=verbose $API_WALKERS
lab_step retention-suite - packages/api npx vitest run --reporter=verbose "$SUITE"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed-files - packages/api node ./node_modules/eslint/bin/eslint.js "$SUITE" src/services/dietary-retention.ts src/scripts/run-cleanup.ts
lab_note "the next step fails: the suite as it was one commit earlier, refused by the rule on test addresses"
lab_old 77778f5058fa6d235fe54fb18aa5c8616df3b3d8 packages/api/src/__tests__/dietary-retention-postgres.test.ts
lab_step guards-on-the-suite-before - packages/api npx vitest run src/__tests__/postgres-test-target-guards.test.ts

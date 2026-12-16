#!/usr/bin/env bash
# The API's step alone: the batch suite on PostgreSQL through both routes, its new cases on the default branch's API
# (they must fail), the PostgreSQL gate as CI runs it, the API tests that read or walk its sources, the API's
# typecheck, eslint on what changed and the tooling tests.
set -u
. .audit-lab/lib.sh
MASTER=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
API=packages/api/src
BATCH=src/__tests__/placed-object-batch-postgres.test.ts
lab_step batch-suite-on-postgresql - packages/api npx vitest run --reporter=verbose "$BATCH"
lab_old "$MASTER" $API/lib/placed-object-batch.ts $API/routes/placed-objects.ts $API/routes/public-configs.ts
lab_step identity-cases-on-the-default-branch - packages/api npx vitest run --reporter=verbose "$BATCH" -t "identity its planner made"
lab_step postgresql-gate - . pnpm --filter @omnitwin/api test:platform-db
API_WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|walkSync|readFileSync\(" HEAD -- packages/api/src/__tests__ | grep -E "\.test\.ts$" | grep -v -- "-postgres\.test\.ts$" | sed 's|^HEAD:packages/api/||' | tr '\n' ' ')
lab_note "the API tests that read or walk its sources: $(echo $API_WALKERS | wc -w) files"
lab_step api-source-walking - packages/api npx vitest run $API_WALKERS
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
CHANGED=$(git diff --name-only $MASTER HEAD -- packages | grep -E "\.tsx?$" | tr '\n' ' ')
lab_step eslint-changed - . env NODE_OPTIONS=--max-old-space-size=8192 npx eslint $CHANGED
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'

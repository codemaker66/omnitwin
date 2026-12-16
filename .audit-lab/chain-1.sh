#!/usr/bin/env bash
# The API's step of piece identities after its review: the batch suite on PostgreSQL through both routes; the new and
# changed cases on the branch before them (each must fail); the PostgreSQL gate as CI runs it; the API tests that read or
# walk its sources; the typecheck, the package's own lint and the tooling tests.
set -u
. .audit-lab/lib.sh
BEFORE=f6eb6fd7bf127850353a12a2ea2fc9a6d3526e24
API=packages/api/src
SOURCES="$API/lib/placed-object-batch.ts $API/routes/placed-objects.ts $API/routes/public-configs.ts"
BATCH=src/__tests__/placed-object-batch-postgres.test.ts
lab_step batch-suite-on-postgresql - packages/api npx vitest run --reporter=verbose "$BATCH"
lab_note "the branch before its review: every step below must fail"
# 4 failed: the save with other words is answered 200, not 409 NOTE_HELD.
lab_old $BEFORE $SOURCES
lab_step before-any-letters - packages/api npx vitest run --reporter=verbose "$BATCH" -t "whatever letters a piece.s id came in"
# 2 failed (both routes): answered 200, the piece under an id of the database's.
lab_old $BEFORE $SOURCES
lab_step before-refused-whole - packages/api npx vitest run --reporter=verbose "$BATCH" -t "refuses the save whole, naming it"
# 2 failed: the same, after the other layout's piece is committed.
lab_old $BEFORE $SOURCES
lab_step before-waits-committed - packages/api npx vitest run --reporter=verbose "$BATCH" -t "being stored at the same moment .committed."
# 4 failed: the row is answered twice.
lab_old $BEFORE $SOURCES
lab_step before-by-id-and-identity - packages/api npx vitest run --reporter=verbose "$BATCH" -t "when it comes by its row.s id and by its identity"
# 2 failed: the second save answers the row twice.
lab_old $BEFORE $SOURCES
lab_step before-one-identity-twice - packages/api npx vitest run --reporter=verbose "$BATCH" -t "when it comes twice in one batch"
# 2 failed: answered 200.
lab_old $BEFORE $SOURCES
lab_step before-both-at-once - packages/api npx vitest run --reporter=verbose "$BATCH" -t "with an id and an identity both"
# 2 failed: PostgreSQL ends one of the two as a deadlock.
lab_old $BEFORE $SOURCES
lab_step before-one-order - packages/api npx vitest run --reporter=verbose "$BATCH" -t "takes its identities in one order"
lab_note "the change: every step below exits 0"
lab_step postgresql-gate - . pnpm --filter @omnitwin/api test:platform-db
API_WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|walkSync|readFileSync\(" HEAD -- packages/api/src/__tests__ | grep -E "\.test\.ts$" | grep -v -- "-postgres\.test\.ts$" | sed 's|^HEAD:packages/api/||' | tr '\n' ' ')
lab_note "the API tests that read or walk its sources: $(echo $API_WALKERS | wc -w) files"
lab_step api-source-walking - packages/api npx vitest run $API_WALKERS
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-as-ci - . pnpm --filter @omnitwin/api lint
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'

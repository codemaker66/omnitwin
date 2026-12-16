#!/usr/bin/env bash
# The change as code and as an install: the API typecheck, eslint on every API file the change touches, the API
# tests that walk the source tree, the suite list's own test, the repository's tooling tests; the installed drizzle
# carries the patch; pnpm writes the lockfile as the branch has it (deprecated notes aside); the production image,
# built here, carries the patch, and the image check fails on an image built without it; and an upgrade of
# drizzle-orm that leaves the patch behind is refused by the install (last: it may leave node_modules part-changed).
# Clean: every step exits 0 except image-without-the-patch, which exits 1 on the drizzle case.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "every step exits 0 but image-without-the-patch (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"
lab_step drizzle-carries-the-patch - . bash .audit-lab/drizzle-files.sh check
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/db/client.ts src/scripts/check-required-postgres-suites.ts "$PG_SUITE" "$NEON_SUITE" "$MODEL" src/__tests__/helpers/refused-begin-cases.ts src/__tests__/helpers/refused-begin-model.ts src/__tests__/helpers/refusing-listener.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step postgres-target-guards-and-suite-list - packages/api npx vitest run --reporter=verbose src/__tests__/postgres-test-target-guards.test.ts src/__tests__/required-postgres-suites-check.test.ts
lab_step tooling-tests - . bash -c 'node --test .github/scripts/*.test.mjs'
lab_old "$BEFORE" pnpm-lock.yaml
lab_step lockfile-as-pnpm-writes-it - . bash .audit-lab/lockfile-as-written.sh
lab_step image-with-the-patch - . bash .audit-lab/image-check.sh
lab_note "the image built from the default branch's manifests (no drizzle patch): exits 1 on the drizzle case alone"
lab_old "$BEFORE" package.json pnpm-lock.yaml
lab_step image-without-the-patch - . bash .audit-lab/image-check.sh
lab_step upgrade-leaves-the-patch drizzle-upgraded-patch-left . bash .audit-lab/unused-patch.sh

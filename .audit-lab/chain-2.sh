#!/usr/bin/env bash
# The whole web suite, second half; the API typecheck; the API package's lint, whole; the API tests that walk
# the source tree; and the repository's tooling tests. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
lab_note "API tests that walk the source: $(echo $API_WALKERS | wc -w) files"
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

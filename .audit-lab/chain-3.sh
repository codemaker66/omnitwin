#!/usr/bin/env bash
# The checks that need no browser: the web package's typecheck and lint whole (the end-to-end files are in both), the
# web tests that walk the source tree, the repository's tooling tests and the browser gate's own tests, and the whole web
# suite in the two halves CI splits it into. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step browser-gate-tests - . node --test .github/gpu/*.test.mjs
lab_note "the whole web suite in two halves, as CI splits it: both must exit 0"
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2

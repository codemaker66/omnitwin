#!/usr/bin/env bash
# The web and API typechecks, the web package's own lint over all of src and e2e (the one package this change
# touches), the web tests that walk the source tree, and the repository's tooling tests. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

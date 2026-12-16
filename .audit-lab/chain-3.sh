#!/usr/bin/env bash
# The change as code: the web package's lint whole, as its own script runs it; the web typecheck; the web tests that walk
# the source tree; the tooling tests. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "the web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step web-source-walking - packages/web npx vitest run $WALKERS
lab_step tooling - . bash -c 'node --test .github/scripts/*.test.mjs'

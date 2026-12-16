#!/usr/bin/env bash
# The When ribbon stores Doors only where a person set it, and a tap moves nothing: chain 2, the web package whole
# (its typecheck, its own lint command, the tests that walk the source), the shared types (their typecheck and
# tests, for the reader of doors whose note changed), the tooling tests, and the planner's browser cases. Every step
# exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-tests - packages/types npx vitest run
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "no browser case of the repository opens the ribbon: none opens the planner with a linked event, which the ribbon needs; the planner's own cases load the page and the module that holds it"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-planner - . bash .audit-lab/browser-run.sh planner e2e/editor.spec.ts e2e/editor-interactions.spec.ts e2e/planner-chrome-v2-clear.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/planner/outcomes.txt" 2>/dev/null | cut -c1-330)

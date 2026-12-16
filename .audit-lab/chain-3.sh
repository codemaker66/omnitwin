#!/usr/bin/env bash
# The web package's lint whole, the web tests that walk the source tree, the repository's tooling tests, and the
# repository's own browser cases that take up the tape or show its button. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "the repository's own browser cases that take up the tape or show its button: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/plan-tool-pill.spec.ts e2e/editor-interactions.spec.ts e2e/editor-mobile-shell.spec.ts e2e/editor.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)

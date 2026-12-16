#!/usr/bin/env bash
# The web package whole: its typecheck, eslint on every web file the change touches, the web tests that walk
# the source tree, and the repository's tooling tests. Every step exits 0.
set -u
. .audit-lab/lib.sh
BASE=7d0cc735da6fdb73ce3ba4aab83ee1f87d592300
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
CHANGED=""
if git fetch --quiet --depth=1 origin "$BASE"; then
  CHANGED=$(git diff --name-only FETCH_HEAD HEAD -- packages/web | grep -E '\.(ts|tsx)$' | sed 's|^packages/web/||' | tr '\n' ' ')
fi
lab_note "web files the change touches: $(echo $CHANGED | wc -w)"
if [ -n "$CHANGED" ]; then
  lab_step web-eslint-changed - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $CHANGED
else
  lab_note "the changed files could not be listed against ${BASE:0:9}: eslint did not run"
fi
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "the repository's own browser cases that take up a tape, hold a piece or open the 2D view: every step exits 0"
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/plan-tool-pill.spec.ts e2e/editor-interactions.spec.ts e2e/editor-mobile-shell.spec.ts e2e/editor.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/specs/outcomes.txt" | cut -c1-330)
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
lab_note "the tape on the staged tables, on the default branch's pick box (${BEFORE:0:9}): the plan-tool-pill case must fail on its table-top tape"
lab_old "$BEFORE" packages/web/src/components/PlacedFurniture.tsx
lab_step browser-tape-before - . bash .audit-lab/browser-run.sh tape-before e2e/plan-tool-pill.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/tape-before/outcomes.txt" | cut -c1-330)
lab_note "the same case with the pick box's flag planted away: it must fail on its table-top tape"
lab_step browser-pick-box-fault instanced-pick-box-unflagged . bash .audit-lab/browser-run.sh pick-box-fault e2e/plan-tool-pill.spec.ts
while IFS= read -r line; do lab_note "$line"; done < <(head -n 4 "$LAB_OUT/browser/pick-box-fault/outcomes.txt" | cut -c1-330)

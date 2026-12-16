#!/usr/bin/env bash
# One list in a source-walking test followed a line that moved: the web tests that walk the source tree, eslint on
# that test, and the half of the whole web suite that holds it. Every step exits 0.
set -u
. .audit-lab/lib.sh
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS
lab_step web-eslint-the-list - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js src/__tests__/house-tokens.test.ts
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2

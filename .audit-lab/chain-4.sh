#!/usr/bin/env bash
# The web typecheck, eslint on the web files this change touches, the shared types package's action suites, the web
# tests that walk the source tree, and the repository's tooling tests. Every step must exit 0.
set -u
. .audit-lab/lib.sh
WEB=$(grep -E "^packages/web/src/.*\.tsx?$" .audit-lab/changed-files.txt | sed 's|^packages/web/||' | tr '\n' ' ')
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $WEB
lab_step types-action-suites - packages/types npx vitest run src/__tests__/action.test.ts src/__tests__/action-log-batch.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
FILES=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src \
  | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $FILES

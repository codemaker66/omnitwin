#!/usr/bin/env bash
# The branch merged with the default branch: both typechecks, eslint on every source and test file the change
# touches, and the repository's tooling tests. Every step must exit 0.
set -u
. .audit-lab/lib.sh
WEB=$(grep -E "^packages/web/src/.*\.tsx?$" .audit-lab/changed-files.txt | sed 's|^packages/web/||' | tr '\n' ' ')
API=$(grep -E "^packages/api/src/.*\.ts$" .audit-lab/changed-files.txt | sed 's|^packages/api/||' | tr '\n' ' ')
TYPES=$(grep -E "^packages/types/src/.*\.ts$" .audit-lab/changed-files.txt | sed 's|^packages/types/||' | tr '\n' ' ')
lab_note "files linted: web $(printf '%s' "$WEB" | wc -w), api $(printf '%s' "$API" | wc -w), types $(printf '%s' "$TYPES" | wc -w)"
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step api-eslint - packages/api node ./node_modules/eslint/bin/eslint.js $API
lab_step web-eslint - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $WEB
lab_step types-eslint - packages/types node ./node_modules/eslint/bin/eslint.js $TYPES

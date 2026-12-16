#!/usr/bin/env bash
# The editor store beside the history's sender, every web test that loads the editor store, the sign-in store or the
# action log, the API's suites for the history's route, both typechecks, eslint on the files this change touches, the
# types package's action suites, the tooling tests and the web tests that walk the source tree. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step editor-action-log - packages/web npx vitest run src/stores/__tests__/editor-store-action-log.test.ts
lab_step editor-suites - packages/web npx vitest run src/stores/__tests__/editor-store-live.test.ts src/stores/__tests__/editor-store-leaving.test.ts src/stores/__tests__/editor-store-conflict-choice.test.ts src/components/editor/__tests__/editor-bridge-autosave.test.ts src/components/dashboard/__tests__/DashboardLayout.test.tsx src/__tests__/EditorPage.startup-requests.test.tsx
FILES=$(git grep -l -E "stores/editor-store|\./editor-store|auth-store|action-log" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that load the editor store, the sign-in store or the action log: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-tests-beside-the-stores - packages/web npx vitest run $FILES
lab_step action-log-postgres - packages/api npx vitest run src/__tests__/action-log-postgres.test.ts
lab_step routes-schema-and-limits - packages/api npx vitest run src/__tests__/action-log-routes.test.ts src/__tests__/action-log-schema.test.ts src/__tests__/rate-limit-identity.test.ts src/__tests__/not-found-requests.test.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
WEB=$(grep -E "^packages/web/src/.*\.tsx?$" .audit-lab/changed-files.txt | sed 's|^packages/web/||' | tr '\n' ' ')
lab_step web-eslint - packages/web node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js $WEB
lab_step types-action-suites - packages/types npx vitest run src/__tests__/action.test.ts src/__tests__/action-log-batch.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
FILES=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src \
  | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $FILES

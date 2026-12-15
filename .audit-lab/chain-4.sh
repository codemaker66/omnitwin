#!/usr/bin/env bash
# The web tests that walk the source tree, and the planner's own files beside the contract test.
set -u
. .audit-lab/lib.sh
FILES=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src \
  | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $FILES
lab_step action-log-sync - packages/web npx vitest run src/stores/__tests__/action-log-sync.test.ts
lab_step action-log-store - packages/web npx vitest run src/stores/__tests__/action-log-store.test.ts
lab_step editor-store-action-log - packages/web npx vitest run src/stores/__tests__/editor-store-action-log.test.ts
lab_step time-machine - packages/web npx vitest run src/lib/__tests__/time-machine.test.ts
lab_step planner-edit-commands - packages/web npx vitest run src/lib/__tests__/planner-edit-commands.test.ts

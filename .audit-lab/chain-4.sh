#!/usr/bin/env bash
# Before any change: the suites beside the saving rules, as the joined head has them.
set -u
. .audit-lab/lib.sh
lab_step identity-cases - packages/web npx vitest run src/lib/layout-live/__tests__/piece-identity.test.ts src/lib/__tests__/unheard-save.test.ts
lab_step identity-sessions - packages/web npx vitest run src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
lab_step store-saving - packages/web npx vitest run src/stores/__tests__/editor-store-conflict-choice.test.ts src/stores/__tests__/editor-store-leaving.test.ts src/stores/__tests__/editor-store-save-facts.test.ts

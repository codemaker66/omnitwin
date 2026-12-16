#!/usr/bin/env bash
# Two older cases now make the person's choice before another layout opens over unsaved work. The typecheck, the web
# package's own lint, the two files, and the editor store's suites. Every step exits 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-lint-as-ci - . pnpm --filter @omnitwin/web lint
lab_step the-two-files - packages/web npx vitest run src/stores/__tests__/editor-store-history.test.ts src/stores/__tests__/editor-store-request-ownership.test.ts
lab_step editor-store-suites - packages/web npx vitest run src/stores/__tests__/editor-store src/__tests__/editor-store.test.ts

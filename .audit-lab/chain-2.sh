#!/usr/bin/env bash
# The web side of the pushed commit: the typecheck, eslint on the changed files, and the test files beside them.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/components/editor/cockpit/WhenRibbon.tsx src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/pages/diary/hooks/useCalendar.ts
lab_step ribbon-component - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
lab_step calendar-hook - packages/web npx vitest run src/pages/diary/hooks/__tests__/useCalendar.test.ts
lab_step ribbon-requests - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts

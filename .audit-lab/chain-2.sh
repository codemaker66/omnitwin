#!/usr/bin/env bash
# The branch merged with the default branch, web side: the typecheck, eslint on the changed files, and the test
# files of the ribbon, the calendar hook, its two boards and the cockpit's bottom bar. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/components/editor/cockpit/WhenRibbon.tsx src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/pages/diary/hooks/useCalendar.ts
lab_step cockpit-folder - packages/web npx vitest run src/components/editor/cockpit/__tests__
lab_step diary-folder - packages/web npx vitest run src/pages/diary
lab_step day-board - packages/web npx vitest run src/pages/hallkeeper/__tests__/DayBoardPage.test.tsx

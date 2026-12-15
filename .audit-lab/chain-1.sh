#!/usr/bin/env bash
# The route and what shares the calendar hook: the route's PostgreSQL suite (as committed, then with one more case,
# against the route as it is and as it stood before), the typechecks, eslint on the changed files, the hook's suite
# and the lab's cases on how it numbers reads, the two boards that use the same hook, and the ribbon's other files.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

lab_note "the route: its PostgreSQL suite, then the same with a case that records what a failed feed write answers, saves, reports and logs"
lab_step route-suite - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts
route_probe route-with-the-shared-helper -
route_probe route-as-it-stood-before route-with-its-own-report-function
lab_step route-report-same-as-before - . node .audit-lab/same-notes.mjs route-with-the-shared-helper route-as-it-stood-before

lab_note "types and lint on the candidate"
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step api-eslint-events-route - packages/api node ./node_modules/eslint/bin/eslint.js src/routes/events.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/components/editor/cockpit/WhenRibbon.tsx src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/pages/diary/hooks/useCalendar.ts

lab_note "the calendar hook: its own suite, then with the lab's cases on how reads are numbered"
lab_step calendar-hook - packages/web npx vitest run src/pages/diary/hooks/__tests__/useCalendar.test.ts
hook_probe hook-numbering -
hook_probe hook-numbering-with-a-read-numbered-as-it-lands read-numbered-as-it-lands
hook_probe hook-numbering-with-a-read-ahead-numbered-as-it-lands read-ahead-numbered-as-it-lands

lab_note "the hook's other callers, and the ribbon's other test files"
lab_step diary-board - packages/web npx vitest run src/pages/diary/__tests__/DiaryBoardPage.test.tsx
lab_step day-board - packages/web npx vitest run src/pages/hallkeeper/__tests__/DayBoardPage.test.tsx
lab_step ribbon-client - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.client.test.tsx
lab_step ribbon-requests - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts
lab_step ribbon-requests-with-a-fresh-key rest-retry-with-a-fresh-idempotency-key packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts
ribbon_suite ribbon-component -

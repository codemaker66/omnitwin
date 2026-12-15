#!/usr/bin/env bash
# The When ribbon, the booking a marker move names: chain 2, clean runs of the web half.
set -u
. .audit-lab/lib.sh

lab_step ribbon-component - packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
lab_step ribbon-client - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.client.test.tsx
lab_step ribbon-model - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts
lab_step ribbon-phases - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts
lab_step ribbon-plan - packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts
lab_step ribbon-requests - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts
lab_step calendar-hook - packages/web npx vitest run src/pages/diary/hooks/__tests__/useCalendar.test.ts
lab_step cockpit-folder - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit
lab_step diary-folder - packages/web npx vitest run src/pages/diary
lab_step day-board - packages/web npx vitest run src/pages/hallkeeper/__tests__/DayBoard src/pages/hallkeeper/__tests__/day-board
FILES=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src \
  | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $FILES
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/components/editor/cockpit/WhenRibbon.tsx src/components/editor/cockpit/when-ribbon-model.ts src/components/editor/cockpit/when-ribbon-phases.ts src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts src/pages/diary/hooks/__tests__/useCalendar.test.ts

# The tooling tests: exit 0.
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

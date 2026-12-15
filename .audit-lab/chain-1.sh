#!/usr/bin/env bash
# The ribbon's branch as it goes out: the whole web suite's first half, the typechecks and the linter. Every step
# must exit 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/components/editor/cockpit/WhenRibbon.tsx src/components/editor/cockpit/when-ribbon-model.ts src/components/editor/cockpit/when-ribbon-phases.ts src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts src/pages/diary/hooks/__tests__/useCalendar.test.ts

#!/usr/bin/env bash
# The When ribbon merged with the default branch as it now stands (the hallkeeper sheet's doors change landed): chain 1,
# what the default branch's side could change. The ribbon's suites, the sheet's doors test that reads every save of the
# ribbon, the shared types' typecheck and tests, and the web typecheck. Every step exits 0.
set -u
. .audit-lab/lib.sh
D=src/components/editor/cockpit/__tests__
lab_step ribbon-component - packages/web timeout -k 15 900 npx vitest run $D/WhenRibbon.test.tsx
lab_step ribbon-model-plan-and-rest - packages/web timeout -k 15 900 npx vitest run $D/WhenRibbon.client.test.tsx $D/when-ribbon-model.test.ts $D/when-ribbon-phases.test.ts $D/when-ribbon-plan.test.ts $D/when-ribbon-requests.test.ts $D/when-ribbon-copy.test.ts $D/when-ribbon-entry.test.ts $D/when-ribbon-price.test.ts $D/when-ribbon-tick.test.ts
lab_step sheet-doors-through-the-ribbon - packages/web timeout -k 15 300 npx vitest run $D/when-ribbon-sheet-doors.test.ts
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-tests - packages/types npx vitest run
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck

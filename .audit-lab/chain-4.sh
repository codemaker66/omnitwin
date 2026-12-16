#!/usr/bin/env bash
# The checks beside the build: typecheck, eslint on the changed files, the edited test files and their neighbours,
# the web tests that walk the source tree, the tooling tests, the module graph before and after, and the case that
# the layout summary panel was never drawn, run on the default branch's App.
set -u
. .audit-lab/lib.sh
BASE=27c17a0b291e02cb71f9b199e312bbb680500f93
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/App.tsx src/lib/seating-counts.ts src/components/GrandHallRoom.tsx src/__tests__/sspp-performance-budget.test.ts src/__tests__/public-claim-guard.test.ts src/__tests__/dashboard.test.ts src/__tests__/auth-components.test.ts src/components/editor/cockpit/__tests__/banned-verdicts.test.tsx
lab_step edited-tests-and-neighbours - packages/web npx vitest run src/__tests__/sspp-performance-budget.test.ts src/__tests__/public-claim-guard.test.ts src/__tests__/dashboard.test.ts src/__tests__/auth-components.test.ts src/components/editor/cockpit/__tests__/banned-verdicts.test.tsx src/__tests__/App.test.tsx src/components/__tests__/GrandHallRoom.test.tsx src/components/__tests__/BookmarkPanel.test.ts src/components/rooms/__tests__/RoomSplatScene.test.tsx src/__tests__/save-send-panel.test.ts src/components/editor/cockpit/__tests__/PlannerCockpit.test.tsx src/lib/__tests__/seating-counts.test.ts
WALKERS=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(echo $WALKERS | wc -w) files"
lab_step source-walking-tests - packages/web npx vitest run $WALKERS
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "module graph: the default branch, then the change; the comparison must exit 0"
lab_step graph-change - . node .audit-lab/graph.mjs change
lab_old "$BASE" packages/web/src
lab_step graph-default-branch - . node .audit-lab/graph.mjs default-branch
lab_step graph-compare - . node .audit-lab/graph-compare.mjs default-branch change
lab_note "the layout summary panel on the default branch's App: must exit 0 (never drawn by the cockpit)"
lab_old "$BASE" packages/web/src/App.tsx packages/web/src/components/editor/PlannerSpatialHud.tsx packages/web/src/lib/layout-intelligence.ts
lab_probe planner-hud-never-drawn.test.tsx packages/web/src/components/editor/cockpit/__tests__/zz-lab-planner-hud-never-drawn.test.tsx
lab_step panel-never-drawn-on-default-branch - packages/web npx vitest run src/components/editor/cockpit/__tests__/zz-lab-planner-hud-never-drawn.test.tsx
lab_note "planted: App draws the panel whatever it is told; the same case must exit 1"
lab_old "$BASE" packages/web/src/App.tsx packages/web/src/components/editor/PlannerSpatialHud.tsx packages/web/src/lib/layout-intelligence.ts
lab_probe planner-hud-never-drawn.test.tsx packages/web/src/components/editor/cockpit/__tests__/zz-lab-planner-hud-never-drawn.test.tsx
lab_step panel-drawn-when-planted panel-drawn-on-the-desktop packages/web npx vitest run src/components/editor/cockpit/__tests__/zz-lab-planner-hud-never-drawn.test.tsx

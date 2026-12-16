#!/usr/bin/env bash
# The layout summary panel on the default branch's App: mounted by App alone, and never drawn by the cockpit (must
# exit 0); then, with App planted to draw it whatever it is told, the same cases must exit 1.
set -u
. .audit-lab/lib.sh
BASE=27c17a0b291e02cb71f9b199e312bbb680500f93
CASE=src/components/editor/cockpit/__tests__/zz-lab-planner-hud-never-drawn.test.tsx
OLD="packages/web/src/App.tsx packages/web/src/components/editor/PlannerSpatialHud.tsx packages/web/src/lib/layout-intelligence.ts"
lab_old "$BASE" $OLD
lab_probe planner-hud-never-drawn.test.tsx packages/web/$CASE
lab_step panel-never-drawn-on-default-branch - packages/web npx vitest run --reporter=verbose $CASE
lab_old "$BASE" $OLD
lab_probe planner-hud-never-drawn.test.tsx packages/web/$CASE
lab_step panel-drawn-when-planted panel-drawn-on-the-desktop packages/web npx vitest run --reporter=verbose $CASE

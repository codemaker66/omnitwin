#!/usr/bin/env bash
# Two planners in one layout, each with the planner's own store, autosave and live client, one of them taking a table
# away that the other is moving: do both screens and the saved layout end in agreement, and does the last change win?
# On the change as it stands, and with the rule taken out that a piece taken away is no longer yielded.
set -u
. .audit-lab/lib.sh
CASES=src/lib/layout-live/__tests__/zz-lab-two-planners.test.ts
put() { lab_probe two-planners.test.ts "packages/web/$CASES"; }
put
lab_step named - packages/web env LAB_STEP=named npx vitest run "$CASES" -t "a table one planner takes away"
put
lab_step generated - packages/web env LAB_STEP=generated npx vitest run "$CASES" -t "generated sessions"
lab_note "the rule taken out: the named cases must fail where a newer save is met, and the generated figures are to be compared"
put
lab_step named-still-yielded taking-away-a-piece-leaves-it-yielded packages/web env LAB_STEP=named-still-yielded npx vitest run "$CASES" -t "a table one planner takes away"
put
lab_step generated-still-yielded taking-away-a-piece-leaves-it-yielded packages/web env LAB_STEP=generated-still-yielded npx vitest run "$CASES" -t "generated sessions"

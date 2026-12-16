#!/usr/bin/env bash
# The When ribbon stores Doors only where a person set it, and a tap moves nothing: chain 1, the ribbon's own suites
# three times over (with the hallkeeper sheet's doors test, which reads every save of it), the cockpit folder, and a
# planted fault for each rule of a tap.
set -u
. .audit-lab/lib.sh
D=src/components/editor/cockpit/__tests__
CASES=$D/WhenRibbon.test.tsx

# ---------------------------------------------------------------------------------------------------------------
# Clean, three times over: every step exits 0.
# ---------------------------------------------------------------------------------------------------------------
for run in first second third; do
  lab_step ribbon-component-$run-run - packages/web timeout -k 15 900 npx vitest run $CASES
  lab_step ribbon-model-plan-sheet-and-rest-$run-run - packages/web timeout -k 15 900 npx vitest run $D/WhenRibbon.client.test.tsx $D/when-ribbon-model.test.ts $D/when-ribbon-phases.test.ts $D/when-ribbon-plan.test.ts $D/when-ribbon-sheet-doors.test.ts $D/when-ribbon-requests.test.ts $D/when-ribbon-copy.test.ts $D/when-ribbon-entry.test.ts $D/when-ribbon-price.test.ts $D/when-ribbon-tick.test.ts
done
lab_step cockpit-folder - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit

# ---------------------------------------------------------------------------------------------------------------
# One planted fault per rule of a tap, each run against the cases named for it: every step exits 1.
# ---------------------------------------------------------------------------------------------------------------
# 3 failed (0, 1 and 2 px), each at the legend read before the release: Doors 19:30, expected 19:37.
lab_step fault-marker-tap-moves-it marker-tap-moves-it packages/web npx vitest run $CASES -t "px of travel on a marker off the quarter hour"
# 1 failed: the waiting Clear-down nudge is saved; moveMock was called.
lab_step fault-tap-saves-a-waiting-nudge marker-tap-saves-a-waiting-nudge packages/web npx vitest run $CASES -t "while a nudge from the keys waits for Enter"
# 2 failed: the 20 px drag reads Doors 19:15, expected 19:00; the 10 px drag moves nothing, expected Doors 19:15.
lab_step fault-drag-counted-from-the-threshold marker-drag-counted-from-the-threshold packages/web npx vitest run $CASES -t "a real drag goes from where it was pressed|a pointer drag of Doors saves as the keyboard does"
# 2 failed (0 and 2 px), each at the landing shadow, which is there.
lab_step fault-bar-tap-moves-it bar-tap-moves-it packages/web npx vitest run $CASES -t "px of travel on a booking off the quarter hour"
# 1 failed: the bar's offset at 3 px of travel is 0, expected 3.
lab_step fault-bar-still-inside-the-threshold bar-still-inside-the-threshold packages/web npx vitest run $CASES -t "a real drag goes from where it was pressed"

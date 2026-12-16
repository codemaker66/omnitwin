#!/usr/bin/env bash
# The When ribbon, an answer to its Doors line from the keys: chain 1, the ribbon's component suite three times over,
# and the planted faults of where the keys go after an answer.
set -u
. .audit-lab/lib.sh
CASES=src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx

# Clean, three times over: every step exits 0.
for run in first second third; do
  lab_step ribbon-component-$run-run - packages/web timeout -k 15 900 npx vitest run $CASES
done

# 3 failed (Set Doors, Leave it, Escape on Leave it): the focus is on the bar, expected Live's marker.
lab_step fault-answer-gives-the-keys-to-the-bar doors-answer-gives-the-keys-to-the-bar packages/web npx vitest run $CASES -t "the keys go back to Live.s marker"
# The rule as it was on the last run: 2 failed (Set Doors, Leave it), the focus on the page's body, as that run showed;
# Escape on Leave it passes. A click with no pointer press after keys the planner's listener never heard.
lab_step fault-answer-by-the-last-input answer-goes-by-the-planners-last-input packages/web npx vitest run $CASES -t "the keys go back to Live.s marker"
# The pointer's answers keep the arrows the room's, under either rule: exits 0, 2 passed.
lab_step answer-by-the-pointer-under-the-last-input answer-goes-by-the-planners-last-input packages/web npx vitest run $CASES -t "answered with the pointer"

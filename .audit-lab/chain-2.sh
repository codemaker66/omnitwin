#!/usr/bin/env bash
# The new cases, three times over (the hand at every camera height and near and above eye level, a camera brought
# down mid-carry, the walls, the keys, the seats beside a wall, the inspector, a door's "Move it clear", the 2D plan's
# drag, the banner and its words, the plan replaced under a carry, a set of 200 chairs carried past a wall); the new
# cases on master's sources, where each of the four files that run there must fail, on its own cases, by what they assert; the cases written
# for the last review on the sources as the pushed head has them, where each must fail; one planted fault per rule,
# each failing the case named for it; the cost of one pointer move before and after, on this runner; and last, the
# browser cases of chain 4 on master's sources, in Chromium on a live stack of this chain's own: every case must reach
# what it is about and fail on that, which the verdict step after it reads from the run's report.
# On the candidate every step but the master, pushed-head and fault steps exits 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
MASTER=7b07ca0354fac67b3a1b54f87016b9eac00b9d67
PUSHED=4c248645527314712132aa2bb52aff42cee73ac8
S=src
HAND=$S/components/__tests__/SelectionSystem.room-edge.test.tsx
KEYS=$S/lib/__tests__/room-edge-keys.test.tsx
BANNER=$S/__tests__/save-error-toast-outside-room.test.tsx
PLAN=$S/__tests__/blueprint-room-edge.test.tsx
FLOORS=$S/data/__tests__/drawn-floor-inside-stored.test.ts
REPLACED=$S/components/__tests__/SelectionSystem.plan-replaced.test.tsx
SET=$S/lib/__tests__/room-edge-set.test.ts
NEW="$HAND $KEYS $BANNER $PLAN $FLOORS $REPLACED $SET"
# The sources this change touches, as master has them (the new rule file stays: master's sources never import it).
OLD="packages/web/src/components/SelectionSystem.tsx packages/web/src/lib/furniture-drag.ts packages/web/src/stores/placement-store.ts packages/web/src/lib/planner-keymap.ts packages/web/src/components/editor/cockpit/SelectedFurnitureInspector.tsx packages/web/src/lib/door-clear-actions.ts packages/web/src/pages/BlueprintPage.tsx packages/web/src/pages/EditorPage.tsx"
# The files the last repairs touch, as the pushed head has them.
BEFORE="packages/web/src/components/SelectionSystem.tsx packages/web/src/stores/placement-store.ts packages/web/src/lib/outside-room-refusal.ts packages/web/src/lib/room-edge.ts"

# The lines one probe run wrote about what a pointer move costs, into the table.
edge_cost_notes() {
  local log="$LAB_OUT/logs/$LAB_CHAIN-$1.log"
  grep -a "edge-cost:" "$log" 2>/dev/null | sed 's/^[[:space:]]*//' | while IFS= read -r line; do lab_note "$1: $line"; done
}

lab_note "the candidate: every step exits 0"
lab_step new-cases - packages/web npx vitest run --reporter=verbose $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"

lab_note "the new cases on master's sources: each step must fail, on its own cases, by an assertion"
lab_old "$MASTER" $OLD
lab_step hand-on-master - packages/web npx vitest run --reporter=verbose $HAND
lab_old "$MASTER" $OLD
lab_step keys-on-master - packages/web npx vitest run --reporter=verbose $KEYS
lab_old "$MASTER" $OLD
lab_step banner-on-master - packages/web npx vitest run --reporter=verbose $BANNER
lab_old "$MASTER" $OLD
lab_step plan-on-master - packages/web npx vitest run --reporter=verbose $PLAN
lab_note "the drawn floors inside the stored outlines hold on master too, by design: they guard that the rooms stay so"
lab_note "the plan replaced under a carry has nothing to fail on master: the set-back is new with this change, so master writes nothing back"

lab_note "the cases written for the last review, on the sources as the pushed head has them: each step must fail, on those cases only"
lab_old "$PUSHED" $BEFORE
lab_step replaced-plan-on-pushed-head - packages/web npx vitest run --reporter=verbose $REPLACED
lab_old "$PUSHED" $BEFORE
lab_step seats-on-pushed-head - packages/web npx vitest run --reporter=verbose $KEYS -t "beside a wall"
lab_old "$PUSHED" $BEFORE
lab_step words-on-pushed-head - packages/web npx vitest run --reporter=verbose $BANNER -t "brought back in"
lab_old "$PUSHED" $BEFORE
lab_step camera-on-pushed-head - packages/web npx vitest run --reporter=verbose $HAND -t "camera brought down to the plane"
lab_old "$PUSHED" $BEFORE
lab_step edge-set-on-pushed-head - packages/web npx vitest run --reporter=verbose $SET
lab_note "the set's first case (the stop at the wall) holds on the pushed head too: only its second case, the questions asked, fails there"

lab_note "one fault planted for each rule: every step must fail, on the case named"
lab_step grabbed-on-the-floor-fault grabbed-on-the-floor packages/web npx vitest run $HAND -t "stays under the pointer where it was grabbed"
lab_step grab-plane-unbounded-fault grab-plane-unbounded packages/web npx vitest run $HAND -t "grabbed near or above the camera's height"
lab_step held-point-behind-the-eye-fault held-point-behind-the-eye packages/web npx vitest run $HAND -t "looks up at it close by"
lab_step hand-passes-the-wall-fault hand-passes-the-wall packages/web npx vitest run $HAND -t "carried past a wall"
lab_step grid-snaps-through-the-wall-fault grid-snaps-through-the-wall packages/web npx vitest run $HAND -t "stops at the (west|east) wall"
lab_step let-go-outside-stays-outside-fault let-go-outside-stays-outside packages/web npx vitest run $HAND -t "is set back where it was taken up"
lab_step nudge-passes-the-wall-fault nudge-passes-the-wall packages/web npx vitest run $KEYS -t "arrow nudges"
lab_step turn-swings-a-chair-out-fault turn-swings-a-chair-out packages/web npx vitest run $KEYS -t "would swing a chair out"
lab_step typed-position-passes-the-wall-fault typed-position-passes-the-wall packages/web npx vitest run $KEYS -t "position typed in the inspector"
lab_step door-move-passes-the-wall-fault door-move-passes-the-wall packages/web npx vitest run $KEYS -t "Move it clear"
lab_step plan-drag-passes-the-wall-fault plan-drag-passes-the-wall packages/web npx vitest run $PLAN -t "dragged in the 2D plan"
lab_step press-off-the-floor-drops-the-hold-fault press-off-the-floor-drops-the-hold packages/web npx vitest run $HAND -t "grabbed near or above the camera's height"
lab_step cut-off-drag-leaves-it-outside-fault cut-off-drag-leaves-it-outside packages/web npx vitest run $HAND -t "when the carry is cut off"
lab_step typed-field-keeps-the-typed-number-fault typed-field-keeps-the-typed-number packages/web npx vitest run $KEYS -t "the field says where"
lab_step typed-change-unsaid-fault typed-change-unsaid packages/web npx vitest run $KEYS -t "the line says the number was changed"
lab_step door-held-short-counts-as-clear-fault door-held-short-counts-as-clear packages/web npx vitest run $KEYS -t "Move it clear"
lab_step hand-stops-on-the-wall-line-fault hand-stops-on-the-wall-line packages/web npx vitest run $KEYS -t "a millimetre inside the wall at every turn"
lab_step banner-says-outside-after-it-is-back-fault banner-says-outside-after-it-is-back packages/web npx vitest run $BANNER -t "since brought back in"
lab_step drawn-floor-wider-than-stored-fault drawn-floor-wider-than-stored packages/web npx vitest run $FLOORS -t "stands inside the Grand Hall"
lab_step page-judges-a-millimetre-off-fault page-judges-a-millimetre-off packages/web npx vitest run $BANNER -t "names exactly the pieces the API refuses"
lab_step banner-names-no-piece-fault banner-names-no-piece packages/web npx vitest run $BANNER -t "says which table"
lab_step full-stop-twice-fault full-stop-twice packages/web npx vitest run $BANNER -t "ends the API's own sentence once"
lab_step set-back-onto-a-replaced-plan-fault set-back-onto-a-replaced-plan packages/web npx vitest run $REPLACED
lab_step seats-set-past-the-wall-fault seats-set-past-the-wall packages/web npx vitest run $KEYS -t "beside a wall"
lab_step back-inside-says-every-piece-fault back-inside-says-every-piece packages/web npx vitest run $BANNER -t "brought back in"
lab_step camera-below-the-plane-reverses-the-carry-fault camera-below-the-plane-reverses-the-carry packages/web npx vitest run $HAND -t "camera brought down to the plane"
lab_step edge-asks-about-every-piece-fault edge-asks-about-every-piece packages/web npx vitest run $SET -t "asks only about the pieces"
lab_step edge-clears-pieces-that-reach-the-wall-fault edge-clears-pieces-that-reach-the-wall packages/web npx vitest run $SET -t "stops at the wall a millimetre inside"

lab_note "what one pointer move costs the edge, a set of 200 chairs carried past a wall: before (the pushed head's rule file) and after, on this runner"
lab_note "runner: $(cat /sys/class/dmi/id/sys_vendor 2>/dev/null || echo unknown)"
lab_old "$PUSHED" packages/web/src/lib/room-edge.ts
lab_probe zz-lab-edge-cost.test.ts packages/web/src/lib/__tests__/zz-lab-edge-cost.test.ts
lab_step edge-cost-before - packages/web npx vitest run src/lib/__tests__/zz-lab-edge-cost.test.ts
edge_cost_notes edge-cost-before
lab_probe zz-lab-edge-cost.test.ts packages/web/src/lib/__tests__/zz-lab-edge-cost.test.ts
lab_step edge-cost-after - packages/web npx vitest run src/lib/__tests__/zz-lab-edge-cost.test.ts
edge_cost_notes edge-cost-after

lab_note "the carried table in a browser, on master's sources: the development server starts over them, and the run must fail"
SPEC=e2e/zz-lab-table-in-room.spec.ts
stack_up_or_stop
lab_old "$MASTER" $OLD
lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
lab_probe zz-lab-table-in-room.spec.ts packages/web/$SPEC
lab_step table-in-room-master - . bash -c "bash .audit-lab/stack.sh web-again && PROBE_LABEL=master bash .audit-lab/run-browsers.sh table-in-room-master $SPEC"
lab_note "and for the right reason: this step exits 0 when every case failed on the carry, or on the banner's words, and on nothing before it"
lab_step master-fails-as-it-must - . node .audit-lab/master-verdict.mjs "$LAB_OUT/browsers/table-in-room-master/results.json"
notes_to_table table-in-room.txt "the cases wrote nothing to notes/table-in-room.txt: read logs/$LAB_CHAIN-table-in-room-master.log"

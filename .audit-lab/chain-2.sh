#!/usr/bin/env bash
# The new cases, three times over (the hand at every camera height and near and above eye level, the walls, the keys, the
# inspector, a door's "Move it clear", the 2D plan's drag, the banner); the new cases on master's
# sources, where each file must fail, on its own cases, by what they assert; and one planted fault per rule, each
# failing the case named for it (chain 1 runs the whole suite). Last, the browser cases of chain 4 on master's sources,
# in Chromium on a live stack of this chain's own: every case must reach what it is about and fail on that, which the
# verdict step after it reads from the run's report. On the candidate every step but the master and fault steps exits 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
MASTER=8d6b98c43eed4cdd37a405093191ca5ba631764e
S=src
HAND=$S/components/__tests__/SelectionSystem.room-edge.test.tsx
KEYS=$S/lib/__tests__/room-edge-keys.test.tsx
BANNER=$S/__tests__/save-error-toast-outside-room.test.tsx
PLAN=$S/__tests__/blueprint-room-edge.test.tsx
FLOORS=$S/data/__tests__/drawn-floor-inside-stored.test.ts
NEW="$HAND $KEYS $BANNER $PLAN $FLOORS"
# The sources this change touches, as master has them (the new rule file stays: master's sources never import it).
OLD="packages/web/src/components/SelectionSystem.tsx packages/web/src/lib/furniture-drag.ts packages/web/src/stores/placement-store.ts packages/web/src/lib/planner-keymap.ts packages/web/src/components/editor/cockpit/SelectedFurnitureInspector.tsx packages/web/src/lib/door-clear-actions.ts packages/web/src/pages/BlueprintPage.tsx packages/web/src/pages/EditorPage.tsx"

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

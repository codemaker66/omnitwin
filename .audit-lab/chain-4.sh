#!/usr/bin/env bash
# In Chromium on the live stack (a database of its own, the API in test mode, the development server): a table
# carried by its top past each wall of the Grand Hall at a low and a high camera, by the mouse; and a save refused for
# a table past the wall, as an older page left the run's. On the candidate the step exits 0. On master's sources the
# same step must fail: the table runs ahead of the hand and stops nowhere, and the banner names no table.
# One line per case in notes/table-in-room.txt; stills in stills/ (1280 x 720 and 390 x 844).
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
MASTER=a9e57be6ab295bfd9f9839c73ae9ea6850c752dc
OLD="packages/web/src/components/SelectionSystem.tsx packages/web/src/lib/furniture-drag.ts packages/web/src/stores/placement-store.ts packages/web/src/lib/planner-keymap.ts packages/web/src/components/editor/cockpit/SelectedFurnitureInspector.tsx packages/web/src/lib/door-clear-actions.ts packages/web/src/pages/BlueprintPage.tsx packages/web/src/pages/EditorPage.tsx"
SPEC=e2e/zz-lab-table-in-room.spec.ts

stack_up_or_stop

lab_note "the candidate: the step exits 0"
lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
lab_probe zz-lab-table-in-room.spec.ts packages/web/$SPEC
lab_step table-in-room-candidate - . env PROBE_LABEL=candidate bash .audit-lab/run-browsers.sh table-in-room-candidate $SPEC

lab_note "master's sources, the development server reading them: the step must fail"
lab_old "$MASTER" $OLD
lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
lab_probe zz-lab-table-in-room.spec.ts packages/web/$SPEC
lab_step table-in-room-master - . bash -c "sleep 5 && PROBE_LABEL=master bash .audit-lab/run-browsers.sh table-in-room-master $SPEC"
notes_to_table table-in-room.txt "the cases wrote nothing to notes/table-in-room.txt: read logs/$LAB_CHAIN-table-in-room-candidate.log"

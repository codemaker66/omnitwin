#!/usr/bin/env bash
# In Chromium on the live stack (a database of its own, the API in test mode, the development server), on the
# candidate: a table carried by its top past each wall of the Grand Hall at a low and a high camera, by the mouse; a
# projector screen grabbed near its top from eye height; and a save refused for a table past the wall, as an older page
# left the run's. Every step exits 0. Chain 2 runs the same cases on master's sources, where they must fail.
# One line per case in notes/table-in-room.txt; stills in stills/ (1280 x 720 and 390 x 844).
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh
SPEC=e2e/zz-lab-table-in-room.spec.ts

stack_up_or_stop

lab_note "the candidate: the step exits 0, all ten cases"
lab_probe zz-lab-live-stack.ts packages/web/e2e/zz-lab-live-stack.ts
lab_probe zz-lab-table-in-room.spec.ts packages/web/$SPEC
lab_step table-in-room-candidate - . env PROBE_LABEL=candidate bash .audit-lab/run-browsers.sh table-in-room-candidate $SPEC
notes_to_table table-in-room.txt "the cases wrote nothing to notes/table-in-room.txt: read logs/$LAB_CHAIN-table-in-room-candidate.log"

#!/usr/bin/env bash
# A table let go past the room's wall, as a long mouse drag can leave one, met in the planner's own stores over a
# stand-in of the API that refuses whole each save storing a piece off the floor (422), after the revision, as the
# save routes do. Judged: the person's work stays and says why; a colleague's change arrives meanwhile; once the
# table is taken back one save stores everything once, a new table under the identity its first save carried. Then
# each half taken out alone, the case failing: the work dropped on the refusal; the new table's identity forgotten.
# Needs no stack; needs the planner's stand-in layout, which this change brings.
set -u
. .audit-lab/lib.sh
PROBE=src/lib/layout-live/__tests__/zz-lab-off-the-floor.test.ts

lab_note "a table off the floor, refused, then taken back: the step below exits 0"
lab_probe zz-lab-off-the-floor.test.ts packages/web/$PROBE
lab_step off-the-floor - packages/web npx vitest run --reporter=verbose "$PROBE"

lab_note "each half taken out alone: both steps below fail, on the one case"
lab_probe zz-lab-off-the-floor.test.ts packages/web/$PROBE
lab_step off-the-floor-work-dropped a-refused-save-drops-the-work packages/web npx vitest run --reporter=verbose "$PROBE"
lab_probe zz-lab-off-the-floor.test.ts packages/web/$PROBE
lab_step off-the-floor-identities-forgotten a-refused-save-forgets-its-identities packages/web npx vitest run --reporter=verbose "$PROBE"

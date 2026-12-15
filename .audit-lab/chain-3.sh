#!/usr/bin/env bash
# A guests' note put back by writing back what was read, what a failed allergy statement leaves behind, the order
# of the locks beside the other writers, and the night's words. What each step should end with is above it.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
# exit 1 in the case of this code: the write brings the guests' note back for a night
probe_step put-back - zz-lab-put-back.test.ts
# exit 0: with the sheets locked as they are read the other run's statement waits, and the note stays gone
probe_step put-back-with-rows-locked-as-read rows-locked-as-they-are-read zz-lab-put-back.test.ts
# exit 0: the steps after a failed statement run on a sound session, and the night says what failed
probe_step after-a-failure - zz-lab-after-a-failure.test.ts
# exit 0: no deadlock with the code before the change, and no save kept waiting by the log
probe_step lock-order - zz-lab-lock-order.test.ts
# exit 0: a clean night's lines word for word, the job's own process, and the manual route's message
probe_step night - zz-lab-night.test.ts

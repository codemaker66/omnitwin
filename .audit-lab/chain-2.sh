#!/usr/bin/env bash
# The same two questions with saved revisions and sheets locked as they are read and no second check in the
# writes, and the committed tests on that form. Every step here must exit 0. The write-cost step comes last.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
suite_step suite-with-rows-locked-as-read rows-locked-as-they-are-read dietary-retention-postgres.test.ts
suite_step errors-with-rows-locked-as-read rows-locked-as-they-are-read dietary-retention-errors.test.ts
suite_step erasure-with-rows-locked-as-read rows-locked-as-they-are-read people-erasure-postgres.test.ts -t "piece-note retention"
probe_step same-bytes-with-rows-locked-as-read rows-locked-as-they-are-read zz-lab-same-bytes.test.ts
probe_step write-cost-with-rows-locked-as-read rows-locked-as-they-are-read zz-lab-write-cost.test.ts

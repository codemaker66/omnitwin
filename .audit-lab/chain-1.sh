#!/usr/bin/env bash
# The batched reads. A locked batch beside rows another transaction changes, the edges of a batch against the code
# before the change, and the plan of every read on a large database. The read-plans step comes last: it fills the
# job's database. What each step should end with is in the line above it.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
# exit 0: every locked batch is filled from the rows beyond the ones that changed, and no note is left
probe_step short-batch - zz-lab-short-batch.test.ts
# exit 1: with the rows chosen before they are locked, a short batch ends the loop early and notes are left
probe_step short-batch-with-rows-chosen-first logged-rows-chosen-before-they-are-locked zz-lab-short-batch.test.ts
# exit 0: the committed cases of two runs at once do not notice that same mistake
suite_step suite-with-rows-chosen-first logged-rows-chosen-before-they-are-locked dietary-retention-postgres.test.ts -t "passes run at once"
# exit 1: the committed cases notice rows skipped instead of waited for
suite_step suite-with-held-rows-skipped held-rows-are-skipped dietary-retention-postgres.test.ts -t "passes run at once"
# exit 1: the committed case notices a loop that ends after one batch
suite_step suite-with-one-batch-only loop-ends-after-its-first-batch dietary-retention-postgres.test.ts -t "batch at a time"
# exit 0: counts, audit rows and reads at 0, 1, 24, 25, 26, 50 and 51 rows, rows left alone, a note cleared in between
probe_step batch-edges - zz-lab-batch-edges.test.ts
# exit 1: from 25 rows up
probe_step batch-edges-with-one-batch-only loop-ends-after-its-first-batch zz-lab-batch-edges.test.ts
# exit 0: each read goes through an index; the plans and the costs are in notes/read-plans.jsonl
probe_step read-plans - zz-lab-read-plans.test.ts

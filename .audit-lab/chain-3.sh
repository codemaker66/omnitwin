#!/usr/bin/env bash
# A layout that fails at each point of its own transaction, what the night and the admin route say then, and the
# job ended at its time limit inside a large layout. What each step should end with is in the line above it.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
# exit 0: the committed cases do not notice either of these two
suite_step suite-with-a-rehearsal-writing-the-row rehearsal-writes-the-failure-row dietary-retention-postgres.test.ts
suite_step suite-with-the-row-failing-loudly failure-row-that-cannot-be-written-throws dietary-retention-postgres.test.ts
# exit 1: the committed case notices the database's message in the failure row
suite_step suite-with-the-message-in-the-row failure-row-holds-the-database-message dietary-retention-postgres.test.ts -t "fail alone"
# exit 0: alone in failing at every point
probe_step failing-layout - zz-lab-failing-layout.test.ts
# exit 1: both rehearsal cases
probe_step failing-layout-with-a-rehearsal-writing rehearsal-writes-the-failure-row zz-lab-failing-layout.test.ts -t "rehearsal"
# exit 1: the case in which the failure row cannot be written
probe_step failing-layout-with-the-row-failing-loudly failure-row-that-cannot-be-written-throws zz-lab-failing-layout.test.ts -t "cannot be written either"
# exit 1: only the last case, at the sentence the admin route's message does not say
probe_step night - zz-lab-night.test.ts
# exit 0: with the sentence added
probe_step night-with-the-sentence admin-message-names-the-failures zz-lab-night.test.ts
suite_step admin-routes-with-the-sentence admin-message-names-the-failures admin-dietary-retention.test.ts
# exit 1: only the last case, at the allergy note the ended job never reached
probe_step cut-short - zz-lab-cut-short.test.ts
# exit 0: with the allergy note's three statements before the piece notes
probe_step cut-short-with-the-allergy-note-first allergy-note-before-the-piece-notes zz-lab-cut-short.test.ts
suite_step suite-with-the-allergy-note-first allergy-note-before-the-piece-notes dietary-retention-postgres.test.ts

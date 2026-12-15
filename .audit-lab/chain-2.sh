#!/usr/bin/env bash
# The server's side, on the job's own PostgreSQL: the plan of a middle page under fresh statistics (first, while
# the table holds only its rows), the whole retention suite and the faults its note-places case must catch, and
# the action log's PostgreSQL and route files with the walk-step fault.
set -u
. .audit-lab/lib.sh
lab_probe middle-page-plan.test.ts packages/api/src/__tests__/zz-lab-middle-page-plan.test.ts
lab_step middle-page-plan - packages/api npx vitest run src/__tests__/zz-lab-middle-page-plan.test.ts
lab_probe middle-page-plan.test.ts packages/api/src/__tests__/zz-lab-middle-page-plan.test.ts
lab_step middle-page-plan-with-walk-fault walk-step-reads-from-the-layout-start packages/api npx vitest run src/__tests__/zz-lab-middle-page-plan.test.ts
RETENTION=src/__tests__/dietary-retention-postgres.test.ts
lab_step retention-suite - packages/api npx vitest run "$RETENTION"
for fault in piece-note-rule-without-the-time-machine-restore redactor-blind-to-the-inverse \
  nightly-choice-without-the-piece-note-clause piece-notes-held-without-the-change-history \
  file-records-the-restore-note-under-another-member file-records-the-restore-as-a-new-kind; do
  lab_step "retention-with-$fault" "$fault" packages/api npx vitest run "$RETENTION" -t "leaves no piece"
done
lab_step action-log-postgres - packages/api npx vitest run src/__tests__/action-log-postgres.test.ts
lab_step action-log-postgres-with-walk-fault walk-step-reads-from-the-layout-start packages/api npx vitest run src/__tests__/action-log-postgres.test.ts -t "reads a page of a long layout"
lab_step action-log-routes - packages/api npx vitest run src/__tests__/action-log-routes.test.ts

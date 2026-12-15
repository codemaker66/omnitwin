#!/usr/bin/env bash
# The branch merged with the default branch, the server's side on the job's own PostgreSQL: the action log's suite
# (first, so its rows are numbered from the start), the same suite with its rows numbered across a power of ten (the
# middle row must still be found, and with the old order it must not), the whole retention suite and the routes.
set -u
. .audit-lab/lib.sh
LOG_SUITE=src/__tests__/action-log-postgres.test.ts
lab_step action-log-postgres - packages/api npx vitest run "$LOG_SUITE"
lab_step retention-suite - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts
lab_step routes-and-filters - packages/api npx vitest run src/__tests__/action-log-routes.test.ts src/__tests__/piece-note-retention.test.ts src/__tests__/action-log-schema.test.ts
lab_step long-layout-with-a-broken-walk-step walk-step-reads-from-the-layout-start packages/api npx vitest run "$LOG_SUITE" -t "reads a page of a long layout"
lab_step long-layout-numbered-across-a-power-of-ten rows-numbered-across-a-power-of-ten packages/api npx vitest run "$LOG_SUITE" -t "reads a page of a long layout"
lab_step long-layout-with-the-middle-row-in-text-order middle-row-picked-in-text-order packages/api npx vitest run "$LOG_SUITE" -t "reads a page of a long layout"

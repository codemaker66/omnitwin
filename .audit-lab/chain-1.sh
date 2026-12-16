#!/usr/bin/env bash
# Waiting for a connection, with pg's pool against the job's PostgreSQL: the client suite (ten connections held, a
# connection that never comes, the pool closing, the API's own app at its own limit, and the health checks), the route
# case, the unit cases, and the refused-BEGIN and ended-session suites beside them unchanged. Then each rule taken out
# alone. Clean: every step without a fault exits 0; every step with one exits 1, on the line named in the message.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_note "the change: every step exits 0"
lab_step pg-suite - packages/api npx vitest run --reporter=verbose "$PG_SUITE"
lab_step route - packages/api npx vitest run --reporter=verbose "$ROUTE"
lab_step unit - packages/api npx vitest run --reporter=verbose "$UNIT"
lab_step refused-begin-pg-suite - packages/api npx vitest run --reporter=verbose "$BEGIN_PG"
lab_step ended-session-suite - packages/api npx vitest run --reporter=verbose "$ENDED"
lab_note "each rule taken out alone: every step exits 1"
lab_step pg-suite-limit-never-passes limit-never-passes packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "ten connections held: one request"
lab_step pg-suite-late-connection-kept late-connection-kept packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "ten connections held: one request"
lab_step pg-suite-episode-never-ends episode-never-ends packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "ten connections held: one request"
lab_step pg-suite-refusal-answered-as-a-server-error refusal-answered-as-a-server-error packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "own app at the limit it runs with"
lab_step route-lock-check-fails-open lock-check-fails-open packages/api npx vitest run --reporter=verbose "$ROUTE"
lab_step pg-suite-health-checks-queue-each health-checks-queue-each packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "a health check while ten"
lab_step pg-suite-health-refusals-counted-as-people health-refusals-counted-as-people packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "a health check while ten"
lab_step pg-suite-health-waits-past-its-limit health-waits-past-its-limit packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "health checks through the API's own app, ten requests"
lab_step pg-suite-health-select-kept-open health-select-kept-open packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "a health check whose SELECT 1"
lab_note "the checkout is back: exits 0"
lab_step pg-suite-after-the-faults - packages/api npx vitest run "$PG_SUITE"

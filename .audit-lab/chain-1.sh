#!/usr/bin/env bash
# Waiting for a connection, with pg's pool against the job's PostgreSQL: the client suite (ten connections held, a
# connection that never comes, the pool closing, one request over a real socket waiting five times, one whose body
# takes longer than its budget to arrive, the pool's two lines on a quiet pool and on one hovering at capacity, the
# API's own app, and the health checks), the route case,
# the unit cases, the remembered-note guard, and the refused-BEGIN and ended-session suites beside them unchanged.
# Then each rule taken out alone (the code before the repairs, line by line).
# Clean: every step without a fault exits 0; every step with one exits 1, on the line named in the message.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_note "the change: every step exits 0"
lab_step pg-suite - packages/api npx vitest run --reporter=verbose "$PG_SUITE"
lab_step route - packages/api npx vitest run --reporter=verbose "$ROUTE"
lab_step unit - packages/api npx vitest run --reporter=verbose "$UNIT"
lab_step close-cases-reversed - packages/api bash ../../.audit-lab/close-cases-reversed.sh
lab_step dietary-unit - packages/api npx vitest run --reporter=verbose "$DIETARY"
lab_step refused-begin-pg-suite - packages/api npx vitest run --reporter=verbose "$BEGIN_PG"
lab_step ended-session-suite - packages/api npx vitest run --reporter=verbose "$ENDED"
lab_note "each rule taken out alone: every step exits 1"
lab_step pg-suite-limit-never-passes limit-never-passes packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "ten connections held: one request"
lab_step pg-suite-late-connection-kept late-connection-kept packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "ten connections held: one request"
lab_step pg-suite-episode-never-ends episode-never-ends packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "ten connections held: one request"
lab_step pg-suite-each-wait-takes-a-fresh-limit each-wait-takes-a-fresh-limit packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "waits for a connection five times"
lab_step pg-suite-budget-begins-before-the-body budget-begins-before-the-body packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "body takes longer to arrive"
lab_step pg-suite-episode-ends-only-when-a-caller-is-served episode-ends-only-when-a-caller-is-served packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "on a pool that goes quiet"
lab_step pg-suite-episode-ends-without-a-quiet-time episode-ends-without-a-quiet-time packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "hovering at capacity"
lab_step pg-suite-refusal-answered-as-a-server-error refusal-answered-as-a-server-error packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "own app at the limit it runs with"
lab_step route-lock-check-fails-open lock-check-fails-open packages/api npx vitest run --reporter=verbose "$ROUTE" -t "is answered 503 at its limit"
lab_step route-decision-refusal-answered-as-a-failed-change decision-refusal-answered-as-a-failed-change packages/api npx vitest run --reporter=verbose "$ROUTE" -t "prepared decision"
lab_step pg-suite-health-checks-queue-each health-checks-queue-each packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "a health check while ten"
lab_step pg-suite-health-refusals-counted-as-people health-refusals-counted-as-people packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "a health check while ten"
lab_step pg-suite-health-waits-past-its-limit health-waits-past-its-limit packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "health checks through the API's own app, ten requests"
lab_step pg-suite-health-select-kept-open health-select-kept-open packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "a health check whose SELECT 1"
lab_step pg-suite-health-checks-queue-again-after-a-refusal health-checks-queue-again-after-a-refusal packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "asked every half second"
lab_step pg-suite-health-statement-given-no-floor health-statement-given-no-floor packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "comes only at the end of its wait"
lab_step pg-suite-health-answer-at-once-always-pool-full health-answer-at-once-always-pool-full packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "being made to a database that never answers"
lab_step unit-spent-budget-still-queues spent-budget-still-queues packages/api npx vitest run --reporter=verbose "$UNIT" -t "what its budget leaves"
lab_step unit-spent-budget-refused-with-room spent-budget-refused-with-room packages/api npx vitest run --reporter=verbose "$UNIT" -t "still served when it would not queue"
lab_step unit-work-beside-out-of-order work-beside-out-of-order packages/api npx vitest run --reporter=verbose "$UNIT" -t "keep their order"
lab_step unit-close-waits-on-a-snapshot close-waits-on-a-snapshot packages/api npx vitest run --reporter=verbose "$UNIT" -t "work that starts while it waits"
lab_step unit-email-registers-late email-registers-late packages/api npx vitest run --reporter=verbose "$UNIT" -t "handed on just before it closes"
lab_step unit-pool-ends-before-work-beside pool-ends-before-work-beside packages/api npx vitest run --reporter=verbose "$UNIT" -t "closing pool waits"
lab_step unit-spent-refusal-logged-as-a-wait spent-refusal-logged-as-a-wait packages/api npx vitest run --reporter=verbose "$UNIT" -t "refused at once, their requests"
lab_step unit-notice-waits-with-the-request notice-waits-with-the-request packages/api npx vitest run --reporter=verbose "$UNIT" -t "work beside a request"
lab_step unit-notice-holds-the-answer notice-holds-the-answer packages/api npx vitest run --reporter=verbose "$UNIT" -t "work beside a request"
lab_step unit-email-waits-with-the-request email-waits-with-the-request packages/api npx vitest run --reporter=verbose "$UNIT" -t "an e-mail sent from a request"
lab_step unit-push-waits-with-the-request push-waits-with-the-request packages/api npx vitest run --reporter=verbose "$UNIT" -t "an e-mail sent from a request"
lab_step dietary-unit-guard-hides-refusal dietary-guard-hides-refusal packages/api npx vitest run --reporter=verbose "$DIETARY" -t "the refusal itself"
lab_note "the decision route as the pull request's first head had it: exits 1"
lab_old "$FIRST_HEAD" $FIRST_HEAD_ROUTES
lab_step route-decision-on-the-first-head - packages/api npx vitest run --reporter=verbose "$ROUTE" -t "prepared decision"
lab_note "the checkout is back: exits 0"
lab_step pg-suite-after-the-faults - packages/api npx vitest run "$PG_SUITE"

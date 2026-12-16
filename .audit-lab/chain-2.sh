#!/usr/bin/env bash
# Waiting for a connection, with the Neon driver over a WebSocket against the job's PostgreSQL: the same client suite,
# the refused-BEGIN suite and model beside it unchanged, and the model of every order of a login, a holder letting go, a
# limit passing and the pool closing, on both pools and both builds. Then each rule taken out alone.
# Clean: every step without a fault exits 0; every step with one exits 1, on the line named in the message.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_note "the change: every step exits 0"
lab_step neon-suite - packages/api npx vitest run --reporter=verbose "$NEON_SUITE"
lab_step model - packages/api npx vitest run --reporter=verbose "$MODEL"
lab_step refused-begin-neon-suite - packages/api npx vitest run --reporter=verbose "$BEGIN_NEON"
lab_step refused-begin-model - packages/api npx vitest run --reporter=verbose "$BEGIN_MODEL"
lab_note "each rule taken out alone: every step exits 1"
lab_step neon-suite-limit-never-passes limit-never-passes packages/api npx vitest run --reporter=verbose "$NEON_SUITE" -t "ten connections held: one request"
lab_step neon-suite-late-connection-kept late-connection-kept packages/api npx vitest run --reporter=verbose "$NEON_SUITE" -t "ten connections held: one request"
lab_step neon-suite-health-checks-queue-each health-checks-queue-each packages/api npx vitest run --reporter=verbose "$NEON_SUITE" -t "a health check while ten"
lab_step neon-suite-health-select-kept-open health-select-kept-open packages/api npx vitest run --reporter=verbose "$NEON_SUITE" -t "a health check whose SELECT 1"
lab_step model-late-connection-kept late-connection-kept packages/api npx vitest run --reporter=verbose "$MODEL"
lab_step model-refused-caller-answered-again refused-caller-answered-again packages/api npx vitest run --reporter=verbose "$MODEL"
lab_step model-late-connection-released-twice late-connection-released-twice packages/api npx vitest run --reporter=verbose "$MODEL"
lab_step model-episode-never-ends episode-never-ends packages/api npx vitest run --reporter=verbose "$MODEL"
lab_note "the checkout is back: exits 0"
lab_step model-after-the-faults - packages/api npx vitest run "$MODEL"

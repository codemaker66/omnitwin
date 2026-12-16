#!/usr/bin/env bash
# A BEGIN or a ROLLBACK the database refuses, with pg's pool: the suite against the job's PostgreSQL behind a
# listener that refuses them (on the API's own pool and through the API's own app), the ended-session suite beside
# it on the same database, and the model of every order. Then each rule taken out alone in drizzle's node-postgres
# session as installed, every planted step putting the installed files back after itself.
# Clean: every step without a fault exits 0; every step with one exits 1, on the line named in the message.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_step drizzle-as-installed - . bash .audit-lab/drizzle-files.sh keep
lab_note "the change: every step exits 0"
lab_step pg-suite - packages/api npx vitest run --reporter=verbose "$PG_SUITE"
lab_step ended-session-suite - packages/api npx vitest run --reporter=verbose "$ENDED"
lab_step model - packages/api npx vitest run --reporter=verbose "$MODEL"
lab_note "each rule taken out alone: every step exits 1"
lab_step pg-suite-begin-outside-the-guard begin-outside-the-guard packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$PG_SUITE"
lab_step model-begin-outside-the-guard begin-outside-the-guard packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step pg-suite-refused-client-lent-again refused-client-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$PG_SUITE"
lab_step model-refused-client-lent-again refused-client-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step pg-suite-begin-error-replaced begin-error-replaced packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$PG_SUITE"
lab_step model-client-released-twice client-released-twice packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step pg-suite-client-released-twice client-released-twice packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$PG_SUITE" -t "BEGINs refused:"
lab_step pg-suite-rollback-failure-lent-again rollback-failure-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$PG_SUITE" -t "a ROLLBACK refused"
lab_step model-rollback-failure-lent-again rollback-failure-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step model-guard-dropped guard-dropped packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_note "the installed files are back as installed: exits 0"
lab_step drizzle-put-back - . bash .audit-lab/drizzle-files.sh check
lab_step model-after-the-faults - packages/api npx vitest run "$MODEL"

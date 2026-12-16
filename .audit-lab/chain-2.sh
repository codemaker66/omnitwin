#!/usr/bin/env bash
# A BEGIN or a ROLLBACK the database refuses, with the Neon driver production uses: the suite against the job's
# PostgreSQL behind a listener that speaks the driver's WebSocket and refuses them (on the API's own pool and
# through the API's own app). Then each rule taken out alone in drizzle's neon-serverless session, and the patch
# taken out of each CommonJS build for the model, every planted step putting the installed files back after itself.
# Clean: every step without a fault exits 0; every step with one exits 1, on the line named in the message.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_step drizzle-as-installed - . bash .audit-lab/drizzle-files.sh keep
lab_note "the change: every step exits 0"
lab_step neon-suite - packages/api npx vitest run --reporter=verbose "$NEON_SUITE"
lab_note "each rule taken out alone: every step exits 1"
lab_step neon-suite-begin-outside-the-guard neon-begin-outside-the-guard packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$NEON_SUITE"
lab_step model-neon-begin-outside-the-guard neon-begin-outside-the-guard packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step neon-suite-refused-client-lent-again neon-refused-client-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$NEON_SUITE"
lab_step neon-suite-rollback-failure-lent-again neon-rollback-failure-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$NEON_SUITE" -t "a ROLLBACK refused"
lab_step model-neon-rollback-failure-lent-again neon-rollback-failure-lent-again packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step model-neon-guard-dropped neon-guard-dropped packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step model-commonjs-begin-outside-the-guard commonjs-begin-outside-the-guard packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_step model-neon-commonjs-begin-outside-the-guard neon-commonjs-begin-outside-the-guard packages/api bash ../../.audit-lab/drizzle-files.sh put-back npx vitest run --reporter=verbose "$MODEL"
lab_note "the installed files are back as installed: exits 0"
lab_step drizzle-put-back - . bash .audit-lab/drizzle-files.sh check
lab_step neon-suite-after-the-faults - packages/api npx vitest run "$NEON_SUITE" -t "BEGINs cut:"

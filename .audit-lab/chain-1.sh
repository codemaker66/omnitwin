#!/usr/bin/env bash
# Waiting for a connection, measured against the job's PostgreSQL with pg's pool: five waits in one request over a
# real socket, the pool's two lines on a pool that goes quiet, and health checks asked again and again while every
# connection is held. On the change; the first also on the code before it.
# Expected by reading the pools: every step after the database exits 1 on its assertion (the table names the line),
# and notes/serial-waits.jsonl holds what each saw.
set -u
. .audit-lab/lib.sh
export VENVIEWER_DB_CLIENT_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_db_client_test
CASE=src/__tests__/zz-lab-serial-waits.test.ts
BEFORE=27bfbf9b53e7fd0f2462a98c175c32c0d0dab8f6
OLD_FILES="packages/api/src/db/client.ts packages/api/src/index.ts packages/api/src/middleware/error-normalizer.ts packages/api/src/lib/errors.ts packages/api/src/middleware/require-editable-config.ts"
lab_step client-database - . bash .audit-lab/client-db.sh
lab_note "on the change"
lab_probe serial-waits.test.ts "packages/api/$CASE"
lab_step five-waits-in-one-request - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose "$CASE" -t "five waits"
lab_probe serial-waits.test.ts "packages/api/$CASE"
lab_step lines-on-a-quiet-pool - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose "$CASE" -t "nothing more is asked"
lab_probe serial-waits.test.ts "packages/api/$CASE"
lab_step health-checks-asked-again-and-again - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose "$CASE" -t "asked every half second"
lab_note "on the code before the change"
lab_old "$BEFORE" $OLD_FILES
lab_probe serial-waits.test.ts "packages/api/$CASE"
lab_step five-waits-on-the-code-before - packages/api env LAB_NOTES=before npx vitest run --reporter=verbose "$CASE" -t "five waits"

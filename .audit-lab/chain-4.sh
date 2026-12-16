#!/usr/bin/env bash
# The new cases on the code before the change (the branch's starting commit), each failing on "not answered within";
# then what a person's browser meets over a real socket while ten requests hold every connection, before and with the
# change (notes/socket.jsonl); last, the whole API suite and the gate on a PostgreSQL server of its own at CI's port.
# Clean: the three suites on the code before exit 1 on "not answered within"; every other step exits 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_note "the code before the change: the next three steps exit 1, each case on not answered within"
lab_old "$BEFORE" $OLD_FILES
lab_step pg-suite-on-the-code-before - packages/api npx vitest run --reporter=verbose "$PG_SUITE" -t "$ON_THE_CODE_BEFORE"
lab_old "$BEFORE" $OLD_FILES
lab_step neon-suite-on-the-code-before - packages/api npx vitest run --reporter=verbose "$NEON_SUITE" -t "$ON_THE_CODE_BEFORE"
lab_old "$BEFORE" $OLD_FILES
lab_step route-on-the-code-before - packages/api npx vitest run --reporter=verbose "$ROUTE"
lab_note "one request over a real socket while every connection is held: before and with the change, both exit 0"
lab_old "$BEFORE" $OLD_FILES
lab_probe zz-lab-socket.test.ts packages/api/src/__tests__/zz-lab-socket.test.ts
lab_step socket-on-the-code-before - packages/api env LAB_NOTES=before npx vitest run --reporter=verbose src/__tests__/zz-lab-socket.test.ts
lab_probe zz-lab-socket.test.ts packages/api/src/__tests__/zz-lab-socket.test.ts
lab_step socket-with-the-change - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose src/__tests__/zz-lab-socket.test.ts
lab_note "the whole API suite as CI's API job runs it, then the gate on its report: exits 0"
lab_step whole-api-suite-and-the-gate - . bash .audit-lab/api-whole.sh

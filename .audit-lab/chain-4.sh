#!/usr/bin/env bash
# The new cases on the code before the change (the branch's starting commit), each failing on its own line; what a
# person's browser meets over a real socket while ten requests hold every connection, before and with the change
# (notes/socket.jsonl); the reader's probes of several waits in one request, the pool's two lines and repeated health
# checks (notes/serial-waits.jsonl), with the change and, for the first, on the code before; the reader's probes of
# the budget's edges (a body slow to arrive, a long handler, health checks while connecting; notes/budget-edges.jsonl);
# last, the whole API suite and the gate on a PostgreSQL server of its own at CI's port.
# Clean: the three suites on the code before and five-waits-on-the-code-before exit 1; every other step exits 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/shared.sh
lab_step client-database - . bash .audit-lab/client-db.sh
lab_note "the code before the change: the next three steps exit 1, each case on its own line"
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
lab_note "the reader's probes with the change: exit 0"
lab_probe serial-waits.test.ts "packages/api/$SERIAL"
lab_step five-waits-in-one-request - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose "$SERIAL" -t "five waits"
lab_probe serial-waits.test.ts "packages/api/$SERIAL"
lab_step lines-on-a-quiet-pool - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose "$SERIAL" -t "nothing more is asked"
lab_probe serial-waits.test.ts "packages/api/$SERIAL"
lab_step health-checks-asked-again-and-again - packages/api env LAB_NOTES=with-the-change npx vitest run --reporter=verbose "$SERIAL" -t "asked every half second"
lab_note "the reader's probes of the budget's edges, with the change: exit 0"
lab_probe budget-edges.test.ts "packages/api/$EDGES"
lab_step slow-body - packages/api npx vitest run --reporter=verbose "$EDGES" -t "a body that arrives slowly"
lab_probe budget-edges.test.ts "packages/api/$EDGES"
lab_step long-handler - packages/api npx vitest run --reporter=verbose "$EDGES" -t "extends its socket timeout"
lab_probe budget-edges.test.ts "packages/api/$EDGES"
lab_step health-while-connecting - packages/api npx vitest run --reporter=verbose "$EDGES" -t "every connection is being made"
lab_note "the reader's first probe on the code before the change: exits 1"
lab_old "$BEFORE" $OLD_FILES
lab_probe serial-waits.test.ts "packages/api/$SERIAL"
lab_step five-waits-on-the-code-before - packages/api env LAB_NOTES=before npx vitest run --reporter=verbose "$SERIAL" -t "five waits"
lab_note "the whole API suite as CI's API job runs it, then the gate on its report: exits 0"
lab_step whole-api-suite-and-the-gate - . bash .audit-lab/api-whole.sh

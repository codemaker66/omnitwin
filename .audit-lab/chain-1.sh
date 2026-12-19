#!/usr/bin/env bash
# Archiving without the signature on PostgreSQL through the real routes: the archive suite on the change, its second
# step and races run twice more, the same suite on the routes as the head before the six changes had them (the new
# cases must fail), and eight planted faults on the server, each failing the case named for it.
set -u
. .audit-lab/lib.sh
DUE=src/__tests__/proposal-archive-due-postgres.test.ts
export VENVIEWER_PAYMENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_payments_test
lab_step payments-database - . bash .audit-lab/payments-db.sh
lab_note "the change: every step exits 0"
lab_step archive-due-on-the-change - packages/api npx vitest run --reporter=verbose "$DUE"
lab_step second-step-and-races-again - packages/api npx vitest run --reporter=verbose "$DUE" -t "second step|in either order"
lab_step second-step-and-races-once-more - packages/api npx vitest run --reporter=verbose "$DUE" -t "second step|in either order"
lab_note "the transition and sign routes as the head before the six changes had them: the step must fail on the three signature races (the signature does not wait for the proposal), the version named, the name, the typed note and the admin's second press, and on three cases for the record's older words: ten failing, every other case passes"
lab_step archive-due-on-the-old-head - . bash .audit-lab/old-head.sh api packages/api npx vitest run --reporter=verbose "$DUE"
lab_note "each fault must fail the case named for it"
lab_step fault-plain-archive-let-past a-plain-archive-let-past-the-signature packages/api npx vitest run --reporter=verbose "$DUE" -t "refuses an archive without the second step"
lab_step fault-any-version-named any-named-version-lets-it-past packages/api npx vitest run --reporter=verbose "$DUE" -t "cannot be carried to another proposal"
lab_step fault-money-let-past money-due-let-past-with-the-second-step packages/api npx vitest run --reporter=verbose "$DUE" -t "never past money due"
lab_step fault-record-without-words the-record-without-its-words packages/api npx vitest run --reporter=verbose "$DUE" -t "archives on the second step, and records who"
lab_step fault-record-names-nobody the-record-names-nobody packages/api npx vitest run --reporter=verbose "$DUE" -t "archives on the second step, and records who"
lab_step fault-failed-record-let-go a-record-that-fails-is-let-go packages/api npx vitest run --reporter=verbose "$DUE" -t "archives nothing when its record cannot be written"
lab_step fault-two-presses-archive two-presses-both-archive packages/api npx vitest run --reporter=verbose "$DUE" -t "two second steps at once"
lab_step fault-admin-moves-again an-admin-moves-it-again packages/api npx vitest run --reporter=verbose "$DUE" -t "tells a later press of the same move"

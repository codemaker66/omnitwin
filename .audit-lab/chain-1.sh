#!/usr/bin/env bash
# The archive's refusal on PostgreSQL through the real routes: the new suite on the change, its races run twice
# more, the same suite on the transition and delete routes as the default branch has them (it must fail), and eight
# planted faults on the server, each failing the case named for it.
set -u
. .audit-lab/lib.sh
MASTER=27c17a0b291e02cb71f9b199e312bbb680500f93
DUE=src/__tests__/proposal-archive-due-postgres.test.ts
export VENVIEWER_PAYMENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_payments_test
lab_step payments-database - . bash .audit-lab/payments-db.sh
lab_note "the change: every step exits 0"
lab_step archive-due-on-the-change - packages/api npx vitest run --reporter=verbose "$DUE"
lab_step archive-due-races-again - packages/api npx vitest run --reporter=verbose "$DUE" -t "in either order"
lab_step archive-due-races-once-more - packages/api npx vitest run --reporter=verbose "$DUE" -t "in either order"
lab_note "the routes as the default branch has them: the step must fail, on every refusal and on each race's second order"
lab_old "$MASTER" packages/api/src/routes/proposals.ts
lab_step archive-due-on-the-default-branch - packages/api npx vitest run --reporter=verbose "$DUE"
lab_note "each fault must fail the case named for it"
lab_step fault-unpaid-deposit an-unpaid-deposit-read-as-nothing-due packages/api npx vitest run --reporter=verbose "$DUE" -t "while a deposit asked for is unpaid"
lab_step fault-unsigned-contract an-unsigned-contract-read-as-nothing-due packages/api npx vitest run --reporter=verbose "$DUE" -t "while the contract is unsigned"
lab_step fault-earlier-signature an-earlier-signature-taken-for-the-latest-version packages/api npx vitest run --reporter=verbose "$DUE" -t "though an earlier one was signed"
lab_step fault-every-version-owed a-signature-owed-on-every-version packages/api npx vitest run --reporter=verbose "$DUE" -t "replaced one never signed"
lab_step fault-withdrawn-request a-withdrawn-request-read-as-in-force packages/api npx vitest run --reporter=verbose "$DUE" -t "while a deposit asked for is unpaid"
lab_step fault-read-before-the-hold due-read-before-the-proposal-is-held packages/api npx vitest run --reporter=verbose "$DUE" -t "a deposit asked for: whichever holds"
lab_step fault-other-moves only-the-archive-waits-not-the-other-moves packages/api npx vitest run --reporter=verbose "$DUE" -t "override to"
lab_step fault-delete the-platform-admin-delete-does-not-wait packages/api npx vitest run --reporter=verbose "$DUE" -t "delete, which the venue"

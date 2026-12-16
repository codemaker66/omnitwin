#!/usr/bin/env bash
# The proposal suites written for the route database (port 55476) on a second disposable server, the shared types'
# deposit table, its typecheck and eslint, three planted faults in that table, the web typecheck, eslint on the changed
# web files, and the repository's tooling tests.
set -u
. .audit-lab/lib.sh
export VENVIEWER_ROUTE_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test
D=src/components/dashboard
lab_step route-database - . bash .audit-lab/route-db.sh
lab_note "the change: every step exits 0"
lab_step proposal-suites-on-the-route-database - packages/api npx vitest run --reporter=verbose src/__tests__/proposals-desk-postgres.test.ts src/__tests__/proposal-send-records-postgres.test.ts src/__tests__/proposal-client-page-postgres.test.ts src/__tests__/proposals-client-response-postgres.test.ts src/__tests__/deal-stage-from-proposal-postgres.test.ts
lab_step types-deposit-table - packages/types npx vitest run --reporter=verbose src/__tests__/deposits.test.ts
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-eslint-changed - packages/types node ./node_modules/eslint/bin/eslint.js src/deposits.ts src/__tests__/deposits.test.ts
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js $D/ProposalsDesk.tsx $D/proposals/ProposalPanel.tsx $D/proposals/DepositPanel.tsx $D/proposals/ContractPanel.tsx $D/proposals/proposals-desk-format.ts $D/proposals/deposit-format.ts $D/__tests__/ProposalsDesk.test.tsx $D/proposals/__tests__/DepositPanel.test.tsx $D/proposals/__tests__/ContractPanel.test.tsx $D/proposals/__tests__/proposals-desk-format.test.ts $D/proposals/__tests__/deposit-format.test.ts
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
lab_note "each fault must fail the case named for it"
lab_step fault-bank-payment-settled an-unconfirmed-bank-payment-read-as-settled packages/types npx vitest run --reporter=verbose src/__tests__/deposits.test.ts -t "a bank payment Stripe has not confirmed"
lab_step fault-full-refund-due a-full-refund-read-as-money-due packages/types npx vitest run --reporter=verbose src/__tests__/deposits.test.ts -t "paid, then refunded in full"
lab_step fault-withdrawn-request-due a-withdrawn-request-with-money-on-its-way-read-as-due packages/types npx vitest run --reporter=verbose src/__tests__/deposits.test.ts -t "never due on a request withdrawn"

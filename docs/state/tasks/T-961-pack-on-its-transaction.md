# T-961: a supplier pack's answer, and three audit rows, are written on the change's own transaction

- Status: built on its branch, its cases run clean on hosted runners; pull request to follow.
- Impact: 2. Effort: half a day. Dependencies: T-888 (#665, merged).
- Source: the writes that still worked on the pool after their commit, which T-888 listed in
  `packages/api/src/__tests__/pool-work-after-a-commit.test.ts`. On review of #665 the supplier pack was accepted as
  listed with a follow-up, this task, and the three audit rows were recommended for the same pull request.

## What a person gets

- A supplier coordination pack is answered with its bundle read on the pack's own transaction, before it commits.
  Before, the pack and its items committed and the bundle was then read on the pool: with every connection in use the
  read was refused, the person was told 503 for a pack that stood, and sending it again made a second draft pack,
  listed as "Not sent", until somebody removed it. Now a refusal can come only before the commit, when nothing of the
  pack stands, so sending it again stores it once.
- The bundle's three reads (the pack's items, its links and the supplier's replies) run one after another, for the
  pack's answer and for opening a pack alike: a transaction is one connection, which runs one query at a time.
- A platform administrator's change to a workspace's onboarding project or to its entitlement's provider
  verification, and a review gate's decision, write their audit row in the change's own transaction, so the row is
  written exactly when the change stands. Before, the row was written after the change had committed: with every
  connection in use it was refused, the change stood without its row, and the person was told 503; sending it again
  applied the change again and wrote the row.
- What each route answers is unchanged. The change's row stays locked until its audit row is written, a few
  milliseconds longer; and an audit row that cannot be written now takes its change back with it, where before the
  change stood without it.

## How it is checked

Run on hosted runners at 7a32072b0 (GitHub Actions runs 50646016037 and 50647539684): the API typecheck and lint, the
source walkers (49), the reading of pool work after a commit (7), the routes' unit cases (23), the suite of writes
while every connection is in use (21, the five new among them), the platform suites as CI's platform gate runs them
(1,164) and the whole API suite (6,613 passed) all pass. The new cases on the code as #665 merged it fail, all five
(the pack answered 503 where 201 is due), and so does the reading (32 entries where 28 are due). Nine planted faults, in eleven
steps, each fail the case named for them.

- Cases in `notices-after-a-move-postgres.test.ts`, on the migrated platform database, through the routes as the API
  registers them, with every connection of the API's pool held and one lent at a time to the request's waits until
  its commit:
  - a supplier pack is answered 201 with its bundle (the draft and its one item), its queries on its transaction sent
    one after another, and is stored once;
  - a supplier pack refused at its first wait, then its second, and so on until it is answered, and each time sent
    again once connections come back, is stored once each time;
  - a project's change, an entitlement's change and a gate's decision are each answered 200 within the request's
    deadline, the change stands, and its one audit row was written by the same transaction as the change (PostgreSQL's
    own record of the writing transaction, `xmin`), so the two stand or fall together.
- On the code as #665 merged it, each case fails: the pack is answered 503 and its retry stores a second pack; each
  audited change is answered 503 and stands without its row.
- The list in `pool-work-after-a-commit.test.ts` loses the four entries that no longer hold (the pack, the two
  onboarding changes, the gate's decision): 49 places in 28 routes and functions remain. The reading fails with
  any of the four put back, and on #665's code with the list as it now stands.
- Planted faults, each failing the case named for it: the bundle read moved back after the commit; the bundle's three
  reads sent at once on the transaction; each of the three audit rows written on the pool inside the transaction
  instead of on the transaction.

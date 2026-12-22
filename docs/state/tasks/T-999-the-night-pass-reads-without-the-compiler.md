# T-999: the 24-month night pass runs with PostgreSQL's compiler off

- Status: built on its branch. API only: one service file and one case. No migration. Nothing merged.
- Impact: 2. Effort: half a day. Dependencies: none.
- Source: a test of the pass that once ran into its 30-second limit on a hosted runner, looked into on 22 December.

## What was slow

The pass that erases people 24 months after their last contact reads everyone out of touch in one very large statement
that finds few people. Once a venue holds a few thousand enquiries, PostgreSQL estimates that statement's cost past
500,000, the mark at which its just-in-time compiler inlines and optimises every part of it before running it. Measured
four times over on hosted runners, with 5,200 enquiries and 16 people found: 1,350 to 1,404 functions compiled and 6.1 to
8.4 seconds, each time the statement ran, with no wait on a lock. The pass runs it once a night, and a rehearsal once more. A slow
read loses nothing: what one night does not reach waits for the next.

## What changed

- Every transaction of the pass starts with `SET LOCAL jit = off`: the two reads the pass takes its people and its lone
  enquiries from, each person's step, and a rehearsal's one outer transaction. The cutoff alone is asked plainly, as
  before: it is a sum that reads no table. The two reads ran in no
  transaction on a real night, where that setting does nothing, so each has a short one of its own now, which ends before
  any step begins. Each step still commits on its own, and no lock is held between the reads and the steps.
- No setting outlasts its transaction: a plain SET would stay on a pooled connection for whoever is given it next.

## Held by

- `packages/api/src/__tests__/people-erasure-postgres.test.ts`, "sends nothing of the 24-month pass outside a transaction
  that turns PostgreSQL's compiler off first": it records what each connection is sent, in order, over a rehearsal and a
  real night. It needs no compiler in the database it runs on.

## Open

- The same order four times over with this change, beside the figures above: not run yet.

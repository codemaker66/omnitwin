# T-889: the health checks say "degraded" at once when the pool is full

- Status: built and checked on its branch, on T-888's limit, which it needs, with corrections after review (one waiter at most, really; a second for `SELECT 1`; the answer given at once says what the refused check found). One pull request with T-888: this task stands on T-888's limit and their commits are interleaved.
- Impact: 3. Effort: half a day. Dependencies: T-888.
- Source: named in #632 as left: `/health/db` and `/health/ready` asked the same pool as every request, so while the pool was full they hung with everything else, and each asking added one more waiter to its queue.

## What an operator gets

- `/health/db` and `/health/ready` answer within 5 seconds whatever the pool is doing, 6 at most when a connection came only at the end of the wait:
  - `503 DB_POOL_FULL`, "Every database connection is in use and none came free within 5 s.", when every connection is lent out;
  - `503 DB_UNREACHABLE`, "The database could not be reached within 5 s.", when no connection could be made or `SELECT 1` did not answer;
  - as before otherwise: `200`, and for `/health/ready` `503 MIGRATIONS_PENDING` while the image is ahead of the database.
- The messages are fixed words. Before, the message was the error's own text (drizzle's "Failed query: SELECT 1"), and a driver's message can name the database's user or host on a public path.
- Asked while the pool has a connection free, each check took one, as any request does; since [T-1050](T-1050-the-servers-own-word.md) one path makes one check at a time and whoever asks meanwhile gets its answer. Asked while every connection is in use, all checks of one path share one place in the pool's queue; once a check has been refused there, its place stays until a connection comes for it, and every check asked meanwhile is answered at once with what that check found: `DB_POOL_FULL` when every connection was in use, `DB_UNREACHABLE` when every one was still being made to a database that does not answer. However often they are asked, they add at most one waiter each.
- A check lent its connection only at the end of its 5 seconds still gives `SELECT 1` (and the migrations read) a second, so it is asked rather than reported unreachable unasked with its healthy connection closed.
- A check whose `SELECT 1` does not answer closes its connection rather than give it back, so the slot is freed.
- `SELECT 1` and the migrations read run on one connection within the one limit. The read gets the driver's own error, so a database with no migrations table answers `503 MIGRATIONS_PENDING` with nothing applied; before, drizzle wrapped the error, the missing table was not recognised, and the check answered 500.
- `/health/live` is unchanged: a full pool is not a reason to restart a process that is only busy.

## The numbers

- 5 s for the wait for a connection: over the database's slowest measured wake (about 3 s), so a database that is only waking is not reported unreachable; under a person's 10 s (T-888), so the check says the pool is full before people are refused.
- At least 1 s for `SELECT 1` once the connection is lent: a round trip on an open connection takes milliseconds, so one that has not answered in a second is not answering. The whole answer stays within 6 s.

## Who asks, and what would notice a full pool

- The host asks `/health/ready` while it switches to a new deployment; its answer holds the switch, as before.
- Recommended: an outside check on `/health/db`, alerting after two failures in a row. It tells a full pool from an unreachable database by the code. How often it asks is the owner's to set: a database check asked often keeps the database from sleeping, which costs money (disaster-recovery.md). Wrong only as a needless alert, when a burst keeps the pool full past 5 s on two checks running; it heals nothing, so a person acts. It is a setting for its owner to switch on, not code.
- Not chosen: the process ending itself after the pool has refused people for a set time, for the host to restart it. Where the cause is the database (unreachable, locked, migrating) a restart cures nothing, cuts every request and live socket in flight, and ends an honest long holder; and a host that stops restarting after a number of tries would leave the API down instead of refusing politely.

## Checked

On a real PostgreSQL 16, in the lab's hosted runs on this branch, with pg's pool and with the Neon driver (the client suite's 15 cases passing on each):

- A hundred checks while ten connections are held answer pool-full within the limit and put one waiter in the queue; checks asked every half second for twelve seconds never put more than one there, and once one is refused the next are answered at once; a check asked again while every connection is still being made to a server that never answers says unreachable, not pool-full; a held `SELECT 1` answers unreachable within the limit and its connection is closed at once; a check lent its connection 0.4 s before its limit answers ok and keeps it; ten checks at once with room each take a connection.
- Through the API's own app: `/health/db` and `/health/ready` answer `503 DB_POOL_FULL` within 5 s with ten requests holding every connection, a hundred asked at once too; `503 DB_UNREACHABLE` within 5 s on a database that never answers, with `/health/live` 200; and a database never migrated is `MIGRATIONS_PENDING`.
- Each rule taken out alone fails its own case on both drivers: a check queuing each time, a check queuing again after a refusal, a check's refusal counted as a person's, a check waiting four times its limit, a `SELECT 1` given no floor, a held `SELECT 1`'s connection given back, and the answer at once always pool-full.
- The reader's own probes: checks asked every half second for twelve seconds held one waiter at each of 24 looks; checks while every connection was being made answered unreachable both times.
- The API's typecheck and lint, the health and error units (143), the readiness suite, the whole API suite (6,478 passed, 1,051 skipped, 9 to do) and the gate on the required PostgreSQL suites all passed.

## Open

- The outside check on `/health/db`, above.
- The readiness check's other read errors (anything but a missing table) still answer 500, as before.

# T-889: the health checks say "degraded" at once when the pool is full

- Status: built on its branch, on T-888's limit, which it needs, with two corrections after review (one waiter at most, really; a second for `SELECT 1`); the lab's run follows. A pull request of its own, after T-888's.
- Impact: 3. Effort: half a day. Dependencies: T-888.
- Source: named in #632 as left: `/health/db` and `/health/ready` asked the same pool as every request, so while the pool was full they hung with everything else, and each asking added one more waiter to its queue.

## What an operator gets

- `/health/db` and `/health/ready` answer within 5 seconds whatever the pool is doing, 6 at most when a connection came only at the end of the wait:
  - `503 DB_POOL_FULL`, "Every database connection is in use and none came free within 5 s.", when every connection is lent out;
  - `503 DB_UNREACHABLE`, "The database could not be reached within 5 s.", when no connection could be made or `SELECT 1` did not answer;
  - as before otherwise: `200`, and for `/health/ready` `503 MIGRATIONS_PENDING` while the image is ahead of the database.
- The messages are fixed words. Before, the message was the error's own text (drizzle's "Failed query: SELECT 1"), and a driver's message can name the database's user or host on a public path.
- Asked while the pool has a connection free, each check takes one, as any request does. Asked while every connection is in use, all checks of one path share one place in the pool's queue; once a check has been refused there, its place stays until a connection comes for it, and every check asked meanwhile is answered at once with what that check found: `DB_POOL_FULL` when every connection was in use, `DB_UNREACHABLE` when every one was still being made to a database that does not answer. However often they are asked, they add at most one waiter each.
- A check lent its connection only at the end of its 5 seconds still gives `SELECT 1` (and the migrations read) a second, so it is asked rather than reported unreachable unasked with its healthy connection closed.
- A check whose `SELECT 1` does not answer closes its connection rather than give it back, so the slot is freed.
- `SELECT 1` and the migrations read run on one connection within the one limit. The read gets the driver's own error, so a database with no migrations table answers `503 MIGRATIONS_PENDING` with nothing applied; before, drizzle wrapped the error, the missing table was not recognised, and the check answered 500.
- `/health/live` is unchanged: a full pool is not a reason to restart a process that is only busy.

## The numbers

- 5 s for the wait for a connection: over the database's slowest measured wake (about 3 s), so a database that is only waking is not reported unreachable; under a person's 10 s (T-888), so the check says the pool is full before people are refused.
- At least 1 s for `SELECT 1` once the connection is lent: a round trip on an open connection takes milliseconds, so one that has not answered in a second is not answering. The whole answer stays within 6 s, under the outside monitors' own timeouts (10 s for the liveness monitor, 15 s for the readiness one).

## Who asks, and what would notice a full pool

- Railway asks `/health/ready` only while it switches to a new deployment ("Railway does not monitor the healthcheck endpoint after the deployment has gone live", its healthcheck documentation). Its answer holds the switch, as before.
- The provider's uptime monitors, read on 16 December 2026: `/health/live` every 60 s (timeout 10 s), active; `/health/ready` every 30 minutes (timeout 15 s), disabled. So on an ordinary day nothing asks the database checks, and a `503 DB_POOL_FULL` wakes nobody.
- What would: an outside check on `/health/db` every one to five minutes, alerting after two failures in a row. The database no longer sleeps, so the reason for 30 minutes is gone. Wrong only as a needless e-mail, when a burst keeps the pool full past 5 s on two checks running; it heals nothing, so a person acts.
- Not chosen: the process ending itself after the pool has refused people for a set time, for the host to restart it. Where the cause is the database (unreachable, locked, migrating) a restart cures nothing, cuts every request and live socket in flight, ends an honest long holder, and after ten restarts the host stops restarting: the API would be down for good instead of refusing politely.
- Built: neither. The outside check is a setting with the uptime provider, for its owner to switch on.

## Checked

- To come from the lab: the health cases on a real PostgreSQL with pg's pool and the Neon driver (a hundred checks while ten connections are held, one waiter at most; checks asked every half second for twelve seconds, one waiter at most and answered at once after the first refusal; a `SELECT 1` held, its connection closed at once; a check lent its connection 0.4 s before its limit, answered ok and its connection kept; ten checks at once with room), and through the API's own app (`DB_POOL_FULL` within 5 s, a hundred at once, a database that never answers, a database never migrated), each also on the code before the change, where the checks hang.

## Open

- The outside check on `/health/db`, above.
- The readiness check's other read errors (anything but a missing table) still answer 500, as before.

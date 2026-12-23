# The job list: work that runs later, at least once

**Read this when:** adding a kind of work that runs later, changing a kind's data,
switching the worker on or back off, or reading Stuck work or `/health/worker`.

The job list is a table, `jobs`, and a worker inside each API process. A request
writes a job in its own transaction, so the job exists exactly when the request's
change does. A worker takes due jobs one at a time and runs each kind's handler. A job
survives a restart and is tried again when it fails. The code is in
`packages/api/src/services/jobs/`; the design is
[the plumbing](../superpowers/specs/2026-11-13-the-plumbing-design.md), section 5.1.

Two kinds exist today, in `services/jobs/kinds/`: `jobs.selftest` (does nothing, ends
`done`) and `jobs.daily` (the list's own tidy and check). Read them first; each is one
`defineJobKind` call.

## What the list promises

**At least once, never exactly once.** A handler must be safe to repeat. A job runs
twice when:

- its server dies or hangs and the job's claim (the hold a worker takes on it while it
  runs) runs out, so the job is put back;
- its handler passes its time limit, the worker records a failed try, and the handler
  later finishes anyway (Node cannot stop a running function);
- a person presses Try again on Stuck work.

A job is `queued`, `running`, `done`, `dead` (out of tries) or `abandoned` (closed by a
person with a note). The table's check allows no other state. The database's clock
decides what is due and whose claim has run out: nothing that decides either reads the
server's clock.

## Add a kind

1. Define it, in `services/jobs/kinds/<name>.ts`. This is an example, not a kind that
   exists:

   ```ts
   export const holdReminderJob = defineJobKind({
     kind: "holds.reminder",          // lower case words joined by dots
     version: 1,                      // the shape of the payload this code writes
     scope: "venue",                  // "venue" needs a venue id; "platform" takes none
     timeoutMs: 10_000,               // 1 to 15,000
     payload: z.object({ holdId: z.uuid() }).strict(),
     handler: async (ctx) => {
       await ctx.db.transaction(async (tx) => {
         // Read the hold again and do what is true now (nothing, if it was released).
         await ctx.completeIn(tx);    // marks the job done in this same transaction
       });
     },
   });
   ```

   Optional: `maxAttempts` (default 6, at most 20), `reads` (default `[version]`) and
   `onManualRetry(tx, payload, asked)`, which runs inside Try again's transaction, after
   the job is back on the list. `asked` is what the request says the person who pressed
   Try again confirmed: `{ confirmedSecondSend }`, true when they were told the work may
   already have happened once and went on. The server does not verify it, and the kind
   decides again at the press. The function may refuse by throwing
   `ManualRetryRefused(code, message)`: the transaction rolls back, the job stays dead,
   and the route answers 409 with that code and those words, which reach the
   administrator's browser with any email address replaced and otherwise as written, so
   they must hold no name or payload.
   Any other error it throws leaves the job dead too, with a fixed answer (see Read
   Stuck work). `defineJobKind` throws for a name, version, limit or attempt count
   outside these.

2. Add it to the array in `buildJobKinds` (`services/jobs/runtime.ts`), the one place a
   kind is added. Two kinds with one name throw when the registry is built. A kind
   that repeats (see Work that repeats) is registered there too, but as a
   `RepeatingJob` in the `repeating` list; its kind joins the registry from that list,
   so it is not added to the array a second time.

3. Write the job in the transaction that makes it necessary, and poke the worker after
   that transaction commits:

   ```ts
   const { id, created } = await db.transaction(async (tx) => {
     // ...the change that makes the reminder necessary...
     return enqueueJob(tx, holdReminderJob, {
       key: `hold:${hold.id}`,                // names the thing, not the attempt
       venueId: hold.venueId,
       runAt: remindAt,                       // optional; default is now, by the database
       payload: { holdId: hold.id },
     });
   });
   pokeJobWorker();
   ```

   - **The key names the thing.** A second write of the same kind and key changes
     nothing and answers `created: false` with the first job's id. A key is 1 to 300
     characters. A job keeps its key while it exists. A `dead` job keeps it until a
     person closes the job, and the daily tidy deletes a `done` or `abandoned` job 90
     days after it finished or was closed, whichever was later. A key you want to use
     again later must carry what makes the work new (a date, a version).
   - **Poke after the commit.** A poke inside the transaction can wake the worker before
     the job is visible. `pokeJobWorker()` wakes this process's worker only, and does
     nothing when none runs. A job written by a server with no worker waits for another
     server's worker to look, up to `JOBS_MAX_SLEEP_MINUTES` (60 by default).
   - **`enqueueJob` refuses before it sends a statement**, with `JobInputError`, because
     a failed statement would abort your transaction and with it your own work. It
     refuses a key or payload text PostgreSQL cannot store, a venue id on a platform
     kind or none on a venue kind, a venue id that is not shaped like an id, a run time
     that is not a date, and a payload that does not fit the schema, is not an object,
     holds a number written with an exponent (jsonb prints it in full), or is over
     2,048 bytes as PostgreSQL prints it (jsonb puts a space after every `:` and `,`).
   - **One refusal it cannot make.** A venue id with the shape of an id that names no
     venue fails the table's foreign key and aborts your transaction. Pass a venue you
     read in that transaction, never an id taken on trust. A venue's job goes when the
     venue does.

4. Test it on real PostgreSQL (see Tests, below).

### What a handler gets, and how it ends

`ctx` carries `db`, `jobId`, `venueId`, `payload` (parsed again by your schema as the
job runs), `attempt` (1 for the first try), `signal`, `logger` and `completeIn`. It does
not carry the job's version.

- **Return:** the worker marks the job `done`. A handler whose work only changes our
  own database opens its own transaction and calls `ctx.completeIn(tx)` there, so the
  change and `done` commit together. If the claim has gone, `completeIn` throws
  `ClaimLostError`, the transaction rolls back and the worker stops quietly. Call
  `completeIn` as the transaction's last step, and let any error from it or from the
  transaction leave the transaction's callback. The worker counts the job done once
  `completeIn` has answered, so a handler that catches the transaction's failure and
  returns leaves the job `running` until its claim runs out. From `completeIn` until
  that transaction ends, the job's row is held: a pass that puts claims back passes
  over it, and a later pass puts the job back only if the transaction rolled back and
  the claim has run out. A handler that keeps that transaction open past its limit is
  not recorded as a failed try: the worker's own record of the try waits on the row
  and is refused by the server at half the worker's call limit (5 seconds), twice, so
  its pass ends as a `database` fault (one `job.worker-fault` alert, cleared by the next
  pass that completes) and the row stays `running` with the try counted. When the
  transaction commits, the job is `done`; when it rolls back, a later pass puts it
  back as a lost claim, and a second such run makes it `dead` whatever its tries. Each
  pass on any server that finds the claim run out and still standing logs a warning
  naming the job (see How the worker runs); nothing else tells anyone until the daily
  check, which counts claims run out for over an hour.
- **Throw:** a failed try (see Retries). `PermanentJobError` makes the job `dead` at
  once. `RetryJobIn(seconds, message)` asks for its own wait instead of the usual one;
  the worker holds it between 1 second and 7 days, and the try still counts. What the
  list stores in `last_error`, logs and alerts for a thrown error is
  `handlerFailureText` (`services/jobs/failure-text.ts`). When a handler's own
  statement failed it is never the statement, which can hold a guest's words as its
  values: it is "A statement of the handler's failed (SQLSTATE <code>)." when the
  server's code is anywhere in the error's cause chain, and otherwise, for a failed
  statement that came back with no code, "A statement of the handler's failed without
  a code from the server.". Any other error's text goes through `jobErrorText`.
- **Pass `ctx.signal` to every outside call.** It is aborted when the kind's limit
  passes. On a stop it is aborted only if the handler is still running when the stop's
  allowance (18 seconds) runs out, and no limit is over 15 seconds, so a handler cannot
  rely on the signal to learn that the server is stopping. A statement already sent to
  the database is not cancelled by the signal. A listener on the signal must not throw:
  the worker aborts the signal from its own timer, where nothing catches what the
  listener throws.
- **Where an abort listener runs.** When the limit passes, the signal is aborted from a
  timer made inside the job's own run, so the listener runs in the job's own Sentry
  scope and trace. On a stop it is aborted by the code that stops the server (its
  `preClose` hook, outside any request), so the listener runs in that caller's scope and
  trace, start-up's: never a request's or another job's, but not the job's own either.
  A breadcrumb or error the listener reports then is filed with start-up, not with the
  job's run.

## The seven rules

Each rule is for the author of a kind. The reason follows it.

1. **A payload holds ids only, is checked by Zod when written and when run, and is at
   most 2,048 bytes.** The handler reads the record again and does what is true then,
   so nobody cancels a job when plans change, and no personal data sits in the list.
   The table refuses a larger payload (`jobs_payload_small`).
2. **Every handler is safe to repeat.** The list promises at least once (above). A
   promise a handler starts and does not await needs its own catch: the worker does not
   see it fail, so the job can be recorded `done` although that work was not. The API's
   last resort for a stray rejection (`observability/unhandled-rejection.ts`) logs and
   reports it and the server goes on, but it cannot say which job it came from.
3. **A handler talks to the database and to a provider, nothing heavier, and its limit
   is 15 seconds or less.** A server works one job at a time, so a slow kind would
   crowd the API; `timeoutMs` above 15,000 throws at definition.
4. **A handler runs outside any transaction.** It opens its own short ones. The worker
   races a handler against its limit and cannot stop it, so a transaction around the
   whole handler would hold its row locks through every outside call, and past the
   limit if the handler hangs.
5. **Take locks in this order: bookings, then the proposal, then the enquiry, then the
   deal, then the event.** The code already keeps it, and the spine's design sets it
   out in [section 5.4](../superpowers/specs/2026-11-13-the-spine-design.md). Two
   writers that take the same rows in different orders can deadlock, and PostgreSQL
   then aborts one of them.
6. **Never hold a row lock on an event or a booking while calling an outside service.**
   A slow provider would hold up every other write to that row.
7. **No personal data in a log or an alert, and every error's text passes through
   `jobErrorText`.** Log the kind, the job's id and the venue's id. `jobErrorText`
   (`services/jobs/kinds.ts`) removes query parameters, replaces any email address with
   `[email address]`, cuts the text to 500 characters and never throws. It does not
   remove a name, so do not write one into an error's message. The worker passes every
   error it stores, logs or alerts through it, and the alert reporters do so once more.

## Retries, lost claims and stopping

- **Retries.** A failed try waits 1 minute, 5 minutes, 30 minutes, 2 hours, then 6
  hours before the next (`RETRY_SECONDS` in `store.ts`); a kind with more than six
  tries waits 6 hours each time after that. The failed try that is the last allowed
  makes the job `dead`. A handler's own `RetryJobIn` wait replaces the usual one.
- **Lost claims.** A claim lasts the kind's limit, in whole seconds rounded up, plus 15
  seconds. At the start of every pass, each claim that has run out is put back, except
  one whose row another transaction holds (a handler's `completeIn` transaction left
  open past its claim, say): that one is passed over without waiting
  (`FOR UPDATE SKIP LOCKED`), and a later pass puts it back if its claim is still out
  then. The first time, the job is due again after 5 minutes; the second time, or when
  it has no tries left, it is `dead`. A claim counts as a try. On a slow database a
  lost claim can be counted although its server lived: the result could not be
  recorded before the claim ran out, and the pass that puts claims back reached the
  row first. A lost claim's reason, "The server that took this job never answered.",
  can also mean that the server lived but could not record the try: when both of its
  attempts to record a failed try are refused (a held row, a database fault), the
  handler's own reason is in no log line and on no row, and the claim stands until it
  runs out.
- **A handler that does not answer** is ended by its own limit, its signal is aborted
  and the worker goes on; anything the handler does later is caught and logged. The try
  is recorded as failed ("The handler passed its time limit of N ms."), except when the
  handler has already called `completeIn` and its transaction still holds the job's
  row: then the record is refused, the pass is a `database` fault, and no failed try is
  written (see Return, above).
- **A server that is stopping** takes nothing new and waits up to 18 seconds
  (`JOB_WORKER_STOP_GRACE_MS` in `index.ts`) for the job it is running. No limit is
  over 15 seconds, so a handler that never answers is ended by its limit inside that
  wait and recorded as a failed try, not put back untouched. The worker hands a job
  back without counting the try only for a job it claimed just as the stop began, or
  when the grace is shorter than the handler's limit (the server's 18 seconds is not).
  On a database slower than the worker's own call limit (10 seconds), the shutdown's
  hard stop (25 seconds, `SHUTDOWN_GRACE_MS`) can come first; the job then comes back
  as a lost claim.

## Change a kind's data in two deploys

A deploy runs the old and the new server side by side for a while. A server takes only
the (kind, version) pairs its code lists in `reads`, so a job of a version no running
server reads waits, and a dead one cannot be tried again. So the code that reads a new
shape goes out before the code that writes it:

1. **Deploy 1 reads both.** Set `reads: [N, N+1]` and make the one payload schema
   accept both shapes (a new optional field, or a union): the handler is not told which
   version it holds. Leave `version` at N, so the code still writes N.
2. **Deploy 2 writes the new shape.** Raise `version` to N+1. Deploy 1's code reads
   both shapes, so a server still running it takes the new jobs, and rolling deploy 2
   back is safe.
3. **Later, a clean-up removes N from `reads`**, and tightens the schema, once no job
   of version N is left in `queued`, `running` or `dead`:

   ```sql
   SELECT state, count(*) FROM jobs
   WHERE kind = 'holds.reminder' AND version = 1 AND state IN ('queued', 'running', 'dead')
   GROUP BY state;
   ```

   Try again or close each dead one first. Once no server reads its version, Try again
   answers 409 `JOB_KIND_UNREADABLE` and the job can only be closed with a note.

Raising `version` in the deploy that first reads N+1 leaves the old servers, during the
deploy or after a roll-back, with jobs they cannot take; removing N while jobs of N are
left does the same to those. The daily check counts such queued jobs as
`unreadableJobs` and raises `job.list-stuck` (see The invariant).

## Work that repeats

A repeating kind is a `RepeatingJob` (`services/jobs/repeating.ts`): its kind and a
`next(after)` function. Its next run is itself a job, keyed by the ISO instant of that
run. At the end of every pass the worker calls `ensureNextRuns` (through
`nextRunsKeeper`) with the database's now, so the next run is written as soon as the
current one is taken, and a run that ends `dead` does not end the series. Every server
asks for the same run; the (kind, key) rule lets one write succeed. To add one, build it
as `jobs.daily` is built (`dailyJob` returns a `RepeatingJob`) and add it to the
`repeating` list in `buildJobKinds`.

`next` must return an instant after the one it is given. A kind whose `next` throws, or
returns an instant that is not after it (an invalid date included), is skipped: it gets
no run, it is logged at error level on every pass, and it raises `job.list-stuck` once
for each kind in a server's life. The other kinds still get their runs, and the pass
completes. A failure to write a run is still a database fault, and it holds back every
kind's run, not only its own: `afterPass` is one bounded transaction, so one kind's write
that fails or waits past the limit rolls back the runs every other kind wrote in that
pass. They are written again by the next pass that completes (in this stage there is
one repeating kind, written a day ahead).

Repeating kinds belong to the platform, not to a venue, in this stage: a run carries no
venue id, so `enqueueJob` refuses a venue kind. `jobs.daily` runs at 03:00 UTC
(`kinds/daily.ts`). It deletes up to 1,000 `done` or `abandoned` jobs whose age, from
the later of finishing and closing, is over 90 days (`dead` jobs stay). A run that
deleted a full 1,000 asks for one more run at once. It then reads the invariant below,
and checks in to the Sentry monitor `job-list-daily`.

## The invariant

`services/jobs/invariant.ts` counts four things; each must be 0. The daily job reads
them and, when one is not, logs the four counts and raises `job.list-stuck` with them
(an alert of its own, not a fault of the worker's: the worker's status stays as it is).
Run the same read by hand against a database after a release that changes a kind:

```
pnpm --filter @omnitwin/api exec tsx src/scripts/check-job-list-invariant.ts
```

It reads `DATABASE_URL`, opens one read-only transaction and writes nothing. It runs
from the checkout you are in, so run it from the commit that is deployed. It prints one
line of JSON and exits 0 (healthy), 1 (not healthy) or 2 (could not run).

| Count | Meaning |
| --- | --- |
| `overdueJobs` | queued, due more than 2 hours ago, of a kind and version this code reads |
| `expiredClaims` | running, whose claim ran out more than 1 hour ago |
| `staleQueuedSends` | `email_sends` with status `queued` written more than a day ago |
| `unreadableJobs` | queued, of a kind or version this code does not read |

## How the worker runs

A worker starts only when `JOBS_WORKER=on`. Each API process then starts one, after its
database client is built (it connects on first use; `startJobs` in `runtime.ts`). A pass
puts back expired claims (passing over any whose row another transaction holds), takes
and runs one due job at a time until none is due, writes the next run of each repeating
kind, and sets one timer for the earlier of the next due job (or claim about to run out)
and the next boundary. A claim that has already run out and still stands when the pass
plans is planned 60 seconds ahead (`STANDING_CLAIM_RECHECK_SECONDS` in `store.ts`), not
at once: one the pass's recovery passed over because another transaction held its row,
or one that ran out after that recovery ran. So a held row does not wake every server
four times a second. The same minute also delays a claim that is not held but ran out
during a long pass: it is put back up to a minute later than its expiry (unless another
server wakes then, or a poke comes), and then waits out its 5 minutes. At each pass
that plans such a claim, the worker logs a warning that names up to 10 of them by job
id and kind (never a payload) and says how many more there are
(`STANDING_CLAIMS_NAMED`): a log line, not an alert, because it comes again at every
pass that plans the claim (the recheck a minute later, or sooner when a poke or another
job's time brings a pass), while the alerts each say one event once. A due queued row that
another server's claim has written but not yet committed is not planned that way: it
reads as due, so every other server passes every 250 ms until that claim commits or the
server ends it, which with a stalled client is at the worker's call limit (below). The
boundary is the next whole multiple of `JOBS_MAX_SLEEP_MINUTES` since the epoch: with
60, the top of the hour. Between passes the worker asks the database nothing: it asks
when its timer fires, when it starts, and when this process pokes it; pokes that
arrive during a pass fold into one more pass. Every pass
begins in the async context the worker was built in, so a poke made inside a request
lends that request's context to nothing the pass does: not its handlers, its alerts or
its next timer.

Every call the worker makes on the database (putting claims back, a claim, recording a
result or a hand-back, `afterPass`, the plan) runs in a transaction of its own
(`inBoundedTransaction` in `store.ts`) whose limits the server keeps. A statement is
ended at the worker's call limit, 10 seconds by default; a wait for a lock at half of
that, so a wait on a row another transaction holds comes back as the server's own
refusal (55P03) while the worker is still waiting; and a transaction left idle that long
between its statements (its client stalled after a write, before its commit) is ended
with its session, which rolls it back and frees its rows. The three are set by one
statement, `set_config(name, value, true)`, the function form of `SET LOCAL`: it takes
bound parameters, and it is one round trip where each `SET` was one, so a call is four
statements (its opening, the settings, its own statement, its commit). The worker
also stops waiting at the limit, and refuses a limit that is not under the claim's
15-second margin. So a call the worker has given up on does not go on waiting on the
server or holding rows, and gives its pooled connection back, about one limit after its
last statement. One case is left: a connection that stalls so that nothing reaches the
client keeps its client lent out until the operating system or a proxy closes it,
though the server has ended the session and freed the rows. Work in that transaction
that never returns keeps its client lent out too.

Ending the session is not like ending a statement: the server closes the connection
while the pool has it lent out, and the client then emits an error that, with no
listener, would end the API process (measured on `pg` with the API's own pool, both
with this limit and without it, when a server ends the session of a client in use).
`createDbConnection` gives every pooled client a listener for that (T-774, a change of
its own that merged to master first, in #508; this list builds on it). The transaction
then rejects, the pool discards the client when it is given back, and the next call runs
on a new connection. The caller sees Drizzle's failed rollback ("Failed query:
rollback", with the client's own error, "not queryable" or the connection's end, as its
cause), not the server's code. The server's code reaches the listener's log line when
no statement is running, as with this limit (25P03); a session ended during a statement
gives its code to that statement's error, which the rollback's then replaces, and the
log line has the code of whatever ended the socket, or "none".

`SET LOCAL` and `set_config(..., true)` last only until the transaction ends, which is
what a transaction-mode pooler allows; the worker sets nothing for a whole session. A
handler's own transaction is not bounded this way.

When one of these calls fails, the fault's text names the call and why, never the
statement: "finishJob failed (SQLSTATE 55P03)." when the error or anything in its cause
chain carries a SQLSTATE (a code, not a value: 55P03 a refused lock wait, 57014 a
statement the server ended), "afterPass failed: the database connection was ended."
when the driver ran a statement and no SQLSTATE came back, which is how a session the
server ended looks (a code the operating system put on a socket's error, such as EPIPE,
is not taken for a SQLSTATE: only a code on the server's own error, which carries its
severity, is), and the error's own text through `jobErrorText` for any other failure.
When the worker stopped waiting before any answer came, the text is the worker's own:
"<call> passed its time limit of N ms.". That text goes to the
`job.worker-fault` alert and to the error log line; Stuck work shows only which part
failed (`database` or `loop`), never the text, and `/health/worker` shows only whether the
worker is well.

A pass that fails sets a fault (`database` or `loop`), raises one alert for the outage,
and tries again after 60 seconds; the first pass that completes clears the fault and
raises the recovery alert. A pass that fails to put claims back has that fault too, but
still takes due jobs; it is not counted as completed, and the next pass comes within 60
seconds. A pass whose own handling of a failure throws (a logger that throws, say) is a
`loop` fault, with its alert.

## Read Stuck work

Stuck work is for platform administrators: Dashboard, "Stuck work"
(`packages/web/src/components/dashboard/StuckWork.tsx`, view `stuckWork`). It reads the
list when it opens and after each action, never on a timer. It shows one summary line,
for example "2 jobs gave up. 1 is waiting. The worker last ran 3 minutes ago. The list
was read at 14:05.", and a table of the newest 200 dead jobs (`STUCK_JOBS_LIMIT` in
`@omnitwin/types`): What kind (each row's header cell), Venue ("The platform" for a
platform job), Gave up, Tries and Reason, which is the error text the server stored.
The count of jobs that gave up covers the whole table, not the 200. "N are waiting"
(left out when N is 0) counts the queued jobs that are due now, of any kind; a job
waiting for a later time, such as the daily job's next run or a try waiting out its
retry, is not counted. "Last ran … ago" is counted on the answering server's own clock
(`serverNowMs` in the reading, the clock the worker's `lastPassAt` is on), never the
browser's; the time the list was read is the browser's.

While the list is first read, the page says "Reading the list…". When that first read
fails, it shows the server's words (or "The list could not be read.") with a button
"Try again", and says "Reading the list…" again while that read runs. When a later read
fails, the page keeps the list it has, shows the words with a button "Read the list
again", and says "Reading the list again…" while it reads. Focus moves only when it was
lost (with a row that went away, or with a button disabled while it worked: Chromium
then moves focus to the page's body) or is still in the row that acted. After an action
it goes back to that row's own control if the job is still listed, and otherwise to the
heading; after a read a person asked for, to the heading; after the self-test (its
verdict or its failure), to "Run the self-test", which is enabled again by then, unless
a row's action is still out, whose own control, or the heading if its row has gone, gets
focus back when it ends. Focus the
person has moved elsewhere meanwhile is left where it is. The self-test's verdict
and each action that went through ("Put back on the list: jobs.selftest, The platform."
or "Closed: jobs.daily, The platform.") are said in one polite live region in the
header, there from the first render. A refusal is shown in the server's own words (or
"This could not be done." when it gave none): under the job's row while the job is
listed, and, for a job that has left the list by the time the list is read again, above
the table, as one run of text at the start of its alert: the words, a space, and the job's
kind in brackets ("This job has already run. (jobs.selftest)"). A refusal with no row
stands until the next Try again or Close begins. One refusal is worded by the page: when
the server had no database connection to give (503 `DB_POOL_FULL` or `DB_UNREACHABLE`),
its own words end "Try again in a moment.", which here is the name of a button that runs
the job, so the page says "Venviewer is too busy to do this just now, so nothing was
changed. If the job is still listed in a moment, do it again."

When Try again or Close gets no answer that says whether it was done (the connection
drops, the request times out, the answer cannot be read, or the server fails with
anything but `JOB_RETRY_PREPARATION_FAILED` and the two above; the rule for any save,
`lib/may-have-landed.ts`), the row stays at work until the list has been read again, and
the page then says, in the same place as a refusal, "The server did not say whether this
job was put back on the list." (or "closed."), followed by one of:

- the job is in the new list: "It was still stuck when the list was read, so you can do
  it again.";
- it is not: "It is no longer among the stuck jobs, so it may have been.";
- the list could not be read again: "Read the list again to see.", until it is.

A second press does no harm: while the first one stands (the job is queued, running, done
or closed), the server refuses the second and says what became of the job (the
`JOB_NOT_STUCK` rows below). After a Close the note is still in its box while the job is
listed.

A queued job of a kind or version no server reads is not on the page, which lists dead
jobs only, and cannot be closed from it (Close answers 409 `JOB_NOT_STUCK`). Restore a
reader for it: a release whose kind lists that version in `reads`. The daily check
counts it as `unreadableJobs`.

The worker sentence is one of "The worker is switched off.", "The worker's calls to the
database are failing." (a `database` fault: the database may be unreachable, or it may
be answering and refusing a lock wait or ending a slow statement; the alert's text says
which), "The worker has stopped after an error.", "The worker has not run yet." or "The
worker last ran … ago.". A line "N old sends were never recorded as sent or
failed." counts `email_sends` still `pending` after a day.

A line above the table says what each row's two actions do: "Try again runs a job again
now, from its first try." and "Close with a note stops a job for good and keeps your
note." Each row's buttons are described by that line and by the row's kind and venue,
and the note box is named for its job ("Note for email.send, Test Hall").

- **Try again** puts a dead job back on the list, due now, with its tries and lost
  claims reset, and records who did it. It runs the kind's `onManualRetry` in the same
  transaction, giving it what the person confirmed; if that throws, the job stays dead
  and nothing is written. Use it once the cause is fixed: a job that fails again walks
  the whole retry ladder again.
- **Close with a note** puts the job down as `abandoned` with a note of 1 to 500
  characters. The form says "Closing stops this job for good. It will not run again.
  Your note is kept with it.", and its button is "Close the job". It works for any
  kind. Use it when the work is no longer wanted, or when the kind cannot be read.
  Abandoned jobs are deleted by the daily job 90 days after they were closed. The
  note arrives trimmed of white space at either end, 1 to 500 characters, and is
  stored with any email address in it replaced by "[email address]"; nothing else in
  it is changed.
- **Both are bounded and recorded.** Each runs in one transaction the server bounds
  (`inBoundedTransaction`, at `MANUAL_ACTION_LIMIT_MS` in `store.ts`, 10 seconds): a
  statement is ended after 10 seconds, a wait for a lock after 5, and a transaction
  left idle for 10, each by the server. A job something else holds, or a row the
  kind's `onManualRetry` waits on, therefore answers 409 `JOB_BUSY` when the lock wait
  is refused (SQLSTATE 55P03) or the statement ended (57014), instead of leaving the
  request hanging. When an action changed the job, the same transaction writes one
  `general_audit_log` row, so the row exists exactly when the change does: `action` is
  `job.retried` or `job.closed`, `actor_user_id` is the administrator, `target_type` is
  `job` and `target_id` the job's id; the summary says "Tried a stuck job again
  (<kind>)" or "Closed a stuck job (<kind>)", and `metadata` holds the kind and the
  venue's id. The Close note is not copied there. An action that changed nothing (a job
  not dead, not found, unreadable) or that its kind refused writes no row.
- **Run the self-test** writes one `jobs.selftest` job and says what became of it.
  When a worker runs in the server that took the request, the route waits for the job,
  at most 5 seconds of waiting: it reads the job's state after each of six gaps (100,
  200, 400, 800, 1,500 and 2,000 ms) and stops at the first `done`, `dead` or
  `abandoned`, or when the caller has gone. With no worker in that server it does not
  wait: it reads the state once (another server's worker may already have taken the
  job). The answer is `{ data: { id, state } }`, the job's state when the server
  stopped waiting. Pressed while every worker is off, the job stays `queued` until a
  worker runs, and after two hours the hand-run check counts it in `overdueJobs`.
  The page reads the list again, then says one of:
  - `done`: "The self-test ran."
  - `dead`: "The self-test did not finish. It is in the list below."
  - `abandoned`: "The self-test was closed by hand."
  - `running`: "The self-test is running. It had not finished when the server stopped
    waiting.", or, when the newest reading says this server's worker is off (so another
    server's has it), "The self-test is running on another server."
  - `queued`: "The self-test has not run yet. It is still waiting.", or, when the
    newest reading says the worker is off, "The self-test is waiting. The worker is
    switched off."

  If the request fails, the page shows the server's words, or "The self-test could not
  be started."

Known gaps of the page, not built in this stage: the note form's Cancel button is not
described by its row, so two open note forms have two Cancel buttons that sound alike;
"Run the self-test" has no line saying what it does (it adds one harmless job and says
what became of it), unlike Try again and Close; a self-test whose answer is lost shows the
connection's words, not that its job may be on the list (running it again adds a second);
and "Your note is kept with it." does not say for how long (an abandoned job and its note
are deleted 90 days after it was closed).
When the heading takes focus it shows the browser's own focus ring, not the house's.

The routes behind it are in `routes/admin-jobs.ts`, mounted at `/admin/jobs`. All four
are for platform administrators only, and none returns a job's payload.

| Route | Does |
| --- | --- |
| `GET /admin/jobs/stuck` | the dead jobs, the counts, the worker's status and the server's clock (`serverNowMs`) |
| `POST /admin/jobs/:id/retry` | Try again; the body is optional (none is the same as `{}`) and has one member, `{ "confirmedSecondSend": true }`, what the request says the person confirmed (not verified by the server), which the kind's `onManualRetry` is given |
| `POST /admin/jobs/:id/close` | Close; body `{ "note": "…" }` |
| `POST /admin/jobs/selftest` | one `jobs.selftest` job; answers `{ data: { id, state } }` |

| Refusal | When | Words |
| --- | --- | --- |
| 400 `VALIDATION_ERROR` | a malformed id; a Close note that is missing, empty, over 500 characters or holds a null character; a Try again body with any member but `confirmedSecondSend`, or one that is not true or false | "Invalid job id" or "Invalid body" |
| 404 `JOB_NOT_FOUND` | no such job | "There is no such job." |
| 409 `JOB_NOT_STUCK` | the job is queued or running: it was put back first, by someone else or by this person's own press whose answer was lost | "This job is already back on the list." |
| 409 `JOB_NOT_STUCK` | the job was put back, and went dead again in the moment between the refused change and the read that says why (the next press works) | "This job was tried again and gave up again." |
| 409 `JOB_NOT_STUCK` | the job is done: it was put back and has run | "This job has already run." |
| 409 `JOB_NOT_STUCK` | the job is abandoned: someone closed it, perhaps this same person | "This job has already been closed." |
| 409 `JOB_KIND_UNREADABLE` | Try again, and no server of this release reads the job's kind and version | "This server can no longer run this kind of job. Close it with a note." |
| 409 `JOB_BUSY` | Try again or Close, and the server refused a lock wait (SQLSTATE 55P03), because something else holds the job or a row the kind's `onManualRetry` changes, or ended a statement that ran past the limit (57014), which can be a slow statement of the kind's own preparation with nothing holding the row (see above). The person sees the same words for both. The job is unchanged, and pressing again may work. Before the answer the route logs one warn line, "Try again or Close was refused: the job was busy", with ids and codes only: `jobId`, `action` (`retry` or `close`), `code`, and `preparation`, true when the code came from the kind's preparation, with its `kind` and `venueId` | "The server could not finish this in time, so nothing was changed. If the job is still listed in a moment, do it again." |
| 409, the kind's own code | Try again, and the kind's `onManualRetry` refused with `ManualRetryRefused`; the job stays dead | the kind's own words, with any email address replaced by "[email address]" |
| 500 `JOB_RETRY_PREPARATION_FAILED` | the kind's `onManualRetry` threw any other error (not a lock or statement ended, which is `JOB_BUSY`) | "This job could not be made ready for another try. It is still stuck." |

## Read `/health/worker`

`GET /health/worker` answers from the worker's memory and never touches the database,
so a probe does not wake a scale-to-zero database. With no worker installed it answers
200 `{ "worker": "off" }`. Otherwise the body is three facts and no more:
`{ "worker": "on", "started": <boolean>, "well": <boolean> }`, where `well` is true
exactly when the answer is 200. The route is public, so the worker's whole status (`lastPassAt`,
`nextWakeAt` in epoch ms, `currentJob` with its `id`, `kind` and `since`,
`abandonedHandlers`, `fault` and `passRunning`) is not in it: a platform administrator
gets it from `GET /admin/jobs/stuck`. Stuck work shows only when the worker last ran, or
which part of it failed. The answer is 503 when:

- `fault` is `database` or `loop`;
- the next wake passed more than 2 minutes ago and no pass is running, which means the
  timer never fired; or
- the current job began more than 60 seconds ago, which no handler may do.

## Alerts

The worker raises an alert when a job goes `dead` (`job.dead`), when a claim runs out
(`job.claim-lost`; a second lost claim is `job.dead`), and when it faults or recovers
(`job.worker-fault`, `job.worker-recovered`). A job that goes dead raises `job.dead`
once, even when the answer that recorded it came after the worker had stopped waiting
for it. Work stuck unseen raises `job.list-stuck`, an error in a Sentry group of its own,
apart from the worker's faults: the daily check raises it each day it finds some, and a
repeating kind with no next run raises it once for each kind in a server's life. A claim
that has run out and still stands is not an alert: it is a warning in the log at each
pass that finds it (see How the worker runs), which reaches no Sentry issue.

A job's alert carries the kind, the job's id and, for a venue's job, the venue's id; a
fault or recovery alert names which part failed (`database` or `loop`); `job.list-stuck`
carries no tags, and its text says what is stuck. Any text passes through `jobErrorText`.
With `SENTRY_DSN` set they go to Sentry; without it they go to the log. The daily job
checks in each day, and Sentry alerts if a day passes without one.

Sentry groups by the alert's fingerprint (`alerts.ts`). `job.dead` is grouped by the
job's kind: dead jobs of one kind are one issue, so one cause that stops many jobs
raises one issue, and each event keeps its own job's id as a tag. `job.claim-lost` is
grouped by the job, so each job's lost claim is its own issue. Whoever sets the alert
rule must know this: a rule that notifies only on a new issue tells a person of the
first dead job of a kind and no later one.

With `SENTRY_DSN` set, each job's run, and each pass's own work (putting claims back,
the claims, `afterPass`, the plan, a fault), runs in a Sentry isolation scope of its own
on a new trace: `buildOwnScope` in `alerts.ts` builds it, and `startJobs` passes it to
the worker as `withOwnScope`. The isolation scope is forked and cleared (`clear()`), so
a job's alert carries the breadcrumbs its own run left and none from another job,
another pass or start-up, and each job's alert is on a trace of its own. Only the
isolation scope is cleared: a tag or context set on the current or the global scope
would reach every alert (nothing in the API sets one today), and so would a request's
data if the helper were entered inside a request. What keeps a request out is the
worker's own start-up context: every pass begins in it. Without the DSN nothing is built
and the worker calls each run as it is. Running every pass in that context alone would
leave every pass and job on start-up's one scope and trace, as
`jobs-sentry-scope-postgres.test.ts` measured with the real SDK (the same fault was
measured on the escalation scheduler's change, T-764). Its last case starts the
server's own worker through `startJobs`, with the worker on and a DSN set, so the
wiring is under test too.

The escalation scheduler's helper (`inOwnScope` in `observability/sentry.ts`) is not
the same: it keeps the fork's tags, user and context and clears only its breadcrumbs.
Folding the two into one is T-765, which has to choose between them.

## The two switches

| Variable | Values | Effect |
| --- | --- | --- |
| `JOBS_WORKER` | `on`, `off`, or unset | Only `on` starts a worker. Unset means off: the registry is still built (the admin routes read it), but no statement is sent, no timer is set and nothing is installed. |
| `JOBS_MAX_SLEEP_MINUTES` | a whole number, 1 to 360, or unset | The longest the worker sleeps, on whole multiples since the epoch. Unset means 60. |

Both are read when the server starts (`env.ts`).

## Switch the worker on

Each step that reads or changes production needs the owner's approval. In this order:

1. Rehearse the list behind a transaction-mode pooler, on a throwaway pooled database
   reached through the Neon driver as production reaches it (see Not yet proved),
   before the worker is switched on anywhere that matters: run a self-test through it;
   end, from a second session, the session of a transaction that a pooled client holds
   (`pg_terminate_backend`), and see the process live, the transaction reject and the
   next call run on a new connection; leave a bounded transaction idle past its limit
   and see the server end it the same way; and hold a dead job's row from a second
   session (`SELECT … FOR UPDATE` in an open transaction), press Try again and Close on
   Stuck work, and see each answer 409 `JOB_BUSY` in about 5 seconds.
2. With the switch still off, on the deployment that applied the migration:
   `/health/ready` answers, `/health/worker` answers 200 `{ "worker": "off" }`, and one
   read-only run of the invariant check (see The invariant) prints all four counts as 0.
3. Set `JOBS_WORKER=on`. `/health/worker` then shows `started: true` and `well: true`; Run
   the self-test on Stuck work says "The self-test ran."; after the next 03:00 UTC the
   daily job has run once and checked in to the Sentry monitor `job-list-daily`. None of
   these raises or reads an alert in Sentry (a check-in is not an alert).
4. To see what an alert carries in Sentry, make one on purpose: write one
   `jobs.selftest` job on its last try whose payload its schema refuses (`{}`, as the
   last case of `jobs-sentry-scope-postgres.test.ts` does). It dies at its run and raises
   `job.dead`. Read that event in Sentry (the kind and the job's id as tags, its own
   breadcrumbs and trace, no request data), then Close the job with a note on Stuck work.
   Until this step runs, what an alert carries in Sentry stays unproved.
5. Point one outside uptime check at `/health/worker`, which answers 503 when the worker
   is unwell.

## The way back

The switch is the way back: unset `JOBS_WORKER` (or set it to `off`) and restart, and
no job is taken. Code goes back only by a forward revert that keeps `0111_job_list.sql`
byte for byte and its journal entry (the tail gate hashes each journal entry's file, and
the migrator refuses an entry with no file): now that 0111 is applied, an image from before
it has fewer journal entries
than the database has applied, and the pre-deploy tail gate refuses it
(`verify-migration-tail-readiness.ts` requires the applied count not to exceed the
image's; see [deploy ordering](deploy-ordering.md)). Nothing needs to be dropped: the
table and the new columns can stay. The status rule on `email_sends` stays live (see The
migration).

## Not yet proved

- The worker has not run in production. The migration is applied there (7 December 2026;
  `/health/ready` reported 109 of 109 on 8 December) and the release that carries the
  list is live with the switch off (`/health/worker` answered `{ "worker": "off" }`, as
  it does whether `JOBS_WORKER` is unset, as it ships, or set to `off`). Of the steps
  under Switch the worker on, only the two health answers of step 2 have been read.
- The list behind a transaction-mode pooler: CI's database has none in front of it. The
  worker's settings are set as `SET LOCAL` sets them, inside its own transactions, which
  such a pooler allows, but that is read from the code, not rehearsed.
- Production's driver. What happens when a server ends the session of a client the pool
  has lent out (the process ended, before T-774's listener; now it lives, the
  transaction rejects and the pool discards the client) was measured on `pg`, the local
  branch of `createDbConnection`. The Neon driver production uses bundles its own copy
  of that pool (with pg 8.8.0), which emits the same connect, acquire and release events
  and emits `error` whenever a connection ends unexpectedly; that was read in its
  source, not run, and it is not known whether Neon's proxy passes the server's own
  message on before it closes the connection. The pooled rehearsal (Switch the worker
  on, step 1) runs it.
- `JOB_BUSY` on production's driver. Try again and Close answer 409 only when the
  driver's error carries the server's code with its severity (`serverCodeOf`); without
  the severity, a held row would answer 500. That the Neon driver passes both was read
  in the driver's source, not run against production's pooled connection. The pooled
  rehearsal (Switch the worker on, step 1) holds a dead job's row to prove it.
- Stuck work in a browser: the stage-1 walk (28 November, at 6039f3e9; run again on the
  merged head, 6 and 7 December) read the browser's
  accessibility tree;
  no screen reader was run. It used one browser engine, on a development build, and did
  not test reduced motion, zoom or high contrast.
- What an alert carries in Sentry: seen only against a stand-in ingest in the tests,
  not in a Sentry project.
- Two servers on one list: `jobs-two-process-postgres.test.ts` runs two processes in CI;
  no two servers have shared the list in production.

## Before the next stage

The next stage moves email onto the list. These hold for this stage, and are to be
settled before email relies on them:

- **A handler's own error text** reaches the alert, the log and `last_error`.
  `jobErrorText` removes query parameters and email addresses, not a name or an amount,
  so a handler must not put one in an error's message.
- **Try again on a job that sends email.** Before an email kind is on the list, Try
  again on its row names who is emailed and what is sent, and asks for confirmation when
  it would email a guest.
- **The Close note's place in erasure.** The note is stored on the job's own
  `resolution`, and the daily tidy deletes it with the row after 90 days; the people
  erasure code (`people-erasure.ts`, `people-retention.ts`) does not touch `jobs`. The
  scrubbing is a pattern that replaces email addresses only: a name or other words
  typed into a note stay.
- **A repeating kind with no next run** raises its alert once in a server's life, and
  the daily check cannot see a run that was never written. Before a second repeating
  kind lands: clear that once-only mark when the kind gets a run again, or count the
  repeating kinds with no queued run in the future, or both.
- **Suites that build their own tables** (`__tests__/fixtures/public-enquiry-postgres.sql`
  and `onboarding-postgres.sql`) have no `jobs` table. Once a route they cover writes a
  job, they fail, and only in CI.
- **A row held past its claim** is not a failed try and raises one fault alert, then only
  the warning at each recheck (see Return, under What a handler gets). A handler that
  awaits outside work inside its `completeIn` transaction, against rule 4, is where this
  would come from.
- **A session the server ends** reaches a transaction's caller as Drizzle's failed
  rollback ("Failed query: rollback", with the client's own error as its cause), not
  the server's code, which reaches at most the pool listener's log line (T-774), and
  only when no statement was running. A caller that must tell a lock refusal from a
  lost connection reads the SQLSTATE on the cause chain, which a lost connection does
  not carry.
- **The sends** (see The migration). Erasure removes a person's sends by their
  idempotency key, and the new keys to events and enquiries are `ON DELETE RESTRICT`: a
  send linked by `enquiry_id` or `event_id` must be removed before erasure deletes that
  row, whatever its key, or the erasure fails. `html` holds a message's body, so it
  comes under erasure and retention. A venue with sends cannot be deleted
  (`email_sends.venue_id` has no `ON DELETE`).

## Tests

A kind's tests run on real PostgreSQL, in `packages/api/src/__tests__/`, in a file
named `<name>-postgres.test.ts`. Use `helpers/jobs-db.ts`: it opens the throwaway
database named by `VENVIEWER_JOBS_TEST_DATABASE_URL` (database `venviewer_jobs_test` on
`127.0.0.1`, never `DATABASE_URL`) and migrates it. Guard the suite with
`describe.skipIf(jobsTestUrl === undefined)`, and give the `beforeAll` that migrates a
180,000 ms timeout. Add each new database suite to `REQUIRED_POSTGRES_TEST_FILES`
(`packages/api/src/scripts/check-required-postgres-suites.ts`), in the
`VENVIEWER_JOBS_TEST_DATABASE_URL` group, so CI fails if it is skipped. A table that
only a test needs is created by the test (`CREATE TABLE IF NOT EXISTS`), never by a
migration.

The pool `openJobsDatabase` opens sets a statement and a lock timeout, so a test that
would hang fails instead; production's pool sets neither. A test of what bounds the
worker's own statements uses `openUnboundedDatabase`, a second pool that sets no
timeout at all. Both are bare pools with no listener for a lent-out client, so a test in
which the server ends a session uses the API's own `createDbConnection` instead, which
sets no timeout either and carries that listener.

`routes-inventory.test.ts` pins no `/admin` route. What proves the admin routes are
registered is the whole-server test in `admin-jobs-postgres.test.ts`.

## The migration

The table is `jobs`, in `packages/api/drizzle/0111_job_list.sql` (journal idx 108). It
merged on 7 December 2026 (#437) and is applied in production, so its number, its file
and its journal entry no longer change (see The way back).

A later stage's migration takes the next free number when its pull request is ready, and
is renumbered if master takes that number first. A renumbered migration needs a journal
`when` later than the newest entry on master: drizzle's migrator applies a migration only
when its `when` is later than the newest one recorded as applied, and would skip an older
one. See [deploy ordering](deploy-ordering.md). Renumbering changes these together: the
file's name; the number in its header; the journal entry's `tag` and its `when`; any
comment in `db/schema.ts` that names it; the places in its note that name the number; its
task row; and the places in its pull request's description that name it.

The same migration changes `email_sends`, for the next stage; nothing writes the new
columns yet. It adds nine nullable columns (`venue_id`, `event_id`, `enquiry_id`,
`from_header`, `reply_to`, `html`, `first_tried_at`, `delivered_at`, `expires_at`) and
`attempt_epoch` (`NOT NULL DEFAULT 0`); a key from `venue_id` to `venues`, and two
composite keys, `(event_id, venue_id)` to `events` and `(enquiry_id, venue_id)` to
`enquiries` (`ON DELETE RESTRICT`), so a send's event or enquiry is its own venue's; one
check that a link needs a venue; the status rule; and three partial indexes, on
`(venue_id, created_at)`, on `event_id` and on `enquiry_id`, each only where it is set,
so removing an event or an enquiry checks its sends by index.

The status rule (`email_sends_status`) is live as soon as the migration applies. It
allows the five statuses today's code writes (`pending`, `sent`, `failed`, `suppressed`,
`dev_mode`) and the four the list adds (`queued`, `not_sent`, `bounced`, `complained`),
so a send written with any other status fails: a new status needs a migration that
changes the rule first. The rule was checked against every existing row in the same
step, where a stray old status would have failed the migration and the deploy, so
production's distinct statuses were read before it landed, on 28 November (the
[4 December log](../sessions/2026-12-04.md) has what that read found).

It runs in one transaction, and each wait for a lock gives up after 10 seconds and fails
the deploy. It takes the locks its keys need on `venues`, `events` and `enquiries` first,
then `users`' for the new table, and only then touches `email_sends`, which it holds
against reads and writes until the commit while it reads the rows to check the keys and
the rule and builds the indexes. So no wait for another table's lock happens while
email traffic is held, as long as 0111 is the last migration its deploy applies: the
migrator applies every pending migration in one transaction, so a later migration
deployed with it would make its own lock waits while `email_sends` is still held. It
was the only one its deploy applied (production went from 108 applied to 109), so the
next migration's pull request is no longer held behind it. A wait
still queues behind it the later statements that need a conflicting lock on that table
(writes to `venues`, `events`, `enquiries` and `users`; anything on `email_sends`): a
wait shorter than 10 seconds succeeds, and sends queue behind the wait for
`email_sends` itself as well as behind the time it is held. Nothing bounds a statement
once its locks are held: the time `email_sends` is held grows with its rows.

That order has one deadlock, with a transaction that writes `email_sends` and then
`events` or `enquiries`. A person's erasure does: it removes their sends, then rewords
their events and removes their enquiries. If it is between those steps when the
migration starts, the migration holds `events` and `enquiries` and waits for
`email_sends`, which the erasure holds, and the erasure's next write waits for the
migration. PostgreSQL ends one of the two with 40P01 after `deadlock_timeout`. Nothing
is lost: each is one transaction, and the one ended rolls back whole. A deploy that
fails so is run again; an erasure that fails so is tried again (the nightly clean-up's
run exits 1 and the person is erased the next night; an erasure on request answers 409,
"Someone else changed this at the same moment. Please try again."). The other order
would deadlock with the opposite writer and stall email traffic behind every wait, so
this one is kept.

The rule for this merge slot, and for every later stage's: merge with no erasure in
progress and outside any run of the Scheduled Cleanup workflow. Its cron says 02:00 UTC,
but GitHub starts it late and at no dependable time: in the three weeks to 4 December
2026 its runs began anywhere from mid-morning to after the next midnight, UTC. So at the
slot, read the workflow's run list (none queued or under way), not the clock. Its pass
that erases people is off until the repository variable `PEOPLE_RETENTION_STARTS_ON` is
set. An erasure on request is one short request that nothing can show in advance; if one
meets the migration, one side ends with 40P01 and the erase route's try-again, or a
re-run of the deploy, puts it right.

Stage 1 builds on T-774 (#508, merged 28 November): `createDbConnection`'s listener for a
client the server ends while it is
lent out (see How the worker runs). The worker's idle limit ends such sessions, and
without that listener ending one would end the API process.

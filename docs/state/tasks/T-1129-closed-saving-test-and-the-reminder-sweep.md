# T-1129: the closed-saving test no longer counts what the reminder sweep logs

- Status: Done, in #856. On master since 28 December 2026, 16:23 UTC; a test alone, so nothing of it is seen on the site.
- Impact: 2. Effort: small. Dependencies: none. A test only: no change to the product, no migration.
- Source: two red required checks on 28 December 2026 (CI runs 52316145646, first attempt, and 52326322947, "database gates", shard 2 of 4), with nothing
  wrong in what they were judging.

## What was wrong

- "nothing is written, charged or announced by it" in `plan-closed-postgres.test.ts` saves a plan while saving is closed, and expects no warning in the
  app's own log meanwhile. The app also has a sweep of overdue requests that begins by itself, about a quarter of a second after the app is up.
- `hallkeeper-day-postgres.test.ts` runs before it in the same database and leaves the requests of its made-up day, long overdue. The sweep sends their
  reminders, and in a test each one that is not really sent is a warning. When some went out while the case was counting, they were counted too. On a busy machine that is a matter of luck.
- The routes were right every time. Only the counting was not.

## What changed

- The sweep stands still in this suite, as it does in the live channel's (`ws/diary-live.test.ts`). It has suites of its own
  (`escalation-scheduler.test.ts`, `escalation-sweep-failure.test.ts`, `requests-postgres.test.ts`).
- What the case asks is as strict as before: no line about a changed or saved plan, and no warning or error of any kind. It also asks that the sweep was
  the thing held still, so that a new way of starting it is noticed.

## Checked

On GitHub's machines, PostgreSQL 16, on a database that `hallkeeper-day-postgres` had left, with its nine overdue requests copied sixty times each (run
52329671223):

- As it is now, the whole suite was green three times, and the sweep took none of the 549.
- As it was, the sweep took 264 of them while the suite ran. That one run was green all the same: on a machine with nothing else to do, the reminders began
  just after the count. How often it is red on a busy one, before and after, is counted in the pull request.
- Lint, types and the related tests: `scripts/check.sh`, in the same run.

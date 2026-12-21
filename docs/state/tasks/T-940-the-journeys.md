# T-940: the journeys

- Status: built on its branch, master merged on 21 December; in review as a draft pull request. The journeys
  themselves run in a browser only in the Journeys workflow, which skips drafts: it first runs when the pull request
  is marked ready.
- Impact and effort: not set. Dependencies: none. Part of T-924 (goal 23), which counts a job only when its
  journey passes.
- Source: goal 23, [the house behind the room](../../../goals/23-the-house-behind-the-room.md): a job counts only
  when a script does it as a person would, counts the clicks and typed fields, and fails when the job cannot be
  finished inside the product.

## What has changed

- `packages/web/e2e/journeys/targets.json`: the twenty everyday office jobs, each with its target as it was stated,
  the numbers it was read as (clicks and typed fields; `null` where the target states no count) and how it was read.
  Jobs 3, 5, 16 and 17 also pin the exact count of the path their journey walks, so a path that grows or shrinks
  by one click fails while it is still inside its target. Every journey reads its target here and nowhere else.
- `support/hands.ts`: counts a person's clicks and typed fields in Node through one exposed binding, records any
  attempt to leave the product (a `mailto:` or `tel:` address, another origin, a write to the clipboard), refuses
  every request that is not for this machine or the app's own origin, and ends a journey with `expectInsideTarget`,
  which fails over target, off a pinned path or on leaving, attaches the count and writes the job's row.
- `support/scoreboard.ts` and `scripts/journeys-report.mjs`: the rules of the measure, and a report that prints each
  job measured against its target, writes one row per job in the scoreboard's shape, and fails the run unless each
  journey file had exactly one case that ran once and passed (no skip, fixme, only, fail or retry).
- `packages/api/src/scripts/journeys-stack.ts`, with its guard (`journeys-stack-target.ts`) and seed
  (`journeys-seed.ts`), run as `pnpm --filter @omnitwin/api journeys:stack`: one disposable database at
  `127.0.0.1:55477/venviewer_journeys_test` and no other, emptied and migrated; one venue marked as a journeys
  fixture with three rooms, a rate list, a member of staff in each role and a client on `example.test` addresses,
  and the Diary records the first four journeys start from; a stand-in mail provider on loopback; the API in test
  mode on loopback, with an environment the stack writes itself. `--check` reads every seeded record back through
  the routes the journeys end on, as the people they sign in as, and stops.
- Four journeys, one file and one case each: job 3 (check a date across rooms: sales, Find in the staff header,
  the date typed), job 5 (move a hold: staff, the Diary's timeline, one drag), job 16 (see today's events: a
  manager, the Hallkeeper link) and job 17 (record a room observation: a hallkeeper, the room's slot, then the
  fact). Each reads its result back through the API as the venue's admin.
- `packages/web/playwright.journeys.config.ts` (the journeys) and `playwright.journeys-instrument.config.ts` (the
  instrument's own checks, with no stack), both added to the e2e typecheck. Playwright's default configuration lists
  none of these files, so the browser inventory is unchanged.
- `.github/workflows/journeys.yml`: one job on ubuntu-24.04 with its own PostgreSQL service on loopback, for pull
  requests that change the API, the web app or the shared types and for every push to master; drafts are skipped.
  Its own concurrency group, a 25-minute limit, read-only contents and no secret. It runs the instrument's checks,
  the stack's check, then the journeys on the pull request's own head, and uploads the report.
- `packages/web/e2e/journeys/README.md`: what a journey is, how to run them, how a target is changed, and that, until
  the workflow is a required check, a pull request that says a job passes links the Journeys run on its own head.

## Decisions

- Journeys are a suite of their own (`*.journey.ts`), not browser cases, so the browser inventory and the GPU scope
  are untouched. The GPU scope rule, run on this branch's own change and on the merged head against master, asks for
  no GPU run.
- The targets are the readings fixed before any journey was scored; a later change to one is named in its pull
  request and read as a change to the measure, never moved to the value a run showed.
- Jobs 3 and 5 read a date, so their records sit on fixed days in June 2031 and the browser's clock is fixed. Jobs 16
  and 17 read the present: the API refuses an observation ahead of its own clock and the Day Board sets itself by the
  server's clock, so their records are anchored on the stack's clock and the browser keeps the real one.
- Who does each job: sales asks the date; staff move the hold (only staff and admin may move a booking); a manager
  looks at today (one click, the upper end of its target; a hallkeeper lands on the day itself); a hallkeeper records
  the fact.
- The Diary's one-time welcome is marked as already read on the journey's device, as the Diary records it: the job
  counted is the everyday one, not a first visit.

## Checked

On the machine this was built on, which could not run a browser, after master was merged on 20 December (the
merge of 21 December touched none of this suite's files; its checks are the pull request's own CI):

- The measure's own checks, with no browser (the targets file, the judging of a count, the completeness of a run,
  the report, and the report tool run as the workflow runs it, with five faults planted in made-up runs): 35 of 35
  passed.
- The stack's guard: 23 of 23 unit cases passed. The stack started with five targets it must refuse (none, another
  database name, a host that is not this machine, a host in the query string, only `DATABASE_URL`) exited before it
  connected, each time.
- The stack on a disposable PostgreSQL: migrated, seeded, and every seeded record read back through the routes the
  journeys end on, as the people they sign in as, including the server's half of the move and of the observation,
  with no message handed to the mail provider. The one line that failed after the merge was the API's readiness
  answer, read once straight after the API began to listen; the stack now waits for that answer before it says it
  is ready, and says the answer when it is not.
- The e2e typecheck found that job 16's read-back read a booking's fields before narrowing to bookings; fixed.
- The lint of the journeys' files found the hand counter lifting the clipboard's methods off their object; it now
  wraps them in place. The lint after that change is the pull request's CI.
- The GPU scope rule, on this branch's own change and on the merged head against master, asks for no GPU run.

Not run here: the hand counter's own checks and the four journeys, which need a browser; the typecheck, lint and
test suites after the merge of 21 December. The Journeys workflow runs the first two once the pull request is ready
for review; the job's duration on that run belongs in the pull request.

## Open

- Making the Journeys workflow a required check.
- The journeys of the other sixteen jobs: each arrives with the change that completes its job.
- The browser fence sees a request's first address only: a page on this machine that redirects to another origin
  is followed by the browser without passing the fence again (Playwright routes the first address of a redirect).
  The journeys' own stack serves no such redirect. Closing it means fetching inside the fence without following
  redirects, with a check of its own.
- The run summary states the job's duration only when the journeys step ran; a run that failed before it shows the
  job's time in the workflow's own timing instead.

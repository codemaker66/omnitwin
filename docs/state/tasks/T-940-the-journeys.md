# T-940: the journeys

- Status: built on its branch, master merged on 21 December, then changed on 21 December in answer to an
  independent review (section "Changed after review"). Run on 22 December before its
  one push (section "Checked"): the four journeys passed twice in a real browser at the counts they are pinned at. The
  Journeys workflow itself skips drafts: it first runs when the pull request is marked ready.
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
  the stack's check, then the journeys on the pull request joined with the branch it is for, as CI does, and uploads the report. (Until
  22 December it ran the pull request's own head alone, and so had nothing to run on a branch begun before it.)
- `packages/web/e2e/journeys/README.md`: what a journey is, how to run them, how a target is changed, and that, until
  the workflow is a required check, a pull request that says a job passes links the Journeys run for its head.

## Changed after review (21 December)

- The stack's guard takes its database only as one exact address with the fixture's user and password
  (`postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test`), and has the PostgreSQL driver itself
  read it as this machine, the cluster's port and the journeys' database before any connection. A space before the
  address had sent the driver to another host, a space after it named another database, and an address with no
  password let the driver look in a password file.
- The stack refuses any argument but `--check`: the API's env loader reads `dotenv_config_*` words from the command
  line.
- The stack claims its control port before it touches its environment or database and holds it until it stops, so
  a second stack is refused with nothing changed; `--check` never says it is ready.
- The browser fence fetches each allowed request without following redirects; a redirect is handed to the browser
  only after every hop it leads through has been checked. The journeys' own reads from the stack and the API do not
  follow redirects.
- Leaving the product is opening any origin but the app's own, another program on this machine included; the
  browser may still reach this machine.
- Only a person's own input counts: an input, a change or a click a script raises counts nothing; an arrow key on a
  radio button is one click. `chooseOption` and `typeDateOrTime` count the two values Playwright sets by script.
- A mail or phone link is recorded by its kind, not its address.
- The report fails a run without a journey for every pinned job, refuses journey files in nested folders, matches
  cases by path, takes one row per job from the same run, and judges each row again against the committed target.
- Job 3 checks the cursor is in Find's field and types at the keyboard, checks each room's visible answer, and reads
  back status and times; job 17 checks the stored fact was observed at the tap.
- The workflow also runs on pull requests into `release/**`, as CI does; the journeys' web server is never reused.

## Decisions

- Journeys are a suite of their own (`*.journey.ts`), not browser cases, so the browser inventory and the GPU scope
  are untouched. The GPU scope rule, run on this branch's own change and on the merged head against master, asks for
  no GPU run.
- The targets are the readings fixed before any journey was scored; a later change to one is named in its pull
  request and read as a change to the measure, never moved to the value a run showed.
- Job 3 reads a date, so its records sit on a fixed day in June 2031 and the browser's clock is fixed. Jobs 16
  and 17 read the present: the API refuses an observation ahead of its own clock and the Day Board sets itself by the
  server's clock, so their records are anchored on the stack's clock and the browser keeps the real one. So does job 5
  since T-1031, by which the Diary opens on the server's week: its hold is on another day of the stack's own week.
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

Run on 22 December, before the push:

- On GitHub's runners, on a copy joined with master: the typecheck of every package passed, and the lint of every
  package but the API, where it found six errors in `journeys-stack.ts`, all for one reason: to the linter the server
  that script starts had no type. The next commit names it, and with it the same linter finds nothing in that file.
  The API's whole suite passed in the four shards CI runs it in and the web app's whole suite in its two halves. The
  stack's unit files ran there: the guard, 43 of 43; the lock, 4 of 4.
- By the release lead, with a throwaway PostgreSQL 16, on a copy from before the two lint repairs, neither of which
  changes what runs: the four journeys twice, each time on a fresh stack, 4 of 4 both times at the same counts (job 3:
  1 click and 1 typed field; job 5: 3 and none; job 16: 1 and none; job 17: 2 and none), and the report exited 0. With
  a fault planted in the app, a dragged hold that looks moved while nothing is saved, job 5 failed at its read-back
  and the report exited 1. The stack's own check: 21 of 21. The hand counter's and the report's checks: 81 of 81.
- Fourteen faults planted in the hand counter and the report by the release lead, one at a time: thirteen caught. The
  one not caught counts a pointer-down a script raises; a script's pointer event is never the primary one, so no count
  changes.

Not run before the push: the Journeys workflow itself. It runs for the first time when the pull request is marked
ready; the job's duration on that run belongs in the pull request.

## Open

- Making the Journeys workflow a required check.
- The journeys of the other sixteen jobs: each arrives with the change that completes its job.
- Job 16 checks that today's two bookings are on the Day Board in their rooms, both under way; it does not yet
  check an event that is not under way, the times shown, or that a hold is shown as provisional, and its read-back
  covers eight hours, not the venue's whole day.
- A redirect is walked by the fence and then followed by the browser itself; a server on this machine that answered
  the second time differently would not be seen. The journeys' own servers never redirect.
- The run summary states the job's duration only when the journeys step ran; a run that failed before it shows the
  job's time in the workflow's own timing instead.

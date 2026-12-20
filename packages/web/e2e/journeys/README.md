# Journeys

A journey does one everyday office job in a browser, as a person at the venue would do it, against the real API and
a real database, and counts what the job cost: the clicks and the fields typed into. It passes only when the job is
finished inside the product, at or under that job's target, and the result reads back as stored.

The jobs, their targets and how each target's words became numbers are in one file, [`targets.json`](targets.json).
Every journey reads its target there. There are twenty jobs; a job with no journey yet is reported as `not-built`.

## What a journey is

- One file and one case: `job-NN-some-words.journey.ts`, where `NN` is the job's number in `targets.json`.
- It starts on the first screen after sign-in for the role that does the job (`src/lib/role-routing.ts`), as a
  person meets it.
- It acts only as a person can: role and label locators, real clicks and typing. No script runs in the page to do the
  job and no API call does it. Sign-in is the one thing planted: the development build takes the person the journey
  names, and the API accepts that person only in test mode.
- It ends by reading the result back through the API as a second member of staff and checking the stored facts, so a
  job that only looked finished fails.
- A job that reads a date runs on a fixed clock.
- Its last line is `expectInsideTarget`, from [`support/hands.ts`](support/hands.ts), which fails the journey if the
  person had to leave the product or the count is over the target, attaches the count to the case and writes the
  job's row to the report.

What counts (`support/hands.ts` says it in full):

- **A click**: one press of a pointer (a drag is one press); Enter, or Space on a control, without counting the click
  the browser raises from it again; a key pressed with Ctrl or Cmd; a bare shortcut key outside any field; a choice
  in a select.
- **A typed field**: one distinct field that took text, typed or pasted. The same field edited twice is one.
- **Leaving the product**: any attempt to open a `mailto:` or `tel:` address or another origin, and any write to the
  clipboard. A journey that left fails whatever its count.

The browser in a journey reaches only this machine and the app's own origin; every other request is refused before it
leaves.

A job's entry may also carry a `pin`: the exact count of the path its journey walks. A pinned path that grows or
shrinks by one click fails, even while it is still inside the target, so a change to the path is seen.

## Rules for every journey file

- Exactly one case, which runs once and passes: no `.only`, `.skip`, `.fixme`, `.fail` or retries. The report tool
  reads the run and the files and fails the run otherwise.
- No import of `three` or `@react-three/*`, and no change to `playwright.config.ts` or `vite.config.ts`: each of those
  puts a change in the scope of the GPU run.
- Journeys are not part of the browser suite. Playwright's default configuration lists only `*.spec.ts` and
  `*.test.ts` files, so it never sees a `*.journey.ts` file, and the browser inventory under `.github/gpu` does not
  count them.

## Running them

The workflow `.github/workflows/journeys.yml` runs them on every pull request that changes the API, the web app or the
shared types, and on every push to master. Its run's summary prints each job measured against its target, and the
report is kept with the run.

To run them on a computer of your own you need a disposable PostgreSQL server listening on `127.0.0.1:55477` with an
empty database named `venviewer_journeys_test`. The stack accepts that one address and refuses any other, so it can
never reach a database that matters. It empties that database each time it starts.

```sh
pnpm --filter @omnitwin/types build

# 1. The stack: migrates and seeds the journeys' venue, starts a stand-in mail provider and the API in test mode,
#    all on 127.0.0.1, and stays up until stopped. --check instead reads every seeded record back, then stops.
VENVIEWER_JOURNEYS_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test \
  pnpm --filter @omnitwin/api journeys:stack

# 2. In another terminal: the journeys. Playwright starts the web app on 127.0.0.1:5183.
pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts

# 3. The report: each job against its target, and whether the run was complete.
cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs
```

The stack seeds once, as it starts; stop it and start it again before another run.

The instrument's own checks need no stack. They hold the targets file, the judging of a count, the completeness rule
and the hand counter itself, with faults planted on purpose (an extra click, a `mailto:` link, a count over its
target) to show the measure fails when it should:

```sh
pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys-instrument.config.ts
```

## Changing a target

A target is the measure, not a result. It changes only by a decision about what the job should cost, never to the
number a run happened to show. A pull request that changes `targets.json` names each changed target in its
description, with the old and new numbers and why, and is reviewed as a change to the measure.

## Saying a job passes

Until the Journeys workflow is a required check, a pull request that says a job passes links the Journeys run on its
own head commit: the run whose report shows that job as `pass`.

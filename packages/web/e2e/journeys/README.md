# Journeys

A journey does one everyday office job in a browser, as a person at the venue would do it, against the real API and
a real database, and counts what the job cost: the clicks and the fields typed into. It passes only when the job is
finished inside the product, at or under that job's target, and the result reads back as stored.

The jobs, their targets and how each target's words became numbers are in one file, [`targets.json`](targets.json).
Every journey reads its target there. There are twenty-one jobs; a job with no journey yet is reported as `not-built`.

## What a journey is

- One file and one case: `job-NN-some-words.journey.ts`, where `NN` is the job's number in `targets.json`.
- It starts on the first screen after sign-in for the role that does the job (`src/lib/role-routing.ts`), as a
  person meets it.
- It acts only as a person can: role and label locators, real clicks and typing. No script runs in the page to do the
  job and no API call does it. Sign-in is the one thing planted: the development build takes the person the journey
  names, and the API accepts that person only in test mode.
- It ends by reading the result back through the API as a second member of staff and checking the stored facts, so a
  job that only looked finished fails.
- A job that reads a date runs on a fixed clock, unless its page sets itself by the server's clock (the Day Board, the
  Diary, the Clients desk), which would only correct a made-up one: then the browser keeps the real clock, and the
  records sit on the stack's own today, on another day of its week, or on dates far on either side of it.
- A job that one person hands to another scores the count of the person whose job it is. The other works in a browser
  context of their own, and the journey holds what it costs them to an exact count, by the same counter.
- Its last line is `expectInsideTarget`, from [`support/hands.ts`](support/hands.ts), which fails the journey if the
  person had to leave the product or the count is over the target, attaches the count to the case and writes the
  job's row to the report.

What counts (`support/hands.ts` says it in full):

- **A click**: one press of a pointer (a drag is one press); Enter, or Space on a control, without counting the click
  the browser raises from it again; a key pressed with Ctrl or Cmd; a bare shortcut key outside any field; an arrow
  key on a radio button; a choice in a select.
- **A typed field**: one distinct field that took text, typed or pasted. The same field edited twice is one.
- Only what the browser says a person's device did counts: a click, an input or a change a script raises counts
  nothing. Playwright sets a select's choice and a date or a time by script, so a journey makes those through
  `chooseOption` and `typeDateOrTime` in `support/hands.ts`, which count them; done any other way they count nothing.
- **Leaving the product**: any attempt to open an address that is not the app's own origin (a `mailto:` or `tel:`
  address, another site, another program on this machine), and any write to the clipboard. A journey that left fails
  whatever its count. The report keeps the kind of a mail or phone link, not its address.

The browser in a journey is refused every request and socket for anywhere but this machine and the app's own origin.
The browser follows a redirect without asking Playwright's routing again, so the fence fetches each allowed request
itself without following redirects, and hands a redirect to the browser only after walking every hop it leads
through. A server on this machine that answered the browser's own follow differently from that walk would not be
seen.

A job's entry may also carry a `pin`: the exact count of the path its journey walks. A pinned path that grows or
shrinks by one click fails, even while it is still inside the target, so a change to the path is seen.

## Rules for every journey file

- Exactly one case, which runs once and passes: no `.only`, `.skip`, `.fixme`, `.fail` or retries. The report tool
  reads the run and the files and fails the run otherwise.
- Each journey file sits in this folder itself, never in a folder inside it, and every job whose path `targets.json`
  pins has its journey: deleting a pinned journey fails the run.
- The report judges each job's row again against the committed target, and takes only one row per job, written by
  the same run.
- No import of `three` or `@react-three/*`, and no change to `playwright.config.ts` or `vite.config.ts`: each of those
  puts a change in the scope of the GPU run.
- Journeys are not part of the browser suite. Playwright's default configuration lists only `*.spec.ts` and
  `*.test.ts` files, so it never sees a `*.journey.ts` file, and the browser inventory under `.github/gpu` does not
  count them.

## Who does which job

Every journey signs in as somebody of its own (`whoDoes` in the stack's manifest), in the role that does the job in an
office: sales log the call, answer the enquiry, check the date, write and send the proposal, record the deposit and
write a call down (jobs 1, 2, 3, 6, 8 and 11), managers record the agreement, see today's events and answer the client's request (7, 16 and 18), staff place
the hold, move one, confirm the booking, find the client, read what a colleague wrote down, give the final number of
guests, change a line of an approved setup sheet and look a closed night through (4, 5, 9, 10, 11, 12, 13 and 20), and
hallkeepers acknowledge that number, read that a line was changed, record what a room is like, answer a request as well
and close the night (12, 13, 17, 18 and 20). Staff also let a client in to their own event, and that client
(`job21Client`) opens the letter's link and asks for something (21): the one person in `whoDoes` who belongs to no venue.
No journey does its job as one of `people`: the seeded records are by them, and the admin among them reads the results
back.

The API answers each member of staff a hundred questions a minute. The journeys do in two minutes what an office does
in a day, on a development build, which asks some questions twice, so two of them signed in as one person would share
that minute, and the second would be refused for what the first had asked. A new journey gets a new person
(`WHO_DOES` in `packages/api/src/scripts/journeys-seed.ts`), and the limit is never raised for one. Jobs 6, 7 and 8 also
count what their own page asks, and fail where that is more than half of a person's minute (`countQuestions` in
[`support/stack.ts`](support/stack.ts)).

## Card payments

The card provider in a journey is a stand-in on the stack's control port: it opens a payment page with one button,
takes no card, moves no money, and reports the payment to the API as the provider does, signed. The product's own
code and the provider's own client run unchanged; only where that client's requests go is changed, inside the stack's
process (`packages/api/src/scripts/journeys-card-stand-in.ts`). The page keeps the provider's address, so a client's
browser context answers for that address from the stand-in (`answerForTheCardProvider` in
[`support/stack.ts`](support/stack.ts)). It is what a client does, never the member of staff whose hands are counted.

## Running them

The workflow `.github/workflows/journeys.yml` runs them on pull requests into master or a release branch that change
the API, the web app or the shared types, once they are ready for review (drafts are skipped), and on every push to
master. Its run's summary prints each job measured against its target, and the
report is kept with the run.

The stack empties its database each time it starts. To run the journeys on a computer of your own, give it a
disposable PostgreSQL server on `127.0.0.1:55477` with a database named `venviewer_journeys_test`, user `postgres` and
password `postgres`. The stack takes that one address, written exactly as below, and refuses any other before it
connects; it takes no argument but `--check`. One stack runs at a time: a second is refused before it changes
anything. `--check` never says it is ready, so no journey can start against the records it changes.

```sh
pnpm --filter @omnitwin/types build

# 1. The stack: migrates and seeds the journeys' venue, starts a stand-in mail provider, a stand-in card provider and
#    the API in test mode, all on 127.0.0.1, and stays up until stopped. --check instead reads every seeded record
#    back, then stops.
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

Until the Journeys workflow is a required check, a pull request that says a job passes links the Journeys run for its
head commit: the run whose report shows that job as `pass`. The run measures that commit joined with the branch it is
for, as that was then, as CI does; its checkout step names both.

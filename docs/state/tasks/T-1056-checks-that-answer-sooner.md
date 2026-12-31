# T-1056: the checks answer sooner, with nothing left out

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: one day. Dependencies: none. No product code, no migration.
- Source: the owner, 24 December 2026, who asked for nine checks in ten to answer in under five minutes, and for a look at it every week.

## Where the time went

Read from the 1,049 runs of 3 to 24 December. A pull request waited 18.8 minutes for its answer in the middle case and 31.0
in the slowest tenth; a push to master 15.7 and 25.2. A run by itself on the machines took 14.4 minutes and 143 minutes of
machine time. Three things made it so:

- **Machines used on one core of four.** The API's suites, the database gates, the smaller packages and lint each worked
  through one file at a time, and each shard spent a minute being set up first.
- **The browser cases did the same work again for every case.** The development server sent a page of the staff desk as several
  hundred requests, and the browser's own software renderer built the planner's shaders anew: 6 to 7 of a case's 10 seconds.
- **The Ubuntu mirror.** In one run in ten a browser shard waited two to three minutes for nine fonts.

## What changes

1. **Lanes** (`.github/scripts/lanes.mjs`). Several shards of a PostgreSQL suite run side by side on one machine, each in a
   network of its own with its own PostgreSQL at the one address the suites accept. No suite had to change. The three database
   gates are one job of six lanes; the API is three machines of four lanes. A lane that hangs is ended after 12 or 15 minutes
   (`.github/scripts/within.mjs`), and what it had said until then is in the log.
2. **API files dealt out by measured time** (`helpers/shards-by-time.ts`), so that no lane waits for one that got three slow files.
3. **Lint on every core**, and the smaller packages three at a time, the slowest of them in two halves.
4. **The browser cases open the app built once** (`e2e/vite.built.config.ts`): the same development build, hooks and checks
   included. A case that imports one of the app's modules still shares the app's own instance.
5. **The planner drawn by Mesa** in those cases, as the capture cases always were: it keeps the shaders it has built.
6. **Chromium without `--with-deps`** in the shards, the built-site job, the journeys and the recording of baselines, so that a
   baseline is recorded with the same fonts that a shard compares it with.
7. **The web app's own tests in four shards**, not two.

Three tests that a busy machine could fail are mended at the cause: a stopwatch reads the quickest of three tries, a contrast
check waits for a colour's change to end, and a database case no longer makes its ten connections under a one-second limit.

## What it rests on

Every figure is from hosted machines on 24 December, against the same commit's ordinary run.

| Part | Before | After | The same work? |
| --- | --- | --- | --- |
| Browser cases, all 467 of that day, one at a time | 2,665 s | 1,539 s | the same outcome for each, but for one contrast check, mended since |
| Database gates | 3 machines | 1 machine, 224 s of tests | 2,597, 72 and 49 tests, all passed, as before |
| API | 4 machines, 311 to 501 s | 3 machines, 178 to 201 s of tests | all 107 required suites ran every test |
| Lint | 386 s | 219 s | the same files, none left out |
| Smaller packages | 459 s | 186 s | the same number of tests |

- The installer without fonts: 106 shards of December ended up without them after the wait; 100 ran to their end and all passed.
- The release gate is as strict as it was: every case, each once, one worker, no second try counted as a pass.
- A reader who had not worked on this compared the first whole run (51621600426) with master's, test by test: the API's 10,442
  tests in 557 files, the gates' 2,705 in 118, the web app's 1,235 files and all 467 browser cases, with the same outcomes. They
  looked for a way that a failing or a missing test could pass and found none. Their eight smaller findings are mended here,
  with a test for each that a test can hold.
- That run took 98.5 minutes of machine time in place of 143.5, the wait for the graphics card left out of both.

## One step is slower

The full run of 25 December (51803959784) needed a second try for one case: a visitor on a small phone sets down a table and presses
Send. Send draws the plan from above before its form opens, and the case gave the two together five seconds. Measured from the press,
both arrangements in turn on one hosted machine:

| | the picture is sent | the form stands |
| --- | --- | --- |
| Before: development server, the browser's own renderer | 2.0 to 2.1 s | 2.9 s |
| Now, the first such picture on a machine | 5.4 to 5.6 s | 6.6 to 8.2 s |
| Now, once Mesa has kept those shaders | 3.9 to 4.0 s | 5.0 to 5.5 s |
| Before, half of the cores taken by something else | 2.6 and 2.8 s | 3.0 s |
| Now, half of the cores taken by something else | 5.9 and 8.3 s | 7.2 and 11.0 s |

Every material is built anew for that picture, and Mesa takes longer over it than the browser's own renderer: 4.6 of the 5.5 seconds are
that wait. So the second try was this change's doing and not chance.

The two cases that press Send in a room they have seen (`editor-mobile-shell.spec.ts`) now wait for the picture by name, twelve seconds at
most, and then for the form with the usual five (`e2e/support/plan-picture.ts`). A failure says which of the two did not come. No case was
added, no title changed, and no limit of a whole case.

Three desktop cases press Send too (`public-config-flow.spec.ts`) and stand as they were, with eight seconds for the form. They press
while the room still loads. In four of six runs of one of them no picture was sent at all, in the old arrangement as in the new; the
cases ask only for the form, so none of them had ever said so. That is the product's own matter and not this change's.

## The first case of a machine

The last check before this change went up had one failure: on a hosted machine whose first case was a phone case of the planner, the
furniture list had not settled five seconds after the press. Mesa keeps each shader it has built on the disk, and a hosted machine starts
with none, so the first case that opens the planner builds all of the hall's inside its own limits. In both whole runs of this change that
case had taken five to seven seconds longer than the same case did elsewhere, and passed. The old arrangement opened the planner once
before the first case; this one had only read the graphics libraries.

So the furnished hall is now opened before the first case, as the cases open it: on a small phone and a larger one with the furniture
list, and on a desk with a click on the floor (`e2e/support/warm-the-graphics.ts`). One phone alone is not enough: the screen decides what
of the hall is drawn, and more is built after the first press. The browser then stays open for two more seconds, because Mesa writes a
shader down a little after it has built it: closed at once, the store held 373 files, closed three seconds later 428. Measured on one
hosted machine (AMD EPYC 9V45), each time on a store that held only what is named, and before those two seconds were added:

| Mesa's store held | phone, 320 wide: press of Add, whole case | phone, 430 wide: the same | desk: first click, whole case |
|---|---|---|---|
| nothing | 8.1 s, 14.3 s | not measured | 8.8 s, 10.9 s |
| what the same case had left | 3.4 s, 9.4 s | not measured | 4.2 s, 6.8 s |
| what one phone and a glance on a desk had left | 3.6 s, 10.7 s | 3.9 s, 10.5 s | 4.6 s, 7.2 s |
| what the three visits had left | 1.6 s, 8.3 s | 1.8 s, 8.8 s | 3.7 s, 6.1 s |

The three visits took 24 seconds there, on each of the eight browser machines, about three machine minutes of a whole run. Should the
drawing fail, the run goes on and says so on its own page: a planner that does not open is for the cases to report.

## The lint line may name files too

`lint-in-parts.mjs` reads what to lint from the web app's own `lint` script. T-1048 lets that script name the settings files beside the
folders (`*.config.ts`), which this one refused: each of the two changes was right alone, and together they would have failed. It takes
files by their ending now, a test holds it to that, and lint, every type and all of `.github`'s own tests were run on one tree with both.

## What it does not do

It does not bring the slowest tenth under five minutes. Last week's real runs, played again in a model with the job lengths of run
51621600426: a pull request waits 11.1 minutes in the middle case and 18.7 in the slowest tenth, where the same model gives 16.6
and 26.6 with the old lengths. Most of what is left is waiting for a free machine and for the graphics card. What would close the
rest is the owner's or the release lead's to choose, and is listed in the hand-over.

# T-1056: the last check only compares, and the browser machines share evenly

- Status: in review, in the pull request that adds this file. It is a small later part of T-1056 (checks that answer sooner).
- Impact: 3. Effort: hours. Dependencies: T-1056. No product code, no migration.
- Source: the owner, 24 December 2026, who asked for the checks to answer much sooner; the release lead's word of 25 December that
  this comes by itself, apart from the part that spares master a second run.

## What was slow

A change waits for the last of its checks. Six whole runs of the new arrangement (51826847000, 51832428769, 51832647715, 51834096054,
51834313558 and 51836505107, all of 25 December) show two places where everybody waits for work that could be done elsewhere or earlier:

- **The browser release gate comes after everything else** and took 69 to 93 seconds. Nearly all of them went into fetching the whole
  history (28 to 41 s), installing the packages (14 to 22 s) and listing the cases of the suite (7 to 11 s), before it compared anything.
  None of that needs the other jobs.
- **The eight browser machines had unequal shares again.** By the mean of the six runs the cases of machine 1 took 264 seconds and those of
  machine 2 took 124. The shares had been even when they were written into the workflow, and then eight cases were added. Playwright cuts
  its list of cases by count, so the first cut moved by two; a file whose sixteen cases stay together goes whole to the machine that holds
  its first case, and that first case had moved from machine 2 to machine 1. New shares would go the same way: with a single case more, at
  a place taken by chance, shares measured this very day give a longest machine of 254 seconds in place of 205.

## What changes

1. A job of its own, `Browser inventory`, collects what the gate holds the others against: every case of the committed suite, the digest
   of every committed file, and once more whether the change needs the graphics card. It runs beside the others, from its own checkout,
   and reads nothing of theirs.
2. The gate fetches its own scripts and lists, takes the inventory and the receipts, and compares. It compares the same things in the
   same way, requires that job to have succeeded as it does the others, and takes what it collected only by the digest that the job gave.
   It no longer installs or runs a package of the change it judges.
3. No share is written down any more. Each browser machine first works out what all eight take, from the cases of the very commit and a
   small table of measured times (`.github/scripts/e2e-shard-times.json`: the seconds a case of each file usually takes, and by its own
   name each case that is far from that, 85 lines). It does so beside the build of the app, which it waits for anyway. All eight come to the
   same answer. A case that is added needs nothing done, and renewing the table after a while is one command. When the shares cannot be
   worked out the machine fails and says so. They decide only where a case runs: the gate requires every one of them, each once, from the
   eight machines.

## Held by

- `.github/scripts/record-only-scope.test.mjs`: what the inventory job collects, that it reads nothing of the other jobs, that the gate
  requires it, takes its three files unchanged and runs no package, and, on real commits in a one-commit checkout, what it says of the
  graphics card: by the change alone, and in scope when the base cannot be had.
- `.github/gpu/reconcile-browser.test.mjs`: the gate refuses when that job failed, was cancelled, was left out or was not heard of.
- `.github/scripts/e2e-shard-weights.test.mjs`: the table and the shares that follow from it; that an added case does not hand one machine
  a whole file more, where shares written down did; and the step itself with a stand-in for Playwright: what it leaves to the steps that
  follow, and that a failure is told as one. `record-only-scope.test.mjs` holds that no job and no step sets shares of its own.

## Checked

- The gate's own step was run in a checkout of its scripts alone, on the real results of run 51826847000: the same verdict, byte for
  byte. With one thing wrong at a time (the inventory job failed, left out or not heard of; its list or its source missing; a case missing
  from the list; another tree; the other answer about the graphics card; a browser machine's own list in its place) it refused every time.
- Thirty faults were planted one at a time: the gate not waiting for the inventory job or passing over how it ended, a list of one share or
  with cases left out, another attempt's inventory, a digest that is not compared or says less, a scope asked without its base, shares
  fixed again or never worked out, a time or a name that is not looked at. Twenty-seven were caught at once. Three were not: a digest that
  does not say which file is which, a base question that fails and counts as no change, and names other than the table's. The tests
  that let them through say more now, and catch them.
- The shares on the suite as it is, 476 cases in 72 files: the longest machine 207 seconds of cases, where 205 is the best that any cut can
  give. With one, three and eight made-up cases of three to eight seconds added in 200 ways each: 208, 209 and 213 seconds on average and
  229 at worst; with shares written down, even those measured this day, 254, 252 and 255 on average and 278 at worst.
- By calculation from the six runs, a change that is alone waits 8.6 minutes without the graphics card and 8.9 with it, in the middle
  case, where it waits 9.7 and 10.0 today, and 9.3 and 9.6 in the slowest tenth, where it waits 10.5 and 11.0. What it really takes is in
  the pull request's own run.
- Not reached by it: the owner's five minutes. With the machines there are, a whole check cannot go below about seven.

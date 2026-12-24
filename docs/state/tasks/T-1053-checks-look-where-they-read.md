# T-1053: the survey check looks where it reads, and the platform database gate runs in three parts

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: two hours. Dependencies: T-926 part 2, whose suites this deals out. No product code, no migration.
- Source: the release review of 24 December 2026.

## What changes

1. **The Survey tools job starts for every file its tests read.** It ran only when `tools/surveyed-rooms`,
   `tools/grand-hall-survey` or the web reader's `survey-record.ts` changed. Its proof of the Grand Hall
   (`tools/surveyed-rooms/prove-grand-hall.py`) also reads five modules of `packages/web/src/components/grand-hall`:
   `hall-atlas.ts`, `hall-floor.ts`, `hall-site.ts`, `hall-spec.ts` and `hall-survey-files.ts`. They are on the list now.
2. **The platform database gate is three jobs, not two.** The gate still deals its list out itself and refuses a run that
   misses a file of its part; the required check named Test still needs every part.

## What it rests on

**The survey list.** On 13 December a change moved a constant that the proof reads from one Grand Hall module to another. The
job did not run, so nobody saw that the proof no longer found it until a change to a note in the tools' folder started the job
on 24 December. Which files the tests open was then measured, not only read: with every file they opened written down, the
static tests opened those five and `survey-record.ts` outside their own two folders, and the unit and gate tests none.

**The time.** Hosted runs of 24 December, with T-926 part 2 in: 331 and 356 seconds on one set of machines, 294 and 292 on
another, against a limit of 480 in the script. A third of the list each, as it stood, would have been 242, 300 and 145 seconds
by the first set's times, because one suite alone takes 108 of them. One short suite now stands before the two longest, which
gives 212, 223 and 252. The two smaller gates stay with the second part and add half a minute to it.

## How it was tried

- The list: a tooling test reads the proof and asks that every module it opens is on the job's list and that every path on the
  list exists; it was red before the list grew. A second runs the job's own step on a small repository: the tests are wanted
  for each path on the list, not for another file, and when there is no earlier version to compare with.
- Nine mistakes planted in the workflow or the proof, each caught: a module left off, a name that is no file, a step that never
  finds a change, one that says "unchanged" when it cannot compare, one that looks at the whole web app, two jobs for three
  parts, a part told the wrong count, a smaller gate in a part that does not exist, a sixth module read by the proof.
- The three parts have run only in this pull request's own checks.

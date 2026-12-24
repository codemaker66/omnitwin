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
another, against a limit of 480 in the script.

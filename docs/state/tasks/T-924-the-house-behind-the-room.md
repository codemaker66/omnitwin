# T-924: the house behind the room

- Status: in progress.
- Impact: 5. Effort: several weeks, in slices. Each slice takes its own task number, pull request and record file.
- Dependencies: T-923 (goal 22, which owns the plan up to and including its frozen snapshot), T-798 (the December
  review, whose findings this task closes) and T-702 to T-720 (the November plan, whose twenty everyday jobs this
  task finishes).
- Source: the founder's direction of 19 December 2026: fix what the December review found, and build the rest of
  the events platform behind the Studio planner. The goal is
  [goals/23-the-house-behind-the-room.md](../../../goals/23-the-house-behind-the-room.md).

## What this task is

An umbrella. It is done when the goal's scoreboard prints four lines as met:

1. every finding of the December review is fixed and checked live, ruled out with its reason, taken by goal 22 with
   its lead's acknowledgement, or named on the founder's list;
2. each of the twenty everyday jobs of a venue office passes its journey inside its target;
3. the page walk finds no staff page that fails contrast, has text under 12 px or lacks a visible focus ring;
4. the production route pass is green on the deployed commit.

## Decisions

- 19 December 2026. The line with T-923 is a plan's frozen snapshot. T-923 owns the plan up to and including that
  snapshot: the planner, the bridge to it, the routes and types a plan is stored, sent, locked and frozen through,
  and every screen inside the planner. This task owns everything that uses a snapshot or an event: the desks,
  prices, proposals and deposits, the Diary and the Day Board, the hallkeeper's sheet and its compiler, guest and
  stock records. A desk calls T-923's routes and never writes a plan itself.
- 19 December 2026. Two tracks. A change that can lose, expose or misreport someone's work or money gets a
  failing-first test, planted faults and an independent review. Everything else ships in themed batches, by desk or
  by job, with a regression test for each behaviour, the normal gates, one browser pass and one independent read.
- 19 December 2026. No new finding phase. A defect met while building is recorded and fixed in its band.
- 19 December 2026. The review's findings in the present planner's own folders, and in the routes and types a plan
  passes through, go to T-923 as one list. One that harms a person on the live planner today is fixed in the present
  planner at once and does not wait for the switch to Studio.

## Notes

- 19 December 2026. The run started. The starting state, counted from the review's two finding lists, its map of
  fixes and GitHub's pull request states: 1,985 findings, of which 72 are fixed and live, 12 partly fixed and live,
  47 in review in eight open pull requests (618, 625, 630, 643, 645, 649, 660 and 665), 49 built with no pull
  request yet, 1,354 confirmed and waiting, and 451 reported by one reader and not yet double-checked. By harm:
  lost work 180, wrong money 44, privacy 83, a blocked job 212, wrong information 642, friction 418, polish 373,
  other 33. Of the twenty jobs, 8 finished inside the product, 7 partly and 5 not at all at the 13 November
  reading. The December page walk found 5 staff pages that fail contrast and 46 with text under 12 px.
- 19 December 2026. The scoreboard command exists and its first run reproduced that starting state cell for cell
  (92 of 92 figures: by state, harm, rating and kind). It printed all four lines as not met: 1,913 findings open of
  1,985; no journey recorded for any of the twenty jobs; the December page walk's figures, not yet re-run and with
  no focus-ring measure; and a green route pass on a commit older than the one the live web was built from. One
  correction to the goal as first written: about 160 findings counted as filed against tooling outside the
  repository are ordinary files of the repository, recorded under another folder's name. Five findings name
  nothing in the repository.
- 19 December 2026. Slice S0 (stand up) is under way: the twenty jobs read again on master `6b4702e4e`, the planner
  findings written as one list for T-923, and the lanes with work in flight told what changes for them. The
  December review's own chat lands its eight open pull requests and its built branches under slice F1.

## Open

- Slice S0 is not finished. The goal file's status board carries the state of each slice.

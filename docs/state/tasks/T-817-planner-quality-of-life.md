# T-817: the planner's quality-of-life pass, proven by evidence

- Status: in-progress. One fix is live (T-823) and two are in review (T-837, T-856). What is left is under Open.
- Impact: 3. Effort: 10 days. Dependencies: none.
- Source: the founder's request of 8 December 2026 for a quality-of-life review of every aspect of the planner, deeper and not bigger, so that it feels effortless and never daunting. The evidence judges the ease, and the founder judges the beauty.

## What it is

A review of every job a visitor, a client, a member of staff and a hallkeeper does in the planner, with the friction it finds fixed in small pull requests. The findings are kept in one ranked ledger outside this repository, because it lists defects that are not yet fixed.

## Method

- The planner is read by person and by job: a visitor, a client, a member of staff, a hallkeeper.
- Friction is looked for three independent ways: by reading the code, by running the production build in a real browser against a stand-in API, and by checking October's findings against today's source.
- Each fix is its own small pull request, with its own task number and record file. Its tests are seen failing first. Copies of the changed code, each with one decision removed or inverted, are then run against those tests, and every copy must be caught. The change is run before and after in a real browser on the production build.
- Every test file that uses a changed module is run, not only the new one. That run caught the first form of T-856, which asked for a save on every frame of a drag.
- Once a fix is deployed it is checked on the live site, read-only. The same script is also run against a build from before the fix, where it must fail: a check that passes on every build proves nothing. T-823's first live run had such a step, and it was corrected before the run that counts.

## Fixes

- T-823, done ([#562](https://github.com/codemaker66/omnitwin/pull/562)): the press that sets a dining table down no longer answers the seats question it opens. Live, and checked on the live site on 10 December 2026. [Its record](T-823-seats-question-touch.md).
- T-837, in review ([#569](https://github.com/codemaker66/omnitwin/pull/569)): a plan that will not open no longer holds the person on its error screen. The screen offers to try again, to sign in, or to start a new plan. Its record arrives with that pull request.
- T-856, in review ([#572](https://github.com/codemaker66/omnitwin/pull/572)): a table moved in the 2D plan saves without waiting for another change. [Its record](T-856-2d-move-saves.md).

## Open

- A timing baseline on a quiet machine. The first recordings were taken on a machine at full load, so their timings do not count; the structure they recorded does.
- Blind first runs, the failure matrix, a session with venue staff, and the final report.

# T-817: the planner's quality-of-life pass, proven by evidence

- Status: in-progress. Nine fixes are live (T-823, T-881, T-837, T-856, T-887, T-884, T-906, T-886, T-950). What is left is under Open.
- Impact: 3. Effort: 10 days. Dependencies: none.
- Source: the founder's request of 8 December 2026 for a quality-of-life review of the whole planner, judged by evidence, and fixed in small pull requests.

## What it is

A review of every job a visitor, a client, a member of staff and a hallkeeper does in the planner, with the friction it finds fixed in small pull requests. The findings are kept in one ranked ledger outside this repository, because it lists defects that are not yet fixed.

## Method

- The planner is read by person and by job: a visitor, a client, a member of staff, a hallkeeper.
- Friction is looked for three independent ways: by reading the code, by running the production build in a real browser against a stand-in API, and by checking October's findings against today's source.
- Each fix is its own small pull request, with its own task number and record file. Its tests are seen failing first. Copies of the changed code, each with one decision removed or inverted, are then run against those tests. A copy that is not caught gets a new case, or the reason it cannot be caught is written down. The change is run before and after in a real browser on the production build.
- Every test file that uses a changed module is run, not only the new one. That run caught the first form of T-856, which asked for a save in the middle of a pointer gesture.
- Once a fix is deployed it is checked on the live site, read-only. The same script is also run against a build from before the fix, where it must fail: a check that passes on every build proves nothing. T-823's first live run had such a step, and it was corrected before the run that counts. On 19 December the first run of the checks of T-837, T-881 and T-856, at 15:15 UTC, failed on the instrument's own faults. Two of the three could not finish, the same on a build of the deployed commit: Event details is offered only on a layout its owner has open, and a draft just made opens empty. On the live site all three also failed the check that nothing else was written, because the instrument counted the site's visit-counting script, which it blocks, as a write. The instrument was corrected and run again at 15:38, and that run is the one the records give.

## Fixes

- T-823, done ([#562](https://github.com/codemaker66/omnitwin/pull/562)): the press that sets a dining table down no longer answers the seats question it opens. Live, and checked on the live site on 10 December 2026. [Its record](T-823-seats-question-touch.md).
- T-881, done ([#636](https://github.com/codemaker66/omnitwin/pull/636)): closing Event details no longer throws away what was typed. Live, and checked on the live site on 19 December 2026. [Its record](T-881-event-details-keeps-typing.md).
- T-837, done ([#569](https://github.com/codemaker66/omnitwin/pull/569)): a plan that will not open now says why, and its screen offers to try again, to sign in, or to start a new plan. Live, and checked on the live site on 19 December 2026. [Its record](T-837-plan-will-not-open.md).
- T-856, done ([#572](https://github.com/codemaker66/omnitwin/pull/572)): a table moved in the 2D plan saves without waiting for another change. Live, and checked on the live site on 19 December 2026. [Its record](T-856-2d-move-saves.md).
- T-887, done ([#663](https://github.com/codemaker66/omnitwin/pull/663)): on a phone, what the planner says stands above the bottom bar, and the furniture list scrolls under a finger. Live, and checked on the live site on 19 December 2026. [Its record](T-887-phone-notices-above-the-bar.md).
- T-884, done ([#674](https://github.com/codemaker66/omnitwin/pull/674)): Send says why a layout did not go, in one sentence beside the button, in each of the three places a guest can press it. Live, and checked on the live site on 19 December 2026. [Its record](T-884-send-says-why.md).
- T-906, done ([#677](https://github.com/codemaker66/omnitwin/pull/677)): removing furniture says what went, with Undo beside the words. Live, and checked on the live site on 21 December 2026. [Its record](T-906-removal-says-what-went.md).
- T-886, done ([#689](https://github.com/codemaker66/omnitwin/pull/689)): leaving the planner with Event details unsaved asks first, in the sheet's own words. Live, and checked on the live site on 21 December 2026. [Its record](T-886-event-details-leaving-asks.md).
- T-950, done ([#693](https://github.com/codemaker66/omnitwin/pull/693)): Send keeps the keyboard where it is while it works, in the desk's panel, the phone's top bar and the heads-up chrome. Live, and checked on the live site on 21 December 2026. [Its record](T-950-send-keeps-the-keyboard.md).

## Open

- A timing baseline on a quiet machine. The first recordings were taken on a machine at full load, so their timings do not count; the structure they recorded does.
- Blind first runs, the failure matrix, a session with venue staff, and the final report.

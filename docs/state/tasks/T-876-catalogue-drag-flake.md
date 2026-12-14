# T-876: browser cases that run out of time on the slower hosted runners

- Status: in-progress. Three fixes are merged or in review: the catalogue-drag case (#605), the enquiries desk cases (#606), and the pull request that last edited this file, which adds a second fix to the drag case and one to the reviews desk cases. What is left is under Open.
- Impact: 4. Effort: 2 days. Dependencies: none.
- Source: two runs of the default branch on 13 December 2026, 49150487623 and 49163514058, went red on `packages/web/e2e/editor.spec.ts`, "dragging catalogue furniture lifts a polished placement token". The browser release gate refuses a case that needed a retry, so each cost a full re-run before anything could deploy.

## Cause

- The case is not flaky by chance. In the logs of the last fifty runs it took 2.7 to 3.2 times as long as the plain planner cases beside it on every runner. Where those took about 7 seconds it took about 20. Where they took 11 to 12 seconds it took 30 to 32, which is its limit.
- Hosted runners are not all the same speed. Everything in the shard, the cases that draw no 3D included, takes about 1.6 times as long on the slower ones as on the quickest (the two move together, correlation 0.96 over 25 runs). About a third of the shard's recent jobs landed on a slower runner, and every retried case in them was on one.
- CI has no graphics card, so the planner is drawn in software. Measured on hosted runners with a probe on a branch that is not for merging: each frame holds the page for about half a second on the quickest runners and for 0.7 to 1.0 seconds on the slower ones, and nearly all of that time is spent in the browser's software renderer, not in the app's own code.
- Playwright sends mouse moves one at a time and waits for the page after each. With a piece in hand every move draws the room again, so the twelve interpolated moves of this case cost 6 to 9 seconds on the quickest runners and 11 to 19 on the slower ones. Taking the piece in hand costs 3 to 5 seconds more, and arriving in the planner about ten frames before that.
- A first retry is traced and a traced try is about six seconds slower, so a case that fails for time usually fails its first retry too.
- It is not the eight shards: the case took 30.1 seconds on a slower runner on 12 December under the old four. The planner did get dearer to open later that day, by about a sixth on every runner once the runner's speed is taken out, and that took a case that had been just inside its limit over it.

## What has changed

- #605: the drag case moves onto the canvas in two moves, not twelve. Nothing in it reads the path: it checks that the token lifts, names the piece, says where to drop it, and is gone once dropped. The second move lands over the canvas, so the piece is still carried across the floor before the drop.
- #606: the enquiries desk cases arrive through one step that opens the desk and waits for a row of its list, so their first check no longer measures how long the desk took to load.
- The pull request after those: the drag case, and the case beside it that also takes a row's place from the catalogue, open the catalogue through one step that waits for the panel's own animations to end. The catalogue slides in over 0.45 seconds, and a case that read the chair row's box as soon as the panel was visible could read it mid-slide and press where the row no longer was. The reviews desk cases get the enquiries desk's arrival step.
- In none of these is a limit raised, a retry added or a check skipped.

## Checked

- On hosted runners of each speed we are given, the case as it stood and as it is now, by the list reporter's own times:

  | | Quickest runners | Slowest runners |
  |---|---|---|
  | Twelve moves, a first try | 19.7 to 21.6 s | 31.2 to 34.3 s, two of six over the limit |
  | Two moves, a first try | 13.6 to 15.0 s | 22.1 to 24.7 s, none of eight over |
  | Two moves, traced as a first retry is | 19.5 to 20.8 s | 28.6 to 31.3 s, one of eight over |

- So a first try now has five to eight seconds in hand on the slowest runners, where it had none. A retry is still not safe there, which is why the cases under Open and the cost of a frame matter more than this one change.
- With twelve moves and tracing on, the case passed nine times of nine on the quickest runners and failed nine of nine on the slower ones.

- The drag case's second fault showed only when frames were quick. Drawn through a faster software renderer, as a trial, the case pressed 350 pixels left of the chair row in 7 runs of 30 and no token lifted: the page's own record of each run shows the press landing on the scene outliner while the catalogue was still sliding. With the wait for the panel's animations, both catalogue cases passed 48 times of 48 under that renderer and 12 of 12 as CI draws, on four hosted runners, two of them of the slowest kind we are given.
- The reviews desk's first check, on a freshly started development server: 1.9 to 3.0 seconds on the quickest hosted runners and 4.0 on the slowest, of the five a check waits. It failed once in a whole-suite trial at 5.7 seconds and passed on its retry. With the arrival step the case passed 48 times of 48, each on a freshly started server, across twelve hosted runners.

## Open

- The cases that pass within a fifth of their limit on the slower runners have no wasted step to remove. With every step timed on hosted runners, the largest item in each is its first click or tap after the canvas shows: 5 to 7 seconds on the quickest runners and 9 to 11 on a slower one, in cases that take 18 to 20 and 26 to 29 seconds whole. The page's own record and the browser driver's log agree on the reason: the planner's arrival lies over the first control for 4 to 5 seconds after the canvas shows at desktop size (6 to 7 on slower runners), and one main-thread task of 2 to 3 seconds starts as it lifts. Everything after that is the case's own checks. In `e2e/editor-mobile-shell.spec.ts`, "a signed-out visitor places and saves a table through touch" and "desktop keeps keyboard shortcut hints" will each be split in two at a seam between their checks, so that each half has room; that waits for a change to the arrival that edits the same case.
- The arrival's cost on software-drawn frames is the larger matter. About 157 browser cases open the planner and each spends 6 to 12 seconds behind it. The measurements have gone to the task that owns the arrival, T-866.
- Two cures for the cost of a frame were measured and set aside. The built app in place of the development server: 154 cases fail outright, since they lean on what only the development server gives. A faster software renderer: it makes the desktop-sized planner cases two to three times quicker and at least one phone-sized case about twice as slow, so it would move the cases at the limit, not remove them.
- Warming the staff desk's files as the development server starts halves the desk's first load after a start (4.0 seconds to 2.1 on the slowest runners) and makes no later load quicker. It is written and waits for a decision, since the file it changes needs a run on the graphics-card gate.
- `e2e/editor.spec.ts`, "right-clicking the planner creates a camera POV reference", needed a retry once on a slower runner and passed 42 times of 42 in the probe. It right-clicks once, a quarter of a second after the tool pill shows. Its cause is not found.
- `e2e/planner-touch-arbiter.spec.ts`, "a tap places a poseur after a one-finger swipe", set its table down 6.5 metres from the tapped point once, in a whole-suite trial under the faster renderer. With the camera's whole pose recorded through 40 more runs it never moved between the aim and the tap, and the table landed 0.28 metres from the aim each time. Not reproduced; to be looked at again only if it happens in CI's own runs.
- `tools/credit-runner`'s case "takes one Ctrl-C to its process group as one press" has failed four times in CI since late November, on the one line that says the second signal arrived. The cause is in the test's stand-in parent and is fixed in its own pull request: two SIGINTs that reach a process before it has handled either are delivered as one.

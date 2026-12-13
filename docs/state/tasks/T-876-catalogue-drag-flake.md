# T-876: browser cases that run out of time on the slower hosted runners

- Status: in-progress. The first fix, for the catalogue-drag case, is in the pull request that adds this file. The cases listed under Open are next.
- Impact: 4. Effort: 2 days. Dependencies: none.
- Source: two runs of the default branch on 13 December 2026, 49150487623 and 49163514058, went red on `packages/web/e2e/editor.spec.ts`, "dragging catalogue furniture lifts a polished placement token". The browser release gate refuses a case that needed a retry, so each cost a full re-run before anything could deploy.

## Cause

- The case is not flaky by chance. In the logs of the last fifty runs it took 2.7 to 3.2 times as long as the plain planner cases beside it on every runner. Where those took about 7 seconds it took about 20. Where they took 11 to 12 seconds it took 30 to 32, which is its limit.
- Hosted runners are not all the same speed. Everything in the shard, the cases that draw no 3D included, takes about 1.6 times as long on the slower ones as on the quickest (the two move together, correlation 0.96 over 25 runs). About a third of the shard's recent jobs landed on a slower runner, and every retried case in them was on one.
- CI has no graphics card, so the planner is drawn in software. Measured on hosted runners with a probe on a branch that is not for merging: each frame holds the page for about half a second on the quickest runners and for 0.7 to 1.0 seconds on the slower ones, and nearly all of that time is spent in the browser's software renderer, not in the app's own code.
- Playwright sends mouse moves one at a time and waits for the page after each. With a piece in hand every move draws the room again, so the twelve interpolated moves of this case cost 6 to 9 seconds on the quickest runners and 11 to 19 on the slower ones. Taking the piece in hand costs 3 to 5 seconds more, and arriving in the planner about ten frames before that.
- A first retry is traced and a traced try is about six seconds slower, so a case that fails for time usually fails its first retry too.
- It is not the eight shards: the case took 30.1 seconds on a slower runner on 12 December under the old four. The planner did get dearer to open later that day, by about a sixth on every runner once the runner's speed is taken out, and that took a case that had been just inside its limit over it.

## What the pull request changes

- The case moves onto the canvas in two moves, not twelve. Nothing in it reads the path: it checks that the token lifts, names the piece, says where to drop it, and is gone once dropped. The second move lands over the canvas, so the piece is still carried across the floor before the drop. No limit is raised, no retry is added and nothing is skipped.

## Checked

- On hosted runners of each speed we are given, the case as it stood and as it is now, by the list reporter's own times:

  | | Quickest runners | Slowest runners |
  |---|---|---|
  | Twelve moves, a first try | 19.7 to 21.6 s | 31.2 to 34.3 s, two of six over the limit |
  | Two moves, a first try | 13.6 to 15.0 s | 22.1 to 24.7 s, none of eight over |
  | Two moves, traced as a first retry is | 19.5 to 20.8 s | 28.6 to 31.3 s, one of eight over |

- So a first try now has five to eight seconds in hand on the slowest runners, where it had none. A retry is still not safe there, which is why the cases under Open and the cost of a frame matter more than this one change.
- With twelve moves and tracing on, the case passed nine times of nine on the quickest runners and failed nine of nine on the slower ones.

## Open

- `e2e/enquiries-desk-truth.spec.ts`, "names and pictures no room a guest did not choose", failed four tries of six on the slowest runners in the same probe, and passed with almost nothing in hand on most of the others. Its first check waits the default five seconds, and in that time the page must fetch about 460 files from the development server. It needs a wait for what it checks, or a page that loads in fewer requests.
- `e2e/editor.spec.ts`, "right-clicking the planner creates a camera POV reference", needed a retry once on a slower runner and passed 42 times of 42 in the probe. It right-clicks once, a quarter of a second after the tool pill shows. It should wait for what the click needs.
- Cases that pass today within a fifth of their limit on the slower runners, from the logs of the last 36 runs: in `e2e/editor-mobile-shell.spec.ts`, "a signed-out visitor places and saves a table through touch" (27 of 30 seconds), "desktop keeps keyboard shortcut hints" (26) and "tablet portrait keeps a roomy planner layout" (23); in `e2e/editor.spec.ts`, "laser diagram tool draws persisted floor markup" (22); in `e2e/button-action-audit.spec.ts`, "planner cockpit controls update visible state" (41 of 45).
- The lasting cure is a cheaper frame and a quicker first load in CI, since every one of these cases is bound by them. Both are being measured under T-868.

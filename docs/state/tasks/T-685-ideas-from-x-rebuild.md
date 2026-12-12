# T-685: what X's rebuild of x.com suggests for us

- Status: in-progress
- Impact: 4. Effort: 3 days. Dependencies: none.
- Source: the owner's question of 5 November 2026: whether anything X had said about rebuilding x.com could improve our own performance in any area. He chose all four builds and the always-on database.
- Its row is in `docs/state/tasks.md` (T-685). Its notes are in `docs/sessions/2026-11-05.md`, `docs/sessions/2026-11-20.md` and `docs/sessions/2026-12-10.md`. The row stops at 10 December 2026; this file is the current record.

## What shipped

- #341, #342, #343 and #344, merged 8 November 2026: link cards for shared links, the front door's bytes, the planner's code started with the app's own, and the CI size checks.
- #342, measured on 8 November 2026 on an emulated slow phone: the front door's main photograph showed 1.0 s sooner (paired median; 95 % CI 0.6-2.0 s; sooner in 14 of 15 pairs).
- #343, measured on 10 December 2026 (#575):
  - "What are you planning?" appeared 0.53 s sooner and the room was ready 0.59 s sooner;
  - the Sentry SDK arrived 6.2 s later on that link, queued behind the planner's files.
- This pull request: the planner's files at low priority in Chromium. Chromium ignores `fetchpriority` on `<link rel=modulepreload>`, which is why #343's files went out at High.
  - In Blink the files become script preloads at Low priority, which the module loader uses.
  - Firefox and Safari keep modulepreload.
  - Its effect on timing is not measured: #575's lab delivers in request order whatever the priority.

## Checked

- Each engine was checked on a local build, counting every file's requests at the server with caching off:
  - Chromium 147 fetched each of the 75 planner files once, at Low.
  - Firefox 159, given script preloads, fetched every file twice. That is why the change is Blink-only. With modulepreload it fetched each once, at urgency 4, behind the entry.
  - WebKit 26.4 fetched each once with either link.
- On 8 November 2026, production (then serving #343, with modulepreload) was loaded six times each on the planner address and on the front door, over a link modelled on a slow phone at the TCP level. On the planner address the edge sent the app's entry script first: it finished at a median of 1.19 s, against 1.28 s for the same file on the front door. An earlier figure of 3.8 s for that file came from DevTools throttling, which shares bandwidth between requests whatever their priority.

## Open

- Three more planner first-load changes, each on its own pull request, timed on the slow-phone lab before they merge:
  - the planner's public venue and room lists start as its route matches;
  - the Grand Hall's photographs start as its route matches;
  - phones fetch the planner's files once the front door has finished.
- A lab path that honours request priority, before this change's timing can be judged.

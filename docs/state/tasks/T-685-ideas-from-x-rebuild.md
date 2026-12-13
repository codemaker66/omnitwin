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
- #584: the planner's files at low priority in Chromium. Chromium ignores `fetchpriority` on `<link rel=modulepreload>`, which is why #343's files went out at High.
  - In Blink the files become script preloads at Low priority, which the module loader uses.
  - Firefox and Safari keep modulepreload.
  - Its effect on timing is not measured: #575's lab delivers in request order whatever the priority.

## Checked

- Each engine was checked on a local build, counting every file's requests at the server with caching off:
  - Chromium 147 fetched each of the 75 planner files once, at Low.
  - Firefox 159, given script preloads, fetched every file twice. That is why the change is Blink-only. With modulepreload it fetched each once, at urgency 4, behind the entry.
  - WebKit 26.4 fetched each once with either link.
- On 8 November 2026, production (then serving #343, with modulepreload) was loaded six times each on the planner address and on the front door, over a link modelled on a slow phone at the TCP level. On the planner address the edge sent the app's entry script first: it finished at a median of 1.19 s, against 1.28 s for the same file on the front door. An earlier figure of 3.8 s for that file came from DevTools throttling, which shares bandwidth between requests whatever their priority.

## Phones fetch the planner in the background

The owner chose this on 6 November 2026: every phone, unless Data Saver is on. The front door fetches the planner's files once it has finished, which means all of these:
- its main photograph has settled and its load event has fired;
- no file has finished for 1.5 s;
- no picture it asked for is still arriving, and no font is loading.

It fetches at the latest 15 s after the later of the load event and the photograph settling. A hidden tab waits and fetches once shown. A finger landing on a Plan link no longer counts as intent, because a scroll lands the same way. That holds on touch tablets too, which get no background fetch: they rely on hover, focus or a mouse or pen press.

Checked on 12 December 2026, counting requests at the server:
- **"Still arriving" in each engine.** Neither engine reports it directly.
  - Chromium 147 leaves `currentSrc` empty until a picture's first byte.
  - WebKit 26.4 sets it on lazy pictures it never asked for.
  - So a picture counts when it is not complete and any of these holds: part of it has come; it is eager; it is lazy and on the screen, or below it by no more than the smaller of 300 px and half the screen's height.
  - WebKit asked for lazy pictures as far below as the screen is tall: at 343, 659 and 1,200 px tall, up to 300, 600 and 1,200 px. Chromium asked to at least 1,600 px at all three.
  - Firefox was not measured. If its distance were shorter, the fetch would only come later, at the 15 s cap.
- **Safari's fallback** (WebKit 26.4 as an iPhone, persistent profile). The front door fetched each planner file once. The planner page then asked the server for none of the 89 again.
  - With no disk cache, as in Private Browsing, all 89 came twice.

Not timed, so no gain is claimed. On 13 December 2026 the slow-phone lab was rebuilt to deliver files by request priority, as production's edge does. Its loads then matched production's medians end to end:
- the room ready at a median of 23.4 s, against 23.6 s;
- the planner's first question at 24.6 s, against 24.8 s.

Its acceptance still failed on three counts:
- its first files arrived about 0.5 s early;
- the survey download's spread between paired runs was 53 ms, over its 20 ms limit;
- one check can no longer run.

The owner chose to ship on review. On a phone, every visit to the front door now downloads about 1.3 MB more, whether or not the planner is then opened.

## Open

- Two more planner first-load changes, each on its own pull request for the lead's review:
  - the planner's public venue and room lists start as its route matches;
  - the Grand Hall's photographs start as its route matches.
- The slow-phone lab's acceptance. Until three things are settled, the timing of #584 and of these changes stays unjudged:
  - its start-up: it lacks production's real connection setup (about 0.3 s more before the page's first request) and first-byte delay (about 0.2 s more), so its first files arrive about 0.5 s early;
  - the survey download's spread between paired runs (53 ms, limit 20 ms);
  - a check on the old arrival photograph, which no longer exists.

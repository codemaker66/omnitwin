# T-871: the planner's arrival curtain never hides a screen that asks something

- Status: done. #595 merged on 13 December 2026 (master 2b48742c6) and is live on production, where the release lead's read-only check passed the same evening (below).
- Impact: 4. Effort: 1 day. Dependencies: #571 (the arrival curtain); built on #592.
- Source: the founder's request of 12 December 2026 to find out whether visitors on slow connections can be left behind the planner's arrival curtain, fix it if they can, and bring measured options for how long slow phones wait for the room.

## What changes

The arrival curtain covers a planner path until the room's first frames are drawn. Only EditorPage and PlannerScene lift it, and its safety cap starts only when the 3D scene mounts. Three screens on a planner path could stay under it for good:

- An event link's screens (`/plan?eventId=...`) entered client-side with the planner's code already loaded, Back and Forward included. React runs a child's layout effects before its parent's, so EditorPage's lift runs first, as a no-op, and PlannerArrivalShell's `beginArrival` then covers the screen. A signed-out visitor meets it by opening an event link, tapping Sign in and pressing Back: an endless "Opening the planner", with the curtain's own "Back to venue" link the only way on.
- "Layout could not be loaded" when the visitor comes back with Forward to a layout whose reload failed: the error is there in the first render, and the page does not load that layout again.
- The account access card (WorkspaceAccessGate) when access is pending or could not be checked: EditorPage never mounts, so nothing lifts the curtain.

`ArrivalCurtainLift`, mounted inside each of those screens, lifts a covering curtain before paint, including a curtain begun after the screen's own effects ran. It is also mounted in the planner's blocker screen, which EditorPage's own lift reaches today, so that every screen that asks something carries it. The access card keeps the curtain while access is still being checked, so a first check that is granted hands the same arrival on to the planner without a flash. On a client-side entry the event link's chooser now shows its own checking panel, as it already did on a full page load.

After a lift, the room covers again: the lift marks the arrival store (`liftForScreen`), and when the planner's room then mounts, `registerSceneMount` begins a new arrival before its first frame, so a planner that opens straight onto a layout already in the store (after the access card or the chooser) never draws its room unready in view. Arrivals ended any other way (the 2D view, a canvas failure, the timeline preview, the splat welcome) stay ended.

## Checked

- Three new test suites. On the previous code the six trap cases fail (pending and failed access, and a return to a pending card; the event chooser on a client-side entry and after Back; "Layout could not be loaded" after Forward) and the three controls pass (an anonymous /plan still covers; a check in progress keeps the curtain; a one-layout link hands on to the planner's own arrival). With the change they all pass. For the re-cover, 12 new tests fail on the first head's code and pass with the change, among them two on the real PlannerScene. The real PlannerScene's own first frames lift the re-begun arrival well before the 16 s cap; with the canvas stand-in keeping the first frame callback it received, that test fails. Curtain suites and PlannerScene's: 81 tests; related suites with the store: 70 files, 1,201 tests.
- In a real browser (phone viewport, signed out, writes refused): on production before the change, event link, Sign in, Back left the curtain covering the prompt 20 s later in 2 of 2 runs, and master's production-like build served at production's address did the same (2 of 2). This branch's production-like build, served the same way, kept the prompt on top from the first sample after Back to the last, 20 s later (2 of 2). That build was made at the change's first head, before the re-cover, which changes nothing on this path because no room mounts there. The re-cover itself is reached only by a signed-in visitor, so no browser run covers it: the tests above prove it, the real PlannerScene's included.
- Live on production, about 20:51 UTC on 13 December 2026: the release lead's read-only check of master 81b4d5c72, which carries this change, on a Pixel 7 profile in Chromium 147, signed out, with every write refused.
  - The event link showed "Sign in to open this event's layouts" at 1.2 s, and Sign in opened the sign-in page.
  - Back returned to the event prompt at 6.4 s. In 40 samples over the next 20 s the curtain never covered it: the prompt was on top from the first sample, 20 ms after Back.
  - No write was attempted, and the console logged no error.
- Typecheck and lint.
- An independent adversarial review found no blocker or major; its minor points are in this change (the config-error and one-layout tests, the return to a pending card, an accurate message) or below. The release review's major (the room drawn unready after a lifted screen) is fixed by the re-cover, with its tests, and the review passed the code before this record was added.
- On this path the fix requests nothing master does not: with caching off, both builds ask for the same plate and film after Back, and production caches them for an hour.

## Open

- Follow-up of its own: on the opt-in v2 and HUD chromes, a grant after a lifted access card shows their Suspense fallback (the plain dark underlay, silent: aria-hidden, no Activity status) for as long as their lazy code takes to download, before the room's mount covers again. A cover from that fallback, with a test, closes it.
- When #569 or #586 lands after this change, see the PR's Overlaps: the lift moves to #569's failure screen with a test of the way back onto the still-open layout, and #586's `?view=2d` entry after a lift covers the room's first draw, to be confirmed and pinned.
- "Use another account" may show the curtain briefly on the way to sign-in (not seen in a browser).
- A request or download that hangs before the scene mounts still leaves the curtain up with no bound, as before this change: the venue list, the access check, the planner's code, the draft's save, a layout read, an earlier draft's lookup (the scene's safety cap starts only at its mount). A bound, ending such a wait on a notice and then a screen that asks something, is its own change on top of this one: T-874.
- The slow-phone wait went to the founder with measured options on 13 December 2026. "What are you planning?" keeps waiting for the room, and that wait is to be cut on slow phones: T-875.

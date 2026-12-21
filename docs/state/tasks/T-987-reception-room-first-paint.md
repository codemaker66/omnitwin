# T-987: the Reception Room's resolve case paints within its limit on a loaded runner

- Status: in review, in the pull request that adds this file. The figures of its hosted runs are in that pull request's description.
- Impact: 2. Effort: 1 day. Dependencies: T-905 (the shards' warm-up of the capture browser's graphics, merged); T-965 (a case of its own on the built site) does not touch this one.
- Source: a hosted run of the planner's browser cases (run 50804971579: `editor-mobile-shell`, `editor`, `editor-interactions`, `plan-room-runtime-default` and `plan-room-resolve`, in that order), attempt 1 of `packages/web/e2e/plan-room-resolve.spec.ts:223`. The page's own clock read the stage's first paint at 15,386 ms against the case's 15,000 ms; the case passed on its retry, whose first paint read 8,712 ms. The browser release gate refuses a retried case.
- Terms: the 15 s stays. The case may time less, or time it steadier, never against a looser number. Say what a visitor's first visit to the room waits for.

## Cause

Two parts, one of which was already mended.

- The attempt that failed was the first case of that run to use the capture browser (`captureLaunchOptions`), on a tree that did not yet have T-905's warm-up of that browser's graphics (its warm-up line has no sentence about them). The attempt's trace shows the page requesting modules from the development server in waves until 7.0 s, then no request at all for 8.1 s, then its reads of the API at 15.17 s and the first paint at 15.39 s. The retry ran in a new worker on the same machine and its module requests were answered at the same times (the slowest ten, between 3.7 and 4.1 s, in both); it painted 6.7 s sooner. T-905 measured what that gap is: the first draw of a browser with those options waits for its GPU process to read its graphics libraries, 2 to 6 s on a first use and once 21.9 s. T-905 is in master. In the four runs of shard 8 since (50794914051, 50778819123, 50744021830, 50741417496) this case's first paint read 9,501, 8,782, 9,364 and 9,349 ms, with the shard's warm-up of the graphics taking 1.3 to 6.8 s.
- What is still there is the case's own 9 s. The case switched the browser's 50 Mbps network emulation on before the navigation. The emulation is the whole page's, so it also held the planner's own requests, some nine hundred modules from the development server, to its 20 ms latency: in the failed attempt's trace each of 894 such requests took 22.6 ms or more (median 39.4 ms) and none took under 20 ms. The emulation is there to keep the capture's chunks pending while the room resolves, and the planner's modules are no part of that. In the same shard, in two of those runs, the reduced-motion case opens the same route with no emulation and read its first paint at 3,896 and 2,624 ms, against this case's 9,501 and 8,782 ms. That leaves this case 5.5 to 6 s under its 15 s on a machine that has warmed the graphics, and nothing to spare when it has not.

## What a visitor waits for

The 9 s is the development server's: some nine hundred separate module requests, each a round trip. The site a visitor loads is a built one, a few bundled files. T-944 and T-965 measured the built planner's first canvas at 0.42 to 0.95 s on the page's clock (204 loads), but on the editor's route and not this one, and T-965 times only that case, so it will not show this route's figure. Nothing measured says that the Reception Room takes 8 to 15 s on a built site, and its own first paint there has not been measured either. That is a separate measurement, not part of this change.

## What has changed

- The staged fixture can hold the page to a link's limits from the moment the capture's first chunk is asked for, and not before: that request waits for the limit to begin and goes out under it.
- The case uses it. Its page's own requests go over the development server as they are and the capture's chunks over the 50 Mbps limit as before; its 15 s window is unchanged. It prints how fast the page's own requests were answered and requires the quickest to be under the emulation's 20 ms latency, which the emulation never allows, so the limit going back to the navigation fails it. Once the stage reads developing it waits for the limit to have begun, so a limit that never began fails it at once.
- The file's other cases, which hold the page to the limit from the navigation, are as they were. No case's title changes, so the browser inventory is as it was. The spec imports types from `three`, so a change to it is in the GPU run's scope.

## Also here: four cases that pressed the room by hand under the arrival's curtain

- `editor.spec.ts`, "right-clicking the planner creates a camera POV reference", needed a second try on 13 December (run 49163995359) and on 21 December (run 50808747822). It waited for the tool pill to be visible, a quarter of a second, and the canvas's box, then pressed with `page.mouse`. The pill is mounted under the arrival's curtain and counts as visible there. In the second run's passing try the page still read `data-threshold="covering"`, with the planner inert, as the pill's check passed; that try pressed 3.9 s later, the curtain gone by then. A press that meets the curtain is lost, and the case waits for a form that never opens. The first tries kept no trace, so that they met the curtain is inferred.
- Its neighbour, "right-drag orbit does not open the camera POV composer", had the same opening. It holds that nothing opens, so under the curtain it passed and showed nothing.
- Two more pressed by hand after waits that cannot see the curtain: `planner-touch-arbiter.spec.ts` (touches sent to the browser's own input, after a wait for the shell and the canvas, which mount under it) and `grand-assembly.spec.ts`, the reduced-motion case (a double-click sent to Present after a fixed three seconds).
- Each now waits for the curtain to go, with `waitForCurtainGone` (`e2e/support/plan-bootstrap.ts`), written for this by T-866. The other cases that press the planner by hand already wait, or first click or tap something by its locator, which waits until the curtain lets the pointer through. No case's title or limit changes.

## How it is checked

- Hosted runs of the case in the order that failed it, before and after, and ten or more repeats after, each printing the page's clock beside the runner's. Planted faults, each of which must fail the case: the limit back at the navigation, the limit never beginning, and the page's first module held past the window. For the four cases: each on its own, repeated; then with the curtain held eight seconds longer, where each case as it was fails and each as it is passes, but for the drag, which as it was passes even with a drag taken for a click and as it is fails there. The pull request's description has the figures.

## Open

- The Reception Room's first paint on a built site (see above).

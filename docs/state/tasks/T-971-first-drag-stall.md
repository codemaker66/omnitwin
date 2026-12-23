# T-971: the drag cases measure the tour, not the gate machine's graphics driver

- Status: in review, in the pull request that adds this file.
- Impact: 3. Effort: 1 day. Dependencies: T-972 (done).
- Source: "looking around the pano holds its frame pacing" failed the required GPU check on the default branch and on pull requests that change nothing it measures. On 21 December 2026 it failed at least once in 11 of the day's 24 checks, and seven of those ended red. The failure is one frame of 100 to 320 ms at the start of the drag, followed by a second long frame. The case allows one.
- Terms: find what the stall is; if it is the product's, fix the product; if it is the gate machine's, change the case's set-up and no limit; keep the tour's own first drag covered.

## Cause

- The stall is a wait in the graphics driver of the machine that runs the check, Mesa's Direct3D 12 driver under WSL. Traces put the whole of it in the browser's GPU process: 248 ms inside one flush, between its prepare step and its draw step, with nothing computed there. No shader was compiled, no other traced thread was busy for 20 ms and the page ran no script. The second long frame is another wait, a 41 ms switch of graphics context.
- It is not a first draw by the tour, not the blurred panels (264 ms without them) and not the neighbours' panoramas (seen with them blocked).
- It is not a change in the product. The product of 13 November (7c3461e7f), run cold on the same machine on the same day, stalled in 8 of 13 runs and failed 2. That morning's (c025c6ef1) stalled in 3 of 6 and failed 2. Whether today's makes a failure likelier than November's is **undecided**: the runs are too few.
- The same browser build on Windows, on the same card, did not stall: the longest frame was 12 ms over seven cold launches of the live tour, four in the pano and three in the dollhouse. That is one fast PC. It says nothing of a weak laptop or a phone.
- How often it happens followed the machine: a frame of 100 ms or more in 11% of 371 worker runs before a WSL kernel update of 14 November, and in 62% of 302 after it. That is a correlation. No run on the older kernel was made to test it.
- T-879 had met the same stall in December. It found that the second long frame follows idle time before the first input: 4 of 7 after ten seconds with nothing drawn, none of 8 without.

## What has changed

- In both drag cases, another page of the same browser draws from before the tour is opened until the press. It draws one more frame when it is told to stop, then stops. It shares nothing with the tour but the browser.
- Drawing the tour itself first would also keep the driver at work, but it could pay for a fault in the tour's own first drag and hide it. The other page cannot.
- Both cases now also hold that the measured drag builds no shader program and uploads no texture, and in the pano no geometry either. A fault of that kind in the tour's first drag is caught on any machine. In the dollhouse two more pieces of the model come into view as it turns, so its geometries go from 6 to 8, in under a millisecond.
- Every limit, size, fixture, launch flag, case name and attachment is as it was. The case file is a pinned benchmark, so its hash is set anew in the two places that hold it, and the pinned copy with it.

## Checked

- **With and without, in the gate's order.** The whole Twin performance file, its five cases in one browser, a fresh browser and server each run, on the machine and in the sandbox of the GPU check, on 21 December 2026. The longest frame of each measured drag, in ms:

  | | Pano | Dollhouse | All five cases passed |
  |---|---|---|---|
  | As it was, 3 runs | 180 (failed), 374, 207 | 117, 207, 196 | 2 of 3 |
  | With the other page, 6 runs | 29, 18, 24, 24, 32, 42 | 25, 100, 83, 67, 47, 67 | 6 of 6 |

- Thirteen runs were planned and nine made. The machine became too busy to measure fairly, so the series was stopped for that and not for what it showed. The rule written before it asked for eight clean runs. Six clean ones would come up by chance less than once in 100,000 at the rate of the gates since 13 December, where about nine runs in ten stalled.
- The other page's last frame came 3 to 6 ms before the press in the pano and 4 to 10 ms before it in the dollhouse. The tour itself had drawn nothing for 120 to 854 ms before the pano's press, and still did not stall.
- In all nine runs the pano held 4 programs, 5 geometries and 2 textures before and after its drag, and the dollhouse 2 programs and 1 texture. The first-drag check for programs and textures was in the six runs and passed in both cases of each. The pano's count of geometries was added to it after them, from these figures.

## Open

- The dollhouse's stall is shorter, not gone. It comes about 0.4 seconds into the drag, while the view is already drawing, so a pause is not what brings it on. One long frame passes the case; it has failed about 2% of worker runs.
- What the driver waits for is not known, and neither is what in the machine made it commoner in November.
- Whether the tour's first drag hitches on a weak computer or a phone has not been measured.

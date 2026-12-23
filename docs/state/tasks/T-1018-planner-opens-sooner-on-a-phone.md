# T-1018: the planner opens sooner on a phone

- Status: in review. Not merged, not live.
- Impact: 5. Effort: 1 day. Dependencies: none. T-874, T-875, T-877 and T-878 stay with their own lane.
- Source: Blake wants the site fast. On 22 December 2026 the live planner's first question came 18.7, 20.6 and 22.9 seconds after opening on a phone profile (390 x 844 at 3x, 9 Mbps, 60 ms, processor slowed four times, an RTX 4090), and after 5.4 to 5.7 seconds on a desktop.
- Terms: his decision of 13 December: the question waits for the finished room, and the wait is cut. The arrival looks as it did. The curtain's time limit of 16 seconds, also his, can come first on a slow phone (below).

## What fills the wait

- On the phone profile the canvas is there after 4 to 6 seconds. On the busy PC the runs below were made on, the curtain then lifted at its 16-second limit in every run, not because the room was finished; in two of the three live openings above, on a quieter one, the question came too soon after the canvas for that, so there the room was finished first. On the busy PC, with the limit out of the way the room took longer still.
- The wait is the main thread's, nearly all of it: idle for 0.1 of 25 seconds after the canvas in a profiled opening. It is not the network, not texture upload and not the graphics card. In that opening it spent 8.0 s building shaders ahead, 6.1 s building them once more within a frame, and under 3 s in all of the editor's own code, the hall's geometry included.
- **Every shader of the room was built twice.** three keeps a built shader under the render context it was built for, and a context's key holds how many renders deep it draws. `compileAsync` always asks for the outermost. The planner draws its scene pass inside another render: one deep on a phone, two deep where edge smoothing draws first. So the frames did not find what was built ahead, and three wrote every shader's code again in one block on the first frame that drew the room. (The graphics card's own compiled work was reused.)
- **The hall's geometry waited for animation frames.** Each 6 ms slice of it took the next frame, and on the slowed phone frames came some 30 ms apart, a quarter of them 60 ms or more, so the build could go no faster than 6 ms of work in each of them, whatever else the thread was doing.

## What has changed

- `compileEach` takes the depth a render is drawn at and asks three for that context; the pipeline names its own (`scenePassDepth`: 1 on a phone, 2 on tablets and computers). The shaders compiled ahead are now the ones the frames draw.
- Because they are, those shaders also have to measure motion as the frames do. On computers the camera is shifted by a part of a pixel each frame, and three hands the unshifted projection to one shared node, for the length of a frame. The scene pass has a velocity node of its own that always holds it. A first version lent the shared node that projection while compiling; a review showed that a compile given up at its 8-second limit took it back in the middle of the next one, and would have left part of the room soft.
- The slices of the hall's geometry and wall relief follow one another, each handing the thread back for one task, so the browser still draws between two of them.
- Built, measured and left out: holding back what only warms shaders until the hall stands. In the one round it was measured in, it gained nothing on the phone screen and 0.1 s on the desktop, against 50 changed lines.

## Before and after

Production builds of the same master with and without the change, opened in pairs whose order alternated, in Chrome on a desktop PC (Ryzen 7 3800X, RTX 4090). The PC was busy with other work nearly the whole time (mostly 15 to 16 of its 16 threads, 11 in the quietest opening), so the seconds are longer than a quiet PC's: compare the pairs. Medians:

| Opening | Pairs | Canvas to first question | Less in each pair | Longest freeze in between |
|---|---|---|---|---|
| Phone screen (390 x 844 at 3x), 9 Mbps, 60 ms, processor slowed four times | 7 | 25.3 → 17.9 s | 2.7 to 8.4 s | 4.8 → 1.2 s |
| The same screen, line and processor not slowed | 4 | 5.5 → 4.6 s | 0.7 to 1.2 s | 0.63 → 0.20 s |
| Desktop (1440 x 900), not slowed | 6 | 6.0 → 5.2 s | 0.1 to 1.4 s | 0.71 → 0.23 s |

- The second row was measured on a build from just before the last review; what the phone runs is the same in it.
- Counted from the opening itself, the first question on the slowed phone came at 30.6 s before and 23.3 s after (medians; 2.4 to 8.7 s sooner in each pair).
- In these seven pairs on the slowed phone the question did not wait for the finished room, with or without the change. The curtain's 16-second time limit lifted it first (at 24.9 s before and 22.3 s after), the question came once it had gone, and the walls' relief was finished 0.7 to 1.5 s after that in 11 of the 14 openings, and later in the other three. What the change takes away is the block that froze the page for 4 to 6 s just after the lift: from lift to question it was 4.3 to 6.6 s, and is 1.0 to 1.1 s. In the other two openings the curtain lifted because the room was finished.
- An eighth pair on the slowed phone is left out, because tests of this same work ran beside it: counted from the canvas it came 2.0 s later with the change, counted from the opening 1.8 s sooner.
- Not slowed, the time from opening to the canvas varied by seconds from run to run on the busy PC, more than the change saves, so those two rows count from the canvas only.
- The two changes apart, not slowed: the first alone saved 0.6 s on the phone screen and 0.7 s on the desktop (medians of four pairs); the second saved a further 0.3 s or so on the phone screen and nothing measurable on the desktop. The builds measured here and in the second row stood on the master commit before that of the build they are compared with; the one between them changed only a dependency's version.

While it is up, the curtain moves at least as evenly as it did (the page's own frames in the same openings, medians):

| Opening | While the curtain is up: frames a second | Time spent in gaps over 0.1 s | Longest gap | Longest gap while it dissolves |
|---|---|---|---|---|
| Phone screen, slowed | 8.7 → 9.8 | 78 → 74% | 1.3 → 1.2 s | 4.9 → 0.26 s |
| Phone screen, not slowed | 81 → 100 | 32 → 19% | 0.64 → 0.28 s | 0.03 → 0.06 s |
| Desktop | 71 → 85 | 36 → 25% | 0.72 → 0.32 s | 0.10 → 0.10 s |

The finished room looks as it did. Pictures of it, the question hidden, are identical to the last pixel on the phone and tablet screens (one pair of openings each). On the desktop the room's edges settle a little differently on every opening: over six openings of each, two of master differ by more than 8 levels of 255 in 0.2 to 1.0% of the pixels (0.47% on average), and one of master from one with the change in 0.1 to 1.1% (0.48%). Enlarged side by side, no difference can be seen. The curtain, its words and its time limit are not touched.

## Where a computer's seconds go

One traced opening of the live page on a desktop with an RTX 4090, without any slowdown, from the canvas (1.2 s) to the question (7.8 s):

- the hall's geometry 1.3 to 2.7 s, its wall relief 3.0 to 3.8 s;
- shaders, most of it the graphics driver's own compiling, 1.6 to 2.3 s and 2.9 to 6.1 s, then one block of 0.67 s that built them again on the first frame;
- the curtain lifted at 6.95 s, as soon as the room was finished. No minimum time is set anywhere.
- Deliberate: two finished frames before the lift, and the 0.82 s in which the curtain dissolves before the question comes. Everything else is work.

## Checked

- `native-precompile-depth.test.ts` is new: three's own renderer over a backend that draws nothing, which counts the shaders it builds, for every device profile and every step the governor gives up. With the depth ignored 20 of its 23 cases fail; with motion measured on the camera's own matrix, four. `hall-arrival.test.ts` has a case that fails if the geometry asks for an animation frame.
- `scripts/check.sh`, before the last rebase and with only two comments and this record changed since: lint, types and the private-paths check passed. It noted that the installed packages are not quite the lockfile's; CI installs those. It stopped the wider tests related to the change at its time limit and left them to CI. The four test files closest to the change were run by themselves: 61 cases passed.
- Independent reads of each version. They found the compile that gave the shared projection back too early, a test half that checked nothing, and statements here that the runs did not bear out. All are put right.

## Not checked

- No real phone was available, so none was measured.
- The tests related to the change beyond those four files, the production build and the browser gates: CI's.

## Still open

- On a phone as slow as the slowed one, the question can still come before the room is finished, because the time limit lifts the curtain. The next two points could change that.
- The largest part of a phone's wait is now one build of each shader for the reflection picture and one for the room. A reflection picture made beforehand would save the first.
- The hall's geometry, its relief and the rest of the editor's own code come after that: built in a worker, they would leave the main thread free.
- Between two groups of shaders `compileEach` still waits for a frame. With that wait taken out, the one slowed phone round measured was no faster (17.4 s from canvas to question, against 16.9 s), so it stays.
- On computers some shaders of overlays and window light are built before the hall's light is in, and once more after it.
- Two-sided see-through pieces still build their pipelines on the first frame that draws them, as before.
- Slow links are T-875's (#627).

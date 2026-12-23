# T-1018: the planner opens sooner on a phone

- Status: in review. Not merged, not live.
- Impact: 5. Effort: 1 day. Dependencies: none. T-874, T-875, T-877 and T-878 stay with their own lane.
- Source: Blake wants the site fast. On 22 December 2026 the live planner's curtain lifted 19 to 23 seconds after opening on a phone profile (390 x 844 at 3x, 9 Mbps, 60 ms, processor slowed four times, an RTX 4090), and about 6 seconds after on a desktop.
- Terms: his decision of 13 December holds: the question waits for the finished room, and the wait is cut. The arrival looks as it did.

## What fills the wait

- On the phone profile the canvas is there after 4 to 6 seconds. The curtain then lifted at its 16-second ceiling in every run, not because the room was finished: with the ceiling out of the way the room took longer still.
- The wait is the main thread's, nearly all of it: idle for 0.1 of 25 seconds after the canvas in a profiled opening. It is not the network, not texture upload and not the graphics card. In that opening it spent 8.0 s building shaders ahead, 6.1 s building them once more within a frame, and 2.6 s in all of the editor's own code, the hall's geometry included.
- **Every shader of the room was built twice.** three keeps a built shader under the render context it was built for, and a context's key holds how many renders deep it draws. `compileAsync` always asks for the outermost. The planner draws its scene pass inside another render: one deep on a phone, two deep where edge smoothing draws first. So the frames could use none of the shaders built ahead, and built them again in one block on the first frame that drew the room.
- **The hall's geometry waited for animation frames.** Each 6 ms slice of it took the next frame, and a slowed phone's frames come 40 ms and more apart, so the build could go no faster than 6 ms of work in each of them, whatever else the thread was doing.

## What has changed

- `compileEach` takes the depth a render is drawn at and asks three for that context; the pipeline names its own (`scenePassDepth`: 1 on a phone, 2 on tablets and computers). The shaders compiled ahead are now the ones the frames draw.
- Because they are, those shaders also have to measure motion as the frames do. On computers the camera is shifted by a part of a pixel each frame, and three hands the unshifted projection to one shared node, for the length of a frame. The scene pass has a velocity node of its own that always holds it. A first version lent the shared node that projection while compiling; a review showed that a compile given up at its 8-second limit took it back in the middle of the next one, and left part of the room soft.
- The slices of the hall's geometry and wall relief follow one another, each handing the thread back for one task, so the browser still draws between two of them.
- Built, measured and left out: holding back what only warms shaders until the hall stands. In the one round it was measured in, it gained nothing on the phone screen and 0.1 s on the desktop, against some 60 changed lines.

## Before and after

Production builds of the same master with and without the change, opened in pairs whose order alternated, in Chrome on a desktop PC (Ryzen 7 3800X, RTX 4090). The PC was busy with other work nearly the whole time (mostly 15 to 16 of its 16 threads, 11 in the quietest opening), so the seconds are longer than a quiet PC's: compare the pairs. Medians:

| Opening | Pairs | Canvas to first question | Less in each pair | Longest freeze in between |
|---|---|---|---|---|
| Phone screen (390 x 844 at 3x), 9 Mbps, 60 ms, processor slowed four times | 7 | 25.3 → 17.9 s | 2.7 to 8.4 s | 4.8 → 1.2 s |
| The same screen, line and processor not slowed | 4 | 5.5 → 4.6 s | 0.7 to 1.2 s | 0.63 → 0.20 s |
| Desktop (1440 x 900), not slowed | 6 | 6.0 → 5.2 s | 0.1 to 1.4 s | 0.71 → 0.23 s |

- The second row was measured on a build from just before the last review; what the phone runs is the same in it.
- Counted from the opening itself, the first question on the slowed phone came at 30.6 s before and 23.3 s after (medians; 2.4 to 8.7 s sooner in each pair).
- On the slowed phone the curtain still lifts at its own time limit, before the room is finished, with and without the change (at 24.9 and 22.3 s). What the change shortens is the time to the finished room, and the question waits for that. In the other two openings the curtain lifted because the room was finished.
- Not slowed, the time from opening to the canvas varied by seconds from run to run on the busy PC, more than the change saves, so those two rows count from the canvas only.
- The two changes apart, not slowed: the first alone saved 0.6 s on the phone screen and 0.7 s on the desktop (medians of four pairs); the second added about 0.3 s on the phone screen and nothing measurable on the desktop.

The finished room looks as it did. Pictures of it, the question hidden, are identical to the last pixel on the phone and tablet screens. On the desktop the room's edges settle a little differently on every opening: over six openings of each, two of master differ by more than 8 levels of 255 in 0.2 to 1.0% of the pixels (0.47% on average), and one of master from one with the change in 0.1 to 1.1% (0.48%). Enlarged side by side, no difference can be seen. The curtain, its words and its time limit are not touched.

## Where a computer's seconds go

One traced opening of the live page on a desktop with an RTX 4090, without any slowdown, from the canvas (1.2 s) to the question (7.8 s):

- the hall's geometry 1.3 to 2.7 s, its wall relief 3.0 to 3.8 s;
- shaders, most of it the graphics driver's own compiling, 1.6 to 2.3 s and 2.9 to 6.1 s, then one block of 0.67 s that built them again on the first frame;
- the curtain lifted at 6.95 s, as soon as the room was finished. No minimum time is set anywhere.
- Deliberate: two finished frames before the lift, and the 0.82 s in which the curtain dissolves before the question comes. Everything else is work.

## Checked

- `native-precompile-depth.test.ts` is new: three's own renderer over a backend that draws nothing, which counts the shaders it builds, for every device profile and every step the governor gives up. With the depth ignored 19 of its 23 cases fail; with motion measured on the camera's own matrix, four. `hall-arrival.test.ts` has a case that fails if the geometry asks for an animation frame.
- `scripts/check.sh` on the finished code: lint, types and the private-paths check passed. It stopped the wider tests related to the change at its time limit and left them to CI. The four test files closest to the change were run by themselves: 61 cases passed.
- Two full reads and one shorter one by independent reviewers. The first found the compile that gave the shared projection back too early; the second, a test half that checked nothing. Both are put right.

## Not checked

- No real phone was available, so none was measured.
- The tests related to the change beyond those four files, the production build and the browser gates: CI's.

## Still open

- The largest part of a phone's wait is now one build of each shader for the reflection picture and one for the room. A reflection picture made beforehand would save the first.
- The hall's geometry, its relief and the rest of the editor's own code come after that: built in a worker, they would leave the main thread free.
- Between two groups of shaders `compileEach` still waits for a frame. With that wait taken out, the one slowed phone round measured was no faster (17.4 s from canvas to question, against 16.9 s), so it stays.
- On computers some shaders of overlays and window light are built before the hall's light is in, and once more after it.
- Two-sided see-through pieces still build their pipelines on the first frame that draws them, as before.
- Slow links are T-875's (#627).

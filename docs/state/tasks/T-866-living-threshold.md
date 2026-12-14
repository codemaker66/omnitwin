# T-866: the planner's arrival curtain (the Living Threshold), fixed forward

- Status: in-progress
- Impact: 4. Effort: 3 days. Dependencies: T-871 (#595), merged on 13 December 2026.
- Source: on 10 December 2026 the founder handed over pull request #571, written by another coding agent, to take through the GPU gate and live. It merged on 12 December 2026, before its review passed. On 13 December he chose to keep it live and fix it forward.
- This file is the record. The 8 and 10 December 2026 sections of `docs/sessions/` point here.

## Decisions

- 11 December 2026, the founder, having seen the plates, the four close-ups of what they leave out, the generated "atelier" plate and the clip:
  - The plates leave out fixtures that stand in the real rooms: exit signs, the Grand Hall end door's push bar, the fire extinguisher and call point, the Reception Room's downlights and smoke detector, loudspeakers, the air-conditioning unit and sockets. He chose to keep the plates as they are. The removals stand for the arrival images only, the 3D rooms keep everything, and no arrival image is called a venue photograph.
  - He accepted the plates' look (a warm grade, the Saloon's windows turned dusk blue) and the Grand Hall's dusk-to-lit clip. The release lead rules on the clip's download size.
  - He chose a plain dark ground over the generated "atelier" plate: no invented interior is shown.
- 13 December 2026, the founder: keep #571 live and fix it forward, with no revert and no history rewrite.

## What ships, and how each image was made

As on master at 08286d7b5 (13 December 2026):

- **Saloon, Reception Room and Robert Adam Room plates** (`plate-*.webp`, 768 to 2560 px). Rectilinear views taken from the venue's 8K Matterport scans, then restored and relit with Nano Banana 3 at 8K on 10 December 2026. Each restoration removed the fixtures listed above. Edge agreement with its scan view (`edge_ncc`): 0.902, 0.966 and 0.963. Unchanged since.
- **Grand Hall start and end plates, and the three clips.** #585 replaced them on 12 December 2026.
  - What came before: a generated clip, made with Gemini Omni Flash 1.2 with its first and last frames locked to the Grand Hall's restored plates (10 December).
  - What #585's description says: it "remasters" that clip into a 6.5 s, 30 fps "dimmer curve", and pixel-locks the start and end plates to the clip's first and last frames (MAE 1.06/255).
  - The files: 4K 5,038,460 B (6.2 Mbps), 1080p 2,463,491 B (3.03 Mbps), 720p 1,219,584 B (1.5 Mbps), all H.264, 6.50 s at 30 fps (read with exiftool, 13 December).
  - The remaster's input is the generated clip above. Its tool and settings are not recorded.
  - So the Grand Hall plates and clip that ship are not the files the founder saw on 11 December. Whether he keeps them is his call.
- **The ground.** #592 replaced the plain dark ground (#120e0b) with #0c0907 and an antique-gold dome-and-arch line drawing (`ArrivalFiligree`), with more motion: 14 keyframes in `RouteArrival.css`. The founder had chosen a plain dark ground on 11 December. Whether he keeps the drawing is his call.
- **The generated "atelier" plate** was deleted by #585.

## Merge history and the gate

- 10 December 2026: the GPU gate passed at head 2a151ccb, CI run 48527403278, attempt 8 (five of five cases), run by hand.
- 11 December 2026: the release lead reviewed the lane's held fixes (de54894f) and did not pass them: 13 items, to land in one push.
- 12 December 2026, 16:29 UTC: #571 merged as a merge commit, 0bbf4c5dc. That was from head 9beeafd1: 2a151ccb, two merges of master, and one fix that keeps Present unavailable while the curtain covers. The merge came before the review passed and without the lane's fixes. #585 and #592 then changed the arrival further.
- 13 December 2026: #600 corrected the 10 December log.
- The fix forward: this file's pull request.

## What the curtain waits for

The curtain lifts once all of these hold:
- the room is known, or its read has failed;
- for the Grand Hall, every surveyed surface has arrived or failed;
- where the device draws the hall's live light, a reflection capture has been taken after the last of those surfaces (or a 1.8 s grace has run out);
- for a surveyed room, its model has finished loading (not its photographs);
- no shader precompile is pending;
- two GPU-acknowledged frames have been drawn whose work began after the last change to any of the above.

Rooms other than the Grand Hall wait for no surfaces or reflection. They still wait for the GPU probe, for any pending precompile and, for a surveyed room, its model. The 16 s ceiling counts visible time only. The arrival's announcer records what lifted the curtain, the gate or the ceiling (`data-lift-cause`).

While the curtain covers, the planner behind it is out of reach (`inert`). Its keys are held as a dialog holds them until the curtain has gone, through the 820 ms dissolve too (`PlannerBehindCurtain`). Browser tests that use the planner wait for the curtain to go (`waitForCurtainGone`), as a person waits to see the planner. If focus is on one of the curtain's own links as it lifts, it moves to the planner's main region (`#main-content`) without scrolling, and the dissolving curtain takes no focus back. Focus anywhere else is never moved. A new arrival can begin within the dissolve (a room picked on the slate, Back to another layout): the same curtain then covers again, its work line read and its links in reach.

What is read out: while the curtain covers, its work line is the page's one status, with the activity indicator inside it; the heading is not read. The line's stage only moves forward, from the 3D view being prepared to its surfaces and light. As the curtain lifts, a polite announcer says once that the room is open. It says "open", not "ready", because the 16 s ceiling lifts the curtain too. "Open" is said as the dissolve starts, and the keys are held until it ends. The announcer is one node for the curtain's whole life, so the word is still read after the curtain has gone.

## What index.html starts before the app

On a planner address, the boot script preloads the plate the curtain shows first. It follows the app's own rules: the room the address or this browser's memory names, Trades Hall's rooms only, and the lit end plate under reduced motion.

Since 14 December 2026 it starts none of the Grand Hall's survey files. The planner's route start (#599) owns them: the half set on a phone, the full set on a computer only once its WebGPU adapter answers, and nothing early with Data Saver on. The reasons:
- The release lead's live check of #598 and #599 (13-14 December) found that the boot copy fetched all four files at document time on `/plan` and `/plan?space=grand-hall`. It did so with Data Saver on, and on computers without WebGPU, and sized them by window width. So on Chrome for Android, #599 saved nothing.
- In slow-link lab runs, its lowest-priority download held the hall's own request for the same file until it finished.
- On slow links the founder chose (13 December) that the room's survey files come once the planner is up.

## Done in part 1

- **AL1's browser case** (`e2e/planner-arrival-curtain.spec.ts`). It fails on master and passes on this branch, on the dev server's path and with splats refused as on a product host, and it asserts that the gate, not the ceiling, lifted the curtain. Its 4 s hold runs while the 16 s ceiling is counting, so it was timed on the slowest hosted runners on 14 December 2026: in 40 runs there, eight of them on a dev server just started, the ceiling's start to the lift took at most 7.5 s, every lift was the gate's, and the whole case took at most 16.1 s.
- **The tests of the ledger's item 5 for part 1**, split by the release lead's ruling of 14 December 2026:
  - the scene's side of the gate: the room term, frames from before a change, a pending precompile, a new renderer, a surveyed room, and the fallback after a failed read;
  - the Grand Hall's path through the scene: its surfaces from partial to settled, a capture owed and then taken, the 1.8 s grace on a stall, and no wait where no light is live;
  - the hall's reflection wiring at its narrowest seams: an arriving surface owes its capture in the same store update that counts it (one action, `settleSurface`), and a capture, taken or failed, settles what is owed (`takeHallReflections`);
  - the work line's stage, which never goes back, even when the hall's last surface settles after the room has drawn and the frame count starts again;
  - the lift's cause, the gate or the ceiling;
  - focus at the lift, and the curtain back in reach when a new arrival begins within its dissolve.

## Open

- **The clip's download (F2).** First the A/B: clip against no clip, on throttled links. Then the byte savers: a staged start, tiers by form factor, Save-Data, and the planner's arrival only. This is the fix forward's second part.
- **AP6.** The arrival's code is in every route's first download. It should load for planner addresses only, with a gzip budget for the entry.
- **AL4.** Dismiss on the current read's failure (`failedHere`) once #569 lands.
- **AP7, with the clip.** Keep a clip's failure for the whole arrival, and clear its source when the curtain unmounts.
- **AH10.** Record the arrival's exception in the activity convention: scenery behind the shared indicator, at the founder's direction, with its keyframe list. Give the event link's loading screens the arrival's dark look.
- **AL5.** #585 begins a new arrival for each bootstrap and layout load in the same page. A test of the slate's room switch is still owed.
- **What dropping the boot copy of the hall's survey files costs.** All of these go to the T-685 lane's follow-up.
  - Desktops without WebGPU lose their early start: #599 starts nothing there, because only the canvas's own context can read the renderer string that picks the set. In the release lead's live runs that is about 0.1 to 0.5 s on fast broadband, and more on slower links. It lasts until a renderer probe in the route start is measured and pays for its main-thread cost.
  - A saved layout's address whose remembered room is the Grand Hall loses its boot start, because the route start skips `/plan/:code` by design. It lasts until the route start reads the room memory (`readRememberedArrivalRoom`).
  - An event's link to the Grand Hall (`/plan?eventId=…&space=grand-hall`, then `/plan/CODE` with that search) and a cold `/plan/CODE?space=grand-hall` lose theirs too: the route start skips event links and saved layouts. A recovery is the route start reading the event's room or the room memory.
- **Overlap with T-875 PR1.** PR1 edits the same `index.html` block, and its slow-link check gates the boot survey prefetch. With the boot copy gone, the boot side needs no check.
- **Part 2's first items**, the rest of the ledger's item 5, by the release lead's rulings of 14 December 2026: AL5's test of the slate's room switch (#585's existing behaviour), #592's frame nudge, and #592's deferred first capture.
- **A Grand Hall twin of AL1's browser case**, on the product path with #615's opt-in splat refusal. There the hall's first compile happens under the curtain on software-drawn frames, so the twin is timed on the slowest hosted runners before its shape is settled. It keeps to the arrival's own checks: the hold, the lift by the gate, the surfaces and the owed reflection. Any time limit of its own comes with its measured reason.
- **Browser evidence still owed:**
  - the lift's GPU timestamps and a canvas grab at the lift (AX7);
  - a background tab (AH2);
  - a screen reader's reading of the work line and of the "open" announcement (AH9), with NVDA and Chrome and with VoiceOver.

# T-1048: the visual lab of a room shows what is there, and the web app's settings files are checked

- Status: In progress.
- Impact: 2. Effort: small repairs. Dependencies: none. Web only: no database change, no route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What changed

**In the visual lab** (`pages/TradesHallVisualPage.tsx`, our own reviewers' page)
- With the opacity slider below full, a scan that had been drawn was said to be loading for ever. Each layer is now drawn in full
  until its first picture, and takes the slider's opacity from then on.
- A new scan is at full opacity in the very drawing that first shows it. It was set a moment later, and undid what somebody had
  chosen on the slider in between.
- A staged capture was drawn under another venue's name, and for a room the lab does not know. It is drawn only for the venue
  and room it was made in.
- A package that arrived after the page had opened stood where the reviewed geometry stands. It has its own place and camera.
- The camera is at its place at once for somebody who asked for less motion.
- A draft of an explanation, and an answer still on its way, go with the target, mode and phase they were asked about.

**On the room captures page** (`pages/RoomCapturesPage.tsx`, our own reviewers' page too)
- It wrote its status anew every 400 milliseconds for as long as it was open. It rests now when nothing has changed.
- Its count is of the tiles that are on the screen. Failed ones were counted in, and a tile can fail after it was drawn.
- After a change of room the line no longer sets the old room's count against the new room's tiles.
- Two notes said that an administrator's role guards the page. None does: it is shown only where captures are shown at all.

**The web app's settings files** (`packages/web/*.config.ts`)
- The type check and the lint cover them, through `tsconfig.config-files.json`. A mistake in one was found by a build at the
  earliest. A test holds that a new settings file is covered too.

## Left as it is, and known

- The page's heading and its phase cards lie over each other at some widths, before this change as after it.

## Checked

- In a browser on a real graphics card, with a real scan of a room, before and after the repair: with the slider at 0.3 the word
  "loading" stayed for the whole 110 seconds of the look, and goes after 8 now; under another venue's address two scan files were
  asked for, and none now; with less motion asked for the camera glided, and is at its place at once now.
- In the visual lab and the settings files 20 mistakes were planted one at a time. The tests caught 18 at once. One more, a draft that stays when a package arrives and the
  asset is another one, is caught by a test written for it. The last changes nothing anybody can see: each kind of target has ids
  of its own, so the id alone tells two drafts apart.
- On rented machines: the whole web suite 23,417 tests, the guards 114, and types of every package, all green.
- The room captures page was built and checked with [T-1047](T-1047-desks-that-say-what-the-records-say.md) and came here because
  it needs a real graphics card. There: its tests were seen to fail on the old page; the whole web suite was green with it; its
  loading state was looked at before and after, on a phone and a desk.
- Last, on master 66a066437 with everything together: types and lint with the settings files in them; the changed tests and all that read the
  same files, 30 files and 889 cases; the four changed test files twice on a machine made slow on purpose, 74 of 74. There the late slider was
  found, and mended. Seven more mistakes were planted, six in the captures page and the late slider itself: each is caught, one of them by a
  case written after it had got through.
- What the wider lint and type check cost, measured twice on the same machine: the lint 221 and 220 seconds without the settings
  files, 239 and 231 with them, and their type check 1 to 2 seconds more. Twenty seconds at the most.
- The build of the site was not proved there: the step was started without the public sign-in key that a build asks for. The
  settings were loaded up to that question. The pull request's own run builds the site.

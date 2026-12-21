# T-962: on the 2D room page the room no longer covers the status bar

- Status: built and checked on hosted runners; not yet in a pull request.
- Impact: 3. Effort: 1 day. Dependencies: none (goal 22's list).
- Source: a read of the live /blueprint page on 20 December 2026, after #645 changed the status bar's exits chip to
  "Escape routes and maximum: Not recorded". In laptop windows the drawing of the room was painted over the middle of
  the bar. The fault is older than #645: the page's grid dates from April 2026.

## What was wrong

The status bar at the foot of the stand-alone 2D room page (`/blueprint`) says whether the room's escape routes and
maximum are on record, and whom to ask. Its middle could not be read in laptop windows (13 to 18 of its 30 words under
the drawing at 1024 by 768, 1366 by 650 and 1440 by 780, "Escape routes and maximum: Not recorded" among them), in a
tablet's short window (24 words at 640 by 700), on a phone on its side (21 at 667 by 375, 24 at 640 by 360) and on a
small phone (4 at 320 by 568, 7 at 390 by 420).

A grid item that does not scroll is never shorter than what it holds. On a desk the page's body is one grid row with no
size, and the left pane holds 797 px of controls (the right pane 704), so the row was at least 797 px tall in every
window, past the foot of a shorter body (550 px at 1366 by 650). Under 900 px the drawing and the right pane share the
second row, whose least height was the right pane's 747 px; the top strip, which scrolls, got what was left, down to
28 px. On a phone (under 640 px) the drawing keeps a floor of 45% of the window and the wrapped bar takes 174 to 246 px,
so in a short window the drawing runs past the body too. Every item stretches to its row; the canvas, which is
positioned so that its toolbar can stand over it, is painted above the status bar that follows it, so the drawing hid
the bar. The canvas itself asks for no height: it clips its drawing.

## What has changed

`BlueprintPage.css` only; `BlueprintPage.tsx` is untouched.

- Both side panes scroll, at every width (`overflow-y: auto` in the rule the panes already shared). A pane that scrolls
  asks for no height of its own, so on a desk and on a tablet the rows fit between the chrome and the bar and each
  pane's last control scrolls into view above it. Below 900 px this changes only the tablet's right pane; it also gives
  the top strip its full 140 px where the right pane had squeezed it.
- In a window under 600 px tall the tablet's top strip gives way before the drawing: at most 140 px, and 30% of the
  height less 40 px, which is 140 px at 600 px tall. At 640 by 360 the strip takes 68 px and the drawing 106 (with only
  the panes scrolling it was 40, under a strip of 133); at 700 by 300, 50 and 110; at 683 by 330, 59 and 131; at 667
  by 375, 72.5 and 162.5.
- The status bar is painted above anything that still runs under it (`position: relative; z-index: 4`): above the
  canvas and the tools that float in it, whose own z-index is 2 and 3, and below the page's menus, notices and dialogs
  (31 and up). A z-index of 1 would leave the drawing's toolbar over the bar.
- A pane that holds more than it shows has a soft shade, in the page's own paper and faint ink, at the edge where more
  lies: below, and once scrolled, above. Two paper bands move with the content and cover the shades at the ends, so a
  pane that does not scroll shows none. No script, no new element, nothing that moves of itself.
- The planner's own 2D mode draws the same body and bar, so the rules apply there too. With twelve rounds at the three
  laptop sizes nothing covered its bar before or after, and nothing moved.
- `e2e/blueprint-status-bar.spec.ts`, a browser case admitted to the reviewed inventory (`.github/gpu`, 467 cases
  become 468).

## Where the rows fit, and where the bar's rule holds

- The rows fit, the bar is whole, both panes' last controls are in reach and the page is still: every desk and tablet
  window measured, the tablet's layout in short windows (640 by 360, 683 by 330, 700 by 300, 667 by 375) and the phone
  upright (390 by 844, 375 by 812, 393 by 852, 360 by 640), which is exactly as it was.
- The rows do not fit and the bar's rule holds: phone-width windows too short for the drawing's 45% floor beside the
  wrapped bar (568 by 320, 390 by 420, 320 by 480, 320 by 568, and a 1366 laptop at 300% zoom, 455 by 220). The drawing
  runs under the bar, which stays whole; the right pane lies under the bar and cannot be reached; at 455 by 220 the bar
  itself is taller than the window leaves it, and the page scrolls by 10 px to its foot.

## Decisions

- Only the panes scroll; the desk's row is not given a size. With the panes scrolling, the row was already the body's
  height in every window measured, and a planted removal of a row size from a build with both left every check passing.
  A row size alone uncovers the bar but leaves the panes' last controls under it, with the page scrolling as a whole.
- One rule at every width rather than one per layout: the panes' rule already said they "should still scroll
  vertically", and every pane but the tablet's right one already did below 900 px.
- The phone's rows are not made to fit in short windows. Dropping the drawing's 45% floor and sharing the rows 1:2:1
  below 600 px tall was measured on the same build: it fits, but shows less of the room (56 px against 82 at 568 by
  320, 88 against 146 at 390 by 420, 129 against 228 at 320 by 568) and leaves the right pane 24 px at most, because the
  wrapped bar takes 174 to 246 px of those windows.

## Checked

On 20 and 21 December 2026, on GitHub's hosted Linux runners, from an instrument branch that is never merged, with this
change as one commit on master e8c6dd003 (the figures here from the build before the panes' shade was made a little
stronger, which moves nothing):

- The browser case, run as CI's browser shards run it (Playwright's Chromium against the dev server, one worker), in
  eighteen windows. It passed in 8.9 s on a cold server and in 5.6 to 9.8 s over five more runs beside three busy
  processes, and fails on master's stylesheet.
- Eight planted faults, each failing the case: no pane scrolling; the left pane not scrolling; the right pane not
  scrolling; the right pane not scrolling between 640 and 899 px only; a row size in place of the scrolling; the bar's
  rule removed (words covered at 568 by 320, 390 by 420 and 320 by 480); the bar at z-index 1 (the drawing's toolbar
  over "Escape routes and maximum" at 455 by 220); and the strip at 140 px in short windows too (the drawing under half
  the body at 667 by 375, 640 by 360, 683 by 330 and 700 by 300).
- Lint on the spec and the web typechecks (source and browser specs): clean. The 16 test files that import or mock the
  page: 234 cases, none failing. The browser gate's own tests: passing; its listing names the new case once.
- In a browser, on production builds of master and of the change, the page photographed and measured in 25 windows and
  the planner's 2D mode in 3 (Chromium drawing in software; the stand-alone page signed out and asking no server
  anything; the planner as venue staff against a stand-in API, with twelve rounds). No word of the bar is covered in
  any of them. Every box, row, bar line and page size in every window 600 px tall or more is as in this change's
  previous form, and where that form had not moved them, as on master (1920 by 950, 900 by 1024, 390 by 844, 375 by
  812, 360 by 640, 320 by 640, a phone, and the planner).
- The panes' shade, looked at in frames before and after at 1366 by 650 (the left pane at rest, half way and at its
  end) and at 640 by 700 (the right pane the same).
- A desk's scrollbar, which the runner's browser does not draw: with its own classic scrollbar (10 px) and with a 17 px
  gutter for Windows' classic one, nothing in a pane runs past it; the inspector's row of Rotate 90°, Remove and Lock
  wraps onto a second line, and with 17 px the Ceremony template's description takes a third line.
- Not checked: Safari, Firefox, a real phone or tablet in the hand, Windows' or macOS's own scrollbars in a real
  browser, and the planner's 2D mode with a selected piece, in a window shorter than 650 px or under 900 px wide.

## Open

- On a phone in a short window the bar is whole but the rows do not fit (above). Room there means a shorter bar on a
  phone, which wraps to 174 to 246 px: a design of its own.
- In the tablet layout's short windows the drawing's own toolbar and coordinates stand over the top of its row (at 640
  by 360, 48 of its 106 px).
- The tablet's top strip scrolls sideways, but the panes' `touch-action: pan-y` lets a finger move it only up and down:
  read in the stylesheet, not tried on a tablet.
- In the planner's 2D mode the View mode panel stands over the end of the room selector and the canvas toolbar, before
  and after alike.

# T-962: on the 2D room page the room no longer covers the status bar

- Status: built and checked on hosted runners; not yet in a pull request.
- Impact: 3. Effort: 1.5 days. Dependencies: none (goal 22's list).
- Source: a read of the live /blueprint page on 20 December 2026, after #645 changed the status bar's exits chip to
  "Escape routes and maximum: Not recorded". In laptop windows the drawing of the room was painted over the middle of
  the bar. The fault is older than #645: the page's grid dates from April 2026.

## What was wrong

The status bar at the foot of the stand-alone 2D room page (`/blueprint`) says whether the room's escape routes and
maximum are on record, and whom to ask. Its middle could not be read in laptop windows (13 to 18 of its 30 words under
the drawing at 1024 by 768, 1366 by 650 and 1440 by 780, "Escape routes and maximum: Not recorded" among them), in a
tablet's short window (24 words at 640 by 700), on a phone on its side (21 at 667 by 375, 24 at 640 by 360), on small
phones (4 at 320 by 568, 7 at 390 by 420, 568 by 320 and 320 by 480) and on a laptop zoomed to 300% (18 at 455 by 220).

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
  pane's last control scrolls into view above it. Below 900 px this changes only the tablet's right pane.
- That also changes two tablet windows where the bar was already whole. With the right pane no longer holding the
  drawing's row at 747 px, the top strip gets its 140 px: at 640 by 960 it was 28 px, its room, event-type and guest
  controls cut to their labels and its last control out of reach, and the drawing's row goes from 746.5 to 634 px; at
  768 by 1024 the strip goes from 137.5 to 140 px and the row from 746.5 to 744 px. It is kept: it has the same cause as
  the covering, it cannot be taken back without the right pane holding the row again, and the strip's controls are
  then in reach.
- In a window under 600 px tall the tablet's top strip gives way before the drawing: at most 140 px, and 30% of the
  height less 40 px, which is 140 px at 600 px tall, so taller windows keep the 140 px limit. At 640 by 360 the strip
  takes 68 px and the drawing 106 (with only the panes scrolling it was 40, under a strip of 133); at 700 by 300, 50
  and 110; at 683 by 330, 59 and 131; at 667 by 375, 72.5 and 162.5. At rest the strip there shows its labels and the
  tops of its controls; each control scrolls into view whole.
- On a phone in a window under 600 px tall the page scrolls instead of the bar lying over the drawing: the page grows to
  what it holds, the drawing keeps between 45% and 80% of the window's height, the top strip its 140 px, and the bar
  follows the body, whole. In the five windows measured (568 by 320, 390 by 420, 320 by 480, 455 by
  220 and 320 by 568) the drawing is 256, 209, 216, 176 and 256 px tall and the page 727, 754, 849, 630 and 922 px long.
  A finger on the drawing still moves what it touches (the drawing took every move and no cancel, and the page stayed
  still); a finger on the page's own chrome scrolls the page (by 80 to 82 px for an 80 px stroke); with the drawing at
  the window's top, at least a fifth of the window is not the drawing, so there is always somewhere to scroll from.
  Phone windows 600 px tall and more keep the page's fixed height and are as before.
- The status bar is painted above anything that still runs under it (`position: relative; z-index: 4`): above the
  canvas and the tools that float in it, whose own z-index is 2 and 3, and below the page's menus, notices and dialogs
  (30 and up). It holds where a phone window 600 px tall or more is still a little short for the rows: at 320 by 600 the
  drawing's last 10 px and the whole right pane lie under the bar.
- A pane that holds more than it shows has a soft shade, in the page's own paper and faint ink, at the edge where more
  lies: below, and once scrolled, above. Two paper bands move with the content and cover the shades at the ends, so a
  pane that does not scroll shows none. No script, no new element, nothing that moves of itself. On a tablet the top
  strip carries it too, under the strip, because its Templates column holds more below.
- The planner's own 2D mode, for as long as it draws this page's body and status bar (it does on master today), takes
  the same rules; with twelve rounds at the three laptop sizes nothing covered its bar before or after, and nothing
  moved.
- `e2e/blueprint-status-bar.spec.ts`, a browser case admitted to the reviewed inventory (`.github/gpu`, 469 cases
  become 470).

## Decisions

- Only the panes scroll; the desk's row is not given a size. With the panes scrolling, the row was already the body's
  height in every window measured, and a planted removal of a row size from a build with both left every check passing.
  A row size alone uncovers the bar but leaves the panes' last controls under it, with the page scrolling as a whole.
- One rule at every width rather than one per layout: the panes' rule already said they "should still scroll
  vertically", and every pane but the tablet's right one already did below 900 px.
- On a phone in a short window the page scrolls. Laying the bar over the drawing there (this change's earlier form) kept
  the bar whole but at 455 by 220 left nothing of the room or the panes in view. Sharing the rows 1:2:1 instead fitted,
  but showed less of the room (56 px against 82 at 568 by 320, 88 against 146 at 390 by 420, 129 against 228 at 320 by
  568, nothing at 455 by 220) and left the right pane 24 px at most. Scrolling keeps the drawing's height, the bar whole
  and both panes in reach.

## Checked

On 21 December 2026, on GitHub's hosted Linux runners, from an instrument branch that is never merged, with this
change as one commit on master 780be7e16 (the photographs on 3216a3f3f, which differs from it in no file this change
touches):

- The browser case, run as CI's browser shards run it (Playwright's Chromium against the dev server, one worker), in
  nineteen windows: thirteen where the rows fit, five phone windows under 600 px tall where the page scrolls, and a
  small phone 600 px tall where nothing may be painted over the bar's own box (points 6 px apart). It passed in 11.3 s
  on a cold server, in 9.0 to 15.5 s over five more runs beside three busy processes, and in 15.1 to 17.0 s over three
  more cold servers beside three busy processes, and it fails on master's stylesheet. Its scrolls are instant where it scrolls the page itself, and it waits for every scroll to settle before it
  reads, because the page's own scrolling is smooth. It waits up to 15 s for the page's first drawing: in one later run a
  dev server that had not yet built the page, beside three busy processes, drew it just after 5 s, and the frame taken
  at the failure shows the page whole.
- Ten planted faults, each failing the case: no pane scrolling; the left pane not scrolling; the right pane not
  scrolling; the right pane not scrolling between 640 and 899 px only; a row size in place of the scrolling; the bar's
  paint-order rule removed (106 points of the bar's box under the drawing at 320 by 600); the page not scrolling on a
  short phone (the bar over the drawing, the panes out of reach); the strip squeezed while the page scrolls (its last
  control out of reach at 455 by 220); the drawing not held to 80% of the window (568 by 320, 455 by 220); and the
  strip at 140 px in short tablet windows too (the drawing under half the body).
- Lint on the spec and the web typechecks (source and browser specs): clean. The 17 test files that import or mock the
  page: 254 cases, none failing. The browser gate's own tests: passing; its listing names the new case once.
- In a browser, on production builds of master and of the change, the page photographed and measured in 26 windows and
  the planner's 2D mode in 3 (Chromium drawing in software; the stand-alone page signed out and asking no server
  anything; the planner as venue staff against a stand-in API, with twelve rounds), and a finger tried by touch events
  in six phone windows. No word of the bar is covered where the page shows it. In every window 600 px tall or more
  nothing moved against master except where this change means it to: the four desk windows and 640 by 700 whose bar
  was covered, and the tablet strip at 640 by 960 and 768 by 1024 (above). 1920 by 950, 900 by 1024, 390 by 844, 375 by
  812, 360 by 640, 320 by 640, 320 by 600, a phone and the planner are exactly as on master.
- The panes' shade, looked at in frames before and after at 1366 by 650 (the left pane at rest, half way and at its
  end) and at 640 by 700 (the right pane the same).
- A desk's scrollbar, which the runner's browser does not draw: with its own classic scrollbar (10 px) and with a 17 px
  gutter for Windows' classic one, nothing in a pane runs past it; the inspector's row of Rotate 90°, Remove and Lock
  wraps onto a second line, and with 17 px the Ceremony template's description takes a third line.
- Not checked: Safari, Firefox, a real phone or tablet in the hand, Windows' or macOS's own scrollbars in a real
  browser, forced colours, a pane scrolled by its arrow keys while a piece is selected, and the planner's 2D mode with a
  selected piece, in a window shorter than 650 px or under 900 px wide.

## Open

- On a phone in a short window, and on a 1366 laptop zoomed to 300% (455 by 220), the page now scrolls. At its top
  are the room's name, the strip and the top of the drawing; the whole room is seen by scrolling, and the bar at the
  page's end. At 455 by 220 the drawing (176 px) nearly fills the window, so a finger has at most 44 px beside it to
  scroll from; a mouse wheel scrolls the page over the drawing too. At 320 by 480 the page is 849 px long.
- On a small phone 320 px wide between 600 and about 695 px tall the rows still do not quite fit, and the page keeps its
  fixed height: the right pane (all of it at 600 px tall, with the drawing's last 10 px) lies under the bar, which stays
  whole, so the inspector is out of reach there.
- In the tablet layout's short windows the drawing's own toolbar and coordinates stand over the top of its row (at 640
  by 360, 48 of its 106 px).
- The tablet's top strip scrolls sideways, but the panes' `touch-action: pan-y` lets a finger move it only up and down:
  read in the stylesheet, not tried on a tablet.
- In the planner's 2D mode the View mode panel stands over the end of the room selector and the canvas toolbar, before
  and after alike.

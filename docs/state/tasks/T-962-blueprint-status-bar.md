# T-962: on the 2D room page the room no longer covers the status bar

- Status: built and checked on hosted runners; not yet in a pull request.
- Impact: 3. Effort: half a day. Dependencies: none (goal 22's list).
- Source: a read of the live /blueprint page on 20 December 2026, after #645 changed the status bar's exits chip to
  "Escape routes and maximum: Not recorded". In laptop windows the drawing of the room was painted over the middle of
  the bar. The fault is older than #645: the page's grid dates from April 2026.

## What was wrong

The status bar at the foot of the stand-alone 2D room page (`/blueprint`) says whether the room's escape routes and
maximum are on record, and whom to ask. Its middle could not be read in laptop windows (13 to 18 of its 30 words under
the drawing at 1024 by 768, 1366 by 650 and 1440 by 780, "Escape routes and maximum: Not recorded" among them), in a
tablet's short window (24 words at 640 by 700) and on a phone on its side (21 words at 667 by 375, with the drawing
itself below the window). In each the page as a whole scrolled.

A grid item that does not scroll is never shorter than what it holds. On a desk the page's body is one grid row with no
size, and the left pane holds 797 px of controls (the right pane 704), so the row was at least 797 px tall in every
window, past the foot of a shorter body (550 px at 1366 by 650). Under 900 px the drawing and the right pane share the
second row, whose least height was the right pane's 747 px. Every item stretches to its row; the canvas, which is
positioned so that its toolbar can stand over it, is painted above the status bar that follows it, so the drawing hid
the bar. The canvas itself asks for no height: it clips its drawing.

## What has changed

- `BlueprintPage.css`: both side panes scroll, at every width (`overflow-y: auto` in the rule the panes already shared).
  A pane that scrolls asks for no height of its own, so the rows fit between the chrome and the bar, the drawing stands
  above the bar, and each pane's last control scrolls into view above it. Below 900 px this changes only the right pane
  between 640 and 899 px: the tablet's top strip already scrolled, and so did the phone's lower pane. `BlueprintPage.tsx`
  is untouched.
- The planner's own 2D mode draws the same page body and status bar, so the rule applies there too. With twelve rounds
  at the three laptop sizes its panes hold less than the body, and nothing covered its bar before or after.
- `e2e/blueprint-status-bar.spec.ts`, a browser case admitted to the reviewed inventory (`.github/gpu`, 467 cases
  become 468).

## Decisions

- Only the panes scroll; the row is not given a size. Sizing the desk's row (`minmax(0, 1fr)`) as well, as first tried
  in the live page, changed nothing measurable: with the panes scrolling, the row was already the body's height in
  every window measured, and removing the row size from a build with both rules left every check passing. A row size
  alone uncovers the bar but leaves the panes' last controls under it, with the page scrolling as a whole.
- One rule at every width rather than one per layout: the panes' rule already said that they "should still scroll
  vertically", and every pane but the tablet's right one already did below 900 px.

## Checked

On 20 December 2026, on GitHub's hosted Linux runners, from an instrument branch that is never merged, with this change
as one commit on master e8c6dd003:

- The browser case, run as CI's browser shards run it (Playwright's Chromium against the dev server, one worker), in
  ten windows: 1024 by 768, 1366 by 650, 1440 by 780, 900 by 700, 640 by 700 and 667 by 375, where the bar was covered,
  and 900 by 1024, 768 by 1024, 640 by 960 and 390 by 844. It passed in 7.2 s on a cold server, and in 3.7 to 7.6 s
  over five more runs beside three busy processes. With master's stylesheet put back it fails.
- Five planted faults, each failing the case: the panes' scrolling removed (master again); the left pane not scrolling;
  the right pane not scrolling; the right pane not scrolling between 640 and 899 px only (this change's first form,
  which covered the bar at 640 by 700 and 667 by 375); and a row size in place of the scrolling, which uncovers the bar
  but leaves both panes' last controls under it while the page scrolls.
- Lint on the new spec and the web typechecks (source and browser specs): clean. The 16 test files that import or mock
  the page: 234 cases, none failing. The browser gate's own tests: passing. The gate's own listing names the new case
  once, as admitted.
- In a browser, on production builds of master and of the change, the page photographed and measured in 15 windows
  (Chromium drawing in software; the stand-alone page signed out and asking no server anything; the planner's 2D mode as
  venue staff against a stand-in API, with twelve rounds):
  - Where the bar was covered (the six windows above, the phone on its side as a phone's own browser with touch): now
    none of its words is, the page does not scroll, and each pane's last control (Keyboard shortcuts, and the last
    layer's lock) scrolls into view above the bar with nothing over it.
  - 1920 by 950, 900 by 1024, 390 by 844 and a phone at 393 by 852, and the planner's 2D mode at 1024 by 768, 1366 by
    650 and 1440 by 780: nothing moved. Every box, the grid's rows, the bar's children and the page's size are as on
    master; only the panes' computed overflow differs where nothing overflowed.
  - The tablet's top strip, between 640 and 899 px, now has its full 140 px: at 768 by 1024 it was 137.5 px (the
    drawing's row is 2.5 px shorter); at 640 by 960, 640 by 700 and 667 by 375 it was 28 px, cut to its labels. That
    squeeze had the same cause, the right pane's height left the strip what remained, and the one rule lifts it; nothing
    was added for it.
- Not checked: Safari, Firefox, a real phone or tablet in the hand, Windows' or macOS's own scrollbars (the runner's
  browser draws none), and the planner's 2D mode with a selected piece, in a window shorter than 650 px or under
  900 px.

## Open

- On a phone on its side (667 by 375) the bar now reads whole, but the drawing's row is 95 px tall and the canvas's
  toolbar and coordinates stand over most of it. On master the drawing was below the window altogether. A short,
  wide window could give the strip less height; that is a layout of its own.
- On a Mac, whose scrollbars show only while scrolling, nothing but the cut edge of the last visible control says that a
  side pane holds more below it.
- The tablet's top strip scrolls sideways, but the panes' `touch-action: pan-y` lets a finger move it only up and down:
  read in the stylesheet, not tried on a tablet.
- In the planner's 2D mode the View mode panel stands over the end of the room selector and the canvas toolbar, before
  and after alike.

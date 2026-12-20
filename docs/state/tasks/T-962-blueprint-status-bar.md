# T-962: on the 2D room page the room no longer covers the status bar

- Status: built and checked on hosted runners; not yet in a pull request.
- Impact: 3. Effort: half a day. Dependencies: none (goal 22's list).
- Source: a read of the live /blueprint page on 20 December 2026, after #645 changed the status bar's exits chip to
  "Escape routes and maximum: Not recorded". In laptop windows the drawing of the room was painted over the middle of
  the bar. The fault is older than #645: the page's grid dates from April 2026.

## What was wrong

The status bar at the foot of the stand-alone 2D room page (`/blueprint`) says whether the room's escape routes and
maximum are on record, and whom to ask. At 1024 by 768, 1366 by 650 and 1440 by 780 the middle of it could not be read:
13 to 18 of its 30 words were under the drawing, "Escape routes and maximum: Not recorded" among them, and the page as
a whole scrolled by 54 to 184 px.

The page's body is a grid of three columns and one row with no size. A grid item that does not scroll is never shorter
than what it holds, and the left pane holds 797 px of controls (the right pane 704), so the row was at least 797 px
tall in every window, past the foot of a shorter body (550 px at 1366 by 650). Every item stretches to the row; the
canvas, which is positioned so that its toolbar can stand over it, is painted above the status bar that follows it, so
the drawing hid the bar. The canvas itself asks for no height: it clips its drawing.

## What has changed

- `BlueprintPage.css`: at desk widths (900 px and wider, the exact opposite of the tablet and phone query) both side
  panes scroll. A pane that scrolls asks for no height of its own, so the row is the height between the chrome and the
  bar, the drawing fits above the bar, and each pane's last control scrolls into view above it. The tablet and phone
  rules are unchanged, and `BlueprintPage.tsx` is untouched.
- The planner's own 2D mode draws the same page body and status bar, so the rule applies there too. With twelve rounds
  at the three laptop sizes its panes hold less than the body, and nothing covered its bar before or after.
- `e2e/blueprint-status-bar.spec.ts`, a browser case admitted to the reviewed inventory (`.github/gpu`, 467 cases
  become 468).

## Decisions

- Only the panes scroll; the row is not given a size. Sizing the row (`minmax(0, 1fr)`) as well, as first tried in the
  live page, changed nothing measurable: with the panes scrolling, the row was already the body's height in every
  window measured, and removing the row size from a build with both rules left every check passing. A row size alone
  uncovers the bar but leaves the panes' last controls under it, with the page scrolling as a whole.
- Under 900 px nothing changes (see Open).

## Checked

On 20 December 2026, on GitHub's hosted Linux runners, from an instrument branch that is never merged, with this change
as one commit on master 64547b5df:

- The browser case, run as CI's browser shards run it (Playwright's Chromium against the dev server, one worker): it
  passed in 6.5 s on a cold server, and in 3.1 to 6.3 s over five more runs beside three busy processes. With master's
  stylesheet put back it fails: at 1024 by 768, 13 of the bar's words are under the canvas and the page scrolls.
- Five planted faults, each failing the case: the panes' scrolling removed (master again); only the left pane
  scrolling; only the right pane scrolling; the rule from 1100 px wide instead of 900; and a row size in place of the
  scrolling, which uncovers the bar but leaves both panes' last controls under it while the page scrolls.
- Lint on the new spec and the web typechecks (source and browser specs): clean. The 16 test files that import or mock
  the page: 234 cases, none failing. The browser gate's own tests: passing. The gate's own listing names the new case
  once, as admitted.
- In a browser, on production builds of master and of the change, the page photographed and measured in 12 windows
  (Chromium drawing in software; the stand-alone page signed out and asking no server anything; the planner's 2D mode as
  venue staff against a stand-in API, with twelve rounds):
  - 1024 by 768, 1366 by 650, 1440 by 780 and 900 by 700: 13, 18, 18 and 10 of the bar's 30 words were covered and the
    page scrolled; now none is, the page does not scroll, the drawing fits between the chrome and the bar, and each
    pane's last control (Keyboard shortcuts, and the last layer's lock) scrolls into view above the bar with nothing
    over it.
  - 1920 by 950, 900 by 1024, a tablet at 768 by 1024, 640 by 960, 640 by 700, 390 by 844, a phone at 393 by 852 and
    the same phone on its side (667 by 375): nothing moved. Every box, the grid's rows, the bar's children and the
    page's size are the same before and after; only the panes' computed overflow differs at 900 px and wider, where
    nothing overflowed.
  - The planner's 2D mode at 1024 by 768, 1366 by 650 and 1440 by 780: its bar was whole before and is whole after,
    and nothing moved.
- Not checked: Safari, Firefox, a real touch screen, a real phone in the hand, Windows' or macOS's own scrollbars (the
  runner's browser draws none), and the planner's 2D mode with a selected piece or in a window shorter than 650 px.

## Open

- The same fault stands under 900 px, where the tablet and phone rules were left as they were. There the right pane does
  not scroll and holds 747 px, which sets the drawing's row: at 640 by 700 24 of the bar's 30 words are under the
  drawing, and on a phone on its side (667 by 375) 21 are, with the drawing itself below the window. One more rule
  would mend it (the right pane scrolling under 900 px as well); it changes the tablet's layout, so it is a decision
  of its own.
- At 640 by 960 and 640 by 700, and on a phone on its side, the tablet's top strip is squeezed to 28 px, so the room,
  event type and guest controls are cut to their labels. Before and after alike.
- On a Mac, whose scrollbars show only while scrolling, nothing but the cut edge of the last visible control says that a
  side pane holds more below it.
- In the planner's 2D mode the View mode panel stands over the end of the room selector and the canvas toolbar, before
  and after alike.

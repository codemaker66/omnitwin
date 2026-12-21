# T-962: on the 2D room page the room no longer covers the status bar

- Impact: 3. Effort: 2 days. Dependencies: none (goal 22's list).
- Source: a read of the live /blueprint page on 20 December 2026, after #645 changed the status bar's exits chip to
  "Escape routes and maximum: Not recorded". In laptop windows the drawing of the room was painted over the middle of
  the bar. The fault is older than #645: the page's grid dates from April 2026.

## What was wrong

The status bar at the foot of the stand-alone 2D room page (`/blueprint`) says whether the room's escape routes and
maximum are on record, and whom to ask. In laptop windows its middle could not be read: 13 of its 30 words lay under
the drawing at 1024 by 768, and 18 at 1366 by 650 and 1440 by 780, "Escape routes and maximum: Not recorded" among them.

A grid item that does not scroll is never shorter than what it holds. On a desk the page's body is one grid row with no
size, and the left pane holds 797 px of controls (the right pane 704), so the row was at least 797 px tall in every
window, past the foot of a shorter body (550 px at 1366 by 650). On a tablet (640 to 899 px wide) the drawing and the
right pane share the second row, whose least height was the right pane's 747 px. Every item stretches to its row; the
canvas, which is positioned so that its toolbar can stand over it, is painted above the status bar that follows it, so
the drawing hid the bar. The canvas itself asks for no height: it clips its drawing.

## What has changed

`BlueprintPage.css` only; `BlueprintPage.tsx` is untouched.

- On the stand-alone page, in the windows set out below, the side panes scroll: both on a desk, the right one on a
  tablet (the tablet's top strip already scrolled). A pane that scrolls asks for no height of its own, so the rows fit
  between the chrome and the bar, every word of the bar can be read, and each pane's last control scrolls into view
  above the bar.
- In those windows a pane that holds more than it shows has a soft shade at its top or foot where more lies, in the
  page's own paper and faint ink. Two paper bands move with the content and cover the shades at its ends, so a pane that
  does not scroll shows none. No script, no new element, nothing that moves of itself.
- In every other window, on phones, and in the planner's 2D mode, the page is exactly as on master: the same boxes in
  every window measured.
- `e2e/blueprint-status-bar.spec.ts`, a browser case admitted to the reviewed inventory (`.github/gpu`, 469 cases
  become 470).

## Where the panes scroll, and why there

A shorter row also draws the room higher in its canvas, and the drawing's toolbar and coordinates stand over the
canvas's top 48 px. So the panes scroll only where, with them scrolling, every word of the bar can be read, the toolbar
and coordinates stand over no more of the room's outline than on master, and every control that could be reached on
master still can be.

Those windows were measured on a production build of master, at every 10 px of height from 300 to 1300 px, at each
width below, with the panes made to scroll and without. The tables give the height from which, all the way up, every
word of the bar was clear and the toolbar and coordinates stood over no more of the room than on master. The browser
case checks the panes' last controls on both sides of each limit and at the reported sizes.

| Width (px) | 900 | 960 | 1024 | 1100 | 1152 | 1200 | 1280 | 1366 | 1440 | 1536 | 1600 | 1680 | 1920 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| From (px tall) | 420 | 440 | 470 | 520 | 540 | 560 | 550 | 590 | 630 | 670 | 700 | 740 | 810 |

| Width (px) | 640 | 667 | 700 | 720 | 768 | 800 | 834 | 860 | 880 | 899 |
|---|---|---|---|---|---|---|---|---|---|---|
| From (px tall) | 620 | 590 | 600 | 610 | 630 | 650 | 670 | 680 | 690 | 700 |

The limits keep 20 px or more inside those edges:

- On a desk (900 px wide and more): windows at most twice as wide as they are tall, and from 1280 px wide, where the
  bar is one line, not two, at most 2.15 times. That is 30 to 45 px above the measured edge at every width from 900 to
  1680, and 83 px at 1920.
- On a tablet (640 to 899 px wide): from 740 px tall, and below 768 px wide from 670 px; 40 px or more above the edge.
- On a tablet no taller than 860 px. On master the bar's words are covered up to 880 px tall from 667 px wide (to 930
  px at 640), and in taller windows the bar was whole. There the rule would only give the top strip its 140 px at the
  right pane's cost (at 640 by 960, 113 px less of the right pane), so it stops 20 px short of that edge.

No rule applies on a phone (under 640 px wide): the right pane already scrolled there, and in short windows the
drawing's floor of 45% of the window, beside a bar that wraps to 174 to 246 px, runs under the bar whatever the panes
do.

The rules apply to the stand-alone page only, whose root is the app's own (`#root > .bp-root`). That page always
draws its demo hall (21 by 10.5 m), for which the limits were measured. The planner's 2D mode draws the same page inside
its own shell, with whichever room the plan is in, and keeps master's layout. With the Reception Room (13.4 by 11.2 m)
at 1100 by 550 the same rule would raise the room's top from 33 to 28 px and put 4,278 px² of it under the toolbar and
coordinates, against 3,615 on master.

## Decisions

- Only the panes scroll; the desk's row is not given a size. With the panes scrolling, the row is already the body's
  height in every window inside the limits, and a row size alone would uncover the bar but leave the panes' last
  controls under it.
- The bar is not painted above the drawing. Inside the limits nothing runs under it; outside them, lifting the bar would
  hide the foot of the drawing that master shows.
- Short phones keep master's layout. The page scrolling there would put the bar, which master shows at the window's
  foot, below the page's fold; the bar laid over the drawing would hide the drawing's foot.

## Checked

On 21 December 2026, on GitHub's hosted Linux runners, from an instrument branch that is never merged, with this
change as one commit on master a163c0e46:

- The browser case, run as CI's browser shards run it (Playwright's Chromium against the dev server, one worker), in
  twenty-one windows: eleven inside the limits (every word of the bar its own, the page still, the room clear of the
  toolbar and coordinates, both panes' last controls pressed), eight outside them (the panes do not scroll; on a short
  phone the page keeps the window's height), and a copy of the page in a shell, as the planner places it, whose panes do
  not scroll. It passed in 8.3 s on a cold server, in 5.3 to 9.8 s over five more runs beside three busy processes, and
  in 12.9 to 13.9 s over three more cold servers beside three busy processes, and it fails on master's stylesheet. Its
  scrolls are instant where it scrolls the page itself, and it waits for every scroll to settle before it reads,
  because the page's own scrolling is smooth. It waits up to 15 s for the page's first drawing: in an earlier run a dev
  server that had not yet built the page, beside three busy processes, drew it just after 5 s.
- Nine planted faults, each failing the case: the desk rule removed; the tablet rule removed; the rule reaching the
  planner's shell; each of the four limits removed (twice as wide; 2.15 times from 1280 px; from 740 px tall; from
  670 px tall below 768 px wide); the tablet's upper limit removed; and a page that scrolls on a short phone put back.
- Lint on the spec and the web typechecks (source and browser specs): clean. The 18 test files that import or mock the
  page: 255 cases, none failing. The browser gate's own tests: passing; its listing names the new case once.
- In a browser, on production builds of master and of the change, the stand-alone page photographed and measured in 39
  windows, and the planner's 2D mode as venue staff against a stand-in API in 14 (Chromium drawing in software): the
  Grand Hall with twelve rounds, the Saloon with four, the Reception Room with twenty-four. Exactly the ten stand-alone
  windows inside the limits whose bar was covered changed (1024 by 768, 1366 by 650, 1440 by 780, 900 by 700, 1100 by
  550, 1366 by 636, 640 by 700, 640 by 670, 800 by 740, 800 by 860): no word of the bar covered, and the toolbar and
  coordinates over none of the room, before or after. Every other window, the planner's included, keeps master's
  boxes; 1920 by 950 and 900 by 1024, inside the limits but with the bar already whole, are the same to the pixel. One
  planner frame on a phone differs from master by at most 5 of 255 in a colour, under its blurred top panel, with the
  same boxes; across runs the noise moves between the two phone frames.
- The panes' shade, looked at in frames before and after at 1366 by 650 (the left pane at rest, half way and at its
  end) and at 640 by 700 (the right pane the same).
- A finger, by touch events through Chromium's own input, at 1366 by 650 and 640 by 700: a stroke up a pane scrolls that
  pane and not the page; a stroke on the drawing reaches the drawing (every move, no cancel), the page still.
- A desk's scrollbar, which the runner's browser does not draw: with Chromium's classic scrollbar (10 px) nothing in a
  pane runs past it, and the inspector's row of Rotate 90°, Remove and Lock wraps onto a second line; with a 17 px
  gutter for Windows' classic one, the Ceremony template's description also takes a third line.
- Not checked: Safari, Firefox, a real phone or tablet in the hand, Windows' or macOS's own scrollbars in a real
  browser, forced colours, a pane scrolled by its arrow keys while a piece is selected, and the stand-alone page at a
  zoom other than 100% inside the drawing.

## Open

Master's fault, left for the rebuild of the 2D editor: in these windows the page keeps master's layout, with the
drawing painted over part of the status bar (words covered of the stand-alone bar's 30).

- Desks more than twice as wide as they are tall (from 1280 px wide, more than 2.15 times), where master covers the
  bar (up to 860 to 910 px tall, by width): for example 1366 by 634 and 1366 by 600 (18), 1920 by 800 (18), 1100 by 548
  (15) and 1024 by 460 (13).
- Tablets under 740 px tall (under 670 px below 768 px wide), for example 899 by 700 (24), 800 by 738 (24) and 640 by
  668 (24), and phones on their side in the tablet's layout: 640 by 360 (24), 667 by 375 (21), 683 by 330 (21), 700 by
  300 (21) and 812 by 375 (24).
- Tablets from 861 to 880 px tall (to 930 px at 640 px wide), for example 800 by 862 (13).
- Phones under 640 px wide in short windows: 568 by 320 (7), 390 by 420 (7), 320 by 480 (7), 320 by 568 (4), and a
  1366 laptop zoomed to 300%, 455 by 220 (18).
- The planner's 2D mode wherever its panes (about 500 px) hold more than its body: 19 of its bar's 31 words at 1100
  by 550 and 1100 by 548 in the Grand Hall with twelve rounds, and at 1100 by 550 in the Saloon and the Reception Room.

Also open, and not this change's:

- In the planner's 2D mode the Reception Room's top already lies under the toolbar and coordinates at laptop sizes
  (1,298 px² at 1366 by 650, 531 at 1440 by 780), before and after alike.
- The tablet's top strip scrolls sideways, but the panes' `touch-action: pan-y` lets a finger move it only up and down:
  a sideways stroke at 640 by 700 leaves it where it was, as on master.
- The drawing's toolbar draws its Undo, Redo and zoom glyphs in ink on an ink ground: in every frame, before and after,
  only its ✛ can be seen.
- In the planner's 2D mode the View mode panel stands over the end of the room selector and the canvas toolbar, before
  and after alike.

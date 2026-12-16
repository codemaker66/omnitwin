# T-887: on a phone, what the planner says stands above the bar, and the furniture list scrolls

- Status: in-progress. In review as [#663](https://github.com/codemaker66/omnitwin/pull/663).
- Impact: 4. Effort: 1 day. Dependencies: T-817.
- Source: found in the T-817 pass. The list: 9 December 2026, by reading the code. The hidden line: 16 December, in a browser run of another change, which could not press a button drawn under the bar.

## What changes

In today's planner, the first three on phones and tablets:

- The line that says why a tap set nothing down was drawn behind the bottom bar, so the tap seemed to do nothing. `.cockpit-stage` sets `--toolbox-bottom` to zero for the laptop's layout, touch screens use the same stage, and the line kept its distance from the foot of the window by that height. It has been so since the line was added, on 18 October 2026.
- The notice about a table in front of a door, with its button "Move it clear", was covered by that table's own card once the table was chosen. Both notices now stand in one column with the bar (`VerticalToolbox`'s `phoneNotices`): the line, then the door's notice, then the bar with whatever card it carries. The line is on top because it comes and goes by itself and takes no tap. The 2D plan keeps its own line.
- The furniture list did not scroll from a row: each row had `touch-action: none`, and in the code 7 pixels in any direction picked the piece up. Rows are now `pan-y`, and under a finger or a pen only a move that is mostly sideways picks the piece up. A finger could carry a piece straight up out of the list before, and now has to set off sideways. A mouse works as it did. A gesture the browser takes for a scroll leaves nothing in hand and no preview on the screen.
- After a piece had been dragged out of the list, the next piece clicked was not taken, with a mouse too: the mark that swallows a drag's own click stood until the next click. It is now cleared a tick after the drag ends, by the drag that set it.
- The sentences on a phone say what works: tap a piece, then the floor; tap, or hold and drag, with a piece in hand; hold for a moment to move a chosen piece, said where the pointer is a finger.

## Checked

- 16 December 2026, at `456287a36`, which is this change on master `c8a95a836`, on GitHub's hosted Linux runners:
  - The cases that pin the change: 19 in two files; 12 fail on master. A new case in `e2e/editor-mobile-shell.spec.ts` sets a table down, taps the same spot with the next, and asks what is drawn over the answer: it fails on master, and the whole spec passes with the change. The case is admitted to the reviewed browser inventory (460 cases become 461).
  - Those and the nearest test files: 698 cases in 31 files, none failing. Every web test file that mentions the planner's page, its bar or its notices: 1,745 cases in 86 files, none failing. 7 more are skipped by their own rule: checks of a finished build.
  - Lint on the changed files and the web typecheck: clean. The files that pin the change, ten times over beside four busy processes: no failure.
  - 18 copies of the changed code, each with one decision removed or inverted, after a control run with none (19 cases, all passing). All 18 were caught. They are all in the components; the two stylesheets are held by the browser spec and the journeys.
  - In a browser (Playwright's Chromium), by touch, on the production build, against a stand-in API, at 393 by 852, 320 by 568 and 820 by 1180: the line about a refused tap went from 0 of 5 points visible to 5 of 5; the door's notice with its table chosen, from 0 of 5 and a button that could not be pressed to 5 of 5 and one that could (with nothing chosen it was readable and pressable before as after); a swipe up the list from a row moved it 0 pixels before and 153 after (153 from a section's name both times, the control); and a tap on a piece after that swipe took nothing before and takes the piece after.
- Someone with no part in writing the change read it, and did not pass it at first: the code stood, four claims about it did not, and they are corrected here and in the pull request. Their smaller points are in the code.
- Not checked: a real phone or iPad in the hand; Safari; a pen; a real screen reader; a signed-in planner's own timeline; the notices with More open; how far a finger must move on Android before the browser takes it for a scroll.

## Open

- With a timeline or an event's schedule open on a phone there is not room for the notices, a chosen piece's card and the bar at once. Measured by putting a timeline's open height, 54% of the screen's, at the foot of the page, since the stand-in has no sign-in and so no real timeline: at 393 by 852 and 820 by 1180 the door's notice stays readable and its button pressable, with a piece chosen too. At 320 by 568 it does so with no piece chosen, though its top edge runs 14 pixels under the top bar; with one chosen it is under the top bar whole, and its button cannot be pressed. Making room there is a change of layout of its own.
- Moving a placed piece still needs the hold. Dragging a chosen piece at once would be its own change.
- Undo is under More on a phone.
- On a phone 320 pixels wide the line can cover the table it is about for the six seconds it shows. It takes no tap.

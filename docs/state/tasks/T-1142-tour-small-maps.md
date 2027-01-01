# T-1142: the walkthrough's two small maps leave the code

- Status: Done, in #878, together with T-1138. Live since 29 December 2026, 18:49 UTC.
- Impact: 1. Effort: small. Dependencies: none. No change to what the walkthrough shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's answer of 28 December. Asked about both maps, the owner chose to take
  them out. Beside that choice stood that the guided tour and the notes in the rooms stay.

## What they were

- **The first map** (`TwinMinimap.tsx`) drew the places the scanner stood at as dots in a corner of the walkthrough, with a list. It left the page on
  15 August 2026, when the Rooms panel took its place. Its code and its styles stayed.
- **The second map** (`ViewpointPlan.tsx`) was built on 5 August 2026 to take the first one's place and never came onto a page. What it was for, a look at the
  whole floor from above, is what the mode switcher's Plan gives with the real building.

## What went: 3,762 lines fewer, in 15 files

- Seven whole files, 3,567 lines: the two components, `minimap-geometry.ts`, `viewpoint-plan.css`, and their three test files.
- In files that stay: the first map's rules in `twin.css` and its letter N in `twin-copy.ts`; two rows of the house-tokens test that name files which are
  gone; in `scripts/twin-visual-check.mjs`, a picture script run by hand, the step that clicked a dot of the map and the line that asked for the map on a
  phone. Neither had found anything since 15 August.
- Comments that said the maps still lie in the tree, and one in `measure-math.ts` that named a script of July's floor experiment.

## What stays

- The guided tour, the notes in the rooms, the Rooms panel, the mode switcher with its Plan, the quick actions, the measure.
- The corner that the notes keep free for the first map (`tag-model.ts`). Every note stands where it stood.
- The case that says no map is on the page.

## How it was shown that nothing uses them

- Nothing imports the seven files but one another. One search over the whole tree for the names they hold (functions, types, classes, animations) finds
  that one case and old papers.
- The site was built before and after on one of GitHub's machines. One file differs, the walkthrough's style sheet, 2,225 bytes shorter.

## Test cases

108 cases went with the code they tested, as the runner counts them. Seven numbers that place the walkthrough's panels were held by the second map's test
only: how far the mode switcher, the surface switch and the right-hand column stand from the edge, the room card's left edge and its two widths, and the quick
actions' width. They stand in `RoomSelector.test.tsx` now, which works with them.

## Checked

Together with T-1138, in the same run: its record, `T-1138-web-3d-parts.md`, says what was run and what was looked at.
The walkthrough's pages that the browser cases opened were among those drawn with the style sheets of before and of after: no place and no picture of a first
window differs. Both drawings had the markup of before; that no page puts the two maps into it was read in the code.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`. Going back: a plain revert.

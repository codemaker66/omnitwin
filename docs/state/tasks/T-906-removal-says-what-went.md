# T-906: removing furniture says what went, with Undo beside it

- Status: in-progress. In review.
- Impact: 3. Effort: 3 days. Dependencies: T-817, T-887.
- Source: found in the T-817 pass, 9 December 2026, by reading the code; seen in a real browser on 16 December.

## What changes

Delete took a table and its chairs away without a word, from the keys, the command deck, the phone's bar (where it stands beside Rotate) and the inspector. On a phone Undo is under More.

- Today's planner says "Removed Table 3 and 10 chairs", with Undo beside it. `use-removal-receipts.ts` listens to the store's own announcement (`subscribeFurnitureRemoved`), which had no listener since it was written in October. A removal it has no name for (a piece the catalogue does not know) is not said.
- `PlacementNotice` ties a receipt to a change only when one came with it: the top of the undo timeline, when that moved as the line came. A line already standing as a view mounts (the 2D plan draws its own) shows its words alone. Once anything else is the last change, the receipt goes. The paste and fill receipts, posted the same way, follow the same rules.
- The key holds the line while a pointer or the keyboard is on it (`hold` and `release` in the notice store) and hands the keyboard to the deck's Undo, then Redo, then the phone's More, by a small function of its own in `PlacementNotice.tsx`. The newer chromes' receipts do the same in `planner-hud/keyboard-hand-off.ts`, which nothing outside those chromes may import.
- The controls that remove are untouched: the history only joins changes that both only move or alter pieces, so each removal was already one undo step.
- On a phone or a tablet the line stands in the column on the bottom bar (T-887). On a desk a line that carries a key reads where the command deck, the hall's view bar and the room's caption stand and lifts itself six pixels above the highest, and is no wider than the room between the side columns that reach its band. Lines without a key stand where they did.
- `lib/pieces-label.ts`: several pieces with no table or chair among them are "3 pieces", not "3 other pieces".

## Checked

- 19 December 2026, at `a013bcd33`, which is this change as one commit on master `eb49e9138`, on GitHub's hosted Linux runners:
  - 40 of the 73 cases in the four files that pin the change fail on master. With it, those and the nearest test files: 798 cases in 36 files, none failing. Every web test file that mentions the planner's page, its bars or the pieces on the floor: 2,866 cases in 138 files, none failing. 7 more are skipped by their own rule: checks of a finished build.
  - Lint on the changed files and the web typecheck, which covers the browser specs: clean. The four files, eight times over beside four busy processes: no failure.
  - 36 copies of the changed code, each with one decision removed or inverted, after a control run with none (73 cases, all passing). All 36 were caught.
  - Two browser cases are new: a phone's in `e2e/editor-mobile-shell.spec.ts` and a desk's in `e2e/public-config-flow.spec.ts`, which measures 1100 by 700 and 700 by 600 and presses the key by click and by Enter. Both fail on master and pass on the change. The phone's took 5.2 s in the whole files' run, 5.3 to 5.4 s over five quiet runs and 9.0 to 9.8 s over five beside three busy processes; the desk's 11.1 s, 4.8 to 5.8 s and 8.6 to 10.9 s.
  - In a browser (Playwright's Chromium), on the production build, against a stand-in API: a saved plan with three tables of ten, and Table 1 removed by mistake: master says nothing, and the way back is the deck's Undo on a laptop and More, then Undo, on a phone or a tablet; with the change the line says "Removed Table 1 and 10 chairs" with Undo beside it, one press brings all 33 pieces back, on the server too, by touch at 393 by 852, 320 by 568 and 820 by 1180 and on a desk at 1366 by 641, 1100 by 700, 960 by 600 and 700 by 600, where the line meets neither bar nor a side column.
- Five readers with no part in writing the change read its first form, each with one question, and a second reader checked each one's findings against the code: 39 findings, 30 confirmed, 9 in part, none refuted. It did not pass as it stood. What it found is answered in this form (the Undo tied to a change that came with it and known by number and epoch; the receipt gone once anything else is the last change; the key's hold and the keyboard's hand-off; the desk's place read from the page; "3 pieces"; the cases rewritten) or is under Open.
- Not checked: a real phone in the hand; Safari; a real screen reader.

## Open

- The planner's other lines on a desk still stand over the command deck for the six seconds they show. They take no pointer.
- Some of the command deck's own keys lie under the right-hand column in narrower desk windows, on master as with this change: at 1100 by 700, Present (2 of five points, under the right-hand column). And at 960 by 600, Redo (2 of five points, under something else and the right-hand column); Present (all five points, under the right-hand column). And at 700 by 600, Switch to select mode (4 of five points, under something else and the right-hand column); Undo (all five points, under the right-hand column); Redo (all five points, under nothing and the right-hand column); Present (all five points, under nothing). The line is over none of them. This is today's chrome, kept among the pass's findings.
- In a window under about 620 pixels high with the timeline open, the line, standing above the hall's view bar, is among the controls at the top of the room.
- When part of what was chosen stays because of a note, only what stayed is said: the store posts that sentence in the same turn, and one line shows at a time.
- In a shared room, removing a piece that only someone else has placed and not yet saved adds no step here; the line then shows its words alone.
- The heads-up chrome (`?chrome=hud`) does not say a removal. The newer chrome says one in its own words. Both show an Undo beside their paste and fill receipts without the check that the change is still the last one.
- The 2D plan removes nothing itself. Its Delete is off in the planner: at 1366 by 641, 1100 by 700, 960 by 600 and 700 by 600 the run chose a piece there and pressed Delete, and every piece stayed, on master as with the change. A receipt carried into the 2D plan by switching views shows its words alone, with no Undo, which a unit case holds.

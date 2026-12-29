# T-1139: code and styles of the web pages, the editor and the stores that nothing uses

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: T-1135 goes first: it takes out the only checks of a number that the third commit holds again. No change to
  what the site shows or does, no migration, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026; the fifth step of the clear-up that began with T-1131. The owner said yes on
  28 December to taking out what it proved is not needed, in small steps, with the site looking and working the same.

## What went: 1,444 lines, in 100 files

All in `packages/web/src`, but nothing in `packages/web/src/lib`, which had its own step (T-1135). Fourteen of the lines come back shorter, because what
went stood in the middle of a line: 12 in product files, two in tests. With the checks that were added and the notes in five files put right (below) the step
is 1,405 lines shorter.

A third part, 186 lines in 16 files that draw with three.js or that belong to them, goes up together with T-1138 and is written down there.

**First commit, 442 lines. The built site stays the same to the byte.**

- Code that nothing in the product calls: a second question whether a wall or the dome can be seen, two sets of fade edges for the walls, a list of the
  other people in a plan, two helpers meant for tests, five colours, a second declaration of the sign-in key.
- Names handed on by a file that does not own them: 19 of the room timeline's and the cross marks of the clash stripes.
- Banner comments, and comments that only say again what the next line says or are no longer true. Comments that give a reason, a source, a measurement
  or a trap stay.

**Second commit, 1,002 lines. The built bytes change; what a visitor sees and does does not.**

- Style rules that match nothing, never win, only say again what holds anyway, or reach only what nobody can see: the first form of the planner's command
  deck and the planner's old top bar, the stock ledger that is gone, a filmstrip button, a proof grid, a plan-view title, focus rings and soft fades
  that a rule for the whole site already gives or switches off, colours that a parent or another sheet gives, ten register colours that nobody reads.
- The badge for generated furniture, which drew nothing in every case, and the rail's note of its own place, which nobody read.
- Members of stores that no screen calls: a category tab, the open state of a menu that has gone, clearing all guide lines at once, switching the measure
  and removing one, asking whether a piece is chosen.
- A second preview panel in a dock that is not on the page during a preview, a tone for AI drafts that no screen sends (the server's side stays), options
  of the planner's controls that nobody passes, a pointer note of the timeline that was only written, the convener's voice preload, four data marks, a
  default export, a slider's code in a stand-alone page.
- Checks that can never be the one to answer: for a window or a page in code that runs in a browser only, for a room outside its own list, for an index, a
  date or a number that the next line or the step before already turns away.

## How it was shown that nothing uses them

- Each name, class, test id and data mark was searched for in the whole repository: code, tests, tools, workflows and living notes.
- First commit: each of its 28 product files was built alone with the site's own bundler, before and after. All 28 are the same to the byte. The whole site was built too, at three points: after the first commit all 2,787 files are the same to the byte.
  After the second 25 of them differ, 14 style sheets and 11 scripts, together 14,351 bytes shorter.
- Style rules: the elements that a rule names were looked up, and the rules that win over it, with weight, order of loading and `!important`. Then the pages were drawn. 488 browser cases were started on the site as it was before: 54 were skipped, most of them because they need a database or the live
  site, and three stopped because they count the recorder's own connection. A page was kept, with its markup and its sheets, whenever it held an element that no
  page before it had: 1,101 pages, 1,098 of them with a sheet that changes; on 596 of these a rule that goes names an element. Each of the 1,098 was laid out
  twice, with the sheets of before and of after: at its own size, at four sizes from a phone to a large screen, twice with the print styles and once with the
  system's high-contrast colours. In 8,784 drawings 3.1 million places of elements and pieces of text were compared, and the picture of the first window dot by
  dot, without photographs, most icons and the site's own typefaces. **None differs.** As a control every twentieth page was moved by three dots: noticed in all
  440 drawings of the site's 55 pages among them. The elements that the rules name were also read as values, as they stand, hovered, focused and pressed: 57,928
  readings. Of this step's 132 selectors 89 name nothing on the kept pages, 28 give the same value without them, and 15 give another one that changes nothing that
  is seen: the command deck's first form (another sheet hides most of it), ten colours of the register that nothing reads, and "keep this together" for guest
  tables and cards on a screen, which only print obeys, where a print rule still says it. 32 of the 89 belong to parts that no kept page shows: 14 to the stock
  page, whose 20 cases were skipped, six to the ribbon, twelve to others; there only the reading of the rules stands. The state that was drawn holds the steps
  beside this one too (T-1135, T-1137, T-1138, T-1142). Two of the four parts of that run ended red for one reason: the check of the values took three steps of an
  animation that goes with T-1142 for selectors. Not looked at this way: movement, photographs, colours below the first window, and what the 3D canvas and the
  changed scripts draw.
- The time reader of the ribbon, the quiz, the convener, the hold's date and the diary's undo list gave the same answers before and after on 84,440 made-up
  inputs. The hold's date and the convener were given only what can reach them: a date that cannot be read is turned away when the server's answer is
  read, and nothing sends the convener an event it does not know. The other checks were followed by reading.
- None of the stores touched here is kept in the browser, so nothing that somebody saved changes its shape.

## Left in, and why

Of the 143 places that the reading named, 40 whole and a part of ten more:

- 27 need lines written anew, in the code, in a caller or in a test. The first two commits only take out.
- Four are called by tests that the reading did not name, or whose cases hold a rule: the hall's window bays, the event kind in the room's facts, a mark of
  the saving, the switch that gives the reset something to reset.
- The site's own safety net for people who asked for less motion, and the planner's twin of it: a style that the toolbox puts in could win.
- A guard on a list that is kept in the visitor's browser, and a comment that gives a reason after all.
- The record of where the generated furniture pictures came from: the pictures are still there.
- Four that could not be proved without a browser: a fade between two gradients, a spoken label, a hairline shadow, a rule against the blue mark while
  dragging.

Of the badge the case stays that says nobody sees the stand-in line: it is the owner's rule.

## Test cases

40 cases went with the code they called: 12 and 28. The rules beside them keep their tests: M and Escape for the measure, one tool at a time, nobody sees a
stand-in line.

Every removed line was read once more for a rule of something that stays and that nothing else held. One was found: the badge's case was the only one that
minimised the truth panel and looked whether it still keeps clear of what stands in its way. A new case holds that with the command deck. It fails when the
panel goes back to its first place on being minimised. The rail's two distances for putting a piece back (96 and 16 pixels), planned and never wired, went
with their file.

T-1135 left two numbers held less closely than before. One is the smallest floor area per guest at round tables (1.1 square metres), which decides whether
staff read tight or over capacity beside the estimate on a proposal: two checks here hold it again, from both sides. The other is the 80 milliseconds before
the note on a set of tables that does not fit. Its test belongs to the 3D parts, so the step after this one, T-1138, holds it again.

## Notes put right

The last commit changes only comments: the rail's own note and its test's, the caption of the resolving room, the hallkeeper's register, which has one
arrangement left, and the planner's smoked surface.

## Checked

On GitHub's machines, on the first four commits; the fifth changes only comments:

- `scripts/check.sh` passed: lint, the types, and the 483 test files that the change touches (11,381 cases passed, 14 are skipped there as before).
- the types of every package: passed.
- the site was built before, after the first commit and after the last; the four test files that read the built site passed (93 cases).

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`.

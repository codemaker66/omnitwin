# T-NNN: the note on a guest's chair is on the setup sheet's page, and no sheet with notes says that no need is recorded

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: T-1140 (live). Shared types, the web app and one shared rule of the PDF: no migration, no setting, no route.
- Source: left open by [T-1140](T-1140-a-note-stands-at-every-line-that-has-it.md), 29 December 2026.

## What was wrong, and what changes

The setup list counts a chair at a table in its table's line ("6ft Round Table with 10 chairs"). A note that the planner wrote on one such chair, for
example "Sesame allergy", therefore stood on the PDF of an approved sheet and nowhere on the page that the hall works from, nor on the page's own print.

- **Above the setup list stands "On chairs at the tables"**: each such note once, with its number and how many chairs have it. It stays there on every page
  of the list, under a search, among what remains, and in every category.
  More than three can be put away and brought back with one button; they are open at first, and stay as they were left until the sheet is opened again.
- **The number is the one on the printed sheet.** The PDF reads every run of spaces as one space before it numbers the notes; the page reads them by the same
  rule now, so two notes that differ only by their spaces are one note under one number on both.
- **The number stands beside its chair, and a line leads to the chair.** It never lies on its own chair nor on another that has a note, and on any other chair or
  number only where there is no room near. It stands on free floor, or else on a table's top. Its digits are 13 pixels on a phone, a tablet and a desk alike.
- **Pressed there, or found from the list, the chairs that have the note are filled in gold** with a firm outline, and the words stand under the plan in letters of
  16 pixels. No number moves when a note is looked for. On a phone the page turns to the plan for it: the keyboard, and with it a screen reader, goes to those
  words, and back to the button that was pressed when the checklist comes back. A line's own Locate does the same.
- **On a tablet and a desk the plan stays in view beside the checklist**, its words with it, where a sheet has such a note: ten notes make the checklist long, and
  the plan stood in the middle of a card as long as that. Without such a note it stands where it stood.
- **The page's own print** has the same list and the same numbers on its plan, placed for paper.
- A note is looked for instead of a line, never beside one.

A second fault, on the page, on the PDF and on the day's cover: "Keep in view" says what the event's details hold of access needs and allergies. Where they hold
none it said "None recorded on this sheet", also over a setup in which a chair's or a table's note is an allergy.

- **Where the event's details name no need and the setup has notes**, page and PDF say "None in the event's details. The setup has notes: read them too." Nothing here can
  tell which note is a need, so it does not say that one is.
- **The cover of the whole day** names such an event's room, with the time where that room has two: "Read the notes on the setup sheet for Saloon", under "Nothing entered".
- "None recorded on this sheet" stays where nobody wrote a note either.

## Left as it is

- An approved sheet does not say at which table a chair stands. The page does not guess it from the distance: the plan shows it.
- A chair with a line of its own has its note at that line, as before, and is not listed here.
- The notes of tables and of other furniture stand at their lines, without a number on the page's plan. The printed sheet counts them with the chairs' notes, so
  the numbers on the page can begin at 2 or leave one out.
- A sheet without a saved plan holds no single chairs, and has no such list.
- Where nearly every chair in a full hall has a note there is no room for a number beside each: some stand farther off, with a longer line, or over each other. The
  one that is looked for lies on top, and the list above the checklist finds it.
- On a phone a piece that is pressed on the plan turns the page to its line in the checklist, and the keyboard does not follow it there.
- What an approved sheet holds, its version and its code. Its PDF changes in the one sentence above. Paper that is already printed stays as it is.

## Checks

- Rule: two cases in `sheet-brief.test.ts` hold the numbers against the printed sheet's own, a chair with a line of its own among them, and two notes that differ by
  their spaces.
- Paper: one case in `hallkeeper-pdf-v2.test.ts` draws the PDF of a dinner whose notes were typed with several kinds of spaces, reads the numbers off its plan, and
  holds the page's numbers and chairs against them. The case that holds an approved sheet's PDF is as it was.
- Places: 55 cases in `chair-note-marks.test.ts`, on plans as wide as they are drawn at 320, 390, 768 and 1440 pixels: a round table of ten, a straight top table, the Grand
  Hall with eighteen tables, a chair in each corner, a hall with 120 notes. Each number is measured against the chairs, the tables and the other numbers.
- Page: 16 cases in `HallkeeperPage.chair-notes.test.tsx`: where the list stands and stays, each number's line against its own chair on the screen and in print, the size of
  the digits, that nothing moves when a note is looked for, where the keyboard goes and comes back to, the list put away, the plan in view.
- Browser: the setup sheet's phone story ("opens on the checklist, shows the plan on request…" in `e2e/hallkeeper.spec.ts`) finds one of two neighbours from its note on a
  phone and on a tablet: no number on its chair, digits and ground to press as large as said, the keyboard on the words and back on the button. No new case.
- The sentence: one case in `sheet-brief.test.ts` (a note on a line, on a guest's chair alone, a note of blanks, a sheet without its plan), two of the page
  (`KeepInView.test.tsx`, `HallkeeperPage.chair-notes.test.tsx`), one that prints the PDF with the setup on page 1 and on a page of its own, one of the day's cover, where
  six older cases now expect the added line.
- 77 mistakes put into the code by hand, one after the other: each turned a case red.
- The first part was played on hosted Linux machines as it stands: 1,176 cases of the web app, 244 of the API, 114 of the shared types, the browser cases of the setup
  sheet, and the 68 mistakes that belong to it. The sentence is to be played there before it goes live.

## Going back

A plain revert of this change alone, at any time. Nobody opens or ticks a real event's sheet on the live site to see it.

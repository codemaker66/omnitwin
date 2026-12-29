# T-NNN: what a table is dressed with stands on the setup sheet

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: none. Shared types, the sheet's lines, its PDF, the handoff pack and the hallkeeper's page: no migration, no setting, no route.
- Source: left open by the work on the notes of guests' chairs, 29 December 2026.

## What was wrong, and what changes

In the planner, staff give a table its linen and its place setting and type its chair style and its centrepiece. All four are kept with the table. None of them
stood on the setup sheet: not on the page, not on the PDF of a sheet or of a day, and not in the event's handoff pack. The crew that lays the tables was not told.

And the sheet ordered the wrong cloth. The hall's rule brings a black cloth for every 6ft round table and every poseur table, and it did so for tables that staff had
given white linen.

- **A line of the sheet says what its tables are dressed with**, under its name and before its notes: "White linen", "Black linen", "Dinner place setting", "Place
  setting: plates, cutlery and glasses", "Chairs: Chiavari gold", "Centrepiece: low white florals". Typed words stay as they were typed, without the blanks around them.
- **Each thing is said once for the whole line, and of which tables where only some have it**: by their names where each of those has one of its own ("Centrepiece:
  candelabra (Tables 1, 4)"), else by their number ("(2 of 8 tables)"). Where the paper puts tables from several parts of the room on one line, it counts them together.
- **No black cloth is ordered for a table with white linen.** For one with black linen it still is, and the line says "Black linen". Where nothing is chosen the rule stays
  as it was: the plan keeps "None" and "nothing chosen" alike.
- **It is a field of the line's own (`dressing`), not a part of its notes.** A note can be an allergy, so the sheet sends its reader to the notes; and a note is taken
  out when its time is up. A cloth asks for neither.
- **A change of the dressing alone makes a new version** when the layout is sent to the venue again. The hash of a layout without any dressing is what it was.
- **The handoff pack's set-up task says it**, before the notes, and goes on in a next task where one is not long enough. A mark that the floor has set on a table's task
  stays on it in the next pack while the table is dressed as it was, and is asked again when it is not.
- **The changes between two packs say "What the tables are dressed with has changed."** They do not repeat the words, because suppliers read the changes too. Against
  a sheet that says nothing of it they say that it can't be compared.
- The page's search finds a line by these words.
- An erasure takes a person's name out of these words as out of all others, on the approved sheet and in the pack.
- The words are made in one place, `packages/types/src/table-dressing.ts`, and so is the rule for which tables take linen and a place setting. The planner reads that rule
  from there now.

## Left as it is

- A sheet approved before this says nothing of it. It is served, printed and checked as it was, with its version, its code and its black cloths. Its layout, sent to the
  venue again, gets a new version that says it.
- No line orders a white cloth: the hall's own list counts white cloths for poseur tables alone.
- A table that comes with a cloth of its own ("Poseur Table (White)") has no words for its linen: its name says it.
- Trestles in a group keep what each of them was given. A run whose five trestles have all the same says it once; where one alone was given a centrepiece, the line says
  "(1 of 5 tables)" or that trestle's name.
- What is kept, and for how long: nothing new. The words go with the layout, as a table's name does.

## Checks

- Seen wrong first, against a PostgreSQL database: eight tables, six of them given white linen, and the sheet that the API served ordered eight black cloths and
  said nothing of any table. The cases for the lines, the hash, the PDF of a sheet and of a day, the pack and the page were red with the code of before as well.
- Rule: `table-dressing.test.ts`, 21 cases: each choice, a service by its parts, one that nobody knows, one left behind by an older plan, blanks, 40 and 80 letters,
  a piece that takes no linen, names and numbers of tables, the catalogue's own tables.
- Lines: white, black, nothing chosen, mixed on one line, with and without names, five trestles in a group (`manifest-generator-v2.test.ts`), and the same for a sheet that
  goes to the venue (`event-sheet-extractor.test.ts`). A layout with nothing on its tables has the hash that was written down before this.
- Paper: the words are read off the printed PDF (`hallkeeper-pdf-v2.test.ts`, `hallkeeper-day-pdf.test.ts`): under the name, before the notes, the longest that the planner
  takes, and ninety centrepieces on one line, which go on over the page. The prints of a wedding, a meeting, a long sheet, a supper and a bare one are the same picture as
  before, page for page.
- Pack: the set-up task and its marks, a text too long for one task, and what the changes say (`ops-compiler.test.ts`).
- PostgreSQL, on a throwaway database: the sheet served, printed and frozen; a change of the dressing alone, and the same plan sent again; a sheet approved before; a mark
  that stays on a task and one that is asked again; an erasure on the approved sheet and in the pack. 210 cases in ten suites, all passed.
- Page: the list, the search and the page's print (`HallkeeperWorkspace.test.tsx`, `HallkeeperPage.test.tsx`).
- Mistakes to put into the code by hand are written down, 63 of them, and none has been tried yet.
- The shared types compile. The type checks of the API, the web app and the browser tests, and lint, have not been run here.
- Not tried here: a browser, on a phone or at a desk, and a real printer.

## Going back

A plain revert of this change alone, at any time. A sheet frozen with the new field is read by the code before it: the field is left out there and the rest is the same. Its
layout, sent to the venue again, then gets a version without it.

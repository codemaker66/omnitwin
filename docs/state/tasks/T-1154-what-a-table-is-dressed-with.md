# T-1154: what a table is dressed with stands on the setup sheet

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: none. Shared types, the sheet's lines, its PDF, the handoff pack, the Day Board's changeover and the hallkeeper's page: no
  migration, no setting, no route.
- Source: left open by the work on the notes of guests' chairs, 29 December 2026.

## What was wrong, and what changes

In the planner, staff give a table its linen and its place setting and type its chair style and its centrepiece. All four are kept with the table. None of them
stood on the setup sheet: not on the page, not on the PDF of a sheet or of a day, and not in the event's handoff pack. The crew that lays the tables was not told.

And the sheet ordered the wrong cloth. The list of what comes with a table brings one cloth of a fixed colour, whatever staff had chosen for the table. On the live site
that is an ivory one for every 6ft round table and every trestle and none for a poseur table. In the project's own list, which new databases get and the cases below
read, it is a black one for every 6ft round and every poseur table and none for a trestle.

- **A line of the sheet says what its tables are dressed with**, under its name and before its notes: "White linen", "Black linen", "Dinner place setting", "Place
  setting: plates, cutlery and glasses", "Chairs: Chiavari gold", "Centrepiece: low white florals". Typed words stay as they were typed, without the blanks around them.
- **Each thing is said once for the whole line, and of which tables where only some have it**: by the names that they have of their own ("Centrepiece: candelabra
  (Tables 1, 4)", "(Tables 1, 4 and 1 more)"), else by their number ("(2 of 8 tables)"). The planner gives no table a name by itself; one that is named "8" and no more
  is said as "Table 8", or it would read as eight of them. "Name table" opens with the piece's own name filled in, and a table that is swapped for another kind keeps its name: one
  that only says what kind of piece it is counts as none, or "Chairs: Chiavari gold (6ft Round Table)" would read as if it meant them all. The paper puts tables from several parts
  of the room on one line, and there it also says where those stand that have no name: "(3 of 8 tables: North wall 3)". The page and the pack have a line for each part.
- **The cloth that was chosen is a line of its own**, to fetch, to lay and to tick, one for each such table: "White linen (6ft Round Table)", "Black linen (6ft Trestle
  Table)", and "White Poseur Table Linen", as the hall's own list calls that one. It is among what comes from the store, in the pack's pick list, its set-up tasks and
  its breakdown.
- **On paper every cloth comes before what lies on it**, also where one part of the room has another cloth than the next. A sheet that says nothing of its tables prints in
  the order it had.
- **No table has two cloths.** The list's own cloth stands where nothing is chosen: the plan keeps "None" and "nothing chosen" alike. For a table with linen it is the
  chosen one where it has that colour, and gives way where it has another: an ivory cloth to a white or a black one, a black cloth to a white one.
- **The changeover on the Day Board knows them.** Between two bookings it lists the cloths of each colour to clear and to lay, and "Tables with a dinner place setting:
  clear 8, lay 8", "Tables with the centrepiece candelabra: clear 8". A chair style stands by itself with its two numbers,
  "8 before, 10 next": it is words on a table, so nobody can say from it which chairs change tables.
- **It is a field of the line's own (`dressing`), not a part of its notes.** A note can be an allergy, so the sheet sends its reader to the notes; and a note is taken
  out when its time is up. A cloth asks for neither.
- **A change of the dressing alone makes a new version** when the layout is sent to the venue again. The hash of a layout without any dressing is what it was.
- **The handoff pack's set-up task says it**, before the notes, and goes on in a next task where one is not long enough. A mark that the floor has set on a table's task
  stays on it in the next pack while the table is dressed as it was, and is asked again when it is not. So is the mark on a cloth that goes to another named table.
- **A centrepiece asks for the decor supplier's line in the pack**, also where the plan holds nothing else that is decor. Other centrepieces, or the same ones on other
  tables or in another part of the room, start that line again.
- **The changes between two packs say "What the tables are dressed with has changed."** They compare the tables by their names and, where they have none, by the parts of
  the room. They do not repeat the words, because suppliers read the changes too. Against a sheet that says nothing of it they say so, and that it can't be compared.
  Nobody meets either sentence yet: an approved layout can't be sent again, so no layout gets a second approved version to compare with.
- The page's search finds a line by these words.
- An erasure takes a person's name out of these words as out of all others, on the approved sheet and in the pack.
- The words are made in one place, `packages/types/src/table-dressing.ts`, and so is the rule for which tables take linen and a place setting. The planner reads that rule
  from there now.

## Left as it is

- A sheet approved before this stays as it is: served, printed and checked as it was, with its version, its code and its cloths. It cannot be renewed: an approved
  layout can only be archived. The crew of such an event has to be told by hand. Looked up on 30 December 2026, before the release: there is none.
- A layout that was sent before this and waits for its approval waits with a version that orders the list's cloths, and approval keeps the version that waits. Withdrawn and
  sent again before anybody approves it, it gets a new version with its own cloths. On that day none was waiting.
- What else the list brings stays: on the live site a runner, a table number, candles and flowers for every 6ft round table, and a runner for every trestle, though nobody
  chose them. A centrepiece that staff typed stands beside those flowers. The project's own list has had none of them since September; taking them out of the live one is a
  change of the venue's data, and the owner's to decide.
- The name of a cloth's line says what was asked for, not an article of the store. The hall's list of 5 September 2026 counts white cloths for poseur tables alone, ten of
  them; it gives no number of white round ones and none for trestles.
- A tick stays on a table's line when its place setting, its chairs or its centrepiece change on a plan that nobody has approved, as it does when a note changes. A cloth
  has a line of its own, and so a tick of its own.
- An erasure of a person called White also takes that word out of "White linen", on the lines and in the cloths' names of that event's sheet.
- A sheet from before says nothing of its tables' place settings and centrepieces. A changeover from it lists none of them to clear, a changeover to it none to lay, and
  either way the card repeats that sheet's cloths. The crew that is told by hand which tables are white needs telling that too, for the day before and the day after.
- A board that was opened before the new version is there says a chair style as "clear 8, lay 10" until it is loaded anew.
- On the paper's plan nothing marks which of several tables without names has the centrepiece; the line says in which part of the room.
- A table that comes with a cloth of its own ("Poseur Table (White)") has no words for its linen: its name says it.
- Trestles in a group keep what each of them was given. A run whose five trestles have all the same says it once; where one alone was given a centrepiece, the line says
  "(1 of 5 tables)" or that trestle's name.
- What is kept, and for how long: nothing new. The words go with the layout, as a table's name does.

## Checks

- Seen wrong first, against a PostgreSQL database: eight tables, six of them given white linen, and the sheet that the API served ordered eight black cloths and
  said nothing of any table. The cases for the lines, the hash, the PDF of a sheet and of a day, the pack and the page were red with the code of before as well.
- The cloth's own line, the changeover, the parts of the room, the decor supplier's line and the pack's comparison: the cases for each were red before its rule was
  written. Those that read the parts of the room off the paper were written after it, and were not seen red.
- Rule: `table-dressing.test.ts`, 32 cases: each choice, a service by its parts, one that nobody knows, one left behind by an older plan, blanks, 40 and 80 letters,
  a piece that takes no linen, names, numbers and parts of the room, what a cloth is called, the catalogue's own tables.
- Lines: white, black, nothing chosen, mixed on one line, with and without names, a table without a rule, five trestles in a group (`manifest-generator-v2.test.ts`), and
  the same for a sheet that goes to the venue (`hallkeeper-long-notes-postgres.test.ts`). A layout with nothing on its tables has the hash that was written down before this
  (`event-sheet-extractor.test.ts`).
- Changeover: white to white, black to white and back, one layout for two bookings, a centrepiece alone, a place setting alone, chairs alike and unlike, a room whose tables
  nobody dressed (`changeover.test.ts`, `DayBoardChangeover.test.tsx`).
- Paper: the words are read off the printed PDF (`hallkeeper-pdf-v2.test.ts`, `hallkeeper-day-pdf.test.ts`): under the name, before the notes, the longest that the planner
  takes, all seven parts of the room, and ninety centrepieces on one line, which go on over the page. A wedding with flowers on some of its unnamed tables has as many pages
  as without. The order of the cloths (`sheet-brief.test.ts`) was seen wrong first, and so was a table named with a number alone. The prints of a wedding, a meeting, a long sheet, a supper and a bare one are the same picture as before, page for page.
- Pack: the set-up task and its marks, a text too long for one task, the decor supplier's line, and what the changes say (`ops-compiler.test.ts`).
- PostgreSQL, on a throwaway database: the sheet served, printed and frozen, with white, black and mixed linen; a change of the dressing alone, and the same plan sent
  again; a sheet approved before; a layout that waits with an older version, withdrawn and sent again; the changeover of two bookings; marks that stay on a task and marks
  that are asked again; an erasure on the approved sheet and in the pack. 337 cases in fifteen suites, in Linux; and 126 more in seven other suites that send a plan or
  submit a layout, on a PC.
- Page: the list, the search and the page's print (`HallkeeperWorkspace.test.tsx`, `HallkeeperPage.test.tsx`).
- Mistakes put into the code by hand: 118, one at a time. All but one were caught at once. The one that was not (a table that the venue's own list does not name gets no cloth) has a check
  now, and is caught by it.
- Browser, in Linux with made-up answers: the sheet of four dinners at 320, 390 and 1440 pixels, the page's print, and the changeover of three pairs of bookings at 390 and
  1440; and the browser stories that open a setup sheet or the Day Board.
- Joined with the notes of guests' chairs (T-1153), which this change stands on: all of that in one run in Linux, with 157 cases of the shared types, 593 of the API, 1,340 of
  the site and 125 browser stories, and 175 mistakes put in by hand, those of both changes, each caught. The order of the cloths, the table named with a number and the table that
  kept its suggested name came after it, each seen wrong first, with twelve more mistakes, on a PC: 141 cases of the shared types, 480 of the API and, before the last of the three, 411 of the site.
- Types and lint, in Linux: clean.
- Not tried here: a real phone and a real printer.

## Going back

A plain revert of this change alone, until another one that changes the same files is live. A sheet frozen with the new field is read by the code before it: the field is left out there and the rest is the same. A
layout that is not approved yet, sent to the venue again, then gets a version without it.

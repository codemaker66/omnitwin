# T-1175: a name typed on a chair in a row leads to that chair on the setup sheet, and no need hides among the names

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: T-1153 and T-1154 (live), T-1166 and T-1173 (the same page). Shared types, the web app, the PDF of a sheet and of a day, and the handoff pack: no migration, no setting, no route.
- Source: left open by [T-1153](T-1153-a-chairs-note-is-on-the-page.md) and [T-1154](T-1154-what-a-table-is-dressed-with.md), 30 December 2026.

## What was wrong, and what changes

A planner can type a name on any single chair. At a table it stands on the setup sheet since T-1153. A chair that stands in a row, for a recital or a ceremony, has one line for the whole
row, "40 × Chiavari Wedding Chair". There its name stood among the line's places in small letters, as "Mrs Brown, wheelchair" or "Gregor Murray", and nothing said which of the forty it was. The
page's own print did not have it at all.

- **Each name on a chair has a number, and the number stands beside its chair on the plan**, on the page, on the page's print and on the PDF, wherever the chair stands.
- **With a note, the name goes before it**: "Mrs Brown: Uses a wheelchair", in the line's notes as well.
- **Notes and names are two lists**: "Notes on chairs" and "Names on chairs". A hall can have a name on every seat. So the notes come first and have the first numbers. On the page more than three names are
  folded until somebody asks for them, and their numbers with them; a name that is looked for from its list stands on the plan. On paper the names are one run of text, "Names on chairs: 2 Gregor Murray · 3 Isla
  Fraser", as wide as its line, with their numbers on the chairs of the plan without a ring. No name is torn between two lines.
- **The list that is folded says why somebody should read it**: "A need can be typed as a name. Read these too." A search finds a guest in it by name.
- **In a full hall the numbers stand on the chairs.** Beside them they would lie over each other: from thirteen names on, on the page as on paper, a number stands on its own chair. Where two would touch, as those of a couple
  or of a guest beside one with a note, one stands on the nearest free floor, with a line to its chair. Where there is none, its place is said in words beside the name: "16 Mr Brown (right of 1)". On the screen the pin beside a name shows its chair.
- **A need typed as a name is a note.** "Mrs Brown, wheelchair", "Anna GF", "Leo high-chair" and "♿ Anna" stand among the notes. The rule asks whether the words are surely a name and no more: every word has a capital letter like a name, or is a
  particle ("de", "van"), a title or an initial, and none is on the list of needs. Anything else is a note, and "Vegan Jones" stands among the notes too. A need that reads as a surname ("Tom Walker") cannot be told from one: it has its number and stands in the list of names.
- **Once the venue has replaced a chair's note at its line, the old words are nowhere**: list, plan and print say "This note was changed after the plan was approved. Read it at its line.", as the PDF did.
- **What is nobody's words is left out**: the name of the chair's model, also of the model that it was swapped from. A seat's place in a row ("12", "B7", "Row C 12") says nothing of a guest and gets no number; it stays among the line's places. At a table,
  where a chair has no line, only a bare number or letter, "Seat 4" and "Chair 11" are left out: "GF 1" is a note there, and in a row as well.
- **A table that kept its model's name is not told from the others by it.** The places of a line no longer say "Perimeter · 6ft Round Table".
- **The page's own print has the tables' names** at their line, as the PDF has.
- **A door that somebody named without a time is said**: "No time given for: Side door, ramp." No line of the day could show it.
- **The sign for a wheelchair is printed as the word**: the sheet's letters have no such sign, and paper showed an empty box.
- **The handoff pack counts notes and names apart**: "Read the notes on 3 guests' chairs", and "It has a name on 2 more as well." With a name on every seat one number would hide how many notes there are to read.
- With nothing in "Brief & contacts" the page says which boxes it means: "No instructions, load-in notes, deadlines or day-of contact entered."

## Left as it is

- **A name typed on a chair stays as long as the layout does, also where it is a need.** A note goes when its time is up. To take such names out with the notes is a promise about people's records, and is asked for apart.
- What the venue has written at a line since the approval stands as it is written, and the chair's name stays among the places.
- What the planner shows, and what it offers as a name.
- An approved sheet, its version and its code. Its PDF changes in what is said above.
- A handoff pack made before this stays as it is. The next one made for an event with anything typed on a chair has the new sentence, and that one task is asked again there, also where nothing else has changed.

## Checks

- Rule: `sheet-brief.test.ts`, "a chair in a row…": the name before the note, a need typed as a name, a name on every seat with one allergy, the model's name, a seat's place, a code at a table, the venue's own note, chair covers. `chair-words.test.ts`: which words are a name and no more, with more than a hundred needs as people type them. `chair-places.test.ts`: the words that lead to a chair.
- Paper: `hallkeeper-pdf-v2.test.ts` prints rooms with chairs as near to each other as they really stand: a recital of forty and one of 120 with a name on every seat, twelve couples of whom four have a need, and a dinner for 150 with a name on every seat. Every chair with words is led to by its number, by a line or by its place in words, and no two numbers touch.
- Page: `chair-note-marks.test.ts`: a recital of 120 with a name on every seat: each number on its own chair or beside it with a line, none touching another, none left out that has room, and the words for each that is; twelve and thirteen names; a name that is looked for. `HallkeeperPage.chair-notes.test.tsx`: the two lists, the names folded, looked for and searched, a note that the venue has replaced, the plan's numbers, the line's words, the page's print.
- Pack: `ops-compiler.test.ts`, with notes, with names, with both and with none.

## Going back

A plain revert of this change alone, until another one that changes the same files is live. Nothing is stored. Nobody opens or ticks a real event's sheet on the live site to see it.

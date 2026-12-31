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
- **In a full hall the numbers stand on the chairs.** Beside them they would lie over each other: from thirteen names on, on the page as on paper, a number stands on its own chair. Where two would touch one is left out,
  and the caption then says that names are numbered from the left, row by row from the top. The name that is looked for from its list stands beside its chair, with a line to it.
- **A need typed as a name is a note.** "Mrs Brown, wheelchair", "Anna no nuts" and "♿ Anna" stand among the notes: a sign, a figure or one of a list of words says more than who sits there. The rule can miss a word that
  nobody thought of. Such a name still has its number, and stands in the list of names.
- **What is nobody's words is left out**: the name of the chair's model, also of the model that it was swapped from. A seat's place ("12", "B7", "Row C 12") says nothing of a guest and gets no number; it stays among the line's places.
- **A table that kept its model's name is not told from the others by it.** The places of a line no longer say "Perimeter · 6ft Round Table".
- **The page's own print has the tables' names** at their line, as the PDF has.
- **A door that somebody named without a time is said**: "No time given for: Side door, ramp." No line of the day could show it.
- **The sign for a wheelchair is printed as the word**: the sheet's letters have no such sign, and paper showed an empty box.
- **The handoff pack counts notes and names apart**: "Read the notes on 3 guests' chairs", and "It has a name on 2 more as well." With a name on every seat one number would hide how many notes there are to read.
- With nothing in "Brief & contacts" the page says which boxes it means: "No instructions, load-in notes, deadlines or day-of contact entered."

## Left as it is

- **A name typed on a chair stays as long as the layout does, also where it is a need.** A note goes when its time is up. To take such names out with the notes is a promise about people's records, and is asked for apart.
- What the venue has written at a line since the approval stands as it is written. A chair's note that it replaced is not said again; the chair's name stays among the places.
- What the planner shows, and what it offers as a name.
- An approved sheet, its version and its code. Its PDF changes in what is said above.
- A handoff pack made before this stays as it is. The next one made for the event has the new sentence, and where names were not counted before, that task is asked again.

## Checks

- Rule: `sheet-brief.test.ts`, "a chair in a row…": the name before the note, a need typed as a name, a name on every seat with one allergy, the model's name, a seat's place, the venue's own note, chair covers, and which words are a name and no more.
- Paper: `hallkeeper-pdf-v2.test.ts` prints a recital of forty and one of 120 with a name on every seat: each name once and whole on its line, the one need first and in a ring, all names on one page, no two numbers on the plan that touch, and the caption that says what the numbers are and how to count on.
- Page: `chair-note-marks.test.ts`: a recital of 120 with a name on every seat: each number on its own chair, none touching another, none left out that has room; twelve and thirteen names; a name that is looked for. `HallkeeperPage.chair-notes.test.tsx`: the two lists, the names folded and looked for, the plan's numbers with them, the line's words, the page's print.
- Pack: `ops-compiler.test.ts`, with notes, with names, with both and with none.

## Going back

A plain revert of this change alone, until another one that changes the same files is live. Nothing is stored. Nobody opens or ticks a real event's sheet on the live site to see it.

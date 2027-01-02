# T-1175: a name typed on a chair leads to that chair on the setup sheet, and the needs that are known stand before the names

- Status: In progress.
- Impact: 4. Effort: small. Dependencies: T-1153 and T-1154 (live), T-1166 and T-1173 (the same page). Shared types, the web app, the PDF of a sheet and of a day, and the handoff pack: no migration,
  no setting, no route.
- Source: left open by [T-1153](T-1153-a-chairs-note-is-on-the-page.md) and [T-1154](T-1154-what-a-table-is-dressed-with.md), 30 December 2026.

## What whoever sets the room is shown

A planner can type a name on any single chair, and a chair that stands in a row, for a recital or a ceremony, has one line for the whole row, "40 × Chiavari Wedding Chair". Whoever sets the room has
to find at once the chair with the nut allergy and the place for the wheelchair, and then, if they need it, whose chair is whose. The page, its print and the PDF lead there, and the handoff pack says
that there is something to read.

- **The plan leads to every chair that somebody has to act on**, by a number, on the page, on the page's print and on the PDF: the notes in a ring, and words that may be more than a name without one.
- **Every name has a number too, and it stands at its own chair.** Up to twelve names have theirs on the sheet's plan, among the notes. With more of them a hundred small numbers would hide the seven that
  matter there, so they have a **seating plan** (below).
- **With a note, the name goes before it**: "Mrs Brown: Uses a wheelchair", in the line's notes as well.
- **What is typed on chairs is read in three lists, and the numbers run through them in that order.** So an allergy that somebody noted, or typed in words that the sheet knows, comes before every name
  in any hall, and is number 1 where it is the only note.
  1. *Notes on chairs*: what was typed as a note, and a name with a known need in it.
  2. *Words on chairs that may be more than a name*: "Speaker 1", "Anna + 1", a word in capitals that nobody knows. Over them stands "Read each one: it can ask for something."
  3. *Names on chairs*. Over them stands "A need can be typed as a name. Read these too.", on the page, on paper and in the handoff pack.
- On the page more than three of the second or the third list are folded until somebody asks for them, and their numbers with them. The notes stand open. On paper each of the two has a heading with how
  many there are, after the setup's lines. No name is torn between two lines.
- **The seating plan** is printed after the setup, with the PDF and with the page's own print: the room as large as the paper allows, turned a quarter where that makes it larger, which is said under it.
  Every chair with words on it has its number, and the lists stand after it by the same numbers. So whoever lays the place cards reads "57 Jane Smith" and finds 57 in the room, or stands at a chair and
  reads who sits there.
  - *No row, table or seat is worked out from where the chairs stand.* A chair that is drawn back from its table, pushed out of its row, turned, or put where no other stands keeps its own number, and nobody
    else's changes. The plan does not hold who sits at which table, and the sheet says nothing of it.
  - The names are numbered table by table, clockwise from the north, tables by their own numbers, then the chairs without a table as the plan is read. That is an order and no more: numbers that follow each
    other are near each other.
  - On the screen a list of more than three is folded, and a name that is pressed shows its number at its chair. A search leaves whom it finds.
- The second list keeps its numbers on the sheet's plan up to twenty chairs: with more they lie over each other, and then they stand on the seating plan as well.
- **The PDF has the seating plan also where page 1's plan has no room for one number**, as where needs stand beside names in three close rows. Page 1 says that it is there.
- **On the seating plan a number never stands on another guest's chair that has words of its own, and no line runs over the middle of one.** On the small plan of page 1 that is so for every chair whose
  number is on it. Where that is the only room left, the number is on the seating plan alone.
- **A table's number takes the corner that leaves the guests at it room for theirs.**
- **On the PDF a note's ring says which chair it is, in every room.** It stands at the corner of its chair only where it touches no other chair, and else in the middle of its chair. The plan of a small
  room is drawn larger, so that a ring at a corner would stand between two chairs at a table in the Saloon or the Robert Adam Room, and nothing would say which of the two has the allergy. No two rings
  touch: of a family of four side by side, each with a need, two have the ring on the chair and two at the end of a line from it. The caption says so where there is one: "A line leads from a number to
  its chair."
- **All other numbers stand without a ring**, on the PDF on their chair, on the page beside it with a line. Where two would touch on paper, one stands on the nearest free floor, with a line to its
  chair.
- **On paper the words of the fewest chairs have the first choice of room**: one guest's allergy stands at her chair before "Reserved" on thirty, and before "Vegetarian" beside thirty names. Where a
  number has no room on the seating plan either, the words under it say which, and that the pin beside the words on the screen shows where they are.
- **The page's plan has the tables' numbers** in the middle of the tables, on the screen and on its print. A name that is too long for its table is left out there.
- **A letter that the PDF cannot print** (Chinese, Arabic, a sign) is an empty box, and one sentence says so and that the page on the screen has the words. A number beside Arabic or Hebrew letters stands
  by itself, so that 12 is not read as 21.
- **What is read as a need** (`packages/types/src/chair-words.ts`): some four hundred words and beginnings of words, for what somebody eats, how they move, see, hear and are, for children, and for
  what is asked of the chair, in English and in the words of ten other languages that a guest is likely to use. Accents do not count, nor whether it is one or several, nor which letters are capitals.
  Seventeen of them are known with one slip of the finger as well: "weelchair", "coliac", "vegaterian", "penuts".
- **What is read as a name**: "Jane Smith", "J.Smith", "Smith, Jane", "SMITH, Jane", "Jane SMITH", "12. Jane Smith", "Jane Smith (Acme)", with or without a title. "MS" before a name is a title, and behind one,
  or alone, multiple sclerosis. "jane smith" is a name in a hall where at least half of the chairs were typed so. A need that is a common surname as well is read as one where a surname stands: "Tom
  Walker", "Mr Lamb". "Janet Frame" is left to be read, and so are "Dizzy Reid", "Anna Falls" and "Haram Kim": by itself each of the three is a need.
- **What the rule cannot do.** A need that is on none of the lists and is written like a name stands among the names, which is why the sentence stands over them. The rule was measured against 5,671
  first and family names from some sixty countries, put together by hand for the test (`names-of-many-countries.ts`): behind a first name two of them are taken for a need, Hallal and Kosher, 26 are
  left to be read, and none is taken for one by a slip. "Gulten" is read as the name that it is in Turkey, one slip from "gluten".
- **A search finds a guest in all three lists**, without the accent, with two spaces, with the surname first. Under the search field stands whom it found on the chairs, "Found on chairs: 1 note, 2
  names.", or "No chair has these words on it.", and a screen reader is told. A long list is left with those that were found; no note goes away under a search, and those that were found are marked.
- **Once the venue has replaced a chair's note at its line, the old words are nowhere**: list, plan, print and PDF say "This note was changed after the plan was approved. Read it at its line." The
  guest's name stays before it, under its number.
- **What is nobody's words is left out**: the name of the chair's model, also of the model that it was swapped from, and "Erased", alone or with a title, which stands where a name was removed. A
  seat's place in a row ("12", "B7", "Row C 12") says nothing of a guest and gets no number; it stays among the line's places. At a table, where a chair has no line, only a bare number or letter,
  "Seat 4" and "Chair 11" are left out: "GF 1" is a note there, and in a row as well.
- **A table that kept its model's name is not told from the others by it.** The places of a line do not say "Perimeter · 6ft Round Table".
- **The page's own print has the tables' names** at their line, as the PDF has.
- **A door that somebody named without a time is said**: "No time given for: Side door, ramp." The day's own lines have a place only for what has a time.
- **The sign for a wheelchair is printed as the word**: the sheet's letters have no such sign.
- **The handoff pack counts the three apart**: "Read the notes on 3 guests' chairs", "It has words that may be more than a name on 1 more." and "It has a name on 2 more as well." With a name on every
  seat one number would hide how many notes there are to read.
- With nothing in "Brief & contacts" the page says which boxes it means: "No instructions, load-in notes, deadlines or day-of contact entered."

## Left as it is

- **A name typed on a chair stays as long as the layout does, also where it is a need.** A note goes when its time is up. To take such names out with the notes is a promise about people's records, and
  is asked for apart.
- What the venue has written at a line since the approval stands as it is written, and the chair's name stays among the places.
- What the planner shows, and what it offers as a name. What was typed is never changed, and nothing of how it was read is stored: a sheet that was approved before is read the same way.
- An approved sheet, its version and its code. Its PDF changes in what is said above. **A sheet that was printed before has other numbers on its plan than the same sheet printed after**, and two people
  with one of each would speak of different chairs. So this goes live on a day without an event.
- A handoff pack made before this stays as it is. The next one made for an event with anything typed on a chair has the new sentence, and that one task is asked again there, also where nothing else
  has changed.

## Checks

- Rule: `chair-words.test.ts`: more than four hundred needs behind a name, as written, with capitals, in capitals, behind a comma and in brackets; thirteen ways to write a guest list, each with a need
  among them; the names of many countries; slips; what is left of a name that was removed. `sheet-brief.test.ts`, "a chair in a row…": the order of the three, one allergy as number 1 in halls that are
  typed in five ways, the name before the note, the model's name, a seat's place, a code at a table, the venue's own note, chair covers.
- Numbers: `plan-numbers.test.ts` has a full hall of 198 chairs as close as they are ever set, and forty halls, rows in three blocks or round tables, in which one chair in five or more was moved up to
  0.6 m and one piece in ten turned. It reads the seating plan as somebody with the paper does: from a number, along its line or straight down, to a chair, and there to the words typed on it. On the sheet's
  own small plan it asks of families, rows and blocks that no two numbers touch, that no line runs over a number or over another guest's chair, that no ring without a line lies between two chairs, and
  that none is lost without being told. The Saloon and the Robert Adam Room are among them, at the size that they are printed.
- Paper: `hallkeeper-pdf-v2.test.ts` prints rooms with chairs as near to each other as they really stand and reads the drawing back: the chair nearest to every ring is its own, or a line leads to it from
  its chair; no two rings touch, and no two other numbers; every chair with words has its number on the seating plan, and every number its words in the lists after it. Among thirty and sixty chairs with the
  same words the one allergy has its number at its chair. No line prints over another.
- Page: `chair-note-marks.test.ts` for the numbers' places, `table-names.test.ts` for the tables' numbers. `HallkeeperPage.chair-notes.test.tsx`: the three lists, folded, looked for and searched, twelve
  and thirteen names, the seating plan on its print, the number of a chosen chair, a note that the venue has replaced, the plan's numbers, the line's words.
- Pack: `ops-compiler.test.ts`, with notes, with names, with words that may be more, with all of them and with none.

## Going back

A plain revert of this change alone, until another one that changes the same files is live. Nothing is stored. Nobody opens or ticks a real event's sheet on the live site to see it.

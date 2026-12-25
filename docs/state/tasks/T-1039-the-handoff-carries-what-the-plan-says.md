# T-1039: the hallkeeper's handoff pack carries long instructions whole, and an older plan's chairs

- Status: built on 23 December 2026, not merged, not deployed.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: points of the December 2026 review of the Event Day board and the handoff pack, each read again against master
  `7346bfcf8` before any change.

## What was wrong

- **A long instruction stopped before its end.** Every text of a pack was cut at 3,800 characters and ended in "...". A
  setup task joins the notes of all the pieces in its row, and the event document (BEO) joins the special instructions
  (up to 4,000 characters) and the client's notes (as many again) with its own lines. The last note, or the end of the
  instructions, was on the approved sheet and not in the pack. With long instructions the client's notes and the
  document's own review note after them were cut off too. Neither is on the sheet: the client's notes come with the
  request for the pack, and no page sends any today.
- **Chairs at tables were missing from the pick list of an older plan.** A plan approved before 6 September 2026 was
  frozen without its floor plan. Its chairs at tables stand only in the table's name ("Round Table with 8 chairs"), and
  the pack counted the tables and not the chairs. The sheet's own store list has counted them since.
- **Chiavari chairs asked for a technical supplier** where they stood in rows of their own. The search for technical
  items looked for "av" anywhere in a name, and found it in "Chiavari".

## What it does now (`packages/api/src/services/ops-compiler.ts`)

- **Long notes go on in the next setup task.** The first task says "Its notes go on in the next task."; the next one is
  named "Set 12 x Round Table: more notes (2 of 2)" and says that it is about the same pieces, not more of them. The
  text is parted between two pieces' notes where it can be, else between lines, sentences or words. Nothing is left out.
- **Long special instructions and client's notes go on in tasks of their own**, before the first piece is set: "Read the
  rest of the special instructions (2 of 2)". The event document holds as much of both as fits, says "(the rest is in the
  setup tasks)", and always keeps its review note and digest.
- **Such a task is a setup task like any other.** It is on the Event Day board, it is ticked, it counts in the board's
  progress, and its mark goes with it to a new pack while its words and its row stay the same (T-932). A row's further
  notes stand after "Notes: ", where the nightly removal of piece notes finds them.
- **An older plan's chairs are on the pick list** as "Chairs for the tables", the store list's own name for chairs whose
  model was not recorded, and in the breakdown. The comparison with an earlier plan still says that chairs at tables can't
  be compared with a plan frozen before that day.
- **"av" is looked for as a word of its own.** The other technical words are looked for as before.

No answer changes its shape, no text is longer than an open page or an earlier API accepts, and there is no migration.
A pack that already stands is not rewritten: the next compile of the same approved plan makes a new pack where the plan
has a long text, is an older one with chairs at tables, or has Chiavari chairs and nothing technical. The floor's marks go
with it on every line that reads the same. A row whose notes now go on in a further task, the breakdown of a kind of
table that had chairs at it in an older plan, and the catering line start again, and a technical supplier line with
nothing technical behind it is gone. Marks on these stay on the earlier pack.

## Tests

- `packages/api/src/__tests__/ops-compiler.test.ts`: nine long notes to the last word; long special instructions and
  client's notes together; one long and one short; one long and none of the other; one of about half the room beside a
  long one; two that fill the document's room, and one character more; where a text is parted; the older
  plan's chairs; the technical supplier.
- `packages/api/src/__tests__/ops-handoff-recompile-postgres.test.ts`: the marks on both kinds of further task, on
  PostgreSQL, over the same plan, a newly approved one, and one with a word changed.
- The browser suite's stored picture of the pack's page (`desktop-ops-handoff-ready`, Linux) was renewed on GitHub's
  runner (run 51547507438). The one difference is the pack's number above the title, which came with T-1035.

## Left open

- The pack still leaves out, among other things, a note on a chair set at a table, the accessibility needs, the door
  times, the deadlines and the day-of contact, and does not say so. They are on the approved sheet; one approved before
  18 October 2026 has no note on such a chair either.
- In an older plan two tables that stood in one group each carry the whole group's chairs in their name, so the pick list
  counts those chairs once per table. A chair that stood with no table is counted twice in the totals of a plan frozen
  before 18 October 2026. The sheet's own store list has the same two limits.
- The next pack of a plan named above is a new one, so an open supplier pass made from the earlier one says that the
  venue's plan changed, though only the pack's wording did.
- The pack's words still go through the rule for public claims, also where only staff read them ("fire approved" in a
  note is reworded). A layout's owner may read a pack bound to no event, so the rule stays until who may read it is
  decided.
- Starting an event's mission copies the words of every task, so the rest of a long text is copied there too. The removal
  of a person's details leaves those copies to be read by hand.
- A name that falls exactly where a text is parted at a space would be in two tasks. The removal of a person's details
  looks for the name in one text.
- A text whose own words hold " Notes: " and that goes on in a task to read is cut there by the nightly removal of piece
  notes, after the event. The plan keeps the special instructions; nothing else keeps the client's notes.
- Where a long text is parted depends on the room the document's other lines leave, so a mark on a task to read can start
  again though no word of the text changed. It stays when only the first part changed and the text is parted at the same
  words.

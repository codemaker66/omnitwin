# T-1140: a note stands at every line that has it

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: none. The setup sheet's PDF only: no migration, no setting, no new route and no new words.
- Source: a reading of printed setup sheets, 28 December 2026.

## What was wrong, and what changes

On the setup sheet's PDF a note was printed once, at the first line that had it. Where two kinds of table had a note in the same words, for example
"Nut allergy at this table", the second one's line stood there without it, and read as a table with no allergy. Only a small number on the plan still
pointed to it.

- Every line of the setup prints its own notes, whoever else's have the same words: two kinds of table, two parts of the room, two steps, the chairs.
- The number beside the note is the one that its pieces wear on the plan, the same number at every line.
- One line that gathers the same item from several parts of the room still says a note once.
- Linen and other accessories take over the notes of the pieces they go on. Their line leaves out what a line of the same part of the room says for it, so a
  table's note is still not printed a second time at its own linen.
- A short setup stands on page 1 and has no line for the chairs. The note on a guest's chair is then listed under "Notes on the plan", with its number, also
  where a table's line has the same words. Before, it stood nowhere but as a number on the plan. An approved sheet does not hold which table a chair stands
  at, so it cannot stand at that table's line.
- Two notes that differ only by a space are printed once at a line, not twice.
- The whole day as one PDF draws its sheets with the same code, so it changes with them. The page on a phone and the browser's own print have the note of
  every table and loose piece at its line already, and are as they were.

## Left as it is

- What an approved sheet holds, its version, its code and the answer to that code. A sheet printed anew from the same approval has the notes at every line;
  paper that is already printed stays as it is.
- A sheet in which no two pieces have a note in the same words prints as before.
- The page on a phone and the browser's own print do not show the note of a chair at a table: such a chair has no line there. The PDF has it. That is a
  change to the page, to be made by itself.

## Checks

- Rule: seven new cases in `sheet-brief.test.ts` (two kinds of table in one part of the room, in two and in two steps; a line gathered from two parts; the same
  words twice at one line; tables and chairs; linen; accessories whose own piece says nothing; chairs in two steps). Paper: seven new cases in
  `hallkeeper-pdf-v2.test.ts` print a dinner, two suppers short enough for page 1, one of them with a guest's chair that has another table's words, and a full
  wedding with one long note at every line, and read them back. Four of the first and six of the second are red with the code of before; the seventh holds
  that a guest's note that nobody else has is said once.
- Sixteen mistakes put into the code by hand, one after the other: each turned a case red.
- 600 rooms laid by chance, each printed with a short and with a long brief, with notes on tables, loose pieces and chairs: every noted piece's words are
  read on the paper.
- A short setup that gains a line can go over from page 1 to its own page. The chairs have a line there, which says the note.
- Printed and looked at, in colour and in black and white, before and after: the dinner, the suppers, the full wedding (every page is the same picture as before)
  and the wedding with a long note everywhere, which runs to a fourth page and loses nothing.
- Not tried: a real printer.

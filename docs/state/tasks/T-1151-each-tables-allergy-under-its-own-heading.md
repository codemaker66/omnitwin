# T-1151: each table's allergy under its own heading

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: none. The setup sheet's PDF only: no migration, no setting, no new route and no new words.
- Source: a reading of printed setup sheets, 28 December 2026.

## What was wrong, and what changes

Under "Keep in view" the setup sheet's PDF sets a table's name in bold over its allergy or access need. It took a note apart at full stops only. Of
"Table 5: sesame" and "Table 3: nut allergy", typed on two lines without a full stop, only Table 5 became a heading: "Table 3: nut allergy" was printed below
it, under Table 5, like a second line of the same note. No word was missing. It has been so on every setup sheet's PDF since 16 November 2026 (#415) whose
allergy note or access note has a second table on a line of its own and no full stop at the end of the line above.

- Every typed line is now read by itself, then its sentences. Each table that is named with a colon and a space has its own heading.
- A short line that ends in a colon ("Table 5:", "Allergies:") is a heading by itself for what is typed below it. "Table 5:" above "sesame" prints as before; above
  "Seat 4: egg" and "Seat 6: nuts" the table and both seats now have their headings. A heading above another one keeps its colon, so a table left empty in a list
  ("Table 3:" above "Table 4: egg") does not look as if it shared the next one's allergy.
- A line that names no table stands on its own line below the one above it, in the order in which it was typed.
- A table's heading turns the page together with the first words below it: a long list never ends a page with a table whose allergy is overleaf.
- The access needs are read the same way.
- The whole day as one PDF draws its sheets with the same code, so its sheets change with them.

## Left as it is

- A note typed on one line prints the same words under the same headings. So two tables on one line with a comma or a semicolon between them still stand together
  under the first one: the sheet cannot tell them from one table with two needs. A new line for each table sets them apart; so does a full stop before a capital
  letter or a number.
- The day's cover read every typed line by itself already and is not touched. The page on a phone and the browser's own print show the words of the
  note in one piece, without headings and without its line breaks, and are as they were. The handoff pack sends the caterer to the setup sheet and does not quote the note.
- What an approved sheet holds, its version, its code and the answer to that code. A sheet printed anew from the same approval has the headings; paper that is
  already printed does not change, so a coming event's sheet is printed again.

## Checks

- Seen first on the live code, on the drawn paper read back as text. Sixteen new cases in `hallkeeper-pdf-v2.test.ts` print a full wedding, or a short sheet, with one
  note each, and read Keep in view beside the room and beside the setup: two lines, a line without a table between two with one, the same allergy at two tables, words
  before the number, a line for two tables, blank lines and Windows line ends, tables without a colon, tables on lines of their own, a heading over them, a table with
  its seats below it, tables left empty in a list, a last line that ends in a colon, and one line with and without full stops. Nine of these thirteen are red with
  the code of before; the other four hold what must not change. Two print lists of 13 to 18 tables and look at every page turn; the last
  prints a note of nothing but headings.
- Eleven mistakes put into the code by hand, one after the other: each turned a case red.
- 240 notes put together by chance, each printed with the code of before and with this one: no word is lost on either. Before, 101 of them had a table named under
  another table's heading; now none has. The 72 of one line are the same.
- 137 lists of 4 to 40 tables, typed in six ways: no page ends with a table whose allergy is overleaf, and every table stands in both places.
- Notes close to the longest there can be, 1,000 characters: 14 tables with long words take a fourth page, and a table on every one of 110 lines takes ten pages instead of
  six. A short sheet that took two pages takes three with five tables or more on lines of their own: each now has its heading and its words. No word is lost. The full wedding of the test data is the same on every page.
- Printed before and after and looked at: page 1 and page 2 of a wedding with two allergies and two access needs, and the longest notes.
- Not tried: a real printer.

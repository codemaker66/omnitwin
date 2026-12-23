# T-1009: the guest list says what is so, and loses nothing unsaid

- Status: In review
- In the pull request that adds this file. Web only: no server, database or stored-format change.
- Impact: 3. Effort: one day. Dependencies: none. Part of T-924 (goal 23).
- Source: the December 2026 review of the whole repository. Each finding was read again on the code of 23 December. The
  guest list and its paper are the planner's kit: they answer only on a device that has been given `?kit=on`, and every
  name stays on the device.

## Repaired

- **Editing a guest while another tab changes them.** Save wrote over the other tab's words without a sign. Both are now
  shown whole, and the planner chooses. What is typed also survives a move to another letter or filter, a look at the tables, and
  Edit pressed on another guest; and a guest removed meanwhile is said, with what was typed.
- **Set the tables.** A number typed while another tab added tables took the new ones away, and their guests' seats. Such a
  number is not used: the form shows how many there are now and says why.
- **Delete.** The question named the guests on the screen, not the ones another tab had added. The list is read again
  first, and the question is asked again when another tab has changed the list since it was asked: also where the page had
  taken that change up already, as its window came back, and where a change still waiting here was kept over that tab's
  names. The keyboard is then on "Keep the list". The delete removes the copy that was asked about and no other. Where the
  list kept in the browser cannot be compared with the one on the page, nothing is deleted. That, and a delete the browser
  refuses, is said under the button, where the keyboard is. The second press of a double click no longer answers the
  question. From the press until the delete has ended, nothing on the desk takes a change.
- **A browser that is not keeping the list.** A press of Download ended the question asked as the tab closes, also when the
  file was never saved: the planner now says that they have it. When an earlier copy is still stored, the warning says so. A
  new list started where the device cannot be read is no longer called kept, and is not written over another tab's.
- **The downloaded file** is named after the event and its day. Pasted back, it brings the tables and seats with the names.
- **Undo** says what it took back, in counts, and keeps the keyboard's place after the last step.
- **Reading a paste.** Under a heading the page knows for a diet or an address, that column is no longer offered as the
  names, nor joined to one when a row lacks its last cell. Where it knows every heading for something else, the planner is
  asked which column holds the names. A heading it does not know can still be offered first; the first guest is shown as
  they will be added. A list copied without its heading row keeps its first guest where that line says "Attending",
  "Family", "Guest" or "Meal". Where the page itself took the first line for the heading, it says that the line is not added
  and shows it. Without a heading row, a line with a comma is shown before it is added, and the planner can say that the
  commas divide the columns. Where a line has more commas than the heading, the page says that its name or party may be
  wrong, and shows the first such guest as they will be added. A cell on two lines is one guest. The planner's own choice of
  columns outlasts a small change of the text, and is said when it does not.
- **The paper.** The covers sheet and the plans say how many guests have no table. "Ian Smith OBE", "Callum Reid Jr" and
  "Ailsa Fraser (plus one)" are filed under Smith, Reid and Fraser. The sheet on the screen says when it has changed since the
  version it names. Print prints only the sheet it was pressed on. A list that could not be read is not printed as
  "0 covers": the page offers to try again. And the pages have no margin of their own, which leaves a browser no
  room to print the page's web address there: tried in Chromium only.
- **Smaller things.** Two guests of the same name are told apart while one is being picked or moved: by their party, or as
  "1 of 2" where the parties do not tell them apart. The line that says where a guest sits goes when that guest is renamed
  or removed. A plan's id typed in capitals opens the same list. A warning is no longer inside a region that would read it
  twice. The tab's title and the site's referrer policy come back when the page is left. A tidy-up that does not load never
  reloads the page.

## Decided here

- Letters are looked past only where two words stand before them, so Sandeep KC stays under K, and never those that are a
  surname in a list typed in capitals (MA, BA, MENG).
- A word that heads a column and is also an ordinary answer (attending, guest, family, party, group, household, meal, menu,
  allergy, allergies, allergens) does not by itself make the first pasted line the heading. That takes a word that only ever
  heads a column, a line of nothing but such words, or "Guest" where the names stand first.
- For half a second after the delete's question is put, the red button takes no press of a pointer. The keys answer at once.
- A list kept under an id in capitals, which only a hand-typed address could make, is no longer opened. It still goes on
  its own day.

## Open

- The room's table labels are not matched to the list's numbers: that needs the planner's own labels.
- A first line that is a guest and holds a word that only ever heads a column ("Email", "Phone") is still read as the
  heading. The page now says so and shows the line, and the tick beside it makes it a guest again.
- A name with a comma in it is still divided, without a word, where its line has no more commas than the heading: nothing
  there tells it from two columns.
- On a browser without locks a save and a delete at the same instant can still cross (T-771).

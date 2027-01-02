# T-1159: the venue changes one line of an approved setup sheet

- Status: In review
- In the pull request that adds this file. Shared types, server and web. One migration that only adds: `0132_sheet_line_changes.sql`.
- Impact: 5. Effort: large. Dependencies: T-1091 (a sheet says how many the room is set for).
- Notes that describe it: [paper version check](../../engineering/paper-version-check.md#a-line-that-the-venue-changed),
  [erasure requests](../../operations/erasure-requests.md), [who may do what](../../operations/people-matrix.md).

A client rings on the day: one table more. The plan was approved a week ago, the sheet is on the wall and in three pockets. Until now the
number could only be changed by drawing the plan again and approving it again, or with a pen on one of the copies.

## What the venue can do now

- **Change a line with three presses and one typed field from the first screen after sign-in**: the sheet, "Change", and "Change to 13".
  Beside the list of enquiries, under the desk's next move, stand the approved sheets of the venue's next seven days: five, soonest
  first, and how many more the Day Board has. Each row is one link: "Tomorrow 17:00 · Grand Hall", and what the event is called.
- **On the sheet it is two of those presses.** Every line of an approved sheet has "Change", apart from the press that checks
  it. Under the line a form opens with the number selected; the button says what it does ("Change to 13", "Change to not needed"), and
  beside it stands what follows: "The hallkeepers are asked to look. A copy already printed says that it is out of date only when
  somebody scans it. Print the sheet again and swap the copies." The line's note, and why, can be written too; neither is asked for, and
  each says who reads it.
- **Every reader of the sheet follows**: the page, its printed page, the PDF, the day's print, the Day Board's count, the
  summary and the changeover. The line says "Was 12. Changed by Ailsa, 09:40. The plan shows 12.", and the sheet calls itself "Version 3,
  with 2 changes" and lists them. One test names every place that reads an approved sheet, and says of each whether it follows.
- **The cloths' line has the note that its tables have now.** The approved sheet repeats a table's note on the line of its cloths. Once
  the tables' note is changed, the cloths' line has the new words, whether or not its own number was changed before or after. Where another
  line of the same part of the room still has the old words, both stand: a note may be about somebody's health. The cloths can be given a
  note of their own, and one that was given by mistake can be put back: from then on they have their tables' note again, the next one too.
- **On paper every line has its own note, whoever else's has the same words**, a changed note too. Where tables of one kind stand in two
  parts of the room and one note was changed, each note says which part it is for. The number that leads to the plan stands only beside a
  note that is on the plan there.
- **A check on the line stands for what it was given to.** One given to twelve tables does not stand for thirteen. One given before the
  line's note was changed is shown as that, and has to be given again. A phone that was offline is told by whom and when; its
  check waits there until its owner has read the note.
- **The floor is asked to look**: one entry in the event's list of changes, which a hallkeeper acknowledges, with a way to the sheet
  beside it. A line changed twice before anybody looked is one thing to look at, with the last number. The entry says that a note was
  changed and never what it says. No email.
- **What was made from the plan says so.** Above the tasks of the saved handoff pack, and in the sheet's own Reset, stands that they were
  made from the plan as approved, once a line reads otherwise, and where the number that holds is.
- **A copy printed before says so.** Its code answers "A line has changed since this copy was printed. Ask for a new one.", to anybody,
  with no name, line or number.
- **Another plan of the room does not have the changes, and says so.** An approved plan is not approved a second time: the venue draws
  another, has it approved and links it to the event. Its sheet names the lines that were changed on the first one before that: "2 lines
  were changed on “Dinner, first plan” before this one was approved. They are not in this one." It stands there until somebody who may
  change a line has looked at them, and nobody else is told.
- **A sheet that is read for no event** says that a line was changed for one, and what its reader does next. It never gives the plan's
  number as the one that holds.

## The rule it keeps

**Nothing is written to a plan.** A change is a record of its own, laid over the approved sheet when that is read. The approved sheet,
its version and its hash stay as they are, byte for byte, and the drawing, the chairs at the tables and the store list stay as
approved: the sheet says that they do.

A change belongs to one approved version, one event and one line. It is numbered without a gap, and nobody can edit or delete it, by hand
in the database either: a wrong one is put right by the next. A layout that serves two events is changed for one of them.

## Who

Whoever may approve a layout at the venue: staff, managers and administrators. A hallkeeper reads and acknowledges. Somebody from outside
the venue who owns the plan, and who is let in to the event, reads the numbers that hold and "The venue has changed this line since the
plan was approved.": no name, no time, not what the line said before. An owner who is not let in is told that a line was changed for the
event and to ask the venue: no line and no number. The venue's own people who open a sheet for no event are sent to its event.

The first screen names the sheets to the venue's floor: administrators, managers, staff and hallkeepers. Sales open no sheet and are not
asked for. A planner at the venue opens the sheets of their own plans, and the venue's week is other people's events.

## When it goes wrong

- **What was typed is let go by Cancel alone.** Escape, or a second press on "Change", closes the form; the line says "What you typed is not
  sent. It is still here when you press Change again.", and says so where the line is not in view. It is there when the sheet is opened
  again in the same page, held against the sheet as that reads then, and for nobody else who signs in. The browser asks before a reload,
  and Sign Out names it. None of it is sent without a press.
  Where the event has left the layout meanwhile, the words are still found, and can be let go.
- The same press sent twice makes one change. A lost answer is looked for on the sheet: at once, when the connection comes back, when
  the page is looked at again and once a minute, until the sheet has it, or the person presses again or lets it go. A sheet that does not
  have it is said, and settles nothing: the server can still be writing it. Where nobody can tell, the page says that, at
  the line and wherever the line is not in view, keeps what was typed, and sends the same press again. Another number typed after a lost
  answer is a change of its own: a refusal of it says what this press did, and never that nothing of theirs was changed.
- A colleague's change made after one's own is told and never written over unread: "Your change to 13 was made. Graham Hall has changed
  it since: it says 14 now." A note that a colleague changed under somebody's typing is said with its new words, in the form and in the
  answer to a press: whoever sends theirs has read what it takes the place of.
- A press on its way when the sheet is left and opened again is said at its line, and its end is said too.
- The second tap of a double tap presses nothing: for half a second after the form opens, closes or is answered, or a message above the
  lines goes, no press counts, the line's own check included. The half second begins when the page as it is now has been drawn, and a tap
  counts from when the finger made it: on a slow phone both come later than the press. A key does not wait, unless it is held down.
- What became of a press is brought into sight: on a phone the answer can stand below the edge of the screen.
- A press is refused, with nothing written, where a colleague changed the line since the page read it (it says who, when and what the line
  says now, and the next press answers that), where another version is in force or the sheet is no longer approved, where the sheet has no
  such line, where the line says so already, and where the event is not going ahead or no longer uses the layout.
- With no connection nothing is sent or kept to be sent later: a change made this morning must not arrive this evening.
- An older page beside this server shows the numbers that hold without saying who changed them. This page beside an older server
  shows no "Change", and no sheets on the first screen.
- The sheets on the first screen are a short way and not a duty. With none to name, none read yet or a read that failed they are not
  there, nothing is said, and they are asked for again when the desk is looked at again. They wait until what stands above them is
  known, so that no row moves under a hand.

## Held by

- `sheet-line-changes-postgres.test.ts` on a real database: each refusal and each race (two people on one line, a change against the
  layout being closed, and against a hallkeeper's "Got it"), every reader, the floor's one entry, the old copy, the
  approved version's bytes before and after, the cloths' note, a sheet that is read for no event, another plan of the room, and what is
  kept of the words. `sheet-line-changes-table-postgres.test.ts`: what the table refuses, whoever writes.
- `sheet-readers-guard.test.ts` in the server: every place that reads an approved sheet, and whether it follows the changes. A new one
  that is on neither list makes it red.
- `next-setup-sheets-postgres.test.ts` on a real database: which bookings and whose layouts the first screen names, the seven days on
  the venue's clock and across the change to summer time, the same sheets as the day's print, and who may ask.
- `sheet-line-changes.test.ts` in the types and in the server, `changeover.test.ts` and `sheet-line-changes-migration.test.ts`.
- `sheet-line-notes.test.ts` in the types: which printed line says which note, and which of them the plan gave.
  `sheet-line-notes-pdf.test.ts` in the server reads the same from the PDF itself.
- `HallkeeperPage.change-line.test.tsx`, `HallkeeperPage.change-line-doubt.test.tsx`, `second-tap.test.tsx`, `SheetCheckPage.test.tsx`,
  `changeover-api.test.ts` and, for the question at Sign Out, `DashboardLayout.test.tsx` in the web app; for what was made from the
  plan `EventDayOpsPage.test.tsx`, `OpsHandoffPage.test.tsx` and `HallkeeperWorkspace.test.tsx`; for the first screen
  `NextSheets.test.tsx`, `EnquiriesNextSheets.test.tsx` and `DashboardPage.next-sheets.test.tsx`.
- The journey of job 13 (`packages/web/e2e/journeys/job-13-change-a-line.journey.ts`): the three presses and the number, the hallkeeper
  who acknowledges it, and the copy that was printed before.

## Left as it is

- The handoff pack is a stored document of the approved plan and does not have a changed line; its page says so. The tasks of a day that
  is under way were copied from the pack, and the stock pages count the pieces of the plan: neither says it. The picture of the plan that is
  approved does not have the change either.
- Tables that had no note and are given one: the sheet does not say which cloths are theirs, so the cloths' line does not repeat it.
- A line cannot be added, and a changed number does not move the count of chairs or of linen that goes with it.
- An older page that sends a check without saying what it had read of the line is judged by the moment of its press.
- The first screen names the sheets where it has room for the panel beside the list, from 1,180 pixels wide. On a phone and a small
  tablet the way to a sheet is the Day Board, as before.
- A sheet that is not among the first five, or is further off than seven days, is reached by the Day Board.

## Going back

By a new change that takes the code out and keeps migration 0132's file, its journal entry and the table: a build whose journal lacks a
migration that the database has is refused before it starts, so the release before this one cannot serve again once 0132 has run. Until
a line has been changed on a real sheet, that can be done at any time. Once one has, sheets would read as they were approved, and a copy
printed with a change on it would be answered as current: from then on it goes forward only.

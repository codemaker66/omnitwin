# T-1164: a tight gangway is decided before a layout is approved

- Status: In review
- In the pull request that adds this file. Shared types, server and web. One migration that only adds: `0135_gangway_decisions.sql`.
- Impact: 4. Effort: large. Dependencies: T-1159 (the venue changes one line of an approved setup sheet), whose sheet pages it shares.
- Notes that describe it: [tight gangways](../../engineering/tight-gangways.md), [erasure requests](../../operations/erasure-requests.md),
  [who may do what](../../operations/people-matrix.md).

The planner measures the gangways of a layout and sends the list to the venue with it. Until now no page of the venue showed that list, and
a layout could be approved with a place on it that nobody had looked at.

## What the venue can do now

- **See them.** On the reviews desk, under the plan, stands each way along a wall that has a place under the 1.1 m of the guidance:
  how many places, the narrowest, and what stands either side of a single one. Each has a number and each of its places a letter, 1a, 1b,
  and the plan has the same marks. The mark of a place in the middle of the room is drawn from piece to piece, in the gap itself.
- **Call a place by one name.** "1b" is the same place on the desk, on the setup sheet's plan and in its lines, on paper and in the message to
  the planner: tables that nobody has numbered are all "the round" in words. The sheet has the marks on square plates, because a round one
  is a planner's note.
- **Decide them.** "Accept it", "Ask for a change…" or "Refuse it…", one press for a whole gangway. The last two need a note. A gangway
  opens to its places, and one can be decided apart from the others. A decision can be changed until the layout is approved. It emails
  nobody.
- **Approve once they are accepted.** Until then "Approve…" says what it waits for and leads to the first one. The server holds to the
  same rule inside the approval itself.
- **Hear of tight places that a newer version is silent about.** Where a version comes without a list and one before it had tight places, the
  desk says which version, how many, how narrow and what was decided on them. It asks for nothing and holds nothing up: whether they are still
  there, nobody has measured.
- **Send the layout back with the reasons already written.** "Ask for changes" and "Reject" open with the notes of what was refused or is to
  be changed, a line for each, which begins with its marks and names its tables. A note that does not fit is left out whole, and the form
  says which. The planner has the plan that was sent under the answer, with the same marks.
- **Set the room by it.** The setup sheet, its print, the PDF and the day's print list the gangways by their marks with what each place stands between, who
  accepted it, when, and the note left for whoever sets the room. A place with a note has a line of its own: "1b · The middle: 0.62 m". Where somebody accepted a place at
  another width, the line gives that width and its version. The planner's panel says beside the venue's answer how they were left.

How many presses: a layout without a tight gangway is approved with two, as before, and each gangway with a tight place adds one. Measured with
the planner's own "Lay out" in the Grand Hall, rounds of ten: for 120 guests it finds room for 100, sets ten tables and lists five places, all in
the middle, so three presses. In the new planner it sets nine tables with nothing under the guidance: two. Twelve numbered tables set down by
hand, as somebody does who has 120 to seat, list eleven places on three gangways: five.

"Lay out" gives its tables no number on today's planner page, so words cannot tell their places apart: the marks do, wherever a place is
spoken of. The new planner numbers every table.

## The rule it keeps

What was measured and what was decided are two things. The list belongs to the layout and is written by whoever may save it; a state that
comes with it decides nothing. A decision is a record of its own, made by a signed-in member of the venue on one version, never edited and
never removed but with its layout. Nothing is written to the plan, its versions or their hashes.

A layout that is sent again keeps the decisions on places that are as wide and stand where they stood, and says which version each was
made on.

No word of it says that a width is safe, allowed or meets a rule.

## Who

Whoever may approve a layout at the venue: staff, managers and administrators. A hallkeeper reads them on the sheet. The owner of a plan from
outside the venue reads what was decided, its note and when, "by the venue", once the venue has answered: no name, and nothing before that,
nor of a layout that was taken back before it.

## When it goes wrong

- The same press sent twice decides once. When its answer is lost, the page reads the gangways again and says whether it was saved, that
  nothing is saved so far, or that nobody can tell because it was decided again since. While nothing can be read it says so, and the next
  reading settles it. A press that arrives after all is said as saved.
- Several gangways pressed one after another on a slow line wait their turn, and each shows that it is on its way. The layout can be
  neither approved nor sent back, and the browser asks before the page is closed, until the last of them is through: also when another
  review was opened meanwhile. A press that waits is sent only while whoever made it is signed in: "Sign Out" asks first and names it, and
  while a sign-in is being checked it stands still.
- What is said of a press stands below its buttons, and a colleague's decisions that come with it make the page longer above it. It is brought
  into sight and stays there until the person scrolls, points or types. Whoever is at another gangway by then is not moved.
- When an earlier press turns out to be saved while something else is being written for the same gangway, the form stays with its words, and
  one line says that the earlier one has arrived and that this is not saved yet.
- Where a colleague decided meanwhile, nothing is written, the page says who, shows what stands now and keeps the note that was typed. The
  message, an open form and the note stay until the person presses again or lets them go, also when every place there is decided by then.
- What is heard after a press names what it decided and how the rest of that gangway stands: "Accepted: 2 places at the window wall. 1 there is
  still refused."
- A layout that was saved elsewhere after the planner's page last read it is not sent from there, and its list is not written over. The page
  says so and offers the newer version. The send names the version that was looked at, so one that is saved in the very moment between is
  found by the server, and nothing is sent. A layout that is sent with nothing tight brings an empty list, so the venue reads that it was measured.
- Where the layout was sent again, answered or taken back meanwhile, nothing is written, the page names every gangway that was pressed and
  reads the layout again. When another version comes while one is open, the page says so, and a press meant for the old one is not taken
  for the new.
- A note that is being written stays: another review can be opened, the sign-in can expire, and a newer version can come. The browser asks
  before a reload, Sign Out names it, and Escape takes nothing that was typed.
- When the gangways cannot be read, the section says so and offers to try again. The approval is then the server's to refuse.
- An older page beside this server that approves such a layout is refused and says that the approval did not save. A reload shows why.
  This page beside an older server shows no gangways and approves as before.

## Held by

- `gangway-decisions-postgres.test.ts` on a real database: the approval with one waiting, refused and to be changed, a state sent
  with the layout, an approval and a refusal at the same moment in both orders, the same press twice and at once, each refusal, a send of a
  layout that was saved meanwhile, who may decide and who reads what, a layout sent again, one that comes without a list after one that had it, the sheet, its PDF and the day's print, an erasure and the nightly note removal, each with the message
  to the planner as well as the note.
  `gangway-decisions-table-postgres.test.ts`: what the table refuses, whoever writes. `gangway-decisions-migration.test.ts`.
- `gangway-decisions.test.ts` and `gangway-marks.test.ts` in the types. `hallkeeper-pdf-v2.test.ts`: the marks on the printed plan.
- `ReviewGangways.test.tsx`, `gangway-press.test.ts`, `SheetGangways.test.tsx` and `SubmitForReviewPanel.venue-answer.test.tsx` in the web app;
  for what the planner's page records and sends, `gangway-review-record.test.ts`, `submit-after-a-clash.test.tsx` and
  `submit-what-is-on-screen.test.tsx`; for the pieces it names, `gangway-review.test.ts`.

## Left as it is

- The server does not measure by itself. A layout that came without a list says so, names the earlier version that had tight places, and can
  be approved.
- Outside the Grand Hall every wall is called "the wall". Two of them are told apart by the numbers of their marks.
- A layout that was approved before this change stays approved. Its sheet says that no decision was made on the place.
- The handoff pack does not list the gangways.

## Going back

By a new change that takes the code out and keeps migration 0135's file, its journal entry and the table: a build whose journal lacks a
migration that the database has is refused before it starts. That can be done at any time: a layout is then approved whatever its gangways are,
and what was decided stays on record and is not shown.

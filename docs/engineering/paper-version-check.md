# Paper that knows its version (One Living Record, first slice)

Every printed hallkeeper sheet states in words which version it is and when it
was printed, and carries a QR code that opens a no-sign-in page answering one
question: is the layout on this copy current, and do its lines and its hours still stand? This is fix-first item 16 of the October 2026
upgrade brief (`final__judge.json`,
`adjudicate__living-record.json`).

## What the paper says

- Version line, in the venue's timezone, on page 1 and in every page footer of
  the PDF, and at the head and foot of the browser print:
  `v7, issued 16 Oct 14:02, printed 17 Oct 06:02`; a sheet printed before
  approval reads `Draft, printed 17 Oct 06:02`. Dates are included because a
  sheet is usually issued days before the morning it is printed. One function
  writes it: `describeSheetCopy` in `packages/types/src/sheet-paper-check.ts`.
  Where the venue has changed lines of it since, it reads `v7 with 2 changes,
  issued …` ([below](#a-line-that-the-venue-changed)).
- QR code: an approved copy encodes `/sheet-check?s=<snapshot id>&v=<version>&h=<16 hex of the source hash>&t=<mark of the printed hours>&l=<mark of its changed lines>&p=<printed minute>`;
  a draft copy encodes `/sheet-check?c=<working-copy handle>&p=…`. The PDF adds
  its own printed minute; the browser print's QR comes from the payload
  (`paperCheck.qr`, a module matrix) and carries no printed minute. `t` is 16
  hex of a SHA-256 digest of the layout's id and of the two times that very copy
  prints from, when guests come in and when set-up opens, in whole minutes
  (`printedHoursMark` in `services/sheet-paper-check.ts`). The id is in it so
  that nobody can work the hours out from a link alone. Like the handle below,
  the way it is made is fixed for good. A sheet that has no hours carries no
  `t`, and neither does an approved copy printed before the mark. `l` is made
  the same way from the layout's id, the approved version, the event that the
  sheet stands for and each changed line's key, number and note as they stand
  (`printedLinesMark` in `lib/sheet-line-changes.ts`): the note by the number of
  the change that brought it, never by its words. A sheet that stands for an
  event carries it before any line is changed too; one that stands for none, and
  a copy printed before the mark, carries no `l`. Its way of being made is fixed
  for good as well.
- A draft copy printed now carries a working-copy handle, not the
  configuration id: a guest's preview layout is read and saved by whoever holds
  its id, and paper leaves the building. The handle is a one-way SHA-256 digest
  of the id, shaped as a version-8 UUID (`workingCopyHandle` in
  `services/sheet-paper-check.ts`); only the check resolves it, by working out
  each layout's handle in PostgreSQL. What a newly printed code lets its reader
  do: ask whether the copy is current, and nothing else; the handle opens no
  layout, saves over none and is no sheet's address.
- Limits. Draft copies printed before the handle carry `c=<configuration id>`;
  they are still answered, and the id on that paper still opens a guest's
  preview layout to whoever holds it: nothing here recalls paper already
  printed. A sheet whose code cannot be encoded prints no code at all, never
  a code for its own address (`/hallkeeper/<configuration id>`). The paper
  check says nothing about who may read a layout's internal handoff pack: the
  layout's owner still compiles and reads a pack bound to no event
  (`docs/engineering/event-client-access.md`).
- The browser print still shows the page's address. The sheet's Print button
  prints the page itself, whose address is `/hallkeeper/<configuration id>`,
  and the print rules (`hallkeeper-workspace.css`, a 12 mm page margin) leave
  the browser's own header and footer alone. A browser that prints the page's
  address there, as desktop browsers do unless the reader turns that off, puts
  the configuration id on every page in plain text; for a guest's preview
  layout that is the id that reads and saves the plan. The handle keeps the
  id out of the code, and the PDF, which prints no address, keeps it off the
  page; a browser print does not. This is read from the code and the
  browsers' default header and footer: no print preview has been taken to
  see it on a page.
- On the PDF the line sits in the header under the event's name, as
  `Approved by <name> · v7, issued 16 Oct 14:02, printed 17 Oct 06:02` (a draft
  reads `Draft, printed 17 Oct 06:02 · not yet approved. Check with the duty
  manager before setting up.`), with the QR drawn as vector modules at the top
  right and its caption beneath the line; every footer repeats the line beside
  `Page n of N` (renderer: `services/hallkeeper-pdf-v2.ts` and
  `services/sheet-pdf/`, T-669).
- Ink carries the meaning: the QR is black on white, and where the sheet uses
  the House copper or brick the words say the same thing, so a mono laser print
  loses nothing.
- A sheet opened for an event since cancelled or lost says "The requested event
  is no longer going ahead.": on the PDF under the event's name on page 1 and
  on the setup's own page, and at the head of the browser's print. It is read
  when the PDF is made or the page is opened, so paper printed before the
  cancellation does not say it, and neither does the check behind the code.

## A note stands at every line that has it

Every line of the PDF's setup prints its own notes, also where another line has
the same words: a line without one reads as a line that has none, and a note can
be an allergy (`sheetSetupSteps` in `packages/types/src/sheet-brief.ts`, for a
setup on its own page and for a short one under the brief). One line that
gathers the same item from several parts of the room says a note once; its
number beside the plan's pieces shows which of them have it. An accessory's
line is given the notes of the pieces it goes on, so it leaves out what a line
of its own part of the room says for it, what the chairs' line says, and what an
accessory before it said: a table's note is not on its linen as well. Notes on
the plan that no line prints are listed after the steps, as before. A guest's
chair at a table is one of those pieces on a short setup, where the chairs have
no line: its note is listed there also where a table's line has the same words
(`planNoteUnits` in `packages/api/src/services/sheet-pdf/blocks.ts`). Which
table a chair stands at, an approved sheet does not hold; the plan shows it by
the note's number.

The page lists its rows as they are, and what somebody typed on one chair is said
of no single chair there. So they stand above the list and on the page's own
print, under the numbers that they have on the PDF (`chairNotesOnPlan`,
`components/hallkeeper/ChairNotes.tsx`), in three lists: the notes, among them
every name with a known need in it; words that may be more than a name; and the
names. `readChairWords` in `packages/types/src/chair-words.ts` says which of them
words are, on both sides from the sheet itself: nothing of it is stored or sent.
Its lists of needs are never complete, so over the names stands "A need can be
typed as a name." A word that is added there is tried against
`names-of-many-countries.ts`, beside its tests. The PDF reads
every run of spaces in a sheet as one before it numbers the notes, and the page
does the same to the notes by the same rule (`wordsAsPrinted` in
`sheet-brief.ts`): whatever else is to agree with the paper's words reads them
with it too.

Everything that is typed on a chair has one number, in one series: the notes as
the plan is read, then the words that may be more than a name, then the names,
both table by table (`numberedNotes` and `seatsInTurn` in `sheet-brief.ts`). No
row, table or place is worked out or told from where the chairs stand: a chair
that somebody pushes takes its number with it, and nobody else's changes.

The sheet's own plan keeps what has to be found. Names on more than twelve
chairs (`NAMES_ON_PLAN`), and words on more than twenty that may be more than a
name (`WORDS_ON_PLAN`), have no number there. The PDF and the page's own print
then have a seating plan after the setup, as large as the paper allows and
turned a quarter where that makes it larger, with every number at its chair and
the lists by number after it (`seatingPlanFor` in
`packages/types/src/plan-numbers.ts`). The PDF has it also where page 1's plan
has no room for one of its numbers. On the screen the plan shows the number of
the name that is pressed.

`planNumbers` in `plan-numbers.ts` finds each number its place on paper, for the
PDF and for the page's print. A note's ring stands on its own chair wherever
another chair is nearer than the ring is wide, or at the end of a line from it,
and never against another ring; all other numbers stand on their chairs, or
beside them with a line. No number and no line comes over the middle of another
chair with words: one that has no other room is on the seating plan alone. A
table's number takes the corner that leaves the guests at it room for theirs.
The words of the fewest chairs are placed first. Where a number has no room on
the seating plan either, the words under it say which.
`lib/chair-note-marks.ts` does it for the plan on the screen, at the size that
it is really drawn at.

## A time on another day

An hour alone is read as the hour on the event's day. The PDF therefore gives a
deadline or a door's time its date when it falls on any day but the one guests
come in, and so does the page: in the planner's notes, the door schedule and
their print (`deadlineWhen` and `dateUnlessOn` in
`components/hallkeeper/sheet-facts.ts`). With no booking nobody knows the
event's day, so both date every deadline and door time.

## How the sheet words a dance floor

Panels that lie side against side are one floor, however the planner grouped
them: "Laid as one floor, 6 × 5 panels, 5.46 × 4.55 m" (`laidFloorWords` in
`services/manifest-generator-v2.ts`). The Group button joins whatever is
selected, so a group is no measure of a floor: it can hold two floors, and one
floor can be two groups or loose panels. A gap of up to 0.15 m counts as closed;
floors that meet only at a corner, or are turned differently, are two.

A layout with more than one numbers them from the left of the plan, "Dance floor
1 of 2 (5 × 5 panels, 4.55 × 4.55 m)". Two floors in one part of the room, or in
one group, share a row, because the row's key is what its ticks are kept by, and
the page and the PDF say each of a row's words once (`formatTableLabels`):
without a number, two floors of one size read as one. A floor that is no
rectangle, or lies on the slant, gives its panels and no size. Beside a floor,
panels that touch no other are "Other panels laid singly".

An approved sheet keeps the words it was frozen with, so one approved before
these can still say "Laid as one floor" of two. It stays so: an approved layout
can only be archived, so it gets no second approved version.

## What the tables are dressed with

The planner keeps a table's linen, place setting, chair style and centrepiece
with it. A line of the sheet says them in a field of its own, `dressing`: each
thing once, with how many of the line's tables have it and the names of those
that have one of their own. The words are made in one place in the shared
types: `pieceDressing` and `lineDressing` in `table-dressing.ts` for a table and
for a line, and `dressingWords` in `sheet-brief.ts` for a line as it is read:
"White linen", "Centrepiece: candelabra (Tables 1, 4)", "Chairs: Chiavari gold
(2 of 8 tables)", "(Tables 1, 4 and 1 more)". It adds up the lines that the
paper puts on one, and says there in which part of the room the tables stand
that have no name: "(3 of 8 tables: North wall 3)". A name that only says what kind
of piece it is counts as none (`tellingName`): the planner fills that in when a table
is named. The page, its search and its
print, the PDF of a sheet and of a day, and the handoff pack's set-up tasks all
read that one function.

- It is not a note. A note can be an allergy, so a sheet sends its reader to its
  notes, and a note is taken out when its time is up; the dressing stays, as a
  table's name does. An erasure rewords both. In a pack's task the dressing stands
  before " Notes: ", from where the notes are taken out.
- Only what the planner offers for a table is said: linen for one with no cloth of
  its own, the rest for one that people dine at.
- The cloth that was chosen is a line of its own as well, one for each such table
  (`chosenCloth`): "White linen (6ft Round Table)", and for a poseur table "White
  Poseur Table Linen", as the hall's list of its stock calls it. The name says
  what was asked for, not an article of the store: that list counts white cloths
  for poseur tables alone. Every reader of the sheet's lines treats it as it does
  the cloth of a rule.
- A rule brings a cloth of a fixed colour with a table (`asset_accessories`): black
  for a 6ft round and a poseur table in the project's own list
  (`hallkeeper-accessories.ts`), ivory for a 6ft round and a trestle in the older
  one that the live site still has. It is the chosen one where it has that colour,
  and gives way where it has another: no table has two. Where nothing is chosen the
  rule stands: the plan keeps "None" and "nothing chosen" alike.
- The changeover between two bookings (`lib/changeover.ts`) counts a place setting
  and a centrepiece by the tables that have it, to clear and to lay. A chair style
  is words on a table, not a piece on the plan, so the card gives its two numbers
  ("4 before, 4 next") and says of the furniture that it stays where it is, never
  that the room is as it was: the same number can be other tables.
- The hash that tells one version from the next holds the dressing of each table
  that has any, so a change of nothing else makes a new version, and a layout
  without dressing keeps the hash it had. A sheet approved before the lines said it
  has no such field: it is served, printed and checked as it was, with its own
  cloths, and cannot be renewed, since an approved layout can only be archived. A
  layout that still waits for its approval waits with the version it was sent with;
  withdrawn and sent again, it gets a new one whose lines say it.
- The changes between two packs say when the tables' dressing changed: by the
  tables' names where both sheets have them, else by the parts of the room. Against
  a sheet that says nothing of it they say that it can't be compared, never that
  the plan changed.

## What the check answers

`GET /public/sheet-check` (`packages/api/src/routes/public-sheet-check.ts`,
rule in `services/sheet-paper-check.ts`) returns version state:
`current`, `superseded` (with the version to ask for), `not_approved`,
`retired` (archived or withdrawn; a rejected layout can return to draft, so it is `not_approved`) or `unknown`. With
`current` alone it also returns `hours`: `as_printed` when the hours the copy
was printed with are still on record, `changed` when they are not, and nothing
when the copy carries no mark of its hours, or a damaged one, and so nobody
compared them. The lines of a copy of the version in force are compared before
its hours ([below](#a-line-that-the-venue-changed)). It never returns
event, room, guest or contact content. Every wrong link (unknown id, wrong
version or fingerprint, deleted layout, damaged approval) gets the same
`unknown`, and the route is limited to 30 checks a minute per caller, so it
cannot be used to enumerate sheets. "Current" uses the same rule the sheet is
served by: the layout is approved and its newest approved snapshot carries the
layout's own approval time.

The version is about the layout, not the hours, so the check compares the hours
for itself. Approval freezes the layout, and the sheet's times (Setup from,
Ready by, Guests in) are read from the Diary booking and the event's phases at
every read (`resolveTiming` in `services/hallkeeper-sheet-v2-data.ts`), so an
evening can move while the version stays. When a copy of the version in force
carries `t`, the check works out every set of hours a sheet of that layout can
print now (`hoursOnRecord` in the same file): for each live booking that holds
the room for the layout's events, its hours read for its own event alone and
for all the layout's events together. If one of them has the copy's mark, the
hours stand. For an event booked on several days, or a layout that serves
several events, a sheet opened by itself carries the hours of the booking not
yet over, so a copy printed on the first day carries the first day's; a copy of
any one of the layout's bookings stands as long as that booking's hours do. A
copy is `changed` once its booking is moved, retimed or cancelled, its event is
cancelled, its doors or set-up phase move, the changeover time moves its Setup
from, or the layout no longer serves its event; moved back, the same copy is
right again. The page then says "Not current: the hours have changed." and shows
no version number. A copy without a mark is told that the hours were not
compared, and to ask the duty manager. Neither the paper nor the check says
WHAT changed. Nothing on the reviews desk says that the hours have moved, or a
line been changed, since a copy was printed; an open sheet does, by the same
check (`useSheetStanding.ts`).

How many the room is set for is not compared. It is read from the event as the
sheet is opened or printed ([below](#how-many-the-room-is-set-for)), so it too
can change while the version stays, and a copy carries no mark of it. The check
therefore vouches for the layout, its lines and the hours alone: its headline is "This is
the current layout.", the words beside the code say "layout", and it says that
the number of guests was not compared and to ask the duty manager.

The page (`packages/web/src/pages/SheetCheckPage.tsx`) says the answer in one
sentence with the next step ("Ask the duty manager for v9 before setting up").
When the request cannot reach the server it says "Can't check: no signal" and
repeats the paper's own version and printed minute from the link. A service
worker scoped to `/sheet-check` (`packages/web/public/sheet-check-sw.js`),
installed on a phone's first check, gives the same answer when the phone cannot
reach the site at all. It caches nothing. A phone that has never opened a
check gets its browser's own offline page.

An answer is only as good as the moment it was given. The page prints that
moment ("Checked at 09:40"), asks again when it is looked at again after half
a minute or more, and every two minutes while it stays in view. The asking in
view is silent: the answer stands until the next one, and nothing is read
aloud unless it changes. When a later ask fails, or two minutes pass with no
answer to it, the page stops saying what it said before.

## How many the room is set for

A sheet says the event's numbers, not the count its drawing was made with. They
are read with the hours, at every read, from the event of the booking that gives
the sheet its hours (`resolveSheetDiary` in
`services/hallkeeper-sheet-v2-data.ts`; the day's PDF, each booking's own
event), and served as one key beside `timing`, `eventNumbers`. No approved
snapshot, source hash or version holds them, so an approved sheet keeps its
bytes when they change. An event of another venue, one deleted and one no longer
going ahead give none, and a layout that serves two events says the number of
the one it is read for, never a sum. The number guaranteed is about money and is
not sent. How many a room is set for is the venue's own working number: somebody
from outside the venue who owns the layout is given none, let in to the event or
not, and their sheet has the layout's own.

The words come from one function, `guestsOnSheet` in
`packages/types/src/sheet-guests.ts`, on the page, both printed copies, the
day's cover and the handoff pack:

| What is known | The words |
| --- | --- |
| Set for, and expected where it differs | `Set for 130 · 126 expected` |
| Expected alone | `126 expected` |
| Neither, and the layout has a count | `Layout for 120` |
| Nothing | `Guests not set`, never 0 |
| The sheet is told of no event's number, and the layout has none | `No number on this layout` |

Where the approved layout was drawn for another number than the room is set for,
or, while nobody has said what to set for, more are expected than were drawn,
the sheet says "This layout was approved with 120. Set what is drawn, and ask
the duty manager." It says so at the head of the setup's own page too, which may
be handed out alone. It does not say whether the chairs drawn are enough. An
event has one number for all its rooms, so a room drawn for part of it says this
too. A layout that was saved without a number says nothing of the kind: there is
nothing to hold the event's number against. The premises lines take the largest
number on the sheet and say whose it is
([note](martyns-law-readiness.md)).

The handoff pack is a stored document: it says "Guests when this pack was made",
its digest covers those words, and a pack already made keeps what it said. An
open page shows a new number once the sheet is read again.

A page from before the key drops it and reads as it did; a page beside an API
that does not send it says "120 guests", as it did.

The sheet, the cover and their footers say a day's year when they are printed in
another year than the day they are for (`paperDay` in
`packages/types/src/paper-day.ts`).

## A line that the venue changed

Once a sheet is approved, whoever may approve a layout at the venue can change
one line of it: its number (0 is "not needed") and its note. The change is a row
of its own in `sheet_line_changes` (migration 0132). It belongs to the approved
version, to the event that the sheet stands for and to one line; it is numbered
1, 2, 3 … without a gap, and the table refuses an edit or a deletion.

**Nothing of the plan is written.** The changes are laid over the approved sheet
when it is read (`layChangesOver` in `lib/sheet-line-changes.ts`), at the place
where the event's numbers are (`sheetAsServed` in
`services/hallkeeper-sheet-v2-data.ts`). `createSnapshot` is given the payload
and never what is served, so no version, hash or frozen sheet holds one. Every
new reader of an approved sheet goes through `sheetAsServed`, or lays over it the
changes of the event it reads for (`lineChangesFor` in
`services/sheet-line-changes.ts`), as the day's PDF and the changeover do.

| Where | What it says of a changed line |
| --- | --- |
| The page, its printed page, the PDF, the day's PDF | The number that holds; "Was 12. Changed by Ailsa, 09:40. The plan shows 12."; "Version 3, with 2 changes" and their list |
| The plan, the chairs at the tables, the store list | As approved, and the paper says so |
| The day's cover | "With 2 changes since. What to fetch is as approved." |
| The Day Board's count and `/summary` | Counted from the lines as they stand |
| The changeover | The counts that hold, and how many lines were changed after approval; the pieces that move on the plan as approved |
| The handoff pack, the evidence pack, the reviews desk | The approved sheet, without the changes: each is about the version that was approved |
| Above the pack's tasks (the event page, `/ops/handoff/:id`) and in the sheet's Reset | "Made from the plan as approved. A line has been changed since: the setup sheet has the number that holds." Counted by `linesSinceApproved`, and only where a line reads otherwise now |

Every place that reads an approved sheet is on one of two lists in
`packages/api/src/__tests__/sheet-readers-guard.test.ts`: it follows the changes,
or it names why it does not. A new reader that is on neither makes it red.

**The cloths' line.** The approved sheet repeats a table's note on the accessory
line of the same zone. While nobody has given that line a note of its own, it
has the words that its tables' note has now (`noteNow` in
`lib/sheet-line-changes.ts`): the old words go, unless another line of the zone
still has them; then both stand. The sheet does not say which cloths belong to
which table, so a table that had no note and is given one changes no other line.
The change counts for the checks of both lines, and is said on both.

A note of their own ends with being taken back: when the cloths' line is given
the words it would have if nobody had written on it, it repeats its tables again
from then on, and the change says whose note that is (`note_from`: 0 for the
approved one, else the number of the tables' change). A copy printed before the
mistake is the one that holds again.

**Whose note it is, on paper.** Every line of the PDF prints its own notes,
also where another line has the same words: a line without one reads as a line
that has none, and a note can be an allergy (`sheetSetupSteps` in
`packages/types/src/sheet-brief.ts`, for approved sheets without a change too).
Only an accessory's line leaves out what a line of its own part of the room, the
chairs' line or the accessory before it says, unless the venue gave it that note
itself. Where one printed line is several of the sheet's and a note of one was
changed, each note names its part of the room. The number of a note on the plan
stands only beside a note that the plan gives at that line. A numbered note that
a line has lost is listed after the steps: as changed, or, where another piece
still has it (a guest's chair at the same table), with its words and "Not every
line that had this note still has it. Read each line's own." (`planNotesSince`).

**Who is told what.** Somebody from outside the venue who is let in to the event
is given the numbers and notes that hold and which lines they are, and no name,
time or earlier number. A sheet that stands for no event has the plan's own
numbers, and says that a line was changed for one (`changedForEvent`): an owner
who is not let in is told to ask the venue, and the venue's own people to open
the sheet from its event. No line, no number, and no button that reads the same
sheet again. An event of the
venue's own is told in its list of changes, once for a line however often it
changes before a hallkeeper has acknowledged it, without a word of a note.

**Checks.** A check is given to a number, and to the note as it stood. It is
never deleted when the line changes: while the line says another number, or has
a note that is newer than the check, it does not count
(`givenToThisNote`, `tickStandsFor`). Changed back, the number or the note it was
given to stands again, and so does it. A check of a line whose note the page had
not read is refused (`TICK_NOTE_CHANGED_SINCE`), and waits on its device.

**An older copy.** When the approved version of a copy is the one in force, the
check works out the mark of the changed lines for each event that the layout
serves, and answers by the copy's own:

| The copy's `l` | The answer |
| --- | --- |
| The mark of its event as it stands | `current`, with `lines: "as_printed"` |
| The mark of an earlier state of its event | `superseded` by its own version, with `lines: "changed"` |
| None, and no line reads otherwise than it was approved | `current`, with `lines: "as_printed"` |
| None, and a line does | `superseded`, with `changed_for_its_event` where the layout serves one event and `changed_for_one_of_its_events` where it serves several: the reader asks the venue, because a new print made the same way would not show it either |
| One that cannot be read | As printed where no line was ever changed, else `superseded` with `may_have_changed` |
| Of an event that the layout serves no longer, or unknown | `current` without `lines`: nobody compared them |

It is answered as superseded because a page from before this keeps the state and
drops `lines`: it then sends its reader for a new copy, and never says that an
old number is current.

**Another plan of the room** does not have the changes. An approved layout is
never approved again, so a venue that wants another plan has another layout
approved and links it to the event. Its sheet names what was changed for the same
event on another approved layout of the same room, before it was approved itself
or while it is not (`changesOnOtherPlans` in `services/sheet-line-changes.ts`):
"2 lines were changed on “Dinner, first plan” before this one was approved. They
are not in this one." Two plans that were both approved before the change say
nothing, and neither does a line that was changed back. Only whoever may change a
line is told, until one of them has looked (`looked_at`, `looked_by`; one made
since is told again). It is on the page and never on paper.

What is kept of a note's words, and for how long, is in
[erasure requests](../operations/erasure-requests.md).

**The way there from the first screen.** The panel of the Enquiries desk names the
next five approved sheets of the venue's working day and the six after it
(`GET /hallkeeper/venues/:venueId/next-sheets`, `services/next-setup-sheets.ts`,
`components/dashboard/enquiries/NextSheets.tsx`). Which layouts are a booking's is
decided by the day's print (`layoutsOf` and `layoutsFor` in
`services/hallkeeper-day-data.ts`), here with `approvedOnly`; which booking a sheet
is for is decided as on the sheet itself (`bookingForSheet`). There is no third
way: whoever changes one of those rules changes it for the first screen too. A hold
is not named, and neither is an event that is over or is not going ahead. Five
reads of the database, whatever the week holds. The page says nothing where the
answer is missing: it is a short way, and the Day Board has every sheet.

## Scope and limits

- Versions belong to one room's layout (one configuration), not yet to the
  event: an event with two rooms has two sheets, each checked on its own. The
  event-level issue waits on the event spine.
- Today an approved layout moves only to archived, so an approved copy is
  superseded only where a newer approval is recorded; the common stale case is
  a draft printout once a version is approved.
- `/hallkeeper/:configId/sheet` now renders every PDF on request, so each copy
  prints its own time and the check QR. It no longer redirects to the
  approval-time copy that used to be pre-rendered to R2. That pre-render was
  removed (Oct 2026): it wrote the sheet, which can carry allergy and access
  notes, to the public bucket with a year-long cache. No sheet PDF is stored
  anywhere; the snapshot `pdfUrl` field is always null.
- The paper check is added when a sheet is served and is never written into a
  frozen snapshot or its hash.

## Tests

- `packages/types/src/__tests__/sheet-paper-check.test.ts`: link shapes, the
  version line, timezone pinning.
- `packages/api/src/__tests__/sheet-paper-check.test.ts`: the rule, the QR
  matrix, the route's validation, headers and rate limit.
- `packages/api/src/__tests__/sheet-paper-check-postgres.test.ts` (platform
  PostgreSQL gate): print v1, approve v2, scan v1 says superseded; an
  unauthenticated scan returns only state and version; guessed links all get
  the same `unknown`.
- `packages/api/src/__tests__/hallkeeper-pdf-v2.test.ts`: the line on every
  page, the QR target and how many the room is set for.
- `packages/types/src/__tests__/sheet-guests.test.ts` and
  `packages/api/src/__tests__/sheet-set-for-postgres.test.ts` (platform
  PostgreSQL gate): the words, and whose number a sheet gives when it changes
  after approval, is taken away, or the event is another venue's or cancelled.
- `packages/api/src/__tests__/sheet-line-changes-postgres.test.ts` and
  `sheet-line-changes-table-postgres.test.ts` (platform PostgreSQL gate): a
  changed line in every reader, its refusals and races, the old copy, and what
  the table refuses. `sheet-line-changes.test.ts` in both packages: the words,
  what each reader is told, and the marks. `sheet-readers-guard.test.ts`: who
  reads an approved sheet, and whether they follow the changes.
- `packages/web/src/pages/__tests__/HallkeeperPage.change-line.test.tsx` and
  `HallkeeperPage.change-line-doubt.test.tsx`: the press, and what the page says
  where it goes wrong or where nobody can tell.
- `packages/api/src/__tests__/next-setup-sheets-postgres.test.ts` (platform
  PostgreSQL gate) and, in `packages/web/src/components/dashboard/`,
  `enquiries/__tests__/NextSheets.test.tsx` and
  `__tests__/EnquiriesNextSheets.test.tsx`: the sheets on the first screen.
- `packages/web/src/pages/__tests__/SheetCheckPage.test.tsx`,
  `src/__tests__/sheet-check-sw.test.ts`, and the print cases in
  `src/pages/__tests__/HallkeeperPage.test.tsx`.

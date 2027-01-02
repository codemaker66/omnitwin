# Paper that knows its version (One Living Record, first slice)

Every printed hallkeeper sheet states in words which version it is and when it
was printed, and carries a QR code that opens a no-sign-in page answering one
question: is the layout on this copy current, and do its hours still stand? This is fix-first item 16 of the October 2026
upgrade brief (`final__judge.json`,
`adjudicate__living-record.json`).

## What the paper says

- Version line, in the venue's timezone, on page 1 and in every page footer of
  the PDF, and at the head and foot of the browser print:
  `v7, issued 16 Oct 14:02, printed 17 Oct 06:02`; a sheet printed before
  approval reads `Draft, printed 17 Oct 06:02`. Dates are included because a
  sheet is usually issued days before the morning it is printed. One function
  writes it: `describeSheetCopy` in `packages/types/src/sheet-paper-check.ts`.
- QR code: an approved copy encodes `/sheet-check?s=<snapshot id>&v=<version>&h=<16 hex of the source hash>&t=<mark of the printed hours>&p=<printed minute>`;
  a draft copy encodes `/sheet-check?c=<working-copy handle>&p=…`. The PDF adds
  its own printed minute; the browser print's QR comes from the payload
  (`paperCheck.qr`, a module matrix) and carries no printed minute. `t` is 16
  hex of a SHA-256 digest of the layout's id and of the two times that very copy
  prints from, when guests come in and when set-up opens, in whole minutes
  (`printedHoursMark` in `services/sheet-paper-check.ts`). The id is in it so
  that nobody can work the hours out from a link alone. Like the handle below,
  the way it is made is fixed for good. A sheet that has no hours carries no
  `t`, and neither does an approved copy printed before the mark.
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

The page lists its rows as they are, and a chair at a table is none of them. Its
note stands above the list and on the page's own print, under the number that it
has on the PDF, and that number stands beside its chairs on the page's plan
(`seatedChairNotesOnPlan`, `components/hallkeeper/ChairNotes.tsx`). The PDF reads
every run of spaces in a sheet as one before it numbers the notes, and the page
does the same to the notes by the same rule (`wordsAsPrinted` in
`sheet-brief.ts`): whatever else is to agree with the paper's words reads them
with it too. `lib/chair-note-marks.ts` finds each number its place on the page's
plan: beside its chair, never on it nor on another that has a note, at the size
that the plan is really drawn at.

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
compared them. It never returns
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
WHAT changed. Nothing on an open sheet or the reviews desk says that the hours
have moved since a copy was printed.

How many the room is set for is not compared. It is read from the event as the
sheet is opened or printed ([below](#how-many-the-room-is-set-for)), so it too
can change while the version stays, and a copy carries no mark of it. The check
therefore vouches for the layout and the hours alone: its headline is "This is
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
- `packages/web/src/pages/__tests__/SheetCheckPage.test.tsx`,
  `src/__tests__/sheet-check-sw.test.ts`, and the print cases in
  `src/pages/__tests__/HallkeeperPage.test.tsx`.

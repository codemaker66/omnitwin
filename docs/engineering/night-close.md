# The night's close

What the floor hands on when the building is shut (T-1065): when the last guest left, what was used, what was
damaged, with photographs, and notes about the building. The office looks through it later and says what is charged,
or that nothing is. The floor writes and closes it on the Day Board, under "Close the night"; the office looks through
it on the dashboard, under Nights. Both read the same sentences, made by the same function: where the floor has a
camera under a thing, the office has a price.

## Where it lives

| Part | Code |
| --- | --- |
| Contracts, limits and the times it may be written | `packages/types/src/night-close.ts` (`nightWindow`, `nightStanding`, the strict write schemas, `NIGHT_PHOTO_MONTHS`) |
| Tables | the migration tagged `night_close` in `packages/api/drizzle/`: `venue_nights`, `venue_night_closes`, `venue_night_items`, `venue_night_item_photos` |
| Routes | `packages/api/src/routes/night-close.ts` (`/venues/:venueId/nights`) |
| Rules | `packages/api/src/services/night-close.ts` |
| Photographs, and how long they are kept | `packages/api/src/services/night-photos.ts`, run by `cleanupOrphanedFiles` in `services/cleanup.ts`; asked for at `POST /uploads/presigned` with the context `night_close` |
| Erasure | `packages/api/src/services/night-erasure.ts`, called by `services/people-erasure.ts` |
| The line on the Day Board, and the panel it opens | `packages/web/src/pages/hallkeeper/night/`: `use-board-nights.ts` and `NightLine.tsx` on the board's own code; `NightClose.tsx` and its parts, fetched ahead (`night-panel-code.ts`) |
| Which night it is | the board's own day, `packages/web/src/pages/hallkeeper/lib/board-day.ts`; the hour it turns at, as this device last read it, in `kept-boundary-hour.ts` beside it |
| The office's page | `packages/web/src/components/dashboard/NightsDesk.tsx` and `nights/` beside it: `use-nights-list.ts` (the list, kept current), `BuildingNotes.tsx`, `NightsLedger.tsx`, `NightPanel.tsx` with a `ThingDecision.tsx` under each thing, `night-review-draft.ts` (what is typed against what is saved), `use-night-presses.ts` (the look through and the close), `nights-waiting.ts` (the number in the menu) |
| The night in sentences | `packages/web/src/lib/night-account.ts` (what is there, what is missing), `night-words.ts` (what holds a press up, and what to do about one that was refused) |
| What is pressed and not at the venue yet | `packages/web/src/lib/night-outbox.ts`, over `night-shelf.ts` and `night-kept.ts`; a photograph is made small by `night-photo.ts` |
| Proof of the screens | `night/__tests__/` beside the panel, `__tests__/DayBoardNight.test.tsx`, `NightsDesk.test.tsx` and `nights/__tests__/` in `components/dashboard/`, `DashboardPage.nights-link.test.tsx`, and the `night-*` suites in `packages/web/src/lib/__tests__/`, against a venue that keeps the server's promises (`src/test/night-venue.ts`) |
| Proof in a browser | `packages/web/e2e/close-the-night.spec.ts`, with the hall in memory (`e2e/support/night-house.ts`): the close through a lost connection, and the office's morning, each on a phone and at a desk. `e2e/journeys/job-20-close-the-night.journey.ts` does both on the real API and database, and counts the clicks |
| Proof of the server | `night-close-postgres`, `cleanup-orphaned-files-postgres`, `people-erasure-postgres` and `uploads` in `packages/api/src/__tests__/`; `packages/types/src/__tests__/night-close.test.ts` |

## Rules the code holds

- **One night, a venue's board day.** To its boundary hour, on the venue's own clock, as the board itself counts
  (`venueClock`). A night has a row from the first thing written on it; before that it reads as open and empty.
- **What the product knows is not asked again.** The rooms used with their Done and Cleaned facts, when the event's own
  record says that it ended, how many lock-up checks are ticked and how many suppliers are still in are read from where
  they are kept, each time.
- **A thing is a record of its own**, with an id made on the device that wrote it. Sent twice it is one, and two people
  writing at once never overwrite each other. A change names the revision it was made from, and is refused where the
  thing has changed since; the page then reads the night again. One taken away stays on record with who took it away,
  and is shown nowhere.
- **The moment is the person's, the arrival is the server's.** Both are kept. The floor writes on the board's day, and on
  the night before for eight hours after the board rolls (`NIGHT_GRACE_MS`), judged by the moment of the press; a press
  made in time may arrive up to seven days late, from a tablet without signal. One more than five minutes ahead of the
  server is refused; a thing, a close or a reopening less far ahead is kept as the server's own now, so that none of
  them holds back or outdates what a right clock says a minute later. The office may write on any of the last 31 board
  days: a broken chair is found on Monday.
- **One close stands at a time.** Each press is a row; the unique index over the live ones decides two at once. One taken
  back stays on record. A thing can still be written afterwards, and is marked as written after the close.
- **The office's review is one press for the whole night.** It names every thing as it was read, by id and revision, with
  an amount in whole pence or nothing, and the review the page showed, so a colleague's decisions are never replaced
  unread. Where a thing came in or changed since, the press is refused and the page reads the night again. When the last
  guest left is not something to decide on: corrected after the review, it leaves that standing. A thing written after
  the review makes the night one to review again, and a night once reviewed is not opened again. **It charges nobody and
  sends nothing.**
- **What the office decided on, the floor leaves alone.** The office may change it or take it away. Either takes its
  decision off, and makes the night one to review again, also when nothing is left on it to decide; the answer says so
  (`review.decisionTakenOff`).
- **Who.** Whoever may see the Day Board reads a night (`canManageVenue`) and the floor writes and closes
  (`canRecordObservation`). Somebody else's thing or close, the review, the amounts and the list of nights are the
  office's (`canAdministerVenue`): a hallkeeper's answer holds no amount and no office note, and says so
  (`figuresShown`). A Venviewer platform administrator passes all three gates at every venue, so reads all of it, the
  photographs and the amounts too, and may write, close and review. Nobody else reads any of it.
- **The order of locks.** The booking first (`FOR KEY SHARE`), then the night (`FOR UPDATE`), then what is on it. An
  erasure takes them in the same order, so that neither waits on the other in a circle.

## Photographs

JPEG, PNG or WebP, up to six on a thing damaged or a note about the building; none on a thing used. They lie in the
private store, are never listed by the upload route, and are read with their night by an address that works for five
minutes. One that no thing names goes after a day, so a page keeps the picture itself until its thing is saved, and
uploads it again on `NIGHT_PHOTO_GONE`. One on a thing goes twelve months after its night: the thing stays and says that
it had one (`photosGone`). The stored picture is deleted before its row, and one whose deletion failed is tried again
the next night. What the privacy page says of them, and of what is written on a night, stands under "The end of a night" in
`packages/web/src/pages/LegalPage.tsx`, once for what is held and once for how long: a change here is a change there.

## On the Day Board

- **Each fact has one place to press it.** A room's Done and Cleaned, the lock-up's ticks and a supplier's Gone go
  through the board's own hooks, and are laid over the night as it was read (`night-facts.ts`): nothing waits for the
  next read to be true. Only the last guest, the things, the close and its reopening go through the outbox.
- **What goes through the outbox is kept on the device first**, under the name of whoever pressed it, and sent in the
  order it was pressed. Nothing goes under somebody else's sign-in. The board reads those rows by itself at every opening;
  the code that sends them comes when there are some, or with the panel's. The night that an answer brings is drawn before
  its press goes from the device's rows, so a press never seems undone in between. An answer, a sign-in or a photograph's
  bytes that never come are given up after half a minute and asked for again.
- **What became of a press is said aloud** (`use-presses.ts`): that it is here; of the last one, that the venue has it; and
  of one that the venue did not take, that it did not, and where the reason stands. Those before the last that reach the
  venue show it on the page and are not read out, and two that are refused one after the other are heard as one.
- **Nothing is called done that the venue has otherwise.** A press that is refused because another version stands there takes
  nothing with it that was pressed after it: the taking away of a new thing, or a time for the last guest that was put back,
  goes to the venue for itself and comes back with its reason and with what stands. The last guest's time is asked of the venue
  also where the one saved is the one that its field was opened on.
- **A night opens without a signal**, for whoever closes up may do it where there is none. The board fetches the panel's code
  once it has a night to offer and its own day has been read, and asks again each minute, and as the connection comes back,
  until it is here. Where it failed twice and the site's own server answers, an older browser is holding on to the failure:
  the panel then offers to load the page again.
- **It is part of what a person leaves on a device** (T-1049). Sign Out counts it with the rest and sends it on a press
  before they go; what this device could not keep is on the page alone, and the question says that it is lost with it. That
  holds for a press that the venue refused too: where nothing waits any more, one that is only here is asked about all the
  same. Their next sign-in here tries what waits once, whichever staff page that lands them on (`send-kept-work.ts`).
- **The other three are not.** A room's press is sent at once and, without a connection, waits in the board's own queue
  (`use-slot-observations.ts`), in no order with the close. A tick and a Gone are sent at once and never kept: where one
  was not recorded, or may not have gone through, the page says so and it is pressed again.
- **An open night is kept by its date.** The board rolls over at its boundary hour, or is turned to another day, and the
  panel stays on the night it was opened on, with what is typed in it. What is typed lives as long as the page, not as
  long as the panel (`night-drafts.ts`). A photograph that is still being made small is counted there too: its thing waits for
  it wherever it is sent from (`sendForm`), and does not go without one that could not be kept before the person is told. What
  is in the form at the press is what goes: until it has, or could not, the form takes nothing more and says what it waits
  for, also in a panel that was put away and opened again. The other two forms can be written in meanwhile. One that the
  browser never finishes is given up after half a minute, each by itself, and is told of in the same way. After the wait the
  thing goes only while whoever wrote it is still the one signed in. The night is last night until the board has gone on once
  more, and from then on its line and its panel call it by its date (`passedNight`).
- **What waits for another night says what holds it up** (`NightOthersWork`): a photograph, and with which thing, a sign-in that
  has run out, or the connection. It has the open night's own way on for the first two: send the thing without its photographs,
  or sign in again.
- **The line says what matters most and no more**: what the venue refused, then what waits on this device, then how far
  the night is. It goes by the bookings, and never says that a room was not used. It never opens the panel by itself.
- **No night is offered before it is known which one it is.** After midnight that depends on the venue's boundary hour. A
  device keeps the hour it last read, and goes by it while the venue cannot be reached, so a page opened at 00:40 without
  a connection still has the night that is being closed. Where it never read one, the board says so in the line's place
  and asks again every half minute. From noon to midnight every hour gives the same night, and the line is drawn.
- **A double tap is one press.** A button that comes where another was pressed takes no press for half a second
  (`use-presses.ts`): Cleaned after Done, opening the night again after its close, and the close after a form above it was
  added or left out and went from over it. A press on something else just before never holds the close up.
- **It is for this venue's own floor**: `onFloor` in `DayBoardPage.tsx`. A platform administrator without a role on that
  floor is let in by the server, but has no line here. The wall never has one. Whoever is not on the floor any more while a
  press of theirs is still on the device reads that it is, and to ask the office.
- **A suggested time is never recorded as said.** The last guest's field offers the latest moment at which a room was
  done, or booked to end, and says where it comes from; it is sent only by Save.
- **In the morning it leads the office on.** Under last night's line, while that night is closed and not looked through,
  whoever administers the venue has how many of its things nobody has decided on, and it opens the night on the office's
  page.

## On the office's page

- **Who.** `NIGHTS_ROLES` is the page's copy of `canAdministerVenue`, so nobody is led to a refusal. The menu asks how
  many nights are to look through as it is opened, from `toLookThrough`, which the server counts over every night and
  not over the page of the list that it sends; a number that could not be read is not said.
- **What the morning needs comes first**: the notes about the building from every night not looked through, the open one
  included, then the nights, newest first. The list says who closed each and who looked it through (`reviewedByName`).
- **Nothing is chosen for anybody.** A thing not decided on is named beside the press, and the press then goes to it
  instead of being sent. An amount follows `lib/money-input.ts`: 2,800 is two thousand eight hundred, and 42,50 is
  refused with a mark at the field.
- **Typed work is measured against the night it was typed on** (`readReview`). A thing that is new asks for its decision,
  one whose words changed asks whether the amount still stands, and one that a colleague decided on meanwhile shows both
  versions. What was already decided stays as it is, and is sent back as it was read, unless somebody presses Change.
- **A lost answer is not a failure.** The page says that nobody can tell, reads the night again, and says what that
  shows. The look through is sent only by a press, never again by itself.
- **What is typed is kept while the page is left**, under the person's own name (`desk-words.ts`), named on the sheet,
  and at Sign Out.
- **A night that no close has reached** can be closed here for as long as the office may write on it, and then looked
  through, where something is written on it or the last guest's time is kept. An older night with neither is on no list:
  the page offers no way to it but its typed address, and never says that every night has been looked through. A close may
  still wait on somebody's phone, and the page says so beside the press. Tonight's is closed by the floor.

## Going back

Going back is a revert of the code that is released like any change and keeps the migration's file, its journal entry
and the tables. The image from before cannot simply be put back: once the migration is applied, an image whose journal
lacks it is refused before it starts ([Reversing a data migration, and rolling back past
one](deploy-ordering.md#reversing-a-data-migration-and-rolling-back-past-one)). The tables are never dropped, not even
empty: the ledger would still say that they were made, so no later release would make them again, and an erasure and the
nightly clean-up would fail without them.

Once a night is written on the live site, or a first photograph is uploaded for one: forward only. The code from before
reads and writes none of the tables, so its nightly clean-up does not know the photographs, and its erasure does not know
the words. While it served, an erasure would need the nights looked at by hand
([the runbook](../operations/erasure-requests.md)) and no photograph would go at its twelve months.

## Limits

- The office is told of a closed night by the number in the menu and by the board's line, and by nothing that is sent.
- The office cannot add, change or take away a thing on its own page: the panel on the Day Board does that, for tonight
  and for last night. For the days before, the server takes it from the office, and no screen offers it. A press of the floor's
  that comes too late says so (`overWords`), and sends nobody to a page that has no press for it: only a close has one there.
- The board has to have stood open once with a signal, until it had fetched what a night opens. With no connection at all
  neither the page nor its files can be had, so a tab that the phone let go of does not open again there; what was pressed
  stays on the device.
- Away from the Day Board what waits is tried once, as its author signs in, and at Sign Out on their press. Only the open
  board goes on trying.
- A photograph is drawn again before it is kept, which leaves out where it was taken and on whose phone. One that the
  browser cannot draw is sent as it was taken.
- A second tab of the board that was open already does not say what waits on the device until it opens a night or is
  loaded again. What waits is sent from the first all the same.
- On a connection that takes requests and never answers, a board opened after midnight on a device that knows the hour
  has no line for up to 25 seconds, until the read of the hour is given up.
- A name in a photograph's own picture cannot be found by a search, and a first name alone or a phone number in the words
  stays after an erasure, as in every other kept note.
- An amount decided here is on no invoice yet.
- What waits on a device is not reached by an erasure: it arrives with the name in it, up to seven days later, and
  [the runbook](../operations/erasure-requests.md) says to look again.
- Sign Out calls a correction that the full device could not keep lost. The older words of that thing are kept, and are sent
  at the next sign-in.
- Where the browser's store is wiped while the page is open, what waited there goes without a word.
- Sign Out offers to send what waits also to somebody who is not on the floor any more, whose press the venue refuses.
- On a device whose clock runs behind, a close that is older than the last reopening is refused with the words that the night
  was opened again after it, though it was pressed later.
- A close that a venue refused stays with whoever pressed it, also when they work at another venue by now: "Close the night
  now" beside it then closes that other venue's night of the same date. To be mended before a second venue works with this.

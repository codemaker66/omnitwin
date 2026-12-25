# The night's close

What the floor hands on when the building is shut (T-1065): when the last guest left, what was used, what was
damaged, with photographs, and notes about the building. The office looks through it later and says what is charged,
or that nothing is. The server keeps all of it now; no screen writes or shows it yet. The Day Board's "Close the
night" and the office's morning list come next.

## Where it lives

| Part | Code |
| --- | --- |
| Contracts, limits and the times it may be written | `packages/types/src/night-close.ts` (`nightWindow`, `nightStanding`, the strict write schemas, `NIGHT_PHOTO_MONTHS`) |
| Tables | the migration tagged `night_close` in `packages/api/drizzle/`: `venue_nights`, `venue_night_closes`, `venue_night_items`, `venue_night_item_photos` |
| Routes | `packages/api/src/routes/night-close.ts` (`/venues/:venueId/nights`) |
| Rules | `packages/api/src/services/night-close.ts` |
| Photographs, and how long they are kept | `packages/api/src/services/night-photos.ts`, run by `cleanupOrphanedFiles` in `services/cleanup.ts`; asked for at `POST /uploads/presigned` with the context `night_close` |
| Erasure | `packages/api/src/services/night-erasure.ts`, called by `services/people-erasure.ts` |
| Proof | `night-close-postgres`, `cleanup-orphaned-files-postgres`, `people-erasure-postgres` and `uploads` in `packages/api/src/__tests__/`; `packages/types/src/__tests__/night-close.test.ts` |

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
  server is refused. The office may write on any of the last 31 board days: a broken chair is found on Monday.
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
the next night.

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

- No screen writes or shows a night yet.
- The privacy page does not speak of photographs of damage or of notes on a night. It has to before a screen lets anybody
  write one.
- A name in a photograph's own picture cannot be found by a search, and a first name alone or a phone number in the words
  stays after an erasure, as in every other kept note.
- An amount decided here is on no invoice yet.

# T-976: one read of an event's booked times and stock

- Status: built on its branch and open as a pull request. Its cases run on the pull request's own runs on hosted
  runners (below); the latest changes have not run yet.
- Impact: 3. Effort: 1 day. Dependencies: none. Part of T-924.
- Source: the planner's bridge needs, for one event, its booked rooms and times, its phases and the stock it may
  plan against, in one answer it can compare before it writes, without opening a second way into the event.

## What the read gives, and to whom

`GET /events/:eventId/planning-context?configurationId=<optional uuid>`, signed in. It writes nothing. The reader,
the grant and every row are read in one read-only repeatable-read transaction. The venue is the event's own; the
caller names no venue and no time range. Every answer carries `Cache-Control: private, no-store`.

- **Who is admitted** is exactly who reads the event's client schedule today (`readEventScheduleGrant`, now shared
  by both reads): platform administrators and the venue's administrators, managers, staff and hallkeepers; and a
  client or legacy planner through a live, non-preview layout they own, linked to the event in this venue's live
  room. A layout named in the query must be one of those links, for the house too. Sales, caterers, another venue's
  team, a client without a link and a holder of a view-only link get nothing.
- **Every refusal is the same 404** with its own code, `EVENT_CONTEXT_NOT_FOUND`: a missing event, another venue's
  event, an event this reader has no link to and an unlinked layout cannot be told apart, and a 404 without that code
  did not come from this read. A malformed id or an unknown query field is 400 `VALIDATION_ERROR`; no sign-in is 401.
- **The body** is `{ data: answer }`, the shape the API's other reads answer in. **The answer** carries `envelope`
  (`event-context.v1`), `serverNow`, `withheld` (which of `rank`, `stock`, `assessments` this reader is not shown),
  `unavailable` (what this reader may see but could not be given this time, with a code; empty otherwise) and
  `digest`, the SHA-256 of the canonical JSON of `{ withheld, data }` (keys sorted, no prefix), which
  `eventPlanningContextDigest` in `@omnitwin/types` recomputes. `serverNow` and `unavailable` are outside the digest.
  `data` holds:
  - the venue: id, slug, name, IANA time zone, last change;
  - the event: id, name, type, status, start and end, its working guest count (null when none was stated: the stored
    count defaults to 0, so 0 is sent as unknown), last change. The working guest count is the only headcount: the
    guaranteed, expected and set-for headcounts, which no read serves today, the client's name, notes and prices are
    not in it;
  - its booked rooms: active holds and ink in this venue's live rooms, earliest first, each with the room's id, slug
    and name, start, end and last change. The house sees a hold's place on the option ladder and its joint flag; for
    anyone else both are null and `withheld` names `rank`. Released, expired, cancelled and lost bookings, prospects,
    titles, notes, owners and next actions are not in it;
  - its phases in their order, with room (id, slug, name) or none, name, template key, start, end (start plus
    duration) and last change; an unscheduled phase has null start and end. Set-up is the key-less phase named
    "Setup" and clear-down the `breakdown` key, as the event keeps them;
  - its stock, for those who may read the venue's stock today (`canReadInventory`: the venue's administrators,
    managers, staff and hallkeepers, and a platform administrator), else null: what the venue owns of each counted
    item (item, stock revision, owned quantity); and, for the venue's administrators and managers only
    (`canAdjustVenueInventory`), else null, an assessment for each window of the event's occupied time. A platform
    administrator who is not one of the venue's administrators or managers is shown the holdings, as in the
    venue's own stock read, and no assessment. The client's side, a client or a legacy planner, is shown no stock
    in this read, whether or not the planner's account carries a venue.
- **The assessment** reuses the venue's stock assessment (`loadInventorySources`, `buildInventoryAssessment`)
  unchanged. Windows are the event's booked rooms and timed phases, merged, cut into stretches of at most 31 days,
  and cut once more where the event is under way: at the first start or end of one of its own bookings or phases
  still ahead, or, where none is ahead (one booking with no timed phase, or the stretch after the last phase), at the
  next whole hour UTC. The part already begun is labelled `historical_unsupported`, as the assessment labels any
  window that has begun, and the rest is still assessed; because the cut is a fixed instant, repeated reads give the
  same windows until that instant passes, an hour at most for the hour's cut. For each item the venue has counted, or
  this event asks for, each stretch gives total, usable, this event's own approved allocation (`commitmentsFor`, now
  exported unchanged), remaining (signed: below zero is a shortage, never clamped) and shortage, with the window's
  coverage (`complete`, `partial`, `historical_unsupported`), the scope (placed catalogue objects in verified frozen
  layouts only) and the assessment's own digest, which stock decisions already require. Sources, issues, remedies
  and every other event's, release's and commitment's identity stay on the server.
- **When the assessment refuses the venue** (more source records than it verifies, `INVENTORY_SOURCE_LIMIT`, or a
  stored reservation scope that does not add up, `INVENTORY_SCOPE_INTEGRITY`, such as a phase recorded in another
  venue's room), the read still answers everything else. The assessments are null, `unavailable` names them with the
  code, and `withheld` does not: withheld means "not shown to this reader", unavailable means "could not be given".
  The refusal is logged with the event's id, at error level for the integrity failure and warning level for the
  limit. Any other failure fails the read as before.
- **The digest** moves when a booked room, a phase, the event, the venue or a holding changes, a removed phase or
  booking included, and when what the reader is shown changes. The venue, the event, each booked room and each phase
  carry their last-change time, and that time is under the digest: a save that stamps it moves the digest for every
  reader of the event, a client included, even when it changed nothing else that is sent. A note or a next action
  saved on a booking through the Diary is such a save: the booking's own update stamps the time whatever field it
  saves, and a database case asserts it. So, by reading their writers and with no case of their own, are an edit of
  the event's notes or client name, an edit of a phase's notes, and an edit of the venue. The digest does not move
  for another venue's stock or another venue's event. For a reader shown assessments it also moves when the
  assessment's own digest moves, which includes other events' demand in the same hours, and when a window's cut
  moves. A reader treats a moved digest as "read again", not as news of what changed: it says the answer differs,
  not that the times or the stock did.

## What the platform does not store today

- Booked set-up and release times as fields of their own: a booking has one start and end, set-up and clear-down are
  phases, and a turnaround is a rule, not a booked time. The read shows them as the event keeps them.
- Any mapping from a planner's draft or activity ids to bookings and phases. The read never infers one from a title,
  a rank or a time; until the house records one, an activity is shown as booked only where the Diary records it.
- Stock demand beyond placed catalogue objects in verified frozen layouts: a partial coverage cannot promise supply.

## How it is checked

On the pull request's runs on hosted runners. The first run failed in one job, the database gates: all seven
cases of the new suite passed and the suite then failed in its own teardown, which deleted the two approved
reservations its fixture had recorded. The schema keeps approved reservations immutable (the trigger on
`inventory_reservation_releases` refuses an update or a delete), so the teardown was removed and the fixtures stay
in the disposable database, as in the stock decision suites. Nothing else in the suite updates or deletes a
reservation. The changes made since that run have not run yet.

- `packages/types/src/__tests__/event-planning-context.test.ts`: the strict shape and the body under `data`; the
  digest bound to what is withheld and the data, and different for equal data shown to two readers; `withheld` and
  `unavailable` consistent with null stock, null assessments and absent ranks, never both for one part; the working
  guest count as the only headcount, null when unstated; no rank on ink; signed remainders; phase ends.
- `packages/api/src/__tests__/event-planning-context-windows.test.ts`: merging, the 31-day cut, the cut at the next
  own boundary and its stability, the cut at the next whole hour UTC where no own boundary is ahead, an event with no
  timed occupation.
- `packages/api/src/__tests__/event-planning-context-postgres.test.ts`, on migrated disposable PostgreSQL through the
  route (in the event access gate, `test:event-access-db`): the full answer for the venue's administrator, with this
  event's six chairs counted once and a neighbour's six making two short from 15:00 to 20:00, and none of the three
  stored headcounts beyond the working count; every role (platform administrator, administrator, manager, staff,
  hallkeeper, sales, caterer, linked and unlinked client, a legacy planner of the venue and one with no venue,
  another venue's administrator and staff); nothing internal in a client's or a planner's answer; the same 404 for
  another venue's event, an unknown event and an unlinked layout, and for a client whose layout has become a public
  preview, been deleted or is linked through an archived variant; a client whose own layout is linked to another
  event of the venue reads that event and never this one; a phase in another venue's room left out, and the venue's
  administrator still answered, with assessments unavailable and the refusal logged, when the assessment refuses
  because of it; an event with no timed occupation; an event under way; the digest moving, for the venue's
  administrator, staff and a client alike, when a note and a next action are saved on the event's booking through
  the booking's own update, with the booked room's last-change time the only thing that moved for staff and the
  client and neither the note nor the action sent; the digest changing when a booked room, a phase or a holding
  changes, and not for another venue's stock or another venue's event.
- `packages/api/src/__tests__/client-event-schedule-postgres.test.ts` (unchanged) proves the client schedule still
  admits and refuses as before now that its grant is shared.

## Open

- The venue's own stock read still admits a legacy planner whose account carries the venue (`INVENTORY_READ_ROLES`);
  this read no longer follows it. Whether that role belongs in the stock read is a separate small task.
- A platform administrator whose stored venue role is `client` or `planner` is read by that role for stock here:
  rank shown, stock withheld.
- Each record's last-change time goes to every reader and is under the digest. So a client's answer shows when the
  house last saved a booking, and any save of a booking, a phase, the event or the venue makes every reader's copy
  read as changed, whatever was saved. Both stand as built.
- The reason a part is unavailable is outside the digest: a change from one refusal code to the other alone does not
  move it.
- The cost of the assessment on a long event has not been timed on a real venue, and the number of stretches one
  read assesses has no upper limit: one assessment runs for each stretch of at most 31 days of the event's occupied
  time, stretches already past included.
- Holdings are what the venue owns. A retired stock record is listed with its owned count, and damaged or
  unavailable units are inside the count. Only an assessment says what is usable, and a reader shown holdings
  without assessments is not told the difference.
- If the read's own check of its answer fails (a stored row the strict shape refuses), the API's general error
  handling answers 400 `VALIDATION_ERROR`, which is neither logged nor reported as a server error. No case reaches
  it.
- The stock assessment's integrity refusal is logged at error level with the event's id on every read; it is not
  sent to the error reporter.
- Held by no case: the read's one read-only repeatable-read transaction (no case fails if its options are removed);
  the warning-level log line for the source limit; and, in the case for a venue the assessment refuses, a second
  event with something to assess that the refusal does not reach.
- The bridge has no event id to ask with until the plan's own read names the events a plan is linked to.

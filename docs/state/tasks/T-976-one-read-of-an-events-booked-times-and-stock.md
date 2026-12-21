# T-976: one read of an event's booked times and stock

- Status: built on its branch; its cases are left to the pull request's own runs on hosted runners (below). Pull
  request to follow.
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
- **The answer**: `envelope` (`event-context.v1`), `serverNow`, `withheld` (which of `rank`, `stock`, `assessments`
  this reader is not shown) and `digest`, the SHA-256 of the canonical JSON of `data` (keys sorted, no prefix), which
  `eventPlanningContextDigest` in `@omnitwin/types` recomputes. `data` holds:
  - the venue: id, slug, name, IANA time zone, last change;
  - the event: id, name, type, status, start and end, its working guest count (null when none was stated: the stored
    count defaults to 0, so 0 is sent as unknown), the expected and set-for headcounts as stored (null when not
    stated), last change. The guaranteed headcount, the client's name, notes and prices are not in it;
  - its booked rooms: active holds and ink in this venue's live rooms, earliest first, each with the room's id, slug
    and name, start, end and last change. The house sees a hold's place on the option ladder and its joint flag; for
    anyone else both are null and `withheld` names `rank`. Released, expired, cancelled and lost bookings, prospects,
    titles, notes, owners and next actions are not in it;
  - its phases in their order, with room (id, slug, name) or none, name, template key, start, end (start plus
    duration) and last change; an unscheduled phase has null start and end. Set-up is the key-less phase named
    "Setup" and clear-down the `breakdown` key, as the event keeps them;
  - its stock, for those who may read the venue's stock today (`canReadInventory`), else null: what the venue owns
    of each counted item (item, stock revision, owned quantity); and, for the venue's administrators and managers
    only (`canAdjustVenueInventory`), else null, an assessment for each window of the event's occupied time.
- **The assessment** reuses the venue's stock assessment (`loadInventorySources`, `buildInventoryAssessment`)
  unchanged. Windows are the event's booked rooms and timed phases, merged, cut into stretches of at most 31 days,
  and cut once more where the event is under way: at the first start or end of one of its own bookings or phases
  still ahead. The part already begun is labelled `historical_unsupported`, as the assessment labels any window that
  has begun, and the rest is still assessed; because the cut is one of the event's own instants, repeated reads give
  the same windows until that instant passes. For each item the venue has counted, or this event asks for, each
  stretch gives total, usable, this event's own approved allocation (`commitmentsFor`, now exported unchanged),
  remaining (signed: below zero is a shortage, never clamped) and shortage, with the window's coverage
  (`complete`, `partial`, `historical_unsupported`), the scope (placed catalogue objects in verified frozen layouts
  only) and the assessment's own digest, which stock decisions already require. Sources, issues, remedies and every
  other event's, release's and commitment's identity stay on the server.
- **The digest** moves when a booked room, a phase, the event, the venue or a holding changes, a removed phase or
  booking included, and not for a note, a next action, another venue's stock or another venue's event. For a reader
  shown assessments it also moves when the assessment's own digest moves, which includes other events' demand in the
  same hours.

## What the platform does not store today

- Booked set-up and release times as fields of their own: a booking has one start and end, set-up and clear-down are
  phases, and a turnaround is a rule, not a booked time. The read shows them as the event keeps them.
- Any mapping from a planner's draft or activity ids to bookings and phases. The read never infers one from a title,
  a rank or a time; until the house records one, an activity is shown as booked only where the Diary records it.
- Stock demand beyond placed catalogue objects in verified frozen layouts: a partial coverage cannot promise supply.

## How it is checked

Left to the pull request's runs on hosted runners; nothing below has been run on this branch yet.

- `packages/types/src/__tests__/event-planning-context.test.ts`: the strict shape, the digest bound to its data,
  `withheld` consistent with null stock and absent ranks, an unstated headcount null, no rank on ink, signed
  remainders, phase ends.
- `packages/api/src/__tests__/event-planning-context-windows.test.ts`: merging, the 31-day cut, the cut at the next
  own boundary and its stability, an event with no timed occupation.
- `packages/api/src/__tests__/event-planning-context-postgres.test.ts`, on migrated disposable PostgreSQL through the
  route (added to the event access gate, `test:event-access-db`): the full answer for the venue's administrator,
  with this event's six chairs counted once and a neighbour's six making two short from 15:00 to 20:00; every role
  (platform administrator, administrator, manager, staff, hallkeeper, sales, caterer, linked and unlinked client,
  legacy planner, another venue's administrator and staff); the same 404 for another venue's event, an unknown
  event and an unlinked layout; an event with no timed occupation; an event under way; the digest changing when a
  booked room, a phase or a holding changes and not otherwise.
- `packages/api/src/__tests__/client-event-schedule-postgres.test.ts` (unchanged) proves the client schedule still
  admits and refuses as before now that its grant is shared.

## Open

- A legacy planner whose account carries a venue reads that venue's stock holdings today (`canReadInventory`), and
  so reads them here, while a client does not. Kept as today's rule; whether it is meant is a product decision.
- The bridge has no event id to ask with until the plan's own read names the events a plan is linked to.

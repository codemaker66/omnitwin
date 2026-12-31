# Client event access

Implementation decision for Goal15/F03, 15 September 2026, with the rule of who may see an event made anew on 27 December 2026
([T-1155](../state/tasks/T-1155-who-may-see-an-event.md)), and the office's own screen and letter on 28 December
([T-1156](../state/tasks/T-1156-the-office-lets-a-client-in.md)). Until then a client saw an event by owning a floor plan that was linked to it.

## Current authority

The production authentication bridge resolves the verified Clerk identity to the current `users` row on each HTTP request. Its `role`, `venueId` and `platformRole` are the current v1 authority. Workspace membership records remain an onboarding shell; cancelling a pending invitation does not revoke an accepted account. Removing someone from a venue's Team tab (T-802) does: the row becomes a customer with no venue, every layout it owned at that venue loses its owner, and what let it in to an event there as a customer ends. What it owns, and what it is let in to, at another venue stays ([live co-editing's access notes](live-coediting.md#operating-limits) give the whole effect).

`client` and `planner` are equivalent customer roles. Neither receives venue-wide Diary, room timelines, internal event plans, operations, mission control or revenue data simply because it created an event. Current venue staff, hallkeepers and admins retain the operational authority already defined by `canManageVenue`; platform administration remains explicit. Configuration ownership continues to govern ordinary saved-layout operations and standalone configuration handoff packs. An event-bound handoff also requires current internal-event authority.

## Who may see an event

**A customer may see an event while a live row in `event_participants` has their account on it.** One helper asks it (`packages/api/src/services/event-participation.ts`: `letsIn`, `maySeeEvent`, `eventsLetInTo`, `clientsOfEvent`), and every door goes by that helper: the schedule and the planning context, the client's home, messages, requests, a room's day, proposing a time, what a phone is told, and what a floor plan's sheet says of the event. It is read against the rows with every question and kept nowhere, so taking somebody off closes every door with the next one.

A row lets its account in while it is not removed, has been taken up, the account is a customer's, and the event and its venue are there. The rule says who may see an event, not what is listed: the client's home leaves out an event that was lost or cancelled, and the schedule lists only plans of the reader's own. The page of such an event still opens for whoever was let in: it says that the venue has it down as not going ahead, shows no times and offers nothing to ask for, and keeps what was asked and said.

Nothing else lets a customer in: not a floor plan of theirs that is linked to the event, not an address on its enquiry, its proposal or its contract, not the People Book.

- **Letting somebody in.** `POST /events/:eventId/participants` with an address, for whoever may write the event (`canWriteEvents`). The same address again lets nobody in anew: at most it puts the name right. The answer never says whether an account has the address: until somebody takes the row up, the venue reads only that nobody has. An event that was lost or cancelled takes nobody new. One venue lets in 60 people in an hour at most (`TOO_MANY_LET_IN`), counted with those taken off again, for each was written to. Once the row stands, [one letter](#the-one-letter) tells them.
- **Taking it up.** `POST /me/event-invitations/take-up`, asked by a client's own pages before they read anything. It takes up every live row for the account's own address, which is written only from one that the sign-in service has verified. It is the last one written here: after a change of address at that service the old one counts until its notice has arrived, a matter of seconds as a rule. From then on the row is the account's, whatever address it has later. An account that works for a venue or for Venviewer takes up nothing, and its page says so. It changes no role and makes no account.
- **Somebody with no account here** gets one at their first sign-in with that address: a client's, at no venue, whatever the row's part is ([access policy](../operations/auth-access-policy.md)). An account on record, a pending invitation to a team and an approved domain come first. The sign-in takes nothing up; the page does. It reads the same rows as the take-up, but not those of an event that is deleted.
- **Putting an address right.** The same request with `insteadOf`, the row whose address was wrong: that one is taken off and the new one let in, both or neither. Where somebody has come in by the first address meanwhile, nothing changes (`ALREADY_TAKEN_UP`). Where the right address is on the list already, the wrong one is taken off and nobody is let in.
- **The name** is what the venue calls them, and belongs to the row until somebody takes it up. The same request with another name for an address on the list puts it right and sends no letter. The name that merely stood in the form is no correction: an address put right to one on the list leaves that row its own name. Once somebody has come, the name stays, and the page says so.
- **Taking somebody off.** `POST /events/:eventId/participants/:participantId/removal`. The row stays, with who ended it and when. Let in again, they get a row of their own.
- **An account that is deleted**, or taken off a venue's team, ends its rows, and those of its address that nobody had taken up (`endWithAccount`).
- **An erasure** deletes what let the person in, and the 24-month pass keeps somebody while an event that they are let in to is ahead or was in those months ([erasure requests](../operations/erasure-requests.md)). Where the venue has no record of the person, the pass deletes the row itself, 24 months after the last day of the event.

An event has at most one live row for an address and one for an account, by the database's own rule (migration `*_event_participants`). A writer of several rows holds them by their ids; one of a single event holds the event first (`FOR NO KEY UPDATE`), and reads its colleague's right after that wait.

Because a row can make an account, letting an address in and taking it off hold that address's own lock (`lockAuthEmail`), which a first sign-in, a team invitation and a deleted account hold too. Two addresses, as when one is put right, are locked in alphabetical order. The lock comes before every row: before an account, and before the event. The lock under which a venue's last hour is counted comes last, after the event and its rows. A removal knows the address only from the row, so it reads that, takes the lock, and reads the row again. A take-up, an erasure and the 24-month pass do not take it. A first sign-in reads its rows under a share lock, so it waits for whoever is ending one and then finds it gone, or they wait until the account is made.

**Everybody with a sign-in here who saw an event by a linked plan before that release has a row**, made by the migration and marked `origin = 'migration'`. An account that had been closed by then has none. The venue reads of them that neither moment is on record.

### What the venue reads of it

`GET /events/:eventId/participants`, by who asks:

- **Whoever may write the event** reads everybody who is let in and who was taken off, what is known of each letter, whom the venue's own records name for the event (`candidates`), what the letter would say, the page's address, and why no letter goes from here where none does.
- **The venue's other people who read its events**, hallkeepers among them, read who can open the page by name, and whether they have come. No address, no letter, no day. An address that somebody wrote down as the name is left out too.
- **Everybody else** reads that the event is not there.

`candidates` are the client of the event's proposals, of its deals and of its enquiries, each address once, the surest source first: an accepted proposal, another proposal, a deal, an enquiry. It spares a colleague the typing and lets nobody in.

### The one letter

Letting somebody in writes the row, and then sends one letter (`services/event-invitations.ts`). Its words are `eventInvitationLetter` in the shared types: the desk shows them before the press and the API sends the same. It leaves out what nobody has recorded, such as the day or a name.

- **One letter for one row.** Its key is `event-invitation:<row id>`, also when it is sent again, so it goes once however often it is asked for. Once the email service may have forgotten the key, after 23 hours, one that may have gone is not sent again. What became of it is read from its `email_sends` row and kept nowhere else.
- **What it says can change between two tries**: the event is renamed, or the name put right. Where nobody heard of the first, the email service then answers that this key came with other contents. It keeps a key only for an email it took, so that answer says that the first one went, and the row reads as sent at the time of that first try. Only a letter whose address cannot change between two tries is read so (`OnceOnlySend.oneAddress`); the emails of a decision stay "nobody can tell".
- **The letter goes after the row, never before it.** The row is what the office wanted: one without a record of a letter reads as on its way for 75 seconds, and after that as not sent, with "Send the letter again" (`POST /events/:eventId/participants/:participantId/letter`).
- **It is held back by what is true as it goes.** Somebody taken off meanwhile, or an event called off, gets none. Both rows are held until the letter's record is written.
- **What the colleague read is what goes.** The press sends along what the letter on the page said of the event (`shown`). Where its name or its day has changed since, nobody is let in and nothing goes (`EVENT_CHANGED`).
- **Its link is the page's plain address.** It opens nothing by itself: whoever holds it has to sign in with the address that was let in.
- **Where email is not set up**, they can be let in all the same. The page says beforehand that no letter goes, and gives the address to tell them oneself.
- A test venue's letter goes to its own address ([a marked test venue](test-venue.md)). The record of a letter goes with the row at an erasure, in the 24-month pass, and when an account ends.

### Where the office does it

"The client's own page" stands on the event's own day (`/ops/events/:eventId`, `components/shared/client-page/`). An accepted proposal has a line that leads there and opens the form (`ClientPageLine.tsx`, `#client-page`); there is no second form. From either it is two presses with nothing typed, where the venue's records name one client.

What it says never goes past what is known: a letter "went" when the email service took it, nobody "has read" it, and what the page calls signing in is the moment the row was taken up. Without an answer to a press it reads the list again and says what stands there, or that nobody can tell. Refused the next time, it says why, and that nobody can tell about the first, until the list has been read.

The press of the form says what it does by the list as the page knows it: let them in, put it right, or put the name right, and "and send the letter" only where one goes with it. In the letter's place it says why none goes.

What somebody types waits for the person it was typed for (`let-in-draft.ts`). Another form opened meanwhile puts it aside and says so at the press that opens it again; "Not now" puts away only the form that is open. Sign Out and leaving the page name what waits.

### The same answer for an event that is not theirs and for one that is not there

A customer's own doors answer alike for both, with the same status and the same words: 404 from the schedule and the planning context, 403 from a room's day, a proposed time, a request and the conversation. The office's doors ask the role before they look an event up (`canEverAccessInternalEvent`, `canEverManageCommercial`), so they answer 403 either way, or an empty list. A handoff pack, one request, one conversation and one floor plan are asked for by an id of their own, which is random: those still answer 404 for one that is not there and 403 for one that is not theirs.

### What the owner of a linked plan reads, who is not let in

| Of what | What they read |
|---|---|
| The floor plan itself | All of it, and they can save, rename, share and send it, as before: it is theirs |
| "Your events" | The plan, among their own; no event, and the plan names none |
| The event's page, its schedule, messages, requests and room | The answer for an event that is not there |
| The plan's sheet, on the page and printed | The room, the layout and what they wrote themselves. In place of the event's hours: "Ask the venue for the hours". A ready time they gave stays |
| The sheet's ticks | None of the event's |
| In the planner, opened with the event's address | The plan, which can be saved. The event's schedule says "This event is not available to your account." and is not asked for again until they press |

The sheet's rule holds for everybody from outside the plan's venue, so also for a colleague of another venue who once planned a room here.

## Customer planning projection

`GET /events/:eventId/client-schedule` accepts an optional UUID `configurationId`. It returns strict, runtime-validated event identity and headline dates/count, venue name and timezone, phase names/times/durations/rooms, and the caller's eligible saved layout identifiers/names/rooms. The schedule is explicitly a **working plan**. Being let in does not establish approval, publication, safety clearance or a confirmed booking.

Its layouts are the caller's own, and may be none. Each is an active, non-preview configuration of theirs in a room of the event's venue, with a live link: `source_configuration`, `variant_configuration` or `approved_snapshot_source`. A variant reference must point to the same event/configuration and be non-archived; a `variant_configuration` link without its variant counts for nothing. A current `source_configuration` or `approved_snapshot_source` row without a variant is an explicit association. Asked with a `configurationId` that is not one of these, it answers as for an event that is not there. Historical snapshot records on their own count for nothing, and a public or staff share of a plan gives its viewers no event.

The server selects only the projection's columns. It excludes staff notes, client contact labels, raw snapshots, layout metadata, assumptions, revenue, operational counters, other clients' layouts and venue-wide bookings. Phase rows with invalid, foreign-venue or deleted room references are withheld. Unknown phase times and unassigned rooms remain explicit unknowns.

The service re-reads the current user and resolves authority, relationships and output within one read-only repeatable-read transaction. A read already admitted to its snapshot can finish after a concurrent revocation commits; a subsequent read must see that revocation. Taking the person off, changing their role/venue, deleting the account/event/venue, and removing, archiving or giving away a layout are tested at the owning database boundary. Responses use `Cache-Control: private, no-store`; absent and unauthorized relationships both return generic404.

## Browser boundary

"Your events" and an event's page take up before they read (`lib/take-up-first.ts`), for at most five seconds. Without an answer they read what they can. Of an event they do not find they then say that the invitation could not be checked, not that the person is not invited. Somebody signed in as another account than the venue wrote to has "Use another account" there, which comes back to the same event; so has somebody who works for a venue, whose work account cannot be let in. The shared schedule hook takes nothing up, so the planner does not either.

Somebody whose sign-in opens nothing here meets the access card in front of both pages (`WorkspaceAccessGate`). There it says to sign in with the address the venue wrote to, not to wait for a venue's team, and "Use another account" keeps the page's address, also through making an account. It never says whether there is such an event.

The client schedule request and render state are bound to the current account, role, platform role, venue, event and selected configuration. Changing that identity or selection immediately hides the prior response; cancelled or late responses cannot restore it. Customer planner surfaces use this projection and link to `/events/:eventId`, which lists eligible saved layouts. They do not mount staff Diary/timeline requests. Their captured room fallback does not call the platform-admin runtime registry.

An omitted configuration binding is permitted for the event page. An explicitly null binding in the planner means the selected configuration is unresolved and must not fall back to an event-only read. Internal event readers and the Booking time disclosure also require resolved, authenticated operational authority; loading, signed-out and unknown-role states fail closed while explicit platform-admin access remains supported.

The room's day on the client's When ribbon (`use-room-day.ts`) is bound the same way, to its event, room and day: another day's bookings are never given while a day is read, or after it could not be. A day that is not known is never drawn, because an empty strip says that the room is free. The ribbon says that the day is loading, or that it could not be reached, with Try again. What became of the proposal stays beside it, and so does the time being typed, which can be sent once the day is known. A read unanswered for 25 seconds counts as failed. When the day on screen, or the schedule, cannot be read again, the last known bookings and what became of the proposal stay, under a sentence that newer ones may be missing: only while the event and the account are the same. When a read says that the sign-in has ended, the ribbon says that, with a link to the sign-in page, and shows nothing of the event. A time that is not wholly on the day drawn is named with its day, and the question says that the other day's bookings are not shown. Those already read for it (the room's day is read from 04:00 the morning before to 04:00 the morning after) stop or warn of a proposal all the same.

The UI formats actual timestamps in the venue timezone, including dates across midnight, and labels untimed phases without inventing times. Loading uses the shared Activity convention; denied, empty, retry and sign-in states have explicit actions.

## Deliberate limits and neighboring work

- **Whether a letter was delivered or read is not known here**, only whether the email service took it. An address that takes no mail is known only when the service refuses it at once, so "Put the address right" stays there until the person has come.
- **No second letter is written.** Nobody is written to when they are taken off, when the event moves, or as a reminder.
- **When an address is put right**, the event's record says that a client was let in, and does not name the row that went; where the right address was on the list already it says that one was taken off. A name put right leaves no line there.
- **An account made this way stays** when the person is taken off the event, or when the row's time is over. It then opens nothing of any venue's.
- **A client's own plan still cannot be linked to an event** through `POST /events/:id/configuration-links` (`CONFIGURATION_OWNER_IS_CUSTOMER`). The link would let nobody in any more. Lifting the refusal needs a race of its own against the claiming of a plan (`routes/claim-config.ts`). Adopting it as the event's layout variant is refused the same way.
- **A person's record in the People Book does not list the events they are only let in to.**
- There is no role promotion, no direct message to a client outside the event's conversation, and no approved client-publication workflow. Those require their own lifecycle design and delivery evidence.

Event notifications now require an active matching event/venue and current internal-event authority, including when historically addressed to a specific recipient. Audience/recipient, event authority and read status are filtered in SQL before pagination. Marking read uses the same event scope and a unique database upsert; concurrent requests produce one read marker. Notifications without an event retain their existing personal-recipient semantics. This does not introduce a general message-revocation or reconnect protocol.

Venue analytics and Event Architect now reject both customer role names. Hallkeeper analytics reads remain consistent with their existing commercial reads; revenue scenario writes remain staff/platform plus venue admin, without promoting hallkeepers. Unrelated integrations management still has an older planner permission and needs a separate capability review. This bounded event slice is not a claim that every platform permission has been audited.

The minimal `use-room-runtime-splat` authority guard overlaps the pending, undeployed Flow/recovery branch. Future integration must preserve that branch's renderer/runtime behavior and this caller-privilege guard. T605's dirty event/commercial work and reserved migrations0071/0072 were not incorporated. The change of 15 September needed no database migration; the rule of who may see an event brought one (`*_event_participants`).

The required `test:event-access-db` gate runs the projection, the event-capability, the participation, the letter and the every-door PostgreSQL suites serially against an explicitly validated disposable target. It verifies the complete checkout migration hash/timestamp journal and unchanged replay, and rejects skipped or incomplete results. General API test runs may skip optional database suites; that output is separate from this required gate. See the [delivery evidence and limits](../reports/event-access-and-client-schedule-2026-09-15.md).

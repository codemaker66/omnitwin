# Supplier passes

A supplier pass is a supplier coordination pack (`supplier_coordination_packs`)
with one live link. Staff issue it from the event board (`/ops/events/:eventId`,
the Supplier passes section), which emails it to the supplier or gives the
message to copy; the supplier opens it at `/supplier-share/:link` with no
account. Stage 1 of "A Door for Everyone Outside" (October 2026).

## Where it lives

| Part | Code |
| --- | --- |
| Contracts and stop-date rules | `packages/types/src/supplier-coordination.ts` (`SupplierPassBoard`, `SupplierPassSummary`, `SupplierPassDetails`, `defaultSupplierPassExpiry`, `supplierPassLinkExpiry`, `checkSupplierPassExpiry`) |
| The words of the message and of the email | `packages/types/src/supplier-pass-message.ts` (`passMessage`, `supplierPassLetter`), one source for the page and the API |
| What a press of Send sends and is answered, and what is said of an email | `packages/types/src/supplier-pass-sending.ts`, `supplier-pass-email.ts` |
| Routes | `packages/api/src/routes/supplier-coordination.ts` (`/supplier-coordination/*` for staff, `/supplier-share/*` public), `supplier-pass-emails.ts` (the two presses that email, and the count for the first screen) |
| Board, plain words, lineage | `packages/api/src/services/supplier-passes.ts` |
| Making a pass, making its link, emailing it, what is known of its emails | `services/supplier-pass-make.ts`, `supplier-pass-links.ts`, `supplier-pass-emails.ts`, `supplier-pass-emailed.ts`; the letter in `supplier-pass-email.tsx` |
| Whom it went to, and when that goes | `services/supplier-pass-contacts.ts` |
| The first screen's line | `services/supplier-passes-to-send.ts`, `components/dashboard/enquiries/use-supplier-passes-to-send.ts` |
| Lines from the event's own record | `packages/api/src/services/supplier-pass-lines.ts` |
| Staff section and Issue pass sheet | `packages/web/src/components/supplier-passes/` |
| Supplier's page | `packages/web/src/pages/SupplierPortalPage.tsx` |

## Rules the code holds

- **Who.** Staff, managers and admins (`canAdministerVenue`) make, link and
  withdraw passes. Hallkeepers read the board (`canManageVenue`) and change
  nothing. Every read is scoped by venue and event.
- **Stop date.** Every new pass stores one: by default seven days after the
  event's last booked moment (the Diary's active bookings win over the event
  row's own times), at most thirty days after it, never in the past. An undated
  event's pass needs a chosen date. A pass made before this rule, with no stored
  date, is read as stopping seven days after its event; with no date and no
  event, its link does not open. No migration backfills the column.
- **The stop date never follows the event by itself.** A date somebody chose is
  kept for the first link of a pass. Every link after that has its date worked
  out anew from the event as it is now (`supplierPassLinkExpiry`). A pass whose
  link stops before the event's last moment, because the Diary moved the event
  or because somebody chose so, says that on the board, with "Make a fresh pass"
  first beside it.
- **Withdrawing asks first**, in place of the row's buttons
  (`WithdrawQuestion.tsx`). It emails nobody. A link that no longer opens says
  which it is, withdrawn, replaced or past its last day (`SUPPLIER_LINK_CLOSED`);
  the status stays 404, and one that was never good says nothing more.
- **One live link per pass.** Making a link closes the earlier ones. The pass
  row is locked while the link is made, so a withdrawal that lands first wins.
- **Fresh pass, not edit.** What a pass says never changes. When the plan moves
  on, staff make a fresh pass that names the one it replaces
  (`supersedesPackId`): only the same venue, the same event and the same holder
  (same supplier on file, or same name when neither is on file). The earlier
  pass is withdrawn, never deleted, and the fresh pass's page lists what changed
  in that holder's part. The lineage is read from `general_audit_log`.
- **Plain words.** The supplier's page carries no version, hash, link or system
  words. The name given with a reply is shown to staff as "Name given on the
  link", never as a checked identity.

## Sending it by email

"Send pass" makes the pass, makes its link and emails it: one press, one letter.
The ways are those of a proposal's email ([the enquiry funnel](enquiry-funnel.md),
"A proposal sent by email"), and the email module, the link's formula and the
reading of what became of an email are the same code.

- **One press is one letter.** The press has a key that only its page and the
  request know. The link is worked out from the key, so a press after a lost
  answer finds its own link and sends nothing twice. Only the letter carries that
  link: it is in no answer, no log line and no row, and nobody on the desk is
  shown it. A page whose press ended without an answer keeps that press as it
  was and can only send it again.
- **What it says is what the sheet showed.** The API writes the email from the
  pass as it is stored; the day, the rooms and a chosen arrival are read as they
  are then, so the Day Board's time wins over the one on the sheet, and the board
  says what the email says otherwise. A letter never has the client's name, a
  price, another supplier or anything that is not on the supplier's page.
- **Nothing goes past what the page knew.** The plan compiled since, a pass
  that a colleague made for the same supplier, their email of a pass that the
  page did know, an address changed on file or on the pass, or taken off it, a
  withdrawal: each is answered in words, and nothing goes until somebody presses
  again. Presses on one event are taken one after the other (an advisory lock),
  then the pass, the pass it replaces and their links.
- **Looked at again before it goes.** A withdrawal, a newer link, an event
  cancelled, lost or deleted, or an address erased while the letter waited stops
  it, and the board says that it did not go.
- **Which address.** The one in the supplier's record where the pass names a
  supplier on file with one whole address. Otherwise it is typed, in one field
  that stands only then, and is kept on that pass and in the record of its email,
  and nowhere else: no row of `suppliers` is written. An address that the email
  service refused is asked for again. One that it took though it was wrong is put
  right with "Send it to another address", beside where a pass that was made
  before goes.
- **What it takes the place of.** The letter says so of any page of this event
  that the same supplier may have had and that no longer opens, though one in
  between never went (`lastPageOf`; `reached` on the board). A pass sent again
  goes as it was made: where the event has moved on from it, the sheet says so
  first, with "Make a fresh pass".
- **What is said of it.** "Sent" is that the email service took it, or that its
  link was opened since. Otherwise it is on its way, not sent and why, or nobody
  can tell. A pass whose link was made on the desk is "Copied, not sent from
  here".
- **Limits.** Thirty in an hour for a venue, and five for one pass. One that
  certainly did not go counts towards neither, so a refused address can be mended.
- **It is refused, in words, and the message is left to copy** while no email
  service, no sending address of the venue's own or no public address is set up,
  and for an event that was cancelled or lost. A test venue's go to its own
  address, and the board says so.
- **Older pages and older APIs.** The board tells of emails only to a page that
  asks (`?emails=true`). A page that gets no answer about emails offers what it
  offered before: the link to copy.

**Who is chosen when the sheet opens.** The first supplier of the plan without a
pass. The compiler names no supplier in a plan yet, so where the plan names
none, it is the supplier on file whose name is that of the one arrival on the
Day Board without a pass, with the general notes of their own trade ticked. Two
on file by one name are chosen by nobody but the person there, and the list tells
them apart by address or contact. After
those comes a firm that is on the Day Board and not on file, by the name it has
there: its address is then all there is to type. No page puts a supplier on file.

**The first screen** counts the events of the next fourteen days
(`SUPPLIER_PASSES_CHASED_DAYS`) that have a compiled plan and an arrival of a
supplier on file who has no page that opens, and leads to the soonest at its
passes. A supplier who is not on file is not counted: the office may have nothing
to send them.

## Whom a pass went to, and for how long that is kept

The contact on a pass (name, address, phone) and the address in the record of its
emails go with a supplier's contact for the day: `SUPPLIER_ARRIVAL_RETENTION`
after the event's last booking ended, whatever became of that booking, by the
same nightly job (`supplier-arrival-retention.ts`). An event that never had a
booking counts from its own times, and one with no date from the pass's own last
day. The pass, the supplier's name on it, and that it was sent, when and by whom
stay. An erasure of a person takes the same out of every pass of the venue that
has their address or their full name ([erasure
requests](../operations/erasure-requests.md)). What a supplier wrote with a reply
stays, as below.

## Acknowledgements are kept by the database

Blake chose to keep supplier confirmations (October 2026). Migration
`0095_supplier_records_kept` makes both links
in the chain `ON DELETE RESTRICT`:

- `supplier_acknowledgements.pack_id` → `supplier_coordination_packs`: a pass
  with a reply cannot be deleted.
- `supplier_coordination_packs.handoff_pack_id` → `handoff_packs`: a handoff
  pack a pass was issued from cannot be deleted, replied to or not.

Handoff packs still cascade from their configuration and snapshot, so a delete
of either that would reach a pass is refused as a whole: PostgreSQL raises
SQLSTATE 23503 (it reports RESTRICT and NO ACTION keys with the same code)
naming the key, and no row in the chain changes. RESTRICT, not NO ACTION, so
the check runs at the statement and cannot be deferred to commit.

`SET NULL` (with the venue and event copied onto the row) was the fallback if
RESTRICT broke a legitimate flow. It does not: no code deletes a pass, a
handoff pack, a snapshot a handoff pack refers to, or a configuration one was
compiled from, and a pass already carries its own `venue_id` and `event_id`.

Around the keys:

1. Passes are withdrawn, never deleted, and no route deletes a pass.
2. The 72-hour preview cleanup (`services/cleanup.ts`, the one hard delete of
   configurations) skips any configuration a handoff pack was compiled from.
   It is one batch statement, so without the skip a single refused row would
   stop every abandoned preview from being removed. Snapshot pruning keeps
   snapshots a handoff pack refers to; if one were compiled mid-prune, the
   prune is now refused instead of erasing it.
3. Each reply also writes a `supplier_pass.replied` row to `general_audit_log`
   in the same transaction (no foreign key to the pass): status, name given,
   time, pass title, the brief's digest and its item titles. The email given and
   any note stay on the pass only.

What the keys do not cover: a direct `DELETE` of a pass nobody has replied to
still removes it with its items and links (no code does this), and a pass
cascades from its venue (`venue_id`). A venue delete is refused anyway while
any configuration of that venue exists, and every pass has its handoff pack's
configuration behind it.

## How many guests, when they eat and when to come

A caterer cannot work from a plan's parts alone. So a pass can also carry lines
that the API writes from the event's own record when the pass is made
(`supplier-pass-lines.ts`). The sheet shows them before the press.

| Line | With which passes | From |
| --- | --- | --- |
| How many guests | any with a catering part | the event's guaranteed and expected numbers (`eventNumbersOf`), never the chairs in the plan or what the room is laid for |
| When they eat and drink | any with a catering part | when guests arrive, and each part of the day that is a meal: the template's dinner, or a part whose name says so |
| Dietary needs | any with a catering part, where the approved plan has dietary notes or the event's details have some when the pass is made | only that there are such needs, and to ask. No word and no count of them goes on a page outside the venue |
| Your arrival | any, when staff choose one | one supplier's arrival on the Day Board: the time, the door, the room and when to be gone. Never its contact, its note or who marked it |

- **What is not recorded is said to be so.** Every event starts with the
  template's parts, a dinner among them, with the event's number on each. A
  dinner that nobody has given a time, a number or a name is not told to a
  caterer as long as nobody has worked on the day. Where no part can be told to
  be a meal, the line gives the parts that have a time and says that it is not
  recorded which is one.
- **In place of the plan's own words.** Every plan of a day with a meal has a
  catering part, with or without dietary notes. The compiler words it for the
  venue's people, so on a pass the lines stand in its place.
- **The arrival is theirs beyond doubt, or staff choose.** The sheet chooses the
  one that the pass it replaces was made with, or the only one under the
  supplier's name. An arrival that is not among the event's own is refused
  (422 `ARRIVAL_NOT_ON_THIS_EVENT`), and no pass is made.
- **Fixed, and compared.** A line never changes on a pass: it is what the
  supplier says they have read. Its `source_ref` holds a mark of the facts it
  was written from. On every read the API works the same line out again and says
  where the record has moved on: the board shows what the pass says and what
  stands now, and the supplier's page says so beside the line and whom to ask.
  Better words for the same facts change no mark.
- **Asked for.** Both reads answer with these lines' own fields only to
  `?eventLines=true`, and `POST /packs` writes them only when the page sends
  `eventLines`. Older web code reads the answers strictly, and a page that a
  supplier has left open must keep opening.

## What a part says

A part's note goes on the pass word for word (but for the compiler's own words
to the kitchen, above): nothing reads it for a price or a client's details. So
the sheet that makes a pass shows every note whole, and its sentence promises
only what the rest of the pass leaves out.

A part may have no arrival time. When none of the chosen parts has one and no
arrival goes with them, the sheet says so before the pass is made. The words over the message (`messageCarries`)
name only what the message holds and, with no arrival time in it, ask staff to
tell the supplier when to arrive.

## What the supplier's page is sent

The API still sends the venue's own record of the plan (`source`,
`changesSincePreviousHandoff`), which the page never shows. Both are optional in
`SupplierSafePackViewSchema`. The API can stop sending them once no page older
than that change is in use: such a page refuses to open without them.

## Checks

- `packages/api/src/__tests__/supplier-pass-scope-postgres.test.ts`: the
  cross-scope gate. A pass for one supplier, event or venue never reads
  another's data; also the role split, stop dates, one live link, replacement
  and the durable reply record. Needs the isolated route-test database
  (`VENVIEWER_ROUTE_TEST_DATABASE_URL`, see the engineering map).
- `supplier-records-kept-postgres.test.ts`: on the whole migration set, both
  keys are RESTRICT in the catalogue; deleting a replied pass, its handoff
  pack, its configuration or its snapshot is refused and leaves every row;
  a handoff pack with no pass still deletes; preview cleanup removes an
  abandoned preview and keeps one a pass was issued from. Opt-in database
  `VENVIEWER_SUPPLIER_RECORDS_TEST_DATABASE_URL` (loopback,
  `/venviewer_supplier_records_test`); CI creates it on the route-test service.
- `supplier-coordination-schema.test.ts`: the Drizzle schema and the journaled
  migration both state RESTRICT.
- `supplier-pass-lines.test.ts`: the words and the marks of the lines from the
  event's record; `supplier-pass-scope-postgres.test.ts` holds what is written,
  offered, refused and never shown.
- `supplier-passes.test.ts`, `components/supplier-passes/__tests__/`,
  `__tests__/SupplierPortalPage.test.tsx`: pure rules, the sheet, the board and
  the supplier's page.
- `supplier-pass-emails-postgres.test.ts`: every press of Send on the migrated
  database with the email service stood in for (twice, two people, no answer,
  refused, withdrawn meanwhile, the limits, what is in no log and no answer).
  `supplier-pass-contacts-postgres.test.ts`: the night and an erasure.
  `supplier-passes-to-send-postgres.test.ts`: whom the first screen counts.
- `packages/web/e2e/journeys/job-15-give-a-supplier-what-they-need.journey.ts`:
  the whole way on the real stack, from the first screen to the supplier's page.

## Not built yet (stage 1 boundary)

The call board on `/hallkeeper/today`, device binding, planner-mediated issuing, non-supplier
passes (officiants, casual staff, drivers) and the `party_grants` table are
later stages. Opening a link marks it opened even when a member of staff opens
it to check, so "Opened" means the link was opened, not that the supplier did.

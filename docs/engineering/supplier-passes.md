# Supplier passes

A supplier pass is a supplier coordination pack (`supplier_coordination_packs`)
with one live link. Staff issue it from the event board (`/ops/events/:eventId`,
the Supplier passes section); the supplier opens it at `/supplier-share/:link`
with no account. Stage 1 of "A Door for Everyone Outside" (October 2026).

## Where it lives

| Part | Code |
| --- | --- |
| Contracts and stop-date rules | `packages/types/src/supplier-coordination.ts` (`SupplierPassBoard`, `SupplierPassSummary`, `SupplierPassDetails`, `defaultSupplierPassExpiry`, `checkSupplierPassExpiry`) |
| Routes | `packages/api/src/routes/supplier-coordination.ts` (`/supplier-coordination/*` for staff, `/supplier-share/*` public) |
| Board, plain words, lineage | `packages/api/src/services/supplier-passes.ts` |
| Lines from the event's own record | `packages/api/src/services/supplier-pass-lines.ts` |
| How many guests need what | the words: `packages/types/src/supplier-dietary-line.ts`; who is a caterer: `packages/types/src/supplier-trade.ts`; the reading of an approved plan: `packages/api/src/services/plan-dietary-facts.ts`; whose plan it is, and whether it still stands: `packages/api/src/services/supplier-pass-dietary.ts` |
| Staff section and Issue pass sheet | `packages/web/src/components/supplier-passes/` |
| Supplier's page | `packages/web/src/pages/SupplierPortalPage.tsx` |

## Rules the code holds

- **Who.** Staff, managers and admins (`canAdministerVenue`) make, link and
  withdraw passes. Hallkeepers read the board (`canManageVenue`) and change
  nothing. Every read is scoped by venue and event.
- **Stop date.** Every new pass stores one: by default seven days after the
  event's last booked moment (the Diary's active bookings win over the event
  row's own times), at most thirty days after it, never in the past. The thirty
  days are counted against the event's present date on every read as well, so a
  pass ends with an event that is brought forward (`effectivePassExpiry`). An undated
  event's pass needs a chosen date. A pass made before this rule, with no stored
  date, is read as stopping seven days after its event; with no date and no
  event, its link does not open. No migration backfills the column.
- **One live link per pass.** Making a link closes the earlier ones. The pass
  row is locked while the link is made, so a withdrawal that lands first wins.
- **Fresh pass, not edit.** A pass's content never changes. When the plan moves
  on, staff make a fresh pass that names the one it replaces
  (`supersedesPackId`): only the same venue, the same event and the same holder
  (same supplier on file, or same name when neither is on file). The earlier
  pass is withdrawn, never deleted, and the fresh pass's page lists what changed
  in that holder's part. The lineage is read from `general_audit_log`.
- **Plain words.** The supplier's page carries no version, hash, link or system
  words. The name given with a reply is shown to staff as "Name given on the
  link", never as a checked identity.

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
| Dietary needs | a caterer's, with a catering part, whichever way the part came to be on the plan. No other holder's (see below) | six counts of the approved plan that the pass is made from (vegetarian, vegan, gluten free, no nuts, halal, kosher), and whether the plan has written notes besides. Never whose needs they are, never a word of a note, never a draft's numbers. Where that plan has none: that nothing is filled in, which does not mean there are none, and to ask |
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
  Better words for the same facts change no mark. The dietary needs are
  compared with a plan and not with the event: see the next section.
- **The one line that a pass can lose words from.** When the plan's notes reach
  their date, the nightly pass (`dietary-retention.ts`) takes the sentence
  about them off every pass made from that plan, replaced and withdrawn ones
  too, and leaves the counts, which stay with the plan and its sheets as they
  always have. `source_ref` begins with `plan.dietary.counts+notes#` where a
  line has that sentence. A line that only asks (`plan.dietary`) is written
  again as one with nothing filled in, once neither that sheet nor the event's
  details have a need left (`plan.dietary.nothing_left`, without a mark: it gave
  nobody a number). An API from before the counts does not know these sources,
  and shows such a line as a part of the plan.
- **Asked for.** Both reads answer with these lines' own fields only to
  `?eventLines=true`, and `POST /packs` writes them only when the page sends
  `eventLines`. Older web code reads the answers strictly, and a page that a
  supplier has left open must keep opening. How many need what is asked for
  once more: the board shows it to `?eventLines=true&dietaryNumbers=true`, and
  `POST /packs` writes it only with `eventLines.dietaryNumbers`, which the sheet
  sends where it has shown the line. A sheet from before the numbers makes a
  pass that says that there are needs, and to ask, as it did.

## How many guests need what

A guest with an allergy is safe only if the number is the right one, is the
right room's, and nobody takes the numbers for all there is to know.

- **Numbers, and nobody.** The counts are read in SQL together with a few yes
  or no answers: whether the plan has a note on allergies or on a chair or a
  table, and whether it has special instructions, access notes or names on
  seats. Where plans are held against each other, a digest of each note is asked
  for besides (its words with every run of blanks made one), and two notes are
  the same only where the digests are. The words themselves are never fetched,
  and the digests never leave the comparison: neither can reach an answer, a
  pass, an error or a log.
- **Never all there is.** Every line ends by asking the caterer to ask the
  office about allergies before they order. Where the plan has notes, it says so
  and that they can be about allergies. With no count and no note it reads
  "Nothing is filled in under dietary needs in the approved plan. That does not
  mean there are none.", and where the counts cannot be read, that they could
  not be. Where the plan has words in a place that
  the line does not speak of, the office's sheet names the place, beside the
  part and only there. A line of the approved sheet can be given another note
  for the event, which is on record beside the plan and never in it: the
  office's sheet says that one was changed, and to read it.
- **What was written after the approval is told, and not given.** An approved
  layout's Event details can still be changed, and it is never approved again.
  So the details as they stand are compared with its approved sheet
  (`detailsSincePlan`, in SQL, answered with yes or no). Where they have other
  needs, the caterer reads that the venue has written others and to ask the
  office for them, and the office reads it on the sheet and on its list. Where
  the special instructions or the access notes are other ones, the office's
  sheet says to read them. Something taken out is not told: a plan's needs stand
  until another plan says otherwise.
- **Needs are not people.** The counts are never added up: beside more than one
  of them stands "One guest can be in more than one of these." A count of
  nought is left out. A need with more guests than the event stands as the plan
  has it, and the office is told, on the sheet before the press and on the list
  afterwards, when fewer guests come than did.
- **One room's, and compared with that room's.** An event can have a layout for
  each room, each with a plan and a handoff pack of its own. The numbers are
  those of the layout that the pass is made from. Two are never added up. The
  line says which room's plan it is from and the day of its approval, and names
  the event's other rooms that have a plan; so do the sheet and the list. These
  sentences are added when the line is read and are not stored on the pass. A
  layout's own name is never on the supplier's page: it can hold a client's.
- **Which plan of the room counts is asked, never guessed.** One room can have
  several approved plans on an event. An approved layout is never approved
  again, so a venue whose needs change has another layout approved; and the
  drinks can follow the dinner in the same room. Nothing on record says which
  of the two it is. So a pass gives the needs of the plan it was made from, as
  approved, and every other approved plan of the room (`configurations.space_id`)
  that is on the event is held against them, compiled or not: a layout that is
  linked to the event, a live variant of it, or one frozen onto a part of its
  day (`layoutsOf`).
- **Another plan counts by what it holds today.** That is its Event details
  where they have other needs than it was approved with, and what it was
  approved with otherwise. The same counts and no note that the pass's plan has
  not got: nothing is said of it, to anybody. So a plan is not named for needs
  that are out of date. Anything else is told in one sentence: the day of its
  approval, what it was approved with, and that other needs were written since,
  with no number of those. Two plans of one day are told apart by the time, and
  for the office by their names too. Four are named, and then how many more.
- **Three readers, one comparison.** The caterer's page, the office's list and
  the sheet before the press all ask `readingOf` (`supplier-pass-dietary.ts`),
  so "Their page says so" stands only where the page does. A plan with nothing
  filled in, or one whose counts cannot be read, gives a caterer a line with a
  mark like any other, so that a pass from it is compared too.
- **Where the page says it.** A later plan stands in the note that asks the
  caterer to ask before they order. An earlier one stands beside the page's own
  needs, in lighter type, with the question whether it counts for them too. No
  sentence says "now" of a plan, or that one takes another's place.
- **What the office is called to.** Its list asks for a look at every other plan
  that the page names and that changed after the pass was made: approved, put
  on the event, or saved (`configurations.updated_at`, which every save of the
  Event details sets). It says from which plan a pass made now would be, how to
  make one from another, and that a pass gives what a plan was approved with,
  not what was written in it since. A fresh pass ends each of these calls, in
  whatever words a note was typed again, and the next change calls again, also
  one back to a number that was approved before. What stood already when the
  pass was made is named there quietly: the sheet said it before the press.
  Needs written into the pass's own plan call until a plan is approved with
  them and the pass is from that one. A save of something else, such as the
  layout's picture, calls once more than it need.
- **Who is named where there are many.** Of the plans after the pass's own, and
  of those before it, the page, the list and the sheet name the four that
  changed last, and count the rest. So the office is never called to a plan
  that nobody names.
- **A plan of the room with no needs changes nothing.** One with nothing filled
  in, and nothing written since, is named to the office alone, and only where it
  was approved after the pass's own.
- **A caterer's alone.** The trade on file (`suppliers.category`) is free text.
  `supplierTrade` reads it strictly: a caterer, plainly another trade, or not to
  be told. Another trade gets guests and times alone. Where it cannot be told,
  or the holder is not on file, the sheet asks whether they are the caterer
  before the pass can be made (`eventLines.holderIsCaterer`). Without an answer
  the API writes only that there are needs, and to ask. A yes needs no column:
  only a yes, or a catering trade, writes a line with a mark, and the list reads
  it back as `eventLines.dietary.given` so that a fresh pass starts from it. A
  no is asked again. A supplier who is put on file with another trade afterwards
  is shown no numbers from then on.
- **A pass from before gives none.** A line without a mark
  (`plan.dietary` alone) goes on saying what it said, and that the office can
  send a page with the numbers. Nothing is called a change.
- **What is new, and only that.** A change is told by the plan that holds it ("A
  newer plan for the Grand Hall, approved on Fri 5 March, says: …"), and where
  only a note is new, only that is said.
- **A supplier's page from before these lines** has no place for a change, so it
  reads it in the line itself. Where the event's plans cannot be read, the
  numbers stand and the page says that they could not be compared, and to ask.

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
- `supplier-pass-dietary.test.ts`: which dietary line a pass is given, by the
  part and by the holder. The rooms, the approvals and the trades are held in
  `supplier-pass-scope-postgres.test.ts`.
- `supplier-dietary-line.test.ts` in `packages/types`: the words of how many
  need what, that they are read back as they were written, and which trades on
  file are a caterer's.
  `dietary-retention-postgres.test.ts`: what a pass loses with the plan's notes.
  `people-erasure-postgres.test.ts`: that an erasure changes nothing on the line.
- `supplier-passes.test.ts`, `components/supplier-passes/__tests__/`,
  `__tests__/SupplierPortalPage.test.tsx`: pure rules, the sheet, the board and
  the supplier's page.

## Not built yet (stage 1 boundary)

Message sending (staff copy the message and send it themselves), the call board
on `/hallkeeper/today`, device binding, planner-mediated issuing, non-supplier
passes (officiants, casual staff, drivers) and the `party_grants` table are
later stages. Opening a link marks it opened even when a member of staff opens
it to check, so "Opened" means the link was opened, not that the supplier did.

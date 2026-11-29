# The spine's links: every proposal, deal and enquiry that must have an event has one

Stage 1 of the spine ([design](../superpowers/specs/2026-11-13-the-spine-design.md),
sections 5.1, 6 and 7). The spine's links migration (`*_event_spine_links` in
`packages/api/drizzle`; its number is fixed when it merges). [The bind](the-bind.md)
already gives every hold and ink its event; this gives a proposal, a deal
(`opportunities`) and an enquiry the same link, so the event is the one place a
client's occasion is found. The rule is counted, not yet enforced: the links stay
nullable until a second migration tightens them (stage 6).

## The rule

One definition, in [`packages/types/src/event-spine.ts`](../../packages/types/src/event-spine.ts);
the SQL that counts and joins mirrors it and takes its sets as values:

- **A proposal** must have an event once it is sent (`sent`, `changes_requested`,
  `accepted`), when an agreement or a deposit request in force stands on it, or when
  it is a draft written for a deal or an enquiry. A deleted proposal never must.
- **A deal** must have an event while it is open (any stage but `lost` or
  `archived`). A deleted deal never must.
- **An enquiry** must have an event when something made from it (a booking, deal or
  proposal) sits in a live event of its venue, or once it has been worked (a first
  reply, a live hold, booking or viewing, a deal, proposal or quote) and is still
  open. A draft, or an enquiry that asks to book nothing (`isBookingEnquiry` false),
  never has one and never may.

What the database holds already:

- `enquiries.event_id`, `opportunities.event_id`, `proposals.event_id`, nullable,
  each pinned to its own venue by the key `(event_id, venue_id)` to
  `events (id, venue_id)`, `ON DELETE RESTRICT` (events are soft-deleted; no code
  deletes an event row). A deposit request's `event_id` (from the deposits
  migration) is pinned the same way.
- A link may be moved but never emptied: the trigger `event_link_is_kept` refuses
  setting it back to null, except inside the undo.
- At most one open deal per event (`opportunities_one_open_per_event`).
- An event's client account is its own venue's (`events_client_account_venue_fk`).
- Joining is never a guess: nothing is matched by name, email, title or date.

## Who writes each link

| Writer | From | What it writes |
| --- | --- | --- |
| The bind (`services/event-binding.ts`) | this pull request | a booking bound through its enquiry keeps the enquiry's link in step with the event it joined (not for a draft, or an enquiry that asks to book nothing); and when a person moves the enquiry's last live booking in its linked event to another event, the link moves with it (`followBookingToEvent`) |
| The deposit route (`routes/deposits.ts`, see [deposits](deposits-and-signatures.md)) | this pull request | a new request takes the event its proposal holds, read under the proposal's lock, or none when the proposal has none yet; the join then fills both together |
| The join of old records, `spine_join_old_records()` | this pull request | every link it can settle (below), every night, and by hand when asked to join |
| The undo, `spine_undo_joins()` | this pull request | empties what the join wrote; by hand only |
| Enquiries, deals and proposals (their routes) | the next pull request | each keeps its own link as it is made or moved |

The bind writes an enquiry's link only when nothing else of the enquiry's own (its
bookings, deals and proposals, its floor plan, or what a proposal of it with no event
reaches, as the join reads it below) reaches another live event of its venue; otherwise the booking joins its event as before and the link is left for the
list, where the join puts the enquiry for a person. Joining is never a guess, in the
bind as in the join. (One case is not listed: an enquiry whose link already names a
deleted event keeps that link, and the join reads only enquiries with no link. The
count shows it as a link to a closed event.)

Until the next pull request lands, the join is what joins new enquiries, deals and
proposals, so the count can read above zero between a record being made and the
next run.

## The join of old records

`spine_join_old_records()` returns `(joined, events_made, listed, deals_skipped)`
(`deals_skipped`: below, under Locks and the command's line). The migration
calls it once, bounded (below); the nightly run, and a run by hand asked to join, call
it again, unbounded. Run twice, the second run changes nothing, unless the records
needed more than the ten rounds one run makes (below): a later run finishes them. It
is the only writer of `event_link_joins`, the record of every
join it made (what makes it undoable).

**The release's own run is bounded.** From the migration's two LOCK statements to its
COMMIT, which ends the migrator's whole run (every pending migration in one
transaction, so later files lengthen it), the release holds `proposals`,
`enquiries`, `opportunities`, `events` and `client_accounts` in ACCESS EXCLUSIVE (the
application can neither read nor write them) and `venues` and `users` in SHARE ROW
EXCLUSIVE (it can read them, not write them). The join is the long part of that
hold, so the migration calls `spine_join_old_records(250)`: the function first counts
what its three steps would read (enquiries that may become an event with none,
undeleted deals with none, undeleted proposals with none: its own loops' predicates,
which a case pins to them) and joins only when that is at most 250; otherwise it
changes nothing and the nightly's run, which holds rows, not tables, does the first
join. The bound, from measurements on seeded databases on a busy machine: about 0.1 s
for the rest of the file, about 0.7 microseconds a row for the count (under 1 ms at 250, 22 ms
over 33,000 rows), and 3.8 ms a record for the join at the slowest rate seen (0.95 s at
250): about 1.05 s at the bound; over it, the hold is the file and the count (0.18 s
at 33,000 records). The one-open-deal index's 100 ms wait cannot be reached inside the
release: the file creates that column and index itself and holds `opportunities` from
its LOCK, so no other transaction can hold an uncommitted open deal on an event; two
deals the join itself puts on one event meet at once and the second is listed.

**After a deploy, read** (1) the deploy log's line
`{"status":"notice","message":"spine_join_old_records: N records to consider, at most 250: joining them now"}`
(the join ran in the release) or `... N records to consider, more than 250: nothing
joined; the nightly run joins them` (it waits; one of the two is always there, a count
only); and (2) when it waits, the next morning's Event rules run: its `joinRun`
(`joined`, `eventsMade`, `listed`, `dealsSkipped`) and its counts.

Its steps:

0. An open question whose record has its event by now (a writer gave it one) is
   closed as joined. One a person is answering at that moment is left to them.
1. **Enquiries** that may become an event, with none: joined to the one live event
   their bookings, deals and proposals sit in, or listed when they sit in several,
   or when their floor plan, or a proposal of theirs with no event, reaches another.
   With none, joined to the one live event their floor plan and their proposals with
   no event reach, or listed when they reach several. With none of those either,
   joined to the one live event the deals of their proposals under another's deal
   are in (below), or listed when they are in several; while one of those deals has
   no event yet, they wait. An event is made for one only when nothing of its own
   (held dates, deals, proposals, floor plan, what its proposals with no event
   reach, and those deals) reaches a live event.
2. **Deals** with no event, oldest first: joined to their enquiry's live event. With
   none, an open deal waits for its enquiry when the enquiry may become an event,
   has none, and something of the enquiry's own other than its deals reaches one
   (or a deal of a proposal of it under another's deal has no event yet); otherwise
   it joins the one live event its own proposals with no event reach, or is listed
   when they reach several, and an event is made for it only when they reach none:
   for its enquiry too when the enquiry may become one and has none, so
   `eventsMade` can come from this step as well as from steps 1 and 3. An open deal
   is listed (`second_open_deal`), not joined, where an open deal already is. A
   closed deal whose enquiry has no live event is left, whatever its proposals
   reach.
3. **Proposals** with no event: joined to their deal's live event, else their
   enquiry's, else the one their deposit request in force names, and listed when the
   deposit request names another or a deleted event; one that must have an event is
   listed, too, when its floor plan is linked to a live event other than that one.
   With none of these, one that must have an event joins its floor plan's one live
   event, is listed when the plan reaches several, or has an event made, only after
   every proposal that reaches an existing event has been joined; one that need not
   joins its plan's one live event as history when it is over, and is otherwise
   left. A deposit request in force with no event takes its proposal's event in the
   same step. A deal of another venue counts as none. A proposal under another's
   deal waits while that deal has no event, and is listed (`paths_disagree`) when
   that deal and the proposal's enquiry are in different live events.
4. Every event the join made gets the house's default phases, as 0090's did.

**What a proposal with no event reaches** is one rule, written once in the function
(`proposals_reach`): a live event through its deal's event, through its deposit
request in force, or through its floor plan when the plan is linked to exactly one;
a plan linked to several reaches them all, but only for a proposal that must have an
event. It is read for an enquiry's proposals (by `enquiry_id`) and for a deal's (by
`opportunity_id`), so nothing is made for either while a proposal of it reaches an
existing event. Read for an enquiry, the deal path counts the enquiry's own deals
only. **A proposal under another's deal** (its enquiry is not its deal's: the deal
comes from another enquiry, or from none; a deal re-pointed after its proposals were
written leaves such pairs) is read apart (`other_deals`): its deal is decided by the
deal's own paths, its enquiry by the enquiry's, and that deal's event counts for the
enquiry only when nothing of the enquiry's own reaches an event. A proposal that
names only its deal counts for that deal, not for the deal's enquiry: the deal joins
what the proposal reaches, and the enquiry, when nothing else of its own reaches an
event, follows its deal.

**Rounds.** Steps 1 to 3 run in **up to ten rounds** (what needs more is finished by
a later run). Rounds only join and list until one joins nothing anywhere in the
database; the next may also make events; and when a round that may make changes nothing while
something waits on another's deal, a last round decides that with what the run has,
waiting there only for a deal that will still join its enquiry's live event in the
run. After any round that joins or makes, rounds only join again. So an enquiry is
settled from all of its deals and proposals together, nothing is made while
something of the record's can still join an existing event, and nothing waits on
another's deal from one run to the next. The rounds are the whole run's, over every
venue, so one record's chain of joins puts off another's make by as many rounds; the
migration suite's twenty-eight reach groups, written together, need nine to settle in one
run, hence ten. **What a run leaves does not depend on the
order records are read in**, but where a rule picks the older of two: of two open
deals for one event the older joins it, and of enquiries that wait on each other's
deal the older is made an event and the other joins it. Nor does a run between two
records' arrivals change it, unless that run had already settled a record
otherwise (a worked enquiry made an event the night before its proposal under
another's deal was written, say). The migration suite checks both over every reach
group: written whole, reversed in time, and cut after each write with a run
between. A made event is named by the enquiry, deal or
proposal it was made for (never an email; `Event` when blank), with its occasion cut
to 80 characters. **An event the join makes for an enquiry is named by the person's
name alone** (not "name — occasion", as the API will name one), and keeps that name
when its first date is held from the enquiry; staff can rename it. The join trims an
occasion and turns a blank one into none before cutting it; the bind only cuts it.

**Locks.** No table lock, and every row lock it asks for is `SKIP LOCKED`, so it
never waits for one of those. Each record is decided
on a plain read, then the rows it will write are locked `FOR NO KEY UPDATE SKIP
LOCKED` in the writers' order and decided again; an event it joins is taken `FOR KEY
SHARE SKIP LOCKED`. **Every value an event it makes is given (a name, a title, an
occasion) is read under a lock the join holds**: a row it writes is re-checked under
its lock to still hold the title or occasion it read, and a row it only reads one
from (the enquiry of a deal or a proposal when the event is not made for that
enquiry, the deal of a proposal when it is of the proposal's venue) is taken `FOR
SHARE SKIP LOCKED`, which a writer
changing that row conflicts with. So a row being changed (a title an erasure is
rewording) is skipped, and a change begun after the join took the row waits for its
run to commit, as a change to a row it writes does. **What it decides about a deal or
a proposal from its enquiry is read under a lock on that enquiry**: whenever steps 2
and 3 join or list a record whose enquiry is of its venue, that enquiry is taken `FOR
SHARE SKIP LOCKED` with its event still as read (or `FOR NO KEY UPDATE` when the event
is made for it), before the deal (and after the proposal, in the writers' order). A
writer holding the enquiry (the Diary's bind, when a hold is made for it) makes the
join leave the record (a deal so left is counted in `deals_skipped`, never listed),
and the next run decides it from the enquiry's new link; a
writer that comes after waits for the run to commit and then reads the record's
event. Otherwise the two could leave an enquiry and its deal in different events
that no later run reads again, both having links. The join never waits for one of
these rows, so a writer that takes them in the other order (the People Book's merge
undo takes a deal before its enquiry) is never half of a deadlock with it. **A row it
cannot have at once,
or that changed, is left to the next run.** It can wait in two places. A deal's update that meets a writer's
uncommitted open deal on the same event waits at most 100 ms (set and restored
inside the function), and the deal is then listed or left. And its foreign keys take
key shares on venue rows: only a venue row held `FOR UPDATE` makes those wait, up to
the run's 5 s lock limit, and the whole run then rolls back. Every lock it takes is
held until it commits, which is why the runs keep it short (below).

**The list of joins to check** is `event_link_reviews`: one open question per record
and reason (`reaches_many_events`, `paths_disagree`, `second_open_deal`), with
counts and kinds in its text, never a name. October's two kinds of question
(`enquiry_events_differ`, `possibly_same_event`) were copied in without their text
and carry the id of the row they came from. A listed record is never touched by the
join; a deal or proposal whose enquiry is listed, and a proposal whose open deal has
no event, wait with it.

## The count

`readSpineInvariant` (`services/event-spine-invariant.ts`) is one read-only
statement: **nine numbers from thirteen sub-selects**, each of which can be scoped
to one venue. Every number must read zero:

| Number | What it counts |
| --- | --- |
| `proposalsWithoutEvent` | proposals that must have an event and have none |
| `agreementsWithoutEvent` | agreements whose undeleted proposal has no event |
| `depositRequestsWithoutEvent` | deposit requests in force with no event |
| `openDealsWithoutEvent` | undeleted open deals with no event |
| `workedEnquiriesWithoutEvent` | enquiries that must have an event and have none |
| `eventsWithTwoOpenDeals` | events with more than one undeleted open deal |
| `disagreeingLinks` | two parts: a proposal and its deal of the same venue on two events, and a deposit request in force and its proposal on two events (a deal or proposal on another event from its enquiry is allowed: a split leaves that) |
| `linksToClosedEvents` | four parts: proposals, deposit requests in force, deals and enquiries counted as needing an event whose event is deleted |
| `eventDealPointersInUse` | events naming a deal (`events.opportunity_id`, to be retired) |

**A deposit request in force is counted in its own right**, in all three places,
whatever became of its proposal: the later rule reads the request's own row, so a
deleted proposal must not hide one. This leaves a known gap in the money path:
soft-deleting an accepted proposal leaves its request in force. The count shows it
while the request has no event; once both carry the event, nothing counts it. A
later piece owns that; until then it is repaired by hand.

A listed record that must have an event is counted; one that need not (an unworked
enquiry whose floor plan reaches several events, say), and October's copies, are
not. A record waiting with a listed one (above) is counted too, while it must have
an event: it is why a red count can name more records than the list.
**So the count is expected to be above zero while a question is open on the
list**; the list is worked in a later stage (October's copies wait for stage 4).
`spineInvariantHolds` is true when all nine are zero.

## Where it runs

The operator's command, read-only unless `--join` is given:

```
pnpm --filter @omnitwin/api exec tsx src/scripts/check-booking-event-bind.ts [--join]
```

The check itself is `services/event-rules-check.ts`. With `--join` it first runs the
join in a `READ COMMITTED` transaction of its own, with a 5 s lock limit, a 60 s
statement limit and a 30 s idle-in-transaction limit (the job stops at five minutes,
and every event the join links stays key-share-locked until it commits). A join that
fails rolls back whole and is reported as `joinRun: { error }`, by its error's name
and SQLSTATE only; the read still runs. Then one `REPEATABLE READ, READ ONLY`
transaction reads the bind's two counts, the spine's nine, the enquiries apart from
their bookings (`enquiriesApartFromTheirBookings`, see "Repairs by hand"), 0090's
list (`reviewList`) and the open questions (`joinsToCheck`), and a short read-only
transaction reads the migration state: the migrations ledger against the journal
the code ships (`migrations: { applied, local, pending }`).

It prints one line of JSON: `status` (`holds` when all eleven counts are zero,
`broken` when one is not), the counts, `enquiriesApartFromTheirBookings`, both
lists, `migrations`, and `joinRun` (`{ joined, eventsMade, listed, dealsSkipped }`)
with `--join`. `dealsSkipped` counts the deals the run went on to join or list but
left, a row they need being held by a writer or changed while it read them; they are
not listed, and the next night's run decides them again. The two lists,
`enquiriesApartFromTheirBookings` and `dealsSkipped` never change the status. When the read fails the line says `status: "unread"` with `readError`,
and still carries `migrations` and the join's outcome. An undefined function, table
or column is said in plain words: the spine's migration is not applied to this
database. Exit 0 when the rules hold; 1 when a count is not zero or the join failed;
2 for a setup error, a failed read, or a run stopped by a failure outside any
statement (a connection lost between two statements; then no line is printed).
Neither the connection string nor a database error's message is printed: the
workflow log is public.

**Every night, and by hand.** The Event rules workflow
([`event-rules.yml`](../../.github/workflows/event-rules.yml), "Event rules (reports
only; blocks nothing)") runs the command once a night with `--join`, and whenever
someone runs it from the Actions page (right after a release, say; by hand it reads
only unless asked to join, as below). **Run it from
master**: the job runs only on master's code, so a run started from another branch
does nothing. **By hand it reads only, unless its `join` box is ticked** (the input
defaults to false); the schedule joins every night whatever that default. A join by
hand against production is the founder's call.

The approved design planned a run after each release as well. It is not built:
Railway makes the release on its own clock, so a job in the deploy workflow could
not run after it.

- It names no environment, so no approval holds it. It reads the repository's
  `DATABASE_URL` secret, scoped to the one step that runs the command.
- It reports and turns red; **it blocks nothing**. No other workflow waits on it,
  and Railway releases by itself.
- One join runs at a time (its concurrency group). GitHub may start a scheduled run
  hours late, into the working day, so what protects the venue's writers is the
  join's short limits and its never waiting for a row it can skip, not the hour.
- **A night with nothing to join still costs.** The join decides again every enquiry
  left with no event (one nobody has answered, say), every night. Its test of
  whether an enquiry is worked reads `quotes` by enquiry. With no index for that
  read, the cost grew with the left-over enquiries times the quotes. Measured on a
  throwaway database: 3,600 left-over enquiries took 0.26 to 0.28 s with no quotes,
  and 2.7 to 3.1 s beside 5,000 quotes on other enquiries, against the run's 60 s
  statement limit. The `*_event_made_for` migration adds that index,
  `quotes_enquiry_idx` (the undeleted quotes by enquiry). On the same shape, run
  alternately with the index and with it dropped, the join took 0.67 to 0.95 s with
  it and 3.1 to 3.4 s without.
- **To know it read the right database**, look at `migrations` in its line. A
  database that Railway's releases migrate
  ([deploy flow](../operations/deploy-flow-current.md)) shows nothing pending once
  the release that carries a migration is live. A pending list that stays, or a
  count of applied migrations that differs from the journal's, means the secret names
  a database the releases do not migrate.

The `--join` flag goes when the rule is tightened (stage 6); the run then only
reads.

## Erasing a person, and the 24-month pass

A person's erasure (`services/people-erasure.ts`, `around()`) and the 24-month pass
(`services/people-retention.ts`, `lapsedPeople`) follow the three links: the events a
person's enquiries, deals and proposals point at are found whoever made them or
linked them. An event made for one of those records, by the join or by a live writer
(below, "What an event was made for"), is also found through that record of it after
the record's link has moved (a Diary edit that moves an enquiry's last booking, the
bind, or a repair by hand), so the person's erasure still finds it. Both makers name
an event, and its client, from the record (an enquiry's name, a deal's or a
proposal's title); erasure deletes the person's enquiries, rewords their deals and
proposals, and takes their names out of every event it finds, so a later run of the
join has no name to copy back.

- An event found through a link is the person's own unless another live person's
  record points at it too (`tiedToAnotherPerson`: their enquiry, deal or proposal
  linked to it, a booking of their enquiry in it, or it is their deal's); then it is
  near them, as the event of a deal another live person leads is. An event made for
  the person's record, with nothing tying it to another live person, is theirs. Own
  or near, the event is kept and loses only the erased person's names.
- What refuses the erasure is read apart from own and near, and the links never
  make it refuse less than before them: a confirmed booking or live hold, or a
  deposit request naming the event, in an event of theirs (an own event, or any
  event a booking from their enquiry sits in unless it is the event
  (`events.opportunity_id`) of a deal made from their enquiry that another live
  person leads, or one laid out from that deal's proposal), whoever made that
  booking and whoever else points at the event; and a confirmed booking or live hold
  from their own enquiry anywhere but in such a deal's event. Another person's
  record pointing at such an event makes it near for what is reworded and kept,
  never for what keeps the person. The pass reads who is kept the same way
  (`own_events`' booking clause and an enquiry's `its_events` leave out only
  `deal_events`), with erasure's `guardEventIds` as its counterpart.
- The events of a proposal the person only answered on (someone else's proposal they
  commented on or accepted for) are near them: their names leave those events, and
  those events' bookings, as they leave the proposal's title.
- When the 24-month pass keeps a person for a booking and removes their enquiries
  that never became one, nothing of theirs is reworded. What was copied from a
  removed enquiry leaves the events made from it (by the join: a made row in force,
  `event_made`, not undone, of the venue; by a live writer: the event's own record),
  among that enquiry's own and nearby events, the names compared being those the
  removed rows held, read by the delete itself, each event in its maker's form only
  (below; the other maker's form on an event can only have been typed by a person):
  - an event made for an enquiry that no longer exists, that nothing points at any
    more (no row of a table with a key to it or to one of its phases, its own phases
    apart, and no deal or client account of its own), loses its name and its client
    name, whatever they hold;
  - one something still points at may be in use, so a name typed on it since stays:
    it loses its name while that holds a copy of the removed enquiry's name, and its
    client name while that is a copy;
  - an event made for a deal or a proposal of the removed enquiry, its own or one
    another live person leads, loses its client name on the same test; its own name
    is the deal's or the proposal's, and stays.
  An event the join made is then named `Event`, as the join names one; an event a
  live writer made takes the house's own name for an event with no title, its
  occasion and the venue's day of its start (or the occasion alone), as
  `eventNameFor` makes it.
- An edit of an enquiry's name (`PATCH /enquiries/:id`) carries the copies with it,
  in the edit's one transaction (`writeEnquiryEdit` takes only a transaction, and
  reads the name from the changes it writes): the enquiry row is locked `FOR NO KEY
  UPDATE` and its name and email read under that lock, the row written, then the
  events of its venue made for that enquiry, or for a deal or a proposal made from
  it, by either maker, are locked `FOR NO KEY UPDATE` and each column changes only
  while it still holds a copy of the old name in its event's maker's form: an event
  made for the enquiry in name and client name, one made for its deal or proposal in
  client name. On an event the join made, a copy in the join's form takes the new
  name as the join would write it (`Event` and no client when it would copy none).
  On an event a live writer made, a name in the writers' form takes the new name in
  the old one's place and keeps what followed it (the occasion, or words staff added
  after it), cut to the column as an event is named, or the house's own name for an
  event with no title when the writers would name it after nobody; a client name in
  that form takes the new name as the writers copy it, or none. When the old name
  gave neither maker anything to copy, the edit follows nothing. An edit of the
  enquiry's occasion alone carries nothing: the carry runs only when the name
  changes, and the writers' form keeps whatever follows the name. So a made event's
  name follows its enquiry's name until staff change it, and the pass above
  compares with what the event holds. The carry writes only the two names, never
  `updated_at`: an event it renames still reads as untouched since it was made, so
  the undo still removes it.
  `enquiry-name-writers-guard.test.ts` fails when a writer it can read (an update
  builder on the table, or SQL text that updates it) appears without carrying the
  copies.
- Every removal of an enquiry (a person's erasure, the lone-enquiry step, a kept
  person's enquiry that never became a booking) also takes the join's exact copy of
  its name off the events it made, by the column rule above: a name the erasure's
  own rule does not read as a full name (one word, or a word of one letter) leaves
  them too, as does the copy on the client name of an event made for its deal or
  proposal. The rule for an event nothing points at stays the kept person's, whose
  records are not reworded. The erasure's reword by names runs first; the column
  rule then clears what it could not match. Run the other way round, the same
  columns would lose the person's name, read `Event` where they now read `Erased`.
- A record of theirs linked between the erasure's reads and its locks makes it
  answer RETRY, as a booking written meanwhile does. So does an enquiry of theirs
  edited then (its name, an address, its guest's details, or whose it is): read again
  under its lock, a change answers RETRY, and the retry reads what the edit wrote,
  the name it carried onto the event the join made among it.
- The join copies a name only from a row it holds (above). An erasure under way when
  the join reaches the person's records makes it leave them for its next run, which
  reads the reworded text; an erasure that meets rows the join holds waits for the
  join's run to commit (at most the run's 60 s statement limit), then finds the
  new event through the record's link and answers RETRY, and tried again rewords it.
- The pass reads the same links with the same expression, so what it reads as kept
  or near agrees with what its step finds. An enquiry it reads as one that never
  became a booking is read through that enquiry's own links too (its own, its deals'
  and proposals' and the join's records of them), less any event another live
  person's record points at, any near deal's event and any event laid out from a
  near deal's proposal (more than the step leaves out), so a kept person whose spare
  enquiry the step
  keeps through a link is not looked at night after night; the pass may still look
  at someone the step then keeps, never pass over one the step would take.
- **Whoever adds a new way to tie a record to an event** (another column that names
  an event, or a writer that makes events from a person's record) teaches `around()`
  and `lapsedPeople` the same day, with a case in
  `people-erasure-spine-links-postgres.test.ts`; a writer that makes an event from a
  record gives `createEventFor` its `madeFor`, and the rules below find it.
  Otherwise a person's name outlives their erasure on an event tied to nobody. When
  stage 6 retires `events.opportunity_id`, erasure's read of it and the expression's
  clause for it go in the same change.

## What an event was made for

The live writers make events too: an enquiry opened as an event, or worked for the
first time (`makeEnquiryEvent`, `services/enquiry-event.ts`), named as its first
hold would be titled ("<name> — <occasion>", cut to a booking title's length; a title
that holds an email address names nobody) with the enquiry's name as stored as its
client (none when the name it is titled by is an email address or the enquiry's own
address); and a deal's own event (`eventOfItsOwn`, `services/event-links.ts`), named
by the deal, with the enquiry's name as its client. The join keeps its record of what
it made in `event_link_joins`; a live writer's record is on the event itself
(migration `*_event_made_for`):

- `events.made_for_kind` (`enquiry`, `opportunity` or `proposal`) and
  `events.made_for_id` (that record's id): ids only, both NULL unless a live writer
  made the event for a record, null together and the kind one of the three (a CHECK),
  with a partial index on the id. No key on the id: the record must outlive an
  enquiry the pass removes, as the join's own record does.
- Written in the one INSERT that makes the event (`createEventFor`, given `madeFor`
  in its seed): an event made for an enquiry, alone or with its new deal, records the
  enquiry; a deal's own event records the deal, whose id the route chooses before
  the event and inserts the deal with. A booking's event (the bind), an event staff
  make, the seed's and the join's record nothing there.
- **One definition** reads both records: `eventsMadeFor` (`services/events-made-for.ts`)
  answers "the events made for these records": the event's own record, or an
  in-force made row of `event_link_joins`, of the venue it is given. The venue is a
  required argument and is tested inside, on the event and on the join's row, so an
  id that names another venue's record never selects an event. Erasure's finder
  (`linkedEvents`), the pass's reading (`lapsedPeople`), the pass's rename
  (`unnameLeftEvents`) and an edit's carry (`followEnquiryName`) all read through
  it, and it tells each which source made an event (`made_by`: the writer or the
  join). Nothing else in the API's TypeScript names either record:
  `events-made-for-guard.test.ts` reads that code (every `.ts` file of
  `packages/api/src` outside the tests) and fails when anything else names the two
  columns or `event_link_joins`, or when one of the four stops calling it. Outside
  it, the join and its undo read `event_link_joins` in their own SQL, and a
  whole-row read of events carries the two columns without naming them.
- **Two forms** of a copied name, written once beside each other
  (`services/people-erasure.ts`): the join's (`joinedNameOf`: the name trimmed and
  cut to 200 characters, none when blank or holding an `@`) and the live writers'
  (`writtenCopyOf`: the event's name is the writers' name for the enquiry alone, or
  starts with what the writers put before an occasion; the client is the writers'
  copy; none when the writers' title names nobody). The writers' form is never
  written out: it is read off the writers' own functions (`enquiryEventSeed`, then
  `createEventFor`'s naming, `eventNameOfSeed`), naming an event with no occasion and
  one with a probe occasion, so a change to the writers' naming carries into the
  comparison. Whatever follows the name is taken as part of the copy, since an event
  made with a new deal takes the deal's occasion.
- Nothing was backfilled: no live writer made an event before the migration, which
  the release applies before it deploys the writers. The migration locks `events`,
  `ACCESS EXCLUSIVE`, from its `LOCK` statement (its second; the first sets a 5 s
  lock limit) to the end of the release's whole migrate run, through one scan of
  the table for its CHECK and one for its index. After its last statement on
  `events`, a second `LOCK` takes `quotes` in `SHARE` mode, under the same limit,
  for the index on the undeleted quotes by enquiry (`quotes_enquiry_idx`, which the
  join's test of a worked enquiry reads). `SHARE` lets reads of `quotes` go on and
  stops writes to it to the end of the run. It is taken after `events`, as the live
  writers that touch both take them: a quote priced for an enquiry gives the
  enquiry its event first, and an erasure locks the events it rewrites before it
  deletes an enquiry. Both release paths run every
  pending migration of a deploy in one transaction: Railway's pre-deploy command
  (`scripts/migrate-before-deploy.ts`) calls drizzle-orm's migrator once, and the
  deploy workflow's second pass runs `drizzle-kit migrate`, which loads the same
  migrator. A release that also carries the links migration already holds `events`
  from that migration's own `LOCK`, through its join's first run, and this file adds
  its statements to that hold. Timed on generated rows on a throwaway PostgreSQL
  16.6 database, with the file's own statements, from each `LOCK` to its last
  statement:
  - Before the quotes index, `events` was held 17 ms on 20,000 events and 246 ms
    on 500,000 (143 MB), of which 88 ms validate the CHECK and 110 ms build the
    index.
  - With it, beside as many quotes, `events` is held 29 ms on 20,000 and 501 ms
    on 500,000. `quotes` is held 13 ms on 20,000 and 215 ms on 500,000 (99 MB),
    nearly all of it the index's build.

  Adding the CHECK at once instead measured 189 ms at 500,000: with `ACCESS
  EXCLUSIVE` already held, `NOT VALID` then `VALIDATE` shortens nothing, and the
  two steps cost that much more. The writer
  branch's lookup by `made_for_id = any(...)` used the partial index (an EXPLAIN on
  20,000 generated events); the edit's lookups through a subquery were not examined.

## The lock rules later stages keep

The full order, combined with the Diary's, is kept in section 5.4 of the
[spine's design](../superpowers/specs/2026-11-13-the-spine-design.md) ("The stage,
the status and the dates").

- One order: a person, then a decision, then bookings, the proposal, the enquiry,
  the deal, the event. A decision (`decideDecision`, `services/decisions.ts`) is
  taken `FOR UPDATE`, then the one booking it moves `FOR UPDATE`, then
  `updateBookingCore` takes that booking again and reaches its event. A decision
  moves only a booking's times, never its event, so its path never reaches an
  enquiry, a deal or a proposal.
- An enquiry row is locked `FOR NO KEY UPDATE`, never `FOR UPDATE`, before any row
  that references it is inserted in the same transaction.
- New code takes an event only `FOR NO KEY UPDATE` (every row written onto an event
  holds `FOR KEY SHARE` on it, which `FOR UPDATE` would wait for). The one exception
  is the undo (`spine_undo_joins()`): it takes an event it removes, and that event's
  phases, `FOR UPDATE SKIP LOCKED`, so it never waits; an event it cannot have at
  once is left to its next run.
- No table locks in product code. The spine's migration takes its tables first, in
  two statements right after its 5 s lock limit, before any of its other steps
  (section 0 of the file; its comment says the same in the same words):
  - **On tables that existed before this migration, every lock stronger than ROW
    EXCLUSIVE is taken by these two statements, and no later statement takes a new
    one**: what a later statement takes on such a table is ROW EXCLUSIVE or weaker,
    or, on one of these seven, no stronger than what it holds here, so it shuts out
    nothing these two did not already.
  - `venues` and `users` first, in SHARE ROW EXCLUSIVE, the mode the keys of the two
    new tables (step 5) take on them. A writer such as an inventory decision updates
    its venue's row and then reads events; had the release held the five tables
    below and then waited for venues, it and such a writer could wait for each
    other. Taken first, venues makes the release wait for that writer while it holds
    nothing. Nothing was found that touches any of the five and then writes a row of
    venues or users, which would meet this order the other way round.
  - Then the five the steps lock outright (ACCESS EXCLUSIVE), in one statement in
    the writers' order: a proposal, its enquiry, the deal, the event, then the client
    account (`proposals`, `enquiries`, `opportunities`, `events`, `client_accounts`).
    Left to the steps, they would be taken deals first and proposals last, against
    that order, while a proposal sent during the release holds the proposal and then
    writes its enquiry: the two could wait for each other. With the lock limit set
    above, a table that cannot be had within five seconds fails the release cleanly,
    and nothing changes.
  - Later statements lock existing tables no more strongly, each to the end of the
    transaction: the five, the modes their steps' keys, indexes, triggers and writes
    take (SHARE, SHARE ROW EXCLUSIVE, ROW EXCLUSIVE, ROW SHARE, ACCESS SHARE), and
    ACCESS EXCLUSIVE again in the statements that add a column or a unique key, drop
    a key, or drop a trigger that is there, all under the ACCESS EXCLUSIVE held here; `venues`, `users`: SHARE ROW EXCLUSIVE again, and
    ACCESS SHARE, by step 5 (the new tables' keys to them); `venues`: ROW SHARE by
    steps 6 and 7 (the key checks of their inserts); `event_binding_reviews`: ACCESS
    SHARE by step 6 (the copy reads it); `bookings`, `event_configuration_links`,
    `proposal_contract_versions`, `quotes`: ACCESS SHARE by step 7 (the join reads
    them); `proposal_deposit_requests`: up to ROW EXCLUSIVE by step 7 (the join reads
    them, and a request takes its proposal's event); `event_phases`: ROW EXCLUSIVE by
    step 7 (the phases of the events it makes). Outside the seven, these modes
    conflict only with DDL and explicit table locks, never with a reader or a writer
    of rows.
  - A case pins it (`event-spine-links-migration-postgres.test.ts`, "the
    migration's locks on the tables it found"): on a database with rows, the
    strongest mode held on each existing table, read after the two statements and
    again before the commit, is these seven and nothing else.

## What a later migration must keep

The join and the undo are functions in the database, frozen as the spine's migration
wrote them, and the nightly run keeps calling the join. A later migration must keep
these four points, or replace the function in the same file:

- **No new `NOT NULL` column without a default on `events` or `event_phases`** while
  the join is still called: its inserts name their columns and are frozen.
- **No wholesale write to `events.updated_at` or `event_phases.updated_at`.** The undo
  keeps every made event whose `updated_at` is no longer its `created_at`, so a
  backfill that stamps every row would make the undo leave them all alone.
- **A second key to `events` on enquiries, deals, proposals or deposit requests**
  must replace `spine_undo_joins()` in the same file: it excludes recorded records by
  table, not by column.
- **A new deal stage, proposal status, enquiry state or request type that books
  nothing** must replace `spine_join_old_records()` in the same file: its four lists
  are written into it, not read from the definition in `@omnitwin/types`, and
  `event-spine-invariant-postgres.test.ts` fails, reading the function from the
  database, until they agree again.

## Repairs by hand

Each of these runs in production only on the founder's word, in a transaction with
`SET LOCAL lock_timeout = '5s'`, and the event rules are read afterwards.

- **A deposit request in force with no event whose proposal already has one.** Only
  an instance still running the previous release during a switch-over can write it,
  and the join does not repair it (it starts from proposals with no event). Copy the
  proposal's event onto it, only from an undeleted proposal whose event is live (a
  request on a soft-deleted proposal is the gap above, for a person; one copied onto
  a deleted event would only move to `linksToClosedEvents`):

  ```sql
  UPDATE proposal_deposit_requests r
  SET event_id = p.event_id
  FROM proposals p
  WHERE p.id = r.proposal_id AND p.venue_id = r.venue_id AND p.deleted_at IS NULL
    AND r.cancelled_at IS NULL AND r.event_id IS NULL AND p.event_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM events e WHERE e.id = p.event_id AND e.deleted_at IS NULL);
  ```

- **A deposit request naming a different event from its proposal** (it shows in
  `disagreeingLinks`) is a question for a person, not a statement to run: which
  event is the occasion has to be decided first.
- **A request in force on a soft-deleted proposal** (the gap above) is repaired by
  a person deciding whether the request still stands.
- **An enquiry apart from its bookings** (`enquiriesApartFromTheirBookings` in the
  line): its link names an event that holds none of its undeleted bookings, while
  some of those bookings sit in another live event of its venue. No writer of this
  release makes one and the join never does, so it is expected to read 0 right
  after a release. An instance still running the previous release during the
  switch-over can: the migration's join has given a worked enquiry with no held
  date an event of its own, and the old code, which ignores the link, puts the
  enquiry's first hold in a new event. Release in a quiet hour and read this number
  in the after-merge read. A person repairs one, deciding first which event is the
  occasion. If it is the enquiry's, move the booking into it from the Diary (an
  edit may move a booking to another event of its venue). If it is the bookings',
  move the enquiry's link to it, with the links of the enquiry's deals and
  proposals that name the first event, in one transaction (a link is moved, never
  emptied). In the same transaction the event left behind, which the join named
  from the enquiry, is renamed `Event` and its client name cleared. They are found
  by id alone:

  ```sql
  SELECT q.id AS enquiry_id, q.venue_id, q.event_id AS linked_event
  FROM enquiries q
  WHERE q.event_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM bookings b
      WHERE b.enquiry_id = q.id AND b.deleted_at IS NULL AND b.event_id = q.event_id)
    AND EXISTS (SELECT 1 FROM bookings b JOIN events e ON e.id = b.event_id
      WHERE b.enquiry_id = q.id AND b.deleted_at IS NULL
        AND e.deleted_at IS NULL AND e.venue_id = q.venue_id AND e.id <> q.event_id);
  ```

## Rolling back

Every production step below is taken only on the founder's word. The order is the
one Railway's pre-deploy gate allows (`scripts/migrate-before-deploy.ts` runs
`scripts/verify-migration-tail-readiness.ts` before it migrates). The gate refuses
a deploy when the migrations ledger is not an exact prefix of the image's journal
(more rows than the journal has, or a timestamp out of place), and when a pending
migration would create a table that already exists. So this order holds only while
the spine's migration is the newest one applied; once a later migration has been
applied on top of it, removing its row breaks the prefix, and the way back is
forward. Stop the joins (step 1), run the undo (step 2), then take the spine's code
out by a new commit that keeps the migration file and its journal entry (and the
`*_event_made_for` migration's, which ships with the live writers and is applied
after it: its two columns stay too, nullable, and older code neither reads nor
writes them; its index on quotes stays and changes nothing a query answers). The columns
stay, nullable, holding only the links that writers other than the join wrote (the
bind's, in this pull request) and any join the undo left alone; the older writers
ignore them. (The backup branch remains the last resort.)

1. **Stop the joins.** Disable the Event rules workflow (Actions → Event rules →
   Disable workflow; it stops nothing else), or remove `--join` from it. Otherwise
   its next run joins again whatever the undo empties.
2. **Undo the joins, bounded:**

   ```sql
   BEGIN ISOLATION LEVEL READ COMMITTED;
   SET LOCAL lock_timeout = '5s';
   SET LOCAL statement_timeout = '120s';
   SELECT * FROM spine_undo_joins();
   COMMIT;
   ```

   `READ COMMITTED` is stated because the undo decides again under its locks, which
   needs a fresh snapshot for each statement (under `REPEATABLE READ` it could raise
   instead of leaving a row for its next call). An event the undo removes while a
   writer is attaching a row to it (a plan link, say) makes that writer's request
   fail on the key, which is why it runs at a quiet moment.

   It returns `(emptied, events_removed, left_alone)`. It empties each link that
   still holds the event the join gave it, removes an event the join made only when
   nothing has attached to it since, deletes the join's own open questions
   (October's copies stay), and leaves alone, counting it, anything a person has
   worked on since. It never waits for a row: what it could not lock stays in force,
   and a second call finishes it. The rows it does lock stay locked until it
   commits, and a writer that wants one waits for it; 120 s bounds that wait. If the
   limit is reached the undo rolls back whole and nothing is undone; run it again
   at a quieter moment, or with a longer limit. **It is slow on a large database**
   (one check per foreign key to events and phases for every made event, under
   locks). It is an operator's tool: run by hand, never on a schedule, and in
   production only on the founder's word.

   Events the undo keeps (counted in `left_alone`) stay, with their phases, after
   the columns are dropped below. The data is then not exactly as it was before the
   migration, by design: a person worked on them.
3. **Delete the spine's row from the migrations ledger:**
   `DELETE FROM drizzle.__drizzle_migrations WHERE created_at = <the journal's when for the *_event_spine_links tag>;`
   The running server reads the ledger on every `/health/ready`, so between this
   step and step 4 it answers 503 there (`MIGRATIONS_PENDING`). Railway reads that
   path only when it deploys, so nothing restarts, but an outside monitor on it will
   alarm: that is expected. Before this step a release from before the spine is refused
   by the gate, because the ledger holds more migrations than its journal.
4. **Revert the spine's merge on master** (or deploy the commit before it) and
   wait until that release is live. While the ledger row is gone and the objects
   remain, a deploy of any commit that still carries the spine is refused by the
   gate (its migration is pending and would create tables that already exist).
   That refusal is safe, and it is why master is reverted before anything is
   dropped: the older release passes the gate and ignores the new columns.
5. **Drop what the migration added**, by hand, in reverse order, in one transaction
   whose lock limit holds every statement short:

   ```sql
   BEGIN;
   SET LOCAL lock_timeout = '5s';
   DROP FUNCTION IF EXISTS spine_undo_joins();
   DROP FUNCTION IF EXISTS spine_join_old_records();
   DROP TABLE IF EXISTS event_link_reviews;
   DROP TABLE IF EXISTS event_link_joins;
   DROP TRIGGER IF EXISTS proposals_event_link_kept ON proposals;
   DROP TRIGGER IF EXISTS opportunities_event_link_kept ON opportunities;
   DROP TRIGGER IF EXISTS enquiries_event_link_kept ON enquiries;
   DROP FUNCTION IF EXISTS event_link_is_kept();
   DROP INDEX IF EXISTS opportunities_one_open_per_event;
   DROP INDEX IF EXISTS proposals_event_idx;
   DROP INDEX IF EXISTS opportunities_event_idx;
   DROP INDEX IF EXISTS enquiries_event_idx;
   ALTER TABLE proposals DROP CONSTRAINT IF EXISTS proposals_event_venue_fk;
   ALTER TABLE opportunities DROP CONSTRAINT IF EXISTS opportunities_event_venue_fk;
   ALTER TABLE enquiries DROP CONSTRAINT IF EXISTS enquiries_event_venue_fk;
   ALTER TABLE proposals DROP COLUMN IF EXISTS event_id;
   ALTER TABLE opportunities DROP COLUMN IF EXISTS event_id;
   ALTER TABLE enquiries DROP COLUMN IF EXISTS event_id;
   ALTER TABLE events ADD CONSTRAINT events_client_account_id_fkey
     FOREIGN KEY (client_account_id) REFERENCES client_accounts(id) ON DELETE SET NULL;
   ALTER TABLE events DROP CONSTRAINT IF EXISTS events_client_account_venue_fk;
   ALTER TABLE opportunities DROP CONSTRAINT IF EXISTS opportunities_id_venue_unique;
   COMMIT;
   ```

   The statements undo the migration's steps in reverse, object by object: the undo
   and the join functions, the two tables, the three triggers before their function,
   the indexes before the keys and the keys before the columns, then the
   single-column client-account key back in place before the venue-pinned one goes,
   and last the deal's `(id, venue_id)` key, which nothing else references. A
   deposit request's `event_id` belongs to the deposits migration and stays; the
   undo has already emptied what the join wrote there. A later release may then
   apply the migration afresh.
6. The last resort, as for every migration, is the backup branch taken before the
   release.

## Checks

- `packages/types/src/__tests__/event-spine.test.ts`: the definition, rule by rule.
- `packages/api/src/__tests__/event-spine-links-schema-postgres.test.ts`: the
  venue-pinned keys, a link moved never emptied, one open deal per event.
- `packages/api/src/__tests__/event-spine-links-migration-postgres.test.ts`: the
  migration run by the real migrator over rows written before it, the join's paths
  and kinds of doubt, a replay that changes nothing, and the undo.
- `packages/api/src/__tests__/event-spine-bind-postgres.test.ts`: a hold joins its
  enquiry's own event first and keeps the enquiry's link in step, and writes no link
  where the join would list the enquiry (checked against the join itself).
- `packages/api/src/__tests__/event-spine-invariant.test.ts` and
  `event-spine-invariant-postgres.test.ts`: the count, each number counting what it
  names and nothing else, one venue at a time.
- `packages/api/src/__tests__/event-rules-check-postgres.test.ts`: the check and its
  command. The read writes nothing; a join refused a lock within 5 s rolls back whole
  and the counts are still read; a shorter statement limit ends the join first; the
  join settles a worked chain (enquiry, deal, sent proposal, deposit request) to
  zero; the lists leave the status alone; an unknown argument exits 2 before
  anything is read; the command prints one line of JSON, with the migration state
  and without the connection string; and on a database the spine's migration has not
  reached it exits 2 and says so in plain words, with the join's outcome and the
  pending tag.
- `packages/api/src/__tests__/deposits-postgres.test.ts`: a deposit request is for
  its proposal's own event, or none while the proposal has none.
- `packages/api/src/__tests__/people-erasure-spine-links-postgres.test.ts`: erasure
  and the 24-month pass follow the links. The join's made events for an enquiry, a
  deal and a proposal lose the person's name; a link with no record of the join is
  found the same; an event a second live person is tied to is kept and near, and
  any live booking or deposit request there that kept the person before still keeps
  them, in the erasure and in the pass's reading; a made event whose enquiry's,
  deal's or proposal's link has moved is found through the join's record; the event
  of a proposal they only answered on is near, its bookings lose the name, and a link
  written to it while the erasure waits answers RETRY; when the pass removes a kept
  person's enquiry, an event the join made for it that nothing points at (no key to
  it or its phases, no deal or account of its own) is named `Event` whatever it
  holds, one something points at loses the copied name and client by column and
  keeps what was typed since, the client name copied onto a deal's or a proposal's
  event goes and its name stays, the deal's and the proposal's another live person
  leads among them, and no event made for a surviving enquiry, joined rather than
  made, made under a record undone or of another venue, or out of the enquiry's
  reach changes; a padded name is compared as the join trimmed it; an edit of an
  enquiry's name carries the copies (both columns for its own event, the client for
  its deal's and proposal's), touches no event of another enquiry of the same name
  nor of its deal or proposal, keeps a column typed since, writes `Event` for a name
  the join would not copy, touches no event when the name is unchanged (nor waits
  on one another transaction holds), none of
  another venue and none through a row not in force, and ends with the new name on
  the event, beside the join in either order (and as the client name of the event
  the join made for a deal of an enquiry edited then) or beside a second edit; then
  the whole way, join, edit and pass, leaves neither
  name; the pass's readings agree with its step; a link written while the erasure
  waits answers RETRY; the join and the undo run cleanly afterwards. For the live
  writers' events (made by the real writer for an enquiry and for a deal; the
  proposal's through `createEventFor` directly, since no live writer makes one yet):
  erasure finds an event made for an enquiry, a deal and a proposal after each link
  has moved, and the pass's reading
  agrees (a confirmed booking in a deal's keeps the person; a date held since in an
  enquiry's keeps them in touch); the pass gives one nothing
  points at the house's own name and no client, takes the copied name and client out
  of one in use and keeps a name or a client name typed since, and clears only the
  client of a deal's own event; an edit carries the writers' copy with what followed
  the name kept, gives the house's name and no client for a name the writers would
  not copy, leaves another same-named enquiry's event, carries the client of a deal's
  own event, carries nothing on an edit of the occasion alone, and the whole way
  leaves neither name; an event of another venue whose record names the same
  enquiry is never found, renamed or carried; each event is tested in its maker's
  form only (the pass and an edit leave a name staff typed on a join-made event in
  the writers' shape, and a client typed as the name is stored; they leave a client
  typed as the join would copy it on a writer's event; a writer's event set to the
  bare name holds the writers' copy); a writer's event nothing points at takes its
  occasion and its start's day on the venue's clock; and every kind of name (plain,
  padded, long to the cut, blank, holding an address, starting with a dash) the
  writers make is recognised by the writers' form, name and client, against names
  and clients written out in the case for the fixed kinds.
- `packages/api/src/__tests__/enquiry-name-writers-guard.test.ts`: every production
  write to the enquiries table that it can read (an update builder on the table, or
  SQL text that updates it) either cannot write its name or carries the join's
  copies, keyed off the changes it writes, and no migration assigns an enquiry's
  name.
- `packages/api/src/__tests__/events-made-for-guard.test.ts`: nothing in the API's
  production TypeScript but the one definition, the schema and `createEventFor`'s INSERT
  names an event's record of what it was made for or the join's record, and each of
  the four readers calls the definition; a fifth reader with a query of its own, in
  each form it reads, fails it.
- `packages/api/src/__tests__/event-made-for-migration-postgres.test.ts`: on a
  database with rows, the migration locks `events`, `ACCESS EXCLUSIVE`, from its
  first `LOCK` statement to the end, and `quotes`, `SHARE`, from its second, which
  comes after every statement on `events`. Each `LOCK` runs under the file's own
  5 s lock limit, which is the session's again at the end. It writes no row. It
  leaves the columns, the CHECK and the two partial indexes the Drizzle model
  declares, compared by definition as PostgreSQL writes each, with no key. The
  CHECK refuses a kind without an id, an id without a kind and an unknown kind.
  Run again, it changes nothing.
- `packages/api/src/__tests__/event-spine-writers-postgres.test.ts` (beside its
  other cases): each live writer records what it made the event for, and an event
  the bind (for a hold from an enquiry, or of none), staff or the join make records
  nothing; an older deal whose own question was resolved waits for the event again,
  and of two older deals waiting the oldest is named.

Each spine suite makes and drops a database of its own on the platform test
cluster; the platform gate (`test:platform-db`) names them all.

## Not in this slice

The enquiry, deal and proposal writers (the next pull request); the screen for the
list of joins to check; merge and split; who may see an event; and the second
migration, which refuses to run unless the count reads zero, then adds the checks
and the unique rules and retires `events.opportunity_id` (stage 6).

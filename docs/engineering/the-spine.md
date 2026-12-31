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

| Writer | What it writes |
| --- | --- |
| The bind (`services/event-binding.ts`) | a booking bound through its enquiry keeps the enquiry's link in step with the event it joined (not for a draft, or an enquiry that asks to book nothing); and when a person moves the enquiry's last live booking in its linked event to another event, the link moves with it (`followBookingToEvent`) |
| An enquiry's first work (`ensureEnquiryEvent`, `services/enquiry-event.ts`) | the enquiry's event, the moment someone first works it: a reply that is not a turn-down, an approval, a viewing, a price; or when its team opens it as an event (`POST /enquiries/:id/event`) |
| A new deal (`eventForNewDeal`, `services/event-links.ts`) | the deal's event as it is made (`POST /crm/from-enquiry/:id` and that with `/proposal`, `POST /opportunities`), and its enquiry's with it; a deal whose event already has an open deal is refused (409 `EVENT_HAS_OPEN_DEAL`, naming that deal). An edit that names an enquiry gives it the deal's event (`enquiryFollowsDeal`) |
| A proposal (`services/proposal-event.ts`) | its event as it is made for a deal or an enquiry; as it is sent, or marked as answered, when it has none; and as its deal or enquiry is changed (below) |
| The deposit route (`routes/deposits.ts`, see [deposits](deposits-and-signatures.md)) | a new request takes the event its proposal holds, read under the proposal's lock, or none when the proposal has none yet; the join then fills both together |
| The join of old records, `spine_join_old_records()` | every link it can settle (below), every night, and by hand when asked to join |
| The undo, `spine_undo_joins()` | empties what the join wrote; by hand only |

The bind writes an enquiry's link only when nothing else of the enquiry's own (its
bookings, deals and proposals, its floor plan, or what a proposal of it with no event
reaches, as the join reads it below) reaches another live event of its venue; otherwise the booking joins its event as before and the link is left for the
list, where the join puts the enquiry for a person. Joining is never a guess, in the
bind as in the join. (One case is not listed: an enquiry whose link already names a
deleted event keeps that link, and the join reads only enquiries with no link. The
count shows it as a link to a closed event.)

Every live writer decides as the join decides, on the stored record and in the join's
order; the few cases where one departs from it on purpose are listed at the top of its
file, and the parity suites (Checks, below) hold it to those. None chooses among several events, and none makes
one while something of the record's own reaches one: the act itself is still done,
the link is left empty, and the next run lists the record for a person, or joins it
once what it waits for is settled. So the count can read above zero until the next
run where a writer left a record to it.

**A proposal's event.** `ensureProposalEvent` decides a proposal with no event: its
enquiry first (the join's step 1), then the proposal (step 3).

- Made for a deal, it takes the deal's event; for an enquiry alone, the enquiry's,
  made with it when nothing of the enquiry's reaches one. A draft made from a floor
  plan alone has none.
- As it is sent, by `/transition`, by a client link or by an email that went, or marked by an admin as
  accepted or as having changes asked for, it is given one if it has none: its
  links', else the one live event its plan is linked to, else one of its own, named
  by its title. A plan linked to several events gives none, and the join lists the
  proposal. Its deposit request in force, when that names no event, takes the same.
- An edit is one transaction on the held row, and is refused when a colleague's move
  lands first. A change of its deal or enquiry moves its event with it: to the
  deal's, else, with no deal, to the enquiry's. It is never emptied: where the new
  links give none it stays where it was, and a deal with no event is then listed by
  the join. An enquiry that reaches no event joins the proposal's when nobody else is
  on it: a booking there that names no enquiry, or a client staff gave the event, may
  be anybody's, so each counts, but in an event made for this proposal. The event a proposal leaves is kept, though
  nothing may point at it any more, without the client name it was given from the
  proposal's enquiry (below).
- Once an agreement, a deposit request in force or a payment the venue recorded stands
  on it, an edit that would move its event is refused whole (409
  `PROPOSAL_EVENT_FIXED`): each was given for that event.
- What is announced about a proposal is announced on its own event
  (`proposalEventContext`), never on one found through its plan. So a change staff
  make to a proposal with no plan now reaches the people who read its event, the
  hallkeepers among them, and a draft made from a plan alone is announced nowhere
  until it is sent. With no event, a client's answer still reaches the venue's
  commercial team; either way the notice is marked the same.
- The bell rings when a client acts: they accept, ask for changes or write a
  comment. What the team does to a proposal is kept in the event's change list, for
  the same readers, and rings nobody, except the hallkeeper of a plan already handed
  over, who has to acknowledge a change to it (`noticeRoles` of
  `recordEventPlanChange`: which of a change's audience the bell rings for).
- A proposal being made or edited that PostgreSQL ends for a lock conflict is answered
  409 `RETRY`, as a deal's write is: nothing of it is kept, and the same request may
  then succeed.

## The join of old records

`spine_join_old_records()` returns `(joined, events_made, listed, deals_skipped)`
(`deals_skipped`: below, under Locks and the command's line). The migration
calls it once, bounded (below); the nightly run, and a run by hand asked to join, call
it again, unbounded. It is written to be run again: a run takes up what the one
before left (records that needed more than the ten rounds one run makes, below), and
the suite's first case runs it twice over its rows, the second run changing nothing.
It alone adds rows to `event_link_joins`, the record of every join it made (what makes
it undoable; the undo stamps them undone). One row is in force for a record at a time, and
none stays in force behind an emptied link. An enquiry's, a deal's or a proposal's link
cannot be emptied (the trigger), and the event row it names cannot be deleted (their
keys restrict it). A deposit request's link has no such rule (its key empties the link
when its event's row is deleted), but no code empties one, and an event row is deleted
in one place only: the undo, which stamps each join undone as it empties its link. A
case in the migration suite pins this.

**The release's own run is bounded.** From the migration's two LOCK statements to its
COMMIT, which ends the migrator's whole run (every pending migration in one
transaction, so later files lengthen it), the release holds `proposals`,
`enquiries`, `opportunities`, `events` and `client_accounts` in ACCESS EXCLUSIVE (the
application can neither read nor write them) and `venues` and `users` in SHARE ROW
EXCLUSIVE (it can read them, not write them). The join is the long part of that
hold, so the migration calls `spine_join_old_records(250)`: the function first counts
what its three steps would read (enquiries that may become an event with none,
undeleted deals with none, undeleted proposals with none: its own loops' predicates,
which a case pins to them) and the quotes it would read, and joins only when there are
at most 250 records and at most 1,000 quotes (`release_quotes_at_most`, a constant in
the function); otherwise it changes nothing and the nightly's run, which holds rows,
not tables, does the first join. Quotes are bounded because an enquiry's worked test
reads them by enquiry with no index, once for every left-over enquiry in every round,
so they, not the records, set the worst hold (the index belongs to a later
migration). The bounds, from measurements on seeded databases on a busy machine:
about 0.1 s for the rest of the file; under 1 ms for the counts at the bounds (0.7
microseconds a row); 3.8 ms a record for the join at the slowest rate seen on mixed
records (0.95 s at 250): about 1.05 s in all; and the worst shape found at exactly 250
records and 1,000 quotes (a chain that needs all ten rounds beside 215 unanswered
enquiries) held the tables between 0.76 s and 0.91 s over seven runs, against 2.45 s
beside 5,000 quotes and 7.1 s beside
20,000. The bounds do not bound the server's speed. Nor do they bound the size of the
tables: the counts, and each round's three loops, read past the rows the counts leave
out (draft enquiries, enquiries that ask to book nothing, soft-deleted deals and
proposals) where no index spares them; a scan of `quotes` reads its dead row versions
as well as the rows counted; and the rest of the file (its keys, indexes and checks)
reads whole tables. Over either bound, the hold is the file and the
counts (0.10 s to 0.18 s measured). The one-open-deal index's 100 ms wait cannot be reached inside the
release: the file creates that column and index itself and holds `opportunities` from
its LOCK, so no other transaction can hold an uncommitted open deal on an event; two
deals the join itself puts on one event meet at once and the second is listed.

**After a deploy, read** (1) the deploy log: the release's run of the join prints exactly
one `{"status":"notice","message":"spine_join_old_records: ..."}` line, a count only, and
no other migration's notice is printed there. It is one of three (the bounds in them are
the migration's own: the record bound is set in the release's call of the function, the
quotes bound in the function's declarations):
`... N records to consider, at most ...: joining them now` (the join ran in the release);
`... N records to consider, more than ...: nothing joined; the nightly run joins them`
(too many records to join inside the release); or `... M quotes to read, more than ...:
nothing joined; the nightly run joins them` (too many quotes to read inside the release).
And (2) when it waits, the next morning's Event rules run: its `joinRun`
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
   no event yet and is still waited for (Rounds, below), they wait. Before an event is
   made for one, the step reads what of its own reaches a live event (held dates,
   deals and proposals in one, floor plan, what its proposals with no event reach, and
   those deals) and makes one when it reads none, from the rows as they stand at that
   moment; families 5 and 7 of Order and age, below, are the shapes found in which
   that makes an event beside a deal of the enquiry's that has just joined a live
   event, or beside a deal it waits on that a later round joins.
2. **Deals** with no event, oldest first: joined to their enquiry's live event. With
   none, an open deal waits for its enquiry when the enquiry may become an event,
   has none, and something of the enquiry's own other than its deals reaches one
   (or the deals of its proposals under another's deal are in one, or one of those has
   no event yet and is still waited for); otherwise
   it joins the one live event its own proposals with no event reach, or is listed
   when they reach several, and when they reach none an event is made for it:
   for its enquiry too when the enquiry may become one and has none, so
   `eventsMade` can come from this step as well as from steps 1 and 3. An open deal
   is listed (`second_open_deal`), not joined, where an open deal already is. A
   closed deal whose enquiry has no live event is left, whatever its proposals
   reach. A deal that would join an event, or be given one, is listed instead
   (`paths_disagree`) while an undeleted proposal under it, of its venue, is already
   in another event.
3. **Proposals** with no event: joined to their deal's live event, else their
   enquiry's, else the one their deposit request in force names, and listed when the
   deposit request names another or a deleted event; one that must have an event is
   listed, too, when its floor plan is linked to a live event other than that one.
   With none of these, one that must have an event joins its floor plan's one live
   event, is listed when the plan reaches several, or has an event made, in the step's
   second pass, after its first has joined the proposals that join an existing event;
   one that need not
   joins its plan's one live event as history when it is over, and is otherwise
   left. A deposit request in force with no event takes its proposal's event in the
   same step. A deal of another venue counts as none. A proposal under another's
   deal waits while that deal has no event, until a last round (below) decides it
   without the deal (under an open deal it waits on, with the deal); it is listed
   (`paths_disagree`) when that deal and the proposal's enquiry are in different
   live events, and when it would be joined, or given an event, while its undeleted
   deal's link names an event that has been deleted.
4. Every event the join made gets a wedding's eight phases, as 0090's did, whatever its
   occasion: both are SQL that has run, older than the parts by occasion that the API
   gives a new event ([the bind](the-bind.md#who-writes-and-how)).

**What a proposal with no event reaches** is one rule, written once in the function
(`proposals_reach`): a live event through its deal's event, through its deposit
request in force, or through its floor plan when the plan is linked to exactly one;
a plan linked to several reaches them all, but only for a proposal that must have an
event. It is read for an enquiry's proposals (by `enquiry_id`) and for a deal's (by
`opportunity_id`) before an event is made for either, and none is made when it then
reaches an existing event. Read for an enquiry, the deal path counts the enquiry's own deals
only. **A proposal under another's deal** (its enquiry is not its deal's: the deal
comes from another enquiry, or from none; a deal re-pointed after its proposals were
written leaves such pairs) is read apart (`other_deals`): its deal is decided by the
deal's own paths, its enquiry by the enquiry's, and that deal's event counts for the
enquiry only when nothing of the enquiry's own reaches an event. A proposal that
names only its deal counts for that deal, not for the deal's enquiry: the deal joins
what the proposal reaches, and the enquiry, when nothing else of its own reaches an
event, follows its deal.

**Rounds.** Steps 1 to 3 run in **up to ten rounds** (what needs more is finished by
a later run). The rounds are the whole run's, over every venue: which kind of round
comes next turns on whether anything joined anywhere in the database. Rounds only
join and list until one joins nothing anywhere; the next may also make events. When a
round that may make joins and makes nothing (a listing does not count) while something
waits on another's deal, a last round follows. It still waits for such a deal when the
deal is not listed and its enquiry is in a live event, or may become an event, has
none, is not listed, and is open or has an undeleted proposal with no event under
another's deal. That test stands for "this enquiry can still get an event in the run":
an open one can be made, a closed one can follow such a proposal once the proposal is
joined. It is read afresh for each record as the round comes to it, from the rows as
they then stand, so it reads what the round has done so far. Two effects of that have
been found, and are pinned (Order and age, below). An enquiry the round has **listed**
is no longer waited for, and step 1 lists as it reads, oldest first: family 4. And a
closed enquiry whose one such proposal the round has just **joined** reads as one that
can get no event, though the next round's step 1 joins it: family 7. When a last round
too joins and makes nothing, a cycle round follows. It waits for such a deal only when
the deal's enquiry is in a live event by then, reading what it has itself made. As
each step comes to a waiting record, oldest first, it makes an event for the record's
enquiry (step 1 for an open enquiry, step 2 through its open deal, step 3 through a
proposal of it that must have an event) unless a deal that enquiry waits on has its
own enquiry in an event by then: that one waits, and joins there, where it can, in the
rounds after. A cycle round is what settles a **ring** (enquiries that wait on each
other's deals) where a last round leaves it waiting, and family 4 in the order that
ends with two events. After any round that joins or makes, rounds only join again, so
an enquiry whose deals or proposals were joined in one round is read again, with all
of them, by step 1 of the next round, or of the next run.

The rounds are written so that no event is made while something of the record's could
still join an existing event. **They do not hold that for every shape.** In three
places found so far an event is made though something of the record's would have
joined an event later in the run, each pinned: in a cycle round, for what still waits
on another's deal (the rings, and family 4); in step 2 of a last round or a cycle
round, which decides each open deal of an enquiry by that deal's own proposals and
leaves the enquiry's other deals out (family 5); and in the second pass of step 3 in
a last round (family 7). A record a run leaves waiting on another's deal (its ten
rounds ended, or a writer held a row) is read again by the next run; what waits with a
listed record waits for a person. Because the rounds are the whole run's, one
record's chain of joins puts off another's make by as many rounds; ten caps what one
run costs (see the release's bound, above), and what needs more is finished the next
night: the migration suite's thirty-three reach groups, written together, need more
than one run's ten rounds.

**Order and age.** Three things hold for every shape, for a run alone. First, **what
a run leaves is a fixed function of what the database holds when the run starts**:
the records of every venue, their `created_at` and `id`, and what earlier runs
settled; not the order rows happen to be read in, as each of the three loops reads
oldest first, by `created_at` and then `id`. Second, a run completes no disagreeing
link (Nothing is left silently, below). Third, once runs change nothing more, every
proposal, deal and enquiry with no event that the rules owe one is listed, or waits
with a listed record (a proposal under an open deal that is itself listed or whose
enquiry is listed; a deal or a proposal whose enquiry is listed). Before that a
record can wait with nothing listed: a run ends at ten rounds. What a run leaves is
not a function of the records alone, whatever nights they arrived on (Written in
parts, below), nor of one venue's records alone (below).

What backs the three: the first two are read from the function's text (the loops'
`ORDER BY`; the guards before each write of a deal's or a proposal's link); the third
is checked, not proved. Nothing is left silently, below, says which cases check
them, and on what sample.

Ages are part of what a run is a function of: each loop reads oldest first, so where
two records compete the older is decided first, and the same records with other ages
can end otherwise. These are the shapes found so far whose outcome turns on an age (1
to 6), and one in which an event is made that one more round would have spared (7),
each with how the migration suite pins it. **It is the list of what has been found and
pinned, not a proof that there are no others.**

1. Two open deals for one event: the older joins it and the other is listed. Pinned
   in both orders.
2. Two enquiries that wait on each other's deal, pinned in both orders for each of
   five kinds of pair. Where the rules owe an event to one of them, or to a deal or a
   proposal of theirs, the one a cycle round comes to first (of two open enquiries, the
   older) is made an event and the other joins it; where they owe nothing (closed
   enquiries, lost deals, declined proposals), none is made.
3. **A ring of three or more, or an enquiry that waits on a ring: which enquiries are
   made events, how many (from a ring of four, or with an enquiry waiting on the ring)
   and what is listed turn on the records' ages.** Pinned in every order of the
   enquiries' ages (a deal and its proposals take their enquiry's place in the order),
   two rings of which one waits on the other's deals among them: their twenty-four
   orders end in four ways.
4. An enquiry R waits on the deal of an enquiry Q, which waits on the deal of an
   enquiry M that a last round lists (no ring). Q read after M is listed: Q is made an
   event in that round, and R joins it. Q read before: Q and R still wait when the
   round ends, and when it joined nothing anywhere a cycle round follows and makes the
   older of the two an event first: Q, and R joins it; or R, and then Q as well, and
   R's proposal, under a deal in another event than its enquiry's, is listed. Pinned
   in the six orders of the three enquiries' ages (their deals and proposals are
   written in one order).
5. A closed enquiry's two open deals waited for it until a last round, and a proposal
   of one deal's own reaches a live event. That deal the older: it joins the live
   event, and an event is then made for the enquiry through the other deal; the two
   deals sit in two events and nothing is listed. The other the older: the event is
   made through it, and the first follows the enquiry there and is listed as a second
   open deal. Pinned in both orders.
6. An event made for an enquiry through one of its deals takes that deal's occasion
   when the enquiry names none: in step 2 the first of its open deals, oldest first,
   that an event is made through; in step 3 the deal of the first of its proposals,
   oldest first, that one is made through. (An event step 1 makes takes the enquiry's
   own occasion, or none.) Pinned in both orders of two open deals and of two
   proposals.
7. An enquiry R waits on the deal of a closed enquiry C, which waits on the deal of an
   enquiry W, which waits on a deal that can get no event (no ring). The last round
   makes W an event; W's deal follows it, and the first pass of step 3 joins C's
   proposal there. The second pass then reads C as an enquiry that can get no event
   (Rounds, above) and makes R an event through R's proposal. The next round joins C
   to W's event, and C's deal, which would follow C there beside R's proposal in R's
   event, is listed. With C open, R waits that round out and all of them join W's
   event: one event, nothing listed. Pinned in the six orders of the three enquiries'
   ages, which end alike (their deals and proposals are written in one order), and
   once with C open.

**The whole database, not the venue.** A run is a function of the whole database. The
rounds are the whole run's, so which kind of round comes next turns on whether
anything joined anywhere, and what one venue's records end as can turn on what
another venue's records do in the same run. It is pinned for family 4, in the one
order that ends with two events alone (R, then Q, then M): beside another venue's
record that joins or is made in that last round, a join round follows, not a cycle
round, and it ends with one event; beside one that is only listed in that round, it
ends as alone. Each is written with the neighbour's records all older and all
younger, and each neighbour ends as it ends alone; that order is also written beside
the order R, M, Q. Over those rows the case counts the links, deposit requests, join
records, questions and questions' candidates of one venue that name a row of another:
none. No other family is written in such contrasting company. The suite's groups and
rows are each in a venue of its own, which keeps their records and counts apart; they
are settled by the same runs, so each is pinned as it ends in that company.

**Written in parts.** The same records written in two parts with a run between can
end otherwise than written at once. Two ways have been found. The first run had already settled a
record otherwise (a worked enquiry made an event the night before its proposal under
another's deal was written, say). Or, in a ring, the first run gave one or more
members an event before the ring closed: the others then join where they can, and the
older member that a cycle round would have made an event is not made one. These
tallies are of a run made once, outside the suite, when this was built: each ring of
two, of three, with a waiter and with a waiter's waiter was written in every order of
age and cut after every write, in both orders of writing: 680 cuts, of which 146
could be compared (the first run settled nothing otherwise) and 21 of those ended
otherwise than the ring written whole, each with one member alone, or with its deal,
as its first part. The two rings of three whose deals are lost, cut the same way, gave
192 cuts, 94 that could be compared and 22 of those ending otherwise (in six of them
the first part holds two members, and the first run makes both an event). The
migration suite writes those 43 cuts again, each pinned with how it ends; the
tallies themselves are not something it can show.

**Nothing is left silently.** The count reads as a disagreeing link an undeleted
proposal and its undeleted deal, of one venue, on two events (and a deposit request in
force on another event than its proposal). **A run alone completes none.** A proposal
joins its deal's live event, is listed where another path disagrees, or waits with its
listed enquiry; a deal that would join an event, or be given one, beside a proposal
of it in another event is listed instead; so is a proposal whose deal's link names an
event that has been deleted (steps 2 and 3, above). This holds for a run alone: no
lock is taken on a deal's proposals (a proposal is never locked after its deal), so
beside writers the count remains the check. And once runs change nothing more, every
proposal, deal and enquiry with no event that the rules owe one is listed, or waits
with a listed record (a proposal under an open deal that is itself listed or whose
enquiry is listed; a deal or a proposal whose enquiry is listed).

The suite checks both on every row of these cases: the rings, whole and in two parts;
the records written after the first runs; the rows of families 4 to 7; and the reach
groups, written whole, reversed in time, and cut after each write with a run between
(a copy whose first run settled nothing otherwise ends as the group written whole,
but for three groups reversed in time, where a rule picks by age, and one cut of the
ring among them). Its other cases assert their own links and lists. It checks both
again, with the first of the three things, on **a seeded sample**: 29 shapes from
fixed seeds, each with what a later night brings (held dates, deleted events, a
writer's links, new records, deals and proposals moved), written three times into one
database and settled together. Nobody drew the shapes, but the seeds were chosen:
twenty are the first twenty, and nine were picked from the first three hundred so
that the checks fire (their shapes meet one of the two guards, or left records
unaccounted for with the cycle round taken out of the function; the case pins which
seeds meet each guard, and no more). The three copies of a sample shape end the same:
they differ in their ids, and no two records of a sample shape are of one age, so no
id breaks a tie (where two records are of one age the smaller id goes first, and
copies with other ids can end otherwise; another case pins that tie). The sample is
small; a larger one (340 shapes, three copies each, over three nights) was run once
outside the suite when this was built, with the same three results.

A made event is named by the enquiry, deal or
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
or that changed, is left to the next run.** Two places are known where it can wait. A deal's update that meets a writer's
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
to one venue. Read over every venue, as the nightly run reads them, they include a
marked test venue ([its note](test-venue.md)), as the join does. Every number must
read zero:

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

- Its `DATABASE_URL` secret is in the GitHub environment `scheduled-jobs`. Only
  master may use that, and it asks for nobody's approval, so nothing holds the
  nightly run. The secret is scoped to the one step that runs the command.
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
- **The join is planned from the tables' statistics**, which PostgreSQL gathers by
  itself within a minute or so of many rows being written. Run at once on some
  hundreds of groups just written, with none gathered, it took 12 to 13 s after the
  `*_event_made_for` migration and 2.3 s before it: an index's build tells the planner
  how few rows a table holds and nothing else, and it then reads `events` whole for
  every proposal. It picks that reading only while `events` fills a few pages, so a
  venue's database does not meet it; a suite that writes and joins at once gathers the
  statistics first (`gatherStatistics` in the join's migration suite).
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
  or near, the event is kept and loses only the erased person's names. The rule is
  written once (`whoseEvents`): the person's file, and so their calls and notes, ask
  erasure which of the events found through a link are theirs (`eventsTheyPointAt`,
  read by `recordsOfPerson` in `services/client-file.ts`).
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
- What was theirs once is near them too. When a deal or a proposal is given to
  another client (its enquiry, deal or contact changed), or a date is moved out of
  the event it was in, whose it was is kept in `general_audit_log`
  (`record.given_on`; `services/records-given-on.ts`), in the same transaction and as
  ids only: the record's, the enquiry's, the deal's, and the person's with those of
  everyone merged into them. The erasure reads it (`findGivenOn`) and takes the
  person's names out of that deal or proposal, every proposal under such a deal or
  moved off it since, their events and layouts, and the event the date left. A record
  found this way alone (`givenOn`) stays the other client's: it does not keep the
  person, and what is done with it now is no contact with them (`lastInTouch` leaves
  it out, and the pass's reading never looks for it). One a record of theirs still
  leads to is read by the rules above, as any other: an event their enquiry is still
  linked to, or that was made for it, or a proposal still on their enquiry. One given
  back is theirs again. One given on while the erasure waits answers RETRY.
- When the 24-month pass keeps a person for a booking and removes their enquiries
  that never became one, nothing of theirs is reworded. What was copied from a
  removed enquiry leaves the events made from it (by the join: a made row in force,
  `event_made`, not undone, of the venue; by a live writer: the event's own record),
  among that enquiry's own and nearby events, the names compared being those the
  removed rows held, read by the delete itself, each event in its maker's form only
  (below; the other maker's form on an event can only have been typed by a person):
  - an event made for an enquiry that no longer exists, that nothing points at any
    more (no row of a table with a key to it or to one of its phases, its own phases
    and the calls and notes on it apart, and no deal or client account of its own),
    loses its name and its client name, whatever they hold. The calls and notes on it
    alone are deleted, by the pass and by an erasure alike (`eventsLeftUnused`);
  - one something still points at may be in use, so a name typed on it since stays:
    it loses its name while that holds a copy of the removed enquiry's name, and its
    client name while that is a copy;
  - an event made for a deal or a proposal of the removed enquiry, its own or one
    another live person leads, loses its client name on the same test; its own name
    is the deal's or the proposal's, and stays.
  An event the join made is then named `Event`, as the join names one; an event a
  live writer made takes the house's own name for an event with no title, its
  occasion and the venue's day of its start (or the occasion alone), as
  `eventNameFor` makes it. An occasion typed in free that holds an email address
  counts as none there and wherever a made name is shown. The rota, the stock pages
  and the client's own file show the name as it is stored.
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
- The client name on an event made for a deal or a proposal follows that record's own
  enquiry (`followRecordsEnquiry`). An edit that gives the record another enquiry, or
  none (`PATCH /opportunities/:id`, `PATCH /proposals/:id`), holds both enquiries, the
  lower id first, and in the same transaction the copy of the old one's name becomes
  the new one's, or none; on an event the record has left, or that another enquiry is
  on, it goes. A client name typed since stays. So the enquiry such a client name came
  from leads an erasure to the event.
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
  answer RETRY, as a booking written meanwhile does, and so does a deal or a proposal
  made for them then, whose new event nothing read before leads to, or one given to
  another client then. So does an enquiry of theirs
  edited then (its name, an address, its guest's details, or whose it is): read again
  under its lock, a change answers RETRY, and the retry reads what the edit wrote,
  the name it carried onto the event the join made among it. Their addresses are taken
  from their enquiries one read before the enquiries themselves; the two reads must
  agree, so an address written between them answers RETRY too.
- The join copies a name only from a row it holds (above). An erasure under way when
  the join reaches the person's records makes it leave them for its next run, which
  reads the reworded text; an erasure that meets rows the join holds waits for the
  join's run to commit (at most the run's 60 s statement limit), then finds the
  new event through the record's link and answers RETRY, and tried again rewords it.
- The pass reads the same links with the same expression. Its reading and its step
  can still disagree, in both directions; making the two agree in every case is its
  own task (T-763). An enquiry it reads as one that never
  became a booking is read through that enquiry's own links too (its own, its deals'
  and proposals' and the join's records of them, its deals and proposals and the
  events of its deals and plans taken at the person's venue only, as the step takes
  them), less any event another live
  person's record points at, any near deal's event and any event laid out from a
  near deal's proposal (more than the step leaves out), so a kept person whose spare
  enquiry the step
  keeps through a link is not looked at night after night. One way, the pass may
  still look at someone the step then keeps: nothing of theirs is removed. The other
  way, it can read as kept an enquiry its step would remove: such a person is not
  looked at, and that enquiry stays until T-763.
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
by the deal, with the enquiry's name as its client; and a proposal's own event
(`ensureProposalEvent`, `services/proposal-event.ts`), named by the proposal, the same
way; and the event of a hold or a booking made from an enquiry with none
(`bindBookingToEvent`), named by the booking's title, with the enquiry's name as its
client when the booking is made from the enquiry's page. So a confirmed booking of no
client in an event a date of theirs was moved out of may be theirs, as in any event
made for them, and keeps them until it names its client; and what the 24-month pass
does to an event made for a removed enquiry it does to these. The join keeps its record of what it made in `event_link_joins`; a live writer's record is on the event itself
(migration `*_event_made_for`):

- `events.made_for_kind` (`enquiry`, `opportunity` or `proposal`) and
  `events.made_for_id` (that record's id): ids only, both NULL unless a live writer
  made the event for a record, null together and the kind one of the three (a CHECK),
  with a partial index on the id. No key on the id: the record must outlive an
  enquiry the pass removes, as the join's own record does.
- Written in the one INSERT that makes the event (`createEventFor`, given `madeFor`
  in its seed): an event made for an enquiry, alone or with its new deal, records the
  enquiry; a deal's own event records the deal, whose id the route chooses before
  the event and inserts the deal with; a proposal's own event records the proposal; an
  event the bind makes for a booking of an enquiry records the enquiry, whether or not
  the enquiry takes it. An event made for a booking of no enquiry, an event staff
  make and the join's record nothing there.
- **One definition** reads both records: `eventsMadeFor` (`services/events-made-for.ts`)
  answers "the events made for these records": the event's own record, or an
  in-force made row of `event_link_joins`, of the venue it is given. The venue is a
  required argument and is tested inside, on the event and on the join's row, so an
  id that names another venue's record never selects an event. Erasure's finder
  (`linkedEvents`), the pass's readings (`lapsedPeople`, and `loneEnquiryDue` for an
  enquiry with no person), the pass's rename
  (`unnameLeftEvents`), an edit's carry (`followEnquiryName`, and
  `followRecordsEnquiry` when a record changes enquiry) and a proposal's edit asking
  whether its event is its alone (`isItsAlone`) all read through it, and it tells each which source made an event (`made_by`: the writer or the
  join). Nothing else in the API's TypeScript names either record:
  `events-made-for-guard.test.ts` reads that code (every `.ts` file of
  `packages/api/src` outside the tests) and fails when anything else names the two
  columns or `event_link_joins`, or when one of these stops calling it. Outside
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
  the deal, the event. It is the order in which the writers this piece adds, and the
  locks it adds to writers that were already there, take these rows, and it is the
  rule for later stages; it does not describe the whole API. Older writers elsewhere
  in the API were not all written to it: a search of the tree by reading found some
  that take two of these rows the other way round. PostgreSQL ends such a meeting by
  rolling one side back whole, so nothing is written wrongly; they are with their
  owners. A decision (`decideDecision`, `services/decisions.ts`) is
  taken `FOR UPDATE`, then the options and the live holds of the rooms its booking
  leaves and joins ([the Diary](diary.md)), then that booking `FOR UPDATE`, then
  `updateBookingCore` takes that booking again and reaches its event. A decision
  moves only a booking's times, never its event, so its path never reaches an
  enquiry, a deal or a proposal.
- An address's own lock (`lockAuthEmail`: a sign-in, a team invitation, letting
  somebody in to an event) comes before all of these
  ([client event access](event-client-access.md)).
- An enquiry row is locked `FOR NO KEY UPDATE`, never `FOR UPDATE`, before any row
  that references it is inserted in the same transaction.
- New code takes an event only `FOR NO KEY UPDATE` (every row written onto an event
  holds `FOR KEY SHARE` on it, which `FOR UPDATE` would wait for). The one exception
  is the undo (`spine_undo_joins()`): it takes an event it removes, and that event's
  phases, `FOR UPDATE SKIP LOCKED`, so it never waits; an event it cannot have at
  once is left to its next run.
- No table locks in product code. The spine's migration takes its tables first, in
  two statements right after its 5 s lock limit, before any of its other steps. What
  follows is promised for a release in which its file is the first pending migration
  (migrations are released one at a time, each live before the next merges): run in
  one transaction behind another pending file, which has taken its own tables first,
  the order of its locks is no longer the writers' order. The four points (section 0
  of the file; its comment says the same in the same words, and leaves to this note
  how to tell that a stopped release changed nothing):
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
    and nothing changes. The order does not rule out a deadlock. The statement takes
    the five one after another, and waits at each for every request that holds or is
    reading a row of it; a request already part-way through these tables in another
    order when the release begins (a hold bound through its enquiry goes enquiries,
    events, opportunities, proposals) can hold one the statement waits for and then
    ask for one it has taken. PostgreSQL ends that by stopping one of the two. If it
    stops the request, that request fails once. If it stops the release, its
    transaction has changed nothing, as when the lock limit stops it: run the release
    again. How to tell that it changed nothing, either way: the pre-deploy command
    prints `{"status":"failed","reason":"Migration before deployment failed"}` (it
    prints no database error's text, so a deadlock and the lock limit read alike
    there), with no `spine_join_old_records` notice line and no line of
    `"status":"migrated"`, and Railway keeps the previous release serving; and,
    the migrator running every pending migration in one transaction, the
    migrations ledger holds no row for this migration (the operator's read-only
    command, under "Where it runs", still lists it in `migrations.pending`) and
    nothing the file adds is there (`enquiries` has no `event_id` column). One more
    reason to release in a quiet hour.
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

The join and the undo are functions in the database, and the nightly run keeps calling
the join. The undo is as the spine's migration wrote it. The join is that text with one
change, made by the `*_phone_enquiries` migration: a caller who gave no name is listed
under their number, and in the three places where the join reads an enquiry's name, for
an event's name or its client, a name that is only that number is read as none
(`enquiry_named_by_its_number`). That migration changes the function's stored text in
place, and stops if it does not find exactly those three. Read the join from the
database (`pg_get_functiondef`), not from the spine's file. A later migration must keep
these five points, or replace the function in the same file:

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
- **A replacement of the join written out in full** starts from the text in the
  database, so that a caller's number never becomes an event's name again.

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

- **An event still named after a person erased, or renamed, during the switch-over.**
  The migration's join has copied the name onto the event it made, and an instance
  still running the previous release follows none of the three links: it erases the
  person, or changes the enquiry's name, and leaves the event as it was. Nothing
  finds that copy afterwards. **So nobody is erased and no enquiry is renamed from
  the start of the migration until the new release alone is live.** Read afterwards
  (by id alone, never the name) the events the join made for an enquiry that has
  gone since:

  ```sql
  SELECT DISTINCT j.venue_id, j.event_id
  FROM event_link_joins j
  JOIN events e ON e.id = j.event_id AND e.venue_id = j.venue_id
  WHERE j.subject_kind = 'enquiry' AND j.event_made AND j.undone_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM enquiries q WHERE q.id = j.subject_id)
    AND (e.name <> 'Event' OR e.client_name IS NOT NULL);
  ```

  Read once right after the release, each row is such an erasure (later on, a name
  staff typed on an event still in use is listed too). A person renames the event
  `Event` and clears its client name. An enquiry renamed in those minutes is put
  right in the enquiry itself: its old name back, saved, then the new one, saved. The
  event holds the old name, and follows the second edit.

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
stay, nullable, holding only the links that writers other than the join wrote and
any join the undo left alone; the older writers
ignore them. (The backup branch remains the last resort.)

**Taking out the live writers alone** (the code that shipped with the
`*_event_made_for` migration) is a new commit too, which keeps that migration's file
and its journal entry. The host's own Redeploy or Rollback to an image from before the
migration is refused by the gate: the ledger then holds one row more than that image's
journal. The joins and their undo are not touched by it.

While that code is out, no person is erased and the 24-month pass stays off, until it
is back. The code before it follows the three links and the join's own record of what
it made (`event_link_joins`), but not `made_for_kind` and `made_for_id`, by which an
event a live writer made is found once its record's link has moved, and by which a
copied name of one word is taken off it. If an erasure cannot wait, the person's
events are first looked up by those columns and their two names reworded by hand, on
the founder's word:

```sql
SELECT id, name, client_name FROM events
WHERE venue_id = :venue_id AND made_for_id = ANY (:record_ids);
```

`:record_ids` are the ids of the person's enquiries, deals and proposals, read before
the erasure, which deletes the enquiries.

**Taking out the join as well** is the order below. Since other migrations have been
applied on top of the spine's, only steps 1 and 2 are open: step 3 would take a row
out of the middle of the ledger, so the gate would refuse every release after it, and
the way back is the new commit described above. Steps 3 to 6 are kept for a database
on which the spine's is the newest migration.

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
   DROP FUNCTION IF EXISTS spine_join_old_records(integer);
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
   COMMIT;
   ```

   The statements undo the migration's steps in reverse, object by object: the undo
   and the join functions (the join by its signature, `(integer)`: a drop that names no
   argument finds no such function and skips; a suite runs this block as written), the
   two tables, the three triggers before their function,
   the indexes before the keys and the keys before the columns, then the
   single-column client-account key back in place before the venue-pinned one goes.
   The deal's `(id, venue_id)` key stays: a call or a note kept on a deal is held to
   the deal's venue by it (`*_activity_notes_anywhere`), and the spine's migration
   makes it only where it is missing. A deposit request's `event_id` belongs to the deposits migration and stays; the
   undo has already emptied what the join wrote there. A later release may then
   apply the migration afresh.
6. The last resort, as for every migration, is the backup branch taken before the
   release.

## Checks

- `packages/types/src/__tests__/event-spine.test.ts`: the definition, rule by rule.
- `packages/api/src/__tests__/event-spine-links-schema-postgres.test.ts`: the
  venue-pinned keys, a link moved never emptied, one open deal per event.
- `packages/api/src/__tests__/event-spine-links-migration-postgres.test.ts`, in the
  platform database gate again since the `*_phone_enquiries` migration changed the join
  (`POSTGRES_TEST_FILES_RUN_BY_HAND` holds the suites no gate runs; its guard fails while
  one of them tests a function that a later migration has changed): the
  migration run by the real migrator over rows written before it, the join's paths
  and kinds of doubt, a replay that changes nothing, and the undo; rings of enquiries
  that wait on each other's deals, in the orders of age that Order and age names, and
  in two parts; four more shapes (an enquiry that waits on one a last round lists,
  alone and beside another venue's records; a closed enquiry's two open deals; the
  occasion of a made event; an enquiry that waits on a closed enquiry's deal); that no
  run leaves a proposal and its deal on two events, or a record owed an event
  unaccounted for, on the rows of the cases that Nothing is left silently names and on
  a seeded sample of shapes; and the keys that keep a link while a join of it stands.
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
  writers' events (made by the real writers for an enquiry, a deal and a proposal):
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
- `packages/api/src/__tests__/people-erasure-given-on-postgres.test.ts`: the same for
  what was a person's once, by the routes staff use: a deal, a proposal and a date's
  event given on lose the name and stay the other client's; they neither keep the
  person nor count as contact; only ids are kept of whose they were; a merge undone
  since and a second giving on change nothing of it; and an edit of an
  enquiry's name reaches the event its first hold was given.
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
  other cases): each live writer records what it made the event for, the bind for a
  hold from an enquiry among them, and an event the bind makes for a hold of no
  enquiry, staff or the join make records nothing; an older deal whose own question was resolved waits for the event again,
  and of two older deals waiting the oldest is named.

- `packages/api/src/__tests__/event-spine-reach-parity-postgres.test.ts`: an enquiry's
  and a deal's writers beside the join, on what an enquiry reaches: never a step the
  join would not take. The gate runs a selection of 462 cases; `SPINE_PARITY=full`
  runs all 2,793 combinations, which a change to the rule asks for.
- `packages/api/src/__tests__/event-spine-proposal-parity-postgres.test.ts`: a
  proposal's writer beside the join in the same way, over its status, enquiry, deal,
  deposit request, plan and what else of the enquiry's reaches. The gate runs a
  selection of 462 cases; `SPINE_PARITY=full` runs all 34,080 combinations (about
  fifteen minutes), which a change to the rule asks for. The writer leaves a proposal
  to the join in two named kinds of case only.
- `packages/api/src/__tests__/event-spine-proposal-writers-postgres.test.ts`: a
  proposal through its routes (made, sent, edited, refused, announced), the order
  its locks are taken in, and acts at the same moment on one enquiry, ten times
  each: replies, a hold, deals, proposals made, sent and edited, and the join
  beside them. No request may answer a 500. A deposit asked for as its proposal is
  moved is in `deposits-postgres.test.ts`.

Each spine suite makes and drops a database of its own on the platform test
cluster; the platform gate (`test:platform-db`) names them all but the one run by hand.

## Not in this slice

The screen for the list of joins to check; merge and split; who may see an event; and the second
migration, which refuses to run unless the count reads zero, then adds the checks
and the unique rules and retires `events.opportunity_id` (stage 6).

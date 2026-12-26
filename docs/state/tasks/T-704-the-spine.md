# T-704: the spine: proposals, deals and enquiries point at their event

- Status: in progress. Stage 1 is live: part one is
  [#436](https://github.com/codemaker66/omnitwin/pull/436), with its design and plan notes (once
  [#465](https://github.com/codemaker66/omnitwin/pull/465)) folded in, and part two is
  [#468](https://github.com/codemaker66/omnitwin/pull/468), live since 23 December 2026. The change after them (below) is
  built and in review.
- Dependencies: T-665.
- [The design](../../superpowers/specs/2026-11-13-the-spine-design.md), approved on 13 November 2026, and
  [the plan of stage 1](../../superpowers/plans/2026-11-14-the-spine-links.md), each with dated amendments that say
  where the build differs. How it works is [an engineering note](../../engineering/the-spine.md). Its row in
  [the older task list](../tasks.md) holds the earlier plan.

## Part one

- A proposal, a deal and an enquiry each hold a link to their event. A link can be moved and never emptied, and an
  event has at most one open deal.
- Old records are joined to their event where their own links lead to exactly one, or to none. A doubtful one goes on
  a list for a person and is left alone. The join runs once with the release when there is little to join, and every
  night in the Event rules workflow.
- Erasing a person, and the 24-month pass, follow the three links.
- What a person sees: an event the join named from an enquiry follows the enquiry's name until staff rename the event.

## Part two

- Each record gets its event as it is made, not the night after: an enquiry when someone first works it, a deal and a
  proposal as they are made, a proposal made from a plan alone as it is sent. The nightly join stays for what a writer
  leaves to it: it never chooses among several events, so a person does.
- An event keeps a record of what a live writer made it for, so an erasure and the 24-month pass find it. That is the
  `*_event_made_for` migration: two nullable columns, and an index on quotes. It rewrites no row.
- What staff will notice: a second open deal for the same event is refused, and the Enquiries desk says to close the
  open one first; and a change to a proposal with no plan is now announced on its event. An enquiry can also be opened
  as an event on purpose through the API (`POST /enquiries/:id/event`); no screen has a button for it yet.

## 22 December 2026

- The release review of 9 December asked for five things. They are in: a booking that moves to another event takes its
  enquiry before either event; all 24 orders of age of two rings are pinned; the note says that the 24-month pass's
  reading and its step can still disagree, both ways; the record names what the last merge brought; and the database
  gate's comment gives the measured time.
- The newest default branch is merged in. The migration takes number 0117, after the two that go before it. Its time
  in the journal must be later than theirs, or production would pass over it.

- A reader who had not worked on this read the default branch's new server code against the spine's rules: none is
  broken. It found that the merged API did not compile (the default branch had added a required member to
  `DatabaseConnection`), that an edit of an enquiry's name could deadlock with a booking moved between two of its events,
  and that the note did not say what an erasure or a rename by the old release leaves behind during the switch-over. All
  three are put right.

## 23 December 2026

- 0115 and 0116 are live, so 0117 is the next migration, and the newest default branch is merged in again. Two files
  met: the list of migrations, and one group of imports in `routes/enquiries.ts`. A reader who had not worked on this
  read the joined server code: no writer the default branch brought crosses the spine's lock order, and nobody but the
  venue is told an enquiry's event. The one gap it found is the first follow-up below.
- The owner's read-only count of what the join would touch in production was taken on 22 December. Nothing in it
  stands in the way, and T-808 need not go first.

- Part one went live in the early hours, and its join ran with the release. Part two is joined with it. The proposal's
  writer, the last of the three, is built, and was compared with the join on all 34,080 combinations of a proposal's
  records: none differs. Acts at the same moment on one enquiry were run ten times each: one event every time, and no
  error.
- Two readers who had not worked on part two read it whole. Their points are in, each with a test that failed first: the
  client name on an event made for a deal or a proposal follows that record's own enquiry; an erasure answers RETRY when
  a deal or a proposal is made for the person, or given to someone else, while it waits; a client's acceptance is marked
  as needing attention with an event or without one; an enquiry that reaches nothing, named on a proposal, gets an event
  of its own when the proposal's holds a booking or a client that names no enquiry, unless it was made for that proposal;
  and a proposal being made or edited that meets a lock conflict answers RETRY.

## The change after part two

- The bell tells the team about a proposal when a client acts: they accept, ask for changes or write a comment. The
  team's own saves ring nobody. Blake chose this on 23 December 2026. The event's change list keeps every entry, and the
  hallkeeper of a plan already handed over is still told of a change to it, and still acknowledges it.
- An event made for a hold from an enquiry records the enquiry it was made for, as the other writers' events do. When a
  deal or a proposal is given to another client, or a date is moved to another event, whose it was is kept, as ids only.
  An erasure and an edit of an enquiry's name read the first; an erasure reads the second. No migration.
- The migration suite is off the database gate's list and is run by hand; the list's guard names it, and fails once a
  later migration redefines the join. The two suites that compare the writers with the join run 462 cases each in the
  gate, where they ran 2,793 and 904; `SPINE_PARITY=full` runs every combination of both.

## Before part two merged

- It has a migration, 0118, straight after 0117, so it lands by hand, with nothing else merging until its release is
  live and read.
- The database gate's halves: this change's five new files would have put too much in the first, so the slowest file and
  the matrix of what an enquiry reaches each sit one place further on. Both halves then come to about 316 s by the
  hosted times of 23 December, the new files' estimated from local runs.
- A database slot with no nightly run queued or under way, because those use the repository's own checkout. They are
  scheduled for 01:23 and 02:00 UTC, but GitHub often starts them hours later: read the list of runs, not the clock.

## Before part one merged

- The database gate's two halves (T-807) hold this change's six files: 288 s and 131 s on GitHub on 22 December, with
  no test skipped and before the suites that landed on the 23rd. The script stops a half at 480 s. The migration suite
  alone takes 113 s; if a half passes 360 s, its line moves by one in the list, which puts it in the other half.
- A database slot of its own, with nothing else merging until its release is live and read, and no nightly Event rules or
  clean-up run queued or under way: those use the repository's own checkout, not the deployed release, so between
  the merge and the migration they would ask for what is not there yet, fail, and wait a night.

## Follow-ups

- A client's whole history (`services/client-file.ts`) finds events through deals, bookings and layouts, not yet through
  the three links, so an event the join made for an enquiry with none of those is missing from that page. Whose event it
  is, when another person's deal points at it, is settled in the same change. T-1023 takes this one.
- T-763: the 24-month pass's reading and its step agree in every case.
- An event a proposal leaves when its deal or enquiry is changed is kept, with nothing pointing at it. The later stage
  that merges and splits events should offer to tidy it away.
- Who sees a proposal's changes on its event: they are in the event's change list for whoever reads the event, the
  hallkeepers among them. The bell half is settled (above); who reads the list is not yet.
- Client links made one after another from a plan with no event: each is a sent proposal of its own, and each gets an
  event of its own, from the join as from the writer. Linking the plan to the event its first link makes would let the
  later ones follow it; the join and the writer change together.
- Changes a client asks for through their page are announced as information, where an acceptance is marked as needing
  attention. Whether the first should be marked too is a question for the proposal desk, with an event or without one.
- `EnquirySchema`, `ProposalSchema` and `OpportunitySchema` in the shared types do not name `eventId`, which the routes
  already answer with.
- T-808: the join settles each venue in rounds of its own, before a second venue's old records are brought in. A marked
  test venue (T-997) counts as a second venue here: what a writer leaves of its records is joined by the nightly run,
  beside the real venue's.

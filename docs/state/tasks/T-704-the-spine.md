# T-704: the spine: proposals, deals and enquiries point at their event

- Status: in progress. Stage 1, part one is
  [#436](https://github.com/codemaker66/omnitwin/pull/436), with its design and plan notes (once
  [#465](https://github.com/codemaker66/omnitwin/pull/465)) folded in. Part two is
  [#468](https://github.com/codemaker66/omnitwin/pull/468), a draft that waits for part one.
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

## Before it merges

- The database gate's two halves (T-807) hold this change's six files: 288 s and 131 s on GitHub on 22 December, with
  no test skipped and before the suites that landed on the 23rd. The script stops a half at 480 s. The migration suite
  alone takes 113 s; if a half passes 360 s, its line moves by one in the list, which puts it in the other half.
- A database slot of its own, with nothing else merging until its release is live and read, and not near 01:23 or 02:00
  UTC: the nightly Event rules and clean-up runs use the repository's own checkout, not the deployed release, so between
  the merge and the migration they would ask for what is not there yet, fail, and wait a night.

## Follow-ups

- A client's whole history (`services/client-file.ts`) finds events through deals, bookings and layouts, not yet through
  the three links, so an event the join made for an enquiry with none of those is missing from that page. Whose event it
  is, when another person's deal points at it, is settled in the same change.
- T-763: the 24-month pass's reading and its step agree in every case.
- The migration suite leaves the gate's list once the join has run live, and stays to be run by hand.
- T-808: the join settles each venue in rounds of its own, before a second venue's old records are brought in. A marked
  test venue (T-997) counts as a second venue here: until part two is live, an enquiry sent to it is joined by the
  nightly run, beside the real venue's.

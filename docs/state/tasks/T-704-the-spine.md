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

## Before it merges

- The database gate's two halves (T-807) hold this change's six files: 288 s and 131 s on GitHub on 22 December, of the
  360 s each may take, with no test skipped. The migration suite alone takes 113 s.
- The owner's read-only count of what the join would touch in production. If two venues or more have such records, the
  join must settle each venue in rounds of its own first (T-808).
- A database slot of its own, with nothing else merging until its release is live and read.

## Follow-ups

- T-763: the 24-month pass's reading and its step agree in every case.
- The migration suite leaves the gate's list once the join has run live, and stays to be run by hand.
- T-808: the join settles each venue in rounds of its own, before a second venue's old records are brought in.

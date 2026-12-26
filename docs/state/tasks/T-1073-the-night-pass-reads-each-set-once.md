# T-1073: the 24-month pass reads each set of somebody's records once

- Status: built on its branch, which stands on T-1068 (#820). API only: one statement of one service file, two notes in it and one
  case. No migration. Nothing merged.
- Impact: 2. Effort: half a day. Dependencies: none. T-943 opens the same two files and lands after this.
- Source: a measuring, on 24 December 2026, of the jobs that nobody sees.

## What was slow

Each night a pass erases the people a venue has not been in touch with for 24 months. It finds them with one search
(`lapsedPeople` in `services/people-retention.ts`), which gathers a person's enquiries, accounts, layouts and events in side
queries and then asks those. PostgreSQL may put a side query in place of every mention of it, and these mention each other: the
search names 103 tables and read them at 1,115 places.

The search has to end well inside the 150 seconds a night has. At a made-up venue of 4,802 people, 2,972 of them past their 24
months, it read 1,546 million rows in 166 seconds.

## What changed

- Nine of the search's side queries end in `offset 0`. It skips no row, and PostgreSQL keeps such a side query whole: read once a
  person (two of them once for each of a person's enquiries), and then used. The search reads its tables at 104 places: at the same
  venue 95 million rows in 10 seconds. No other word of it changed.
- The note above `uncompiled()` no longer gives the figures of T-999, which were the old search's. The compiler stays off: with
  6,002 enquiries and sixteen people found, the estimate falls from 367 to 81 million, and the mark is 500,000.

## How it grows

The rows it reads follow the people past their 24 months times all the people, and the time grows with them, at the larger sizes
somewhat faster: from 4,802 to 9,602 people 3.9 times the rows and 6.1 times the time. In the made-up venues some 62 in 100 are past
their 24 months: there the search reaches 150 seconds at a venue of some 4,500 people, 2,800 of them past, before this change, and at
one of some 15,000, 9,200 of them past, after it.

A night's own pace is another matter, and the same as before: at most some 20 to 25 people a night from GitHub's machines, however
fast the search is (about 6 seconds an erasure, by the note above `PEOPLE_PASS_BUDGET_MS`).

## To know before the search is changed again

A condition that picks people by joining another table (`c."id" in (select ...)`) may be worked out only after these sets have been
read for everybody past the cutoff. Pick people by a plain condition on `contacts`. The note above the search says so too.

## Held by

- `packages/api/src/__tests__/people-erasure-postgres.test.ts`, "reads each table at no more places than the 24-month pass's search
  of people names it". It counts places in PostgreSQL's plan, not time: what a venue holds and which indexes there are change how a
  place is read, never how many there are. It is red on the search as it was and without any one of the nine (2 to 30 names read too
  often), on PostgreSQL 16. An earlier run of the same day, before T-1068 landed: on PostgreSQL 17 too it is red on the search as it
  was and green on this one, and six more indexes, tried on 16, change neither.

## Checked

- 25 December, on GitHub's machines, one run, green as a whole (51816888967): `scripts/check.sh`; 204 cases in seven suites that touch
  the pass, both suites of the erasure among them, on PostgreSQL 16; the case above against its planted faults; and both suites of the
  erasure again with T-943 (c0e7573404c) laid under this change, 162 cases. T-943 meets T-1068 in two files: that was settled by
  hand for the trial only.
- In the same run the old search and the new one were asked about the same people: 1,819 at a busy venue (half of it, which is what
  the old search got through in the time it was given) and 10,738 in 26 fillings made by chance. They gave the same answer for every
  one of them, with the same lists behind it.
- The same day, before T-1068 landed: the search as it is sent, timed at eight sizes; and the pass itself, before and after, each on its
  own copy of one database: ten nights and rehearsals, every row of all 245 tables compared, 0 differ. Once more with T-1068 and T-943
  in the code, one night: 139 people and 175 enquiries erased by both, 0 rows differ.
- A second reader's own trials: 3,860 made-up people of odd kinds, compared in order with every side set, 0 differ; 123 planted
  mistakes, of which 120 are seen and three can decide nothing with rows the tables accept.
- Four people built on purpose, for conditions that chance hardly ever reaches: the same answers, in the same order.
- In bad conditions, on throwaway copies, before and after alike: the connection cut in the middle of the search (nobody erased, the
  next night as if nothing had happened), two passes at once (nobody erased whom undisturbed nights keep), and 113 people written to
  between the search and the erasing (none of them erased).

## Open

- Everybody kept for a booking stays in the search every night. Two cures for its growth: indexes for the four reads that go through a
  whole table, or a search that takes the oldest first and stops at the night's limit.
- One corner is slower: on a database with no statistics at all, one person with several hundred enquiries, each with its own booked
  event (400: from about 2 to about 4 seconds). With statistics it is three times faster on a first run.
- Not measured: the production database's own speed, and a database that has just woken and has nothing in memory.

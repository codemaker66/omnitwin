# T-1071: finding a client stays quick as the records grow

- Status: built on its branch. API only. One migration (`0123_client_search_indexes`, four indexes). Nothing merged.
- Impact: 2. Effort: two days. Dependencies: none.
- Source: a measuring pass over every page's requests, 24 December, on made-up venues of three sizes.

## What was slow

The client search (`/clients/search`) is made while the client is on the phone. It asked the database one question
after another, on the one connection its snapshot stands on: seven for the lists, the rest to make one person of the records
that are one. Over 255 searches by five kinds of reader that was 5 to 64 questions, 20 in the middle, and about fifty for a
name that many people share. Now it is 3 to 11, 5 in the middle (the opening and the closing of the transaction counted).
Each question waits for the journey to the database and back. And some of them read a whole table to find what belongs to one
person.

## What changed

- `services/client-search.ts`: the seven lists are one statement. What each list asks is word for word what it asked before.
- `services/client-file.ts`: each step along the links that make one person is one statement, where it was up to five, and
  the walk ends when a step finds nobody new.
- Migration `0123_client_search_indexes`: four plain indexes for look-ups that read a whole table (whose address an enquiry came
  from, whose layouts, whose deals, which account a lead became).
- `utils/lists-together.ts`: several lists in one statement, as JSON, each row checked against its schema. A row that is not
  what its schema says is the server's fault: 500, logged and reported.
- Two records that match equally well and share a name came back in no fixed order. Their id settles it now.

## What must hold

- Whose an address is, the database now asks in the same statement that finds it. It has to write the address the way the
  People Book does (`normaliseEmail`), so it hands back what it looked up; where the two differ the address counts as shared,
  and nobody is joined by it.
- In the walk along the links, each lead is asked on its own whose it is, `(SELECT ...)` around `leadGivenToVenue`. The
  database cannot tell how few leads an address in the same statement will find; asked of all of them at once it read every
  enquiry twice a step, on tables of a few thousand rows.

## Held by

- `client-search-postgres.test.ts`: how many questions a search asks, for nobody, one person and twelve, and for each step
  further along the links; that equals keep one order.
- `client-search-indexes-postgres.test.ts`: the migration, its locks, and that no page about a person reads a table whole
  for these four look-ups.
- `client-file-postgres.test.ts`: nothing past the thousandth enquiry is followed, on the page and in the walk itself; two
  people who share an inbox stay two, however its address was written.
- `lists-together.test.ts`: a row that is not what its list says fails, and never as the reader's mistake.

## Measured

Hosted, on made-up venues, the code before this change and this one in turns on one machine, each question to the database
11 ms away (runs 51850479091 and 51852165615). The middle of 8 to 20 goes, in milliseconds.

| the venue | "Smith" | a phone number | a name nobody has |
| --- | --- | --- | --- |
| busy, 5,000 enquiries | 679, now 227 | 419, now 199 | 179, now 115 |
| very large, 50,000 | 2,072, now 774 | 1,078, now 715 | 465, now 401 |

At a small venue (500) "Smith" took 228 and takes 81. No word is slower beyond the spread at any size. One is with
PostgreSQL's own compiler of dear statements switched on: a word nobody has, at the very large venue, 725 and now 1,023. The
answers are the same: 4,580 searches, 510 of the People Book, 586 files and 9,624 walks along the links (run 51848186410).

The migration held its locks for 10 ms at the busy venue and 68 ms at the very large one. Killed half-way it leaves nothing.

## Tried and left out

Eight word indexes (pg_trgm) on names, addresses, titles and numbers. At a very large venue, at the live distance, they
made a search two to five times quicker again: "Smith" 963 to 470 ms, "Fiona MacDonald" 1,231 to 484, a phone number 726 to
147 (one hosted run, on that day's code). They are not worth it yet, and they are not free: such an index keeps the
three-letter pieces of an erased person's name until it is rebuilt, and that would widen what is kept about people. Two
things to know if they come back:

- An erasure has to rebuild them, or the promise made to the person is not kept.
- A list of ids made in the statement, `= ANY(ARRAY(SELECT ...))`, is walked from end to end for every row. With it, two
  letters that a fifth of all names contain took seconds. Each way of finding a row has to hand on its rows instead.

## Left for later

- Every name is still compared with what was typed, so a search still grows with the records.
- Opening one person's file asks 7 to 39 questions, 31 in the middle of 266 files; before this 9 to 63, and 38. It
  needs about 15: a change of its own, for it also rewrites a read that the erasure of a person shares. The largest read left
  in it counts the venue's other enquiries under the same address (`countEnquiriesElsewhere`), which reads every enquiry of
  the venue, as before.

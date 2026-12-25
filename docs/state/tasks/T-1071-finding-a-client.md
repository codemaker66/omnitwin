# T-1071: finding a client stays quick as the records grow

- Status: built on its branch. API only. One migration (`client_search_indexes`, four indexes). Nothing merged.
- Impact: 2. Effort: two days. Dependencies: none.
- Source: a measuring pass over every page's requests, 24 December, on made-up venues of three sizes.

## What was slow

The client search (`/clients/search`) is made while the client is on the phone. It asked the database about fifty questions
one after another, on the one connection its snapshot stands on: seven for the lists, the rest to make one person of the
records that are one. Each question waits for the journey to the database and back. And some of them read a whole table to
find what belongs to one person.

## What changed

- `services/client-search.ts`: the seven lists are one statement. What each list asks is word for word what it asked before.
- `services/client-file.ts`: each step along the links that make one person is one statement, where it was up to five, and
  the walk ends when a step finds nobody new.
- Migration `client_search_indexes`: four plain indexes for look-ups that read a whole table (whose address an enquiry came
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
- `client-search-indexes-postgres.test.ts`: the migration, its locks, and that no page about a person reads a table whole.
- `client-file-postgres.test.ts`: nothing past the thousandth enquiry is followed, on the page and in the walk itself; two
  people who share an inbox stay two, however its address was written.
- `lists-together.test.ts`: a row that is not what its list says fails, and never as the reader's mistake.

## Tried and left out

Eight word indexes (pg_trgm) on names, addresses, titles and numbers. They made a name three to six times quicker again at a
very large venue. They are not worth it yet, and they are not free: such an index keeps the three-letter pieces of an erased
person's name until it is rebuilt, and that would widen what is kept about people. Two things to know if they come back:

- An erasure has to rebuild them, or the promise made to the person is not kept.
- A list of ids made in the statement, `= ANY(ARRAY(SELECT ...))`, is walked from end to end for every row. With it, two
  letters that a fifth of all names contain took seconds. Each way of finding a row has to hand on its rows instead.

## Left for later

- Every name is still compared with what was typed, so the search still grows with the records, only from half the time.
- Opening one person's file asks 23 to 39 questions, 38 to 58 before this. It needs about 15: a change of its own, for it
  also rewrites a read that the erasure of a person shares. The largest read left in it counts the venue's other enquiries
  under the same address (`countEnquiriesElsewhere`), which reads every enquiry of the venue, as before.

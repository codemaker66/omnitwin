# T-1071: finding a client stays quick as the records grow

- Status: built on its branch. API only. One migration (`client_search_indexes`, twelve indexes). Nothing merged.
- Impact: 3. Effort: two days. Dependencies: none.
- Source: a measuring pass over every page's requests, 24 December, on made-up venues of three sizes.

## What was slow

The client search (`/clients/search`) is made while the client is on the phone. It read whole tables from end to end,
comparing every name, address and number, and then asked the database about fifty questions one after another, on the one
connection its snapshot stands on: seven for the lists, the rest to make one person of the records that are one. Each
question waits for the journey to the database, so a search was slow twice over: a little at any size, and more with every
enquiry the venue ever had.

## What changed

- Migration `client_search_indexes`: four plain indexes for look-ups that read a whole table (whose address an enquiry came
  from, whose layouts, whose deals, which account a lead became) and eight trigram indexes for the words and numbers that
  are searched.
- `services/client-search.ts`: the seven lists are one statement. Each list is narrowed by its index and then put to the same
  exact test as before.
- `services/client-file.ts`: each step along the links that make one person is one statement, where it was up to five.
- `utils/lists-together.ts`: several lists in one statement, as JSON, each row checked against its schema.
- Two records that match equally well and share a name came back in no fixed order. Their id settles it now.

## What must hold

- The phone digits of `users` and `guest_leads` are searched with `regexp_replace(phone, '[^0-9]', '', 'g')`, written the same
  way in the question and in the index. Written another way the answer is still right and the whole table is read again.
- An index only narrows. The exact test stands beside it.
- Whose an address is, the database now asks in the same statement that finds it. It has to write the address the way the
  People Book does (`normaliseEmail`), so it hands back what it looked up; where the two differ the address counts as shared,
  and nobody is joined by it.
- In the walk along the links, each lead is asked on its own whose it is, `(SELECT ...)` around `leadGivenToVenue`. The
  database cannot tell how few leads an address in the same statement will find; asked of all of them at once it read every
  enquiry twice a step, on tables of a few thousand rows.
- The search sets three things for its own transaction: the limit of `<%`, the price of a page read out of order, and the
  just-in-time compiler off. Outside a transaction they would do nothing, so `Matcher.found` is for this search only;
  `/people/search`, which no page calls, keeps `Matcher.where`.

## Held by

- `client-search-statements-postgres.test.ts`: how many questions a search asks, for nobody, one person and twelve; that its
  settings stay its own; that every list is found through its index, by the statement the search really sends; that a phone
  is found however it was typed; that equals keep one order.
- `client-search-indexes-postgres.test.ts`: the migration, its locks, and that no page about a person reads a table whole.
- `client-file-postgres.test.ts`: nothing past the thousandth enquiry is followed, on the page and in the walk itself; two
  people who share an inbox stay two, however its address was written.
- `lists-together.test.ts`: a row that is not what its list says is refused.

## Left for later

- Opening one person's file asks 23 to 39 questions, 38 to 58 before this. It needs about 15: a change of its own, for it
  also rewrites a read that the erasure of a person shares.

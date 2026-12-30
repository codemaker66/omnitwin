# T-NNN: whom an accepted proposal's invoices are made out to

- Status: In progress
- One table, migration 0139, which writes no row. No setting to change.
- Impact: 4. Effort: a day. Dependencies: none that are not live.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices. Before one can
  be written, somebody has to say whose name and address go on it.

## In two changes

1. **"An accepted proposal can keep whom its invoices are made out to"**: the table, the API for both sides and what an erasure does with
   it. Nothing of it shows on a page until the second is in, and a page from before it is unharmed.
2. **"The client and the office can say whom to invoice"**: the client's page and the desk, with the one form behind both. Beside an API
   from before the first, both leave the section out.

## What changes

A venue learns whom to invoice by email or on the phone, once for each booking, and keeps it wherever the colleague keeps such things.
Once both changes are in:

- **The client's page asks, once the proposal is accepted**: "Whom should they be made out to?" with a name, an address and a reference of
  their own. The name starts with the one given with the yes. After a save the page shows it as the venue has it, line under line, with a way
  to change it.
- **The desk shows the same under the money**: whom, the address, and whether the client gave it or which colleague wrote it down, and when.
  The office can write it down or change it for a client who said it some other way, and can fill in the address that the People Book has.
- **Where both write at once**, the first save stands. The other is told who changed it and when. What they typed is still in the form, and a
  box they left alone shows the newer words.
  A save whose answer never came is looked for before anything is said of it, and words that could not be read again say so.

## What stays as it is

- No invoice is made, issued or sent by this. Nothing waits for these words: no agreement, payment or confirmation reads them, and no page
  calls them missing.
- The People Book is read, and never written, from here.
- A proposal that nobody has accepted shows nothing new to anybody.

## What is kept about people

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `proposal_bill_to.name` | whoever the invoices are made out to | the row is deleted: on their own proposal always, on somebody else's where the name names them, however it is written and whoever stands beside them |
| `proposal_bill_to.address` | the same person, by a postal address | the row is deleted, on somebody else's proposal too where the address names them |
| `proposal_bill_to.reference` | nobody as a rule: an order number | goes with the row. Named here alone, on somebody else's proposal, their name leaves it and the rest stays |
| `proposal_bill_to.given_by` | nobody: the client, or the venue | goes with the row |
| `proposal_bill_to.updated_by` | the colleague who wrote it down, by the id of their account | goes with the row. The desk reads the name from the account, and says "a former colleague" where there is none; the client's page never has a name |

After 24 months it goes by itself. Where the proposal hangs on a client, an enquiry or a deal, it goes with them, as the rest of that
proposal does. Where it hangs on nobody, the nightly pass deletes the row 24 months after the last that happened on the proposal, unless it has
a live booking, a contract, a payment or a deposit; the proposal itself stays. A night takes at most 200 of them, oldest first, and counts them.

## Rules

- The commercial team of the venue reads and writes it. The client reads and writes their own, on a link that opens the proposal, thirty saves
  an hour at most. Nobody else is told of it.
- Name and address up to 200 and 500 characters, both needed; the reference up to 60, and only if there is one. No address is looked up or
  called right. A name in which nothing shows is no name, and what came along unseen from a paste is taken out.
- Where the event is off the pages no longer ask. What is on record can still be read and changed: a deposit that is kept is invoiced too.
- A proposal that is open again shows the client nothing of it. The desk goes on reading what is there.
- Once the venue has archived the proposal, the client's link still reads it and changes nothing: "The venue has closed this proposal. Ask them
  if something has to change." The office can still change it.
- How it works inside: [deposits and signatures](../../engineering/deposits-and-signatures.md).

## Going back

- From the second change, by taking it back: the two pages no longer ask or show it, and what was written stays.
- From the first, by a new change that keeps migration 0139 and its table, with what was written there, and after the second. An erasure
  made by that older version leaves the rows alone, so they are looked through by hand
  ([erasure requests](../../operations/erasure-requests.md)) or emptied before.

## Proof

- The first change. What may be kept: `bill-to.test.ts` in the shared types. The migration's own words:
  `proposal-bill-to-migration.test.ts`. On a real database: `bill-to-postgres.test.ts` (who may, another venue's people, a closed link, two
  sides at once, the same save again, an event that is off, a proposal open again or archived, and what the table refuses by itself) and
  `people-erasure-postgres.test.ts` (the client, somebody named in it in each way a name is written, and the 24 months, each of the
  things that keep a row among them). How a name is found by its words: `people-erasure-text.test.ts`.
- The second. On the pages: `bill-to-form.test.ts`, `ClientBillTo.test.tsx`, `BillTo.test.tsx`, `desk-words.test.ts`, and a case each in
  `ProposalPage.test.tsx` and `ProposalsDesk.deposits.test.tsx`.

## Open

- What the privacy page says of it is the founder's to word.
- An invoice that uses these words is a change of its own.

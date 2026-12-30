# T-NNN: what an invoice comes to, and the paper it is

- Status: In progress
- Shared types alone. No migration, no setting, no page, no route: nothing uses it yet, and nobody sees a change.
- Impact: 4. Effort: a day. Dependencies: [every page can read when a quote is to be paid](T-NNN-a-quote-can-say-when-it-is-paid.md) and
  [VAT on a quote](T-NNN-vat-on-a-quote.md), whose sums it stands on.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid. The sums come before the numbers and the pages, so that they can be read and tried by themselves.

## What changes

- **The next invoice of a booking is worked out by one function**, `nextInvoice` in `packages/types/src/invoice.ts`: from the accepted
  proposal and its payments, the invoices and credit notes before it, the money that has come, and the day. It answers with the whole
  paper but for its number and its day, or with the one reason why there is none.
- **An issued paper has one shape**, and is known by its hash. A stored one that is not what its hash was made of is not shown as an invoice.

## Rules

- Only what the client accepted is invoiced. The next invoice is for the first agreed payment that is not covered yet, and for each later
  one whose day has come. Without agreed payments it is for the whole, on a day that somebody types.
- An amount is divided over the VAT rates of what is still open, by weight, in whole pence. **The VAT of all invoices together is the VAT
  that was accepted, to the penny**: the last one takes what is left. (Where a newer version was accepted on the way, see question 3.)
- An invoice says which agreed payments it is for. One that is credited and made out again is for the same payment, with that payment's day
  and the money that came for it, also when a later payment has been invoiced since.
- The last invoice lists the booking and takes off the invoices before it, and what was taken off the booking; one before it says what it
  is a deposit or a part for.
- A credit note says why. What was wrong, belongs to an event that was off, or is more than a newer accepted version comes to can be
  invoiced again. Only money taken off the booking itself cannot, for as long as that version is the accepted one.
- Where the client is asked for more at a rate than the accepted version has, that is credited before anything new is invoiced. After it
  the booking goes on: the same credit is not asked for twice.
- An event that is off is invoiced for all the money that the venue holds and that no invoice stands for, and for nothing else.
- Nothing is guessed. A changed VAT rate, a venue that has registered or left since, a missing name or address, more invoiced than the
  accepted version comes to: each stops the invoice, and a sentence says which it is. Where a new version puts it right the sentence says
  so; for an event that is off, where nobody accepts one, it says how much is kept and that it goes into the venue's accounts.
- A changed VAT rate stops only what falls after the change: money that came before it, and an event that was over before it, keep their
  rate. A booking that is wholly invoiced is never told that its figures no longer hold.
- The paper has limits of its own, written out beside its shape, so that a later change to a page's limits leaves an issued paper readable.
- The same facts give the same paper, byte for byte. It reads no clock and no database.

## What is kept about people

Nothing yet: nothing is stored. The paper has the client's name and address and the title of the event. Whoever stores one says in that
change how long it is kept and what an erasure does.

## Going back

By a revert of this change alone, until something uses it.

## Proof

- `invoice.test.ts`: the bookings of the design worked through by hand, each rule, each refusal, the paper's shape, and 3,000 made-up
  bookings from the first invoice to the last.
- One written-out paper stands there with its two hashes, which were worked out without this code.
- 140 mistakes were put into the code by hand, one at a time, some that change a rule and some that leave a part of one out: each turns
  at least one of its 142 cases red.
- 140,000 made-up bookings were worked out a second time by another program, written from the rules above and not from this code, with credit
  notes for each reason, newer versions, events called off and on again, and invoices made out again: 448,303 papers, and no figure and no
  refusal different. In the 28,579 of them with one version and only wholly credited invoices, no pound stood on two papers.
- Lint and the package's types: nothing found. Nothing is run on a page or a database, because nothing uses it yet.

## Open, for an accountant before a real venue issues its first invoice

1. May the last invoice take the odd penny of VAT, so that all of them together have the VAT that was accepted?
2. A deposit for a booking with taxed and exempt lines: divided by weight, as here?
3. Where a newer accepted version comes to less at a rate than was invoiced there, no invoice is made until the difference is credited. Where
   it comes to the same money but, by the rounding of its lines, to some pence more or less VAT, nothing is credited and the pence stay as
   they are. Is that right for the pence?
4. The day of tax: the day the money came, for money that came before the invoice; the event's day, where the invoice is made more than
   fourteen days after it; else the day of the invoice. Is that right, and is it wanted on the paper? A paper made out again gives the money
   the same day once more: is it that day, or the day of the first paper?
5. After a change of rate: an event that was over before it keeps the old rate here, also within the fourteen days. Is that what is wanted?

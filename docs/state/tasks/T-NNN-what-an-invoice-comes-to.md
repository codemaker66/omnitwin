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
- The last invoice lists the booking and takes off the invoices before it; one before it says what it is a deposit or a part for.
- A credit note for a mistake opens its amount again; one that takes money off the booking does not.
- An event that is off is invoiced only for money that the venue holds and that no invoice stands for.
- Nothing is guessed. A changed VAT rate, a venue that has registered or left since, a missing name or address, more invoiced than the
  accepted version comes to: each stops the invoice and is said in a sentence that tells what to do.
- The same facts give the same paper, byte for byte. It reads no clock and no database.

## What is kept about people

Nothing yet: nothing is stored. The paper has the client's name and address and the title of the event. Whoever stores one says in that
change how long it is kept and what an erasure does.

## Going back

By a revert of this change alone, until something uses it.

## Proof

- `invoice.test.ts`: the bookings of the design worked through by hand, each rule, each refusal, the paper's shape, and 3,000 made-up
  bookings from the first invoice to the last.
- 74 mistakes were put into the code by hand, one at a time: each turns at least one of its 99 cases red.
- 30,000 made-up bookings were worked out a second time by another program, written from the rules above and not from this code: 80,543
  papers, and no figure on any of them different. 300,000 more had come out alike before the last lines were made simpler.
- Lint and the package's types: nothing found. Nothing is run on a page or a database, because nothing uses it yet.

## Open, for an accountant before a real venue issues its first invoice

1. May the last invoice take the odd penny of VAT, so that all of them together have the VAT that was accepted?
2. A deposit for a booking with taxed and exempt lines: divided by weight, as here?
3. Where a newer accepted version has less VAT than the invoices before it already took, the last invoice takes no VAT and says rate by
   rate what is left. Is a credit note for the difference wanted instead?
4. The day of tax: the day the money came, for money that came before the invoice; the event's day, where the invoice is made more than
   fourteen days after it; else the day of the invoice. Is that right, and is it wanted on the paper?

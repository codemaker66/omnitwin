# T-NNN: what an invoice comes to, and the paper it is

- Status: In progress
- Shared types alone. No migration, no setting, no page, no route: nothing uses it yet, and nobody sees a change.
- Impact: 4. Effort: a day. Dependencies: [every page can read when a quote is to be paid](T-NNN-a-quote-can-say-when-it-is-paid.md) and
  [VAT on a quote](T-NNN-vat-on-a-quote.md), whose sums it stands on.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid. The sums come before the numbers and the pages, so that they can be read and tried by themselves.

## What this does not do

It holds for one accepted version and one way of charging VAT. It makes no invoice, and says so in a sentence, where

- the client accepted a newer version after an invoice was issued;
- the venue registered for VAT or left, and money, an invoice or the event is from before that;
- a VAT rate changed, and money or an invoice is from before that while something is still to be invoiced after it, or the figures have
  another rate than the day of the event.

What is right there is for an accountant to say first (questions 3, 6 and 7 below), and for the slice that lets a client accept a newer
version. There are no numbers, nothing is stored or issued, and credit notes as papers, pages, letters and what is paid against an invoice
are not here either.

## What changes

- **The next invoice of a booking is worked out by one function**, `nextInvoice` in `packages/types/src/invoice.ts`: from the accepted
  proposal and its payments, the invoices and credit notes before it, the money that has come, and the day. It answers with the whole
  paper but for its number and its day, or with the one reason why there is none.
- **An issued paper has one shape**, and is known by its hash. A stored one that is not what its hash was made of is not shown as an invoice.

## Rules

- Only what the client accepted is invoiced. The next invoice is for the first agreed payment that is not covered yet, and for each later
  one whose day has come. Without agreed payments it is for the whole, on a day that somebody types.
- An amount is divided over the VAT rates of what is still open, by weight, in whole pence. **The VAT of all invoices together, with that of
  what was taken off the booking, is the VAT that was accepted, to the penny**: the last one takes what is left.
- An invoice says which agreed payments it is for. One that is credited and made out again is for the same payment, with that payment's day
  and the money that the wrong one named, also when a later payment has been invoiced since.
- **No pound stands on two papers.** Each keeps the money it named, as far as it still asks for it. Only money that is on none goes to the
  oldest payment. What was given back is taken from what is on none, then from the latest.
- The last invoice lists the booking and takes off the invoices before it, and what was taken off the booking; one before it says what it
  is a deposit or a part for.
- A credit note says why. What was wrong or belongs to an event that was off can be invoiced again. Money taken off the booking itself
  cannot, also when the rest of its invoice is found wrong afterwards.
- A newer version is invoiced like the first one while there is no invoice. Once there is one, credited or not, a newer version stops.
- An event that is off is invoiced for all the money that the venue holds and that no invoice stands for, and for nothing else.
- Nothing is guessed. A missing name or address, a changed rate, a venue that has registered or left since: each stops the invoice, and a
  sentence says which it is. A new version is asked for only where it would be right for every day of the booking; for an event that is off,
  where nobody accepts one, the sentence says how much is kept and that it goes into the venue's accounts. Nothing is credited because of tax.
- No sentence leads in a circle. A venue that has not said how it stands with VAT is asked for that before a client is asked for anything,
  and its first answer never stops a booking.
- A version without a word on VAT is invoiced, without VAT, at a venue that has none.
- An event that was over before a change of rate keeps its rate, whenever its last invoice is made. A booking that is wholly invoiced is
  never told that its figures no longer hold.
- Where all of a paper's money has come, it is due the day it is issued, and nobody is asked for a day.
- The paper has limits of its own, written out beside its shape, so that a later change to a page's limits leaves an issued paper readable.
- The same facts give the same paper, byte for byte. It reads no clock and no database.

## What is kept about people

Nothing yet: nothing is stored. The paper has the client's name and address and the title of the event. Whoever stores one says in that
change how long it is kept and what an erasure does.

## Going back

By a revert of this change alone, until something uses it.

## Proof

- `invoice.test.ts`: the bookings of the design worked through by hand, each rule, each refusal, the paper's shape, an office that does what
  each sentence says from every state of its venue, its quote, its money and its event, and 3,000 made-up bookings from the first invoice to
  the last. 158 cases.
- One written-out paper stands there with its two hashes, which were worked out without this code.
- 156 mistakes were put into the code by hand, one at a time, some that change a rule and some that leave a part of one out: each turns
  at least one case red.
- 450,000 made-up bookings were worked out a second time by another program, written from the rules above and not from this code: 1,558,527
  answers, 950,914 of them papers, and no figure and no refusal different. They have credit notes for each reason, newer versions, events called off and on again, invoices
  made out again, payments written down out of the order of their days, put right and given back in between, venues that have not said how
  they stand with VAT, say it first, register or leave, and a change of rate. In 310,215 of them it was also counted, at the end, that no
  pound stood on two papers.
- Lint and the package's types: nothing found. Nothing is run on a page or a database, because nothing uses it yet.
- On Linux the version before this one was all green (run 52658975962, for ab928fd6652: type check 0, lint 0, 234 of 234 cases in 4 files,
  140 of 140 planted mistakes).
- **[HOSTED RUN OF THIS COMMIT: to be filled in]**

## Open, for an accountant before a real venue issues its first invoice

1. **The odd penny.** May the last invoice take it, so that all of them together have the VAT that was accepted?
2. **Dividing a deposit** for a booking with taxed and exempt lines: by weight, as here?
3. **A newer version accepted after an invoice.** Where it comes to less at a rate: is the difference credited, and does the booking then go
   on? Where it comes to the same money but, by the rounding of its lines, to some pence more or less VAT: may the pence stay as they are?
   Until that is known no invoice is made.
4. **The day of tax**: the day the money came, for money that came before the invoice and before the event; the event's day, where the
   invoice is made more than fourteen days after it; else the day of the invoice. Is that right, and is it wanted on the paper?
5. **A paper made out again.** Issued on 3 March, paid on 9 March, made out again on 12 March: which of the three is its day of tax? Here it
   is the 9th.
6. **A change of rate** between the deposit and the event: each sum at the rate of its own day, or all of it at the new one, and is that the
   venue's to choose? Until that is known no invoice is made. An event that was over before the change keeps the old rate: right?
7. **A venue that registers or leaves halfway**: does only what comes after it have VAT, or the whole booking? Until that is known no invoice
   is made.
8. **Money kept when an event is called off**: an invoice with VAT at the booking's own rates, also for a deposit that is not refundable?
9. **An exempt hire sold with a taxed dinner** for one price: two supplies at two rates, or one? That decides what a quote should say.

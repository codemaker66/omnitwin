# T-NNN: what an invoice comes to, and the paper it is

- Status: In progress
- Shared types alone. No migration, no setting, no page, no route: nothing uses it yet, and nobody sees a change.
- Impact: 4. Effort: a day. Dependencies: [every page can read when a quote is to be paid](T-NNN-a-quote-can-say-when-it-is-paid.md) and
  [VAT on a quote](T-NNN-vat-on-a-quote.md), whose sums it stands on.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid. The sums come before the numbers and the pages, so that they can be read and tried by themselves.

## What this does not do

It holds for one accepted version and one way of charging VAT. It makes no invoice, and says so in a sentence that tells the office to make
that one in its accounts, where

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
- An invoice says which agreed payments it is for. One that is credited and made out again is for the same payment, with that payment's
  day. Where money kept while the event was off fills that payment by now, its sum is asked for in the next one that is open.
- In whose place an invoice comes has two answers. **Its VAT** is divided as on the one invoice that it replaces: the last one called wrong
  by the very sum it asks for, one for its payments before any other, or, where there is none such, the last one called wrong for each of
  its payments, else for none. That is as far as it is still open there; whatever else is on that paper is divided by weight. So the same
  sum under the right name has the same VAT.
- **Its money** is what earlier invoices for its payments, for none, or called wrong for a payment that kept money has filled since, named
  and no longer ask for, that of the one it replaces first. Each pound counts once, however often it was named: one that a later paper names
  again is that one's, unless the two are for different payments, or the earlier is the one replaced by its very sum. What was given back
  comes off before it takes any of that over; only while the event goes ahead does the money of the one it replaces count as on it by then.
  So the paper for what is kept of an event that is off names the money that is still there, with the day on which it came.
- **No pound stands on two papers.** Each keeps the money it named, as far as that is still there and the paper still asks for it. Only
  money that is on none goes to the oldest payment.
- Money that was given back has its day, and comes off what had come by then: first off the money that it is known to have been, by how it
  had come or what it was for, then off what is on no paper, then off the papers, the latest first. Money that comes later can fill such a
  paper again. Where more went back than had come by then, a day was written down wrongly, and the rest comes off the earliest money after
  it, so that what is shared out is always what is held.
- The last invoice lists the booking and takes off the invoices before it, and what was taken off the booking; one before it says what it
  is a deposit or a part for.
- A credit note says why. What was wrong or belongs to an event that was off can be invoiced again. Money taken off the booking itself
  cannot, also when the rest of its invoice is found wrong afterwards.
- A newer version is invoiced like the first one while there is no invoice. Once there is one, credited or not, a newer version stops.
- An event that is off is invoiced for all the money that the venue holds and that no invoice stands for, as far as the booking comes to so
  much, and for nothing else.
- What is missing is not guessed. A missing name or address, a changed rate, a venue that has registered or left since: each stops the
  invoice, and a sentence says which it is. Nothing is credited because of tax.
- No sentence asks for a step that cannot be taken. Once a client has accepted a version no office can write a newer one today, so none is
  asked for: where the version's figures no longer hold, the office makes the invoice in its accounts, and for an event that is off it
  enters there what is kept. A venue that has not said how it stands with VAT is asked for that before anything is said of the version.
- A change of registration is asked of each day that matters: of money that is held, of an invoice, of the event. How the venue stood on it
  is its last answer of that day or before; before its first answer it stood as that one says. So a slip that is put right the same day
  stops nothing, and one that stood until the next day only what is of that one day. A first answer that was wrong and is put right on a
  later day is another matter: it counts for every day before it, so it stops every booking with money, an invoice or its event from before
  that later day. The setting has to ask from which day an answer holds before this is first used.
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
  the last. 191 cases.
- One written-out paper stands there with its two hashes, which were worked out without this code.
- What the same proofs found on the change before this one, 165320d3: 182 mistakes put into the code by hand, one at a time, each turned at
  least one case red; and 200,000 made-up bookings, worked out a second time by another program that is written from the rules above and not
  from this code, had no figure and no refusal different (754,652 answers, 487,951 of them papers).
- That second program had its rule on whose place an invoice comes in from the same reading as the code, so it could not see what was wrong
  with it. The rule is written anew in both now, and two more checks know no rule of this program. One holds each paper beside a bank
  statement, day by day. What a paper names of the money up to any day is not more than the least that the venue held from that day on. Of
  an event that is off, with nothing earlier still to be paid, it names what is left after the returns, or a part of it where more is left
  than the booking comes to. One made out again for the same sum, with nothing given back and nothing put right between, has the same money
  and the same VAT as the wrong one. The other follows each pound through the invoices and credit notes in the order in which they were
  really made. The code before this change passes neither.
- For this change: 150,000 made-up bookings, half of them with many lines of a few pence, by both programs: 672,362 answers, none different.
  The bank statement: nothing found that is a fault of the code. It names two of 33,682 papers made out again; read by hand, each comes in
  the place of another invoice than the one that the check took. In 22 papers of events that are off, a return has a day before its money,
  and which of two kinds of money of one day went back is open.
- **What is left of it.** The sums are not told when a credit note was made. Where two papers name money of the same day and kind they go by
  the payments and the sum, and that is not always how it was: in 14 of 363,277 papers followed pound by pound the day or the sum of the
  money on that paper would be another one if the order were known. No pound is on two papers there either.
- The planted mistakes, the package's types, lint and the whole suite of the shared types for this change: not run yet.
- Nothing is run on a page or a database, because nothing uses it yet.
- On Linux the change before this one was all green (run 52759195598, for 165320d3), with 182 of 182 planted mistakes caught.
- Hosted run of this change: not run yet; its number and result go here.

## Open, for an accountant before a real venue issues its first invoice

1. **The odd penny.** May the last invoice take it, so that all of them together have the VAT that was accepted?
2. **Dividing a deposit** for a booking with taxed and exempt lines: by weight, as here?
3. **A newer version accepted after an invoice.** Where it comes to less at a rate: is the difference credited, and does the booking then go
   on? Where it comes to the same money but, by the rounding of its lines, to some pence more or less VAT: may the pence stay as they are?
   Until that is known no invoice is made.
4. **The day of tax**: the day the money came, for money that came before the invoice and before the event; the event's day, where the
   invoice is made more than fourteen days after it; else the day of the invoice. Is that right, and is it wanted on the paper?
5. **A paper made out again.** Issued on 3 March, paid on 9 March, made out again on 12 March: which of the three is its day of tax? Here it
   is the 9th. And money that is taken off one invoice and set off against the next: is its day of tax the day it came, or the day of the
   entry in the books? Here it is the day it came.
6. **A change of rate** between the deposit and the event: each sum at the rate of its own day, or all of it at the new one, and is that the
   venue's to choose? Until that is known no invoice is made. An event that was over before the change keeps the old rate: right?
7. **A venue that registers or leaves halfway**: does only what comes after it have VAT, or the whole booking? Until that is known no invoice
   is made.
8. **Money kept when an event is called off**: an invoice with VAT at the booking's own rates, and as its day of tax the day on which the
   money that is still there came, also for a deposit that is not refundable?
9. **An exempt hire sold with a taxed dinner** for one price: two supplies at two rates, or one? That decides what a quote should say.
10. **An invoice, or a request for payment first**, and the invoice when the money has come? An invoice makes its VAT due when it is issued,
    paid or not. Here an invoice is worked out as soon as somebody asks for it; there is no request for payment.

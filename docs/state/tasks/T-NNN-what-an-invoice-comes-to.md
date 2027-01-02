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
  proposal and its payments, one list of what happened, and the day. It answers with the whole paper but for its number and its day, or
  with the one reason why there is none.
- **What happened is one list, in the order in which it was written down**: money that came, money that went back, invoices, credit notes.
  It is gone through once from the beginning, invoice by invoice; what lies between two invoices goes by its day, so the order in which it
  was written down decides nothing there. After every step each pound that is held is in one place (on an invoice, put by with what a
  credit note gave back, or on none), and so is each penny of the booking at each rate. Nothing is worked out backwards.
- **Money that went back names its payment.** Where it does not and could be of several, nothing is worked out until somebody says which it was:
  nothing guesses it. Where all that was left of them went back, it was all of them, and nothing is asked. A payment that came later than
  the return is never taken without a question: one that nobody wrote down can be missing, and the paper would then ask for money that is
  there. No page has a place for that answer today; the form for money given back gets its question before this is first used.
- **A second function reads the same list**, `moneyOnInvoices`: which money is on each invoice that still asks for some. Whatever says
  later that an invoice is paid is to ask it, so that it cannot say another thing than the next invoice does. Where it is not known which
  payment went back it says so, as the first function does.
- **An issued paper has one shape**, and is known by its hash. A stored one that is not what its hash was made of is not shown as an invoice.

## Rules

- Only what the client accepted is invoiced. The next invoice is for the first agreed payment that is not covered yet, and for each later
  one whose day has come. Without agreed payments it is for the whole, on a day that somebody types.
- An amount is divided over the VAT rates of what is still open, by weight, in whole pence. **The VAT of all invoices together, with that of
  what was taken off the booking, is the VAT that was accepted, to the penny**: the last one takes what is left.
- An invoice says which agreed payments it is for. One that is credited and made out again is for the same payment, with that payment's
  day. Where money kept while the event was off fills that payment by now, its sum is asked for in the next one that is open.
- **What a credit note gives back keeps its division over the rates**, and is there to be invoiced once. The next invoice takes first what
  was given back of its own payments, the last credited first, then what no payment waits for, and the rest by the weight of what is open.
  So the same sum under the right name has the same VAT, one paper can come in the place of two wrong ones or of a part of both, and
  nothing is replaced twice.
- **The money goes with it.** An invoice that is credited keeps its first money, up to what it still asks for. The last of it is put by
  for the invoice that is made in its place, which has it first. What a reduction sets free is on no invoice.
- **No pound stands on two papers.** Each keeps the money it names, as far as that is still there and the paper still asks for it. Money on
  none pays what the invoices still ask for, in the order of the agreed payments, whatever was invoiced first, the first money first. An
  invoice in the place of a wrong one stands in that line right behind it, and until it is made its place is kept: money that comes
  meanwhile is put by for it. What was cancelled waits for nothing.
- A payment that is found and written down late goes by its own day: later money makes room for it, but none that a paper names and still has.
- Money that was given back is of the payment that it names, whatever the two days say. Without a name it is the one payment that had come
  by then, or the one that was for that deposit, or each of them where it is all that was left of them. Where it can be of one of several,
  a sentence asks which it was. Where it is more than was left of any one of them, the sentence says that, and asks for the return to be
  taken back and written down as what went back of each payment. Where a later payment can make up what was not there on its day, the
  sentence says so first: a payment may be missing, or the day may be wrong. A payment is called missing only where more went back than is
  left of all that is on record, or nothing is left of what it was for: it is written down, or the return is taken back. So a return that
  was clear is asked about again once the client pays for the same thing anew; for money that was for no deposit any later payment of that
  kind brings the question back, the next agreed one too. The question also stops a paper that would be the same whichever payment it was:
  asking is safe, and one answer serves every paper.
- All that went back on one day comes off together, and only then has money who waits for some: so two payments that went back in one
  transfer and two returns with a name each come to the same. Of one day the returns that name their payment are looked at first.
- Within its payment a return comes off what is on no invoice, then off what is put by, for a cancelled invoice before a wrong one, then
  off the invoices, each time the last in the line first; but before one that would miss it, off one that has other money put by for itself.
- **A return and its credit note come to the same, whichever was written down first.** One that came off an invoice is taken again at the
  next credit note, the last first, as far as nothing came in its place since. What was loose and filled the gap meanwhile is loose again;
  what was paid anew for that invoice stays its own, and ends the return as far as the invoice lacks no more. A wrong invoice is made
  again with the money it has. The credit notes of one day are done together before that. Where the part that was cancelled for a return
  had not been paid yet, and later money is on another invoice already, the one that is short has less than its paper names and is shown
  as not paid in full.
- An invoice that would be paid but for a return has what is put by for a cancelled one, where some of that payment went back too.
- Of one day credit notes go first, a reduction before the others, then what came, then what went back. Of what came that day money for a
  deposit stands before other money, and then it goes by id. Two payments of one day and kind are two; the paper prints them as one line.
- A payment is called "Rest of the deposit" only where another paper for the deposit stands.
- Where one paper comes in the place of two wrong ones, each of its days of tax has the VAT of the paper that its money was on.
- The last invoice lists the booking and takes off the invoices before it, in the order in which they were issued, and what was taken off the
  booking; one before it says what it is a deposit or a part for.
- A credit note says why. What was wrong or belongs to an event that was off can be invoiced again. Money taken off the booking itself
  cannot, also when the rest of its invoice is found wrong afterwards.
- A newer version is invoiced like the first one while there is no invoice. Once there is one, credited or not, a newer version stops.
- An event that is off is invoiced for all the money that the venue holds and that no invoice stands for, as far as the booking comes to so
  much, and for nothing else. **Its VAT follows the money**: each part of what is kept is divided as the invoice was that it was paid on, and
  only money that never was on one, or that was for something taken off the booking, goes by weight. Where an unpaid invoice waits for that
  money, the sentence comes first, before any paper. It names the invoice and says what to do: "Invoice VV-0002 is not paid. Credit it if it
  is no longer to be paid."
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
  each sentence says from every state of its venue, its quote, its money and its event, each of two steps where a sentence names two, and
  3,000 made-up bookings from the first invoice to the last. 205 cases. One written-out paper stands there with its two hashes, which were
  worked out without this code.
- `invoice-in-order.test.ts`: 149 bookings told day by day, each worked out by hand first. Every one is told twice, once with the payments
  that a paper named kept by their id and once with only the day and kind that the paper prints: 298 cases. The sums as they
  stood before had 56 of the first 146 wrong.
- 105,000 made-up bookings with 232,199 papers, against things that must hold whatever the rules are. None broke one. In three of them the
  order of two presses moved pence between two rates (at most 83p of VAT), as the money then lies on another invoice. That is no
  limit: in one of the told bookings, an event that is off with a return and three cancelled invoices on four days, the VAT of what is kept
  is £448.38, and £402.50 where all four are of one day. And one made-up booking of about 100,000, off, with money, a credit note and two returns of one
  day, is asked for the same credit note twice on that day, and no more on the next.
- Those ran before the last change to this file, which touches only money that went back. 14,000 more ran after it, with 31,277 papers: one
  printed a difference, and it was there before that change too. An invoice is made again there twice on one day for a wrong name while the
  event is off: every sum is the same, and £114.73 counts for VAT on 4 April instead of 19 March.
- 313 mistakes planted in the file one at a time: each makes at least one of these cases fail.
- Nothing is run on a page or a database, because nothing uses it yet.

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
8. **Money kept when an event is called off**: an invoice with VAT at the booking's own rates (question 12 says how it is divided), and as
   its day of tax the day on which the money that is still there came, also for a deposit that is not refundable?
9. **An exempt hire sold with a taxed dinner** for one price: two supplies at two rates, or one? That decides what a quote should say.
10. **An invoice, or a request for payment first**, and the invoice when the money has come? An invoice makes its VAT due when it is issued,
    paid or not. Here an invoice is worked out as soon as somebody asks for it; there is no request for payment.
11. **A paper for an event that is over, made out again.** The event is on 18 September, the balance with £262.50 of VAT is invoiced on
    1 October, and its name is put right on 5 October. That is more than fourteen days after the event, so here the new paper has the day
    of the event, and its VAT moves back over 30 September. Or does it keep the 1 October of the one it replaces?
12. **How kept money is divided.** £1,575.00 are left of a deposit from which an exempt room was taken off, all of it for dinners at 20%. The
    event is called off and the money is kept. Here its VAT is £262.50, as on its own invoice. By the weight of what is left of the whole
    booking it would be £222.73. Each day of tax has the VAT of its own part here too, for an event that is off and for one that goes ahead.
13. **Money that is found late.** An invoice of 2 April says that nothing had come, and its day of tax is that day. On 9 April cash of
    30 March is written down, with the end of a quarter between them. Does the paper stand? Here it does, and nobody is told; made out again
    for any other reason, it says 30 March.
14. **Two wrong invoices and one new one.** £1,035.00 of 5 March with £172.50 of VAT and £1,880.00 of 2 July with £230.00 are made out
    again as one paper. Does each day keep the VAT of its own invoice, as here, or is it divided by the money, £142.91 and £259.59?
15. **Money kept for something that was taken off.** An exempt room of £375.00 is credited on a paid deposit and its money is kept. The event
    is called off. By the weight of what is left of the booking there is £45.88 of VAT in it, as here; by the room's own rate there is none.

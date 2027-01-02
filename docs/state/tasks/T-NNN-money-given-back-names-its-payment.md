# T-NNN: money given back names the payment that it was of

- Status: In progress
- One migration, 0142: three columns on `payments`, which stay empty on every row there is, and a key on each of two tables. No setting to change.
- Impact: 3. Effort: a day. Dependencies: none that are not live.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)).

## What was wrong

A venue gives a client money back by bank transfer and writes it down. The record said how much, when and how, and not of which payment. Two
things came of it:

- **Money that the client had paid by card could not be written down as given back at all**, unless it went back through Stripe. The desk went
  on counting it as held, the client's own page too, the deposit could not be asked for again, and a booking could be confirmed on money that
  the venue no longer had.
- **Where there were two payments, nobody could say afterwards which of them had gone back.** An accountant asks exactly that.

## What changes

- **"Record money given back" asks which payment it was.** It lists the payments that have something left, each by its sum, its way and its
  day, the client's card payment among them. Where there is one, it is picked already; of several none is, because the page cannot know.
  Where the amount is all that is left of several, it is each of them, and nobody is asked. The last line of the list is for a payment that
  nobody has written down: it opens the form for money received, and says what comes after.
- **No more goes back than is left of that payment**, with what Stripe has refunded counted, and not before the day it came. Money that went back of two payments is two
  records of that day: the form says so before it is sent, records the first part and opens again with the rest. Two halves of one transfer
  are not taken for the same money written down twice.
- **A card payment that the venue gave back itself counts as gone**, everywhere at once: the desk, the agreed payments, the venue's own rule
  for confirming, the client's file, the client's page. The deposit can be asked for again. Nothing says that it was refunded in Stripe when
  it was not.
- **Where Stripe has refunded some of the same payment already, the page asks once whether this is other money**, since a card company's refund
  stands on the bank's statement as well. Where Stripe refunds afterwards what the venue has written down, the notice of it says so, also of a
  second refund, of which nobody was told before. A refund that Stripe reports in the same moment as the press comes before it or after it, so one of the two says it.
- **A payment cannot be taken back while a record of money given back of it stands.**
- **A record from before this is left as it is, and the page says that it does not say which payment it was.** Saying it takes two presses. The
  record is written again with its payment and the old one stays in the list as taken back: a record of money is never changed. No money moves,
  and the client's page shows that money once, as before. Where there was only one payment nothing is asked, nor where it was all
  that is left of several. Payments that came after that day are offered only where none from before can have been it. One that is more than is left of any one payment is taken back and written down for each, which the page says.

## What stays as it is

- Nothing here moves money, tells the client or changes the Diary.
- Not a sum changes for a booking in which no return names a payment. A test compares the answers from before and from now over 6,000 made-up
  bookings.
- Nobody's answer is written for them: a return that names no payment goes on counting against the place it was taken from.
- A payment by card in another currency, one that has not come, or one of another sum than was asked for cannot be named. Those are looked at
  in Stripe.

## Rules

- A return names one payment or none, never two; only a return names one. The payment is of the same proposal and set against the same deposit.
  The table holds that itself, not the code alone, but for one thing: that a payment of the venue's own is set against the same deposit is held by
  the code.
- Whoever may write a payment down may say which it was: the commercial team of the proposal's own venue.
- What is left of a payment is asked under the proposal's lock, so of two colleagues who give back the same money in one moment the second is told.
- What is held of a payment by card is asked in one place (`services/payments/card-payments.ts`), and a test fails where another file reads the
  table for it.

## What is kept about people

Nothing new. The columns hold the id of a payment. A return that is written again keeps its reference and its note, word for word, and an
erasure finds and empties both rows as it does any other.

## With an older page or an older API

- An older page beside the newer API records money given back as before, without its payment, and the same limits hold. It does not list money
  given back of a card payment, and says of it "refunded in Stripe"; its sums are right.
- A newer page beside the older API asks where the money was taken from, as before, and says nothing of payments.
- Going back is a revert of the code. The columns stay, empty or not. Money given back of a card payment would then count as taken from the
  venue's own money for that deposit, so before going back look whether there is any (`returns_card_id` is not empty).

## How it was checked

See the pull request.

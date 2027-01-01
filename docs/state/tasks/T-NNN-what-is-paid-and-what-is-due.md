# T-NNN: the office and the client see the same list of what is paid and what is due

- Status: In progress
- No migration, no new setting. The agreed payments are seen once a proposal that has them is accepted, and none can be saved yet. What is
  new for every accepted proposal stands under "What stays as it is".
- Impact: 4. Effort: two days. Dependencies: [T-943](T-943-payments-the-venue-took-itself.md) (payments written down) and
  [every page can read when a quote is to be paid](T-NNN-a-quote-can-say-when-it-is-paid.md).
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)).

## What changes

Once a client had said yes, nothing held what they agreed to pay beside what the venue has. The desk knew the deposit that somebody asked for, and
any sum on record counted as that deposit received.

- **On the desk an accepted proposal lists its agreed payments** between the deposit and the payments written down: "Second payment ·
  £6,444.90, £4,667.35 due since 6 April 2027, £1,777.55 on record", and under them "£5,000.00 of £12,889.80 is on record." Writing a
  payment down, or taking one back, moves the list, the record and the row in one step. The form begins with what is left of the deposit that
  was asked for, or, where none was, of the first agreed payment that is not all there; less what the client has on its way.
- **The row on the Proposals desk says when the deposit is due, and what is due beside it**, on a line of its own that is never cut:
  "£6,444.90 deposit by 31 March", "£3,222.45 deposit paid · £4,667.35 due since 6 April". One payment that is all of it is called that:
  "£12,889.80 payment in full due since 29 April".
- **The deposit is the first agreed payment, all of it.** The row, the number on the first screen and the venue's own rule for confirming go
  by it. A request for another sum is said beside it: "£3,222.45 was agreed as the deposit. This request is for £1,000.00."
- **The client reads the same list on their page**, what has come of it and what is next, which is all that is due: "Next: £4,667.35, due
  since 6 April 2027.", or "Next: £7,889.80, for the two payments that are due.", with how to pay it. They are not sent to pay by card more
  than is left, nor a deposit that has come some other way.
- **Money that is exactly what the client paid on their link**, or has on its way there, is asked about before it is written down for
  something else: "The client paid £3,222.45 by card on 4 March 2027. Is this other money?", or "A bank payment of £3,222.45 from the client
  has been on its way since 4 March 2027, and can still fail. Is this other money?"
- **Beside Archive** the desk says how much of the agreed payments is not on record.

## What stays as it is

- **Every proposal that agrees no payments**, which is every one there is until the office can write them: each answer and each word is the
  same to the letter. What is new for them too: the deposit stands on a line of its own on the desk's row; money that is exactly what the
  client paid on their link, or has on its way there, is asked about, and so is more than they accepted with the card's money counted in; a
  bank payment on its way is called that on the desk and on the client's page, with its sum, and the form does not begin with it; "Try again" in the money
  panel reads the deposit and the payments both; the desk's list is read again at midnight, and as somebody comes back while a deposit is
  still to come; and a read that has not come within fifteen seconds is said there.
- A booking that is confirmed stays confirmed. A venue without a rule for confirming has none.
- Nothing here asks for money, sends anything or reminds anybody. Taking a deposit by card is as it was, but for one thing: where the event is
  off, the client's page has no word of a deposit that was neither paid nor on its way.

## What is kept about people

Nothing new. It is all read from what is kept: the accepted version, the card payments, the payments written down and the history. The client's
page is given no name of a colleague, no reference and no note.

## Rules

- What is held is one sum for the whole proposal, and fills the agreed payments from the first.
- A payment is due on its agreed day. Where that day had passed when the acceptance went on record, it is due from that day; for one that
  the venue wrote down, that is the day it was written and not the day the client said yes, because nobody is late because the office was.
- "Due since" is said only of a day that was agreed. One accepted without a day is counted from the event's day as it is now, never from
  before the acceptance, and is said to be due "now, 60 days before the event", with no date.
- What is due is said by the venue's day that it was read for. Both pages read it again as somebody comes back to them and as the day turns
  while they are open, and go on saying the last reading until the new one is there. One that fails, or has not come within fifteen
  seconds, is said there.
- A proposal that was accepted and is open again lists no payments, and the rule for confirming answers as it did while it stood accepted: by
  the version last accepted, whichever versions were saved, sent or withdrawn since.
- A bank payment on its way is named and not counted, on the desk's row also where it is for a payment after the deposit.
- Where the event has moved, the agreed days stay, and the desk says so.
- An event that is not going ahead asks for nothing, in the money panel either. What came and what was asked for stays said.
- No page says overdue, outstanding or in arrears, and nothing is red.

## Going back

At any time, and nothing is lost: this only reads. What changes back is that the rule for confirming, the row and the first screen count any
sum on record as the deposit again.

## Proof

- The measure without a database, among them 20,000 made-up bookings on which the row, its count, the rule, the desk's list and the client's
  agree to the penny: `schedule-standing.test.ts`. The sums and the days: `schedule.test.ts` in the shared types.
- On a real database: `schedule-standing-postgres`, with the two ends of an acceptance that was written down later, an event that moved, one
  that was called off, the same answers as before where no payments were agreed, and which version was last accepted, also where two people
  wrote at once.
- The row, the panel and the client's page, read back out of their words over 6,000 made-up bookings: `row-panel-client.test.ts`.
- In a real browser: `proposals-desk.spec.ts` measures that no word of the row's money is cut, from 1440 down to 320 pixels.
- On the pages: `AgreedStanding.test.tsx`, `standing-format.test.ts`, `standing-words.test.ts`, and cases in `ClientPayments`,
  `ProposalPage.payments`, `ProposalsDesk`, `proposals-desk-format` and `confirm-words`.

## Open

- The bank details to pay to, and a card request that asks for the agreed payment by itself: the next two steps. Until then a request that
  stands can still be paid on the client's page once the deposit has come another way; the page says to ask the venue team first, and the
  desk says that the request still stands.
- Money that came by card and is given back by bank transfer cannot be written down (`MORE_THAN_HELD`). To be mended before card payments
  with real money are switched on.
- The pages turn the day at Glasgow's midnight, and the day of an acceptance is Glasgow's on both pages. What is due goes by the venue's own
  day. To be settled before a venue abroad is taken on.
- Whether a card payment may still be taken for an event that is off is decided on the page only: the server does not ask.

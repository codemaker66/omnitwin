# T-NNN: the office and the client see the same list of what is paid and what is due

- Status: In progress
- No migration, no new setting. Nothing new is seen until a proposal that agrees payments has been accepted.
- Impact: 4. Effort: two days. Dependencies: [T-943](T-943-payments-the-venue-took-itself.md) (payments written down) and
  [every page can read when a quote is to be paid](T-NNN-a-quote-can-say-when-it-is-paid.md).
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)).

## What changes

Once a client had said yes, nothing held what they agreed to pay beside what the venue has. The desk knew the deposit that somebody asked for, and
any sum on record counted as that deposit received.

- **On the desk an accepted proposal lists its agreed payments** between the deposit and the payments written down: "Second payment ·
  £6,444.90, £4,667.35 due since 6 April 2027, £1,777.55 on record", and under them "£5,000.00 of £12,889.80 is on record." Writing a
  payment down, or taking one back, moves the list, the record and the row in one step. The form begins with the sum that is due next.
- **The row on the Proposals desk says what is due beside the deposit**: "£3,222.45 deposit paid, £4,667.35 due since 6 April".
- **The deposit is the first agreed payment, all of it.** The row, the number on the first screen and the venue's own rule for confirming go
  by it. A request for another sum is said beside it: "£3,222.45 was agreed as the deposit. This request is for £1,000.00."
- **The client reads the same list on their page**, what has come of it and what is next: "Next: £4,667.35, due since 6 April 2027.", with
  how to pay it.
- **Beside Archive** the desk says how much of the agreed payments is not on record.

## What stays as it is

- **Every proposal that agrees no payments**, which is every one there is until the office can write them: each answer and each word is the
  same to the letter.
- A booking that is confirmed stays confirmed. A venue without a rule for confirming has none.
- Nothing here asks for money, sends anything or reminds anybody. Taking a deposit by card is as it was, but for one thing: where the event is
  off, the client's page no longer offers to pay a request that still stands.

## What is kept about people

Nothing new. It is all read from what is kept: the accepted version, the card payments, the payments written down and the history. The client's
page is given no name of a colleague, no reference and no note.

## Rules

- What is held is one sum for the whole proposal, and fills the agreed payments from the first.
- A payment is due on its agreed day. Where that day had passed when the acceptance went on record, it is due from that day; for one that
  the venue wrote down, that is the day it was written and not the day the client said yes, because nobody is late because the office was.
- "Due since" is said only of a day that was agreed. One accepted without a day is counted from the event's day as it is now.
- Nothing is said to be due from an old reading: both pages read what is on record again as somebody comes back to them, and as the venue's
  day turns while they are open.
- Where the event has moved, the agreed days stay, and the desk says so.
- An event that is not going ahead asks for nothing. What is on record stays said.
- No page says overdue, outstanding or in arrears, and nothing is red.

## Going back

At any time, and nothing is lost: this only reads. What changes back is that the rule for confirming, the row and the first screen count any
sum on record as the deposit again.

## Proof

- The measure without a database, among them 20,000 made-up bookings on which the row, its count, the rule, the desk's list and the client's
  agree to the penny: `schedule-standing.test.ts`. The sums and the days: `schedule.test.ts` in the shared types.
- On a real database: `schedule-standing-postgres`, with the two ends of an acceptance that was written down later, an event that moved, one
  that was called off, and the same answers as before where no payments were agreed.
- On the pages: `AgreedStanding.test.tsx`, `standing-format.test.ts`, `standing-words.test.ts`, and cases in `ClientPayments`,
  `ProposalPage.payments`, `ProposalsDesk`, `proposals-desk-format` and `confirm-words`.

## Open

- The bank details to pay to, and a card request that asks for the agreed payment by itself: the next two steps. Until then a request that
  stands is offered on the client's page also once the deposit has come another way; the desk says that it still stands.
- Whether a card payment may still be taken for an event that is off is decided on the page only: the server does not ask.

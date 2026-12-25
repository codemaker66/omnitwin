# T-943: payments the venue took itself

- Status: In progress
- One table, migration 0122. No setting to change.
- Impact: 4. Effort: four days. Dependencies: none.
- Source: job 8 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): record a deposit.

## What changes

A deposit could be on record only when the client paid it by card on Stripe's page. Most venues are paid by bank transfer,
by a card over the phone, in cash or by cheque, and that money had no place here: the proposal went on saying that its
deposit was due, and the client's link went on asking for it.

- **An accepted proposal has a list of the payments the venue took itself.** Writing one down opens with the deposit's amount,
  today and a bank transfer filled in. It charges nothing, sends nothing and leaves the Diary as it is.
- **The deposit says so.** One that is paid by these records reads as paid, on the desk, in the client's file and on the
  client's link. No card page is opened for it any more, and one that is open is closed, so that it is not paid a second
  time by card. There are two exceptions, and the answer to the press says either. When Stripe cannot be reached, or card
  payments are switched off, the open page stays, and can take a payment until it lapses, within an hour of being opened:
  in that time the client can pay the same deposit twice. And Stripe may already have the money.
- **Each accepted row of the Proposals list says where its deposit stands**, and "Deposit not on record" lists the accepted
  proposals with no whole deposit on record. Choosing one whose deposit can be written down opens the form; one that is on
  its way by card, or whose card payment does not match, opens without it.
- **The client's link** shows the amount, the way and the day of each payment, and one that was put right as corrected. It
  never shows who wrote it down, its reference, its note or why it was taken back.

## Rules

- A record is never edited or removed, by the pages or by anybody at the database. One that is wrong is taken back, once, with
  the reason, and stays in the list. The one change the table lets through takes the free words out for an erasure.
- One press records one payment. The key is made when the form opens, so the same press sent again after a lost answer
  answers with the record it made.
- Something unusual is asked about once, in place: more than was accepted, the same money as a record that stands, a day
  long past. Giving back more than is held is refused, and so is a day ahead of the venue's own today.
- Money in pounds, up to £1,000,000. A whole card number is refused, written together, in groups that start with four
  digits, or in longer groups that come to 15 digits and more.
- A proposal with a payment stays with its event and cannot be deleted. A person with one on a proposal of theirs is kept
  for the venue's books, as with a contract or a deposit ([erasure requests](../../operations/erasure-requests.md)).
- Stripe's own payments keep their table and their rules ([deposits and signatures](../../engineering/deposits-and-signatures.md)).
  Its test payments are never added to money written down by hand.

## Going back

The table stays, with what was written in it. An older version does not read it: a deposit paid by bank transfer reads as due
again, on the desk and on the client's link, and can be paid by card. So once a real payment is recorded, take back the pages
and keep the API.

## Proof

- On a real database: `payments-table-postgres.test.ts`, `hand-payments-postgres.test.ts`, `proposals-desk-postgres.test.ts`,
  `people-erasure-postgres.test.ts`, `client-file-postgres.test.ts`.
- `payments.test.ts`, `payment-format.test.ts`, `payment-press.test.ts`, `RecordedPayments.test.tsx`, `deposit-format.test.ts`,
  `proposals-desk-format.test.ts`, `ProposalsDesk.deposits.test.tsx`, `DashboardPage.deposits-link.test.tsx`,
  `ClientPayments.test.tsx`.
- In a browser: `proposals-desk.spec.ts`, `proposal-deposit.spec.ts`.

## Open

- The privacy page says how a card payment is taken, and does not yet speak of one that is written down by hand.
- A way from the first screen to the proposals with no deposit on record.
- An old accepted proposal that was archived before every proposal had an event, and has none, can take a payment. The payment
  then belongs to the proposal alone, and no report by event would count it.

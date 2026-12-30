# T-NNN: the office says when a quote is to be paid

- Status: In progress
- No migration, no new setting.
- Impact: 5. Effort: a day. Dependencies: [every page can read when a quote is to be paid](T-NNN-a-quote-can-say-when-it-is-paid.md),
  live for a week; [VAT on a quote](T-NNN-vat-on-a-quote.md).
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid. This is the second of three steps for the payments that a proposal agrees.

## What changes

- **Under a quote's total the office says when it is to be paid**: "25% on acceptance, 50% sixty days before the event, the rest a fortnight
  before". Beside each payment stands at once what it comes to and the day it is due. For that wedding it is two presses and four fields.
- **The client reads it under the quote and accepts it with the quote**, and the agreement has it. The pages that do so are the step before
  this one.
- **The next version starts with the same shares and days.** With nine dinners more, a quarter is a quarter of the new total. The start line
  says when a share or a day is another, or that the payments are left out.
- **What was read is what is saved, or nothing is.** Where the event has been moved meanwhile, the page says so and shows the new days, and the
  next press saves them. Where the quote comes to something else than the page showed, the page says so and nothing is saved by that press.
- **Writing down a client's yes says which payments go with it**, above the button.

## What stays as it is

- Every proposal without payments, and a quote without them: nobody has to say when it is to be paid.
- A deposit is still asked for by hand. Nothing here asks for money, takes it or reminds anybody, and the composer says so.
- Nothing new is kept about people: payments hold shares, days and amounts, and no word that anybody types.

## Rules

- One to six payments. The last is always the rest, so they come to the total to the penny; it has no figure of its own to type, and cannot be
  taken away. Only the first may be due on acceptance.
- "Deposit" and "Balance" come from where a payment stands and are never typed.
- A payment may be due up to 730 days before the event, up to 90 after it, or on a date. They are in the order of their days. A typed date that
  has passed, or that no calendar has, is refused; a day counted from the event that has passed is due on acceptance, which stands beside it.
- An event without a day: the days are counted once it has one.
- What is wrong is said under its payment, once its field is left or Save is pressed. An empty field is not called wrong before that press.

## Going back

From the first version with payments, no release from before
[the step that reads them](T-NNN-a-quote-can-say-when-it-is-paid.md) may run again. That step itself may: it shows them, and refuses new ones.

## Proof

- The page and the API are asked for the same thousand made-up versions, with VAT in their prices and on top, and each comes to what is worked
  out beside them in exact arithmetic: `payments-draft.test.ts`, `version-schedule.test.ts`, `schedule.test.ts`.
- On a real database, `proposal-schedule-postgres`: what is stored are the server's own payments; a quote a penny off, a day off, an event that
  a colleague is moving in that second, two people saving at once, another venue's staff, and nothing written wherever it is refused.
- The composer: `ProposalsDesk.payments.test.tsx`, from two empty rows to an answer that was lost. In a browser: `proposals-desk.spec.ts`, from
  the keyboard, at four widths.

## Open

- A venue sets [its usual payments](T-NNN-the-venue-keeps-its-usual-payments.md) once, and a first version starts with them: the next step.
- The deposit that is asked for by hand does not know the first payment. Where both are there, the office has to hold them together until a
  later step does.

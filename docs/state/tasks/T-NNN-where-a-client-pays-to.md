# T-NNN: a client reads where to pay, beside what is due

- Status: In progress
- One table, migration 0140, which writes no row. No setting to change: no venue has bank details until its administrator gives them.
- Impact: 4. Effort: a day. Dependencies: [the venue keeps its usual payments](T-NNN-the-venue-keeps-its-usual-payments.md) and the payments
  that a proposal agrees, both live.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid.

## What changes

A client who had accepted a proposal read what is due and by when, and then "Ask the venue team how to pay." Somebody in the office typed the
bank details into an email.

- **Venue settings has a section, "Bank transfers"**, under "When clients pay": the name on the account, the sort code and the account number.
  The venue's administrators change them; whoever writes its quotes reads them. They are read again as somebody comes back to the page, and
  as they follow the notice of a change.
- **A save asks once more**, with all that will hold in the question: "Clients will be told to pay into 12-34-56, 12345678, Riverbank Rooms Ltd
  from now on." The page then says what clients read now.
- **Every administrator and manager of the venue is told of each change**: who made it and when, and never a number.
- **The client reads the details beside what is due**, with a button to copy each number, what to give as the reference, and to ring the venue
  if anybody writes with other details.
- **The details on the client's page are those of its last reading.** Where they could not be read again they are not shown, and the page says
  so. Where the venue has changed them while the page was open, the new ones stand there and the page says that they have changed.

## What stays as it is

- A venue that gives none: its clients read "Ask the venue team how to pay.", as before.
- A card request, the payments on record and what is due. Nothing is paid, asked for or marked as paid by this.
- An open proposal, one that agrees no payments, one with nothing left to pay, and an event that is not going ahead show no bank details. Nor
  does the marked test venue.
- The client's page prints without its payments, as before, and so without these.

## What is kept about people

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `venue_pay_to.account_name`, `sort_code`, `account_number` | the venue. Where that is one person, that person: these are then their own bank details | stays: about no client. An administrator changes them or takes them away in Venue settings |
| `venue_pay_to.updated_by` | the administrator who saved them last, by the id of their account | stays. The page reads the name from the account, and says "a former colleague" where there is none |
| `general_audit_log`, action `venue_pay_to.changed` | who changed them, by the id of their account | stays, as the log's other rows. It holds that they were given, changed or taken away, and no number |
| the notice to each administrator and manager | who changed them, by name | stays, as the venue's other notices about itself do. It holds no number |

On the device of whoever types them nothing is kept. What was typed into the two numbers is gone with the page, which says so.

## Rules

- All three or none. A sort code is six digits and an account number is eight, however they are spaced. Seven digits are refused, with what to
  do about it, and never filled up.
- The role is asked for again under the hold on the row, as it stands at that moment. A notice that cannot be written stops the change.
- A save names the count of saves that was read. One begun from another is refused with the details as they stand, and the page shows both
  accounts whole. The same details saved again are answered as saved, and tell nobody.
- A save whose answer never came is looked for before anything is said of it. Where that cannot be read either, the page says that nobody can
  tell, and to look again before a client is told.
- Nothing here can tell whose account it is, and the section says so.
- How it works inside: [deposits and signatures](../../engineering/deposits-and-signatures.md).

## Going back

By a new change that keeps migration 0140 and its table, with what was given there. Venue settings then has no such section, and clients read
"Ask the venue team how to pay." as before.

## Proof

- What bank details may be: `pay-to.test.ts` in the shared types.
- On a real database: `pay-to-postgres.test.ts` (who may, by the role at the moment of the press; the notice; two people at once; what the log
  holds after a refused save and a failed one; each case in which a client reads none; and what the table refuses by itself), and the venue's row
  in `people-erasure-postgres.test.ts` and its route in `client-doors-postgres.test.ts`. The migration's own words:
  `venue-pay-to-migration.test.ts`.
- On the page: `pay-to-form.test.ts`, `PayToSettings.test.tsx`, `VenueSettings.test.tsx`, `desk-words.test.ts`, and for the client
  `PayByTransfer.test.tsx` and `ClientPayments.test.tsx`.

## Open

- What a venue's bank details are is the venue's to say. None are given for anybody here.

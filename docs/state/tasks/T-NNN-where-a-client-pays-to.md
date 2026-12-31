# T-NNN: a client reads where to pay, beside what is due

- Status: In progress
- Two tables, migration 0140, which writes no row. No setting to change: no venue has bank details until its administrator gives them.
- Impact: 4. Effort: a day. Dependencies: [the venue keeps its usual payments](T-NNN-the-venue-keeps-its-usual-payments.md) and the payments
  that a proposal agrees, both live.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid.

## What changes

A client who had accepted a proposal read what is due and by when, and then "Ask the venue team how to pay." Somebody in the office typed the
bank details into an email.

- **Venue settings has a section, "Bank transfers"**, under "When clients pay": the name on the account, the sort code and the account number.
  The venue's administrators change them; whoever writes its quotes reads them.
- **"Clients read this now" is said only while the page knows it.** They are read again as somebody comes back to the page, as they follow
  the notice of a change, and every 45 seconds while the page is in sight and somebody is at it. Where that fails, nobody can tell whether a
  save went through, or nobody has touched the page for ten minutes, it says "When last read". What somebody is typing is left alone, and a
  change made meanwhile is told under it. Words that were kept stay kept, and the page says that the details were changed since they were begun.
  A save that had no answer and is read as stored later is said to have gone through, also under a form that is still open.
- **A save asks once more**, with all that will hold in the question: "Clients will be told to pay into 12-34-56, 12345678, Riverbank Rooms Ltd
  from now on." Under it stands the account that holds now, with what is different said in words. Where the last reading is older than a minute, or
  failed, they are read again as the question opens, and until that is there it says "When last read it was …". Taking them away names the
  account that goes. The question says that clients are not written to about it, what their page shows, and to ring anybody who has paid into
  the other account, also where that one was taken away before and the new one is given after.
- **Every administrator and manager of the venue is told of each change**, whoever made it among them: by a notice, which their open pages show
  at once, and by an email. Both say who made it and when, and to compare the account with a bank statement. Neither has a number, nor the name
  on the account. An email that could not go undoes nothing: Venue settings says to the administrators, for a week, whom it did not reach.
- **What stood before is on record**, from when to when and who set it, in a list that is closed until somebody opens it: "Earlier bank
  details". The venue's administrators alone read it.
- **The client reads the details beside what is due**, with a button to copy each number, what to give as the reference, and to ring the venue
  if anybody writes with other details.
- **The details on the client's page are those of its last reading.** While they are being read again the page says so and Copy waits; where the
  last reading is older than a minute, Copy reads first. Where somebody waited for a reading that failed they are not shown, nor where the
  page's own have had no answer for five minutes, or nobody has touched the page for ten: the first touch reads them again. Where the venue has changed
  them while the page was open, the new ones stand there, and the page goes on saying so until both numbers have been copied anew: not to use
  the ones before, and to ring the venue on a number they already know if it surprises them. In sight the page reads them again every 45 seconds,
  for somebody who types them by eye.
- **A page opened on another day says since when they have been there**, "These have been here since 28 March 2027.", and to ring the venue before
  paying for whoever has paid into another account: it has nothing to compare them with, so it cannot say that they were changed.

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
| `general_audit_log`, action `venue_pay_to.changed` | who changed them, by the id of their account | stays, as the log's other rows. It holds that they were given, changed or taken away, whom the email was for (the ids of their accounts), and no number |
| the notice to each administrator and manager | who changed them, by name and email address | stays, as the venue's other notices about itself do. It holds no number |
| `venue_pay_to_revisions`: the three details, or none; `changed_by`, `changed_at` | the same as the first two rows, for each change that was ever made | stays, and nothing in the product changes or removes a row: a trigger refuses it. Kept with the venue's payment records |
| `email_sends`, the email to each administrator and manager | whom it went to, by address, and what became of it | stays, as the record of the venue's other emails to its team does. It holds no word of the account |

On the device of whoever types them nothing is kept. What was typed into the two numbers is gone with the page, which says so.

## Rules

- All three or none. A sort code is six digits and an account number is eight, however they are spaced. Seven digits are refused, with what to
  do about it, and never filled up.
- The role is asked for again under the hold on the row, as it stands at that moment. A notice that cannot be written stops the change.
- A save names the count of saves that was read. One begun from another is refused with the details as they stand, and the page shows both
  accounts whole. The same details saved again are answered as saved, and tell nobody.
- Words that were begun over details that were changed since are saved over the count they were begun from, after a reload of the section too, so
  that such a save is always refused and both accounts are shown. The numbers on record are never filled in beside a name typed for others.
- A save whose answer never came is looked for before anything is said of it. Where that cannot be read either, the page says that nobody can
  tell, and to look again before a client is told.
- The change, its row in the record, its notice and its row in the audit log are stored together or not at all. The open pages are told, and the
  emails sent, once they are.
- A venue that was removed shows its clients no bank details.
- Nothing here can tell whose account it is, and the section says so.
- How it works inside: [deposits and signatures](../../engineering/deposits-and-signatures.md).

## Going back

By a new change that keeps migration 0140 and its two tables, with what was given there. Venue settings then has no such section, and clients read
"Ask the venue team how to pay." as before.

## Proof

- What bank details may be: `pay-to.test.ts` in the shared types.
- On a real database: `pay-to-postgres.test.ts` (who may, by the role at the moment of the press; the notice, what is told to open pages and the
  emails, with one that cannot go; two people at once; what stood before; what the log holds after a refused save and a failed one; each case in
  which a client reads none; and what the tables refuse by themselves), and the venue's rows
  in `people-erasure-postgres.test.ts` and its route in `client-doors-postgres.test.ts`. The migration's own words:
  `venue-pay-to-migration.test.ts`.
- On the page: `pay-to-form.test.ts`, `PayToSettings.test.tsx`, `VenueSettings.test.tsx`, `desk-words.test.ts`, and for the client
  `PayByTransfer.test.tsx` and `ClientPayments.test.tsx`.
- In a browser, at the width of a phone and of a desk: `bank-transfers.spec.ts`.

## Open

- What a venue's bank details are is the venue's to say. None are given for anybody here.
- How long the record of the earlier ones is kept is the owner's to say. Proposed: six years after the end of the financial year in which they
  last stood, as the payments beside them. Until it is said nothing removes a row.

# T-NNN: each agreed payment has its invoice, worked out and not issued

- Status: In progress
- No migration, no setting to change, nothing stored. API, shared types and web.
- Impact: 3. Effort: a day. Dependencies: "Money given back names the payment that it was of", live before this.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)).

## What was wrong

A quote is agreed here with its payments and its VAT, and whom the invoices are made out to is written here too. The invoice itself is then
made by hand in the venue's accounts: somebody works out what a quarter of a booking is at each rate, what of it is VAT, and at the end what
is left once the deposit is taken off. That is where the pennies go wrong, and where an address is copied with a slip.

## What changes

- **An accepted proposal has a section "Invoices"** after its agreed payments. Whom they are made out to stands at its head, as it did by
  itself until now; then one line for each payment, its name and its sum.
- **"See the paper" shows the invoice for that payment as it would be**: who it is from and to, what it is for, the sums before VAT, the VAT
  and the whole, what has been received, what is left and by when, and where it is paid. A later payment says what the one before it took.
- **It is not issued, and says so above itself and at the head of every printed page.** It has no number, no place for one and no day of issue.
  The venue's own accounts make the invoice, and "Copy the lines", "Copy the address" and "Print" bring it there.
- **Where there can be none it says why**, and leads to where that is put right: the venue's details, whom to invoice, a payment that went back
  without saying which it was. A booking with no agreed payments asks for one thing, the day it is to be paid by.
- **A paper is worked out anew each time it is opened**, when somebody comes back to the page, when a payment or a name on it changes,
  and by itself for as long as it is in sight and somebody is there. If it is another one than before it says so. One that cannot be read again
  before it is a minute old is put away, for it could say what no longer holds.
- **Beside the paper, not on it, stands what it cannot know**: an earlier version was accepted, and the accounts may have an invoice from it; money
  was given back, and they may have a credit note for it; a deposit is on record twice, by card and by the venue itself; the client has paid by card
  and the bank still settles; more has come than the whole booking comes to.
- **Of an event that is off** whom to invoice can be said among the invoices: a deposit that is kept has its paper, and the paper asks for it.

## Rules

- What a paper comes to is `nextInvoice` in the shared types and nothing else. The page adds nothing up: every figure is a field of the answer.
- Everything a paper is made of is read in one transaction that sees one moment: the version, the payments, the event, the venue's details, its
  bank details, its answers about VAT and whom it is for. What changes meanwhile is on the next one, whole.
- Since when the venue is registered for VAT is read from the audit log of its answers, by the day on which each was written down.
- The commercial team of the proposal's own venue reads it; everybody else is answered as for whom to invoice. Nothing keeps a copy: no cache, no
  draft, no log line.
- A test venue's paper says "Test, not an invoice" and has no account on it.
- Only in pounds, like every price here. A version that says otherwise comes from a later release and cannot be read: it has no paper.

## What stays as it is

- Nothing is issued, numbered, sent or stored, and the client's page says nothing of it.
- Opening a proposal asks the API nothing more: the lines come with the payments, and a paper is asked for when it is opened.

## With an older page or an older API

- A newer page beside the older API: there is no section, and whom to invoice stands by itself as before.
- An older page beside the newer API knows nothing of it. Going back is a revert of the code alone.

## Before a venue uses it for real

The setting for VAT has to ask **from which day** an answer holds. Today it counts from the day on which it was written down. A venue that
had said it is not registered, registers in January and writes that here in March is told, of a booking with money of February, that its
accountant has to decide.

## What is kept about people

Nothing new, and nothing more. The paper shows a name, an address and a reference that are kept already, for as long as it is open.

## How it was checked

See the pull request.

# T-1168: a client is emailed when the office answers them, and when it asks for a deposit

- Status: In progress.
- Impact: 4. Effort: medium. Dependencies: [T-1167](T-1167-the-office-sends-a-proposal-by-email.md), whose letter these two are made like, and
  [T-1126](T-1126-deposit-asked-again-can-be-paid.md). No migration, no setting and no new route.
- Deposits are switched off in production until the Stripe settings are in (`docs/engineering/deposits-and-signatures.md`). Answers are emailed from the first day.

## What changes

- **An answer.** "Email … that you have answered", with the client's first name, stands before "Post the reply", ticked when it opens and again for the next reply.
  The line above it says to which address. The letter has the answer in it, word for word, and a link of its own to the conversation.
- **A deposit.** The press that asks for one also emails the client, and the button says whom: "Ask for £625.00 and email …", with their first name. The address
  stands under it, and "Ask without an email" beside it, one press too. The letter says who asks, how much, what it is for and what was accepted. It names no day to
  pay by. Its button reads "See the deposit".
- **What became of a letter stands with what it tells of**: it went, to whom and when; it did not go; it is on its way; or nobody can tell. The answer is posted, and
  the deposit asked for, in all four. Where it did not go the desk says to make a link and send it.
- **Where nobody can be emailed** the desk says why before the press: no address on record, a proposal that is not with the client, or email not set up here.
- **One deposit at a time.** Another is asked for once every payment page of the one before it is closed and no money is held on it. The desk says what is held in
  place of the form. What the client paid on a request the venue withdrew is named on their page, and while it is held, or on its way, there is no Pay for any other.

## The rules

- One letter for one thing, written down as one to send in the transaction that makes it. The page gives an answer's press an id, which is then the answer's own:
  pressed again after a lost answer, it is the same answer, and one letter.
- The transaction that begins the send holds the proposal, and the request, and looks again. No letter for a deposit withdrawn or paid by then, in whole or in part;
  where no link opens the proposal; or to an address that is no longer the client's. Nor does one go later than 75 seconds after it was written down: the desk has
  said by then that it did not.
- The press gives back the address that stood there. Where the client's is another by then, nothing is posted or asked for, and the desk names the new one.
- Each letter has a link of its own, of which only the hash is kept. The links the client has keep working.
- Neither letter is a sending of the proposal, or a first reply to its enquiry: neither the proposal nor its deal moves.
- No row is held while Stripe is asked about a page. The proposal, its requests and their pages are looked at under their locks, Stripe is asked, and all of it is
  looked at again.

## What is kept

The receipt of a letter, as for every email: the address, the subject (which holds the proposal's title), what became of it and when. It is kept as long as
what it tells of. The link's row is as for every link: a hash, its first eight characters, who made it and when, and when it was first and last opened.

## Left as it is

- A letter that did not go is not sent again from here: the desk's own link is the way. Withdrawing a deposit emails nobody, and the desk says so.
- There is no hourly limit of its own.
- Nobody is told of a letter that did not go after they have opened another proposal: it is said under the reply, or with the request, when they come back.
- An API from before sends no `letters` and no `earlier` beside `data`: the desk and the client's page are then as they were. A desk from before names no address,
  and nobody is emailed.
- A payment Stripe reports at another amount or in another currency (`mismatch`) is for the venue to look at. It does not stop another request, as before.

## Checks

- `proposal-emails-postgres` and `deposits-postgres`, through the routes, with the email service's client and Stripe's gateway stand-ins: each letter, its link and what
  the desk is told; the same press twice at once and again; another address and none; a refusal and no answer; a withdrawal, a payment, a new address and an erasure
  between the press and its letter; a letter whose turn comes late; a page closed, paid or unanswered before another deposit is asked for. The rows are read afterwards.
- `test-venue-messages` (the keys), and the page tests `ProposalsDesk`, `proposals-desk-format`, `proposals-answers`, `DepositPanel`, `deposit-format`, `ClientDeposit`
  and `deposits-api`.
- Walked in a browser on the whole product with a made-up venue, at 390 and 1440 wide: a question from her phone and its answer by email, an answer
  with the box off, a deposit asked for with the line down at the first press, and her page from each letter.
- Not tried: a real mail service, or a real Stripe page.

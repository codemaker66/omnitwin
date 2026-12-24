# T-1010: what follows an accepted proposal says what is so

- Status: In review.
- Impact: 4. Effort: two days. Dependencies: none.
- Source: a review of the client's proposal page and of the desk's contract and deposit sections for answers taken for
  something they are not, money described as what it is not yet, and records nobody could read.

## What it does

For the client, on their link:

- **A lost answer is not a refusal.** A question, a request for changes, an acceptance, a signature: when no answer comes
  back, the page reads the proposal or the contract again and says which it was, or that it cannot tell. A signature then has
  "Check again"; a message, a request or an acceptance can safely be sent again. Only a refusal, or a read that shows it is
  not there, is called "not sent". A link that closed is told from a page that could not be reached.
- **A message goes once.** The page gives each message an id and keeps it, while the page is open, until the message is known
  to be there. Sent again under it, the message is kept once, told to the team once, and answered as the first time, even after the proposal has
  moved on. An id that anything else holds is refused, and nothing is said of what holds it.
- **The room is drawn as it is.** A new version keeps the room's outline, so a shaped room is no longer drawn as a rectangle;
  pieces turn the way the planner turns them. A drawing holds 800 pieces, and says when there were more. A version made
  before this says that its room is drawn as a plain rectangle.
- **The contract prints.** On pages of its own, whole, with who signed it and when, or that it was not signed when the page
  last read it, and when that was.
- **A signature shows from its own answer**, whether or not the contract can be read again.
- Messages have an allowance of 60 an hour for a connection and acceptances 30, in place of the general 100 a minute.
- **Back from Stripe**, by the browser's own Back, the deposit is read again and Pay works; it used to stay on "Opening Stripe…".
- The proposal's page no longer sends the id of the venue's own record of the quote. A contract still holds it, as part of the
  document whose fingerprint is signed.
- "The venue team has been told" of a deposit that does not match is said only when their notice was written.

For the venue, on the Proposals desk:

- **What a withdrawal left behind stays said**: a payment page that may still be open, or a payment made in the same
  moment, until Stripe's report settles it. Withdrawing again asks Stripe about that page again.
- **A deposit is described as Stripe reported it.** A bank payment on its way is not paid yet; a payment without an amount
  is not "£0.00"; one in another currency is not shown in pounds.
- **Any contract version can be read whole**, the earlier signed ones and those of an archived proposal included.
- **A record that could not be read again after a change says so**, and the answer to the change shows at once.
- **A save whose answer was lost** is looked for, and shown if it is there, or named when a colleague has prepared a newer
  version after it. Pressing Save again does not forget the first one. Preparing the same contract again shows the signature the client has put on it since.

At Stripe:

- A payment page that could not be put on record is closed before the press is answered as failed. Should Stripe be out of
  reach at that moment, nobody has been given the page's address, and it closes by itself within the hour.
- A live key is refused, even with the flag that allows one, while the payments table takes test payments alone.

[How deposits and signatures work](../../engineering/deposits-and-signatures.md) has the rules.

## Open

- A refund that later fails at Stripe still reads as refunded. Putting it right changes what the ledger keeps, so it goes
  with the migration that lets live payments in.
- The old share codes (`/public/proposals/...`) have answered 410 since 18 October 2026. Their routes are still there; T-1011
  stopped first sends from making one.

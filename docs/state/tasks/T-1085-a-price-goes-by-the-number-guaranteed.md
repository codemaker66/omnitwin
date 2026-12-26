# T-1085: a price goes by the number of guests the client guarantees

- Status: In review, in the pull request that adds this file. No database change.
- Impact: 4. Effort: one day. Dependencies: T-1079, which keeps the number on the event.
- Source: the venue office's job "update final numbers everywhere", taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What was wrong

- A client guarantees a number of guests, and pays for that many at least. The price list went by the number expected, so a
  quote for the number guaranteed was made by typing over each line.
- Neither the desk nor the client's page said which of the two numbers a price was for.

## What changed

- A new version of a proposal keeps the number guaranteed beside the number expected, from the proposal's own event, else its
  deal's, else its enquiry's. While nobody has said a number, nothing is kept and everything reads as before.
- The price list and the templates go by the number guaranteed once there is one: a price a head, and a price by the number of
  guests. A price's own least number of guests still holds. Whether the room holds them is still asked of all who are expected.
- Which number a price is for stands beside it, in one sentence for the staff and the client: over the quote as it is written,
  under a version's quote on the desk, on the client's page and in the contract. It is read from the lines themselves, so a quote
  written for the number expected says that.
- Among a proposal's facts and in its contract the guests read "126 expected, 110 guaranteed", and in the desk's list
  "126 guests, 110 guaranteed".
- Beside the quote a client holds, the desk says when the number guaranteed has changed since that version was saved.

## What never changes by itself

- A version saved, sent, answered or accepted keeps its lines, its sum and its words when the number is given, changed or taken
  back. So does a contract, and a deposit already asked for. A new price is a new version, which somebody writes and sends.
- A version from before versions kept their event's facts reads those as they are now. It never gains a number guaranteed since.
- Once the desk has checked the event, a save is held to the numbers its page showed: if the number guaranteed has changed since,
  the save is refused and the desk shows the new one, as it does for the date and the number expected. Until a check
  has been answered, it is not held, and the version is saved with the numbers as they stand.

## Held by

- In the shared types, `proposal.test.ts` and `contracts.test.ts`: a version or a contract without the number reads and hashes as
  it did.
- On PostgreSQL: `proposal-next-version-postgres`, `proposal-client-page-postgres`, `proposals-desk-postgres`,
  `contract-signatures-postgres` and `proposal-message-draft-postgres`.
- In the web app: `proposal-document-format.test.ts`, `price-list-format.test.ts`, `template-format.test.ts`,
  `proposals-desk-format.test.ts`, `ProposalsDesk.test.tsx`, `ProposalPage.test.tsx`, `ClientContract.test.tsx` and
  `ContractPanel.test.tsx`.

## Good to know

- The sentence beside the price takes a line to be for a number when its quantity is that number. Where no line is for either,
  where lines are for both, or where a line counts more than the smaller of the two numbers and is for neither, as a price at
  its least number does, it says nothing, and the guests above still name both. Over a quote being written, the desk then says
  which number the price list goes by, while the two differ.
- It cannot tell a line left at an earlier, lower number from one for a part of the guests, as 60 children's menus are, and a
  price by the number of guests stands in the quote as one line of 1. Of neither does it say anything.
- The AI draft of the message to a client is told the number expected, as before, and nothing of the number guaranteed.

## Going back

The pages can be taken back at any time. The API and the shared types go forward only once a version or a contract with a number
guaranteed has been saved. An older API drops that number when it reads one. A contract that names it would then no longer match the
hash it was signed under, and could be neither shown nor signed.

## Open

- The office gives the number on the deal, the enquiry, the booking and the event's own page
  ([T-1081](T-1081-guest-numbers-changed-where-they-are-read.md)). Its form names a proposal already sent as one that keeps its
  own. It says nothing of a draft, whose next version goes by the new number.
- The planner's time ribbon still prices a window by the number expected, so its figure for a price a head can differ from the
  quote's.
- The event sheet and the handoff pack print the layout's own count, which a new number does not change. They read the
  number the room is set for next.
- Each department's own acknowledgement, and a day by which the client has to say.

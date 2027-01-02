# T-NNN: a quote says what of it is VAT

- Status: In progress
- No migration and no setting to change. Nothing changes for a venue, or for its clients, until somebody there has said in Venue settings how its prices stand with VAT.
- Impact: 5. Effort: four days. Dependencies: [every page can read what of a quote is VAT](T-NNN-every-page-can-read-vat-on-a-quote.md), live for a week before this;
  [the venue on paper and its VAT](T-NNN-the-venue-on-paper-and-its-vat.md); [VAT on the price list](T-NNN-vat-on-the-price-list.md).
- Source: job 8 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): quotes and invoices
  that say what of a price is VAT.

## What changes

A venue could say how its prices stand with VAT, and its quotes did not know it. Whoever wrote one worked the VAT out by hand, or left it out.

- **The composer works it out, with not one press more.** Under the lines stands what the quote comes to: "Comes to £1,330.00, including £146.66 VAT.", or, where the
  venue's prices are before VAT, "Comes to £1,506.00: £1,330.00 and £176.00 VAT."
- **Each line says how it stands**, taken from the price on the list it came from, else from the venue's usual. One press on the word gives the five answers for that line.
- **"Everything on this quote at 20%"** is a tick that sets itself for the occasions the venue has named, says that it did, and can be cleared for one quote.
- **What was read is what is saved.** If a colleague has changed the venue's answers meanwhile, or the sum comes out otherwise, nothing is saved, every word stays, and the
  page says what the quote comes to now and what the next press takes.
- **The client reads one sentence under the total**, "VAT is included: £146.66 at 20%.", and a mark on a line that carries none. An organisation also reads the sum before VAT.
- **The next version keeps each line's VAT**, and says what changes though nobody typed it: that VAT is stated for the first time, or that the venue's way or the rate is another.
  Where VAT now comes on top of a price that had it in, or may have, it asks for that price without VAT, until each such price is another.
- **The desk and the deal say of a figure whether VAT is in it**, or that it is not stated, at a venue that is registered. Before a link is made to a version that does not state it,
  the desk says so; where the venue's prices are before VAT it asks for a new version first, with any price that already has VAT in it written without.
- **Venue settings, the price list and the composer say one thing of prices before VAT**: "Any VAT is added to the quote."
- **A price that has VAT, on a list whose usual has none, says whether it is in the figure**: "20% VAT, not in this price", or "20% VAT, included", on the price list,
  in the rate's form and where a quote's lines are picked.
- **What a rate sold at** is compared with the price list only where both are written the same way with VAT, and the Pricing desk says how many lines that leaves out.
  Beside a list before VAT that is also every line that says nothing of VAT: it was written as what the client pays.
- **A price list that is open follows a change of the venue's answer**, as the quote's total does.
- **A client who reads of two payments or more with no day yet** reads "These days are counted once your event has a date."

## What stays as it is

- **A venue that has not answered**: its composer has one line more, what the quote comes to and that VAT is not stated. Its quotes, its clients' pages and the fingerprints of its versions are what they were.
- **Everything already saved**: quotes, versions, agreements, signatures, deposits and payments.
- What a client pays is the total, on every version, so the deposit's share, what the venue holds and the deal's value read what they always read.
- Templates hold no price and no VAT.

## Rules

- No advice on tax. The page repeats the venue's own answers and says whose they are.
- Where everything is at one rate for an occasion, no line of such a quote has another VAT beside it, but for money passed on, outside VAT. Nor has a price in the list it is
  picked from, and both go by the quote's own tick where a person has set or cleared it.
- Of a venue whose usual is exempt, 0% or outside VAT, no sentence says that its prices include VAT, or are before it, but where everything on the quote is at 20%, and beside a single price that has VAT.
- Not stated is never shown as "no VAT".
- How it works inside: [deposits and signatures](../../engineering/deposits-and-signatures.md).

## Going back

By a new change that keeps what every page can read. **From the first version that has VAT nobody goes back past the release in which every page can read it**: older pages would show a
client lines that do not come to their total. The site and the API go live some minutes apart. An older page beside the newer API saves quotes as it did, but not where the
venue's prices are before VAT: there it is refused and its words stay. A newer page beside an older API writes no quote whose VAT would be lost, and says to try again in a few minutes.

## Proof

- The rule and the sum: `vat.test.ts` and `proposal.test.ts` in the shared types, `composer-vat.test.ts` on the page. The same thousand made-up quotes are worked out on both sides.
- On a real database, through the routes: `quote-vat-postgres.test.ts` (what is stored and what is refused, a quote and a changed answer in both orders and many at once, a line
  added, a version, and one quote through acceptance, agreement, deposit, payment and deal); `billing-details-postgres`, `quote-permissions-postgres`, `opportunities-postgres`, `pricing-desk-postgres`.
- On the page: `ProposalsDesk.vat.test.tsx`, `rate-vat.test.ts`, `RateVat.test.tsx`, `ProposalsDesk.test.tsx`, `proposals-desk-format.test.ts`, `quote-vat.test.ts`, `ProposalPage.test.tsx`, `PipelineDesk.test.tsx`.

## Open

- Invoices, credit notes, the schedule of payments and a VAT return are changes of their own.
- For a venue that has always written its figures with VAT in them and now says that they are before it, the composer asks for the prices without VAT. No button takes it out of one.
- The tick "Everything on this quote at 20%" is not kept with a version: the next one takes it from the event's occasion.

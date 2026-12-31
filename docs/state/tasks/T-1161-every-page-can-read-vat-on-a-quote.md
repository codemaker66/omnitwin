# T-1161: every page can read what of a quote is VAT

- Status: In progress
- No migration, no new setting. Nothing new is seen after it is live.
- Impact: 4. Effort: a day. Dependencies: T-1115 (one reader of a contract), T-1085 (the numbers a price is for).
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, credit notes and
  VAT. This is its first step.

## What changes

A client who has a quote from a venue that charges VAT cannot see today how much of it is VAT, and neither can the venue. Saying it needs
two releases: this one, in which every page can read it, and a later one, in which a venue can write it.

- **A saved version of a proposal may say what of its price is VAT**: for the quote, whether its lines are written with VAT in them, before
  it, or by a venue that is not registered; for each line, how it stands, its rate and its pence. It says it whole or not at all, and
  what does not add up is refused.
- **The client's page, its print, the preview, the contract and the desk can show it**: each line as the client pays it, a mark on what
  carries no VAT or a lower rate, and one sentence under the total, such as "VAT is included: £146.66 at 20%. Items marked “no VAT”
  carry none." They all take their words from one file.
- **A draft begun from such a version says that its VAT is left out**, and by how much the total is less for it.
- **Saving a version that brings VAT is refused** until a venue can say how it stands with VAT.

## What stays as it is

- **Every proposal there is.** A quote that says nothing about VAT looks, prints and reads as it did, and its fingerprint is the same to the
  letter, so every signature stays bound to the document it was given for.
- What a client pays is still the total, on every version. Deposits, payments and a deal's value read that and are unchanged.
- No price, price list or template changes. No page says "no VAT" of a quote that has not said how it stands.

## Going back

At any time while no version with VAT has been saved, which nothing in this release can do. **After the first one no release from before
this may run again**: it would show a client lines that do not come to their total, and it could show neither the client nor the venue
their contract, because its fingerprint would no longer match.

**Nothing may write VAT before this has been live for a week.** A client's page that was open before it shows no VAT, and its lines would not
come to the total beside Accept and Sign.

## Proof

- The two sums, against exact arithmetic for every price up to £2,000 at three rates, and what a version may hold: `vat.test.ts`,
  `vat-on-a-quote.test.ts` in the shared types. The fingerprints of older quotes are written into the second as they were before the change.
- On a real database, a version with VAT read by the client's page, the deposit, the contract, and an erasure:
  `proposal-client-page-postgres`, `deposits-postgres`, `hand-payments-postgres`, `contract-signatures-postgres`, `quote-permissions-postgres`,
  `people-erasure-documents`.
- On the pages: `quote-vat.test.ts`, `ProposalPage`, `ProposalPreviewPage`, `ClientContract`, `ContractPanel`, `ProposalsDesk` and
  `proposals-desk-format` tests. An older quote's page is held to its HTML from before the change.

## Open

- How a venue states its VAT, its price list and its quotes with VAT, the invoice and the credit note are later steps.
- For the step that first writes VAT on a quote:
  - Part hours carry their hourly price in the line's words ("2.5 hours at £120 an hour"). Where a venue prices before VAT, those words say
    so, for a line written new and for one carried over from an older version.
  - The server works out each line's VAT itself and takes no other: the shape alone does not hold a figure to its rate, because a version that
    somebody accepted has to open under any later rule of rounding.
  - The desk knows a save whose answer was lost by its words and its lines (`versionSays`); from then on by its VAT too.
  - The desk says why a save was refused, where it now says only that the version did not save.

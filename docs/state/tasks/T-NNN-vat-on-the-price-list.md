# T-NNN: VAT on the price list

- Status: In progress
- No migration and no setting to change. Every rate starts as usual, and the list of a venue that has not said it is registered for VAT looks as it did.
- Impact: 3. Effort: a day. Dependencies: [who the venue is on paper, and how its prices stand with VAT](T-NNN-the-venue-on-paper-and-its-vat.md),
  whose answers and columns it uses.
- Source: job 8 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): quotes and invoices
  that say what of a price is VAT.

## What changes

A venue could say how its prices stand with VAT, and the price list did not know it. One rate that is exempt, or at another rate, could not be told apart.

- **The list says once how its prices are written and what the usual VAT is**: "Prices include VAT, 20% unless a price says otherwise.", or "Prices are before VAT, 20% …".
  Where the usual has none in it: "Prices are exempt from VAT unless one says otherwise.", and the same for 0% and outside VAT. With the way to Venue settings
  for whoever may set it, and over the prices that a quote's lines are picked from. With prices before VAT stands what Venue settings says beside the same fact:
  no VAT is added to a quote yet, and a client pays the figures written on it.
- **A rate can have a VAT of its own.** In its form: "As usual (20%)", or 20%, 5%, 0%, exempt, outside VAT, and under it whether the rate goes with the venue's
  usual VAT or keeps its own when that changes.
- **A rate that stands otherwise says so**, in its row on the desk and beside its price in the composer's list. One that stands as usual says nothing.
- **An occasion for which the venue has everything at one rate has one sentence**: "For a wedding everything is at 20% VAT." in the composer of a wedding's
  proposal, with nothing beside a price, and "For weddings everything is at 20% VAT." on the desk and before a save that gives a rate another VAT. Nothing is
  said of an occasion that nobody has given, that is in the booker's own words, or that the venue has not named.
- **What a save does is said before it**: what the VAT was and becomes, that it is kept with the price and that quotes do not show VAT yet; and for a rate for
  particular dates, where the rate it replaces stands otherwise. A change of a rate's VAT leaves the rates that take its place on dates of their own as they are:
  those that will then stand otherwise are named, up to three and then how many more.
- **A change whose answer never came is settled by the list as it is read again**: it is there, or it is not and what was typed waits for another press.
  Another rate saved meanwhile on a slow line forgets none of it: each press gets its own word. The page knows its own press until a list settles it,
  also from another desk: a later list that has it says "Saved", and what a person's own earlier press put there is said as theirs ("Your £2,950 was saved."),
  never as saved elsewhere. Let go meanwhile, it can still arrive, and the desk says that. Another person who signs in on the same page has none of it.

## What stays as it is

- **No price and no quote changes.** A line added from a price says nothing of VAT, and an estimate comes to what it came to.
- A venue that is not registered, or has not said, is asked nothing and told nothing. What was stored for a rate is kept.
- Nobody but the venue's own commercial team reads a price or its VAT, and nobody but its administrators and managers sets one.

## Rules

- No advice on tax: no word on which rate a thing should have.
- A page opened before this saves a rate without a word of VAT, and what is stored stays.
- How it works inside: [the Pricing desk](../../engineering/pricing-desk.md#vat-on-a-rate).

## Going back

By a later change that takes the field and the words out. What was chosen stays in its column, and prices, quotes and lines are written as they always were. The site
and the API go live some minutes apart: a newer page beside an older API has no field and no word of VAT; an older page beside a newer API does not ask.

## Proof

- The words and the comparisons: `billing-details.test.ts` and `pricing.test.ts` in the shared types, `rate-vat.test.ts` on the page.
- On a real database: `rate-vat-postgres.test.ts` (who may, a page from before, two people at once, a rate that follows a suggestion, what the list and an estimate are told).
- On the page: `RateVat.test.tsx` (the three standings, a colleague's change, the usual changed under an open form, the lost answer, the composer's list).

## Open

- VAT on a quote is [a change of its own](T-NNN-vat-on-a-quote.md), and so is an invoice. The sentences about quotes above are rewritten there.

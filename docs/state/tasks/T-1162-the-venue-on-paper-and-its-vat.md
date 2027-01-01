# T-1162: who the venue is on paper, and how its prices stand with VAT

- Status: In progress
- One table and six empty columns, migration 0134. No setting to change: every venue starts with nothing written down.
- Impact: 4. Effort: three days. Dependencies: T-1115 (the venue's own terms), whose readers and writers it shares.
- Source: job 8 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): quotes and invoices
  that say what of a price is VAT.

## What changes

Nowhere could a venue write down the name and the address that belong on its invoices, or whether the prices on its list have VAT in them.

- **Venue settings has a section for it**: the name and the address on invoices, the company number, whom to ask about a bill, and VAT:
  whether the venue is registered, its number, whether its prices include VAT or are before it, the usual VAT, and the occasions where
  every item is at 20%. Its administrators and managers set it; whoever writes the venue's quotes reads it.
- **What an answer means is said before the press**, in pounds: £100.00 on the list is £120.00 with VAT, or £16.67 of it is VAT. A press that
  turns prices with VAT into prices before it is named for that.
- **What a client pays is said only as it is today**: the figures written on the quote. Beside prices before VAT stands, also for a colleague
  who can only read, that no VAT is added to a quote yet and that the figure to write is the one that the client is to pay.
- **Nothing is chosen for the venue.** Each question starts without an answer, and the page says which one is the accountant's.
- **What was typed is the person's** until it is saved or let go: Escape keeps it, another desk keeps it, Sign Out names it. A colleague's
  newer details stand beside it and the person chooses; a save whose answer never came is looked for before anything is said of it.
  Let go by Cancel, it may still go through, and a line under the details says so until something newer is read.
- **A quote's version keeps the VAT that its rows have.** No row has any yet.

## What stays as it is

- **No price, quote, agreement or deposit changes.** Venviewer adds no VAT to a quote and writes nothing about it there, and the page says so.
- The migration writes no row and fills no column. A quote that says nothing of VAT makes the version, and the hash, it made before.
- A save that sends VAT with a quote is refused, as before.
- Nothing here goes to a client's page, and no hallkeeper is shown it.

## What is kept about people

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `venue_billing_details.legal_name`, `.billing_address`, `.vat_number` | nobody where the venue is a company; where it is one person, that person | stays: the venue's own particulars. They change or empty them in Venue settings ([erasure requests](../../operations/erasure-requests.md)) |
| `venue_billing_details.bill_contact` | whoever at the venue answers for a bill, if the venue gives a person's address or number | stays, and is changed in the same place |
| `venue_billing_details.updated_by` | the administrator or manager who saved it last, by the id of their account | stays. The page reads the name from the account, and says "a former colleague" where there is none |
| `general_audit_log`, action `venue_billing.vat_changed` | who changed a VAT answer, by the id of their account | stays, as the log's other rows. It holds no name, address or number |

An erasure of a client leaves the table alone, also where the client has the owner's name, and so does the pass after 24 months.

## Rules

- No advice on tax. The page says what an answer does to a price, and whose question it is.
- Not answered is not the same as not registered, in the table, in the API and on the page.
- A VAT number is checked for the way it is written, and never called valid.
- A save made over details that were changed meanwhile is refused and shows them. Two first saves at once: one is kept, the other is told.
- How it works inside: [deposits and signatures](../../engineering/deposits-and-signatures.md).

## Going back

By a new change that keeps migration 0134, its table and its columns, with what was written in them. Venue settings then has no such section
and a version is made without looking for VAT; what was written down waits. The site and the API go live some minutes apart: a newer page beside
an older API says that the details could not be read and to try again in a few minutes; an older page never asks for them. An older API
beside the new table writes prices, quotes and lines as it always did.

## Proof

- The words and the sums: `billing-details.test.ts` and `vat.test.ts` in the shared types.
- On a real database: `billing-details-postgres.test.ts` (who may, two people at once, the trace, beside a quote being written, the VAT a version
  keeps) and `venue-billing-table-postgres.test.ts` (what the tables refuse by themselves). The migration's own words, for a database
  that has it already: `venue-billing-migration.test.ts`. An erasure and the 24-month pass: `people-erasure-postgres.test.ts`.
- On the page: `billing-details-form.test.ts`, `BillingDetailsSettings.test.tsx`, `VenueSettings.test.tsx`.

## Open

- VAT [on the price list](T-NNN-vat-on-the-price-list.md), [on a quote](T-NNN-vat-on-a-quote.md) and on an invoice are changes of their own, on this ground. The page's words about quotes are rewritten with the second.
- The venue's own particulars, and its accountant's answers, are the venue's to give.

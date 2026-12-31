# T-947: a rate for particular dates replaces only its own charge

- Status: In review
- In the pull request that adds this file. Shared types, server and web. One migration that only adds: `0141_dated_rate_replaces.sql`. No new setting.
- Impact: 5. Effort: days. Dependencies: none.
- Note that describes it: [the Pricing desk](../../engineering/pricing-desk.md), "A rate for particular dates".

An evening can be several charges: say a hire of £2,400 and a cleaning of £300, both made up for this page. A rate for one date, "Evening hire, Hogmanay" at £4,000, took the
place of both, because a dated rate stood in for every rate of its room, its time and its way of charging. The cleaning was gone from the
estimate, the price list, the templates and the desk's own preview, and nothing said so.

## What the venue can do now

- **Say which charge a dated rate is for.** Once a rate has dates, its form asks "Which charge does it take the place of?" and lists each charge
  with its price, and "None: it is added on these dates". The quote for that evening then reads £4,000 for the hire and £300 for the cleaning.
- **Say nothing where there is nothing to say.** A rate that can stand in for one charge only has it chosen already, and the form says so. With several, nobody
  chooses for the person, and the rate is saved once they have.
- **Read before saving** what the rate takes the place of, on which dates, and what is charged as well.
- **Find the rates that nobody has told yet.** The price list says "It takes the place of 2 charges: Evening hire and Evening cleaning. Say which one it is
  for." with a press that opens the rate at the question. A rate whose charge has left the list says that instead, for the dates on which it is so.
- **See it on the rate itself**, in its history ("It now takes the place of Evening hire."), and before a charge is retired: which rates were made for it.

A rate added from a suggestion is for the rate that the suggestion is about. Nobody is asked.

## The rule it keeps

No price moves because of this release. A rate of which nobody has said goes by the rule as it was. The migration writes down only what is certain: where
a dated rate has one rate for more dates in its group, there on every one of its dates, it was made for that one, and the money is the same before and after.
Everything else stays empty and is asked about.

Where the charge that a rate names is not there on a date (retired, not in use, its period over, moved to another room or time), the rate goes on that date as if
nobody had said. So it is never charged on top of the everyday rate that came after, and never loses its own line.

A quote, a proposal and a template keep lines of their own. None of them changes.

## When it goes wrong

- The charge is retired by a colleague while somebody names it: nothing is saved, the page says that it has been retired and reads the list again, and the
  choice is made anew. The other way round it is retired, and the list asks.
- Two people say different things of one rate: the second is shown what the first saved, beside their own choice.
- The answer never comes, or the press comes twice: the rate is saved once. The next press finds it as the person's own.
- The room, the time or the dates are changed so that a choice no longer fits: it is taken back, the form says why, and no other is chosen in its place.
- A page from before this release says nothing of it. A new rate is then one of which nobody has said, and a change to another field leaves what is kept.
- This page beside a server from before asks nothing, says nothing of it, and sends nothing that the server does not know.
- A later change to the charge that a rate names is never refused.

## Held by

- `pricing-desk.test.ts` and `pricing.test.ts` in the types: each answer, the charge that is gone, and the shared rule against the same rule written out a second time, over random price lists.
- `dated-rate-parity.test.ts`, in the API and in the web app, on one file of price lists worked out by a third program: the estimate, the price
  list of a proposal, a template and the desk's own words give the same rates and the same pence.
- On a real database: `dated-rate-replaces-migration-postgres.test.ts` (which rates are written, every price of two years before and after, quotes, proposals and templates untouched, the release before still reading and writing, what
  the table refuses) and `dated-rate-replaces-postgres.test.ts` (each refusal in words, two people at once, a page from before, the suggestion, the history).
  `pricing-desk-postgres.test.ts`: the suggestions judge the rates that stand.
- `rate-replaces-format.test.ts`, `DatedRateQuestion.test.tsx`, `pricing-desk-format.test.ts` and `pricing-replaces.test.ts` in the web app.

## Left as it is

- A rate for as many dates as another is charged beside it, as before.
- A template does not mention a rate that is added on the day and that it does not hold.
- The desk asks about dates still to come, and of rates in use. A paused rate can be saved before anybody has said.
- Suggestions change no price, and are worked out as they were.

## Going back

By a new change that takes the code out and keeps migration 0141's file, its journal entry and the two columns: a build whose journal lacks a
migration that the database has is refused before it starts. Every dated rate then goes by the old rule again, and what was said stays on record. Before that, an
evening's price is worth a look where somebody chose one of several charges, or "None".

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
- **Be asked, and never answered for.** The form chooses nothing, also where there is one charge alone: the hire that a rate is for may not be on the list yet.
  The rate is saved once somebody has said.
- **See a sum that would be charged twice.** What was said of a rate was said of the charges then on the list. When an everyday hire is put on it later, its form names, before
  Save, each rate for particular dates that is charged as well as it, and why ("it takes the place of “Evening cleaning”, not of this one"). Its panel says the same afterwards.
- **See a charge that would be left off.** A year's hire typed before the cleaning takes the cleaning's place all year, since nobody was asked. Whoever types the
  cleaning reads before Save which rate does so and on which dates, its panel says it, and the list asks what that rate is for.
- **See how far a rate reaches that nobody has told.** An evening made for that year's hire keeps the cleaning off too. Its form and its panel say so, with the cleaning's
  price and the rate that has to be told: "“Evening hire 2027” keeps “Evening cleaning” (£300) off these dates, and this rate with it." The cleaning's panel and the list say it as well.
- **See what comes on top because it is charged another way.** A rate by the head, for another time of day or for every room takes no hire's place. The form says so once:
  "“Evening hire” (£2,400) is charged as well: it is charged another way."
- **Read the same under Admin.** Room Hire Pricing says the same lines of the same change, waits until the venue's rates have been read, and asks before a rule is deleted, naming
  the rates that were made for it. It says that only the venue's own managers and administrators can say what a rate is for, and leads there only somebody of that venue.
- **Read before saving** what the rate takes the place of, on which dates, and what is charged as well.
- **Find the rates that nobody has told yet.** The price list says "It takes the place of 2 charges: Evening hire (£2,400) and Evening cleaning (£300). Say which one it is
  for." with a press that opens the rate at the question. A rate whose charge has left the list says that instead, for the dates on which it is so.
- **See it on the rate itself**, in its history ("It now takes the place of Evening hire."), and before a charge is retired, paused, moved or deleted: which rates were made for it, and which other charges those keep off their dates
  until somebody says what they are for now ("Until somebody says, it keeps “Evening cleaning” (£300) off its dates.").

A rate added from a suggestion is for the rate that the suggestion is about. Nobody is asked.

## The rule it keeps

A rate that names a charge takes the place of that charge, and of no other: a cleaning that only shares an everyday rate's place with the hire goes on being charged.

No price moves because of this release. A rate of which nobody has said goes by the rule as it was. The migration writes no answer, also where only one charge could
be meant: an answer that nobody gave would stand as if it had been given, and be charged on top of a hire that comes onto the list later. Every rate stays empty, and
the list asks once there are several charges that it could be for.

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
- Under Admin the venue's rates are still being read, or could not be read: the form says so, saving and deleting wait, and a press reads them again. What was typed stays.

## Held by

- `pricing-desk.test.ts` and `pricing.test.ts` in the types: each answer, the charge that is gone, and the shared rule against the same rule written out a second time, over random price lists.
- `dated-rate-parity.test.ts`, in the API and in the web app, on one file of price lists worked out by a third program: the estimate, the price
  list of a proposal, a template and the desk's own words give the same rates and the same pence.
- On a real database: `dated-rate-replaces-migration-postgres.test.ts` (that nothing is said of any rate, every price of two years before and after, quotes, proposals and templates untouched, the release before still reading and writing, what
  the table refuses) and `dated-rate-replaces-postgres.test.ts` (each refusal in words, two people at once, a page from before, the suggestion, the history).
  `pricing-desk-postgres.test.ts`: the suggestions judge the rates that stand.
- `rate-replaces-format.test.ts`, `DatedRateQuestion.test.tsx`, `pricing-desk-format.test.ts` and `pricing-replaces.test.ts` in the web app.
- `rate-answers-hold.test.ts`: over 800 random price lists, every answer that was given holds, and no charge is off a quote or on it twice without the page naming it.
- `rate-changes.ts`, one table of changes that the form on the desk and the one under Admin (`AdminPanel.test.tsx`) have to say the same lines of.

## Left as it is

- A rate for as many dates as another is charged beside it, as before.
- A charge that a rate nobody has told keeps off stays off until that rate is told. The page says so and changes nothing by itself.
- A template does not mention a rate that is added on the day and that it does not hold.
- The desk asks about dates still to come, and of rates in use. A paused rate can be saved before anybody has said.
- Suggestions change no price, and are worked out as they were.

## Going back

By a new change that takes the code out and keeps migration 0141's file, its journal entry and the two columns: a build whose journal lacks a
migration that the database has is refused before it starts. Every dated rate then goes by the old rule again, and what was said stays on record. Before that, an
evening's price is worth a look where somebody chose one of several charges, or "None".

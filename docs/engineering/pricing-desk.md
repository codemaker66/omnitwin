# The Pricing desk and its suggestions

**Read this when:** changing who sets prices, how a rate applies on a date, the
Pricing desk (`/dashboard?view=pricing`), or the pricing suggestions.

## Who does what

| Role | Price list and who changed each rate | Edit, retire, bring back | Suggestions |
| --- | --- | --- | --- |
| admin, manager (`PRICING_WRITE_ROLES` in `@omnitwin/types`) | yes | yes | yes |
| staff, sales | yes | no; the desk names who can | no |
| hallkeeper, planner, client, caterer | no (prices are not shown to the floor, goal 18 decision 6b) | no | no |

Routes: `GET /venues/:venueId/pricing-desk` (`canManageCommercial`),
`GET .../pricing-desk/advice` and the dismissals (`canWritePricing`). Rates are
written only through `/venues/:venueId/pricing`; every write is recorded in
`general_audit_log` in its own transaction (`services/pricing-rule-audit.ts`),
with `followedAdvice` in the metadata when a suggestion was followed.

A change to a rate is held to what the person saw of it. `PATCH .../pricing/:id`
takes `seen`: the fields it changes and what each is read with, as the list
showed them (`pricingRuleFieldsToSay` in `packages/types/src/pricing.ts`: a price
with how it is charged, one end of a time or of a period with the other). A field
that is by then neither what was seen nor what is being set is a colleague's: the
answer is 409 `PRICING_RULE_CHANGED_SINCE_SEEN` with those fields and the rate as
it stands, and nothing is written. A colleague's other end of a time or of a
period stays theirs, unless the two no longer go together. The form keeps what was
typed. A field that both changed has the saved value beside it; any other that
stood in the way is said in words (`rateNotSavedWords` in `pricing-unsaved.ts`).
What is beside it is always what is saved now, also after a second refusal. A
second press saves over what has by then been seen. A change without `seen`, from
a page opened before this, is written as it always was.

The form holds a least number of guests and a least number of hours apart, so that
one is never read as the other. It shows and sends only the one that goes with how
the rate is charged (`shownChanges`). One typed for a way of charging that a
colleague has changed since is left out, and the desk says so with the number: in
the refusal, or in the form where the list was read again before anything was
refused (`chargedSinceWords`). There the form also says that a price typed for
another way of charging is now read as this one.

Reading a price is never public (Blake, 17 October 2026: suggestions are advice,
never automatic and never exposed; a visitor is asked to enquire for a quote).
`GET /venues/:venueId/pricing`, `GET .../pricing/:id`, `POST .../pricing/estimate`
and `GET /enquiries/:id/quote` all need a sign-in and `canManageCommercial` for
the venue: signed out is 401; a client, an enquirer, a planner, the hallkeeper or
another venue's team is 403, with no rule, amount or date in the body (the
`/pricing` routes refuse before any lookup; the quote first finds the enquiry to
learn its venue). Allowed answers carry `Cache-Control: private, no-store`.
A dated rate saved from a suggestion is an ordinary active rule, so this gate is
what keeps a venue's high-demand dates and raised prices to its own team. A price
a client may one day see would be a separate projection that leaves out dated
and suggested rates, not these routes.

## A rate for particular dates

Rules stack: each applicable rule adds a line. A rate for particular dates
(for example one saved from a suggestion for Saturday 12 June 2027) **takes the
place of one charge** on those dates, the one it was made for: a price for one
evening's hire leaves the cleaning of that evening on its own line. It says which
in `replaces`, in one of three ways:

| `replaces` | What it does on its dates |
| --- | --- |
| `{ kind: "rate", ruleId }` | takes the place of that charge, and of no other |
| `{ kind: "none" }` | takes no charge's place; it is added |
| `null` | nobody has said: it takes the place of every rate for more dates of its room, its time of day and its way of charging, as every dated rate did before T-947 |

- **A charge that is not there on a date** (retired, not in use, its period over,
  or moved to another room or time) is nobody's then. A rate that names it goes on
  that date as `null` does, so it is never charged on top of the everyday rate that
  came after, and never loses its own line.
- **A charge has a place on the quote, and a rate that names a charge takes the
  place of that one.** It is worked out from the rates for the most dates to those
  for the fewest. A rate for one evening, made for June's, takes June's place,
  which June's had from the hire; whoever else has a place of the hire's keeps it.
  Where the charge that is named has given its place away by then, the rate takes
  it from whoever has it now. Rates for as many dates as each other do not see each
  other: two that name the same charge are both charged in its place.
- **One function decides it**, `chargePlaces` in
  `packages/types/src/pricing-desk.ts`; `standingRates`, `rateReplacements` and
  `chargesOf` read its answer. They are read by the API calculator
  (`services/price-calculator.ts`), the proposals price list
  (`proposals/price-list-format.ts`), the quote templates and the desk's
  consequence lines. The two `dated-rate-parity` tests hold the API and the web app
  to one file of price lists, to the penny.
- **What it may name** is `whyRateCannotReplace`, for the route and the form alike:
  a rate on the same venue's list, for the same room, time and way of charging, for
  more dates than it, and for one of its dates at least. The route answers 409
  `RATE_CANNOT_REPLACE` with the reason in words. It is asked when a rate names a
  charge and not again: a later change to the charge is never refused, and the
  desk asks instead.
- **In the database** (migration 0141) it is two columns, `replaces_kind` and
  `replaces_rule_id`. A check keeps them from contradicting each other, and the key
  holds the venue too, so another venue's rate cannot be named. Only
  `services/rate-replaces.ts` turns the columns into the one value and back. The
  migration left every rate `null`: no price moved, and no answer stands that
  nobody gave.
- **A write that leaves `replaces` out** changes nothing that is stored. A new rate
  that leaves it out is `null`, unless it was added from a suggestion: then the
  route writes the rate the suggestion is about, where it still fits.

On the desk, a rate with dates is asked "Which charge does it take the place of?"
once there is a charge that it could stand in for on its dates to come
(`replacesQuestion` in `pricing/rate-replaces-format.ts`). Nothing is chosen for the
person, also where there is one charge alone, and the rate cannot be saved until
they have said. A choice that no longer fits, because the
room, the time or the dates were changed, is taken back with the reason, and no
other is put in its place. The price list says of a rate in use that nobody has
said which of several charges it is for, or that its charge is not on the list on
its dates, with a press that opens the form at the question (`sayWhichWords`).
Beside a server that says nothing of `replaces`, nothing is asked and nothing said.

An answer is about the charges that were on the list when it was given. A charge
that comes later, or comes back, is charged beside every rate for fewer dates that
was told it is for another charge, or for none. So the form of any rate names those
before Save, with the reason, and the panels of both say it afterwards
(`madeForOthersLines`, `besideOthersWords`). It is for a person to say whether the
two sums belong together.

The other way round, a rate that nobody has told takes the place of a charge that
comes later: a year's hire typed first leaves a cleaning for every date off that
year. The form of the charge names such rates before Save, and its panel afterwards
(`leftOffLines`); the list asks about a rate that stands in for a single charge
where that charge was added after it, or at the same moment.

**Such a rate reaches further than itself.** With an old cleaning for every date,
a year's hire that nobody has told keeps the cleaning off all year, and an evening
made for that year's hire keeps it off too, though somebody said what the evening
is for. Nothing is charged twice, and nothing is put right behind anybody's back:
the evening's form and panel name the charge that is off, with its price, and the
rate that has to be told (`keepsOffLines`, from `keptOff`), the charge's panel says
it, and the list asks of the year's hire. Under the question the form says that any
other charge stays only where that is so for every choice (`othersStay`).

A change that leaves a rate without the charge it was made for names that rate
first (`leavesAskingLines`). A rate with dates also names, once, the charges that
it cannot take the place of and that come beside it: charged another way, for
another time of day, or for one room or every room (`chargedAnywayLines`). Of
several rates the same is said in one sentence, with at most four names.

Room Hire Pricing under Admin is a second form that saves rates. It sets no dates
and cannot say what a rate is for. It gives the same lines before its press, and
the two are held to one table of changes
(`pricing/__tests__/rate-changes.ts`). It waits until the venue's rates have been
read, and asks before it deletes, naming the rates made for the one that goes.
Which charge a rate is for, only the venue's own managers and administrators can
say: the Pricing desk shows a person their own venue alone. So the form says who
can, and has a link for an account of that venue only. Both forms keep the lines
in a place that a screen reader reads out as they come (`pricing/SpokenLines.tsx`);
Save does not read them again.

A set-aside rate's day and month adjustments (`dayOfWeekModifiers`,
`seasonalModifiers`) go with it. Suggestions are worked out on a rate's price
before its adjustments, so a rate added from a suggestion carries the same
adjustments as the rate it is based on; otherwise a "raise" on an adjusted
Saturday could charge less than today. The desk does not edit adjustments; it
shows them on the rate and the suggestion, and the consequence line says when a
dated rate typed in by hand does not carry them.

## How a suggestion is worked out

`packages/api/src/services/pricing-advice.ts` is pure (no database, no clock);
`services/pricing-desk-data.ts` reads the venue's own bookings, booking history,
enquiries and accepted quote lines, without seed fixtures. The method follows
`docs/research/r6-revenue-management.md`. Each room, date and rate (its time of
day mapped to morning, afternoon and evening, the evening running to 06:00) is
judged from these signals, each with its records:

- **2nd option or joint options** on the date: demand the 1st option displaces
  (+8%, +4% for each further party, up to +16%), weighted by the venue's own
  hold-to-confirmed rate once five or more holds have been decided.
- **Enquiries naming the date** that have not become a booking (+5% for two or
  more for the room; +3% for three or more across the venue).
- **Season**: the same weekday in the same month (else season) in the venue's
  own record, Cornell's bands: at least 80% sold +10%, 65% +5%, below 20% −5%.
  Needs six comparable dates.
- **Pace**: the month's dates held or confirmed now, against the same month a
  year ago at the same distance out (holds counted by the hold-to-confirmed
  rate); ±5%. Needs the book to have been kept a year ago.
- **Enquiry pace** for the room and month, against last year at this point; ±3%.
- **Close-in pickup** (within 90 days, nothing pencilled): how often comparable
  dates still free this far out were then booked; below 20% −5%, 60% or more +3%.
- **Last year's rate**: accepted quote lines from the room's rate in the same
  month last year, at least two; +4% when they sold 5% or more above today's rate.
  A line counts only where its price is written as the list's are now, with VAT in
  it or before it (`writtenAsTheList`), and the desk says how many that leaves out.
  A quote that says nothing of VAT is taken as the list is, until the venue changes
  how its prices are written: then nobody can tell.

The change is capped at +25% and −10%. A figure needs a baseline signal (one of
the history signals above) and at least five records; otherwise the desk says
"Too little history to suggest a change", and lists the facts only where a 2nd
option or pressing enquiries would have asked for a figure. The range narrows
from about ±8% on a thin record to ±2% on thirty records, and a change inside its
own range is left alone. Figures round to the steps a rate card uses (£50 above
£1,000, £10 above £200, £1 above £20).

A suggestion never changes a price. Accepting it opens the rate form filled in
(a rate for that date, or the date's own rate when it already has one); a person
saves it. Dismissals are kept in `general_audit_log` (`pricing_advice.dismissed`,
`pricing_advice.restored`; the newest decision on a key stands), so no migration.

## Competitor prices

`services/competitor-prices.ts` is an interface for a licensed feed (Blake,
17 October 2026: provider still being researched). It has no implementation, no
caller and no network access, and a test keeps it that way. Competitor prices
must never set or change a price automatically (UK CMA guidance on pricing
algorithms; Competition Act 1998, Chapter I). If a feed is added, show its
figures to a person as context with their provenance; do not feed them into
`computePricingAdvice`.

## The competitor watch

Blake approved the competitor-watch proposal on 17 October 2026: a dated
notebook beside the price list, gathered by people, never a pricing input.
Migration 0097, `services/competitor-watch-data.ts`,
`routes/competitor-watch.ts`, `services/page-check.ts`; the shared contract and
the rules are in `packages/types/src/competitor-watch.ts`.

| Who | Reads | Writes |
| --- | --- | --- |
| admin, manager (`canWritePricing`) | the set, captures, losses, page checks, the market context | everything below |
| the commercial team (`canManageCommercial`) | the set's names only (`GET .../names`), to say who won a lost deal | who won, through Mark lost |
| everyone else, and every other venue | nothing | nothing |

- **The set** (`competitor_venues`): name, website, the page with their
  prices, primary or secondary, a required reason, a review date six months
  out ("Review due" on the day). At most twelve. Removing one keeps it, its
  captures and its lost deals, with who removed it. "Start from the suggested
  set" loads the ten Blake approved (`SUGGESTED_COMPETITOR_SET`) into an empty
  set, for Trades Hall only; the figures the proposal saw are not carried, so
  every price in the watch is one the office captured.
- **Captures** (`competitor_price_captures`), append-only: a trigger refuses
  any edit or delete, except marking a source gone, once. A newer capture
  names the one it replaces (same competitor and venue, by key; one
  replacement each). The source must be the venue's own page (on its website)
  or its brochure; listing sites and marketplaces (`LISTING_SITE_HOSTS`) are
  refused with the reason. A screenshot or brochure goes up through the
  existing upload path (`context: "competitor_watch"`, the competitor's id,
  setters only); uploads answer 503 where storage is not configured, and the
  figure can be saved without one. States (`captureFreshness`): Current (90
  days or less, its year not passed, the page not changed since), Check due
  (90 to 180 days, or the page changed since), Stale (over 180 days or its
  year passed), Source gone, Unverified (the page gave no year).
- **Who won a lost deal** (`competitor_losses`) rides the existing reason:
  `PATCH /opportunities/:id` with `stage: "lost"` takes optional `lostTo` (a
  venue in the set, or another by name, and any figure the client gave) and
  writes the deal, its stage move and the loss in one transaction. A client's
  figure appears only on that deal's timeline, labelled "Client's figure,
  unverified"; the watch shows a competitor's lost deals and their reasons,
  never the figure.
- **Market context** (`GET .../context?year=`): the Current captures for the
  suggestion's year, primary first then by name, at most six, with how many
  more and how many are due a check. Never averaged, ranked, converted between
  bases or offered to match. The card in the suggestion panel stays closed
  until asked and says "Context only. Not used to set the suggestion."
  `pricing-advice.ts`, `pricing-desk-data.ts` and `routes/pricing-desk.ts`
  name none of the watch (`competitor-watch-boundary.test.ts`), and
  `competitor-watch-postgres.test.ts` proves the suggestions identical with and
  without captures, a lost deal and a page change.
- **The page check**: only for a page a person has recorded as allowed (they
  read the terms and robots.txt; who and when are kept), on the venue's own
  website, over https. It reads robots.txt first (RFC 9309, product token
  `VenviewerPageCheck`) and obeys it, names itself by its user agent, connects
  only to public addresses (checked at connection time), reads at most 2 MB
  in ten seconds, keeps only a SHA-256 of the page's main text and the date
  (`competitor_page_checks`), never parses a price and cannot write a capture.
  At most weekly per page; four weeks' rest after 401, 403 or 429. A changed
  page shows "Page changed: re-capture" until someone records a newer figure
  or says it was no real change. Changing the website or the page turns the
  check off until it is allowed again.
- **Running it**: the office's "Check the pages now"
  (`POST .../page-checks`), or `POST /admin/competitor-watch/page-checks` for
  every venue's due pages, as a platform administrator or with
  `COMPETITOR_WATCH_CRON_TOKEN` (its own secret; 32+ characters). The
  workflow `.github/workflows/competitor-page-check.yml` is manual only; its
  weekly schedule stays commented out until Blake approves it. Its public
  summary carries counts only.

Not built from the proposal: segments and capacities per competitor, a
cross-shop evidence field, a retention pass that drops evidence files after
24 months, and the twice-yearly review against the lost-enquiry log as a
report. Competition counsel should read the proposal's sections 4.3, 4.4 and
5.4 before launch (its own recommendation).

## Checks

- Maths: `pnpm --filter @omnitwin/api exec vitest run src/__tests__/pricing-advice.test.ts`
- Access: `src/__tests__/pricing-desk-routes.test.ts`, and for reading a price
  `src/__tests__/pricing-rules-read-guard.test.ts`; on Postgres,
  `src/__tests__/pricing-desk-postgres.test.ts` with
  `VENVIEWER_ROUTE_TEST_DATABASE_URL` naming a loopback
  `venviewer_route_atomicity_test`.
- Dated rates: `src/__tests__/price-calculator.test.ts`,
  `packages/types/src/__tests__/pricing-desk.test.ts`,
  `packages/web/src/components/dashboard/proposals/__tests__/price-list-format.test.ts`.
- Desk: `packages/web/src/components/dashboard/pricing/__tests__/`.
- The competitor watch: `packages/types/src/__tests__/competitor-watch.test.ts`;
  in the API `page-check.test.ts` (network faked), `competitor-watch-routes.test.ts`,
  `competitor-watch-boundary.test.ts`, and on Postgres (the migration's own SQL)
  `competitor-watch-postgres.test.ts` with `VENVIEWER_ROUTE_TEST_DATABASE_URL`;
  who won a lost deal in `packages/web/src/components/dashboard/__tests__/PipelineDesk.test.tsx`.

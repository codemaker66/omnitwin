# T-927: a price is one figure everywhere (API)

- Status: built on its branch, brought up to date with master `3216a3f3f`; draft pull request, with a second round
  of fixes after an independent review on 21 December; not yet merged or deployed.
- Impact and effort: not set.
- Dependencies: T-924.
- Source: a review of the money paths, each point checked again against the code on 19 and 20 December 2026, and an
  independent review of this branch on 21 December 2026.

## What changes

- **The estimate gives the price list's figure.** The estimate the planner's ribbon and the enquiry desk show applied
  one rate's day or month uplift to the whole event, and where two rates carried different uplifts the one listed last
  won. Hall hire of 2,400 pounds at 25 percent more on Saturdays with dinner at 65 pounds a head for 120 came to
  12,750 pounds; the proposal's price list gives 10,800. Each rate's uplift (day times month) now raises that rate's
  own unit price, rounded to the penny (a half penny to the even penny), before it is multiplied by the guests or the
  hours, as the price list works it. A tier's price is read to two decimal places first, as the price list reads it.
  The figure no longer depends on the order of the rates. Each line is what its rate costs on the date and the lines
  add up to the total. The planner's ribbon reads the total, the currency and whether there are lines, and is
  unchanged. Stored quotes and proposals are not recomputed.
- **A rate is judged with its uplift on.** A rate whose line came to nothing before its uplift was dropped, so 1p an
  hour for half an hour, doubled on a Saturday, was left out instead of charged a penny. It is now charged; one that
  still comes to nothing earns no line.
- **The estimate charges no price the price list cannot read.** The price list reads seven figures of pounds. A rate
  or tier held at ten million pounds or more (only a price stored before the limits below can be one) was charged by
  the estimate and left out by the list; the estimate now leaves it out too. It is not yet named in the estimate's
  answer.
- **A cheaper day is a reduction.** The estimate's adjustments called a lower price on a day of the week a surcharge;
  it is now that day's reduction. The figures are unchanged.
- **An estimate is a pound figure.** It took its currency from the venue's first rate, of any room, and added every
  rate whatever its currency. It is now worked and labelled in pounds; a rate held in another currency is never added,
  and the answer names it (`otherCurrencyRates` in the shared estimate contract). No screen can make such a rate; only
  a direct call to the API could, before the next point.
- **A rate is saved only as its record can hold it.** The pricing-rule routes took any amount and any three-letter
  currency; an amount past what the record holds was answered as a server error. The routes now use the shared rule
  contract: pounds only, an amount of at most 1,000,000 pounds in whole pence, at most 168 least hours and 10,000 least
  guests. A tier's price is held to the same as the rate's own amount. A write past them is answered 400 with the field
  and the reason in plain words, and nothing is written. A change that sends no currency leaves the stored currency as
  it is. Nothing stored is changed.
- **A suggestion accepted twice adds one rate.** Accepting a Pricing desk suggestion a second time, by a second press,
  another tab or a colleague at the same moment, added a second dated rate and both were charged. The second now waits
  for the first and is answered with the rate already on the list (200); one that asks for anything else, such as a
  different price, is refused (409) with the standing rate named. A suggestion whose rate was retired can be followed
  again. The Undo of a retired rate is refused (409), naming the rate that stands, while another rate from the same
  suggestion is on the list, and two Undos at once bring back one rate. Rates that follow no suggestion are unchanged.
  This covers adding a rate from a suggestion; a suggestion that changes an existing rate is an ordinary change, and
  the later of two such changes stands. No migration: the link is the rate's own record of being added.
- **An id is one id however its letters are cased.** The pricing-rule routes compared venue and room ids as text, so
  the same venue spelt in capitals was held under a second lock, a room spelt in capitals made a repeat look like a
  different rate, and an estimate for it left out the room's rates. The routes now take ids in lower case, as
  PostgreSQL writes them. The quote routes now refuse a quote named as its own successor however its id is spelt (422),
  where a successor id in capitals reached the database's check and gave a server error.
- **A replaced quote says why it stays replaced.** A move out of a superseded quote was already refused (422), since
  the database keeps a replaced quote's link to its successor only while it stays replaced; the refusal named the
  person's role as the reason. It now says "This quote cannot change status because another quote replaced it." Venue
  administrators keep every move they had, including putting an issued, declined or expired quote back to draft,
  changing it and deleting it.
- **A deal is saved in pounds only.** The database already keeps deals in pounds (migration 0034), so a deal in another
  currency reached it and was answered as a server error. The deal routes now refuse it first with "Deals are in
  pounds (GBP). No other currency can be saved."; a change that sends no currency leaves the stored one as it is. The
  open pipeline value and each stage's value also sum pound deals only, a second guard that a migrated database never
  needs.
- **The signed contract's rules are held by tests.** The document form and hash domain, the consent words, the limits,
  the strict fields of a signature and what the client and the venue are each shown now each have a test
  (`packages/types/src/__tests__/contracts.test.ts`). The module itself is unchanged.
- **Both packages' checks run when the shared table of price cases changes.** The web app's price-list test reads the
  API's table of cases, so the table is listed with the files whose change runs every job.

## Checked

Run on this computer before the merge with master, each new test first on the unfixed code and then with the fix:
the estimate's currency (engine: 6 failed, then 50 passed; the estimate route on PostgreSQL: the new case failed,
then the suite's 9 passed; the shared contract: 2 failed, then 89 passed), the estimate's uplift (the shared table
through the estimate: 7 of 8 failed, then 8 passed; the engine: 5 failed, then 57 passed; the same table through the
unchanged price list: 7 passed), and the rule limits (shared contract: 3 failed, then 92 passed; routes on PostgreSQL:
2 failed with server errors, then the suite's 13 passed).

The second acceptance of one suggestion was run on the unfixed code and its 3 new cases failed (6,300 pounds where
3,150 was expected, twice, and 201 where 409 was expected). The run of the replaced quote's words on the unfixed code
did not run any case: the suite's set-up timed out and all 43 cases were skipped. Later, with the old words planted
back into the fixed code, both wording cases failed and the suite's other 41 passed; the file was then put back. No
run on this computer has shown the second-acceptance cases or the wording cases passing with the fix in place.

After the merge with master `e8c6dd003`: the shared types built and typechecked; the contract tests (25) and the
pricing contract tests (92) passed; the API typechecked. Lint found one error in a test's type, fixed in its own commit.

Planted faults, each put back afterwards: adding a rate in another currency to the estimate (4 cases of the engine's
tests failed), taking the estimate's currency from the first rate (4 failed), and the replaced quote's refusal naming
the role again (2 PostgreSQL cases failed).

In the pull request's own checks at `b2e200a1b` (after the merge with master `3216a3f3f`, before the review round):
typecheck and lint passed; the API suites with PostgreSQL passed, among them the pricing desk (18 cases, the second
acceptance's included), opportunities (18), the pipeline (31) and rule restore (10); quote permissions passed on the
migrated database (43, the replaced quote's words included); the engine (57), the shared table through the estimate
(8) and through the price list (7), and the types tests for pricing (92), contracts (25) and the commercial spine (9)
passed. The scope rule's own test failed on the two new lines that read the shared table across packages; that is
fixed in the review round.

Not run on this computer: anything after the merge with master `3216a3f3f`, and every test of the review round of
21 December (Undo, ids in capitals, whole pence, tier limits, the penny after an uplift, prices the list cannot read,
the reduction's name, a quote as its own successor, the deal routes' currency refusal, the shared-table scope rule).
They are left to the pull request's own runs: typecheck and lint of every package, the full API, types and web suites,
the PostgreSQL suites (pricing desk, quote permissions on the migrated database, opportunities, pipeline), and the
scope rule's own tests. The planted faults not yet run are listed in the pull request.

The enquiry desk has its own quote route (`GET /enquiries/:id/quote`), and no test gave that route a rate held in
another currency: handing every rate to the estimate as pounds in that route alone would have passed every test. A
case on PostgreSQL now gives it one: `packages/api/src/__tests__/enquiries-acknowledgement-postgres.test.ts`, "gives
an enquiry's quote in pounds on a price list that holds a rate in another currency: that rate is never added, and is
named". It has not run on this computer, with that fault planted or without it: no test PostgreSQL was running here.
Lint passed on the file. It is left to the pull request's own runs.

A planted-fault run on hosted runners, on the tree before that case and before the change below, caught 30 of 32
planted faults. The two that were not caught were gaps in the tests, not in the code: the enquiry desk's route above,
and the pricing desk's two cases about an id spelt in capitals. Those two cases built the venue's and the room's ids
from digits only, so the id "in capitals" was the same text and neither case could fail. The two ids now hold
letters (`packages/api/src/__tests__/pricing-desk-postgres.test.ts`). Whether each gap is now closed is shown by a
second planted-fault run on the final tree; its result is in the pull request.

## Open

- A dated rate replaces every everyday rate for its room, time and way of charging. Replacing only its own charge
  needs a column naming the charge it replaces: its own pull request, with a migration.
- A suggestion that changes an existing rate is an ordinary change: two people choosing different prices both
  succeed and the later stands. Guarding it would refuse a change made on a rate that has changed since it was read.
- A price a head of 65.55 pounds raised by 10 percent is exactly 72.105 pounds, which rounds to the even penny as
  72.10; both the estimate and the price list multiply in binary floating point and give 72.11. Fixing it needs the
  same exact decimal step in both, and the price list belongs to the web app.
- When the guest count or the date is missing, the enquiry desk's estimate prices the first tier and today's
  uplifts, while the price list leaves a tier out and applies no uplift. The two agree only when both are given.
- The estimate and the price list agree to the penny for whole hours only: the estimate scales a part hour, the price
  list holds no times, and a quote line takes a whole quantity.
- The estimate leaves out a price the price list cannot read without naming it.
- The pipeline's figures leave a deal in another currency out but do not name how many were left out.
- A repeat withdrawal of a deposit request does not retry closing a payment page the provider left open, and client
  share links have no revoke or expiry yet: both wait for open pull requests that change the same routes; the second
  is a feature to build.
- Two questions wait for a decision: which record means "the client accepted this quote" (the Pricing desk's
  last-year signal reads it), and how a refund that fails after it was reported is tracked before deposits leave
  test mode.

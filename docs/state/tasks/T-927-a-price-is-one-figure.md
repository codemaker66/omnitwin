# T-927: a price is one figure everywhere (API)

- Status: built on its branch, brought up to date with master `3216a3f3f`; draft pull request; not yet merged or
  deployed.
- Impact and effort: not set.
- Dependencies: T-924.
- Source: a review of the money paths, each point checked again against the code on 19 and 20 December 2026.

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
- **An estimate is a pound figure.** It took its currency from the venue's first rate, of any room, and added every
  rate whatever its currency. It is now worked and labelled in pounds; a rate held in another currency is never added,
  and the answer names it (`otherCurrencyRates` in the shared estimate contract). No screen can make such a rate; only
  a direct call to the API could, before the next point.
- **A rate is saved only as its record can hold it.** The pricing-rule routes took any amount and any three-letter
  currency; an amount past what the record holds was answered as a server error. The routes now use the shared rule
  contract: pounds only, an amount of at most 1,000,000 pounds, at most 168 least hours and 10,000 least guests. A
  write past them is answered 400 with the field and the reason in plain words, and nothing is written. A change that
  sends no currency leaves the stored currency as it is. Nothing stored is changed.
- **A suggestion accepted twice adds one rate.** Accepting a Pricing desk suggestion a second time, by a second press,
  another tab or a colleague at the same moment, added a second dated rate and both were charged. The second now waits
  for the first and is answered with the rate already on the list (200); one that asks for anything else, such as a
  different price, is refused (409) with the standing rate named. A suggestion whose rate was retired can be followed
  again. Rates that follow no suggestion are unchanged. No migration: the link is the rate's own record of being added.
- **A replaced quote says why it stays replaced.** A move out of a superseded quote was already refused (422), since
  the database keeps a replaced quote's link to its successor only while it stays replaced; the refusal named the
  person's role as the reason. It now says, in plain words, that the quote was replaced by a newer one. Venue
  administrators keep every move they had, including putting an issued, declined or expired quote back to draft,
  changing it and deleting it.
- **A deal is saved in pounds only.** Creating or changing a deal took any three letters as its currency, and the
  pipeline's figures, labelled pounds, added every open deal whatever its currency. A deal with any currency other
  than GBP is now refused with "Deals are in pounds (GBP). No other currency can be saved."; a change that sends no
  currency leaves the stored one as it is. The open pipeline value (the board, the value route and the revenue page)
  and each stage's value now sum pound deals only; a deal in another currency still counts at its stage. No screen can
  make such a deal, and nothing stored changes.
- **The signed contract's rules are held by tests.** The document form and hash domain, the consent words, the limits,
  the strict fields of a signature and what the client and the venue are each shown now each have a test
  (`packages/types/src/__tests__/contracts.test.ts`). The module itself is unchanged.

## Checked

Each behaviour's test was run on the unfixed code and failed, then passed with the fix, on this computer before the
merge with master: the estimate's currency (engine, estimate route on PostgreSQL, shared contract), the estimate's
uplift (the shared table of cases through the estimate and through the unchanged price list, and the engine's own
cases), the rule limits (shared contract and routes on PostgreSQL). The second acceptance of one suggestion and the
replaced quote's words were run on the unfixed code and failed as expected.

After the merge with master `e8c6dd003`: the shared types built and typechecked; the contract tests (25) and the
pricing contract tests (92) passed; the API typechecked. Lint found one error in a test's type, fixed in its own commit.

Planted faults, each put back afterwards: adding a rate in another currency to the estimate (4 cases of the engine's
tests failed), taking the estimate's currency from the first rate (4 failed), and the replaced quote's refusal naming
the role again (2 PostgreSQL cases failed).

Left to the pull request's own runs on hosted runners: typecheck and lint of every package, the full API, types and web
suites, the PostgreSQL suites after the merge (pricing desk, quote permissions, pipeline), the deal currency tests, and
the remaining planted faults.

## Open

- A dated rate replaces every everyday rate for its room, time and way of charging. Replacing only its own charge
  needs a column naming the charge it replaces: its own pull request, with a migration.
- The pipeline's figures leave a deal in another currency out but do not yet name how many were left out; the desk
  could show that count beside the figure once a screen can make such a deal.
- A repeat withdrawal of a deposit request does not retry closing a payment page the provider left open, and client
  share links have no revoke or expiry yet: both wait for open pull requests that change the same routes; the second
  is a feature to build.
- Two questions wait for a decision: which record means "the client accepted this quote" (the Pricing desk's
  last-year signal reads it), and how a refund that fails after it was reported is tracked before deposits leave
  test mode.

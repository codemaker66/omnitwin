# T-NNN: the venue keeps its usual payments, and a first version starts with them

- Status: In progress
- One table, migration 0138, which writes no row. No setting to change: every venue starts with none.
- Impact: 4. Effort: a day. Dependencies: [the office says when a quote is to be paid](T-NNN-the-office-says-when-a-quote-is-to-be-paid.md), live
  the day before.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): invoices, and when they
  are to be paid. This is the third of three steps for the payments that a proposal agrees.

## What changes

A colleague who writes a quote says each time when it is to be paid, though at most venues that is nearly always the same.

- **Venue settings has a section, "When clients pay"**, under the billing details. Its rows are those of the composer, and under them stands
  what they make of a quote of £1,000. The venue's administrators and managers set them; whoever writes its quotes reads them.
- **A first version starts with them**, worked out for its own total and its own event: for the usual wedding, no press and no field. The page
  says where they come from until somebody changes one.
- **What somebody has read does not change under them.** The usual payments are read with each proposal that is opened, and again when somebody
  comes back to the page. Where the venue has changed them since, the rows stay as they were, the page says that they have changed, and the new
  ones are one press away. Where the venue has stopped using any, the page says that.
- **A later version starts from the one before it**, as before. Where that one has no payments, the usual ones are one press away.
- **What was typed is the person's** until it is saved or let go. Where two people change the plan, the whole list of one of them stands:
  half of one and half of another is nobody's. A save whose answer never came is looked for before anything is said of it. "Start without
  payments" is an answer like any other, also where nothing was set before.

## What stays as it is

- No version that is already saved changes, and no save of a version looks at the plan: what the page showed is what is saved.
- A venue that sets nothing sees one new section in its settings, and its quotes as they were.
- Nobody is asked for money by it.

## What is kept about people

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `venue_payment_plans.parts` | nobody: shares, sums and days | stays |
| `venue_payment_plans.updated_by` | the administrator or manager who saved it last, by the id of their account | stays. The page reads the name from the account, and says "a former colleague" where there is none |
| `general_audit_log`, action `venue_payment_plan.changed` | who changed it, by the id of their account | stays, as the log's other rows. It holds the payments before and after |

## Rules

- One to six payments, the last of them the rest; only the first on acceptance; none on a date, which is one booking's own. None comes to
  nothing, and no sum is above £1,000,000.
- That nothing is set and that a venue starts without payments on purpose are two answers. A first version starts without either way.
- A sum in pounds can be more than a small quote: the composer says so under it, and nothing is saved until somebody has changed it.
- While the plan is being read, a first version waits to be saved, also one that was left and is taken up again. Where it cannot be
  read, the page says so; a new version is then saved without payments, and one taken up again with the payments that it showed when
  it was left, if it showed any.
- Rows that somebody wrote can be had back by one press where they took the venue's in their place.
- Payments that came with a plan are known by its count of saves and by what they say: a plan saved again as it was is no news.
- How it works inside: [deposits and signatures](../../engineering/deposits-and-signatures.md).

## Going back

By a new change that keeps migration 0138 and its table, with what was set there. Venue settings then has no such section, and a first
version starts without payments; versions that began with them keep theirs.

## Proof

- What a plan may be: `payment-plan.test.ts` in the shared types.
- On a real database: `payment-plan-postgres.test.ts` (who may, another venue's people, two people at once, the same save again, the trace, and
  what the table refuses by itself). The migration's own words: `venue-payment-plans-migration.test.ts`.
- On the page: `payment-plan-form.test.ts`, `PaymentPlanSettings.test.tsx`, `VenueSettings.test.tsx`, and a first version in
  `ProposalsDesk.payments.test.tsx`: from the plan, while it is being read, where it cannot be, with an API from before it, and when the plan
  is changed or given up while somebody writes. What only the stylesheets hold: `payments-css.test.tsx`.

## Open

- What a venue's usual payments are is the venue's to say. None are set for anybody here.

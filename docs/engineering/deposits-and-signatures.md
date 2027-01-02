# Deposits and contract signatures (Plan 19 L5)

What happens after a client accepts a proposal: the venue asks for a deposit, which is paid on Stripe Checkout in
**test mode only**, and a contract is prepared, which the client signs with a simple electronic signature
(Electronic Communications Act 2000 s.7). Where the venue keeps terms of its own, the contract prepares itself as the
client accepts, and a signature given on paper, by email or by phone is written down by the office
([T-1115](../state/tasks/T-1115-agreements-without-retyping.md)). Built 27 October 2026 in PRs #269 (schema, gateway, webhook), #273
(deposit flow), #283 (contract signature) and #284 (acceptance tests), then corrected after an independent
adversarial review the same day. Merged on 29 October through #284 (`6dc3c002`), the migration renumbered 0104
at the merge slot, and in production since. Deposits stay off there until the Stripe variables are set (below).

## Where it lives

| Piece | Code |
| --- | --- |
| Shared contracts | `packages/types/src/deposits.ts`, `contracts.ts` |
| VAT on a quote | `packages/types/src/vat.ts` (the words, how a line stands and what a quote comes to), `QuoteSnapshotSchema` in `proposal.ts` (what a version may hold); `services/quote-money.ts` (the one place the server makes a quote's figures); `components/dashboard/proposals/composer-vat.ts`, `ComposerVat.tsx` (writing one); `components/proposal/quote-vat.ts` (every sentence a client reads of it) |
| When a quote is to be paid | `packages/types/src/schedule.ts` (the shape, the sums, the days and the parts' names), held beside the quote by `ProposalVersionPayloadSchema` and `ContractDocumentSchema`; the guard in `routes/proposals.ts` (`agreesPayments`); a save's own reckoning in `services/version-schedule.ts`; `components/proposal/schedule-words.ts` (every sentence a page says of it), `SchedulePayments.tsx`; the composer's rows in `components/dashboard/proposals/payments-draft.ts` (pure), `PaymentRows.tsx` and `ComposerPayments.tsx` |
| What of it is on record, and due | `standingOf`, `dueNow` and `firstIsDeposit` in `schedule.ts`; `services/schedule-standing.ts` (`heldOnProposal`, `agreedOn`, `scheduleOnPages`, `lastAccepted`); `standingDeposit` in `services/desk-deposits.ts` (the row, the count, the rule for confirming); `components/dashboard/proposals/AgreedStanding.tsx` and `standing-format.ts` (desk), `components/proposal/standing-words.ts` and `WhatIsDue` in `ClientPayments.tsx` (client); `hooks/use-read-on-return.ts` (when it is read again) |
| The venue on paper, and how its prices stand with VAT | `packages/types/src/billing-details.ts`; `drizzle/*_venue_billing.sql`, `db/schema.ts` (`venueBillingDetails`); `routes/billing-details.ts`, `services/billing-details.ts`; `components/dashboard/billing-details/` (Venue settings) |
| When the venue's clients usually pay | `packages/types/src/payment-plan.ts`; `drizzle/*_venue_payment_plans.sql`, `db/schema.ts` (`venuePaymentPlans`); `routes/payment-plan.ts`, `services/payment-plan.ts`; `components/dashboard/payment-plan/` (Venue settings), with the composer's own rows |
| Where the venue's clients pay by bank transfer | `packages/types/src/pay-to.ts`; `drizzle/*_venue_pay_to.sql`, `db/schema.ts` (`venuePayTo`, `venuePayToRevisions`); `routes/pay-to.ts`, `services/pay-to.ts` (what is stored), `services/pay-to-told.ts` (what follows it: open pages and emails); `components/dashboard/pay-to/` (Venue settings), `components/proposal/PayByTransfer.tsx` (client), `components/shared/AccountDigits.tsx` (how a number is read and heard) |
| Whom the invoices are made out to | `packages/types/src/bill-to.ts`; `drizzle/*_proposal_bill_to.sql`, `db/schema.ts` (`proposalBillTo`); `routes/bill-to.ts`, `services/bill-to.ts`, `services/bill-to-erasure.ts`, `services/whole-names.ts`; `components/bill-to/` (the form and its one save), shown by `components/proposal/ClientBillTo.tsx` and `components/dashboard/proposals/BillTo.tsx` |
| What an invoice comes to | `packages/types/src/invoice.ts` (`nextInvoice`: the sums, the paper and the reasons why there is none), asked by `proposal-invoices.ts` alone |
| The invoice for an agreed payment, worked out and not issued | `packages/types/src/proposal-invoices.ts` (the answer, what is left to pay, what a paper cannot know); `routes/invoices.ts`, `services/next-invoice.ts` (the one reading), `services/payments/money-on-record.ts` (the money in the order it was written down), `readVatAnswers` in `services/billing-details.ts`; `components/dashboard/proposals/Invoices.tsx` (the section), `components/invoice/` (the paper, its print and what is copied) |
| Tables | `packages/api/drizzle/0104_deposits_and_signatures.sql`, `db/schema.ts` (`proposalDepositRequests`, `depositPayments`, `proposalContractVersions`, `proposalContractSignatures`); `stripe_events` (0018) is the webhook's idempotency log |
| Stripe boundary | `services/payments/deposit-gateway.ts` (the only code holding the key; stripe-node pinned), `stripe-mode.ts` |
| Webhook | `routes/stripe-webhook.ts` → `services/payments/deposit-events.ts` (parse, fold) → `deposit-ledger.ts` (once, under lock) |
| Deposit routes | `routes/deposits.ts`, `services/deposits.ts` |
| Payments the venue took itself | `packages/types/src/payments.ts`; `drizzle/*_payments.sql`, `*_payment_return_names_its_payment.sql`, `db/schema.ts` (`payments`); `routes/payments.ts`; `services/payments/hand-payments.ts` (writes), `recorded-payments.ts` (reads), `payments-that-came.ts` (what money can still go back of) |
| What is held of a card payment | `services/payments/card-payments.ts`, the one reader of `deposit_payments` for it: Stripe's report, less what the venue gave back itself |
| Contract routes | `routes/contracts.ts`, `services/contracts.ts`, `services/proposal-client.ts` |
| The venue's own terms, and signatures the office writes down | `packages/types/src/agreements.ts`; `drizzle/*_agreements_recorded.sql`; `routes/recorded-agreements.ts`; `services/contract-terms.ts`, `recorded-signatures.ts` (writes), `contract-signatures.ts` (is it signed?), `desk-agreements.ts` (the row, the panel and the count), `accepted-quote.ts` (was there a price?) |
| Acceptance | `acceptHeld` in `routes/proposals.ts` (the one writer of "accepted"), `prepareOnAcceptance` in `services/contracts.ts` |
| Web | `components/proposal/ClientDeposit.tsx`, `ClientContract.tsx` (share page); `components/dashboard/proposals/DepositPanel.tsx`, `ContractPanel.tsx`, `RecordedSignatures.tsx` (desk); `components/dashboard/contract-terms/` (Venue settings); `pages/LegalPage.tsx` (privacy) |

## Invariants

- **Test mode only.** The API will not start with a `STRIPE_SECRET_KEY` that is not `sk_test_…` unless
  `STRIPE_LIVE_PAYMENTS_ALLOWED=true`. `depositPaymentsFrom` refuses such a key again, and so does a gateway reporting
  live mode. A refused deployment takes no payment: staff see deposits off, the client's routes answer 404, and the
  webhook answers 503. `deposit_payments.livemode` is CHECKed false, and live-mode webhook events are refused. While that
  check stands, `depositPaymentsFrom` refuses a live key even with the flag (`LIVE_DEPOSITS_CAN_BE_KEPT`): a page Stripe
  opened and nobody could record would take a client's money unseen. Going live needs the migration that lifts the check
  and turns that constant, the flag, and Stripe Connect direct charges, because Venviewer never holds money.
- **Off unless configured.** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` and `STRIPE_DEPOSIT_VENUE_SLUG` must be set
  together. The slug names the one venue whose Stripe account the key belongs to; other venues offer no deposit. Nor does a
  marked [test venue](test-venue.md), even when the slug is its own.
- **The accepted version, never a later one.** Deposits and contracts read `proposals.sent_version` and its
  `proposal_versions.source_hash`, never `current_version`. A version a platform admin saves on an accepted proposal
  (the bypass in `routes/proposals.ts`) changes neither. A deposit request is checked against the accepted version
  again before Stripe is asked for anything; a mismatch is refused, and the client reads that the team has been told only
  when the team's notice was written before the answer left, else to tell them.
- **A quote says its VAT whole or not at all.** What a client pays is `totalMinor`, on every
  version. A version may also say what of it is VAT: `vat` on the quote (whether its lines are written with VAT in them,
  before it, or by a venue that is not registered) and `vat` on each line (how the line stands, the rate, the pence).
  - *Written once, on the line.* Each line's VAT is rounded once, half a penny up, and stays as it was written. The quote's
    is the sum of its lines', so the page adds up with a pencil. No total is multiplied by a rate, and no page works
    anything out again. A version that does not add up is refused by the schema, never put right by a page.
  - *Silence is not "no VAT".* A version that says nothing, which is every one of a venue that has not answered, gets no word about VAT anywhere and
    keeps its hash to the letter. Neither does one of a venue that is not registered. "0%" and "£0.00 VAT" are never
    written: where others carry it, a line is marked "no VAT", and where none does, the page says "There is no VAT in this total."
  - *The client reads what they pay.* Where lines are written before VAT, the client's page, its print, the contract and the desk
    show each with its VAT in it, so the column comes to the total. The deposit, the payments and the deal's value read `totalMinor` and need no
    change. A price inside a line's own words is shown as it was written, so where VAT comes on top the composer writes "2.5 hours at £120 an hour before VAT".
    A client whose deal is kept for an organisation also reads the sum before VAT: the answer to the client's link says `saysBeforeVat`, and nothing of who they are.
  - *A word this release does not know* (another treatment, another way of writing the lines) makes the version one that cannot be
    read, and it is never shown with the VAT left out. The desk says that the version could not be read. The client's link says that it is not
    available, and the preview that nothing is saved yet, as both do of any version that cannot be read.
  - *How a line stands* is decided by one function (`lineTreatment`), the first that speaks: the quote's tick "Everything on this quote at 20%"
    (set by itself for an occasion the venue's settings name, and leaving alone what is outside VAT), what the person said of the line, the VAT of the
    price on the list it came from, the venue's usual. The line's word on the page and the sum both read it. A price changed by hand, a line with other
    words and one for part hours keep the VAT of the price they came from.
  - *What was read is what is saved, or nothing is.* `quoteMoney` works a quote out on the page and on the server alike, at the rate of the venue's own
    day. `POST /quotes` takes `vat` (the basis, the VAT, the total) as the figures that were read, never as what to store. Where the venue's prices
    stand another way now it answers 409 `VENUE_VAT_CHANGED`, where its own sum differs 409 `QUOTE_TOTAL_CHANGED`, each with how the venue
    stands and the server's figures, and nothing is written, not even the event the enquiry would have had. The page then shows those figures and what another press takes.
  - *A page from before sends no `vat`.* Its quote is saved as it always was, and says nothing of VAT, but not where the venue's prices are before VAT (409
    `QUOTE_VAT_NOT_STATED`): its total would be too low.
  - *A line added to a quote* (`POST /quotes/:id/line-items`) goes through the same sum in the same transaction. It has to say how it stands exactly
    where the others do (422 `LINE_VAT_NOT_STATED`, `LINE_VAT_NOT_TAKEN`).
  - *A version takes its VAT from the saved quote it names* (`storedQuoteSnapshot` in `routes/proposals.ts`), never from what was sent. One that names none
    and brings VAT is refused (422 `QUOTE_VAT_NOT_TAKEN`), and so is one whose quote says its VAT only in part (422 `QUOTE_VAT_NOT_WHOLE`).
  - *A figure that says nothing of VAT is marked* on the desk and the deal, "VAT not stated", only at a venue that is registered. A figure from
    while the venue was not registered is marked as well.
  - *Nobody knows whether such a figure has VAT in it.* Where the venue's prices are before VAT now, the desk says so before the link is made, and a new version
    asks for any price that has VAT in it to be written without. From a version whose prices had VAT in them it says that they had. Each stands only while
    a line that VAT comes on top of still has the price it had there (`oldPricesWords`).
  - *The tick is of one draft.* A new version takes it from the event's occasion, and has it clear where a line of the version before says another VAT.
  - *No release from before a page could read VAT on a quote may run again* once the first version that has it is saved. It would read the quote without its
    VAT, show a client lines that do not come to their total, and hash the contract without it (`storedDocument`): the contract would then match no
    signature, and neither the client nor the venue would be shown it. For the same reason none was written before that release had been live for a week.
- **A version may say when its quote is to be paid.** `schedule` holds one to six parts, each
  with its share, when it is due, what it comes to and its day. They are parts of `totalMinor`. A deposit is still
  asked for by hand, for whatever sum somebody types.
  - *Worked out once, then kept.* The last part is always the rest, so they come to the total to the penny; a percentage
    is of the whole total, half a penny up. The days are counted from the event's day as the version is saved, and stay as
    they were agreed when the event moves. A part agreed while the event had no day follows the event's day. A day that
    had passed when the client accepted means on acceptance. `agreedSchedule` reads all three.
  - *One reckoning of a day that was not kept* (`scheduleAsItStands`), asked by the desk, the client's page and both
    readers of the agreement. The client's answer has the event's day as it stands beside the payments (`eventDay`), and
    only there; the desk has it already. What is stored keeps no day, so no hash changes, and an event whose day goes away
    is counted in words again.
  - *"Passed" is held against the day of the yes*, which an agreement does not have: its `preparedAt` can be weeks later.
    Whoever shows it hands the acceptance over (`standingAcceptance`, `acceptanceOnRecord`), and where the day is not
    known the page says nothing of days that had passed. Only a day that stood in what they said yes to can have passed:
    one that was counted since, once the event had its day, is not said to. Until there is a yes it is held against today, by the venue's
    calendar (`hooks/use-venue-today.ts`): the client's page draws the words again when that turns, and a yes to words
    that have changed since they were drawn is not sent.
  - *Left out, never null.* A version that agrees no payments has no word of it and
    keeps its hash to the letter, and so does its agreement. One whose parts do not come to its total cannot be read, by
    any page.
  - *No yes to payments that were not shown.* The client's page says `scheduleShown` with a yes when it has drawn them.
    Without it a yes to a version that has any is refused at both doors (409 `SCHEDULE_NOT_SHOWN`), before anything is
    written, and it is the stored version that is asked. The older six-letter link never gives them, so it takes no yes to
    such a version. A message, a request for changes, the team's own move and an acceptance written down are not held
    back.
  - *What the page showed is saved, or nothing is.* The composer and the save ask one function (`scheduleOf`). The save
    takes the shares and the days before or after the event from the page and works out the rest itself: the amounts from
    the quote as it is stored, the days from the event's day, held with the enquiry and the deal until the version is
    written (`holdEventDay`, in the order of [the spine](the-spine.md)). Payments that cannot be are refused with the
    payment and why (422 `SCHEDULE_REFUSED`), another amount with the API's own (409 `SCHEDULE_CHANGED`), and another day
    as an event that has changed (409 `REVISION_CONFLICT`). A typed day has passed by the venue's calendar.
  - *A draft has a version's payments until somebody writes here* (`paymentsOf`): absent is the version's own, null is left
    out on purpose. Two sets are the same by their shares and days (`samePayments`), never by their amounts, which follow
    the total; a save whose answer was lost is known by that too (`versionSays`).
  - *A first version starts with the venue's usual payments* (`venue_payment_plans`, one row a venue, set in Venue settings by the
    people who set the terms and read by whoever writes its quotes). The page reads them with each proposal that is opened, and
    again when somebody comes back to it, and puts them in the composer (the `usual` of `paymentsOf`); no save looks there, so a
    version holds what was read on the page and a plan changed since changes none. Rows from the plan are nobody's words until
    somebody writes there: they are not kept as unsaved. A save waits while they are being read, and goes without them where they
    cannot be, which the page says. A plan has shares and days only, never a date, and each of its shares comes to something and to
    no more than an amount can be (`planProblem`, `PlanPartsSchema`: one rule for the page and for a save); one begun from an older
    revision is refused (409 `PAYMENT_PLAN_CHANGED`) with the plan as it stands, the same plan sent again is answered as saved, and
    each save leaves the payments before and after in the audit log (`venue_payment_plan.changed`).
  - *What somebody has read does not change under them.* The composer keeps the plan that its payments began with
    (`useUsualPlan`; `WrittenDraft.plan` while the words are put away). Where the venue has changed it since, the rows stay, the
    page says so and offers the new ones; where it has stopped using any, the page says that (`usualSaid`). Revision and payments
    are both asked: a plan saved again as it was is no news, and an older API, which knows of none, is not taken for a venue that
    stopped (`usualNow`). Payments that are not on the screen yet go by the newest plan, and by none while this
    opening has not read it. Rows changed by hand are not spoken of, but what was said before somebody wrote stays (`usualSince`),
    so that the row they type in does not move. Rows that somebody wrote can be had back (Undo) once the venue's have taken their
    place, until they write on.
  - *Each opening of a proposal reads the plan for itself.* Until that has answered, nothing says how the venue's payments stand:
    a version taken up again keeps the rows it was left with, waits at Save, and where the plan cannot be read says so above them.
    Rows that are on the screen stay there while the plan is read once more, by a press or by the page itself after a limit.
    What comes or goes there by itself holds a finger off for half a second (`moved`).
  - *One press, one notice.* A line's price is asked for before the payments, and the VAT is settled before them, because
    both change what the payments are parts of. What was refused is said of the payments that were sent, and goes when
    somebody writes on.
  - *Nothing may write one before "Every page can read when a quote is to be paid" has been live for a week.* A page that has
    been open since before that release shows the quote without its payments, and its yes would be refused; it cannot open an
    agreement that has them (`ContractDocumentSchema` is strict), nor could a desk from before it.
  - *Once the first version with payments is saved, no release from before "Every page can read when a quote is to be paid"
    may run again.* It would show a client the quote without them, take the yes, and open neither to the client nor to the venue an agreement that has them. A
    release that can read them may always run again: it shows, guards and copies those there are, and the one from before
    they could be written refuses new ones (422 `SCHEDULE_NOT_TAKEN`), which the composer says in words. A new kind of share or of day, or a new key on a part, is the same step over again: its readers a week before
    its writer.
- **Where payments were agreed, they are the measure of what is paid and what is due**, on the desk's row, in its count and on the
  first screen, in the money panel, on the client's page and in [the rule for confirming](diary.md). Where none were, every one of
  these answers as it did, to the letter: the answers have no key for it (`schedule`, `agreed`, `dueSince`, `noneAgreed`), never a null.
  - *One pot, filled from the first.* What is held of the whole proposal (`heldOnProposal`) goes to the agreed payments in their order,
    whatever a request or a record says it was for. Of each request it counts the larger of Stripe's record and the venue's own, which
    can be of the same money, and beside that what was written down against no request. A withdrawn request that was paid counts. The
    question about more than the client accepted (`over_total`) uses the same sum, on every proposal.
  - *The deposit is the whole of the first payment*, unless that is due after the event (`firstIsDeposit`): then there is no deposit
    to receive, and a rule that asks for one is met only with a reason. A part of it leaves it to come. A request is a way to pay: for
    another sum it changes nothing of what was agreed, and the panel says both sums. A bank payment on its way, or one of another
    amount, stays on the row while the first payment is not whole. Once it is whole, a bank payment on its way stands behind what is due
    (`onItsWayMinor`); one of another amount is said in the panel only.
  - *The row says when the first payment is due by that payment's own day* (`first` in `DeskDepositSchema`, the part as the panel has it):
    "deposit by 29 April", "deposit due today", "deposit due since 29 April" (`rowFirstDue`), in the words that the others have there. One
    payment that is all of it is a "payment in full" on the row too. A row from an API without `first` says "deposit due", as before.
  - *No payment counts from before the acceptance went on record* (`proposal_status_history.created_at`). It counts from the day that was
    agreed, or, where that had passed, from the day of the acceptance. For a yes given away from the page that is the day the venue wrote
    it down, not the day it was given: nobody is late because the office was. `accepted_on` moves no payment; it is said only where a
    page tells when or how they said yes. Under the total and in the agreement stands the day as it was agreed; a sentence there says
    which day counts where it had passed.
  - *"Due since" is said only of a day that was agreed.* A payment accepted without a day counts from the event's day as it stands. Once
    it is due the pages say so by what it counts from, "due now, 60 days before the event", and name no date: nobody was told one. On its
    own day an agreed payment is due today.
  - *The words go by the day that the API read them for*, on the venue's own calendar, never by the reader's clock. That day comes with
    the parts (`today`) and in the row's `dueSince`, so a page left open says what was true at its last reading until it has a new one.
    It is read again as somebody comes back to the page, and as the day turns in Glasgow with it open: in the money panel
    (`recordsRead`), on the desk's rows (`readBackRef` in `ProposalsDesk.tsx`; on a return only while a row says that something is due or
    that its deposit is still to come), and on the client's page (`useReadOnReturn`). A read that fails is said there, and so is one that
    has not come within fifteen seconds (`READ_AGAIN_LIMIT_MS`); an answer that comes later than that is still shown.
  - *What is next is all that is due*, on the client's page: one payment as itself, more of them as one sum, "for the two payments that
    are due". Where nothing is due it is the first to come by its day, one without a day last. A card request for more than is left, or for
    the deposit once that has come some other way, is not called a way to pay it: the page says to ask the venue team first (`howToPay`).
    Where the venue has given its bank details they stand in the place of "Ask the venue team how to pay.", and beside a card request.
    Only a request for the first payment's own sum is said to be for the deposit. The Pay button stays.
  - *A bank payment on its way* has that one name in the money panel, on the desk's row and on the client's page. It is named under the desk's list and not counted, and what it is for is
    said without weight. The form for writing money down begins without its sum (`toComeBeside`): nobody holds that money yet.
  - *The row's money has a line of its own* under its facts (`rowMoney`): it wraps and is never cut, while the facts may be.
  - *An event that is off* (`notGoingAhead`) *asks for nothing*: nothing is due, nothing is counted as to come, the money panel says of a
    request only what came of it, its form begins with no sum, and the client's page offers no card payment and has no word of a deposit
    that was neither paid nor on its way. What is on record stays said.
  - *The pages list them only while it is accepted.* Open again, or filed with Archive, a proposal speaks of no agreed payments. The rule
    for confirming holds a filed one to its first payment, as it still counts it as accepted, and one that is open again after a yes to
    the payments of the version last accepted (`lastAccepted`), so that it answers as it did while the proposal stood accepted: neither a
    request for changes nor a version saved or sent since changes that, until the client accepts it.
  - *Which version was last accepted* is `sent_version` until something is sent again. After that nothing keeps its number, so the versions
    saved, the moves and the links are followed in their order: a yes is to the version that was with the client, not to the newest one
    saved by then. Whatever saves, sends or accepts one takes the time of its row once it holds the proposal
    (`WHILE_IT_IS_HELD` in `routes/proposals.ts`), not the start of a transaction that may have waited for another. A new way to do any of
    the three has to do the same.
  - *One read, one press.* The list comes with the payments written down, and in the answer to each press, so the two never show
    different money. Where that read fails the page says that what is due could not be read. A version with payments that cannot be read
    loosens nothing: the rule takes no other money for the deposit.
  - *The client reads their own side of it*: the payments, what has come and what is next. Not who wrote a payment down, its reference or
    note, and not the event's day it was agreed for.
- **Webhooks: once, in any order.** The `stripe_events` row is written in the effect's transaction. The payment row is
  held `FOR UPDATE`. Events fold into facts kept as lattice joins: the earliest paid, processing, failed and expired
  moments, the largest refund, and the latest decline with its words. The state is derived from those facts
  (`depositPaymentState`), so paid wins over any failure reported late. A payment Stripe reports at another amount or
  currency is `mismatch`, never paid.
- **Stripe decides whether a page was paid.** Our record can lag the webhook, so it is never asked alone:
  - Pay reopens a page that is still open for a while. A lapsing page is closed at Stripe
    (`closeCheckoutSession` asks Stripe first) before another is opened. If Stripe says it was paid, no second page
    is opened.
  - Withdrawing commits first, so no new page opens, then closes each open page at Stripe. Paid as withdrawn answers
    409 `DEPOSIT_PAID_AS_WITHDRAWN`, and the payment stays on record. Withdrawing one already withdrawn asks Stripe again
    about a page it has not said is closed.
  - A page Stripe opened that could not be put on record is closed there before the press is answered as failed.
  - No database lock is held while Stripe is called.
- **The desk says what a press left behind.** Withdrawing can leave a page open at Stripe, or find the client paid in the
  same moment. The desk keeps saying so after the request has moved to the earlier ones, until Stripe's own report settles
  it; whoever reads the deposit within the page's hour (`DEPOSIT_PAGE_LIFETIME_MS`) is told of a page Stripe has not said
  is closed. The answer to asking, withdrawing or preparing a contract shows at once, and a record that cannot be read again
  after it is called out of date, with the read offered. A lost answer is never called unsaved: the record is read again,
  and says. A bank payment on its way is "not paid yet", and a payment reported without an amount, or in another currency
  (`currencyReceived`, sent only then), is said as that.
- **Money held blocks the next request.** A request with a payment that is processing, paid or partly refunded
  cannot be withdrawn, and no new request is made on the proposal (`DEPOSIT_HELD`) until it is refunded in full.
- **What the venue took itself is a record, never a number somebody edits.** A bank transfer, a card taken over the
  phone, cash or a cheque is written down on the accepted proposal it is for (or one archived from accepted) by a named
  colleague of the commercial team: received or given back, the amount, the way, the day on the venue's own calendar
  (never tomorrow). It needs no Stripe account, sends nothing and confirms nothing in the Diary. A row of `payments` is
  never changed or deleted, by any role: a trigger refuses it. A mistake is taken back by a second row, once, with a
  reason; money returned to the client is a row of its own, never more than is left of the payment it was of. The one
  change let through takes the free words out when an erased person is named in them.
  - *One press, one row.* `Idempotency-Key` (a uuid) is required. The same press again answers with the record it made, as
    it stands now; the key with other words is refused (`IDEMPOTENCY_KEY_REUSED`).
  - *A likely slip is asked about once.* 409 `PAYMENT_CHECK` answers with what was found, and the same press naming each
    check's `key` in `confirmed` records it. Asked about are the same amount as a record that stands, with the same
    reference on any day, or paid the same way within a week of it whatever the two references say, for two people seldom
    copy one bank line alike; money for something else of exactly the amount the deposit in force still wants; money not
    written against a card request, of exactly what that request holds by Stripe's record or has on its way (`paid_by_card`, with
    `onItsWay` while Stripe has not confirmed it, under the same key), since the bank's
    statement shows such a payment too; more than the client accepted; and a day over 180 days ago. Every record alike is a check of its own, the most alike first (of
    the same day, then of the same reference, then of the same week, then the newest), five at the most in one question,
    which says how many more there are (`moreAlike`) and asks about those next. A key names the record or carries the
    figures, so a yes is never a yes to something that came up since.
  - *Money given back names its payment*: one the venue wrote down (`returns_id`), or one the client made by card
    (`returns_card_id`), never both, of the same proposal and the same deposit. The table's own keys hold that, but for the deposit of
    one that the venue wrote down, which the service holds. It is never dated before its payment (`BEFORE_IT_CAME`). The form lists the
    payments that have something left (`returnable`) and picks one only where there is one, or where the amount is all that is left
    of them: then it begins with the first. Under the proposal's lock no more goes back than is left of it (`MORE_THAN_LEFT`), with
    what Stripe refunded counted. Of money that went back of two payments the form makes two records, and sends the second with a yes
    to the first (`sameAgainKey`), which can be as much on the same day. It writes no return without a name: one that was all there
    was would be a question again once more money came to that place. A payment is not taken back while a return of it stands. Where
    Stripe has refunded some of the card payment named, the press asks once whether this is other money (`refunded_by_card`). It holds
    that payment's row from before it reads it, as Stripe's report does, so a refund in the same moment is asked about or finds the record.
  - *A card payment that the venue gave back itself is held no longer*, and every reader learns that in one place,
    `lessReturns` in `card-payments.ts`: the deposit's state, the desk, the venue's rule, the agreed payments, the client's file and
    page, asking again and withdrawing. `card-payments-reader.test.ts` fails when another file reads the table for it. Stripe refunding the
    same payment afterwards takes off no more than the payment was, and its notice says what the venue's own record has; where there is
    such a record a second refund has a notice too. The sums of
    the venue's own money leave such a return out, since they never held that payment: it stands in `cardReturns`, beside them.
  - *A return that names no payment stays as it was written*, from before this was asked or from an older page: nothing is filled in for
    anybody. It counts as held against its place, as it always did. Where several payments were in its place the list says that it is not
    said, and offers those it can have been (`couldBe`, absent where it is all that is left of them together; one that came after its day
    only where none from before has room for it); the answer takes the
    record back and writes it again with its payment, in one transaction (`POST …/which`). The client's page shows such money once.
  - *Against a deposit.* A record names the request the page showed (`depositRequestId`), or none. `depositStandsAt` reads
    Stripe's attempts and the venue's records together: once the records have come to the whole amount the request is
    paid, and nothing is due on it; a part leaves it due, also after a card payment beside it was given back in full. The
    two together may be more than was asked, and one of them may have to go back (`depositHeldTwice`): that is said until
    as much of it has. A request Stripe has money on takes no record (`DEPOSIT_SETTLING`). The form offers
    the deposit exactly while the words above it say that it is still due. Where one has come on offer since the form was
    opened and nobody chose, nothing is chosen and it asks. While the venue holds money against a request it cannot be
    withdrawn, no other is asked for (`DEPOSIT_RECORDED`), and the client's card page stays shut: an open one is closed at
    Stripe after the record is made, and the answer says what became of it (`cardPage`: none, closed, paid, or open, when
    Stripe could not be reached). The same press again tries the closing again.
  - *What is missing is only what there is a quote for.* The Proposals desk says of each accepted row where its deposit
    stands, counts and lists those still to come, and the first screen says that number (`services/desk-deposits.ts`).
    Where payments were agreed that is the first of them, and the row says beside it what is due of the others.
    Where the version the client accepted has no quote, or one of nought, there is nothing to take a deposit from: it is
    in none of the three, until the venue asks for one or money is on record for it. A version that cannot be read stays
    counted.
  - *Kept in step.* A record against a request holds the proposal's row and then the request's, the order every deposit
    route uses. So of a record and a withdrawal, or a record and the client's Pay, in one moment, one waits for the other.
  - *What it holds in place.* A proposal with a payment stays with its event (`PROPOSAL_EVENT_FIXED`), is not deleted
    while one stands (`PROPOSAL_HAS_PAYMENTS`), and keeps its client from the erase route and the 24-month pass.
  - *A card's number is refused.* Words that hold one are refused before anything is written (`holdsCardNumber`): 13 to 19
    digits that begin with 2 to 6 and pass the card check, written together or in groups of which the first is four digits; in
    longer groups, 15 digits and more. A sort code with its account number is let through, also with a day behind it. One
    broken up in another way is not seen.
  - *Stripe's test payments are never added to it.* The two are shown apart.
- **The client always sees what they paid.** Their link shows the request in force, or else the latest withdrawn
  request that a payment settled on, read only (`payable: false`). An accepted proposal the team archived shows
  its deposit and contract read only.
- **No share token reaches Stripe.** Stripe keeps `success_url` and `cancel_url` and shows the way back on its page,
  so both are `/deposit-return?outcome=…`. The tab that left keeps the token in session storage and returns to the
  proposal once (`DepositReturnPage`).
- **Coming back counts for the page they left.** `?deposit=returned` stays in that tab's address, and the deposit on
  screen may be one asked for since. So the client's page waits for Stripe's word only while that request's newest
  attempt is open, and says they left before paying only when it has an attempt. With none, no page was ever opened
  for it, and Pay is offered. Pay takes the earlier return out of the address first, so Back does not repeat it
  (`ClientDeposit`).
- **Signatures are evidence and never change.** A contract version is generated from the accepted version, the
  addressed client's name and email, and the venue's terms. Its SHA-256 over canonical JSON is stored with it.
  Signing sends back the version and the hash the page showed; both must still be the latest. The record keeps the
  typed name, the email of record (named in the signed document), the time, the hash, the user agent, the statement
  word for word (the client sends back the statement it showed, and a changed one is refused), and the link's id
  and prefix. It keeps **no IP address**: the privacy page says so, and changing that needs the page changed first.
  A trigger refuses UPDATE, DELETE and TRUNCATE of versions and signatures. The client's email is needed for a signature
  on the link and for nothing else: a contract for a client the venue has no email for is prepared all the same, says so
  on their page and on the desk, and is signed another way. A change makes a new version. A save may
  say which version its terms were begun from (`basedOn`, 0 for none): when staff are shown a newer one it is refused
  with 409 `NEWER_CONTRACT_VERSION`, asked under the proposal's hold, and nothing is stored. The page
  and the sign route ask the same question (`signable`), so the page never offers a signature the route refuses.
  Preparing the same terms again answers with the version on record and the signature the client may have put on it since.
- **A number is not a name.** Somebody who gave no name is filed under the number they rang from. The desk's rows give their
  client by the rule a contract names them by (`clientOf` in `services/proposal-client.ts`): `clientName` is null for them, and
  `clientFiledUnder` has the number, for the list and the panel's facts alone. So the forms for an acceptance and for a
  signature open empty; both schemas refuse a number and say what to write (`isNumberForAName` in
  `packages/types/src/people.ts`), and `contractClient` passes over an accepted name that is one.
- **A contract prepares itself as the client accepts.** `venue_contract_terms` holds the venue's own terms, one row a
  venue; an administrator or a manager changes them in Venue settings, and the rest of the commercial team reads them. A
  save names the revision the page showed; one begun from an earlier revision is refused (409
  `CONTRACT_TERMS_CHANGED_SINCE_SEEN`) with the terms as they stand. Whoever accepts and by whichever way (the client's
  page, the link from before it, a colleague), the first contract is prepared by the function the hand press uses
  (`prepareContract`), in the acceptance's own transaction and under a savepoint of its own. So the client's page shows
  both at once, a server that stops halfway leaves neither, and a contract that cannot be prepared never costs the
  acceptance: it stands, and the desk and the team's notice say why there is none (no terms kept, nobody to name, or it
  failed) and one press on the desk prepares it. Where the accepted version has no quote, or one of nought (a room plan
  they said yes to), none prepares itself, and the panel says that this is why; the press is there all the same. A contract on record is never replaced: a proposal accepted a second time keeps
  the earlier one, and the desk says that it is for an earlier version; if it is for that very version and signed, the
  team's notice says that it is signed already. Saving terms changes no contract on record.
- **Who the venue is on paper, and how its prices stand with VAT**, is one row a venue in `venue_billing_details`
  (`services/billing-details.ts`, `routes/billing-details.ts`, `packages/types/src/billing-details.ts`), read and saved by the
  same people as the terms, in Venue settings. Nothing is assumed: no row, or `vat_basis` null, means that nobody has said, and
  a venue that says it is not registered has said something else. The VAT number is held to its form only (GB and nine or twelve
  digits), and no page calls it valid.
  - *A save* names the revision the page showed; one begun from another is refused (409 `BILLING_DETAILS_CHANGED`) with the details
    as they stand, and the same details sent again are answered as saved, without a new count.
  - *A VAT answer that changes* leaves a row in the audit log (`venue_billing.vat_changed`): who, from what to what, and whether the
    number changed; never the number, the name or the address. `vat_basis_changed_at` moves when a basis that was stated becomes another
    or is taken back, and when one that was taken back is given again.
  - *Every new quote goes by it*, and a price on the list can have a VAT of its own ([the Pricing desk](pricing-desk.md#vat-on-a-rate)). What
    is saved already stays as it is: the next version of a quote goes by the answers of its own day, and the composer says so where that changes its figure.
  - *Whoever writes a quote from it* takes the row last, after the proposal and the enquiry, `FOR SHARE` (`holdVenueVat`). A quote and a changed
    answer wait for each other: `quote-vat-postgres.test.ts` plays both orders through the routes.
- **Where the venue's clients pay by bank transfer** is one row a venue in `venue_pay_to`: the name on the account, the sort code and the
  account number, all three or none. Money sent to a wrong account cannot be fetched back, so this row is held more tightly than the others.
  - *Only the venue's own administrators change it* (`canSetPayTo`): no manager, and no platform account without that role. A save holds the
    row, then the person's own account, and goes by the role that stands there, not by the one the press came with. Whoever writes the
    venue's quotes reads it.
  - *Every change is told* to every administrator and manager of the venue, whoever made it included. The notice, the row in the audit log
    (`venue_pay_to.changed`) and the row in the record below are written in the change's own transaction: if one cannot be, nothing is
    changed. They say who and when, and that the details were given, changed or taken away, never a number. The same details saved again
    leave no trace and tell nobody.
  - *Then the open pages and the emails* (`tellPayToChange`). The notice is announced once it is stored, and each of them is sent an email
    through the one way out for emails, with a key of its own for the change and the person, so that a save sent again sends none twice. It
    names no number and nobody's account, and its one link is to Venue settings. An email that cannot go undoes nothing:
    the answer to the save, and each reading for seven days, says to the administrators whom it did not reach, "you" for whoever reads it (`payToEmails`). A test
    venue, which takes no money, has the notice and no email.
  - *What stood before* has one row for each change in `venue_pay_to_revisions`, the first and the present one included. Triggers refuse to
    change or remove a row, so a venue that has any cannot be deleted from the database either; the product only marks a venue as removed.
    `GET /venues/:venueId/pay-to/earlier` answers with it to the venue's administrators alone.
  - *The numbers stand in the two tables, in the answers of those who may read them and on the two pages, and nowhere else.* A refusal says what a sort code is and not
    what was sent. The page keeps what is typed into the two numbers in the form alone: `desk-words.ts` holds the name and that numbers
    were typed, so that the page asks before it is left, and says afterwards that they were not kept. It holds the revision that they
    were begun from too, and the save names that one: details that were changed since are never written over without the choice.
  - *A client reads them only beside something that is due* (`payToForClient`): on the link of a proposal that reads as accepted, whose
    accepted version agrees payments, while the event is going ahead, and never at a removed venue or a marked test venue. Else the answer has no `payTo` key.
  - *Never from an older reading.* Once a reading that somebody waited for fails the client's page takes them off and says so, though the rest of what was read stays.
    While a new reading is on its way the last ones stay in sight and nothing can be copied; the same where a press on Copy finds a reading
    older than a minute (`readingIsOld`): it reads, and the next press copies, because a browser lets a page write to the clipboard only
    under the press itself. The first reading that finds others says that the venue has changed them, and that stands until both numbers
    have been copied anew. A tap within half a second of the buttons moving is not taken (`second-tap.ts`). In sight the page reads by
    itself every 45 seconds (`useReadInSight`), for somebody who types the numbers by eye. Nothing shows of such a reading but what it
    changes; one that fails takes nothing away, and once none has had an answer for five minutes the details go too.
  - *Nothing is read for a page that nobody is at*, because a question on a timer keeps the database awake ([the note](neon.md)): ten minutes after
    the last touch, key or scroll (`NOBODY_THERE_MS`) the readings stop, the client's page takes the details off, Venue settings says
    "When last read", and the first sign of somebody reads again.
  - *A page opened on another day has nothing to compare them with.* So the answer has the day since when they have been there
    (`payToSince`, on the venue's calendar), and the page says it, with what to do for whoever has paid into another account.
    The question before a save tells the administrator the same, and to ring those who have paid.
  - *"Clients read this now" and "What stands now" are said of a reading that holds now.* Venue settings reads again as somebody comes back
    to it, as they follow the notice of a change, as the question opens over a reading that is older than a minute or was followed by one
    that failed, as they close a form that was open over such a one, and every 45 seconds by itself while it is in sight. What is typed in
    an open form stays as it is and a change is told under it; the question then says of the account it is asked over that it stood before.
    While a save is on its way nothing is read. The page says that it reads, but for the readings that it makes by itself; where one
    failed, or a save was never answered, it says "When last read".
  - *Copied as shown*, the sort code with its hyphens. No page says that an account was checked: nothing here can tell whose it is.
- **The invoice for an agreed payment is worked out and not issued** (`GET /proposals/:id/invoices?part=`). Nothing is stored, numbered or sent.
  What it comes to is `nextInvoice` alone; neither the route nor the page adds anything up.
  - *One moment.* The accepted version, the payments, the event, whom it is for, the venue's details, its account and its answers about VAT are
    read in one `REPEATABLE READ` transaction. A test holds each table in turn and changes all of them meanwhile.
  - *The money is one list in the order it was written down*: a payment with all that came by it, and what went back as an entry of its own
    that names it. A record written anew to say its payment stands where it stood first. What Stripe refunded is one sum, with the day of its
    last report; the note beside the paper says so.
  - *VAT.* Since when the venue is registered is read from the audit log (`venue_billing.vat_changed`), by the day each answer was written down.
    A trace that cannot be read fails the request: no paper is better than a wrong one. Before a venue uses this for real the setting has to
    ask from which day an answer holds.
  - *The rows come with the payments* (`ProposalPayments.invoices`), so opening a proposal asks nothing more. Without that key, from an older
    API, for a version that cannot be read, there is no section. A paper is asked for as it is opened, again when
    something on it can have changed, and every 40 seconds while it is in sight and somebody is there (`useReadInSight`): with the fifteen
    that an answer may take, still inside the minute that a reading holds. That last reading holds nothing back. Where it fails once the paper
    stays, and one that is a minute old and cannot be read again is put away. Where it brings another paper, the payments and whom it is for
    are read again too. Copy and Print ask how old the paper is: one older than a minute is read again first.
  - *What the sums do not know is said beside the paper* (`BesideAPaper`): versions accepted before this one (`acceptedBefore`, which follows what
    was saved, sent and answered in its order), money given back, a deposit on record twice, a card payment that the bank still settles.
  - *Nothing keeps it*: `no-store`, no draft, no log line.
- **Whom the invoices are made out to** is one row a proposal in `proposal_bill_to`: a name, an address and the client's own reference,
  tidied as an invoice takes them (`SaveBillToSchema`). It issues nothing, and nothing waits for it: no agreement, payment or
  confirmation reads the row.
  - *What nobody can see is not a name.* A name or an address in which nothing shows is refused at its field. Control characters, and the marks
    that turn the direction of what follows them, are taken out and not refused: nobody could find in the box what to mend. A pasted tab or
    hard space is a space, and the joiners that a script needs stay. The page and the API ask the same schema.
  - *Two sides write it*, the client on their link and the commercial team on the desk, once the proposal reads as accepted
    (`readsAsAccepted`). Of an event that is off nobody is to be asked (`asks`), and what is on record can still be changed: a deposit
    that is kept is invoiced too. Open again, the link answers nothing of it and the desk only reads it (`mayChange`). Once the venue has
    archived the proposal the link still reads it and changes nothing (409 `PROPOSAL_ARCHIVED`); the office still can.
  - *A save names the revision that was read.* One begun from another is refused (409 `BILL_TO_CHANGED`) with the words as that side
    may read them. The same words again are answered as saved, without a new count, and stay whose they were. In a form that is open, a
    field that nobody typed in takes the newer value, and what was typed stays: a save never puts an older word back that nobody chose.
  - *What an erasure or the 24 months took out leaves the row*, without a word of what was there: `cleared_at` and `cleared_for` are set, the
    revision goes on, and both sides read it as "nobody has said", so a page from before it meets the change like any other. Only the office is
    told the day (`clearedAt`); why stands in the row and the audit log alone. The next save takes the mark off. Nothing deletes a row but the
    end of its proposal. How a person is found there, on somebody else's proposal too: `whole-names.ts`, and in plain words in the
    [erasure requests](../operations/erasure-requests.md).
  - *A save holds the proposal, then its own row*, and nothing else. The link is asked for again once the proposal is held, because an
    erasure closes the links in the transaction that takes the words.
  - *What each side is told differs.* The client reads "the venue", never a colleague's name, and nothing of the People Book. The office
    reads who wrote it, and the client's address on file (`known`) if they may read the People Book: read there, and never written back.
  - *The name given with the yes* (`acceptedName`) comes along to start from, and is on no record until somebody saves it.
  - *Both pages have one form and one save* (`useBillTo`). Neither calls it missing. A save whose answer never came is looked for before
    anything is said of it, and words that could not be read again say that they may be out of date. What was typed is let go only once it is on record or by a press: the desk keeps it with its other words
    (`desk-words.ts`), the client's page by the link (`unsent-words.ts`), and neither shows it under another proposal.
  - *The address on file* goes into the desk's form by a press, and a name that somebody typed there stays.
  - *An erasure and the 24-month pass* are the only others that change the row ([erasure requests](../operations/erasure-requests.md)).
- **A signature the office writes down is a record of its own kind.** One given on paper, by email or by phone is
  written down on the accepted proposal (or one archived from accepted) by a named colleague of the commercial team: the
  way, the day on the venue's own calendar (never tomorrow), who signed, and a note if one helps. The row says
  `given = 'recorded'`; it has no email address, no words of consent, no browser and no link, because nobody ticked
  anything, and a check in the database holds the two kinds apart. It is bound to the version and the hash on the
  colleague's screen, as the client's is, and both must still be the latest (409 `CONTRACT_VERSION_CHANGED`).
  - *One press, one row.* `Idempotency-Key` (a uuid) is required, as for a payment the venue took itself: the same press
    again answers with the record it made, and the key with other words is refused (`IDEMPOTENCY_KEY_REUSED`).
  - *One signature stands on a version.* `follows_id` names the signature before it: the first has none, and every other
    names one that was taken back, by a key to that row. Two partial unique indexes hold it whichever code writes. A
    client who signs while the office records comes wholly before or wholly after (both hold the proposal's row); one is
    kept and the other is told what stands (409 `SIGNATURE_ON_RECORD` for the office, `CONTRACT_NOT_SIGNABLE` for the
    client, whose page then says what is on record).
  - *Taken back once, with a reason,* by a row of its own in `proposal_contract_signature_withdrawals`; it stays readable
    and counts for nothing, and the version can be signed or recorded again. A signature the client gave on their link
    is never taken back: the service refuses it (`SIGNED_BY_CLIENT`), and so does a key in the database.
  - *Its free words* (`proposal_contract_signature_notes`, and a withdrawal's note) are the one thing that can change: an
    erasure takes them out whole when they name the person.
  - *The client's link* says that the venue has the version on record as signed, the way, the day and by whom, asks them to
    say if that is not right, and offers no second signature. Never who wrote it down, nor the note.
- **Is it signed? One file answers.** `services/contract-signatures.ts` is the only reader of
  `proposal_contract_signatures`: a row there may have been taken back. The archive's refusal, the client's file and page,
  Sign, the desk's rows, its count and its panel ask it, and so does the venue's rule for confirming a booking; and
  `contract-signatures-reader.test.ts` fails when another file names the table.
  The erasure and the 24-month pass ask for a version, signed or not, and so keep both kinds.
- **What counts as not signed** is one rule (`agreementStands` in `packages/types/src/agreements.ts`) for the first screen,
  the desk's chip, its rows and the panel: an accepted proposal whose contract has no signature that stands, whose
  contract is for an earlier version, or that has none although the venue keeps terms. A venue that keeps no terms is
  told so on the row, and is not told on every screen that something is unsigned. One accepted without a price is not
  counted, listed or said to miss anything until a colleague prepares a contract for it; from then it is waited for like
  any other. The price is read from the version that was sent and accepted, never from a draft saved since
  (`acceptedWithoutQuote`, one question for the whole list); a version that cannot be read stays counted.
- **An acceptance the office writes down says so.** `POST /proposals/:id/acceptance` keeps who accepted, how (by phone,
  by email, on paper, in person) and the day, on the version that was sent, named by number. Its history line has the way and
  the day (`accepted_how`, `accepted_on`), the colleague's account and the moment, and reads "Accepted by phone on 26
  December 2026, recorded by Catherine Tait." ("a former colleague" once the account is gone or was emptied: `colleagueName` in `packages/types/src/notes.ts`); it never reads as the
  client's own press. It is a route of its own, so an API from before it answers that it has none and
  drops no name in silence.
  An acceptance cannot be taken back, so the form has no way chosen beforehand.
- **It is about the client the form was opened on.** The desk's row gives the record its client was read from
  (`clientRecordId`: the contact's or the enquiry's, null for neither), and the form always sends it back. The route reads the
  client again (`heldProposalClient`), and where it is another record, or none, or one where there was none, it answers 409
  `PROPOSAL_CLIENT_CHANGED` and writes nothing. No change of the client can commit between that comparison and the record: the
  deal's contact is held `FOR SHARE` before the proposal, then the proposal, its enquiry and the deal, which is
  [the one order](the-spine.md#the-lock-rules-later-stages-keep) of the writers. Where the deal has taken another contact or
  enquiry between the reading and the hold, the press answers `RETRY`. The same press sent again is answered before all this,
  as it was the first time. The form starts afresh for the client the proposal has now, and says why.
- **The client reads whose word an acceptance is.** `buildClientSafeProposal` adds `accepted.recorded` (in whose name, how,
  which day, when it was written; never which colleague) for one the office wrote down, and leaves `accepted.by` empty.
  Their page and its print then say "The venue recorded your acceptance on 27 December 2026, as Ada Client gave it by phone
  on 26 December 2026.", and the contract and the deposit speak of the proposal "the venue recorded as accepted"
  (`standingSentence`, `acceptedWords` in `proposal-document-format.ts`). An acceptance on their own page keeps its words, and
  so does one marked before the way was kept, which says only the day. A page open since before this shows the day and no
  name. For any version but the one accepted now the contract and the deposit name nobody.
- **New facts travel beside the old answers.** A page left open since before these reads `StaffContractViewSchema`,
  `StaffContractVersionSchema` and `ClientContractViewSchema` strictly and would fail on a new key, so where a contract
  stands is an answer of its own (`GET /proposals/:id/agreement`, `GET /proposal-share/:token/contract/record`). The
  staff's one brings the contract with it, so the desk asks one question, and `GET /proposals/:id/contract` only where
  that one could not be read. A page left open since then shows a version the office recorded as not signed, and a Sign
  begun on it is refused. One thing it cannot read: a
  contract prepared for a client without an email, whose `client.email` is null. Behind a newer page, an older API answers
  404 to these routes; the page says that it could not read them, calls nothing unsigned and offers no recording. A press that meets one
  (`routeNotThere` in `packages/web/src/lib/older-api.ts`) is told that Venviewer is being updated. That 404 is the plain
  `NOT_FOUND`, so these routes' own have codes of their own (`PROPOSAL_NOT_FOUND`, `SIGNATURE_NOT_FOUND`, `VENUE_NOT_FOUND`).
- **The desk asks little.** Each member of staff has 200 questions a minute (`middleware/rate-limits.ts`), and an accepted
  proposal is shown with six besides its own. So a proposal stepped to with Previous or Next (or `k` and `j`) is asked for
  alone, and what stands with it once it has been on screen for `STEP_SETTLE_MS`; one opened from the list, the address or
  the first screen is asked for whole at once. A venue's rooms are asked for once a visit. Ten quick steps ask 16
  questions; they asked 90. A part refused with 429 all the same says so and is read once more by itself, after the time
  the answer gives and a few seconds of its own, never while nobody looks at the page
  (`components/dashboard/proposals/use-after-limit.ts`); refused again, it is left to the person. The journeys keep to the
  same limit ([who does which job](../../packages/web/e2e/journeys/README.md)).
- **Every version can be read, and the client's copy prints.** The desk opens any version whole (parties, event, price with
  its lines, terms), signed or not, on an archived proposal too. The client's page prints the contract on pages of its own
  after the proposal: whole, with who signed it and when, or that it is not signed, or that the page could not tell. The
  form and the deposit's panel stay off paper.
- **Paying or signing confirms nothing.** Accepted price, payment, signature and a confirmed booking remain separate
  states (goal 06). Neither flow touches the Diary. Where a venue has [a rule for confirming](diary.md) that these meet,
  its office is told that the booking is ready, and a named person confirms it. That rule reads a deposit as the
  Proposals desk does (`standingDeposits` in `services/desk-deposits.ts`), and holds the proposal `FOR NO KEY UPDATE` and the
  card payments `FOR SHARE`: a new way to change either keeps the holds above.
- **An accepted proposal leaves accepted only with nothing due.** Archiving it, any other move the admin's override
  makes out of accepted, and a platform admin's delete of it are refused with 409 `DEPOSIT_OR_SIGNATURE_DUE` while
  money or a signature is due, and `details` says which (`{ deposit, contract, contractVersionId, contractVersion }`,
  the last two naming the latest version, by id and number, when it is unsigned). `services/accepted-due.ts` reads it
  inside the transaction that holds the proposal's row, the hold the deposit and contract routes take before adding
  either and the client's Sign takes before keeping a signature; everything that changes the deposit without that hold
  (a payment landing, a request withdrawn) only moves towards nothing due, so a read a moment behind refuses once and never archives with something due. The
  one exception: Stripe reporting, late, another amount for a payment it reported paid turns the request into a
  mismatch (once seen, a mismatch stays), which on a proposal already archived shows read only, for the venue to
  settle in Stripe. Nothing else stops a proposal leaving accepted (no trigger guards the status), so any new way out
  of accepted (a bulk archive, setting a contract aside, undoing an acceptance) has to ask `acceptedDue` first,
  inside the same hold. Money is due on the request in force (`depositDue` in `packages/types/src/deposits.ts`,
  which answers no for any withdrawn request):

  | Request state (its attempts) | Due? | Why |
  | --- | --- | --- |
  | requested (page open, declined, bank payment failed, page lapsed) | yes, `unpaid` | the client can still pay |
  | processing | yes, `paying` | a bank payment can still fail |
  | mismatch (another amount or currency, or no amount) | yes, `mismatch` | the venue must look at it; it can be withdrawn |
  | paid, partially_refunded | no | paid as asked; a refund is the venue's doing |
  | refunded | no | this request can never be paid again |
  | withdrawn, whatever its attempts came to (paid as withdrawn, a bank payment on its way, another amount) | no | not in force; what it holds is the venue's to settle in Stripe |

  A signature is due while the latest contract version has none that stands, the client's own or one the office wrote
  down (one taken back counts for nothing): an earlier signed version does not sign it, and an
  earlier version left unsigned when its terms were replaced is never owed (it can no longer be signed). The desk
  says why beside Archive, one sentence per reason, and leads to the deposit's own section; once a section below has
  read again, its own reading stands (money still due in other words, or newly due, is said; only nothing due takes
  a reason away, and the contract's only by a signature shown on the very version refused), and if none is left the desk still says
  the press did not go through. Once archived from accepted, the desk shows the contract and the deposit read only,
  as the client's link does.
- **A signature alone has one way past; money due has none.** When the refusal names only the signature, the desk
  offers "Archive without the signature", which sends the archive again with `unsignedContractVersionId`, the version
  the refusal named. The transition route archives only if, under the same hold, nothing but that version's signature
  is due (`archivesUnsigned` in `services/accepted-due.ts`): a deposit due, a version prepared since, or a version of
  another proposal is refused as before, and the field is refused (400) on any other move or beside a note. When
  the refusal names another version than the press sent, the desk says "Contract version N is now the latest."
  before offering the step again. The API itself takes the step on a first request that names the unsigned version;
  refusing once first is the desk's step. The history row the move writes in the same transaction is the record: who
  (`changed_by`), when (`created_at`) and `note` "Archived with contract version N unsigned.", built only by
  `archivedUnsignedNote` in `packages/types/src/deposits.ts`; if the row cannot be written, nothing is archived. The
  transition route refuses (400) any caller's note that reads as those words once trimmed, on any move, and the desk
  takes them as the record only on a move a person made from accepted to archived (`archivedUnsignedVersionIn`).
  The history route names each person (`changedByName`, their display name or name; an account closed since keeps
  it); only the venue's commercial team reaches it. The client's Sign keeps a signature under the same proposal
  hold, checking under it that their link still opens ([the links to a proposal](proposal-links.md)) and that the
  contract can still be signed: a signature and that archive at the same moment never both stand. Signed first, the archive is ordinary, with no such note; archived first, the client is told
  `CONTRACT_NOT_SIGNABLE` and the team gets no "Contract signed" notice.
- **No move is made twice.** Under the hold, a move into the status the proposal already has is refused (409
  `PROPOSAL_STATUS_CHANGED`, the desk's "it changed" answer) for every role: a venue admin's second press of
  Archive, from another tab or after a lost answer, would otherwise write a second archive from archived and close
  the client's link.

## Checks

```
pnpm --filter @omnitwin/api exec vitest run src/__tests__/stripe-test-mode-lock.test.ts src/__tests__/deposit-events.test.ts
VENVIEWER_PAYMENTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55476/venviewer_payments_test \
  pnpm --filter @omnitwin/api exec vitest run src/__tests__/stripe-webhook-postgres.test.ts src/__tests__/deposits-postgres.test.ts \
  src/__tests__/contract-signatures-postgres.test.ts src/__tests__/one-event-pain-points-postgres.test.ts \
  src/__tests__/proposal-archive-due-postgres.test.ts src/__tests__/agreements-table-postgres.test.ts \
  src/__tests__/recorded-signatures-postgres.test.ts src/__tests__/agreements-on-acceptance-postgres.test.ts \
  src/__tests__/schedule-standing-postgres.test.ts src/__tests__/pay-to-postgres.test.ts
pnpm --filter @omnitwin/web exec playwright test e2e/proposal-deposit.spec.ts e2e/proposal-contract.spec.ts --workers 1
```

The Postgres suites accept only the loopback `venviewer_payments_test` database, which they migrate with the whole
set. CI creates it in each Test (API) job.

## Open

- Turning deposits on in production. Blake sets, on Railway only, `STRIPE_SECRET_KEY` (the test key, `sk_test_…`),
  `STRIPE_WEBHOOK_SECRET` (the `whsec_…` of a test-mode endpoint at `https://api.venviewer.com/webhooks/stripe`, with
  the events listed in #269) and `STRIPE_DEPOSIT_VENUE_SLUG=trades-hall-glasgow`. Until then the webhook answers its
  own 404 (checked 27 November) and the desk says deposits are off. The first real test-mode payment and signature on
  a Trades Hall proposal follow.
- Retention. How long `venue_pay_to_revisions` keeps the venue's earlier bank details is for the owner to say. They are kept with the
  payments that went into them, so the same six years are proposed; until then nothing removes a row.
- Retention. The privacy page keeps signed contracts, deposits and payments for six years after the end of the financial
  year of the event. Nothing deletes them yet, and the immutability trigger means a deletion is a deliberate,
  logged administrative step (disable the trigger inside a transaction). Follow-up with the retention passes.
- Disputes (`charge.dispute.*`) are recorded as events but not shown.
- A refund that later fails can lower Stripe's `amount_refunded`. Only `charge.refunded` is read, and the largest
  refund is kept, so a failed refund still reads as refunded. Check it in Stripe.
- A client who presses Pay on a request that no longer matches its accepted version notifies the team each time
  (rate-limited to 20 an hour per link).
- Contracts now prepare themselves, so more accepted proposals have one, and more archives meet the refusal for a
  signature that is due, with "Archive without the signature" as the way past.
- A contract the client never signs is left on record unsigned once the venue archives without the signature; no
  route takes a prepared version back (versions are immutable). Its deal stays won, and revenue's accepted count
  includes it.
- A payment Stripe reports on a withdrawn request (paid as it was withdrawn) can land after such an archive: a
  withdrawn request is never due. It shows on the archived proposal, read only; settle it in Stripe.
- A report from Stripe of another amount, arriving after the archive, turns a paid deposit into `mismatch` on an
  archived proposal (a mismatch, once seen, stays). It shows on the desk, read only; check it in Stripe.
- A proposal the admin's override moves out of accepted (once nothing is due) to anything but archived keeps its
  contract and deposit in the database, but neither the client's link nor the desk shows them: both show them only
  for a proposal archived straight from accepted.

# Deposits and contract signatures (Plan 19 L5)

What happens after a client accepts a proposal: the venue asks for a deposit, which is paid on Stripe Checkout in
**test mode only**, and prepares a contract, which the client signs with a simple electronic signature
(Electronic Communications Act 2000 s.7). Built 27 October 2026 in PRs #269 (schema, gateway, webhook), #273
(deposit flow), #283 (contract signature) and #284 (acceptance tests), then corrected after an independent
adversarial review the same day. Merged on 29 October through #284 (`6dc3c002`), the migration renumbered 0104
at the merge slot, and in production since. Deposits stay off there until the Stripe variables are set (below).

## Where it lives

| Piece | Code |
| --- | --- |
| Shared contracts | `packages/types/src/deposits.ts`, `contracts.ts` |
| Tables | `packages/api/drizzle/0104_deposits_and_signatures.sql`, `db/schema.ts` (`proposalDepositRequests`, `depositPayments`, `proposalContractVersions`, `proposalContractSignatures`); `stripe_events` (0018) is the webhook's idempotency log |
| Stripe boundary | `services/payments/deposit-gateway.ts` (the only code holding the key; stripe-node pinned), `stripe-mode.ts` |
| Webhook | `routes/stripe-webhook.ts` → `services/payments/deposit-events.ts` (parse, fold) → `deposit-ledger.ts` (once, under lock) |
| Deposit routes | `routes/deposits.ts`, `services/deposits.ts` |
| Payments the venue took itself | `packages/types/src/payments.ts`; `drizzle/*_payments.sql`, `db/schema.ts` (`payments`); `routes/payments.ts`; `services/payments/hand-payments.ts` (writes), `recorded-payments.ts` (reads) |
| Contract routes | `routes/contracts.ts`, `services/contracts.ts`, `services/proposal-client.ts` |
| Web | `components/proposal/ClientDeposit.tsx`, `ClientContract.tsx` (share page); `components/dashboard/proposals/DepositPanel.tsx`, `ContractPanel.tsx` (desk); `pages/LegalPage.tsx` (privacy) |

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
  reason; money returned to the client is a row of its own, never more than is recorded as held. The one change let
  through takes the free words out when an erased person is named in them.
  - *One press, one row.* `Idempotency-Key` (a uuid) is required. The same press again answers with the record it made, as
    it stands now; the key with other words is refused (`IDEMPOTENCY_KEY_REUSED`).
  - *A likely slip is asked about once.* 409 `PAYMENT_CHECK` answers with what was found, and the same press naming each
    check's `key` in `confirmed` records it. Asked about are the same amount as a record that stands, with the same
    reference on any day, or paid the same way within a week of it whatever the two references say, for two people seldom
    copy one bank line alike; money for something else of exactly the amount the deposit in force still wants; more than
    the client accepted; and a day over 180 days ago. Every record alike is a check of its own, the most alike first (of
    the same day, then of the same reference, then of the same week, then the newest), five at the most in one question,
    which says how many more there are (`moreAlike`) and asks about those next. A key names the record or carries the
    figures, so a yes is never a yes to something that came up since.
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
  A trigger refuses UPDATE, DELETE and TRUNCATE of versions and signatures. A change makes a new version. A save may
  say which version its terms were begun from (`basedOn`, 0 for none): when staff are shown a newer one it is refused
  with 409 `NEWER_CONTRACT_VERSION`, asked under the proposal's hold, and nothing is stored. The page
  and the sign route ask the same question (`signable`), so the page never offers a signature the route refuses.
  Preparing the same terms again answers with the version on record and the signature the client may have put on it since.
- **Every version can be read, and the client's copy prints.** The desk opens any version whole (parties, event, price with
  its lines, terms), signed or not, on an archived proposal too. The client's page prints the contract on pages of its own
  after the proposal: whole, with who signed it and when, or that it is not signed, or that the page could not tell. The
  form and the deposit's panel stay off paper.
- **Paying or signing confirms nothing.** Accepted price, payment, signature and a confirmed booking remain separate
  states (goal 06). Neither flow touches the Diary.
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

  A signature is due while the latest contract version has none: an earlier signed version does not sign it, and an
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
  hold, checking under it that the contract can still be signed: a signature and that archive at the same moment
  never both stand. Signed first, the archive is ordinary, with no such note; archived first, the client is told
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
  src/__tests__/proposal-archive-due-postgres.test.ts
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
- Retention. The privacy page keeps signed contracts, deposits and payments for six years after the end of the financial
  year of the event. Nothing deletes them yet, and the immutability trigger means a deletion is a deliberate,
  logged administrative step (disable the trigger inside a transaction). Follow-up with the retention passes.
- Disputes (`charge.dispute.*`) are recorded as events but not shown.
- A refund that later fails can lower Stripe's `amount_refunded`. Only `charge.refunded` is read, and the largest
  refund is kept, so a failed refund still reads as refunded. Check it in Stripe.
- A client who presses Pay on a request that no longer matches its accepted version notifies the team each time
  (rate-limited to 20 an hour per link).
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

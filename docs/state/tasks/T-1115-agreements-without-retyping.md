# T-1115: agreements without retyping

- Status: In progress
- One migration, 0128: three tables, new columns on two. No setting to change.
- Impact: 4. Effort: four days. Dependencies: [T-943](T-943-payments-the-venue-took-itself.md), which this stands on.
- Source: job 7 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): record a signed
  agreement.

## What changes

A client who had accepted could not sign until somebody at the venue typed the terms again and pressed a button. One who
signed on paper, by email or by phone could not be recorded at all, except by signing on the client's own link in the
client's name. A proposal accepted by phone could be marked accepted on the page only with nobody's name, no way and no day
against it, and an email missing from the deal held up all of it.

- **The venue keeps its own terms once, in Venue settings.** An administrator or a manager changes them; the rest of the
  commercial team reads them. The page says what saving does before the press.
- **The agreement prepares itself the moment a client accepts**, from those terms, and is on the client's page at once.
  Where it cannot be prepared the acceptance stands, and the desk and the team's notice say why and what puts it right.
- **A proposal accepted without a price** (a room plan, say) gets no agreement by itself and is not counted as missing one.
  The panel says why, and prepares one for whoever wants it; that one is then waited for like any other.
- **"Mark it accepted"** on a proposal that was sent: who accepted, how and on which day. It says first what follows. It is
  about the client that the form was opened on: where the proposal is for another by then, or for nobody, nothing is
  recorded, and the page says so and shows who it is for now. The history says who
  recorded it, and the client's page says that it is the venue's record of their yes, with the way and both days.
- **A signature given on paper, by email or by phone is written down** beside the contract: the way, the day, who signed.
  It never pretends to be the client's own. A wrong one is taken back once, with the reason, and stays in the list.
- **Each accepted row of the Proposals list says where its agreement stands**, and "Agreement not signed" lists those
  nobody has signed. Choosing one opens it with the signature written out as it is most likely to be.
- **The first screen after signing in says how many agreements are not signed**, in one quiet line that leads to those
  proposals: from there it is the proposal, then one press.
- **The client's link** says that the venue has the agreement on record as signed, the way, the day and by whom, asks them to say
  if that is not right, and offers no second signature. It never shows who wrote it down, nor the note.
- **Stepping through the proposals asks little of the server.** What stands with a proposal is read once somebody stops at
  it. Where too much was asked in a minute all the same, each part says so and reads itself again once.
- **Somebody who gave no name is never named by their number.** The list and the panel show it, to find them by. Both forms
  open empty and ask for a name, and an agreement is made out to nobody by a number: the desk says that there is no name yet.
- **A client without an email** can have an agreement. It cannot be signed on the link, and both pages say so.
- **Job 7 is walked** ([the journeys](T-940-the-journeys.md)): a client accepts and signs on their link with no press by the
  staff; one signed on paper is three presses from the first screen, with nothing typed.

## Rules

- An agreement on record is never replaced by one that prepares itself, and saving terms changes none that is on record.
- At most one signature stands on an agreement. The database holds that by itself, whichever code writes.
- A signature the client gave on their link is never taken back by the venue.
- One press records one signature. The key is made when the form opens, so the same press sent again after a lost answer
  answers with the record it made.
- Whether there was a price is read from the version the client accepted, never from a draft saved since. A quote of nought is
  no price.
- Whether an agreement is signed is asked in one place ([deposits and signatures](../../engineering/deposits-and-signatures.md)).
- A page that meets an API from before this says that Venviewer is being updated, never that the proposal is gone: each new
  route's own "not found" has a code of its own.

## What is kept about people

- **Where a person is named.** `proposal_contract_signatures`: who signed. `proposal_contract_signature_notes` and
  `proposal_contract_signature_withdrawals`: only as far as a colleague's free note names somebody.
  `proposal_status_history` and `proposals` keep how, on which day and by whom a proposal was accepted, with the colleague's
  note. The colleague who wrote a signature down, took one back or saved the terms (`venue_contract_terms`) is kept as an
  account's id; once that account is gone, or was emptied, the page says "a former colleague". The agreement itself names its client, and
  their email where the venue has one.
- **The 24 months.** A client with an agreement, signed or not, is kept with the booking's records and never comes up for
  removal by age. At a venue that keeps its terms here, that is everybody who accepts from then on. Marking a proposal
  accepted counts as contact on the day it is typed, not on the day the client said yes. Writing a signature down, or taking
  one back, does not count as contact; the agreement it stands on already keeps the client.
- **An erasure.** It refuses a client whose own proposal has an agreement, signed or not, and leaves the agreement, the
  signature and the signer's name as they are: they are kept for the life of the booking and six years after the end of the
  financial year, by the rule for contracts that the privacy page already gives. Nothing removes them by itself when those
  years are over. On another client's agreement, a colleague's note that names the erased person is taken out whole; if
  they signed it, their name stays, as that client's record. [Erasure requests](../../operations/erasure-requests.md) has the
  tables.
- **Written down by the office never reads as signed by the client.** An acceptance reads "Accepted by phone on 26 December
  2026, recorded by Catherine Tait." in the desk's history, or "by a former colleague" once that account is gone or was emptied. A signature reads "recorded by the venue" on the desk, with who wrote it
  down and when, and "the venue team has this version on record as signed" on the client's page and its print; one given on
  the link reads as signed there. The colleague who marked a proposal accepted, and the moment, are kept in the history's row.
  The client's page and its print say of such a one "The venue recorded your acceptance on 27 December 2026, as Ada Client
  gave it by phone on 26 December 2026. If that is not right, please tell the venue team.", and name no colleague. The
  contract and the deposit there say "the venue recorded as accepted", never "you accepted". One the client gave on the page
  reads as before.
- The privacy page's own words are not changed by this task.

## Going back

The tables and columns stay, with what was written in them. An older version reads a recorded signature as the client's
own wherever it asks only whether there is one, also when it was taken back, and shows the client an acceptance the office
wrote down as given by them. It does not know an agreement with a client who has no email: neither the desk nor the client's
page shows it there. So once a real one of any of these is recorded, take back the pages and keep the API. Taking the terms out in Venue settings stops agreements from preparing themselves at once,
with no release.

## Proof

- On a real database: `agreements-table-postgres.test.ts`, `recorded-signatures-postgres.test.ts`,
  `agreements-on-acceptance-postgres.test.ts`, `contract-signatures-postgres.test.ts`, `proposals-desk-postgres.test.ts`,
  `people-erasure-postgres.test.ts`, `client-file-postgres.test.ts`.
- The migration as written: `agreements-recorded-migration.test.ts`.
- `agreements.test.ts` (the shared rules, and the pages' reading of them), `contract-signatures-reader.test.ts`,
  `agreement-format.test.ts`, `signature-press.test.ts`, `acceptance-format.test.ts`, `RecordedSignatures.test.tsx`,
  `ContractPanel.test.tsx`, `ContractTermsSettings.test.tsx`, `ProposalsDesk.agreements.test.tsx`, `ProposalsDesk.steps.test.tsx`,
  `ProposalsDesk.reads.test.tsx` (what the desk asks for, counted),
  `EnquiriesAgreementsLine.test.tsx`, `use-agreements-unsigned.test.ts`, `DashboardPage.agreements-link.test.tsx`,
  `ClientContract.test.tsx`, `ClientDeposit.test.tsx`, `proposal-document-format.test.ts`, `ProposalPage.test.tsx`.
- In a browser: `proposals-desk.spec.ts`, `proposal-contract.spec.ts`. The journey of job 7.

## Open

- The privacy page does not yet speak of a signature the office writes down, nor of an agreement that prepares itself.
- The desk says "agreement" on its rows and "contract" on the panel and on the client's page, for the same thing.
- A client who accepts on the page is not told there, before they press, that an agreement follows.
- The two browser suites walk this inside cases they had already; it has none of its own there.

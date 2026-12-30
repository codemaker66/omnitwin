# The links to a proposal

**Read this when:** changing how a client's link to a proposal is made, read or closed, adding a route under `/proposal-share/:token`, or saying
on the desk what a link does.

A link is a row of `proposal_share_tokens`: the hash of the token in its address, never the token. The address is shown once, to whoever made it.
Venviewer emails none of them: a colleague copies the link into their own message to the client. Whoever holds it can open it. The desk makes them
(`POST /proposals/:id/share-token`), and so does the planner's Share panel, by the same route.

## When one opens

Two things decide it, and both must hold:

1. **The link itself**: it is not closed (`revoked_at`), and not past its last day (`expires_at`, which nothing sets today).
   `resolveProposalShareToken` asks this for every route a link has.
2. **Where the proposal stands** (`presentedStatus`): sent, changes asked for, accepted, declined or expired; archived only where it was accepted.

The desk reads the two apart. `openLinks` and `closedLinks` count the first, `linkOpen` is the second. The team's own preview
(`GET /proposals/:id/preview`) answers `linkOpen` with both together, because it shows what the client would see.

## Closing the links that were sent

`POST /proposals/:id/close-links`, for whoever may send one at that venue. It closes every link to that proposal that opens, and answers how many
it closed and the proposal as the desk then reads it.

- **The proposal stays where it stands**, with its answers, agreement and money. A link made afterwards opens; a closed one never does again.
- **It takes the proposal's hold first**, as making a link does and as everything does that a client sends from one. A link that is being made at
  that moment is closed with the others. What a client was sending (a message, an answer, a signature) is on record before the links are closed,
  or not at all: each of those asks `linkStillOpen` once it has the hold. **A new route that keeps something a client sends has to ask it too.**
- **Pressed twice it does no harm.** The second press closes nothing, and the hour of the first stays.
- **One line in `general_audit_log`** (`proposal.links_closed`): who, when, which proposal and how many. No name and no address of a link. A press
  that closed nothing writes none.
- **A closed link answers as one that never was**, on every route a link has, so nobody learns from it that there is a proposal, or why it is closed.
  The page says "The link may have expired or been withdrawn. Please ask the venue team who sent it for a current copy."

An erasure closes the person's links with the same column ([erasure requests](../operations/erasure-requests.md)), so `closedLinks` counts those too.

## What is not closed with them

- **The client's own event page.** They sign in to it, and no link opens it ([client event access](event-client-access.md)).
- **A view-only link to a room plan**, which the planner makes beside its PDF (`configuration_view_tokens`), and **a supplier's pass**
  ([supplier passes](supplier-passes.md)): they open a plan or a supplier's own page, not the proposal, and have endings of their own.
- **A card page at Stripe that is open already.** It can be paid until it lapses, and the payment is kept as any other. No new one opens from a closed
  link.
- **The six-letter share code** of proposals from before links had tokens. It stopped opening by itself on a set day (`legacyShareCodeSunset`).

## Checks

`proposal-close-links-postgres.test.ts` reads the routes under `/proposal-share/` from the server itself: one that is added later fails there until the
suite says what is sent to it. The desk's side is in `ProposalsDesk.steps.test.tsx` ("the links sent so far, closed by the office").

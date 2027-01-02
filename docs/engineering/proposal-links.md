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

The desk reads the two apart. `openLinks` and `closedLinks` count the first, `linkOpen` is the second. `madeLinks` counts every link that was ever
made: no link is taken off, so that number only grows. `linkOpenedAt`, when a link was last opened since the proposal was sent, asks only those that
open: after a closing, a new link has not been opened yet. The team's own preview (`GET /proposals/:id/preview`) answers `linkOpen` with both
together, because it shows what the client would see.

## Closing the links that were sent

`POST /proposals/:id/close-links`, for whoever may send one at that venue. It closes every link to that proposal that opens, and answers how many
it closed and the proposal as the desk then reads it.

- **The proposal stays where it stands**, with its answers, agreement and money. A link made afterwards opens; a closed one never does again.
- **It closes what the person saw.** The page sends `madeLinks` as it stood when it asked. While a link that was made since opens, nothing is closed
  and the answer is 409 `LINK_MADE_SINCE`; the desk says so, with how many open now, and the next press is about those. It is the number that
  were made and not the number that open, because one closed and one made leave as many open as before. A page that sends no number closes them all.
- **It takes the proposal's hold first**, as making a link does and as everything does that a client sends from one. A link that is being made at
  that moment counts as made. What a client was sending (a message, an answer, a signature) is on record before the links are closed, or not at
  all: each of those asks `linkStillOpen` once it has the hold. **A new route that keeps something a client sends has to ask it too.**
- **The team is told of all that is on record,** also where the links close between the client's message and its notices, which are written after it.
  `recordProposalLifecycleChange` asks whether what the client wrote still stands as they wrote it (an erasure deletes it, or takes their name out of
  it), and not whether their link opens.
- **Pressed twice it does no harm.** The second press closes nothing, and the hour of the first stays.
- **One line in `general_audit_log`** (`proposal.links_closed`): who, when, which proposal and how many. No name and no address of a link. A press
  that closed nothing writes none.
- **A closed link answers as one that never was**, on every route a link has, so nobody learns from it that there is a proposal, or why it is closed.
  The page says "The link may have expired or been withdrawn. Please ask the venue team who sent it for a current copy." Whoever comes back to it
  from the card page, and nobody else, reads one sentence more: "If you have just paid, your payment goes to the venue all the same." The page
  knows them by `?deposit=returned`, which `DepositReturnPage` puts there. It does not say that the money has arrived: a bank payment can take
  days, and what became of it is on record at the venue.
- **For good, on a proposal that is archived, declined or expired.** The desk makes no link for one that stands so (`linkCanBeMade`), so its question
  says that no new link can be made, and what the client can no longer read there: the agreement, their payments, or both, as the sections
  below have read them. The route that makes links does not refuse such a proposal by itself; no page offers it.

An erasure closes the person's links with the same column ([erasure requests](../operations/erasure-requests.md)), so `closedLinks` counts those too.

## What the desk says once none opens

`linksClosed` (`proposals-desk-format.ts`) is asked wherever a sentence says what the client does on their link: signs, pays, writes, reads a reply,
sees what the office wrote down. Where every link is closed, the words are `issueOneTo` ("The client has no link that opens. Issue a new one so that
they can sign."), `linkShows` for what a link shows, or `NO_LINK_OPENS`. **A new sentence about the client's link has to ask it too.** The row of a
proposal that is sent or accepted says "links closed".

The line that takes the button's place has the keyboard and is said by nothing else, so a screen reader has it once. It is held in sight
(`useAnswerInSight`, `focusInSight`): the proposal is read again behind it, and what that says above the line comes and goes while the page
still glides to it.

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

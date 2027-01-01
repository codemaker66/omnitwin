# T-NNN: the office can close the links to a proposal that it has sent

- Status: In progress
- No migration and no setting. API and web, in one change that needs no other.
- Impact: 3. Effort: half a day. Dependencies: none.
- Source: job 19 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): a link that got into the wrong
  hands can be closed by the office itself.

## What changes

A proposal goes to a client by a link that a colleague copies into their own message. Whoever has the link can open it.

- **On the desk, under "Next step", there is "Close the links sent so far…"** while a proposal has a link that opens, whether it is sent, accepted or
  declined. It asks once: "Nobody can open this proposal by a link you have sent, the client included, until you send a new one."
- **Where no new link can be made, it says that it is for good.** That is a proposal that is archived, declined or expired: "Nobody can open this
  proposal by a link you have sent, the client included, and no new link can be made for it." Where an agreement or a payment stands on it, the
  question adds that the client can no longer read it there.
- **It closes what the person saw.** Has somebody made another link while the question stood there, nothing is closed: "A new link has been made since.
  Nothing was closed. 2 links open this proposal now." The next press closes those too.
- **Afterwards the same place says so**: "The links sent so far are closed, so nobody can open this proposal by one. Issue a new link if the client
  should read it." The row in the list says "links closed" of one that is sent or accepted, and so does the team's own preview in its words. A link
  that was shown there to copy is no longer offered. The line has the keyboard, and stays in sight below a phone's header while the proposal is
  read again behind it. A screen reader has it once.
- **Nothing on the desk speaks of a link that opens any more**: not beside the agreement, the deposit, the payments and signatures that the office
  writes down, the conversation, an answer that is recorded, or before a proposal is withdrawn. It says what helps: "The client has no link that opens.
  Issue a new one so that they can sign."
- **"The link was last opened" is said of links that open.** After a closing and a new link it says that it has not been opened yet.
- **A new link opens, and the closed ones stay closed.** The desk no longer says of closed links that they keep working.
- **If no answer comes**, the desk reads the proposal again. With no link open it is done. With one still open, or where the proposal cannot be read,
  it says that nobody can tell and that pressing again does no harm.
- **Somebody who opens a closed link** reads "This proposal link isn't available", and whom to ask. It is the page of a link that never was, so it gives a
  stranger no reason and no name. Whoever comes back to it from the card page reads one sentence more: "If you have just paid, your payment goes to
  the venue all the same."
- **The preview goes on saying where the proposal stands.** One that was accepted reads and prints as accepted, whatever became of its links.

## What stays as it is

- The proposal, its answers, its agreement and its money. Nothing is told to the client, and nobody is written to.
- What is open by another way: the page of the client's own event, which they sign in to; the view-only link to a plan, which the planner makes beside its
  PDF; a card page at Stripe that they have open already, until it lapses; a supplier's pass.
- Which links are a proposal's own: those made on the desk and those made in the planner's Share panel. Both are closed.
- Links go in the colleague's own message, from their own mailbox. Those are closed like any other: the message stays where it is, and its link
  stops opening.

## Rules

- For whoever may send a link: the venue's sales, staff, managers and administrators, and Venviewer's own administrators. A hallkeeper may not, and
  another venue is told that there is no such proposal.
- All of a proposal's links or none: Venviewer cannot tell which of them went to whom.
- One line in the general audit log says who did it, when and how many. It holds no name and no link.
- What the client was sending as the links were closed is on record before that, or not at all. That holds for a signature too. The team is told of
  whatever is on record.
- How it works inside: [the links to a proposal](../../engineering/proposal-links.md).

## Between the site and the API

A desk beside an API that cannot do this offers no such button, and an older desk beside the new API is as it was. A page that does not say how many links
it showed, and an API that does not ask, close every link that opens. For a page opened before a release that took it back, the press says that it
cannot be done just yet and that the links are as they were.

## Going back

By taking the change back. **Links that were closed stay closed**: the older API reads the same column. The desk then says of them again that they keep
working, and has no button to close one.

## Proof

- On a real database, through the API's own routes: `proposal-close-links-postgres.test.ts` (who may, another venue, two at once, a link that is being
  made meanwhile or was made since, what a client was sending meanwhile and what the team is told of it, every route that a link has, and what is not
  closed with them).
- On the desk: `ProposalsDesk.steps.test.tsx`, `proposals-desk-format.test.ts`, `deposit-format.test.ts`, `proposal-memory.test.ts` and the suites of the
  agreement, the deposit, the payments and the signatures. The preview: `ProposalPreviewPage.test.tsx`. The client's page: `ProposalPage.test.tsx`.

## Open

- The planner's Share panel goes on showing the link that it made for as long as its tab is open, also once that link is closed.
- The number of this task, which the release owner gives.
- A look at the live page after the release, by closing the link of a proposal made for that at a test venue.

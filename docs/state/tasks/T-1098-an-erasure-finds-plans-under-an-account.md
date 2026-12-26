# T-1098: an erasure finds the plans a person made under their own account

- Status: In review, in the pull request that adds this file. No database change, no page.
- Impact: 4. Effort: half a day. Dependencies: T-993, which takes a name out of a plan's stored document. It has to be live before a
  plan can be sent from the new planner ([T-1052](T-1052-the-groundwork-for-sending-a-plan.md)).
- Source: the independent reading of T-1052.

## What was wrong

When a person asks a venue to erase them, `POST /people/:personId/erase` takes their name out of the layouts that their enquiries,
proposals and events lead to. A plan they made under their own account and never sent stands on none of these, so their name stayed
in its name, its pieces, its stored document, its saved versions and its sheets. The runbook had it looked for by hand.

The runbook also had the account closed and its address blanked first, and that address is what tells whose account it is.

## What changed

- An erasure somebody asked for also takes the layouts at that venue that an account of theirs owns now, deleted ones among them.
  Only their name and addresses leave those. The layouts, their owner and the account stay.
- An account is theirs when its sign-in address is on their own record at the venue and on no other live person's. An address that
  stands only on an enquiry of theirs is not enough: a planner may have sent it for them.
- That rule cannot see everything. A record made from a planner's enquiry has the planner's address on it, and nothing stored says
  so. The runbook now has the office look at whose addresses, numbers and names stand on a record before the route is run, and give
  somebody else a record of their own, after which the route leaves their account alone. No page calls the route.
- The route may be silent for longer than 30 seconds, as the long clean-ups may. Without that a long erasure went through, and the
  office saw an error and no counts.
- An account on the venue's own team, or a platform administrator's, is left out. Its layouts are made for other people's events,
  where somebody on the team is rightly named.
- They are locked with the other layouts, in the same place of the house order. A plan made or taken over between the reads and the
  locks makes the erasure answer `RETRY`, as a new deal or booking does.
- The 24-month pass does not take them. Nobody asked, the account goes on, and its owner may be planning in it.
- The runbook says to run the route before the account is closed, and what is still looked for by hand.

## What is still looked for by hand

The layouts of a team member's account; of an account whose address is not on the person's record, or is another live person's too; of
somebody who has no record at the venue, until they are given one; a layout another account has
taken over, or that nobody signed in owns; and everything of a person the route refuses (a booking or a contract the venue keeps).
A layout that somebody else has taken over is not theirs any more, and an erasure deletes no layout at all.

## Held by

`erasure-plan-document-postgres` on PostgreSQL: a plan kept as rows, one kept as a document and a deleted one; an account of another
venue's team; and, each left as it was, a plan at another venue, one taken over, a planner's who sent their enquiry, one under an
address two people share, one of the venue's own team and a platform administrator's; the 24-month pass; and a plan made while the
erasure waits.

## Open

- An erasure searches the whole text of every saved version of every layout under the account while it holds them. What that takes
  for an account with very many saves is measured in the pull request.
- Whether a person's room name is also the venue's (a room named after somebody with the same name) is not told apart in a sheet:
  their name leaves it there too.

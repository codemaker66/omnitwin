# T-1155: who on the client's side may see an event

- Status: In progress
- One new table, `event_participants` (migration `0130_event_participants`, additive), with a row for everybody who saw an event
  before it. No setting to change.
- Impact: 5. Effort: three days. Dependencies: none.
- Source: goal 23 ([T-924](T-924-the-house-behind-the-room.md)): letting the client in to their event's page. This is the first of
  two changes. The second gives the office its screen and sends the letter.

## What changes

A client who enquired, accepted a proposal, signed and paid could sign in with that very address and find no event. They saw one only
by owning a floor plan that was linked to it, by three rules that did not agree, and nobody at the venue could link a client's own
plan.

- **One rule in place of three.** Somebody on the client's side may see an event while there is a live row for it with their account
  on it. The schedule, the client's home, messages, requests, a room's day, proposing a time and what a phone is told all ask the
  same helper (`packages/api/src/services/event-participation.ts`).
- **The venue lets a person in by their address**, to one event, and can take them off again. It holds from their next question. The
  venue is never told whether an account with that address exists, only whether somebody has taken it up.
- **They take it up themselves**, signed in with an account whose address the sign-in service has verified. "Your events" and an
  event's page do it before they read, and say plainly when it could not be checked. The address is proven at the sign-in itself: one
  that is not verified is refused there, and an account's address in our records is written only from a verified one.
- **Everybody who saw an event before still does.** The migration gives them a row, taken up.
- **Somebody with no account here gets one at their first sign-in**, with the very address that the venue wrote to and once it is
  verified: a client's account, at no venue, and nothing more. Their page then takes the event up. Anybody else without an account is
  refused as before, in the same words, and never told that there is an event. In front of an event's page and "Your events" the
  refusal now says to sign in with the address that the venue wrote to, and keeps the page's address through that.
- **An event page opens without a floor plan**, with the event's times and rooms.
- **A client who owns a linked plan and is not let in** keeps the plan, and reads "Ask the venue for the hours" on its sheet. The sheet
  says of an event only what its reader is let in to, also to a colleague from another venue.
- **The same answer for an event that is not theirs and for one that is not there**, at every door that is asked for an event.

## Rules

- Nothing else lets a client in: not a plan, not an address on an enquiry, a proposal or a contract, not the People Book.
- Taking up changes no role and makes no account: the first sign-in makes it, for a row that stands, that nobody took up, and whose
  event and venue are there. An account on record, an invitation to a team and an approved domain come first and decide alone. An
  account that works for a venue takes up nothing, and is told so.
- Taking a client's plan out of an event no longer closes the event's page to them. Taking them off the event does.
- An erasure deletes what let the person in. The 24-month pass keeps somebody while an event that they are let in to is ahead or was in
  those months; being let in is no contact by itself. A row of somebody the venue has no record of is deleted 24 months after the last
  day of its event.
- A deleted account, and somebody taken off a venue's team, lose what let them in there.

[Client event access](../../engineering/event-client-access.md) has the whole rule and its limits.

## Going back

Once the migration has run, its file, its journal entry and the table stay, whatever else of the release is taken back: a build whose
journal lacks a migration that the database has is refused before it starts. The release before this one never looks at the table. It
lets people in by the plans they own, as it did: somebody let in by a row alone sees nothing there until this release serves again (an
account that their first sign-in made stays, a client's, and nobody new gets one that way), and somebody taken off who owns a linked
plan sees the event again. An erasure made meanwhile does not reach the table, so whose it was has to be noted and their rows taken away
afterwards ([the deploy flow](../../operations/deploy-flow-current.md) has it among its standing rules).

## Not in this change

- The office's screen for who is let in, and the letter that tells the client. Both come with
  [the second change](T-1156-the-office-lets-a-client-in.md), and the two go live together or directly one after the
  other: until then nobody at the venue has a screen for taking somebody off.
- What becomes of an account that a first sign-in made, once nothing is left that it opens. Nothing removes it today, as nothing
  removes any other client's account that is left empty.
- Linking a client's own plan to an event is still refused (`CONFIGURATION_OWNER_IS_CUSTOMER`).

## Checks

- On a real PostgreSQL: `event-participation-postgres` (the rule, letting in, taking up, two writers at once),
  `client-first-sign-in-postgres` (from an address nobody knew to the open page, who is still refused, and a sign-in beside a
  removal, a deletion and a team's invitation), `client-doors-postgres` (every door there is, for an event that is theirs,
  another's and none, and once more after they are taken off), `event-participants-migration-postgres`, and the erasure's, the
  24-month pass's and the sheet's own cases in `people-erasure-postgres` and `hallkeeper-progress-postgres`.
- `invitation-auth`, `run-cleanup`, `admin-dietary-retention`, `WorkspaceAccess` and `auth-components`.
- `event-participants-migration` (the text of the migration), `event-participation` (the shared shapes), `ClientEventPage.invitations`,
  `ClientHomePage`, `sheet-facts`, `HallkeeperWorkspace` and `HallkeeperPage`.
- `living-timetable-three-identities.spec.ts` lets its client in and takes them off. It needs the live stack, so it has not been run.

# T-1008: a save on the server never undoes somebody else's

- Status: In review
- In the pull request that adds this file. API only: no page and no database change.
- Impact: 3. Effort: one day. Dependencies: none. Part of T-924 (goal 23).
- Source: the December 2026 review of the whole repository. Each finding was read again on the code of 23 December.

## Repaired

- **Venue settings.** Two administrators who changed two different settings at the same moment each wrote the whole row
  back from what they had read, so one change was undone without a word. A change now writes the settings it names and no
  other, also when both are the venue's first.
- **A review decision is made once.** A second person's decision on a review wrote over the first one and its reason. It is
  now refused with 409 `REVIEW_GATE_ALREADY_DECIDED`, and the answer carries the decision that stands. The same press sent
  again finds its own decision and is recorded once. The person is judged again from their row, under a lock, so somebody
  taken off the team a moment before decides nothing; and a review of a deleted layout is not there to decide.
- **The evidence summary says what was decided.** A plan whose reviews had all been refused, or whose evidence was only
  partial, was called current as soon as nothing was open. Partial evidence and a refused review now stand as unresolved,
  and refused and waived reviews are counted in words.
- **The evidence pack** is made once when it is asked for twice at once, is filed under the layout's id whatever the case of
  the letters it was asked for by, and finds Trades Hall's room package, which is filed under another slug than the venue.
- **The sign-in provider's account events.** An event without a phone number no longer empties the number the venue holds:
  Venviewer's sign-in asks nobody for one, so none there says nothing about the person. The allergy notes an account asked
  Venviewer to remember end when the account is deleted, since nobody could see or remove them after that. And the address of
  somebody who signed up without an invitation is no longer written to the server's log.

## Not in this change

- An evidence pack made from a newer sheet does not close the reviews of the one before: that needs a rule in the database.
- No page asks for a pack or decides a review yet; the pages that show the summary read the same answer as before.
- The frozen event plan and the plan generator looked for the room's package by the venue's slug too. They belong together,
  and to the work on how a plan is stored: T-926 changed both.

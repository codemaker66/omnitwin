# T-994: at the deal desk and the loadouts, nothing is called saved that is not

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 4. Effort: 2 days. Dependencies: T-966 (a move says what the person saw), T-928 (the money desks).
- Source: what the reviews of three earlier changes to these desks left for later, gathered into one list, and one gap
  found beside it: a client who lost their link after accepting.

## What has changed

- **A second closing of a deal is saved only when it is the one on record.** A colleague who marked a deal lost after
  somebody else had was answered 200, told it was done, and their reason was nowhere. `PATCH /opportunities/:id` now
  weighs a closing for the stage the deal already has against the newest line of its history: the same person, the same
  words (space around them aside), the same winner and figure. That is this person's own press whose answer was lost, and
  it is answered as saved, with nothing written twice. Any other is refused, 409 `OPPORTUNITY_STAGE_CHANGED`, with the deal
  as it stands. A page that says nothing of what it saw is answered as before.
- **The desk then says so**, with everything given in the form, and that a note keeps it. When the deal, read again, holds
  that very closing, it says nothing of a move not made.
- **What became of a change is said on the deal it was made on.** If the person has gone to another deal, a notice names
  the first one; a failure there stays until it is dismissed. A refused closing takes its winner and figure with it, not
  only its reason. "Your words are still here" goes when the form does. A next step typed and put away by a move is said
  beside the step the deal has now, which may be a colleague's.
- **A photo given to a loadout is on it before its row says Done.** Photos dropped while a caption, a name or the order
  was saving were uploaded, said "Done", and were never added; their files were cleared away a day later. Every change to
  a loadout now takes its turn. Where a photo cannot be added its row says why and tries again with the same file. Where no
  answer came the loadout is read: the photo is there, or it is not, or nobody can tell, and the row says which.
- `POST /loadouts/:loadoutId/photos` answers a file that is on the loadout already with the photo it is (200), so one sent
  again after a lost answer is not added twice.
- **The loadout's page stays while it is read again.** It used to be taken away after every save, with the list of uploads
  and a name or caption being typed. If that read fails, the page says it may be behind and offers to read it again.
  On a phone it keeps to the width of the screen, however long a file's name is.
- A photo is not added, and no notice about it is shown, for a person who has signed in since. A refusal that names a room
  on the admin desk is kept for the person whose press it answers.
- **An accepted proposal can be given a new client's link.** The client signs and pays there, a link is never shown twice,
  and the desk offered none once the proposal was accepted. The server already made one that opens the accepted version
  and moves nothing.

## Not in this change

- "That did not save. The deal has not moved." is also said when no answer came, which nobody can know. The next press
  now puts it right, but the sentence claims too much.
- A tab closed while a photo uploads loses it without a question.
- A loadout deleted while photos are still uploading: each then says it could not be added.

# T-966: a deal moved to another stage keeps a colleague's next step and date, or asks

- Status: in review, in the pull request that adds this file. This push's checks and their figures are in that pull request's description.
- Impact: 3. Effort: 1 day. Dependencies: T-915 (merged), whose record left this open.
- Source: the release lead's review of the pull request that made T-915, item 2, and that record's Open list: a stage move replaces a colleague's next step and date unseen, as it did before T-915.

## What was wrong

A move of a deal to another stage gives it the new stage's own next step and clears its date, unless the move names them. The desk's stage buttons never name them. A colleague who set a step and a date after the person last read the deal had both replaced without a word. T-915 guarded a value and a step saved on their own (the person says what they saw of exactly the fields they change, the API judges it under the deal's row lock). A move was guarded for its stage only (`OPPORTUNITY_STAGE_CHANGED`), which holds only against another move landing between the API's own read of the stage and its write.

## The choice: refuse, not keep

The lead's words were "keeps a colleague's next step, or asks". Two designs were weighed.

- Keep: the move goes through, and where a colleague changed the step or date it leaves both alone and says so.
- Ask: the move is refused with the sentence the desk already has, the panel shows the deal as it stands, and the person presses again if they still mean it.

The record takes ask, for these reasons.

- Nothing is written on a refusal, so there is nothing to undo, no new shape for an answer that pages from before would have to read, and no state in which a deal sits at one stage with a step written for another. A kept step is the old stage's: on a deal just marked won, a step that says "Call the client back on Thursday" is not what the stage's own step stands for.
- A closed deal shows no next step in the panel, so a step kept on it would be invisible, and the person told "it was kept" would have nowhere to look.
- What the person typed to close a deal (the reason, who won, their figure) lives in a form that stays open when the move is refused, as it already does when a move is refused for any reason, so it is not lost. The deal's step is shown above that form.
- It reuses the refusal code, the client's reading of it and the desk's sentences, and adds nothing to the unchanged path.
- The cost is one more press when a colleague changed the step or date meanwhile, and a sentence that says why.

## What changes

- A change that names a stage may say what the person saw of the next step and its date, though it names neither (`seen`, in the shared types). Any other field a change says it of, it names, as before. The desk sends both with every move: a step on, closing a deal as won or lost with the reason and who won, archiving, and the move that goes with drafting a proposal.
- The API judges them under the deal's row lock, the lock the update takes, taken a few statements earlier: a step or a date stored as neither what the person saw nor what the move would write is a colleague's, the move is refused with `OPPORTUNITY_CHANGED_SINCE_SEEN`, the fields, and the deal as it stands, and nothing of the move is written: not its stage, its closing date, its line of history or who won.
- What the move writes is the stage's own step and, unless it names one, no date. A colleague who set the very step the stage brings, or cleared the date the person saw, has lost nothing to the move, and it goes ahead. A date a colleague set alone refuses the move too, since a step and its date are one thing.
- Under the lock the stage is judged first: a deal that has left the stage the move was judged from is the stage's refusal (`OPPORTUNITY_STAGE_CHANGED`), not a colleague's step. The second of two moves made at once is told that, since the first replaced the step.
- Only what a change writes is judged. A press on the stage the deal already has writes neither step nor date and judges neither.
- Old pages: a page from before sends a move with no `seen`. The API judges only what says it saw, so such a move is as it was: the stage's own step and no date. A new page meeting an API from before this change is refused for naming `seen` on a move (its rule was exactly the fields the change names); the page sends the move once more without it, so it is judged as it was. That retry is to go once no page can meet an API from before this change.

## Every way the desk moves a deal

- A step on (Mark qualified, Mark the proposal sent, They asked for changes, Back to qualified, Move to Proposal drafting): the plain move.
- Closing: Mark won and Mark lost, with the reason and, for a loss, who won and their figure. The form stays open on a refusal with all of it still there, and says "Your words are still here."
- Archive from won or lost: the plain move. A closed deal's panel shows no step, so the sentence's "shown above" has nothing to show; the move is still refused, and the second press goes.
- Drafting a proposal: the draft is made, then the deal moves to Proposal drafting. A refusal at the move leaves the draft made and the deal where it was, says both, and then the panel offers the move alone, never a second draft.

## Routes that move a deal without the desk

The proposal routes move a deal as a proposal is sent (to Proposal sent), the client asks for changes (to Negotiation), or it is accepted or declined, by the client on their link or by staff marking it (to won or lost). They write the stage's own step and clear the date, as before. No person with a page has read the deal at that moment to say what they saw, and the client's own act cannot wait for a person, so they are not changed here. Writing a deal's value from a first quote or a saved version fills only a value that is zero, and is not a move.

## The words a person sees

- A step on: "This deal was changed elsewhere at 15:32, so nothing was changed. It now stands as shown above." (the time is the deal's last change; the sentence is the desk's own, for a press with nothing typed).
- Closing: the same, then "Your words are still here."
- Drafting a proposal: "This deal was changed elsewhere at 15:32, so the deal was not moved to Proposal drafting. The proposal draft is made. It now stands as shown above."
- A refusal that lands after the person has gone to another deal, or left the desk, is said in a notice that stays until it is dismissed, shown to that person alone, and nothing is said on the deal now open: "{deal}: the move to Qualified was not made. It was changed elsewhere; open the deal to see what was saved.", with the reason when a deal was being closed ("... the move to Lost, with the reason "Chose another venue", was not made. ..."), and "The proposal draft is made." after "not made." when drafting.

## Open

- The notice for a closing that lands after the person has gone carries the reason typed, not who won or their figure.
- A move made with the next-step editor open judges against the deal as the panel holds it, not against what the editor was opened on, and a move that goes puts the editor away with what was typed in it, as it did before.
- A move refused after the person left the desk altogether is said in the same notice; the cases cover going to another deal, not leaving the desk.
- A stage move, follow-up or note that fails for any other reason after the person has gone to another deal is still said on the deal now open: T-917's.
- The proposal routes, above, still replace a colleague's step and date.
- A colleague's change is learnt of when the button is pressed, not before.

# T-981: Redo or Undo pressed during a carry sets a piece stored outside back, as every other key does

- Status: in review. The follow-up to T-919 (pull request #688), built on that pull request's fourth head 4188c79d6, which
  the release lead passed on the condition that its own run was green and owed this follow-up. Merged: no. Deployed: no.
- Impact: 2. Effort: 0.5 day. Dependencies: #688 (T-919) merged first.
- Source: the release lead's verdict on #688's fourth head, "One follow-up, owed today": Redo pressed during a carry
  left a piece stored outside the room at its new place outside; the next save was refused, naming the piece.

## What has changed

- **A carry in the hand ends at an Undo or a Redo only where the step is applied.** The editor store cleared the carry's
  gesture before finding whether there was a step to undo or redo. Pressed during a carry, Redo never has one (the
  carry's own change has taken the future away), so nothing was applied, nothing closed the carry, and the next move of
  the pointer closed it without the set-back: a table stored outside the room, carried to a new place outside, stayed
  there. The gesture is now cleared once a step is found and not refused, so pressed with nothing to apply, or with the
  step refused for a note this browser is not shown ("Nothing was undone: ..."), Undo and Redo change nothing, and the
  carry goes on and ends as every other carry does: let go still outside, the table is set back where it was taken up,
  and the line says "Set back where it was. A piece cannot be set down outside the room's walls." An Undo or Redo that
  applies a step replaces the plan under the hand and ends the carry without writing, as T-919 says.
- **A held +, - or arrow keeps the set-back line at its repeats.** The first press of a key that edits closes the carry
  and says the set-back beside its own line, in one line. A repeat of the held key has no carry left to close, and its own
  line replaced that one. A repeat now says the set-back again beside its own line, for as long as the line standing is
  the one the press left; one posted since by something else is left alone. For example, the arrow held at a table stored
  past the west wall: "Set back where it was. A piece cannot be set down outside the room's walls. Not moved: it would
  still stand outside the room's walls." at the press and at each repeat.
- **The record of T-919 is corrected**: the one carry left without a set-back is the save whose answer cannot be matched,
  which holds with this change; "Undo and redo replace the plan the carry began on" is said of the cases where a step is
  applied; and the probe's start distances are the Saloon's real 1.7 m, 3.2 m and 3.7 m (the Grand Hall's 1.8 m, 2.8 m and
  5.8 m), where the record said the distances asked.

## What it does not do

- The API is unchanged, and no word the person reads is new: the lines are T-919's.
- The edits made from a panel and the carry cut off by a save whose answer cannot be matched are as T-919 leaves them
  (its Limits).
- Undo and Redo pressed with nothing to apply say nothing, as before.

## Decisions

- The gesture is cleared after the held-note refusal as well as after the search for a step: a refused step changes
  nothing, so the carry it was pressed during is still the carry the person holds.
- The held key's repeats are told apart by the keyboard event's own repeat flag, which only the three keys that repeat
  (the arrows, + and -) can carry. The press remembers the set-back it said and the line it left standing; a repeat uses
  it only while the line standing is that very line. A line that has cleared itself (after six seconds), or one something
  else posted, ends it (Limits).
- No browser case is added: the keys reach the carry through the scene's own bindings, which the scene's cases drive.

## Checked

- Cases, written first and failing on 4188c79d6 (read, not run, on this PC):
  - `editor-store-history.test.ts`: "redo with nothing to redo leaves the carry open; undo of a step that is there ends
    it" and "undo with nothing to undo leaves the carry open; redo of a step that is there ends it". On 4188c79d6 the
    carry's gesture reads as no longer current after the first Redo or Undo, which found nothing.
  - `editor-store-guest-notes.test.ts`: the refused Undo and the refused Redo leave a carry open ("changes nothing under a
    carry in the hand, which stays open" and "leaves a carry in the hand open when Redo of that removal is refused").
  - `SelectionSystem.room-edge.test.tsx`: Ctrl Y, Ctrl Shift Z and Ctrl Z during a carry of a table stored outside, with
    nothing to redo or undo: the table is set back where it was taken up, and the line says so. On 4188c79d6 the hand's
    next move closes the carry without the set-back and the table stays at its new place outside. The same file: "plus
    held down keeps the set-back line beside the seats line at each repeat" (on 4188c79d6 the repeat's line is the seats
    line alone).
  - `planner-keymap.test.tsx`: an arrow held down says the set-back beside the key's refusal at the press and at each
    repeat, and says its own line alone once another line has taken the place (on 4188c79d6 the repeat's line is the
    refusal alone).
- Planted faults, one for each rule, each failing the case named for it; the whole web suite, the typechecks and the lint
  on hosted runners; the cases taken back to 4188c79d6's sources, failing.
- The figures of this push are in the pull request's description; this record holds none.
- GPU scope: scoped. The editor store imports `three` for a type, and the scene's test imports it (the scope's rule reads
  the import, type or not).

## Limits

- The Undo case is the store's and the scene's harness's: in the page the carry's own first move is in the history by the
  time a key can be pressed, so Undo finds a step there (the carry's own, which replaces the plan under the hand, as T-919
  says). Redo during a carry is the case the page reaches (inferred, not run).
- A held key keeps the set-back only while it is the line standing: the planner's line clears itself after six seconds,
  and a repeat after that, or after another line has taken the place, says its own line alone.

# T-993: an erased person's name leaves a plan's stored document as well as its pieces, and each plan counts that words were taken out

- Status: in review, in the pull request that adds this file. What its checks said is in that pull request's description.
- Impact: 4. Effort: a day. Dependencies: T-926, whose database part this stands on (`plan_documents`, the row guard and the count of removals), and which goes first.
- Source: sections 4.6, 8.1 and 8.5 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform: words taken out of a plan for privacy stay out, however the plan is kept.

## Why

A plan will be kept as one stored document, with its pieces' rows beside it for everything that reads rows today. Several parts of the platform take words out of plans. This is about two: the nightly pass that removes piece notes when they have passed their day, and the erasure of a person who asks to be forgotten. As they stood, both would have been refused by the database at the first such plan, and the stored document would have kept what its rows had lost. Neither told a save that words had gone, so a planner's older copy could put a removed note or name back.

No plan is kept as one document yet, so nothing changes on screen today. This is in place before the first one can be.

## What has changed

- **A person's name leaves the stored document too.** An erasure rewords every text a person wrote on a piece, or on what is stacked on it, and every text at any depth of what other parts of the platform keep there. The document's digest is made again. When the document was saved, and by whom, stay: an erasure is not a save.
- **The document and the rows still say the same.** The check of plans (`run-plan-nightly.ts`, which no schedule runs yet) finds nothing to report after an erasure, and the next save lays the same words down again.
- **A planner's words are not damaged.** "Erased" can be longer than the name it stands for. A text that fitted its field is cut to fit it still, at its end, on the row and in the document alike, so the plan opens. A text that was too long for its field before is reworded and not cut: on the row, and where the document keeps it for the server alone.
- **A document this version cannot read is reworded all the same**, at every depth, and keeps the digest it has. An erasure never fails or passes over a plan because of one.
- **What an erasure rewords can still be opened.** The same longer word made a whole document unreadable when one text in it had filled its field: a layout's event details then opened empty, and the next save dropped the rest of them, another guest's allergy among it; an approved sheet, or a proposal a client was sent, could not be opened at all. This was so before this change, for every layout. Now a document that could be read before is put right where its own schema refuses it: the text that outgrew its field is cut to it. One that could not be read before is reworded and otherwise left.
- **An address is taken out only where it stands by itself.** `smith@example.test` was also taken out of the end of `anna.smith@example.test`, which is another person's.
- **The plan's history**: an entry that holds the stored document keeps one that can be read.
- **The count of removals.** Each plan the pass took notes from, or an erasure changed, counts one removal on its own row (`configurations.removals`), in the same transaction, for both kinds of plan. The pass also writes the count it reached to `configurations.notes_removed_at`. The plan's revision and time do not move. No save reads the count yet; the save of a stored document will, and will refuse a copy read before the words went.
- **The pass holds the plan while it works**, as a save does (`FOR NO KEY UPDATE`, before `FOR KEY SHARE`), so a save made meanwhile waits for it instead of landing between two of its steps. A case takes the notes of a plan of a thousand noted pieces and prints how long the pass took; the figure goes in the pull request's description.
- **One refused row holds a layout's piece notes back for a night.** The count stands on the layout's own row and is written with the removal, so when the database refuses that one row (it already kept the layout's own allergy note then), the piece notes stay too: the night says so, records it and tries again. Taking them uncounted would let an older copy bring them back. A sheet or a logged change that is refused still holds nothing else back.
- **Both say who they are to the database** before they write a document plan's rows, which the row guard asks for.

`services/people-erasure-plan.ts` rewords one piece's row and a stored document, both by the shared rule (`rewritePlanRowTexts` and `rewriteStoredTexts` in `packages/types/src/plan-texts.ts`); `services/people-erasure-documents.ts` puts a reworded document right by what its own schema refuses, so no length is written down twice; `services/people-erasure.ts` reads and writes. [The erasure runbook](../../operations/erasure-requests.md) says what the route now does, and what to do by hand for such a plan.

## Going live, and back

- It goes up after T-926 and is merged only once migration 0115 is seen applied: the nightly job runs the repository's own checkout, not the deployed image, so before that its removals and its erasures would fail, be rolled back and wait a night.
- It uses T-926's code, so it is taken back before T-926 or together with it, never after.

## How it is held

- `people-erasure-plan.test.ts`, with no database: each rule by itself, and over 400 made-up plans that the reworded document, written as rows, is the reworded rows.
- `people-erasure-documents.test.ts`, with no database: event details, a sheet and a proposal with a name in a text at the very length each field holds.
- `erasure-plan-document-postgres.test.ts` and `piece-note-removals-postgres.test.ts`, on migrated PostgreSQL: the writes, the count, a save that meets either of them before, during and after, and the check of plans asked after each.

## Open

- **Not reached by an erasure, as before:** the planner's change log (`action_log`), which repeats pieces' labels and notes; an event's mission; a layout frozen for an event's phase, and the evidence kept with it (`phase_layout_snapshots`, `canonical_layout_snapshots`: the layout's name, its instructions and each piece's label, chair words and centrepiece; a frozen row takes no change, see T-912); and a reviewer's note on a plan (`configurations.review_note` and its history). The runbook says to read them by hand. The nightly pass takes notes, not labels, out of the change log, and leaves the mission as well.
- A name that is what a field on a piece is called, and not what the field holds, stays, on the row and in the document. The runbook says to look.
- The save that reads the count is T-926's next release; until then a few statements in the tests stand in for it.
- A set of event details that already cannot be read still opens empty, and a save is still merged onto nothing: T-1016 has that.
- A saved revision's rows keep a reworded text that outgrew its field. Nothing reads them back by a schema yet.
- A sheet that freezes a plan's document needs the same rewording when sheets hold one: T-1052 adds it, before any does.

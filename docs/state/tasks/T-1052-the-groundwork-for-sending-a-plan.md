# T-1052: the groundwork for sending a plan from the new planner

- Status: in review, in the pull request that adds this file. What its checks said is in that pull request's description.
- Impact: 3. Effort: half a day. Dependencies: T-926 (a plan saved as one document), whose writer it stands on; that is on master.
- Source: sections 3.3, 3.4, 3.10, 6.3 and 8.1 of [the contract](../../engineering/studio-bridge.md) between the Studio planner and the platform, and the first of the releases that bring sending such a plan to the venue.

## Why

A plan kept as one document will be sent to the venue from the new planner, and the version that goes will hold the document as it was sent. Three things have to be on the live site before the first page of the new planner reads a plan, and before any version holds a document. None of them shows anywhere today, and they are easy now and dear later.

## What was wrong or missing

Each was seen happening on the code before this change, in a case that failed. The plans in the first three went through today's own review routes.

- **An organiser would have read their own words as the venue's.** A plan's row keeps one note for its whole review. What an organiser writes as they send the plan, or take it back, stands where the venue's answer does, and `GET /plans/:ref` gave whatever stood there as the venue's note.
- **A document plan said that it was saved when it was sent.** Both reads answered the plan's own time of change, which sending the plan moves.
- **Neither read said when the plan went.** The two answers have strict schemas, so a page built before a field refuses the whole answer that carries it. A field added while no page reads them costs nothing.
- **An erasure would have spoiled a document frozen in an event sheet.** It rewords every text of a sheet, and "Erased" can be longer than the name it stands for. A label that filled its field would have come out a character too long, and that version of the plan could not have been read again. The sheet's own check does not see it, because the sheet's schema does not know the frozen plan. It would also have renamed the venue's own room in the frozen plan, had somebody of the same name asked to be forgotten.
- **The older planner's review panel would have said "Send it again, or reload the page"** for a plan that only the new planner can send, and neither would have helped.

## What has changed

- **The venue's note is the venue's** (`services/plan-review-facts.ts`): given after the venue asked for changes or turned the plan down, and in no other state. A note given with an approval is kept in the review's history and is in neither read.
- **Both reads say when the plan went** (`sentAt`), while its review holds it: sent, under review, approved or archived. A plan taken back or sent back has no time of sending, though its row still holds one. `savedSinceSent` stands beside it and is null in every answer until a send records which version went.
- **`savedAt` of a document plan is when its document was saved.** A row plan has no time but its row's, so one that has just been sent still says that it was saved then. Nothing in the platform compares or orders by these answers' `savedAt`: the nightly check goes by the row's own time, and the keeping of save records by a save record's.
- **Somebody who opens a plan by its link is told neither new thing**, as they are not told the note.
- **An erasure rewords the document in a sheet by the stored document's own rule** (`sheetPayloadWithoutNames` in `services/people-erasure-plan.ts`): each text is cut to its field, so a version that could be read still can, and it says what the live document says. Its digest stays, because it names the version that went. The venue's name, its room's and its furniture's stay as they were frozen. Any other part is reworded in every text, and so is a document this version of the platform cannot read, so that nobody stays named in one and no erasure stops at it.
- **It is one removal.** A plan whose row, pieces, document and frozen version all named the person counts one.
- **The older planner's review panel** says "The layout has not gone to the venue: it was last saved in the new planner. Open it there to send it.", and the same of taking a layout back. No plan can bring either up yet: no plan is kept as a document on the live site, and the routes the panel calls do not refuse one yet.

There is no migration, no new route and no change to what anybody can do.

## What an erasure now does that it did not

- **Newly reworded:** nothing that exists. No sheet holds a frozen plan yet.
- **Reworded differently:** when a sheet holds one, its document is cut to its fields and stays readable, and the venue, room and furniture names in the frozen plan are left. The name itself came out before this change too.
- **No longer found:** nothing. A sheet with no frozen plan is handled as before, by the same code.
- The pass that takes piece notes, and the pass that takes allergy notes, are unchanged. A case shows that each takes its words out of the sheet and leaves the frozen plan as it was.

## Decisions

- **The state decides, not a cleared column.** The time of sending could have been cleared when a plan comes back. The review desk puts plans in order by it, and a plan sent before this change would still hold one, so the answer goes by the state.
- **One function for both reads' `savedAt`** (`planSavedAt`). A document plan with no stored document, which only a fault could leave, still gives its row's time from the state read; the load refuses such a plan, as it did.
- **A row plan with a stored document** is a fault the nightly check names. Its `savedAt` stays its row's.
- **The frozen plan is taken out of the payload before the sheet is reworded,** so that no rule for sheets can reach it, now or later.

## How it is held

- `plan-review-facts.test.ts`, `plan-access.test.ts`, `plan-save-routes.test.ts` and `people-erasure-plan.test.ts`, with no database: each rule by itself.
- `plan-load-postgres.test.ts` and `plan-state-postgres.test.ts`: a plan of each kind taken through today's review routes, and what each reader is told after every move, and two document plans side by side, each told its own time.
- `erasure-frozen-plan-postgres.test.ts`, new and in the platform gate: an erasure over HTTP of somebody named in the live document and in the frozen one, the plan's latest sheet opened before and after it, and the two passes.
- `review-move-refusal.test.ts`: the panel's sentence for a send and for taking a layout back, held to the API's own code.

## Going live, and back

It can go live at any time, and it goes before the first page of the new planner and before any version holds a document. It can be taken back as long as no page reads the two answers and no version holds a document; after that, taking it back would make such a page refuse its plan, and an erasure would spoil a frozen document again.

## Open

- `savedSinceSent` is null until a send records which version went.
- The stand-in server of the new planner's bridge has to give both fields before the two are joined.
- A row plan's `savedAt` is still moved by its review. No better time is kept for one.
- The sheet around a frozen plan is reworded as before, so a room called after the erased person is still renamed in what the sheet itself says.
- A review note (`configurations.review_note` and its history) is still not reached by an erasure, as [the runbook](../../operations/erasure-requests.md) says. The load now shows it in fewer states, and the state read has never shown it.

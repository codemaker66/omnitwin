# T-1052: sending a plan from the new planner to its venue

- Status: the groundwork is on master (#797). The send itself, shipped closed, is in review; it has its own section below, and what its checks said is in its pull request's description.
- Impact: 3. Effort: half a day for the groundwork, two days for the send. Dependencies: T-926 (a plan saved as one document), whose writer both stand on.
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
- **Both reads say when the plan went** (`sentAt`), while its review holds it: sent, under review, approved or archived. A plan taken back or sent back has no time of sending, though its row still holds one. `savedSinceSent` stands beside it and was null in every answer of that release, because no send recorded which version went; the send below does.
- **`savedAt` of a document plan is when its document was saved.** A row plan has no time but its row's, so one that has just been sent still says that it was saved then. Nothing in the platform compares or orders by these answers' `savedAt`: the nightly check goes by the row's own time, and the keeping of save records by a save record's.
- **Somebody who opens a plan by its link is told neither new thing**, as they are not told the note.
- **An erasure rewords the document in a sheet by the stored document's own rule** (`sheetPayloadWithoutNames` in `services/people-erasure-plan.ts`): each text is cut to its field, so a version that could be read still can, and it says what the live document says. Its digest stays, because it names the version that went. The venue's name, its room's and its furniture's stay as they were frozen. Any other part is reworded in every text, and so is a document this version of the platform cannot read, so that nobody stays named in one and no erasure stops at it.
- **It is one removal.** A plan whose row, pieces, document and frozen version all named the person counts one.
- **The older planner's review panel** said "The layout has not gone to the venue: it was last saved in the new planner. Open it there to send it.", and the same of taking a layout back (the send below changes its last words). No plan can bring either up yet: no plan is kept as a document on the live site, and the routes the panel calls do not refuse one yet.

There was no migration, no new route and no change to what anybody can do.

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

## The send itself, shipped closed (a release of its own, before sending opens)

**For a person: nothing while saving in the new planner is closed**, for no plan is kept as one document then. From the day one is, today's planner can no longer send it: its review panel says "The layout has not gone to the venue: it was last saved in the new planner, so this page cannot send it. Open it there." Until sending is opened too, the platform answers for such a plan that it cannot be sent, so no planner can offer it. A layout kept as rows is submitted, reviewed and approved as before.

**What was wrong.** Today's submit took a plan kept as one document as it took any other. Each of these has a case that fails on the code before:

- it sent whatever stood, and not the version the sender had on screen, so a change somebody else had just saved went to the venue unseen;
- it kept only the event sheet with the version, which cannot say what the document says: how a chair is dressed, what is stacked, which tables stand together;
- a plan changed only in such a way was taken for the version before, and the venue was told "no change";
- a press whose answer was lost could not be asked again: the second was told "Cannot submit from state 'submitted'";
- neither read could say which version the venue has, or that the plan was saved again since.

**What it adds.**

- **The database** (migration `plan_sends`): one table, a row for each send by the key its sender made, and `plan_save_switches.send_route`, which starts closed. The table holds ids, a revision and a time. A version that a send names cannot be deleted while its plan is there.
- **The send** (`services/plan-send.ts`, and the submit route in `routes/configuration-reviews.ts`): it names the plan's revision, its digest and how often words were taken out of it. In one transaction, holding the plan, the version is frozen with its document, the review moves, the plan is renamed if the sender gave it another name, and the send is recorded; or nothing is. The same key again is given the first answer, and the venue one email.
- **One rule for who may send** (`services/plan-send-verdict.ts`): the load says `can.send` by it and the send refuses by it.
- **What the venue has** (`services/plan-sent.ts`): both reads say when the plan went and whether it was saved since, and the load says which version went and which was approved. Somebody who opens the plan by its link alone is told none of it.
- **The pruner of old versions** keeps every version a send names.
- **The switch** is turned by the operator's command, `--send open` or `--send closed`, apart from saving ([how](../../PRODUCTION.md)). A release opens nothing. As for saving, the command first looks at the tables that a send writes: it opens nothing while one of them has a trigger this version does not know, or has lost one of its own, and names which.

**What an erasure and the nightly passes do with a plan that was sent.** Each was tried on a plan really sent through the route, but for those marked with the file that shows why it need not be.

| Pass | What it does with a sent plan |
|---|---|
| An erasure on request; the 24-month pass over people; the same pass over enquiries linked to nobody | All three reword through one function (`rewordLayouts` in `services/people-erasure.ts`). The name goes from the live document, its rows, its history, the sheet and the document frozen in the version, and the plan's own name. It counts as one removal. The version still opens, and the send still answers its key. |
| The pass over notes on pieces | It takes the note from the row and from the sheet of the version. The frozen document never held one, and is left as it was. |
| The pass over allergy notes | It takes them from the plan's event details and from the sheet's copy. The frozen document has no field for event details (`plan-document.ts`). |
| Remembered allergy notes; suppliers' contacts; orphaned uploads; the two passes over measurements | Each reads tables of its own (`dietary-memory.ts`, `supplier-arrival-retention.ts`, `cleanup.ts`, `enquiry-funnel.ts`, `web-vitals.ts`), none of which a send writes. |
| The nightly removal of abandoned previews | A plan that was sent is never removed by it: the version keeps it (`PLAN_KEPT_BY` in `cleanup.ts`). |
| An account that is closed | `plan_sends.sent_by` and the frozen `frozenBy` hold its id and nothing else of it, and stay. The row of a closed account stays too, with nobody signed in to it. A customer's own plan stays theirs, and a team member's becomes the venue's. |

- **Newly erased:** the words in a version's frozen document, which is a new place for them.
- **Found that was not:** nothing else. **No longer found:** nothing.

**Decisions.**

- **Today's route is made exact, and no second one is added.** A route beside it would leave the older one taking whatever stands.
- **An older page is told the review's state before it is told of the new planner.** A plan that went from there has gone, and a tab left open must not say that it has not.
- **The send that stands is known by its time and not by being the latest.** The send writes one time on the plan's row and in its own record. Two servers' clocks differ, so the record of an earlier send can carry a later time.
- **The panel's sentence promises nothing of the new planner.** Sending can be closed there while the sentence is shown.
- **Only the plan's saves count as a change since it was sent.** A new name, a step of the review and an erasure do not.

**How it is held.**

- `plan-send-postgres.test.ts`: the route, for every asker, state and switch, and what is stored; every pass above.
- `plan-send-races-postgres.test.ts`: a send stopped at each of its statements beside every other writer of the plan, both ways round, and cut off at each.
- `plan-sent-reads-postgres.test.ts`: `can.send` against what the route then answers, for every asker, state and switch; what each reader is told after each move; a send, an approval and a save that land in the middle of a read.
- `plan-sends-migration-postgres.test.ts`: the migration on a database that has yesterday's rows, and beside the statements of the version of the API before it. That version's own cases were run once on a database that has the migration.
- `plan-send-verdict`, `plan-send`, `plan-snapshot` and `review-move-refusal`, with no database.

**Going live, and back.** Before sending is first opened it can be taken back by a revert that goes forward, which keeps the migration's file and its journal entry. **After that the API is never rolled back past this release**, by the provider's own rollback or otherwise, and closing the switch first does not make it safe: an earlier API reads no such switch and sends whatever stands. Sending is taken back by the switch. The rule stands in [the deploy flow](../../operations/deploy-flow-current.md).

## When the venue answered (28 December 2026)

A plan that the venue sends back, or turns down, says why in `review.note`. Both reads of a plan now also say when that answer was given, as `answeredAt`: the load beside the note, and the state read, which has no note. It is the time of the review's last move into the state the plan is in, from the review's own history.

**Why.** The venue can send a plan back twice, and in the same words. The state and the note are then the same, so a page that has read the first answer cannot know that there is a second one, and would go on showing the older words as if they were of today. The time tells the two apart.

- It is given in the same two states as the note and is null in every other, and where nobody recorded the move. Nothing is worked out in its place.
- A reader who holds only a plan's link is not told, as they are not told the note.
- No migration, and no new query for a plan in any other state.
- It is added while no page reads these answers: their shape is strict, so a page built before a field refuses the whole answer that carries it. The new planner's bridge has to know the field before it is served.

**Who the review holds.** The load also says whether a review leaves this reader free to change the plan (`access.can.changeUnderReview`). The lock holds everybody but the venue's own admin and the platform's: a manager who sends a plan cannot change it either while it is with the venue. So the new planner can say that before they press, in place of a plan that shuts without a word.

**How it is held.** `plan-sent-reads-postgres.test.ts`: four rounds, three of them answered in the same words, each with its own time and none left once the plan has gone again; every asker by link; a second answer that lands in the middle of either read. `plan-save-routes.test.ts`, with no database: every state.

## Open

- Nobody can send from the new planner yet: the bridge's half, Studio's button and the opening of the switch come after this.
- The public preview's send with an enquiry, and a version opened again to look at, are not built. So nobody can yet be shown what exactly was sent, and `can.send` is never `"enquiry"`.
- Whether a plan was changed since it was sent goes by its saves and compares no content.
- The email of a submission carries the plan's name in its subject, and its receipt keeps the subject, as it did before: an erasure does not reach the subject of an email to somebody else.
- The stand-in server of the new planner's bridge has to give `sentAt` and `savedSinceSent` before the two are joined.
- A row plan's `savedAt` is still moved by its review. No better time is kept for one.
- The sheet around a frozen plan is reworded as before, so a room called after the erased person is still renamed in what the sheet itself says.
- **Before sending is opened:** an erasure finds a plan only through the person's enquiry, proposal or event, and not by the account that owns it, as today for a layout that was submitted. The runbook now says to look for those by hand; the route does not do it yet.
- An email that a server was sending when it stopped is never sent again, by a replay or by anything else, because nobody can tell whether it went. The plan is with the venue and in its reviews all the same. Stuck work counts such an email after a day.
- A review note (`configurations.review_note` and its history) is still not reached by an erasure, as [the runbook](../../operations/erasure-requests.md) says. The load now shows it in fewer states, and the state read has never shown it.

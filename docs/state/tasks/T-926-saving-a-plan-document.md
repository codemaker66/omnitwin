# T-926: a plan is saved as one document

- Status: on master are the first of the releases below, with saving closed (#744), the second (T-993, #751), "Stored
  chairs are no seats", together with [T-1027](T-1027-a-slanted-piece-as-it-stands.md) (#767), the writer, shipped
  closed (#789), the making of a new plan, shipped closed too (#802), and two safeguards that saving may not be opened
  without (#806). In review, in the pull request that adds its section here: the adoption of a plan of the older planner,
  shipped closed. The figures of each (the checks, their counts and their times) are in its own pull request's
  description.
- Impact: 5. Effort: 8 days for this release. Dependencies: T-925 (a plan opened with one read, on master), T-923 (the
  platform on the Studio planner), of which this is the second slice's platform side.
- Source: slice S2 of [the contract](../../engineering/studio-bridge.md), sections 3.10, 4 and 8. The first release
  does not edit the contract; what it owes the next draft is listed at the end. The change to the seat check marks what it
  settles in section 8.1 there.

## What this release is

The first of two. It puts in place everything that has to stand around a save before any save can be stored, and
proves it while there is nothing to lose. Nothing people use calls the new addresses. Every save of today passes the new
guard, which lets it through, and the routes that write a plan's pieces now ask what kind of plan it is as they write.
Today's planner saves as before.

1. **This release.** The tables, the guard on today's write routes, the two reads and the routes of a save, which can
   only refuse.
2. **The retention and the erasure** of the notes and names in a stored document (T-993), straight after it, once this
   one's migration is seen applied: the nightly job runs master's own files, and before the migration its erasures would
   fail, roll back and wait a night. The two ran together before this one was put up.
3. **The release that opens saving.** A migration that admits document plans, and the writer. It waits for the agreed
   revision of the contract and for what section 8.5 asks of the Studio planner first. Since 24 December 2026 it is
   three steps: the writer, shipped closed (its own section below); making a plan and adopting an older one; and the
   opening, which is a switch and no release.

## What it adds

- **The database** (migration `0115_plan_documents`). Two empty tables: the stored document of a plan, and the record of
  each accepted save. Three columns on a plan: its format (1, its pieces are the plan; 2, its document is), how often
  words were taken out of the platform's copies of it, and at which of those its notes were. A check admits no format
  but 1. A guard on the pieces' table refuses an insert, a change or a removal of a document plan's pieces by whoever
  has not declared itself as the document's writer, the retention or the erasure.
- **Today's write routes refuse a document plan** (409 `PLAN_FORMAT_NEWER`): the save of a whole layout, signed in and
  not; a single piece added, changed or removed; and a change of the guest count. Each judges the format in the write
  itself or under the lock it writes in, so a plan that changes kind between the check and the write is not written.
- **Four addresses.** `GET /plans/new` says whether a plan can be made (no). `GET /plans/:id/state` says where a plan
  stands, without its document. `PUT /plans/:id/document` and `POST /plans` make every check a real save would make and
  then answer 409 `SAVING_NOT_OPEN`.
- **The shared types of a save**, in `packages/types/src`: the request, its answers and refusals (`plan-save.ts`), the
  save's own id (`plan-save-id.ts`), what the server keeps back and puts back (`plan-held.ts`), a document written as
  rows (`plan-projection.ts`), and the rewording of a person's words in a document and in a row (`plan-texts.ts`).
- **A nightly check**, as a script nothing runs yet: every document plan's rows are compared with its document, and
  the record of a save is removed after thirty days. A plan that differs is left as it is and gets one line in the audit
  log, which names it; the script's own log gives counts only.
- **Two lists that tests hold**: who may write a piece's row, and who may write a stored document
  (`packages/api/src/__tests__/helpers/plan-writers.inventory.ts`).

## What it cannot do

It cannot store a plan document, whatever a setting says. The database refuses a plan of format 2; the only saving the
routes have can only refuse; no file inserts into either table or sets a plan's format; and a list that tests hold says
so of the whole of the API's source and of every migration.

## What changes for somebody today

Nothing they can see. A plan is written, answered and announced as before. The load of T-925, which nothing calls yet,
answers `removals: 1` where it said 0, because the count now begins at 1 on every plan.

## Decisions

- 22 December 2026. The database's half and the refusals go live before any write opens, in a release of their own, and
  the retention and erasure follow in a second one. No document plan can exist between them, so neither can miss one.
- 22 December 2026. Today's routes name the format before the review's lock and before the revision, in the answer
  they give early and in the answer they give when nothing was written. A person who is told that somebody saved a
  newer version is offered "keep mine", which could never work here.
- 22 December 2026. The check that stands in front of the write routes answers a locked plan before the route runs. For
  a document plan it now lets a write go on to its route, which says what the plan is; a read is answered as before.
  Every one of those routes judges the lock again under the plan's row.
- 22 December 2026. A change of a plan that carries no guest count is not refused for a document plan: its name, its
  picture, its instructions and the rest are the plan's own columns, and not in the document (the contract's 8.1).
- 22 December 2026. The three new columns are taken out of the eight answers of today's routes that give a plan's whole
  row, by one function (`lib/configuration-answer.ts`). They are the platform's own bookkeeping, and an answer nobody
  asked to change does not change.
- 22 December 2026. The older locked read, which did not look at the format, is gone: nothing used it any more, and a
  hold that skips the format would be an invitation to write by it.
- 22 December 2026. The guard looks plans up by a list of the ids its statement touched. As first written it read the
  whole table of plans three times a save, so that what a save paid grew with the number of plans. A save of 500 pieces
  gained up to 7.5 ms from it then and up to 2.1 ms now, over two hosted runs, of 4 to 56 ms.
- 22 December 2026. Both writing addresses have an allowance of their own from this release: 60 saves a minute and 60
  new plans an hour, as today's public preview has. A save that will be refused still costs a parse, a schema and a
  digest of up to two megabytes. Saves take nothing from the allowance of somebody who only opens plans.
- 22 December 2026. One handler of refusals, on the plugin, answers a limiter and a body over the limit. The limiter
  throws a plain object; an error handler on a single route that throws it on makes Fastify send it as a 200.
- 22 December 2026. A row plan that could not be turned into a document as it stands (a replaced number, a group the
  document cannot hold, tables that would be renumbered) is refused as one saving is not open for, with the same words.
- 22 December 2026. A group's id is one of the texts a rewording changes, wherever a document names the group, because
  the older planner admits any text there and a person's name fits. It is reworded the same way each time, so a table
  and its chairs stay together, and what comes out is an id again. A row is reworded by the same rules as the document
  (`rewritePlanRowTexts`), and a test holds that the rows of a reworded document are its rows reworded.
- 22 December 2026. The lists say what they hold and no more: a plain insert, update or delete, in the API's source or
  in a migration. Statements put together from parts, the whole schema taken at once, and a migration that rewrites a
  table without a statement on its rows are not seen by them; for whatever writes rows the guard in the database is what
  holds. A place that says it refuses a document plan is now read for the refusal.
- 22 December 2026. `notesRemovedAt` is in the state answer for a reader by link too, as the contract has it. It says
  that notes were once taken off, and neither which nor whose. It is 1 on every plan in this release.

## How it is proven

On a migrated PostgreSQL, in the platform's own gate, one file after another:

- `plan-closed-postgres.test.ts`: a valid save from each of the five kinds of reader, a new plan and the question whether
  one can be made, through the whole application: refused in the contract's words, with every table as it was and
  nothing charged or announced.
- `plan-state-postgres.test.ts`: where a plan stands, held to what the load tells the same reader of the same plan.
- `plan-rows-guard-postgres.test.ts`: the database refuses a plan of format 2; the guard lets every write of today
  through, refuses a document plan's rows to all but its three declared writers, and looks up only the plans its
  statement touched, however many there are.
- `older-routes-refuse-postgres.test.ts` and `older-routes-held-postgres.test.ts`: each write route of today against a
  document plan, before the lock and the revision, and with an adoption that commits between the check and the write. The
  case that a row plan is written, answered and announced as before passes on the route files from before this release too.
  The change of a guest count shares its write with the merged saves of Event details (T-935): a count sent beside them is
  refused for a document plan like any other, and Event details alone are saved on any plan.
- `older-routes-answers-postgres.test.ts`: the exact keys of each of the eight answers, and the words of the public
  create's and the public save's refusals. It passes on the source from before this release too.
- `plan-verify-postgres.test.ts`: the nightly check finds a row that differs and changes nothing.

With no database: the shared types over generated documents and rows, the order of a save's checks, who may do what with
a plan, the migration held to what it may do, the two lists, the nightly script to the code it ends with, and the older
planner's own handling of the refusal (it shows the server's sentence, keeps the work and does not offer "keep mine").

Every case this release adds has been seen to fail: under a planted fault, or on the code as it was before the change.

## How it is taken back

By a revert that goes forward, and never by an earlier image. Once the migration is in the database's ledger, the gate
that comes first in a deploy refuses an image whose journal lacks it
([deploy ordering](../../engineering/deploy-ordering.md)). Whether the host's own rollback runs that gate is not known, so
it is not used to go past this release.

Once T-993 is live it is taken back first, or together with this: its code uses this release's.

The revert takes back the code and keeps at least three things:

- `packages/api/drizzle/0115_plan_documents.sql`, byte for byte;
- its entry in `packages/api/drizzle/meta/_journal.json`;
- the two lines for `plan_documents` and `plan_document_saves` in `preview-sweep-kept-postgres.test.ts`. That file reads
  from the database which keys point at a plan and fails for one it has no meaning for, and it is a required check.

The tables, the columns and the guard stay in the database. The source before this release works beside them for as long
as no document plan can exist, which is so in this release.

If the migration fails, the database is as it was and the migration is still pending on master: the next deploy, whatever
it is for, tries it again. So what to do about it is settled before anything else is merged.

## Stored chairs are no seats (a change of its own, before saving opens)

**For the venue.** Chairs nobody is sitting on are kept in stacks, up to ten on one spot, and a plan made in the
Studio planner can hold such a stack. Once those plans can be saved, a stack of ten is stored as ten chairs, because ten
have to be carried. Two places work out how many people a frozen layout seats, and both counted every chair in it:

- the seat check, made when somebody freezes a phase's layout. Ten stored chairs read as ten seats, so a room ten seats
  short would have passed;
- the "Seated capacity" in the room's timeline, which would have said ten too many.

Both now leave a stack out. A room whose only chairs are stored is counted by its tables; with no table either, the seat
check says no seats and the timeline says that the capacity is unavailable. A layout without a stack gets the seats it got
before. The setup sheet and the stock figures still count ten: they count pieces to carry.

Nothing in Venviewer stores a stack until saving plan documents opens. The older routes accept extra keys on a piece, so
a request made by hand could have stored one; nobody has looked whether any did.

**What somebody does see**, once for this and T-1027 together. Take a phase that was frozen before this change and whose
layout has not changed since. The next time somebody presses "Freeze current saved plan" for it, its frozen history
gains one more entry with the same seats, and the planner says "Frozen layout saved." where it would have said "This
frozen layout is already current." The press after that says it is current. If the event's stock was approved before the
first of those presses, the stock page then says "Source changed — review required" and the approval has to be given
again. That is for one event in one room, and each time a phase from before is frozen again after an approval: two phases
of one room, frozen on two days with an approval between them, ask twice. A hire or inspection request that waits for its
approval at the same time has to be prepared afresh too: the page then says "Facts changed. Prepare a fresh request
before approval." Any freeze does that today; new is that nobody changed the layout. A layout nobody freezes again is left
as it is.

**The room's 3D package, in the same change.** What is kept with a frozen layout says which 3D package of the room stood
at the time. For Trades Hall it said that there was none: its packages are filed under another slug than its venue's
(`packages/api/src/lib/asset-venue-slug.ts`), and both the freeze and the Event Architect looked under the venue's. Both
now find it, together, so that an option the Event Architect made is not written a second time when it is frozen
unchanged. It is in this change because a phase frozen before gets its new entry for this as well: one entry, and one
approval, for all of it. What follows is an older rule that now holds for Trades Hall too: when a newer 3D package of a
room is made ready, the next freeze of an unchanged phase adds an entry, and an approval of the stock is asked for again.
Nobody is told anything before that press.

**How it is built.**

- One function, `layoutStackedObjectIds` (`packages/types/src/canonical-layout-snapshot.ts`), names the pieces of a
  layout that stand in a stack: each piece whose `metadata.stackBaseId` names another piece of the same layout, and each
  piece so named. A stacked chair is stock. A stacked platform is not: Studio builds a raised stage that way, and it is
  in use. The seats are counted from chairs and tables, so a stage changes them neither way. The seat check
  (`layout-validator.ts`), the timeline's figure (`services/room-layout-timeline.ts`), the schema of the timeline's
  answer (`packages/types/src/room-layout-timeline.ts`) and the planner's own reading of a frozen layout
  (`packages/web/src/lib/room-layout-timeline-ui.ts`, whose seats no page draws) all use it.
- The schema works the timeline's figure out again and refuses an answer that differs. So the two change together: with
  one of them alone, a single layout with a stack would have closed the whole room's timeline.
- A frozen proof says how many pieces it left out (`stackedObjectCount`), only where there is a stack.
- The seat check's own rule is version 2, and with T-1027 so are the check's two rules of geometry.
  `LAYOUT_VALIDATOR_VERSION` stays `0.1.0`, so every stored proof still reads and still proves itself. The validator's
  digest moves, and that is what makes a layout's proof again once, at its next freeze. It moves once for all three rules,
  so the cost above is asked for once and not three times.
- No migration, and no stored row is changed.

**Decisions**, 23 December 2026.

- A `stackBaseId` makes a stack only where it names another piece of the same layout. Saving writes a stack's base and its
  members into the same layout (the contract's 1.4), so on those plans this is the contract's own rule. On an older plan
  a key that names none of its other pieces changes nothing.
- Chairs in use are counted first, then tables, as before; a stack is taken out before that choice is made.
- The function stands beside the layout's schema and not in the validator, so that the schema of the timeline's answer,
  which the web app reads too, does not need the validator.

**How it is proven.**

- `layout-validator-stacks.test.ts`: the seat check with a stack, with a base and its members, with loose chairs beside
  them, with tables, and with a stage two platforms high beside the chairs; 400 generated layouts without a stack, whose
  seats are counted as before.
- `phase-layout-snapshot-service.test.ts`: a proof that the check wrote before this change, kept as fixed text in
  `packages/types/src/__tests__/stored-runs`, still reads and still proves itself, and is refused once a word of it is
  altered.
- `packages/types/src/__tests__/room-layout-timeline.test.ts`: the answer's schema takes the right figure for a layout with
  a stack and refuses the old one.
- `room-layout-timeline-service.test.ts`: for the same layouts the timeline's figure, the schema and the seat check agree.
- `seat-check-stacks-postgres.test.ts`, in the platform's own gate, through the freeze route and the timeline route: a day
  whose layouts hold stacks opens and says the seats the check counted; a proof made before this change is made again and
  not refused; an unchanged layout gains one frozen row, once, for the three rules together, and its event's stock is
  approved once more and then stays approved.
- The same file, with two venues that each have a room of one slug and a package of its own: what a freeze keeps and what
  the Event Architect makes name that venue's package, Trades Hall's under the slug it is filed by, and an option frozen
  as it was made keeps the one row it had.
- `room-layout-timeline-ui.test.ts`: the planner's reading counts a stack among the pieces and not among the seats.

**Left as it is, for whoever owns it.**

- The older planner counts every chair of an open plan as a seat, in its guest and cost panels among others. It drops the
  key that names a stack when it reads a plan, so it cannot tell one. A plan saved as a document can only be looked at
  there; those figures are to be put right, or left out for such a plan, before one can be opened.
  The counters are `lib/seating-counts.ts` (and through it `lib/blueprint/adapt.ts`), `lib/slate-facts.ts`,
  `lib/reference-scene-model.ts` and `SelectedFurnitureInspector.tsx`, in the web app.
- A client's proposal describes its drawing in words for a screen reader, "N tables, N seats", and counts every chair. What
  it is given does not say which chairs are stored (`ProposalLayoutVisual.tsx`). It belongs with what 8.1 asks of the
  proposal's drawing before S5.
- The setup sheet draws a stack as its pieces, on one spot (asked for in 8.1).
- The older routes that write a piece accept any extra key with it, so a request made by hand could have stored one that
  reads as a stack. No page sends it. Whether any stored piece has one has not been counted on the live database.

## The writer, shipped closed (a release of its own, before saving opens)

**For a person: nothing.** Both switches stand closed after the deploy, and no route of this release makes a plan that is
kept as one document or turns an older one into one. Every save of today's planner goes the way it went. Two answers change,
on addresses that no page calls yet: a save under a worked-out id, of a document that carries a note on a copy read without
notes, is 400 `DIGEST_MISMATCH` where it was 409 `SAVING_NOT_OPEN`; and the load of a plan and its state read now read the
switches, and fail when that table cannot be read.

**What it adds.**

- **The database** (migration `plan_format_two`). The check on a plan's format admits 2. One new table of one row,
  `plan_save_switches`, holds the two switches of section 8.5 of the contract: whether a save of a plan document is taken,
  and which older plans a save may adopt. Both start closed, and a missing row reads as closed. The record of a save gains one
  column that may be empty, `stands_for`: what was stored under the save's id.
- **The writer** (`services/plan-document-write.ts`): steps 4 to 8 of the contract's order of work. It judges a save once
  without holding anything, charges a visitor's allowance, then holds the plan's row, judges the save again by the plan as
  it is then, and stores the document, its rows, its record and its history entry in one transaction. After the commit it
  announces `layout.changed`, because an open planner reads a plan again only when it is told of a change. The order of
  the locks, and the two ways left to a deadlock, are written at the head of that file.
- **The switches** (`services/plan-switches.ts`) and the operator's command (`scripts/set-plan-switches.ts`), which prints
  the row, says what a change would be, and makes it only with `--apply`. It opens and closes the save route; adoption it can
  only close, because nothing adopts yet. Opening a switch on production is the owner's decision.
- **The nightly check** goes on when one plan cannot be compared, and counts and names it. It also holds the digest kept
  beside a document to the document, and names a row plan that has a stored document.

**What was owed, and is in.** The writer refuses a plan whose room is not one of its venue's. A worked-out save id is
refused for a document that carries a note, on a copy read without notes. A document that names a group by an opaque id is
refused. A piece of another size counts as moved, so the venue's gangway review does not outlive it. The details of three
refusals have schemas. A plan format this version does not know is judged after who is asking, so a stranger gets a
stranger's answer. Where Event details or a guest count are sent for a document plan, the format is named first for the
count, then the review, and only then the missing or stale opening copy. A member of a stack is written to its row without
a group, and has it again once it is off the stack.

**Left for the parts after it.** Making a plan (the next section), and the adoption of a row plan with everything the
contract asks of it: the entry that keeps the older rows, the plan whose table numbers would change, and the reader's word
for each refusal. With this part alone `POST /plans` answers `SAVING_NOT_OPEN`, adoption reads as closed whatever the row
holds, and with no document plan to save, opening the save route changes nothing.

**Decisions**, 24 December 2026.

- The release is cut in two at the save, because the whole is more than one reader can take in. What ships first is what
  everything else stands on.
- A save that was answered already is answered again with the digest of the document received, not of the plan as it
  stands: the plan may have moved on, and `currentRevision` says so.
- A save that comes again is answered as saved only for what its record says was stored: the version it was made from, the
  document received, and what its sender was not shown. The id alone does not say it. A random id is only the device's word:
  sent again from the same version with a table moved since, it was answered as saved and the move was nowhere. And a
  worked-out id takes the request's word for what was withheld: somebody by the link who says that nothing was has their save
  stored with the notes kept, under the id by which the plan's maker clears them. The record keeps one id worked out from
  all of it, so one comparison covers both. A digest of the document alone would have missed the second.
- A caller who is not shown notes is told `cannot-say` of a save whose id was worked out from one, whatever ids they send, so
  a conflict tells nobody whether a guess at a note was right. (A save itself still does: under Open.)
- Each insert and update of a save is held to the rows it had to write. A trigger can pass a row over with no error, and one
  that stands on a plan's own row does so for a quarantined picture; a save that lost a row is undone and fails.
- Who the caller is to the plan decides how large a save may be, whose allowance it draws on and which notes it may touch.
  A save whose caller became somebody else in between, as when the plan is claimed, is answered `RETRY` and judged whole
  when it is sent again.
- A document plan whose stored document cannot be read is refused as saving is not open, in words of its own, and logged.
  Nothing the sender could send would mend it, and a crash would make the device send the same save for ever.
- The switches are rows and not settings, so a save that waited for its plan while the route was closed is refused, and no
  deploy is needed to close it.

**How it is proven**, on a migrated PostgreSQL in the platform's own gate:

- `plan-save-postgres.test.ts`: what a save stores and what each refusal leaves alone, through the routes, for each kind of
  reader; notes withheld, kept, refused and cleared; a replay, a conflict and what each says; a thousand pieces.
- `plan-save-mode-postgres.test.ts`: for each kind of plan and each asker, with the route open and closed, a save is stored
  exactly when the load says the plan can be changed.
- `plan-save-races-postgres.test.ts`: a save stopped before its statements in turn while another writer of the plan runs,
  and the other writer stopped while the save runs: a second save, the same save, a claim, a submit, an approval, a
  withdrawal, a deletion, a rename, Event details, a freeze, the sweep, the switch, the note-keeping pass, an erasure, an
  account's deletion and its owner taken off the venue's team. Today's planner is met one way only, because it is refused
  before it opens a transaction. Each of them also goes all the way once between the save's two judgements, and what the
  save is then answered is named for each. Two writers of a plan's row are in none of these races: under Open.
- The gate has time for a cover of these two: a third of the places, others for each writer, and each asker at a third of
  the plans that no save can be stored in. `VENVIEWER_PLAN_SAVE_RUN=whole` in the environment runs every one, and is due
  when the writer, its order of locks or another writer of a plan changes.
- `plan-save-failures-postgres.test.ts`: the connection ended before each statement, the answer lost, and each of the five
  tables refusing the write or passing it over with no error: nothing or the whole save, and the same request then settles it.
- `plan-switches-postgres.test.ts`: the row, a missing row, and the operator's command.
- The gate's own list begins with its two longest suites, one for each half. Every second file goes to the same half, so each
  suite added anywhere used to swap them, and with these five both long ones stood together.

**How it is taken back.** While neither switch has been opened on production: by a revert that goes forward and keeps
the migration `plan_format_two` byte for byte and its entry in the journal. Once one has been opened: by
closing it, and never by an earlier API ([the standing rule](../../operations/deploy-flow-current.md)).

## A new plan, made by the server (a release of its own, shipped closed)

**For a person: nothing.** The save route stands closed, and while it does `POST /plans` and `GET /plans/new` answer what
they answered before. One count changes: a request to make a plan here and today's way of making a public preview draw on
one allowance of sixty an hour, and no page calls this address yet. Once an operator opens the route, Studio can make a
plan and save it. Taking over an older plan stays closed.

**What it adds** (`services/plan-document-make.ts`; the contract's section 8.1 and its build's note say the rules).

- **A plan is made whole or not at all**: its row, its empty stored document with the digest, the hash of the browser's
  secret when nobody is signed in, and the first entry of its history, in one transaction. The answer is the revision and the
  digest that the device composes itself, so it can save at once with no load between.
- **The same request again is the same plan**: when no answer came, when two arrive at once, and after the plan was saved on,
  renamed, given its Event details, sent or claimed. An id that is anything else's is `PLAN_ID_TAKEN`, in one answer that
  does not say whose it is, or whether it was deleted.
- **The switch decides**, read in the transaction that acts on it and once more when the new row holds the id.
  `GET /plans/new` reads the same switch, so it says open when a plan can be made.
- **The room** is one that Studio furnishes, in use, at the venue the request names. Every other is one answer.
- **The question whether an earlier save landed** says `cannot-say`, and no longer `none`, when that version was stored under
  the id of the very save that asks: a browser that has lost the plan's claim secret and sends its own save again.
- **When the switches cannot be read**, because their table is not there, may not be read or is damaged, a plan opens to look
  at, and a save and a new plan are refused as saving is not open. The load, the state read and the save failed with a 500
  before. It is said in the log once a request and reported to error monitoring, as the 500 was.

**Decisions**, 24 December 2026.

- A plan that was made is answered as made with the route closed too. The other answer, `SAVING_NOT_OPEN`, would tell a person
  whose first answer was lost that nothing was made, and the plan would stand in their list of plans all the same.
- What was asked for again is found by what stands and by no record of requests: the id is the device's own, and the room and
  the caller say the rest. A preview that the nightly sweep has removed leaves nothing to find, so the same request makes it
  again, empty. Whatever was in it was gone with the sweep.
- A failure that passes, such as a dropped connection, a wait that was too long or a server that is stopping, is not taken for
  switches that cannot be read. It fails as before, so that the device sends the same request again and is not told that saving
  is closed. This is what a rule that caught every failure of that read would have hidden.
- A new plan announces no `layout.changed`. Open planners hear of a plan they have joined, and joining finds the plan first
  (`ws/layout-socket.ts`), so nobody can be listening.
- Today's way of making a public preview also stores its two addresses, its id's and its code's, as aliases. This one stores
  none: the resolver finds a plan with no alias by its own id and its own code.
- The planner's create form of today, and the route behind it, stay as they are but for the shared count.

**How it is proven**, on a migrated PostgreSQL in the platform's own gate:

- `plan-new-postgres.test.ts`: what is made, by five kinds of account and by a browser; the same request again after each thing
  that can have happened to the plan; an id that is taken, in twelve ways with one answer; the rooms; the secret's bounds;
  the shared count, each way round; what is in the log; and what meets a new plan next: its first save and the save's replay,
  the state, a new name, Event details, the list, a submit, a deletion, a claim, the sweep, and the hallkeeper's sheet, board
  and floor plan of an empty room.
- `plan-new-races-postgres.test.ts`: a making stopped before each of its statements while another runs, and the other way
  round: the same request, another person under the same id, a claim, the sweep and the closing of the switch. The connection
  ended before each statement, the answer lost at each, and each of the four tables refusing the write or passing it over.
- `plan-switches-postgres.test.ts` asks for a new plan wherever it asks for a save, and takes the table, and a column of it,
  away. `plan-switches-unreadable.test.ts` holds which failures say that they cannot be read.
- `plan-document-writers.inventory.test.ts` lists the new file as the one place that makes a document plan, and what it may do.

**How it is taken back.** As the writer is: before the switch has been opened on production by a revert that goes forward, and
after that by closing it.

## Two safeguards before saving is opened

What two of the points under Open asked for, decided and built on 24 December 2026. Nothing here opens saving, there is no
migration, and nothing people use changes.

**What it adds.**

- **A swept plan's address is its own browser's for good.** A plan made with nobody signed in is opened by whoever has its id,
  and the sweep removes it whole after three days without a change. Its id was the device's own choice, so anybody with the old
  link could have made a plan of theirs at that address, for everyone who kept the link to open and to change. Now its id is
  worked out from the secret that only its browser holds (`packages/types/src/plan-new-id.ts`), the server works it out again,
  and nobody else, signed in or not, is given a plan under an id of that kind. The contract's 8.1 has the rule.
- **The operator's command looks before it opens** (`whatStopsOpening`, `services/plan-switches.ts`). It opens saving only on
  a database whose tables have the triggers the migrations put there, no other, and each running. What is not so is named.
  Its list is held to a freshly migrated database, which caught it: two triggers are named by a loop in migration 0058, and
  the first list, made by reading, did not have them.
  To look at the switches, and to close them, are never refused.

**Decisions.**

- The id is worked out and nothing is stored of a plan that was swept. A list of the ids that were swept would have said the
  same, and would have kept something about every visitor's plan for ever, where the promise is that it goes.
- An id of the wrong kind is `PLAN_ID_TAKEN` and no new refusal: a device answers that by making a new id, which mends it.
  Its words now say that the plan cannot be made under this id, because the id may never have been used.
- A write that a trigger passes over stays a 500. Nothing was stored, and that is what the answer says. What could cause it is
  now looked for before saving is opened.

**How it is proven**, on a migrated PostgreSQL: another browser, three accounts and an account with a secret of its own ask for
the id of a preview that the sweep removed, and each is refused with nothing stored, where the old link then finds no plan and
the plan's own browser makes it again; the same browser's request sent before and after a sign-in, raced at every statement; and
the operator's command against an unknown trigger, a guard that is switched off and one that is gone. The id itself is held to
the standard library's hash for every length of secret, and to three values that may never change.

**What the bridge does for it.** It makes the secret first and takes the id from it when nobody is signed in. That is part of
its browser half, which is not built yet; no page asks for a plan until then.

## An older plan, taken over by its first save (a release of its own, shipped closed)

**For a person: nothing yet.** A plan of the older planner is kept as rows. When this is opened to a plan, its first save in
the new planner turns it into a plan kept as one document, in that save's own transaction. It is closed after the deploy, to
every plan, and no release opens it. While it is closed every answer is the one before.

**What it is for people once it is opened.**

- **The organiser who planned in the older planner** finds every piece, note and label they left, and the guest count, and
  keeps them after the first save. What the new planner has no place for is kept on the server beside its piece.
- **Somebody else who has the same plan open in the older planner.** A colleague at the venue is told of the new version the
  moment it is stored; a customer's page, which is in no live room, learns it at its next save or when the plan is opened
  again. What either had not saved of the layout yet is refused with "This plan was last saved in the new planner. Open it
  there to change it.", and nothing of it is stored by halves. If theirs came first, the new planner's save is the one refused,
  as changed elsewhere.
- **The venue** reads the plan's sheet, its versions, its review and what was frozen for an event as before. Every piece is
  called on the sheet what it was called, so an allergy note that names a table still rings the same one, until a table is
  taken out in the new planner: those after it move up, in that first save as in every later one. A sheet the venue
  approved stays the sheet it approved, and being taken over makes no version of the sheet.

**What it adds.**

- **The writer** (`services/plan-document-write.ts`) stores such a save by the same lines as any other. Three things are its
  own: the plan's rows are read once, under the plan's lock, and that one reading is judged, compared with the copy the save
  was made from, and kept; the plan's row takes the new format; and the version in the history holds the rows whole, as they
  stood.
- **What is not taken over** (`rowPlanAdoptable`, `services/plan-access.ts`): a plan with a stored number that the read had to
  replace, with a note no document can hold, with a group named by free text, with more than 1,000 pieces, or with a name that
  a save which changes nothing would change; and any plan in a room the new planner does not furnish. The load says beforehand that such a
  plan can only be looked at, the save is refused, and the older planner goes on changing it.
- **The names** are the ones the venue's sheet prints from the plan's rows. A save that changes nothing would change one where a dining table
  wears another number than the new planner's, where it wears none (the older planner stores none for a table placed in its
  default frame, and works out the number people see beside it on their screen), and where another piece wears a table's
  number, which the new planner gives to dining tables alone. Such a plan is taken over once its tables are named in the
  older planner.
- **A visitor's plan**, which belongs to nobody yet, is not taken over whatever the switch says, and the operator's command
  refuses to name one, until the new planner can take a plan into an account itself (`can.claim`, slice S3 of the contract).
- **The switch** is the row that was there: closed, open to the plans named, or open. The operator's command
  (`scripts/set-plan-switches.ts`) closes it, or opens it to plans named by their ids. It has no way to open it to all.
- **The way back for one plan**, by hand and with the owner's yes, is one piece of SQL in [the runbook](../../RUNBOOK.md). The
  tests run that very text.

There is no migration.

**Decisions**, 25 and 26 December 2026.

- No new refusal and no new reason. A plan that is not taken over as it stands is answered as one the switch is closed to
  (`SAVING_NOT_OPEN`, `saving-not-open`), because the person can do the same about either.
- A visitor's plan stays in the planner it was made in. That one can take it into the visitor's account and goes on saving it;
  the new one cannot yet, and a plan it had taken over could no longer be saved in the planner the visitor has open. Once the
  plan is in an account it is taken over like any other.
- The names of a plan's pieces are compared as a save that changes nothing would write them, letter for letter, and not only where a table
  wears a number. The first draft took over a dinner whose tables wore none and numbered them in the order of their random ids,
  so the venue's sheet named tables nobody had named, and an allergy note that said "Table 1" could have put its ring on
  another table. A plan whose one dining table wears no name is not taken over either: one rule, with no exception to remember.
- A piece that is no dining table and wears a table's number keeps its plan out even where the number is free. The new planner
  shows no such name and would give the number to the next dining table that is added, in the very save that takes the plan over
  if it is added there.
- A plan of more pieces than a save may hold is said beforehand to be one that can only be looked at, as the contract has it
  (1.10, item 6). The first draft said that it could be changed, and then refused every save of all its pieces.
- A note no document can hold keeps its plan out. Nobody in the new planner is shown it, no save could store it or leave its
  piece out, and the planner that does show it could no longer change it. No plan kept as a document can come to hold one.
- The version that takes a plan over keeps the guest count, how the room was arranged and the gangway review that the plan's
  row had, whether that save changes them or not. The first draft kept what that save changed, so a guest count changed by the
  second save stood nowhere any more, and the plan could not have been put back as it was.
- A guest count changed in the older planner makes no version of the plan, as before. One changed while the plan is open in the
  new planner stands, unless the person typed one there; the version keeps the earlier one.
- A conflict at the very version both have (the older planner can move one piece without making a version) names nobody and no
  time: whoever made that version did not make this change.
- The ids named for the operator's command are the whole list each time, and an id under which no plan stands is refused by its
  place in the list: a slip of the hand would open nothing, and nobody would see it.
- A name shorter than "Erased", in a note at its full length, came out of an erasure one or two characters too long in the
  version that took the plan over: put back from it, the plan could never have been taken over again. An erasure now rewords
  those rows by the rule of the plan's own.

**Every place that asks what kind a plan is** was read again for a plan that changes kind just before, during and just after:
the older write routes, the live layout, the claim, the review's moves, the sweep, the freeze, the sheet and its versions, the
day's and the event's readers, the retention passes and the erasure. Three things were wrong and are mended, all told among the
decisions: the guest count that was lost at the second save, the note that an erasure made too long, and the sheet that called
by a number tables that nobody had named. The others hold, each by the plan's row, by the write's own test of the format, or
because they read rows, which every plan has.

**How it is proven**, on a migrated PostgreSQL in the platform's own gate:

- `plan-adoption-postgres.test.ts`: plans as the older planner leaves them (a dinner, a theatre, an empty room, odd values)
  taken over and read back in both planners; what is not taken over, and the same plan once it is mended; a visitor's plan,
  and the same plan once it is in an account; the switch and its list; the way back, twice, by the runbook's text.
- `plan-adoption-around-postgres.test.ts`: two colleagues in the plan's live room, and the customer who planned it, who is in
  none; the sheet, its version, the history, a frozen phase and the day's timeline before and after; an allergy note that names
  a table, on the sheet of a plan whose tables wear no name and of the same plan once they are named; an approved plan; and the
  words of people in the version that took the plan over, taken out by the keeping date of notes, by an erasure and by the
  24-month pass.
- `plan-access.test.ts`, without a database: over 4,000 made plans of every mixture of names, a plan can be taken over exactly
  when the rows that a save which changes nothing would write wear the names they wore and no other piece wears a table's number.
- `plan-save-races-postgres.test.ts`: the save that takes a plan over against every writer of the list above, and against the
  older planner's own: its save of the whole layout, one piece moved, a guest count, and the switch as it closes. In the longer
  run also one piece added and one taken out. And a visitor's plan against its claim, the sweep and its own browser's save.
- The mode, failure and switch suites have the older plan among their kinds.
- 51 planted faults, one changed decision each and each on a database of its own: a case catches every one. Among them is the rule
  as it was before the names were compared, which three suites catch.
- Measured on a hosted machine, its database beside it, over twenty plans of 1,000 pieces: the save that takes one over took
  0.38 seconds in the middle and 0.45 at most, 0.47 and 0.63 with three busy processes beside it, and the next save of the same
  plan 0.35 in the middle. The load of such a plan took 0.09. Before the names were compared, and on another machine, it was
  0.27 for the save and 0.04 for the load.
- One case was mended after the last run of the platform's gate and has not run on a database since: the one in which a piece is
  changed, added or taken out in the older planner. It reworded a table and left its name out, so that the plan was not taken over
  any more, which is what the rule is for. It now sends the name with the note, as the route asks. The gate has to be seen green
  with it before this ships.

**How it is taken back.** By the operator's command, `--adoption closed`: no plan is changed by that, and no further plan is
taken over. A plan that was taken over stays with the new planner, saved there as any other while saving is open; one goes back
only by hand, from that one version, as the runbook says. While the switch has never been opened, a revert that goes forward is
safe.

## Open

- **After the deploy of the writer.** The checks below still hold: every answer is the one before. The switches' row,
  read with the operator's command, says closed and closed.
- **Before a switch is opened on production**: the guard on opening of 8.5 whole, a schedule for the nightly check, and
  the owner's word.
- **Two writers of a plan's row are not raced against a save**: the keeping date of an allergy note of Event details
  (`services/dietary-retention.ts`) and a public preview's picture (`routes/public-configs.ts`). Each is one change of the
  row, and safe by reading.
- **An older plan that is not taken over does not say why.** The person reads that it can only be looked at in the new
  planner. Whether they are to be told which of its pieces keeps it out, so that they can mend it in the older one, is for the
  Studio side to say.
- **Sending a plan that was taken over** goes by the new planner's sending (T-1052) once the two stand together. The older
  planner's "submit" is then refused in words, so with sending closed nobody could send it: sending has to be open before a plan
  is named, and whether the operator's command is to ask for that is for whoever joins the two. The first version sent from the
  new one is a new version though nothing was changed, because the version before it holds no document of the plan.
- **Naming a plan asks for the guard as opening to all does** (8.5): until all of it stands, the plans named are the team's own
  test plans. The command does not know which those are.
- **Work in an older planner somewhere else** that was not saved when the plan is taken over stays on its device and can no
  longer be saved to the plan (the contract's row 76). It is refused in words, and the page keeps it. Asking first, where the
  same device holds such work, is the bridge's (row 15), and named plans are not to be opened before it does.
- **A single piece changed or removed in the older planner after the save that took it out** is answered 404, "Placed object
  not found", before the plan's kind is asked. The older planner's own pages use only the save of the whole layout.
- **A plan made with an account, asked for again with no token.** When the first answer was lost and the sign-in ended before
  the same request was sent again, that request comes from nobody, and the id is taken. A device that then makes a new id ends
  with two plans, one of them empty in the account. The contract's note tells the device to ask again as it asked first; it is
  the bridge's to keep.
- **The random id of a swept preview from today's planner** can still be used by somebody signed in, for a plan of their own.
  The venue's staff can open it, as they can any plan of theirs, and everybody else with the old link is told that there is no
  such plan, or that it is not theirs. Today's planner makes its ids on the server, and they are left as they are.
- **"Made" does not say whose the plan is.** The bridge goes by the load's `access.as` and claims a plan that is its maker's
  when somebody has signed in since.
- **`stands_for` under a random id** is worked out from a document that may hold a note, so it stands for up to thirty days
  after that note is removed. It is answered to nobody. The deletion of old save records needs its schedule before opening,
  and whoever writes a clean-up must not go by `notes_in_id`.
- **A guess at a withheld note** sent as that piece's note is stored when it is right and refused when it is wrong. That is
  today's rule for a public plan (`lib/guest-plan-notes.ts`), at one save a guess, and the contract keeps it (4.6).
- **Today's public preview is named in a log line** when a conflict cannot read who changed it (`routes/public-configs.ts`):
  the save of a document no longer does so, and the older route can say the same.
- **After the deploy.** Nothing but the last of these changes anything. `GET /health/version` names the release.
  `GET /plans/new` answers `open: false`. The load of a plan gives `removals: 1` and `format: 1`, and the state read
  agrees. A save in the contract's form is answered 409 `SAVING_NOT_OPEN`. The last one is a write: a plan made for the
  check is saved in today's planner and opened again.
- **`plan_documents.updated_by` and an erasure.** This repository has no list or test that classes the columns naming a
  user (searched in the source, the tests and the documents), and the column is a plain reference like the others.
- **The older planner's advice beside the refusal.** It shows the server's sentence and then says to press Retry or that
  the next change will try again, and its save line says that the last save did not reach the server. Neither can help
  with a document plan. No such plan can exist while the save route stays closed; the words are to be put right before it is
  opened.
- **The table numbers people saw on an older plan** are not settled with the Studio side. A plan in which a name would change is
  not taken over, and the operator's command opens the switch to no plan but those named. The older planner stores no name for a
  table placed in its default frame, so until this is settled a dinner planned there stays there unless somebody names its
  tables. How many plans that is, nobody has counted: no stored plan was read.
- **The test written for the bridge** (`tableNumbering`, `packages/types/src/plan-projection.ts`) speaks only of numbers that are
  worn. It says nothing of a table that wears none, where the server keeps the plan out. A page that goes by it cannot tell the
  person why such a plan is only looked at.
- **A visitor's plan that the venue has taken into its work** before the visitor claimed it can no longer be claimed
  (`routes/claim-config.ts`), so it belongs to nobody for good, and is never taken over.
- **A name that a document's piece wears and Studio does not show** can still be a table's number where the document was made in
  the new planner: `tableLabel` keeps it only while no dining table takes the number (1.9). Whether such a name is refused at a
  save is the contract's to say.
- **Older than this part**: freezing a phase for an event answers a deadlock with another writer as a server error, where the
  save of a document tries again (`routes/phase-layout-snapshots.ts`).
- **For the contract's next draft:**
  - its header still says that T-925 is not on master;
  - 3.10: the state answer has `serverNow`, and its `guests` is null only; whether `notesRemovedAt` belongs in it for a
    reader by link; and that the address takes no query;
  - 4.3: a history entry keeps the stored document under `payload.document`;
  - 4.6: a group's id is among the listed texts; a name used as a key under `carried` is not reworded, in a document or in
    a row;
  - 4: the limits (60 saves a minute, 60 new plans an hour) and `RATE_LIMITED` as a code; the three refusals of the
    sign-in; that `FIELD_HELD` covers seven keys; that an ungrouped chair is sent with a null group; that a device takes
    the marks of unreadable notes off before it sends;
  - 8.5: the retention and the erasure are a release of their own, straight after this one;
  - the evidence of E12 is from before T-993: the note-keeping pass and the erasure now hold a plan FOR NO KEY UPDATE;
  - what the build's notes of 24 and 25 December settle in 1.9, 3.4, 4.3, 8.1, 8.5 and 10.

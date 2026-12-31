# Engineering map

Use [AGENTS.md](../../AGENTS.md) for operating policy. This page routes investigation
to current code and useful checks; it is not another layer of instructions.

## Find the implementation

| Area | Start here | Important boundaries |
| --- | --- | --- |
| Intelligent event platform | [Implementation and evidence](intelligent-platform.md), [Goal 12](../../goals/12-intelligent-venue-platform.md) | Shared decisions/releases, transactional commands, evaluation and explicit completion gates |
| Web application | [web README](../../packages/web/README.md), [router](../../packages/web/src/router.tsx), `packages/web/src/components/` and `stores/` | Selected-record identity, request ownership, accessible interaction and renderer lifecycle |
| API | [API README](../../packages/api/README.md), `packages/api/src/routes/`, `services/`, `middleware/` | Venue authorization, runtime schemas, transactions, idempotency and useful error responses |
| Shared contracts | [types README](../../packages/types/README.md), `packages/types/src/` | Validate at runtime; trace affected consumers before changing a contract |
| Database | `packages/api/src/db/`, `packages/api/drizzle/` | Constraints, locking, migrations and explicit disposable test targets |
| Diary bookings and their events | [The bind](the-bind.md), `services/event-binding.ts`, `services/booking-mutations.ts` | Every hold and ink has its event, written in the same transaction; status follows the bookings; never join by guesswork |
| An event's guest numbers, and who knows them | [The bind](the-bind.md), `packages/types/src/event-numbers.ts`, `numbers-seen.ts`, `services/event-numbers.ts`, `services/numbers-seen.ts`, `packages/web/src/components/shared/guest-numbers/` | One form and one writer; a department knows what it was last told; that it knows is a colleague's word, never said as the department's own; nothing is sent to it |
| A hold's option, who moves up, decision dates and the venue's rule for them, conflicts on the calendar, the venue's rule for confirming a booking, and the Diary's live channel | [The Diary](diary.md), `services/hold-ladder.ts`, `services/hold-option.ts`, `packages/types/src/hold-rule.ts`, `services/confirm-by-rule.ts`, `services/booking-readiness.ts`, `services/hold-promotion.ts`, `services/calendar-conflicts.ts`, `ws/diary-access.ts` | One lock order for every writer: the rooms' options by room id, then their holds, then the booking; nobody is given a place another hold has, and nobody loses one because of a change to another; every way to confirm a booking goes through the venue's rule, and what it rested on is never edited; a new kind of conflict breaks a page that is already open; whatever takes away access emits `access.changed` |
| Proposals, deals and enquiries and their events (the spine's links) | [The spine's links](the-spine.md), `packages/types/src/event-spine.ts`, `services/event-spine-invariant.ts`, `services/event-rules-check.ts`, `.github/workflows/event-rules.yml` | One definition of what must have an event; a link pinned to its venue, moved never emptied; the join never guesses and leaves a locked row to the next run; the event rules run every night in their own workflow, and by hand, report with the database's migration state, and block nothing |
| The enquiry funnel (first replies, proposal visits, viewings, lost reasons, attribution, engagement) | [The enquiry funnel](enquiry-funnel.md), [12-month baseline plan](enquiry-baseline-plan.md), `services/enquiry-funnel.ts` | The first reply only moves earlier; engagement belongs to one enquiry or proposal of the venue's and never follows an anonymous visitor; browser-sent attribution and engagement stay dark until the privacy notice describes them |
| Moving between pages (code ahead of the press, data at it, what the frame does for a new page, timing it) | [Note](moving-between-pages.md), `lib/route-ahead.ts`, `lib/lazy-with-preload.ts`, `lib/staff-questions-ahead.ts`, `api/answers-ahead.ts`, `lib/new-page.tsx`, `components/shared/PageOpening.tsx`, `scripts/page-moves/` | A page names its code on its route (`opens` in `router.tsx`); before the press only code is asked for, never data, and nothing of another company's; a staff page's first questions are asked at the press and its answers never kept; a failure ahead of the press never reloads the page in use; the planner's links have their own way |
| The site's pictures | `components/shared/SiteImage.tsx`, `lib/image-ladder.ts`, `lib/room-posters.ts`, `scripts/build-image-ladders.mjs`, [record](../state/tasks/T-1118-a-picture-is-asked-for-once.md) | Every picture is a `SiteImage`, with `sources` where it has other files (a `<picture>`): Safari and Firefox fetch an `<img>` that React makes more than once, so ESLint refuses one. A picture drawn in several sizes has copies in several widths, and a `sizes` hint no smaller than its box |
| Field web vitals and the two-minute phone enquiry (goal 07) | [Web vitals](web-vitals.md), `observability/web-vitals.ts`, `routes/public-web-vitals.ts`, `scripts/phone-enquiry-timing.mjs` | A report carries a route's pattern, a device class and four numbers, never an address; off until the privacy page describes it (`VITE_WEB_VITALS_SAMPLE_RATE`, `WEB_VITALS_COLLECTION`) |
| People Book (people, organisations, merges) | [Design](../superpowers/specs/2026-10-18-people-book-design.md), `packages/api/src/routes/people.ts`, `services/people-*.ts`, `scripts/check-people-book.ts`, `packages/api/drizzle/0098_people_book.sql` | Venue-scoped, with composite keys to the venue. `contacts.email`, `phone` and `client_account_id` mirror the primary contact point or membership: change the point or membership, then `refreshContactMirror`; a blank email cannot be stored (`contacts_email_not_blank`). Locks are taken in one order: advisory locks, then contacts `FOR UPDATE` by ascending id, then the rows that point at them. A merge leaves a tombstone (`merged_into_id` with `deleted_at`), so existing readers drop it unchanged; undo is last-in, first-out per survivor, within 720 hours, and restores to the microsecond. A public enquiry links to its person in a savepoint and answers the same 201 whatever happened. |
| Finding a client, and one person's file | `services/client-search.ts`, `services/client-file.ts`, `utils/lists-together.ts`, migration `client_search_indexes` | A search's lists are one statement, and each step along a person's links is one: every question waits for the one before it, so they are counted in `client-search-postgres.test.ts`, never timed. A word index on names keeps an erased person's pieces until it is rebuilt: read [the record](../state/tasks/T-1071-finding-a-client.md) before adding one |
| A letter to an enquirer, written and sent from the desk, and the email that tells them of a decision | [The enquiry funnel](enquiry-funnel.md), "Replying from the desk", `packages/types/src/enquiry-letter.ts` and `enquiry-reply.ts`, `services/enquiry-replies.ts`, `services/enquiry-decision-email.ts`, `components/dashboard/enquiries/send-letter.ts` and `letters-said.ts` | The venue's commercial team only. A letter says only what the venue holds; one press is one letter and one email, however often it is sent (`clientKey`, and the provider's own key); an email is sent, not sent, going or unknown, and is never said to be more; a first reply is stamped only once the email service took it; a letter goes with its enquiry when that is erased |
| A proposal sent to its client by email, from the Proposals desk | [The enquiry funnel](enquiry-funnel.md), "A proposal sent by email", `packages/types/src/proposal-email.ts`, `routes/proposal-emails.ts`, `services/proposal-emails.ts`, `proposal-email.tsx`, `proposal-send.ts`, `proposal-link.ts`, `components/dashboard/proposals/ProposalLetter.tsx`, `ProposalEmailed.tsx`, `send-proposal.ts`, `proposal-email-said.ts` | One press is one letter with one link, and only the letter carries it: never answer, log or store the link or the press's key. A proposal is recorded as sent only once its letter is known to have gone, through `recordProposalSend`, as a send by link is. Locks go person, proposal, the email's row, enquiry, event |
| A supplier's pass sent by email from the event board, and the first screen's line about it | [Supplier passes](supplier-passes.md), "Sending it by email", `packages/types/src/supplier-pass-sending.ts`, `supplier-pass-message.ts` and `supplier-pass-email.ts`, `routes/supplier-pass-emails.ts`, `services/supplier-pass-emails.ts`, `supplier-pass-links.ts`, `supplier-pass-contacts.ts`, `components/supplier-passes/send-pass.ts` and `SendPart.tsx` | One press is one letter with one link, and only the letter carries it. The words are one source for the page and the email. A typed address is kept on its pass alone. Locks go event, pass, the pass it replaces, links, the email's row |
| A client emailed of one thing on their proposal: a deposit asked for, an answer | [The enquiry funnel](enquiry-funnel.md), "An answer on a proposal, sent by email", and [Deposits](deposits-and-signatures.md); `packages/types/src/client-letter.ts`, `services/client-letters.ts`, `client-letter-email.tsx` | One letter for one thing, written down in the transaction that makes it. What it tells of is held and looked at in the transaction that begins the send. The link's row has that thing's id |
| A call written down as an enquiry (reading the sentence, keeping it, who it may be) | [Record](../state/tasks/T-1024-a-phone-enquiry-kept.md), [the reading](../state/tasks/T-941-one-sentence-becomes-an-enquirys-fields.md), `routes/enquiry-intake.ts`, `services/enquiry-intake.ts`, `services/enquiry-sentence.ts`, `services/enquiry-contact.ts` | The venue's commercial team only. `enquiries.email` can be null for a caller who gave only a number (an email or a number is always there): read the address through `enquiryAddress`. One press is kept once by its key; nobody outside the venue is written to; a number two people share joins the call to neither |
| A layout's tight gangways (what the planner measured, what the venue decided) | [Note](tight-gangways.md), `packages/types/src/gangway-review.ts` and `gangway-decisions.ts`, `services/gangway-decisions.ts`, `routes/configuration-reviews.ts`; `components/dashboard/reviews/ReviewGangways.tsx`, `lib/gangway-review-record.ts` | A state that comes with the layout's own list decides nothing: a decision is a row, made by whoever may approve. A layout is not approved while one waits, inside the approval's own transaction. No word says that a width is safe or meets a rule |
| The setup sheet's shared checks (the number they are for, what waits on a device, who sends it) | [Record](../state/tasks/T-1042-a-setup-sheets-tick-says-what-it-was-for.md), `packages/types/src/hallkeeper-v2.ts`, `routes/hallkeeper-sheet.ts`, `lib/hallkeeper-progress.ts`; `lib/sheet-tick-sender.ts`, `lib/kept-ticks.ts`, `lib/progress-sync-queue.ts`, `pages/HallkeeperPage.tsx`, `components/auth/sign-out-kept-work.tsx` | One rule says whether a check still stands (`tickStandsFor`), for the sheet, the paper and the board's count; every press says when it was made and, on an event's sheet, for which event, and the server refuses a check over a later clearing, a clearing over a later check, and either for another event; a clearing that waited goes by itself only over the check its sheet showed; one sender for every page, one row at a time across both of a layout's addresses; the question before signing out counts apart what waits for its author's word (`waitsForItsSheet`) and promises nothing of the rest; the queue's store and keys never change, and pages from before read each other's rows |
| Supplier arrivals on the Day Board | [Note](supplier-arrivals.md), `routes/supplier-arrivals.ts`, `services/supplier-arrivals.ts`, `pages/hallkeeper/DayBoardSuppliers.tsx` | Venue-scoped with a composite key to the booking's venue; a booking off the Diary takes its suppliers off the board, and anyone still in stays in the API's read but in no panel of the Day Board until the building's list (#365); the event-day board lists its event's arrivals, read only, with no contact or note; a move carries everyone not marked in, a change of length no one, and a supplier marked in stays on the day they came; adds and changes hold the booking FOR SHARE; first tap wins; contact and note cleared a year after the booking, door-mark names kept |
| What the Day Board says beside its bookings: an urgent issue still open, and tomorrow | [Record](../state/tasks/T-1158-what-a-walk-through-a-booking-found.md), `routes/event-day-ops.ts` (`GET /events/urgent-issues`), `services/event-day-ops.ts` (`openUrgentIssues`), `packages/types/src/event-day-ops.ts`; `pages/hallkeeper/lib/urgent-issues.ts`, `lib/tomorrow.ts` | The board says only what it has read: no card says that nothing is urgent, and "nothing in the Diary" is said of a day that was read and is empty. The wall asks for neither. An event of another venue is left out of the answer, not refused |
| The night's close (what was used and broken, the last guest, the office's review) | [Note](night-close.md), `routes/night-close.ts`, `services/night-close.ts`, `night-photos.ts`, `night-erasure.ts`, `packages/types/src/night-close.ts`; `pages/hallkeeper/night/`, `lib/night-outbox.ts`, `lib/night-account.ts`; `components/dashboard/NightsDesk.tsx` and `nights/` | One night for a venue and a board day; each thing written is a record of its own with an id made on the device; the person's own moment decides whether it was in time, the server's arrival is kept beside it; whoever writes holds the booking, then the night, then what is on it; a review names every thing as it was read; on the Day Board what is written on a night, its close and its reopening are kept on the device first and sent in order, a room's press waits in the board's own queue, a lock-up tick and a supplier's Gone need a connection, and an open night is kept by its date; on the office's page nothing is chosen for anybody, and typed work is measured against the night it was typed on |
| Calls and notes, on a person, an organisation, an enquiry, a deal, an event or a booking | [Record](../state/tasks/T-1103-note-from-anywhere.md), `routes/notes.ts`, `services/notes.ts`, `services/note-links.ts`, `services/note-about.ts`, `services/names-in-words.ts`, `packages/types/src/notes.ts`, `note-about.ts`; `components/dashboard/notes/`; the table is `activities`, which held the deals' notes first (migration `activity_notes_anywhere`) | One table says who may write and read on each kind of thing (`NOTE_ON`), and there is no other door: the commercial team a person, organisation, enquiry or deal, the venue's floor an event or booking, a client never. Another venue's record answers as none. Every link is held while the note is written; a call moves the person's last contact forward, never back, and nothing else changes or is sent. What a note is about is looked up from its own words by a POST, so that no words stand in an address, among the kinds this reader may write on; a match is filled in only when exactly one fits, and the box names it before anything is kept. Whoever wrote a note can take it back for ten minutes: the row goes, and a last contact it brought forward stays. No file that names the table is reached from the AI drafts: `notes-readers-guard.test.ts` lists those that may name it, and a new reader is added there by hand. For the 24 months a remark is no contact, except on a deal, where every note always counted (`inTouchKind`). A person's notes are the notes on whatever their file finds is theirs (`recordsOfPerson`, `services/client-file.ts`), and whose an event is that their records point at, the erasure says for both (`eventsTheyPointAt`, `services/people-erasure.ts`): do not write a second resolution. A note must be on something, so whatever deletes an enquiry deletes the notes on it alone first, as an erasure does. A new kind of link is added to `NOTE_ON`, and the compiler then asks for it in the erasure; `services/people-retention.ts` and, for one that names a person, the merge's moves have to be told by hand |
| Deposits and contract signatures (Plan 19 L5) | [Note](deposits-and-signatures.md), `routes/deposits.ts`, `routes/contracts.ts`, `routes/recorded-agreements.ts`, `routes/billing-details.ts`, `routes/stripe-webhook.ts`, `services/payments/`, `services/contract-signatures.ts` | Stripe test mode only (startup and every payment route refuse a non-`sk_test_` key); the accepted version (`sent_version` and its hash), never `current_version`; webhooks applied once, in any order, as facts; contract versions and signatures immutable; whether an agreement is signed is asked of `services/contract-signatures.ts` alone, since a recorded signature can be taken back; no IP address kept |
| What is typed at a staff desk (rota, enquiries, prices, competitors, stock, clients' setup, the venue's details, a drafted email) | `components/dashboard/desk-words.ts`, `record-changes.ts`, `left-save.ts`, `NotSavedYet.tsx`, `answer-unknown.ts`, `lib/page-leave.ts`, each desk's own `*-unsaved.ts` | A form's words are kept under the person, the form and the record until they are saved or let go by a press: closing a panel, opening another row or reading again takes none; kept as changes over the record, so a colleague's newer value shows in every field left alone; a save with no answer is never called saved or failed on the silence alone; on the rota, at Pricing, in a client's setup and on a loadout, a desk that was left tells the one on screen when its save ends; a press of Publish whose answer was lost is settled by the week read after it (`rota/rota-publish.ts`); the page's memory only, so a closed browser loses them; Proposals keeps its own (`proposals/proposal-memory.ts`) |
| The marked test venue (checks on the live site that write) | [Note](test-venue.md), `services/test-venue.ts`, `services/email-venue.ts`, `routes/venues.ts` | Marked when it is made and never after; in no public list, its business in no platform admin's list or figure; its email goes to one address, and it takes no money. A new list over every venue leaves it out; a new kind of email names its record in `EMAIL_RECORDS` |
| Venue settings and the venue registry (the venue's details, its rooms and floor plans, changeover times, dates for the public) | `components/dashboard/VenueSettings.tsx`, `AdminPanel.tsx`, `PolygonEditor.tsx`, `changeovers/`, `forward-book/`, `lib/saved-or-yours.ts`; `routes/venues.ts`, `routes/spaces.ts`, `services/booked-ahead.ts`, `services/room-liveness.ts`, `utils/shown-values.ts` | A save sends only what was changed, with what the form was showing: a field someone else changed since is refused and both are shown. A room or a venue still booked ahead is not deleted, and every write that books a room takes the room and the venue first. After an answer that never came the page reads again before it says anything |
| Deploy ordering and readiness | [Deploy ordering](deploy-ordering.md), [Current deploy flow](../operations/deploy-flow-current.md), `packages/api/src/db/migration-readiness.ts` | The pre-deploy command migrates before Railway promotes (PR #63); `/health/ready` refuses while the image's migration journal is ahead of the database (T-653), the second layer |
| The sign-in check of every request and of the live lines | [Access policy](../operations/auth-access-policy.md), `middleware/auth.ts`, `middleware/clerk-keys.ts`, `middleware/clerk-email.ts`, `middleware/sign-in-ready.ts`, `ws/layout-socket.ts` | One door for requests and live lines. What the provider answered counts for five minutes at most, from the question; its notice wins over an answer on its way; after a notice, or a refusal of somebody asked for alone, the list of the team says nothing about them; the team's is read ahead every half minute, everybody else's as they come; a live line opens only on an answer about that one person; nobody waits longer than five seconds for an answer, a question without one is put again beside the open one every five, and a late one counts for the next request; no database query on a timer of its own; a provider that cannot be asked is a 503 and lets nobody in; no name, address or id in a log |
| Venue team and offboarding (invitations, removal from the Team tab, a deleted Clerk account) | [Access notes](live-coediting.md#operating-limits), `routes/venue-team.ts`, `services/workspace-invitations.ts`, `services/venue-team-removal.ts`, `services/offboarding.ts`, `routes/webhooks.ts`, `middleware/auth.ts` | The email's lock before any users row; a removal takes its venue's lock first and judges the remover again from the row; a removal never takes a venue's last administrator (a Clerk account deletion still can); a removal gives the venue only that venue's layouts and enquiries; the allergy notes an account asked us to remember end with it |
| Work that runs later (the job list) | [The job list](the-job-list.md), `packages/api/src/services/jobs/`, `routes/admin-jobs.ts`, `packages/web/src/components/dashboard/StuckWork.tsx` | At least once, so every handler is safe to repeat; a payload holds ids only; a handler runs outside any transaction, takes locks in the one house order and holds no event or booking lock across an outside call; the database's clock decides what is due; the worker is off unless `JOBS_WORKER=on` |
| Reconstruction | `packages/reconstruction-foundry/`, `tools/reconstruction-foundry/`, `tools/capture-factory/` | Source provenance, calibration, evaluation separation and current spend gates |
| Splat training environment | [D-016a](../architecture/adr/D-016a.md) (accepted for the environment), [RunPod runbook](../../infra/runpod/RUNBOOK.md), `infra/runpod/Dockerfile` | RunPod only (D-016). Since 16 October 2026 (T-655, validated): PyTorch 2.14.1+cu132, torchvision 0.29.1+cu132, gsplat `main` @ `512d366b` (built with `BUILD_3DGUT=0`; 3DGUT needs a separate build) and PPISP v1.3.0 as an opt-in flag (its trial was inconclusive at one seed), every CUDA extension compiled by nvcc 13.2.86 (CUDA 13.2 Update 2), because nvcc 12.8 to 13.2 Update 1 can miscompile nested divergence. No trainer image exists for it yet: use the runbook's plain-image path, while the image pins wait in draft [#94](https://github.com/codemaker66/omnitwin/pull/94) until the image is built and smoke-tested. `infra/runpod/Dockerfile` still builds `omnitwin/trainer:1.5.3-cu124` (gsplat 1.5.3, PyTorch 2.4.1, CUDA 12.4) for old recipes |
| Runtime assets | `tools/xgrids-lcc2/`, `tools/xgrids-xbag/`, `packages/web/src/components/scene/` | Frames/units, manifests, resource disposal, streaming and measured delivery |
| Grand Hall model | [Note](grand-hall-model.md), `packages/web/src/components/grand-hall/`, [survey build](../../tools/grand-hall-survey/README.md) | Survey files are rebuilt from the scan, not hand-edited; one frame for relief and photographs; public splat hold |
| Room floors (the stored outline, Trades Hall's shaped rooms, the save check, reversing a data migration) | [Note](room-floors.md), `packages/types/src/trades-hall-room-floors.ts`, `packages/types/src/placement-containment.ts`, `packages/api/drizzle/reverse/` | The row is the room; a shaped room's floor has one source record and reaches its row by a guarded migration keyed by venue and room slug; a piece is judged only when new or moved; never assume a room is centred on the origin; reverse a release's data before reverting the rule it relies on |
| Surveyed rooms (any room drawn from its `survey.json`) | [Note](surveyed-rooms.md), `packages/web/src/components/surveyed-room/`, `/dev/surveyed-room` | The record is the contract and is checked whole; a room loads whole or fails by name, never half; every triangle faces the room; nothing of a room in a shader; the Grand Hall keeps its own code |
| Live co-editing | [Note](live-coediting.md), `packages/web/src/lib/layout-live/`, `packages/api/src/ws/layout-live.ts` | The batch save's revision compare-and-swap is the only writer; live ops are never stored; owner and venue floor only; one API replica |
| Planner saving (autosave, the device copy, leaving the page or the layout) | [Note](planner-saving.md), `components/editor/EditorBridge.tsx`, `stores/editor-store.ts` (`saveDocument`, `saveBeforeLayoutChange`), `lib/anonymous-planner-draft.ts`, `lib/event-details-kept.ts` | Hiding or closing sends unsaved work (keepalive when small); the device copy is the guarantee for a close; another layout waits up to 2 s for the open one's work; a restored copy is one undo step, and one the server already holds is no conflict; Event details not saved when the sign-in ends wait in the page's memory only, for the person who typed them |
| Trades Hall Studio and the platform: the bridge (goal 22, contract at draft 1; only the load is built, next row) | [The contract](studio-bridge.md), [the parity table](studio-parity.md), [the task](../state/tasks/T-923-the-platform-on-studio.md) | The stored document is the record of a plan Studio has saved, and its rows are a projection written in the same transaction; the bridge is the only code that knows both sides; no note and no guest's name in any store identified by a digest; Studio's source is imported unchanged, and a change inside it needs its builder's agreement |
| Opening a plan with one read (`GET /plans/:ref`) | `routes/plans.ts`, `services/plan-load.ts`, `middleware/optional-sign-in.ts`, `packages/types/src/plan-*.ts`, [task](../state/tasks/T-925-open-a-plan-with-one-read.md) | The public-preview flag opens a plan, never the lack of an owner; a token that does not stand is refused, never read as none; every stored plan gives a document, what does not fit stays on the server and is named piece by piece, never by value, and a group of text travels under an opaque id; no query but the two the contract names; one code allowance with `/layouts/resolve` |
| Planner rendering | [Note](planner-rendering.md), `PlannerRenderPipeline`, `lib/render-quality.ts`, `scripts/planner-tour.mjs` | One profile per device, resolution independent of motion; no shader compiled during a gesture; measure on the declared scene and device |
| Planner figures (capacity, rigging, power, egress, costs) | [Note](planner-honest-numbers.md), `lib/planner-truth.ts`, `lib/unrecorded-ask.ts`, `hooks/use-planner-truth.ts` | A figure shows who stated it and when; computed counts and example rates are staff-only; facts nobody recorded read "Not recorded" with a person to ask; no within/fits/pass verdict on a safety question (guarded in `public-claim-guard.test.ts` and `banned-verdicts.test.tsx`) |
| Planner auto-fill and seat shortfall | [Note](planner-auto-fill.md), `lib/auto-fill.ts`, `lib/auto-layout.ts`, `lib/seat-shortfall.ts`, `lib/placement-cap.ts`, `cockpit/AutoFillPrompt.tsx`, `cockpit/SeatShortfallFix.tsx` | Auto-fill asks "How many guests?" and states what it will place before it does; spacing is 0.6 m clear behind every chair, never a capacity, with the published figure beside it; a shortfall gets one action, written once so one undo takes it back; an item at its cap says why |
| Planner lenses on phones and tablets | `components/editor/cockpit/LensSheet.tsx`, `lens-sheet-motion.ts`, `CockpitRightDock.tsx` (`LENS_PANELS`) | Touch and narrow screens (`PlannerCockpit`'s `mobile`) have no right dock: the same registered panel rises as a modal bottom sheet, open exactly while a lens with a panel is active, and closing it returns to Design; focus trap and return, Escape, scrim tap and swipe down; spring from `lib/springs.ts`, a snap under reduced motion; stands aside during a room timeline preview |
| Hallkeeper sheet on paper | [Note](paper-version-check.md), [design](../superpowers/specs/2026-10-18-hallkeeper-sheet-redesign-design.md), `services/hallkeeper-pdf-v2.ts`, `services/sheet-pdf/`, `@omnitwin/types` `sheet-brief.ts`, `table-dressing.ts`, `sheet-guests.ts` ([how many the room is set for](paper-version-check.md#how-many-the-room-is-set-for)), `services/sheet-paper-check.ts`, `services/change-sheet-line.ts` and `lib/sheet-line-changes.ts` ([a line that the venue changed](paper-version-check.md#a-line-that-the-venue-changed)), `services/next-setup-sheets.ts` and `components/dashboard/enquiries/NextSheets.tsx` (the next approved sheets, on the first screen), `pages/SheetCheckPage.tsx`; the whole day as one PDF ([as built](../superpowers/specs/2026-11-06-hallkeeper-sheet-a-d-f-design.md#as-built-f-24-december-2026), [task](../state/tasks/T-696-the-day-on-paper.md)): `routes/hallkeeper-day-sheet.ts`, `services/hallkeeper-day-data.ts`, `hallkeeper-day-facts.ts`, `hallkeeper-day-pdf.ts`, `sheet-pdf/day-cover.ts`, `pages/hallkeeper/DayBoardDayPdf.tsx` | The day's PDF draws each event's sheet with the same code as that event's own PDF, for the venue's floor alone, 35 sheets at most, and hands the thread back between pieces. The version line in words; the public check returns version state only, the same `unknown` for every wrong link, and is rate-limited. The PDF embeds static Newsreader/Inter from `packages/api/assets/fonts` (cut by `scripts/build-sheet-fonts.py`; pdfkit cannot instance WOFF2 variable fonts); tests read its text back through ToUnicode (`__tests__/helpers/pdf-text.ts`) |
| Crafted furniture | [Note](crafted-furniture.md), `packages/web/src/components/meshes/crafted/`, `/dev/furniture` | Catalogue footprints and chair clearance; batchable geometry and named materials; catalogue mesh and preview URLs stay as seeded |
| Build and tests | [root scripts](../../package.json), [CI](../../.github/workflows/ci.yml), package scripts/configs | Same commands locally and in CI; resource contention; no production fixtures |
| Product requirements | [current goals](../../GOAL.md), [domain authority map](../strategy/authority-map.md), [ADR index](../architecture/adr/README.md) | Current user direction and evidence supersede dated summaries |

Inspect the actual entry points and callers. Filenames, comments and old audit
grades are leads, not guarantees about current behavior.

## Run the relevant checks

Use the Node/pnpm versions declared in [package.json](../../package.json) and the
lockfile. Install with `pnpm install --frozen-lockfile` only in a checkout whose
dependencies you own. Do not install through junctions into another task's modules.

| Purpose | Command |
| --- | --- |
| Dependency advisories | `pnpm audit --audit-level=moderate` |
| Web development | `pnpm --filter @omnitwin/web dev` |
| Focused web regression | `pnpm --filter @omnitwin/web exec vitest run src/path/to/example.test.tsx` (replace with the actual test) |
| Web source and E2E types | `pnpm --filter @omnitwin/web typecheck` |
| Web lint | `pnpm --filter @omnitwin/web lint` |
| API unit/route tests | `pnpm --filter @omnitwin/api test` |
| Workspace tests | `pnpm test` |
| Shared-contract impact | `pnpm typecheck`, `pnpm lint`, `pnpm build` as affected |
| Browser flow | `pnpm --filter @omnitwin/web e2e -- path/to/actual.spec.ts` |
| Capture bytes for the planner resolve specs (once per machine; the specs never download) | `pnpm --filter @omnitwin/web e2e:stage-captures` |
| Diff hygiene | `git diff --check -- <changed paths>` |

Package scripts are authoritative if these examples drift. Keep test commands
targeted while iterating, then run the broader checks required by the impact.
For dependency changes, check advisories before expensive suites, verify fixed
versions against upstream code when metadata conflicts, and inspect prebundled
copies in shipped artifacts. A lockfile override cannot rewrite an embedded
dependency. Keep version-specific patches reproducible and covered by behavior
tests; prefer a compatible upstream release when it actually contains the fix.
An API integration test must explicitly point to an isolated local database;
inspect its configuration before running it. An environment file is not evidence
that the target is safe for destructive fixtures. The end-to-end suite
(`packages/api/src/__tests__/integration.test.ts`) never reads `DATABASE_URL`:
`pnpm --filter @omnitwin/api test:integration` runs it through
`vitest.integration.config.ts` (the ordinary config excludes it), with
`VENVIEWER_INTEGRATION_TEST_DATABASE_URL` naming a migrated and seeded
`venviewer_integration_test` database on 127.0.0.1:55477, the only target its
guard accepts. Unset, it skips; any other value fails the run.
`pnpm --filter @omnitwin/api test:integration-db` is its required gate, run by
CI's Test (database gates) job on a fresh database: it migrates that database to the checkout's
journal (refusing a drifted one), seeds it once (`src/db/seed.ts`, only while
it has no Trades Hall venue), runs the suite and fails unless the report shows
every test ran and passed. Its receipts are in `.test-results/integration-db/`.

### Page tests on a slow machine

React draws, does what comes after the drawing and draws again, in turns of five
milliseconds. A slow machine ends a turn after the first piece, and a test that looked
just then saw a page half way through: green on one machine, red on the next. In page
tests a turn ends when its work is done (`packages/web/src/test/react-turns.ts`, which
the set-up of every test file calls). A test of what is seen or pressed between two
pieces has to ask for a browser's turns: `onEachDrawing` and `keyboardAsDrawn`
(`src/test/each-drawing.ts`) do, and `turnsAsInABrowser` does nothing else. An answer
that comes in its own time, from a server or from the device's store, is still waited
for by the test itself. `findBy…` and `waitFor` give it five seconds
(`src/test/page-waits.ts`); a shorter limit of a test's own is for proving that something
comes quickly, not for saving time. A timer that a page has still set when its test file is
over goes with the page, as in a browser (`src/test/page-ends.ts`). The runner itself leaves
it, and one that came after the document had been taken away turned a run red with every
case green. Code that is still on its way then cannot be dropped: a test whose page fetches
some takes the page down (`unmount`).

### Database concurrency regressions

`packages/api/src/__tests__/route-atomicity-postgres.test.ts` exercises actual
PostgreSQL row locks, competing requests and rollback through the route handlers.
It intentionally accepts only its loopback test database and never reads
`DATABASE_URL`. Each of CI's Test (API) jobs provisions the same disposable PostgreSQL 16 target.

CI's required Test check is six job definitions and eleven runs. Side by side run
the database gates above, Vitest for the smaller packages (with the web app's
claim guard), the web app's Vitest in four shards, and the API's Vitest with its
PostgreSQL suites on three machines.

A PostgreSQL suite accepts one address alone, and its files run one after another, so
by itself it leaves three of a runner's four cores idle. `.github/scripts/lanes.mjs`
runs several shards of one side by side on a machine: each lane is a network of its own
with its own PostgreSQL at exactly that address, so no suite had to change. The database
gates are six lanes of one job (four for the platform gate, which deals its list of
files out itself and refuses a run that misses one), and each API machine runs four.
Which API files a lane runs is decided by measured time
(`packages/api/src/__tests__/helpers/shards-by-time.ts`): renew its times from a run's
reports with `.github/scripts/api-shard-times.mjs` when the lanes grow uneven.

Every API test file runs in exactly one lane, so no one report holds every required
PostgreSQL suite: each machine joins its lanes' reports, checks the suites in them and
writes a receipt, and a job then requires every suite named in
`REQUIRED_POSTGRES_TEST_FILES` to have run every test on exactly one machine
(`.github/scripts/api-required-suites.mjs`). The last job, named Test, passes only when
all of those did and the browser gate tooling job did too.

Lint and the smaller packages also use a whole machine each: `lint-in-parts.mjs` cuts the
web app's files into three parts beside every other package's own `lint` script, and
`side-by-side.mjs` runs commands together and prints each one's output whole.

A pull request into the default branch that changes nothing but the task list,
the task record files and the session logs skips every job but Test, which
passes on that decision; a push to master never takes this path. The `changes`
job in `.github/workflows/ci.yml` states the three conditions, and
`.github/scripts/record-only-scope.mjs` holds the rule for which files count.
The skip is safe only while no skipped check reads those files, and a check
that does must take them out of `RECORD_PATHS` in the same change. A tooling
test (`.github/scripts/record-only-scope.test.mjs`) searches the tracked code
and config outside `docs/` for a line that could be such a read. It finds a
line that names the record files; names `docs` as a folder by itself (in
quotes, as a word of a command, as an option's value, at the start of an
anchored pattern or at the end of a path); names `docs/state` or anything below
it; has anything but a plain name straight after `docs/` (a glob, a pattern, a
path built in place), or a glob or a pattern after the first letters of a name
there (an extended glob, a bar and an escape such as `\w` among them); or
picks out markdown files by a glob, a quoted `.md`, or a pattern in
which `.md` ends the name or is one of a group of endings. It fails on any such
line that is not listed, by its own words and with a reason, in
`.github/scripts/record-only-scope.known-mentions.json`, and on a listed line
that has gone from its file. A search cannot find a walk that names nothing,
such as a tool handed the whole repository. Nor can it find a path put together
from parts it does not know, a file ending compared without its dot, `docs`
among the alternatives of a group or a brace list, or the first letters of a
name written as a plain string, or followed by a letter written as a dot that
stands for any one or as an escape that spells it. Review holds those.

The browser cases that need no GPU run in eight shards. Each builds the app once, as a
development build with its hooks and checks (`packages/web/e2e/vite.built.config.ts`), and
serves the files; a case that imports one of the app's modules by its `/src/...` address
still gets the app's own instance (`e2e/support/case-modules.ts`). The planner is drawn by
Mesa, as the capture cases always were. To run a case the same way on your own machine:

```
pnpm --filter @omnitwin/web exec vite build --config e2e/vite.built.config.ts --mode development
E2E_WEB_SERVER=built pnpm --filter @omnitwin/web e2e e2e/<spec>.spec.ts
```

The number of shards is
`BROWSER_POLICY.cpuShards` in `.github/gpu/reconcile-browser.mjs`, and the same
tooling test holds the workflow's matrix to it. Playwright cuts the ordered
cases into shards by count, so each shard first works out how many cases every
one of them takes (`PWTEST_SHARD_WEIGHTS`), from the commit's own cases and
their measured times, so that no shard holds far more than the rest: a case
that is added needs nothing done. They cannot be made equal: a shard's cases
together take up to half as long again on one runner as on the next. The times
are `.github/scripts/e2e-shard-times.json`. To renew them after the suite has
changed much, download the shard results of two or three runs, run the reporter
`.github/scripts/e2e-shard-weights.mjs` (its header gives the command) and
commit the file it writes. The
variable is one Playwright's runner reads but does not document, so after a
Playwright upgrade check that the cases per shard in a run's
`reconciliation.json` still equal the shares. The shares never decide what
runs: the browser release gate requires every such case from the eight shards,
each once. The shards start once the gate tooling has passed. The list of cases
that the gate holds them against is collected beside them by a job of its own
(`browser-inventory`), because the gate comes last and every change waits for
each second in it. A full run by itself uses every runner that may run at once,
so one more shard anywhere makes another job wait for a runner, and while
another run is in flight the jobs of both wait.

A pull request into the default branch that changes only the web app skips the
API's jobs: the database gates, the API's Vitest machines, the check across them
and the API image. One that changes only the API skips the web app's Vitest
shards, the browser shards, the GPU scope job and the browser release gate.
Lint, typecheck, build and the smaller packages' tests run on both, and a push
to master takes neither path. `.github/scripts/package-scope.mjs` holds the
rule, and the `changes` job states its conditions and what stands in the release
gate's place for an API-only change (the committed-source policy run by the
scope job, no GPU run owed, and Test requiring the gate tooling). A task's
record file beside the change does not switch either path off. The two
packages do not import each other, but tests read files across the line. Every
file or folder that a skipped job reads in the other package is named in
`LEFT_IN_FULL_SCOPE` in that script, and a change to one of them runs every job;
so does a git attributes file anywhere in either package, or a second manifest
(`package.yaml`, `package.json5`) at the top of one. A tooling test
(`.github/scripts/package-scope.test.mjs`) searches both packages and the
`Dockerfile` for a line that could be such a read: one that names the other
package or the `packages` folder, climbs to the other package by a relative
path, or names git as a program (a word of a command, quoted or not, or the end
of a path; the test says after and before which characters). It fails on any
such line that is not listed, by its own words, in
`.github/scripts/package-scope.known-reads.json`, and it holds every name in
`LEFT_IN_FULL_SCOPE` to the tracked tree. When it fails on a line of yours: if
the line reads the other package, add what it reads to `LEFT_IN_FULL_SCOPE` and
list the line with that path; if it reads nothing, list the line with the
reason. A listed line that climbs to a path of the other package, or holds one
as a quoted string by itself, must name that path as a read whatever its reason
says. A glob or a hole where a package's name would stand (`../*/src`,
`packages/a*/src`, `../${name}/src`) names the whole of the other package
wherever what it stands for could be that package's name, so such a line
cannot be listed: write the folders it reads by their names. One that could
not be the name (`../*.json`, `../{src,test}/x`, `../@types/x`) names nothing
and is listed with its reason. A path read from the file's own
folder says so on its line
(`resolve(import.meta.dirname, ...)` or `join` of `node:path`, or
`new URL(..., import.meta.url)`); a glob handed to the bundler is written with
the bundler's alias; and a quoted path that is only data is said in a sentence
or put together from its parts. Either edit changes `.github`, so that pull
request runs in full. Only those files are searched, and a search cannot find a
walk that names nothing, a path put together from parts it does not know, or
git started under another name: review holds those.

A push to master asks a question of its own: has the pull request that brought it
already tested exactly these files? A pull request's run tests the commit GitHub
makes by joining it with master, and says which tree that was in the name of a step of
its `Change scope` job (`This run tests the tree ...`). When nothing else has landed in
between, the landing is the same tree, and the run on master does nothing but the
security audit: its summary, and the step `This run rests on run ...`, name the run that
did the work. That run must have left nothing out (a graphics check only where neither
the change nor anything else new on master asks for one), have passed at its first
attempt, be less than a day old and come from a branch of this repository. A landing
that changes the checks, the database, how the product is put live or what the machines
install is always tested again in full, and so is the first landing after a day without
a whole run of master; "Re-run all jobs" gives a whole run too. Whatever cannot be told
is a no. `.github/scripts/tested-before.mjs` holds the rule and its list of paths. To
read which run a green master rests on:

```
gh api "repos/{owner}/{repo}/actions/runs/<run>/jobs" -q '.jobs[] | select(.name=="Change scope") | .steps[].name | select(startswith("This run rests"))'
```

For local Docker verification (development-only credentials):

```powershell
docker run --rm --name venviewer-route-tests -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=venviewer_route_atomicity_test -p 127.0.0.1:55476:5432 -d postgres:16
docker exec venviewer-route-tests pg_isready -U postgres -d venviewer_route_atomicity_test
$env:VENVIEWER_ROUTE_TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:55476/venviewer_route_atomicity_test'
pnpm --filter @omnitwin/api exec vitest run src/__tests__/route-atomicity-postgres.test.ts
Remove-Item Env:VENVIEWER_ROUTE_TEST_DATABASE_URL
docker stop venviewer-route-tests
```

Wait for `pg_isready` to succeed before the test command. Stop only the container
you started. Without Docker, a dedicated portable PostgreSQL instance can serve
the same explicit target. The fixture uses a fresh schema and minimal tables; it
does not replace full migration or Neon transport qualification.

## Questions that catch consequential defects

- Does authorization hold on the actual write, after another request may have
  changed the record? A precheck outside a transaction is not a concurrency guard.
- Are dependent writes committed together? Is an aggregate recomputed from data
  protected by the same lock/transaction as the mutation?
- Can a late response or error for record A overwrite record B, clear its loading
  state or enable an action with mismatched data? Bind results and actions to the
  selected identity, including selection changes during in-flight mutations.
- Does a test detect the failure it claims to cover? Prefer executed behavior over
  source-text assertions for ownership, money, locking and state transitions.
- Does an optimization preserve fidelity, accessibility and correctness under the
  intended workload? Measure costs before adding a framework or custom machinery.
- Can a fresh checkout run the same checks? Verify generated prerequisites,
  working directory, port selection, environment and dependency ownership.

Use these questions where applicable; no specialist role or mandatory checklist
report is needed.

## Technical notes — load when relevant

These notes preserve learned failures. Recheck version-specific explanations and
assumptions against today's source; a historical failure is not a permanent limit
on future experiments.

| When working on… | Reference |
| --- | --- |
| Loading, saving or other visible work | [Activity convention](../../.claude/conventions/loading-and-working-motion.md) |
| Prices, the Pricing desk, rates for particular dates, pricing suggestions, competitor prices or the competitor watch (comp set, dated captures, who won a lost deal, the page-change check) | [Pricing desk](pricing-desk.md) |
| Visible composition or interaction, and how things move | [Product experience](../../.claude/conventions/product-experience.md) |
| What AI assistants and search engines may read (`/mcp`, schema.org) | [Public venue discovery](public-venue-discovery.md) |
| An organiser's plan without an account (the plan PDF; the read-only link awaiting a migration) | [Visitor plan hand-off](visitor-plan-handoff.md) |
| What an AI draft sends a provider, the model rule, what a draft may say | [AI drafts](ai-drafts.md) |
| Claude provider, typed event briefs or their eval | [AI event briefs](ai-event-briefs.md) |
| What AI calls cost, the usage ledger, a venue's AI allowance, who may spend it | [AI usage and billing](ai-usage-and-billing.md) |
| A prepared decision, who approves it, stale approval, the decision history (goal 09) | [Prepared decisions](decisions.md) |
| Martyn's Law or other legal prompts | [No-claims rule and sources](martyns-law-readiness.md) |
| Splat renderer choice/lifecycle | [Native Three.js splats](native-splats.md) |
| Venue weather (sky) feed, Met Office sources | [Venue sky](venue-sky.md) |
| Updating the native splat addon patch | [Maintained dependency patch](../../patches/README.md) |
| Loader callbacks and rerenders | [Callback ownership](../../.claude/gotchas/spark-splat-layer-callback-identity.md) |
| Camera bounds, poses or capture stills | [Camera and capture evidence](../../.claude/gotchas/splat-camera-and-capture.md) |
| Camera resetting after updates | [Pose identity](../../.claude/gotchas/interior-camera-pose-identity.md) |
| The orbit's pan bounds, who owns the camera, a glide over a coast, the capture's recovery | [The planner's orbit camera](planner-camera.md) |
| Staging hidden splat layers | [Visibility and sorting](../../.claude/gotchas/spark-invisible-splat-load.md) |
| Shadows, probes or postprocessing | [Render-target interactions](../../.claude/gotchas/spark-render-target-effects.md) |
| Losing, replacing or disposing a renderer | [Renderer replacement](../../.claude/gotchas/three-renderer-replacement.md) |
| Blank splats in a browser tool | [Browser instrumentation](../../.claude/gotchas/browser-pane-splat-streaming.md) |
| XGRIDS level counts/budgets | [LOD level copies](../../.claude/gotchas/xgrids-lcc2-lod-levels-are-copies.md) |
| V8 memory or test contention | [Windows/V8 notes](../../.claude/gotchas/windows-v8-heap.md) |
| Zod input/output inference | [Passthrough inference](../../.claude/gotchas/zod-passthrough-inference.md) |
| Raw SQL subqueries inside a Drizzle select | [Bare columns belong to the subquery](../../.claude/gotchas/drizzle-single-table-subquery-columns.md) |
| Writing URL search params from hooks or loops | [setSearchParams builds on its render](../../.claude/gotchas/react-router-search-param-writes.md) |
| Zod defaults and patches, refined objects, request arrays, test UUIDs, issue codes | [zod 4 semantics](../../.claude/gotchas/zod4-semantics.md) |
| What the public pages load first: static imports, fonts, the splat manifest | [Front-door weight](../../.claude/gotchas/front-door-weight.md) |
| Docker build arguments | [ARG scope](../../.claude/gotchas/dockerfile-arg-scope.md) |
| Deploying the API or adding a migration | [Deploy ordering](deploy-ordering.md) |
| A Neon branch, compute, connection string, restore or bill, or a query that runs on a timer | [Neon](neon.md) |
| Adding a kind of work that runs later, or reading Stuck work | [The job list](the-job-list.md) |
| Supplier passes, the supplier's page or their acknowledgements | [Supplier passes](supplier-passes.md) |
| What a client or planner may see of their event, how the office lets them in, and the letter that tells them | [Client event access](event-client-access.md) |
| Deposits, Stripe, the webhook or the contract's signature | [Deposits and contract signatures](deposits-and-signatures.md) |
| Windows pycolmap/database work | [pycolmap traps](../../.claude/gotchas/pycolmap-windows-traps.md) |

The existing directories are retained for stable references.

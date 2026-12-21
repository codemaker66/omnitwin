// ---------------------------------------------------------------------------
// The map of what a planner page can send, to the moves of a colleague who is only
// a writer to the server.
//
// The deep sweep plays one real page against a colleague whose moves are writes
// the server stores as a colleague's page would have sent them. The sweep is sound
// only if every write a real page can send is one of those moves or a sequence of
// them. The API stores a layout's rows, and moves its revision, in exactly two
// routes (the batch save of a signed-in person and of a guest; read in the API's
// source: no other route advances a revision or writes a layout's pieces). So the
// writes that matter are the batches, and a batch is the page's whole document at
// the revision it holds: its effect on the rows is a rewrite of each table it names,
// the leaving out of each it does not, and a new row for each it names that has none.
// send-path-inventory.ts finds every place in the planner's source that sends
// something and every way into the layout save, and fails on any that is not here.
// ---------------------------------------------------------------------------

export interface WriteMove {
  readonly id: string;
  /** Whether the plan of the search already names this move for the colleague; the others are added because the inventory needs them. */
  readonly fromDesign: boolean;
  readonly what: string;
}

/** The moves of the colleague who is only a writer to the server. */
export const SERVER_WRITE_MOVES: readonly WriteMove[] = [
  { id: "change", fromDesign: true, what: "a table's work is rewritten, the other tables as they stand: a save from a page that holds the layout as it is" },
  { id: "remove", fromDesign: true, what: "a table is left out, whatever has been done to it since the sender read it: a removal by a page that had not read a change is this move" },
  { id: "put-back-marked", fromDesign: true, what: "a table that was taken away is added again, carrying a fresh mark: this release's put-back" },
  { id: "put-back-unmarked", fromDesign: true, what: "a table that was taken away is added again with no mark: a put-back by a page that keeps none, or a bare one" },
  { id: "old-tab-rewrite", fromDesign: true, what: "every row is rewritten with its mark dropped: a page of the previous release saving the whole document" },
  { id: "place", fromDesign: false, what: "a new table is added under an identity no row has: a table placed, or a put-back that comes back as a new row" },
  { id: "batch", fromDesign: false, what: "two or more of the moves above in one revision: a page that saves the work it has done on several tables together, and Keep mine" },
];

/** What a send path is to the layout. */
export type SendKind =
  | "layout-rows" | "layout-details" | "layout-access" | "layout-new" | "audit-log" | "live-room" | "transport" | "read" | "other-record";

export interface SendPath {
  /** The place that sends: its module, its function and how it sends, as the inventory tells it. */
  readonly site: string;
  readonly kind: SendKind;
  /** The moves that reproduce its effect on the layout's rows and revision: none unless it writes them. */
  readonly moves: readonly string[];
  readonly reason: string;
}

const MOVES_OF_A_BATCH = ["change", "remove", "place", "put-back-marked", "put-back-unmarked", "batch"];

const none = (kind: SendKind, site: string, reason: string): SendPath => ({ site, kind, moves: [], reason });
const record = (site: string, what: string): SendPath => none("other-record", site, `${what}: a record of its own, not the layout's pieces, and no revision of the layout moves`);

const NOT_ROWS = "stored on its own, never as the layout's pieces, and no revision of the layout moves";

/** Every place in the planner's source that sends something to the server. */
export const SEND_PATHS: readonly SendPath[] = [
  // --- the layout's pieces and revision: the two batch routes ---
  { site: "api/configurations.ts :: authBatchSave :: api post", kind: "layout-rows", moves: MOVES_OF_A_BATCH, reason: "the signed-in save: the page's whole document at the revision it holds" },
  { site: "api/configurations.ts :: publicBatchSave :: api post", kind: "layout-rows", moves: MOVES_OF_A_BATCH, reason: "the guest save: the same document, by the public route" },

  // --- the layout's own record, other than its pieces ---
  none("layout-details", "api/configurations.ts :: patchConfigMetadata :: api patch", `the layout's instructions, gangway review or event kind: ${NOT_ROWS}`),
  none("layout-details", "api/configurations.ts :: updatePublicThumbnail :: api post", `the floor plan picture of a guest layout: ${NOT_ROWS}`),
  none("layout-access", "api/configurations.ts :: claimConfig :: api post", "gives a guest layout to the signed-in person: its owner changes, not its pieces or its revision, and the stand-in has no owner"),
  none("layout-new", "api/configurations.ts :: createPublicConfig :: api post", "makes another layout, with no pieces: not the one the page has open"),
  none("layout-access", "api/configuration-reviews.ts :: submitForReview :: api post", "locks the layout for review, after which the API refuses a save: whether a save is accepted changes, no piece and no revision does; not reproduced (see what is not)"),
  none("layout-access", "api/configuration-reviews.ts :: startReview :: api post", "a reviewer begins: the review's status changes, no piece and no revision"),
  none("layout-access", "api/configuration-reviews.ts :: approveLayout :: api post", "a reviewer approves: the review's status changes, no piece and no revision"),
  none("layout-access", "api/configuration-reviews.ts :: rejectLayout :: api post", "a reviewer rejects: the review's status changes, no piece and no revision"),
  none("layout-access", "api/configuration-reviews.ts :: requestChanges :: api post", "a reviewer asks for changes: the review's status changes, no piece and no revision"),
  none("layout-access", "api/configuration-reviews.ts :: withdrawReview :: api post", "the sender withdraws the review: its status changes, no piece and no revision"),
  none("layout-access", "api/configuration-reviews.ts :: archiveReview :: api post", "the review is archived: its status changes, no piece and no revision"),
  none("layout-access", "api/configuration-reviews.ts :: heartbeatReviewViewers :: api post", "a reviewer is still looking: presence only"),
  none("layout-access", "api/configuration-reviews.ts :: endReviewViewerSession :: api delete", "a reviewer stops looking: presence only"),

  // --- the audit log ---
  none("audit-log", "api/action-log.ts :: postActionBatch :: api post", `the person's actions, in batches after a save: ${NOT_ROWS}; the stand-in accepts them`),

  // --- the one place every request goes out from ---
  none("transport", "api/client.ts :: request :: fetch dynamic", "the API client's own send: every write above goes through it, and is mapped where it is made"),

  // --- the live room ---
  none("live-room", "lib/layout-live/live-client.ts :: #connect :: socket frame", "the sign-in and keep-alive frames of the live room: nothing is stored"),
  none("live-room", "lib/layout-live/live-client.ts :: #flush :: socket frame", "the person's live drawing: the room relays it to the others and stores nothing (as the stand-in does it)"),
  none("live-room", "lib/layout-live/live-client.ts :: #onSaved :: socket frame", "tells the room which ids a save gave the new pieces: relayed, nothing stored (as the stand-in does it)"),
  none("live-room", "lib/layout-live/live-client.ts :: #sendView :: socket frame", "the person's view of the room: relayed, nothing stored"),
  none("transport", "lib/layout-live/live-client.ts :: send :: socket frame", "the live socket's adapter: it sends what the client hands it, mapped where it is made"),
  none("live-room", "pages/diary/hooks/useDiaryLive.ts :: connect :: socket frame", "the venue diary's own live channel: sign-in and keep-alive"),
  none("live-room", "pages/diary/hooks/useDiaryLive.ts :: sender :: socket frame", "the venue diary's own commands, for bookings: not a layout"),

  // --- a read whose request init is picked at run time ---
  none("read", "components/grand-hall/hall-neighbours.ts :: loadFirstFloor :: fetch dynamic", "a read of a floor file: its second argument is chosen by whether there is a signal, and names no method"),

  // --- records that are not the layout ---
  record("api/configurations.ts :: submitGuestEnquiry :: api post", "a guest's enquiry: a record of its own"),
  record("api/diary.ts :: createBooking :: api post", "a booking of the venue diary"),
  record("api/diary.ts :: updateBooking :: api patch", "a booking of the venue diary"),
  record("api/diary.ts :: transitionBooking :: api post", "a booking of the venue diary"),
  record("api/diary.ts :: convertEnquiry :: api post", "makes a booking from an enquiry"),
  record("api/diary.ts :: bookViewing :: api post", "books a viewing in the venue diary"),
  record("api/dietary-memory.ts :: rememberDietaryNote :: api put", "the person's remembered dietary notes"),
  record("api/dietary-memory.ts :: removeRememberedDietaryNote :: api delete", "the person's remembered dietary notes"),
  record("api/events.ts :: createEvent :: api post", "an event"),
  record("api/events.ts :: createEventPhase :: api post", "a phase of an event"),
  record("api/events.ts :: updateEventPhase :: api patch", "a phase of an event"),
  record("api/events.ts :: linkEventConfiguration :: api post", "a link between an event and a layout"),
  record("api/ops-handoff.ts :: compileOpsHandoffPack :: api post", "a handoff pack built from the layout, which it reads"),
  record("api/plan-view.ts :: createPlanViewLink :: api post", "a link for viewing a plan"),
  record("api/plan-view.ts :: stopPlanViewLink :: api post", "stops a link for viewing a plan"),
  record("api/pricing.ts :: createPricingRule :: api post", "a pricing rule of the venue"),
  record("api/pricing.ts :: updatePricingRule :: api patch", "a pricing rule of the venue"),
  record("api/pricing.ts :: deletePricingRule :: api delete", "a pricing rule of the venue"),
  record("api/pricing.ts :: restorePricingRule :: api post", "a pricing rule of the venue"),
  record("api/pricing.ts :: estimatePrice :: api post", "a price estimate, which is computed"),
  record("api/proposals.ts :: createProposal :: api post", "a proposal"),
  record("api/proposals.ts :: updateProposalTitle :: api patch", "a proposal's title"),
  record("api/proposals.ts :: changeProposalLayout :: api patch", "a proposal pointed at another layout"),
  record("api/proposals.ts :: transitionProposal :: api post", "a proposal's status"),
  record("api/proposals.ts :: createProposalShareToken :: api post", "a share link of a proposal"),
  record("api/proposals.ts :: postProposalComment :: api post", "a comment on a proposal"),
  record("api/proposals.ts :: createProposalVersion :: api post", "a version of a proposal"),
  record("api/proposals.ts :: respondToProposal :: api post", "a client's answer to a proposal"),
  record("api/proposals.ts :: commentOnProposalShare :: api post", "a comment on a shared proposal"),
  record("api/proposals.ts :: approveProposalShare :: api post", "an approval of a shared proposal"),
  record("api/proposals.ts :: createQuote :: api post", "a quote"),
  record("api/proposals.ts :: deleteQuote :: api delete", "a quote"),
  record("api/room-layout-timeline.ts :: freezePhaseLayoutSnapshot :: fetch post", "a phase's snapshot of the layout, which it reads"),
  record("api/spaces.ts :: createVenue :: api post", "a venue"),
  record("api/spaces.ts :: updateVenue :: api patch", "a venue"),
  record("api/spaces.ts :: deleteVenue :: api delete", "a venue"),
  record("api/spaces.ts :: createSpace :: api post", "a room of a venue"),
  record("api/spaces.ts :: updateSpace :: api patch", "a room of a venue"),
  record("api/spaces.ts :: deleteSpace :: api delete", "a room of a venue"),
  record("api/spaces.ts :: restoreSpace :: api post", "a room of a venue"),
  record("api/venue-inventory.ts :: writeVenueInventory :: api post", "an adjustment of the venue's stock"),
  record("api/when-window.ts :: proposeWindow :: api put", "an event's proposed window"),
];

/** A way into the layout save: a place that names one of its functions, and the moves its sends can come to. */
export interface CallPath {
  readonly name: string;
  readonly file: string;
  readonly fn: string;
  /** The moves that reproduce what its sends do to the layout's rows. */
  readonly moves: readonly string[];
  readonly reason: string;
  /** True when what it sends is outside what the sweeps' pieces carry (a guest plan's notes), so no move reproduces it. */
  readonly outside?: boolean;
}

const STORE = "stores/editor-store.ts";
const SAVES = ["change", "remove", "place", "put-back-marked", "batch"];
const BY_HAND = "the person's own press of a save control: the same save as the autosave";

/** Every place that names the layout save, or a function that reaches it. */
export const CALL_PATHS: readonly CallPath[] = [
  { name: "authBatchSave", file: STORE, fn: "saveDocument", moves: MOVES_OF_A_BATCH, reason: "the one place the document is sent by the signed-in route" },
  { name: "publicBatchSave", file: STORE, fn: "saveDocument", moves: MOVES_OF_A_BATCH, reason: "the one place the document is sent by the guest route" },
  { name: "saveDocument", file: STORE, fn: "saveToServer", moves: SAVES, reason: "the autosave, the save as the page hides, and every button that saves" },
  { name: "saveDocument", file: STORE, fn: "keepMine", moves: ["batch", "change", "remove", "put-back-marked"], reason: "Keep mine: the whole screen goes to the layout, tables the screen lacks are left out, and tables brought back are marked" },
  { name: "saveDocument", file: STORE, fn: "saveDocument", moves: ["place", "change", "remove", "put-back-marked"], reason: "the same save sent again: after a held note's piece is put back, or after a new piece's identity was refused and is replaced" },
  { name: "saveDocument", file: STORE, fn: "sendOutgoingWork", moves: SAVES, reason: "the work left unsaved goes before another layout opens" },
  { name: "saveLeavingOutOfDateNotes", file: STORE, fn: "saveDocument", moves: [], outside: true, reason: "a guest plan's notes left to the server in saves of their own: notes are outside what the sweeps' tables carry" },
  { name: "saveToServer", file: "components/editor/EditorBridge.tsx", fn: "attemptAutoSave", moves: SAVES, reason: "the autosave" },
  { name: "saveToServer", file: "components/editor/EditorBridge.tsx", fn: "flushAutoSave", moves: SAVES, reason: "the save as the page hides or closes: the same document, sent so that it can finish after the page is gone" },
  { name: "saveToServer", file: "components/editor/MobilePlannerTopBar.tsx", fn: "retrySave", moves: SAVES, reason: BY_HAND },
  { name: "saveToServer", file: "components/editor/VerticalToolbox.tsx", fn: "VerticalToolbox", moves: SAVES, reason: BY_HAND },
  { name: "saveToServer", file: "components/editor/cockpit/ReferenceRoomHeader.tsx", fn: "ReferenceRoomHeader", moves: SAVES, reason: BY_HAND },
  { name: "saveToServer", file: "components/planner-chrome/Slate.tsx", fn: "onAction", moves: SAVES, reason: "Try again, on the notice of a failed save" },
  { name: "saveToServer", file: "components/planner-chrome/Slate.tsx", fn: "run", moves: SAVES, reason: BY_HAND },
  { name: "saveToServer", file: "hooks/use-planner-draft-claim.ts", fn: "claimOpenDraft", moves: SAVES, reason: "the first save of a guest draft that a signed-in person has claimed" },
  { name: "saveToServer", file: "pages/EditorPage.tsx", fn: "retry", moves: SAVES, reason: "Try again, on the page's failed-save notice" },
  { name: "saveToServer", file: STORE, fn: "saveDocument", moves: SAVES, reason: "the save sent again by itself, after an answer is taken for a save that was stored unheard, or after a refusal is rebased in the live room" },
  { name: "keepMine", file: "components/planner-chrome/Slate.tsx", fn: "onAction", moves: ["batch", "change", "remove", "put-back-marked"], reason: "the person presses Keep mine on the notice of a save refused for another's change" },
];

/** A writer that is not in this source, whose writes a real layout meets all the same. */
export interface ExternalWriter {
  readonly who: string;
  readonly moves: readonly string[];
  readonly reason: string;
}

export const EXTERNAL_WRITERS: readonly ExternalWriter[] = [
  {
    who: "a page of the previous release",
    moves: ["old-tab-rewrite", "put-back-unmarked", "change", "remove", "place", "batch"],
    reason: "it saves the whole document with no marks and no identities, by the same batch routes; the stand-in models it as a rewrite of every row without its mark",
  },
];

/** What a real page or the server can write that the moves above do not reproduce, and what that leaves unsound. */
export interface Unreproduced {
  readonly what: string;
  readonly why: string;
  /** What the sweep with the colleague as a writer cannot say. */
  readonly leaves: string;
}

export const UNREPRODUCED: readonly Unreproduced[] = [
  {
    what: "a guest plan's notes written in saves of their own (the note-clearing step before a removal, and the save that leaves out-of-date notes to the server)",
    why: "the sweeps' tables carry no notes, and a note's write is a batch that changes notes and no table",
    leaves: "nothing about tables; orders that depend on a note are for the named cases beside the sweeps",
  },
  {
    what: "a write that changes whether a save is accepted: submitting a layout for review locks it, a claim changes its owner",
    why: "no move stores anything: the stand-in has no lock and no owner, and every save after such a write is refused whatever its rows are",
    leaves: "the fate of every later save; no ordering of rows",
  },
  {
    what: "rows or notes written by a server job with no page (a layout made by the event architect, retention and erasure of notes, offboarding)",
    why: "they do not go through a batch route and do not advance the revision, so a page's save at the same revision overwrites them with no refusal",
    leaves: "a write that changes rows with no revision move: not in the alphabet",
  },
  {
    what: "a colleague's live drawing, which reaches a page's overlay without being stored",
    why: "it is a frame of the live room, not a write to the server",
    leaves: "orders in which the overlay shows the colleague's move before their save; the sweeps with two real pages and the generated sessions have it",
  },
];

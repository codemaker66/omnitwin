import type { Binding } from "./module-state-scan.js";

// ---------------------------------------------------------------------------
// What each piece of module state is to the ordering search.
//
// A page of the planner keeps state in the top-level bindings of its modules.
// The search resets all of it between strings of moves, and reads all of it into
// the key of a state, except what is told apart here:
//   reset-and-read  the move set changes it; it is put back at the start of every string and
//                   written into the key
//   read-only       the search sets it once for the page and no move changes it; it is written
//                   into the key and never put back
//   ignored         a constant, a cache that answers the same, a list of subscribers, or
//                   something the save, merge and live-room code never reads; each says why
// A binding of the planner's modules that is on none of these lists fails the inventory, so a
// piece of state added later cannot be left out of the key unseen. The same goes for a line
// here that names a binding that is no longer there.
// ---------------------------------------------------------------------------

export type BindingClass = "reset-and-read" | "read-only" | "ignored";

/** What the inventory checks about an ignored constant: that nothing in the planner's modules writes to it. */
export type Check = "never-mutated";

export interface ClassEntry {
  readonly file: string;
  readonly name: string;
  readonly class: BindingClass;
  readonly reason: string;
  readonly check?: Check;
}

export interface ClassRule {
  readonly rule: string;
  readonly applies: (binding: Binding) => boolean;
  readonly class: "ignored";
  readonly reason: string;
  readonly check?: Check;
}

const state = (file: string, name: string, reason: string): ClassEntry => ({ file, name, class: "reset-and-read", reason });
const fixed = (file: string, name: string, reason: string): ClassEntry => ({ file, name, class: "read-only", reason });
const ignored = (file: string, name: string, reason: string, check?: Check): ClassEntry => (
  check === undefined ? { file, name, class: "ignored", reason } : { file, name, class: "ignored", reason, check }
);

const STORE = "stores/editor-store.ts";
const KEEPS_NO_SAVE_STATE = "a screen or monitor concern: no save, merge or live-room code reads it";

/** Families of bindings that hold no state by their make; each is also checked where it says so. */
export const CLASS_RULES: readonly ClassRule[] = [
  {
    rule: "a schema",
    applies: (binding) => binding.kind === "call" && (/^z\./u.test(binding.via) || /Schema\.extend$/u.test(binding.via)),
    class: "ignored",
    reason: "a validation schema built once, as the module loads, by the validation library",
  },
  {
    rule: "a named constant",
    applies: (binding) => !binding.assignable && binding.kind !== "class" && binding.kind !== "statement" && /^[A-Z][A-Z\d_]*$/u.test(binding.name),
    class: "ignored",
    reason: "a table or default built as the module loads, in capitals as the planner's constants are; nothing in the planner's modules writes to it",
    check: "never-mutated",
  },
];

/** Every other binding that may hold state, each by its file and its name. */
export const CLASS_ENTRIES: readonly ClassEntry[] = [
  // --- the planner's store: every binding but the log, the handoffs and the history's clock is the page's own state ---
  state(STORE, "liveHooks", "the hooks the live client installs while it is connected, and clears when it stops"),
  state(STORE, "conflictPolicy", "rebase while the live client is connected, report otherwise"),
  state(STORE, "rebaseRetryDepth", "the depth of the one retry a refused save makes by itself"),
  state(STORE, "yieldedIds", "the pieces a later remote write owns"),
  state(STORE, "healedCopies", "the rows a step back returned under a fresh local id"),
  state(STORE, "putBackMarks", "the tables put back whose marks are not stored yet"),
  state(STORE, "renamedPieces", "the pieces that have gone on under another id, by configuration session"),
  state(STORE, "pieceIdentities", "the identity each new piece is sent under, by configuration session"),
  state(STORE, "saveSendings", "how many times a save has been marked in flight: a save sent again tells by it whether it went"),
  state(STORE, "unheardSavesKept", "the saves of this page whose answer has not come, read through the peek of their class"),
  state(STORE, "changedOverColleague", "the pieces changed over a colleague's copy"),
  state(STORE, "localIdCounter", "the number the next local id is made from"),
  state(STORE, "activeHistoryGesture", "the history gesture in progress, if any"),
  state(STORE, "autosaveWaiting", "a save asked for while no bridge was listening"),
  state(STORE, "configurationLoadRequest", "the number of the latest load, by which a slower, older load drops itself"),
  state(STORE, "configurationSession", "the number of the open configuration, by which session-scoped state knows it is stale"),
  state(STORE, "conflictServerCopy", "the server's copy a refused save was asked about"),
  state(STORE, "keepMineInFlight", "whether Keep mine is saving"),
  state(STORE, "signedInReadAsked", "the key of the signed-in read already asked for"),
  state(STORE, "signedOutUser", "the person the signed-out screen belongs to"),
  state(STORE, "layoutChangeAttempt", "the read a layout-changed announcement started, if one is out"),
  state(STORE, "useEditorStore", "the store itself: the document, the history, the save and conflict state of the page"),
  fixed(STORE, "autosaveRequester", "installed by the search for each page before every string; no move changes it"),
  ignored(STORE, "interactionEpoch", "the history's clock of gestures: the search begins every edit with a new epoch, so no outcome depends on it"),
  ignored(STORE, "lastRecordAt", "the history's clock of gestures: the search begins every edit with a new epoch, so no outcome depends on it"),
  ignored(STORE, "actionEmitter", "the person's actions for the audit log; no save, merge or live-room code reads it back, and the store's reset empties it"),
  ignored(STORE, "publicConfigurationHandoff", "a guest layout handed from the draft page to the planner: empty in the search, and the store's reset clears it"),
  ignored(STORE, "plannerSpaceHandoff", "a room handed from the draft page to the planner: empty in the search, and the store's reset clears it"),
  ignored(STORE, "useEditorStore.subscribe(…)", "wiring done as the module loads: a page graph does it for itself"),
  ignored(STORE, "subscribeOnlineStatus(…)", "wiring done as the module loads: a page graph does it for itself"),
  ignored(STORE, "if (useEditorStore.getState().isOnline !== readOnlineStatus())", "wiring done as the module loads: a page graph does it for itself"),
  ignored(STORE, "onLayoutTimelineMutationLockChange(…)", "wiring done as the module loads: a page graph does it for itself"),
  ignored(STORE, "if (typeof window !== \"undefined\")", "wiring done as the module loads: a page graph does it for itself"),
  ignored(STORE, "registerHeldNotes(…)", "wiring done as the module loads: a page graph does it for itself"),
  ignored(STORE, "holdPlannerPageLock(…)", "wiring done as the module loads: a page graph does it for itself"),

  // --- the live room ---
  state("lib/layout-live/live-client.ts", "LayoutLiveClient", "the live client of the page: its timers, queues and room state, read through the peek of the class"),
  state("lib/unheard-save.ts", "UnheardSaves", "the unheard saves of the page: read through the peek of the class"),
  state("stores/layout-live-store.ts", "useLayoutLiveStore", "the room's state on the page: status, the people in it, the live overlay"),
  ignored("stores/layout-live-store.ts", "noticeCounter", "the number of the next notice: the notices are told to the person and nothing reads the number back"),
  ignored("stores/placement-notice-store.ts", "usePlacementNoticeStore", "the notices shown to the person: posted by the planner's code and read by no save, merge or live-room code"),
  ignored("stores/placement-notice-store.ts", "noticeCounter", "the number of the next notice: nothing reads it back"),
  ignored("stores/placement-notice-store.ts", "noticeTimer", "the timer that dismisses a notice from the screen"),
  state("stores/selection-store.ts", "useSelectionStore", "the selected table, which a removal of the selected table is told by"),

  // --- the page's edges: the bridge, the sign-in, the clock of the connection ---
  state("components/editor/EditorBridge.tsx", "bridgeSaveTimer", "the timer of the debounced save"),
  state("components/editor/EditorBridge.tsx", "autosaveDelayOverrideMs", "the shorter pause the live room asks for while a colleague is in it"),
  ignored("components/editor/EditorBridge.tsx", "mountedInstances", "counts the mounted bridge components: the search mounts none, and calls the bridge's functions"),
  fixed("api/auth-bridge.ts", "tokenGetter", "set by the search to the person's own token for each page, which tells the people apart to the stand-in"),
  fixed("stores/auth-store.ts", "useAuthStore", "set by the search to the person's own sign-in for each page"),
  fixed("lib/online-status.ts", "current", "the browser's online status as this module last saw it: the search fires no online or offline event, so it stays as it loaded"),
  ignored("lib/online-status.ts", "listeners", "the subscribers to the online status: made as the modules load, and no move adds or takes one"),
  state("lib/planner-page-lock.ts", "holding", "whether this page holds the lock that one planner page is open to a browser"),
  ignored("lib/clock-offset.ts", "samples", "the offset between the server's clock and the page's, read only by the day boards; the stand-in's clock is the page's, so every sample is zero"),
  ignored("lib/clock-offset.ts", "listeners", "the subscribers to the clock offset: the day boards"),
  ignored("lib/planner-features.ts", "cached", "the features the address asks for, cached by the address: the search's address is fixed"),
  ignored("lib/planner-features.ts", "chromeDefaults", "the screen's own feature defaults, set by the screen's chrome, which the search does not mount"),
  ignored("lib/planner-features.ts", "forcedForTests", "a switch for tests of the features: never set by the search"),
  ignored("lib/note-seeds.ts", "seeds", "notes seeded for pieces while one scene-to-store call runs, restored when it ends: null between calls"),
  ignored("lib/guest-plan-notes.ts", "heldIn", "a cache by document of which notes are held: it answers the same for the same document"),
  ignored("lib/guest-plan-notes.ts", "carriedIn", "a cache by document of which notes are carried: it answers the same for the same document"),
  ignored("lib/guest-plan-notes.ts", "heldNotesSource", "installed once, as the store loads, by registerHeldNotes"),
  ignored("lib/guest-plan-notes.ts", "carriedNotesSource", "installed once, as the store loads, by registerHeldNotes"),
  ignored("lib/editor-history.ts", "entryByteCache", "a cache of the size of each history entry, by entry: it answers the same for the same entry"),
  ignored("lib/layout-timeline-preview-lock.ts", "previewMutationLock", "set by the phase preview of the timeline, which the search does not open"),
  ignored("lib/layout-timeline-preview-lock.ts", "lockListeners", "the subscribers to the preview lock: the store's own, made as it loads"),

  // --- the answer to what kind of event the layout is for, and the gangway review: written as patches of the layout's details, ---
  // --- which the stand-in does not model; the load hands the layout to the first, and the bridge's own sync starts the second ---
  ignored("lib/event-kind-record.ts", "useEventKindQuestion", "the question of what kind of event the layout is for: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/event-kind-record.ts", "receiptSeq", "the number of the next receipt of an answer: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/event-kind-record.ts", "writing", "the write of an answer in progress: it patches the layout's details, never its pieces"),
  ignored("lib/event-kind-record.ts", "unsent", "the answers not yet seen kept: they patch the layout's details, never its pieces"),
  ignored("lib/event-kind-record.ts", "knownStored", "the answers as far as this tab knows them stored: they belong to the layout's details, never its pieces"),
  ignored("lib/event-kind-record.ts", "writesQueued", "the answer writes queued, by layout: they patch the layout's details, never its pieces"),
  ignored("lib/event-kind-record.ts", "sentUnseen", "the answer writes sent and not yet seen, by layout: they patch the layout's details, never its pieces"),
  ignored("lib/event-kind-record.ts", "lastPerson", "the person last seen signed in, for the answers kept: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/event-kind-record.ts", "stopPersonWatch", "the stopper of the watch on the signed-in person: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/event-kind-record.ts", "retryDeps", "the functions the answer's retries call: set once, a test seam"),
  ignored("lib/event-kind-record.ts", "retryTimer", "the timer of the answer's retries: they patch the layout's details, never its pieces"),
  ignored("lib/event-kind-record.ts", "retryAttempts", "how many retries of an answer have been made: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/event-kind-record.ts", "stopOnlineRetry", "the stopper of the retry on coming back online: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/gangway-review-record.ts", "recorded", "the gangway review this tab last recorded: it patches the layout's details, never its pieces, and starts only from a mounted bridge"),
  ignored("lib/gangway-review-record.ts", "pending", "the timer of the gangway review's record: it starts only from a mounted bridge"),
  ignored("lib/gangway-review-record.ts", "running", "the gangway review's write in progress: it starts only from a mounted bridge"),

  // --- the screen's own lists and caches: read by drawing the room, never by saving ---
  ignored("api/spaces.ts", "sharedVenueLists", "the shared read of the venue list: the planner's load asks for one room, not the list"),
  ignored("api/spaces.ts", "sharedRoomLists", "the shared read of a venue's room list: the planner's load asks for one room, not the list"),
  ignored("data/room-geometries.ts", "grandHallGeometry", "the recorded Grand Hall as the planner draws it: built as the module loads", "never-mutated"),
  ignored("data/room-geometries.ts", "saloonPolygon", "a room's floor outline: built as the module loads", "never-mutated"),
  ignored("data/room-geometries.ts", "receptionPolygon", "a room's floor outline: built as the module loads", "never-mutated"),
  ignored("data/room-geometries.ts", "robertAdamPolygon", "a room's floor outline: built as the module loads", "never-mutated"),
  ignored("data/room-geometries.ts", "keptGeometries", "the geometries kept by room for the screen's drawing: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/auto-fill.ts", "floorSpotCache", "a cache by floor of the spots a layout can use: it answers the same for the same floor"),
  ignored("lib/auto-fill.ts", "floorCapacityCache", "a cache by floor of how many seats fit: it answers the same for the same floor"),
  ignored("lib/auto-fill.ts", "designatedCache", "a cache of the gangways a room designates: it answers the same for the same room"),
  ignored("lib/card-stock.ts", "stockSource", "the supply the setup cards count against, installed by the screen: " + KEEPS_NO_SAVE_STATE),
  ignored("lib/catalogue.ts", "itemById", "the catalogue's items by id: built as the module loads", "never-mutated"),
  ignored("lib/catalogue.ts", "itemBySlug", "the catalogue's items by slug: built as the module loads", "never-mutated"),
  ignored("lib/room-floor.ts", "floors", "a cache by outline of the floor drawn from it: it answers the same for the same outline"),
  ignored("lib/room-floor.ts", "mainBodyCache", "a cache by floor of its main body: it answers the same for the same floor"),
  ignored("lib/room-floor.ts", "bandedWallCache", "a cache by floor of its banded walls: it answers the same for the same floor"),
  ignored("lib/setup-cards.ts", "pieceAlone", "a cache of each card's piece alone, so that the ghost is handed the same object: it answers the same"),
  ignored("stores/catalogue-store.ts", "useCatalogueStore", "the catalogue the screen shows: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/cockpit-store.ts", "useCockpitStore", "the planner's cockpit: its modes and the planned guest count, which the store's reset sets to none: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/door-clear-space-store.ts", "useDoorClearSpaceStore", "the door clear spaces the screen shows: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/door-clear-space-store.ts", "slideListeners", "the subscribers to a door slide: the screen's"),
  ignored("stores/lighting-rig-store.ts", "useLightingRigStore", "the lighting rig the screen shows: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/placement-store.ts", "usePlacementStore", "the scene's placement list, filled by the bridge's sync, which the search does not mount"),
  ignored("stores/placement-store.ts", "furniturePlacedListeners", "the subscribers to a piece placed: the screen's"),
  ignored("stores/placement-store.ts", "furnitureRemovedListeners", "the subscribers to a piece removed: the screen's"),
  ignored("stores/placement-store.ts", "justPlaced", "the footprints just placed, for the screen's ghost: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/planner-event-store.ts", "usePlannerEventStore", "the event the planner is told of: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/room-dimensions-store.ts", "useRoomDimensionsStore", "the room's dimensions the screen shows: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/share-store.ts", "useShareStore", "the share dialog's fields, which the store's reset empties: " + KEEPS_NO_SAVE_STATE),
  ignored("stores/action-log-store.ts", "useActionLogStore", "the audit log's entries, sent to the server in batches the stand-in accepts: no save, merge or live-room code reads them back"),

  // --- the error monitor and its reports ---
  ignored("observability/failure-reports.ts", "reported", "which failures this page has already reported to the monitor, once each: no planner behaviour reads it"),
  ignored("observability/sentry.ts", "sentryModulePromise", "the error monitor's load, not started in the search"),
  ignored("observability/sentry.ts", "initPromise", "the error monitor's start, not made in the search"),
  ignored("observability/sentry.ts", "initialized", "whether the error monitor started: it does not in the search"),
  ignored("observability/sentry.ts", "disabledAfterError", "whether the error monitor gave up after an error: it never started in the search"),
];

export interface Classification {
  readonly class: BindingClass;
  readonly reason: string;
  readonly check: Check | null;
  readonly by: string;
}

const sameBinding = (entry: ClassEntry, binding: Binding): boolean => entry.file === binding.file && entry.name === binding.name;

/** How the lists above class a binding, or null when none does. An entry beats a rule. */
export function classify(
  binding: Binding, entries: readonly ClassEntry[] = CLASS_ENTRIES, rules: readonly ClassRule[] = CLASS_RULES,
): Classification | null {
  const entry = entries.find((one) => sameBinding(one, binding));
  if (entry !== undefined) return { class: entry.class, reason: entry.reason, check: entry.check ?? null, by: "listed" };
  const rule = rules.find((one) => one.applies(binding));
  if (rule !== undefined) return { class: rule.class, reason: rule.reason, check: rule.check ?? null, by: `rule: ${rule.rule}` };
  return null;
}

/** The bindings no entry and no rule classes. */
export function unclassified(bindings: readonly Binding[], entries: readonly ClassEntry[] = CLASS_ENTRIES, rules: readonly ClassRule[] = CLASS_RULES): Binding[] {
  return bindings.filter((binding) => classify(binding, entries, rules) === null);
}

/** The entries that name a binding no module has any more, and the entries that name one binding twice. */
export function staleEntries(bindings: readonly Binding[], entries: readonly ClassEntry[] = CLASS_ENTRIES): { readonly gone: ClassEntry[]; readonly twice: ClassEntry[] } {
  const gone = entries.filter((entry) => !bindings.some((binding) => sameBinding(entry, binding)));
  const twice = entries.filter((entry, at) => entries.findIndex((other) => other.file === entry.file && other.name === entry.name) !== at);
  return { gone, twice };
}

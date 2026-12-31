import { create, type StateCreator } from "zustand";
import type { Scene } from "three";
import { isPlannerEditable, type ConfigurationReviewStatus } from "@omnitwin/types";
import type { Space } from "../api/spaces.js";
import type { PlacedObject, BatchObjectInput } from "../api/configurations.js";
import * as configApi from "../api/configurations.js";
import { parseRevisionConflict, type RevisionConflict } from "../api/configuration-conflict.js";
import { ApiError } from "../api/client.js";
import { reportFailure } from "../observability/failure-reports.js";
import * as spacesApi from "../api/spaces.js";
import {
  discardPlannerDraft,
  forgetPlannerDraft,
  persistAnonymousPlannerDraft,
  plannerDraftBaseObjects,
  plannerDraftIsHere,
  plannerDraftKeptFrom,
  plannerDraftKeyFor,
  plannerDraftNotesRead,
  plannerDraftWithUnreadNotes,
  readAnonymousPlannerDraft,
  type AnonymousPlannerDraft,
  type PersistAnonymousPlannerDraftInput,
} from "../lib/anonymous-planner-draft.js";
import {
  NOTE_HELD_CODE,
  afterLeavingOutOfDateNotes,
  batchClearingOwnNotesOfRemovedPieces,
  carriedNoteIds,
  confirmedAfterLeaving,
  givingUpOwnNoteRemoval,
  heldNoteIds,
  heldNoteObjectsName,
  heldNoteObjectsNamed,
  heldNotePiecesDropped,
  heldNotePiecesToPutBack,
  keepingConfirmedNotes,
  namesNoPiece,
  namingReplacedNotes,
  noteStillSavingLine,
  notesRefusedOnLeaving,
  notesSentIn,
  nothingRedoneLine,
  nothingRemovedLine,
  nothingUndoneLine,
  ownWordsOverHeldNotes,
  PLAN_FORMAT_NEWER_CODE,
  recordedNotes,
  refusedClearsLine,
  refusedOverHeldNote,
  registerHeldNotes,
  signedInRoutesSuit,
  stayedForNotesLine,
  takingNotesKeptUnsent,
  withNotesHeld,
} from "../lib/guest-plan-notes.js";
import { holdPlannerPageLock, isPlannerPageOpen, plannerPageId } from "../lib/planner-page-lock.js";
import { signedOutOwnerFrom } from "../lib/planner-draft-storage.js";
import { summariseLayoutChange, type ChangedPiece, type LayoutChangeSummary } from "../lib/layout-change-summary.js";
import { CONFIG_LOCKED_CODE, layoutNamed, removalGaveWayLine } from "../lib/editor-save-status.js";
import { browserSaysOnline, readOnlineStatus, subscribeOnlineStatus } from "../lib/online-status.js";
import { useAuthStore, type AuthUser } from "./auth-store.js";
import { hasRole, VENUE_FLOOR_ROLES } from "../lib/role-capabilities.js";
import { getCatalogueItem } from "../lib/catalogue.js";
import { normalizeFurnitureScale } from "../lib/furniture-scale.js";
import { isTableDressingApplicator } from "../lib/table-dressing.js";
import { toRenderSpace, toRealWorld } from "../constants/scale.js";
import { generatePlacedId } from "../lib/placement.js";
import type { TableClothStyle, TableSettingStyle } from "../lib/placement.js";
import {
  diffObjects,
  emptyHistory,
  forgetHistoryIds,
  performRedo,
  performUndo,
  recordChange,
  remapHistoryIds,
} from "../lib/editor-history.js";
import type {
  EditorHistory,
  HistoryDelta,
  HistoryEntry,
  HistoryIdAdapter,
  HistoryStep,
  ObjectFieldPatch,
} from "../lib/editor-history.js";
import { useSelectionStore } from "./selection-store.js";
import { postPlacementNotice } from "./placement-notice-store.js";
import { useCockpitStore } from "./cockpit-store.js";
import { useShareStore } from "./share-store.js";
import { useLightingRigStore } from "./lighting-rig-store.js";
import { useActionLogStore } from "./action-log-store.js";
import { createActionEmitter } from "../lib/action-log.js";
import { plannerActionContext } from "./planner-action-log.js";
import { endActionLogRetries, flushActionLog } from "./action-log-sync.js";
import { postActionBatch } from "../api/action-log.js";
import { isLayoutTimelineMutationLocked, onLayoutTimelineMutationLockChange } from "../lib/layout-timeline-preview-lock.js";
import { createOneShotHandoff } from "../lib/one-shot-handoff.js";
import { changedBetween, locallyModifiedIds, rebaseOntoServer, sameObjectState } from "../lib/layout-live/live-document.js";
import { holdsDocument, unsavedFields } from "../lib/saved-layout-content.js";
import { isStudioOpen, studioPlanAddress } from "../lib/studio-open.js";
import {
  DERIVED_REPLACEMENTS,
  UnheardSaves,
  asSent,
  identitiesTaken,
  ownPiecesIn,
  ownSaveIn,
  removedBy,
  replacedIn,
  replacementIdentity,
  replacementsOf,
  saveMayHaveLanded,
  sentTwice,
  underSentIds,
  type PutBack,
  type UnheardSave,
} from "../lib/unheard-save.js";
import { senderNotChecked } from "../lib/may-have-landed.js";
import { openLayoutEventKind } from "../lib/event-kind-record.js";
import { cutToLength } from "../lib/whole-characters.js";

// ---------------------------------------------------------------------------
// Editor object — local representation with numeric transforms
// ---------------------------------------------------------------------------

export interface EditorObject {
  readonly id: string;
  readonly assetDefinitionId: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly rotationX: number;
  readonly rotationY: number;
  readonly rotationZ: number;
  readonly scale: number;
  readonly sortOrder: number;
  /** Whether a cloth is draped over this item (tables only). Persisted in metadata. */
  readonly clothed: boolean;
  /** Cloth style draped over this table. Persisted in metadata. */
  readonly clothStyle: TableClothStyle | null;
  /** Tableware style placed on this table. Persisted in metadata. */
  readonly tableSetting: TableSettingStyle | null;
  /** DRESSING (C2): chair style dressed around this table. Persisted in metadata. */
  readonly chairStyle: string | null;
  /** DRESSING (C2): the centrepiece on this table. Persisted in metadata. */
  readonly centerpiece: string | null;
  /** Group ID — items sharing a groupId move together. Persisted in metadata. */
  readonly groupId: string | null;
  /**
   * Hallkeeper-visible seat/table label rendered directly in the planner.
   * Persisted in metadata.displayLabel. Omitted when empty.
   */
  readonly label?: string;
  /**
   * Planner-authored note surfaced on the hallkeeper sheet ("VIP
   * table", "needs HDMI run"). Persisted in metadata. Empty string
   * when no note is attached.
   */
  readonly notes: string;
  /**
   * The server's word, in place of `notes`, that this piece holds a note this
   * browser is not shown (a guest plan's notes go only to the browser that
   * made it). Set from the server's copy and read from `baseObjects`
   * (lib/guest-plan-notes.ts); never sent back.
   */
  readonly noteHeld?: boolean;
  /**
   * The mark of the put-back this piece stands by, as the server has it
   * (PlacedObjectMetadataSchema; lib/unheard-save). Read from `baseObjects`
   * alone, like `noteHeld`: a save hands that one back (withIdentities), and
   * one still to be stored waits in `putBackMarks`.
   */
  readonly putBackAs?: string;
}

/**
 * Convert an API `PlacedObject` (wire format) to a local `EditorObject`.
 *
 * Scene-only state lives in the `metadata` JSON blob on the wire. We
 * extract it defensively here so malformed metadata from older records
 * degrades gracefully to default values.
 */
export function placedObjectToEditor(p: PlacedObject): EditorObject {
  const meta = p.metadata ?? {};
  const displayLabel = typeof meta.displayLabel === "string" ? meta.displayLabel.trim() : "";
  const clothStyle: TableClothStyle | null =
    meta.clothed === true
      ? meta.clothStyle === "white" ? "white" : "black"
      : null;
  const tableSetting: TableSettingStyle | null = meta.tableSetting === "dinner" ? "dinner" : null;
  const editorObject: EditorObject = {
    id: p.id,
    assetDefinitionId: p.assetDefinitionId,
    // Wire/DB is the real-metre source of truth; the editor store and R3F
    // scene work in render space (× RENDER_SCALE). Convert X/Z on the way in;
    // height (Y) is never render-scaled.
    positionX: toRenderSpace(parseFloat(p.positionX)),
    positionY: parseFloat(p.positionY),
    positionZ: toRenderSpace(parseFloat(p.positionZ)),
    rotationX: parseFloat(p.rotationX),
    rotationY: parseFloat(p.rotationY),
    rotationZ: parseFloat(p.rotationZ),
    scale: normalizeFurnitureScale(parseFloat(p.scale)),
    sortOrder: p.sortOrder,
    clothed: meta.clothed === true,
    clothStyle,
    tableSetting,
    chairStyle:
      typeof meta.chairStyle === "string" && meta.chairStyle.trim().length > 0
        ? cutToLength(meta.chairStyle.trim(), 40)
        : null,
    centerpiece:
      typeof meta.centerpiece === "string" && meta.centerpiece.trim().length > 0
        ? cutToLength(meta.centerpiece.trim(), 80)
        : null,
    groupId: typeof meta.groupId === "string" ? meta.groupId : null,
    notes: typeof meta.notes === "string" ? meta.notes : "",
    ...(meta.noteHeld === true ? { noteHeld: true } : {}),
    ...(typeof meta.putBackAs === "string" ? { putBackAs: meta.putBackAs } : {}),
  };
  return displayLabel.length > 0
    ? { ...editorObject, label: displayLabel }
    : editorObject;
}

/**
 * Convert a local `EditorObject` to a `BatchObjectInput` for the wire.
 *
 * Scene-only state (clothed, groupId) is packed into the `metadata` blob
 * so it round-trips through the database without needing dedicated columns.
 */
export function editorToBatch(o: EditorObject): BatchObjectInput {
  const catalogueItem = getCatalogueItem(o.assetDefinitionId);
  return {
    id: o.id.startsWith("local-") ? undefined : o.id,
    assetDefinitionId: catalogueItem?.id ?? o.assetDefinitionId,
    // Store/scene is render space; the DB is the real-metre source of truth
    // (space polygon, widthM, and every server consumer are real metres).
    // Convert X/Z on the way out; height (Y) is never render-scaled.
    positionX: toRealWorld(o.positionX),
    positionY: o.positionY,
    positionZ: toRealWorld(o.positionZ),
    rotationX: o.rotationX,
    rotationY: o.rotationY,
    rotationZ: o.rotationZ,
    scale: normalizeFurnitureScale(o.scale),
    sortOrder: o.sortOrder,
    metadata: {
      clothed: o.clothed,
      clothStyle: o.clothed ? o.clothStyle ?? "black" : null,
      tableSetting: o.tableSetting,
      chairStyle: o.chairStyle,
      centerpiece: o.centerpiece,
      groupId: o.groupId,
      ...((o.label ?? "").trim().length > 0 ? { displayLabel: (o.label ?? "").trim() } : {}),
      ...(o.notes.length > 0 ? { notes: o.notes } : {}),
    },
  };
}

/** The piece as a save sends it, with the mark of the put-back it stands by; editorToBatch leaves it off, so the live room never carries one. */
function markedAs(piece: BatchObjectInput, putBackAs: string | undefined): BatchObjectInput {
  return putBackAs === undefined ? piece : { ...piece, metadata: { ...piece.metadata, putBackAs } };
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface EditorState {
  readonly configId: string | null;
  /**
   * What this layout is called, as the server has it. The API always returned
   * it; the store dropped it, which is why the phone's top bar carried a
   * hard-coded draft name. Null until a configuration loads, never a placeholder.
   */
  readonly configName: string | null;
  /** The loaded layout is one of the venue's templates (a sample layout),
   *  as the server says; false when it is not, or not said. */
  readonly isTemplate: boolean;
  readonly spaceId: string | null;
  readonly venueId: string | null;
  readonly configRevision: number | null;
  readonly space: Space | null;
  /** The last read of the open room's space failed, so `space` stays null
   *  until another load: surfaces stop showing a working state for it. */
  readonly spaceLoadFailed: boolean;
  readonly isPublicPreview: boolean;
  /**
   * The open plan was read with its notes: the public read said so (a guest
   * plan's notes go only to the browser that made it), and any work restored
   * from this device said so too. It is a fact about this document, not about
   * the browser: only then does a save declare its notes complete, and it is
   * kept with the copy on this device. False for every other read.
   */
  readonly notesIncluded: boolean;
  readonly objects: readonly EditorObject[];
  /**
   * The last document the server confirmed for this configuration (load,
   * save echo, adopted refetch). Live co-editing rebases local edits from
   * it; it is never sent anywhere. A restored anonymous draft keeps the
   * server's objects here, not the draft's.
   */
  readonly baseObjects: readonly EditorObject[];
  readonly selectedObjectId: string | null;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly lastSavedAt: Date | null;
  readonly isLoading: boolean;
  readonly error: string | null;
  /**
   * The read that failed, beside `error`: which layout it was for, and whether
   * it was made as someone signed in. Null when no read has failed, or when it
   * was the making of a new plan that did. `error` outlives the address its
   * read was for, so a page says a plan would not open only for this one (T-837).
   */
  readonly failedRead: { readonly configId: string; readonly signedIn: boolean } | null;
  /**
   * The open layout's own reload that failed, and whether it was made as
   * someone signed in. Apart from `failedRead`, which names only the newest
   * read to fail: another plan's read failing since must not make this layout
   * pass for read. It stands until this layout is read again, or another
   * takes its place.
   */
  readonly failedReload: { readonly configId: string; readonly signedIn: boolean } | null;
  /**
   * Save-path error. Separated from `error` (which is load-path) because a
   * failed save must NOT swap the editor out to an error screen — that
   * unmounts the Canvas, loses the WebGL context, and drops whatever the
   * user just placed. The editor surfaces this as a non-destructive toast
   * and leaves the scene rendering.
   */
  readonly saveError: string | null;
  /** The ApiError code of the save failure beside `saveError`
   *  (NETWORK_ERROR, UNAUTHORIZED, CONFIG_LOCKED, REVISION_CONFLICT, ...);
   *  null when there is none or the failure was not an API error. */
  readonly saveErrorCode: string | null;
  /** Pieces whose note the person had cleared in a save refused for a held
   *  note (NOTE_HELD), where someone else had rewritten that note: the clear
   *  was not made, and its own sentence names the piece (lib/guest-plan-notes
   *  refusedClearsLine). Its notice stands until the person dismisses
   *  it (dismissRefusedClears): no later save says the layout saved while it
   *  does (ruling R1(b) on #388). Empty otherwise, and for each layout opened. */
  readonly noteClearsRefused: readonly string[];
  readonly saveConflict: EditorSaveConflict | null;
  /** The conflict whose notice the person has put away for now (today's
   *  chrome). The choice stays to be made, and a newer version is another
   *  conflict, so it is asked about afresh. */
  readonly putAwayConflict: EditorSaveConflict | null;
  /** How many objects differ from `baseObjects` right now: changed, placed
   *  or removed (objects, not edits). Kept live with every change. */
  readonly pendingChanges: number;
  /** `pendingChanges` as it was when the save in flight started, so
   *  "Saving · 2 changes" never drops mid-request; null when not saving. */
  readonly savingChanges: number | null;
  /** The browser's network, from navigator.onLine and its online/offline
   *  events. A save that fails for want of a network while this is false is
   *  offline, not failed: no `saveError`, the work stays dirty. */
  readonly isOnline: boolean;
  /** The current unsaved work is stored on this device (localStorage) and
   *  will be offered again after a reload. False when nothing is unsaved,
   *  the browser refused the write, the layout is over the size cap, or a
   *  pointer gesture's frames are still to be written at its end. */
  readonly keptOnDevice: boolean;
  /** The layout's review state as the server last said (load, live refetch,
   *  the review panel); null for guest previews and before it is known. */
  readonly reviewStatus: ConfigurationReviewStatus | null;
  /** The server refused this layout's last save as CONFIG_LOCKED. Cleared by
   *  a load, a successful save, or an editable review status. */
  readonly reviewLockRefused: boolean;
  /** Why this layout is view-only now, or null when it is editable.
   *  "phase-preview": a frozen timeline phase is being previewed (edits are
   *  blocked). "in-review": submitted or under review, or the server refused
   *  a save as CONFIG_LOCKED (admins are never locked by status). The store
   *  does not block edits for "in-review"; the server refuses the save. */
  readonly lockReason: EditorLockReason | null;
  // Punch list #24: the live Three.js scene ref, set by SceneProvider
  // inside the Canvas. Needed by the ortho-capture utility which runs
  // outside the Canvas (in SaveSendPanel) to generate the floor plan
  // diagram for the hallkeeper sheet PDF.
  readonly scene: Scene | null;
  /**
   * Command-sourced undo/redo timeline. One history spans the 3D scene
   * and the 2D blueprint because both funnel mutations through this
   * store. Cleared whenever a different document is loaded.
   */
  readonly history: EditorHistory<EditorObject>;
  /** Unsaved work this device kept, restored as the layout opened (QoL D-01):
   *  what the receipt says. Stays while it saves; the person's next change
   *  (or another load) lets it go. Null when nothing was restored. */
  readonly restoredFromDevice: RestoredWork | null;
  /** Another layout opened in this page before this one's last changes
   *  reached the server (QoL D-X3). Kept through that switch, the room
   *  switch's reset included; the next change, or opening that layout again,
   *  lets it go. */
  readonly leftBehind: LeftBehindWork | null;
}

/** Work this device kept, as the restore receipt states it. */
export interface RestoredWork {
  /** Objects that differ from the server's copy: changed, placed or removed. */
  readonly changes: number;
  /** When the work was last kept here, so last edited. */
  readonly editedAt: Date;
}

/** A layout whose unsaved work, or a clear of a note it refused, stayed behind when another one opened. */
export interface LeftBehindWork {
  readonly configId: string;
  /** Its room, as the venue names it; null when not known. */
  readonly roomName: string | null;
  /** The work is kept on this device (false: it is lost, and the note says so;
   *  null: every change reached the server, and only `notRemoved` is said). */
  readonly kept: boolean | null;
  /** Opening the layout again sends it: no conflict or review lock waits. */
  readonly savesOnReturn: boolean;
  /** `kept` is false of what the person changed on a newer version they had opened; their own version, set aside for it, is kept here. */
  readonly ownVersionKept?: true;
  /**
   * The sentence of a clear the API refused whose notice still stood
   * (noteClearsRefused, lib/guest-plan-notes refusedClearsLine): it goes with
   * the switch, and stands in the next layout's note until the person
   * dismisses it (delta review of #388 at 33a8e0ad, S1). Absent for none.
   */
  readonly notRemoved?: string;
}

interface EditorActions {
  /**
   * Load a configuration by ID.
   *
   * The endpoint depends on `isAuthenticated`:
   *   - true  → `getConfig()`        — auth path, enforces ownership/venue access;
   *                                    a refusal (403) tries the public path, so a
   *                                    preview a guest can open still opens
   *   - false → `getPublicConfig()`  — public path, only returns public previews
   *
   * Punch list #2 / #33: previously this always called `getPublicConfig()`,
   * which (a) silently relied on the backend's permissive no-filter behavior
   * and (b) broke the moment that backend bug was fixed (claimed configs
   * 404'd because they're no longer public previews). Both bugs were
   * fixed together — this signature is the contract that pins it.
   */
  readonly loadConfiguration: (configId: string, isAuthenticated?: boolean) => Promise<void>;
  readonly loadSpace: (venueId: string, spaceId: string) => Promise<void>;
  readonly createPublicConfig: (spaceId: string, shouldOpen?: () => boolean) => Promise<string>;
  readonly addObject: (assetId: string, positionX: number, positionY: number, positionZ: number) => void;
  readonly updateObject: (objectId: string, transform: Partial<Pick<EditorObject, "positionX" | "positionY" | "positionZ" | "rotationX" | "rotationY" | "rotationZ" | "scale">>) => void;
  /**
   * Translate every object whose id is in `ids` by `(dx, dz)` in metre-
   * space. Used by group-aware moves (e.g. dragging a table in 2D moves
   * its grouped chairs by the same delta). Mirrors
   * `placement-store.moveItemsByDelta` so 2D and 3D moves behave the same.
   */
  readonly moveObjectsByDelta: (ids: ReadonlySet<string>, dx: number, dz: number) => void;
  /**
   * Set the planner's note on a placed object. Empty string clears.
   * Marks the editor dirty so the auto-save / batch flow picks it up
   * and rounds it through metadata.notes.
   */
  readonly setObjectNotes: (objectId: string, notes: string) => void;
  /** DRESSING (C2): set the chair style and/or centrepiece on a placement.
   *  Empty strings clear. Same undo/dirty semantics as setObjectNotes. */
  readonly setObjectDressing: (
    objectId: string,
    patch: { readonly chairStyle?: string | null; readonly centerpiece?: string | null },
  ) => void;
  readonly removeObject: (objectId: string) => void;
  readonly selectObject: (id: string) => void;
  readonly deselectObject: () => void;
  /** Save to server. A claimed layout saves through the authenticated endpoint;
   *  a public preview through the public one, unless the person is signed in
   *  and on its venue's floor (or a platform admin), whom the authenticated
   *  endpoint answers. `transport.keepalive` lets a save sent as the page
   *  hides or closes outlive it. */
  readonly saveToServer: (isAuthenticated?: boolean, transport?: configApi.BatchSaveTransport) => Promise<boolean>;
  /** Reload the server copy, letting this document's unsaved work go. Nothing
   *  in the planner asks for it: a save clash is settled by the two choices below.
   *  This device's copy of the layout's unsaved work is discarded first, or
   *  the reload would restore it over the version the person chose. */
  readonly reloadAfterConflict: (isAuthenticated?: boolean) => Promise<void>;
  /**
   * "Show their version": the newer version takes this document's place where
   * it stands, and one Undo brings this document back, unsaved over theirs, so
   * looking at it costs nothing. Nothing is sent, and the live room, whose
   * people hold that version already, is told nothing. True when it is open;
   * false with nothing to choose, or when it cannot be read: then this
   * document and the choice stay as they are, and the save error says so. The
   * signed-in state is read from the auth store when not given.
   */
  readonly showTheirVersion: (isAuthenticated?: boolean) => Promise<boolean>;
  /**
   * A read of the open layout has found a revision this document has not seen, with nothing here that a save would
   * have met it with: the person is asked to choose as after such a save, and nothing is saved until they do.
   */
  readonly meetNewerVersion: (configId: string, revision: number) => void;
  /** Put the choice between versions away for now: its notice goes, and the choice stays to be made. */
  readonly putConflictAway: () => void;
  /** Bring that choice back. */
  readonly askAboutConflict: () => void;
  /**
   * "Keep mine": save this document over the newer revision. The batch save
   * is a full sync, so the base revision becomes the conflict's current one
   * and the whole document goes; the other version stays on the server as
   * its revision row (History). An object of mine their version no longer
   * has is placed again (a new row), never dropped. The save reports a third
   * version as a fresh conflict, live room or not. True when the save landed
   * (the conflict is then cleared and the document on screen is what was
   * kept); false with nothing to keep, when their version cannot be read, or
   * when the save did not land (the conflict stays, and a newer one, an
   * offline state or the save error says why).
   */
  readonly keepMine: (isAuthenticated?: boolean) => Promise<boolean>;
  /**
   * A guest plan opened before the sign-in resolved was read the public way,
   * without its notes, so it saves that way (lib/guest-plan-notes
   * signedInRoutesSuit). Once the person is known and the signed-in routes
   * answer them (the venue's own staff, a platform admin), the plan is read
   * again through those routes, once, so their saves go that way as #373 has
   * them (delta review of #388, B2). Only a document with nothing unsaved is
   * read again: unsaved work goes first, the way the plan was read, and the
   * read waits for it. A read that comes back to a document changed while it
   * was out is dropped, and asked for again once that change is saved. True
   * when the plan was taken from the signed-in read.
   */
  readonly readAgainForSignedInRoutes: () => Promise<boolean>;
  /** The review state the review panel read or set for this layout. */
  readonly setReviewStatus: (configId: string, status: ConfigurationReviewStatus | null) => void;
  /**
   * Live co-editing: take a refetched server document. Clean → adopted
   * wholesale; dirty → this client's edits rebased onto it object by object
   * (rebaseOntoServer). Refused while a save is in flight or a pointer
   * gesture owns the document ("busy" — retry after), and for a revision no
   * newer than the one held ("stale"). While a conflict waits for the
   * person's choice nothing is merged ("held"): a newer copy becomes the
   * version they are shown and kept against, and this document stays as it is.
   */
  readonly adoptServerConfiguration: (config: configApi.Configuration, options?: AdoptOptions) => AdoptOutcome;
  /**
   * Live co-editing: a later remote write took these objects. Local state for
   * each goes back to the server base and stays tied to it until this person
   * edits the object again, so this client's saves never overwrite the
   * later write with an older local value. Not an undoable change.
   */
  readonly yieldObjectsToRemote: (ids: readonly string[]) => void;
  /** Dismiss the current save-error toast. A conflict is not dismissed with
   *  it: only the person's choice (keepMine, showTheirVersion) ends one, and
   *  a refused clear's notice beneath it comes back (noteClearsRefused). */
  readonly clearSaveError: () => void;
  /** The person dismisses a refused clear's notice (noteClearsRefused): it
   *  goes, and the save line says where saving stands. A refusal of their own
   *  words over a held note, or of a left-out piece, stands on. */
  readonly dismissRefusedClears: () => void;
  readonly reset: () => void;
  /**
   * Replace the document from the 3D scene funnel (EditorBridge), recording
   * one undoable entry whose label is derived from the delta. Successive
   * drag frames within an interaction epoch coalesce into a single entry.
   */
  readonly replaceObjectsFromScene: (objects: readonly EditorObject[]) => void;
  readonly undo: () => void;
  readonly redo: () => void;
  /**
   * Start a new interaction epoch. Called at drag start/end so distinct
   * gestures never coalesce, even when they happen in quick succession.
   */
  readonly bumpHistoryEpoch: () => void;
  /** One pointer-held transform, including pauses and its final grid settle. */
  readonly beginHistoryGesture: () => symbol | null;
  readonly endHistoryGesture: (token: symbol) => void;
  readonly isHistoryGestureCurrent: (token: symbol) => boolean;
  /** Accepted save-response ID remaps for this still-owned pointer gesture. */
  readonly historyGestureIdMap: (token: symbol) => ReadonlyMap<string, string> | null;
}

type EditorStore = EditorState & EditorActions;

/** A save met a newer revision: the server's facts plus what this client
 *  derived from the newer version it then read. */
export interface EditorSaveConflict extends RevisionConflict {
  /** The newer revision is this signed-in person's own (another tab or
   *  device); false for guests and whenever the author is not known. */
  readonly byYou: boolean;
  /** What the newer revision changed against the version this editor was
   *  working from (`baseObjects`); null when that version could not be read
   *  or the server had moved on again by the time it was. */
  readonly theirChange: LayoutChangeSummary | null;
  /** The newer version was saved in Trades Hall Studio, and the plan can be
   *  changed only there: no save of this planner's goes over it any more. */
  readonly savedInStudio?: true;
}

export type EditorLockReason = "phase-preview" | "in-review";

export interface AdoptOptions {
  /** The 409 retry holds isSaving through its own refetch; only it may adopt then. */
  readonly whileSaving?: boolean;
  /** Ask for the autosave when rebased edits remain (default true). */
  readonly requestSave?: boolean;
}

export type AdoptOutcome =
  | { readonly status: "adopted" | "rebased"; readonly lostToRemoteDelete: readonly EditorObject[] }
  | { readonly status: "stale" | "busy" | "ignored" | "held" };

/** Live co-editing hooks, registered by the live client while connected. */
export interface EditorLiveHooks {
  /** Every local document change (gesture frames included), before → after. */
  readonly onLocalChange: (before: readonly EditorObject[], after: readonly EditorObject[]) => void;
  /** A save committed; idMap holds local-id → server-id for new placements. */
  readonly onSaved: (revision: number, idMap: ReadonlyMap<string, string>) => void;
}

let liveHooks: EditorLiveHooks | null = null;
/** "rebase": a 409 refetches, rebases and retries once (live co-editing).
 *  "report": today's behaviour — surface the conflict and wait. */
let conflictPolicy: "report" | "rebase" = "report";
/** Depth of the 409 rebase-and-retry in progress: one retry per save. */
let rebaseRetryDepth = 0;
/** Objects a later remote write owns; kept equal to base until re-edited. */
const yieldedIds = new Set<string>();
/**
 * Rows a step back or forward returned under a fresh local id (historyIdsFor
 * heals every row while a save is in flight): original id to that id. If that
 * save did not remove the row, and it has since come to hold a note this
 * browser is not shown, the copy is that very row: it takes its id back
 * rather than stand beside the row the put-back returns (putBackHeldNotePieces;
 * delta review R7).
 */
const healedCopies = new Map<string, string>();
/**
 * The tables put back on this page whose marks are still to be stored
 * (lib/unheard-save PutBack), by the id of the piece: a step back or forward,
 * or "Keep mine", marks each wherever a planner that never reuses a row's id
 * would give it a new one (comeBackAsNew), at the press. The mark stays with
 * the piece through a refusal, a newer copy, a rename and a reload, and leaves
 * once a save carrying it is stored (settlePutBackMarks). Taken off the screen
 * again, the piece takes it along: only one on the document waits to be sent,
 * and that is unsaved work (putBackMarksWait). Scoped as healedCopies is.
 */
const putBackMarks = new Map<string, PutBack>();

/** Marks this piece as put back now. `cameBack`: the piece just as it comes back, and what of it is work not stored; nothing for one its person chose whole. */
function markPutBack(pieceId: string, cameBack: Partial<Pick<PutBack, "untouched" | "unsaved">> = {}, mark = crypto.randomUUID().slice(0, 8)): void {
  // Compared only with the marks one table has had, and stored with it from now on: short.
  putBackMarks.set(pieceId, { mark, untouched: cameBack.untouched ?? null, unsaved: cameBack.unsaved ?? [] });
}

/**
 * Each row that has left the open layout's confirmed document, as it was last
 * confirmed: what a table put back once its removal is stored is compared with,
 * to tell its person's unsaved work on it. Of the open layout only.
 */
const lastConfirmed = new Map<string, EditorObject>();

/** Whether a table on this document was put back and its mark is not stored yet. */
function putBackMarksWait(objects: readonly EditorObject[]): boolean {
  return putBackMarks.size > 0 && objects.some((object) => putBackMarks.has(object.id));
}

/** Whether this piece is a table put back here, its mark not stored yet, with work of its person's on it: done since, or unsaved when they took it away. */
function workedOnSincePutBack(piece: EditorObject, confirmed: readonly EditorObject[]): boolean {
  const putBack = putBackMarks.get(piece.id);
  if (putBack === undefined) return false;
  // Once it goes by its row's id, it came back as the confirmed document has the row.
  const local = EDITOR_HISTORY_IDS.isLocalId(piece.id);
  const cameBackAs = local ? putBack.untouched : confirmed.find((row) => row.id === piece.id) ?? null;
  return cameBackAs === null || !sameObjectState(cameBackAs, piece) || changedOverColleague.has(piece.id) || (local && putBack.unsaved.length > 0);
}

/**
 * Whether the table of this row stands here whatever a colleague's removal
 * does to the row: its person put it back and has worked on it, and no save of
 * theirs has stored that yet. A copy without the row has it sent again as new
 * (workedOnPutBacksGoAgain), so a removal drawn live takes nothing off the
 * screen (lib/layout-live live-client).
 */
export function putBackStandsFor(row: string): boolean {
  if (putBackMarks.size === 0) return false;
  const { objects, baseObjects } = useEditorStore.getState();
  return objects.some((piece) => (identities().get(piece.id) ?? piece.id) === row && workedOnSincePutBack(piece, baseObjects));
}

/** This document is the confirmed one now: a mark it holds is stored, and one for a row it lacks has gone with the row. */
function settlePutBackMarks(confirmed: readonly EditorObject[]): void {
  const marks = new Map(confirmed.map((object) => [object.id, object.putBackAs]));
  for (const [pieceId, { mark }] of [...putBackMarks]) {
    if (!EDITOR_HISTORY_IDS.isLocalId(pieceId) && (!marks.has(pieceId) || marks.get(pieceId) === mark)) putBackMarks.delete(pieceId);
  }
}

/**
 * Pieces that have gone on under another id in the open configuration: a save
 * gives each new placement the id the server chose, "Keep mine" gives a piece
 * their version deleted a fresh local id, and a healed copy takes its own id
 * back. Words typed for a piece under its old id and not yet written (the
 * note and dressing fields) follow it to the new one instead of being lost
 * (audit editor-save-5). Scoped to the configuration session it was made in.
 */
let renamedPieces: { readonly session: number; readonly ids: Map<string, string> } = { session: -1, ids: new Map() };

function recordRenames(renames: ReadonlyMap<string, string>): void {
  if (renames.size === 0) return;
  if (renamedPieces.session !== configurationSession) renamedPieces = { session: configurationSession, ids: new Map() };
  for (const [from, to] of renames) {
    renamedPieces.ids.set(from, to);
    // A piece back under an id it had before goes by that id again.
    renamedPieces.ids.delete(to);
    const putBack = putBackMarks.get(from);
    if (putBack !== undefined && putBackMarks.delete(from)) putBackMarks.set(to, putBack);
  }
}

/** The id a piece once known as `id` goes by now in the open configuration; `id` itself when it was never renamed. */
export function currentPieceId(id: string): string {
  if (renamedPieces.session !== configurationSession) return id;
  let current = id;
  // Each rename is followed once at most, so a chain can never loop.
  for (let step = 0; step < renamedPieces.ids.size; step += 1) {
    const next = renamedPieces.ids.get(current);
    if (next === undefined || next === id) break;
    current = next;
  }
  return current;
}

/**
 * The identity each piece not yet answered goes by on the server, by its local
 * id (lib/unheard-save): made the first time it is sent and the same every
 * time after, through a failed save, "Keep mine", a held note's second try, an
 * undo, a redo and a reload (the device copy keeps it), until an answer or a
 * newer copy gives the piece its row's id. A row brought back under a fresh
 * local id, by a step back or forward or by "Keep mine", has its own id as its
 * identity (comeBackAsNew). A piece taken away
 * keeps its entry: a newer copy may still hold its row. `minted` holds the
 * identities made on this page in this session for pieces not yet answered,
 * the only ones whose row in a copy proves a save of this page's landed: an
 * answer or a copy that gives a piece its row's id takes its identity out
 * (piecesAnswered). Scoped to the configuration session. `broughtBack` holds
 * the identities given in this session to rows brought back under their own
 * ids (comeBackAsNew): a copy holding one proves nothing, since such a row was
 * in everyone's copies once, but a piece the person has not changed since a
 * save sent it is theirs as sent, so a colleague's later change to it stays
 * (lib/unheard-save ownPiecesIn). Identities restored from this device's copy
 * are in neither. An identity refused as another layout's row, or whose
 * replacement a newer copy holds, gives way to its replacement, which is in
 * whichever of the two it was in (identitiesReplaced).
 */
let pieceIdentities: {
  readonly session: number; readonly ids: Map<string, string>; readonly minted: Set<string>; readonly broughtBack: Set<string>;
} = { session: -1, ids: new Map(), minted: new Set(), broughtBack: new Set() };

function identities(): Map<string, string> {
  if (pieceIdentities.session !== configurationSession) {
    pieceIdentities = { session: configurationSession, ids: new Map(), minted: new Set(), broughtBack: new Set() };
  }
  return pieceIdentities.ids;
}

/**
 * These pieces have their rows' ids now: they are no longer unanswered, and
 * their identities leave `minted`, for a row everyone's copies hold proves
 * nothing about this page's saves.
 */
function piecesAnswered(localIds: Iterable<string>): void {
  const ids = identities();
  for (const localId of localIds) {
    const identity = ids.get(localId);
    if (identity !== undefined) {
      pieceIdentities.minted.delete(identity);
      pieceIdentities.broughtBack.delete(identity);
    }
    ids.delete(localId);
  }
}

/**
 * These identities are other layouts' rows (lib/unheard-save identitiesTaken),
 * refused after the save had the ones in `refusedBefore` refused: a piece that
 * goes by one takes its replacement (replacementIdentity), the one every page
 * of this layout takes, unless the save has had DERIVED_REPLACEMENTS refused
 * already or that replacement was refused in it too; then a random one, made
 * with the next save (withIdentities). Only one the refused request sent as a
 * new piece's (`refused`): an answer naming any other, such as the identity
 * of a piece taken away whose row may be stored here unheard, gives nothing
 * up, or Undo would later send that piece under a new identity and it would
 * stand twice. Whether any piece of this page's does.
 */
function identitiesGivenUp(
  taken: readonly string[],
  refused: readonly BatchObjectInput[],
  refusedBefore: readonly (readonly string[])[],
): boolean {
  const sentNew = new Set(refused.flatMap((input) => (input.newId === undefined ? [] : [input.newId])));
  const ids = identities();
  const configId = useEditorStore.getState().configId;
  const refusedHere = new Set([...refusedBefore.flat(), ...taken]);
  const going = [...ids].filter(([, identity]) => taken.includes(identity) && sentNew.has(identity));
  const replaced = new Map<string, string>();
  for (const [localId, identity] of going) {
    const replacement = configId !== null && refusedBefore.length < DERIVED_REPLACEMENTS ? replacementIdentity(identity, configId) : null;
    if (replacement !== null && !refusedHere.has(replacement)) {
      replaced.set(localId, replacement);
      continue;
    }
    pieceIdentities.minted.delete(identity);
    pieceIdentities.broughtBack.delete(identity);
    ids.delete(localId);
  }
  identitiesReplaced(replaced);
  return going.length > 0;
}

/**
 * These pieces go by these replacements from now on. A replacement is made on
 * this page, or brought back here, exactly as the identity it replaces was:
 * one refused for a piece this page minted can only be this page's, and one
 * for a row brought back can be any page's that brought that row back.
 */
function identitiesReplaced(replaced: ReadonlyMap<string, string>): void {
  const ids = identities();
  for (const [localId, replacement] of replaced) {
    const identity = ids.get(localId);
    if (identity === undefined) continue;
    ids.set(localId, replacement);
    if (pieceIdentities.minted.delete(identity)) pieceIdentities.minted.add(replacement);
    if (pieceIdentities.broughtBack.delete(identity)) pieceIdentities.broughtBack.add(replacement);
  }
}

/** How many times a save has been marked in flight: a save sent again tells by it whether it went (saveDocument). */
let saveSendings = 0;

/** Saves of this page's whose answer has not come and that may have landed (lib/unheard-save). */
let unheardSavesKept: UnheardSaves | null = null;

/** Made at first use, not as this module loads: lib/unheard-save can load this
 *  module (through live-document) before it has finished loading itself. */
function unheardSaves(): UnheardSaves {
  unheardSavesKept ??= new UnheardSaves();
  return unheardSavesKept;
}

/** Hooks are present only while in the live room. */
export function setEditorLiveHooks(hooks: EditorLiveHooks | null): void {
  liveHooks = hooks;
}

/** "rebase" while the live client is mounted — connected or reconnecting — so
 *  a 409 during a dropped connection rebases instead of offering a reload
 *  that would discard this person's work. */
export function setEditorConflictPolicy(policy: "report" | "rebase"): void {
  conflictPolicy = policy;
}

/** Whether a pointer gesture owns the open document right now (live
 *  co-editing defers remote writes to the object being dragged). */
export function isEditorGestureActive(): boolean {
  return gestureOwnsCurrentDocument();
}

/** The objects currently yielded to a later remote write (tests, live UI). */
export function editorYieldedIds(): ReadonlySet<string> {
  return yieldedIds;
}

function notifyLocalChange(before: readonly EditorObject[], after: readonly EditorObject[]): void {
  if (before === after) return;
  if (yieldedIds.size > 0) {
    const prior = new Map(before.map((object) => [object.id, object]));
    for (const object of after) {
      // Changed, not merely made anew: the scene hands every piece back rebuilt on each frame of a drag.
      const was = prior.get(object.id);
      if (was === object || (was !== undefined && sameObjectState(was, object))) continue;
      // Re-edited by this person: it is theirs again (their write is later). So
      // is a row a piece of theirs stands for until it takes the row's id
      // (yieldObjectsToRemote).
      const row = yieldedIds.has(object.id) ? object.id : identities().get(object.id);
      if (row !== undefined && yieldedIds.has(row)) {
        yieldedIds.delete(row);
        changedOverColleague.add(row);
      }
    }
  }
  liveHooks?.onLocalChange(before, after);
}

/**
 * Pieces this person changed after a colleague's live change to them: theirs
 * is the later change wherever it ends, back where the confirmed copy has the
 * piece included, so a merge counts it as touched (rebaseOntoServer). Only
 * such pieces: an edit put back over a change the person never saw is no
 * change. Forgotten when the colleague changes the piece live again, when a
 * copy of the server's holds the piece as the person has it, and with the
 * configuration session.
 */
const changedOverColleague = new Set<string>();

/** The live room: this person's edit replaced a colleague's live change to these pieces on screen. */
export function noteChangedOverColleague(ids: Iterable<string>): void {
  for (const id of ids) changedOverColleague.add(id);
}

/** The live room: a colleague changed these pieces live again, after this person. */
export function forgetChangedOverColleague(ids: Iterable<string>): void {
  for (const id of ids) changedOverColleague.delete(id);
}

/** Forgets each piece the confirmed copy now holds as the person has it, or that is gone from the document. */
function settleChangedOverColleague(): void {
  if (changedOverColleague.size === 0) return;
  const s = useEditorStore.getState();
  const confirmed = new Map(s.baseObjects.map((object) => [object.id, object]));
  const present = new Map(s.objects.map((object) => [object.id, object]));
  for (const id of [...changedOverColleague]) {
    const mine = present.get(id);
    const row = confirmed.get(id);
    if (mine === undefined || (row !== undefined && sameObjectState(row, mine))) changedOverColleague.delete(id);
  }
}

/** Keep yielded objects equal to the server's copy. */
function snapYieldedToBase(objects: readonly EditorObject[], base: readonly EditorObject[]): readonly EditorObject[] {
  if (yieldedIds.size === 0) return objects;
  const baseById = new Map(base.map((object) => [object.id, object]));
  const next: EditorObject[] = [];
  for (const object of objects) {
    if (!yieldedIds.has(object.id)) {
      next.push(object);
      continue;
    }
    const confirmed = baseById.get(object.id);
    if (confirmed !== undefined) next.push(confirmed);
  }
  return next;
}

let localIdCounter = 0;

// Auto-save is owned by EditorBridge — no internal debounce needed here.

// Punch list #18: cap on the `omnitwin_my_configs` audit log to prevent
// unbounded localStorage growth. 50 entries × ~80 bytes = ~4 KB total,
// safely under the 5 MB localStorage budget and large enough to cover a
// power user's recent history. FIFO eviction keeps the most recent entries.
const MAX_TRACKED_CONFIGS = 50;
const TRACKED_CONFIGS_KEY = "omnitwin_my_configs";

// ---------------------------------------------------------------------------
// History wiring — interaction epochs, selection capture, undo labels
// ---------------------------------------------------------------------------

/**
 * Pause (ms) after which consecutive continuous edits stop coalescing.
 * Drag frames arrive every ~16 ms, so a drag always stays one entry;
 * nudges separated by more than this become separate undo steps.
 */
const HISTORY_COALESCE_WINDOW_MS = 800;

const EDITOR_HISTORY_IDS: HistoryIdAdapter = {
  makeLocalId: generatePlacedId,
  isLocalId: (id) => id.startsWith("local-"),
};

/**
 * The ids for a step back or forward. A row the confirmed document still
 * holds has been removed by no save, so the step returns the row itself, with
 * whatever note the server keeps on it (lib/editor-history isStored). While a
 * save is in flight that save may be the one removing the row, so every
 * returned row is healed, as before; so is a row a save left out whose answer
 * never came, which may have removed it. A healed row goes as new under its
 * own id (comeBackAsNew), so the API stores it again or rewrites it.
 */
function historyIdsFor(state: Pick<EditorState, "baseObjects" | "isSaving" | "configId" | "configRevision">): HistoryIdAdapter {
  if (state.isSaving) return EDITOR_HISTORY_IDS;
  const mayBeGone = removedBy(unheardSaves().heldAt(configurationSession, state.configId, state.configRevision));
  const stored = new Set(state.baseObjects.map((object) => object.id).filter((id) => !mayBeGone.has(id)));
  return { ...EDITOR_HISTORY_IDS, isStored: (id) => stored.has(id) };
}

/**
 * Rows brought back under a fresh local id, by a step back or forward or by
 * "Keep mine": each goes as new under its own id. So two people who each bring
 * the same removed piece back store that one row, and it stands once. Each is
 * marked as put back (putBackMarks), with the mark it has if that is still to
 * be stored. `returned`: the document a step left,
 * which holds each just as it came back, their unsaved work from before they
 * took it away included; a version kept whole is its person's choice, and
 * gives way to nothing.
 */
function comeBackAsNew(healed: ReadonlyMap<string, string>, returned: readonly EditorObject[] = []): void {
  const cameBack = new Map(returned.map((object) => [object.id, object]));
  const confirmed = new Map(useEditorStore.getState().baseObjects.map((row) => [row.id, row]));
  for (const [original, copy] of healed) {
    const untouched = cameBack.get(copy);
    healedCopies.set(original, copy);
    identities().set(copy, original);
    pieceIdentities.broughtBack.add(original);
    markPutBack(copy, untouched === undefined ? {} : {
      untouched, unsaved: unsavedFields(untouched, confirmed.get(original) ?? lastConfirmed.get(original)),
    }, putBackMarks.get(copy)?.mark);
  }
}

/** These pieces go on as new, under fresh local ids (by id): the words being typed for one and the selection follow it. */
function goOnAsNew(rekeyed: ReadonlyMap<string, string>): void {
  recordRenames(rekeyed);
  comeBackAsNew(rekeyed);
  const selection = useSelectionStore.getState();
  if ([...selection.selectedIds].some((id) => rekeyed.has(id))) {
    selection.selectMultiple([...selection.selectedIds].map((id) => rekeyed.get(id) ?? id));
  }
}

/**
 * The tables put back here and worked on since, their marks not stored yet,
 * that a copy being taken in lacks: somebody who had not read that they were
 * back took them away. Each goes again as new, under its mark, as a piece
 * "Keep mine" keeps does, with the work on it and its undo steps. One nothing
 * else was done to goes with the removal, as any piece does.
 */
function workedOnPutBacksGoAgain(copy: readonly EditorObject[]): void {
  const s = useEditorStore.getState();
  const inCopy = new Set(copy.map((row) => row.id));
  const rekeyed = new Map(s.objects
    .filter((piece) => !inCopy.has(piece.id) && !EDITOR_HISTORY_IDS.isLocalId(piece.id) && workedOnSincePutBack(piece, s.baseObjects))
    .map((piece) => [piece.id, `local-${String(++localIdCounter)}`]));
  if (rekeyed.size === 0) return;
  goOnAsNew(rekeyed);
  useEditorStore.setState({
    objects: s.objects.map((piece) => (rekeyed.has(piece.id) ? { ...piece, id: rekeyed.get(piece.id) ?? piece.id } : piece)),
    history: remapHistoryIds(s.history, rekeyed),
    selectedObjectId: s.selectedObjectId === null ? null : rekeyed.get(s.selectedObjectId) ?? s.selectedObjectId,
  });
}

/** A step back or forward, and the rows it came to put back that stand already (landedOnStandingReplacements). */
interface LandedStep extends HistoryStep<EditorObject> {
  readonly landedOn: ReadonlySet<string>;
}

/**
 * A row a step back or forward returned under a fresh local id whose
 * replacement already stands in the document: another page of this layout
 * brought the same piece back after its id was taken elsewhere, under the
 * identity every page takes (lib/unheard-save replacementsOf). The step never
 * puts a second one beside that row. Nor does it put the person's older place,
 * note and dressing over it: the row stays as whoever put it back has it, and
 * every step forgets its part in the piece, as for any piece someone else
 * changed, or a step forward would take their table away and the next step
 * back return the old copy of it. The person has put the table back all the
 * same, so the row is marked for it (putBackMarks). So it is for any piece the
 * step returns where one already stands on the screen: under the row it was
 * healed from, under its identity, or under its own id, returned as the row
 * itself beside the one a copy has put there. No id ever stands twice.
 */
function landedOnStandingReplacements(
  step: HistoryStep<EditorObject>,
  before: readonly EditorObject[],
  configId: string | null,
): LandedStep {
  if (configId === null) return { ...step, landedOn: new Set() };
  const standing = new Set(step.objects.map((object) => object.id));
  const onto = new Map<string, string>();
  for (const [original, copy] of step.healed) {
    const row = [original, ...replacementsOf(original, configId)].find((id) => standing.has(id));
    if (row !== undefined) onto.set(copy, row);
  }
  // So too a piece the step returns under its own local id whose identity, or
  // a replacement of it, stands as a row again: a colleague brought that row
  // back meanwhile (lib/unheard-save ownPiecesIn reads such an identity for
  // nothing). Never a second table beside it, nor a save naming it twice.
  const was = new Set(before.map((object) => object.id));
  const ids = identities();
  for (const object of step.objects) {
    if (was.has(object.id) || !EDITOR_HISTORY_IDS.isLocalId(object.id)) continue;
    const identity = ids.get(object.id);
    const row = identity === undefined ? undefined : [identity, ...replacementsOf(identity, configId)].find((id) => standing.has(id));
    if (row !== undefined) onto.set(object.id, row);
  }
  // And a row the step returns as itself while one of that id stands on the screen already (a copy has put it there
  // since the step was made): the one on the screen stays as it stands, the one the step brought goes.
  const onScreen = new Map(before.map((object) => [object.id, object]));
  const met = new Set<string>();
  const twice = new Set<string>();
  for (const object of step.objects) {
    if (met.has(object.id) && onScreen.has(object.id)) twice.add(object.id);
    met.add(object.id);
  }
  const stays = new Map([...twice].map((id): [string, EditorObject | undefined] => [
    id, step.objects.find((object) => object === onScreen.get(id)) ?? step.objects.find((object) => object.id === id),
  ]));
  const copies = new Set([...onto.keys(), ...twice]);
  return {
    ...step,
    objects: step.objects.filter((object) => (twice.has(object.id) ? object === stays.get(object.id) : !copies.has(object.id))),
    history: forgetHistoryIds(step.history, copies),
    selection: step.selection.map((id) => onto.get(id) ?? id),
    healed: new Map([...step.healed].filter(([, copy]) => !copies.has(copy))),
    landedOn: new Set([...onto.values(), ...twice]),
  };
}

/** The pieces a step back or forward put back go on from here: as new under their own ids, or as the rows that stand for them. */
function putBackBy(step: LandedStep): void {
  comeBackAsNew(step.healed, step.objects);
  for (const row of step.landedOn) markPutBack(row);
}

// G4 Slice 1: every sealed gesture ALSO lands in the append-only action log
// (fire-and-forget — the undo timeline itself is unchanged). Actor/surface
// stamping is shared with the direct-surface seams via plannerActionContext.
const actionEmitter = createActionEmitter<EditorObject>({
  emit: (action) => { useActionLogStore.getState().append(action); },
  context: plannerActionContext,
});

/**
 * The action-log config boundary: gesture seqs restart at 1 on a fresh
 * (empty) timeline, so the emitter's seal cursor must reset together with
 * the log's configuration scope. One entry point keeps the two in lockstep
 * (loadConfiguration uses it; store-level tests mimic the boundary with it).
 */
export function beginActionLogForConfig(configId: string): void {
  activeHistoryGesture = null;
  interactionEpoch++;
  actionEmitter.reset();
  useActionLogStore.getState().beginLog(configId);
}

/** Fire-and-forget flush of the log's unsent tail to the API (G4 slice 3).
 *  flushActionLog snapshots the store synchronously, swallows failures, and
 *  drops late acks after a config switch — safe on every boundary. */
function flushActionLogToServer(revision: number): void {
  void flushActionLog({ revision, post: postActionBatch });
}

/**
 * The person whose changes these are has gone from this page, or another has
 * come: the change record lets go of what it holds for them. The entries set
 * aside are whole actions, with any note a person wrote in them, and a failed
 * upload waiting to be tried again would go out in the next person's session.
 */
function letChangeRecordGo(): void {
  useActionLogStore.getState().forgetSetAside();
  endActionLogRetries();
}

let interactionEpoch = 0;
let lastRecordAt = Number.NEGATIVE_INFINITY;
let autosaveRequester: (() => void) | null = null;
let activeHistoryGesture: {
  readonly token: symbol;
  readonly epoch: number;
  readonly configId: string | null;
  readonly spaceId: string | null;
  readonly venueId: string | null;
  readonly session: number;
  readonly objectIds: ReadonlyMap<string, string>;
} | null = null;

function gestureOwnsCurrentDocument(): boolean {
  const current = useEditorStore.getState();
  return activeHistoryGesture !== null
    && activeHistoryGesture.session === configurationSession
    && activeHistoryGesture.configId === current.configId
    && activeHistoryGesture.spaceId === current.spaceId
    && activeHistoryGesture.venueId === current.venueId;
}

/** A save was asked for while no bridge was listening (the load that
 *  restores kept work finishes before the planner, and its bridge, shows). */
let autosaveWaiting = false;

/**
 * Register the auto-save scheduler (owned by EditorBridge) so undo/redo
 * can request a debounced save without the store importing the bridge. A
 * request made while none was registered is handed to the next one.
 */
export function setEditorAutosaveRequester(requester: (() => void) | null): void {
  autosaveRequester = requester;
  if (requester !== null && autosaveWaiting) {
    autosaveWaiting = false;
    requester();
  }
}

/** Ask the bridge for the debounced save, now or as soon as one is listening. */
function requestAutosave(): void {
  if (autosaveRequester === null) autosaveWaiting = true;
  else autosaveRequester();
}

function currentEpoch(): number {
  if (gestureOwnsCurrentDocument() && activeHistoryGesture !== null) return activeHistoryGesture.epoch;
  activeHistoryGesture = null;
  const nowMs = Date.now();
  if (nowMs - lastRecordAt > HISTORY_COALESCE_WINDOW_MS) {
    interactionEpoch++;
  }
  lastRecordAt = nowMs;
  return interactionEpoch;
}

/**
 * The ids undo should re-select to put the user back where they were.
 * The 3D scene tracks multi-selection in the selection store; the 2D
 * blueprint tracks a single id on this store — prefer the richer one.
 */
function captureSelection(selectedObjectId: string | null): readonly string[] {
  const selected = useSelectionStore.getState().selectedIds;
  if (selected.size > 0) {
    return [...selected];
  }
  return selectedObjectId === null ? [] : [selectedObjectId];
}

const POSITION_KEYS: ReadonlySet<string> = new Set(["positionX", "positionY", "positionZ"]);
const ROTATION_KEYS: ReadonlySet<string> = new Set(["rotationX", "rotationY", "rotationZ"]);
const CLOTH_KEYS: ReadonlySet<string> = new Set(["clothed", "clothStyle"]);

function catalogueName(object: EditorObject): string {
  return getCatalogueItem(object.assetDefinitionId)?.name ?? "item";
}

function countNoun(verb: string, count: number): string {
  return count === 1 ? `${verb} item` : `${verb} ${String(count)} items`;
}

function describeUpdates(updated: readonly ObjectFieldPatch<EditorObject>[]): string {
  const keys = new Set<string>();
  for (const patch of updated) {
    for (const key of Object.keys(patch.after)) {
      keys.add(key);
    }
  }
  const within = (...sets: readonly ReadonlySet<string>[]): boolean =>
    [...keys].every((key) => sets.some((candidate) => candidate.has(key)));
  const count = updated.length;
  if (within(POSITION_KEYS)) return countNoun("Move", count);
  if (within(ROTATION_KEYS)) return countNoun("Rotate", count);
  if (within(POSITION_KEYS, ROTATION_KEYS)) return countNoun("Move", count);
  if (keys.size === 1) {
    if (keys.has("scale")) return countNoun("Resize", count);
    if (keys.has("notes")) return "Edit note";
    if (keys.has("label")) return countNoun("Rename", count);
    if (keys.has("tableSetting")) return "Change table setting";
    if (keys.has("groupId")) return "Update grouping";
  }
  if (within(CLOTH_KEYS)) return "Change tablecloth";
  return countNoun("Edit", count);
}

/** Human-readable label for an undo entry, derived from its delta. */
function describeDelta(delta: HistoryDelta<EditorObject>): string {
  const adds = delta.added.length;
  const removes = delta.removed.length;
  const updates = delta.updated.length;
  const firstAdded = delta.added[0];
  if (adds > 0 && removes === 0 && updates === 0) {
    return adds === 1 && firstAdded !== undefined
      ? `Place ${catalogueName(firstAdded.object)}`
      : `Place ${String(adds)} items`;
  }
  const firstRemoved = delta.removed[0];
  if (removes > 0 && adds === 0 && updates === 0) {
    return removes === 1 && firstRemoved !== undefined
      ? `Delete ${catalogueName(firstRemoved.object)}`
      : `Delete ${String(removes)} items`;
  }
  if (updates > 0 && adds === 0 && removes === 0) {
    return describeUpdates(delta.updated);
  }
  return "Rearrange items";
}

/** These pieces as the undo timeline keeps them: without the marks of their put-backs, so no step returns an old one. */
function withoutPutBackMarks(objects: readonly EditorObject[]): readonly EditorObject[] {
  return objects.map((object) => (object.putBackAs === undefined ? object : { ...object, putBackAs: undefined }));
}

/**
 * Record a document change against the timeline, or return null when the
 * change is a no-op. Selection is captured live so undo can restore it.
 */
function recordedHistory(
  history: EditorHistory<EditorObject>,
  selectedObjectId: string | null,
  from: readonly EditorObject[],
  to: readonly EditorObject[],
  selectionAfter?: readonly string[],
): EditorHistory<EditorObject> | null {
  const before = withoutPutBackMarks(from);
  const after = withoutPutBackMarks(to);
  const delta = diffObjects(before, after);
  if (delta === null) {
    return null;
  }
  const selection = captureSelection(selectedObjectId);
  const next = recordChange(history, {
    before,
    after,
    label: describeDelta(delta),
    epoch: currentEpoch(),
    coalesceGesture: activeHistoryGesture !== null,
    selectionBefore: selection,
    selectionAfter: selectionAfter ?? selection,
  });
  noteWorkedOn();
  // G4: an append over the previous top seals that gesture into the log.
  actionEmitter.afterRecord(history, next);
  return withWayBack(next);
}

function historyStepPatch(step: HistoryStep<EditorObject>): Partial<EditorState> {
  noteWorkedOn();
  return {
    history: step.history,
    objects: step.objects,
    isDirty: true,
    selectedObjectId: step.selection[0] ?? null,
  };
}

/**
 * A step back or forward is refused whole when its result would lack a piece
 * that holds a note this browser is not shown (lib/guest-plan-notes): the
 * piece would be gone, and its note with it at the next save. A piece the
 * person placed can come to hold one: the newer version they kept theirs
 * over, or took as already saved, put a note on it, and the history outlives
 * both. The reason is posted in `words`; the document and the history stay as
 * they are, and no step is added.
 */
function stepRefusedForHeldNote(
  state: EditorState,
  result: readonly EditorObject[],
  words: (pieces: readonly ChangedPiece[]) => string,
): boolean {
  const dropped = heldNotePiecesDropped(state, result);
  if (dropped.length === 0) return false;
  const named = heldNoteObjectsNamed(dropped, state.objects);
  postPlacementNotice(words(named), { namesNoPiece: namesNoPiece(named) });
  return true;
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

const INITIAL_STATE: EditorState = {
  configId: null,
  configName: null,
  isTemplate: false,
  spaceId: null,
  venueId: null,
  configRevision: null,
  space: null,
  spaceLoadFailed: false,
  isPublicPreview: false,
  notesIncluded: false,
  objects: [],
  baseObjects: [],
  selectedObjectId: null,
  isDirty: false,
  isSaving: false,
  lastSavedAt: null,
  isLoading: false,
  error: null,
  failedRead: null,
  failedReload: null,
  saveError: null,
  saveErrorCode: null,
  noteClearsRefused: [],
  saveConflict: null,
  putAwayConflict: null,
  pendingChanges: 0,
  savingChanges: null,
  isOnline: readOnlineStatus(),
  keptOnDevice: false,
  reviewStatus: null,
  reviewLockRefused: false,
  lockReason: null,
  scene: null,
  history: emptyHistory<EditorObject>(),
  restoredFromDevice: null,
  leftBehind: null,
};

/** What every failed-for-conflict save says (v1 surfaces print it). */
const CONFLICT_SAVE_ERROR = "This layout changed in another tab. Reload the server copy before saving again.";
/** The server's own words for a conflict, for one this client finds itself. */
const SERVER_CONFLICT_MESSAGE = "Layout changed on the server. Reload before saving again.";

/** The planner's address as it is now, for an answer it carries (`?event=wedding`). */
function plannerSearch(): string {
  return typeof window === "undefined" ? "" : window.location.search;
}
/** "Keep mine" could not read the version it would save over. */
const KEEP_MINE_UNREAD_ERROR = "The newer version could not be read, so nothing was saved. Try again.";
/** "Show their version" could not read it. */
const SHOW_THEIRS_UNREAD_ERROR = "The newer version could not be read, so yours is still open. Try again.";
/** Their version is open: what the receipt beside its Undo says. */
const THEIRS_OPEN_LINE = "The newer version is open. Undo brings yours back.";
/** The undo label of the newer version a person chose to look at. */
const SHOW_THEIRS_LABEL = "Show the newer version";
/** Undo would leave the newer version with a change to it on its way, or not saved. */
const WAY_BACK_WAITS_LINE = "Nothing was undone: your last change to the newer version is not saved yet. Undo again once it is.";

// A configuration ID alone cannot own an async result: A → B → A opens a
// different editing session for A. Loads compete by request; saves/room reads
// belong to the last committed session. A failed load leaves that session live.
let configurationLoadRequest = 0;
let configurationSession = 0;

// The /plan bootstrap reads tracked drafts through the public endpoint, then
// opens the one it chose — whose load would request that same row again at
// once. It hands the response over instead: only to a public load (the
// endpoint that load would call) of that configuration, and only to the very
// next load, which consumes or discards it.
const publicConfigurationHandoff = createOneShotHandoff<configApi.Configuration>(5_000);

/** Give the next public load of this configuration the row the bootstrap already read. */
export function handOffPublicConfiguration(config: configApi.Configuration): void {
  if (config.isPublicPreview) publicConfigurationHandoff.offer(config.id, config);
}

// The bootstrap knows the room before its draft is created or opened, so it
// requests the room then; the commit's loadSpace joins that request.
const plannerSpaceHandoff = createOneShotHandoff<Promise<Space>>(10_000);

/** Start the room read the next loadSpace for it will use. */
export function prefetchPlannerSpace(venueId: string, spaceId: string): void {
  const request = spacesApi.getSpace(venueId, spaceId);
  // Never unhandled; loadSpace makes its own request if this one failed.
  request.catch(() => undefined);
  plannerSpaceHandoff.offer(`${venueId}/${spaceId}`, request);
}

export interface EditorSession {
  readonly configId: string | null;
  readonly generation: number;
}

/** Read-only ownership for async editor callers; survives neither reload nor A → B → A. */
export function captureEditorSession(): EditorSession {
  return { configId: useEditorStore.getState().configId, generation: configurationSession };
}

export function isCurrentEditorSession(session: EditorSession): boolean {
  return session.generation === configurationSession && session.configId === useEditorStore.getState().configId;
}

// ---------------------------------------------------------------------------
// Save facts derived on every write: one pass inside `set` (and the store's
// external setState), so no subscriber ever sees a state whose count, device
// copy or lock reason belongs to the previous document.
// ---------------------------------------------------------------------------

/** The newer server version a reported conflict was summarised from; kept
 *  for "Keep mine", which saves over exactly that revision, and for "Show
 *  their version" when it cannot be read again. */
interface ConflictServerCopy {
  readonly session: number;
  readonly configId: string;
  readonly revision: number;
  readonly objects: readonly EditorObject[];
  readonly config: configApi.Configuration;
}

let conflictServerCopy: ConflictServerCopy | null = null;

/** A choice between versions is being carried out (reading theirs, or saving mine over it): one at a time. */
let settlingConflict = false;

/** The open plan the signed-in routes were asked to read again, and for whom: once each (readAgainForSignedInRoutes). */
let signedInReadAsked: string | null = null;

/** Nothing on this page waits to be saved, a version set aside included, and no save or conflict is under way. */
function nothingUnsaved(state: EditorState): boolean {
  return !state.isDirty && !state.isSaving && state.saveConflict === null && setAsideFor(state) === null;
}

/** The sign-in another tab ended (forgetting its drafts): while this tab still
 *  holds that very sign-in, it keeps nothing of theirs on this device. A new
 *  sign-in is a new user object (ClerkAuthBridge), so it keeps work again. */
let signedOutUser: AuthUser | null = null;

function signedOutHere(): boolean {
  const user = useAuthStore.getState().user;
  return user !== null && user === signedOutUser;
}

/** Whose unsaved work this device would keep: the signed-in person, else a guest. */
function draftOwner(): string | null {
  return useAuthStore.getState().user?.id ?? null;
}

const DRAFT_FIELDS = [
  "configId", "spaceId", "venueId", "configRevision", "isPublicPreview", "notesIncluded", "objects", "baseObjects", "isDirty",
] as const satisfies readonly (keyof EditorState)[];

/** The version set aside that this device's copy is of; null while the copy is of the open document, or there is none. */
let copyHereIsOf: SetAsideVersion | null = null;

/** The open document's work as it was last kept here, and when it came to stand so: kept again as it is, it says the same time. */
let openKept: { readonly objects: readonly EditorObject[]; readonly atMs: number } | null = null;

/** Keeps the person's unsaved work on this device, and says whether all of it on this page is then here. */
function keepWorkOnDevice(state: EditorState): boolean {
  copyHereIsOf = null;
  if (signedOutHere()) return false;
  // While the newer version is only looked at, the work to keep is the person's own, set aside for it.
  const waiting = versionsWaiting(state);
  const aside = waiting.at(-1) ?? null;
  if (aside === null && openKept?.objects !== state.objects) openKept = { objects: state.objects, atMs: Date.now() };
  const { configRevision, objects, baseObjects, isDirty, notesIncluded } = aside?.document ?? state;
  // "Keep mine" puts the work over the newer version before its save goes, and one that does not go through leaves it
  // there with nothing chosen. Kept under that version's number, the work would open as if the choice had been made, and
  // be saved over it with nobody asked. So while the choice stands the copy names the version it is asked from.
  const clash = aside?.conflict ?? state.saveConflict;
  const copy: PersistAnonymousPlannerDraftInput = {
    configId: state.configId,
    spaceId: state.spaceId,
    venueId: state.venueId,
    configRevision: clash === null ? configRevision : clash.expectedRevision,
    isPublicPreview: state.isPublicPreview,
    objects,
    baseObjects,
    isDirty,
    ownerUserId: draftOwner(),
    writerPageId: plannerPageId(),
    // The copy says what it was read with, so restoring it elsewhere cannot
    // pass a document read without the plan's notes off as the whole of them.
    notesIncluded,
    identities: aside?.books.pieces.ids ?? identities(),
    putBacks: aside?.books.putBacks ?? putBackMarks,
    editedAtMs: aside?.editedAtMs ?? openKept?.atMs,
  };
  const written = persistAnonymousPlannerDraft(copy);
  if (written) copyHereIsOf = aside;
  // With no room for it, what is still here may be of changes to the newer version that have been taken back since: opened
  // again, they would come back and be saved with nobody asked. An earlier copy of this same version stays.
  else if (aside !== null && plannerDraftKeptFrom(state.configId, draftOwner()) !== copy.configRevision) persistAnonymousPlannerDraft({ ...copy, isDirty: false });
  return written && inOneCopy(state, waiting);
}

/**
 * The copy here holds one version. With unsaved work in another as well (a change on the newer version that had saved, and
 * was then undone), that other is on this page alone, and the page must not call its work kept.
 */
function inOneCopy(state: Pick<EditorState, "isDirty" | "baseObjects" | "objects">, waiting: readonly SetAsideVersion[]): boolean {
  return waiting.length === 0 || (waiting.length === 1 && !holdsUnsavedWork(state));
}

/**
 * Something in this document is unsaved. It can be marked so with nothing in it, as after a table lifted and returned.
 * Told by id: a table taken away and brought back goes by another one where a save with no answer may have taken it off
 * the server (historyIdsFor), and is unsaved until the next one lands, though it stands where it stood.
 */
function holdsUnsavedWork(document: Pick<EditorState, "isDirty" | "baseObjects" | "objects">): boolean {
  return document.isDirty && changedBetween(document.baseObjects, document.objects).size > 0;
}

/** The newer version a conflict is against, when this client holds it. */
function heldServerCopy(conflict: EditorSaveConflict, configId: string): ConflictServerCopy | null {
  return conflictServerCopy !== null
    && conflictServerCopy.session === configurationSession
    && conflictServerCopy.configId === configId
    && conflictServerCopy.revision === conflict.currentRevision
    ? conflictServerCopy
    : null;
}

/**
 * The newer version as the open document may take it. A document read without
 * a guest plan's notes (lib/guest-plan-notes) stays one, whoever reads now:
 * with that read's notes on record as confirmed here, its next save would name
 * each of them as one the person took off, and clear it.
 */
function asThisDocumentReads(state: Pick<EditorState, "isPublicPreview" | "notesIncluded">, newer: readonly EditorObject[]): readonly EditorObject[] {
  return state.isPublicPreview && !state.notesIncluded ? withNotesHeld(newer) : newer;
}

/** What this page keeps of the open document besides the document itself: each is explained where it is declared. */
interface DocumentBooks {
  readonly yielded: ReadonlySet<string>;
  readonly changedOver: ReadonlySet<string>;
  readonly healed: ReadonlyMap<string, string>;
  readonly putBacks: ReadonlyMap<string, PutBack>;
  readonly confirmedOnce: ReadonlyMap<string, EditorObject>;
  readonly pieces: typeof pieceIdentities;
  readonly renamed: typeof renamedPieces;
  readonly unheard: UnheardSaves | null;
}

/** The books of the open document, as they stand. */
function booksNow(): DocumentBooks {
  identities();
  return {
    yielded: new Set(yieldedIds), changedOver: new Set(changedOverColleague), healed: new Map(healedCopies),
    putBacks: new Map(putBackMarks), confirmedOnce: new Map(lastConfirmed),
    pieces: pieceIdentities, renamed: renamedPieces, unheard: unheardSavesKept,
  };
}

/**
 * Another document takes the open one's place: these are its books from now
 * on, empty ones for a version not opened here before. The rows it was last
 * confirmed with (lastConfirmed) follow once it stands, for that change of
 * document is itself noted there.
 */
function openBooks(books: DocumentBooks | null): void {
  yieldedIds.clear();
  for (const id of books?.yielded ?? []) yieldedIds.add(id);
  changedOverColleague.clear();
  for (const id of books?.changedOver ?? []) changedOverColleague.add(id);
  healedCopies.clear();
  for (const [id, copy] of books?.healed ?? []) healedCopies.set(id, copy);
  putBackMarks.clear();
  for (const [id, putBack] of books?.putBacks ?? []) putBackMarks.set(id, putBack);
  pieceIdentities = books?.pieces ?? { session: configurationSession, ids: new Map(), minted: new Set(), broughtBack: new Set() };
  renamedPieces = books?.renamed ?? { session: configurationSession, ids: new Map() };
  unheardSavesKept = books?.unheard ?? null;
}

/**
 * The person's own version while the newer one they asked to look at is open
 * in its place ("Show their version"): the document as they left it, unsaved,
 * the choice they had between the two, and all this page kept about it. One
 * Undo brings the whole of it back (bringBackOwnVersion). It is not a step of
 * edits to replay: a colleague's change to the newer version would take parts
 * out of such a step, and undone it would be sent over theirs with nobody
 * asked. The step on the newer version's timeline only marks the place.
 */
interface SetAsideVersion {
  readonly session: number;
  readonly configId: string;
  readonly step: HistoryEntry<EditorObject>;
  readonly document: Pick<EditorState, "objects" | "baseObjects" | "configRevision" | "notesIncluded" | "isDirty" | "history" | "noteClearsRefused">;
  /** Something in it is unsaved (holdsUnsavedWork). */
  readonly holdsWork: boolean;
  /** When the person last changed it, as this device's copy of it says, however often that copy is written again. */
  readonly editedAtMs: number;
  readonly conflict: EditorSaveConflict;
  readonly serverCopy: ConflictServerCopy;
  readonly books: DocumentBooks;
  /** The version set aside already, when this one was itself being looked at: a newer one came meanwhile. */
  readonly before: SetAsideVersion | null;
  /** The newer version with nothing of this person's in it: as it was opened over this one, and with each save of a colleague's taken in since (withTheirSave). */
  opened: readonly EditorObject[];
  /**
   * The person has changed what was opened over this one, and it does not stand as it was opened again: this device keeps
   * that work now, and this one is on this page alone.
   */
  workedOn: boolean;
  /** Steps made on the newer version have left its timeline, so Undo comes here with changes of theirs still standing. */
  stepsGone: boolean;
}

let setAside: SetAsideVersion | null = null;

/** The version set aside for the open document, or null. */
function setAsideFor(state: Pick<EditorState, "configId">): SetAsideVersion | null {
  return setAside !== null && setAside.session === configurationSession && setAside.configId === state.configId ? setAside : null;
}

/**
 * The versions set aside whose unsaved work waits, the newest first: each one everything opened over which has only been
 * looked at, or stands as it was opened. One the person changed nothing on is passed over, whether a save of it was
 * refused or they kept it over a newer one still: it holds no work of theirs, and hides none.
 */
function versionsWaiting(state: Pick<EditorState, "configId">): readonly SetAsideVersion[] {
  const waiting: SetAsideVersion[] = [];
  for (let aside = setAsideFor(state); aside !== null && !aside.workedOn; aside = aside.before) if (aside.holdsWork) waiting.push(aside);
  return waiting;
}

/** Of those, the one this device keeps: the one they worked on first. Null once they change what is open. */
function ownVersionWaiting(state: Pick<EditorState, "configId">): SetAsideVersion | null {
  return versionsWaiting(state).at(-1) ?? null;
}

/**
 * What was opened over the version set aside stands with no work of the person's in it: every step on it is undone, or it
 * is what was opened again. A table lifted and returned to its place comes to this (a second finger landed, or the browser
 * took the touch away), and so does a move undone or walked back with the keys. Compared as a save would: a returned piece
 * can differ in the last bits of a number. It makes no difference whether a save has taken such a move meanwhile: this
 * device keeps one version, and the one set aside holds more than a move to be taken back once again. What was taken
 * back is then unsaved on this page alone, and the page says so (inOneCopy) until a save has it.
 */
function standsAsOpened(aside: SetAsideVersion, state: Pick<EditorState, "objects" | "history">): boolean {
  return (!aside.stepsGone && state.history.past.at(-1)?.seq === aside.step.seq)
    || standTheSame(aside.opened, state.objects);
}

/**
 * The version opened, once a colleague's save is taken into it: what that save changed as the save has it, and the rest as
 * it was. So the person's work is told from the colleague's however often they save. A table the person moved and the
 * colleague then moved, or took away, is as the colleague has it; one the colleague placed and the person took away is
 * the person's work.
 */
function withTheirSave(opened: readonly EditorObject[], base: readonly EditorObject[], server: readonly EditorObject[]): readonly EditorObject[] {
  const changed = changedBetween(base, server);
  if (changed.size === 0) return opened;
  const rows = new Map(server.map((row) => [row.id, row]));
  const inBase = new Set(base.map((row) => row.id));
  const inOpened = new Set(opened.map((piece) => piece.id));
  const stands = opened.flatMap((piece) => {
    if (!changed.has(piece.id)) return [piece];
    const row = rows.get(piece.id);
    return row === undefined ? [] : [row];
  });
  return [...stands, ...server.filter((row) => !inBase.has(row.id) && !inOpened.has(row.id))];
}

/** The same pieces stand in the same places, whatever ids they go by: keeping one a colleague has taken away gives it a new one. */
function standTheSame(before: readonly EditorObject[], after: readonly EditorObject[]): boolean {
  if (before.length !== after.length) return false;
  const left = [...after];
  return before.every((piece) => {
    const at = left.findIndex((other) => sameObjectState(piece, other));
    if (at !== -1) left.splice(at, 1);
    return at !== -1;
  });
}

/** Work done on a newer version, a step taken back or forward again included, is the work this device keeps from then on, unless it comes to nothing (standsAsOpened). */
function noteWorkedOn(): void {
  const aside = setAsideFor(useEditorStore.getState());
  if (aside !== null) aside.workedOn = true;
}

/** That version is on this device already, as it was when the person last changed it. */
function waitingCopyStands(state: Pick<EditorState, "configId">): boolean {
  return copyHereIsOf !== null && copyHereIsOf === ownVersionWaiting(state);
}

/** Unsaved work of the person's on this page: the open document's, or their own version while they only look at the newer one. */
export function hasUnsavedWork(state: Pick<EditorState, "configId" | "isDirty">): boolean {
  return state.isDirty || ownVersionWaiting(state) !== null;
}

/**
 * This timeline with the step back to the version set aside at its foot. The
 * limits on a timeline drop its oldest steps, and a save whose answer cannot
 * be matched empties it: neither may take the person's own version with it.
 */
function withWayBack(history: EditorHistory<EditorObject>): EditorHistory<EditorObject> {
  const aside = setAsideFor(useEditorStore.getState());
  if (aside === null || history.past[0]?.seq === aside.step.seq) return history;
  aside.stepsGone = true;
  return { past: [aside.step, ...history.past], future: history.future };
}

/** A colleague's change took these steps, or parts of them, off the timeline: the same holds of Undo and the version set aside. */
function noteStepsTaken(before: EditorHistory<EditorObject>, after: EditorHistory<EditorObject>): void {
  const aside = setAsideFor(useEditorStore.getState());
  if (aside !== null && before.past.some((entry, index) => after.past[index] !== entry)) aside.stepsGone = true;
}

/** What a clash says of a newer version that Trades Hall Studio saved. */
function whereSaved(newer: Pick<configApi.Configuration, "openIn">): Pick<EditorSaveConflict, "savedInStudio"> {
  return newer.openIn === "studio" ? { savedInStudio: true } : {};
}

/**
 * The same conflict, now against a version the server moved on to while the
 * person was choosing. Who made it and when belonged to the earlier version,
 * so they become unknown; what changed is read afresh against `base`.
 */
function againstNewerVersion(
  conflict: EditorSaveConflict,
  revision: number,
  base: readonly EditorObject[],
  theirs: readonly EditorObject[],
  read: Pick<configApi.Configuration, "openIn"> = {},
): EditorSaveConflict {
  return {
    ...conflict,
    ...whereSaved(read),
    currentRevision: revision,
    changedBy: null,
    changedAt: null,
    byYou: false,
    theirChange: summariseLayoutChange(base, theirs),
  };
}

/**
 * Undo of "Show their version": the person's own version is open again just as
 * they left it, unsaved, with its timeline and all this page kept about it,
 * and so is the choice between the two. Nothing is saved or told to the live
 * room: only "Keep mine" puts it over the newer version. What the newer one
 * has become meanwhile, by a colleague's save or the person's own, is the
 * version the choice is now against.
 */
function bringBackOwnVersion(aside: SetAsideVersion): void {
  const now = useEditorStore.getState();
  // The answer to a save on its way belongs to the document it left from. And
  // a change no step takes back any more would be gone with nobody asked.
  if (now.isSaving || settlingConflict || (aside.stepsGone && now.isDirty)) {
    postPlacementNotice(WAY_BACK_WAITS_LINE);
    return;
  }
  const { document } = aside;
  let conflict = aside.conflict;
  let copy: ConflictServerCopy | null = aside.serverCopy;
  if (now.saveConflict !== null) {
    // A change to the newer version met a newer one still: the choice is against that.
    copy = heldServerCopy(now.saveConflict, aside.configId);
    conflict = {
      ...now.saveConflict,
      expectedRevision: aside.conflict.expectedRevision,
      theirChange: copy === null ? null : summariseLayoutChange(document.baseObjects, copy.objects),
    };
  } else if (now.configRevision !== null && now.configRevision !== aside.serverCopy.revision) {
    copy = null;
    conflict = againstNewerVersion(aside.conflict, now.configRevision, document.baseObjects, now.baseObjects);
  }
  activeHistoryGesture = null;
  actionEmitter.flush(now.history);
  interactionEpoch += 1;
  setAside = aside.before;
  openKept = { objects: document.objects, atMs: aside.editedAtMs };
  openBooks(aside.books);
  conflictServerCopy = copy;
  useEditorStore.setState({
    ...document,
    saveConflict: conflict,
    putAwayConflict: null,
    saveError: CONFLICT_SAVE_ERROR,
    saveErrorCode: "REVISION_CONFLICT",
    selectedObjectId: null,
    restoredFromDevice: null,
  });
  lastConfirmed.clear();
  for (const [id, row] of aside.books.confirmedOnce) lastConfirmed.set(id, row);
  actionEmitter.resume(document.history);
  useSelectionStore.getState().clearSelection();
}

function lockReasonFor(state: EditorState): EditorLockReason | null {
  if (isLayoutTimelineMutationLocked()) return "phase-preview";
  if (state.reviewLockRefused) return "in-review";
  // The server lets the layout's own venue admin, and a platform admin, edit
  // in every state (canOverrideReviewLock in require-editable-config); another
  // venue's admin who owns the layout waits for its review like any planner.
  const user = useAuthStore.getState().user;
  if (user?.platformRole === "admin" || (user?.role === "admin" && user.venueId !== null && user.venueId === state.venueId)) return null;
  return state.reviewStatus === "submitted" || state.reviewStatus === "under_review" ? "in-review" : null;
}

type DerivedSaveFacts = Pick<EditorState, "pendingChanges" | "savingChanges" | "keptOnDevice" | "lockReason">;

function deriveSaveFacts(previous: EditorStore, next: EditorStore): DerivedSaveFacts {
  const documentChanged = next.objects !== previous.objects || next.baseObjects !== previous.baseObjects;
  const pendingChanges = documentChanged ? changedBetween(next.baseObjects, next.objects).size : next.pendingChanges;
  const savingChanges = !next.isSaving
    ? null
    : !previous.isSaving || next.savingChanges === null ? pendingChanges : next.savingChanges;
  let keptOnDevice = next.keptOnDevice;
  // Their work on the newer version has come to nothing: the version set aside waits again.
  const aside = setAsideFor(next);
  if (documentChanged && aside !== null && aside.workedOn && standsAsOpened(aside, next)) aside.workedOn = false;
  if (DRAFT_FIELDS.some((field) => next[field] !== previous[field])) {
    // A pointer gesture's frames are written once, at its end (endHistoryGesture):
    // until then the copy here is older than the work on screen.
    const deferred = next.isDirty && next.configId === previous.configId && gestureOwnsCurrentDocument();
    // While the person's own version waits, the copy here is of that, written when they last changed it: it stands.
    // A layout that becomes the person's own is kept in another place.
    const standsAsWritten = waitingCopyStands(next) && next.isPublicPreview === previous.isPublicPreview;
    keptOnDevice = standsAsWritten ? inOneCopy(next, versionsWaiting(next)) : deferred ? false : keepWorkOnDevice(next);
  }
  return { pendingChanges, savingChanges, keptOnDevice, lockReason: lockReasonFor(next) };
}

type EditorStoreUpdate = EditorStore | Partial<EditorStore> | ((state: EditorStore) => EditorStore | Partial<EditorStore>);

/** The newest step on the undo timeline: it moves with every change the
 *  person makes, undo and redo included, and stays put through a save. */
function timelineTop(history: EditorHistory<EditorObject>): number {
  return history.past.at(-1)?.seq ?? 0;
}

/**
 * The restore receipt and the note about a layout left behind stay until the
 * person's next change to the open layout. A write that sets either itself
 * (a load) keeps what it set.
 */
function settledNotices(previous: EditorStore, next: EditorStore, patch: Partial<EditorStore>): Partial<EditorState> {
  if (next.restoredFromDevice === null && next.leftBehind === null) return {};
  if (next.configId === null || next.configId !== previous.configId) return {};
  if (timelineTop(next.history) === timelineTop(previous.history)) return {};
  return {
    ...("restoredFromDevice" in patch ? {} : { restoredFromDevice: null }),
    // A refused clear's sentence stands until the person dismisses it (ruling R1(b) on #388).
    ...("leftBehind" in patch || next.leftBehind?.notRemoved !== undefined ? {} : { leftBehind: null }),
  };
}

function withSaveFacts(initializer: StateCreator<EditorStore>): StateCreator<EditorStore> {
  return (rawSet, get, api) => {
    // Merging covers both of zustand's forms: a replace carries every field.
    const setWithFacts = (update: EditorStoreUpdate): void => {
      const previous = get();
      const patch = typeof update === "function" ? update(previous) : update;
      const next: EditorStore = { ...previous, ...patch };
      rawSet({ ...next, ...settledNotices(previous, next, patch), ...deriveSaveFacts(previous, next) }, true);
    };
    api.setState = setWithFacts;
    return initializer(setWithFacts, get, api);
  };
}

function bumpLocalIdsPast(objects: readonly EditorObject[]): void {
  for (const object of objects) {
    const match = /^local-(\d+)$/u.exec(object.id);
    if (match?.[1] !== undefined) localIdCounter = Math.max(localIdCounter, Number(match[1]));
  }
}

/**
 * Whether the signed-in routes answer this person for a public preview. It
 * names no owner, so they admit only the floor at its venue and a platform
 * admin (the API's canAccessResource; claim-new-draft-postgres.test.ts holds
 * the refusal for everyone else).
 */
function signedInRoutesAnswerPreview(venueId: string | null): boolean {
  const user = useAuthStore.getState().user;
  if (user === null) return false;
  if (user.platformRole === "admin") return true;
  return venueId !== null && user.venueId === venueId && hasRole(VENUE_FLOOR_ROLES, user.role);
}

/**
 * Which routes read and save the open layout. One a person owns goes through
 * the signed-in routes. A public preview does so only for those they answer;
 * anyone else, signed in or not, uses the public routes, as the guest who made
 * it does. The choice used to follow the sign-in alone, so a signed-in client's
 * every save to a preview was refused (audit editor-save-1).
 */
function usesSignedInRoutes(
  layout: Pick<EditorState, "isPublicPreview" | "venueId">,
  isAuthenticated: boolean | undefined,
): boolean {
  if (!layout.isPublicPreview) return true;
  return isAuthenticated === true && signedInRoutesAnswerPreview(layout.venueId);
}

/**
 * The read that opens a layout. A signed-in person's goes through the
 * signed-in route, which refuses a public preview to anyone off its venue's
 * floor, and everybody while the sign-in service does not say who they are. A
 * guest could open that preview, so a refused read tries the public route
 * before giving up, and gives the refusal when that has nothing either.
 */
async function readLayoutToOpen(
  configId: string,
  isAuthenticated: boolean | undefined,
  handedOff: configApi.Configuration | null,
): Promise<configApi.Configuration> {
  if (isAuthenticated !== true) return handedOff ?? await configApi.getPublicConfig(configId);
  try {
    return await configApi.getConfig(configId);
  } catch (refusal) {
    if (!(refusal instanceof ApiError) || (refusal.status !== 403 && !senderNotChecked(refusal))) throw refusal;
    try {
      return handedOff ?? await configApi.getPublicConfig(configId);
    } catch {
      throw refusal;
    }
  }
}

/** How long a save clash waits for the server's copy of the layout. */
export const SERVER_COPY_READ_MS = 10_000;

/**
 * The server's current copy of the layout, or null when it cannot be read. An
 * answer that does not come in time is one that cannot be read: the person is
 * told of the clash, and gets the choice back, without it.
 */
async function readServerCopy(configId: string, useAuthPath: boolean): Promise<configApi.Configuration | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A guest plan read without its notes is only ever compared with, and
    // kept over, a copy read the same way (lib/guest-plan-notes.ts).
    const signedIn = useAuthPath && signedInRoutesSuit(useEditorStore.getState());
    const tooLong = new Promise<null>((resolve) => { timer = setTimeout(() => { resolve(null); }, SERVER_COPY_READ_MS); });
    const config = await Promise.race([signedIn ? configApi.getConfig(configId) : configApi.getPublicConfig(configId), tooLong]);
    return config?.id === configId ? config : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The unsaved work this device kept for the layout being opened. */
function draftForLoad(config: configApi.Configuration, isAuthenticated: boolean | undefined): AnonymousPlannerDraft | null {
  const expected = { spaceId: config.spaceId, venueId: config.venueId, baseRevision: config.revision };
  const owner = isAuthenticated === true ? draftOwner() : null;
  const own = owner === null ? null : readAnonymousPlannerDraft(config.id, { ...expected, ownerUserId: owner });
  return own ?? (config.isPublicPreview ? readAnonymousPlannerDraft(config.id, expected) : null);
}

/** Whether this device keeps work on the layout that opening it anywhere else would leave behind. */
function workStaysHere(config: Pick<configApi.Configuration, "id" | "isPublicPreview">): boolean {
  // An access check that failed, or has not been answered, says nothing of who is here.
  const { isLoading, accessStatus } = useAuthStore.getState();
  return plannerDraftIsHere(config, draftOwner(), !isLoading && accessStatus !== "error" && accessStatus !== "pending");
}

/**
 * How long a page that gave its place to Studio waits to be gone. The browser
 * can keep it: asked about words not sent, the person chose to stay, or they
 * pressed Stop. The plan then opens here rather than being said to open for ever.
 */
export const STILL_HERE_MS = 10_000;

/**
 * The draft, unless another open page wrote it: that page's in-progress work
 * is its own to save, so this page opens the server's copy and leaves the
 * draft where it is. Work a closed page left behind (or one the browser cannot
 * vouch for either way) is the person's to pick up here.
 */
async function draftNotHeldElsewhere(draft: AnonymousPlannerDraft | null): Promise<AnonymousPlannerDraft | null> {
  if (draft?.writerPageId === undefined || draft.writerPageId === plannerPageId()) return draft;
  return await isPlannerPageOpen(draft.writerPageId) === true ? null : draft;
}

/**
 * The server's copy holds this kept work as a matter of fact: every piece is
 * there under its own id or the identity it was sent under, as it was kept,
 * and nothing else is (lib/saved-layout-content holdsDocument). A piece never
 * sent cannot be there.
 */
function serverHoldsKept(draft: AnonymousPlannerDraft, stored: readonly EditorObject[]): boolean {
  // A row whose note is kept from this browser says nothing of a note the work had on record.
  const recorded = new Set((plannerDraftBaseObjects(draft) ?? []).filter((piece) => piece.notes !== "").map((piece) => piece.id));
  if (stored.some((row) => row.noteHeld === true && recorded.has(row.id))) return false;
  const sentUnder = new Map(draft.identities ?? []);
  const sent = underSentIds(draft.objects, (id) => (EDITOR_HISTORY_IDS.isLocalId(id) ? sentUnder.get(id) ?? null : id));
  return sent !== null && holdsDocument(stored, sent);
}

export const useEditorStore = create<EditorStore>()(withSaveFacts((set, get) => ({
  ...INITIAL_STATE,

  loadConfiguration: async (configId, isAuthenticated) => {
    const request = ++configurationLoadRequest;
    const askedAt = window.location.pathname;
    // Taken by every load, so a handoff never outlives the load it was for.
    const handedOff = publicConfigurationHandoff.take(configId);
    // The open layout's failed reload stands through another plan's read: only its own read begins it afresh.
    set({ isLoading: true, error: null, failedRead: null, ...(get().configId === configId ? { failedReload: null } : {}) });
    // Another layout is opening in this page (QoL D-X3): the open one's
    // unsaved work goes first, beside the read, for up to 2 s. Its autosave
    // would otherwise wake to find this layout loaded and clean.
    const leaving = get().configId;
    const outgoing = leaving !== null && leaving !== configId ? saveBeforeLayoutChange() : null;
    try {
      const [config, outgoingOutcome] = await Promise.all([
        readLayoutToOpen(configId, isAuthenticated, handedOff),
        outgoing,
      ]);
      if (request !== configurationLoadRequest) return;
      // Neither saved nor kept here: it is lost with the switch, and the person
      // is told. A save that landed after the outgoing check had looked (the
      // route unmounting flushes too) means nothing was lost after all, though
      // their own version, set aside for a newer one, can wait on this device.
      const stillUnsaved = get().configId === leaving && hasUnsavedWork(get());
      const lostOnLeaving = outgoingOutcome !== null && lostWithTheSwitch(outgoingOutcome) && stillUnsaved ? leftBehindFor(get(), get().keptOnDevice) : null;
      // Unsaved work this device kept (another open page's stays that page's).
      const keptDraft = await draftNotHeldElsewhere(draftForLoad(config, isAuthenticated));
      if (request !== configurationLoadRequest) return;
      // The plan was saved in Trades Hall Studio, and opens there. Not where
      // this planner kept work on it on this device, which nothing else can
      // show: that opens here, and a save of it is refused in words that say
      // why. Nor where this page has something to say of another layout, whose
      // work was lost on the way or waits on this device: only here is it said.
      const note = get().leftBehind;
      const speaksOfAnother = lostOnLeaving !== null || (note !== null && note.configId !== config.id);
      if (config.openIn === "studio" && !speaksOfAnother && !workStaysHere(config)) {
        const isOpen = await isStudioOpen();
        if (request !== configurationLoadRequest) return;
        // A person who has gone to another page meanwhile is not taken away from it.
        if (isOpen && window.location.pathname === askedAt) {
          // In this page's place, so that Back does not come to one that leads on again. The screen goes on saying that
          // the plan opens until Studio's page is there.
          window.location.replace(studioPlanAddress(config.id));
          await new Promise((resolve) => { setTimeout(resolve, STILL_HERE_MS); });
          if (request !== configurationLoadRequest) return;
        }
      }
      // A GET may have captured its row before a concurrent save was accepted.
      // Reloading cannot roll an acknowledged revision (or newer local edits)
      // backwards, even when this is the newest load request for the same ID.
      const current = get();
      if (current.configId === config.id && current.configRevision !== null && config.revision < current.configRevision) {
        set({ isLoading: false });
        return;
      }
      const readObjects = (config.objects ?? []).map(placedObjectToEditor);
      // A guest plan's notes go only to the browser that made it, so this read
      // says whether it carries them. Work kept by a page that read the plan
      // without them holds every piece without its note: opened here with the
      // notes, it takes the ones it never read from this copy, or restoring it
      // would clear them all (review of #375).
      const notesRead = config.notesIncluded === true;
      const localDraft = keptDraft !== null && notesRead && keptDraft.notesIncluded !== true
        ? plannerDraftWithUnreadNotes(keptDraft, readObjects)
        : keptDraft;
      // The other way about: a read without the notes hides the ones this
      // browser wrote. Work kept here at this very revision knows which notes
      // the server had confirmed to it, so the person can go on with theirs.
      const confirmedHere = localDraft !== null && !notesRead && localDraft.baseRevision === config.revision
        ? plannerDraftBaseObjects(localDraft)
        : null;
      const readHere = confirmedHere === null ? readObjects : keepingConfirmedNotes(readObjects, confirmedHere);
      // The maker's read under work kept here at this very revision by a page
      // whose copy was not the whole truth of the notes: restored, that work
      // is saved with its notes settled one by one, so this read cannot be its
      // confirmed document as it stands. It carries every note unmarked while
      // the screen shows the kept words, and the next save named a note this
      // browser never showed: a rewrite staff made with no new revision, or
      // one on a piece the work had removed, cleared (review of #388 at
      // d917b3d0, XA1). So it is taken as any other browser's read, each note
      // held, and the notes the work had read go back on their pieces, as for
      // a browser the notes are kept from: a rewritten note is then found by
      // the save and shown, and a removed piece holding one is put back.
      const underKeptWork = keptDraft !== null && localDraft !== null && notesRead && keptDraft.notesIncluded !== true
        && localDraft.baseRevision === config.revision
        ? keepingConfirmedNotes(withNotesHeld(readObjects), plannerDraftNotesRead(keptDraft, localDraft, readObjects))
        : null;
      // One edited from this revision restores as it is. One edited from any
      // other revision restores onto the base it was edited from, at that
      // revision, as a conflict the person settles before anything is saved:
      // it never overwrites the newer copy, and nothing (no autosave, no live
      // refetch) merges it. This load already holds their version.
      const draftIsCurrent = localDraft !== null && localDraft.baseRevision === config.revision;
      const draftBase = localDraft === null ? null : draftIsCurrent ? underKeptWork ?? readHere : plannerDraftBaseObjects(localDraft);
      // QoL D-X2: a save sent as the page closed can land unheard, leaving a
      // kept copy a revision behind a server that already holds it. Only a
      // copy with work the server lacks restores, so that is no conflict; nor
      // is a copy that changes nothing, a note someone else wrote since being
      // no change of the person's (XA1). The server holds it as a matter of
      // fact: each piece under the id or identity it was sent by (serverHoldsKept).
      const keptWork = localDraft !== null && draftBase !== null
        && changedBetween(draftBase, localDraft.objects).size > 0
        && !serverHoldsKept(localDraft, underKeptWork ?? readHere)
        ? localDraft
        : null;
      // Work not restored opens on the read as it is, every note shown.
      const serverObjects = keptWork !== null && underKeptWork !== null ? underKeptWork : readHere;
      const staleDraftBase = keptWork !== null && !draftIsCurrent ? draftBase : null;
      const restoredDraft = keptWork;
      const objects = restoredDraft?.objects ?? serverObjects;
      // A table the kept work had put back, its mark not stored yet, still waits to be saved: on its piece, or, where
      // this copy holds that work already, on its row.
      const sentUnder = new Map<string, string>(restoredDraft === null ? localDraft?.identities ?? [] : []);
      const putBacksKept = (localDraft?.putBacks ?? []).flatMap(([pieceId, mark, untouched]): [string, PutBack][] => {
        const piece = objects.find((object) => object.id === (sentUnder.get(pieceId) ?? pieceId));
        return piece === undefined || piece.putBackAs === mark ? [] : [[piece.id, { mark, untouched: untouched ? piece : null, unsaved: [] }]];
      });
      const unsaved = restoredDraft !== null || putBacksKept.length > 0;
      if (restoredDraft !== null) bumpLocalIdsPast(restoredDraft.objects);
      const loadConflict: EditorSaveConflict | null = restoredDraft === null || staleDraftBase === null ? null : {
        expectedRevision: restoredDraft.baseRevision,
        currentRevision: config.revision,
        message: SERVER_CONFLICT_MESSAGE,
        // A read of the layout does not say who made its revision, or when.
        changedBy: null,
        changedAt: null,
        byYou: false,
        // A draft ahead of the server is not behind a newer change of anyone's:
        // what the server holds instead is unknown, not "their change".
        theirChange: restoredDraft.baseRevision < config.revision
          ? summariseLayoutChange(staleDraftBase, serverObjects)
          : null,
        ...whereSaved(config),
      };
      // G4: capture the outgoing timeline at the LAST moment before the
      // reset — a gesture landing during the awaits above advances the live
      // history, and a stale snapshot would lose it (reviewer HIGH).
      const previousHistory = get().history;
      const previousRevision = get().configRevision;
      const previousWasPublic = get().isPublicPreview;
      // A kept copy that restores nothing has done its work.
      if (localDraft !== null && restoredDraft === null) forgetPlannerDraft(localDraft);
      const restoreBase = staleDraftBase ?? serverObjects;
      const leftBehind = lostOnLeaving ?? get().leftBehind;
      configurationSession += 1;
      setAside = null;
      openKept = restoredDraft === null ? null : { objects: restoredDraft.objects, atMs: restoredDraft.updatedAtMs };
      yieldedIds.clear();
      changedOverColleague.clear();
      healedCopies.clear();
      // Restored work goes on under the identities its pieces were sent under.
      for (const [localId, identity] of restoredDraft?.identities ?? []) identities().set(localId, identity);
      putBackMarks.clear();
      for (const [pieceId, putBack] of putBacksKept) putBackMarks.set(pieceId, putBack);
      conflictServerCopy = loadConflict === null
        ? null
        : { session: configurationSession, configId: config.id, revision: config.revision, objects: serverObjects, config };
      set({
        configId: config.id,
        configName: config.name,
        isTemplate: config.isTemplate === true,
        spaceId: config.spaceId,
        venueId: config.venueId,
        configRevision: loadConflict === null ? config.revision : loadConflict.expectedRevision,
        isPublicPreview: config.isPublicPreview,
        // Restored work that does not say it was read with the notes is not
        // the whole truth about them, whichever browser restores it.
        notesIncluded: notesRead && (restoredDraft === null || restoredDraft.notesIncluded === true),
        objects,
        baseObjects: staleDraftBase ?? serverObjects,
        isDirty: unsaved,
        isSaving: false,
        saveError: loadConflict === null ? null : CONFLICT_SAVE_ERROR,
        saveErrorCode: loadConflict === null ? null : "REVISION_CONFLICT",
        noteClearsRefused: [],
        lastSavedAt: config.updatedAt === undefined ? null : new Date(config.updatedAt),
        space: get().space?.id === config.spaceId && get().space?.venueId === config.venueId ? get().space : null,
        isLoading: false,
        saveConflict: loadConflict,
        reviewStatus: config.reviewStatus ?? null,
        reviewLockRefused: false,
        // QoL D-01: restored work is one undo step back to the server's copy.
        failedReload: null,
        history: restoredDraft === null ? emptyHistory<EditorObject>() : restoreStep(restoreBase, restoredDraft.objects),
        restoredFromDevice: restoredDraft === null ? null : {
          changes: changedBetween(restoreBase, restoredDraft.objects).size,
          editedAt: new Date(restoredDraft.updatedAtMs),
        },
        // Opening the layout left behind is what its note asked for about its
        // changes; a refused clear's sentence stands until the person
        // dismisses it (ruling R1(b) on #388; delta review X6).
        leftBehind: leftBehind?.configId === config.id ? sentenceStanding(leftBehind) : leftBehind,
      });
      // G4: config boundary — seal any open gesture from the previous
      // config's timeline, ship its unsent tail (the flush snapshots the
      // store before beginLog wipes it; late acks are config-guarded),
      // then open the new configuration's log.
      actionEmitter.flush(previousHistory);
      if (previousRevision !== null && !previousWasPublic) {
        flushActionLogToServer(previousRevision);
      }
      beginActionLogForConfig(config.id);
      // The kind of event the layout is for, read from the metadata this load already holds (T-674), so a
      // new seat never takes the wrong chair while a second read is in flight. The layout is new, and may be
      // asked, only when nothing stood on its floor in either copy: work restored here, or emptied here from
      // a furnished server copy, is work in progress.
      openLayoutEventKind({
        configId: config.id, isPublicPreview: config.isPublicPreview, search: plannerSearch(), metadata: config.metadata ?? null,
        floorEmptyAtOpen: objects.length === 0 && serverObjects.length === 0,
      });
      // Load space data (name, dimensions) for room geometry rendering.
      // venueId/spaceId are non-nullable on the wire — no guard needed.
      void get().loadSpace(config.venueId, config.spaceId);
      // Work kept on this device was meant for the server: send it on, unless
      // it waits for the person's choice. Kept work that lacks a piece holding
      // a note this browser is not shown takes it back now, not at that save:
      // the API's refusal of such a save says a reload puts the piece back.
      if (unsaved && loadConflict === null) {
        putBackHeldNotePieces();
        requestAutosave();
      }
    } catch (err) {
      if (request !== configurationLoadRequest) return;
      const message = err instanceof Error ? err.message : "Failed to load configuration";
      const failed = { configId, signedIn: isAuthenticated === true };
      set({ isLoading: false, error: message, failedRead: failed, ...(get().configId === configId ? { failedReload: failed } : {}) });
    }
  },

  loadSpace: async (venueId, spaceId) => {
    const session = configurationSession;
    const early = plannerSpaceHandoff.take(`${venueId}/${spaceId}`);
    if (get().spaceLoadFailed) set({ spaceLoadFailed: false });
    try {
      const space = await (early === null
        ? spacesApi.getSpace(venueId, spaceId)
        : early.catch(() => spacesApi.getSpace(venueId, spaceId)));
      if (session !== configurationSession || get().spaceId !== spaceId || get().venueId !== venueId) return;
      set({ space, spaceId, venueId, spaceLoadFailed: false });
    } catch {
      // Space data is for display, but a surface waiting on it must stop
      // showing a working state: say the read failed for this room.
      if (session !== configurationSession || get().spaceId !== spaceId || get().venueId !== venueId) return;
      set({ spaceLoadFailed: true });
    }
  },

  createPublicConfig: async (spaceId, shouldOpen) => {
    const request = ++configurationLoadRequest;
    set({ isLoading: true, error: null, failedRead: null });
    try {
      const config = await configApi.createPublicConfig(spaceId);
      // The server created this draft even if navigation superseded the request.
      // Keep its existing bounded recovery entry, but do not open it or return
      // a successful navigation result to the stale caller.
      try {
        const stored = JSON.parse(localStorage.getItem(TRACKED_CONFIGS_KEY) ?? "[]") as { configId: string; createdAt: string; claimSecret?: string }[];
        // The claim secret stays with this browser's own draft: it alone can
        // claim the plan into an account (lib/planner-claim.ts).
        stored.push({ configId: config.id, createdAt: new Date().toISOString(), ...(config.claimSecret === undefined ? {} : { claimSecret: config.claimSecret }) });
        const capped = stored.length > MAX_TRACKED_CONFIGS
          ? stored.slice(stored.length - MAX_TRACKED_CONFIGS)
          : stored;
        localStorage.setItem(TRACKED_CONFIGS_KEY, JSON.stringify(capped));
      } catch {
        // Tracking is best-effort, including private browsing and quota limits.
      }
      if (request !== configurationLoadRequest || shouldOpen?.() === false) throw new Error("A different layout was opened while this draft was being created.");
      configurationSession += 1;
      yieldedIds.clear();
      changedOverColleague.clear();
      healedCopies.clear();
      conflictServerCopy = null;
      set({
        // A new plan takes the place of whatever was open, a layout whose reload failed included.
        failedReload: null,
        configId: config.id,
        configName: config.name,
        isTemplate: config.isTemplate === true,
        spaceId: config.spaceId,
        venueId: config.venueId,
        configRevision: config.revision,
        isPublicPreview: true,
        // A new plan holds no note, so its creating answer says they are all here.
        notesIncluded: config.notesIncluded === true,
        objects: [],
        baseObjects: [],
        isDirty: false,
        isSaving: false,
        saveError: null,
        saveErrorCode: null,
        noteClearsRefused: [],
        reviewStatus: null,
        reviewLockRefused: false,
        lastSavedAt: config.updatedAt === undefined ? null : new Date(config.updatedAt),
        space: get().space?.id === config.spaceId && get().space?.venueId === config.venueId ? get().space : null,
        isLoading: false,
        saveConflict: null,
        history: emptyHistory<EditorObject>(),
      });

      // A fresh public draft is a config boundary exactly like
      // loadConfiguration's: the timeline above is empty, so gesture seqs
      // restart at 1 and the emitter's seal cursor must restart with them or
      // every following gesture is silently dropped. It also re-scopes the
      // log to the new configuration — without that, edits to this draft
      // would append under the previous config's id.
      beginActionLogForConfig(config.id);
      // A new guest draft: the planner has not asked what the event is yet, unless the address says (T-674).
      openLayoutEventKind({ configId: config.id, isPublicPreview: true, search: plannerSearch(), metadata: null, floorEmptyAtOpen: true });

      // Load space data for room geometry rendering.
      // venueId/spaceId are non-nullable on the wire — no guard needed.
      void get().loadSpace(config.venueId, config.spaceId);

      return config.id;
    } catch (err) {
      if (request !== configurationLoadRequest) throw err;
      if (shouldOpen?.() === false) {
        set({ isLoading: false });
        throw err;
      }
      const message = err instanceof Error ? err.message : "Failed to create configuration";
      set({ isLoading: false, error: message });
      throw err;
    }
  },

  addObject: (assetId, positionX, positionY, positionZ) => {
    if (isLayoutTimelineMutationLocked()) return;
    // Loaded legacy rows still enter through loadConfiguration above. This
    // guard applies only to new imperative additions: dressing catalogue
    // entries are contextual actions, never standalone editor objects.
    if (isTableDressingApplicator(assetId)) return;
    const s = get();
    const obj: EditorObject = {
      id: `local-${String(++localIdCounter)}`,
      assetDefinitionId: assetId,
      positionX, positionY, positionZ,
      rotationX: 0, rotationY: 0, rotationZ: 0,
      scale: 1, sortOrder: s.objects.length,
      clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null, notes: "",
    };
    const after = [...s.objects, obj];
    set({
      objects: after,
      isDirty: true,
      history: recordedHistory(s.history, s.selectedObjectId, s.objects, after) ?? s.history,
    });
    notifyLocalChange(s.objects, after);
  },

  updateObject: (objectId, transform) => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    const after = s.objects.map((o) => o.id === objectId ? { ...o, ...transform } : o);
    set({
      objects: after,
      isDirty: true,
      history: recordedHistory(s.history, s.selectedObjectId, s.objects, after) ?? s.history,
    });
    notifyLocalChange(s.objects, after);
    // The 2D plan moves a piece with this action. The bridge copies the change
    // to the scene with its sync guard set, so its scene subscription never
    // schedules the save: ask for it here, as the notes below do, or the move
    // sits unsaved until a 3D gesture (T-856). A move made inside a pointer
    // gesture is asked for once, when the gesture ends (endHistoryGesture).
    if (!gestureOwnsCurrentDocument()) requestAutosave();
  },

  moveObjectsByDelta: (ids, dx, dz) => {
    if (isLayoutTimelineMutationLocked()) return;
    if (ids.size === 0) return;
    if (dx === 0 && dz === 0) return;
    const s = get();
    const after = s.objects.map((o) =>
      ids.has(o.id)
        ? { ...o, positionX: o.positionX + dx, positionZ: o.positionZ + dz }
        : o,
    );
    set({
      objects: after,
      isDirty: true,
      history: recordedHistory(s.history, s.selectedObjectId, s.objects, after) ?? s.history,
    });
    notifyLocalChange(s.objects, after);
    // The 2D plan moves a table with its chairs this way: the same ask (T-856).
    if (!gestureOwnsCurrentDocument()) requestAutosave();
  },

  setObjectNotes: (objectId, notes) => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    const after = s.objects.map((o) => o.id === objectId ? { ...o, notes } : o);
    set({
      objects: after,
      isDirty: true,
      history: recordedHistory(s.history, s.selectedObjectId, s.objects, after) ?? s.history,
    });
    notifyLocalChange(s.objects, after);
    // Notes never touch the placement store, so the bridge's scene
    // subscription cannot schedule the save — request it here, like
    // undo/redo do, or the note sits dirty until the next drag.
    requestAutosave();
  },

  setObjectDressing: (objectId, patch) => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    const normalize = (value: string | null, max: number): string | null => {
      const trimmed = (value ?? "").trim();
      return trimmed.length === 0 ? null : cutToLength(trimmed, max);
    };
    const after = s.objects.map((o) => {
      if (o.id !== objectId) return o;
      return {
        ...o,
        ...(patch.chairStyle !== undefined
          ? { chairStyle: normalize(patch.chairStyle, 40) }
          : {}),
        ...(patch.centerpiece !== undefined
          ? { centerpiece: normalize(patch.centerpiece, 80) }
          : {}),
      };
    });
    set({
      objects: after,
      isDirty: true,
      history: recordedHistory(s.history, s.selectedObjectId, s.objects, after) ?? s.history,
    });
    notifyLocalChange(s.objects, after);
    // Same as setObjectNotes: dressing text edits are editor-store-only
    // mutations; the scene bridge never sees them, so ask for the save.
    requestAutosave();
  },

  removeObject: (objectId) => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    // Someone who cannot see a note never destroys it: the piece stays, and so
    // does a piece whose group holds one, as a table keeps its chairs.
    const going = s.objects.find((o) => o.id === objectId);
    const held = heldNoteIds(s);
    const holders = going === undefined ? [] : s.objects.filter((o) => held.has(o.id)
      && (o.id === objectId || (going.groupId !== null && o.groupId === going.groupId)));
    if (holders.length > 0) {
      // A note of their own that no save has confirmed yet is one they can read: it is still being saved.
      const carried = carriedNoteIds(s);
      const named = heldNoteObjectsNamed(holders, s.objects);
      postPlacementNotice(holders.every((o) => carried.has(o.id))
        ? noteStillSavingLine(named)
        : nothingRemovedLine(heldNoteObjectsName(holders, s.objects)), { namesNoPiece: namesNoPiece(named) });
      return;
    }
    const after = s.objects.filter((o) => o.id !== objectId);
    const selectionAfter = captureSelection(s.selectedObjectId).filter((id) => id !== objectId);
    set({
      objects: after,
      isDirty: true,
      selectedObjectId: s.selectedObjectId === objectId ? null : s.selectedObjectId,
      history: recordedHistory(s.history, s.selectedObjectId, s.objects, after, selectionAfter) ?? s.history,
    });
    notifyLocalChange(s.objects, after);
  },

  selectObject: (id) => { set({ selectedObjectId: id }); },
  deselectObject: () => { set({ selectedObjectId: null }); },

  saveToServer: (isAuthenticated, transport) => saveDocument(isAuthenticated, false, transport),

  reloadAfterConflict: async (isAuthenticated) => {
    const before = get();
    const configId = before.configId;
    if (configId === null) return;
    // The person chose the server's version: this device's copy of their
    // work would otherwise be restored over it by the load below.
    discardPlannerDraft(configId, draftOwner());
    conflictServerCopy = null;
    if (before.isSaving) {
      // A save still in flight (Keep mine, pressed a moment before) finishes
      // with the document it sent: nothing is changed under it.
      set({ saveError: null, saveErrorCode: null, saveConflict: null });
    } else {
      // Their unsaved work goes with that choice, now and not when the read
      // lands. Left unsaved in the page meanwhile, it was sent once more as
      // the planner gave way to the loading screen, and a read that failed
      // left it to be sent again, to the plan that could not be read, by
      // whatever next settled this layout's work, and noted as kept on a
      // device whose copy is gone (T-837). So the document is the confirmed
      // one again, with nothing unsaved and nothing to step back to. Others in
      // the live room may hold the newer version, so this older document is
      // not sent to them as a change: a plain set, as the load's own is. A
      // drag still in progress ends, the gestures are sealed into the action
      // log as the load's boundary seals them, and the timeline starts again.
      // The note about another layout's work is not this one's to put away.
      // What says a table here is the person's later change, or was put back by
      // them, goes too: a colleague's change that arrives before the read lands,
      // or after it failed, would else have the confirmed copy sent over it. So
      // does what their unanswered saves sent, and under which identities: one
      // that was stored after all is the newest version, to be shown as it is.
      // Known still for this page's, its tables, gone from this document, would
      // be taken for ones the person took away, and be taken off the plan.
      activeHistoryGesture = null;
      yieldedIds.clear();
      changedOverColleague.clear();
      healedCopies.clear();
      putBackMarks.clear();
      unheardSaves().forget();
      pieceIdentities = { session: configurationSession, ids: new Map(), minted: new Set(), broughtBack: new Set() };
      actionEmitter.flush(before.history);
      set({
        saveError: null,
        saveErrorCode: null,
        saveConflict: null,
        objects: before.baseObjects,
        isDirty: false,
        history: emptyHistory<EditorObject>(),
        leftBehind: before.leftBehind,
      });
      actionEmitter.reset();
    }
    await get().loadConfiguration(configId, isAuthenticated);
  },

  showTheirVersion: async (isAuthenticated) => {
    // The same refusals as keepMine.
    if (settlingConflict || isLayoutTimelineMutationLocked() || gestureOwnsCurrentDocument()) return false;
    const s = get();
    if (s.saveConflict === null || s.configId === null || s.isSaving) return false;
    const configId = s.configId;
    const session = configurationSession;
    const authenticated = isAuthenticated ?? useAuthStore.getState().isAuthenticated;
    settlingConflict = true;
    try {
      const read = await readServerCopy(configId, usesSignedInRoutes(s, authenticated));
      if (session !== configurationSession || get().configId !== configId || isLayoutTimelineMutationLocked()) return false;
      const mine = get();
      const asked = mine.saveConflict;
      if (asked === null) return false;
      // The copy the choice was put from serves when the read did not come, or
      // when the live room has brought a newer one than the read by now.
      const held = heldServerCopy(asked, configId)?.config ?? null;
      const newer = read !== null && read.revision >= asked.currentRevision ? read : held;
      if (newer === null) {
        set({ saveError: SHOW_THEIRS_UNREAD_ERROR, saveErrorCode: null });
        return false;
      }
      // A guest plan's notes (asThisDocumentReads). The ones confirmed here
      // are carried onto the newer version with their mark, as Keep mine
      // carries them, so the person can go on with theirs.
      const notesIncluded = mine.notesIncluded && newer.notesIncluded === true;
      const asRead = (newer.objects ?? []).map(placedObjectToEditor);
      const theirs = keepingConfirmedNotes(asThisDocumentReads(mine, asRead), mine.baseObjects, true);
      // A drag still in progress ends, its document gone, and the gestures so
      // far are sealed into the action log. The newer version begins a
      // timeline of its own, with the way back as its first step.
      activeHistoryGesture = null;
      actionEmitter.flush(mine.history);
      interactionEpoch += 1;
      const step: HistoryEntry<EditorObject> = {
        added: [], removed: [], updated: [], label: SHOW_THEIRS_LABEL, epoch: interactionEpoch, seq: 1, selectionBefore: [], selectionAfter: [],
      };
      const { objects, baseObjects, configRevision, isDirty, history, noteClearsRefused } = mine;
      const conflict = newer.revision === asked.currentRevision ? asked : againstNewerVersion(asked, newer.revision, baseObjects, asRead, newer);
      // The copy here goes on being of the person's version, which is now the one set aside.
      const copyIsOfMine = mine.keptOnDevice && copyHereIsOf === null;
      setAside = {
        session, configId, step, conflict,
        document: { objects, baseObjects, configRevision, notesIncluded: mine.notesIncluded, isDirty, history, noteClearsRefused },
        holdsWork: holdsUnsavedWork(mine), editedAtMs: openKept?.objects === objects ? openKept.atMs : Date.now(),
        serverCopy: { session, configId, revision: newer.revision, objects: asRead, config: newer },
        books: booksNow(), before: setAsideFor(mine), opened: theirs, workedOn: false, stepsGone: false,
      };
      if (copyIsOfMine) copyHereIsOf = setAside;
      // Nothing kept about the person's version holds of this one. Left
      // standing, it would write their older values over a colleague's next
      // change, take rows of theirs off the plan as if given up here, or send
      // words typed on a piece of this version to another.
      openBooks(null);
      conflictServerCopy = null;
      set({
        objects: theirs,
        baseObjects: theirs,
        configName: newer.name,
        configRevision: newer.revision,
        isPublicPreview: newer.isPublicPreview,
        notesIncluded,
        isDirty: false,
        saveConflict: null,
        saveError: null,
        saveErrorCode: null,
        noteClearsRefused: [],
        lastSavedAt: newer.updatedAt === undefined ? mine.lastSavedAt : new Date(newer.updatedAt),
        reviewStatus: newer.reviewStatus ?? mine.reviewStatus,
        ...(newer.reviewStatus !== undefined && isPlannerEditable(newer.reviewStatus) ? { reviewLockRefused: false } : {}),
        selectedObjectId: null,
        history: { past: [step], future: [] },
        restoredFromDevice: null,
        // A note about another layout's work is not this choice's to put away.
        leftBehind: mine.leftBehind,
      });
      lastConfirmed.clear();
      // The step that marks the way back is no change to the layout: the log takes none of it.
      actionEmitter.resume(get().history);
      useSelectionStore.getState().clearSelection();
      postPlacementNotice(THEIRS_OPEN_LINE, { undo: true });
      return true;
    } finally {
      settlingConflict = false;
    }
  },

  meetNewerVersion: (configId, revision) => {
    const s = get();
    if (s.configId !== configId || s.configRevision === null || s.configRevision === revision || s.isSaving || s.saveConflict !== null) return;
    set({
      saveError: CONFLICT_SAVE_ERROR,
      saveErrorCode: "REVISION_CONFLICT",
      saveConflict: { expectedRevision: s.configRevision, currentRevision: revision, message: CONFLICT_SAVE_ERROR, changedBy: null, changedAt: null, byYou: false, theirChange: null },
    });
  },

  putConflictAway: () => { set({ putAwayConflict: get().saveConflict }); },
  askAboutConflict: () => { set({ putAwayConflict: null }); },

  keepMine: async (isAuthenticated) => {
    // The same refusals as saveToServer, checked before the base moves.
    if (settlingConflict || isLayoutTimelineMutationLocked() || gestureOwnsCurrentDocument()) return false;
    const s = get();
    if (s.saveConflict === null || s.configId === null || s.isSaving) return false;
    const configId = s.configId;
    const session = configurationSession;
    const authenticated = isAuthenticated ?? useAuthStore.getState().isAuthenticated;
    settlingConflict = true;
    try {
      let theirs = heldServerCopy(s.saveConflict, configId)?.objects ?? null;
      if (theirs === null) {
        // Their version says which of my objects it no longer has, and so
        // which the server must place again: without it nothing is saved.
        const read = await readServerCopy(configId, usesSignedInRoutes(s, authenticated));
        if (session !== configurationSession || get().configId !== configId) return false;
        const pending = get().saveConflict;
        if (pending === null) return false;
        if (read === null || read.revision < pending.currentRevision) {
          set({ saveError: KEEP_MINE_UNREAD_ERROR, saveErrorCode: null });
          return false;
        }
        const objects = (read.objects ?? []).map(placedObjectToEditor);
        conflictServerCopy = { session, configId, revision: read.revision, objects, config: read };
        if (read.revision > pending.currentRevision) {
          // The server moved on again: the person sees that version first.
          set({ saveConflict: againstNewerVersion(pending, read.revision, get().baseObjects, objects, read) });
          return false;
        }
        if (pending.theirChange === null) {
          set({ saveConflict: { ...pending, theirChange: summariseLayoutChange(get().baseObjects, objects) } });
        }
        theirs = objects;
      }
      theirs = asThisDocumentReads(get(), theirs);
      // Pieces of this page's that their version holds are those rows (takeOwnPieces).
      const against = get().saveConflict?.currentRevision;
      if (against !== undefined) takeOwnPieces(against, theirs);
      const current = get();
      const conflict = current.saveConflict;
      if (conflict === null) return false;
      // An object of mine their version deleted would be dropped by the
      // full-sync save (it rewrites only ids the server still has): it goes
      // as a new placement instead, under its own id (comeBackAsNew). An
      // object yielded to their later write is theirs, as it was on screen.
      // One their version holds because somebody has put it back since is
      // put back by this choice too (putBackMarks).
      const theirsById = new Map(theirs.map((object) => [object.id, object]));
      const marksRead = new Map(current.baseObjects.map((object) => [object.id, object.putBackAs]));
      const rekeyed = new Map<string, string>();
      const kept = current.objects.map((object) => {
        const their = theirsById.get(object.id);
        if (yieldedIds.has(object.id) && their !== undefined) return their;
        if (their?.putBackAs !== undefined && their.putBackAs !== marksRead.get(object.id) && !putBackMarks.has(object.id)) markPutBack(object.id);
        if (EDITOR_HISTORY_IDS.isLocalId(object.id) || their !== undefined) return object;
        const localId = `local-${String(++localIdCounter)}`;
        rekeyed.set(object.id, localId);
        return { ...object, id: localId };
      });
      yieldedIds.clear();
      goOnAsNew(rekeyed);
      settlePutBackMarks(theirs);
      // Their version read without the plan's notes hides the ones this
      // browser wrote: the notes confirmed here stay known, so the person
      // can go on with theirs. They were confirmed at the older revision,
      // and their version may hold other words on such a piece. So each is
      // carried with its mark (keepingConfirmedNotes): nothing takes the
      // piece until a save has confirmed the note, and a save refused for a
      // held note drops the record rather than name a wrong note for ever.
      // The newer revision becomes this document's base: the full-sync save
      // replaces it with this document, and pendingChanges (so savingChanges)
      // counts exactly what that save changes on the server.
      set({
        configRevision: conflict.currentRevision,
        baseObjects: keepingConfirmedNotes(theirs, current.baseObjects, true),
        objects: kept,
        history: remapHistoryIds(current.history, rekeyed),
        selectedObjectId: current.selectedObjectId === null ? null : rekeyed.get(current.selectedObjectId) ?? current.selectedObjectId,
        isDirty: true,
      });
      notifyLocalChange(current.objects, kept);
      return await saveDocument(authenticated, true);
    } finally {
      settlingConflict = false;
    }
  },

  readAgainForSignedInRoutes: async () => {
    const s = get();
    const configId = s.configId;
    if (configId === null || s.isLoading || signedInRoutesSuit(s) || !nothingUnsaved(s)) return false;
    if (!usesSignedInRoutes(s, useAuthStore.getState().isAuthenticated)) return false;
    const key = JSON.stringify([configurationSession, configId, draftOwner()]);
    if (signedInReadAsked === key) return false;
    signedInReadAsked = key;
    const session = configurationSession;
    let config: configApi.Configuration;
    try {
      config = await configApi.getConfig(configId);
    } catch {
      // Refused or not arrived: the plan stays on the public routes it was opened by.
      return false;
    }
    const now = get();
    if (session !== configurationSession || now.configId !== configId || signedInRoutesSuit(now)) return false;
    // A change made while the read was out is the person's: nothing is read
    // over it. The read is asked for again once the change is saved.
    if (now.objects !== s.objects || now.baseObjects !== s.baseObjects || now.configRevision !== s.configRevision
      || !nothingUnsaved(now) || gestureOwnsCurrentDocument()) {
      if (signedInReadAsked === key) signedInReadAsked = null;
      return false;
    }
    if (config.id !== configId || config.notesIncluded !== true || now.configRevision === null || config.revision < now.configRevision) return false;
    const server = (config.objects ?? []).map(placedObjectToEditor);
    // As a newer copy is taken over a document with nothing unsaved
    // (adoptServerConfiguration): undo never replays an older value over a
    // piece the read changed. Here that is each piece the public read kept a
    // note from, whose steps hold it without the note; replayed and saved by
    // the signed-in route, which stores each piece as sent, they would clear it.
    actionEmitter.flush(now.history);
    yieldedIds.clear();
    conflictServerCopy = null;
    set({
      isPublicPreview: config.isPublicPreview,
      notesIncluded: true,
      objects: server,
      baseObjects: server,
      history: forgetHistoryIds(now.history, changedBetween(now.baseObjects, server)),
      configName: config.name,
      configRevision: config.revision,
      reviewStatus: config.reviewStatus ?? now.reviewStatus,
      ...(config.reviewStatus !== undefined && isPlannerEditable(config.reviewStatus) ? { reviewLockRefused: false } : {}),
      lastSavedAt: config.updatedAt === undefined ? now.lastSavedAt : new Date(config.updatedAt),
    });
    return true;
  },

  setReviewStatus: (configId, status) => {
    const before = get();
    if (before.configId !== configId) return;
    const lifted = lockLifted(before, status);
    set({ reviewStatus: status, ...lifted });
    // The work the lock held back goes now, as any unsaved work does. A choice between two versions still waits.
    if (before.reviewLockRefused && lifted.reviewLockRefused === false && before.saveConflict === null) requestAutosave();
  },

  clearSaveError: () => { set(standingRefusal(get())); },

  dismissRefusedClears: () => {
    const s = get();
    if (s.noteClearsRefused.length === 0) return;
    // Another refusal or failure on the line stands on, without the clear's sentence beside it.
    const standsOn = s.saveErrorCode !== NOTE_HELD_CODE || ownWordsOverHeldNotes(s).length > 0;
    const clear = refusedClearsLine(s);
    const rest = clear !== null && s.saveError?.endsWith(clear) === true ? s.saveError.slice(0, -clear.length).trimEnd() : s.saveError;
    set({
      noteClearsRefused: [],
      ...(standsOn && rest !== null && rest !== "" ? { saveError: rest } : { saveError: null, saveErrorCode: null }),
    });
  },

  adoptServerConfiguration: (config, options = {}) => {
    const held = get();
    if (config.id !== held.configId || config.isPublicPreview) return { status: "ignored" };
    if (held.configRevision !== null && config.revision <= held.configRevision) return { status: "stale" };
    if ((held.isSaving && options.whileSaving !== true) || gestureOwnsCurrentDocument()) return { status: "busy" };
    const server = (config.objects ?? []).map(placedObjectToEditor);
    // This page's own pieces in the copy first: they are those rows, never someone else's. With nobody asked, its
    // removals of tables somebody has put back since are given up there too.
    const givenUp = takeOwnPieces(config.revision, server, held.saveConflict === null);
    if (held.saveConflict === null) workedOnPutBacksGoAgain(server);
    const s = get();
    const reviewFacts = {
      reviewStatus: config.reviewStatus ?? s.reviewStatus,
      // An editable status from the server lifts an earlier CONFIG_LOCKED refusal.
      ...(config.reviewStatus !== undefined && isPlannerEditable(config.reviewStatus) ? { reviewLockRefused: false } : {}),
    };
    const pending = s.saveConflict;
    if (pending !== null) {
      // The person is choosing between this document and a newer version:
      // nothing is merged into it while they do. A later version still
      // arrives, as the one they will be shown and kept against.
      if (config.revision > pending.currentRevision) {
        conflictServerCopy = { session: configurationSession, configId: config.id, revision: config.revision, objects: server, config };
        set({
          saveConflict: againstNewerVersion(pending, config.revision, s.baseObjects, server, config),
          configName: config.name,
          ...reviewFacts,
          ...lockLifted(s, config.reviewStatus),
        });
      }
      return { status: "held" };
    }
    // Undo never replays this person's older values over another person's
    // later change: forget the steps' parts for every object someone else
    // changed. A row a save of this person's that may have landed took away,
    // and the copy no longer holds, is their own change, as after an answered
    // save: its steps stay, so Undo brings it back (it goes as new under its
    // own id). Seal the open gesture first so the action log keeps it.
    actionEmitter.flush(s.history);
    const takenAwayHere = removedBy(unheardSaves().heldAt(configurationSession, s.configId, s.configRevision));
    const inCopy = new Set(server.map((object) => object.id));
    const goneByOwnSave = (id: string): boolean => takenAwayHere.has(id) && !inCopy.has(id);
    const changedElsewhere = new Set([...changedBetween(s.baseObjects, server)].filter((id) => !goneByOwnSave(id)));
    const history = forgetHistoryIds(s.history, changedElsewhere);
    noteStepsTaken(s.history, history);
    const aside = setAsideFor(s);
    // The table of a removal given up is confirmed already, and is the colleague's doing all the same; a row this person's
    // own save took away is not.
    if (aside !== null) aside.opened = withTheirSave(aside.opened, s.baseObjects.filter((row) => !givenUp.has(row.id) && !goneByOwnSave(row.id)), server);
    settlePutBackMarks(server);
    const modified = locallyModifiedIds(s.baseObjects, s.objects);
    const hasLocalEdits = putBackMarksWait(s.objects) || [...modified].some((id) => !yieldedIds.has(id))
      || s.baseObjects.some((object) => !s.objects.some((local) => local.id === object.id))
      || s.objects.some((object) => changedOverColleague.has(object.id));
    if (!hasLocalEdits) {
      yieldedIds.clear();
      set({
        objects: server,
        baseObjects: server,
        history,
        // A rename by someone else arrives with the document (the phone's top bar reads it).
        configName: config.name,
        configRevision: config.revision,
        isDirty: false,
        saveError: null,
        saveErrorCode: null,
        ...reviewFacts,
        lastSavedAt: config.updatedAt === undefined ? s.lastSavedAt : new Date(config.updatedAt),
      });
      conflictServerCopy = null;
      return { status: "adopted", lostToRemoteDelete: [] };
    }
    const rebased = rebaseOntoServer({ server, base: s.baseObjects, local: s.objects, yielded: yieldedIds, changedOverColleague });
    yieldedIds.clear();
    set({
      objects: rebased.objects,
      baseObjects: server,
      history,
      configName: config.name,
      configRevision: config.revision,
      isDirty: true,
      saveError: null,
      saveErrorCode: null,
      ...reviewFacts,
    });
    conflictServerCopy = null;
    settleChangedOverColleague();
    // The rebased edits still need to reach the server.
    if (options.requestSave !== false) requestAutosave();
    return { status: "rebased", lostToRemoteDelete: rebased.lostToRemoteDelete };
  },

  yieldObjectsToRemote: (ids) => {
    if (ids.length === 0) return;
    const s = get();
    // While a conflict waits, this document is the person's version as it
    // stands: a peer's later write reaches them as their version instead.
    if (s.saveConflict !== null) return;
    const baseById = new Map(s.baseObjects.map((object) => [object.id, object]));
    const yielding = new Set(ids.filter((id) => baseById.has(id)));
    if (yielding.size === 0) return;
    for (const id of yielding) yieldedIds.add(id);
    // A row this person took away and brought back while a save may have
    // removed it stands under a fresh local id (comeBackAsNew), for that row.
    // Once no save of theirs is out and none that may have landed removed the
    // row, it is that row: it takes its id back instead of the row standing
    // beside it. Until then the row may be gone: the piece keeps its identity,
    // to be stored again if so and to be the row if not (takeOwnPieces), and
    // the row is not put back beside it.
    const standingFor = new Map(s.objects.flatMap((object): [string, string][] => {
      const row = identities().get(object.id);
      return row !== undefined && yielding.has(row) ? [[object.id, row]] : [];
    }));
    const mayBeGone = s.isSaving ? null : removedBy(unheardSaves().heldAt(configurationSession, s.configId, s.configRevision));
    const returning = new Map([...standingFor].filter(([, row]) => mayBeGone !== null && !mayBeGone.has(row)));
    let changed = false;
    const objects = s.objects.map((object) => {
      const id = returning.get(object.id) ?? object.id;
      if (!yielding.has(id)) return object;
      const confirmed = baseById.get(id);
      if (confirmed === undefined || confirmed === object) return object;
      changed = true;
      return confirmed;
    });
    // A yielded object this person had deleted comes back as the server's.
    const standing = new Set([...objects.map((object) => object.id), ...standingFor.values()]);
    for (const id of yielding) {
      if (standing.has(id)) continue;
      const confirmed = baseById.get(id);
      if (confirmed !== undefined) {
        objects.push(confirmed);
        changed = true;
      }
    }
    actionEmitter.flush(s.history);
    if (s.configRevision !== null) followRenames(returning, s.configRevision);
    const history = forgetHistoryIds(remapHistoryIds(s.history, returning), yielding);
    noteStepsTaken(s.history, history);
    if (!changed && history === s.history) return;
    set({
      objects,
      history,
      ...(s.selectedObjectId !== null && returning.has(s.selectedObjectId) ? { selectedObjectId: returning.get(s.selectedObjectId) } : {}),
    });
  },

  reset: () => {
    configurationLoadRequest += 1;
    configurationSession += 1;
    publicConfigurationHandoff.clear();
    plannerSpaceHandoff.clear();
    activeHistoryGesture = null;
    interactionEpoch++;
    yieldedIds.clear();
    changedOverColleague.clear();
    healedCopies.clear();
    putBackMarks.clear();
    useCockpitStore.getState().setPlannedGuestCount(null);
    conflictServerCopy = null;
    setAside = null;
    layoutChangeAttempt = null;
    autosaveWaiting = false;
    // Preserve the scene ref — reset clears editor data but the Three.js
    // scene is still alive in the Canvas. SceneProvider manages the ref.
    // The network is the browser's, not the layout's: it survives too, and so
    // does the note about a layout left behind (the slate's room switch resets
    // between the layout it leaves and the one it opens).
    set({ ...INITIAL_STATE, scene: get().scene, isOnline: get().isOnline, leftBehind: get().leftBehind });
    // INITIAL_STATE carries emptyHistory(), so gesture seqs restart at 1.
    // Without this the emitter's seal cursor stays at the old high-water
    // mark and silently drops every gesture that follows (action-log.ts:
    // `if (entry.seq <= lastSealedSeq) return`).
    actionEmitter.reset();
  },

  replaceObjectsFromScene: (objects) => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    const history = recordedHistory(s.history, s.selectedObjectId, s.objects, objects);
    if (history === null) return;
    set({ objects, isDirty: true, history });
    notifyLocalChange(s.objects, objects);
  },

  undo: () => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    const aside = setAsideFor(s);
    if (aside !== null && s.history.past.at(-1)?.seq === aside.step.seq) {
      bringBackOwnVersion(aside);
      return;
    }
    const performed = performUndo(s.history, s.objects, historyIdsFor(s));
    if (performed === null) return;
    const step = landedOnStandingReplacements(performed, s.objects, s.configId);
    if (stepRefusedForHeldNote(s, step.objects, nothingUndoneLine)) return;
    // Only a step that is applied replaces the plan under a carry in the hand and ends its gesture. With nothing to
    // undo, or the step refused, nothing changed: the carry goes on and ends as any carry does (SelectionSystem
    // setBackIfOutside).
    activeHistoryGesture = null;
    actionEmitter.afterUndo(s.history); // G4: seals the popped gesture + logs history.undo
    interactionEpoch++;
    putBackBy(step);
    set(historyStepPatch(step));
    notifyLocalChange(s.objects, step.objects);
    useSelectionStore.getState().selectMultiple(step.selection);
    requestAutosave();
  },

  redo: () => {
    if (isLayoutTimelineMutationLocked()) return;
    const s = get();
    const performed = performRedo(s.history, s.objects, historyIdsFor(s));
    if (performed === null) return;
    const step = landedOnStandingReplacements(performed, s.objects, s.configId);
    if (stepRefusedForHeldNote(s, step.objects, nothingRedoneLine)) return;
    // As for undo: a carry in the hand ends only where the step is applied. Once the carry has moved a piece, its own
    // change has taken the future away and there is nothing to redo.
    activeHistoryGesture = null;
    actionEmitter.afterRedo(performed.history); // G4: logs history.redo
    interactionEpoch++;
    putBackBy(step);
    set(historyStepPatch(step));
    notifyLocalChange(s.objects, step.objects);
    useSelectionStore.getState().selectMultiple(step.selection);
    requestAutosave();
  },

  bumpHistoryEpoch: () => {
    if (isLayoutTimelineMutationLocked()) return;
    activeHistoryGesture = null;
    interactionEpoch++;
  },

  beginHistoryGesture: () => {
    if (isLayoutTimelineMutationLocked()) return null;
    interactionEpoch++;
    const token = Symbol("pointer-history-gesture");
    const { configId, spaceId, venueId } = get();
    activeHistoryGesture = { token, epoch: interactionEpoch, configId, spaceId, venueId,
      session: configurationSession, objectIds: new Map() };
    return token;
  },

  endHistoryGesture: (token) => {
    if (activeHistoryGesture?.token !== token) return;
    const ownsDocument = gestureOwnsCurrentDocument();
    activeHistoryGesture = null;
    interactionEpoch++;
    if (ownsDocument) {
      actionEmitter.flush(get().history);
      // The gesture's frames were not written as they came (deriveSaveFacts):
      // keep the finished result on this device now.
      if (!waitingCopyStands(get())) set({ keptOnDevice: keepWorkOnDevice(get()) });
      if (get().isDirty) requestAutosave();
    }
  },

  isHistoryGestureCurrent: (token) => activeHistoryGesture?.token === token
    && gestureOwnsCurrentDocument() && !isLayoutTimelineMutationLocked(),

  historyGestureIdMap: (token) => activeHistoryGesture?.token === token
    && gestureOwnsCurrentDocument() && !isLayoutTimelineMutationLocked()
    ? activeHistoryGesture.objectIds : null,
})));

/**
 * Put back the pieces the working document has lost that the confirmed one
 * says hold a note this browser is not shown, each as the server sent it (its
 * id, where it stood, its details) and with the rest of its group, and say
 * that they stayed (lib/guest-plan-notes heldNotePiecesToPutBack). The
 * timeline forgets them: no step may take them away again, or return them a
 * second time. True when anything went back.
 */
function putBackHeldNotePieces(): boolean {
  const s = useEditorStore.getState();
  const back = heldNotePiecesToPutBack(s, s.baseObjects, s.objects);
  if (back.pieces.length === 0) return false;
  // A piece the person brought back with Undo or Redo while a save was in
  // flight stands under a fresh id (healedCopies): it is that piece, so it
  // takes its own id back instead of a second one being returned beside it.
  const present = new Set(s.objects.map((object) => object.id));
  const returning = new Map<string, string>();
  for (const piece of back.pieces) {
    const copy = healedCopies.get(piece.id);
    if (copy !== undefined && present.has(copy)) {
      returning.set(copy, piece.id);
      healedCopies.delete(piece.id);
    }
  }
  const comingBack = new Set(returning.values());
  const inserted = back.pieces.filter((piece) => !comingBack.has(piece.id));
  const objects = [
    ...(returning.size === 0 ? s.objects : s.objects.map((object) => {
      const id = returning.get(object.id);
      return id === undefined ? object : { ...object, id };
    })),
    ...inserted,
  ];
  if (returning.size > 0) {
    recordRenames(returning);
    const selection = useSelectionStore.getState();
    if ([...selection.selectedIds].some((id) => returning.has(id))) {
      selection.selectMultiple([...selection.selectedIds].map((id) => returning.get(id) ?? id));
    }
  }
  useEditorStore.setState({
    objects,
    isDirty: true,
    history: forgetHistoryIds(remapHistoryIds(s.history, returning), new Set(inserted.map((piece) => piece.id))),
    ...(s.selectedObjectId !== null && returning.has(s.selectedObjectId) ? { selectedObjectId: returning.get(s.selectedObjectId) } : {}),
  });
  notifyLocalChange(s.objects, objects);
  const insertedIds = new Set(inserted.map((piece) => piece.id));
  const returned = back.held.filter((piece) => insertedIds.has(piece.id));
  if (returned.length === 0) return true;
  // A note of their own that no save has confirmed yet ("Keep mine" carries
  // it) is one they can read: it is still being saved, as removeObject says
  // it, never one that cannot be shown here (delta review R4).
  const carried = carriedNoteIds(s);
  const named = heldNoteObjectsNamed(returned, s.baseObjects);
  const line = returned.every((piece) => carried.has(piece.id)) ? noteStillSavingLine(named) : stayedForNotesLine(named);
  if (line !== null) postPlacementNotice(line, { namesNoPiece: namesNoPiece(named) });
  return true;
}

/**
 * The ids the server gave the pieces a save placed. A piece sent under its
 * identity that the answer holds is that row. The rest, sent by an older
 * build's rules or to an API that does not know identities, are the local ids
 * it sent (batch order) zipped with the other rows it inserted (echoed updates
 * first, then inserts, each in input order). Null when they cannot be aligned.
 */
function placedIdsOf(sent: readonly EditorObject[], answer: readonly PlacedObject[]): Map<string, string> | null {
  const sentLocalIds = sent.map((o) => o.id).filter((id) => EDITOR_HISTORY_IDS.isLocalId(id));
  const sentServerIds = new Set(sent.map((o) => o.id).filter((id) => !EDITOR_HISTORY_IDS.isLocalId(id)));
  const rows = new Set(answer.map((p) => p.id));
  const idMap = new Map<string, string>();
  for (const localId of sentLocalIds) {
    const identity = identities().get(localId);
    if (identity !== undefined && rows.has(identity) && !sentServerIds.has(identity)) idMap.set(localId, identity);
  }
  const underIdentities = new Set(idMap.values());
  const zipped = sentLocalIds.filter((id) => !idMap.has(id));
  const insertedIds = answer.map((p) => p.id).filter((id) => !sentServerIds.has(id) && !underIdentities.has(id));
  if (zipped.length !== insertedIds.length) return null;
  zipped.forEach((localId, i) => {
    const serverId = insertedIds[i];
    if (serverId !== undefined) idMap.set(localId, serverId);
  });
  return idMap;
}

/** What the saves sent after a refusal for an out-of-date note came to. */
interface OutOfDateNotesSettled {
  /** The answer to the last of them that landed. */
  readonly saved: configApi.BatchSaveResponse;
  /** The notes that save left to the server that are out of date: piece id to the words on record. */
  readonly left: ReadonlyMap<string, string>;
  /**
   * The notes it left that no save has yet shown to be either, because the
   * saves stopped early: still this browser's record, carried until a save
   * confirms them. Empty when they finished.
   */
  readonly unsettled: ReadonlyMap<string, string>;
  /** What stopped them early, after one had landed; null when they finished. */
  readonly stoppedBy: { readonly failure: unknown } | null;
  /**
   * The pieces the save that landed sent, which its answer is read against
   * (notesSentIn): a piece the first of them placed goes in the later ones
   * under its new row's id (review of #388 at d917b3d0, XA3).
   */
  readonly sent: readonly BatchObjectInput[];
}

/** A save of the halving that landed: its answer, and the pieces it sent. */
interface LandedLeaving {
  readonly answer: configApi.BatchSaveResponse;
  readonly pieces: readonly BatchObjectInput[];
}

/**
 * A save the API refused for a held note without saying which piece, when no
 * words of the person's stand over one: a note this browser has on record is
 * out of date. Only the pieces the refusal can be about are tried, the ones
 * sent with a recorded note. A piece whose note is left to the server goes
 * with no word about its note, which keeps whatever it holds; a save lands
 * exactly when every out-of-date note is among those it leaves.
 *
 * The save is sent first leaving them all. It lands unless the refusal was for
 * something else, and the rest of the work is then saved at once. The notes
 * out of date are then found by halving (delta review of #388 at 713dc3f1,
 * R1): each save sends the notes known to be in date and the first half of
 * those still in question as the person has them, and leaves the rest; it
 * lands only if none it sends is out of date, which settles those it sends,
 * and is refused otherwise. So a recorded note is never left to the server
 * unless it is out of date, and a note the person cleared or changed is
 * cleared or changed. With k of n notes out of date that is at most
 * 2 + k (ceil(log2 n) + 1) saves, the refused one included: never one a note.
 * Each save goes on the revision the last one that landed made, and names the
 * rows the first one placed, so nothing is placed twice.
 *
 * Null when nothing lands, or the plan is no longer the open one; a failure
 * before anything lands is thrown. A failure after that stops the saves, and
 * what landed is kept (`stoppedBy`, `unsettled`).
 */
async function saveLeavingOutOfDateNotes(
  objects: readonly EditorObject[],
  batch: readonly BatchObjectInput[],
  recorded: ReadonlyMap<string, string>,
  revision: number,
  send: (pieces: readonly BatchObjectInput[], revision: number) => Promise<configApi.BatchSaveResponse>,
  stillOpen: () => boolean,
): Promise<OutOfDateNotesSettled | null> {
  const sent = objects.flatMap((object) => (recorded.has(object.id) ? [object.id] : []));
  if (sent.length === 0 || !stillOpen()) return null;
  const onRecord = (ids: Iterable<string>): ReadonlyMap<string, string> => new Map([...ids].map((id) => [id, recorded.get(id) ?? ""]));
  let placedAs: ReadonlyMap<string, string> = new Map<string, string>();
  let current = revision;
  /** The save leaving these notes to the server: what it sent and its answer, or its refusal for a held note. Any other failure is thrown. */
  const leaving = async (left: ReadonlySet<string>): Promise<LandedLeaving | ApiError> => {
    const pieces = batch.map((piece, index) => {
      const object = objects[index];
      if (object === undefined) return piece;
      const going = left.has(object.id)
        ? { ...markedAs(editorToBatch({ ...object, notes: "" }), piece.metadata?.putBackAs), newId: piece.newId } : piece;
      // Placed by the first of these saves: a row now, named by its id alone.
      const id = placedAs.get(object.id);
      return id === undefined ? going : { ...going, id, newId: undefined };
    });
    try {
      const answer = await send(pieces, current);
      current = answer.revision;
      return { answer, pieces };
    } catch (err) {
      if (err instanceof ApiError && err.code === NOTE_HELD_CODE) return err;
      throw err;
    }
  };

  const everyNote: ReadonlySet<string> = new Set(sent);
  const first = await leaving(everyNote);
  if (first instanceof ApiError) return null;
  let landed: { readonly saved: configApi.BatchSaveResponse; readonly left: ReadonlySet<string>; readonly sent: readonly BatchObjectInput[] } = {
    saved: first.answer, left: everyNote, sent: first.pieces,
  };
  // Rows that cannot be matched to the pieces placed would be placed again by a later save: what landed stands.
  const placed = placedIdsOf(objects, first.answer.objects);
  if (placed === null) return { saved: first.answer, left: onRecord(everyNote), unsettled: new Map(), stoppedBy: null, sent: first.pieces };
  placedAs = placed;

  const outOfDate: string[] = [];
  // Still in question, in the document's order; at least one of them is out of date.
  let open: readonly string[] = sent;
  try {
    for (;;) {
      // The first one out of date: everything before it is in date.
      let low = 0;
      let high = open.length - 1;
      while (low < high) {
        if (!stillOpen()) return null;
        const middle = Math.floor((low + high) / 2);
        const left = new Set([...outOfDate, ...open.slice(middle + 1)]);
        const answer = await leaving(left);
        if (answer instanceof ApiError) {
          high = middle;
        } else {
          landed = { saved: answer.answer, left, sent: answer.pieces };
          low = middle + 1;
        }
      }
      const found = open[low];
      if (found !== undefined) outOfDate.push(found);
      open = open.slice(low + 1);
      if (open.length === 0 && landed.left.size === outOfDate.length && outOfDate.every((id) => landed.left.has(id))) break;
      // The rest, sent as the person has them: all in date, or another one is out of date.
      if (!stillOpen()) return null;
      const rest = new Set(outOfDate);
      const answer = await leaving(rest);
      if (!(answer instanceof ApiError)) {
        landed = { saved: answer.answer, left: rest, sent: answer.pieces };
        break;
      }
      // Every note left is out of date already: the same save can only be refused again.
      if (open.length === 0) throw answer;
    }
  } catch (failure) {
    const proven = new Set(outOfDate);
    return {
      saved: landed.saved,
      left: onRecord([...landed.left].filter((id) => proven.has(id))),
      unsettled: onRecord([...landed.left].filter((id) => !proven.has(id))),
      stoppedBy: { failure },
      sent: landed.sent,
    };
  }
  return { saved: landed.saved, left: onRecord(outOfDate), unsettled: new Map(), stoppedBy: null, sent: landed.sent };
}

/**
 * What the save line says when nothing else is to be said: a refused clear's
 * notice while it stands (noteClearsRefused), in its own sentence
 * (lib/guest-plan-notes refusedClearsLine, ruling C3), or nothing. Every save
 * that ends without a refusal of its own, and every failure put away, leaves
 * this: the notice stays until the person dismisses it, and no save says the
 * layout saved while it does (ruling R1(b) on #388). The autosave goes on.
 */
function standingRefusal(state: Pick<EditorState, "noteClearsRefused" | "objects" | "baseObjects">): Pick<EditorState, "saveError" | "saveErrorCode"> {
  const said = refusedClearsLine(state);
  return said === null ? { saveError: null, saveErrorCode: null } : { saveError: said, saveErrorCode: NOTE_HELD_CODE };
}

/** What an editable review status lifts: a refusal of the review lock's before it, and that refusal's words where they still stand. */
function lockLifted(
  state: EditorState,
  status: ConfigurationReviewStatus | null | undefined,
): Partial<Pick<EditorState, "reviewLockRefused" | "saveError" | "saveErrorCode">> {
  if (status === undefined || status === null || !isPlannerEditable(status)) return {};
  if (state.saveErrorCode !== CONFIG_LOCKED_CODE) return { reviewLockRefused: false };
  return {
    reviewLockRefused: false,
    ...(state.saveConflict === null ? standingRefusal(state) : { saveError: CONFLICT_SAVE_ERROR, saveErrorCode: "REVISION_CONFLICT" }),
  };
}

/** A refusal's words and a refused clear's sentence beside them, as one notice; null for neither. */
function saidTogether(...words: readonly (string | null)[]): string | null {
  const said = words.filter((one): one is string => one !== null && one !== "");
  return said.length === 0 ? null : said.join(" ");
}

/**
 * The save itself. `keeping` is "Keep mine": it may run while the conflict it
 * settles is pending (every other save waits for the person's choice), and a
 * 409 during it is always reported as a fresh conflict, never rebased, even
 * in the live room: a third version is the person's to see first.
 * `refusedBefore` holds what each earlier sending of this same save had
 * refused as other layouts' rows: it goes again under new identities, a few
 * times at most (identitiesGivenUp).
 */
async function saveDocument(
  isAuthenticated: boolean | undefined,
  keeping: boolean,
  transport?: configApi.BatchSaveTransport,
  refusedBefore: readonly (readonly string[])[] = [],
): Promise<boolean> {
  const get = useEditorStore.getState;
  const set = useEditorStore.setState;
  if (isLayoutTimelineMutationLocked()) return false;
  // A mid-drag save would seal an incomplete action-log entry. Release or
  // cancellation schedules the complete transaction through the same bridge.
  if (gestureOwnsCurrentDocument()) return false;
  const { configId, configRevision, isSaving, isPublicPreview, venueId, saveConflict } = get();
  // What this save sends; the note-clearing step below may take a piece back into it.
  let objects = get().objects;
  // A save sent again because an identity was refused is still the one in flight.
  if (configId === null || (isSaving && refusedBefore.length === 0)) return false;
  // A conflict waits for the person's choice. Any other save could only meet
  // it again (and, in the live room, merge what they have not chosen).
  if (!keeping && saveConflict !== null) return false;
  const session = configurationSession;
  // G4: a save is a gesture boundary — seal the open gesture into the log.
  // Deliberately before the revision guard below: the local gesture
  // happened regardless of whether this save can proceed.
  actionEmitter.flush(get().history);
  // The log has closed that step, so the undo timeline closes it too. A
  // continuous edit that goes on after this save (a 2D drag held still for a
  // moment) then starts a new step, which the log records.
  // Joined to the sealed step, the rest of the move would never reach it.
  interactionEpoch++;
  if (configRevision === null) {
    set({
      saveError: "Cannot save because the layout revision is missing. Reload the layout and try again.",
      saveErrorCode: null,
    });
    return false;
  }

  // Someone who cannot see a note never destroys it (lib/guest-plan-notes). A
  // piece left out of a save is removed, and its note with it; the API refuses
  // such a save (HELD_PIECE_OMITTED), and none is ever sent. So no save goes
  // without a piece the confirmed document says holds a note this browser is
  // not shown, whatever wrote the working one: this is the one place every
  // path to a save must pass. Such a piece is put back first and the person
  // is told it stayed; only then is the document, which now has it, sent.
  if (putBackHeldNotePieces()) return saveDocument(isAuthenticated, keeping, transport, refusedBefore);

  // The save path: the signed-in route for a layout someone owns, and for a
  // public preview only when that route answers this person (usesSignedInRoutes).
  const useAuthPath = usesSignedInRoutes({ isPublicPreview, venueId }, isAuthenticated);
  // A guest plan's save names the note each changed note replaces, and says
  // its notes are complete only when this document was read with them
  // (lib/guest-plan-notes.ts; api/configurations.ts BatchSaveOptions).
  // The signed-in save stores each piece as sent, so a guest plan read
  // without its notes never goes that way, whoever has signed in since.
  const viaSignedIn = useAuthPath && signedInRoutesSuit(get());
  // A piece the person has removed that carries their own note, in a
  // browser the plan's notes are kept from: the API cannot tell that note
  // from one this browser is not shown, and refuses a save that leaves the
  // piece out. So the note is cleared first, by name, in a save of its own
  // (lib/guest-plan-notes batchClearingOwnNotesOfRemovedPieces), and the
  // save that removes the piece follows on the revision that one made.
  // Only that save's confirmed document and revision are taken: the working
  // document is untouched, so the piece does not come back on screen.
  const confirmed = get().baseObjects;
  const clearing = viaSignedIn || get().notesIncluded ? null
    : batchClearingOwnNotesOfRemovedPieces(confirmed, objects, (piece) => markedAs(editorToBatch(piece), piece.putBackAs));
  // Never as the page hides or closes: the second save cannot be counted on
  // to follow the first. Nothing is sent, and nothing on screen changes (a
  // refusal standing there still stands); the work stays unsaved and on this
  // device, and the autosave the page's going cancelled is asked for again,
  // so the two steps go once the page runs again (delta review R9).
  if (clearing !== null && transport?.keepalive === true) {
    requestAutosave();
    return false;
  }

  // savingChanges is captured from pendingChanges here (deriveSaveFacts). A
  // pending conflict stays until this save lands: only then is it settled.
  set({ isSaving: true, ...standingRefusal(get()) });
  saveSendings += 1;
  // The save of the document, kept until its answer settles it (lib/unheard-save).
  let thisSave: UnheardSave | null = null;
  // The pieces the last request of this save sent: a refusal names what it refused among them (identitiesGivenUp).
  let lastSent: readonly BatchObjectInput[] = [];
  try {
    const save = viaSignedIn ? configApi.authBatchSave : configApi.publicBatchSave;
    // The word that this document holds every note. Off the signed-in route,
    // for a guest plan read with them. On it, for every guest plan, since one
    // goes that way only once read with them (viaSignedIn), and never for a
    // layout that is not one. There it is a protocol-version marker against
    // stale builds, not an authorization control (api/configurations.ts
    // authBatchSave): nobody may lean on it as a guard.
    const declaresNotes = viaSignedIn ? isPublicPreview : get().notesIncluded;
    const sending: configApi.BatchSaveOptions | undefined = declaresNotes
      ? { ...transport, notesIncluded: true }
      : transport;
    let revision = configRevision;
    if (clearing !== null) {
      let cleared: configApi.BatchSaveResponse | null = null;
      try {
        lastSent = clearing;
        cleared = sending === undefined
          ? await save(configId, clearing, revision)
          : await save(configId, clearing, revision, sending);
      } catch (refused) {
        // Refused for the confirmed document itself: a note in it has changed
        // since it was read (NOTE_HELD), or a piece in it is no longer
        // accepted (422). Every later save would meet the same refusal while
        // the removal waited, so it is given up: the piece is taken back,
        // with what it holds, and the work goes on its own (lib/guest-plan-notes
        // givingUpOwnNoteRemoval; delta review R3, A6). A newer version, or a
        // failure to reach the server, is answered as for any save.
        if (!(refused instanceof ApiError) || (refused.code !== NOTE_HELD_CODE && refused.status !== 422)) throw refused;
        if (session !== configurationSession || get().configId !== configId) return false;
        set({ baseObjects: givingUpOwnNoteRemoval(confirmed, objects, refused.code === NOTE_HELD_CODE) });
      }
      if (cleared !== null) {
        if (session !== configurationSession || get().configId !== configId) return false;
        revision = cleared.revision;
        // A note its answer holds that it did not send is one this browser
        // has not shown, and the working document is not touched here: it is
        // held, never named by the save that follows (delta review X1).
        const answered = takingNotesKeptUnsent(objects, cleared.objects.map(placedObjectToEditor), notesSentIn(clearing), null).confirmed;
        set({ configRevision: revision, baseObjects: keepingConfirmedNotes(answered, confirmed) });
      }
      // That answer can say a piece this document has lost holds a note this
      // browser is not shown (one written since by the single-piece route):
      // nothing is sent without it, so it is taken back now, as at the start
      // of every save, and the removing save sends it (delta review R2).
      if (putBackHeldNotePieces()) objects = get().objects;
    }
    const batch = withIdentities(objects, viaSignedIn
      ? objects.map(editorToBatch)
      : namingReplacedNotes(objects.map(editorToBatch), objects, get().baseObjects));
    const send = (pieces: readonly BatchObjectInput[], at: number): ReturnType<typeof save> => {
      lastSent = pieces;
      return sending === undefined ? save(configId, pieces, at) : save(configId, pieces, at, sending);
    };
    // A save refused for a held note, though no words of the person's stand
    // over one, was refused for a note this browser has on record that is out
    // of date: "Keep mine" carries the notes confirmed at one revision onto a
    // newer one, where someone else may have rewritten them. It is sent again
    // until the notes out of date are found and left to the server
    // (saveLeavingOutOfDateNotes), and isSaving stays true throughout: a
    // caller waiting on this save is answered once, when it has settled.
    const sentBase = get().baseObjects;
    let saved: Awaited<ReturnType<typeof save>>;
    let outOfDate: ReadonlyMap<string, string> = new Map<string, string>();
    let unsettled: ReadonlyMap<string, string> = new Map<string, string>();
    let stoppedBy: { readonly failure: unknown } | null = null;
    // What the save that landed sent: this batch, or the last of the halving's saves that landed (XA3).
    let sentInLanded: readonly BatchObjectInput[] = batch;
    let refusedWords: string | null = null;
    thisSave = unheardSaves().sending({ session, configId, revision, ...asSent(objects, batch, sentBase) });
    try {
      saved = await send(batch, revision);
    } catch (refused) {
      if (viaSignedIn || !(refused instanceof ApiError) || refused.code !== NOTE_HELD_CODE
        || ownWordsOverHeldNotes({ ...get(), objects, baseObjects: sentBase }).length > 0) throw refused;
      // Refused for a held note, so not stored.
      unheardSaves().failed(thisSave, false);
      const stale = await saveLeavingOutOfDateNotes(objects, batch, recordedNotes(sentBase), revision, send,
        () => session === configurationSession && get().configId === configId);
      if (stale === null) throw refused;
      ({ saved, left: outOfDate, unsettled, stoppedBy, sent: sentInLanded } = stale);
      refusedWords = refused.message;
    }
    // The server may have accepted the old document. It no longer owns this
    // editor, its revision/history/selection, or its caller's saved feedback.
    if (session !== configurationSession || get().configId !== configId) return false;
    const serverObjects = saved.objects.map(placedObjectToEditor);
    // Whole-history id remap (placedIdsOf). If the rows cannot be aligned the
    // timeline can no longer be trusted — clear it rather than risk undo
    // resurrecting rows under dead ids.
    const placedIds = placedIdsOf(objects, saved.objects);
    const aligned = placedIds !== null;
    const idMap = placedIds ?? new Map<string, string>();
    recordRenames(idMap);
    piecesAnswered(idMap.keys());
    // The marks it carried are stored; one made since it went waits for the next.
    settlePutBackMarks(thisSave.sent);
    // The user may have kept editing while the request was in flight —
    // remap the latest state, not the snapshot captured before the await.
    const latest = get();
    if (activeHistoryGesture !== null && gestureOwnsCurrentDocument()) {
      if (aligned) {
        const objectIds = new Map(activeHistoryGesture.objectIds);
        for (const [original, current] of objectIds) objectIds.set(original, idMap.get(current) ?? current);
        for (const [localId, serverId] of idMap) objectIds.set(localId, serverId);
        activeHistoryGesture = { ...activeHistoryGesture, objectIds };
      } else {
        // An unalignable response cannot safely identify captured objects.
        activeHistoryGesture = null;
      }
    }
    const selection = useSelectionStore.getState();
    if ([...selection.selectedIds].some((id) => idMap.has(id))) {
      selection.selectMultiple([...selection.selectedIds].map((id) => idMap.get(id) ?? id));
    }
    // `serverObjects` echoes the batch as it was BEFORE the await, so
    // adopting it wholesale reverts anything the operator did during the
    // round trip — and `isDirty: false` then guarantees no autosave ever
    // pushes that work again. Detect it by reference: Zustand replaces the
    // array on every mutation, so an unchanged reference means nothing
    // happened. The asymmetry is deliberate — a false positive costs one
    // redundant save, a false negative silently loses the operator's work.
    const editedInFlight = latest.objects !== objects;
    const answered = editedInFlight
      ? latest.objects.map((object) => {
          const serverId = idMap.get(object.id);
          return serverId === undefined ? object : { ...object, id: serverId };
        })
      : serverObjects;
    // A note this save left to the server is no longer this browser's: its
    // record went with the answer, and its words come off the piece. A change
    // the person had made to it was not made: words they had put in its place
    // stay there, unsaved, and a note they had cleared stays cleared. Either
    // is refused, never said to be saved, and the refusal that named no piece
    // is now about that one: the API's sentence names words over a held note
    // (pieceNamedForRefusedSave), and a refused clear has its own (refusedClearsLine).
    const refusedNotes = notesRefusedOnLeaving(latest.objects, outOfDate);
    const noteRefused = refusedNotes.length > 0;
    // A refused clear leaves nothing unsaved: the piece is as the server has
    // it, holding the note it is shown to hold. Words the person put in a
    // note's place are unsaved, and stay so until they take them off.
    const wordsRefused = refusedNotes.some((object) => object.notes !== "");
    // Clears refused before, whose notice still stands, and these.
    const clearsRefused = [...new Set([
      ...get().noteClearsRefused,
      ...refusedNotes.filter((object) => object.notes === "").map((object) => object.id),
    ])];
    // A note the saves stopped short of vouching for stays on record, carried
    // as "Keep mine" carries one (keepingConfirmedNotes), with the person's
    // words on the piece: the next save sends it again.
    const theirWords = new Map(latest.objects.map((object) => [object.id, object.notes]));
    const nextObjects = afterLeavingOutOfDateNotes(answered, latest.objects, outOfDate, serverObjects)
      .map((object) => (unsettled.has(object.id) ? { ...object, notes: theirWords.get(object.id) ?? object.notes } : object));
    // A yielded object stays the server's: never resend an older local copy.
    const objectsAfter = snapYieldedToBase(nextObjects, serverObjects);
    // A note left to the server is never named by a later save unless this
    // browser shows it (delta review of #388 at 33a8e0ad, S2).
    const confirmedAnswer = confirmedAfterLeaving(serverObjects, objectsAfter, outOfDate, unsettled);
    const answeredBase = unsettled.size === 0
      ? confirmedAnswer
      : keepingConfirmedNotes(confirmedAnswer, sentBase.filter((object) => unsettled.has(object.id)), true);
    // Nor, after any save that lands, a note the server kept that this save
    // did not send: the piece shows it if the person has not touched its note
    // since the save went, and holds it otherwise (delta review of #388 at
    // 7a51b6e4, X1). So a save #389 settles note by note never names, as the
    // note a piece's note replaces, words a landed save's answer brought that
    // this browser has not shown on that piece; the load holds the same line
    // (XA1), and the exceptions as ruled are in lib/guest-plan-notes
    // takingNotesKeptUnsent.
    const theirNotes = new Map(latest.objects.map((object) => [idMap.get(object.id) ?? object.id, object.notes]));
    const leftToTheServer = new Set([...outOfDate.keys(), ...unsettled.keys()]);
    const { objects: shownAfter, confirmed: base } = takingNotesKeptUnsent(
      objectsAfter, answeredBase, notesSentIn(sentInLanded, leftToTheServer), theirNotes,
    );
    // The API's sentence is for words over a held note; a refused clear has its
    // own (ruling C3 on #388), and both stand in one notice when both are refused.
    const refusal = { objects: shownAfter, baseObjects: base, noteClearsRefused: noteRefused ? clearsRefused : get().noteClearsRefused };
    set({
      objects: shownAfter,
      baseObjects: base,
      history: aligned ? remapHistoryIds(latest.history, idMap) : withWayBack(emptyHistory<EditorObject>()),
      selectedObjectId: latest.selectedObjectId === null
        ? null
        : idMap.get(latest.selectedObjectId) ?? latest.selectedObjectId,
      configRevision: saved.revision,
      isDirty: editedInFlight || wordsRefused || unsettled.size > 0,
      // Saves stopped by a failure are answered by it, below.
      isSaving: stoppedBy !== null,
      lastSavedAt: new Date(),
      saveConflict: null,
      ...(noteRefused
        ? {
            saveError: saidTogether(wordsRefused ? refusedWords : null, refusedClearsLine(refusal)),
            saveErrorCode: NOTE_HELD_CODE,
            noteClearsRefused: clearsRefused,
          }
        // Nothing refused this time: a refused clear's notice still stands.
        : standingRefusal(refusal)),
      reviewLockRefused: false,
      // Its work arrived after all: nothing of it is waiting here.
      ...workArrived(latest.leftBehind, configId),
    });
    conflictServerCopy = null;
    // This save made the next revision: none sent against the same one before it landed.
    unheardSaves().forget();
    settleChangedOverColleague();
    // Same configuration, so the log's scope is unchanged and its unsent
    // tail must survive to be flushed below — but an unaligned save just
    // installed an EMPTY timeline, restarting gesture seqs at 1. Reset the
    // seal cursor alone, or the recorder goes deaf for the rest of the
    // session. Only on the unaligned branch: remapHistoryIds preserves
    // seqs, so resetting there would re-emit sealed gestures as duplicates.
    if (!aligned) actionEmitter.resume(get().history);
    // G4 slice 3: the save boundary ships the log's unsent tail, anchored
    // to the revision this save produced. Auth path only — the ingest
    // endpoint is authenticated, and public-preview planning stays local.
    if (useAuthPath) flushActionLogToServer(saved.revision);
    liveHooks?.onSaved(saved.revision, idMap);
    // What landed is kept; the failure that stopped the saves is said as any is.
    if (stoppedBy !== null) throw stoppedBy.failure;
    // Saved, but not a change the person made to a note someone else had rewritten.
    return !noteRefused;
  } catch (err) {
    if (session !== configurationSession || get().configId !== configId) return false;
    const conflict = parseRevisionConflict(err);
    // A refusal was answered before anything was stored, unless the browser
    // sent the save twice by itself and the second copy met the first (sentTwice).
    unheardSaves().failed(thisSave, conflict === null
      ? saveMayHaveLanded(err)
      : sentTwice(conflict, thisSave, useAuthStore.getState().user?.id ?? null));
    // A new piece's identity is another layout's row: nothing was stored, and
    // the person has nothing to do with it. Those pieces take their
    // replacements and the same save goes again: at most DERIVED_REPLACEMENTS
    // times so, then once more under random identities, then it fails.
    // It stays in flight throughout, so nobody waiting for it hears that it
    // failed while it is on its way (EditorBridge flushAutoSave).
    const taken = identitiesTaken(err);
    if (taken !== null && refusedBefore.length <= DERIVED_REPLACEMENTS && identitiesGivenUp(taken, lastSent, refusedBefore)) {
      const sendings = saveSendings;
      const resent = saveDocument(isAuthenticated, keeping, transport, [...refusedBefore, taken]);
      // It could not go at all (a drag began meanwhile, or the page is going): settled, the work unsaved.
      if (saveSendings === sendings) set({ isSaving: false });
      return await resent;
    }
    if (conflict !== null) {
      // Someone committed first. Read their version: in the live room this
      // client rebases onto it and saves again (once); otherwise, and always
      // during "Keep mine", it is kept to say what they changed. isSaving
      // stays true through the read, so the live client's own refetch waits
      // ("busy") instead of racing it.
      const rebase = !keeping && conflictPolicy === "rebase" && useAuthPath && rebaseRetryDepth === 0;
      if (rebase) rebaseRetryDepth += 1;
      try {
        const theirs = await readServerCopy(configId, useAuthPath);
        if (session !== configurationSession || get().configId !== configId) return false;
        // The pieces of this page's that the newer copy holds are those rows
        // (takeOwnPieces). QoL D-X2, at save time: the copy can be nothing but
        // a save of this page's that landed unheard (sent as the page hid, sent
        // twice by the browser, its answer lost). That is the save's answer,
        // not someone else's change, and nobody is asked (answerUnheardSave).
        if (theirs !== null) takeOwnPieces(theirs.revision, (theirs.objects ?? []).map(placedObjectToEditor));
        if (theirs !== null && answerUnheardSave(theirs)) return get().isDirty ? await get().saveToServer(isAuthenticated, transport) : true;
        if (rebase && theirs !== null) {
          // Live co-editing: keep this person's edits on the objects they
          // touched, take everything else from the newer copy.
          const outcome = get().adoptServerConfiguration(theirs, { whileSaving: true, requestSave: false });
          const held = get().configRevision;
          const current = outcome.status === "adopted" || outcome.status === "rebased"
            || (outcome.status === "stale" && held !== null && held >= theirs.revision);
          if (current) {
            set({ isSaving: false });
            return get().isDirty ? await get().saveToServer(isAuthenticated, transport) : true;
          }
        }
        // Summarise only the revision the 409 named: a copy the server has
        // moved past again belongs to someone else's later change.
        const theirObjects = theirs !== null && theirs.revision === conflict.currentRevision
          ? (theirs.objects ?? []).map(placedObjectToEditor)
          : null;
        conflictServerCopy = theirObjects === null || theirs === null
          ? null
          : { session, configId, revision: conflict.currentRevision, objects: theirObjects, config: theirs };
        const me = useAuthStore.getState().user?.id ?? null;
        set({
          isSaving: false,
          saveError: CONFLICT_SAVE_ERROR,
          saveErrorCode: "REVISION_CONFLICT",
          saveConflict: {
            ...conflict,
            byYou: me !== null && conflict.changedBy?.userId === me,
            theirChange: theirObjects === null ? null : summariseLayoutChange(get().baseObjects, theirObjects),
          },
        });
        return false;
      } finally {
        if (rebase) rebaseRetryDepth -= 1;
      }
    }
    const code = err instanceof ApiError ? err.code : null;
    if (code === "NETWORK_ERROR" && (!get().isOnline || !browserSaysOnline())) {
      // Offline, not failed: the work stays unsaved (and on this device);
      // coming back online saves it. isOnline follows the browser's event.
      set({ isSaving: false, ...standingRefusal(get()) });
      return false;
    }
    const message = err instanceof Error ? err.message : "Save failed";
    const choice = get().saveConflict;
    // Log the failing payload so we can see which field the server rejects.
    // Safe to log — no PII in the placed-object batch.
    // The status only: the server's message may quote the layout's own words.
    reportFailure("save-failed", { status: err instanceof ApiError && err.status > 0 ? err.status : "network" });
    // eslint-disable-next-line no-console
    console.error("[editor-store] save failed:", message, { objects });
    // Set saveError (NOT error) — leaving `error: null` keeps EditorPage's
    // main render path alive, so the Canvas stays mounted and the user
    // doesn't lose their in-progress layout.
    set({
      isSaving: false,
      // A refusal for a held note says, beside it, a refused clear still standing.
      saveError: refusedOverHeldNote(code) ? saidTogether(message, refusedClearsLine(get())) : message,
      saveErrorCode: code,
      ...(code === "CONFIG_LOCKED" ? { reviewLockRefused: true } : {}),
      // "Keep mine" over a version Studio has saved over since the choice was put: from here on the choice knows.
      ...(code === PLAN_FORMAT_NEWER_CODE && choice !== null ? { saveConflict: { ...choice, savedInStudio: true } } : {}),
    });
    return false;
  }
}

// ---------------------------------------------------------------------------
// Leaving a layout (QoL D-01, D-X3). Restored work is one undo step; another
// layout opening in this page gives the open one's unsaved work up to 2 s to
// reach the server first, and what does not arrive stays on this device.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// A planner's own pieces across a save whose answer never came (lib/unheard-save).
// ---------------------------------------------------------------------------

/**
 * The batch with each piece not yet answered under its identity, made now if
 * it has none (pieceIdentities). A new one goes into this device's copy at
 * once, so a reload sends the piece again under the same identity. Each piece
 * goes with the mark of the put-back it stands by, written nowhere else: its
 * own, still to be stored (putBackMarks), or else the one the confirmed
 * document has on its row, never one the piece on screen came back with.
 */
function withIdentities(objects: readonly EditorObject[], batch: readonly BatchObjectInput[]): readonly BatchObjectInput[] {
  const ids = identities();
  const known = ids.size;
  const confirmed = new Map(useEditorStore.getState().baseObjects.map((row) => [row.id, row.putBackAs]));
  const sent = batch.map((piece, index) => {
    const localId = objects[index]?.id;
    if (localId === undefined) return piece;
    const item = markedAs(piece, putBackMarks.get(localId)?.mark ?? confirmed.get(ids.get(localId) ?? localId));
    if (item.id !== undefined || !EDITOR_HISTORY_IDS.isLocalId(localId)) return item;
    let identity = ids.get(localId);
    if (identity === undefined) {
      identity = crypto.randomUUID();
      ids.set(localId, identity);
      pieceIdentities.minted.add(identity);
    }
    return { ...item, newId: identity };
  });
  // One was made just now: it goes into this device's copy at once.
  if (ids.size !== known) useEditorStore.setState({ keptOnDevice: keepWorkOnDevice(useEditorStore.getState()) });
  return sent;
}

/**
 * Follows pieces to the ids they go by from now on, everywhere an answer
 * takes them besides the document and the undo timeline (the caller's): words
 * being typed for one (currentPieceId), the selection, a held gesture, this
 * page's identities and the live room. The change record's unsent tail goes
 * with the next save, or as the layout is left, as after any read.
 */
function followRenames(renames: ReadonlyMap<string, string>, revision: number): void {
  if (renames.size === 0) return;
  recordRenames(renames);
  piecesAnswered(renames.keys());
  const selection = useSelectionStore.getState();
  if ([...selection.selectedIds].some((id) => renames.has(id))) {
    selection.selectMultiple([...selection.selectedIds].map((id) => renames.get(id) ?? id));
  }
  if (activeHistoryGesture !== null && gestureOwnsCurrentDocument()) {
    const objectIds = new Map(activeHistoryGesture.objectIds);
    for (const [original, current] of objectIds) objectIds.set(original, renames.get(current) ?? current);
    for (const [from, to] of renames) objectIds.set(from, to);
    activeHistoryGesture = { ...activeHistoryGesture, objectIds };
  }
  liveHooks?.onSaved(revision, renames);
}

/**
 * A newer copy of the layout, before anything else is done with it: the
 * pieces this page sent under identities the copy holds take their rows' ids
 * everywhere an answer would give them, and what the copy says of the rows
 * this page's unanswered saves sent is taken (lib/unheard-save ownPiecesIn).
 * Nothing else changes, and no piece is compared with another. `merging`: the
 * copy is being taken in with nobody asked, so a removal waiting here of a
 * table somebody has put back since is given up. Gives back the tables of the
 * removals given up.
 */
function takeOwnPieces(revision: number, copy: readonly EditorObject[], merging = false): ReadonlySet<string> {
  const s = useEditorStore.getState();
  if (s.configRevision === null || revision <= s.configRevision) return new Set();
  // A piece another page sent first under its replacement is that row (lib/unheard-save replacedIn).
  if (s.configId !== null) identitiesReplaced(replacedIn(copy, identities(), s.configId));
  const saves = unheardSaves().heldAt(configurationSession, s.configId, s.configRevision);
  const own = ownPiecesIn(copy, s, identities(), saves, (identity) => pieceIdentities.minted.has(identity),
    (identity) => pieceIdentities.broughtBack.has(identity), revision, putBackMarks, merging);
  // A table an unanswered save of this page's carried, which this copy does not hold by it. One revision on, that save
  // never landed. Later, it may have, and somebody read the table and taken it away since: going again, it is put back,
  // under a mark of its own. An identity not made on this page may have been stored by a save from before a reload.
  const rows = new Map(copy.map((row) => [row.id, row.putBackAs]));
  const carried = new Set(saves.flatMap((save) => save.sent.map((piece) => piece.id)));
  const pieces = new Map([...[...putBackMarks.keys()].map((id): [string, string] => [id, id]), ...identities()]);
  for (const [localId, identity] of revision > s.configRevision + 1 ? pieces : []) {
    const waiting = putBackMarks.get(localId);
    const mayBeStored = carried.has(identity) || !pieceIdentities.minted.has(identity);
    if (mayBeStored && (!rows.has(identity) || (waiting !== undefined && rows.get(identity) !== waiting.mark))) markPutBack(localId, waiting);
  }
  if (!own.changed) return own.givenUp;
  // A piece renamed onto a row while it is off the person's document hands no waiting mark on: they took that put-back
  // away again, and the row stands by someone else's doing. Read with the copy, the mark is known; where it was stored,
  // the confirmed document keeps it. A later step that lands on the row marks it afresh, at the press. Except where the
  // row holds that very mark: it is the person's own, stored by a save whose answer was lost, and it stays known until
  // the copy is taken in (settlePutBackMarks), or a removal of theirs would be taken for one made without knowing it.
  for (const [from, to] of own.renames) {
    if (!s.objects.some((piece) => piece.id === from) && putBackMarks.get(from)?.mark !== rows.get(to)) putBackMarks.delete(from);
  }
  followRenames(own.renames, revision);
  // Standing again by someone else's doing: a put-back of the person's own, taken away since, is not what it stands by.
  for (const id of own.givenUp) putBackMarks.delete(id);
  useEditorStore.setState({
    objects: own.objects,
    baseObjects: own.base,
    // A removal given up stands back as the copy holds it: no step may take it away, or return it, again.
    history: forgetHistoryIds(remapHistoryIds(s.history, own.renames), own.givenUp),
    selectedObjectId: s.selectedObjectId === null ? null : own.renames.get(s.selectedObjectId) ?? s.selectedObjectId,
  });
  // A removal undone is never undone in silence: the person is told, once, which table stands again and why, on the
  // channel every line about a piece is given, where the screen reader hears it (PlacementNotice, Receipt, HudNotices).
  if (own.givenUp.size === 0) return own.givenUp;
  const named = heldNoteObjectsNamed(own.objects.filter((piece) => own.givenUp.has(piece.id)), own.objects);
  const line = removalGaveWayLine(named);
  if (line !== null) postPlacementNotice(line, { namesNoPiece: namesNoPiece(named) });
  return own.givenUp;
}

/**
 * A newer copy that is nothing but a save of this page's whose answer never
 * came (lib/unheard-save ownSaveIn) is that save's answer: the version this
 * document is now saved as, and nobody is asked to choose. What the person did
 * since stays, unsaved. Run once takeOwnPieces has given its pieces their ids.
 */
function answerUnheardSave(theirs: configApi.Configuration): boolean {
  const s = useEditorStore.getState();
  if (theirs.id !== s.configId || s.configRevision === null || theirs.revision <= s.configRevision) return false;
  const copy = (theirs.objects ?? []).map(placedObjectToEditor);
  // A row whose note is kept from this browser says nothing of a note it has
  // on record there: taken off here, it may still stand.
  const onRecord = new Set(s.baseObjects.filter((piece) => piece.notes !== "").map((piece) => piece.id));
  if (copy.some((row) => row.noteHeld === true && onRecord.has(row.id))) return false;
  if (ownSaveIn(copy, unheardSaves().heldAt(configurationSession, theirs.id, s.configRevision)) === null) return false;
  takeAnsweredCopy(theirs, copy);
  return true;
}

/**
 * The copy a lost answer was taken from becomes the version this document is
 * saved as. A piece given to a colleague's later write is the copy's, as after
 * any answer (snapYieldedToBase): never sent again at the person's older value.
 */
function takeAnsweredCopy(theirs: configApi.Configuration, copy: readonly EditorObject[]): void {
  const latest = useEditorStore.getState();
  const objects = snapYieldedToBase(latest.objects, copy);
  settlePutBackMarks(copy);
  useEditorStore.setState({
    objects,
    baseObjects: copy,
    configRevision: theirs.revision,
    configName: theirs.name,
    isDirty: putBackMarksWait(objects) || changedBetween(copy, objects).size > 0,
    isSaving: false,
    lastSavedAt: theirs.updatedAt === undefined ? new Date() : new Date(theirs.updatedAt),
    ...standingRefusal(latest),
    saveConflict: null,
    reviewLockRefused: false,
    ...workArrived(latest.leftBehind, theirs.id),
  });
  conflictServerCopy = null;
  settleChangedOverColleague();
}

/** The undo label of work restored from this device. */
const RESTORE_LABEL = "Restore changes kept on this device";

/** Work kept on this device, restored as one undoable step from `base`. */
function restoreStep(base: readonly EditorObject[], kept: readonly EditorObject[]): EditorHistory<EditorObject> {
  interactionEpoch += 1;
  return recordChange(emptyHistory<EditorObject>(), {
    before: withoutPutBackMarks(base),
    after: withoutPutBackMarks(kept),
    label: RESTORE_LABEL,
    epoch: interactionEpoch,
    selectionBefore: [],
    selectionAfter: [],
  });
}

/** How long another layout waits for the open one's unsaved work. */
export const LAYOUT_CHANGE_SAVE_MS = 2_000;

/**
 * Where the open layout's work stands as another one opens: on the server;
 * on the server but for a clear of a note the API refused, whose notice still
 * stands ("clear-refused": never "saved" then, ruling R1(b) on #388; the note
 * the next layout shows says it, delta review at 33a8e0ad S1); kept on this
 * device (the note says so); or neither.
 */
export type LayoutChangeOutcome = "saved" | "clear-refused" | "kept" | "not-kept";

/** Whether work the outgoing layout could neither save nor keep is lost with a switch that goes on regardless (a load). */
function lostWithTheSwitch(outcome: LayoutChangeOutcome): boolean {
  switch (outcome) {
    case "not-kept":
      return true;
    case "saved":
    case "clear-refused":
    case "kept":
      return false;
    default: {
      const exhausted: never = outcome;
      throw new Error(`Unhandled layout change outcome ${String(exhausted)}`);
    }
  }
}

/** The last try for one document, so the slate's wait and the load after it
 *  do not try twice for work nobody has changed since. Whether this device
 *  kept the work then belongs to the answer: once that has changed, so has it. */
let layoutChangeAttempt: {
  readonly session: number;
  readonly objects: readonly EditorObject[];
  readonly keptOnDevice: boolean;
  readonly outcome: Promise<LayoutChangeOutcome>;
} | null = null;

/** The note the next layout shows about this one: its unsaved work (`kept`; null for none) and a refused clear still standing. */
function leftBehindFor(state: EditorState, kept: boolean | null): LeftBehindWork | null {
  if (state.configId === null) return null;
  const roomName = state.space?.name ?? null;
  // Shown in the next layout, the sentence says which layout it is about, by
  // the room's name as the note's own sentence names it (delta review X3).
  // One carried from an earlier layout and not yet dismissed goes on beside
  // it: a new note does not put it away (delta review X6).
  const said = [refusedClearsLine(state, layoutNamed(roomName)), state.leftBehind?.notRemoved ?? null];
  const notRemoved = saidTogether(...new Set(said));
  return {
    configId: state.configId,
    roomName,
    kept,
    // With a newer version, the choice is asked again before anything saves.
    savesOnReturn: kept === true && state.lockReason === null && state.saveConflict === null && ownVersionWaiting(state) === null,
    ...(kept === false && ownVersionKeptHere(state) ? { ownVersionKept: true } : {}),
    ...(notRemoved === null ? {} : { notRemoved }),
  };
}

/**
 * A save of the layout a note was left about has landed: none of its work is
 * waiting here after all. A refused clear's sentence in the note still stands
 * until the person dismisses it.
 */
function workArrived(note: LeftBehindWork | null, configId: string): Partial<Pick<EditorState, "leftBehind">> {
  if (note?.configId !== configId) return {};
  return { leftBehind: sentenceStanding(note) };
}

/** What a note about a layout still says once none of its work waits: a refused clear's sentence, until it is dismissed; else nothing. */
function sentenceStanding(note: LeftBehindWork): LeftBehindWork | null {
  return note.notRemoved === undefined ? null : { ...note, kept: null, savesOnReturn: false };
}

/** Nothing is left unsaved: "saved", unless a refused clear's notice stands here, whose sentence then goes in the next layout's note. */
function settledWithNothingUnsaved(state: EditorState): LayoutChangeOutcome {
  // A sentence carried from an earlier layout goes on in the note it is in.
  if (refusedClearsLine(state) === null) return "saved";
  useEditorStore.setState({ leftBehind: leftBehindFor(state, null) });
  return "clear-refused";
}

/** Nothing is unsaved on the open document. The person's own version, set aside while they look at this newer one, still waits for their choice. */
function settledWithTheOpenOneSaved(state: EditorState): LayoutChangeOutcome {
  return ownVersionWaiting(state) === null ? settledWithNothingUnsaved(state) : keptOrNot(state);
}

/** Unsaved work that stays unsaved: on this device, which the next layout's note then says, or not kept at all. */
function keptOrNot(state: EditorState): LayoutChangeOutcome {
  if (!state.keptOnDevice) return "not-kept";
  useEditorStore.setState({ leftBehind: leftBehindFor(state, true) });
  return "kept";
}

/**
 * This device keeps the person's own version, set aside for a newer one, whatever becomes of what they changed on that:
 * the copy here holds one version (inOneCopy).
 */
export function ownVersionKeptHere(state: Pick<EditorState, "configId"> = useEditorStore.getState()): boolean {
  return waitingCopyStands(state);
}

/** The person's own version, set aside for a newer one, is on this page alone. */
export function ownVersionOnlyHere(state: Pick<EditorState, "configId">): boolean {
  return ownVersionWaiting(state) !== null && !waitingCopyStands(state);
}

/** How many versions wait on this page beside the person's own: newer ones they changed, each set aside for one newer still. */
export function newerOnesWaiting(state: Pick<EditorState, "configId">): number {
  return Math.max(0, versionsWaiting(state).length - 1);
}

/**
 * The person's work on an earlier version, set aside while they look at a newer one, is open again with the choice between
 * the two: what the last Undo does, without the steps before it, each of which is a change to the newer version that would
 * save by itself. Where more than one waits it is the one they changed last, for that one stands over the others. Only
 * where nothing on the newer version is unsaved, so nothing is lost by it.
 */
export function bringOwnVersionBack(): void {
  const state = useEditorStore.getState();
  const aside = versionsWaiting(state).at(0);
  if (aside === undefined || state.isDirty || isLayoutTimelineMutationLocked()) return;
  bringBackOwnVersion(aside);
}

/** A switch the slate had held goes on. If the person's own version stays here, the next layout says so, and what does not. */
export function noteOwnVersionStays(): void {
  const state = useEditorStore.getState();
  if (ownVersionKeptHere(state)) useEditorStore.setState({ leftBehind: leftBehindFor(state, state.keptOnDevice) });
}

/** Resolve once no save is in flight for this session (or it has ended). */
function saveSettled(session: number): Promise<void> {
  if (!useEditorStore.getState().isSaving) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!state.isSaving || session !== configurationSession) {
        unsubscribe();
        resolve();
      }
    });
  });
}

/** A save in flight finishes; then what is still unsaved goes, when it can. */
async function sendOutgoingWork(session: number): Promise<void> {
  await saveSettled(session);
  if (session !== configurationSession) return;
  const state = useEditorStore.getState();
  // Offline, in review or waiting on the person's choice, a save could only fail.
  if (!state.isDirty || !state.isOnline || state.saveConflict !== null || state.lockReason !== null) return;
  const sent = await saveDocument(useAuthStore.getState().isAuthenticated, false);
  // Another flush (the planner's route unmounting) can start the same save a
  // moment before this one: that save carries the work, so wait for it.
  if (!sent && session === configurationSession && useEditorStore.getState().isSaving) await saveSettled(session);
}

async function settleOutgoingWork(session: number, timeoutMs: number, keptAtStart: boolean): Promise<LayoutChangeOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); });
  try {
    await Promise.race([sendOutgoingWork(session).catch(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
  // Another load replaced the document meanwhile: its copy here is as it was.
  if (session !== configurationSession) return keptAtStart ? "kept" : "not-kept";
  const state = useEditorStore.getState();
  return state.isDirty ? keptOrNot(state) : settledWithTheOpenOneSaved(state);
}

/**
 * Before another layout replaces the open one in this page: its unsaved work
 * gets up to `timeoutMs` to reach the server (a save in flight first). Resolves
 * "saved" when nothing is left unsaved; "clear-refused" when nothing is but a
 * refused clear's notice stands, noting its sentence for the next layout to
 * say (the switch goes on); "kept" when the work stays on this device, noting
 * it (and any such sentence) for the next layout to say; "not-kept" when it is
 * neither, so the caller decides (the slate holds the switch; a load goes on
 * and says the work is lost). Never rejects.
 */
export function saveBeforeLayoutChange(timeoutMs: number = LAYOUT_CHANGE_SAVE_MS): Promise<LayoutChangeOutcome> {
  const state = useEditorStore.getState();
  if (state.configId === null) return Promise.resolve("saved");
  if (!state.isDirty) return Promise.resolve(settledWithTheOpenOneSaved(state));
  const session = configurationSession;
  if (layoutChangeAttempt?.session === session && layoutChangeAttempt.objects === state.objects && layoutChangeAttempt.keptOnDevice === state.keptOnDevice) {
    return layoutChangeAttempt.outcome;
  }
  const outcome = settleOutgoingWork(session, timeoutMs, state.keptOnDevice);
  layoutChangeAttempt = { session, objects: state.objects, keptOnDevice: state.keptOnDevice, outcome };
  return outcome;
}

/**
 * A leaving cut short has taken back the note its answer left about the layout
 * still open. That answer is forgotten with the note, so the next leaving of
 * the layout tries the save again and notes afresh: a remembered "kept" would
 * close the layout with nothing said about work that is only on this device.
 */
export function forgetLayoutChangeAttempt(): void {
  layoutChangeAttempt = null;
}

/**
 * Close the open layout at a boundary in this page (the slate's room switch),
 * as a load of another layout would: the open gesture is sealed into the
 * action log and the log's unsent tail is sent against the last saved
 * revision, then the editor resets. Its unsaved work should already have had
 * its chance (saveBeforeLayoutChange); the device copy keeps what did not go.
 */
export function closeLayout(): void {
  const state = useEditorStore.getState();
  actionEmitter.flush(state.history);
  if (state.configRevision !== null && !state.isPublicPreview) flushActionLogToServer(state.configRevision);
  state.reset();
}

/**
 * The page is going: write its unsaved work to this device now, a pointer
 * gesture's frames included (they are otherwise written at its end). The copy
 * of the person's own version, set aside for a newer one, says the same as
 * before; written again it is kept for its thirty days from now, when the
 * layout was last open here. With no room for that it stands as it was.
 */
export function keepUnsavedWorkOnDevice(): void {
  const state = useEditorStore.getState();
  if (state.configId === null || signedOutHere() || !hasUnsavedWork(state)) return;
  if (waitingCopyStands(state)) {
    const stood = copyHereIsOf;
    keepWorkOnDevice(state);
    copyHereIsOf = stood;
    return;
  }
  useEditorStore.setState({ keptOnDevice: keepWorkOnDevice(state) });
}

useEditorStore.subscribe((state, previous) => {
  // Attendance is session-only and belongs to the committed configuration.
  // View changes, failed loads, same-config reloads and furniture history must
  // preserve it; a different committed draft must not inherit the old target.
  // (Keeping unsaved work on this device happens inside set: deriveSaveFacts.)
  // So do the Share lens's inputs and last link: one client's event title,
  // message and proposal link never reach the next layout opened in this tab
  // (audit editor-cockpit-2-1, web-lib-state-6). The lighting rig is saved
  // nowhere and every plan opens with an empty one: a rig put in for one
  // layout never feeds the lenses that read the rig (Lighting, Costs, Power,
  // Rigging, Ops) on the next one.
  if (state.configId !== previous.configId) {
    useCockpitStore.getState().setPlannedGuestCount(null);
    useShareStore.getState().reset();
    useLightingRigStore.getState().startNewLayout();
  }
});

// The browser's network, for as long as the editor exists. Going offline
// also explains a save that just failed for want of one: that is offline,
// not a failure to show.
subscribeOnlineStatus((online) => {
  const state = useEditorStore.getState();
  const explainedByOffline = !online && state.saveErrorCode === "NETWORK_ERROR";
  useEditorStore.setState({
    isOnline: online,
    ...(explainedByOffline ? standingRefusal(state) : {}),
  });
});
if (useEditorStore.getState().isOnline !== readOnlineStatus()) {
  useEditorStore.setState({ isOnline: readOnlineStatus() });
}

// A sign-out, a session that ends, or someone else signing in on this page.
// The same person confirmed again, or with a changed role, is neither.
useAuthStore.subscribe((state, previous) => {
  if (state.user?.id !== previous.user?.id) letChangeRecordGo();
});

// A phase preview opening or closing changes why the layout is view-only.
onLayoutTimelineMutationLockChange(() => {
  useEditorStore.setState({});
});

/**
 * Tabs share a layout's draft key. Another tab's clean save removes it and
 * another tab's edits overwrite it; either way this tab's "kept on this
 * device" must follow. Work this tab still holds unsaved is written back when
 * another tab removed it. An overwrite is never answered with a write, or two
 * tabs with unsaved work would rewrite each other without end.
 */
export function onPlannerDraftStorageChange(event: Pick<StorageEvent, "key" | "newValue">): void {
  const signingOut = signedOutOwnerFrom(event);
  if (signingOut !== null) {
    // Another tab is signing this person out and forgetting their drafts:
    // this tab keeps none of theirs here for the rest of this sign-in.
    const user = useAuthStore.getState().user;
    if (user?.id === signingOut) {
      signedOutUser = user;
      letChangeRecordGo();
    }
    return;
  }
  const state = useEditorStore.getState();
  if (state.configId === null) return;
  const owner = draftOwner();
  if (owner === null && !state.isPublicPreview) return;
  if (event.key !== null && event.key !== plannerDraftKeyFor(state.configId, owner)) return;
  const removed = event.key === null || event.newValue === null;
  copyHereIsOf = null;
  // A pointer gesture writes its result at its end (endHistoryGesture).
  if (removed && hasUnsavedWork(state) && !gestureOwnsCurrentDocument() && !signedOutHere()) {
    useEditorStore.setState({ keptOnDevice: keepWorkOnDevice(state) });
    return;
  }
  // Written though it may say so already: with work unsaved in two versions it does, and which of them is here has changed.
  useEditorStore.setState({ keptOnDevice: false });
}

if (typeof window !== "undefined") window.addEventListener("storage", onPlannerDraftStorageChange);

// The scene's stores and commands ask which pieces hold a note this browser is
// not shown without loading this store (lib/guest-plan-notes).
registerHeldNotes(() => heldNoteIds(useEditorStore.getState()), () => carriedNoteIds(useEditorStore.getState()));

// A row that leaves the confirmed document is kept as it was last confirmed there (lastConfirmed), for the open layout.
useEditorStore.subscribe((now, was) => {
  if (now.configId !== was.configId) lastConfirmed.clear();
  else if (now.baseObjects !== was.baseObjects) {
    const standing = new Set(now.baseObjects.map((row) => row.id));
    for (const row of was.baseObjects) if (!standing.has(row.id)) lastConfirmed.set(row.id, row);
  }
});

// This page holds its lock for its lifetime, so another tab can tell its
// in-progress drafts from those a closed page left behind.
holdPlannerPageLock();

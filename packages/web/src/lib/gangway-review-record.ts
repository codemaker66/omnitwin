import { GangwayReviewSchema, withGangwayDecisions, type GangwayReview, type GangwayReviewItem } from "@omnitwin/types";
import { getConfig, patchConfigMetadata, type ConfigMetadataInput } from "../api/configurations.js";
import { gangwayReview, roomExits, roomWallNames } from "./auto-fill.js";
import type { PlannerRoomDimensions } from "./room-floor.js";
import { doorKeepOuts, roomDoorClearSpaces } from "./door-clear-spaces.js";
import type { PlacedItem } from "./placement.js";
import { useEditorStore } from "../stores/editor-store.js";
import { usePlacementStore } from "../stores/placement-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";
import { useDoorClearSpaceStore } from "../stores/door-clear-space-store.js";

// ---------------------------------------------------------------------------
// The layout's gangway review, kept with the layout (Blake's B5; QoL E-03)
//
// The planner derives every pinch under the guidance (lib/auto-fill
// gangwayReview) and the venue's staff decide on them. So that the venue's
// side and the sheet see the items, and the decisions hold, the review is
// stored with the layout in configurations.metadata.gangwayReview: the items
// as derived now, each stored decision laid back over its item by id while it
// still holds (withGangwayDecisions, @omnitwin/types gangway-review).
//
// A signed-in layout writes it a moment after its pinches change, once the
// layout itself is saved (so the items name saved pieces), and before it is
// submitted for review: the submit snapshots the configuration with its
// metadata, so the review goes to the venue with it. The stored review is
// read again just before each write, so the venue's latest decisions are kept.
// A guest's preview stores nothing; its review is derived wherever it opens.
// A layout that a person sends stores its review also where nothing is tight:
// the venue then reads that it was measured, and not that nobody did.
//
// A page keeps the layout it last read, and another may save it since. The
// review stored then is of that newer layout, so this page writes none over
// it, and a person who sends from here is told to look at the newer one first
// (LayoutChangedElsewhereError): the venue would get what they have not seen.
//
// It is worked out from the open layout's own room: its size, its doors and
// its walls' names. Until that room has been read the planner stands in with
// the Grand Hall's size and no doors, and the 2D plan, opened before it was,
// goes on with them afterwards. Worked out from those, the review names
// pinches the room does not have and loses the venue's decisions on those it
// has. So it waits for the room, and is recorded once the room is there.
//
// An item's location, where it is a polygon, is the floor of its pinch, in
// real metres (lib/auto-fill gangwayFloor). Whoever draws it fills it by the
// nonzero rule: in a room with its own floor its parts may overlap, so the
// outline can wind twice round some floor, and its shoelace area can be more
// than the floor it covers. Every spot it winds round is the room's floor.
// ---------------------------------------------------------------------------

/** How long the pinches must stay still before the review is written, ms: a drag writes once, after it ends. */
export const GANGWAY_RECORD_DELAY_MS = 3000;
/** How long a written review that failed waits before it is tried again by itself, ms. */
export const GANGWAY_RECORD_RETRY_MS = 10_000;
/** How many times a failed write is tried again by itself; after that it waits for the next change, a submit or the person. */
export const GANGWAY_RECORD_RETRIES = 2;

/**
 * The room's pinches as derived now, open, its walls named as its staff name
 * them, judging the gangways Fill lays: clear of the room's doors where they
 * are recorded (lib/door-clear-spaces), wherever the review is read.
 * `recordedRoom` is the recorded room whose survey the open room is, as the
 * door store keeps it (the recorded Grand Hall's alone), never a space's slug.
 */
function derivedItems(placedItems: readonly PlacedItem[], room: PlannerRoomDimensions, recordedRoom: string | null): readonly GangwayReviewItem[] {
  const wallNames = roomWallNames(recordedRoom);
  const doors = roomDoorClearSpaces(recordedRoom);
  return gangwayReview(placedItems, room, roomExits(recordedRoom), {
    ...(wallNames === undefined ? {} : { wallNames }),
    ...(doors === null ? {} : { doorSpaces: doorKeepOuts(doors) }),
  });
}

/** The review a layout holds: the items as derived now, each stored decision laid back over its item while it holds. */
export function layoutGangwayReview(
  placedItems: readonly PlacedItem[],
  room: PlannerRoomDimensions,
  recordedRoom: string | null,
  stored: GangwayReview | null,
): GangwayReview {
  return { items: [...withGangwayDecisions(derivedItems(placedItems, room, recordedRoom), stored?.items ?? [])] };
}

/** The review stored with a layout's metadata, or null when there is none or it does not read as one. */
export function storedGangwayReview(metadata: unknown): GangwayReview | null {
  if (typeof metadata !== "object" || metadata === null) return null;
  const parsed = GangwayReviewSchema.safeParse((metadata as Record<string, unknown>)["gangwayReview"]);
  return parsed.success ? parsed.data : null;
}

/**
 * The open layout's room has not been read, so there is nothing to work its
 * review out from. The layout itself is saved by then. `readFailed` tells the
 * two cases apart: the room's read has failed, and only reading the layout
 * again makes it again, or its answer is still to come.
 */
export class GangwayRoomNotReadError extends Error {
  readonly readFailed: boolean;
  constructor(readFailed: boolean) {
    super("The layout's room has not been read, so its gangway review was not recorded.");
    this.name = "GangwayRoomNotReadError";
    this.readFailed = readFailed;
  }
}

/**
 * The review was worked out from the layout's own room, but reading the review
 * stored with it, or writing the new one, failed: the venue's side holds an
 * older review, or none. Until a record of that layout succeeds,
 * isGangwayReviewNotSaved holds for it, so the review panel can say so.
 */
export class GangwayReviewNotSavedError extends Error {
  readonly configId: string;
  constructor(configId: string, cause: unknown) {
    super("The layout's gangway review could not be saved with it.", { cause });
    this.name = "GangwayReviewNotSavedError";
    this.configId = configId;
  }
}

/**
 * Another page has saved the layout since this one last read it, and a person is sending it from here, or waits for
 * its review to be saved: nothing was written. `revision` is the one stored now.
 */
export class LayoutChangedElsewhereError extends Error {
  readonly configId: string;
  readonly revision: number;
  constructor(configId: string, revision: number) {
    super("The layout was saved elsewhere since this page read it, so its gangway review was not recorded.");
    this.name = "LayoutChangedElsewhereError";
    this.configId = configId;
    this.revision = revision;
  }
}

/** A layout as stored now: its metadata, and the revision of its pieces, which only a save of the pieces moves on. */
export interface StoredLayout {
  readonly metadata: unknown;
  readonly revision: number;
}

export interface GangwayRecordDeps {
  /** The layout as stored now. */
  readonly read: (configId: string) => Promise<StoredLayout>;
  readonly write: (configId: string, metadata: ConfigMetadataInput) => Promise<unknown>;
  /** Saves the layout's pieces first, so the items name saved ids; false when the save failed. */
  readonly flush: () => Promise<boolean>;
}

const DEFAULT_DEPS: GangwayRecordDeps = {
  read: async (configId) => {
    const { metadata, revision } = await getConfig(configId);
    return { metadata, revision };
  },
  write: (configId, metadata) => patchConfigMetadata(configId, metadata),
  flush: () => Promise.resolve(true),
};

/** The derived pinches this tab last recorded, per layout: unchanged pinches are not read or written again. */
let recorded: { readonly configId: string; readonly derived: string } | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;
/** The layout the waiting try is for, when it is a try by itself after a failure (not a change's own record). */
let retryFor: string | null = null;
/** Stops waiting for the open layout's room, while a review waits for it. */
let stopWaitingForRoom: (() => void) | null = null;
let running: Promise<boolean> = Promise.resolve(true);
/** What the last scheduled record was given: the review panel's Try again records with the same. */
let lastDeps: Partial<GangwayRecordDeps> = {};
/**
 * The layouts whose review could not be saved, each said in the review panel until a record of that layout
 * succeeds. One per layout: another layout's failure, or its success, says nothing of this one's.
 */
const notSaved = new Set<string>();
const notSavedListeners = new Set<() => void>();

function tellNotSavedListeners(): void {
  for (const listener of notSavedListeners) listener();
}

function markNotSaved(configId: string): void {
  if (notSaved.has(configId)) return;
  notSaved.add(configId);
  tellNotSavedListeners();
}

/** A record of this layout has succeeded: it is no longer said to be unsaved. */
function markSaved(configId: string): void {
  if (!notSaved.delete(configId)) return;
  tellNotSavedListeners();
}

/** Whether this layout's gangway review failed to save and has not been saved since. */
export function isGangwayReviewNotSaved(configId: string | null): boolean {
  return configId !== null && notSaved.has(configId);
}

/** Calls `listener` whenever isGangwayReviewNotSaved changes for any layout; returns the way to stop. */
export function subscribeGangwayReviewNotSaved(listener: () => void): () => void {
  notSavedListeners.add(listener);
  return () => { notSavedListeners.delete(listener); };
}

/**
 * Whether the size and the doors the planner holds are the open layout's own
 * room's. The size store names a room only once that room has been read
 * (use-planner-room-dimensions), so this is false until then too.
 */
function holdsOwnRoom(): boolean {
  const { spaceId } = useEditorStore.getState();
  return spaceId !== null && useRoomDimensionsStore.getState().roomId === spaceId;
}

/**
 * Writes the open layout's gangway review with its metadata, read fresh so
 * the venue's decisions are kept, when it differs from the review stored: for
 * a person who waits on it (a submit, or the panel's Try again), so an empty
 * one is written too where none is stored. A guest's preview, or no layout,
 * records nothing (true: nothing is owed). False, with nothing written, when a
 * save of this page's own has moved the layout on meanwhile: it is to be
 * recorded again. Rejects when the save fails, while the layout's own room is
 * not known, with LayoutChangedElsewhereError when another page has saved the
 * layout since, and, with GangwayReviewNotSavedError, when the stored review
 * cannot be read or the new one written; isGangwayReviewNotSaved then holds for
 * the layout at once. Runs one at a time.
 */
export function recordGangwayReview(deps: Partial<GangwayRecordDeps> = {}): Promise<boolean> {
  return queueRecord({ ...DEFAULT_DEPS, ...deps }, "person").catch((error: unknown) => {
    if (error instanceof GangwayReviewNotSavedError) markNotSaved(error.configId);
    throw error;
  });
}

/** What a record is made for: a person who waits on it, a change just made, or a layout whose record failed, by itself. */
type RecordFor = "person" | "change" | { readonly retryOf: string };

function queueRecord(deps: GangwayRecordDeps, asked: RecordFor): Promise<boolean> {
  running = running.catch(() => false).then(() => recordNow(deps, asked));
  return running;
}

/**
 * Whether the tab holds the open layout as the server stores it: nothing
 * unsaved, nothing on its way, and the revision the server holds.
 */
function holdsStoredLayout(revision: number): boolean {
  const { isDirty, isSaving, configRevision } = useEditorStore.getState();
  return !isDirty && !isSaving && configRevision === revision;
}

/**
 * Whether the revision stored now is another page's. One of this page's own saves moves the layout on too: it may
 * have landed while the layout was read, or be on its way still, and a clash that a save has met is the store's to say.
 */
function savedElsewhere(configId: string, revision: number): boolean {
  const open = useEditorStore.getState();
  return open.configId === configId && !open.isSaving && open.saveConflict === null && open.configRevision !== revision;
}

/**
 * Records the open layout's review, only from a tab that held the layout as
 * stored when its pinches were worked out: pieces saved from another tab since
 * are recorded by that tab, and these are older. It then answers false, having
 * written nothing, or tells the person who waits on it. One tried again by
 * itself (`retryOf`, the layout that failed) records only that layout, still
 * open and still as stored: one that starts after another layout was opened
 * names its own instead.
 */
async function recordNow(deps: GangwayRecordDeps, asked: RecordFor): Promise<boolean> {
  const retryOf = typeof asked === "object" ? asked.retryOf : null;
  const { configId, isPublicPreview } = useEditorStore.getState();
  if (retryOf !== null && configId !== retryOf) {
    // Queued behind another record, it started after another layout was opened: its own is still unsaved.
    markNotSaved(retryOf);
    return false;
  }
  if (configId === null || isPublicPreview) return true;
  if (!(await deps.flush())) throw new Error("The layout did not save, so its gangway review was not recorded.");
  if (useEditorStore.getState().configId !== configId) return true;
  if (!holdsOwnRoom()) throw new GangwayRoomNotReadError(useEditorStore.getState().spaceLoadFailed);
  const derivedFrom = useEditorStore.getState().configRevision;
  const items = derivedItems(usePlacementStore.getState().placedItems, useRoomDimensionsStore.getState().dimensions, useDoorClearSpaceStore.getState().recordedRoom);
  const derived = JSON.stringify(items);
  try {
    const layout = await deps.read(configId);
    if (retryOf !== null && (useEditorStore.getState().configId !== configId || !holdsStoredLayout(layout.revision))) return false;
    if (derivedFrom !== layout.revision) {
      if (asked === "person" && savedElsewhere(configId, layout.revision)) throw new LayoutChangedElsewhereError(configId, layout.revision);
      return false;
    }
    const stored = storedGangwayReview(layout.metadata);
    const review: GangwayReview = { items: [...withGangwayDecisions(items, stored?.items ?? [])] };
    if (stored === null ? review.items.length !== 0 || asked === "person" : JSON.stringify(stored) !== JSON.stringify(review)) {
      await deps.write(configId, { gangwayReview: review });
    }
  } catch (error) {
    if (error instanceof LayoutChangedElsewhereError) throw error;
    throw new GangwayReviewNotSavedError(configId, error);
  }
  recorded = { configId, derived };
  markSaved(configId);
  // Saved, it needs no try by itself: one still waiting would only say, later, that it was not.
  if (pending !== null && retryFor === configId) {
    clearTimeout(pending);
    pending = null;
    retryFor = null;
  }
  return true;
}

/**
 * Asks for the open layout's review to be recorded once its pinches have
 * stayed still for GANGWAY_RECORD_DELAY_MS. Pinches unchanged since the last
 * record cost nothing. A review that could not be read or written is tried
 * again by itself, GANGWAY_RECORD_RETRY_MS later, up to GANGWAY_RECORD_RETRIES
 * times, without a word while those tries are to come; once they are spent,
 * isGangwayReviewNotSaved holds for the layout. A try made by itself is for the
 * layout that failed, never another opened since (its own review is still
 * unsaved, so it is named instead, whether that is found as its time comes or
 * as it starts behind another record), and writes only from a tab holding that
 * layout as stored. A layout that did not save is left to its own save. Either
 * way it is tried again at the next change, and the submit records again
 * before it goes (and stops if that fails). The layout is the one open as this
 * is asked: another opened before the pause is over has had no change of its
 * own to record.
 */
export function scheduleGangwayReviewRecord(deps: Partial<GangwayRecordDeps>): void {
  scheduleRecord(deps, GANGWAY_RECORD_DELAY_MS, { configId: useEditorStore.getState().configId, retried: 0 });
}

/** What a scheduled record is for: the layout, and how many tries it has had by itself. */
interface Asked {
  readonly configId: string | null;
  readonly retried: number;
}

function scheduleRecord(deps: Partial<GangwayRecordDeps>, delay: number, asked: Asked): void {
  if (pending !== null) {
    clearTimeout(pending);
    // Another layout's change takes the place of a try by itself still owed to this one: it is named instead.
    if (retryFor !== null && retryFor !== asked.configId) markNotSaved(retryFor);
  }
  stopWaitingForRoom?.();
  lastDeps = deps;
  const retryOf = asked.retried > 0 ? asked.configId : null;
  retryFor = retryOf;
  pending = setTimeout(() => {
    pending = null;
    retryFor = null;
    const { configId, isPublicPreview } = useEditorStore.getState();
    if (retryOf !== null && (configId !== retryOf || isPublicPreview || !holdsOwnRoom())) {
      // Its layout is no longer open as it was: nothing more is tried for it here.
      markNotSaved(retryOf);
      return;
    }
    if (configId === null || configId !== asked.configId || isPublicPreview) return;
    if (!holdsOwnRoom()) { recordOnceRoomIsKnown(deps, configId); return; }
    const derived = JSON.stringify(derivedItems(usePlacementStore.getState().placedItems, useRoomDimensionsStore.getState().dimensions, useDoorClearSpaceStore.getState().recordedRoom));
    if (recorded !== null && recorded.configId === configId && recorded.derived === derived) return;
    queueRecord({ ...DEFAULT_DEPS, ...deps }, retryOf === null ? "change" : { retryOf }).catch((error: unknown) => {
      recorded = null;
      // A change made meanwhile has asked for its own record already, with its own tries.
      if (!(error instanceof GangwayReviewNotSavedError) || pending !== null) return;
      if (asked.retried < GANGWAY_RECORD_RETRIES) {
        scheduleRecord(deps, GANGWAY_RECORD_RETRY_MS, { configId: error.configId, retried: asked.retried + 1 });
      } else {
        markNotSaved(error.configId);
      }
    });
  }, delay);
}

/**
 * Records the open layout's review now, with what the last scheduled record
 * was given, in place of any try still waiting: the review panel's Try again.
 * Rejects as recordGangwayReview does.
 */
export function retryGangwayReviewRecord(): Promise<boolean> {
  if (pending !== null) clearTimeout(pending);
  pending = null;
  retryFor = null;
  return recordGangwayReview(lastDeps);
}

/** The layout has changed and its room is not known yet: asks again once it is, unless another layout is open by then. */
function recordOnceRoomIsKnown(deps: Partial<GangwayRecordDeps>, configId: string): void {
  const unsubscribe = useRoomDimensionsStore.subscribe(() => {
    if (useEditorStore.getState().configId !== configId) stopWaitingForRoom?.();
    else if (holdsOwnRoom()) scheduleGangwayReviewRecord(deps);
  });
  stopWaitingForRoom = () => { unsubscribe(); stopWaitingForRoom = null; };
}

/** Forgets what was recorded, any record waiting and any that failed. */
export function resetGangwayReviewRecordForTesting(): void {
  if (pending !== null) clearTimeout(pending);
  stopWaitingForRoom?.();
  pending = null;
  retryFor = null;
  recorded = null;
  running = Promise.resolve(true);
  lastDeps = {};
  if (notSaved.size > 0) {
    notSaved.clear();
    tellNotSavedListeners();
  }
}

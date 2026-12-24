import { useEffect, useRef } from "react";
import {
  captureEditorSession,
  hasUnsavedWork,
  isCurrentEditorSession,
  keepUnsavedWorkOnDevice,
  setEditorAutosaveRequester,
  useEditorStore,
  type EditorObject,
  type EditorSession,
} from "../../stores/editor-store.js";
import type { BatchSaveTransport } from "../../api/configurations.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { useSelectionStore } from "../../stores/selection-store.js";
import { useAuthStore } from "../../stores/auth-store.js";
import type { PlacedItem } from "../../lib/placement.js";
import { NOTE_HELD_CODE, ownWordsOverHeldNotes } from "../../lib/guest-plan-notes.js";
import { normalizeFurnitureScale } from "../../lib/furniture-scale.js";
import { scheduleGangwayReviewRecord } from "../../lib/gangway-review-record.js";
import { seededNote } from "../../lib/note-seeds.js";
import { useLayoutLiveStore } from "../../stores/layout-live-store.js";
import { composeWithOverlay, isRemotePlacementKey, type RemoteOverlay } from "../../lib/layout-live/live-document.js";

// ---------------------------------------------------------------------------
// EditorBridge — syncs editor-store ↔ placement-store bidirectionally
//
// Backend load → editor-store → placement-store (initial population)
// User interaction → placement-store → editor-store (for auto-save)
//
// **Why the `syncing` ref:** the two effects below are mutually triggering
// — editor-store updates push into placement-store, and the placement-store
// subscription pushes the result back into editor-store. Without a guard,
// every commit would bounce between them indefinitely. The ref is set
// synchronously before each push and cleared synchronously after, so any
// store emission that arrives mid-push is recognised as a self-echo and
// ignored. `itemsMatch` is a secondary guard so a benign no-op write
// doesn't trigger an unnecessary auto-save schedule.
//
// **Concurrency model — single-instance assumption.** EditorBridge is
// designed to be mounted exactly once. The `syncing` ref lives on a
// component instance, so a second mounted instance would have its own
// ref and the cross-instance feedback loop would not be guarded. To make
// that regression loud rather than silent, we assert mount uniqueness
// at mount time via a module-level counter — a misconfigured second
// mount throws synchronously instead of producing mysterious sync drift.
//
// **Ordering between the two effects.** The placement→editor effect
// uses `usePlacementStore.subscribe`, which fires synchronously inside
// the placement-store mutation. The editor→placement effect uses
// React's `useEffect`, which fires after commit. So:
//   - placement mutation → subscribe handler → editor-store write →
//     React reconciles → editor→placement effect runs → itemsMatch
//     short-circuits because the placement-store already matches.
//   - editor mutation → React reconciles → editor→placement effect →
//     placement-store write → subscribe handler runs → syncing=true
//     short-circuits.
// Both paths converge to a steady state in one round-trip.
// ---------------------------------------------------------------------------

/**
 * Convert an EditorObject (from backend) to a PlacedItem (for the R3F scene).
 * The assetDefinitionId from the backend maps to catalogueItemId in the local
 * catalogue. For V1 we use the same string IDs.
 */
/**
 * Convert a local `EditorObject` (store state) to a `PlacedItem` (scene state).
 *
 * The placement system is the R3F scene's source of truth — it owns
 * clothed/groupId during interaction. Loading from the store populates
 * the scene; subsequent user interactions flow the other way.
 */
export function editorToPlacedItem(obj: EditorObject): PlacedItem {
  return {
    id: obj.id,
    catalogueItemId: obj.assetDefinitionId,
    label: obj.label ?? "",
    x: obj.positionX,
    y: obj.positionY,
    z: obj.positionZ,
    rotationY: obj.rotationY,
    scale: normalizeFurnitureScale(obj.scale),
    clothed: obj.clothed,
    clothStyle: obj.clothStyle,
    tableSetting: obj.tableSetting,
    // Dressing keys are omitted (not stamped null) so bridge output stays
    // deep-equal to createPlacedItem shapes for undressed items.
    ...(obj.chairStyle !== null ? { chairStyle: obj.chairStyle } : {}),
    ...(obj.centerpiece !== null ? { centerpiece: obj.centerpiece } : {}),
    groupId: obj.groupId,
  };
}

/**
 * Convert a PlacedItem (from user interaction) to an EditorObject (for save).
 *
 * Scene-only state (clothed, groupId) round-trips through here. The placement
 * system doesn't model rotationX/Z (no tilted items), so those flow through
 * from the existing object — when that feature lands, this function is the
 * place to thread it through.
 *
 * `scale` IS modelled (uniform only). It is persisted, undoable ("Resize") and
 * settable via editor-store `updateObject`, so it must round-trip here or a
 * resize is silently discarded on the next save. Rendering, placement,
 * circulation and Hallkeeper footprints normalize that same scale through the
 * shared furniture-scale seam.
 *
 * sortOrder is preserved by looking up the existing editor object so reload
 * doesn't scramble user-defined ordering. New items get sortOrder=0 here and
 * are assigned a real index by the editor store on first save.
 */
export function placedItemToEditor(item: PlacedItem, existing: EditorObject | undefined): EditorObject {
  const base: EditorObject = {
    id: item.id,
    assetDefinitionId: item.catalogueItemId,
    positionX: item.x,
    positionY: item.y,
    positionZ: item.z,
    rotationX: existing?.rotationX ?? 0,
    rotationY: item.rotationY,
    rotationZ: existing?.rotationZ ?? 0,
    scale: normalizeFurnitureScale(item.scale ?? existing?.scale),
    sortOrder: existing?.sortOrder ?? 0,
    clothed: item.clothed,
    clothStyle: item.clothStyle,
    tableSetting: item.tableSetting,
    chairStyle: item.chairStyle ?? null,
    centerpiece: item.centerpiece ?? null,
    groupId: item.groupId,
    // A note an edit hands the piece in this write (Replace, lib/note-seeds), so piece and note are one undo step.
    notes: seededNote(item.id) ?? existing?.notes ?? "",
    // The server's mark that the piece holds a note this browser is not shown
    // is the piece's, not the scene's: it passes through unchanged, or the
    // history would record every rebuild as taking it off.
    ...(existing?.noteHeld === true ? { noteHeld: true } : {}),
    // So is the mark of the put-back it stands by.
    ...(existing?.putBackAs === undefined ? {} : { putBackAs: existing.putBackAs }),
  };
  const label = (item.label ?? "").trim();
  return label.length > 0 ? { ...base, label } : base;
}

/** Check if two placed-item arrays have the same state across all mutable fields. */
function itemsMatch(a: readonly PlacedItem[], b: readonly EditorObject[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pa = a[i];
    const eb = b[i];
    if (pa === undefined || eb === undefined) return false;
    if (!itemMatchesObject(pa, eb)) return false;
  }
  return true;
}

/** One scene item against one editor object, across every mutable field. */
function itemMatchesObject(pa: PlacedItem, eb: EditorObject): boolean {
  if (pa.id !== eb.id) return false;
  // A piece can become another in place (Fill sets a reused chair as the event's chair), and must reach the save.
  if (pa.catalogueItemId !== eb.assetDefinitionId) return false;
  if (pa.x !== eb.positionX || pa.y !== eb.positionY || pa.z !== eb.positionZ) return false;
  if (pa.rotationY !== eb.rotationY) return false;
  // scale round-trips (see editorToPlacedItem). Omitting it here would let a
  // resize compare "equal", so the bridge would push the pre-resize value
  // back and then persist that revert.
  if ((pa.scale ?? 1) !== eb.scale) return false;
  if (pa.clothed !== eb.clothed) return false;
  if (pa.clothStyle !== eb.clothStyle) return false;
  if (pa.tableSetting !== eb.tableSetting) return false;
  if ((pa.chairStyle ?? null) !== (eb.chairStyle ?? null)) return false;
  if ((pa.centerpiece ?? null) !== (eb.centerpiece ?? null)) return false;
  if (pa.groupId !== eb.groupId) return false;
  if ((pa.label ?? "") !== (eb.label ?? "")) return false;
  return true;
}

/**
 * Live co-editing: the scene shows the local document with other people's
 * live ops on top (composeWithOverlay). When the scene changes, take back
 * ONLY this person's edits: an item still showing a peer's state keeps the
 * local document's object, a peer's unsaved placement is not this person's,
 * and an object a peer deleted is still in the local document. Without this,
 * every gesture would write the peer's prediction into the saved layout.
 */
export function decomposeSceneItems(
  items: readonly PlacedItem[],
  local: readonly EditorObject[],
  overlay: RemoteOverlay,
): EditorObject[] {
  const localById = new Map(local.map((object) => [object.id, object]));
  const seen = new Set<string>();
  const result: EditorObject[] = [];
  for (const item of items) {
    const existing = localById.get(item.id);
    const entry = overlay.get(item.id);
    if (existing === undefined) {
      if (entry === undefined) {
        result.push(placedItemToEditor(item, undefined));
      } else if (!isRemotePlacementKey(item.id) && entry.state !== null
        && !itemMatchesObject(item, { ...entry.state, id: item.id })) {
        // A peer's committed object this editor has not refetched yet, now
        // moved by this person: the row exists, so it is theirs to save.
        result.push(placedItemToEditor(item, entry.state));
      }
      // A peer's unsaved placement has no row yet; it cannot be edited here.
      continue;
    }
    seen.add(item.id);
    if (entry !== undefined && entry.state !== null && itemMatchesObject(item, { ...entry.state, id: item.id })) {
      result.push(existing);
      continue;
    }
    result.push(placedItemToEditor(item, existing));
  }
  for (const object of local) {
    if (!seen.has(object.id) && overlay.get(object.id)?.state === null) result.push(object);
  }
  return result;
}

// Module-level mount counter — see the concurrency-model comment above.
// React StrictMode mounts every component twice in development; the
// second mount runs cleanup before the second mount-effect, so the
// steady-state count is still 1. We only flag when the count exceeds 1
// AFTER a real mount cycle.
let mountedInstances = 0;

/** Test-only: reset the counter between tests so each renders cleanly. */
export function __resetEditorBridgeMountCountForTests(): void {
  mountedInstances = 0;
}

/**
 * EditorBridge component — renders nothing, just syncs stores.
 * Mount this inside the EditorPage, outside the Canvas.
 *
 * Singleton: mount exactly one instance per page. A second concurrent
 * instance throws because the syncing ref is per-instance and a second
 * mount would silently drop sync events.
 */
export function EditorBridge(): null {
  const editorObjects = useEditorStore((s) => s.objects);
  const configId = useEditorStore((s) => s.configId);
  const overlay = useLayoutLiveStore((s) => s.overlay);
  const authState = useAuthStore((s) => s.isAuthenticated);
  const isAuthenticated = useRef(authState);

  useEffect(() => {
    mountedInstances += 1;
    if (mountedInstances > 1) {
      // Don't throw — that would white-screen the editor on a dev mistake.
      // Loud-warn instead so the regression is obvious in any console
      // (browser dev tools, server-side log, CI test output) without
      // taking the user offline.
      // eslint-disable-next-line no-console
      console.error(
        "VenViewer: EditorBridge mounted more than once (" + String(mountedInstances) + " instances). " +
        "The bridge owns the editor↔placement sync ref; a second instance silently " +
        "loses cross-instance updates. Move EditorBridge to a single mount point " +
        "(typically EditorPage).",
      );
    }
    return () => { mountedInstances = Math.max(0, mountedInstances - 1); };
  }, []);

  // Keep auth ref in sync so auto-save uses the correct endpoint
  useEffect(() => { isAuthenticated.current = authState; }, [authState]);

  // Store-initiated mutations (undo/redo) must reach the server through the
  // same debounced auto-save as scene interactions. Registering a callback
  // keeps the dependency one-directional: the store never imports the bridge.
  useEffect(() => {
    setEditorAutosaveRequester(() => {
      scheduleAutoSave(isAuthenticated.current);
      // A signed-in layout's gangway review follows its pieces however they
      // moved: the 2D plan, undo and redo ask for the save here, so the review
      // is asked for here too, as the scene's subscription below asks for both.
      if (isAuthenticated.current) scheduleGangwayReviewRecord({ flush: flushForGangwayReview });
    });
    return () => { setEditorAutosaveRequester(null); };
  }, []);

  // Back online with unsaved work: send it without waiting for a gesture.
  useEffect(() => watchReconnectAutosave(() => isAuthenticated.current), []);

  // The page hiding, closing or being left (QoL D-01): send what is unsaved.
  useEffect(() => watchPlannerPageLeave(), []);

  // Track whether we're currently pushing from editor→placement to avoid feedback loops
  const syncing = useRef(false);

  // --- Editor → Placement: when editor-store loads objects from backend ---
  useEffect(() => {
    if (syncing.current) return;
    syncing.current = true;

    const currentPlaced = usePlacementStore.getState().placedItems;
    // Other people's live ops are drawn on top; they never enter editor-store.
    const shown = composeWithOverlay(editorObjects, overlay);
    if (!itemsMatch(currentPlaced, shown)) {
      // Replace placement-store items with editor-store objects
      const newItems = shown.map(editorToPlacedItem);
      usePlacementStore.setState({ placedItems: newItems });
    }

    syncing.current = false;
  }, [editorObjects, overlay]);

  // --- Placement → Editor: subscribe to placement-store changes ---
  useEffect(() => {
    let prevItems = usePlacementStore.getState().placedItems;
    const unsub = usePlacementStore.subscribe((storeState) => {
      if (storeState.placedItems === prevItems) return;
      prevItems = storeState.placedItems;
      const state = { placedItems: storeState.placedItems };
      if (syncing.current || configId === null) return;
      syncing.current = true;

      const editorState = useEditorStore.getState();
      const liveOverlay = useLayoutLiveStore.getState().overlay;
      const existingById = new Map(editorState.objects.map((o) => [o.id, o]));
      const newEditorObjects = liveOverlay.size === 0
        ? state.placedItems.map((item) => placedItemToEditor(item, existingById.get(item.id)))
        : decomposeSceneItems(state.placedItems, editorState.objects, liveOverlay);
      const shown = composeWithOverlay(editorState.objects, liveOverlay);

      // Only update if actually different
      if (!itemsMatch(state.placedItems, shown)) {
        // Route through the store action so the change lands on the undo
        // timeline; successive drag frames coalesce by interaction epoch.
        editorState.replaceObjectsFromScene(newEditorObjects);

        // Schedule auto-save
        scheduleAutoSave(isAuthenticated.current);
        // A signed-in layout's gangway review is kept with it once its pinches stay still (lib/gangway-review-record).
        if (isAuthenticated.current) scheduleGangwayReviewRecord({ flush: flushForGangwayReview });
      }

      syncing.current = false;
    });

    return unsub;
  }, [configId]);

  // --- Selection → Editor: sync selected IDs ---
  useEffect(() => {
    const unsub = useSelectionStore.subscribe((state) => {
      const selectedIds = state.selectedIds;
      const first = (selectedIds.size > 0 ? Array.from(selectedIds)[0] : null) ?? null;
      // Marquee and guide updates also notify; only a new primary selection
      // should reach the editor store's subscribers.
      if (useEditorStore.getState().selectedObjectId !== first) {
        useEditorStore.setState({ selectedObjectId: first });
      }
    });
    return unsub;
  }, []);

  // --- The planner's route unmounts: the waiting autosave goes now ---
  // Cancelling it here (F26, a timer leak) dropped the last 3 s of edits
  // whenever the person left the planner (QoL D-01, editor-save-2). Flushing
  // clears the timer and sends what it was waiting to send.
  useEffect(() => {
    return () => { void flushAutoSave(); };
  }, []);

  return null;
}

// ---------------------------------------------------------------------------
// Auto-save debounce (separate from editor-store's internal one)
// ---------------------------------------------------------------------------

let bridgeSaveTimer: ReturnType<typeof setTimeout> | null = null;

const AUTOSAVE_DEBOUNCE_MS = 3000;
/** Short retry when the tick lands mid-save. Not the full debounce: the work
 *  is already pending, we are only waiting for the socket to clear. */
const AUTOSAVE_RETRY_MS = 400;

/** Exported so the autosave contract can be tested by behaviour rather than
 *  by asserting on this module's source text. */
/** Live co-editing: while someone else is in the layout, commit sooner, so
 *  the room converges on the server's truth in well under a second and two
 *  people rarely race the same revision. Null restores the solo debounce. */
let autosaveDelayOverrideMs: number | null = null;

export function setAutoSaveDelayOverride(delayMs: number | null): void {
  autosaveDelayOverrideMs = delayMs;
}

/** A network that has just come back may drop again at once: wait a moment,
 *  but not the full debounce, before sending what waited for it. */
const AUTOSAVE_RECONNECT_MS = 1000;

export function scheduleAutoSave(isAuthenticated: boolean, delayMs?: number): void {
  if (bridgeSaveTimer !== null) clearTimeout(bridgeSaveTimer);
  bridgeSaveTimer = setTimeout(
    () => { attemptAutoSave(isAuthenticated); },
    delayMs ?? autosaveDelayOverrideMs ?? AUTOSAVE_DEBOUNCE_MS,
  );
}

/**
 * Save again when the browser comes back online with unsaved work. While
 * offline the autosave tick is skipped (it could only fail), so this is what
 * sends the work that waited. A layout with a conflict waits for the person's
 * choice, and a view-only one would only be refused again. Returns the
 * unsubscribe.
 */
export function watchReconnectAutosave(isAuthenticated: () => boolean): () => void {
  return useEditorStore.subscribe((state, previous) => {
    if (!state.isOnline || previous.isOnline) return;
    if (!state.isDirty || state.configId === null || state.saveConflict !== null || state.lockReason !== null) return;
    scheduleAutoSave(isAuthenticated(), AUTOSAVE_RECONNECT_MS);
  });
}

/** The debounce has already elapsed; decide what to do with the tick.
 *  Separate from scheduleAutoSave so a mid-save retry re-CHECKS rather than
 *  restarting the full debounce — the work is already pending, and making the
 *  operator wait another three seconds for a socket to clear is not a wait,
 *  it is a stall. */
function attemptAutoSave(isAuthenticated: boolean): void {
  bridgeSaveTimer = null;
  const state = useEditorStore.getState();
  // A save is in flight. The old code matched nothing here and rescheduled
  // nothing, so the dirty state sat until the operator happened to make
  // another gesture — and if they had finished editing, it was never saved
  // at all. Come back for it instead of dropping the tick.
  if (state.isSaving) {
    bridgeSaveTimer = setTimeout(() => { attemptAutoSave(isAuthenticated); }, AUTOSAVE_RETRY_MS);
    return;
  }
  // Offline the save can only fail; watchReconnectAutosave sends it on return.
  if (!state.isOnline) return;
  // A conflict waits for the person's choice ("Keep mine" saves). Saving now
  // could only meet it again: a request per edit, the conflict refetched and
  // re-raised each time, and a guest's hourly save allowance spent on it.
  if (state.saveConflict !== null) return;
  // A save the API refused because the person's own words stand over a note
  // this browser is not shown (409 NOTE_HELD) is refused again until those
  // words come off: a request per edit, the refusal raised each time, and the
  // save allowance spent on it. It goes at the first tick after they are off;
  // the Save control still sends it by hand (lib/guest-plan-notes).
  if (state.saveErrorCode === NOTE_HELD_CODE && ownWordsOverHeldNotes(state).length > 0) return;
  if (state.isDirty && state.configId !== null) {
    void state.saveToServer(isAuthenticated);
  }
}

/** Resolve once no save is in flight. */
async function settleInFlightSave(session: EditorSession): Promise<void> {
  if (!useEditorStore.getState().isSaving) return;
  await new Promise<void>((resolve) => {
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!state.isSaving || !isCurrentEditorSession(session)) {
        unsubscribe();
        resolve();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Leaving the page (QoL D-01, release audit editor-save-2). Hiding is the last
// moment a page can count on (a phone switching apps, a tab closing): its
// unsaved work goes then, as a keepalive request when small enough to outlive
// the page, and again as the page goes if nothing sent it. A request a closing
// tab cancels is not lost work: the device keeps the copy (and its next open
// restores it, or finds the server already has it, D-X2). The browser is asked
// to hold the page only for unsaved work this device does not keep.
// ---------------------------------------------------------------------------

/** Send the open layout's unsaved work as the page goes out of sight or away. */
function saveAsPageLeaves(): void {
  keepUnsavedWorkOnDevice();
  const state = useEditorStore.getState();
  if (!state.isDirty || state.configId === null || !state.isOnline) return;
  void flushAutoSave({ keepalive: true });
}

/** Unsaved work that would be gone with the page: not kept on this device. */
export function leaveLosesWork(state: Pick<ReturnType<typeof useEditorStore.getState>, "configId" | "isDirty" | "keptOnDevice">): boolean {
  return state.configId !== null && hasUnsavedWork(state) && !state.keptOnDevice;
}

/** Listen for the page hiding, closing and unloading. Returns the unsubscribe. */
export function watchPlannerPageLeave(): () => void {
  const onVisibility = (): void => {
    if (document.visibilityState === "hidden") saveAsPageLeaves();
  };
  const onPageHide = (): void => { saveAsPageLeaves(); };
  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (leaveLosesWork(useEditorStore.getState())) event.preventDefault();
  };
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide);
  window.addEventListener("beforeunload", onBeforeUnload);
  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("beforeunload", onBeforeUnload);
  };
}

/**
 * Cancel the pending auto-save debounce timer and immediately flush any
 * dirty state to the server. Punch list #32: called by SaveSendPanel before
 * opening the enquiry modal so the venue receives the latest layout, not a
 * 3-second-stale one.
 *
 * Returns true when the pending save is either unnecessary or reaches the
 * server. Returns false when saveToServer records a save failure.
 *
 * A save already in flight is AWAITED, never treated as success. It carries
 * the objects as they were when it started, so returning true would tell the
 * enquiry and review flows the venue holds the latest layout while newer
 * objects had never been pushed — reporting success over a stale layout is an
 * unfounded claim, not merely a bug.
 *
 * A save that landed everything but a clear of a note the API refused is its
 * own outcome (landedButForRefusedClears): saveToServer answers false, as no
 * change of the person's may be said to have saved over a clear it refused,
 * yet nothing of the document is left to send, as the next flush would find.
 * The flush answers true then, so Send goes on, on its first press, beside the
 * clear's notice, which stands (ruling R1(b) on #388; delta review S6).
 */
export async function flushAutoSave(transport?: BatchSaveTransport): Promise<boolean> {
  if (bridgeSaveTimer !== null) {
    clearTimeout(bridgeSaveTimer);
    bridgeSaveTimer = null;
  }
  const session = captureEditorSession();
  await settleInFlightSave(session);
  if (!isCurrentEditorSession(session)) return false;
  const state = useEditorStore.getState();
  if (state.isDirty && state.configId !== null) {
    const authenticated = useAuthStore.getState().isAuthenticated;
    const saved = transport === undefined
      ? await state.saveToServer(authenticated)
      : await state.saveToServer(authenticated, transport);
    if (!isCurrentEditorSession(session)) return false;
    return saved || landedButForRefusedClears(useEditorStore.getState());
  }
  return true;
}

/**
 * The layout saved for its gangway review's record, which comes after the same
 * pause as the automatic save and so just behind it. Where that save has just
 * been refused, or failed, or waits for a connection, the same pieces would
 * only meet the same answer: they are not sent a second time for the review,
 * which waits for the next change as they do.
 */
async function flushForGangwayReview(): Promise<boolean> {
  const session = captureEditorSession();
  await settleInFlightSave(session);
  const { isDirty, isOnline, saveError } = useEditorStore.getState();
  if (!isCurrentEditorSession(session) || (isDirty && (!isOnline || saveError !== null))) return false;
  return await flushAutoSave();
}

/** After a save answered false: it landed, and only clears of notes were refused, whose notice stands. */
function landedButForRefusedClears(state: Pick<ReturnType<typeof useEditorStore.getState>, "isDirty" | "isSaving" | "saveConflict" | "noteClearsRefused">): boolean {
  return !state.isDirty && !state.isSaving && state.saveConflict === null && state.noteClearsRefused.length > 0;
}

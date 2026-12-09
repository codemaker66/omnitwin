// ---------------------------------------------------------------------------
// Layout Recall (goal 03, S5): a saved layout that opens assembles itself.
//
// This small module loads with the planner; the Assembly itself loads only
// where it may play (flag.ts: by default, the first time a layout opens on
// this device). It watches the editor store for a saved layout finishing its
// load and, unless this device has already seen that layout, holds the room
// empty at once (floor/presentation-channel.ts), so the furniture is never
// seen before it is summoned. The Assembly (GrandAssembly.tsx) takes the hold
// over once the drawn Grand Hall is there to play in. If the room turns out
// to be another one, or nothing takes the hold over in time, the furniture is
// let go as placed: a hold can never hide a layout for good. On a device that
// asks for reduced motion nothing is held for an opening nobody asked to see
// play: the layout is there at once. A replay
// (Present) is asked for only while the Assembly is on its stage, at rest,
// over a furnished floor: nothing else would take it up.
// ---------------------------------------------------------------------------

import { useEffect } from "react";
import { create } from "zustand";
import { prefersReducedMotion } from "../../lib/reduced-motion.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import {
  currentFurniturePresentation,
  publishFurniturePresentation,
  type PresentationFrame,
} from "../presentation-channel.js";

export interface AssemblyRequest {
  readonly nonce: number;
  /** The layout that opened, or null for a replay of whatever is open. */
  readonly configId: string | null;
  readonly reason: "open" | "replay";
  /**
   * Someone asked to see this show: a press on Present, or an opening whose own
   * link names it (`?assembly=accio`). A show asked for plays even on a device
   * that asks for reduced motion; one that only came with its layout does not
   * (Blake, 8 December 2026).
   */
  readonly asked: boolean;
}

interface RecallState {
  /** A layout opened, or a replay asked for, that the Assembly has not yet taken up. */
  readonly request: AssemblyRequest | null;
  /** Whether the Assembly is holding the room or playing now. */
  readonly active: boolean;
  /** Whether the Skip has sped the show up. */
  readonly fast: boolean;
  /** Bumped to send the show straight to its end (the Skip's second press). */
  readonly skipNonce: number;
  /** When the Assembly last gave the room back (`performance.now()`): the Skip settles from here. */
  readonly restedAt: number;
  /** Whether the Assembly is on its stage (mounted over the drawn hall), so a replay asked for now is taken up. */
  readonly onStage: boolean;
}

export const useAssemblyRecallStore = create<RecallState>()(() => ({
  request: null, active: false, fast: false, skipNonce: 0, restedAt: Number.NEGATIVE_INFINITY, onStage: false,
}));

/** Layouts this device has watched assemble, or furnished itself: the first-open rule passes them by. */
const SEEN_KEY = "venviewer.assembly.seen";
/** The most layouts the device remembers (the oldest are forgotten first). */
const SEEN_LIMIT = 200;

function readSeen(): string[] {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY);
    const parsed: unknown = raw === null ? [] : JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** Whether this device has already seen this layout assemble, or furnished it itself. */
export function hasSeenLayout(configId: string): boolean {
  return readSeen().includes(configId);
}

/** Remember that this device has seen this layout: by default it then opens as placed. */
export function markLayoutSeen(configId: string): void {
  const seen = readSeen().filter((id) => id !== configId);
  seen.push(configId);
  try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-SEEN_LIMIT))); } catch { /* a convenience only */ }
}

/** The empty room: every piece hidden while the room is readied. */
export const EMPTY_ROOM: PresentationFrame = { pieces: new Map(), others: "hidden" };

/** The longest a hold waits for the Assembly to take it over once nothing it needs is still on its way, ms. */
export const HOLD_LIMIT_MS = 8000;

/**
 * The longest a hold waits in all while the Assembly's stage or code is still
 * on its way, ms. A phone's cold first load can take longer than HOLD_LIMIT_MS
 * to draw the hall and fetch the Assembly, and letting the hold lapse then
 * would drop the Assembly with it.
 */
export const HOLD_CAP_MS = 45_000;

let holdTimer: ReturnType<typeof setTimeout> | null = null;
/** When the current hold began (Date.now()). */
let holdSince = 0;
/** Whether the Assembly's stage or code is still on its way (set by the planner). */
let stageComing = false;
let nonce = 0;
/** Whether this device asks for the Assembly (set by the planner while it is mounted). */
let asked = false;
/** Whether a layout plays on every open here, seen or not (`?assembly=accio`; set by the planner). */
let playsEveryOpen = false;
/** Whether this open's own link asks for the show (set by the planner): its openings are asked for. */
let linkAsks = false;
/**
 * The layout last announced, so a reload of the same layout (a save conflict) does not replay it. It is kept
 * while that reload has the page show its loading screen in the planner's place (useAssemblyRecall's cleanup).
 */
let announced: string | null = null;
/** A layout that finished loading before the planner said whether it asks for the Assembly. */
let unannounced: string | null = null;

function clearHoldTimer(): void {
  if (holdTimer !== null) clearTimeout(holdTimer);
  holdTimer = null;
}

/** Let the hold lapse after `ms`, unless the Assembly's stage or code is still on its way (up to HOLD_CAP_MS). */
function armHoldTimer(ms: number): void {
  holdTimer = setTimeout(() => {
    holdTimer = null;
    const waited = Date.now() - holdSince;
    if (stageComing && waited < HOLD_CAP_MS) {
      armHoldTimer(Math.min(HOLD_LIMIT_MS, HOLD_CAP_MS - waited));
      return;
    }
    releaseHold();
    useAssemblyRecallStore.setState({ request: null });
  }, ms);
}

/** Hold the room empty until the Assembly takes it over, or for HOLD_LIMIT_MS once nothing is on its way. */
export function holdRoomEmpty(): void {
  clearHoldTimer();
  publishFurniturePresentation(EMPTY_ROOM);
  holdSince = Date.now();
  armHoldTimer(HOLD_LIMIT_MS);
}

function setStageComing(next: boolean): void {
  if (stageComing === next) return;
  stageComing = next;
  // Everything has arrived: the Assembly gets the whole limit from now to take the hold over.
  if (!next && holdTimer !== null) {
    clearHoldTimer();
    armHoldTimer(HOLD_LIMIT_MS);
  }
}

/** The Assembly owns the room from here: the hold no longer lapses on its own. */
export function takeHold(): void {
  clearHoldTimer();
}

/** Let the furniture go as placed, if it is only being held. */
export function releaseHold(): void {
  clearHoldTimer();
  if (currentFurniturePresentation() === EMPTY_ROOM) publishFurniturePresentation(null);
}

function announce(configId: string): void {
  announced = configId;
  unannounced = null;
  // The first-open rule: a layout this device has already seen opens as placed.
  if (!playsEveryOpen && hasSeenLayout(configId)) return;
  // A device that asks for reduced motion is shown the layout as placed at once, unless this opening's own link
  // asks for the show: nothing is held for a show that will not play.
  if (prefersReducedMotion() && !linkAsks) return;
  nonce += 1;
  useAssemblyRecallStore.setState({ request: { nonce, configId, reason: "open", asked: linkAsks } });
  holdRoomEmpty();
}

type EditorState = ReturnType<typeof useEditorStore.getState>;

/** A saved layout has just finished loading with something in it. */
function layoutOpened(state: EditorState, previous: EditorState): string | null {
  if (state.configId === null || state.isLoading || state.error !== null || state.objects.length === 0) return null;
  if (!previous.isLoading && previous.configId === state.configId) return null;
  return state.configId;
}

useEditorStore.subscribe((state, previous) => {
  // This device furnished the layout itself (a save of this same layout went through with pieces in it).
  if (previous.isDirty && !state.isDirty && !previous.isLoading && !state.isLoading
    && state.configId !== null && state.configId === previous.configId && state.objects.length > 0) {
    markLayoutSeen(state.configId);
  }
  const opened = layoutOpened(state, previous);
  if (opened === null || opened === announced) return;
  if (asked) announce(opened);
  else unannounced = opened;
});

/**
 * How long a press is still the show's once the Assembly gives the room back, ms: a hurried show can end under a
 * press already on its way. The Skip stays this long, fading (AssemblyReplay.tsx), and no replay is asked for
 * within it: asking for one takes a person longer than this to read and decide.
 */
export const REPLAY_SETTLE_MS = 600;

/**
 * Ask for the Assembly again over the layout that is open (Present). Only the Assembly on its stage takes a
 * request up, so it is asked for only while the Assembly is there and at rest (a request mid-show starts the show
 * over, and one within REPLAY_SETTLE_MS of its end came with a press meant for the show) and the floor has
 * furniture (an empty floor would hold the room for a show with nothing in it). Returns whether it asked.
 */
export function requestAssemblyReplay(): boolean {
  const { onStage, active, request, restedAt } = useAssemblyRecallStore.getState();
  if (!onStage || active || request !== null || performance.now() - restedAt < REPLAY_SETTLE_MS) return false;
  if (usePlacementStore.getState().placedItems.length === 0) return false;
  nonce += 1;
  useAssemblyRecallStore.setState({ request: { nonce, configId: useEditorStore.getState().configId, reason: "replay", asked: true } });
  return true;
}

/** The Skip, first press: the show plays on, at speed. */
export function speedUpAssembly(): void {
  if (useAssemblyRecallStore.getState().active) useAssemblyRecallStore.setState({ fast: true });
}

/** The Skip, second press: the show goes straight to its end. */
export function skipAssemblyToEnd(): void {
  useAssemblyRecallStore.setState((state) => ({ skipNonce: state.skipNonce + 1 }));
}

/**
 * Whether the next press on the Skip ends the show. It does once the show has been hurried. On a device that asks
 * for reduced motion it does from the start: a show played on at speed is more motion, so there the Skip is only
 * ever the way out.
 */
export function pressEndsAssembly(fast: boolean, reducedMotion: boolean): boolean {
  return fast || reducedMotion;
}

/**
 * A press on the Skip, or on Present while the show plays: the first plays it on at speed, a second goes straight
 * to the end (on a device that asks for reduced motion the first does: pressEndsAssembly). It reads what the
 * Assembly is doing now, not what the last frame drew: the show can end in between.
 */
export function hurryAssembly(): void {
  const { active, fast } = useAssemblyRecallStore.getState();
  if (!active) return;
  if (pressEndsAssembly(fast, prefersReducedMotion())) skipAssemblyToEnd();
  else speedUpAssembly();
}

/** The Assembly has taken up (or turned down) this request. */
export function consumeAssemblyRequest(request: AssemblyRequest): void {
  if (useAssemblyRecallStore.getState().request?.nonce === request.nonce) useAssemblyRecallStore.setState({ request: null });
}

/**
 * The planner's side of Layout Recall. `wanted`: this device asks for the
 * Assembly. `stage`: the drawn Grand Hall is there for it to play in, so it
 * mounts there. `elsewhere`: the open room is known not to be one it plays in.
 * `coming`: the Assembly may still play here, but the room is not yet known,
 * so a hold waits for it (up to HOLD_CAP_MS). `always`: a layout plays on
 * every open here, seen or not. `askedByLink`: this open's own link asks for
 * the show, so its openings count as asked for and play even on a device that
 * asks for reduced motion.
 *
 * A stage the Assembly is not yet on is on its way too: the Assembly mounts
 * only once its code is in and the 3D view has built the hall, and that first
 * build can hold the page for seconds (T-742). A hold waits for it until the
 * Assembly is on its stage (`onStage`), up to HOLD_CAP_MS.
 */
export function useAssemblyRecall(
  wanted: boolean, stage: boolean, elsewhere: boolean, coming = false, always = false, askedByLink = false,
): void {
  const onStage = useAssemblyRecallStore((state) => state.onStage);
  useEffect(() => {
    if (!wanted) return undefined;
    asked = true;
    playsEveryOpen = always;
    // Set before any layout is announced below: one already open is announced as asked for, or not, by this.
    linkAsks = askedByLink;
    // A layout that finished loading before the planner was told, or before
    // this module was even loaded (the planner's code arrives after the layout).
    const open = useEditorStore.getState();
    const loaded = open.configId !== null && !open.isLoading && open.error === null && open.objects.length > 0;
    if (loaded && open.configId !== announced) announce(open.configId);
    else if (unannounced !== null && unannounced === open.configId) announce(unannounced);
    return () => {
      asked = false;
      playsEveryOpen = false;
      linkAsks = false;
      stageComing = false;
      // Leaving the planner: the next time it opens a layout, that is an opening again. The open layout loading
      // again (a save conflict's reload) only has the page show its loading screen in the planner's place: that
      // is not leaving, and the layout stays announced.
      const editor = useEditorStore.getState();
      if (!(editor.isLoading && editor.configId === announced)) announced = null;
      unannounced = null;
      releaseHold();
      useAssemblyRecallStore.setState({ request: null, active: false, fast: false });
    };
  }, [always, askedByLink, wanted]);

  useEffect(() => {
    if (!wanted || stage || !elsewhere) return;
    // Not a room the Assembly plays in: the layout is shown as placed.
    releaseHold();
    useAssemblyRecallStore.setState({ request: null });
  }, [elsewhere, stage, wanted]);

  useEffect(() => {
    setStageComing(wanted && (coming || (stage && !onStage)));
  }, [coming, onStage, stage, wanted]);
}

/** Tests: forget every opening and hold. */
export function resetAssemblyRecallForTests(): void {
  clearHoldTimer();
  holdSince = 0;
  stageComing = false;
  asked = false;
  playsEveryOpen = false;
  linkAsks = false;
  announced = null;
  unannounced = null;
  nonce = 0;
  try { window.localStorage.removeItem(SEEN_KEY); } catch { /* none to forget */ }
  publishFurniturePresentation(null);
  useAssemblyRecallStore.setState({
    request: null, active: false, fast: false, skipNonce: 0, restedAt: Number.NEGATIVE_INFINITY, onStage: false,
  });
}

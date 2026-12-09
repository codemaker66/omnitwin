import type { Camera } from "three";
import type { Space } from "../../api/spaces.js";
import { getCatalogueItem } from "../../lib/catalogue.js";
import { SET_STAGGER, type FurnitureLanding, type FurnitureLandingListener } from "../../lib/furniture-motion.js";
import type { PlacedItem } from "../../lib/placement.js";
import { reportAsync, shielded } from "../../lib/report-async.js";
import { bodyFor } from "../../lib/set-down/bodies.js";
import { CASCADE_STEP_DB, planCascade, type CascadePiece } from "../../lib/set-down/cascade.js";
import {
  SetDownCancelled,
  SetDownRendererBroken,
  createSetDownRenderer,
  pageHidden,
  type SetDownRendered,
  type SetDownRenderer,
} from "../../lib/set-down/renderer.js";
import { playsAsRendered, respatializeSetDown, type SetDownDirect } from "../../lib/set-down/respatialize.js";
import { HEARD_WINDOW_S, LATEST_PRESENT_S, frameLeadFor, presentDelayFor, setDownStartTime } from "../../lib/set-down/timing.js";
import {
  beginSetDownBatch,
  getPlannerSoundSettings,
  logSetDownDrop,
  logSetDownReanchor,
  plannerAudioClock,
  plannerHallWanted,
  setPlannerHallImpulse,
  subscribePlannerSound,
  subscribePlannerSoundArmed,
  plannerClockEpoch,
  wakePlannerSound,
  type PlannerAudioClock,
  type SetDownBatch,
  type SetDownDrop,
  type SetDownPlayed,
  type SetDownReanchor,
  type SetDownVoice,
} from "../../lib/sound-registry.js";
import { useCatalogueStore } from "../../stores/catalogue-store.js";
import { editorHistoryTravels, editorLastSaveIdMap, useEditorStore } from "../../stores/editor-store.js";
import { usePlacementStore } from "../../stores/placement-store.js";
import { AheadRenders, classOf } from "./set-down-ahead.js";
import { AdaptiveRenderPolicy, type ContactTiming, type RenderClass } from "./set-down-policy.js";
import { SetDownRoom, spaceKeyOf } from "./set-down-room.js";

// ---------------------------------------------------------------------------
// The set-down driver (T-700, Task 14b): the motion's landings, rendered in the
// Worker and played on each piece's contact frame through the room the planner
// shows. SetDownSound imports it lazily (R78); nothing here renders on the main
// thread (R48), and only the registry makes sound. The room and its tail are
// set-down-room.ts's; the renders made ahead, set-down-ahead.ts's; which
// classes render ahead, set-down-policy.ts's (R100).
//
// - A batch. The pieces that start down in one task (a placement's, a
//   release's, a Lay out's) are gathered on a microtask: up to three are each
//   voiced, four or more go through the listening page's cascade (R75).
// - At drop start each voice's exact render is asked for (R76's kind and
//   speed, the ear 2-6 m from the landing, R61), and a sleeping context woken.
// - A voice is due at its slot. A batch's voices are slotted in the order they
//   land, ties in one frame in the plan's order: the k-th takes its contact, or
//   the plan's k-th gap after the slot before it, whichever is later, and plays
//   at -1 dB x k (R111, R75); a set under four keeps its 12 ms stagger for ties.
//   Every voice starts at its slot carried onto the context's clock through its
//   batch's anchor (the clock at its first contact), never before now, with
//   the contact frame's lead (R109, R112). It plays the first of: its exact
//   render, if ready by its slot; a variant rendered ahead for the same piece,
//   surfaces and room, scheduled 1/30 s before the slot to start exactly at it
//   (R108); its exact render, if that arrives within 45 ms after its slot
//   (R80). Nothing starts more than 45 ms after its slot: a voice whose slot
//   comes and goes by more than that with nothing played is dropped, and the
//   tap logs why. The policy judges each voice against its slot in the same
//   way. The surfaces under its feet are read again at contact; a change takes
//   a matching variant or the drop's render, logged stale (Review Focus 5).
//   Each voice carries its deadline, its slot + 45 ms on the page's clock, and
//   the registry drops one that cannot start by it (R118).
// - Whatever finishes a voice before its exact render answers cancels that
//   render if it is still queued (R125).
// - Silence: a landing whose gesture an undo, a redo, a reset or a load left
//   (R87, the editor's own count of its travels), or whose piece is gone
//   (R89), is dropped. Nothing is asked for before the first gesture, while
//   sound is Off, in a hidden tab, or where module Workers are refused (R83).
//   Loads, undo, redo and other people's changes never start a piece down.
// - The Worker is made at arming while sound is on (R78), in the task after the
//   arming gesture's, so a key that turns sound Off first makes none (R136), and
//   not while sound is Off; turning sound Off disposes it, and turning it on again makes a new one
//   (R119). One that breaks is made again once, 3 s later while the page is
//   shown; if that one breaks too, set-downs are silent for the page's life
//   (R122). Each break is reported once.
// - The room is heard as Trades Hall's surveyed room only while its venue is
//   not known to be another (R121): the shell tells the driver the venue's read.
// - Under reduced motion a piece is down at once: its render is asked for at
//   the announcement and it plays when the render answers (R84).
// - Every store listener and the frame are shielded: what throws in them is
//   reported, never thrown into the store or the scene's loop (R86).
// ---------------------------------------------------------------------------

const HEARD_WINDOW_MS = HEARD_WINDOW_S * 1000;
/**
 * A cascade voice's slot is looked at this long before it comes: the longest
 * a frame waits to be shown (presentDelayFor), so a variant can be scheduled
 * to start exactly at the slot though the timer fires late (R108).
 */
const SLOT_LEAD_MS = LATEST_PRESENT_S * 1000;
/** A set under four spaces each later voice at least the set's own stagger after the one before, ms (R113). */
const SET_STAGGER_MS = SET_STAGGER * 1000;
/**
 * Short of a new clock epoch, a batch is anchored again only when its audio
 * clock is this far behind the anchor's projection, s: above any step a main
 * thread has been seen to read the clock in (R114).
 */
const REANCHOR_BEHIND_S = 0.15;

/**
 * Why a batch's anchor no longer pairs the context's clock with the page's, if
 * it does not: the clock is not running, so the registry will hold the voice's
 * lead from now while it waits (R117); it ran again since the anchor (a new
 * epoch); or it is far behind the anchor's projection (R114).
 */
function reanchorReason(clock: PlannerAudioClock, anchorEpoch: number, epoch: number, behindS: number): SetDownReanchor | null {
  if (!clock.running) return "suspended";
  if (anchorEpoch !== epoch) return "resumed";
  return behindS > REANCHOR_BEHIND_S ? "behind" : null;
}

/** The driver, as the shell hears the motion and the frame loop for it. */
export interface SetDownDriver extends FurnitureLandingListener {
  /** The scene's frame, after the motion's: the contacts it heard are played here. */
  frame(deltaSeconds: number): void;
  /** Whether the room's venue is Trades Hall: true, false, or null while it is read (R121). */
  setTradesHallVenue(venue: boolean | null): void;
  /** Lets go of every subscription, timer and the Worker. */
  dispose(): void;
}

/** After its Worker breaks, the renderer is made again once, this long after, ms (R122). */
const REMAKE_AFTER_MS = 3_000;

/** Makes the Worker's client; `onBreak` hears, once, the error that broke it (R122). */
type RendererFactory = (onBreak: (error: Error) => void) => SetDownRenderer | null;
const workerRenderer: RendererFactory = (onBreak) => createSetDownRenderer({ onBreak });
let rendererFactory: RendererFactory = workerRenderer;

/** Test seam: a stand-in for the Worker's client, made at arming as the real one is. */
export function __setSetDownRendererFactoryForTests(factory: RendererFactory | null): void {
  rendererFactory = factory ?? workerRenderer;
}

interface Landing {
  readonly id: string;
  readonly landing: FurnitureLanding;
  readonly handSpeed: number;
  readonly delaySeconds: number;
  /** Reduced motion: down at once, with no contact frame. */
  readonly inPlace: boolean;
  /** The editor's travels when its gesture began (R87). */
  readonly epoch: number;
}

interface Batch {
  /** Its voices not yet played or dropped: what its first contact asks the registry for. */
  live: number;
  /** Undefined until its first contact (or first play under reduced motion); null if refused. */
  admitted: SetDownBatch | null | undefined;
  /**
   * The context's clock at its first contact, paired with that contact's own
   * time: every voice's slot is carried onto the context's clock through this
   * one pair, so the gaps between its voices are exact however the clock is
   * read (R109, R112). Anchored again when its context runs again or is not
   * running, or its clock falls far behind (R114, R117). `shift` is how much
   * later than the pair its voices start, s: a voice clamped to now moves every
   * later one by its lateness (R116). Null until its first contact.
   */
  anchor: { readonly audio: number; readonly page: number; readonly epoch: number; readonly shift: number } | null;
  /** The plan's gaps by position, ms: the k-th voice slotted keeps the k-th after the one before (R111). */
  readonly gapsMs: readonly number[];
  /** How many of its voices have been slotted. */
  slotted: number;
  /** The slot of its voice slotted last, page time. Null until its first. */
  lastSlotMs: number | null;
}

interface Contact {
  /** The page time of the contact frame. */
  readonly atMs: number;
  /**
   * When its voice is due, page time: its contact, or for a cascade voice its
   * own slot after it (R105). Its exact render is on time if ready by then,
   * late within 45 ms after, and missed past that.
   */
  readonly slotMs: number;
  /** When that frame is shown, on the context's clock, ms (for the tap). */
  readonly contactMs: number;
  /** The contact frame's wait until it is shown, s: the lead an on-time voice keeps. */
  readonly presentDelay: number;
  /** From the exact render's request to its slot, ms: the time it had. */
  readonly windowMs: number;
  /** Its direct sound as the ear hears it at contact: the dry gain every voice of it plays at, and the angle (R104). */
  readonly direct: SetDownDirect;
  readonly surface: string;
  /** The variant key at the contact: what a variant must match to stand in. */
  readonly cacheKey: string;
  /** The surfaces under the feet changed since the drop started. */
  readonly stale: boolean;
  /** Its slot on the context's clock, s, as its batch's anchor last carried it: for the tap (R129). */
  slotAudio: number;
  /** Its slot was looked at (up to 1/30 s before it): a variant scheduled if there was one, the 45 ms running. */
  dueRan: boolean;
  /** A variant was scheduled for the slot, so the exact render need not play. */
  covered: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

interface Flight {
  readonly id: string;
  /** Its exact render's job key: `exact|<room>|<piece>|<n>`. */
  readonly key: string;
  readonly batch: Batch;
  readonly cls: RenderClass;
  readonly slug: string;
  readonly landing: FurnitureLanding;
  readonly handSpeed: number;
  readonly cacheKey: string;
  readonly surfacesKey: string;
  /** Its place in the plan: ties in one frame are slotted in this order (R111). */
  readonly planIndex: number;
  /** -1 dB for each voice of its batch slotted before it (R111, R75); set at its slot. */
  levelDb: number;
  readonly epoch: number;
  readonly inPlace: boolean;
  readonly askedMs: number;
  /** The Worker had said it was ready when its render was asked for: its timing is this device's, not its start-up's. */
  readonly askedReady: boolean;
  exact: SetDownRendered | null;
  failed: boolean;
  /** How a failed render is logged when its slot is looked at: past its deadline in the Worker (R144), or failed. */
  failedDrop: "failed" | "too-late";
  contactAtMs: number | null;
  contact: Contact | null;
  done: boolean;
}

/** Ties in one frame, in their plan's order (R111). */
function byPlan(a: { readonly planIndex: number }, b: { readonly planIndex: number }): number {
  return a.planIndex - b.planIndex;
}

/** Sound on and the page shown: what every play needs, besides a context. */
function soundAllowed(): boolean {
  return getPlannerSoundSettings().mode !== "off" && !pageHidden();
}

/**
 * Starts the driver: it watches the room, the ghost and the sound's setting at
 * once, and makes the Worker's client when the first gesture makes the
 * context. `camera` is read at each drop start for where the set-down is heard;
 * `venue` is whether the room's venue is Trades Hall, as first read (R121).
 */
export function startSetDownDriver(camera: () => Camera, venue: boolean | null): SetDownDriver {
  let disposed = false;
  const policy = new AdaptiveRenderPolicy();
  let renderer: SetDownRenderer | null = null;
  let refused = false;
  /** The first gesture has made the context, and told its rate. */
  let armed = false;
  /** Workers broken this page: the first is made again once, after the second none is (R122). */
  let breaks = 0;
  /** The palette's hall impulse is asked of the Worker and not yet answered or failed (R147). */
  let hallAsked = false;
  let remake: ReturnType<typeof setTimeout> | null = null;
  /** The task after arming, in which the Worker is made (R136). */
  let arming: ReturnType<typeof setTimeout> | null = null;
  let heardVenue = venue;

  /** The editor's travels when each piece in hand was taken up: its landing's gesture began then (R87). */
  const takenUpIn = new Map<string, number>();
  let serial = 0;
  let seed = 0;
  const gathering = new Map<string, Landing>();
  let flushQueued = false;
  const flights = new Map<string, Flight>();
  const contacts: Flight[] = [];
  /** The contacts a frame lands, taken off `contacts` first: kept, so a frame makes no array. */
  const landing: Flight[] = [];

  const nowMs = (): number => performance.now();

  /** The Worker's client, unless it is not made yet, refused or broken. */
  const working = (): SetDownRenderer | null => (renderer !== null && !renderer.broken ? renderer : null);

  /** A piece by its id, or by the id the latest save gave it: a save's answer may rename it while it comes down (fix-1 Minor 5). */
  const placedItem = (id: string): PlacedItem | null => {
    const { placedItems } = usePlacementStore.getState();
    const found = placedItems.find((item) => item.id === id);
    if (found !== undefined) return found;
    const renamed = editorLastSaveIdMap().get(id);
    return renamed === undefined ? null : placedItems.find((item) => item.id === renamed) ?? null;
  };

  /** When a piece starting down was taken up: under its id, or the id it had before the latest save renamed it. */
  const takenUpEpoch = (id: string): number | undefined => {
    if (takenUpIn.size === 0) return undefined;
    let held = id;
    if (!takenUpIn.has(id)) {
      for (const [before, after] of editorLastSaveIdMap()) {
        if (after === id && takenUpIn.has(before)) held = before;
      }
    }
    const epoch = takenUpIn.get(held);
    takenUpIn.delete(held);
    return epoch;
  };

  /** A render that failed, other than by being cancelled or by its Worker breaking, which `broke` reports. */
  const failed = (error: unknown): void => {
    if (!(error instanceof SetDownCancelled || error instanceof SetDownRendererBroken)) reportAsync(new Error("A set-down render failed in the Worker", { cause: error }));
  };

  /** The Worker's client, made once the context is, while sound is on, unless the Worker broke twice (R119, R122). */
  const make = (): void => {
    if (renderer !== null || refused || !armed || breaks > 1 || getPlannerSoundSettings().mode === "off") return;
    renderer = rendererFactory(broke);
    refused = renderer === null;
    // A new Worker has none of the old one's renders ahead: they are asked again on the next frame (R154).
    if (renderer !== null) ahead.forgetAsks();
  };

  /** Its Worker broke: reported once, and the client made again once, 3 s on, when the page is shown (R122). */
  function broke(error: Error): void {
    reportAsync(new Error("The set-down Worker broke", { cause: error }));
    breaks += 1;
    if (breaks > 1 || disposed) return;
    remake = setTimeout(() => {
      remake = null;
      if (renderer?.broken === true) {
        renderer.dispose();
        renderer = null;
      }
      soundChanged();
    }, REMAKE_AFTER_MS);
  }

  const room = new SetDownRoom({ working, soundAllowed, failed, camera }, useEditorStore.getState().space, venue);

  /** Whether a landing may be rendered for at all. */
  const canSound = (): boolean => working() !== null && room.ready && soundAllowed();

  const ahead = new AheadRenders({
    working,
    canSound,
    voice: (item, landing, handSpeed, voiceSeed) => room.voice(item, landing, handSpeed, voiceSeed),
    spaceKey: () => room.spaceKey,
    placedItem,
    failed,
    now: nowMs,
  }, policy);

  // --- Flights ------------------------------------------------------------------------------

  const finish = (flight: Flight): void => {
    if (flight.done) return;
    flight.done = true;
    const contact = flight.contact;
    if (contact !== null && contact.timer !== null) {
      clearTimeout(contact.timer);
      contact.timer = null;
    }
    if (flights.get(flight.id) === flight) flights.delete(flight.id);
    flight.batch.live -= 1;
    // Its exact render is not wanted now: cancelled if it is still queued, whatever finished the voice (R125).
    if (flight.exact === null && !flight.failed) working()?.cancel((key) => key === flight.key);
  };

  const drop = (flight: Flight, why: SetDownDrop): void => {
    logSetDownDrop({
      drop: why,
      slug: flight.slug,
      ...(flight.contact === null ? {} : { contactMs: flight.contact.contactMs, slotPerfMs: flight.contact.slotMs }),
      ...(flight.exact === null ? {} : { workMs: flight.exact.workMs }),
    });
    finish(flight);
  };

  /**
   * Whether a landing may still sound now: its gesture not left by an undo, a
   * redo, a reset or a load (R87), its piece still there (R89), a context to
   * play on and sound allowed. A landing that may not is dropped or finished.
   */
  const stillHeard = (flight: Flight): { readonly item: PlacedItem; readonly clock: PlannerAudioClock } | null => {
    if (flight.epoch !== editorHistoryTravels()) {
      drop(flight, "undone");
      return null;
    }
    const item = placedItem(flight.id);
    if (item === null) {
      drop(flight, "gone");
      return null;
    }
    const clock = plannerAudioClock();
    if (clock === null || !soundAllowed()) {
      finish(flight);
      return null;
    }
    return { item, clock };
  };

  /**
   * Tells the policy how the exact render arrived for this voice; a class back
   * at its drop asks nothing ahead. A render asked for before the Worker was
   * ready also waited for its start-up, a one-off cost: it is not judged.
   */
  const judge = (flight: Flight, timing: ContactTiming, workMs: number | null): void => {
    const contact = flight.contact;
    if (flight.inPlace || contact === null || !flight.askedReady) return;
    const before = policy.mode(flight.cls);
    const after = policy.recordContact(flight.cls, { timing, workMs, windowMs: contact.windowMs });
    if (before === "ahead" && after === "exact") ahead.backToExact(flight.cls);
  };

  /**
   * A voice's slot, page time, decided at its contact. Its batch's voices are
   * slotted in the order they land, ties in one frame in the plan's order (the
   * frame sorts them): the k-th takes its contact, or the plan's k-th gap (by
   * position, not by which voice it is) after the slot before it, whichever is
   * later, and plays at -1 dB x k (R111, R75). A set under four has no gaps:
   * each later voice takes its contact, or the set's 12 ms stagger after the
   * slot before it, whichever is later, however close its touchdown's stamp
   * (R113). So no two voices of a batch start together, and landings that
   * follow the plan keep its spacing. A voice dropped after its contact still
   * spaces the next from its slot.
   */
  const slotFor = (flight: Flight, atMs: number): number => {
    const { batch } = flight;
    const k = batch.slotted;
    batch.slotted += 1;
    flight.levelDb = CASCADE_STEP_DB * k;
    const last = batch.lastSlotMs;
    const gapMs = batch.gapsMs[k] ?? 0;
    let slotMs = atMs;
    if (last !== null) slotMs = Math.max(atMs, last + (gapMs > 0 ? gapMs : SET_STAGGER_MS));
    batch.lastSlotMs = slotMs;
    return slotMs;
  };

  /**
   * The batch's first contact: the registry admits it, and its anchor pairs the
   * context's clock with that contact's own time, `atMs` (R112): the first
   * voice maps to now, every later one by exact slot differences, the whole
   * batch the shell's frame (about a millisecond) after the touchdowns'.
   */
  const beginBatch = (flight: Flight, clock: PlannerAudioClock, atMs: number): void => {
    const { batch } = flight;
    if (batch.admitted !== undefined) return;
    batch.admitted = beginSetDownBatch(batch.live);
    batch.anchor = { audio: clock.currentTime, page: atMs, epoch: plannerClockEpoch(), shift: 0 };
  };

  /**
   * Hands a voice to its batch in the registry, started as `startFor` says
   * with its deadline, its slot + 45 ms on the page's clock (R118), its frame's
   * lead, which the registry does not count as lateness (R132), and for the
   * tap its slot on the context's clock and its contact's page time (R129).
   */
  const play = (flight: Flight, contact: Contact, clock: PlannerAudioClock, render: SetDownRendered, played: SetDownPlayed): void => {
    const state = room.state;
    if (state === null) return;
    const voice: SetDownVoice = {
      render,
      startAt: startFor(flight, contact, clock, render),
      levelDb: flight.levelDb,
      directGain: contact.direct.gain,
      send: state.send,
      deadlinePerfMs: contact.slotMs + HEARD_WINDOW_MS,
      frameLeadMs: frameLeadFor(clock, contact.presentDelay, render.onsetSeconds) * 1000,
      tap: {
        slug: flight.slug,
        surface: contact.surface,
        rtMid: state.rt[3],
        contactMs: contact.contactMs,
        slotMs: contact.slotAudio * 1000,
        contactPerfMs: flight.inPlace ? flight.askedMs : contact.atMs,
        played,
        workMs: render.workMs,
      },
    };
    // Refused here (the policy's gap, burst or eight a second, or its batch's count or time used up): on the tap,
    // so Task 16 can tell it from a landing that never came (Minor 2).
    if (flight.batch.admitted?.play(voice) !== true) logSetDownDrop({ drop: "refused", slug: flight.slug, contactMs: contact.contactMs, slotPerfMs: contact.slotMs });
  };

  /** Its slot passed 45 ms ago with no exact render (R80, R105). */
  const missed = (flight: Flight): void => {
    if (flight.done) return;
    judge(flight, "miss", null);
    if (flight.contact?.covered === true) finish(flight);
    else drop(flight, "too-late");
  };

  /**
   * When a voice starts on the context's clock, for every play (R109): its
   * slot carried onto that clock through its batch's anchor, or now if that
   * has passed, plus the contact frame's lead, max(0, presentDelay - output
   * latency - onset), so it is heard as its slot is shown, never before. A
   * voice computed before its slot starts exactly there, so a cascade's gaps
   * are exact however coarsely the clock is read; a later one starts late by
   * exactly its lateness, and the batch's later voices as much later, so each
   * keeps its exact gap from the voice that actually played (R116); a voice
   * already scheduled is not moved. A single voice's slot is its contact: it
   * starts at now plus the lead, as setDownStartTime gives.
   */
  const startFor = (flight: Flight, contact: Contact, clock: PlannerAudioClock, render: SetDownRendered): number => {
    const { batch } = flight;
    let anchor = batch.anchor;
    // A clock that stopped while the page ran on no longer keeps the anchor's time: the batch is anchored again at
    // now, so later voices start at their slots; those whose slots passed meanwhile are dropped by their windows,
    // judged on the page's clock (R112). A clock not running is anchored at every use, since the registry holds the
    // voice's lead from now while it waits for the resume (R117); its context running again after not running (a
    // new clock epoch) corrects the pair once more; short of those, only a clock far behind the anchor's projection
    // does, never one read in coarse steps (R114).
    const atMs = nowMs();
    const epoch = plannerClockEpoch();
    const behindS = anchor === null ? 0 : anchor.audio + (atMs - anchor.page) / 1000 - clock.currentTime;
    const reason = anchor === null ? null : reanchorReason(clock, anchor.epoch, epoch, behindS);
    if (reason !== null) logSetDownReanchor({ reanchor: reason, behindMs: behindS * 1000 });
    if (anchor === null || reason !== null) anchor = { audio: clock.currentTime, page: atMs, epoch, shift: 0 };
    // A voice computed after its slot's time starts now, late by `lateS`: the batch's later voices start as much
    // later, so each keeps its exact gap from this one, the voice that actually played (R116). The tap reads the
    // slot as the anchor carries it, before that shift (R129).
    contact.slotAudio = anchor.audio + (contact.slotMs - anchor.page) / 1000;
    const lateS = clock.currentTime - (anchor.audio + anchor.shift + (contact.slotMs - anchor.page) / 1000);
    if (lateS > 0) anchor = { ...anchor, shift: anchor.shift + lateS };
    batch.anchor = anchor;
    return setDownStartTime(clock, contact.presentDelay, render.onsetSeconds) + Math.max(0, -lateS);
  };

  /**
   * A variant rendered ahead for `cacheKey`, heard as this landing is (R104,
   * R107): as rendered when its pan is the landing's at contact, within sin
   * 0.2, otherwise a copy moved to the landing's angle. Its dry gain is the
   * landing's either way (R57); the exact render is never moved. Null when
   * none is kept.
   */
  const variantHeard = (contact: Contact, cacheKey: string): SetDownRendered | null => {
    const kept = ahead.variantFor(cacheKey);
    if (kept === null) return null;
    if (playsAsRendered(kept.azimuthRad, contact.direct.azimuthRad)) return kept.render;
    const moved = respatializeSetDown(kept.render, kept.azimuthRad, contact.direct.azimuthRad);
    return { ...kept.render, left: moved.left, right: moved.right };
  };

  /** Its exact render, ready by its slot: played, or a variant for the surfaces it now stands on (Review Focus 5). */
  const playOnTime = (flight: Flight, contact: Contact, clock: PlannerAudioClock, exact: SetDownRendered): void => {
    judge(flight, "on-time", exact.workMs);
    const variant = contact.stale ? variantHeard(contact, contact.cacheKey) : null;
    if (variant !== null) play(flight, contact, clock, variant, "variant");
    else play(flight, contact, clock, exact, contact.stale ? "stale" : "exact");
    finish(flight);
  };

  /**
   * Its slot is near (1/30 s ahead, R108) or has come, with no exact render: a
   * variant rendered ahead stands in, started at the slot, or late by exactly
   * its lateness if the slot has passed (R109); its exact render has until
   * 45 ms after the slot (R80). Looked at more than 45 ms after its slot, it
   * is dropped, variant or not: nothing starts later than that. One whose
   * render failed is dropped as failed unless a variant stands in.
   */
  const due = (flight: Flight, contact: Contact, clock: PlannerAudioClock): void => {
    if (nowMs() > contact.slotMs + HEARD_WINDOW_MS) {
      if (flight.failed) drop(flight, flight.failedDrop);
      else missed(flight);
      return;
    }
    contact.dueRan = true;
    const variant = variantHeard(contact, contact.stale ? contact.cacheKey : flight.cacheKey);
    if (variant !== null) {
      play(flight, contact, clock, variant, "variant");
      contact.covered = true;
    }
    if (flight.failed) {
      if (contact.covered) finish(flight);
      else drop(flight, flight.failedDrop);
      return;
    }
    contact.timer = setTimeout(() => {
      contact.timer = null;
      missed(flight);
    }, Math.max(0, contact.slotMs + HEARD_WINDOW_MS - nowMs()));
  };

  /** A piece seen to land: what plays now, or at its slot, and how the policy hears it. */
  const land = (flight: Flight, presentDelay: number): void => {
    if (flight.done) return;
    const atMs = flight.contactAtMs ?? nowMs();
    const slotMs = slotFor(flight, atMs);
    sendDeadline(flight, slotMs);
    const heard = stillHeard(flight);
    if (heard === null) return;
    const { clock } = heard;
    // Only the supports and the ear can have changed since the drop started: the render input is not built again.
    const now = room.contact(heard.item, flight.landing, flight.handSpeed);
    if (now === null) {
      finish(flight);
      return;
    }
    beginBatch(flight, clock, atMs);
    const contact: Contact = {
      atMs,
      slotMs,
      contactMs: (clock.currentTime + presentDelay) * 1000,
      presentDelay,
      windowMs: slotMs - flight.askedMs,
      direct: now.direct,
      surface: now.surface,
      cacheKey: now.cacheKey,
      stale: now.surfacesKey !== flight.surfacesKey,
      slotAudio: 0,
      dueRan: false,
      covered: false,
      timer: null,
    };
    flight.contact = contact;
    if (flight.exact !== null) {
      playOnTime(flight, contact, clock, flight.exact);
      return;
    }
    // A cascade voice is due at its own slot (R105), looked at 1/30 s before it, measured from now, so a variant
    // is scheduled to start exactly at the slot however late the timer fires within that lead (R108).
    const leadMs = slotMs - SLOT_LEAD_MS - nowMs();
    if (leadMs <= 0) {
      due(flight, contact, clock);
      return;
    }
    contact.timer = setTimeout(() => {
      contact.timer = null;
      if (flight.done) return;
      const atSlot = stillHeard(flight);
      if (atSlot !== null) due(flight, contact, atSlot.clock);
    }, leadMs);
  };

  /** Reduced motion: the piece is down already, so its render plays as it answers (R84). */
  const playInPlace = (flight: Flight, render: SetDownRendered): void => {
    const heard = stillHeard(flight);
    if (heard === null) return;
    const { clock } = heard;
    const now = room.contact(heard.item, flight.landing, flight.handSpeed);
    if (now === null) {
      finish(flight);
      return;
    }
    const atMs = nowMs();
    beginBatch(flight, clock, atMs);
    const contact: Contact = {
      atMs,
      slotMs: slotFor(flight, atMs),
      contactMs: clock.currentTime * 1000,
      presentDelay: 0,
      windowMs: 0,
      direct: now.direct,
      surface: now.surface,
      cacheKey: now.cacheKey,
      stale: false,
      slotAudio: 0,
      dueRan: true,
      covered: false,
      timer: null,
    };
    flight.contact = contact;
    play(flight, contact, clock, render, "exact");
    finish(flight);
  };

  const answered = (flight: Flight, render: SetDownRendered): void => {
    if (flight.done || disposed) return;
    flight.exact = render;
    if (flight.inPlace) {
      playInPlace(flight, render);
      return;
    }
    const contact = flight.contact;
    // Ready before its contact: the contact plays it.
    if (contact === null) return;
    const atMs = nowMs();
    if (atMs > contact.slotMs + HEARD_WINDOW_MS) {
      missed(flight);
      return;
    }
    // After its contact but by its slot (a cascade voice): on time (R105). A variant already scheduled for the slot
    // plays it, so this render only finishes the voice (R108); otherwise it plays as if ready at the contact.
    if (atMs <= contact.slotMs) {
      if (contact.covered) {
        judge(flight, "on-time", render.workMs);
        finish(flight);
        return;
      }
      const heard = stillHeard(flight);
      if (heard !== null) playOnTime(flight, contact, heard.clock, render);
      return;
    }
    judge(flight, "late", render.workMs);
    if (contact.covered) {
      finish(flight);
      return;
    }
    const heard = stillHeard(flight);
    if (heard === null) return;
    play(flight, contact, heard.clock, render, "late");
    finish(flight);
  };

  const renderFailed = (flight: Flight, error: unknown): void => {
    failed(error);
    if (flight.done) return;
    flight.failed = true;
    flight.failedDrop = error instanceof SetDownCancelled && error.reason === "expired" ? "too-late" : "failed";
    // Dropped by its owner (a cancel, a newer job, sound Off): nothing more to do. Dropped by the Worker's queue,
    // unrendered past its deadline or for room (R144), it is a miss like a failed render, never ended in silence.
    if (error instanceof SetDownCancelled && error.reason !== "expired" && error.reason !== "full") {
      finish(flight);
      return;
    }
    // Before its slot is looked at, the slot decides: a variant, or nothing.
    if ((flight.contact === null || !flight.contact.dueRan) && !flight.inPlace) return;
    if (flight.contact?.covered === true) finish(flight);
    else drop(flight, flight.failedDrop);
  };

  /**
   * Tells the Worker the latest a flight's exact render may start and still be
   * heard in step: its slot + 45 ms + the longest a frame waits to be shown,
   * an upper bound on its frame's lead. One not started by then is dropped in
   * the Worker unrendered (R144).
   */
  const sendDeadline = (flight: Flight, slotMs: number): void => {
    if (flight.exact === null && !flight.failed) working()?.deadline(flight.key, slotMs + HEARD_WINDOW_MS + SLOT_LEAD_MS);
  };

  // --- Landings ------------------------------------------------------------------------------

  const flush = (): void => {
    flushQueued = false;
    if (gathering.size === 0) return;
    const landings = [...gathering.values()];
    gathering.clear();
    if (disposed) return;
    for (const landing of landings) {
      // A later start for the same piece takes its place (the latest dropStarted counts).
      const earlier = flights.get(landing.id);
      if (earlier !== undefined) finish(earlier);
      ahead.putDown(landing.id);
    }
    const worker = working();
    if (worker === null || !canSound()) return;
    const placed = new Map(usePlacementStore.getState().placedItems.map((item) => [item.id, item]));
    const present = landings.flatMap((landing) => {
      const item = placed.get(landing.id);
      return item === undefined ? [] : [{ landing, item }];
    });
    if (present.length === 0) return;
    for (const { landing, item } of present) if (!landing.inPlace) ahead.placedFromGhost(item.catalogueItemId);
    const least = Math.min(...present.map(({ landing }) => landing.delaySeconds));
    const byId = new Map(present.map((entry) => [entry.landing.id, entry]));
    const pieces: CascadePiece[] = present.map(({ landing, item }) => ({
      id: landing.id,
      family: bodyFor(getCatalogueItem(item.catalogueItemId)?.slug ?? item.catalogueItemId, item.scale).family,
      landsAfterSeconds: landing.delaySeconds - least,
    }));
    seed += 1;
    const voices = planCascade(pieces, seed);
    const batch: Batch = { live: 0, admitted: undefined, anchor: null, gapsMs: voices.map((voice) => voice.gapSeconds * 1000), slotted: 0, lastSlotMs: null };
    const askedMs = nowMs();
    for (const [planIndex, voice] of voices.entries()) {
      const entry = byId.get(voice.id);
      seed += 1;
      const gathered = entry === undefined ? null : room.voice(entry.item, entry.landing.landing, entry.landing.handSpeed, seed);
      if (entry === undefined || gathered === null) continue;
      serial += 1;
      const flight: Flight = {
        id: voice.id,
        key: `exact|${room.spaceKey}|${voice.id}|${String(serial)}`,
        batch,
        cls: classOf(entry.item.catalogueItemId),
        slug: gathered.slug,
        landing: entry.landing.landing,
        handSpeed: entry.landing.handSpeed,
        cacheKey: gathered.cacheKey,
        surfacesKey: gathered.surfacesKey,
        planIndex,
        levelDb: voice.levelDb,
        epoch: entry.landing.epoch,
        inPlace: entry.landing.inPlace,
        askedMs,
        askedReady: worker.ready,
        exact: null,
        failed: false,
        failedDrop: "failed",
        contactAtMs: null,
        contact: null,
        done: false,
      };
      batch.live += 1;
      flights.set(flight.id, flight);
      // A piece its variant covers asks for its exact render behind every uncovered piece's: at ahead priority,
      // outside its class's one render ahead (R145).
      worker.render(gathered.input, ahead.variantFor(gathered.cacheKey) === null ? "exact" : "ahead", flight.key)
        .then((render) => { answered(flight, render); }, (error: unknown) => { renderFailed(flight, error); })
        .catch(reportAsync);
    }
    if (batch.live > 0) wakePlannerSound();
  };

  const gatherLanding = (landing: Landing): void => {
    gathering.delete(landing.id);
    gathering.set(landing.id, landing);
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(() => { shielded(flush); });
  };

  // --- Subscriptions --------------------------------------------------------------------------

  // Each listener's body is shielded inline: a closure made per notification would be one per drag frame (R86).
  let space: Space | null = useEditorStore.getState().space;
  let placedItems = usePlacementStore.getState().placedItems;
  let ghostPosition = usePlacementStore.getState().ghostPosition;
  let ghostRotation = usePlacementStore.getState().ghostRotation;
  let selectedItemId = useCatalogueStore.getState().selectedItemId;

  /**
   * The space or its venue's read changed. Another room, or the same one heard
   * otherwise (R121), resets all of the old one's: every queued job, its tails,
   * its set-downs, its renders ahead. The same room heard the same way is kept.
   */
  const followRoom = (): void => {
    try {
      if (spaceKeyOf(space, heardVenue) !== room.spaceKey) {
        // Each flight cancels its own queued render as it finishes (R125), then the rest go: no job is scanned for twice.
        for (const flight of [...flights.values()]) finish(flight);
        working()?.cancel(() => true);
        gathering.clear();
        contacts.length = 0;
        takenUpIn.clear();
        ahead.changeRoom();
      }
      room.setSpace(space, heardVenue);
    } catch (error: unknown) {
      reportAsync(error);
    }
  };

  // Every editor change comes here, each drag frame among them: the room is looked at only when its space changed.
  const stopEditor = useEditorStore.subscribe((state) => {
    if (state.space === space) return;
    space = state.space;
    followRoom();
  });
  const stopPlacement = usePlacementStore.subscribe((state) => {
    try {
      if (state.placedItems !== placedItems) {
        placedItems = state.placedItems;
        room.placementChanged();
      }
      if (state.ghostPosition !== ghostPosition || state.ghostRotation !== ghostRotation) {
        ghostPosition = state.ghostPosition;
        ghostRotation = state.ghostRotation;
        ahead.ghostChanged();
      }
    } catch (error: unknown) {
      reportAsync(error);
    }
  });
  const stopCatalogue = useCatalogueStore.subscribe((state) => {
    try {
      if (state.selectedItemId === selectedItemId) return;
      selectedItemId = state.selectedItemId;
      ahead.ghostChanged();
    } catch (error: unknown) {
      reportAsync(error);
    }
  });

  /**
   * Asks the Worker for the palette's hall impulse at the context's rate, once
   * the registry wants one, so arming renders none on the main thread (R147).
   * A dispose or a break drops it, and it is asked again of the next Worker.
   */
  function askHall(): void {
    const worker = working();
    const rate = plannerHallWanted();
    if (worker === null || rate === null || hallAsked) return;
    hallAsked = true;
    worker.hall(rate, `hall|${String(rate)}`).then((hall) => {
      hallAsked = false;
      setPlannerHallImpulse(hall.samples, hall.sampleRate);
    }, (error: unknown) => {
      hallAsked = false;
      failed(error);
    }).catch(reportAsync);
  }

  // Sound Off or the page hidden makes no tail; on again, or shown, makes the Worker if there is none and asks for
  // the tail and the hall's impulse. Sound Off disposes the Worker, dropping its jobs (R119).
  function soundChanged(): void {
    try {
      if (soundAllowed()) {
        make();
        room.askTail();
        askHall();
        return;
      }
      room.quiet();
      if (getPlannerSoundSettings().mode !== "off") return;
      renderer?.dispose();
      renderer = null;
    } catch (error: unknown) {
      reportAsync(error);
    }
  }
  const stopSettings = subscribePlannerSound(soundChanged);
  document.addEventListener("visibilitychange", soundChanged);

  // The first gesture makes the context; the Worker starts with it while sound is on (R78, R119), and the room's
  // tail is made at its rate.
  const stopArmed = subscribePlannerSoundArmed((sampleRate) => {
    if (disposed) return;
    armed = true;
    if (room.setRate(sampleRate)) ahead.forgetVariants();
    // The Worker is made in the next task, after the gesture's own handlers: Shift M as the first key turns sound Off
    // before it, and none is made (R136).
    arming = setTimeout(() => {
      arming = null;
      soundChanged();
    }, 0);
  });

  return {
    pickedUp(id) {
      takenUpIn.set(id, editorHistoryTravels());
      const item = placedItem(id);
      if (item !== null) ahead.pickedUp(item);
    },

    dropStarted(id, landing, handSpeed, delaySeconds) {
      const epoch = takenUpEpoch(id) ?? editorHistoryTravels();
      gatherLanding({ id, landing, handSpeed, delaySeconds, inPlace: false, epoch });
    },

    touchedDown(id) {
      // Started down and landed in one task (a long frame): the start is heard first.
      if (gathering.has(id)) flush();
      const flight = flights.get(id);
      if (flight === undefined || flight.done || flight.inPlace || flight.contactAtMs !== null) return;
      flight.contactAtMs = nowMs();
      contacts.push(flight);
    },

    landedInPlace(id, landing, handSpeed) {
      takenUpIn.delete(id);
      gatherLanding({ id, landing, handSpeed, delaySeconds: 0, inPlace: true, epoch: editorHistoryTravels() });
    },

    frame(deltaSeconds) {
      if (disposed) return;
      if (contacts.length > 0) {
        const presentDelay = presentDelayFor(deltaSeconds);
        // Taken off the list first: one landing that throws leaves the others, and none is landed twice. One that
        // throws is reported and finished, so it holds no place in its batch (Minor 6).
        for (let i = 0; i < contacts.length; i++) {
          const flight = contacts[i];
          if (flight !== undefined) landing.push(flight);
        }
        contacts.length = 0;
        // Pieces that touched down in this frame are slotted in their plan's order (R111).
        if (landing.length > 1) landing.sort(byPlan);
        for (let i = 0; i < landing.length; i++) {
          const flight = landing[i];
          if (flight === undefined) continue;
          try {
            land(flight, presentDelay);
          } catch (error: unknown) {
            reportAsync(error);
            finish(flight);
          }
        }
        landing.length = 0;
      }
      ahead.frame();
    },

    setTradesHallVenue(next) {
      if (next === heardVenue) return;
      heardVenue = next;
      followRoom();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (remake !== null) clearTimeout(remake);
      if (arming !== null) clearTimeout(arming);
      remake = null;
      stopEditor();
      stopPlacement();
      stopCatalogue();
      stopSettings();
      stopArmed();
      document.removeEventListener("visibilitychange", soundChanged);
      room.dispose();
      ahead.dispose();
      for (const flight of [...flights.values()]) finish(flight);
      gathering.clear();
      contacts.length = 0;
      landing.length = 0;
      takenUpIn.clear();
      renderer?.dispose();
      renderer = null;
    },
  };
}

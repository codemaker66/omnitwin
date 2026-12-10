import { act } from "@testing-library/react";
import { advance, useThree } from "@react-three/fiber";
import type { Camera } from "three";
import type { Space } from "@omnitwin/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCatalogueItem, getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import * as configApi from "../../../api/configurations.js";
import type { PlacedObject } from "../../../api/configurations.js";
import {
  announceFurnitureLandedInPlace,
  beginFurnitureSettle,
  carryFurniture,
  clearAllFurnitureSettles,
  dropInFurniture,
  furnitureLandingListenerCount,
  releaseFurniture,
  SET_STAGGER,
  subscribeFurnitureLandings,
} from "../../../lib/furniture-motion.js";
import { createPlacedItem, snapPositionToGrid, type PlacedItem } from "../../../lib/placement.js";
import { renderSetDown, type SetDownInput } from "../../../lib/set-down/render.js";
import { panGains } from "../../../lib/set-down/respatialize.js";
import { referenceDinner, roomState, roomAcousticsFor } from "../../../lib/set-down/room-acoustics.js";
import { renderRoomTail, tailOnsetSeconds } from "../../../lib/set-down/tail.js";
import { presentDelayFor, setDownStartTime, type AudioClock } from "../../../lib/set-down/timing.js";
import { landingHeard, settleSpeedFor, voiceInput } from "../../../lib/set-down/voice.js";
import {
  SetDownCancelled,
  SetDownRendererBroken,
  type SetDownCancelReason,
  type SetDownPriority,
  type SetDownRendered,
  type SetDownRenderer,
  type SetDownHall,
  type SetDownTail,
} from "../../../lib/set-down/renderer.js";
import type { BandValues } from "../../../lib/set-down/bands.js";
import type { TailOptions } from "../../../lib/set-down/worker-protocol.js";
import type * as ConfigurationsModule from "../../../api/configurations.js";
import type * as RegistryModule from "../../../lib/sound-registry.js";
import type * as RenderModule from "../../../lib/set-down/render.js";
import type * as TailModule from "../../../lib/set-down/tail.js";
import type * as VoiceModule from "../../../lib/set-down/voice.js";
import type * as VenueModule from "../../../hooks/use-trades-hall-venue.js";
import { PlannerSoundPolicy, type SetDownVoice, type VenSoundTapDrop } from "../../../lib/sound-registry.js";
import { __resetFurnitureSightForTests, __sightEveryWatchedPieceForTests, furnitureSightWatching } from "../../../lib/furniture-sight.js";
import { useCatalogueStore } from "../../../stores/catalogue-store.js";
import { useCockpitStore } from "../../../stores/cockpit-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { mountInStubRoot, type StubRoot } from "../../__tests__/stub-r3f-root.js";
import { EditorBridge, __resetEditorBridgeMountCountForTests, placedItemToEditor } from "../EditorBridge.js";
import { FurnitureMotion } from "../FurnitureMotion.js";
import { SetDownSound } from "../SetDownSound.js";
import { __setSetDownRendererFactoryForTests } from "../set-down-driver.js";
import { AdaptiveRenderPolicy, RENDER_MODE_STORAGE_KEY } from "../set-down-policy.js";
import { SetDownRoom } from "../set-down-room.js";

// ---------------------------------------------------------------------------
// The set-down sound in the scene (T-700, Task 14b). A piece starting down
// asks the Worker for its render; its contact frame plays it through the
// room (the registry, mocked here: its own tests cover the graph). Nothing is
// rendered on the main thread, nothing plays on load, undo, redo, another
// person's change, a ghost, a hidden tab or before the first gesture, and each
// device learns which pieces it must render ahead (ruling R100).
// ---------------------------------------------------------------------------

interface Played {
  readonly voice: SetDownVoice;
  /** The test's frame count when it played. */
  readonly frame: number;
  readonly atMs: number;
  /** The context's clock when it played, as plannerAudioClock reads it. */
  readonly clockAt: number;
}

interface BatchSeen {
  readonly count: number;
  readonly plays: Played[];
}

const registry = vi.hoisted(() => ({
  mode: "quiet" as "off" | "quiet" | "full",
  rate: null as number | null,
  outputLatency: 0.005,
  armed: new Set<(sampleRate: number) => void>(),
  settings: new Set<() => void>(),
  batches: [] as BatchSeen[],
  /** Page times of the plays started, as the registry's eight-a-second rule charges them, at their starts (R148). */
  admitted: [] as number[],
  /** Voices handed over but refused at their starts, eight having started in the second before (R148). */
  tooMany: [] as Played[],
  tails: [] as string[],
  /** Tails played again from the registry's built ones, with no render (R147). */
  reused: [] as string[],
  /** The rates hall impulses were put on the graph at (R147). */
  halls: [] as number[],
  /** Times the room's tail was taken off the bus. */
  cleared: 0,
  /** The context's clock read in steps of this many ms, as a browser's main thread sees it, apart from the page's; null for smooth. */
  audioStepMs: null as number | null,
  /** The context's clock standing still for `forMs` from page time `atMs` while the page runs on (an interruption); null for none. */
  audioPause: null as { readonly atMs: number; readonly forMs: number } | null,
  /** The context not running (suspended, or Safari's interrupted), as plannerAudioClock reports it (R117). */
  suspended: false,
  /** The registry's own policy, for a test that needs its 45 ms gap and burst of three; null for eight a second alone. */
  policy: null as RegistryModule.PlannerSoundPolicy | null,
  wakes: 0,
  drops: [] as VenSoundTapDrop[],
  /** The registry's clock epoch: one more each time its context runs again after not running (R114). */
  clockEpoch: 0,
  /** The batches anchored again, as the tap logs them (R114). */
  reanchors: [] as RegistryModule.VenSoundTapReanchor[],
  frame: 0,
  startMs: 1_000,
}));

// The registry, as the driver sees it. Its batches admit while a play is left
// in the second, and each voice is charged to the eight a second as it starts,
// at its start (R148): the 45 ms gap and the burst of three between landings are left out,
// so a scenario of several landings is not refused by them, unless a test sets
// `registry.policy` to the registry's own PlannerSoundPolicy (Minor 7). Its
// graph is its own tests' (planner-set-down-sound.test.ts).
vi.mock("../../../lib/sound-registry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof RegistryModule>();
  const hidden = (): boolean => document.visibilityState === "hidden";
  /** The context's clock now, s: the page's, less any pause, read in steps if asked. */
  const audioNow = (): number => {
    const nowMs = performance.now();
    const pause = registry.audioPause;
    const pausedMs = pause === null ? 0 : Math.min(pause.forMs, Math.max(0, nowMs - pause.atMs));
    const sinceMs = nowMs - registry.startMs - pausedMs;
    const readMs = registry.audioStepMs === null ? sinceMs : Math.floor(sinceMs / registry.audioStepMs) * registry.audioStepMs;
    return 2 + readMs / 1000;
  };
  return {
    ...actual,
    beginSetDownBatch: (count: number): RegistryModule.SetDownBatch | null => {
      const nowMs = performance.now();
      if (registry.rate === null || registry.mode === "off" || hidden()) return null;
      const policy = registry.policy;
      if (policy === null) {
        registry.admitted = registry.admitted.filter((at) => nowMs - at < 1000);
        if (registry.admitted.length >= 8) return null;
      } else {
        if (policy.decide("planner-set-down", { mode: registry.mode, armed: true, hidden: false, nowMs }) !== "play") return null;
        policy.record("planner-set-down", nowMs, 0);
      }
      const seen: BatchSeen = { count, plays: [] };
      registry.batches.push(seen);
      let left = Math.min(count, 8);
      return {
        play: (voice: SetDownVoice): boolean => {
          if (left <= 0 || registry.mode === "off" || hidden()) return false;
          left -= 1;
          const played: Played = { voice, frame: registry.frame, atMs: performance.now(), clockAt: audioNow() };
          const startMs = played.atMs + (voice.startAt - played.clockAt) * 1000;
          const free = policy === null ? 8 - registry.admitted.filter((at) => startMs - at < 1000).length : policy.playsLeftThisSecond(startMs);
          if (free < 1) {
            registry.tooMany.push(played);
            return true;
          }
          if (policy === null) registry.admitted.push(startMs);
          else policy.charge(startMs);
          seen.plays.push(played);
          return true;
        },
      };
    },
    plannerAudioClock: (): RegistryModule.PlannerAudioClock | null => registry.rate === null
      ? null
      : { currentTime: audioNow(), outputLatency: registry.outputLatency, sampleRate: registry.rate, running: !registry.suspended },
    wakePlannerSound: (): void => { registry.wakes += 1; },
    subscribePlannerSoundArmed: (listener: (sampleRate: number) => void): (() => void) => {
      registry.armed.add(listener);
      if (registry.rate !== null) listener(registry.rate);
      return () => { registry.armed.delete(listener); };
    },
    getPlannerSoundSettings: () => ({ mode: registry.mode, level: 0.6 }),
    subscribePlannerSound: (listener: () => void): (() => void) => {
      registry.settings.add(listener);
      return () => { registry.settings.delete(listener); };
    },
    logSetDownDrop: (drop: VenSoundTapDrop): void => { registry.drops.push(drop); },
    plannerClockEpoch: (): number => registry.clockEpoch,
    logSetDownReanchor: (entry: RegistryModule.VenSoundTapReanchor): void => { registry.reanchors.push(entry); },
  };
});

// The graph's reverbs, as the driver sets them (planner-reverb.ts, R172), on the registry's stand-in above.
vi.mock("../../../lib/planner-reverb.js", () => ({
  setPlannerRoomTail: (_tail: unknown, key: string): boolean => {
    registry.tails.push(key);
    return true;
  },
  clearPlannerRoomTail: (): void => { registry.cleared += 1; },
  reusePlannerRoomTail: (key: string): boolean => {
    if (!registry.tails.includes(key)) return false;
    registry.reused.push(key);
    return true;
  },
  plannerHallWanted: (): number | null => (registry.rate === null || registry.halls.length > 0 ? null : registry.rate),
  setPlannerHallImpulse: (_samples: Float32Array, sampleRate: number): boolean => {
    registry.halls.push(sampleRate);
    return true;
  },
}));

// The engine's renderers, watched: the main thread must never call them.
vi.mock("../../../lib/set-down/render.js", async (importOriginal) => {
  const actual = await importOriginal<typeof RenderModule>();
  return { ...actual, renderSetDown: vi.fn(actual.renderSetDown) };
});
vi.mock("../../../lib/set-down/tail.js", async (importOriginal) => {
  const actual = await importOriginal<typeof TailModule>();
  return { ...actual, renderRoomTail: vi.fn(actual.renderRoomTail) };
});
// A render input's builder, watched, so a test can make it fail where the driver calls it.
vi.mock("../../../lib/set-down/voice.js", async (importOriginal) => {
  const actual = await importOriginal<typeof VoiceModule>();
  return { ...actual, voiceInput: vi.fn(actual.voiceInput), landingHeard: vi.fn(actual.landingHeard) };
});

// Whether the room's venue is Trades Hall, as the shell reads it (R121): true, false, or null while it is read. The
// test sets it; the shell asks for the space's venue.
const venue = vi.hoisted(() => ({ flag: true as boolean | null, askedFor: undefined as string | null | undefined, listeners: new Set<() => void>() }));
vi.mock("../../../hooks/use-trades-hall-venue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof VenueModule>();
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void): (() => void) => {
    venue.listeners.add(listener);
    return () => { venue.listeners.delete(listener); };
  };
  return {
    ...actual,
    useTradesHallVenue: (venueId: string | null): boolean | null => {
      venue.askedFor = venueId;
      return useSyncExternalStore(subscribe, () => venue.flag);
    },
  };
});

/** The venue's read answers `flag`, and the shell hears it. */
function venueReads(flag: boolean | null): void {
  venue.flag = flag;
  act(() => { for (const listener of [...venue.listeners]) listener(); });
}

// The layout's server, for the tests that record the timeline through the bridge: loads, autosaves.
vi.mock("../../../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof ConfigurationsModule>(),
  getConfig: vi.fn(),
  getPublicConfig: vi.fn(),
  authBatchSave: vi.fn(),
  publicBatchSave: vi.fn(),
}));
vi.mock("../../../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn(() => null) }));
vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../../../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));

// --- A renderer whose answers the test gives -------------------------------------------------

interface FakeJob {
  readonly kind: "render" | "tail" | "hall";
  readonly priority: SetDownPriority | "tail";
  readonly key: string;
  readonly input: SetDownInput | null;
  readonly rt: BandValues | null;
  readonly options: TailOptions | null;
  state: "pending" | "answered" | "cancelled";
  /** Answers it, with the Worker's time. */
  answer(workMs?: number): void;
  /** Fails it, as a Worker that refuses the job does. */
  fail(): void;
}

/** Which job each render came from, so a played voice can be traced to its piece. */
const renderedBy = new WeakMap<object, FakeJob>();

class FakeRenderer implements SetDownRenderer {
  readonly jobs: FakeJob[] = [];
  readonly cancelled: string[] = [];
  /** Each job's deadline, as the driver sent it (R144). */
  readonly deadlines = new Map<string, number>();
  disposed = false;
  /** The Worker has said it is ready; a test may start it not yet ready. */
  ready = true;
  /** Thrown by the next cancel or tail call, as a client in a bad state might throw. */
  failNext: { cancel?: Error; tail?: Error } = {};
  /**
   * As the real client runs its Worker: one job at a time, exact renders before
   * renders ahead and tails, each in the order asked, the running one never
   * cancelled (R127). Off, every pending job counts as queued.
   */
  oneAtATime = false;
  private running: FakeJob | null = null;
  private brokenBy: SetDownRendererBroken | null = null;
  private readonly rejectors = new Map<FakeJob, (reason: Error) => void>();

  /** `onBreak` hears its break once, as the real client's does. */
  constructor(private readonly onBreak?: (error: Error) => void) {}

  get broken(): boolean { return this.brokenBy !== null; }

  /** The job its Worker is running, with `oneAtATime`. */
  get runningJob(): FakeJob | null { return this.running; }

  /** Its Worker stops: every pending job rejects, as do later calls, and the client hears it once. */
  breakDown(): void {
    if (this.brokenBy !== null) return;
    const error = new SetDownRendererBroken("The set-down Worker stopped: a test broke it");
    this.brokenBy = error;
    for (const job of this.jobs) {
      if (job.state !== "pending") continue;
      job.state = "answered";
      this.rejectors.get(job)?.(error);
      this.rejectors.delete(job);
    }
    this.onBreak?.(error);
  }

  /** The next job runs once the one running is over. */
  private pump(): void {
    if (!this.oneAtATime || this.running?.state === "pending") return;
    const pending = this.jobs.filter((job) => job.state === "pending");
    this.running = pending.find((job) => job.priority === "exact") ?? pending[0] ?? null;
  }

  render(input: SetDownInput, priority: SetDownPriority, key: string): Promise<SetDownRendered> {
    if (this.brokenBy !== null) return Promise.reject(new SetDownRendererBroken("The set-down renderer is broken", { cause: this.brokenBy }));
    return new Promise((resolve, reject) => {
      const job: FakeJob = {
        kind: "render", priority, key, input, rt: null, options: null, state: "pending",
        fail: () => {
          if (job.state !== "pending") return;
          job.state = "answered";
          this.rejectors.get(job)?.(new Error(`The set-down Worker refused render "${key}"`));
          this.rejectors.delete(job);
          this.pump();
        },
        answer: (workMs = 8) => {
          if (job.state !== "pending") return;
          job.state = "answered";
          this.rejectors.delete(job);
          this.pump();
          const length = 480;
          // A direct-only render: a steady source panned on the engine's own law to the angle it was asked for.
          const [toLeft, toRight] = panGains(input.direct.azimuthRad);
          const rendered: SetDownRendered = {
            left: new Float32Array(length).fill(0.01 * toLeft),
            right: new Float32Array(length).fill(0.01 * toRight),
            sampleRate: input.sampleRate,
            peakDb: -20,
            onsetSeconds: 0.002,
            limitDb: 0,
            workMs,
          };
          renderedBy.set(rendered, job);
          resolve(rendered);
        },
      };
      this.jobs.push(job);
      this.rejectors.set(job, reject);
      this.pump();
    });
  }

  tail(rt: BandValues, options: TailOptions, key: string): Promise<SetDownTail> {
    const fault = this.failNext.tail;
    if (fault !== undefined) {
      delete this.failNext.tail;
      throw fault;
    }
    if (this.brokenBy !== null) return Promise.reject(new SetDownRendererBroken("The set-down renderer is broken", { cause: this.brokenBy }));
    return new Promise((resolve, reject) => {
      const job: FakeJob = {
        kind: "tail", priority: "tail", key, input: null, rt, options, state: "pending",
        fail: () => undefined,
        answer: (workMs = 40) => {
          if (job.state !== "pending") return;
          job.state = "answered";
          this.rejectors.delete(job);
          this.pump();
          resolve({ left: new Float32Array(64), right: new Float32Array(64), sampleRate: options.sampleRate, workMs });
        },
      };
      this.jobs.push(job);
      this.rejectors.set(job, reject);
      this.pump();
    });
  }

  /** The palette's hall impulse, rendered in the Worker behind every render (R147). */
  hall(sampleRate: number, key: string): Promise<SetDownHall> {
    if (this.brokenBy !== null) return Promise.reject(new SetDownRendererBroken("The set-down renderer is broken", { cause: this.brokenBy }));
    return new Promise((resolve, reject) => {
      const job: FakeJob = {
        kind: "hall", priority: "tail", key, input: null, rt: null, options: null, state: "pending",
        fail: () => undefined,
        answer: (workMs = 20) => {
          if (job.state !== "pending") return;
          job.state = "answered";
          this.rejectors.delete(job);
          this.pump();
          resolve({ samples: new Float32Array(64).fill(0.01), sampleRate, workMs });
        },
      };
      this.jobs.push(job);
      this.rejectors.set(job, reject);
      this.pump();
    });
  }

  halls(): FakeJob[] {
    return this.jobs.filter((job) => job.kind === "hall");
  }

  deadline(key: string, deadlinePerfMs: number): void {
    this.deadlines.set(key, deadlinePerfMs);
  }

  /** The Worker drops a job unrendered, as its queue does when it expires or the queue is full (R144). */
  dropJob(job: FakeJob, reason: SetDownCancelReason): void {
    if (job.state !== "pending") return;
    job.state = "cancelled";
    this.rejectors.get(job)?.(new SetDownCancelled(reason, job.key));
    this.rejectors.delete(job);
  }

  cancel(matches: (key: string) => boolean): void {
    const fault = this.failNext.cancel;
    if (fault !== undefined) {
      delete this.failNext.cancel;
      throw fault;
    }
    for (const job of this.jobs) {
      if (job.state !== "pending" || !matches(job.key) || (this.oneAtATime && job === this.running)) continue;
      job.state = "cancelled";
      this.cancelled.push(job.key);
      this.rejectors.get(job)?.(new SetDownCancelled("cancelled", job.key));
      this.rejectors.delete(job);
    }
    this.pump();
  }

  dispose(): void {
    this.disposed = true;
    // Every pending job is dropped, the running one too, as the real client's dispose drops them.
    this.oneAtATime = false;
    this.cancel(() => true);
  }

  renders(priority?: SetDownPriority): FakeJob[] {
    return this.jobs.filter((job) => job.kind === "render" && (priority === undefined || job.priority === priority));
  }

  tails(): FakeJob[] {
    return this.jobs.filter((job) => job.kind === "tail");
  }

  /** Every exact render asked, at either priority: a piece its variant covers asks at ahead priority (R145). */
  exactRenders(): FakeJob[] {
    return this.jobs.filter((job) => job.kind === "render" && job.key.startsWith("exact|"));
  }

  /** The exact renders still waiting, at either priority (R145). */
  pendingExact(): FakeJob[] {
    return this.exactRenders().filter((job) => job.state === "pending");
  }

  pending(priority: SetDownPriority, cls?: string): FakeJob[] {
    return this.renders(priority).filter((job) => job.state === "pending" && (cls === undefined || job.key.startsWith(`ahead|${cls}|`)));
  }
}

// --- The room, the clock and the frames -----------------------------------------------------

function space(name: string, slug: string, id: string): Space {
  return {
    id, venueId: "venue-trades-hall", name, slug, description: null, widthM: "21", lengthM: "10.5", heightM: "7.5",
    floorPlanOutline: [], meshUrl: null, thumbnailUrl: null, sortOrder: 0,
    createdAt: "2026-11-18T00:00:00.000Z", updatedAt: "2026-11-18T00:00:00.000Z",
  };
}
const GRAND_HALL = space("Grand Hall", "grand-hall", "space-grand-hall");
const SALOON = space("Saloon", "saloon", "space-saloon");

/** A catalogue id's slug, or undefined. */
function getCatalogueItemById(id: string): string | undefined {
  return getCatalogueItem(id)?.slug;
}

function catalogueId(slug: string): string {
  const item = getCatalogueItemBySlug(slug);
  if (item === undefined) throw new Error(`Missing catalogue fixture ${slug}`);
  return item.id;
}

let now = 1_000;
let seconds = 100;
let reduced = false;
let renderer: FakeRenderer;
let mounted: StubRoot | null = null;
const hiddenState = { hidden: false };

/**
 * When finite, timers fire at their own times on the page's clock, to within
 * this many ms; otherwise the clock moves a whole step before the step's
 * timers run, as most tests need no finer.
 */
let timerStepMs = Number.POSITIVE_INFINITY;

/** Time passes: the page's clock and its timers together. */
function pass(ms: number): void {
  let left = Number.isFinite(timerStepMs) ? ms : 0;
  while (left > 0) {
    const step = Math.min(timerStepMs, left);
    now += step;
    vi.advanceTimersByTime(step);
    left -= step;
  }
  if (Number.isFinite(timerStepMs)) return;
  now += ms;
  vi.advanceTimersByTime(ms);
}

/**
 * Whether each frame's main-view render accounts for every watched piece at its end, as a device that draws each piece
 * the frame it is watched would (R162): true unless a test drives the draws itself.
 */
let drawsEveryFrame = true;

/** The end of a main-view render that accounted for every watched piece: they land now, at this page time (R162). */
function drawn(): void {
  act(() => { __sightEveryWatchedPieceForTests(now); });
}

/** One display frame at 60 Hz, through the scene's frame loop, and its main-view render's end. */
function frame(): void {
  pass(1000 / 60);
  registry.frame += 1;
  act(() => { advance(seconds, true); });
  seconds += 1 / 60;
  if (drawsEveryFrame) drawn();
}

/** Frames, with each frame's microtasks run before the next, as a browser runs them between frames. */
async function frames(count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    frame();
    for (let j = 0; j < 5; j++) await Promise.resolve();
  }
}

/** Frames, letting each frame's microtasks run, until `done` holds (at most two seconds of them). */
async function framesUntil(done: () => boolean): Promise<void> {
  for (let i = 0; i < 120 && !done(); i++) {
    frame();
    await settle();
  }
  if (!done()) throw new Error("it never happened");
}

/** Lets promises, microtasks and the driver's lazy import settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 20; i++) await Promise.resolve();
  });
}

function mount(): void {
  mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
  frame();
  frame();
  registry.frame = 0;
}

/**
 * The first gesture: the registry makes its context and tells its listeners the rate. The driver starts in the task
 * after its chunk has loaded (R146), and makes its Worker in the task after the gesture's (R136), which the browser
 * runs at once: so does this.
 */
async function arm(rate = 48000): Promise<void> {
  registry.rate = rate;
  act(() => { for (const listener of [...registry.armed]) listener(rate); });
  await settle();
  for (let task = 0; task < 2; task++) {
    act(() => { vi.advanceTimersByTime(0); });
    await settle();
  }
}

async function mountArmed(): Promise<void> {
  mount();
  await arm();
}

function plays(): Played[] {
  return registry.batches.flatMap((batch) => batch.plays);
}

async function place(slug: string, x: number, z: number): Promise<PlacedItem> {
  act(() => { usePlacementStore.getState().placeItem(catalogueId(slug), x, z); });
  await settle();
  const placed = usePlacementStore.getState().placedItems.at(-1);
  if (placed === undefined) throw new Error(`${slug} was not placed`);
  return placed;
}

/** A piece put in the room with no announcement, as a load or the live overlay puts it. */
function stand(slug: string, x: number, z: number, extra: Partial<PlacedItem> = {}): PlacedItem {
  const item: PlacedItem = { ...createPlacedItem(catalogueId(slug), x, z), ...extra };
  usePlacementStore.setState({ placedItems: [...usePlacementStore.getState().placedItems, item] });
  return item;
}

/** Answers every render still waiting, at `workMs`. */
async function answerAll(workMs = 8): Promise<void> {
  for (const job of renderer.renders()) job.answer(workMs);
  await settle();
}

function isFiniteDeep(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isFiniteDeep);
  if (typeof value === "object" && value !== null) return Object.values(value).every(isFiniteDeep);
  return true;
}

// Each store's live subscriptions, counted, so an unmount can be seen to leave none behind.
const subscriptions = new Map<string, number>();
function countSubscriptions(name: string, store: { subscribe: (listener: never) => () => void }): void {
  const original = store.subscribe;
  vi.spyOn(store, "subscribe").mockImplementation((listener: never) => {
    subscriptions.set(name, (subscriptions.get(name) ?? 0) + 1);
    const unsubscribe = original(listener);
    let live = true;
    return () => {
      if (live) subscriptions.set(name, (subscriptions.get(name) ?? 0) - 1);
      live = false;
      unsubscribe();
    };
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  __resetFurnitureSightForTests();
  drawsEveryFrame = true;
  now = 1_000;
  seconds = 100;
  reduced = false;
  timerStepMs = Number.POSITIVE_INFINITY;
  hiddenState.hidden = false;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (hiddenState.hidden ? "hidden" : "visible"));
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: reduced && query === "(prefers-reduced-motion: reduce)",
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  Object.assign(registry, {
    mode: "quiet", rate: null, outputLatency: 0.005, batches: [], admitted: [], tooMany: [], tails: [], reused: [], halls: [], cleared: 0, audioStepMs: null, audioPause: null, suspended: false, policy: null, wakes: 0, drops: [], clockEpoch: 0, reanchors: [], frame: 0, startMs: 1_000,
  });
  registry.armed.clear();
  registry.settings.clear();
  Object.assign(venue, { flag: true, askedFor: undefined });
  venue.listeners.clear();
  subscriptions.clear();
  clearAllFurnitureSettles();
  useEditorStore.getState().reset();
  useEditorStore.setState({ space: GRAND_HALL });
  usePlacementStore.setState({ placedItems: [], ghostPosition: null, ghostRotation: 0, snapEnabled: false });
  useCatalogueStore.getState().clearSelection();
  useCockpitStore.setState({ walkMode: false });
  renderer = new FakeRenderer();
  __setSetDownRendererFactoryForTests(() => renderer);
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  __setSetDownRendererFactoryForTests(null);
  clearAllFurnitureSettles();
  usePlacementStore.setState({ placedItems: [], ghostPosition: null });
  useCatalogueStore.getState().clearSelection();
  useEditorStore.getState().reset();
  // Nothing in the scene ever renders on the main thread.
  expect(renderSetDown).not.toHaveBeenCalled();
  expect(renderRoomTail).not.toHaveBeenCalled();
  // Back to the engine's own builder, with any fault a test queued and did not reach dropped.
  vi.mocked(voiceInput).mockReset();
  vi.mocked(landingHeard).mockReset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

// --- Silence -------------------------------------------------------------------------------

describe("what never sounds", () => {
  it("posts and plays nothing for a load, an undo, a redo or another person's change", async () => {
    await mountArmed();
    // A load, as the bridge writes it, and another person's change through the live overlay: no announcement.
    act(() => { stand("chiavari-chair", 1, 1); stand("round-table-6ft", 3, 2); });
    act(() => { useEditorStore.getState().addObject(catalogueId("chiavari-chair"), 1, 0, 2); });
    act(() => { useEditorStore.getState().undo(); });
    act(() => { useEditorStore.getState().redo(); });
    await settle();
    await frames(30);
    expect(renderer.renders()).toEqual([]);
    expect(plays()).toEqual([]);
  });

  it("renders and plays nothing before the first gesture", async () => {
    mount();
    pass(2_000);
    await settle();
    await place("chiavari-chair", 2, 1);
    await frames(10);
    expect(renderer.jobs).toEqual([]);
    expect(plays()).toEqual([]);
  });

  it("renders and plays nothing in a hidden tab", async () => {
    await mountArmed();
    hiddenState.hidden = true;
    await place("chiavari-chair", 2, 1);
    await frames(10);
    expect(renderer.renders()).toEqual([]);
    expect(plays()).toEqual([]);
  });

  it("renders and plays nothing while sound is Off", async () => {
    await mountArmed();
    registry.mode = "off";
    await place("chiavari-chair", 2, 1);
    await frames(10);
    expect(renderer.renders()).toEqual([]);
    expect(plays()).toEqual([]);
  });

  it("plays no set-downs where module Workers are refused (R83)", async () => {
    __setSetDownRendererFactoryForTests(() => null);
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    await frames(10);
    expect(plays()).toEqual([]);
  });

  it("never voices a landing whose gesture an undo ended, nor one in hand when the undo came (R87)", async () => {
    await mountArmed();
    act(() => { useEditorStore.getState().addObject(catalogueId("chiavari-chair"), 1, 0, 2); });
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(2);
    act(() => { useEditorStore.getState().undo(); });
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "undone" })]);

    // In hand when the redo came: the resting hand sets it down 0.4 s later, and it stays silent.
    const chair = stand("chiavari-chair", -2, -1);
    act(() => { carryFurniture([chair.id], 1.2, 0); });
    await frames(3);
    act(() => { useEditorStore.getState().redo(); });
    await frames(40);
    await answerAll();
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["undone", "undone"]);
  });

  it("still voices a landing when a new edit, not an undo, comes during its drop", async () => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(2);
    act(() => { useEditorStore.getState().addObject(catalogueId("chiavari-chair"), 1, 0, 2); });
    await frames(5);
    expect(plays()).toHaveLength(1);
  });

  it("drops, and counts, a landing whose piece is gone by its contact (R89)", async () => {
    await mountArmed();
    const chair = await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(2);
    act(() => { usePlacementStore.setState({ placedItems: usePlacementStore.getState().placedItems.filter((item) => item.id !== chair.id) }); });
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "gone", slug: "chiavari-chair" })]);
  });
});

// --- Lazy loading (R78) --------------------------------------------------------------------

describe("the shell and its driver (R78)", () => {
  it("hears the landings from its mount, and drops and counts one whose driver has not loaded by its contact", async () => {
    const before = furnitureLandingListenerCount();
    mount();
    expect(furnitureLandingListenerCount()).toBe(before + 1);
    await place("chiavari-chair", 2, 1);
    await frames(10);
    expect(registry.drops).toEqual([{ drop: "not-loaded" }]);
    expect(plays()).toEqual([]);
  });

  it("loads the driver at the planner's first idle when sound is on, and starts the Worker only at arming", async () => {
    let made = 0;
    __setSetDownRendererFactoryForTests(() => { made += 1; return renderer; });
    countSubscriptions("placement", usePlacementStore);
    mount();
    const shellOnly = subscriptions.get("placement") ?? 0;
    pass(2_000);
    await settle();
    expect(subscriptions.get("placement") ?? 0, "its chunk has loaded; the driver starts in the next task (R146)").toBe(shellOnly);
    pass(0);
    await settle();
    expect(subscriptions.get("placement") ?? 0, "the driver now watches the room").toBeGreaterThan(shellOnly);
    expect(made).toBe(0);
    await arm();
    expect(made).toBe(1);
    expect(renderer.tails()).toHaveLength(1);
  });

  it("does not load the driver at idle while sound is Off, and loads it at arming", async () => {
    let made = 0;
    __setSetDownRendererFactoryForTests(() => { made += 1; return renderer; });
    countSubscriptions("placement", usePlacementStore);
    registry.mode = "off";
    mount();
    const shellOnly = subscriptions.get("placement") ?? 0;
    pass(5_000);
    await settle();
    expect(subscriptions.get("placement") ?? 0).toBe(shellOnly);
    registry.mode = "quiet";
    await arm();
    expect(made).toBe(1);
  });

  it("leaves no listener, subscription, timer or Worker behind when it unmounts", async () => {
    // Unmounting an R3F root schedules the root's own disposal (unmountComponentAtNode): measured on a root without the sound.
    mountInStubRoot(<FurnitureMotion />).unmount();
    const rootTimers = vi.getTimerCount();
    vi.clearAllTimers();
    countSubscriptions("placement", usePlacementStore);
    countSubscriptions("editor", useEditorStore);
    countSubscriptions("catalogue", useCatalogueStore);
    const landings = furnitureLandingListenerCount();
    await mountArmed();
    expect(furnitureLandingListenerCount()).toBe(landings + 1);
    expect(subscriptions.get("placement") ?? 0).toBeGreaterThan(0);
    expect(registry.armed.size).toBeGreaterThan(0);
    // A chair landing with its render not yet in: the room's 250 ms settle and the 45 ms wait are both running.
    await place("chiavari-chair", 2, 1);
    await frames(5);
    expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2);
    mounted?.unmount();
    mounted = null;
    expect(furnitureLandingListenerCount()).toBe(landings);
    expect(subscriptions.get("placement") ?? 0).toBe(0);
    expect(subscriptions.get("editor") ?? 0).toBe(0);
    expect(subscriptions.get("catalogue") ?? 0).toBe(0);
    expect(registry.armed.size).toBe(0);
    expect(registry.settings.size).toBe(0);
    expect(renderer.disposed).toBe(true);
    expect(vi.getTimerCount(), "only the root's own disposal: no settle or wait left running").toBe(rootTimers);
  });
});

// --- The Worker's life (R119, R122) ---------------------------------------------------------------

describe("the Worker's life (R119)", () => {
  function soundSettingChanged(): void {
    act(() => { for (const listener of [...registry.settings]) listener(); });
  }

  it("makes no Worker while sound is Off, at arming or after, and makes it, with the room's tail, when sound comes back on", async () => {
    let made = 0;
    __setSetDownRendererFactoryForTests(() => { made += 1; return renderer; });
    // Shift M as the first key, or Off chosen before the first press: the driver loads at arming, sound already Off.
    registry.mode = "off";
    await mountArmed();
    expect(made).toBe(0);
    pass(5_000);
    await settle();
    expect(made).toBe(0);
    registry.mode = "quiet";
    soundSettingChanged();
    await settle();
    expect(made).toBe(1);
    expect(renderer.tails()).toHaveLength(1);
  });

  it("makes no Worker when Shift M is the first key and the driver loaded at the planner's idle: the Worker waits for the next task, when sound is Off (R136)", async () => {
    let made = 0;
    __setSetDownRendererFactoryForTests(() => { made += 1; return renderer; });
    mount();
    pass(2_000);
    await settle();
    // The key arms the context (the registry tells its listeners), and in the same task the planner's shortcut turns
    // sound Off; only then does the next task run.
    registry.rate = 48000;
    act(() => {
      for (const listener of [...registry.armed]) listener(48000);
      registry.mode = "off";
      for (const listener of [...registry.settings]) listener();
    });
    await settle();
    act(() => { vi.advanceTimersByTime(0); });
    await settle();
    expect(made).toBe(0);
    expect(renderer.tails()).toEqual([]);
    // Sound back on: the Worker is made, with the room's tail.
    registry.mode = "quiet";
    soundSettingChanged();
    await settle();
    expect(made).toBe(1);
    expect(renderer.tails()).toHaveLength(1);
  });

  it("disposes the Worker when sound goes Off, dropping its jobs, and makes a new one when sound comes back on", async () => {
    const made: FakeRenderer[] = [];
    __setSetDownRendererFactoryForTests(() => {
      const next = new FakeRenderer();
      made.push(next);
      return next;
    });
    await mountArmed();
    expect(made).toHaveLength(1);
    await place("chiavari-chair", 2, 1);
    const first = made[0];
    expect(first?.pendingExact()).toHaveLength(1);
    registry.mode = "off";
    soundSettingChanged();
    expect(first?.disposed).toBe(true);
    expect(first?.exactRenders()[0]?.state).toBe("cancelled");
    await frames(10);
    expect(plays()).toEqual([]);
    registry.mode = "quiet";
    soundSettingChanged();
    await settle();
    expect(made).toHaveLength(2);
    const second = made[1];
    expect(second?.tails(), "the room's tail is asked of the new one").toHaveLength(1);
    await place("chiavari-chair", -2, 1);
    expect(second?.exactRenders()).toHaveLength(1);
    for (const job of second?.renders() ?? []) job.answer();
    await settle();
    await frames(6);
    expect(plays()).toHaveLength(1);
  });
});

describe("a Worker that breaks (R122)", () => {
  let reported: ReturnType<typeof vi.fn>;
  let made: FakeRenderer[];

  beforeEach(() => {
    reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    made = [];
    __setSetDownRendererFactoryForTests((onBreak) => {
      const next = new FakeRenderer(onBreak);
      made.push(next);
      return next;
    });
  });

  it("is made again once, 3 s after it broke, and set-downs sound on the new one", async () => {
    await mountArmed();
    made[0]?.breakDown();
    await settle();
    expect(reported).toHaveBeenCalledOnce();
    pass(2_999);
    await settle();
    expect(made).toHaveLength(1);
    pass(1);
    await settle();
    expect(made).toHaveLength(2);
    expect(made[0]?.disposed).toBe(true);
    expect(made[1]?.tails(), "the room's tail is asked of the new one").toHaveLength(1);
    await place("chiavari-chair", 2, 1);
    for (const job of made[1]?.renders() ?? []) job.answer();
    await settle();
    await frames(6);
    expect(plays()).toHaveLength(1);
    expect(reported).toHaveBeenCalledOnce();
  });

  it("gives up for the page's life when the one made again breaks too, reporting each break once, even when sound is turned Off and on", async () => {
    await mountArmed();
    made[0]?.breakDown();
    await settle();
    pass(3_000);
    await settle();
    expect(made).toHaveLength(2);
    made[1]?.breakDown();
    await settle();
    expect(reported).toHaveBeenCalledTimes(2);
    pass(60_000);
    await settle();
    registry.mode = "off";
    act(() => { for (const listener of [...registry.settings]) listener(); });
    registry.mode = "quiet";
    act(() => { for (const listener of [...registry.settings]) listener(); });
    await settle();
    expect(made).toHaveLength(2);
    await place("chiavari-chair", 2, 1);
    await frames(10);
    expect(plays()).toEqual([]);
    expect(reported).toHaveBeenCalledTimes(2);
  });

  it("waits for the page to be shown before making it again", async () => {
    await mountArmed();
    made[0]?.breakDown();
    await settle();
    hiddenState.hidden = true;
    pass(10_000);
    await settle();
    expect(made).toHaveLength(1);
    hiddenState.hidden = false;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(made).toHaveLength(2);
    expect(made[1]?.tails()).toHaveLength(1);
  });
});

// --- Playing set-downs ------------------------------------------------------------------------

describe("a piece set down", () => {
  it("posts one exact render at the announcement and plays one voice on its contact frame (frame 5)", async () => {
    await mountArmed();
    const wakes = registry.wakes;
    await place("chiavari-chair", 2, 1);
    expect(renderer.renders()).toHaveLength(1);
    expect(renderer.exactRenders()).toHaveLength(1);
    expect(registry.wakes, "the drop wakes a sleeping context").toBe(wakes + 1);
    await answerAll();
    await frames(4);
    expect(plays()).toEqual([]);
    frame();
    expect(plays()).toHaveLength(1);
    expect(plays()[0]?.frame).toBe(5);
    expect(registry.batches).toEqual([expect.objectContaining({ count: 1 })]);
    await frames(20);
    expect(plays()).toHaveLength(1);
  });

  it("hands its voice a deadline 45 ms after its slot on the page's clock, and tells the tap its slot on the context's clock and its contact frame's page time (R118, R129)", async () => {
    await mountArmed();
    let touchedAt = Number.NaN;
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { touchedAt = performance.now(); },
      landedInPlace: () => undefined,
    });
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(5);
    stop();
    const voice = plays()[0]?.voice;
    expect(voice?.deadlinePerfMs).toBe(touchedAt + 45);
    expect(voice?.tap?.contactPerfMs).toBe(touchedAt);
    // A single voice's slot is its contact: on the context's clock, where the batch's anchor carries it.
    expect(voice?.tap?.slotMs).toBeCloseTo((2 + (touchedAt - registry.startMs) / 1000) * 1000, 6);
    // Its frame's lead, which is not lateness: the 60 fps frame's wait less the output's latency and the onset (R132).
    expect(voice?.frameLeadMs).toBeCloseTo(1000 / 60 - 5 - 2, 6);
  });

  it("under reduced motion, tells the tap the announcement as its contact, and gives it 45 ms from the end of the render that drew it (R118, R129, R171 (6))", async () => {
    reduced = true;
    drawsEveryFrame = false;
    await mountArmed();
    const announcedAt = now;
    await place("chiavari-chair", 2, 1);
    pass(30);
    await answerAll();
    expect(plays(), "answered, not yet drawn").toEqual([]);
    pass(10);
    drawn();
    await settle();
    const voice = plays()[0]?.voice;
    expect(voice?.tap?.contactPerfMs).toBe(announcedAt);
    expect(voice?.tap?.drawnPerfMs).toBe(announcedAt + 40);
    expect(voice?.deadlinePerfMs).toBe(announcedAt + 40 + 45);
  });

  it.each([0.005, 0.06])("starts its voice at setDownStartTime with an output latency of %f s", async (latency) => {
    registry.outputLatency = latency;
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(4);
    const delta = 1 / 60;
    frame();
    const played = plays()[0];
    if (played === undefined) throw new Error("nothing played");
    const clock: AudioClock = { currentTime: 2 + (now - registry.startMs) / 1000, outputLatency: latency, sampleRate: 48000 };
    expect(played.voice.startAt).toBeCloseTo(setDownStartTime(clock, presentDelayFor(delta), 0.002), 6);
    expect(played.voice.startAt).toBeGreaterThanOrEqual(clock.currentTime);
  });

  it("sends the room's own send, never scaled by distance, and its dry gain alone falls with distance (R58, R11)", async () => {
    await mountArmed();
    await place("chiavari-chair", 8, 4);
    await answerAll();
    await frames(5);
    const voice = plays()[0]?.voice;
    if (voice === undefined) throw new Error("nothing played");
    expect(voice.send).toBe(roomState(roomAcousticsFor(GRAND_HALL, true), []).send);
    expect(voice.directGain).toBeGreaterThan(0);
    expect(voice.directGain).toBeLessThanOrEqual(1);
    expect(voice.tap).toMatchObject({ slug: "chiavari-chair", played: "exact", workMs: 8 });
  });

  it.each([
    [10, "late"],
    [30, "late"],
  ])("plays a chair's render answered %i ms after the end of the render that drew it at once, logged %s, starting by that end + 45 ms with its frame's lead (R80, R164 (4))", async (afterMs) => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    await frames(5);
    expect(plays()).toEqual([]);
    pass(afterMs);
    await answerAll(30);
    expect(plays()).toHaveLength(1);
    const [played] = plays();
    if (played === undefined) throw new Error("nothing played");
    const { voice } = played;
    expect(voice.tap).toMatchObject({ played: "late", workMs: 30 });
    // Heard (start + onset + latency) after the contact frame is shown by exactly its lateness (R109).
    const heard = voice.startAt + 0.002 + registry.outputLatency;
    expect(heard - (voice.tap?.contactMs ?? Number.NaN) / 1000).toBeCloseTo(afterMs / 1000, 9);
    // Its start, its frame's lead counted, within 45 ms of the render that drew it (R164 (4)).
    const startMs = played.atMs + (voice.startAt - played.clockAt) * 1000;
    expect(startMs - (voice.tap?.drawnPerfMs ?? Number.NaN)).toBeCloseTo(afterMs + voice.frameLeadMs, 6);
    expect(startMs).toBeLessThanOrEqual(voice.deadlinePerfMs);
  });

  it.each([40, 50])("plays nothing for a chair whose render answers %i ms after the end of the render that drew it, too late to start by that end + 45 ms with its frame's lead, and logs the miss (R80, R164 (4))", async (afterMs) => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    await frames(5);
    pass(afterMs);
    await answerAll(60);
    await frames(5);
    expect(plays()).toEqual([]);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "too-late", slug: "chiavari-chair" })]);
  });

  it("logs a dropped landing's slot on the page's clock, for the rig (R135)", async () => {
    await mountArmed();
    let touchedAt = Number.NaN;
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { touchedAt = performance.now(); },
      landedInPlace: () => undefined,
    });
    await place("chiavari-chair", 2, 1);
    await frames(5);
    stop();
    pass(50);
    await answerAll(60);
    await frames(5);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "too-late", slotPerfMs: touchedAt })]);
  });

  it("plays a staging deck's variant, rendered ahead since its pickup, when its exact render is not ready", async () => {
    await mountArmed();
    const deck = stand("staging-deck-6x4", 0, 0);
    act(() => { carryFurniture([deck.id], 0.6, 0); });
    await settle();
    const ahead = renderer.renders("ahead");
    expect(ahead).toHaveLength(1);
    expect(ahead[0]?.input?.kind).toBe("settle");
    ahead[0]?.answer(20);
    await settle();
    await frames(3);
    act(() => { releaseFurniture([deck.id]); });
    await settle();
    // Covered by its variant, its exact render waits behind every uncovered one's (R145).
    expect(renderer.pending("ahead").filter((job) => job.key.startsWith("exact|"))).toHaveLength(1);
    await frames(8);
    expect(plays()).toHaveLength(1);
    expect(plays()[0]?.voice.tap).toMatchObject({ slug: "staging-deck-6x4", played: "variant" });
  });

  it("asks a piece covered by its variant for its exact render behind every uncovered piece's, at ahead priority (R145)", async () => {
    await mountArmed();
    const deck = stand("staging-deck-6x4", 0, 0);
    act(() => { carryFurniture([deck.id], 0.6, 0); });
    await settle();
    renderer.renders("ahead")[0]?.answer(20);
    await settle();
    await frames(3);
    act(() => { releaseFurniture([deck.id]); });
    await place("chiavari-chair", 4, 1);
    const exacts = renderer.renders().filter((job) => job.key.startsWith("exact|"));
    expect(exacts.map((job) => job.priority).sort()).toEqual(["ahead", "exact"]);
    expect(exacts.find((job) => job.priority === "ahead")?.key).toContain(deck.id);
  });

  it("tells the Worker each exact render's deadline at its slot, so one not started by then is dropped there, never rendered (R144)", async () => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    const [job] = renderer.exactRenders();
    expect(renderer.deadlines.size, "no deadline before the slot is decided").toBe(0);
    await frames(6);
    const deadline = renderer.deadlines.get(job?.key ?? "");
    expect(deadline, "sent at its slot").toBeDefined();
    // Never answered: dropped at its slot + 45 ms, which the drop logs.
    await frames(10);
    const slotPerfMs = registry.drops[0]?.slotPerfMs ?? Number.NaN;
    // The slot + 45 ms + at most a frame's present delay, an upper bound on its frame's lead.
    expect(deadline).toBeGreaterThanOrEqual(slotPerfMs + 45);
    expect(deadline).toBeLessThanOrEqual(slotPerfMs + 45 + 50);
  });

  it("logs a voice whose exact render the Worker dropped unrendered past its deadline as a miss, never ending it silently (R144)", async () => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    const [job] = renderer.exactRenders();
    await frames(3);
    if (job !== undefined) renderer.dropJob(job, "expired");
    await settle();
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["too-late"]);
  });

  it("under reduced motion plays nothing until its render answers and its piece is drawn, then one voice with that render's frame lead (R84 superseded by R171 (6))", async () => {
    reduced = true;
    drawsEveryFrame = false;
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    expect(renderer.exactRenders()).toHaveLength(1);
    await frames(20);
    expect(plays(), "not answered, not drawn").toEqual([]);
    pass(30);
    await answerAll();
    expect(plays(), "answered, not drawn").toEqual([]);
    drawn();
    await settle();
    expect(plays()).toHaveLength(1);
    // Started at the drawn render's end with the last frame's lead: the 60 fps frame's wait less the output's latency and the onset.
    const clock: AudioClock = { currentTime: 2 + (now - registry.startMs) / 1000, outputLatency: registry.outputLatency, sampleRate: 48000 };
    expect(plays()[0]?.voice.startAt).toBeCloseTo(setDownStartTime(clock, presentDelayFor(1 / 60), 0.002), 9);
    await frames(10);
    expect(plays(), "one voice").toHaveLength(1);
  });

  it("plays a let-go chair as a settle at its contact (frame 4), and nothing more for a release after a resting hand set it down", async () => {
    await mountArmed();
    const chair = stand("chiavari-chair", 0, 0);
    act(() => { carryFurniture([chair.id], 1.2, 0); });
    await frames(3);
    act(() => { releaseFurniture([chair.id]); });
    await settle();
    const [exact] = renderer.exactRenders();
    expect(exact?.input?.kind).toBe("settle");
    expect(exact?.input?.speed).toBeCloseTo(settleSpeedFor(1.2), 12);
    await answerAll();
    registry.frame = 0;
    await frames(3);
    expect(plays()).toEqual([]);
    frame();
    expect(plays().map((played) => played.frame)).toEqual([4]);

    // A resting hand sets it down 0.4 s on, its render answered at once; a later release has nothing to land.
    act(() => { carryFurniture([chair.id], 0.2, 0); });
    await framesUntil(() => renderer.exactRenders().length === 2);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(2);
    const renders = renderer.renders().length;
    act(() => { releaseFurniture([chair.id]); });
    await settle();
    await frames(10);
    expect(renderer.renders()).toHaveLength(renders);
    expect(plays()).toHaveLength(2);
  });

  it("renders a chair set on a staging deck with the deck's surface under every foot", async () => {
    await mountArmed();
    stand("staging-deck-6x4", 0, 0);
    await place("chiavari-chair", 0, 0);
    const surfaces = renderer.exactRenders()[0]?.input?.surfaces ?? [];
    expect(surfaces.length).toBeGreaterThan(0);
    expect(surfaces.every((surface) => surface.kind === "stage-deck")).toBe(true);
  });

  it("plays the drop's render, logged stale, when the deck under a chair is taken away before it lands (Review Focus 5)", async () => {
    await mountArmed();
    const deck = stand("staging-deck-6x4", 0, 0);
    await place("chiavari-chair", 0, 0);
    await answerAll();
    frame();
    act(() => { usePlacementStore.setState({ placedItems: usePlacementStore.getState().placedItems.filter((item) => item.id !== deck.id) }); });
    await frames(8);
    expect(plays()).toHaveLength(1);
    expect(plays()[0]?.voice.tap).toMatchObject({ played: "stale" });
  });

  it("renders an imported piece at scale 1.7 to finite figures, and plays it (Review Focus 4)", async () => {
    await mountArmed();
    const imported: PlacedItem = { ...createPlacedItem("imported-gltf-sculpture", 1, 1), scale: 1.7 };
    usePlacementStore.setState({ placedItems: [imported] });
    act(() => { dropInFurniture(imported.id); });
    await settle();
    const [job] = renderer.exactRenders();
    expect(job).toBeDefined();
    expect(isFiniteDeep(job?.input)).toBe(true);
    await answerAll();
    await frames(8);
    expect(plays()).toHaveLength(1);
  });
});

// --- Many at once -----------------------------------------------------------------------------

describe("many pieces", () => {
  it("reads only the feet's supports and the direct sound as each voice's drawn render lands it, never the whole render input again (Minor 3, R173)", async () => {
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await mountArmed();
    const ids = usePlacementStore.getState().placedItems.map((item) => item.id);
    act(() => { carryFurniture(ids, 1, 0); });
    await frames(3);
    act(() => { releaseFurniture(ids); });
    await settle();
    expect(renderer.exactRenders()).toHaveLength(8);
    const built = vi.mocked(voiceInput).mock.calls.length;
    await answerAll();
    await frames(60);
    // The set let go lands in one frame, drawn by one render: its first three voices start in step, the rest are crowded.
    expect(plays()).toHaveLength(3);
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(Array.from({ length: 5 }, () => "crowded"));
    expect(vi.mocked(voiceInput).mock.calls.length, "no render input built as the voices land").toBe(built);
    expect(vi.mocked(landingHeard), "each of the eight voices read once, where its render landed it").toHaveBeenCalledTimes(8);
  });

  it("voices a Lay out of 80 chairs and 8 rounds with at most 8 renders and one batch, never before a piece's contact, each started by its drawn render's end + 45 ms, 12 ms apart at least, at most 4 to a render (R173)", async () => {
    await mountArmed();
    const contacts = new Map<string, number>();
    const stopHearing = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: (id) => { contacts.set(id, performance.now()); },
      landedInPlace: () => undefined,
    });
    act(() => { usePlacementStore.getState().autoArrangeBanquet(catalogueId("round-table-6ft"), 80, 10); });
    await settle();
    expect(usePlacementStore.getState().placedItems.length).toBeGreaterThanOrEqual(88);
    expect(renderer.renders().length).toBeGreaterThan(0);
    expect(renderer.renders().length).toBeLessThanOrEqual(8);
    await answerAll();
    await frames(60);
    stopHearing();
    expect(registry.batches).toHaveLength(1);
    expect(registry.batches[0]?.count).toBeLessThanOrEqual(8);
    const played = plays();
    expect(played.length).toBeGreaterThan(3);
    const perRender = new Map<number, number>();
    for (const play of played) {
      const job = renderedBy.get(play.voice.render);
      const id = job?.key.split("|")[2] ?? "";
      const contactMs = contacts.get(id);
      expect(contactMs, `voiced piece ${id} touched down`).toBeDefined();
      expect(play.atMs).toBeGreaterThanOrEqual(contactMs ?? Number.POSITIVE_INFINITY);
      // In step with the render that drew it: started, on the page's clock, by that render's end + 45 ms (R164 (4)).
      const drawnMs = play.voice.tap?.drawnPerfMs ?? Number.NaN;
      expect(drawnMs).toBeGreaterThanOrEqual(contactMs ?? Number.POSITIVE_INFINITY);
      expect(play.atMs + (play.voice.startAt - play.clockAt) * 1000, `voiced piece ${id} in step`).toBeLessThanOrEqual(drawnMs + 45);
      perRender.set(drawnMs, (perRender.get(drawnMs) ?? 0) + 1);
    }
    for (const count of perRender.values()) expect(count, "at most four voices to a render").toBeLessThanOrEqual(4);
    // One quick cluster in step with sight, never two voices together (R113, R173).
    const starts = played.map((play) => play.voice.startAt).sort((a, b) => a - b);
    for (let i = 1; i < starts.length; i++) {
      expect((starts[i] ?? 0) - (starts[i - 1] ?? 0), "12 ms apart at least").toBeGreaterThanOrEqual(SET_STAGGER - 1e-9);
    }
  });

  it("logs on the tap a landing the registry's own policy refuses: a second chair landing on the first one's frame (Minors 2 and 7)", async () => {
    registry.policy = new PlannerSoundPolicy();
    await mountArmed();
    await place("chiavari-chair", -2, 1);
    await place("chiavari-chair", 2, 1);
    expect(renderer.exactRenders()).toHaveLength(2);
    await answerAll();
    await frames(8);
    expect(plays(), "the 45 ms gap holds the second").toHaveLength(1);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "refused", slug: "chiavari-chair" })]);
    expect(registry.drops[0]?.contactMs).toBeGreaterThan(0);
  });

  it("makes no sound for a seat count changed through the keys: rearrangeGroups moves and adds chairs with no landing", async () => {
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 8); });
    await mountArmed();
    const table = usePlacementStore.getState().placedItems.find((item) => item.groupId !== null && item.catalogueItemId === catalogueId("round-table-6ft"));
    if (table === undefined) throw new Error("no table in the set");
    act(() => { usePlacementStore.getState().rearrangeGroups([{ tableId: table.id, seats: 10 }]); });
    await settle();
    await frames(30);
    expect(usePlacementStore.getState().placedItems, "the round and its ten chairs").toHaveLength(11);
    expect(renderer.renders()).toEqual([]);
    expect(plays()).toEqual([]);
  });

  it("voices the chairs a seat shortfall's fill adds: they drop in and sound, as placements do", async () => {
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 8); });
    await mountArmed();
    let added: readonly string[] = [];
    act(() => { added = usePlacementStore.getState().fillSeatShortfall(10)?.addedIds ?? []; });
    expect(added.length, "seats added at the table").toBeGreaterThan(0);
    await settle();
    const asked = renderer.exactRenders();
    expect(asked.length).toBe(Math.min(added.length, 8));
    expect(asked.every((job) => added.some((id) => job.key.includes(`|${id}|`)))).toBe(true);
    await answerAll();
    await frames(60);
    expect(plays()).toHaveLength(asked.length);
    expect(plays().every((played) => played.voice.render.left.length > 0 && played.voice.tap?.played === "exact")).toBe(true);
  });

  it("admits at most 8 plays for ten placements within a second, and never holds more than 8 renders (Review Focus 2)", async () => {
    await mountArmed();
    let mostPending = 0;
    for (let i = 0; i < 10; i++) {
      await place("chiavari-chair", -6 + i * 1.2, 2);
      mostPending = Math.max(mostPending, renderer.pendingExact().length);
      await answerAll();
      await frames(6);
    }
    expect(plays().length).toBeLessThanOrEqual(8);
    expect(registry.batches.every((batch) => batch.count <= 8 && batch.plays.length <= batch.count)).toBe(true);
    expect(mostPending).toBeLessThanOrEqual(8);
  });
});

describe("the stagger decides first (R174)", () => {
  /** Takes the set up, carries it three frames and lets it go; returns when it was let go. */
  async function letGo(ids: readonly string[]): Promise<number> {
    act(() => { carryFurniture(ids, 1, 0); });
    await frames(3);
    const at = now;
    act(() => { releaseFurniture(ids); });
    await settle();
    return at;
  }

  /** A played voice's start on the page's clock, ms. */
  function startPerfMs(played: Played): number {
    return played.atMs + (played.voice.startAt - played.clockAt) * 1000;
  }

  /** The pieces that touch down from now on. */
  function touchdownsFrom(): { readonly at: ReadonlySet<string>; readonly stop: () => void } {
    const at = new Set<string>();
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: (id) => { at.add(id); },
      landedInPlace: () => undefined,
    });
    return { at, stop };
  }

  /** A round and `chairs` chairs standing in the room before the scene mounts (nothing lands). */
  function setOf(chairs: number): readonly string[] {
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, chairs); });
    return usePlacementStore.getState().placedItems.map((item) => item.id);
  }

  it("crowds out voices 5 to 8 of a set of 8 drawn in one render on a Worker answering one job at a time, none of them too late, their renders ready by the gate or not (R174)", async () => {
    // A frame lead of 4.7 ms (a 60 Hz frame, a 10 ms output, the render's 2 ms onset): four voices of one render start
    // in step; a fifth would start 52.7 ms after the render's end, a sixth to eighth later still.
    registry.outputLatency = 0.010;
    drawsEveryFrame = false;
    const ids = setOf(10);
    await mountArmed();
    const touched = touchdownsFrom();
    await letGo(ids);
    const exact = renderer.exactRenders();
    expect(exact, "the cascade's cap").toHaveLength(8);
    // The Worker has answered the first four, one at a time, when one render draws the whole set; the fifth's answers
    // 25 ms after that render's end, by its end + 45 ms, the last three's after it.
    for (const job of exact.slice(0, 4)) {
      pass(8);
      job.answer(8);
      await settle();
    }
    await framesUntil(() => exact.every((job) => touched.at.has(job.key.split("|")[2] ?? "")));
    drawn();
    const drawnMs = now;
    await settle();
    for (const job of exact.slice(4)) {
      pass(25);
      if (job.state === "pending") job.answer(25);
      await settle();
    }
    drawsEveryFrame = true;
    await frames(10);
    touched.stop();
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["exact", "exact", "exact", "exact"]);
    for (const played of plays()) expect(startPerfMs(played)).toBeLessThanOrEqual(drawnMs + 45 + 1e-6);
    // Voices 5 to 8: the stagger starts each past the render's end + 45 ms, so each is crowded, ready by then or not.
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(["crowded", "crowded", "crowded", "crowded"]);
    for (const dropped of registry.drops) {
      expect(dropped.drawnPerfMs).toBe(drawnMs);
      expect(dropped.staggerStartPerfMs ?? Number.NaN, "its stagger would start it past the gate").toBeGreaterThan(drawnMs + 45);
    }
    expect(registry.drops.map((dropped) => (dropped.readyPerfMs ?? Number.POSITIVE_INFINITY) <= drawnMs + 45), "its render ready by the gate").toEqual([true, false, false, false]);
  });

  it("changes labels only, never which voices play: of a set of 8 drawn in one render on a Worker answering one job at a time, the same voices play, in the same order, at the same starts (R174)", async () => {
    // A frame lead of 4.7 ms: four voices of one render start in step, at 0, 12, 24 and 36 ms after its end + 4.7 ms.
    registry.outputLatency = 0.010;
    const leadMs = 1000 / 60 - 10 - 2;
    drawsEveryFrame = false;
    const ids = setOf(10);
    await mountArmed();
    const touched = touchdownsFrom();
    await letGo(ids);
    const exact = renderer.exactRenders();
    expect(exact, "the cascade's cap").toHaveLength(8);
    const pieceOfJob = (job: FakeJob | undefined): string => job?.key.split("|")[2] ?? "";
    // One job at a time: the first, third and fourth voices' renders are ready when one render draws the set; the
    // second's, a voice in step, answers 60 ms after that render's end; the last four's after it.
    for (const k of [0, 2, 3]) {
      pass(8);
      exact[k]?.answer(8);
      await settle();
    }
    await framesUntil(() => exact.every((job) => touched.at.has(pieceOfJob(job))));
    drawn();
    const drawnMs = now;
    await settle();
    pass(60);
    for (const k of [1, 4, 5, 6, 7]) {
      const job = exact[k];
      if (job?.state === "pending") job.answer(8);
      await settle();
    }
    drawsEveryFrame = true;
    await frames(10);
    touched.stop();
    // Which voices play, in order, and when: the same before and after R174.
    const played = [...plays()].sort((a, b) => startPerfMs(a) - startPerfMs(b));
    expect(played.map((voice) => pieceOfJob(renderedBy.get(voice.voice.render)))).toEqual([0, 2, 3].map((k) => pieceOfJob(exact[k])));
    played.forEach((voice, i) => {
      const slot = [0, 2, 3][i] ?? Number.NaN;
      expect(startPerfMs(voice) - drawnMs, `voice ${String(slot)}`).toBeCloseTo(12 * slot + leadMs, 6);
    });
    // Only the labels moved: the second voice, in step, too late; the last four, past the gate, crowded, though none
    // was ready.
    expect(registry.drops.filter((dropped) => dropped.drop === "too-late").map((dropped) => (dropped.staggerStartPerfMs ?? Number.NaN) <= drawnMs + 45)).toEqual([true]);
    expect(registry.drops.filter((dropped) => dropped.drop === "crowded")).toHaveLength(4);
    expect(registry.drops).toHaveLength(5);
  });

  it("drops as too late a voice the stagger lets start in step whose render answers too late to start there (R174)", async () => {
    registry.outputLatency = 0.010;
    drawsEveryFrame = false;
    const ids = setOf(3);
    await mountArmed();
    const touched = touchdownsFrom();
    await letGo(ids);
    const exact = renderer.exactRenders();
    expect(exact).toHaveLength(4);
    // Every render ready but one chair's, a voice in step with the render that draws the set.
    for (const [k, job] of exact.entries()) if (k !== 1) job.answer(8);
    await settle();
    await framesUntil(() => ids.every((id) => touched.at.has(id)));
    drawn();
    const drawnMs = now;
    await settle();
    // Its render answers 60 ms after that render's end, past the end + 45 ms.
    pass(60);
    exact[1]?.answer(30);
    await settle();
    drawsEveryFrame = true;
    await frames(10);
    touched.stop();
    expect(plays()).toHaveLength(3);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "too-late", drawnPerfMs: drawnMs, readyPerfMs: null })]);
    const [late] = registry.drops;
    expect(late?.staggerStartPerfMs ?? Number.NaN, "the stagger let it start in step").toBeLessThanOrEqual(drawnMs + 45);
  });

  // How many voices of one render start in step (R164 (4), R173): the k-th (from 0) is slotted 12k ms after the
  // render's end and starts its frame's lead L after its slot, by the end + 45 ms, so
  //   n = min(4, floor((45 - L) / 12) + 1),   L = frameLeadFor = max(0, presentDelay - outputLatency - onset).
  // A frame drawn 1/64 s after the last (presentDelay 15.625 ms, exact in binary), the render's 2 ms onset and an
  // output latency of 4.625 ms give L = 9.00 ms exactly: four start, the fourth at the render's end + 45.00 ms. An
  // output latency of 4.615 ms gives L = 9.01 ms: three start, and the fourth, whose stagger would start it at
  // + 45.01 ms, is crowded.
  it.each([
    [0.004625, 9, 4],
    [0.004615, 9.01, 3],
  ])("starts the voices of a set of 4 drawn in one render as its frame's lead allows: an output latency of %f s, a lead of %f ms, %i in step (R174)", async (outputLatency, leadMs, inStep) => {
    registry.outputLatency = outputLatency;
    drawsEveryFrame = false;
    const ids = setOf(3);
    await mountArmed();
    const touched = touchdownsFrom();
    await letGo(ids);
    await answerAll();
    await framesUntil(() => ids.every((id) => touched.at.has(id)));
    // Two frames R3F reads exactly 1/64 s apart, then a render ending on a whole millisecond draws the set.
    const wholeSecond = Math.ceil(seconds) + 1;
    seconds = wholeSecond;
    frame();
    seconds = wholeSecond + 1 / 64;
    frame();
    pass(Math.ceil(now) - now);
    drawn();
    const drawnMs = now;
    await settle();
    drawsEveryFrame = true;
    await frames(10);
    touched.stop();
    const played = [...plays()].sort((a, b) => startPerfMs(a) - startPerfMs(b));
    expect(played).toHaveLength(inStep);
    played.forEach((voice, k) => {
      expect(voice.voice.frameLeadMs, `voice ${String(k)}'s lead`).toBe(leadMs);
      expect(startPerfMs(voice) - drawnMs, `voice ${String(k)}`).toBeCloseTo(12 * k + leadMs, 6);
    });
    if (inStep === 4) {
      const fourth = played[3];
      if (fourth === undefined) throw new Error("no fourth voice");
      expect(startPerfMs(fourth) - drawnMs, "the fourth at the render's end + 45.00 ms").toBeCloseTo(45, 6);
      expect(registry.drops).toEqual([]);
    } else {
      expect(registry.drops).toEqual([expect.objectContaining({ drop: "crowded", drawnPerfMs: drawnMs })]);
      expect(registry.drops[0]?.staggerStartPerfMs ?? Number.NaN).toBeCloseTo(drawnMs + 45.01, 6);
    }
  });
});

// --- A voice finished before its exact render answers (R125) -----------------------------------

describe("a voice finished before its exact render answers (R125)", () => {
  it("cancels the queued exact render of a voice a variant covered, once its window has passed", async () => {
    await mountArmed();
    const deck = stand("staging-deck-6x4", 0, 0);
    act(() => { carryFurniture([deck.id], 0.6, 0); });
    await settle();
    renderer.renders("ahead")[0]?.answer(20);
    await settle();
    await frames(3);
    act(() => { releaseFurniture([deck.id]); });
    await settle();
    const [exact] = renderer.pendingExact();
    expect(exact).toBeDefined();
    await frames(8);
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant"]);
    await frames(6);
    expect(exact?.state, "no render runs for a voice already heard").toBe("cancelled");
  });

  it.each(["the page hidden", "no clock"] as const)("cancels the queued exact render of a landing that cannot sound at its contact: %s", async (why) => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    const [exact] = renderer.pendingExact();
    expect(exact).toBeDefined();
    if (why === "the page hidden") hiddenState.hidden = true;
    else registry.rate = null;
    await frames(6);
    expect(plays()).toEqual([]);
    expect(exact?.state).toBe("cancelled");
  });

  it("cancels the queued exact render of a landing the room cannot hear at its contact", async () => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    const [exact] = renderer.pendingExact();
    expect(exact).toBeDefined();
    vi.spyOn(SetDownRoom.prototype, "contact").mockReturnValueOnce(null);
    await frames(6);
    expect(plays()).toEqual([]);
    expect(exact?.state).toBe("cancelled");
  });
});

// --- A cascade on a Worker running one job at a time (R105) -----------------------------------

describe("a cascade's voices on a Worker running one job at a time (R105)", () => {
  /**
   * Frames, the exact renders answered in the order asked, as the Worker runs
   * them one at a time: the k-th (from 0) `(k + 1) * workMs` after `fromMs`,
   * looked at once a frame.
   */
  async function framesAnsweringInTurn(fromMs: number, workMs: number, count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      renderer.exactRenders().forEach((job, k) => {
        if (job.state === "pending" && now - fromMs >= (k + 1) * workMs) job.answer(workMs);
      });
      await settle();
      frame();
      await settle();
    }
  }

  /** A 6 ft round and its ten chairs, standing in the room before the scene mounts (nothing lands). */
  function setStanding(): readonly string[] {
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    const ids = usePlacementStore.getState().placedItems.map((item) => item.id);
    expect(ids).toHaveLength(11);
    return ids;
  }

  /** Takes the set up, carries it three frames and lets it go; returns when it was let go. */
  async function letGo(ids: readonly string[]): Promise<number> {
    act(() => { carryFurniture(ids, 1, 0); });
    await frames(3);
    const at = now;
    act(() => { releaseFurniture(ids); });
    await settle();
    return at;
  }

  /** The first contact of the next gesture, page time. */
  function firstContact(): { readonly atMs: () => number; readonly stop: () => void } {
    let atMs = Number.NaN;
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { if (Number.isNaN(atMs)) atMs = performance.now(); },
      landedInPlace: () => undefined,
    });
    return { atMs: () => atMs, stop };
  }

  /** Each voice's start after its batch's first contact, on the context's clock, earliest first. */
  function startsAfter(contactMs: number): readonly number[] {
    const contactClock = 2 + (contactMs - registry.startMs) / 1000;
    return plays().map((played) => played.voice.startAt - contactClock).sort((a, b) => a - b);
  }

  /** A new scene on an empty room, as if the planner were opened again: a new driver, a new Worker. */
  function remount(): void {
    mounted?.unmount();
    mounted = null;
    clearAllFurnitureSettles();
    usePlacementStore.setState({ placedItems: [] });
    Object.assign(registry, { batches: [], admitted: [], tooMany: [], drops: [], frame: 0 });
    renderer = new FakeRenderer();
    __setSetDownRendererFactoryForTests(() => renderer);
  }

  /** A played voice's start on the page's clock, ms: when it was handed over, plus its wait on the context's clock. */
  function startPerfMs(played: Played): number {
    return played.atMs + (played.voice.startAt - played.clockAt) * 1000;
  }

  /** The voices played, earliest start first. */
  function byStart(): readonly Played[] {
    return [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt);
  }

  /** The pieces voiced, in the plan's order: the pieces whose exact renders were asked. */
  function voicedIds(): readonly string[] {
    return renderer.exactRenders().map((job) => job.key.split("|")[2] ?? "");
  }

  /** The piece of the voice heard first, or "" if none was. */
  function firstHeardPiece(): string {
    const [first] = byStart();
    return first === undefined ? "" : pieceOf(first);
  }

  /** The piece a played voice was rendered for. */
  function pieceOf(played: Played): string {
    return renderedBy.get(played.voice.render)?.key.split("|")[2] ?? "";
  }

  /** The pieces that touch down from now on, each with when. */
  function touchdownsFrom(): { readonly at: ReadonlyMap<string, number>; readonly stop: () => void } {
    const at = new Map<string, number>();
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: (id) => { at.set(id, performance.now()); },
      landedInPlace: () => undefined,
    });
    return { at, stop };
  }

  /**
   * How many voices of one render start in step with it (R164 (4), R173):
   * the k-th starts 12k ms after the render's end plus its frame's lead, and
   * must start by the end + 45 ms.
   */
  function inStepPerRender(leadMs: number): number {
    return Math.floor((45 - leadMs) / (SET_STAGGER * 1000)) + 1;
  }

  /**
   * Every voice the driver dropped "crowded", as the rig re-derives its class
   * from the tap's raw fields (R165, R174): the start R113's stagger gave it
   * after its drawn render's end + 45 ms, whatever its render's readiness.
   */
  function expectCrowdedByRule(): void {
    for (const dropped of registry.drops.filter((entry) => entry.drop === "crowded")) {
      const drawnMs = dropped.drawnPerfMs ?? Number.NaN;
      expect(dropped.staggerStartPerfMs ?? Number.NaN, "its stagger would start it after").toBeGreaterThan(drawnMs + 45);
    }
  }

  /**
   * The drops R113's stagger alone decided: voices it would start after their
   * drawn render's end + 45 ms, each labelled "crowded", as the rig
   * re-derives it, whatever its render's readiness (R165, R174).
   */
  function droppedByStagger(): readonly VenSoundTapDrop[] {
    const out = registry.drops.filter((dropped) => (dropped.staggerStartPerfMs ?? Number.NEGATIVE_INFINITY) > (dropped.drawnPerfMs ?? Number.POSITIVE_INFINITY) + 45);
    for (const dropped of out) expect(dropped.drop, "labelled by R174's rule").toBe("crowded");
    return out;
  }

  it("plays the voices of a set let go its render lets start in step, renders answered one at a time 25 ms apart, crowds out the rest by R174's rule, and the class stays on exact renders (R105, R173, R174)", async () => {
    const ids = setStanding();
    await mountArmed();
    const fromMs = await letGo(ids);
    expect(renderer.exactRenders()).toHaveLength(8);
    await framesAnsweringInTurn(fromMs, 25, 90);
    // The set lands in one frame and one render draws it: its first three voices start in step, every render ready by its slot.
    const played = byStart();
    expect(played).toHaveLength(inStepPerRender(played[0]?.voice.frameLeadMs ?? Number.NaN));
    expect(played.map((voice) => voice.voice.tap?.played)).toEqual(["exact", "exact", "exact"]);
    // The other five the stagger would start past the render's end + 45 ms: each crowded, the one whose render was
    // ready by then and the four whose renders were still to come alike (R174).
    expect(droppedByStagger()).toHaveLength(5);
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(["crowded", "crowded", "crowded", "crowded", "crowded"]);
    // The policy judges none of them: the class stays on exact renders. Each dropped voice's queued render is let go (R125).
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBeNull();
    expect(renderer.pendingExact()).toEqual([]);
  });

  it("switches chairs to render ahead when a Worker taking 60 ms a render, one at a time, cannot have a set let go ready by its drawn render's end + 45 ms: the two chairs in step miss (R100, R173)", async () => {
    const ids = setStanding();
    await mountArmed();
    const fromMs = await letGo(ids);
    expect(renderer.exactRenders()).toHaveLength(8);
    await framesAnsweringInTurn(fromMs, 60, 90);
    // The round's render, ready before the render that drew the set, plays; the two chairs in step with it miss.
    expect(plays().map((played) => played.voice.tap?.slug)).toEqual(["round-table-6ft"]);
    const byStagger = droppedByStagger();
    expect(byStagger).toHaveLength(5);
    expect(registry.drops.filter((dropped) => !byStagger.includes(dropped)).map((dropped) => dropped.drop)).toEqual(["too-late", "too-late"]);
    // Two misses switch the chairs' class; the round's stays on exact renders. The cascade's gaps that once gave this
    // Worker time are retired (R173).
    expect(JSON.parse(localStorage.getItem(RENDER_MODE_STORAGE_KEY) ?? "{}")).toEqual({ light: "ahead", table: "exact" });
  });

  it("plays every voice of a set placed, renders answered one at a time 25 ms apart, each judged by the render that drew it, and the class stays on exact renders (R105, R173)", async () => {
    await mountArmed();
    const fromMs = now;
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    expect(renderer.exactRenders()).toHaveLength(8);
    await framesAnsweringInTurn(fromMs, 25, 90);
    expect(plays()).toHaveLength(8);
    expect(registry.drops).toEqual([]);
    // The set lands 12 ms a chair, a frame or two apart: each voice its own render, its deadline that render's end + 45 ms.
    const drawn = plays().map((played) => played.voice.tap?.drawnPerfMs ?? Number.NaN);
    expect(new Set(drawn).size, "eight renders").toBe(8);
    plays().forEach((played, k) => { expect(played.voice.deadlinePerfMs, `voice ${String(k)}`).toBe((drawn[k] ?? Number.NaN) + 45); });
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBeNull();
  });

  it("switches chairs to render ahead when a Worker taking 60 ms a render, one at a time, falls behind a set placed: each chair judged by the render that drew it (R100, R173)", async () => {
    await mountArmed();
    const fromMs = now;
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    expect(renderer.exactRenders()).toHaveLength(8);
    await framesAnsweringInTurn(fromMs, 60, 90);
    // The round on time, the first chair late within its render's 45 ms; each chair after it drawn before its render.
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["exact", "late"]);
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(Array.from({ length: 6 }, () => "too-late"));
    expect(droppedByStagger(), "every one in step with its own render: each a miss").toEqual([]);
    expect(JSON.parse(localStorage.getItem(RENDER_MODE_STORAGE_KEY) ?? "{}")).toEqual({ light: "ahead", table: "exact" });
  });

  it("gives every voice of a set its own slot and its deadline 45 ms after it, the slot carried onto the context's clock by the batch's anchor (R118, R129)", async () => {
    await mountArmed();
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    await answerAll();
    await frames(60);
    const voices = plays().map((played) => played.voice);
    expect(voices).toHaveLength(8);
    const slotsPerfMs = voices.map((voice) => voice.deadlinePerfMs - 45);
    expect(new Set(slotsPerfMs).size, "each its own slot").toBe(8);
    // One anchor carries every slot from the page's clock onto the context's, and each voice starts its frame's lead after its slot.
    const anchorMs = voices.map((voice, k) => (voice.tap?.slotMs ?? Number.NaN) - (slotsPerfMs[k] ?? Number.NaN));
    const leadMs = voices.map((voice) => voice.startAt * 1000 - (voice.tap?.slotMs ?? Number.NaN));
    for (let k = 1; k < 8; k++) {
      expect(anchorMs[k], `voice ${String(k)}`).toBeCloseTo(anchorMs[0] ?? Number.NaN, 6);
      expect(leadMs[k], `voice ${String(k)}`).toBeCloseTo(leadMs[0] ?? Number.NaN, 6);
    }
    // That lead is the frame's alone, never the wait to a later slot: every voice carries it as its frame lead (R132).
    for (const [k, voice] of voices.entries()) expect(voice.frameLeadMs, `voice ${String(k)}`).toBeCloseTo(leadMs[0] ?? Number.NaN, 6);
  });

  it("starts a voice answered after its drawn render's end but before its slot exactly as an on-time voice starts, with the frame's lead (R105, R173)", async () => {
    drawsEveryFrame = false;
    // Every render ready before the render that draws the set: each voice starts at its slot as planned.
    let ids = setStanding();
    await mountArmed();
    let touched = touchdownsFrom();
    await letGo(ids);
    await answerAll();
    let voiced = voicedIds();
    await framesUntil(() => voiced.every((id) => touched.at.has(id)));
    touched.stop();
    drawn();
    let drawnMs = now;
    await settle();
    await frames(10);
    const planned = startsAfter(drawnMs);
    expect(planned).toHaveLength(3);

    // The same set and gesture on a new scene, the second and third voices' renders answered after the render's end,
    // 5 and 15 ms on, each before its slot (12 and 24 ms on): the same starts.
    remount();
    ids = setStanding();
    mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
    frame();
    frame();
    registry.frame = 0;
    await arm();
    touched = touchdownsFrom();
    await letGo(ids);
    const exact = renderer.exactRenders();
    exact[0]?.answer(8);
    for (const job of exact.slice(3)) job.answer(8);
    await settle();
    voiced = voicedIds();
    await framesUntil(() => voiced.every((id) => touched.at.has(id)));
    touched.stop();
    drawn();
    drawnMs = now;
    await settle();
    pass(5);
    exact[1]?.answer(8);
    await settle();
    pass(10);
    exact[2]?.answer(8);
    await settle();
    await frames(10);
    const answeredLater = startsAfter(drawnMs);
    expect(answeredLater).toHaveLength(3);
    expect(plays().map((played) => played.voice.tap?.played), "each on time").toEqual(["exact", "exact", "exact"]);
    for (let k = 0; k < 3; k++) expect(answeredLater[k], `voice ${String(k)}`).toBeCloseTo(planned[k] ?? Number.NaN, 9);
  });

  it("plays late a voice answered after its slot in time to start by its drawn render's end + 45 ms, and drops one answered after that as a miss (R80, R164 (4))", async () => {
    drawsEveryFrame = false;
    // The third voice of the render that draws the set is due 24 ms after its end: answered 6 ms after that slot it
    // starts, with its frame's lead, by the end + 45 ms; answered 50 ms after the end it is past that.
    for (const [afterDrawnMs, heard] of [[30, true], [50, false]] as const) {
      // A new scene on an empty room for each, as if the planner were opened again.
      if (mounted !== null) remount();
      const ids = setStanding();
      await mountArmed();
      const touched = touchdownsFrom();
      await letGo(ids);
      const exact = renderer.exactRenders();
      expect(exact).toHaveLength(8);
      for (const [k, job] of exact.entries()) if (k !== 2) job.answer(8);
      await settle();
      const voiced = voicedIds();
      await framesUntil(() => voiced.every((id) => touched.at.has(id)));
      touched.stop();
      drawn();
      const drawnMs = now;
      await settle();
      pass(afterDrawnMs);
      exact[2]?.answer(30);
      await settle();
      await frames(10);
      const played = byStart();
      const crowded = registry.drops.filter((dropped) => dropped.drop === "crowded");
      expect(crowded, `${String(afterDrawnMs)} ms after the render's end`).toHaveLength(5);
      if (heard) {
        expect(played.map((voice) => voice.voice.tap?.played)).toEqual(["exact", "exact", "late"]);
        const late = played[2];
        if (late === undefined) throw new Error("the late voice did not play");
        expect(startPerfMs(late), "started in step").toBeLessThanOrEqual(drawnMs + 45);
        expect(registry.drops).toEqual(crowded);
      } else {
        expect(played.map((voice) => voice.voice.tap?.played)).toEqual(["exact", "exact"]);
        expect(registry.drops.filter((dropped) => dropped.drop !== "crowded")).toEqual([expect.objectContaining({ drop: "too-late", drawnPerfMs: drawnMs, readyPerfMs: null })]);
      }
    }
  });

  it("judges a voice in step whose render answers after its drawn render's end + 45 ms a miss, and no voice the stagger crowded out: two such gestures switch the class (R100, R165, R173)", async () => {
    const ids = setStanding();
    await mountArmed();
    for (let gesture = 0; gesture < 2; gesture++) {
      pass(1_000);
      const contact = firstContact();
      await letGo(ids);
      const exact = renderer.pendingExact();
      expect(exact).toHaveLength(8);
      // Every render ready but the third voice's, a chair in step with the render that draws the set.
      for (const [k, job] of exact.entries()) if (k !== 2) job.answer(8);
      await settle();
      await framesUntil(() => !Number.isNaN(contact.atMs()));
      contact.stop();
      // Past that render's end (the contact frame's) + 45 ms.
      while (now < contact.atMs() + 60) await frames(1);
      exact[2]?.answer(30);
      await settle();
      await frames(5);
      // The five voices crowded out are no misses: after one gesture the class still renders at the drop.
      if (gesture === 0) expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY), "one miss, five crowded").toBeNull();
    }
    expect(registry.drops.filter((drop) => drop.drop !== "crowded").map((drop) => drop.drop)).toEqual(["too-late", "too-late"]);
    expect(registry.drops.filter((drop) => drop.drop === "crowded")).toHaveLength(10);
    expectCrowdedByRule();
    expect(JSON.parse(localStorage.getItem(RENDER_MODE_STORAGE_KEY) ?? "{}")).toMatchObject({ light: "ahead" });
  });

  it("keeps every gap of a set placed exact on an audio clock the page reads in 10 ms steps, renders answered one at a time (R109)", async () => {
    const gaps = (): readonly number[] => {
      const starts = plays().map((played) => played.voice.startAt).sort((a, b) => a - b);
      return starts.slice(1).map((start, k) => start - (starts[k] ?? Number.NaN));
    };
    await mountArmed();
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    await answerAll();
    await frames(60);
    const planned = gaps();
    expect(planned).toHaveLength(7);

    remount();
    registry.audioStepMs = 10;
    mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
    frame();
    frame();
    registry.frame = 0;
    await arm();
    const fromMs = now;
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    await framesAnsweringInTurn(fromMs, 25, 90);
    expect(plays()).toHaveLength(8);
    gaps().forEach((gap, k) => { expect(gap, `gap ${String(k)}`).toBeCloseTo(planned[k] ?? Number.NaN, 6); });
  });

  it("spaces four chairs that touch down in one frame, late, by the motion's 12 ms stagger from the end of the render that drew them: all four in step, none together (R110, R173)", async () => {
    // A frame lead of 4.7 ms, as R173 read it (a 60 Hz frame, 10 ms of output latency, the 2 ms onset): four voices of
    // one render start by its end + 45 ms.
    registry.outputLatency = 0.010;
    const round = stand("round-table-6ft", 0, 0);
    const chairs = [-1.5, -0.5, 0.5, 1.5].map((x) => stand("chiavari-chair", x, 2));
    await mountArmed();
    const touchdowns = new Map<string, number>();
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: (id) => { touchdowns.set(id, performance.now()); },
      landedInPlace: () => undefined,
    });
    // The round lands first; its chairs, a third of a second later, all at once.
    act(() => {
      dropInFurniture(round.id, 0.05, 0);
      for (const chair of chairs) dropInFurniture(chair.id, 0.05, 0.3);
    });
    await settle();
    expect(renderer.exactRenders()).toHaveLength(5);
    await answerAll();
    await framesUntil(() => touchdowns.has(round.id));
    // The main thread stalls: the chairs touch down well after the plan had them.
    pass(200);
    await frames(60);
    stop();
    expect(new Set(chairs.map((chair) => touchdowns.get(chair.id))).size, "the four chairs touched down in one frame").toBe(1);
    const chairsDownMs = touchdowns.get(chairs[0]?.id ?? "") ?? Number.NaN;
    const played = [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt);
    expect(played).toHaveLength(5);
    expect(registry.drops).toEqual([]);
    const starts = played.map((voice) => voice.voice.startAt);
    const gaps = starts.slice(1).map((start, k) => start - (starts[k] ?? Number.NaN));
    for (const gap of gaps) expect(gap, "never two together").toBeGreaterThanOrEqual(SET_STAGGER - 1e-9);
    // The chairs, drawn by the render of their touchdown frame, each 12 ms after the one before, every one by that
    // render's end + 45 ms.
    for (const gap of gaps.slice(1)) expect(gap).toBeCloseTo(SET_STAGGER, 9);
    for (const voice of played.slice(1)) {
      expect(voice.voice.tap?.drawnPerfMs).toBe(chairsDownMs);
      expect(voice.atMs + (voice.voice.startAt - voice.clockAt) * 1000).toBeLessThanOrEqual(chairsDownMs + 45);
    }
  });

  /** The voices as heard: start order, each with its level and the gap after the one before, s. */
  function heard(): readonly { readonly start: number; readonly levelDb: number; readonly gap: number }[] {
    const sorted = [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt);
    return sorted.map((played, k) => ({
      start: played.voice.startAt,
      levelDb: played.voice.levelDb,
      gap: k === 0 ? Number.NaN : played.voice.startAt - (sorted[k - 1]?.voice.startAt ?? Number.NaN),
    }));
  }

  /** Carries the pieces in this order, so the motion steps (and touches them down) in it, and lets them go. */
  async function letGoInOrder(ids: readonly string[]): Promise<void> {
    act(() => { carryFurniture(ids, 1, 0); });
    await frames(3);
    act(() => { releaseFurniture(ids); });
    await settle();
  }

  it("starts the round first of a set let go whose chairs touch down before it in the same frame, its chairs 12 ms apart, and steps the levels in the order heard (R111, R173)", async () => {
    const ids = setStanding();
    const roundId = usePlacementStore.getState().placedItems.find((item) => getCatalogueItemById(item.catalogueItemId) === "round-table-6ft")?.id ?? "";
    await mountArmed();
    const touched: string[] = [];
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: (id) => { touched.push(id); },
      landedInPlace: () => undefined,
    });
    await letGoInOrder([...ids.filter((id) => id !== roundId), roundId]);
    await answerAll();
    await frames(60);
    stop();
    expect(touched.at(-1), "the round touched down after its chairs").toBe(roundId);
    const voices = heard();
    expect(voices).toHaveLength(3);
    expect(firstHeardPiece(), "the table first").toBe(roundId);
    for (const voice of voices.slice(1)) expect(voice.gap, "12 ms after the one before").toBeCloseTo(SET_STAGGER, 9);
    expect(voices.map((voice) => voice.levelDb), "-1 dB a voice, in the order heard").toEqual(voices.map((_, k) => -k));
    expect(registry.drops.map((dropped) => dropped.drop), "the rest crowded").toEqual(Array.from({ length: 5 }, () => "crowded"));
  });

  it("spaces a deck that lands a frame before its round and chairs from them: the round first in its own render, its chairs 12 ms apart, the levels stepped in the order heard (R111, R173)", async () => {
    const round = stand("round-table-6ft", 0, 0);
    const chairs = [-1.5, -0.5, 0.5, 1.5].map((x) => stand("chiavari-chair", x, 2));
    const deck = stand("staging-deck-6x4", 6, 0);
    await mountArmed();
    await letGoInOrder([round.id, ...chairs.map((chair) => chair.id), deck.id]);
    await answerAll();
    await frames(60);
    const voices = heard();
    expect(byStart().map(pieceOf).slice(0, 2), "the deck, then the round").toEqual([deck.id, round.id]);
    // The deck's render and the next frame's, which draws the round and its chairs: four voices, never together.
    expect(voices).toHaveLength(4);
    expect(voices[1]?.gap, "a frame apart").toBeCloseTo(1 / 60, 9);
    for (const voice of voices.slice(2)) expect(voice.gap, "12 ms after the one before").toBeCloseTo(SET_STAGGER, 9);
    expect(voices.map((voice) => voice.levelDb)).toEqual(voices.map((_, k) => -k));
    expect(registry.drops.map((dropped) => dropped.drop), "the round's render's other chairs crowded").toEqual(["crowded", "crowded"]);
  });

  it("keeps the first 12 ms gap exactly when the page's clock ticks between the touchdown and the end of the render that draws the set (R112, R173)", async () => {
    const ids = setStanding();
    await mountArmed();
    let ticked = false;
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      // The browser's frame: the render ends about a millisecond after the touchdowns' frame time.
      touchedDown: () => {
        if (ticked) return;
        ticked = true;
        now += 1.2;
      },
      landedInPlace: () => undefined,
    });
    await letGo(ids);
    await answerAll();
    await frames(60);
    stop();
    expect(ticked).toBe(true);
    const voices = heard();
    expect(voices).toHaveLength(3);
    expect(voices[1]?.gap, "the first gap").toBeCloseTo(SET_STAGGER, 9);
    expect(voices[2]?.gap, "the second").toBeCloseTo(SET_STAGGER, 9);
  });

  it("spaces three pieces of a small set touching down in one frame 12 ms apart though each touchdown is stamped 0.1 ms after the last (R113)", async () => {
    const chairs = [-1, 0, 1].map((x) => stand("chiavari-chair", x, 2));
    await mountArmed();
    // A browser stamps each touchdown with its own performance.now(), a little after the one before.
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { now += 0.1; },
      landedInPlace: () => undefined,
    });
    await letGoInOrder(chairs.map((chair) => chair.id));
    const asked = renderer.exactRenders();
    await answerAll();
    await frames(30);
    stop();
    const sorted = [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt);
    expect(sorted.map((played) => renderedBy.get(played.voice.render)), "in the plan's order").toEqual(asked);
    expect(heard().slice(1).map((voice) => voice.gap)).toEqual([expect.closeTo(0.012, 9), expect.closeTo(0.012, 9)]);
  });

  it("leaves a small set's pieces that land 12 ms or more apart each at its own landing (R113)", async () => {
    const chairs = [-1, 0, 1].map((x) => stand("chiavari-chair", x, 2));
    await mountArmed();
    const touchdowns: number[] = [];
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { touchdowns.push(performance.now()); },
      landedInPlace: () => undefined,
    });
    act(() => { chairs.forEach((chair, k) => { dropInFurniture(chair.id, 0.05, k * 0.05); }); });
    await settle();
    await answerAll();
    await frames(40);
    stop();
    expect(touchdowns).toHaveLength(3);
    const apart = touchdowns.slice(1).map((at, k) => (at - (touchdowns[k] ?? Number.NaN)) / 1000);
    for (const gap of apart) expect(gap).toBeGreaterThanOrEqual(0.012);
    const gaps = heard().slice(1).map((voice) => voice.gap);
    expect(gaps).toHaveLength(apart.length);
    gaps.forEach((gap, k) => { expect(gap, `gap ${String(k)}`).toBeCloseTo(apart[k] ?? Number.NaN, 9); });
  });

  it("spaces three pieces of a small set touching down in one frame by the set's 12 ms stagger, in the plan's order (R111)", async () => {
    const chairs = [-1, 0, 1].map((x) => stand("chiavari-chair", x, 2));
    await mountArmed();
    await letGoInOrder(chairs.map((chair) => chair.id));
    const asked = renderer.exactRenders();
    expect(asked).toHaveLength(3);
    await answerAll();
    await frames(30);
    const sorted = [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt);
    expect(sorted.map((played) => renderedBy.get(played.voice.render)), "in the plan's order").toEqual(asked);
    const voices = heard();
    expect(voices.slice(1).map((voice) => voice.gap)).toEqual([expect.closeTo(0.012, 9), expect.closeTo(0.012, 9)]);
    expect(voices.map((voice) => voice.levelDb)).toEqual([0, 1, 2].map((k) => -k));
  });

  it("keeps the 12 ms stagger after a voice that played late, its render answered 3 ms after its slot: its clamp moves the batch's anchor (R116, R173)", async () => {
    const chairs = [-1, 0, 1].map((x) => stand("chiavari-chair", x, 2));
    drawsEveryFrame = false;
    await mountArmed();
    const touched = touchdownsFrom();
    await letGoInOrder(chairs.map((chair) => chair.id));
    const exact = renderer.exactRenders();
    expect(exact).toHaveLength(3);
    exact[0]?.answer(8);
    await settle();
    await framesUntil(() => chairs.every((chair) => touched.at.has(chair.id)));
    touched.stop();
    // One render draws the three: slots at its end, 12 and 24 ms on. The second's render answers 15 ms on, 3 ms after
    // its slot, so it starts late, at once; the third's 20 ms on, before its slot.
    drawn();
    const drawnMs = now;
    await settle();
    pass(15);
    exact[1]?.answer(8);
    await settle();
    pass(5);
    exact[2]?.answer(8);
    await settle();
    await frames(10);
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["exact", "late", "exact"]);
    const voices = heard();
    expect(voices).toHaveLength(3);
    expect(voices[1]?.gap, "the second 3 ms late").toBeCloseTo(SET_STAGGER + 0.003, 9);
    expect(voices[2]?.gap, "the third the stagger after the one that played, not after its slot").toBeCloseTo(SET_STAGGER, 9);
    // Each by the render's end + 45 ms.
    for (const played of plays()) expect(played.atMs + (played.voice.startAt - played.clockAt) * 1000).toBeLessThanOrEqual(drawnMs + 45);
  });

  it.each([
    ["stood still while the context ran (a stall)", false, "behind"],
    ["stopped while the context was suspended, and ran again", true, "resumed"],
  ] as const)("re-anchors a batch whose audio clock %s for 300 ms: voices whose drawn render's end + 45 ms passed dropped and logged, the rest at their slots, the re-anchor on the tap (R112, R114, R173)", async (_name, resumed, reason) => {
    /** A round and three chairs, standing in the room before the scene mounts. */
    function roundAndChairs(): readonly PlacedItem[] {
      return [stand("round-table-6ft", 0, 0), ...[-1, 0, 1].map((x) => stand("chiavari-chair", x, 2))];
    }
    /**
     * The round set down and its chairs 0.35 s after it, each drawn by the render of its touchdown frame; every render
     * held until 300 ms after the round's contact, the clock maybe standing still meanwhile. The round's render's
     * end + 45 ms passes while it is held; its chairs land after the 300 ms, in one render.
     */
    async function heldRun(pieces: readonly PlacedItem[], pause: boolean): Promise<{ readonly ahead: readonly number[]; readonly drops: readonly string[] }> {
      const contact = firstContact();
      act(() => { pieces.forEach((piece, k) => { dropInFurniture(piece.id, 0.05, k === 0 ? 0 : 0.35); }); });
      await settle();
      await framesUntil(() => !Number.isNaN(contact.atMs()));
      contact.stop();
      if (pause) registry.audioPause = { atMs: now, forMs: 300 };
      // A suspended context is not running meanwhile (R117).
      if (pause && resumed) registry.suspended = true;
      // To the same instant in both runs: frames, then the rest of the 300 ms exactly.
      const answerAtMs = contact.atMs() + 300;
      while (now < answerAtMs - 20) await frames(1);
      pass(answerAtMs - now);
      // A context that was suspended runs again: the registry's clock epoch moves on.
      if (pause && resumed) {
        registry.suspended = false;
        registry.clockEpoch += 1;
      }
      await answerAll();
      await frames(60);
      // How far ahead of the context's clock each voice was started when it played.
      const ahead = [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt).map((played) => played.voice.startAt - played.clockAt);
      return { ahead, drops: registry.drops.map((drop) => drop.drop) };
    }
    let pieces = roundAndChairs();
    await mountArmed();
    const steady = await heldRun(pieces, false);
    expect(steady.drops, "the round's passed while the renders were held").toEqual(["too-late"]);
    expect(steady.ahead, "and its chairs were still to come").toHaveLength(3);
    expect(registry.reanchors, "a steady clock is never re-anchored").toEqual([]);
    remount();
    pieces = roundAndChairs();
    mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
    frame();
    frame();
    registry.frame = 0;
    await arm();
    const paused = await heldRun(pieces, true);
    expect(paused.drops).toEqual(steady.drops);
    expect(paused.drops.every((why) => why === "too-late")).toBe(true);
    expect(paused.ahead).toHaveLength(steady.ahead.length);
    paused.ahead.forEach((by, k) => { expect(by, `voice ${String(k)}`).toBeCloseTo(steady.ahead[k] ?? Number.NaN, 6); });
    expect(registry.reanchors.map((entry) => entry.reanchor), "once, with its reason").toEqual([reason]);
  });

  it("starts a voice handed over while a resume is pending, more than 45 ms after its batch's first contact, by its drawn render's end + 45 ms, never before its aim, 12 ms at least from every voice started before it (R117, R142, R173)", async () => {
    interface Heard {
      readonly levelDb: number;
      /** Handed to the registry while its clock was stopped. */
      readonly waiting: boolean;
      /** When it was handed over, ms after the batch's first contact. */
      readonly handedMs: number;
      /** When it starts, ms after the first contact, through the registry's wait and spacing; null if dropped there. */
      readonly heardMs: number | null;
      /** Its deadline, its drawn render's end + 45 ms, ms after the first contact. */
      readonly deadlineMs: number;
    }
    /**
     * A set placed, every render answered at once, each voice handed over at
     * the end of the render that drew its piece, the eight a frame or two
     * apart; when `suspended`, its context stopped from the placement until a
     * resume settles 150 ms after it, past its first contact (the review's
     * probe).
     */
    async function run(suspended: boolean): Promise<readonly Heard[]> {
      const contact = firstContact();
      const fromMs = now;
      // When the resume settled; a context never stopped has nothing to wait for.
      let resumedMs = suspended ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
      if (suspended) {
        registry.audioPause = { atMs: fromMs, forMs: 150 };
        registry.suspended = true;
      }
      act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
      await settle();
      await answerAll();
      for (let i = 0; i < 60; i++) {
        // The resume settles: the context runs again and the registry's clock epoch moves on.
        if (registry.suspended && now >= fromMs + 150 - 1e-6) {
          registry.suspended = false;
          registry.clockEpoch += 1;
          resumedMs = now;
        }
        frame();
        await settle();
      }
      contact.stop();
      const firstMs = contact.atMs();
      // The registry's wait and start (playSetDownVoice, startOrDropSetDownVoice): a voice handed over while the clock
      // is stopped keeps what is left of its lead once the resume settles; each starts 12 ms at least from every voice
      // of its batch started before it (R142); one that would start after its deadline is dropped (R164 (4)).
      const started: number[] = [];
      return [...plays()].sort((a, b) => a.atMs - b.atMs).map((played): Heard => {
        const leadMs = (played.voice.startAt - played.clockAt) * 1000;
        const waiting = played.atMs < resumedMs;
        let startMs = waiting ? Math.max(resumedMs, played.atMs + leadMs) : played.atMs + leadMs;
        for (const other of [...started].sort((a, b) => a - b)) if (Math.abs(startMs - other) < SET_STAGGER * 1000 - 1e-6) startMs = other + SET_STAGGER * 1000;
        const heardMs = startMs > played.voice.deadlinePerfMs + 1e-6 ? null : startMs;
        if (heardMs !== null) started.push(heardMs);
        return {
          levelDb: played.voice.levelDb,
          waiting,
          handedMs: played.atMs - firstMs,
          heardMs: heardMs === null ? null : heardMs - firstMs,
          deadlineMs: played.voice.deadlinePerfMs - firstMs,
        };
      }).sort((a, b) => b.levelDb - a.levelDb);
    }
    const onTimeMs = (voices: readonly Heard[], levelDb: number): number => voices.find((voice) => voice.levelDb === levelDb)?.heardMs ?? Number.NaN;
    await mountArmed();
    const steady = await run(false);
    expect(steady).toHaveLength(8);
    expect(steady.every((voice) => voice.heardMs !== null && !voice.waiting)).toBe(true);
    remount();
    mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
    frame();
    frame();
    registry.frame = 0;
    await arm();
    const waited = await run(true);
    expect(waited).toHaveLength(8);
    const probed = waited.filter((voice) => voice.waiting && voice.handedMs > 45);
    expect(probed.length, "a voice handed over while the resume was pending, more than 45 ms after the first contact").toBeGreaterThan(0);
    for (const voice of probed) {
      const aimMs = onTimeMs(steady, voice.levelDb);
      expect(voice.heardMs, `voice ${String(voice.levelDb)} heard`).not.toBeNull();
      const heardMs = voice.heardMs ?? Number.NaN;
      expect(heardMs, `voice ${String(voice.levelDb)} by its drawn render's end + 45 ms`).toBeLessThanOrEqual(voice.deadlineMs + 1e-6);
      expect(heardMs - aimMs, "never before its aim").toBeGreaterThanOrEqual(-1e-6);
    }
    const reasons = registry.reanchors.map((entry) => entry.reanchor);
    expect(reasons, "anchored again at every use while the clock stood still").toContain("suspended");
    expect(reasons.filter((why) => why === "resumed"), "and once more when it ran again").toHaveLength(1);
  });

  describe("an audio clock read in steps of 60 and 100 ms, at every phase (R114)", () => {
    /** The gaps of a set placed with its renders answered one at a time, the clock smooth: computed once. */
    let smoothGaps: readonly number[] | null = null;

    async function setPlacedGaps(): Promise<readonly number[]> {
      const fromMs = now;
      act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
      await settle();
      await framesAnsweringInTurn(fromMs, 25, 60);
      return heard().slice(1).map((voice) => voice.gap);
    }

    it.each([
      ...[0, 10, 20, 30, 40, 50].map((phase) => [60, phase] as const),
      ...[0, 10, 20, 30, 40, 50, 60, 70, 80, 90].map((phase) => [100, phase] as const),
    ])("never re-anchors on a %i ms step at phase %i ms, and keeps every gap exact", async (stepMs, phaseMs) => {
      if (smoothGaps === null) {
        await mountArmed();
        smoothGaps = await setPlacedGaps();
        remount();
      }
      registry.audioStepMs = stepMs;
      registry.startMs = 1_000 - phaseMs;
      mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
      frame();
      frame();
      registry.frame = 0;
      await arm();
      const gaps = await setPlacedGaps();
      expect(gaps).toHaveLength(7);
      expect(registry.reanchors).toEqual([]);
      gaps.forEach((gap, k) => { expect(gap, `gap ${String(k)}`).toBeCloseTo(smoothGaps?.[k] ?? Number.NaN, 6); });
    });
  });

  it("gives a set placed on the motion's schedule the starts sight gives it: each voice at the end of its touchdown frame's render plus that frame's lead, 12 ms after the voice before at least (R110, R173)", async () => {
    await mountArmed();
    const touched = touchdownsFrom();
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    await answerAll();
    await frames(60);
    touched.stop();
    const played = byStart();
    expect(played).toHaveLength(8);
    expect(registry.drops).toEqual([]);
    for (const voice of played) {
      const downMs = touched.at.get(pieceOf(voice)) ?? Number.NaN;
      expect(voice.voice.tap?.drawnPerfMs, "drawn by the render of its touchdown frame").toBe(downMs);
      expect(startPerfMs(voice) - downMs, "at that render's end, with its frame's lead").toBeCloseTo(voice.voice.frameLeadMs, 6);
    }
    const starts = played.map((voice) => voice.voice.startAt);
    for (let k = 1; k < starts.length; k++) expect((starts[k] ?? 0) - (starts[k - 1] ?? 0), `voice ${String(k)}`).toBeGreaterThanOrEqual(SET_STAGGER - 1e-9);
  });

  describe("a voice's variant, scheduled at its slot (R108)", () => {
    /** The slot timer is armed this long before the slot: presentDelayFor's ceiling. */
    const LEAD_MS = 1000 / 30;

    beforeEach(() => {
      localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "ahead" }));
      // A timer's lateness is what these measure: each fires at its own time, to the millisecond.
      timerStepMs = 1;
      // A frame lead of 4.7 ms, as R173 read it (a 60 Hz frame, 10 ms of output latency, the 2 ms onset): four voices
      // of the render that draws the set start in step, the fourth 36 ms after its end, its slot looked at 2.7 ms on.
      registry.outputLatency = 0.010;
    });

    /** Takes the set up (the round's and one chair's renders ahead answered and kept), carries it and lets it go. */
    async function letGoWithVariants(ids: readonly string[]): Promise<void> {
      act(() => { carryFurniture(ids, 1, 0); });
      await settle();
      const aheads = renderer.pending("ahead");
      expect(aheads.map((job) => job.key.split("|")[1]).sort(), "one render ahead for each class in hand").toEqual(["light", "table"]);
      for (const job of aheads) job.answer(15);
      await settle();
      await frames(3);
      act(() => { releaseFurniture(ids); });
      await settle();
    }

    /** How many voices are due within the lead of the first contact: their variants are scheduled at the contact frame. */
    function dueAtContact(planned: readonly number[]): number {
      return planned.filter((start) => start <= (planned[0] ?? Number.NaN) + LEAD_MS / 1000).length;
    }

    /** The voices crowded out of the render that draws the set: every one but the four in step. */
    function crowdedOut(): readonly string[] {
      return registry.drops.filter((dropped) => dropped.drop === "crowded").map((dropped) => dropped.drop);
    }

    /** Each voice's start after the first contact, from a run with every exact render ready at its contact. */
    async function plannedStarts(): Promise<readonly number[]> {
      const ids = setStanding();
      await mountArmed();
      const contact = firstContact();
      await letGoWithVariants(ids);
      await answerAll();
      await frames(60);
      contact.stop();
      expect(plays().map((played) => played.voice.tap?.played)).toEqual(["exact", "exact", "exact", "exact"]);
      expect(crowdedOut()).toHaveLength(4);
      return startsAfter(contact.atMs());
    }

    /**
     * The same set and gesture on a new scene, no exact render answered: after
     * the contacts the page's clock (and so the context's) runs `lateMs` ahead
     * of the timers, as a busy main thread makes each timer fire late. Returns
     * the first contact, the end of the render that drew the set.
     */
    async function withLateTimers(lateMs: number): Promise<number> {
      remount();
      const ids = setStanding();
      mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
      frame();
      frame();
      registry.frame = 0;
      await arm();
      const contact = firstContact();
      await letGoWithVariants(ids);
      expect(renderer.pendingExact()).toHaveLength(8);
      await framesUntil(() => !Number.isNaN(contact.atMs()));
      contact.stop();
      now += lateMs;
      await frames(60);
      return contact.atMs();
    }

    it("starts each variant exactly at its slot when its timer fires up to 30 ms late, still before the slot (R108, R173)", async () => {
      const planned = await plannedStarts();
      expect(planned).toHaveLength(4);
      const contactMs = await withLateTimers(30);
      expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant", "variant", "variant", "variant"]);
      expect(registry.drops.map((dropped) => dropped.drop), "the four the stagger crowded out").toEqual(crowdedOut());
      expect(crowdedOut()).toHaveLength(4);
      const starts = startsAfter(contactMs);
      for (let k = 0; k < 4; k++) expect(starts[k], `voice ${String(k)}`).toBeCloseTo(planned[k] ?? Number.NaN, 9);
    });

    it("plays a variant late when its timer fires 3 ms after its slot, in time to start by its drawn render's end + 45 ms (R108, R164 (4))", async () => {
      const planned = await plannedStarts();
      // The fourth voice's slot is looked at 2-3 ms after the render's end (a timer's delay is whole milliseconds):
      // firing 36 ms late, it fires 2-3 ms after its slot.
      const contactMs = await withLateTimers(36);
      expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant", "variant", "variant", "variant"]);
      expect(registry.drops.map((dropped) => dropped.drop)).toEqual(crowdedOut());
      const late = startsAfter(contactMs).map((start, k) => start - (planned[k] ?? Number.NaN));
      // Those due within the lead of the render's end were scheduled there; the other started late, in step.
      expect(late.filter((by) => by > 0.001)).toHaveLength(4 - dueAtContact(planned));
      expect(late.at(-1), "the fourth late by its timer's lateness past its slot").toBeLessThanOrEqual(0.003 + 1e-9);
      for (const played of plays()) expect(played.atMs + (played.voice.startAt - played.clockAt) * 1000, "in step").toBeLessThanOrEqual(contactMs + 45);
    });

    it("drops as too late, variant or not, a voice whose timer fires after its drawn render's end + 45 ms (R108, R164 (4))", async () => {
      const planned = await plannedStarts();
      const contactMs = await withLateTimers(LEAD_MS + 60);
      const played = plays().length;
      expect(played, "only the voices due within the lead of the render's end played").toBe(dueAtContact(planned));
      expect(played).toBeLessThan(4);
      expect(registry.drops.filter((dropped) => dropped.drop !== "crowded").map((dropped) => dropped.drop)).toEqual(Array.from({ length: 4 - played }, () => "too-late"));
      startsAfter(contactMs).forEach((start, k) => { expect(start, `voice ${String(k)} on time`).toBeCloseTo(planned[k] ?? Number.NaN, 9); });
    });

    it("logs as failed, not too late, a voice in step whose render failed and whose drawn render's end + 45 ms passed, and as crowded each the stagger crowded out (fix-3 nit, R165, R174)", async () => {
      vi.stubGlobal("reportError", vi.fn());
      remount();
      localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "exact", table: "exact" }));
      const ids = setStanding();
      mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
      frame();
      frame();
      registry.frame = 0;
      await arm();
      const contact = firstContact();
      await letGo(ids);
      const exact = renderer.pendingExact();
      expect(exact).toHaveLength(8);
      for (const job of exact.slice(1)) job.fail();
      exact[0]?.answer(8);
      await settle();
      await framesUntil(() => !Number.isNaN(contact.atMs()));
      contact.stop();
      now += LEAD_MS + 60;
      await frames(60);
      // The three in step with the round, the fourth's slot looked at only after its window: failed.
      const byStagger = droppedByStagger();
      const inStep = registry.drops.filter((dropped) => !byStagger.includes(dropped)).map((dropped) => dropped.drop);
      expect(inStep).toEqual(["failed", "failed", "failed"]);
      // The four the stagger crowded out, never ready: crowded by R174's rule, whatever their renders.
      expect(byStagger.map((dropped) => dropped.drop)).toEqual(["crowded", "crowded", "crowded", "crowded"]);
    });

    it("finishes, as one voice, a voice whose exact render answers after its variant was scheduled but by its slot (R108, R173)", async () => {
      const planned = await plannedStarts();
      const lastSlotMs = ((planned.at(-1) ?? Number.NaN) - (planned[0] ?? Number.NaN)) * 1000;
      expect(lastSlotMs).toBeCloseTo(36, 6);
      remount();
      const ids = setStanding();
      mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /></>);
      frame();
      frame();
      registry.frame = 0;
      await arm();
      const contact = firstContact();
      await letGoWithVariants(ids);
      const exact = renderer.pendingExact();
      expect(exact).toHaveLength(8);
      await framesUntil(() => !Number.isNaN(contact.atMs()));
      contact.stop();
      // Past the fourth voice's early firing, 2.7 ms after the render's end, before its slot 36 ms after it.
      const answerAtMs = contact.atMs() + lastSlotMs - 15;
      while (now < answerAtMs - 20) await frames(1);
      pass(answerAtMs - now);
      await settle();
      const judged = vi.spyOn(AdaptiveRenderPolicy.prototype, "recordContact");
      exact[3]?.answer(8);
      await settle();
      expect(judged.mock.calls.map(([, record]) => record.timing), "its render, answered by its slot, is judged on time").toEqual(["on-time"]);
      await frames(10);
      const voices = [...plays()].sort((a, b) => a.voice.startAt - b.voice.startAt);
      expect(voices, "one voice each").toHaveLength(4);
      expect(voices.at(-1)?.voice.tap?.played, "the variant scheduled at the early firing").toBe("variant");
      expect(registry.drops.map((dropped) => dropped.drop)).toEqual(crowdedOut());
      expect(crowdedOut()).toHaveLength(4);
    });
  });

  // R173 (B): every batch takes the motion's 12 ms stagger, each voice judged by the render that drew its piece. Up to
  // four voices of one render start by its end + 45 ms, at 0, 12, 24 and 36 ms, the table first; the rest are crowded.

  it("starts 4 voices of a set of 8 drawn in one render at 0, 12, 24 and 36 ms after its end, the table first, and crowds out the other 4, each logged with when it was ready, drawn and would have started (R173, R165)", async () => {
    // A frame lead of 4.7 ms, as R173 read it (a 60 Hz frame, 10 ms of output latency, the render's 2 ms onset): the
    // fourth voice starts 40.7 ms after the render's end, a fifth would start 52.7 ms after it.
    registry.outputLatency = 0.010;
    const leadMs = 1000 / 60 - 10 - 2;
    drawsEveryFrame = false;
    const ids = setStanding();
    await mountArmed();
    const touched = touchdownsFrom();
    await letGo(ids);
    const voiced = voicedIds();
    expect(voiced, "the cascade's cap").toHaveLength(8);
    pass(20);
    await answerAll();
    const readyMs = now;
    await framesUntil(() => voiced.every((id) => touched.at.has(id)));
    touched.stop();
    expect(plays(), "touched down, not yet drawn").toEqual([]);
    // One render draws the whole set.
    drawn();
    const drawnMs = now;
    await settle();
    await frames(10);
    const played = byStart();
    // The set's own chairs, as its group places them.
    const chairSlug = getCatalogueItemById(usePlacementStore.getState().placedItems.find((item) => getCatalogueItemById(item.catalogueItemId) !== "round-table-6ft")?.catalogueItemId ?? "");
    expect(played.map((voice) => voice.voice.tap?.slug)).toEqual(["round-table-6ft", chairSlug, chairSlug, chairSlug]);
    played.forEach((voice, k) => {
      expect(startPerfMs(voice) - drawnMs, `voice ${String(k)}`).toBeCloseTo(12 * k + leadMs, 6);
      expect(startPerfMs(voice), `voice ${String(k)} in step`).toBeLessThanOrEqual(drawnMs + 45);
      expect(voice.voice.levelDb).toBe(-k);
      expect(voice.voice.deadlinePerfMs).toBe(drawnMs + 45);
      expect(voice.voice.tap).toMatchObject({ played: "exact", drawnPerfMs: drawnMs });
    });
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(["crowded", "crowded", "crowded", "crowded"]);
    // A crowded voice gives its place back (R142): each of the four would have started the stagger after the fourth.
    registry.drops.forEach((dropped, k) => {
      expect(dropped).toMatchObject({ slug: chairSlug, readyPerfMs: readyMs, drawnPerfMs: drawnMs });
      expect(dropped.staggerStartPerfMs, `crowded voice ${String(k)}`).toBeCloseTo(drawnMs + 12 * 4 + leadMs, 6);
    });
    expectCrowdedByRule();
    expect(new Set(played.map(pieceOf)).size + registry.drops.length, "each voice of the set played or crowded, once").toBe(8);
  });

  it("judges each render of a Lay out's wave by its own end: the first voices of each start in step, the rest crowded by render, and no second holds more than 8 starts across its renders (R173, R165)", async () => {
    drawsEveryFrame = false;
    await mountArmed();
    const touched = touchdownsFrom();
    act(() => { usePlacementStore.getState().autoArrangeBanquet(catalogueId("round-table-6ft"), 80, 10); });
    await settle();
    await answerAll();
    const voiced = voicedIds();
    expect(voiced.length, "the cascade's cap").toBeLessThanOrEqual(8);
    // A slow device's main view: one render every 200 ms (twelve frames) draws every piece touched down since the last.
    const rendersMs: number[] = [];
    let drewAll = false;
    for (let i = 1; i <= 120 && !drewAll; i++) {
      frame();
      await settle();
      if (i % 12 !== 0) continue;
      drewAll = voiced.every((id) => touched.at.has(id));
      drawn();
      rendersMs.push(now);
      await settle();
    }
    expect(drewAll, "the whole wave touched down and drawn").toBe(true);
    // Another set placed within the same second: the registry's eight a second holds across the wave's renders.
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 8, 0, 6); });
    await settle();
    await answerAll();
    drawsEveryFrame = true;
    await frames(30);
    touched.stop();
    const wave = new Set(voiced);
    const waveRenders = new Map<number, { played: Played[]; crowded: VenSoundTapDrop[] }>();
    for (const played of plays()) {
      if (!wave.has(pieceOf(played))) continue;
      const drawnMs = played.voice.tap?.drawnPerfMs ?? Number.NaN;
      const render = waveRenders.get(drawnMs) ?? { played: [], crowded: [] };
      render.played.push(played);
      waveRenders.set(drawnMs, render);
    }
    for (const dropped of registry.drops.filter((entry) => entry.drop === "crowded")) {
      const drawnMs = dropped.drawnPerfMs ?? Number.NaN;
      const render = waveRenders.get(drawnMs) ?? { played: [], crowded: [] };
      render.crowded.push(dropped);
      waveRenders.set(drawnMs, render);
    }
    expect(waveRenders.size, "the wave drawn over several renders").toBeGreaterThan(1);
    expect([...waveRenders.keys()].every((drawnMs) => rendersMs.includes(drawnMs)), "each voice judged by a render that drew it").toBe(true);
    let crowdedRenders = 0;
    for (const [drawnMs, render] of waveRenders) {
      const played = [...render.played].sort((a, b) => a.voice.startAt - b.voice.startAt);
      const leadMs = played[0]?.voice.frameLeadMs ?? Number.NaN;
      const voices = played.length + render.crowded.length;
      expect(played, `the render at ${String(drawnMs)} starts its first voices`).toHaveLength(Math.min(voices, inStepPerRender(leadMs)));
      played.forEach((voice, k) => {
        expect(voice.voice.deadlinePerfMs, "its own render's end + 45 ms").toBe(drawnMs + 45);
        expect(startPerfMs(voice) - drawnMs, `voice ${String(k)} of the render at ${String(drawnMs)}`).toBeCloseTo(12 * k + leadMs, 6);
      });
      if (render.crowded.length > 0) crowdedRenders += 1;
    }
    expect(crowdedRenders, "crowding counted render by render").toBeGreaterThan(0);
    expectCrowdedByRule();
    // The rate bound, at the voices' real starts: no 1000 ms holds more than 8, across the wave's renders and the set.
    const starts = plays().map(startPerfMs).sort((a, b) => a - b);
    for (let i = 0; i + 8 < starts.length; i++) expect((starts[i + 8] ?? 0) - (starts[i] ?? 0), "nine starts within a second").toBeGreaterThanOrEqual(1000);
  });

  it("starts each voice of a set a freeze holds back within 45 ms of the end of the render that drew its piece, as far as the stagger allows, and crowds out those beyond it (R148, R173)", async () => {
    // A frame lead of 6.7 ms (a 60 Hz frame on a 10 ms output): four voices of one render start in step.
    registry.outputLatency = 0.010;
    await mountArmed();
    const touched = touchdownsFrom();
    // A set placed drops in a piece at a time, a frame or two apart, so one batch's pieces are drawn by several renders.
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    const voiced = voicedIds();
    expect(voiced).toHaveLength(8);
    await answerAll();
    // Frames, each drawing what has touched down, until the batch's first voice is drawn and heard.
    await framesUntil(() => plays().length > 0);
    const firstMs = now;
    const settledBefore = plays().length + registry.drops.length;
    expect(voiced.filter((id) => !touched.at.has(id)).length, "the rest still to come down").toBeGreaterThan(4);
    // A 2 s freeze: no frame runs while the page's clock does.
    pass(2000);
    await settle();
    // The page runs again: the rest touch down over the next frames, and one render draws them all.
    drawsEveryFrame = false;
    await framesUntil(() => voiced.every((id) => touched.at.has(id)));
    drawn();
    const drawnMs = now;
    await settle();
    drawsEveryFrame = true;
    await frames(10);
    touched.stop();
    expect(registry.batches, "one batch, admitted at its first voice").toHaveLength(1);
    expect(drawnMs - firstMs, "past the 1.5 s a batch once lapsed after").toBeGreaterThan(1500);
    const after = plays().filter((played) => played.voice.tap?.drawnPerfMs === drawnMs);
    const crowded = registry.drops.filter((dropped) => dropped.drop === "crowded" && dropped.drawnPerfMs === drawnMs);
    expect(inStepPerRender(after[0]?.voice.frameLeadMs ?? Number.NaN)).toBe(4);
    expect(after, "the render after the freeze starts as many as the stagger lets start in step").toHaveLength(4);
    expect(crowded.length, "and crowds out the rest of the set").toBe(voiced.length - settledBefore - 4);
    for (const played of after) {
      expect(played.voice.deadlinePerfMs, "its own render's end + 45 ms").toBe(drawnMs + 45);
      expect(startPerfMs(played), "started within 45 ms of the render that drew it").toBeLessThanOrEqual(drawnMs + 45 + 1e-6);
    }
    expect(registry.drops.filter((dropped) => dropped.drop === "refused"), "none refused for its batch's age").toEqual([]);
    expectCrowdedByRule();
    expect(plays().length + registry.drops.length, "each voice of the set played or crowded, once").toBe(voiced.length);
  });

  it("never starts more than eight in a second from two sets a freeze holds back together: both are admitted, their voices charged as they start (R148)", async () => {
    registry.outputLatency = 0.010;
    drawsEveryFrame = false;
    await mountArmed();
    const touched = touchdownsFrom();
    // Two sets placed a frame apart, each its own batch, dropping in a piece at a time; no render draws them yet.
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 0, 0, 10); });
    await settle();
    const first = usePlacementStore.getState().placedItems.map((item) => item.id);
    await frames(1);
    act(() => { usePlacementStore.getState().placeTableGroup(catalogueId("round-table-6ft"), 0, 8, 0, 10); });
    await settle();
    const voiced = voicedIds();
    expect(voiced).toHaveLength(16);
    await answerAll();
    const ofSecond = voiced.filter((id) => !first.includes(id));
    expect(ofSecond).toHaveLength(8);
    // A 2 s freeze; then one render draws what has touched down once four of the second set have, and a render three
    // frames after the rest have touched down draws them: the second's in step, eight having started in the second.
    pass(2000);
    await settle();
    await framesUntil(() => ofSecond.filter((id) => touched.at.has(id)).length >= 4);
    drawn();
    await settle();
    await framesUntil(() => voiced.every((id) => touched.at.has(id)));
    await frames(3);
    drawn();
    await settle();
    drawsEveryFrame = true;
    await frames(10);
    touched.stop();
    expect(registry.batches, "both sets admitted: none of the first's voices was charged before it started").toHaveLength(2);
    expect(registry.batches.map((batch) => batch.plays.length > 0), "each set heard").toEqual([true, true]);
    const starts = plays().map(startPerfMs).sort((a, b) => a - b);
    expect(starts, "the first render's eight").toHaveLength(8);
    for (let i = 0; i + 8 < starts.length; i++) expect((starts[i + 8] ?? 0) - (starts[i] ?? 0)).toBeGreaterThanOrEqual(1000);
    expect(registry.tooMany.length, "voices in step past the eight, refused at their starts").toBeGreaterThan(0);
    for (const refused of registry.tooMany) {
      expect(startPerfMs(refused), "in step, refused only for the eight a second").toBeLessThanOrEqual(refused.voice.deadlinePerfMs + 1e-6);
      expect(startPerfMs(refused) - (starts[0] ?? Number.NaN), "within the second of the first start").toBeLessThan(1000);
    }
    for (const played of plays()) expect(startPerfMs(played)).toBeLessThanOrEqual(played.voice.deadlinePerfMs + 1e-6);
    expect(plays().length + registry.tooMany.length + registry.drops.length, "each voice played, refused or dropped, once").toBe(16);
  });

  it("starts the table first in the render that draws it with its chairs, though the chairs landed and were ready first (R173)", async () => {
    const round = stand("round-table-6ft", 0, 0);
    const chairs = [-1.5, -0.5, 0.5, 1.5].map((x) => stand("chiavari-chair", x, 2));
    drawsEveryFrame = false;
    await mountArmed();
    const touched = touchdownsFrom();
    // The chairs come down first and the round 50 ms after them, so the plan has the chairs before it.
    act(() => {
      for (const chair of chairs) dropInFurniture(chair.id, 0.05, 0);
      dropInFurniture(round.id, 0.05, 0.05);
    });
    await settle();
    const asked = renderer.exactRenders();
    expect(asked.map((job) => job.key.split("|")[2]), "asked in the plan's order: the chairs first").toEqual([...chairs.map((chair) => chair.id), round.id]);
    // Every chair's render is ready 20 ms before the round's.
    for (const job of asked.slice(0, -1)) job.answer(8);
    await settle();
    const chairsReadyMs = now;
    pass(20);
    asked.at(-1)?.answer(8);
    await settle();
    await framesUntil(() => [round.id, ...chairs.map((chair) => chair.id)].every((id) => touched.at.has(id)));
    touched.stop();
    expect(touched.at.get(round.id), "the round touched down last").toBeGreaterThan(Math.max(...chairs.map((chair) => touched.at.get(chair.id) ?? Number.NaN)));
    drawn();
    const drawnMs = now;
    await settle();
    await frames(10);
    const played = byStart();
    const [first] = played;
    if (first === undefined) throw new Error("nothing played");
    const leadMs = first.voice.frameLeadMs;
    expect(played).toHaveLength(inStepPerRender(leadMs));
    expect(pieceOf(first), "the table first").toBe(round.id);
    played.forEach((voice, k) => {
      expect(startPerfMs(voice) - drawnMs, `voice ${String(k)}`).toBeCloseTo(12 * k + leadMs, 6);
      expect(voice.voice.levelDb).toBe(-k);
    });
    expect(played.slice(1).every((voice) => chairs.some((chair) => chair.id === pieceOf(voice))), "its chairs after it").toBe(true);
    // The chairs the render could not start are crowded, ready since before the round's render.
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(Array.from({ length: 5 - played.length }, () => "crowded"));
    for (const dropped of registry.drops) expect(dropped.readyPerfMs).toBe(chairsReadyMs);
    expectCrowdedByRule();
  });
});

// --- A variant heard from where its piece lands (R104) ------------------------------------------

describe("a variant heard from where its piece lands (R104)", () => {
  const view: { camera: Camera | null } = { camera: null };
  function CameraHandle(): null {
    view.camera = useThree((state) => state.camera);
    return null;
  }

  beforeEach(() => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
  });

  /**
   * The share to the right a played render pans to, -1 to 1, on the engine's
   * law (the sine of the angle it was panned for): the fake renders are a
   * steady direct-only source.
   */
  function heardSide(render: { readonly left: Float32Array; readonly right: Float32Array }): number {
    return (Math.atan2(render.right[0] ?? 0, render.left[0] ?? 0) * 4) / Math.PI - 1;
  }

  const silent = { left: new Float32Array(1), right: new Float32Array(1) };

  /** A chair's ghost shown at `at`, rendered ahead and kept, then the ghost put away; returns its render's job. */
  async function chairVariantAt(at: readonly [number, number, number]): Promise<FakeJob> {
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: at }); });
    await settle();
    const [ghosted] = renderer.pending("ahead", "light");
    if (ghosted === undefined) throw new Error("the ghost was not rendered ahead");
    ghosted.answer(15);
    await settle();
    act(() => { useCatalogueStore.getState().clearSelection(); });
    act(() => { usePlacementStore.setState({ ghostPosition: null }); });
    await settle();
    return ghosted;
  }

  it("plays a variant kept on the far side on the landing's side, at the landing's level (P4)", async () => {
    await mountArmed();
    const ghosted = await chairVariantAt([-6, 0, -3]);
    const chair = await place("chiavari-chair", 6, 3);
    const [exact] = renderer.pendingExact();
    await frames(6);
    expect(plays()).toHaveLength(1);
    const variant = plays()[0]?.voice;
    expect(variant?.tap?.played).toBe("variant");
    const landing = exact?.input?.direct.azimuthRad ?? Number.NaN;
    const rendered = ghosted.input?.direct.azimuthRad ?? Number.NaN;
    expect(Math.abs(landing - rendered), "rendered far from where it lands").toBeGreaterThan(1);
    expect(Math.sign(Math.sin(landing)), "on the other side").toBe(-Math.sign(Math.sin(rendered)));
    expect(heardSide(variant?.render ?? silent)).toBeCloseTo(Math.sin(landing), 6);
    expect(variant?.render.onsetSeconds).toBe(0.002);
    // Its level: the chair set down again where it stands, its own render ready, plays at the same dry gain.
    exact?.answer();
    await settle();
    await frames(3);
    expect(plays()).toHaveLength(1);
    act(() => { carryFurniture([chair.id], 0.5, 0); });
    await frames(3);
    act(() => { releaseFurniture([chair.id]); });
    await settle();
    await answerAll();
    await frames(8);
    expect(plays()).toHaveLength(2);
    expect(plays()[1]?.voice.tap?.played).toBe("exact");
    expect(variant?.directGain).toBeCloseTo(plays()[1]?.voice.directGain ?? Number.NaN, 12);
  });

  it("starts a single voice's variant with the frame's lead though the page's clock ticked between its touchdown and the sound's frame (I-1)", async () => {
    await mountArmed();
    await chairVariantAt([2, 0, 1]);
    // Heard after the shell's own listener: the clock ticks 0.1 ms in the motion's touchdown, before the shell's frame.
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { now += 0.1; },
      landedInPlace: () => undefined,
    });
    await place("chiavari-chair", 2, 1);
    await frames(6);
    stop();
    expect(plays()).toHaveLength(1);
    const voice = plays()[0]?.voice;
    expect(voice?.tap?.played).toBe("variant");
    // Heard (start + onset + latency) as the contact frame is shown, not before it.
    const heard = (voice?.startAt ?? Number.NaN) + 0.002 + registry.outputLatency;
    expect(heard - (voice?.tap?.contactMs ?? Number.NaN) / 1000).toBeCloseTo(0, 9);
  });

  it("moves a variant to the landing when the camera turned between its render ahead and the landing", async () => {
    mounted = mountInStubRoot(<><FurnitureMotion /><SetDownSound /><CameraHandle /></>);
    frame();
    frame();
    registry.frame = 0;
    await arm();
    const ghosted = await chairVariantAt([3, 0, 1]);
    act(() => {
      const camera = view.camera;
      if (camera === null) throw new Error("no camera");
      camera.rotation.y += Math.PI;
      camera.updateMatrixWorld();
    });
    await place("chiavari-chair", 3, 1);
    const [exact] = renderer.pendingExact();
    await frames(6);
    expect(plays()).toHaveLength(1);
    const landing = exact?.input?.direct.azimuthRad ?? Number.NaN;
    const rendered = ghosted.input?.direct.azimuthRad ?? Number.NaN;
    expect(Math.sign(Math.sin(landing)), "the camera turned round: the other side").toBe(-Math.sign(Math.sin(rendered)));
    expect(plays()[0]?.voice.tap?.played).toBe("variant");
    expect(heardSide(plays()[0]?.voice.render ?? silent)).toBeCloseTo(Math.sin(landing), 6);
  });

  /** The next contact's landing as heard, changed by `change`: the variant is judged against what the ear hears then. */
  async function nextContactHeard(change: (heard: VoiceModule.LandingHeard) => VoiceModule.LandingHeard): Promise<void> {
    const actual = await vi.importActual<typeof VoiceModule>("../../../lib/set-down/voice.js");
    vi.mocked(landingHeard).mockImplementationOnce((args) => change(actual.landingHeard(args)));
  }

  it("plays a variant as rendered, byte for byte, where its landing is the mirror of where it was rendered: the same pan (R107)", async () => {
    await mountArmed();
    const ghosted = await chairVariantAt([2, 0, 1]);
    const rendered = ghosted.input?.direct.azimuthRad ?? Number.NaN;
    await nextContactHeard((heard) => ({ ...heard, direct: { gain: heard.direct.gain, azimuthRad: Math.PI - heard.direct.azimuthRad } }));
    await place("chiavari-chair", 2, 1);
    await frames(6);
    expect(plays()).toHaveLength(1);
    expect(Math.abs(Math.PI - 2 * rendered), "front and back, far apart by angle").toBeGreaterThan(0.2);
    expect(plays()[0]?.voice.tap?.played).toBe("variant");
    expect(renderedBy.get(plays()[0]?.voice.render ?? {})).toBe(ghosted);
  });

  it("plays a variant as rendered, byte for byte, for a landing 4 dB quieter at the same pan, at the landing's dry gain (R107)", async () => {
    await mountArmed();
    const ghosted = await chairVariantAt([2, 0, 1]);
    let landingGain = Number.NaN;
    await nextContactHeard((heard) => {
      landingGain = heard.direct.gain * 10 ** (-4 / 20);
      return { ...heard, direct: { gain: landingGain, azimuthRad: heard.direct.azimuthRad } };
    });
    await place("chiavari-chair", 2, 1);
    await frames(6);
    expect(plays()).toHaveLength(1);
    expect(renderedBy.get(plays()[0]?.voice.render ?? {})).toBe(ghosted);
    expect(plays()[0]?.voice.directGain).toBe(landingGain);
  });

  it("moves each voice of a batch of six to its own landing: chairs either side of the room drawn in one render, one variant kept, those the stagger crowds out dropped (R104, R173)", async () => {
    await mountArmed();
    const ghosted = await chairVariantAt([-6, 0, 0]);
    const chair = catalogueId("chiavari-chair");
    const pieces = [-0.8, 0, 0.8].flatMap((z) => [createPlacedItem(chair, -6, z), createPlacedItem(chair, 6, z)]);
    act(() => { usePlacementStore.getState().placeSetup(pieces); });
    await settle();
    const exact = renderer.pendingExact();
    expect(exact).toHaveLength(6);
    await frames(90);
    // The six land in one frame: the render that draws them starts the first three of the plan, 12 ms apart.
    expect(plays()).toHaveLength(3);
    expect(plays().every((played) => played.voice.tap?.played === "variant")).toBe(true);
    expect(registry.drops.map((dropped) => dropped.drop)).toEqual(["crowded", "crowded", "crowded"]);
    const landings = exact.slice(0, 3).map((job) => Math.sin(job.input?.direct.azimuthRad ?? Number.NaN));
    const heard = plays().map((played) => heardSide(played.voice.render));
    expect(new Set(landings.map((side) => Math.sign(side))).size, "the three land either side of the room").toBe(2);
    // Each is heard where its own piece lands: moved exactly, or as rendered within 0.2 rad (a sine within 0.2).
    heard.forEach((side, k) => { expect(Math.abs((landings[k] ?? Number.NaN) - side), `voice ${String(k)} heard at ${String(side)}`).toBeLessThanOrEqual(0.2 + 1e-9); });
    // A landing where the variant was rendered plays it as rendered.
    expect(plays().some((played) => renderedBy.get(played.voice.render) === ghosted)).toBe(true);
  });
});

// --- The drawn frame (R162, R163, R171) --------------------------------------------------------

describe("a voice's moment is the end of the render that drew its piece (R162, R163, R171)", () => {
  /** Page times of every touchdown from now on. */
  function touchdowns(): { readonly at: () => readonly number[]; readonly stop: () => void } {
    const at: number[] = [];
    const stop = subscribeFurnitureLandings({
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => { at.push(performance.now()); },
      landedInPlace: () => undefined,
    });
    return { at: () => at, stop };
  }

  it.each([2_000, 5_000])("plays with the render that first draws the piece, though the frame that reported its touchdown drew nothing: a %i ms render (R149's sequence)", async (renderMs) => {
    drawsEveryFrame = false;
    await mountArmed();
    const seen = touchdowns();
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await framesUntil(() => seen.at().length > 0);
    await frames(2);
    expect(plays(), "not drawn yet: nothing plays").toEqual([]);
    expect(registry.drops).toEqual([]);
    // The next render takes `renderMs` (a shader build) and draws the chair: the voice is committed at its end.
    pass(renderMs);
    drawn();
    await settle();
    expect(plays()).toHaveLength(1);
    const [played] = plays();
    expect(played?.voice.deadlinePerfMs).toBe(now + 45);
    expect(played?.voice.tap).toMatchObject({ drawnPerfMs: now, contactPerfMs: seen.at()[0], accountedAs: "drawn", rawDraws: 1, nestedDraws: 0, ownDraws: 1 });
    expect(played?.voice.tap?.committedPerfMs).toBeGreaterThanOrEqual(now);
    seen.stop();
  });

  it("drops as too late a voice whose render is not ready by its drawn render's end + 45 ms, and logs its times", async () => {
    drawsEveryFrame = false;
    await mountArmed();
    const seen = touchdowns();
    await place("chiavari-chair", 2, 1);
    await framesUntil(() => seen.at().length > 0);
    pass(2_000);
    drawn();
    const drawnMs = now;
    pass(46);
    await answerAll();
    await frames(3);
    expect(plays()).toEqual([]);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "too-late", drawnPerfMs: drawnMs, readyPerfMs: null, contactPerfMs: seen.at()[0] })]);
    seen.stop();
  });

  it("drops a piece no render accounts for 10 s after its touchdown as undrawn, letting go of its job and its watch", async () => {
    drawsEveryFrame = false;
    await mountArmed();
    const seen = touchdowns();
    await place("chiavari-chair", 2, 1);
    const [job] = renderer.exactRenders();
    await framesUntil(() => seen.at().length > 0);
    const touchdown = seen.at()[0] ?? Number.NaN;
    pass(touchdown + 10_000 - now - 1);
    expect(registry.drops, "until the bound it waits").toEqual([]);
    expect(furnitureSightWatching()).toBe(true);
    pass(1);
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "undrawn", drawnPerfMs: null, contactPerfMs: touchdown })]);
    expect(furnitureSightWatching(), "nothing is watched after the bound").toBe(false);
    expect(renderer.cancelled, "its job let go").toContain(job?.key);
    await answerAll();
    drawn();
    await frames(3);
    expect(plays()).toEqual([]);
    seen.stop();
  });

  it("drops a voice waiting for its draw at once when the page is hidden", async () => {
    drawsEveryFrame = false;
    await mountArmed();
    const seen = touchdowns();
    await place("chiavari-chair", 2, 1);
    await framesUntil(() => seen.at().length > 0);
    hiddenState.hidden = true;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["hidden"]);
    seen.stop();
  });

  it("drops a voice waiting for its draw as gone when its piece is removed, with when the removal was applied (R166)", async () => {
    drawsEveryFrame = false;
    await mountArmed();
    const seen = touchdowns();
    await place("chiavari-chair", 2, 1);
    await framesUntil(() => seen.at().length > 0);
    pass(100);
    const removedAt = now;
    act(() => { usePlacementStore.setState({ placedItems: [] }); });
    expect(registry.drops).toEqual([expect.objectContaining({ drop: "gone", removedPerfMs: removedAt, drawnPerfMs: null })]);
    seen.stop();
  });

  it("finds a voice already played when its piece is removed after its deadline: nothing more is logged (R166)", async () => {
    await mountArmed();
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(8);
    expect(plays()).toHaveLength(1);
    pass(1_000);
    act(() => { usePlacementStore.setState({ placedItems: [] }); });
    await frames(3);
    expect(registry.drops).toEqual([]);
  });

  it("drops as crowded the voices of a set drawn in one render whose 12 ms stagger would start them past its end + 45 ms, their renders ready (R164 (5), R165, R173)", async () => {
    drawsEveryFrame = false;
    await mountArmed();
    const seen = touchdowns();
    const chairs = [-4, -2, 0, 2, 4].map((x) => stand("chiavari-chair", x, 1));
    const ids = chairs.map((chair) => chair.id);
    act(() => { carryFurniture(ids, 1, 0); });
    await settle();
    await answerAll();
    await frames(3);
    act(() => { releaseFurniture(ids); });
    await settle();
    await answerAll();
    await framesUntil(() => seen.at().length === 5);
    drawn();
    const drawnMs = now;
    await settle();
    // With a 9.7 ms frame lead the first three start at 0, 12 and 24 ms after the render's end; the fourth would at 36 + 9.7.
    expect(plays(), "the first three play").toHaveLength(3);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["crowded", "crowded"]);
    for (const dropped of registry.drops) {
      expect(dropped.drawnPerfMs).toBe(drawnMs);
      expect(dropped.staggerStartPerfMs).toBeGreaterThan(drawnMs + 45);
      expect(dropped.readyPerfMs).toBeLessThanOrEqual(drawnMs + 45);
    }
    seen.stop();
  });

  it("under reduced motion, waits for the render that draws the piece set down in place, and plays at its end (R84 superseded)", async () => {
    reduced = true;
    drawsEveryFrame = false;
    await mountArmed();
    const askedMs = now;
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(3);
    expect(plays(), "answered, not drawn: nothing plays").toEqual([]);
    pass(30);
    drawn();
    await settle();
    expect(plays()).toHaveLength(1);
    expect(plays()[0]?.voice.tap).toMatchObject({ drawnPerfMs: now, contactPerfMs: askedMs });
  });

  it("plays a kept variant for a voice set down in place whose exact render is not ready by its draw, reported as a variant (R171 (6))", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [2, 0, 1] }); });
    await settle();
    renderer.pending("ahead", "light")[0]?.answer(15);
    await settle();
    reduced = true;
    drawsEveryFrame = false;
    await place("chiavari-chair", 2, 1);
    pass(20);
    drawn();
    await settle();
    await frames(3);
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant"]);
  });
});

// --- The room ---------------------------------------------------------------------------------

describe("the room's tail", () => {
  /** The room as the placement settles it: the room's 250 ms, then the tail it asks for, if any. */
  async function settleRoom(): Promise<void> {
    pass(300);
    await settle();
  }

  it("keeps the tail through a placement, its undo and the placement again that move the room's times less than 5 %, with no new render (R147)", async () => {
    const acoustics = roomAcousticsFor(GRAND_HALL, true);
    const empty = roomState(acoustics, []);
    // A piece whose placement flipped the old key, quantised to 0.02 s, and moves no band by 5 %.
    const piece = ["round-table-6ft", "trestle-6ft", "round-cafe-table-white", "chiavari-chair"].find((slug) => {
      const placed = roomState(acoustics, [createPlacedItem(catalogueId(slug), 2, 1)]);
      return placed.key !== empty.key && placed.rt.every((time, band) => Math.abs(time - (empty.rt[band] ?? time)) <= 0.05 * time);
    });
    if (piece === undefined) throw new Error("no piece moves the room's 0.02 s key by less than 5 %");
    await mountArmed();
    renderer.tails()[0]?.answer();
    await settle();
    stand(piece, 2, 1);
    await settleRoom();
    usePlacementStore.setState({ placedItems: [] });
    await settleRoom();
    stand(piece, 2, 1);
    await settleRoom();
    expect(renderer.tails(), "one tail, made at arming").toHaveLength(1);
    expect(registry.tails).toHaveLength(1);
  });

  it("makes a new tail when the times move more than 5 %, and plays the one built before again, with no render, when they come back (R147)", async () => {
    const acoustics = roomAcousticsFor(GRAND_HALL, true);
    const dinner = referenceDinner("grand-hall");
    const empty = roomState(acoustics, []);
    const dressed = roomState(acoustics, dinner);
    expect(dressed.rt.some((time, band) => Math.abs(time - (empty.rt[band] ?? time)) > 0.05 * (empty.rt[band] ?? time)), "the dinner moves a band more than 5 %").toBe(true);
    await mountArmed();
    renderer.tails()[0]?.answer();
    await settle();
    usePlacementStore.setState({ placedItems: [...dinner] });
    await settleRoom();
    expect(renderer.tails()).toHaveLength(2);
    expect(renderer.tails()[1]?.rt).toEqual(dressed.rt);
    renderer.tails()[1]?.answer();
    await settle();
    usePlacementStore.setState({ placedItems: [] });
    await settleRoom();
    expect(renderer.tails(), "no render for the empty room again").toHaveLength(2);
    expect(registry.reused).toEqual([registry.tails[0]]);
  });

  it("asks the Worker for the palette's hall impulse at the context's rate once, and puts it on the graph (R147)", async () => {
    await mountArmed();
    expect(renderer.halls()).toHaveLength(1);
    expect(registry.halls).toEqual([]);
    renderer.halls()[0]?.answer();
    await settle();
    expect(registry.halls).toEqual([48000]);
    registry.mode = "off";
    act(() => { for (const listener of [...registry.settings]) listener(); });
    registry.mode = "quiet";
    act(() => { for (const listener of [...registry.settings]) listener(); });
    await settle();
    expect(renderer.halls(), "the hall has its impulse: not asked again").toHaveLength(1);
  });

  it("asks again for a tail the Worker dropped because its queue was full (R144)", async () => {
    await mountArmed();
    const [first] = renderer.tails();
    if (first !== undefined) renderer.dropJob(first, "full");
    await settle();
    act(() => { for (const listener of [...registry.settings]) listener(); });
    await settle();
    expect(renderer.tails(), "asked again at the next chance").toHaveLength(2);
  });

  it("is rendered in the Worker at the context's rate on arming, then put on the room bus", async () => {
    await mountArmed();
    const [tail] = renderer.tails();
    const empty = roomState(roomAcousticsFor(GRAND_HALL, true), []);
    expect(tail?.options).toEqual({ sampleRate: 48000, seed: 1, onsetSeconds: tailOnsetSeconds(roomAcousticsFor(GRAND_HALL, true)) });
    expect(tail?.rt).toEqual(empty.rt);
    tail?.answer();
    await settle();
    expect(registry.tails).toEqual([tail?.key]);
  });

  it.each(["quiet", "off"] as const)("takes the old room's tail off the bus at every change of room, sound %s, so a set-down is dry until the new tail answers (fix-1 Minor 4)", async (mode) => {
    registry.mode = mode;
    await mountArmed();
    renderer.tails()[0]?.answer();
    await settle();
    expect(registry.cleared).toBe(0);
    act(() => { useEditorStore.setState({ space: { ...GRAND_HALL } }); });
    expect(registry.cleared, "the same room under a new object is no change").toBe(0);
    act(() => { useEditorStore.setState({ space: SALOON }); });
    expect(registry.cleared).toBe(1);
    act(() => { useEditorStore.setState({ space: GRAND_HALL }); });
    expect(registry.cleared).toBe(2);
  });

  it("follows a change of room at once: the next tail is the Saloon's, and the Grand Hall's is cancelled (Review Focus 3)", async () => {
    await mountArmed();
    const [grandHall] = renderer.tails();
    act(() => { useEditorStore.setState({ space: SALOON }); });
    await settle();
    expect(grandHall?.state).toBe("cancelled");
    const next = renderer.tails().at(-1);
    expect(next).not.toBe(grandHall);
    expect(next?.key).toContain("saloon");
    expect(next?.rt).toEqual(roomState(roomAcousticsFor(SALOON, true), []).rt);
  });

  it("keeps the Saloon's tail when a dressed round moves its times less than 5 %, and gets a new one 250 ms after the room is dressed for dinner, put on the bus once (R147)", async () => {
    useEditorStore.setState({ space: SALOON });
    await mountArmed();
    renderer.tails()[0]?.answer();
    await settle();
    expect(registry.tails).toHaveLength(1);
    const acoustics = roomAcousticsFor(SALOON, true);
    const round = createPlacedItem(catalogueId("round-table-6ft-white"), 1, 1);
    const before = roomState(acoustics, []);
    const after = roomState(acoustics, [round]);
    expect(after.key, "a dressed round changed the Saloon's old 0.02 s key").not.toBe(before.key);
    act(() => { usePlacementStore.setState({ placedItems: [round] }); });
    pass(300);
    await settle();
    expect(renderer.tails(), "less than 5 %: the tail stays").toHaveLength(1);
    const dinner = referenceDinner("saloon");
    const dressed = roomState(acoustics, dinner);
    act(() => { usePlacementStore.setState({ placedItems: [...dinner] }); });
    pass(200);
    expect(renderer.tails()).toHaveLength(1);
    pass(60);
    await settle();
    expect(renderer.tails()).toHaveLength(2);
    expect(renderer.tails()[1]?.rt).toEqual(dressed.rt);
    renderer.tails()[1]?.answer();
    await settle();
    expect(registry.tails).toHaveLength(2);
    expect(registry.tails[1]).toContain(dressed.rt.map((time) => time.toFixed(3)).join(","));
  });
});

// --- Trades Hall's rooms, heard only in Trades Hall (R121) ------------------------------------

describe("a room heard as Trades Hall's surveyed room only in Trades Hall (R121)", () => {
  it("hears another venue's Grand Hall as a plain room: the clamped box's tail and send, and a chair on timber over a slab", async () => {
    useEditorStore.setState({ space: { ...GRAND_HALL, venueId: "venue-elsewhere" } });
    venue.flag = false;
    await mountArmed();
    expect(venue.askedFor, "the shell asks about the space's own venue").toBe("venue-elsewhere");
    const box = roomAcousticsFor(GRAND_HALL, false);
    const surveyed = roomAcousticsFor(GRAND_HALL, true);
    expect(box).not.toBe(surveyed);
    // The oracle is the same box under a slug nobody surveyed: held to the surveyed range like any box (R77, R157).
    const plain = roomState(roomAcousticsFor({ ...GRAND_HALL, slug: "another-venue-hall" }, false), []);
    const [tail] = renderer.tails();
    expect(tail?.rt).toEqual(plain.rt);
    expect(tail?.rt).not.toEqual(roomState(surveyed, []).rt);
    await place("chiavari-chair", 2, 1);
    const surfaces = renderer.exactRenders()[0]?.input?.surfaces ?? [];
    expect(surfaces.length).toBeGreaterThan(0);
    expect(surfaces.every((surface) => surface.kind === "timber-on-slab"), "the unknown room's floor").toBe(true);
    await answerAll();
    await frames(5);
    const voice = plays()[0]?.voice;
    expect(voice?.send).toBe(plain.send);
    expect(voice?.tap?.surface).toBe("timber-on-slab");
  });

  it.each([
    [null, false, "starts again"],
    [true, false, "starts again"],
    [false, null, "starts again"],
    [false, true, "starts again"],
    [null, true, "is kept"],
    [true, null, "is kept"],
  ] as const)("when the venue's read goes from %s to %s, the room %s", async (from, to, outcome) => {
    venue.flag = from;
    await mountArmed();
    const [tail] = renderer.tails();
    // A deck taken up is rendered ahead before the read changes, and its variant kept.
    const deck = stand("staging-deck-6x4", 0, 0);
    act(() => { carryFurniture([deck.id], 0.6, 0); });
    await settle();
    renderer.renders("ahead")[0]?.answer(20);
    await settle();
    venueReads(to);
    await settle();
    if (outcome === "starts again") {
      expect(tail?.state, "the old room's jobs are cancelled").toBe("cancelled");
      expect(renderer.tails(), "the new room's tail is asked for").toHaveLength(2);
    } else {
      expect(tail?.state).toBe("pending");
      expect(renderer.tails()).toHaveLength(1);
      expect(renderer.cancelled).toEqual([]);
    }
    await frames(3);
    act(() => { releaseFurniture([deck.id]); });
    await settle();
    await frames(8);
    if (outcome === "starts again") {
      expect(plays(), "a variant kept before the change never plays after it").toEqual([]);
      expect(registry.drops.map((drop) => drop.drop)).toEqual(["too-late"]);
    } else {
      expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant"]);
    }
  });
});

// --- The adaptive render policy (R100) -------------------------------------------------------

describe("the adaptive render policy (R100)", () => {
  /** A chair set down whose render answers `afterContactMs` after its contact, at `workMs`. */
  async function chairLanding(x: number, afterContactMs: number | null, workMs: number): Promise<void> {
    await place("chiavari-chair", x, 3);
    if (afterContactMs === null) {
      await answerAll(workMs);
      await frames(6);
      return;
    }
    await frames(5);
    pass(afterContactMs);
    await answerAll(workMs);
    await frames(1);
  }

  it("switches chairs to render-ahead on a cold start whose slow renders miss 2 of the first 5 contacts, and keeps it on the device (condition 1)", async () => {
    await mountArmed();
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBeNull();
    await chairLanding(-4, 60, 120);
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBeNull();
    await chairLanding(-2, 70, 130);
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBe(JSON.stringify({ light: "ahead", table: "exact" }));
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["too-late", "too-late"]);
    // Now a chair taken in hand is rendered ahead.
    const chair = stand("chiavari-chair", 5, 5);
    act(() => { carryFurniture([chair.id], 1, 0); });
    await settle();
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
  });

  it("judges no contact whose render was asked for before the Worker said it was ready: its start-up is not the device's speed (Minor 1)", async () => {
    renderer.ready = false;
    await mountArmed();
    await chairLanding(-4, 60, 120);
    await chairLanding(-2, 70, 130);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["too-late", "too-late"]);
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY), "the start-up's misses switch nothing").toBeNull();
    renderer.ready = true;
    await chairLanding(0, 60, 120);
    await chairLanding(2, 70, 130);
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBe(JSON.stringify({ light: "ahead", table: "exact" }));
  });

  it("switches back to exact renders after 10 on-time contacts well inside their window, and not after 9 and a late one (condition 3)", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    await mountArmed();
    for (let i = 0; i < 9; i++) await chairLanding(-6 + i, null, 8);
    await chairLanding(4, 20, 70);
    expect(JSON.parse(localStorage.getItem(RENDER_MODE_STORAGE_KEY) ?? "{}")).toMatchObject({ light: "ahead" });
    for (let i = 0; i < 10; i++) await chairLanding(-6 + i, null, 8);
    expect(localStorage.getItem(RENDER_MODE_STORAGE_KEY)).toBe(JSON.stringify({ light: "exact", table: "exact" }));
    const chair = stand("chiavari-chair", 5, 5);
    act(() => { carryFurniture([chair.id], 1, 0); });
    await settle();
    expect(renderer.pending("ahead", "light"), "back at its drop: nothing rendered ahead").toHaveLength(0);
  });

  it("keeps at most one render ahead in flight per class, however many pieces are taken up (condition 2)", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    await mountArmed();
    const chairs = [0, 1, 2, 3].map((i) => stand("chiavari-chair", i, -2));
    act(() => { carryFurniture(chairs.map((chair) => chair.id), 1, 0); });
    await settle();
    await frames(20);
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
    const deck = stand("staging-deck-6x4", -5, 4);
    act(() => { carryFurniture([deck.id], 0.5, 0); });
    await settle();
    expect(renderer.pending("ahead", "heavy"), "each class has its own one").toHaveLength(1);
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
  });

  it("on a Worker running one job at a time, cancels a queued render ahead when its piece is put back down, and leaves a running one, which finishes, is kept as a variant and plays, the exact render running next (condition 2, R127)", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    renderer.oneAtATime = true;
    await mountArmed();
    // The room's tail runs first, so the first chair's render ahead waits in the queue.
    const [tail] = renderer.tails();
    expect(renderer.runningJob).toBe(tail);
    const chair = stand("chiavari-chair", 1, 1);
    act(() => { carryFurniture([chair.id], 1, 0); });
    await settle();
    const [queued] = renderer.pending("ahead", "light");
    expect(queued).toBeDefined();
    await frames(3);
    act(() => { releaseFurniture([chair.id]); });
    await settle();
    expect(queued?.state, "queued: cancelled").toBe("cancelled");
    expect(renderer.pendingExact()).toHaveLength(1);
    // The tail, then the chair's exact render, run and answer; so does any tail the room asks for as it settles.
    tail?.answer();
    renderer.runningJob?.answer();
    await settle();
    await frames(10);
    pass(300);
    await settle();
    for (let job = renderer.runningJob; job !== null; job = renderer.runningJob) {
      job.answer();
      await settle();
    }
    // Nothing runs now, so the next chair's render ahead runs at once.
    const second = stand("chiavari-chair", -1, 1);
    act(() => { carryFurniture([second.id], 1, 0); });
    await settle();
    const [running] = renderer.pending("ahead", "light");
    expect(renderer.runningJob).toBe(running);
    await frames(3);
    act(() => { releaseFurniture([second.id]); });
    await settle();
    expect(running?.state, "running: it is not cancelled").toBe("pending");
    const [exact] = renderer.pendingExact();
    expect(exact).toBeDefined();
    running?.answer(15);
    await settle();
    expect(renderer.runningJob, "the exact render runs next").toBe(exact);
    await frames(8);
    const heard = plays().at(-1);
    expect(heard?.voice.tap).toMatchObject({ played: "variant" });
    expect(renderedBy.get(heard?.voice.render ?? {}), "the running render, kept as a variant").toBe(running);
  });

  it.each([["exact", 0], ["ahead", 1]] as const)("cancels a chair ghost's render ahead when the ghost changes to a round, whose class renders %s, and forgets the chair's ghost (fix-1 Minor 1)", async (tableMode, tableAsks) => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: tableMode }));
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); });
    await settle();
    const [chairs] = renderer.pending("ahead", "light");
    expect(chairs).toBeDefined();
    pass(300);
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("round-table-6ft")); });
    await settle();
    expect(chairs?.state, "nothing was placed from the chair's ghost").toBe("cancelled");
    expect(renderer.pending("ahead", "table")).toHaveLength(tableAsks);
    // The ghost no longer names the chair: a chair taken in hand keeps its render ahead when the ghost leaves.
    pass(300);
    const chair = stand("chiavari-chair", 4, 4);
    act(() => { carryFurniture([chair.id], 1, 0); });
    await settle();
    const [carried] = renderer.pending("ahead", "light");
    expect(carried).toBeDefined();
    act(() => { useCatalogueStore.getState().clearSelection(); });
    act(() => { usePlacementStore.setState({ ghostPosition: null }); });
    await settle();
    expect(carried?.state).toBe("pending");
  });

  it("renders a new piece ahead while its ghost shows, not again as the ghost moves within a metre, again when its supports change, and cancels when the ghost leaves (condition 2)", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    await mountArmed();
    stand("staging-deck-6x4", 6, 0);
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); });
    await settle();
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
    const [first] = renderer.pending("ahead", "light");
    expect(first?.input?.kind).toBe("drop");
    for (let i = 1; i <= 5; i++) {
      pass(300);
      act(() => { usePlacementStore.setState({ ghostPosition: [-4 + i * 0.18, 0, -2] }); });
      await settle();
    }
    expect(renderer.renders("ahead"), "moving within a metre over the same floor renders nothing more").toHaveLength(1);
    first?.answer(15);
    await settle();
    pass(300);
    act(() => { usePlacementStore.setState({ ghostPosition: [6, 0.4, 0] }); });
    pass(300);
    await settle();
    const onDeck = renderer.pending("ahead", "light");
    expect(onDeck).toHaveLength(1);
    expect(onDeck[0]?.input?.surfaces.every((surface) => surface.kind === "stage-deck")).toBe(true);
    act(() => { usePlacementStore.setState({ ghostPosition: null }); });
    await settle();
    expect(onDeck[0]?.state, "the ghost left without a placement").toBe("cancelled");
  });

  it("plays a new chair's ghost-rendered variant at its contact when its exact render is late", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [2, 0, 1] }); });
    await settle();
    const [ghosted] = renderer.pending("ahead", "light");
    ghosted?.answer(15);
    await settle();
    await place("chiavari-chair", 2, 1);
    expect(renderer.pendingExact()).toHaveLength(1);
    await frames(5);
    expect(plays()).toHaveLength(1);
    expect(plays()[0]?.voice.tap).toMatchObject({ played: "variant" });
    // Rendered where it lands, it plays as rendered, byte for byte (R104).
    expect(renderedBy.get(plays()[0]?.voice.render ?? {})).toBe(ghosted);
    // The exact render then arriving plays nothing more.
    await answerAll();
    await frames(3);
    expect(plays()).toHaveLength(1);
  });
});

// --- The timeline recording, with snap on (R87) -------------------------------------------------

// The planner as it runs: the bridge records every move on the editor's
// timeline, snap is on (a 1 m grid), and a drag is one history gesture with
// its grid settle inside it. A drag that ends where it began drops its step
// from the timeline, and must still be heard; an undo, a redo or a load that
// comes while a piece is coming down must never be.

describe("with the timeline recording, and snap on (R87)", () => {
  const LAYOUT_ID = "00000000-0000-4000-8000-00000000c0f1";
  const CHAIR_ID = "00000000-0000-4000-8000-000000000c01";

  // The server takes every save, the one the bridge sends as it unmounts included, giving each new piece its own id.
  beforeEach(() => {
    vi.mocked(configApi.publicBatchSave).mockImplementation((_id, batch) => Promise.resolve({
      revision: 2,
      objects: batch.map((item, index) => servedObject(item.id ?? `00000000-0000-4000-8000-0000000005${String(index).padStart(2, "0")}`, item.assetDefinitionId, item.positionX, item.positionZ)),
    }));
  });

  /** Pieces in a layout as it stands open: the editor's document and the scene's, nothing on the timeline. */
  function openLayout(items: readonly PlacedItem[]): void {
    useEditorStore.setState({
      configId: LAYOUT_ID, configRevision: 1, isPublicPreview: true, spaceId: GRAND_HALL.id, venueId: GRAND_HALL.venueId,
      objects: items.map((item) => placedItemToEditor(item, undefined)),
    });
    usePlacementStore.setState({ placedItems: [...items], snapEnabled: true });
  }

  async function mountWithBridge(): Promise<void> {
    __resetEditorBridgeMountCountForTests();
    mounted = mountInStubRoot(<><EditorBridge /><FurnitureMotion /><SetDownSound /></>);
    frame();
    frame();
    registry.frame = 0;
    await arm();
  }

  function at(id: string): PlacedItem {
    const item = usePlacementStore.getState().placedItems.find((placed) => placed.id === id);
    if (item === undefined) throw new Error(`no piece ${id}`);
    return item;
  }

  /** Moves the pieces by these steps inside the open gesture, the hand carrying them unless motion is reduced. */
  async function carryBy(ids: readonly string[], steps: readonly (readonly [number, number])[]): Promise<void> {
    const moving = new Set(ids);
    for (const [dx, dz] of steps) {
      act(() => {
        usePlacementStore.getState().moveItemsByDelta(moving, dx, dz);
        if (!reduced) carryFurniture(moving, dx * 8, dz * 8);
      });
      await frames(1);
    }
  }

  /**
   * A mouse drag as SelectionSystem makes one: a history gesture opened at the
   * press, the moves, then settleDrop (the snapped position written at once,
   * the spring taking the offset, the pieces let go) and the gesture closed.
   * The steps are exact binary fractions, so a snap back lands exactly where
   * the piece began.
   */
  async function drag(ids: readonly string[], steps: readonly (readonly [number, number])[]): Promise<void> {
    const moving = new Set(ids);
    const token = useEditorStore.getState().beginHistoryGesture();
    await carryBy(ids, steps);
    act(() => {
      const placement = usePlacementStore.getState();
      const primary = at(ids[0] ?? "");
      const [x, , z] = snapPositionToGrid(primary.x, primary.z);
      if (placement.snapEnabled && (x !== primary.x || z !== primary.z)) {
        placement.moveItemsByDelta(moving, x - primary.x, z - primary.z);
        for (const id of ids) beginFurnitureSettle(id, primary.x - x, primary.z - z);
      }
      if (reduced) announceFurnitureLandedInPlace(moving, "let-go", 0.6);
      else releaseFurniture(moving);
      if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    });
    await settle();
  }

  /** A touch lift the browser cancels, as returnLiftedPiece handles it: back where it was, and set down there. */
  async function cancelledLift(ids: readonly string[], steps: readonly (readonly [number, number])[]): Promise<void> {
    const moving = new Set(ids);
    const origin = at(ids[0] ?? "");
    const token = useEditorStore.getState().beginHistoryGesture();
    await carryBy(ids, steps);
    act(() => {
      const primary = at(ids[0] ?? "");
      usePlacementStore.getState().moveItemsByDelta(moving, origin.x - primary.x, origin.z - primary.z);
      if (reduced) announceFurnitureLandedInPlace(moving, "let-go", 0.6);
      else releaseFurniture(moving);
      if (token !== null) useEditorStore.getState().endHistoryGesture(token);
    });
    await settle();
  }

  it("voices a chair dragged about 0.3 m, whose snap takes it back where it began", async () => {
    const chair = createPlacedItem(catalogueId("chiavari-chair"), 2, 1);
    openLayout([chair]);
    await mountWithBridge();
    await drag([chair.id], [[0.125, 0], [0.125, 0], [0.0625, 0]]);
    expect(at(chair.id)).toMatchObject({ x: 2, z: 1 });
    // The gesture's step was dropped from the timeline: the case that once read as an undo.
    expect(useEditorStore.getState().history.past).toEqual([]);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    expect(plays()[0]?.voice.tap).toMatchObject({ slug: "chiavari-chair", played: "exact" });
    expect(registry.drops).toEqual([]);
  });

  it.each([false, true])("voices a touch lift the browser cancelled, back where it began (reduced motion: %s, R85)", async (reducedMotion) => {
    reduced = reducedMotion;
    const chair = createPlacedItem(catalogueId("chiavari-chair"), 2, 1);
    openLayout([chair]);
    await mountWithBridge();
    await cancelledLift([chair.id], [[0.25, 0.125], [0.25, 0.125], [0.25, 0.25]]);
    expect(at(chair.id)).toMatchObject({ x: 2, z: 1 });
    expect(useEditorStore.getState().history.past).toEqual([]);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    expect(registry.drops).toEqual([]);
  });

  it("keeps silent a chair an undo takes back while it comes down", async () => {
    const chair = createPlacedItem(catalogueId("chiavari-chair"), 2, 1);
    openLayout([chair]);
    await mountWithBridge();
    await drag([chair.id], [[0.5, 0], [0.75, 0], [0.75, 0]]);
    expect(at(chair.id)).toMatchObject({ x: 4, z: 1 });
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    act(() => { useEditorStore.getState().undo(); });
    expect(at(chair.id)).toMatchObject({ x: 2, z: 1 });
    await answerAll();
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["undone"]);
  });

  it("keeps silent a chair in hand when an undo came, as the resting hand sets it down", async () => {
    const chair = createPlacedItem(catalogueId("chiavari-chair"), 2, 1);
    openLayout([chair]);
    await mountWithBridge();
    useEditorStore.getState().beginHistoryGesture();
    await carryBy([chair.id], [[0.5, 0], [0.5, 0]]);
    // The undo takes back the drag's own moves; the hand rests, and sets the chair down 0.4 s on.
    act(() => { useEditorStore.getState().undo(); });
    expect(at(chair.id)).toMatchObject({ x: 2, z: 1 });
    await frames(40);
    await answerAll();
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["undone"]);
  });

  it("keeps silent a piece coming down when a redo comes", async () => {
    const moved = createPlacedItem(catalogueId("chiavari-chair"), 2, 1);
    const dropped = createPlacedItem(catalogueId("chiavari-chair"), -2, -1);
    openLayout([moved, dropped]);
    await mountWithBridge();
    await drag([moved.id], [[0.5, 0], [0.75, 0], [0.75, 0]]);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    act(() => { useEditorStore.getState().undo(); });
    await frames(5);
    // A drop-in records nothing, so the redo is still there to come while it falls.
    act(() => { dropInFurniture(dropped.id); });
    await settle();
    act(() => { useEditorStore.getState().redo(); });
    expect(at(moved.id)).toMatchObject({ x: 4, z: 1 });
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["undone"]);
  });

  it("keeps silent a piece coming down when a load comes, though nothing was on the timeline", async () => {
    const chair = createPlacedItem(catalogueId("chiavari-chair"), 2, 1, 0, null, 0, CHAIR_ID);
    openLayout([chair]);
    await mountWithBridge();
    act(() => { dropInFurniture(chair.id); });
    await settle();
    expect(renderer.pendingExact()).toHaveLength(1);
    vi.mocked(configApi.getPublicConfig).mockResolvedValue(servedLayout([servedObject(CHAIR_ID, chair.catalogueItemId, 2, 1)]));
    await act(async () => { await useEditorStore.getState().loadConfiguration(LAYOUT_ID, false); });
    expect(at(CHAIR_ID)).toMatchObject({ x: 2, z: 1 });
    await answerAll();
    await frames(10);
    expect(plays()).toEqual([]);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["undone"]);
  });

  /** A piece as the server sends it. */
  function servedObject(id: string, catalogueItemId: string, x: number, z: number): PlacedObject {
    return {
      id, configurationId: LAYOUT_ID, assetDefinitionId: catalogueItemId, positionX: x.toFixed(3), positionY: "0.000", positionZ: z.toFixed(3),
      rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0, metadata: null,
    };
  }

  /** The layout as the server sends it, in the room the planner shows. */
  function servedLayout(objects: readonly PlacedObject[]): ConfigurationsModule.Configuration {
    return {
      id: LAYOUT_ID, spaceId: GRAND_HALL.id, venueId: GRAND_HALL.venueId, userId: null, name: "Burns supper",
      isPublicPreview: true, revision: 2, objects: [...objects], updatedAt: "2026-11-22T10:00:00.000Z",
    };
  }

  // What never sounds, with the bridge recording and snap on (M-8).

  it("posts and plays nothing for a load through the bridge", async () => {
    openLayout([createPlacedItem(catalogueId("chiavari-chair"), 2, 1)]);
    await mountWithBridge();
    const round = "00000000-0000-4000-8000-000000000c02";
    vi.mocked(configApi.getPublicConfig).mockResolvedValue(servedLayout([
      servedObject(CHAIR_ID, catalogueId("chiavari-chair"), 3, 2),
      servedObject(round, catalogueId("round-table-6ft"), -3, -2),
    ]));
    await act(async () => { await useEditorStore.getState().loadConfiguration(LAYOUT_ID, false); });
    expect(usePlacementStore.getState().placedItems.map((item) => item.id).sort()).toEqual([CHAIR_ID, round].sort());
    await settle();
    await frames(30);
    expect(renderer.renders()).toEqual([]);
    expect(plays()).toEqual([]);
  });

  it("posts and plays nothing for an undo or a redo through the bridge", async () => {
    openLayout([]);
    await mountWithBridge();
    await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    expect(useEditorStore.getState().history.past).toHaveLength(1);
    const renders = renderer.renders().length;
    act(() => { useEditorStore.getState().undo(); });
    await settle();
    await frames(10);
    expect(usePlacementStore.getState().placedItems).toEqual([]);
    act(() => { useEditorStore.getState().redo(); });
    await settle();
    await frames(30);
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
    expect(renderer.renders()).toHaveLength(renders);
    expect(plays()).toHaveLength(1);
  });

  it("voices a chair the autosave's answer renames while it comes down (fix-1 Minor 5, P2)", async () => {
    openLayout([]);
    await mountWithBridge();
    const chair = await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    // The next autosave is answered only when the test says.
    const answers: (() => void)[] = [];
    vi.mocked(configApi.publicBatchSave).mockImplementationOnce((_id, batch) => new Promise((resolve) => {
      answers.push(() => {
        resolve({
          revision: 2,
          objects: batch.map((item, index) => servedObject(item.id ?? `00000000-0000-4000-8000-0000000006${String(index).padStart(2, "0")}`, item.assetDefinitionId, item.positionX, item.positionZ)),
        });
      });
    }));
    pass(3_500);
    await settle();
    expect(answers, "the autosave is out").toHaveLength(1);
    // While it is out, the chair is taken up and let go where it stands...
    act(() => { carryFurniture([chair.id], 0.5, 0); });
    await frames(3);
    act(() => { releaseFurniture([chair.id]); });
    await settle();
    expect(renderer.pendingExact()).toHaveLength(1);
    // ...and the answer gives it the server's id before it lands.
    act(() => { answers[0]?.(); });
    await settle();
    expect(usePlacementStore.getState().placedItems.map((item) => item.id)).not.toContain(chair.id);
    await answerAll();
    await frames(10);
    expect(registry.drops).toEqual([]);
    expect(plays()).toHaveLength(2);
  });

  it("posts and plays nothing for an autosave that gives a placed piece the server's id", async () => {
    openLayout([]);
    await mountWithBridge();
    const chair = await place("chiavari-chair", 2, 1);
    await answerAll();
    await frames(10);
    expect(plays()).toHaveLength(1);
    const renders = renderer.renders().length;
    // The bridge's autosave waits 3 s after the last change.
    pass(3_500);
    await settle();
    await frames(30);
    expect(configApi.publicBatchSave).toHaveBeenCalled();
    expect(usePlacementStore.getState().placedItems.map((item) => item.id)).not.toContain(chair.id);
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
    expect(renderer.renders()).toHaveLength(renders);
    expect(plays()).toHaveLength(1);
  });

  it("plays nothing for the placement ghost, which it renders ahead", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    openLayout([]);
    await mountWithBridge();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    for (let i = 0; i < 6; i++) {
      pass(300);
      act(() => { usePlacementStore.setState({ ghostPosition: [-4 + i * 1.5, 0, -2] }); });
      await settle();
      await answerAll();
    }
    await frames(30);
    act(() => { usePlacementStore.setState({ ghostPosition: null }); });
    await settle();
    await frames(10);
    expect(renderer.renders("ahead").length).toBeGreaterThan(0);
    expect(renderer.exactRenders()).toEqual([]);
    expect(plays()).toEqual([]);
  });
});

// --- Renders ahead, as the piece moves (R102, M-1, M-3) -----------------------------------------

describe("renders ahead as the piece moves (R102)", () => {
  beforeEach(() => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
  });

  /** Moves the carried pieces along, the hand still carrying them, and lets 300 ms pass before the next frame. */
  async function carryAlong(ids: ReadonlySet<string>, dx: number): Promise<void> {
    act(() => {
      usePlacementStore.getState().moveItemsByDelta(ids, dx, 0);
      carryFurniture(ids, Math.sign(dx), 0);
    });
    pass(300);
    frame();
    await settle();
  }

  it("builds one render input per class, not one per piece, when a hundred chairs and two decks are taken up together (R120)", async () => {
    await mountArmed();
    const ids = [
      ...Array.from({ length: 100 }, (_, i) => stand("chiavari-chair", -10 + (i % 20), -4 + Math.floor(i / 20)).id),
      stand("staging-deck-6x4", 8, 6).id,
      stand("staging-deck-6x4", -8, 6).id,
    ];
    const built = vi.mocked(voiceInput).mock.calls.length;
    act(() => { carryFurniture(ids, 1, 0); });
    await settle();
    expect(vi.mocked(voiceInput).mock.calls.length - built, "one for the chairs, one for the decks").toBe(2);
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
    expect(renderer.pending("ahead", "heavy")).toHaveLength(1);
  });

  describe("after sound goes Off and on, or a Worker is made again (R154)", () => {
    let made: FakeRenderer[];

    beforeEach(() => {
      made = [];
      __setSetDownRendererFactoryForTests((onBreak) => {
        const next = new FakeRenderer(onBreak);
        made.push(next);
        return next;
      });
      localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    });

    function soundTo(mode: "off" | "quiet"): void {
      registry.mode = mode;
      act(() => { for (const listener of [...registry.settings]) listener(); });
    }

    it("asks a still ghost's render ahead again of the new Worker, on the next frame", async () => {
      await mountArmed();
      act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
      act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); });
      await settle();
      expect(made[0]?.pending("ahead", "light")).toHaveLength(1);
      soundTo("off");
      soundTo("quiet");
      await settle();
      expect(made).toHaveLength(2);
      pass(300);
      await frames(2);
      expect(made[1]?.pending("ahead", "light"), "asked again for the ghost").toHaveLength(1);
    });

    it("asks a carried chair's render ahead again of the new Worker, on the next frame", async () => {
      await mountArmed();
      const chair = stand("chiavari-chair", 0, 2);
      act(() => { carryFurniture([chair.id], 1, 0); });
      await settle();
      expect(made[0]?.pending("ahead", "light")).toHaveLength(1);
      soundTo("off");
      await frames(2);
      soundTo("quiet");
      await settle();
      pass(300);
      await frames(2);
      expect(made[1]?.pending("ahead", "light"), "asked again for the chair in hand").toHaveLength(1);
    });

    it("asks a still ghost's render ahead again of the Worker made again 3 s after a break", async () => {
      vi.stubGlobal("reportError", vi.fn());
      await mountArmed();
      act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
      act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); });
      await settle();
      expect(made[0]?.pending("ahead", "light")).toHaveLength(1);
      made[0]?.breakDown();
      await settle();
      pass(3_000);
      await settle();
      expect(made).toHaveLength(2);
      pass(300);
      await frames(2);
      expect(made[1]?.pending("ahead", "light"), "asked again for the ghost").toHaveLength(1);
    });
  });

  it("lets a later pickup of the class render ahead after a pickup that ended with no landing: one request per class per carry, not per stale piece (R134)", async () => {
    await mountArmed();
    const flicked = stand("chiavari-chair", 0, 2);
    // Taken up and let go before the lift's first step: the motion announces the pickup and no landing.
    act(() => {
      carryFurniture([flicked.id], 1, 0);
      releaseFurniture([flicked.id]);
    });
    await settle();
    renderer.pending("ahead", "light")[0]?.answer(15);
    await settle();
    pass(300);
    const next = stand("chiavari-chair", 4, 2);
    act(() => { carryFurniture([next.id], 1, 0); });
    await settle();
    expect(renderer.renders("ahead"), "the next chair is rendered ahead").toHaveLength(2);
  });

  it("asks a carried chair's again once it is more than a metre from where the last was taken, and not before", async () => {
    await mountArmed();
    const chair = stand("chiavari-chair", 0, 2);
    const ids = new Set([chair.id]);
    act(() => { carryFurniture(ids, 1, 0); });
    await settle();
    const [first] = renderer.pending("ahead", "light");
    expect(first?.input?.seed).toBe(1);
    first?.answer(15);
    await settle();
    await carryAlong(ids, 0.4);
    await carryAlong(ids, 0.4);
    expect(renderer.renders("ahead"), "0.8 m over the same floor asks nothing more").toHaveLength(1);
    await carryAlong(ids, 0.4);
    const asked = renderer.renders("ahead");
    expect(asked, "1.2 m from where the first was taken").toHaveLength(2);
    expect(asked[1]?.input?.seed, "a fresh variant, from where the chair is now").toBe(1);
  });

  it("asks the ghost's again once it has moved more than a metre, with one in flight at a time", async () => {
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); });
    await settle();
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
    pass(300);
    act(() => { usePlacementStore.setState({ ghostPosition: [-2.5, 0, -2] }); });
    await settle();
    expect(renderer.renders("ahead"), "the first is still in flight, so the new one waits").toHaveLength(1);
    renderer.pending("ahead", "light")[0]?.answer(15);
    await settle();
    expect(renderer.renders("ahead")).toHaveLength(2);
    expect(renderer.pending("ahead", "light")).toHaveLength(1);
  });

  it("asks each class at most once every 250 ms, whichever piece asks", async () => {
    await mountArmed();
    const chair = stand("chiavari-chair", 0, 2);
    act(() => { carryFurniture([chair.id], 1, 0); });
    await settle();
    renderer.pending("ahead", "light")[0]?.answer(15);
    await settle();
    // Another chair's ghost shows 50 ms later: its class asked 50 ms ago, so it waits out the rest.
    pass(50);
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); });
    await settle();
    expect(renderer.renders("ahead")).toHaveLength(1);
    pass(150);
    await settle();
    expect(renderer.renders("ahead")).toHaveLength(1);
    pass(60);
    await settle();
    expect(renderer.renders("ahead")).toHaveLength(2);
    expect(renderer.renders("ahead")[1]?.input?.kind).toBe("drop");
  });

  it("asks a still ghost's again when its supports change under it: a deck placed beneath it (nit)", async () => {
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [6, 0.4, 0] }); });
    await settle();
    const [overFloor] = renderer.pending("ahead", "light");
    expect(overFloor?.input?.surfaces.some((surface) => surface.kind === "stage-deck")).toBe(false);
    overFloor?.answer(15);
    await settle();
    act(() => { stand("staging-deck-6x4", 6, 0); });
    pass(300);
    await frames(2);
    await settle();
    const onDeck = renderer.pending("ahead", "light");
    expect(onDeck, "the ghost never moved").toHaveLength(1);
    expect(onDeck[0]?.input?.surfaces.every((surface) => surface.kind === "stage-deck")).toBe(true);
  });

  it("forgets an older render ahead waiting behind the running one when the newest asks for what is running (M-3)", async () => {
    await mountArmed();
    stand("staging-deck-6x4", -1.2, 2);
    const chair = stand("chiavari-chair", 0, 2);
    const ids = new Set([chair.id]);
    act(() => { carryFurniture(ids, 1, 0); });
    await settle();
    const [overFloor] = renderer.pending("ahead", "light");
    expect(overFloor?.input?.surfaces.some((surface) => surface.kind === "stage-deck")).toBe(false);
    // Onto the deck: a new variant waits behind the running one...
    await carryAlong(ids, -0.95);
    // ...and back over the floor, which is what is running: nothing need wait any more.
    await carryAlong(ids, 0.95);
    overFloor?.answer(15);
    await settle();
    pass(300);
    await settle();
    expect(renderer.renders("ahead")).toHaveLength(1);
  });

  it("never lets a bare round's variant stand in for a clothed round's set-down (M-1, R81)", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "exact", table: "ahead" }));
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("round-table-6ft")); });
    act(() => { usePlacementStore.setState({ ghostPosition: [2, 0, 1] }); });
    await settle();
    const [ghosted] = renderer.pending("ahead", "table");
    expect(ghosted?.input?.clothed).toBe(false);
    ghosted?.answer(15);
    await settle();
    act(() => { useCatalogueStore.getState().clearSelection(); });
    // The bare round the ghost showed takes its variant...
    const bare = stand("round-table-6ft", 2, 1);
    act(() => { dropInFurniture(bare.id); });
    await settle();
    await frames(8);
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant"]);
    // ...a clothed one in the same place does not: its hem is in its own render, or it is not heard.
    const clothed = stand("round-table-6ft", 2, 1, { clothed: true });
    act(() => { dropInFurniture(clothed.id); });
    await settle();
    await frames(8);
    expect(plays().map((played) => played.voice.tap?.played)).toEqual(["variant"]);
    expect(registry.drops.map((drop) => drop.drop)).toEqual(["too-late"]);
  });
});

// --- What fails in its listeners and frame (M-4, R86) -------------------------------------------

describe("what fails in its listeners and its frame (M-4)", () => {
  let reported: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    reported = vi.fn();
    vi.stubGlobal("reportError", reported);
  });

  it("reports what fails as the ghost moves, and never throws it into the placement store", async () => {
    localStorage.setItem(RENDER_MODE_STORAGE_KEY, JSON.stringify({ light: "ahead", table: "exact" }));
    await mountArmed();
    act(() => { useCatalogueStore.getState().selectItem(catalogueId("chiavari-chair")); });
    const fault = new Error("a render input that cannot be built");
    vi.mocked(voiceInput).mockImplementationOnce(() => { throw fault; });
    expect(() => { act(() => { usePlacementStore.setState({ ghostPosition: [-4, 0, -2] }); }); }).not.toThrow();
    expect(reported).toHaveBeenCalledWith(fault);
  });

  it("reports what fails at a contact, plays the frame's other landing, and keeps the scene's frame going", async () => {
    await mountArmed();
    await place("chiavari-chair", -2, 1);
    await place("chiavari-chair", 2, 1);
    await answerAll();
    const fault = new Error("supports that cannot be read");
    vi.mocked(landingHeard).mockImplementationOnce(() => { throw fault; });
    await frames(6);
    expect(reported).toHaveBeenCalledWith(fault);
    expect(plays()).toHaveLength(1);
    await place("chiavari-chair", 0, 3);
    await answerAll();
    await frames(6);
    expect(plays()).toHaveLength(2);
  });

  it("finishes a landing whose contact throws, so its batch asks the registry only for the voices left (Minor 6)", async () => {
    await mountArmed();
    const chair = catalogueId("chiavari-chair");
    act(() => { usePlacementStore.getState().placeSetup([createPlacedItem(chair, -2, 1), createPlacedItem(chair, 2, 1)]); });
    await settle();
    expect(renderer.exactRenders()).toHaveLength(2);
    await answerAll();
    const fault = new Error("supports that cannot be read");
    vi.mocked(landingHeard).mockImplementationOnce(() => { throw fault; });
    await frames(40);
    expect(reported).toHaveBeenCalledWith(fault);
    expect(plays()).toHaveLength(1);
    expect(registry.batches.map((batch) => batch.count), "one voice left to play").toEqual([1]);
  });

  it("reports what fails as the room changes, and never throws it into the editor store", async () => {
    await mountArmed();
    const fault = new Error("a client that cannot cancel");
    renderer.failNext.cancel = fault;
    expect(() => { act(() => { useEditorStore.setState({ space: SALOON }); }); }).not.toThrow();
    expect(reported).toHaveBeenCalledWith(fault);
  });

  it("reports what fails as sound comes back on, and never throws it into the setting", async () => {
    registry.mode = "off";
    await mountArmed();
    const fault = new Error("a client that cannot take a tail");
    renderer.failNext.tail = fault;
    registry.mode = "quiet";
    expect(() => { act(() => { for (const listener of [...registry.settings]) listener(); }); }).not.toThrow();
    expect(reported).toHaveBeenCalledWith(fault);
  });
});

// --- The tail while sound cannot play (M-5) -----------------------------------------------------

describe("the room's tail while sound cannot play (M-5)", () => {
  function soundSettingChanged(): void {
    act(() => { for (const listener of [...registry.settings]) listener(); });
  }

  it("makes no tail while sound is Off, and asks for it when sound comes back on", async () => {
    registry.mode = "off";
    await mountArmed();
    act(() => { usePlacementStore.setState({ placedItems: [createPlacedItem(catalogueId("round-table-6ft-white"), 1, 1)] }); });
    pass(300);
    await settle();
    expect(renderer.tails()).toEqual([]);
    registry.mode = "quiet";
    soundSettingChanged();
    await settle();
    expect(renderer.tails()).toHaveLength(1);
  });

  it("makes no tail in a hidden tab, and asks for it when the page is shown", async () => {
    hiddenState.hidden = true;
    await mountArmed();
    expect(renderer.tails()).toEqual([]);
    hiddenState.hidden = false;
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(renderer.tails()).toHaveLength(1);
  });

  it("cancels a tail still waiting when sound goes Off, and asks again when it is back on", async () => {
    await mountArmed();
    const [first] = renderer.tails();
    expect(first?.state).toBe("pending");
    registry.mode = "off";
    soundSettingChanged();
    expect(first?.state).toBe("cancelled");
    registry.mode = "quiet";
    soundSettingChanged();
    await settle();
    expect(renderer.tails()).toHaveLength(2);
    expect(renderer.tails()[1]?.state).toBe("pending");
  });
});

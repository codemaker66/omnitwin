import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SET_STAGGER } from "../furniture-motion.js";
import { dbToGain } from "../planner-sound-render.js";
import type { Stereo } from "../set-down/tail.js";
import {
  PLANNER_LIMITER_WARMUP_SECONDS,
  PLANNER_ROOM_CROSSFADE_SECONDS,
  PLANNER_SOUND_MUTE_FADE_SECONDS,
  PLANNER_SOUND_SILENCE_SUSPEND_MS,
  __resetPlannerSoundForTests,
  armPlannerSound,
  beginSetDownBatch as beginRegistryBatch,
  logSetDownDrop,
  logSetDownReanchor,
  plannerAudioClock,
  plannerClockEpoch,
  setPlannerSoundMode,
  subscribePlannerSoundArmed,
  usePlannerSoundArming,
  wakePlannerSound,
  type SetDownBatch,
  type SetDownVoice,
} from "../sound-registry.js";
import { PLANNER_ROOM_RELEASE_SECONDS, clearPlannerRoomTail, plannerHallWanted, reusePlannerRoomTail, setPlannerHallImpulse, setPlannerRoomTail } from "../planner-reverb.js";

// ---------------------------------------------------------------------------
// The registry plays set-downs through the room (T-700, Task 13). A landing's
// voices are admitted as one batch; each voice is a unit-gain stereo render
// through its level, a dry gain for its distance into the master and a send,
// never scaled by distance, into the room bus (R57, R58). The room bus feeds
// the room's own tail, cross-faded when it changes (R62). Nothing starts
// before the limiter has warmed up (R63), a long session eases the level
// (R26), a suspended context is woken and played on its resumed clock (Review
// Focus 1), and ?soundtap=1 keeps a log of what played.
// ---------------------------------------------------------------------------

interface ParamEvent {
  readonly kind: "set" | "ramp" | "cancel";
  readonly value: number;
  readonly at: number;
}

class FakeParam {
  /** A GainNode's gain starts at 1. */
  value = 1;
  readonly events: ParamEvent[] = [];
  setValueAtTime(value: number, at: number): this { this.value = value; this.events.push({ kind: "set", value, at }); return this; }
  linearRampToValueAtTime(value: number, at: number): this { this.events.push({ kind: "ramp", value, at }); return this; }
  cancelScheduledValues(at: number): this { this.events.push({ kind: "cancel", value: Number.NaN, at }); return this; }
}

class FakeNode {
  readonly connections: unknown[] = [];
  /** What each disconnect() let go of: a node, or "all". */
  readonly disconnections: unknown[] = [];
  connect<T>(node: T): T { this.connections.push(node); return node; }
  disconnect(node?: unknown): void { this.disconnections.push(node ?? "all"); }
}

class FakeGain extends FakeNode { readonly gain = new FakeParam(); }

class FakeBuffer {
  private readonly channels: Float32Array[];
  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    const data = this.channels[channel];
    if (data === undefined) throw new RangeError(`no channel ${String(channel)}`);
    return data;
  }
}

class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  onended: (() => void) | null = null;
  startedAt: number | null = null;
  /** stop() was called: it will not play, or plays no further. */
  stopped = false;
  constructor(private readonly owner: FakeContext) { super(); }
  start(at = 0): void {
    this.startedAt = at;
    this.owner.started.push(this);
    startingBatch?.push(at);
    startingBatch = null;
  }
  stop(): void { this.stopped = true; }
}

class FakeConvolver extends FakeNode { buffer: FakeBuffer | null = null; normalize = true; }

class FakeCompressor extends FakeNode {
  readonly threshold = new FakeParam();
  readonly ratio = new FakeParam();
  readonly attack = new FakeParam();
  readonly release = new FakeParam();
  readonly knee = new FakeParam();
}

class FakeStreamDestination extends FakeNode { readonly stream = {}; }

class FakeContext {
  /** "interrupted" is Safari's: a call or another app took the audio. */
  state: "running" | "suspended" | "interrupted" = "running";
  currentTime = 1;
  outputLatency: number | undefined = 0.012;
  baseLatency: number | undefined = 0.005;
  readonly destination = new FakeNode();
  readonly started: FakeSource[] = [];
  readonly gains: FakeGain[] = [];
  readonly convolvers: FakeConvolver[] = [];
  readonly streams: FakeStreamDestination[] = [];
  resumes = 0;
  private answerResume: (() => void) | null = null;
  private refuseResume: ((reason: Error) => void) | null = null;
  constructor(readonly sampleRate = 48000) {}
  createGain(): FakeGain { const gain = new FakeGain(); this.gains.push(gain); return gain; }
  createBuffer(channels: number, length: number, rate: number): FakeBuffer { return new FakeBuffer(channels, length, rate); }
  createBufferSource(): FakeSource { return new FakeSource(this); }
  createConvolver(): FakeConvolver { const convolver = new FakeConvolver(); this.convolvers.push(convolver); return convolver; }
  createDynamicsCompressor(): FakeCompressor { return new FakeCompressor(); }
  createMediaStreamDestination(): FakeStreamDestination { const stream = new FakeStreamDestination(); this.streams.push(stream); return stream; }
  /** The device answers when the test says so (finishResume). */
  resume(): Promise<void> {
    this.resumes += 1;
    return new Promise((resolve, reject) => {
      this.answerResume = () => { this.state = "running"; resolve(); };
      this.refuseResume = reject;
    });
  }
  /** The device answers the pending resume; its clock runs on from where it stopped, `advance` later. */
  finishResume(advance = 0): void {
    this.currentTime += advance;
    this.answerResume?.();
    this.answerResume = null;
    this.refuseResume = null;
  }
  /** The device refuses the pending resume. */
  failResume(): void {
    this.refuseResume?.(new Error("the device would not resume"));
    this.answerResume = null;
    this.refuseResume = null;
  }
  suspend(): Promise<void> { this.state = "suspended"; return Promise.resolve(); }
}

/** A short stereo signal whose two channels differ, so a copy can be checked sample for sample. */
function stereo(sampleRate: number, seed: number, length = 64): Stereo {
  const left = Float32Array.from({ length }, (_, i) => Math.sin((i + 1) * seed) / 4);
  const right = Float32Array.from({ length }, (_, i) => Math.cos((i + 1) * seed) / 4);
  return { left, right, sampleRate };
}

/**
 * A voice handed over at the end of the render that drew its piece, by default, the whole of its lead from the clock
 * now its frame's lead (R132). Since R164 (4) that lead counts toward its deadline, so a default voice's deadline is
 * derived from its start: 45 ms on the page's clock after it (R118, R173), unless the test says otherwise.
 */
function voice(overrides: Partial<SetDownVoice> = {}): SetDownVoice {
  const startAt = overrides.startAt ?? 1.1;
  const leadMs = Math.max(0, (startAt - context.currentTime) * 1000);
  return { render: { ...stereo(48000, 1), onsetSeconds: 0 }, startAt, levelDb: 0, directGain: 1, send: 0.8, frameLeadMs: leadMs, deadlinePerfMs: nowMs + leadMs + 45, ...overrides };
}

function levelDbOf(source: FakeSource): number {
  const level = source.connections[0];
  if (!(level instanceof FakeGain)) throw new Error("a voice's source feeds its level gain");
  return 20 * Math.log10(level.gain.value);
}

async function flushPromises(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

let context: FakeContext;
let nowMs = 10_000;

/** Each batch's voices' starts, for the check after every test that no two voices of one batch start together (R113, R142). */
let batchStarts: number[][] = [];
/** The batch whose voice the registry is starting: it reads a voice's render just before it starts its source. */
let startingBatch: number[] | null = null;

/** The registry's batch, its starts kept for the check after every test. */
function beginSetDownBatch(count: number): SetDownBatch | null {
  const batch = beginRegistryBatch(count);
  if (batch === null) return null;
  const starts: number[] = [];
  batchStarts.push(starts);
  return {
    play(given: SetDownVoice): boolean {
      const tagged = Object.defineProperty({ ...given }, "render", {
        enumerable: true,
        get: () => {
          startingBatch = starts;
          return given.render;
        },
      });
      return batch.play(tagged);
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  __resetPlannerSoundForTests();
  context = new FakeContext();
  nowMs = 10_000;
  batchStarts = [];
  startingBatch = null;
  vi.spyOn(performance, "now").mockImplementation(() => nowMs);
  vi.stubGlobal("AudioContext", function StandInAudioContext() {
    return context;
  });
});

afterEach(() => {
  // Suite-wide: no two voices of one batch start within R113's 12 ms stagger of each other (R113, R142, R156).
  for (const [index, starts] of batchStarts.entries()) {
    const sorted = [...starts].sort((a, b) => a - b);
    for (let k = 1; k < sorted.length; k += 1) {
      expect((sorted[k] ?? 0) - (sorted[k - 1] ?? 0), `batch ${String(index + 1)}'s starts ${starts.join(", ")}`).toBeGreaterThanOrEqual(SET_STAGGER - 1e-6);
    }
  }
  vi.unstubAllGlobals();
  __resetPlannerSoundForTests();
  vi.restoreAllMocks();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
  localStorage.clear();
});

function master(): FakeGain {
  const found = context.gains.find((gain) => gain.connections.some((node) => node instanceof FakeCompressor));
  if (found === undefined) throw new Error("no master: the context is not armed");
  return found;
}

/** The gain that feeds `convolver`: for a room tail, the room bus. */
function feeding(convolver: FakeConvolver | undefined): FakeGain {
  const found = context.gains.find((gain) => convolver !== undefined && gain.connections.includes(convolver));
  if (found === undefined) throw new Error("nothing feeds that convolver");
  return found;
}

function fadeAfter(convolver: FakeConvolver | undefined): FakeGain {
  const fade = convolver?.connections[0];
  if (!(fade instanceof FakeGain)) throw new Error("a room convolver feeds its fade");
  return fade;
}

describe("a batch of set-downs", () => {
  it("is refused before the first gesture, when sound is off, and for no voices", () => {
    expect(beginSetDownBatch(1), "Quiet by default, but nothing armed yet").toBeNull();
    armPlannerSound();
    expect(beginSetDownBatch(0)).toBeNull();
    setPlannerSoundMode("off");
    expect(beginSetDownBatch(1)).toBeNull();
    expect(context.started).toHaveLength(0);
  });

  it("starts each voice as a two-channel source at its startAt, through its level, a dry gain to the master and a send to the room bus", () => {
    armPlannerSound();
    expect(setPlannerRoomTail(stereo(48000, 7, 256), "grand-hall/empty")).toBe(true);
    const roomBus = feeding(context.convolvers[0]);
    const batch = beginSetDownBatch(3);
    expect(batch).not.toBeNull();
    const voices = [
      voice({ render: { ...stereo(48000, 2), onsetSeconds: 0 }, startAt: 1.011, levelDb: 0, directGain: 0.5, send: 0.8288978 }),
      voice({ render: { ...stereo(48000, 3), onsetSeconds: 0.004 }, startAt: 1.1, levelDb: -1, directGain: 1 / 3, send: 0.8288978 }),
      voice({ render: { ...stereo(48000, 4), onsetSeconds: 0 }, startAt: 1.2, levelDb: -2, directGain: 1, send: 0.9793057 }),
    ];
    for (const played of voices) expect(batch?.play(played)).toBe(true);
    expect(context.started.map((source) => source.startedAt)).toEqual([1.011, 1.1, 1.2]);
    voices.forEach((played, index) => {
      const source = context.started[index];
      expect(source?.startedAt ?? 0, "never before the limiter has warmed up").toBeGreaterThanOrEqual(PLANNER_LIMITER_WARMUP_SECONDS);
      expect(source?.buffer?.numberOfChannels).toBe(2);
      expect(source?.buffer?.getChannelData(0)).toEqual(played.render.left);
      expect(source?.buffer?.getChannelData(1)).toEqual(played.render.right);
      expect(source?.connections).toHaveLength(1);
      const level = source?.connections[0];
      if (!(level instanceof FakeGain)) throw new Error("the source feeds its level gain");
      expect(level.gain.value).toBeCloseTo(dbToGain(played.levelDb), 12);
      expect(level.connections).toHaveLength(2);
      const dry = level.connections.find((node) => node instanceof FakeGain && node.connections.includes(master()));
      const send = level.connections.find((node) => node instanceof FakeGain && node.connections.includes(roomBus));
      if (!(dry instanceof FakeGain) || !(send instanceof FakeGain)) throw new Error("the level feeds a dry gain to the master and a send to the room bus");
      expect(dry.gain.value, "the distance falls on the dry gain alone (R57)").toBe(played.directGain);
      expect(send.gain.value, "the send is the room's (R58)").toBe(played.send);
      if (played.directGain !== 1) {
        expect(Math.abs(send.gain.value - played.send * played.directGain), "the send is never scaled by distance").toBeGreaterThan(0.1);
      }
    });
  });

  it("holds a voice aimed in the limiter's first 0.25 s to 0.25 s on its own, and starts the later voices of its cascade at their own aims (R63, R140)", () => {
    // A Lay out pressed just after arming: the first contact at context time 0.22,
    // a 4.7 ms lead, and voices 0, 95 and 190 ms on, each played at its own slot.
    context.currentTime = 0.22;
    armPlannerSound();
    const batch = beginSetDownBatch(3);
    const lead = 0.0047;
    for (const offset of [0, 0.095, 0.19]) {
      context.currentTime = 0.22 + offset;
      nowMs = 10_000 + offset * 1000;
      expect(batch?.play(voice({ startAt: context.currentTime + lead }))).toBe(true);
    }
    expect(PLANNER_LIMITER_WARMUP_SECONDS).toBe(0.25);
    // The first is held 25.3 ms, inside its window; the others were aimed after the warm-up and start there.
    const starts = context.started.map((source) => source.startedAt ?? Number.NaN);
    expect(starts).toHaveLength(3);
    [0.25, 0.3197, 0.4147].forEach((expected, index) => { expect(starts[index]).toBeCloseTo(expected, 9); });
  });

  it("drops the voices of a batch that begins at clock 0.05 the warm-up would hold more than 45 ms, never holding them late, and holds the one it would not (R118, R140)", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.currentTime = 0.05;
    armPlannerSound();
    const batch = beginSetDownBatch(3);
    const lead = 0.0047;
    for (const offset of [0, 0.095, 0.19]) {
      context.currentTime = 0.05 + offset;
      nowMs = 10_000 + offset * 1000;
      expect(batch?.play(voice({ startAt: context.currentTime + lead }))).toBe(true);
    }
    // Aimed at 0.0547, 0.1497 and 0.2447 s: held 195, 100 and 5 ms.
    expect(window.__venSoundTap?.log.map((entry) => entry.miss)).toEqual(["warm-up", "warm-up", undefined]);
    expect(context.started.map((source) => source.startedAt)).toEqual([0.25]);
  });

  it("drops a made-suspended context's set-downs whose resume settles 300 ms after the first, past every deadline, rather than play them about 550 ms late (R118)", async () => {
    // Safari, or a touch device's first press, makes the context suspended, and its clock stands at 0 until the
    // first resume settles. The same Lay out: a 4.7 ms lead and voices 0, 95 and 190 ms on, on the frozen clock.
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.state = "suspended";
    context.currentTime = 0;
    armPlannerSound();
    const batch = beginSetDownBatch(3);
    const lead = 0.0047;
    for (const offset of [0, 0.095, 0.19]) {
      nowMs = 10_000 + offset * 1000;
      expect(batch?.play(voice({ startAt: context.currentTime + lead }))).toBe(true);
    }
    expect(context.started, "nothing is scheduled on a stopped clock").toHaveLength(0);
    // A slow first resume: it settles 300 ms after the first contact, the clock 4 ms on.
    nowMs = 10_300;
    context.finishResume(0.004);
    await flushPromises();
    expect(context.started).toHaveLength(0);
    expect(window.__venSoundTap?.log.map((entry) => entry.miss)).toEqual(["expired", "expired", "expired"]);
  });

  it("drops a made-suspended context's set-downs that a quick resume would still hold the limiter's 0.25 s past their deadlines, before and after the resume settles (R118)", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.state = "suspended";
    context.currentTime = 0;
    armPlannerSound();
    const batch = beginSetDownBatch(3);
    const lead = 0.0047;
    for (const offset of [0, 0.02]) {
      nowMs = 10_000 + offset * 1000;
      expect(batch?.play(voice({ startAt: context.currentTime + lead }))).toBe(true);
    }
    // The resume settles 30 ms after the first contact, within both deadlines, the clock 4 ms on.
    nowMs = 10_030;
    context.finishResume(0.004);
    await flushPromises();
    // The third contact on the running clock.
    nowMs = 10_190;
    context.currentTime = 0.164;
    expect(batch?.play(voice({ startAt: context.currentTime + lead }))).toBe(true);
    expect(context.started, "each would start about 250 ms after its slot").toHaveLength(0);
    expect(window.__venSoundTap?.log.map((entry) => entry.miss)).toEqual(["warm-up", "warm-up", "warm-up"]);
  });

  it("adds no warm-up for the wait when the clock had passed 0.25 s before it stopped: each voice keeps what is left of its lead, as before", async () => {
    context.currentTime = 0.3;
    armPlannerSound();
    context.state = "interrupted";
    const batch = beginSetDownBatch(2);
    // Each waits less than R80's 45 ms past its aim (R115): 40 and 20 ms against a 4.7 ms lead.
    expect(batch?.play(voice({ startAt: 0.3047 }))).toBe(true);
    nowMs += 20;
    expect(batch?.play(voice({ startAt: 0.3047 }))).toBe(true);
    nowMs += 20;
    context.finishResume();
    await flushPromises();
    // Both waited past their leads, so both would start as the clock runs again; the second starts R113's stagger
    // after the first, still within its window, so the two never start together (R142).
    expect(context.started.map((source) => source.startedAt)).toEqual([0.3, expect.closeTo(0.312, 9)]);
  });

  it("keeps the warm-up floor for a voice aimed before it on a context already past it", () => {
    context.currentTime = 0;
    armPlannerSound();
    context.currentTime = 0.3;
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 0.2 }))).toBe(true);
    expect(context.started.map((source) => source.startedAt)).toEqual([0.25]);
  });

  it("refuses a second batch 30 ms after the first: a set-down waits 45 ms after itself", () => {
    armPlannerSound();
    expect(beginSetDownBatch(1)).not.toBeNull();
    nowMs += 30;
    expect(beginSetDownBatch(1)).toBeNull();
    nowMs += 16;
    expect(beginSetDownBatch(1), "46 ms after the first").not.toBeNull();
  });

  it("counts a batch by the voices that start, each at its start: after eight have started, nothing more is admitted within the second (R148)", () => {
    armPlannerSound();
    const batch = beginSetDownBatch(8);
    // Aimed 20 ms apart, 100-240 ms from now: each starts at its aim.
    for (let k = 0; k < 8; k += 1) expect(batch?.play(voice({ startAt: 1.1 + k * 0.02 }))).toBe(true);
    expect(context.started).toHaveLength(8);
    nowMs += 300;
    expect(beginSetDownBatch(1), "too many in a second").toBeNull();
    nowMs += 941;
    expect(beginSetDownBatch(1), "a second and a millisecond after the eighth started").not.toBeNull();
  });

  it("holds no later landing back for a batch's voices that never start: a batch of eight none of whose voices play admits the next 46 ms later (R148)", () => {
    armPlannerSound();
    expect(beginSetDownBatch(8)).not.toBeNull();
    nowMs += 46;
    const next = beginSetDownBatch(8);
    expect(next, "nothing started, so nothing charged").not.toBeNull();
    for (let k = 0; k < 8; k += 1) expect(next?.play(voice({ startAt: 1.1 + k * 0.02 }))).toBe(true);
    expect(context.started).toHaveLength(8);
  });

  /** How many of `count` voices handed to a batch admitted now start. */
  function startedOf(count: number): number {
    const before = context.started.length;
    const batch = beginSetDownBatch(count);
    let handed = 0;
    // Aimed 20 ms apart, from 100 ms on: each starts at its aim, all within the second.
    while (batch?.play(voice({ startAt: 1.1 + handed * 0.02 })) === true) handed += 1;
    return context.started.length - before;
  }

  it("starts no more than eight in a second across batches, charged as each starts: 2, then 8 at 46 ms, starts 6 of the 8 and logs 2 too many (R148)", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    expect(startedOf(2)).toBe(2);
    nowMs += 46;
    expect(startedOf(8)).toBe(6);
    expect(context.started).toHaveLength(8);
    expect((window.__venSoundTap?.log ?? []).filter((entry) => entry.miss !== undefined).map((entry) => entry.miss)).toEqual(["too-many", "too-many"]);
  });

  it("starts no more than eight in a second across batches, charged as each starts: 7 started 100-220 ms from now, then 8 at 471 ms, past the burst's 250 ms, starts 1 of the 8 (R148)", () => {
    armPlannerSound();
    const first = beginSetDownBatch(7);
    for (let k = 0; k < 7; k += 1) expect(first?.play(voice({ startAt: 1.1 + k * 0.02 }))).toBe(true);
    expect(context.started).toHaveLength(7);
    nowMs += 471;
    expect(startedOf(8)).toBe(1);
    expect(context.started).toHaveLength(8);
    nowMs += 100;
    expect(beginSetDownBatch(1), "eight in the last second").toBeNull();
  });

  it("plays its own count, at most eight, each voice judged by its own deadline however long after its first contact: no 1.5 s lapse (R148)", () => {
    armPlannerSound();
    const batch = beginSetDownBatch(12);
    const played = Array.from({ length: 9 }, (_, index) => batch?.play(voice({ startAt: 1.1 + index * 0.1 })));
    expect(played).toEqual([true, true, true, true, true, true, true, true, false]);
    nowMs += 2000;
    const later = beginSetDownBatch(2);
    expect(later?.play(voice())).toBe(true);
    nowMs += 1501;
    expect(later?.play(voice()), "1.5 s after its first contact, a voice that can start in step plays").toBe(true);
    expect(context.started).toHaveLength(10);
  });

  it("starts each voice of a batch after a freeze within 45 ms of the end of the render that drew its piece, as far as the stagger allows, and drops those beyond it (R148)", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const batch = beginSetDownBatch(8);
    // The table, drawn at the batch's first contact.
    expect(batch?.play(voice({ startAt: context.currentTime + 0.0047, frameLeadMs: 4.7, deadlinePerfMs: nowMs + 45 }))).toBe(true);
    // A 2 s freeze, the page's clock and the context's running on; then one render draws six chairs, slotted 12 ms
    // apart from its end, each with a 4.7 ms frame lead and that render's deadline.
    nowMs += 2000;
    context.currentTime += 2;
    const drawnMs = nowMs;
    for (let k = 0; k < 6; k += 1) {
      expect(batch?.play(voice({ startAt: context.currentTime + 0.012 * k + 0.0047, frameLeadMs: 4.7, deadlinePerfMs: drawnMs + 45 })), `chair ${String(k)}`).toBe(true);
    }
    const log = window.__venSoundTap?.log ?? [];
    expect(log.map((entry) => entry.miss)).toEqual([undefined, undefined, undefined, undefined, undefined, "expired", "expired"]);
    const chairs = log.slice(1);
    chairs.slice(0, 4).forEach((entry, k) => {
      expect((entry.startPerfMs ?? Number.NaN) - drawnMs, `chair ${String(k)}`).toBeCloseTo(12 * k + 4.7, 6);
    });
    chairs.slice(4).forEach((entry) => { expect(entry.startPerfMs ?? Number.NaN).toBeGreaterThan(drawnMs + 45); });
    expect(context.started).toHaveLength(5);
  });

  it("never starts more than eight in a second from two batches a freeze released together, though each is admitted: their voices are charged as they start (R148)", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    // Two sets let go 46 ms apart, the gap between landings: the second is admitted, since the first has started none.
    const first = beginSetDownBatch(8);
    nowMs += 46;
    const second = beginSetDownBatch(8);
    expect(first).not.toBeNull();
    expect(second, "admitted: nothing of the first has started").not.toBeNull();
    // After a freeze, renders 100 ms apart each draw four pieces of each set: the four of each the stagger lets
    // start in step are handed over, as the driver hands them.
    nowMs += 2000;
    context.currentTime += 2.046;
    for (let render = 0; render < 3; render += 1) {
      const drawnMs = nowMs;
      for (const batch of [first, second]) {
        for (let k = 0; k < 4; k += 1) batch?.play(voice({ startAt: context.currentTime + 0.012 * k + 0.0047, frameLeadMs: 4.7, deadlinePerfMs: drawnMs + 45 }));
      }
      nowMs += 100;
      context.currentTime += 0.1;
    }
    const log = window.__venSoundTap?.log ?? [];
    const starts = log.filter((entry) => entry.miss === undefined).map((entry) => entry.startPerfMs ?? Number.NaN).sort((a, b) => a - b);
    expect(starts, "the first render's eight").toHaveLength(8);
    for (let i = 0; i + 8 < starts.length; i += 1) expect((starts[i + 8] ?? 0) - (starts[i] ?? 0)).toBeGreaterThanOrEqual(1000);
    expect(log.filter((entry) => entry.miss !== undefined).map((entry) => entry.miss), "the second render's, too many in the second").toEqual(Array.from({ length: 8 }, () => "too-many"));
    expect(context.started).toHaveLength(8);
  });

  it("is refused in a hidden tab, and a batch stops playing when the tab is hidden", () => {
    armPlannerSound();
    const batch = beginSetDownBatch(2);
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    expect(batch?.play(voice())).toBe(false);
    nowMs += 1000;
    expect(beginSetDownBatch(1)).toBeNull();
    visibility.mockReturnValue("visible");
    expect(beginSetDownBatch(1)).not.toBeNull();
    expect(context.started).toHaveLength(0);
  });

  it("stops playing when sound is turned off mid-batch", () => {
    armPlannerSound();
    const batch = beginSetDownBatch(3);
    expect(batch?.play(voice({ startAt: 1.1 }))).toBe(true);
    setPlannerSoundMode("off");
    expect(batch?.play(voice({ startAt: 1.2 }))).toBe(false);
    expect(context.started).toHaveLength(1);
  });

  it("eases a long session's set-downs to under -2.9 dB by the 31st, never more than 1 dB from one voice to the next (R26)", () => {
    armPlannerSound();
    for (let play = 1; play <= 31; play += 1) {
      nowMs += 1000;
      const batch = beginSetDownBatch(1);
      expect(batch, `batch ${String(play)}`).not.toBeNull();
      expect(batch?.play(voice({ levelDb: 0 }))).toBe(true);
    }
    const levels = context.started.map(levelDbOf);
    expect(levels).toHaveLength(31);
    expect(levels.slice(0, 20).every((db) => Math.abs(db) < 1e-9), "nothing changes for the first 20").toBe(true);
    expect(levels[30]).toBeLessThan(-2.9);
    for (let i = 1; i < levels.length; i += 1) {
      expect(Math.abs((levels[i] ?? 0) - (levels[i - 1] ?? 0))).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});

describe("a suspended context", () => {
  it("is woken once however often it is asked, and a wake plays nothing", () => {
    armPlannerSound();
    context.state = "suspended";
    wakePlannerSound();
    wakePlannerSound();
    expect(context.resumes).toBe(1);
    expect(context.started).toHaveLength(0);
  });

  it("is not woken before the first gesture, or when sound is off", () => {
    wakePlannerSound();
    armPlannerSound();
    context.state = "suspended";
    setPlannerSoundMode("off");
    wakePlannerSound();
    expect(context.resumes).toBe(0);
  });

  it("restarts the 20 s silence timer on a wake", () => {
    vi.useFakeTimers();
    armPlannerSound();
    expect(beginSetDownBatch(1)?.play(voice())).toBe(true);
    vi.advanceTimersByTime(15_000);
    wakePlannerSound();
    vi.advanceTimersByTime(PLANNER_SOUND_SILENCE_SUSPEND_MS - 5_000);
    expect(context.state, "20 s after the play, but 15 s after the wake").toBe("running");
    vi.advanceTimersByTime(5_001);
    expect(context.state).toBe("suspended");
  });

  it("plays a set-down that lands while it sleeps once the resume settles, on the resumed clock (Review Focus 1)", async () => {
    armPlannerSound();
    context.state = "suspended";
    wakePlannerSound();
    const batch = beginSetDownBatch(2);
    expect(batch?.play(voice({ startAt: 1.011 })), "admitted while the context wakes").toBe(true);
    expect(context.resumes, "the play waits on the wake's resume").toBe(1);
    expect(context.started, "nothing is scheduled on a stopped clock").toHaveLength(0);
    nowMs += 5;
    context.finishResume(0.004);
    await flushPromises();
    expect(context.started).toHaveLength(1);
    // Aimed 11 ms ahead; 5 ms went on waking, so it starts 6 ms after the resumed clock.
    expect(context.started[0]?.startedAt).toBeCloseTo(1.004 + 0.006, 9);
    expect(context.started[0]?.startedAt ?? 0).toBeGreaterThanOrEqual(context.currentTime);
  });

  it("starts a set-down at once on the resumed clock when the wake took longer than its lead", async () => {
    armPlannerSound();
    context.state = "suspended";
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 1.011 }))).toBe(true);
    expect(context.resumes, "a play wakes the context itself").toBe(1);
    nowMs += 30;
    context.finishResume(0.004);
    await flushPromises();
    expect(context.started.map((source) => source.startedAt)).toEqual([1.004]);
  });

  it("drops a waiting set-down if sound is turned off before the context answers, and logs it as a miss", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 1.011 }))).toBe(true);
    setPlannerSoundMode("off");
    context.finishResume();
    await flushPromises();
    expect(context.started).toHaveLength(0);
    expect(window.__venSoundTap?.log).toEqual([expect.objectContaining({ startAt: 1.011, miss: "off" })]);
  });

  it("drops a waiting set-down if the tab is hidden when the context answers, and logs it as a miss", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 1.011 }))).toBe(true);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    context.finishResume();
    await flushPromises();
    expect(context.started).toHaveLength(0);
    expect(window.__venSoundTap?.log).toEqual([expect.objectContaining({ startAt: 1.011, miss: "hidden" })]);
  });

  it("drops a set-down whose resume came 200 ms after it was aimed to start, past R80's 45 ms, and logs it as a miss (R115)", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 1.011 }))).toBe(true);
    nowMs += 200;
    context.finishResume();
    await flushPromises();
    expect(context.started, "nothing plays later than 45 ms after its aim").toHaveLength(0);
    expect(window.__venSoundTap?.log).toEqual([expect.objectContaining({ startAt: 1.011, miss: "expired" })]);
  });

  it("plays a set-down whose resume came 20 ms after it was aimed to start, within R80's 45 ms (R115)", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    // Aimed 11 ms ahead; the resume takes 31 ms, so it can start 20 ms after its aim.
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 1.011 }))).toBe(true);
    nowMs += 31;
    context.finishResume();
    await flushPromises();
    expect(context.started.map((source) => source.startedAt)).toEqual([1]);
    expect(window.__venSoundTap?.log).toEqual([expect.not.objectContaining({ miss: expect.anything() })]);
  });

  it.each([[4, "plays"], [6, "is dropped"]] as const)("given a render 40 ms after its slot on a stopped clock, with no frame lead, whose resume settles %i ms later, %s: nothing starts after its slot + 45 ms (R118, R132)", async (resumeMs, outcome) => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    const slotMs = nowMs;
    nowMs += 40;
    // Aimed at once on the stopped clock: an output latency longer than the frame's wait leaves no frame lead (R117).
    expect(beginSetDownBatch(1)?.play(voice({ startAt: context.currentTime, frameLeadMs: 0, deadlinePerfMs: slotMs + 45 }))).toBe(true);
    nowMs += resumeMs;
    context.finishResume();
    await flushPromises();
    if (outcome === "plays") {
      expect(context.started).toHaveLength(1);
      expect(window.__venSoundTap?.log).toEqual([expect.not.objectContaining({ miss: expect.anything() })]);
    } else {
      expect(context.started).toHaveLength(0);
      expect(window.__venSoundTap?.log).toEqual([expect.objectContaining({ miss: "expired", deadlinePerfMs: slotMs + 45 })]);
    }
  });

  it.each([[30, 6, "plays at its aim"], [30, 16, "is dropped"], [40, 0, "is dropped"]] as const)("counts a voice's frame lead toward its deadline: a render %i ms after the end of the render that drew its piece, with a 9.7 ms frame lead, whose resume settles %i ms later, %s (R164 (4), which replaces R132)", async (renderMs, resumeMs, outcome) => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    const drawnMs = nowMs;
    nowMs += renderMs;
    expect(beginSetDownBatch(1)?.play(voice({ startAt: context.currentTime + 0.0097, frameLeadMs: 9.7, deadlinePerfMs: drawnMs + 45 }))).toBe(true);
    nowMs += resumeMs;
    context.finishResume();
    await flushPromises();
    if (outcome === "plays at its aim") {
      // The wait fell inside the frame's lead: it starts where it was aimed, 39.7 ms after the render's end, its lead
      // counted, inside the 45 ms.
      expect(context.started.map((source) => source.startedAt)).toEqual([expect.closeTo(1.0037, 9)]);
      expect(window.__venSoundTap?.log).toEqual([expect.objectContaining({ startPerfMs: expect.closeTo(drawnMs + 39.7, 6) })]);
    } else {
      // 16 ms of waiting starts it 46 ms after the render's end; a render 40 ms late, R132 played, would start 49.7 ms
      // after it with its lead counted, though its resume settles at once: both past the 45 ms.
      expect(context.started).toHaveLength(0);
      expect(window.__venSoundTap?.log).toEqual([expect.objectContaining({ miss: "expired", deadlinePerfMs: drawnMs + 45 })]);
    }
  });

  it("logs every voice's slot, deadline, contact and start, played or missed, on the tap with ?soundtap=1 (R129)", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const tap = { slug: "chiavari-chair", surface: "oak-floor", rtMid: 2.1, contactMs: 1016.7 };
    const batch = beginSetDownBatch(2);
    // On a running clock: handed at its slot, aimed 10 ms ahead.
    batch?.play(voice({ startAt: 1.01, deadlinePerfMs: 10_045, tap: { ...tap, slotMs: 1000, contactPerfMs: 9_990 } }));
    // The clock runs 100 ms to the next slot, then stops. On the stopped clock: handed at its slot, aimed 12 ms ahead;
    // the resume settles 5 ms later, the clock 2 ms on.
    context.currentTime = 1.1;
    context.state = "suspended";
    nowMs = 10_100;
    batch?.play(voice({ startAt: 1.112, deadlinePerfMs: 10_145, tap: { ...tap, slotMs: 1100, contactPerfMs: 10_090 } }));
    nowMs = 10_105;
    context.finishResume(0.002);
    await flushPromises();
    // Missed: the resume settles 100 ms after its slot.
    context.state = "suspended";
    nowMs = 10_200;
    expect(beginSetDownBatch(1)?.play(voice({ startAt: 1.1122, deadlinePerfMs: 10_245, tap: { ...tap, slotMs: 1200, contactPerfMs: 10_190 } }))).toBe(true);
    nowMs = 10_300;
    context.finishResume();
    await flushPromises();
    const log = window.__venSoundTap?.log ?? [];
    expect(log).toHaveLength(3);
    expect(log[0]).toMatchObject({ slotMs: 1000, slotPerfMs: 10_000, deadlinePerfMs: 10_045, contactPerfMs: 9_990, startPerfMs: expect.closeTo(10_010, 6) });
    // Started when the resume settled, at what was left of its lead: 7 ms after it.
    expect(log[1]).toMatchObject({ slotMs: 1100, slotPerfMs: 10_100, deadlinePerfMs: 10_145, contactPerfMs: 10_090, startPerfMs: expect.closeTo(10_112, 6) });
    expect(log[2]).toMatchObject({ miss: "expired", slotMs: 1200, slotPerfMs: 10_200, deadlinePerfMs: 10_245, contactPerfMs: 10_190, startPerfMs: expect.closeTo(10_300, 6) });
    // The fields the tap had before are as they were.
    expect(log[0]).toMatchObject({ startAt: 1.01, ...tap });
    // Each entry, played or missed, gives its frame's lead, which is not lateness: the rig judges
    // startPerfMs - frameLeadMs - slotPerfMs (R132, R135).
    expect(log.map((entry) => entry.frameLeadMs)).toEqual([expect.closeTo(10, 6), expect.closeTo(12, 6), expect.closeTo(10.2, 6)]);
  });

  it("counts a clock epoch each time its context runs again after not running, never while it runs on (R114)", async () => {
    expect(plannerClockEpoch(), "before the first gesture").toBe(0);
    armPlannerSound();
    const armed = plannerClockEpoch();
    expect(plannerClockEpoch(), "running on").toBe(armed);
    context.state = "suspended";
    wakePlannerSound();
    expect(plannerClockEpoch(), "suspended").toBe(armed);
    context.finishResume(0.004);
    await flushPromises();
    expect(plannerClockEpoch(), "running again").toBe(armed + 1);
    expect(plannerClockEpoch()).toBe(armed + 1);
  });

  it("starts a new clock epoch with each context it makes, whose clock starts again at 0", () => {
    expect(plannerClockEpoch(), "before the first gesture").toBe(0);
    armPlannerSound();
    expect(plannerClockEpoch(), "a new context, made running").toBe(1);
  });

  it("logs each batch anchored again on the tap, with its reason, with ?soundtap=1 (R114)", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    logSetDownReanchor({ reanchor: "resumed", behindMs: 0 });
    logSetDownReanchor({ reanchor: "behind", behindMs: 300 });
    logSetDownReanchor({ reanchor: "suspended", behindMs: 12 });
    expect(window.__venSoundTap?.reanchors).toEqual([
      { reanchor: "resumed", behindMs: 0 },
      { reanchor: "behind", behindMs: 300 },
      { reanchor: "suspended", behindMs: 12 },
    ]);
  });

  it("drops the waiting set-downs when the device refuses to resume, and logs each as a miss", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    context.state = "suspended";
    const batch = beginSetDownBatch(2);
    expect(batch?.play(voice({ startAt: 1.011 }))).toBe(true);
    expect(batch?.play(voice({ startAt: 1.1 }))).toBe(true);
    context.failResume();
    await flushPromises();
    expect(context.started).toHaveLength(0);
    expect(window.__venSoundTap?.log.map((entry) => entry.miss)).toEqual(["resume-rejected", "resume-rejected"]);
    // Nothing started, and a clock that never ran gives no start time to log (N4).
    expect(window.__venSoundTap?.log.map((entry) => entry.startPerfMs)).toEqual([undefined, undefined]);
  });
});

// ---------------------------------------------------------------------------
// Lateness as heard (R132, ruling (i)): a voice's lateness is its committed
// start on the page's clock, less its frame's lead (the wait for its contact
// frame to be shown, never more than that frame's present delay), less its
// slot. A voice handed over early carries a lead much longer than its frame's,
// so its play time says nothing of when it will start. The review's models: a
// table and five chairs, contacts 12 ms apart, slots 95 ms apart, renders ready
// at contact, as the driver schedules them; every voice either starts within
// 45 ms of its slot, its frame's lead excluded, or is dropped.
// ---------------------------------------------------------------------------

describe("a set handed over early in the limiter's warm-up (R132)", () => {
  /** The frame's lead the driver gives every voice: a 60 fps frame's wait less 10 ms of output latency. */
  const FRAME_LEAD_MS = 1000 / 60 - 10;
  const CONTACTS_MS = [0, 12, 24, 36, 48, 60];
  const GAP_MS = 95;

  interface Scheduled {
    readonly slotPerfMs: number;
    readonly playMs: number;
    readonly voice: SetDownVoice;
  }

  /**
   * The set as the driver hands it over (startFor): voice k is slotted at the
   * first contact + 95 ms x k, and played at its contact, or `lateMs[k]` after
   * its slot when its render answers late; a late voice moves the batch's
   * later voices as much later (R116). `clockAt` gives the context's clock at a
   * page time while it runs; on a stopped clock (null) every voice is anchored
   * at its play (R117).
   */
  function schedule(firstMs: number, clockAt: ((pageMs: number) => number) | null, lateMs: readonly (number | undefined)[] = []): Scheduled[] {
    let shiftMs = 0;
    // In the order they are handed over: a late render's voice after the chairs played before it answered.
    const plays = CONTACTS_MS.map((contactMs, k) => {
      const slotPerfMs = firstMs + GAP_MS * k;
      const late = lateMs[k];
      return { slotPerfMs, playMs: late === undefined ? firstMs + contactMs : slotPerfMs + late };
    }).sort((a, b) => a.playMs - b.playMs);
    return plays.map(({ slotPerfMs, playMs }) => {
      const clock = clockAt === null ? context.currentTime : clockAt(playMs);
      const aheadMs = clockAt === null ? slotPerfMs - playMs : slotPerfMs + shiftMs - playMs;
      if (aheadMs < 0) shiftMs -= aheadMs;
      const startAt = clock + (FRAME_LEAD_MS + Math.max(0, aheadMs)) / 1000;
      return { slotPerfMs, playMs, voice: voice({ startAt, frameLeadMs: FRAME_LEAD_MS, deadlinePerfMs: slotPerfMs + 45 }) };
    });
  }

  /** Plays the set on a running context whose clock reads `clock0` at the first contact. */
  function playRunning(clock0: number, lateMs: readonly (number | undefined)[] = []): void {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.currentTime = clock0;
    armPlannerSound();
    const clockAt = (pageMs: number): number => clock0 + (pageMs - 10_000) / 1000;
    const batch = beginSetDownBatch(6);
    for (const scheduled of schedule(10_000, clockAt, lateMs)) {
      nowMs = scheduled.playMs;
      context.currentTime = clockAt(nowMs);
      expect(batch?.play(scheduled.voice)).toBe(true);
    }
  }

  /** Every voice the tap logs as played started within 45 ms of its slot, its frame's lead excluded. */
  function expectNoneLate(): void {
    const log = window.__venSoundTap?.log ?? [];
    expect(log).toHaveLength(6);
    for (const [k, entry] of log.entries()) {
      if (entry.miss !== undefined) continue;
      const lateMs = (entry.startPerfMs ?? Number.NaN) - FRAME_LEAD_MS - (entry.slotPerfMs ?? Number.NaN);
      expect(lateMs, `voice ${String(k)} heard after its slot`).toBeLessThanOrEqual(45 + 1e-6);
    }
  }

  it.each([0.1, 0.18])("never starts a voice of a set whose first contact comes at clock %f s more than 45 ms after its slot", (clock0) => {
    playRunning(clock0);
    expectNoneLate();
  });

  it("holds a set whose first contact comes at clock 0.22 s 30 ms, inside the window, and plays every voice", () => {
    playRunning(0.22);
    expectNoneLate();
    expect(context.started).toHaveLength(6);
  });

  it("counts a late voice's move of the batch (R116) with the warm-up: a first contact at clock 0.20 s, the table's render 40 ms late", () => {
    playRunning(0.2, [40]);
    expectNoneLate();
  });

  it("never starts a voice of a set late when its context was made suspended and resumes 30 ms after the first contact", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.state = "suspended";
    context.currentTime = 0;
    armPlannerSound();
    const batch = beginSetDownBatch(6);
    const resumeMs = 10_030;
    const frozen = schedule(10_000, null).filter((scheduled) => scheduled.playMs <= resumeMs);
    for (const scheduled of frozen) {
      nowMs = scheduled.playMs;
      expect(batch?.play(scheduled.voice)).toBe(true);
    }
    nowMs = resumeMs;
    context.finishResume(0.004);
    await flushPromises();
    // After the resume the clock runs, and the driver anchors the batch again at it (R114).
    const clockAt = (pageMs: number): number => 0.004 + (pageMs - resumeMs) / 1000;
    for (const scheduled of schedule(10_000, clockAt).filter((later) => later.playMs > resumeMs)) {
      nowMs = scheduled.playMs;
      context.currentTime = clockAt(nowMs);
      expect(batch?.play(scheduled.voice)).toBe(true);
    }
    expectNoneLate();
  });
});

// ---------------------------------------------------------------------------
// The limiter's warm-up, voice by voice (R140, revising R63): each voice is
// held to its own aim or 0.25 s on the context's clock, whichever is later, or
// R113's stagger after a voice of its batch that started (R142), and dropped
// if that would start it more than 45 ms after its slot, its frame's lead
// excluded (R132). A voice aimed after the warm-up plays at its aim, however
// early in it its batch began, and no two voices of a batch start together.
// ---------------------------------------------------------------------------

describe("the limiter's warm-up, voice by voice (R140, R142)", () => {
  const FRAME_LEAD_MS = 4.7;

  /** A cascade's voices, each handed over at its slot on a running clock reading `clock0` at the first slot; their aims, starts and misses. */
  function cascade(clock0: number, gapsMs: readonly number[]): { readonly aims: number[]; readonly starts: number[]; readonly misses: (string | undefined)[] } {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.currentTime = clock0;
    armPlannerSound();
    const batch = beginSetDownBatch(gapsMs.length + 1);
    let slotMs = 10_000;
    const aims: number[] = [];
    for (let k = 0; k <= gapsMs.length; k += 1) {
      if (k > 0) slotMs += gapsMs[k - 1] ?? 0;
      nowMs = slotMs;
      context.currentTime = clock0 + (slotMs - 10_000) / 1000;
      aims.push(context.currentTime + FRAME_LEAD_MS / 1000);
      expect(batch?.play(voice({ startAt: context.currentTime + FRAME_LEAD_MS / 1000, frameLeadMs: FRAME_LEAD_MS, deadlinePerfMs: slotMs + 45 }))).toBe(true);
    }
    return {
      aims,
      starts: context.started.map((source) => source.startedAt ?? Number.NaN),
      misses: (window.__venSoundTap?.log ?? []).map((entry) => entry.miss),
    };
  }

  it("holds at most one voice of a cascade, its gaps 85 ms at the least, so no two start together, wherever its first contact falls in the warm-up", () => {
    for (let clock0 = 0; clock0 <= 0.3; clock0 += 0.005) {
      __resetPlannerSoundForTests();
      context = new FakeContext();
      nowMs = 10_000;
      const { starts } = cascade(clock0, [85, 85, 85, 85, 85, 85, 85]);
      const held = starts.filter((start) => start === PLANNER_LIMITER_WARMUP_SECONDS);
      expect(held.length, `first contact at clock ${clock0.toFixed(3)}`).toBeLessThanOrEqual(1);
      for (let k = 1; k < starts.length; k += 1) {
        expect((starts[k] ?? 0) - (starts[k - 1] ?? 0), `gap ${String(k)} at clock ${clock0.toFixed(3)}`).toBeGreaterThanOrEqual(0.04 - 1e-9);
      }
    }
  });

  /** A fresh context and page, for a sweep. */
  function freshPage(): void {
    __resetPlannerSoundForTests();
    context = new FakeContext();
    nowMs = 10_000;
  }

  it("never moves a cascade's voice for the stagger: each starts at its own aim or 0.25 s, as the hold alone would start it (R142)", () => {
    for (const gapsMs of [[85, 85, 85, 85, 85, 85, 85], [92, 87, 100, 108, 89, 85, 102], [110, 110, 110]]) {
      for (let clock0 = 0; clock0 <= 0.3; clock0 += 0.005) {
        freshPage();
        const { aims, misses } = cascade(clock0, gapsMs);
        const log = window.__venSoundTap?.log ?? [];
        aims.forEach((aim, k) => {
          const label = `voice ${String(k + 1)} of ${gapsMs.join("/")} at clock ${clock0.toFixed(3)}`;
          const held = Math.max(aim, PLANNER_LIMITER_WARMUP_SECONDS);
          // Its start is held - aim + its lead after the end of its render (R164 (4)): past 45 ms, it is dropped.
          if (held - aim > 0.045 - FRAME_LEAD_MS / 1000 + 1e-9) {
            expect(misses[k], label).toBe("warm-up");
          } else {
            expect(misses[k], label).toBeUndefined();
            expect(log[k]?.startAt, label).toBeCloseTo(held, 12);
          }
        });
      }
    }
  });

  /**
   * A set under four handed over at its slots, R113's stagger apart, on a
   * running clock reading `clock0` at the first; each voice has its own
   * frame lead, `leadsMs` (a render's onset differs from piece to piece).
   */
  function set(clock0: number, leadsMs: readonly number[]): void {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.currentTime = clock0;
    armPlannerSound();
    const batch = beginSetDownBatch(leadsMs.length);
    leadsMs.forEach((leadMs, k) => {
      nowMs = 10_000 + SET_STAGGER * 1000 * k;
      context.currentTime = clock0 + SET_STAGGER * k;
      expect(batch?.play(voice({ startAt: context.currentTime + leadMs / 1000, frameLeadMs: leadMs, deadlinePerfMs: nowMs + 45 }))).toBe(true);
    });
  }

  /**
   * The voices that start are R113's stagger apart at the least, each within 45 ms of the end of the render that
   * drew its piece, its frame's lead counted (R164 (4)); the rest are warm-up misses.
   */
  function expectSpacedInStep(label: string): void {
    const log = window.__venSoundTap?.log ?? [];
    const started = log.filter((entry) => entry.miss === undefined);
    for (const entry of started) {
      expect((entry.startPerfMs ?? Number.NaN) - (entry.slotPerfMs ?? Number.NaN), label).toBeLessThanOrEqual(45 + 1e-6);
    }
    const starts = started.map((entry) => entry.startAt).sort((a, b) => a - b);
    for (let k = 1; k < starts.length; k += 1) {
      expect((starts[k] ?? 0) - (starts[k - 1] ?? 0), label).toBeGreaterThanOrEqual(SET_STAGGER - 1e-6);
    }
    expect(log.filter((entry) => entry.miss !== undefined).map((entry) => entry.miss), label).toEqual(log.filter((entry) => entry.miss !== undefined).map(() => "warm-up"));
  }

  it("keeps a set's 12 ms gaps through the hold when its three voices are aimed in the 40.3 ms before 0.25 s, their 4.7 ms frame lead counted: none start together (R142, R164)", () => {
    // Aimed at 0.2099-0.2307 s, 0.2219-0.2427 s and 0.2339-0.2547 s: each held as long as the first, 40.1 ms at the
    // most, so each starts 44.8 ms at the most after the end of its render, its 4.7 ms lead counted (R164 (4)).
    for (let clock0 = 0.2052; clock0 < 0.226; clock0 += 0.001) {
      freshPage();
      set(clock0, [4.7, 4.7, 4.7]);
      const label = `first contact at clock ${clock0.toFixed(4)}`;
      expect((window.__venSoundTap?.log ?? []).map((entry) => entry.miss), label).toEqual([undefined, undefined, undefined]);
      [0.25, 0.262, 0.274].forEach((start, k) => { expect(context.started[k]?.startedAt, label).toBeCloseTo(start, 9); });
      expectSpacedInStep(label);
    }
  });

  it("drops the voices of a set the stagger would start more than 45 ms after their slots, and starts none together: renders whose onsets come later, wherever the set falls in the warm-up (R142)", () => {
    for (let clock0 = 0.15; clock0 <= 0.26; clock0 += 0.001) {
      freshPage();
      set(clock0, [10, 6, 2]);
      expectSpacedInStep(`first contact at clock ${clock0.toFixed(3)}`);
    }
    // At clock 0.196 s: drawn at 0.196, 0.208 and 0.220 s on the context's clock, aimed 0.206, 0.214 and 0.222 s. The
    // first, held to 0.25 s, would start 54 ms after the end of its render, its 10 ms lead counted (R164 (4)), and is
    // dropped; the second starts at 0.25 s and the third the stagger after it, each 42 ms after its render's end.
    freshPage();
    set(0.196, [10, 6, 2]);
    expect((window.__venSoundTap?.log ?? []).map((entry) => entry.miss)).toEqual(["warm-up", undefined, undefined]);
    expect(context.started.map((source) => source.startedAt)).toEqual([0.25, expect.closeTo(0.262, 9)]);
  });

  it("drops the voices of one render the stagger would start past their one deadline, held by the warm-up: of four drawn at clock 0.22 s, two start (R173, R142)", () => {
    // One render drew four pieces at page time 10,000 ms: their voices are slotted 0, 12, 24 and 36 ms after its end,
    // each with a 4.7 ms frame lead, and share its deadline, 10,045 ms (R173). Held to 0.25 s, the first starts 30 ms
    // after the render's end and the second the stagger after it, 42 ms; the stagger would start the third and fourth
    // at 0.274 s, 54 ms after, past the deadline: they are dropped, "warm-up" misses, never started together.
    freshPage();
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.currentTime = 0.22;
    armPlannerSound();
    const batch = beginSetDownBatch(4);
    for (let k = 0; k < 4; k += 1) {
      expect(batch?.play(voice({ startAt: 0.22 + SET_STAGGER * k + FRAME_LEAD_MS / 1000, frameLeadMs: FRAME_LEAD_MS, deadlinePerfMs: 10_045 }))).toBe(true);
    }
    const log = window.__venSoundTap?.log ?? [];
    expect(log.map((entry) => entry.miss)).toEqual([undefined, undefined, "warm-up", "warm-up"]);
    expect(context.started.map((source) => source.startedAt)).toEqual([0.25, expect.closeTo(0.262, 9)]);
    expect(log.map((entry) => entry.startPerfMs)).toEqual([expect.closeTo(10_030, 6), expect.closeTo(10_042, 6), expect.closeTo(10_054, 6), expect.closeTo(10_054, 6)]);
  });

  it("starts the later voices of a Lay out pressed as the page's first gesture at their own aims, holding or dropping the early ones", () => {
    const { starts, misses } = cascade(0.15, [92, 87, 100, 108, 89, 85, 102]);
    // Aimed at 0.1547 (held 95 ms: dropped) and 0.2467 (held 3 ms), then after the warm-up.
    expect(misses).toEqual(["warm-up", undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
    expect(starts[0]).toBe(PLANNER_LIMITER_WARMUP_SECONDS);
    const aims = [0.2467, 0.3337, 0.4337, 0.5417, 0.6307, 0.7157, 0.8177];
    aims.forEach((aim, k) => { expect(starts[k], `voice ${String(k + 1)}`).toBeCloseTo(k === 0 ? 0.25 : aim, 9); });
  });

  it("starts the later voices of a set placed as the page's first gesture at their own aims: a table and five chairs, first contact at clock 0.10 s", () => {
    const { starts, misses } = cascade(0.1, [95, 95, 95, 95, 95]);
    // Aimed at 0.1047 and 0.1997: held 145 and 50 ms, so dropped; the rest after the warm-up.
    expect(misses).toEqual(["warm-up", "warm-up", undefined, undefined, undefined, undefined]);
    [0.2947, 0.3897, 0.4847, 0.5797].forEach((aim, k) => { expect(starts[k]).toBeCloseTo(aim, 9); });
  });

  it("starts the later voices of a touch's first gesture at their own aims: the context made suspended at the press, resumed at the release", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    context.state = "suspended";
    context.currentTime = 0;
    armPlannerSound();
    // The release arms again: the resume settles with the clock at 0.
    armPlannerSound();
    context.finishResume();
    await flushPromises();
    // A Lay out lands, its first contact 83 ms after the release, its voices 95 ms apart.
    const batch = beginSetDownBatch(5);
    for (let k = 0; k < 5; k += 1) {
      nowMs = 10_083 + 95 * k;
      context.currentTime = (nowMs - 10_000) / 1000;
      expect(batch?.play(voice({ startAt: context.currentTime + FRAME_LEAD_MS / 1000, frameLeadMs: FRAME_LEAD_MS, deadlinePerfMs: nowMs + 45 }))).toBe(true);
    }
    // Aimed at 0.0877 and 0.1827 s (held 162 and 67 ms: dropped), then 0.2777, 0.3727 and 0.4677 s.
    expect((window.__venSoundTap?.log ?? []).map((entry) => entry.miss)).toEqual(["warm-up", "warm-up", undefined, undefined, undefined]);
    [0.2777, 0.3727, 0.4677].forEach((aim, k) => { expect(context.started[k]?.startedAt).toBeCloseTo(aim, 9); });
  });
});

describe("a voice handed over after later voices of its batch (R142's third reading, R156)", () => {
  it("starts at its own aim when no voice that started is within 12 ms of it, spaced from every started voice, not only the last", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    // A warm clock: page 10,000 ms is clock 2 s. The set's later voices were handed over first, as variants rendered ahead
    // can be; the first voice's exact render is handed over at its slot, aimed 4.7 ms on.
    const clockAt = (pageMs: number): number => 2 + (pageMs - 10_000) / 1000;
    nowMs = 9_980;
    context.currentTime = clockAt(nowMs);
    armPlannerSound();
    const batch = beginSetDownBatch(3);
    const hand = (pageMs: number, startAt: number, slotMs: number, frameLeadMs: number): void => {
      nowMs = pageMs;
      context.currentTime = clockAt(pageMs);
      expect(batch?.play(voice({ startAt, frameLeadMs, deadlinePerfMs: slotMs + 45 }))).toBe(true);
    };
    hand(9_980, 2.04, 10_040, 0);
    hand(9_990, 2.08, 10_080, 0);
    hand(10_000, 2.0047, 10_000, 4.7);
    expect((window.__venSoundTap?.log ?? []).map((entry) => entry.miss)).toEqual([undefined, undefined, undefined]);
    expect(context.started.map((source) => source.startedAt)).toEqual([2.04, 2.08, 2.0047]);
  });
});

describe("a voice handed over while a suspension is still settling (R152)", () => {
  it("is not scheduled on the clock about to stop: it waits for the suspension, then the resume, and is judged there", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let settleSuspend: () => void = () => undefined;
    context.suspend = (): Promise<void> => new Promise((resolve) => {
      settleSuspend = () => {
        context.state = "suspended";
        resolve();
      };
    });
    armPlannerSound();
    // The 20 s rule asks for the suspension; Safari and Firefox read "running" until it settles.
    vi.advanceTimersByTime(PLANNER_SOUND_SILENCE_SUSPEND_MS);
    expect(context.state).toBe("running");
    const batch = beginSetDownBatch(1);
    expect(batch?.play(voice({ startAt: context.currentTime + 0.02 }))).toBe(true);
    expect(context.started, "nothing is scheduled on a clock about to stop").toHaveLength(0);
    settleSuspend();
    await flushPromises();
    expect(context.resumes, "resumed only once the suspension has settled").toBe(1);
    nowMs += 10;
    context.finishResume();
    await flushPromises();
    const log = window.__venSoundTap?.log ?? [];
    expect(log.map((entry) => entry.miss)).toEqual([undefined]);
    expect(context.started).toHaveLength(1);
    expect((log[0]?.startPerfMs ?? Number.NaN) - (log[0]?.frameLeadMs ?? Number.NaN) - (log[0]?.slotPerfMs ?? Number.NaN)).toBeLessThanOrEqual(45);
  });
});

describe("the rings when the context is suspended (R153)", () => {
  it("lets the room's tail ring out under Off before suspending, so no ring frozen by the suspension plays at the next On", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    armPlannerSound();
    // A 0.5 s tail.
    expect(setPlannerRoomTail(stereo(48000, 5, 24_000), "grand-hall/empty")).toBe(true);
    expect(beginSetDownBatch(1)?.play(voice())).toBe(true);
    const [sounding] = context.started;
    setPlannerSoundMode("off");
    vi.advanceTimersByTime(80);
    expect(sounding?.stopped, "every sound stops once the master has faded").toBe(true);
    expect(context.state, "the tail rings out under the silent master").toBe("running");
    vi.advanceTimersByTime(499);
    expect(context.state).toBe("running");
    vi.advanceTimersByTime(1);
    expect(context.state).toBe("suspended");
  });

  it("is silent at its output once Off's 30 ms fade is over, while the room's tail still rings in the graph: the fade is after the convolvers, and only the suspension waits for the ring (R171 limit (b))", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    armPlannerSound();
    // A 0.5 s tail, ringing from a voice that has played.
    expect(setPlannerRoomTail(stereo(48000, 5, 24_000), "grand-hall/empty")).toBe(true);
    expect(beginSetDownBatch(1)?.play(voice())).toBe(true);
    const ring = context.convolvers.find((convolver) => convolver.buffer?.length === 24_000);
    if (ring === undefined) throw new Error("no room tail");
    const output = context.gains.find((gain) => gain.connections.some((node) => node instanceof FakeCompressor));
    if (output === undefined) throw new Error("no output gain before the limiter");
    // Every way from the ring to the speakers passes the output gain: it is after the convolvers.
    const paths = (node: unknown, seen: readonly unknown[]): unknown[][] => {
      if (node === context.destination) return [[...seen, node]];
      if (!(node instanceof FakeNode) || seen.includes(node)) return [];
      return node.connections.flatMap((next) => paths(next, [...seen, node]));
    };
    const toSpeakers = paths(ring, []);
    expect(toSpeakers.length, "the ring reaches the speakers").toBeGreaterThan(0);
    for (const path of toSpeakers) expect(path, "through the output gain").toContain(output);
    const offAt = context.currentTime;
    setPlannerSoundMode("off");
    const silentBy = offAt + PLANNER_SOUND_MUTE_FADE_SECONDS;
    expect(PLANNER_SOUND_MUTE_FADE_SECONDS, "Off's fade is short").toBeCloseTo(0.03, 9);
    // Through the ring, until the suspension: the output's last move is a ramp to 0, over by Off + 30 ms.
    let elapsedMs = 0;
    for (const ms of [0, 80, 579]) {
      vi.advanceTimersByTime(ms - elapsedMs);
      elapsedMs = ms;
      const label = `${String(ms)} ms after Off`;
      expect(output.gain.events[output.gain.events.length - 1], label).toEqual({ kind: "ramp", value: 0, at: expect.closeTo(silentBy, 9) });
      expect(output.gain.events.filter((event) => event.at > silentBy + 1e-9), label).toEqual([]);
      expect(context.state, `${label}: the ring is still in the graph`).toBe("running");
      expect(ring.disconnections, label).toEqual([]);
    }
    vi.advanceTimersByTime(1);
    expect(context.state, "the suspension waited for the ring").toBe("suspended");
  });

  it("lets the rings die before the planner-leaving suspension, and a return before then keeps the context running", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = renderHook(() => { usePlannerSoundArming(); });
    window.dispatchEvent(new Event("pointerdown"));
    expect(setPlannerRoomTail(stereo(48000, 5, 24_000), "grand-hall/empty")).toBe(true);
    expect(beginSetDownBatch(1)?.play(voice())).toBe(true);
    const [sounding] = context.started;
    first.unmount();
    expect(sounding?.stopped, "every sound stops as the planner is left").toBe(true);
    expect(context.state).toBe("running");
    vi.advanceTimersByTime(500);
    expect(context.state).toBe("suspended");
    // Back again, and left again: a return before the rings have died keeps the context running.
    const second = renderHook(() => { usePlannerSoundArming(); });
    window.dispatchEvent(new Event("pointerdown"));
    context.finishResume();
    await flushPromises();
    expect(context.state).toBe("running");
    second.unmount();
    const third = renderHook(() => { usePlannerSoundArming(); });
    vi.advanceTimersByTime(500);
    expect(context.state, "back in the planner").toBe("running");
    third.unmount();
  });
});

describe("a voice waiting for its context (R155)", () => {
  it("is dropped, and its render let go, once it can no longer be heard by its deadline, though the resume never settles", async () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    context.state = "suspended";
    armPlannerSound();
    const batch = beginSetDownBatch(1);
    expect(batch?.play(voice({ startAt: context.currentTime + 0.0047, frameLeadMs: 4.7, deadlinePerfMs: 10_045 }))).toBe(true);
    // Its deadline, 10,045 ms, its frame's lead not added (R164 (4)): until then it could still be heard in time.
    nowMs = 10_044;
    vi.advanceTimersByTime(44);
    expect(window.__venSoundTap?.log ?? []).toEqual([]);
    nowMs = 10_046;
    vi.advanceTimersByTime(2);
    const log = window.__venSoundTap?.log ?? [];
    expect(log.map((entry) => entry.miss)).toEqual(["expired"]);
    expect(log[0]?.startPerfMs, "it never had a start").toBeUndefined();
    context.finishResume();
    await flushPromises();
    expect(context.started, "nothing plays at the resume").toHaveLength(0);
    expect(window.__venSoundTap?.log, "logged once").toHaveLength(1);
  });
});

describe("sounds scheduled when the context is suspended (R133)", () => {
  it.each(["sound turned Off", "the planner left"] as const)("stops a set-down scheduled 0.5 s ahead when the context is suspended by %s, so it never plays at the next resume", async (why) => {
    vi.useFakeTimers();
    const hook = renderHook(() => { usePlannerSoundArming(); });
    window.dispatchEvent(new Event("pointerdown"));
    expect(beginSetDownBatch(1)?.play(voice({ startAt: context.currentTime + 0.5 }))).toBe(true);
    const [scheduled] = context.started;
    expect(scheduled?.stopped).toBe(false);
    if (why === "sound turned Off") {
      setPlannerSoundMode("off");
      vi.advanceTimersByTime(100);
    } else {
      hook.unmount();
    }
    expect(context.state).toBe("suspended");
    expect(scheduled?.stopped, "stopped before the context is suspended").toBe(true);
    if (why === "sound turned Off") setPlannerSoundMode("quiet");
    else armPlannerSound();
    context.finishResume();
    await flushPromises();
    expect(context.started, "nothing more starts after the resume").toHaveLength(1);
    if (why === "sound turned Off") hook.unmount();
  });

  it("lets a set-down that ended go, and stops only those not yet ended", () => {
    vi.useFakeTimers();
    armPlannerSound();
    const batch = beginSetDownBatch(2);
    batch?.play(voice({ startAt: context.currentTime }));
    nowMs += 50;
    batch?.play(voice({ startAt: context.currentTime + 0.5 }));
    const [ended, ahead] = context.started;
    ended?.onended?.();
    setPlannerSoundMode("off");
    vi.advanceTimersByTime(100);
    expect(ended?.stopped).toBe(false);
    expect(ahead?.stopped).toBe(true);
  });
});

describe("a set-down stopped before it began (R174)", () => {
  it("marks on the tap a voice Off stopped before it began, and not one already started", () => {
    // The timers alone: the page's clock stays the test's own.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const batch = beginSetDownBatch(2);
    expect(batch?.play(voice({ startAt: context.currentTime }))).toBe(true);
    nowMs += 50;
    expect(batch?.play(voice({ startAt: context.currentTime + 0.5 }))).toBe(true);
    // The first has begun; the second is still 0.45 s ahead when Off comes.
    context.currentTime += 0.05;
    nowMs += 10;
    setPlannerSoundMode("off");
    vi.advanceTimersByTime(100);
    expect(context.started.map((source) => source.stopped)).toEqual([true, true]);
    const log = window.__venSoundTap?.log ?? [];
    expect(log).toHaveLength(2);
    expect(log[0]?.stoppedBeforeStartPerfMs, "begun: it played").toBeUndefined();
    expect(log[1]?.stoppedBeforeStartPerfMs, "stopped before it began").toBe(nowMs);
  });
});

describe("a set-down stopped before it began gives back its charge (R148, R174)", () => {
  it("takes back the charge of a voice stopped before it began: eight scheduled ahead within a second, then Off and On, and a voice in the same second plays", async () => {
    // The timers alone: the page's clock stays the test's own.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const batch = beginSetDownBatch(8);
    for (let k = 0; k < 8; k += 1) expect(batch?.play(voice({ startAt: context.currentTime + 0.5 + k * 0.02 }))).toBe(true);
    expect(context.started).toHaveLength(8);
    setPlannerSoundMode("off");
    vi.advanceTimersByTime(100);
    expect(context.started.every((source) => source.stopped), "none of the eight began").toBe(true);
    nowMs += 200;
    setPlannerSoundMode("quiet");
    context.finishResume();
    await flushPromises();
    const later = beginSetDownBatch(1);
    expect(later, "admitted: the eight never started").not.toBeNull();
    expect(later?.play(voice({ startAt: context.currentTime + 0.1 }))).toBe(true);
    context.finishResume();
    await flushPromises();
    expect(context.started, "it started").toHaveLength(9);
    expect((window.__venSoundTap?.log ?? []).filter((entry) => entry.miss !== undefined), "none too many").toEqual([]);
  });
});

describe("a long session's fatigue (R26, N2)", () => {
  it("counts only the set-downs that start: 25 dropped ones leave the next at full level", () => {
    armPlannerSound();
    for (let miss = 0; miss < 25; miss += 1) {
      nowMs += 1000;
      // Its slot passed 145 ms ago: dropped as expired.
      expect(beginSetDownBatch(1)?.play(voice({ startAt: context.currentTime, frameLeadMs: 0, deadlinePerfMs: nowMs - 100 }))).toBe(true);
    }
    expect(context.started).toHaveLength(0);
    nowMs += 1000;
    expect(beginSetDownBatch(1)?.play(voice({ levelDb: 0 }))).toBe(true);
    const [played] = context.started;
    if (played === undefined) throw new Error("nothing started");
    expect(levelDbOf(played)).toBeCloseTo(0, 9);
  });
});

/**
 * Checks a fade's automation never steps (R147): every value it is set to is
 * the level its curve had reached at that moment, from `initial`.
 */
function expectNoStep(param: FakeParam, initial: number, label: string): void {
  let curve = { from: initial, to: initial, start: Number.NEGATIVE_INFINITY, end: Number.NEGATIVE_INFINITY };
  const at = (time: number): number => {
    if (time >= curve.end) return curve.to;
    if (time <= curve.start) return curve.from;
    return curve.from + ((curve.to - curve.from) * (time - curve.start)) / (curve.end - curve.start);
  };
  let last = Number.NEGATIVE_INFINITY;
  for (const event of param.events) {
    if (event.kind === "cancel") continue;
    if (event.kind === "set") {
      expect(event.value, `${label}: set at ${String(event.at)}`).toBeCloseTo(at(event.at), 9);
      curve = { from: event.value, to: event.value, start: event.at, end: event.at };
    } else {
      curve = { from: at(last), to: event.value, start: last, end: event.at };
    }
    last = event.at;
  }
}

describe("the room's tail", () => {
  it("is refused before the first gesture", () => {
    expect(setPlannerRoomTail(stereo(48000, 1), "grand-hall/empty")).toBe(false);
    expect(reusePlannerRoomTail("grand-hall/empty")).toBe(false);
    expect(context.convolvers).toHaveLength(0);
  });

  it("goes on its own convolver, faded in from silence and cross-faded over 0.1 s, the old one fed no more once its fade is over (R62, R147)", () => {
    vi.useFakeTimers();
    armPlannerSound();
    expect(context.convolvers, "arming builds no convolver: the hall's impulse comes from the Worker (R147)").toHaveLength(0);
    const first = stereo(48000, 5, 128);
    context.currentTime = 2;
    expect(setPlannerRoomTail(first, "grand-hall/empty")).toBe(true);
    const firstConvolver = context.convolvers[0];
    expect(firstConvolver?.normalize).toBe(false);
    expect(firstConvolver?.buffer?.numberOfChannels).toBe(2);
    expect(firstConvolver?.buffer?.getChannelData(0)).toEqual(first.left);
    expect(firstConvolver?.buffer?.getChannelData(1)).toEqual(first.right);
    const firstFade = fadeAfter(firstConvolver);
    expect(firstFade.gain.events.map((event) => [event.kind, event.value]), "the first tail fades in, never steps in").toEqual([["cancel", Number.NaN], ["set", 0], ["ramp", 1]]);
    expect(firstFade.connections).toContain(master());
    const roomBus = feeding(firstConvolver);

    context.currentTime = 3;
    expect(setPlannerRoomTail(stereo(48000, 6, 128), "saloon/empty")).toBe(true);
    const secondConvolver = context.convolvers[1];
    expect(roomBus.connections).toContain(secondConvolver);
    const secondFade = fadeAfter(secondConvolver);
    expect(secondFade.connections).toContain(master());
    expect(PLANNER_ROOM_CROSSFADE_SECONDS).toBe(0.1);
    expect(PLANNER_ROOM_RELEASE_SECONDS).toBe(0.15);
    const secondRamp = secondFade.gain.events.filter((event) => event.kind !== "cancel");
    expect(secondRamp.map((event) => [event.kind, event.value])).toEqual([["set", 0], ["ramp", 1]]);
    expect(secondRamp[0]?.at).toBe(3);
    expect(secondRamp[1]?.at).toBeCloseTo(3.1, 12);
    const firstOut = firstFade.gain.events.filter((event) => event.kind === "ramp").at(-1);
    expect(firstOut?.value).toBe(0);
    expect(firstOut?.at).toBeCloseTo(3.1, 12);

    vi.advanceTimersByTime(149);
    expect(roomBus.disconnections).toEqual([]);
    context.currentTime = 3.15;
    vi.advanceTimersByTime(1);
    expect(roomBus.disconnections, "the room bus feeds it no more").toEqual([firstConvolver]);
    expect(firstConvolver?.disconnections, "kept built, to play again").toEqual([]);
    expect(firstFade.disconnections).toEqual([]);
    expect(secondConvolver?.disconnections).toEqual([]);
  });

  it("waits for the context's clock to pass the fade before it stops feeding the old tail", () => {
    vi.useFakeTimers();
    armPlannerSound();
    context.currentTime = 2;
    setPlannerRoomTail(stereo(48000, 5, 128), "grand-hall/empty");
    const firstConvolver = context.convolvers[0];
    const roomBus = feeding(firstConvolver);
    context.currentTime = 3;
    setPlannerRoomTail(stereo(48000, 6, 128), "saloon/empty");
    // The page's 150 ms pass while the audio clock has moved 50 ms: the fade is not over on the clock that plays it.
    context.currentTime = 3.05;
    vi.advanceTimersByTime(150);
    expect(roomBus.disconnections).toEqual([]);
    context.currentTime = 3.1;
    vi.advanceTimersByTime(50);
    expect(roomBus.disconnections).toEqual([firstConvolver]);
  });

  it("plays a tail it built before again under its key, with no new convolver, faded from where it stands (R147)", () => {
    vi.useFakeTimers();
    armPlannerSound();
    context.currentTime = 2;
    expect(setPlannerRoomTail(stereo(48000, 5, 128), "grand-hall/a")).toBe(true);
    context.currentTime = 3;
    expect(setPlannerRoomTail(stereo(48000, 6, 128), "grand-hall/b")).toBe(true);
    context.currentTime = 3.2;
    vi.advanceTimersByTime(200);
    const [a, b] = context.convolvers;
    const roomBus = feeding(a);
    expect(roomBus.disconnections).toEqual([a]);
    context.currentTime = 4;
    expect(reusePlannerRoomTail("grand-hall/a")).toBe(true);
    expect(context.convolvers, "no convolver built").toHaveLength(2);
    expect(roomBus.connections.filter((node) => node === a), "fed again").toHaveLength(2);
    expect(fadeAfter(a).gain.events.at(-1)).toMatchObject({ kind: "ramp", value: 1 });
    expect(fadeAfter(b).gain.events.at(-1)).toMatchObject({ kind: "ramp", value: 0 });
    // The same key put again builds nothing either.
    context.currentTime = 5;
    expect(setPlannerRoomTail(stereo(48000, 6, 128), "grand-hall/b")).toBe(true);
    expect(context.convolvers).toHaveLength(2);
    expect(reusePlannerRoomTail("grand-hall/never")).toBe(false);
    expectNoStep(fadeAfter(a).gain, 0, "a");
    expectNoStep(fadeAfter(b).gain, 0, "b");
  });

  it("keeps three tails built and lets go of the least recently played, disconnecting it (R147)", () => {
    vi.useFakeTimers();
    armPlannerSound();
    for (const [index, key] of ["a", "b", "c", "d"].entries()) {
      context.currentTime = 2 + index;
      expect(setPlannerRoomTail(stereo(48000, 5 + index, 128), key)).toBe(true);
      context.currentTime = 2.5 + index;
      vi.advanceTimersByTime(500);
    }
    const [a, b] = context.convolvers;
    expect(a?.disconnections, "the oldest is let go").toEqual(["all"]);
    expect(fadeAfter(a).disconnections).toEqual(["all"]);
    expect(b?.disconnections).toEqual([]);
    expect(reusePlannerRoomTail("a")).toBe(false);
    expect(reusePlannerRoomTail("b")).toBe(true);
  });

  it("never steps a fade, even when a swap comes in the middle of another's cross-fade (R147)", () => {
    vi.useFakeTimers();
    armPlannerSound();
    context.currentTime = 2;
    setPlannerRoomTail(stereo(48000, 5, 128), "a");
    context.currentTime = 3;
    setPlannerRoomTail(stereo(48000, 6, 128), "b");
    // Half-way through b's fade in: b goes out from 0.5, c comes in.
    context.currentTime = 3.05;
    setPlannerRoomTail(stereo(48000, 7, 128), "c");
    context.currentTime = 3.08;
    clearPlannerRoomTail();
    context.currentTime = 3.12;
    expect(reusePlannerRoomTail("b")).toBe(true);
    const [a, b, c] = context.convolvers;
    const out = fadeAfter(b).gain.events.find((event) => event.kind === "set" && event.at === 3.05);
    expect(out?.value, "b leaves from where its fade in stood").toBeCloseTo(0.5, 9);
    for (const [label, convolver] of [["a", a], ["b", b], ["c", c]] as const) expectNoStep(fadeAfter(convolver).gain, 0, label);
  });

  it("swaps the tail at once while the context is suspended, with no fade or timer on its stopped clock", () => {
    vi.useFakeTimers();
    armPlannerSound();
    context.state = "suspended";
    expect(setPlannerRoomTail(stereo(48000, 5, 128), "grand-hall/empty")).toBe(true);
    const firstConvolver = context.convolvers[0];
    const firstFade = fadeAfter(firstConvolver);
    const roomBus = feeding(firstConvolver);
    expect(firstFade.gain.value).toBe(1);
    // Arming keeps the 20 s silence timer (R119); the swap adds none.
    const timers = vi.getTimerCount();
    expect(setPlannerRoomTail(stereo(48000, 6, 128), "saloon/empty")).toBe(true);
    const secondFade = fadeAfter(context.convolvers[1]);
    expect(secondFade.gain.value, "the new tail is in at once").toBe(1);
    expect(secondFade.gain.events.filter((event) => event.kind !== "cancel"), "no ramp on a stopped clock").toEqual([]);
    expect(firstFade.gain.value).toBe(0);
    expect(roomBus.disconnections, "the old tail is fed no more at once").toEqual([firstConvolver]);
    expect(vi.getTimerCount(), "no release timer").toBe(timers);
  });

  it("takes the tail off the bus, fading it out over the cross-fade, so the room is dry until the next tail, which fades in", () => {
    vi.useFakeTimers();
    expect(() => { clearPlannerRoomTail(); }, "nothing to clear before the first gesture").not.toThrow();
    armPlannerSound();
    clearPlannerRoomTail();
    expect(context.convolvers, "no tail yet: nothing to clear").toHaveLength(0);
    context.currentTime = 3;
    expect(setPlannerRoomTail(stereo(48000, 5, 128), "grand-hall/empty")).toBe(true);
    const firstConvolver = context.convolvers[0];
    const firstFade = fadeAfter(firstConvolver);
    const roomBus = feeding(firstConvolver);
    context.currentTime = 4;
    clearPlannerRoomTail();
    const ramp = firstFade.gain.events.filter((event) => event.kind === "ramp");
    expect(ramp.map((event) => event.value)).toEqual([1, 0]);
    expect(ramp[1]?.at).toBeCloseTo(4 + PLANNER_ROOM_CROSSFADE_SECONDS, 12);
    context.currentTime = 4.2;
    vi.advanceTimersByTime(PLANNER_ROOM_RELEASE_SECONDS * 1000);
    expect(roomBus.disconnections).toEqual([firstConvolver]);
    expect(setPlannerRoomTail(stereo(48000, 6, 128), "saloon/empty")).toBe(true);
    const secondFade = fadeAfter(context.convolvers[1]);
    expect(secondFade.gain.events.filter((event) => event.kind !== "cancel").map((event) => [event.kind, event.value])).toEqual([["set", 0], ["ramp", 1]]);
  });

  it("takes the tail off at once while the context is suspended", () => {
    vi.useFakeTimers();
    armPlannerSound();
    expect(setPlannerRoomTail(stereo(48000, 5, 128), "grand-hall/empty")).toBe(true);
    const firstConvolver = context.convolvers[0];
    const roomBus = feeding(firstConvolver);
    context.state = "suspended";
    // Arming keeps the 20 s silence timer (R119); taking the tail off adds none.
    const timers = vi.getTimerCount();
    clearPlannerRoomTail();
    expect(roomBus.disconnections).toEqual([firstConvolver]);
    expect(vi.getTimerCount(), "no release timer on a stopped clock").toBe(timers);
  });

  it("refuses a tail at another rate than the context's and keeps the one it has", () => {
    armPlannerSound();
    expect(setPlannerRoomTail(stereo(48000, 5), "grand-hall/empty")).toBe(true);
    const kept = context.convolvers[0];
    const events = fadeAfter(kept).gain.events.length;
    expect(setPlannerRoomTail(stereo(44100, 6), "grand-hall/dressed")).toBe(false);
    expect(context.convolvers).toHaveLength(1);
    expect(fadeAfter(kept).gain.events, "no fade begins").toHaveLength(events);
    expect(kept?.disconnections).toEqual([]);
  });
});

describe("the palette's hall (R147)", () => {
  it("is wanted at the context's rate after arming, until the Worker's impulse is put behind the hall bus, faded in", () => {
    expect(plannerHallWanted(), "nothing before the first gesture").toBeNull();
    expect(setPlannerHallImpulse(new Float32Array(480).fill(0.01), 48000)).toBe(false);
    armPlannerSound();
    expect(context.convolvers, "arming renders no hall impulse on the main thread").toHaveLength(0);
    expect(plannerHallWanted()).toBe(48000);
    expect(setPlannerHallImpulse(new Float32Array(480).fill(0.01), 44100), "another rate").toBe(false);
    expect(setPlannerHallImpulse(new Float32Array(0), 48000), "no samples").toBe(false);
    context.currentTime = 2;
    const impulse = Float32Array.from({ length: 480 }, (_, i) => Math.sin(i) / 10);
    expect(setPlannerHallImpulse(impulse, 48000)).toBe(true);
    const [hall] = context.convolvers;
    expect(hall?.normalize).toBe(false);
    expect(hall?.buffer?.numberOfChannels).toBe(1);
    expect(hall?.buffer?.getChannelData(0)).toEqual(impulse);
    const wet = fadeAfter(hall);
    expect(wet.connections).toContain(master());
    expect(wet.gain.events.map((event) => [event.kind, event.value])).toEqual([["set", 0], ["ramp", expect.closeTo(dbToGain(-14), 9)]]);
    expectNoStep(wet.gain, 0, "the hall's wet");
    expect(plannerHallWanted(), "the hall has its impulse").toBeNull();
    expect(setPlannerHallImpulse(impulse, 48000), "only once").toBe(false);
    expect(context.convolvers).toHaveLength(1);
  });
});

describe("the clock, arming and the tap", () => {
  it("reports no clock before arming, then the output's latency, else the base latency, else 0, and the rate", () => {
    expect(plannerAudioClock()).toBeNull();
    armPlannerSound();
    context.currentTime = 4.5;
    expect(plannerAudioClock()).toEqual({ currentTime: 4.5, outputLatency: 0.012, sampleRate: 48000, running: true });
    context.outputLatency = 0;
    expect(plannerAudioClock()?.outputLatency).toBe(0.005);
    context.outputLatency = undefined;
    expect(plannerAudioClock()?.outputLatency, "a browser without outputLatency").toBe(0.005);
    context.baseLatency = Number.NaN;
    expect(plannerAudioClock()?.outputLatency).toBe(0);
  });

  it("reports whether its context is running, so a set-down is never timed on a stopped clock (R117)", () => {
    armPlannerSound();
    expect(plannerAudioClock()?.running).toBe(true);
    context.state = "suspended";
    expect(plannerAudioClock()?.running).toBe(false);
    context.state = "interrupted";
    expect(plannerAudioClock()?.running, "Safari's interrupted").toBe(false);
    context.state = "running";
    expect(plannerAudioClock()?.running).toBe(true);
  });

  it("tells its listeners the context's rate once, when the context is made", () => {
    context = new FakeContext(44100);
    const heard: number[] = [];
    const stop = subscribePlannerSoundArmed((sampleRate) => { heard.push(sampleRate); });
    try {
      armPlannerSound();
      armPlannerSound();
      expect(heard).toEqual([44100]);
    } finally {
      stop();
    }
  });

  it("tells a listener added after arming the rate at once, in the subscribe call", () => {
    context = new FakeContext(44100);
    armPlannerSound();
    const heard: number[] = [];
    const stop = subscribePlannerSoundArmed((sampleRate) => { heard.push(sampleRate); });
    expect(heard, "synchronously, before subscribe returns").toEqual([44100]);
    armPlannerSound();
    expect(heard, "once").toEqual([44100]);
    stop();
  });

  it("tells an unsubscribed listener nothing", () => {
    const heard: number[] = [];
    const stop = subscribePlannerSoundArmed((sampleRate) => { heard.push(sampleRate); });
    stop();
    armPlannerSound();
    expect(heard).toEqual([]);
  });

  describe("a listener that throws (R86, as the landings' listeners)", () => {
    const failure = new Error("a listener failed");

    it("is reported, not thrown, when it hears the rate in the subscribe call, and its caller still gets the unsubscribe", () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      armPlannerSound();
      let stop: unknown = null;
      expect(() => { stop = subscribePlannerSoundArmed(() => { throw failure; }); }).not.toThrow();
      expect(typeof stop).toBe("function");
      expect(reportError).toHaveBeenCalledOnce();
      expect(reportError).toHaveBeenCalledWith(failure);
      if (typeof stop === "function") stop();
    });

    it("is reported, not thrown, when the first gesture makes the context: the listeners after it hear the rate, and arming finishes", () => {
      const reportError = vi.fn();
      vi.stubGlobal("reportError", reportError);
      context.state = "suspended";
      const heard: number[] = [];
      const stopThrowing = subscribePlannerSoundArmed(() => { throw failure; });
      const stop = subscribePlannerSoundArmed((sampleRate) => { heard.push(sampleRate); });
      try {
        expect(armPlannerSound()).toBe(true);
        expect(heard).toEqual([48000]);
        expect(reportError).toHaveBeenCalledOnce();
        expect(reportError).toHaveBeenCalledWith(failure);
        expect(context.resumes, "arming went on to resume the context").toBe(1);
        expect(plannerAudioClock()).not.toBeNull();
      } finally {
        stopThrowing();
        stop();
      }
    });

    it("throws the error again on a microtask where the page has no reportError", () => {
      armPlannerSound();
      const queued: (() => void)[] = [];
      vi.stubGlobal("reportError", undefined);
      vi.stubGlobal("queueMicrotask", (task: () => void) => { queued.push(task); });
      let stop: () => void = () => {};
      try {
        stop = subscribePlannerSoundArmed(() => { throw failure; });
      } finally {
        vi.unstubAllGlobals();
      }
      stop();
      expect(queued).toHaveLength(1);
      const [rethrow] = queued;
      expect(() => { rethrow?.(); }).toThrow(failure);
    });
  });

  it("forgets every listener when the tests reset it", () => {
    const heard: number[] = [];
    subscribePlannerSoundArmed((sampleRate) => { heard.push(sampleRate); });
    __resetPlannerSoundForTests();
    armPlannerSound();
    expect(heard).toEqual([]);
  });

  it("resumes the context on arming in any state but running, Safari's interrupted too", () => {
    context.state = "interrupted";
    expect(armPlannerSound()).toBe(true);
    expect(context.resumes, "made interrupted").toBe(1);
    context.finishResume();
    armPlannerSound();
    expect(context.resumes, "running: nothing to resume").toBe(1);
    // A call takes the audio; the next gesture brings it back.
    context.state = "interrupted";
    armPlannerSound();
    expect(context.resumes).toBe(2);
  });

  it("asks for the ambient audio session where the browser has one", () => {
    const session = { type: "auto" };
    Object.defineProperty(navigator, "audioSession", { value: session, configurable: true });
    try {
      expect(armPlannerSound()).toBe(true);
      expect(session.type).toBe("ambient");
    } finally {
      Reflect.deleteProperty(navigator, "audioSession");
    }
  });

  it("arms where the browser has no audio session", () => {
    expect("audioSession" in navigator).toBe(false);
    expect(armPlannerSound()).toBe(true);
  });

  it("keeps a tap of every voice played with ?soundtap=1", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const tap = window.__venSoundTap;
    expect(tap).toBeDefined();
    expect(context.streams).toHaveLength(1);
    expect(master().connections).toContain(context.streams[0]);
    expect(typeof tap?.record).toBe("function");
    const batch = beginSetDownBatch(2);
    batch?.play(voice({ startAt: 1.1, directGain: 0.5, tap: { slug: "chiavari-chair", surface: "oak-floor", rtMid: 2.1, contactMs: 83.3, slotMs: 1083.3, contactPerfMs: 10_000 } }));
    batch?.play(voice({ startAt: 1.2 }));
    expect(tap?.log).toHaveLength(2);
    expect(tap?.log[0]).toMatchObject({ startAt: 1.1, levelDb: 0, directGain: 0.5, send: 0.8, slug: "chiavari-chair", surface: "oak-floor", rtMid: 2.1, contactMs: 83.3 });
    expect(tap?.log[1]).toMatchObject({ startAt: 1.2 });
  });

  it("logs how the scene played each voice, and every landing it dropped, with ?soundtap=1 (R78, R80, R87, R89)", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const tap = window.__venSoundTap;
    expect(tap?.drops).toEqual([]);
    const batch = beginSetDownBatch(1);
    batch?.play(voice({ tap: { slug: "chiavari-chair", surface: "oak-floor", rtMid: 2.1, contactMs: 1016.7, played: "late", workMs: 31.5, slotMs: 1000, contactPerfMs: 10_000 } }));
    expect(tap?.log[0]).toMatchObject({ played: "late", workMs: 31.5, contactMs: 1016.7 });
    logSetDownDrop({ drop: "not-loaded" });
    logSetDownDrop({ drop: "too-late", slug: "chiavari-chair", contactMs: 1033.3, workMs: 61 });
    expect(tap?.drops).toEqual([{ drop: "not-loaded" }, { drop: "too-late", slug: "chiavari-chair", contactMs: 1033.3, workMs: 61 }]);
    expect(tap?.log, "a dropped landing is never a played voice").toHaveLength(1);
  });

  it("logs each voice's render onset and the output's latency, with ?soundtap=1, so R80's window can be checked from the tap", () => {
    window.history.replaceState(null, "", "/plan/stub?soundtap=1");
    armPlannerSound();
    const batch = beginSetDownBatch(2);
    batch?.play(voice({ render: { ...stereo(48000, 1), onsetSeconds: 0.004 }, tap: { slug: "chiavari-chair", surface: "oak-floor", rtMid: 2.1, contactMs: 83.3, slotMs: 1083.3, contactPerfMs: 10_000 } }));
    expect(window.__venSoundTap?.log[0]).toMatchObject({ onsetSeconds: 0.004, outputLatency: 0.012 });
    context.outputLatency = undefined;
    batch?.play(voice({ render: { ...stereo(48000, 1), onsetSeconds: 0.03 } }));
    expect(window.__venSoundTap?.log[1], "no output latency: the base latency, as the clock reads it").toMatchObject({ onsetSeconds: 0.03, outputLatency: 0.005 });
  });

  it("drops nothing on the floor without the flag: a dropped landing is simply not logged", () => {
    window.history.replaceState(null, "", "/plan/stub");
    expect(() => { logSetDownDrop({ drop: "gone" }); }).not.toThrow();
    armPlannerSound();
    expect(() => { logSetDownDrop({ drop: "undone" }); }).not.toThrow();
    expect(window.__venSoundTap).toBeUndefined();
  });

  it("has no tap without the flag", () => {
    window.history.replaceState(null, "", "/plan/stub");
    armPlannerSound();
    expect(window.__venSoundTap).toBeUndefined();
    expect(context.streams).toHaveLength(0);
  });
});

import { describe, expect, it, vi } from "vitest";
import { computeBoundingBox, roomGeometries } from "../../../data/room-geometries.js";
import { SET_DOWN_BODIES, bodyFor } from "../bodies.js";
import { earlyReflections, reflectionRoomFor, type Reflection } from "../reflections.js";
import { referenceDinner, roomState } from "../room-acoustics.js";
import { renderSetDown, type SetDownInput } from "../render.js";
import { ROOM_ACOUSTICS, isRoomSlug } from "../rooms.js";
import { SURFACES, surfaceResponse, type SurfaceKind } from "../surfaces.js";
import { renderRoomTail, tailOnsetSeconds } from "../tail.js";
import { runSetDownJob, type SetDownJobResult } from "../worker-jobs.js";
import {
  SET_DOWN_RATES_HZ,
  isSetDownAnswer,
  isSetDownBatchEnvelope,
  isSetDownDrop,
  isSetDownJob,
  isSetDownMessage,
  refusalOf,
  resultJobId,
  setDownAnswerProblem,
  setDownBatchProblem,
  setDownJobProblem,
  setDownMessageProblem,
  setDownResultProblem,
  sharedClockMs,
  type EveryOf,
  type SetDownDropReason,
  type SetDownPriority,
  type SetDownHallAnswer,
  type SetDownHallJob,
  type SetDownRenderAnswer,
  type SetDownRenderJob,
  type SetDownTailAnswer,
  type SetDownTailJob,
} from "../worker-protocol.js";
import { renderHallImpulse } from "../../planner-sound-render.js";
import { inputFor, sameSamples } from "./set-down-kit.js";

// ---------------------------------------------------------------------------
// The set-down Worker's work, run in Node exactly as the Worker runs it
// (ruling R48): one job in, one answer out, with the two channel buffers to
// transfer. Each job is passed through structuredClone first, as postMessage
// passes it, so what is rendered is what the Worker would receive.
// ---------------------------------------------------------------------------

/**
 * How the mocked engine lays its channels out: as the engine does (each its own whole buffer), as views into the
 * middle of one larger buffer, or as two views on one whole buffer.
 */
type Layout = "own" | "subarray" | "one-buffer";

/** Lets a test make the engine throw, as an allocation that fails on a phone would, or lay its channels out otherwise. */
const engine = vi.hoisted(() => {
  const state: { fail: boolean; layout: Layout } = { fail: false, layout: "own" };
  return state;
});

vi.mock("../render.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../render.js")>();
  return {
    ...real,
    renderSetDown: (input: SetDownInput) => {
      if (engine.fail) throw new RangeError("Array buffer allocation failed");
      const rendered = real.renderSetDown(input);
      const n = rendered.left.length;
      if (engine.layout === "subarray") {
        const padded = new Float32Array(2 * n + 8);
        padded.set(rendered.left, 4);
        padded.set(rendered.right, n + 6);
        return { ...rendered, left: padded.subarray(4, 4 + n), right: padded.subarray(n + 6, 2 * n + 6) };
      }
      if (engine.layout === "one-buffer") {
        const shared = rendered.left.slice().buffer;
        return { ...rendered, left: new Float32Array(shared), right: new Float32Array(shared) };
      }
      return rendered;
    },
  };
});

// The hall impulse is rendered by planner-sound-render.ts: the same switches reach it. "subarray" makes it a view into
// the middle of a larger buffer; the engine failing makes it throw.
vi.mock("../../planner-sound-render.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../planner-sound-render.js")>();
  return {
    ...real,
    renderHallImpulse: (sampleRate?: number, seconds?: number) => {
      if (engine.fail) throw new RangeError("Array buffer allocation failed");
      const impulse = real.renderHallImpulse(sampleRate, seconds);
      if (engine.layout !== "subarray") return impulse;
      const padded = new Float32Array(impulse.length + 8);
      padded.set(impulse, 4);
      return padded.subarray(4, 4 + impulse.length);
    },
  };
});

const SR = 48000;

/** The Grand Hall's early reflections for a source 2 m off its centre and a listener 1.6 m up near it (render-figures.test.ts's cost case). */
function grandHallReflections(): readonly Reflection[] {
  const geometry = roomGeometries["Grand Hall"];
  if (geometry === undefined) throw new Error("no Grand Hall geometry");
  const box = computeBoundingBox(geometry.wallPolygon);
  const centre = { x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2 };
  return earlyReflections(
    reflectionRoomFor(ROOM_ACOUSTICS["grand-hall"], geometry),
    { x: centre.x + 2, y: 0, z: centre.z + 1 },
    { position: { x: centre.x - 1, y: 1.6, z: centre.z - 1 }, right: { x: 1, y: 0, z: 0 } },
  );
}

function chiavariJob(id = 3): SetDownRenderJob {
  const reflections = grandHallReflections();
  return { kind: "render", id, key: "chiavari-chair|oak", priority: "exact", cls: null, input: inputFor("chiavari-chair", "oak-boards-joists", { seed: 7, reflections, sampleRate: SR }) };
}

function grandHallTailJob(id = 5): SetDownTailJob {
  const room = ROOM_ACOUSTICS["grand-hall"];
  return {
    kind: "tail",
    id,
    key: "grand-hall|dinner",
    rt: roomState(room, referenceDinner("grand-hall")).rt,
    sampleRate: SR,
    seed: 7,
    onsetSeconds: tailOnsetSeconds(room),
  };
}

function hallJob(id = 12, sampleRate = SR): SetDownHallJob {
  return { kind: "hall", id, key: "palette-hall", sampleRate };
}

/** The job as the Worker receives it: through the structured clone postMessage makes. */
function inWorker(job: unknown): SetDownJobResult {
  return runSetDownJob(structuredClone(job));
}

function renderAnswer(result: SetDownJobResult): SetDownRenderAnswer {
  const { answer } = result;
  if (answer.kind !== "render" || !answer.ok) throw new Error(`expected a rendered set-down, got ${JSON.stringify(answer)}`);
  return answer;
}

function tailAnswer(result: SetDownJobResult): SetDownTailAnswer {
  const { answer } = result;
  if (answer.kind !== "tail" || !answer.ok) throw new Error(`expected a rendered tail, got ${JSON.stringify(answer)}`);
  return answer;
}

function hallAnswer(result: SetDownJobResult): SetDownHallAnswer {
  const { answer } = result;
  if (answer.kind !== "hall" || !answer.ok) throw new Error(`expected a rendered hall impulse, got ${JSON.stringify(answer)}`);
  return answer;
}

describe("runSetDownJob renders what the engine renders", () => {
  it("renders a Chiavari on the Grand Hall's oak, with its 18 reflections, seed 7 at 48 kHz, bytewise as renderSetDown does", () => {
    const job = chiavariJob();
    expect(job.input.reflections).toHaveLength(18);
    const expected = renderSetDown(job.input);

    const result = inWorker(job);
    const answer = renderAnswer(result);

    expect(answer.id).toBe(3);
    expect(sameSamples(new Float32Array(answer.left), expected.left)).toBe(true);
    expect(sameSamples(new Float32Array(answer.right), expected.right)).toBe(true);
    expect(answer.sampleRate).toBe(SR);
    expect(answer.peakDb).toBe(expected.peakDb);
    expect(answer.onsetSeconds).toBe(expected.onsetSeconds);
    expect(answer.limitDb).toBe(expected.limitDb);
    expect(Number.isFinite(answer.workMs) && answer.workMs >= 0).toBe(true);
  });

  it("renders a room's tail bytewise as renderRoomTail does: the Grand Hall laid for dinner, seed 7 at 48 kHz", () => {
    const job = grandHallTailJob();
    const expected = renderRoomTail(job.rt, { sampleRate: job.sampleRate, seed: job.seed, onsetSeconds: job.onsetSeconds });

    const answer = tailAnswer(inWorker(job));

    expect(answer.id).toBe(5);
    expect(sameSamples(new Float32Array(answer.left), expected.left)).toBe(true);
    expect(sameSamples(new Float32Array(answer.right), expected.right)).toBe(true);
    expect(answer.sampleRate).toBe(SR);
    expect(Number.isFinite(answer.workMs) && answer.workMs >= 0).toBe(true);
  });

  it("hands both channels' own buffers over to transfer, and the transfer moves them without a copy", () => {
    for (const job of [chiavariJob(), grandHallTailJob()]) {
      const result = inWorker(job);
      const { answer, transfer } = result;
      if (!answer.ok) throw new Error(answer.error);
      if (answer.kind === "hall") throw new Error("expected two channels, got a hall impulse");
      expect(transfer).toHaveLength(2);
      expect(transfer[0]).toBe(answer.left);
      expect(transfer[1]).toBe(answer.right);
      expect(answer.left).not.toBe(answer.right);
      const bytes = answer.left.byteLength;
      expect(bytes).toBeGreaterThan(0);
      expect(answer.right.byteLength).toBe(bytes);

      // Posting with this transfer list moves both buffers: the sender's are detached, the receiver's hold the samples.
      const sentLeft = new Float32Array(answer.left).slice();
      const received = structuredClone(answer, { transfer });
      expect(answer.left.byteLength).toBe(0);
      expect(answer.right.byteLength).toBe(0);
      expect(received.left.byteLength).toBe(bytes);
      expect(sameSamples(new Float32Array(received.left), sentLeft)).toBe(true);
    }
  });

  it("copies a channel that is a view into part of a larger buffer, so only its own samples are transferred", () => {
    const job = chiavariJob();
    const expected = renderSetDown(job.input);
    engine.layout = "subarray";
    try {
      const { answer, transfer } = inWorker(job);
      if (!answer.ok) throw new Error(answer.error);
      if (answer.kind === "hall") throw new Error("expected two channels, got a hall impulse");
      expect(answer.left.byteLength).toBe(expected.left.byteLength);
      expect(answer.right.byteLength).toBe(expected.right.byteLength);
      expect(sameSamples(new Float32Array(answer.left), expected.left)).toBe(true);
      expect(sameSamples(new Float32Array(answer.right), expected.right)).toBe(true);
      expect(answer.left).not.toBe(answer.right);
      expect(() => structuredClone(answer, { transfer })).not.toThrow();
    } finally {
      engine.layout = "own";
    }
  });

  it("copies the second of two channels on one buffer, so the transfer names each buffer once", () => {
    const job = chiavariJob();
    const expected = renderSetDown(job.input);
    engine.layout = "one-buffer";
    try {
      const { answer, transfer } = inWorker(job);
      if (!answer.ok) throw new Error(answer.error);
      if (answer.kind === "hall") throw new Error("expected two channels, got a hall impulse");
      expect(answer.left).not.toBe(answer.right);
      expect(sameSamples(new Float32Array(answer.left), expected.left)).toBe(true);
      expect(sameSamples(new Float32Array(answer.right), expected.left)).toBe(true);
      // A buffer named twice in a transfer list is refused (DataCloneError).
      expect(() => structuredClone(answer, { transfer })).not.toThrow();
      expect(() => structuredClone(answer, { transfer: [answer.left, answer.left] })).toThrow();
    } finally {
      engine.layout = "own";
    }
  });

  it("answers a 44.1 kHz tail and a 96 kHz render at their own rates", () => {
    const tail = { ...grandHallTailJob(), sampleRate: 44100 };
    expect(tailAnswer(inWorker(tail)).sampleRate).toBe(44100);
    const job = chiavariJob();
    const render = { ...job, input: { ...job.input, sampleRate: 96000 } };
    const answer = renderAnswer(inWorker(render));
    expect(answer.sampleRate).toBe(96000);
    expect(sameSamples(new Float32Array(answer.left), renderSetDown(render.input).left)).toBe(true);
  });
});

describe("runSetDownJob renders the palette's hall impulse (R147)", () => {
  it("renders what renderHallImpulse renders on the main thread today, sample for sample, at 48 kHz", () => {
    const expected = renderHallImpulse(SR);
    expect(expected).toHaveLength(Math.ceil(1.2 * SR));

    const answer = hallAnswer(inWorker(hallJob()));

    expect(answer.kind).toBe("hall");
    expect(answer.id).toBe(12);
    expect(answer.sampleRate).toBe(SR);
    expect(answer.samples.byteLength).toBe(expected.byteLength);
    expect(sameSamples(new Float32Array(answer.samples), expected)).toBe(true);
    expect(Number.isFinite(answer.workMs) && answer.workMs >= 0).toBe(true);
  });

  it("answers at the rate asked, 44.1 and 96 kHz, each as long as renderHallImpulse makes it", () => {
    for (const sampleRate of [44100, 96000]) {
      const answer = hallAnswer(inWorker(hallJob(13, sampleRate)));
      expect(answer.sampleRate).toBe(sampleRate);
      expect(answer.samples.byteLength).toBe(Math.ceil(1.2 * sampleRate) * Float32Array.BYTES_PER_ELEMENT);
      expect(sameSamples(new Float32Array(answer.samples), renderHallImpulse(sampleRate))).toBe(true);
    }
  });

  it("hands the samples' own buffer over to transfer, and the transfer moves it without a copy", () => {
    const { answer, transfer } = inWorker(hallJob());
    if (!answer.ok || answer.kind !== "hall") throw new Error("expected a hall impulse");
    expect(transfer).toHaveLength(1);
    expect(transfer[0]).toBe(answer.samples);
    const bytes = answer.samples.byteLength;
    expect(bytes).toBeGreaterThan(0);

    // Posting with this transfer list moves the buffer: the sender's is detached, the receiver's holds the samples.
    const sent = new Float32Array(answer.samples).slice();
    const received = structuredClone(answer, { transfer });
    expect(answer.samples.byteLength).toBe(0);
    expect(received.samples.byteLength).toBe(bytes);
    expect(sameSamples(new Float32Array(received.samples), sent)).toBe(true);
  });

  it("copies samples that are a view into part of a larger buffer, so only its own samples are transferred", () => {
    const expected = renderHallImpulse(SR);
    engine.layout = "subarray";
    try {
      const { answer, transfer } = inWorker(hallJob());
      if (!answer.ok || answer.kind !== "hall") throw new Error("expected a hall impulse");
      expect(answer.samples.byteLength).toBe(expected.byteLength);
      expect(sameSamples(new Float32Array(answer.samples), expected)).toBe(true);
      expect(transfer).toEqual([answer.samples]);
      expect(() => structuredClone(answer, { transfer })).not.toThrow();
    } finally {
      engine.layout = "own";
    }
  });
});

describe("the hall job and its answer in the protocol", () => {
  it("takes a hall job at the lowest, a usual and the highest rate", () => {
    for (const sampleRate of [SET_DOWN_RATES_HZ.lowest, 44100, 48000, 96000, SET_DOWN_RATES_HZ.highest]) {
      expect(setDownJobProblem(hallJob(1, sampleRate))).toBeNull();
    }
  });

  it("names the first field at fault in a hall job", () => {
    const cases: readonly (readonly [unknown, RegExp])[] = [
      [{ ...hallJob(), id: 1.5 }, /job\.id/],
      [{ ...hallJob(), key: 7 }, /job\.key/],
      [{ kind: "hall", id: 4, sampleRate: SR }, /job\.key/],
      [{ ...hallJob(), sampleRate: Number.NaN }, /job\.sampleRate/],
      [{ ...hallJob(), sampleRate: "fast" }, /job\.sampleRate/],
      [{ ...hallJob(), sampleRate: SET_DOWN_RATES_HZ.lowest - 1 }, /job\.sampleRate/],
      [{ ...hallJob(), sampleRate: 1e9 }, /job\.sampleRate/],
    ];
    for (const [value, field] of cases) {
      expect(setDownJobProblem(value)).toMatch(field);
      expect(isSetDownJob(value)).toBe(false);
    }
  });

  it("names the three kinds when the kind is none of them", () => {
    expect(setDownJobProblem({ kind: "chime", id: 1, key: "x" })).toMatch(/"render", "tail" or "hall"/);
    expect(setDownAnswerProblem({ kind: "chime", id: 1, ok: true })).toMatch(/"render", "tail" or "hall"/);
  });

  it("takes a hall answer, and names the first field at fault in one that is not sound", () => {
    const sound: SetDownHallAnswer = { kind: "hall", id: 3, ok: true, samples: new Float32Array(8).buffer, sampleRate: SR, workMs: 4.5 };
    expect(setDownAnswerProblem(sound)).toBeNull();
    expect(isSetDownAnswer(sound)).toBe(true);
    const cases: readonly (readonly [unknown, RegExp])[] = [
      [{ ...sound, id: 0.5 }, /answer\.id/],
      [{ ...sound, samples: new Float32Array(8) }, /answer\.samples/],
      [{ ...sound, samples: undefined }, /answer\.samples/],
      [{ ...sound, sampleRate: 100 }, /answer\.sampleRate/],
      [{ ...sound, workMs: Number.NaN }, /answer\.workMs/],
    ];
    for (const [value, field] of cases) {
      expect(setDownAnswerProblem(value)).toMatch(field);
      expect(isSetDownAnswer(value)).toBe(false);
    }
  });

  it("takes a refusal that names a hall job, so the client reads it as the Worker's refusal", () => {
    const refusal = { kind: "hall", id: 3, ok: false, error: "job.sampleRate is not a sample rate" };
    expect(setDownAnswerProblem(refusal)).toBeNull();
    expect(isSetDownAnswer(refusal)).toBe(true);
  });
});

describe("the queue's messages in the protocol (R144, A2)", () => {
  it("takes a render's priority and its class, a class only as a string or null, and names either at fault", () => {
    for (const fields of [{ priority: "exact", cls: null }, { priority: "ahead", cls: "chair" }, { priority: "ahead", cls: null }]) {
      expect(setDownJobProblem({ ...chiavariJob(), ...fields })).toBeNull();
    }
    expect(setDownJobProblem({ ...chiavariJob(), priority: "soon" })).toMatch(/job\.priority is not "exact" or "ahead"/);
    expect(setDownJobProblem({ ...chiavariJob(), priority: undefined })).toMatch(/job\.priority/);
    expect(setDownJobProblem({ ...chiavariJob(), cls: 7 })).toMatch(/job\.cls/);
    expect(setDownJobProblem({ kind: "render", id: 1, key: "x", input: chiavariJob().input })).toMatch(/job\.priority/);
  });

  it("takes a cancel, a deadline and an acknowledgement from the client, and names the field at fault in each", () => {
    const sound = [
      { kind: "cancel", ids: [1, 2] },
      { kind: "cancel", ids: [] },
      { kind: "deadline", ids: [3], atEpochMs: 1_765_000_000_000.25 },
      { kind: "ack", seq: 4 },
      chiavariJob(),
      grandHallTailJob(),
      hallJob(),
    ];
    for (const message of sound) {
      expect(setDownMessageProblem(message)).toBeNull();
      expect(isSetDownMessage(message)).toBe(true);
    }
    const cases: readonly (readonly [unknown, RegExp])[] = [
      [null, /the message is not an object/],
      [{ kind: "chime" }, /message\.kind is not "render", "tail", "hall", "cancel", "deadline" or "ack"/],
      [{ kind: "cancel", ids: [1.5] }, /message\.ids\[0\]/],
      [{ kind: "cancel" }, /message\.ids/],
      [{ kind: "deadline", ids: [1], atEpochMs: Number.POSITIVE_INFINITY }, /message\.atEpochMs/],
      [{ kind: "deadline", ids: "1", atEpochMs: 5 }, /message\.ids/],
      [{ kind: "ack", seq: "1" }, /message\.seq/],
      [{ ...chiavariJob(), cls: false }, /job\.cls/],
    ];
    for (const [value, field] of cases) {
      expect(setDownMessageProblem(value)).toMatch(field);
      expect(isSetDownMessage(value)).toBe(false);
    }
  });

  it("takes a batch whose results are any list, so each result is read on its own, and names what is wrong with one that is not", () => {
    expect(setDownBatchProblem({ kind: "batch", seq: 1, results: [] })).toBeNull();
    expect(isSetDownBatchEnvelope({ kind: "batch", seq: 2, results: ["anything", null] })).toBe(true);
    const cases: readonly (readonly [unknown, RegExp])[] = [
      ["rendered", /not an object/],
      [{ kind: "render", id: 1, ok: true }, /message\.kind is not "batch"/],
      [{ kind: "batch", seq: 0.5, results: [] }, /message\.seq/],
      [{ kind: "batch", seq: 1, results: {} }, /message\.results is not a list/],
    ];
    for (const [value, field] of cases) {
      expect(setDownBatchProblem(value)).toMatch(field);
      expect(isSetDownBatchEnvelope(value)).toBe(false);
    }
  });

  it("takes a drop for each reason the queue lets a job go, and an answer as a result, naming the field at fault", () => {
    for (const reason of ["cancelled", "replaced", "expired", "full"]) {
      const drop = { kind: "drop", id: 4, reason };
      expect(setDownResultProblem(drop)).toBeNull();
      expect(isSetDownDrop(drop)).toBe(true);
    }
    expect(setDownResultProblem({ kind: "hall", id: 3, ok: true, samples: new Float32Array(8).buffer, sampleRate: SR, workMs: 4.5 })).toBeNull();
    expect(setDownResultProblem({ kind: "drop", id: 4, reason: "bored" })).toMatch(/drop\.reason/);
    expect(setDownResultProblem({ kind: "drop", id: null, reason: "full" })).toMatch(/drop\.id/);
    expect(setDownResultProblem({ kind: "render", id: 4, ok: true })).toMatch(/answer\.left/);
    expect(isSetDownDrop({ kind: "drop", id: 4, reason: "bored" })).toBe(false);
  });

  it("reads the job a result names by its id, or none, without throwing", () => {
    expect(resultJobId({ kind: "drop", id: 4, reason: "full" })).toBe(4);
    expect(resultJobId({ kind: "render", id: 9, ok: true })).toBe(9);
    for (const value of [null, "rendered", { id: null }, { id: 1.5 }, { id: "4" }, [], { kind: null, id: null, ok: false, error: "x" }]) {
      expect(resultJobId(value)).toBeNull();
    }
  });

  it("refuses by the kind and id a message has, where it has them (refusalOf)", () => {
    expect(refusalOf({ kind: "tail", id: 6 }, "why")).toEqual({ kind: "tail", id: 6, ok: false, error: "why" });
    expect(refusalOf({ kind: "cancel", ids: [1] }, "why")).toEqual({ kind: null, id: null, ok: false, error: "why" });
    expect(refusalOf({ kind: "render", id: 1.5 }, "why")).toEqual({ kind: "render", id: null, ok: false, error: "why" });
    const trap = { get kind(): string { throw new Error("a getter that throws"); }, id: 3 };
    expect(refusalOf(trap, "why")).toEqual({ kind: null, id: null, ok: false, error: "why" });
  });

  it("puts a page-clock time on the clock both threads share: performance.timeOrigin + the time", () => {
    expect(sharedClockMs(0)).toBe(performance.timeOrigin);
    expect(sharedClockMs(1234.5)).toBe(performance.timeOrigin + 1234.5);
  });
});

// The protocol writes its lists of priorities and drop reasons out as literal arguments, so the bundler can drop the
// job validators from the driver (R172). EveryOf ties each list to its type: tsc reads this file, so a list that leaves
// a member out, or names one the type does not have, fails typecheck.
describe("the protocol's written-out lists (R172)", () => {
  it("name every priority and drop reason, and a list that leaves one out or adds one fails typecheck", () => {
    const priorities: EveryOf<SetDownPriority, ["exact", "ahead"]> = ["exact", "ahead"];
    const reasons: EveryOf<SetDownDropReason, ["cancelled", "replaced", "expired", "full"]> = ["cancelled", "replaced", "expired", "full"];
    // @ts-expect-error "ahead" is left out: the list's type is never.
    const short: EveryOf<SetDownPriority, ["exact"]> = ["exact"];
    // @ts-expect-error "soon" is no priority: the list does not satisfy the type.
    const long: EveryOf<SetDownPriority, ["exact", "ahead", "soon"]> = ["exact", "ahead", "soon"];
    expect([short, long].map((list) => list.length)).toEqual([1, 3]);
    for (const priority of priorities) expect(setDownJobProblem({ ...chiavariJob(), priority }), priority).toBeNull();
    for (const reason of reasons) expect(isSetDownDrop({ kind: "drop", id: 1, reason }), reason).toBe(true);
    expect(isSetDownDrop({ kind: "drop", id: 1, reason: "lost" })).toBe(false);
  });
});

describe("runSetDownJob refuses what is malformed, and never throws", () => {
  /** The job's answer, which must be a refusal with no buffers to transfer. */
  function refused(job: unknown): { readonly kind: string | null; readonly id: number | null; readonly error: string } {
    let result: SetDownJobResult | undefined;
    expect(() => { result = runSetDownJob(job); }).not.toThrow();
    if (result === undefined) throw new Error("no answer");
    const { answer, transfer } = result;
    if (answer.ok) throw new Error(`expected a refusal, got an answer for ${String(answer.id)}`);
    expect(transfer).toEqual([]);
    expect(answer.error.length).toBeGreaterThan(0);
    return answer;
  }

  it("refuses an unknown kind, naming it", () => {
    const answer = refused({ kind: "chime", id: 4, key: "x" });
    expect(answer).toMatchObject({ kind: null, id: 4 });
    expect(answer.error).toMatch(/kind/);
  });

  it("refuses a NaN sample rate, for a tail and for a render", () => {
    const tail = refused({ ...grandHallTailJob(6), sampleRate: Number.NaN });
    expect(tail).toMatchObject({ kind: "tail", id: 6 });
    expect(tail.error).toMatch(/job\.sampleRate/);

    const job = chiavariJob(7);
    const render = refused({ ...job, input: { ...job.input, sampleRate: Number.NaN } });
    expect(render).toMatchObject({ kind: "render", id: 7 });
    expect(render.error).toMatch(/job\.input\.sampleRate/);
  });

  it("refuses a rate outside 8 to 384 kHz, so a tail never asks for gigabytes", () => {
    expect(refused({ ...grandHallTailJob(), sampleRate: 1e9 }).error).toMatch(/sampleRate/);
    expect(refused({ ...grandHallTailJob(), sampleRate: SET_DOWN_RATES_HZ.lowest - 1 }).error).toMatch(/sampleRate/);
    expect(isSetDownJob({ ...grandHallTailJob(), sampleRate: SET_DOWN_RATES_HZ.highest })).toBe(true);
  });

  it("refuses a malformed hall job by its kind and id, naming the field at fault, with nothing to transfer", () => {
    const nan = refused({ ...hallJob(14), sampleRate: Number.NaN });
    expect(nan).toMatchObject({ kind: "hall", id: 14 });
    expect(nan.error).toMatch(/job\.sampleRate/);
    expect(refused({ ...hallJob(15), sampleRate: 1e9 })).toMatchObject({ kind: "hall", id: 15 });
    expect(refused({ ...hallJob(16), key: 3 }).error).toMatch(/job\.key/);
    // The client takes this refusal as the Worker's own, not as a malformed message.
    expect(isSetDownAnswer(nan)).toBe(true);
  });

  it("refuses what is not a job at all, with no id to answer to", () => {
    for (const value of [null, undefined, "render", 42, [], [chiavariJob()]]) {
      expect(refused(value)).toMatchObject({ kind: null, id: null });
    }
  });

  it("names the first field at fault, deep in the input", () => {
    const job = chiavariJob(8);
    const cases: readonly (readonly [unknown, RegExp])[] = [
      [{ ...job, id: 1.5 }, /job\.id/],
      [{ ...job, key: 7 }, /job\.key/],
      [{ ...job, input: { ...job.input, surfaces: job.input.surfaces.map((surface, i) => (i === 2 ? { ...surface, kind: "lava" } : surface)) } }, /job\.input\.surfaces\[2\]\.kind/],
      [{ ...job, input: { ...job.input, surfaces: job.input.surfaces.slice(1) } }, /surfaces/],
      [{ ...job, input: { ...job.input, body: { ...job.input.body, parts: [{ kind: "granite", lengthM: 1, thicknessM: 0.1, share: 1 }] } } }, /job\.input\.body\.parts\[0\]\.kind/],
      [{ ...job, input: { ...job.input, body: { ...job.input.body, feet: [{ x: 0, z: Number.POSITIVE_INFINITY, cap: "glide" }] } } }, /job\.input\.body\.feet\[0\]\.z/],
      [{ ...job, input: { ...job.input, reflections: [{ ...job.input.reflections[0], gain: [1, 1, 1, 1, 1, 1] }] } }, /job\.input\.reflections\[0\]\.gain/],
      [{ ...job, input: { ...job.input, direct: { gain: 1, azimuthRad: Number.NaN } } }, /job\.input\.direct\.azimuthRad/],
      [{ ...job, input: { ...job.input, kind: "fling" } }, /job\.input\.kind/],
      [{ ...job, input: { ...job.input, seed: 2.5 } }, /job\.input\.seed/],
      [{ ...grandHallTailJob(), rt: [1, 2, 3] }, /job\.rt/],
      [{ ...grandHallTailJob(), onsetSeconds: "soon" }, /job\.onsetSeconds/],
    ];
    for (const [value, field] of cases) {
      expect(setDownJobProblem(value)).toMatch(field);
      expect(refused(value).error).toMatch(field);
    }
  });

  it("answers a refusal when the engine throws, and when reading the job throws", () => {
    engine.fail = true;
    try {
      const answer = refused(chiavariJob(9));
      expect(answer).toMatchObject({ kind: "render", id: 9 });
      expect(answer.error).toMatch(/RangeError: Array buffer allocation failed/);

      const hall = refused(hallJob(18));
      expect(hall).toMatchObject({ kind: "hall", id: 18 });
      expect(hall.error).toMatch(/RangeError: Array buffer allocation failed/);
    } finally {
      engine.fail = false;
    }

    const trap = { kind: "tail", id: 10, get key(): string { throw new Error("a getter that throws"); } };
    expect(refused(trap).error).toMatch(/a getter that throws|job\.key/);
  });
});

describe("isSetDownJob takes every job the planner can ask for", () => {
  it("takes every catalogue body, and an imported piece's scaled fallback, on every surface with the Grand Hall's reflections", () => {
    const reflections = grandHallReflections();
    const kinds = Object.keys(SURFACES).filter((kind): kind is SurfaceKind => kind in SURFACES);
    const bodies = [...Object.values(SET_DOWN_BODIES), bodyFor("imported-piece", 1.7)];
    let id = 0;
    for (const body of bodies) {
      for (const kind of kinds) {
        const surface = surfaceResponse(kind, "grand-hall");
        const job: SetDownRenderJob = {
          kind: "render",
          id: (id += 1),
          key: `${body.slug}|${kind}`,
          priority: "ahead",
          cls: body.family,
          input: { body, surfaces: body.feet.map(() => surface), speed: 1, kind: "settle", clothed: true, direct: { gain: 0.4, azimuthRad: -0.7 }, reflections, seed: 3, sampleRate: 44100 },
        };
        expect(setDownJobProblem(job)).toBeNull();
      }
    }
    expect(id).toBe(bodies.length * kinds.length);
  });

  it("takes every surveyed room's tail, empty and laid, at 44.1, 48 and 96 kHz", () => {
    for (const [slug, room] of Object.entries(ROOM_ACOUSTICS)) {
      if (!isRoomSlug(slug)) throw new Error(`not a room slug: ${slug}`);
      for (const items of [[], referenceDinner(slug)]) {
        for (const sampleRate of [44100, 48000, 96000]) {
          const job: SetDownTailJob = { kind: "tail", id: 1, key: slug, rt: roomState(room, items).rt, sampleRate, seed: 1, onsetSeconds: tailOnsetSeconds(room) };
          expect(setDownJobProblem(job)).toBeNull();
        }
      }
    }
  });
});

describe("the Worker's shell (set-down.worker.ts)", () => {
  /** The one result of a batch the shell posted, with the buffers it transferred. */
  function batchOf(post: readonly unknown[] | undefined): { readonly seq: number; readonly results: readonly unknown[]; readonly transfer: unknown } {
    const [batch, options] = post ?? [];
    if (!isSetDownBatchEnvelope(batch)) throw new Error(`expected a batch, got ${JSON.stringify(batch)}`);
    return { seq: batch.seq, results: batch.results, transfer: Reflect.get(Object(options), "transfer") };
  }

  it("posts one ready message as it evaluates (ruling R99), then answers jobs in batches, buffers transferred, one batch per acknowledgement (A2)", async () => {
    const posted: unknown[][] = [];
    const post = vi.spyOn(self, "postMessage").mockImplementation((...args: unknown[]) => { posted.push(args); });
    try {
      await import("../set-down.worker.js");
      expect(posted).toEqual([[{ kind: "ready" }]]);

      const handler = self.onmessage;
      if (handler === null) throw new Error("the Worker set no onmessage");
      const send = (data: unknown): void => { handler.call(self, new MessageEvent("message", { data: structuredClone(data) })); };
      send(chiavariJob(11));
      // The job runs in a task of its own, never inside the message's.
      expect(posted).toHaveLength(1);
      await vi.waitFor(() => { expect(posted).toHaveLength(2); });
      const first = batchOf(posted[1]);
      expect(first.results).toHaveLength(1);
      const [answer] = first.results;
      if (!isSetDownAnswer(answer) || !answer.ok || answer.kind === "hall") throw new Error(`expected a render's answer, got ${JSON.stringify(answer)}`);
      expect(answer).toMatchObject({ kind: "render", id: 11 });
      const { transfer } = first;
      expect(Array.isArray(transfer) && transfer.length === 2 && transfer[0] === answer.left && transfer[1] === answer.right).toBe(true);

      // A hall job is answered the same way, with its one buffer transferred, once the first batch is acknowledged.
      send(hallJob(12));
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(posted).toHaveLength(2);
      send({ kind: "ack", seq: first.seq });
      expect(posted).toHaveLength(3);
      const second = batchOf(posted[2]);
      const [hall] = second.results;
      if (!isSetDownAnswer(hall) || !hall.ok || hall.kind !== "hall") throw new Error(`expected a hall answer, got ${JSON.stringify(hall)}`);
      expect(hall).toMatchObject({ kind: "hall", id: 12, sampleRate: SR });
      const hallTransfer = second.transfer;
      expect(Array.isArray(hallTransfer) && hallTransfer.length === 1 && hallTransfer[0] === hall.samples).toBe(true);
    } finally {
      post.mockRestore();
      self.onmessage = null;
    }
  });
});

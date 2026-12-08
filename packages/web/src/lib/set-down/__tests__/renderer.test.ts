import { afterEach, describe, expect, it, vi } from "vitest";
import type { BandValues } from "../bands.js";
import { renderSetDown } from "../render.js";
import {
  ANSWER_WITHIN_MS,
  LOAD_WITHIN_MS,
  SetDownCancelled,
  SetDownRendererBroken,
  createSetDownRenderer,
  type SetDownRenderer,
  type WorkerLike,
} from "../renderer.js";
import { runSetDownJob } from "../worker-jobs.js";
import type { SetDownAnswer, SetDownJob } from "../worker-protocol.js";
import { inputFor, sameSamples } from "./set-down-kit.js";

// ---------------------------------------------------------------------------
// The main thread's client of the set-down Worker, against a fake Worker
// (happy-dom has none) that answers when the test says: one job at a time,
// exact renders first, every promise settled, answers checked, buffers handed
// out without a copy, a job watched only while the Worker is ready and the
// page visible (ruling R99), and a broken Worker failing fast.
// ---------------------------------------------------------------------------

/** A module Worker that keeps what it is posted and answers when the test says. */
class FakeSetDownWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  terminated = false;
  readonly posted: SetDownJob[] = [];
  /** Throws from postMessage for jobs with this key, as a structured clone refuses what it cannot copy. */
  refuseKey: string | null = null;

  postMessage(job: SetDownJob): void {
    if (job.key === this.refuseKey) throw new DOMException("could not be cloned", "DataCloneError");
    this.posted.push(job);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** The job posted last: the one running. */
  running(): SetDownJob {
    const job = this.posted.at(-1);
    if (job === undefined) throw new Error("nothing posted");
    return job;
  }

  /** Delivers `data` as the Worker's next message. */
  send(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }

  /** Says the Worker's module has evaluated, as set-down.worker.ts does once. */
  ready(): void {
    this.send({ kind: "ready" });
  }

  /** Answers the running job as the Worker would, with buffers of `frames` samples. */
  answer(frames = 4): { readonly left: ArrayBuffer; readonly right: ArrayBuffer } {
    const data = answerFor(this.running(), frames);
    this.send(data);
    if (!data.ok) throw new Error("expected an answer with channels");
    return { left: data.left, right: data.right };
  }
}

/** A sound answer to `job`, with ramps of `frames` samples in each channel. */
function answerFor(job: SetDownJob, frames = 4): SetDownAnswer {
  const left = Float32Array.from({ length: frames }, (_, i) => i / frames).buffer;
  const right = Float32Array.from({ length: frames }, (_, i) => -i / frames).buffer;
  if (job.kind === "render") {
    return { kind: "render", id: job.id, ok: true, left, right, sampleRate: job.input.sampleRate, peakDb: -18, onsetSeconds: 0.002, limitDb: 0, workMs: 9.5 };
  }
  return { kind: "tail", id: job.id, ok: true, left, right, sampleRate: job.sampleRate, workMs: 61 };
}

interface Tracked<T> {
  status: "pending" | "resolved" | "rejected";
  value: T | undefined;
  reason: unknown;
}

/** Follows a promise, so every one a test makes is settled and handled. */
function track<T>(promise: Promise<T>): Tracked<T> {
  const tracked: Tracked<T> = { status: "pending", value: undefined, reason: undefined };
  promise.then(
    (value) => { tracked.status = "resolved"; tracked.value = value; },
    (reason: unknown) => { tracked.status = "rejected"; tracked.reason = reason; },
  );
  return tracked;
}

/** What an error was caused by. */
function causeOf(reason: unknown): unknown {
  return reason instanceof Error ? reason.cause : undefined;
}

/** Lets settled promises run their handlers. */
async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

const INPUT = inputFor("chiavari-chair", "oak-boards-joists", { seed: 7 });
const RT: BandValues = [1.8, 2.2, 2.6, 2.9, 2.7, 2.0, 1.2];
const TAIL = { sampleRate: 48000, seed: 7, onsetSeconds: 0.03 } as const;

let renderers: SetDownRenderer[] = [];

/** A renderer on a fresh fake Worker; disposed after the test. */
function made(): { readonly renderer: SetDownRenderer; readonly worker: FakeSetDownWorker } {
  const worker = new FakeSetDownWorker();
  const renderer = createSetDownRenderer({ createWorker: () => worker });
  if (renderer === null) throw new Error("expected a renderer");
  renderers.push(renderer);
  return { renderer, worker };
}

let visibility: DocumentVisibilityState = "visible";

/** Makes the page read as `state`, without telling anyone. */
function stubVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
}

/** Makes the page read as `state` and fires visibilitychange, as hiding or showing the tab does. */
function changeVisibility(state: DocumentVisibilityState): void {
  stubVisibility(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  for (const renderer of renderers) renderer.dispose();
  renderers = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "visibilityState");
  visibility = "visible";
});

describe("one job at a time, exact renders first", () => {
  it("posts an exact render before queued ahead renders and tails, with at most one in flight", async () => {
    const { renderer, worker } = made();
    const ahead1 = track(renderer.render(INPUT, "ahead", "ahead-1"));
    const tail = track(renderer.tail(RT, TAIL, "room"));
    const ahead2 = track(renderer.render(INPUT, "ahead", "ahead-2"));
    expect(worker.posted.map((job) => job.key)).toEqual(["ahead-1"]);

    const exact1 = track(renderer.render(INPUT, "exact", "exact-1"));
    const exact2 = track(renderer.render(INPUT, "exact", "exact-2"));
    expect(worker.posted.map((job) => job.key)).toEqual(["ahead-1"]);

    const order: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      order.push(worker.running().key);
      worker.answer();
      expect(worker.posted).toHaveLength(Math.min(5, i + 2));
    }
    expect(order).toEqual(["ahead-1", "exact-1", "exact-2", "room", "ahead-2"]);
    await flush();
    for (const job of [ahead1, tail, ahead2, exact1, exact2]) expect(job.status).toBe("resolved");
  });

  it("posts each job with its own id, its key and what it renders", () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "exact", "chair"));
    worker.answer();
    track(renderer.tail(RT, TAIL, "room"));
    const [render, tail] = worker.posted;
    expect(render).toEqual({ kind: "render", id: render?.id, key: "chair", input: INPUT });
    expect(tail).toEqual({ kind: "tail", id: tail?.id, key: "room", rt: RT, ...TAIL });
    expect(render?.id).not.toBe(tail?.id);
  });
});

describe("cancelling and replacing", () => {
  it("cancel drops queued jobs, never the running one, and each dropped promise rejects with SetDownCancelled", async () => {
    const { renderer, worker } = made();
    const running = track(renderer.render(INPUT, "ahead", "deck|seed-1"));
    const queuedAhead = track(renderer.render(INPUT, "ahead", "deck|seed-2"));
    const queuedExact = track(renderer.render(INPUT, "exact", "deck|exact"));
    const kept = track(renderer.render(INPUT, "exact", "chair|exact"));
    const keptTail = track(renderer.tail(RT, TAIL, "room"));

    renderer.cancel((key) => key.startsWith("deck|"));
    await flush();
    expect(queuedAhead.status).toBe("rejected");
    expect(queuedExact.status).toBe("rejected");
    expect(queuedAhead.reason).toBeInstanceOf(SetDownCancelled);
    expect(queuedAhead.reason).toMatchObject({ name: "SetDownCancelled", reason: "cancelled", key: "deck|seed-2" });
    expect(running.status).toBe("pending");

    worker.answer();
    expect(worker.running().key).toBe("chair|exact");
    worker.answer();
    expect(worker.running().key).toBe("room");
    worker.answer();
    await flush();
    expect([running.status, kept.status, keptTail.status]).toEqual(["resolved", "resolved", "resolved"]);
    expect(worker.posted.map((job) => job.key)).toEqual(["deck|seed-1", "chair|exact", "room"]);
  });

  it("changes nothing when the match throws", async () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "ahead", "first"));
    const second = track(renderer.render(INPUT, "ahead", "second"));
    expect(() => { renderer.cancel(() => { throw new Error("bad match"); }); }).toThrow("bad match");
    worker.answer();
    worker.answer();
    await flush();
    expect(second.status).toBe("resolved");
  });

  it("a newer tail takes a queued older one's place, and the older rejects as replaced", async () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "ahead", "busy"));
    const older = track(renderer.tail(RT, TAIL, "room-1"));
    track(renderer.render(INPUT, "ahead", "after"));
    const newer = track(renderer.tail([1, 1, 1, 1, 1, 1, 1], TAIL, "room-2"));
    await flush();
    expect(older.status).toBe("rejected");
    expect(older.reason).toMatchObject({ name: "SetDownCancelled", reason: "replaced", key: "room-1" });

    worker.answer();
    expect(worker.running()).toMatchObject({ kind: "tail", key: "room-2", rt: [1, 1, 1, 1, 1, 1, 1] });
    worker.answer();
    expect(worker.running().key).toBe("after");
    worker.answer();
    await flush();
    expect(newer.status).toBe("resolved");
  });

  it("never replaces a running tail: both it and the newer one resolve", async () => {
    const { renderer, worker } = made();
    const first = track(renderer.tail(RT, TAIL, "room-1"));
    const second = track(renderer.tail(RT, TAIL, "room-2"));
    worker.answer();
    worker.answer();
    await flush();
    expect([first.status, second.status]).toEqual(["resolved", "resolved"]);
  });
});

describe("answers", () => {
  it("resolve a render as Float32Array views on exactly the buffers the Worker transferred", async () => {
    const { renderer, worker } = made();
    const render = track(renderer.render(INPUT, "exact", "chair"));
    const sent = worker.answer(6);
    await flush();
    const value = render.value;
    if (value === undefined) throw new Error("no render");
    expect(value.left.buffer).toBe(sent.left);
    expect(value.right.buffer).toBe(sent.right);
    expect(value.left).toBeInstanceOf(Float32Array);
    expect(Array.from(value.left)).toEqual([0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6].map(Math.fround));
    expect(value).toMatchObject({ sampleRate: 48000, peakDb: -18, onsetSeconds: 0.002, limitDb: 0, workMs: 9.5 });
  });

  it("resolve a tail the same way, with the Worker's time", async () => {
    const { renderer, worker } = made();
    const tail = track(renderer.tail(RT, TAIL, "room"));
    const sent = worker.answer(8);
    await flush();
    expect(tail.value?.left.buffer).toBe(sent.left);
    expect(tail.value?.right.buffer).toBe(sent.right);
    expect(tail.value).toMatchObject({ sampleRate: 48000, workMs: 61 });
  });

  it("carry the Worker's own render through, bytewise", async () => {
    const { renderer, worker } = made();
    const render = track(renderer.render(INPUT, "exact", "chair"));
    const { answer, transfer } = runSetDownJob(structuredClone(worker.running()));
    worker.send(structuredClone(answer, { transfer }));
    await flush();
    const expected = renderSetDown(INPUT);
    const value = render.value;
    if (value === undefined) throw new Error("no render");
    expect(sameSamples(value.left, expected.left)).toBe(true);
    expect(sameSamples(value.right, expected.right)).toBe(true);
    expect(value.peakDb).toBe(expected.peakDb);
  });

  it("reject only their own job when they fail a check, and the next job runs", async () => {
    const { renderer, worker } = made();
    const job = (): SetDownJob => worker.running();
    const faults: readonly (readonly [string, () => unknown, RegExp])[] = [
      ["not an object", () => "rendered", /malformed/],
      ["the other kind", () => answerFor({ kind: "tail", id: job().id, key: "x", rt: RT, ...TAIL }), /tail/],
      ["channels of unequal length", () => ({ ...answerFor(job()), right: new Float32Array(3).buffer }), /length/],
      ["a channel that is not an ArrayBuffer", () => ({ ...answerFor(job()), left: new Float32Array(4) }), /answer\.left/],
      ["a channel not whole samples", () => ({ ...answerFor(job()), left: new ArrayBuffer(10), right: new ArrayBuffer(10) }), /whole/],
      ["another sample rate", () => ({ ...answerFor(job()), sampleRate: 44100 }), /44100/],
      ["a refusal", () => ({ kind: "render", id: job().id, ok: false, error: "job.input.seed is not a whole number" }), /job\.input\.seed/],
      ["a refusal of what was not a job, with no id", () => ({ kind: null, id: null, ok: false, error: "the job is not an object: null" }), /refused render "chair": the job is not an object/],
    ];
    const outcomes: Tracked<unknown>[] = [];
    for (const [, makeAnswer] of faults) {
      const outcome = track(renderer.render(INPUT, "exact", "chair"));
      outcomes.push(outcome);
      worker.send(makeAnswer());
    }
    const last = track(renderer.render(INPUT, "exact", "last"));
    worker.answer();
    await flush();
    faults.forEach(([what, , message], i) => {
      const outcome = outcomes[i];
      expect(outcome?.status, what).toBe("rejected");
      expect(outcome?.reason, what).toBeInstanceOf(Error);
      expect(outcome?.reason, what).not.toBeInstanceOf(SetDownCancelled);
      expect(outcome?.reason, what).not.toBeInstanceOf(SetDownRendererBroken);
      expect(String(outcome?.reason), what).toMatch(message);
    });
    expect(last.status).toBe("resolved");
    expect(renderer.broken).toBe(false);
    expect(worker.terminated).toBe(false);
  });

  it("ignore an answer to another job: the running job resolves on its own answer, then the next runs alone", async () => {
    const { renderer, worker } = made();
    const a = track(renderer.render(INPUT, "exact", "a"));
    const b = track(renderer.render(INPUT, "exact", "b"));
    const jobA = worker.running();
    worker.send({ ...answerFor(jobA), id: jobA.id + 100 });
    await flush();
    expect(a.status).toBe("pending");
    expect(worker.posted.map((job) => job.key)).toEqual(["a"]);

    const sent = worker.answer(5);
    await flush();
    expect(a.status).toBe("resolved");
    expect(a.value?.left.buffer).toBe(sent.left);
    expect(worker.posted.map((job) => job.key)).toEqual(["a", "b"]);
    expect(b.status).toBe("pending");
    worker.answer();
    await flush();
    expect(b.status).toBe("resolved");
    expect(worker.posted).toHaveLength(2);
  });

  it("leave the running job under its own watch when another job's answer arrives", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const a = track(renderer.render(INPUT, "exact", "a"));
    vi.advanceTimersByTime(4_000);
    worker.send({ ...answerFor(worker.running()), id: worker.running().id + 1 });
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 4_000 - 1);
    await flush();
    expect(a.status).toBe("pending");
    vi.advanceTimersByTime(1);
    await flush();
    expect(a.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(a.reason)).toMatch(/did not answer render "a" within 10 s/);
  });

  it("ignore only a well-formed answer to another job: a malformed message naming another id rejects the running job, and the next runs", async () => {
    const { renderer, worker } = made();
    const a = track(renderer.render(INPUT, "exact", "a"));
    const b = track(renderer.render(INPUT, "exact", "b"));
    const jobA = worker.running();
    worker.send({ kind: "render", id: jobA.id + 100, ok: true });
    await flush();
    expect(a.status).toBe("rejected");
    expect(String(a.reason)).toMatch(/answer to render "a" is malformed/);
    expect(worker.running().key).toBe("b");
    worker.answer();
    await flush();
    expect(b.status).toBe("resolved");
  });

  it("reject the running job when its answer cannot be read, and the next job runs", async () => {
    const { renderer, worker } = made();
    const lost = track(renderer.render(INPUT, "exact", "lost"));
    const next = track(renderer.render(INPUT, "exact", "next"));
    worker.onmessageerror?.(new MessageEvent("messageerror", { data: null }));
    expect(worker.running().key).toBe("next");
    worker.answer();
    await flush();
    expect(lost.status).toBe("rejected");
    expect(String(lost.reason)).toMatch(/could not be read/);
    expect(next.status).toBe("resolved");
  });

  it("reject a job the Worker cannot be sent, and the next job runs", async () => {
    const { renderer, worker } = made();
    worker.refuseKey = "uncloneable";
    const refused = track(renderer.render(INPUT, "exact", "uncloneable"));
    const next = track(renderer.render(INPUT, "exact", "next"));
    expect(worker.running().key).toBe("next");
    worker.answer();
    await flush();
    expect(refused.status).toBe("rejected");
    expect(String(refused.reason)).toMatch(/could not be sent render "uncloneable"/);
    expect(causeOf(refused.reason)).toBeInstanceOf(DOMException);
    expect(next.status).toBe("resolved");
  });
});

describe("a broken Worker fails fast", () => {
  it("an error from the Worker rejects every pending promise with its cause, terminates it, and later calls reject at once", async () => {
    const { renderer, worker } = made();
    const running = track(renderer.render(INPUT, "exact", "chair"));
    const queued = track(renderer.render(INPUT, "ahead", "deck"));
    const tail = track(renderer.tail(RT, TAIL, "room"));
    const event = new ErrorEvent("error", { message: "Uncaught SyntaxError: Unexpected token" });
    worker.onerror?.(event);
    await flush();
    for (const job of [running, queued, tail]) {
      expect(job.status).toBe("rejected");
      expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
      expect(String(job.reason)).toMatch(/Unexpected token/);
      expect(causeOf(job.reason)).toBe(event);
    }
    expect(worker.terminated).toBe(true);
    expect(renderer.broken).toBe(true);

    const later = track(renderer.render(INPUT, "exact", "later"));
    const laterTail = track(renderer.tail(RT, TAIL, "room"));
    await flush();
    expect(later.status).toBe("rejected");
    expect(later.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(causeOf(later.reason)).toBe(running.reason);
    expect(laterTail.status).toBe("rejected");
    expect(worker.posted).toHaveLength(1);
  });

  it("tells its onBreak once when its Worker breaks, idle or not, with the error that broke it, and never for a dispose (R122)", async () => {
    const worker = new FakeSetDownWorker();
    const breaks: unknown[] = [];
    const renderer = createSetDownRenderer({ createWorker: () => worker, onBreak: (error) => { breaks.push(error); } });
    if (renderer === null) throw new Error("expected a renderer");
    renderers.push(renderer);
    // Nothing pending: a break must still be heard, or the driver could not make it again.
    worker.onerror?.(new ErrorEvent("error", { message: "out of memory" }));
    worker.onerror?.(new ErrorEvent("error", { message: "again" }));
    await flush();
    expect(breaks).toHaveLength(1);
    expect(breaks[0]).toBeInstanceOf(SetDownRendererBroken);
    expect(String(breaks[0])).toMatch(/out of memory/);
    const quiet = new FakeSetDownWorker();
    const disposed = createSetDownRenderer({ createWorker: () => quiet, onBreak: (error) => { breaks.push(error); } });
    disposed?.dispose();
    quiet.onerror?.(new ErrorEvent("error", { message: "after dispose" }));
    expect(breaks).toHaveLength(1);
  });

  it("names a script that never ran, whose error carries no message, or no message at all", async () => {
    // A script that fails to load is reported with a plain Event: its message is not even a string.
    const plain = Object.defineProperty(new ErrorEvent("error"), "message", { value: undefined });
    for (const event of [new ErrorEvent("error"), plain]) {
      const { renderer, worker } = made();
      const job = track(renderer.render(INPUT, "exact", "chair"));
      worker.onerror?.(event);
      await flush();
      expect(String(job.reason)).toMatch(/stopped: its script did not load or run$/);
      expect(renderer.broken).toBe(true);
    }
  });

  it("no answer within 10 s of posting to a ready Worker rejects everything pending and breaks it", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    // Time with nothing to do counts for nothing.
    vi.advanceTimersByTime(LOAD_WITHIN_MS * 2);
    expect(renderer.broken).toBe(false);
    const running = track(renderer.render(INPUT, "exact", "chair"));
    const queued = track(renderer.tail(RT, TAIL, "room"));
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    await flush();
    expect(running.status).toBe("pending");
    expect(renderer.broken).toBe(false);

    vi.advanceTimersByTime(1);
    await flush();
    expect(ANSWER_WITHIN_MS).toBe(10_000);
    for (const job of [running, queued]) {
      expect(job.status).toBe("rejected");
      expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
      expect(String(job.reason)).toMatch(/did not answer render "chair" within 10 s/);
    }
    expect(worker.terminated).toBe(true);
    expect(renderer.broken).toBe(true);
    const later = track(renderer.render(INPUT, "exact", "later"));
    await flush();
    expect(later.reason).toBeInstanceOf(SetDownRendererBroken);
  });

  it("counts the 10 s from each post, not from the first", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const first = track(renderer.render(INPUT, "exact", "first"));
    const second = track(renderer.render(INPUT, "exact", "second"));
    vi.advanceTimersByTime(9_000);
    worker.answer();
    vi.advanceTimersByTime(9_999);
    await flush();
    expect(first.status).toBe("resolved");
    expect(second.status).toBe("pending");
    expect(renderer.broken).toBe(false);
    worker.answer();
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(second.status).toBe("resolved");
    expect(renderer.broken).toBe(false);
    expect(worker.terminated).toBe(false);
  });
});

describe("the watches: a ready Worker, a visible page (ruling R99)", () => {
  it("starts a job's 10 s only once the Worker says it is ready, and takes the ready message as no job's answer", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    const job = track(renderer.render(INPUT, "exact", "chair"));
    vi.advanceTimersByTime(LOAD_WITHIN_MS - 5_000);
    await flush();
    expect(job.status).toBe("pending");

    worker.ready();
    await flush();
    expect(job.status).toBe("pending");
    expect(worker.posted).toHaveLength(1);
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    await flush();
    expect(renderer.broken).toBe(false);
    vi.advanceTimersByTime(1);
    await flush();
    expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(job.reason)).toMatch(/did not answer render "chair" within 10 s/);
  });

  it("says it is ready only once the Worker's ready message has come", async () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "exact", "chair"));
    expect(renderer.ready).toBe(false);
    worker.ready();
    await flush();
    expect(renderer.ready).toBe(true);
  });

  it("restarts nothing on a second ready message", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const job = track(renderer.render(INPUT, "exact", "chair"));
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1_000);
    worker.ready();
    vi.advanceTimersByTime(1_000);
    await flush();
    expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
  });

  it("stops while the page is hidden, and gives the running job a fresh 10 s when it is visible again", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const job = track(renderer.render(INPUT, "exact", "chair"));
    vi.advanceTimersByTime(6_000);
    changeVisibility("hidden");
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10 * 60_000);
    await flush();
    expect(job.status).toBe("pending");
    expect(renderer.broken).toBe(false);

    changeVisibility("visible");
    // Fresh: the 4 s left before the page hid would have run out here.
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    await flush();
    expect(renderer.broken).toBe(false);
    const sent = worker.answer();
    await flush();
    expect(job.status).toBe("resolved");
    expect(job.value?.left.buffer).toBe(sent.left);
  });

  it("watches nothing for a job posted while the page is hidden until it is visible", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    changeVisibility("hidden");
    const job = track(renderer.render(INPUT, "exact", "chair"));
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(job.status).toBe("pending");
    changeVisibility("visible");
    vi.advanceTimersByTime(ANSWER_WITHIN_MS);
    await flush();
    expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
  });

  it("breaks a Worker that never loads within 30 s of visible time, rejecting what waits", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    const job = track(renderer.render(INPUT, "exact", "chair"));
    vi.advanceTimersByTime(10_000);
    changeVisibility("hidden");
    vi.advanceTimersByTime(5 * 60_000);
    changeVisibility("visible");
    vi.advanceTimersByTime(LOAD_WITHIN_MS - 1);
    await flush();
    expect(LOAD_WITHIN_MS).toBe(30_000);
    expect(renderer.broken).toBe(false);
    vi.advanceTimersByTime(1);
    await flush();
    expect(renderer.broken).toBe(true);
    expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(job.reason)).toMatch(/did not load within 30 s/);
    expect(worker.terminated).toBe(true);
  });

  it("starts no load watch while the page is hidden at creation", async () => {
    vi.useFakeTimers();
    stubVisibility("hidden");
    const { renderer } = made();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5 * 60_000);
    changeVisibility("visible");
    vi.advanceTimersByTime(LOAD_WITHIN_MS);
    await flush();
    expect(renderer.broken).toBe(true);
  });

  it("lets go of the page's visibility on dispose and on a break", () => {
    vi.useFakeTimers();
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const listenerOf = (): unknown => added.mock.calls.filter(([type]) => type === "visibilitychange").at(-1)?.[1];

    const disposed = made();
    const disposedListener = listenerOf();
    expect(disposedListener).toBeTypeOf("function");
    disposed.renderer.dispose();
    expect(removed).toHaveBeenCalledWith("visibilitychange", disposedListener);

    const broken = made();
    const brokenListener = listenerOf();
    expect(brokenListener).not.toBe(disposedListener);
    broken.worker.onerror?.(new ErrorEvent("error", { message: "boom" }));
    expect(removed).toHaveBeenCalledWith("visibilitychange", brokenListener);

    changeVisibility("hidden");
    changeVisibility("visible");
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("dispose", () => {
  it("rejects every pending job with SetDownCancelled, terminates the Worker, and later calls reject at once", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    const running = track(renderer.render(INPUT, "exact", "chair"));
    const queued = track(renderer.render(INPUT, "ahead", "deck"));
    const tail = track(renderer.tail(RT, TAIL, "room"));
    renderer.dispose();
    await flush();
    for (const job of [running, queued, tail]) {
      expect(job.status).toBe("rejected");
      expect(job.reason).toBeInstanceOf(SetDownCancelled);
      expect(job.reason).toMatchObject({ reason: "disposed" });
    }
    expect(worker.terminated).toBe(true);

    const later = track(renderer.render(INPUT, "exact", "later"));
    await flush();
    expect(later.reason).toMatchObject({ name: "SetDownCancelled", reason: "disposed" });
    // Its watches went with it: nothing breaks later, and a late answer is ignored.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(LOAD_WITHIN_MS * 2);
    expect(renderer.broken).toBe(false);
    expect(() => { worker.send(answerFor(worker.running())); }).not.toThrow();
    expect(() => { renderer.dispose(); }).not.toThrow();
  });
});

describe("where it runs", () => {
  it("is null where createWorker throws: no module Workers, no set-downs (R83)", () => {
    expect(createSetDownRenderer({ createWorker: () => { throw new DOMException("refused", "SecurityError"); } })).toBeNull();
  });

  it("is null where there is no Worker at all, as in happy-dom", () => {
    expect(typeof Worker).toBe("undefined");
    expect(createSetDownRenderer()).toBeNull();
  });

  it("starts its own module Worker from set-down.worker.ts by default, after probing for module Workers", () => {
    const started: { readonly url: string; readonly type: WorkerType | undefined; readonly posted: unknown[] }[] = [];
    class RecordingWorker {
      onmessage: unknown = null;
      onerror: unknown = null;
      onmessageerror: unknown = null;
      readonly posted: unknown[] = [];
      constructor(url: string | URL, options?: WorkerOptions) {
        // Reading the type is how a browser that runs module Workers shows it.
        started.push({ url: String(url), type: options?.type, posted: this.posted });
      }
      postMessage(job: unknown): void {
        this.posted.push(job);
      }
      terminate(): void {
        // Nothing runs.
      }
    }
    vi.stubGlobal("Worker", RecordingWorker);
    const renderer = createSetDownRenderer();
    if (renderer === null) throw new Error("expected a renderer");
    renderers.push(renderer);

    expect(started).toHaveLength(2);
    expect(started[0]).toMatchObject({ url: "blob://", type: "module" });
    const worker = started[1];
    expect(new URL(worker?.url ?? "").pathname).toMatch(/\/set-down\.worker\.ts$/);
    expect(worker?.type).toBe("module");
    track(renderer.render(INPUT, "exact", "chair"));
    expect(worker?.posted).toEqual([expect.objectContaining({ kind: "render", key: "chair" })]);
  });

  it("is null where Workers run but module Workers do not", () => {
    // A browser that predates module Workers never reads the options' type.
    class ClassicOnlyWorker {
      terminate(): void {
        // Nothing runs.
      }
    }
    vi.stubGlobal("Worker", ClassicOnlyWorker);
    expect(createSetDownRenderer()).toBeNull();
  });
});

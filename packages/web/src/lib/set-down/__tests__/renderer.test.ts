import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHallImpulse } from "../../planner-sound-render.js";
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
import { createSetDownQueue } from "../worker-queue.js";
import { sharedClockMs, type SetDownAnswer, type SetDownJob, type SetDownMessage } from "../worker-protocol.js";
import { inputFor, sameSamples } from "./set-down-kit.js";

// ---------------------------------------------------------------------------
// The main thread's client of the set-down Worker (R144 with A2), against fake
// Workers (happy-dom has none): every job posted the moment it is asked, the
// Worker's queue deciding the order, answers taken in batches and each batch
// acknowledged, every promise settled, answers checked, buffers handed out
// without a copy, the Worker watched only while it is ready and the page
// visible (ruling R99), and a broken Worker failing fast.
//
// FakeSetDownWorker answers what and when the test says. QueueWorker runs the
// real queue (worker-queue.ts) on a stand-in engine, its two threads stepped
// by the test, so a busy main thread can be held while the Worker works.
// ---------------------------------------------------------------------------

function isJob(message: SetDownMessage): message is SetDownJob {
  return message.kind === "render" || message.kind === "tail" || message.kind === "hall";
}

/** A module Worker that keeps what it is posted and answers, in batches, when the test says. */
class FakeSetDownWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  terminated = false;
  /** Every message posted to it, in order: jobs, cancels, deadlines and acknowledgements. */
  readonly messages: SetDownMessage[] = [];
  /** Throws from postMessage for jobs with this key, as a structured clone refuses what it cannot copy. */
  refuseKey: string | null = null;
  private seq = 0;

  postMessage(message: SetDownMessage): void {
    if (isJob(message) && message.key === this.refuseKey) throw new DOMException("could not be cloned", "DataCloneError");
    this.messages.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  /** The jobs posted, in order. */
  get posted(): SetDownJob[] {
    return this.messages.filter(isJob);
  }

  /** The batches acknowledged, by seq, in order. */
  get acks(): number[] {
    return this.messages.flatMap((message) => (message.kind === "ack" ? [message.seq] : []));
  }

  /** The job last posted under `key`. */
  job(key: string): SetDownJob {
    const job = this.posted.filter((one) => one.key === key).at(-1);
    if (job === undefined) throw new Error(`nothing posted as "${key}"`);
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

  /** Posts `results` as the Worker's next batch (A2); returns its seq. */
  batch(...results: unknown[]): number {
    this.seq += 1;
    this.send({ kind: "batch", seq: this.seq, results });
    return this.seq;
  }

  /**
   * Answers `job` in a batch of its own as the Worker would, with buffers of `frames` samples. A hall impulse has one
   * buffer, which is both `left` and `right` here.
   */
  answer(job: SetDownJob, frames = 4): { readonly left: ArrayBuffer; readonly right: ArrayBuffer } {
    const data = answerFor(job, frames);
    this.batch(data);
    return buffersSent(data);
  }
}

/** The buffers an answer carries: a hall impulse's one buffer is both `left` and `right`. */
function buffersSent(answer: SetDownAnswer): { readonly left: ArrayBuffer; readonly right: ArrayBuffer } {
  if (!answer.ok) throw new Error("expected an answer with channels");
  if (answer.kind === "hall") return { left: answer.samples, right: answer.samples };
  return { left: answer.left, right: answer.right };
}

/** A sound answer to `job`, with ramps of `frames` samples in each channel (a hall impulse's one buffer is the left ramp). */
function answerFor(job: SetDownJob, frames = 4): SetDownAnswer {
  const left = Float32Array.from({ length: frames }, (_, i) => i / frames).buffer;
  const right = Float32Array.from({ length: frames }, (_, i) => -i / frames).buffer;
  if (job.kind === "hall") return { kind: "hall", id: job.id, ok: true, samples: left, sampleRate: job.sampleRate, workMs: 33 };
  if (job.kind === "render") {
    return { kind: "render", id: job.id, ok: true, left, right, sampleRate: job.input.sampleRate, peakDb: -18, onsetSeconds: 0.002, limitDb: 0, workMs: 9.5 };
  }
  return { kind: "tail", id: job.id, ok: true, left, right, sampleRate: job.sampleRate, workMs: 61 };
}

/**
 * A module Worker with the real queue (worker-queue.ts) inside and a stand-in engine. Its two threads are stepped by
 * the test: what the client posts waits until the Worker's thread reads it (work), and what the Worker posts waits
 * until the main thread takes it (take), as a busy thread leaves its messages waiting.
 */
class QueueWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null = null;
  terminated = false;
  /** Every message the client posted, in order, as posted. */
  readonly messages: SetDownMessage[] = [];
  /** The jobs the stand-in engine rendered, in order. */
  readonly ran: SetDownJob[] = [];
  /** Messages the Worker posted that the main thread has not taken. */
  readonly outbox: unknown[] = [];
  /** The Worker's clock, ms since the epoch: the shared clock. */
  clockEpochMs = sharedClockMs(performance.now());
  /** How many messages the main thread has taken. */
  taken = 0;
  private readonly inbox: unknown[] = [];
  private readonly tasks: (() => void)[] = [];
  private during: ((job: SetDownJob) => void) | null = null;
  private readonly queue = createSetDownQueue({
    run: (job) => {
      this.ran.push(job);
      this.during?.(job);
      const answer = answerFor(job);
      const { left, right } = buffersSent(answer);
      return { answer, transfer: left === right ? [left] : [left, right] };
    },
    // The batch crosses to the main thread with its buffers moved, as postMessage moves them.
    post: (batch, transfer) => { this.outbox.push(structuredClone(batch, { transfer: [...transfer] })); },
    schedule: (task) => { this.tasks.push(task); },
    nowEpochMs: () => this.clockEpochMs,
  });

  postMessage(message: SetDownMessage): void {
    this.messages.push(message);
    this.inbox.push(structuredClone(message));
  }

  terminate(): void {
    this.terminated = true;
  }

  /** The jobs posted, in order. */
  get posted(): SetDownJob[] {
    return this.messages.filter(isJob);
  }

  /** Something done while the stand-in engine renders a job: what the client posts then waits for the Worker's next read. */
  whileRunning(act: (job: SetDownJob) => void): void {
    this.during = act;
  }

  ready(): void {
    this.onmessage?.(new MessageEvent("message", { data: { kind: "ready" } }));
  }

  /** The Worker's thread takes its turn: reads every message waiting, then runs its next task (one job). Whether it ran one. */
  work(): boolean {
    for (let message = this.inbox.shift(); message !== undefined; message = this.inbox.shift()) this.queue.receive(message);
    const task = this.tasks.shift();
    task?.();
    return task !== undefined;
  }

  /** The Worker's thread works until it has nothing left to do. */
  workAll(): void {
    for (let ran = this.work(); ran; ran = this.work()) {
      // Each turn is one job.
    }
  }

  /** The main thread takes the Worker's next message. Whether there was one. */
  take(): boolean {
    const data = this.outbox.shift();
    if (data === undefined) return false;
    this.taken += 1;
    this.onmessage?.(new MessageEvent("message", { data }));
    return true;
  }

  /** Both threads run until neither has anything left: the main thread takes each message as soon as it comes. */
  settle(): void {
    do {
      this.workAll();
    } while (this.take());
  }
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

const keysOf = (jobs: readonly SetDownJob[]): string[] => jobs.map((job) => job.key);

const INPUT = inputFor("chiavari-chair", "oak-boards-joists", { seed: 7 });
const RT: BandValues = [1.8, 2.2, 2.6, 2.9, 2.7, 2.0, 1.2];
const TAIL = { sampleRate: 48000, seed: 7, onsetSeconds: 0.03 } as const;

let renderers: SetDownRenderer[] = [];

/** A renderer on `worker`; disposed after the test. */
function on<W extends WorkerLike>(worker: W): { readonly renderer: SetDownRenderer; readonly worker: W } {
  const renderer = createSetDownRenderer({ createWorker: () => worker });
  if (renderer === null) throw new Error("expected a renderer");
  renderers.push(renderer);
  return { renderer, worker };
}

/** A renderer on a fresh fake Worker. */
function made(): { readonly renderer: SetDownRenderer; readonly worker: FakeSetDownWorker } {
  return on(new FakeSetDownWorker());
}

/** A renderer on a Worker running the real queue. */
function madeOnQueue(): { readonly renderer: SetDownRenderer; readonly worker: QueueWorker } {
  return on(new QueueWorker());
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

describe("every job posted when asked (R144)", () => {
  it("posts several exact renders asked in one task at once, none waiting for another's answer", () => {
    const { renderer, worker } = made();
    const keys = Array.from({ length: 6 }, (_, i) => `chair-${String(i)}`);
    for (const key of keys) track(renderer.render(INPUT, "exact", key));
    expect(keysOf(worker.posted)).toEqual(keys);
  });

  it("posts renders ahead, tails and hall impulses the moment they are asked too, whatever is outstanding", () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "ahead", "ahead-1"));
    track(renderer.tail(RT, TAIL, "room"));
    track(renderer.hall(48000, "hall"));
    track(renderer.render(INPUT, "exact", "exact-1"));
    expect(keysOf(worker.posted)).toEqual(["ahead-1", "room", "hall", "exact-1"]);
  });

  it("posts each job with its own id, its key, a render's priority and class, and what it renders", () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "exact", "chair"));
    track(renderer.render(INPUT, "ahead", "ahead|chair|1", "chair"));
    track(renderer.tail(RT, TAIL, "room"));
    const [render, ahead, tail] = worker.posted;
    expect(render).toEqual({ kind: "render", id: render?.id, key: "chair", priority: "exact", cls: null, input: INPUT });
    expect(ahead).toEqual({ kind: "render", id: ahead?.id, key: "ahead|chair|1", priority: "ahead", cls: "chair", input: INPUT });
    expect(tail).toEqual({ kind: "tail", id: tail?.id, key: "room", rt: RT, ...TAIL });
    expect(new Set([render?.id, ahead?.id, tail?.id]).size).toBe(3);
  });

  it("leaves the order to the Worker: exact renders first, then renders ahead, then tails, never stopping a running job", async () => {
    const { renderer, worker } = madeOnQueue();
    const jobs: Tracked<unknown>[] = [track(renderer.render(INPUT, "ahead", "ahead-1"))];
    // The rest are asked while the Worker renders "ahead-1": they reach it while it runs.
    worker.whileRunning((job) => {
      if (job.key !== "ahead-1") return;
      jobs.push(
        track(renderer.tail(RT, TAIL, "room")),
        track(renderer.render(INPUT, "ahead", "ahead-2")),
        track(renderer.render(INPUT, "exact", "exact-1")),
        track(renderer.render(INPUT, "exact", "exact-2")),
      );
    });
    worker.settle();
    await flush();
    expect(keysOf(worker.ran)).toEqual(["ahead-1", "exact-1", "exact-2", "ahead-2", "room"]);
    expect(jobs.map((job) => job.status)).toEqual(["resolved", "resolved", "resolved", "resolved", "resolved"]);
  });
});

describe("answers in batches (A2)", () => {
  it("resolves several jobs from one message, and acknowledges each batch as it takes it, before any promise settles", async () => {
    const { renderer, worker } = made();
    const jobs = ["a", "b", "c"].map((key) => track(renderer.render(INPUT, "exact", key)));
    worker.batch(...worker.posted.map((job) => answerFor(job)));
    expect(worker.acks).toEqual([1]);
    expect(jobs.map((job) => job.status)).toEqual(["pending", "pending", "pending"]);
    await flush();
    expect(jobs.map((job) => job.status)).toEqual(["resolved", "resolved", "resolved"]);
    worker.batch();
    expect(worker.acks).toEqual([1, 2]);
  });

  it("answers held 150 ms on the main thread still give a set's chairs their renders, all in one message", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = madeOnQueue();
    worker.ready();
    // The table's render ahead, asked at the tap: the Worker renders it and posts its answer, which the busy main thread
    // has not taken yet.
    const table = track(renderer.render(INPUT, "ahead", "ahead|table|1", "table"));
    worker.workAll();
    expect(worker.outbox).toHaveLength(1);
    // The set is placed: every chair's exact render is asked in that task, and every one is posted at once.
    const keys = Array.from({ length: 6 }, (_, i) => `chair-${String(i + 1)}`);
    const chairs = keys.map((key) => track(renderer.render(INPUT, "exact", key)));
    expect(keysOf(worker.posted)).toEqual(["ahead|table|1", ...keys]);
    // For 150 ms the main thread takes nothing; meanwhile the Worker renders every chair.
    vi.advanceTimersByTime(150);
    worker.workAll();
    expect(keysOf(worker.ran)).toEqual(["ahead|table|1", ...keys]);
    await flush();
    expect(chairs.every((chair) => chair.status === "pending")).toBe(true);
    // The main thread takes the table's answer and acknowledges it: the Worker posts every chair's render together.
    worker.take();
    worker.workAll();
    expect(worker.outbox).toHaveLength(1);
    worker.take();
    await flush();
    expect(worker.taken).toBe(2);
    expect(table.status).toBe("resolved");
    expect(chairs.map((chair) => chair.status)).toEqual(keys.map(() => "resolved"));
    expect(renderer.broken).toBe(false);
  });

  it("with no batch waiting, the first render finished comes alone, and the rest together once it is acknowledged", async () => {
    const { renderer, worker } = madeOnQueue();
    const chairs = ["chair-1", "chair-2", "chair-3", "chair-4"].map((key) => track(renderer.render(INPUT, "exact", key)));
    worker.workAll();
    expect(worker.outbox).toHaveLength(1);
    worker.take();
    await flush();
    expect(chairs.map((chair) => chair.status)).toEqual(["resolved", "pending", "pending", "pending"]);
    worker.workAll();
    worker.take();
    await flush();
    expect(chairs.map((chair) => chair.status)).toEqual(["resolved", "resolved", "resolved", "resolved"]);
    expect(worker.taken).toBe(2);
  });
});

describe("cancelling and replacing", () => {
  it("cancel asks the Worker to drop the matching jobs: one not started rejects with SetDownCancelled, one started finishes and resolves", async () => {
    const { renderer, worker } = madeOnQueue();
    const running = track(renderer.render(INPUT, "ahead", "deck|seed-1"));
    // The Worker starts "deck|seed-1" before the cancel reaches it.
    worker.work();
    const queuedAhead = track(renderer.render(INPUT, "ahead", "deck|seed-2"));
    const queuedExact = track(renderer.render(INPUT, "exact", "deck|exact"));
    const kept = track(renderer.render(INPUT, "exact", "chair|exact"));
    const keptTail = track(renderer.tail(RT, TAIL, "room"));
    renderer.cancel((key) => key.startsWith("deck|"));
    const ids = (key: string): number => worker.posted.find((job) => job.key === key)?.id ?? -1;
    expect(worker.messages.at(-1)).toEqual({ kind: "cancel", ids: [ids("deck|seed-1"), ids("deck|seed-2"), ids("deck|exact")] });

    worker.settle();
    await flush();
    for (const [dropped, key] of [[queuedAhead, "deck|seed-2"], [queuedExact, "deck|exact"]] as const) {
      expect(dropped.status).toBe("rejected");
      expect(dropped.reason).toBeInstanceOf(SetDownCancelled);
      expect(dropped.reason).toMatchObject({ name: "SetDownCancelled", reason: "cancelled", key });
    }
    expect([running.status, kept.status, keptTail.status]).toEqual(["resolved", "resolved", "resolved"]);
    expect(keysOf(worker.ran)).toEqual(["deck|seed-1", "chair|exact", "room"]);
  });

  it("a cancel racing a job's start: one that reaches the Worker first drops the job unrendered; one that comes after its start leaves it to be delivered", async () => {
    const { renderer, worker } = madeOnQueue();
    const busy = track(renderer.render(INPUT, "exact", "busy"));
    const before = track(renderer.render(INPUT, "exact", "before"));
    renderer.cancel((key) => key === "before");
    const after = track(renderer.render(INPUT, "exact", "after"));
    worker.whileRunning((job) => { if (job.key === "after") renderer.cancel((key) => key === "after"); });
    worker.settle();
    await flush();
    expect(before.reason).toMatchObject({ name: "SetDownCancelled", reason: "cancelled", key: "before" });
    expect(String(before.reason)).toMatch(/"before" was cancelled/);
    expect([busy.status, after.status]).toEqual(["resolved", "resolved"]);
    expect(keysOf(worker.ran)).toEqual(["busy", "after"]);
  });

  it("changes nothing when the match throws: nothing is posted", async () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "ahead", "first"));
    const second = track(renderer.render(INPUT, "ahead", "second"));
    expect(() => { renderer.cancel(() => { throw new Error("bad match"); }); }).toThrow("bad match");
    expect(worker.messages.filter((message) => message.kind === "cancel")).toEqual([]);
    worker.answer(worker.job("first"));
    worker.answer(worker.job("second"));
    await flush();
    expect(second.status).toBe("resolved");
  });

  it("posts nothing for a cancel that matches no outstanding job", () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "exact", "chair"));
    renderer.cancel((key) => key === "table");
    expect(worker.messages).toHaveLength(1);
  });

  it("a newer tail takes a queued older one's place, and the older rejects as replaced", async () => {
    const { renderer, worker } = madeOnQueue();
    track(renderer.render(INPUT, "ahead", "busy"));
    worker.work();
    const older = track(renderer.tail(RT, TAIL, "room-1"));
    track(renderer.render(INPUT, "ahead", "after"));
    const newer = track(renderer.tail([1, 1, 1, 1, 1, 1, 1], TAIL, "room-2"));
    worker.settle();
    await flush();
    expect(older.status).toBe("rejected");
    expect(older.reason).toMatchObject({ name: "SetDownCancelled", reason: "replaced", key: "room-1" });
    expect(String(older.reason)).toMatch(/"room-1" was replaced by a newer one/);
    expect(keysOf(worker.ran)).toEqual(["busy", "after", "room-2"]);
    expect(worker.ran.at(-1)).toMatchObject({ kind: "tail", key: "room-2", rt: [1, 1, 1, 1, 1, 1, 1] });
    expect(newer.status).toBe("resolved");
  });

  it("never replaces a running tail: both it and the newer one resolve", async () => {
    const { renderer, worker } = madeOnQueue();
    const first = track(renderer.tail(RT, TAIL, "room-1"));
    worker.work();
    const second = track(renderer.tail(RT, TAIL, "room-2"));
    worker.settle();
    await flush();
    expect([first.status, second.status]).toEqual(["resolved", "resolved"]);
  });

  it("a render ahead asked with its class takes its class's queued one's place, which rejects as replaced (R100 condition 2)", async () => {
    const { renderer, worker } = madeOnQueue();
    track(renderer.render(INPUT, "exact", "busy"));
    worker.work();
    const older = track(renderer.render(INPUT, "ahead", "ahead|chair|1", "chair"));
    const other = track(renderer.render(INPUT, "ahead", "ahead|table|2", "table"));
    const newer = track(renderer.render(INPUT, "ahead", "ahead|chair|3", "chair"));
    worker.settle();
    await flush();
    expect(older.reason).toMatchObject({ name: "SetDownCancelled", reason: "replaced", key: "ahead|chair|1" });
    expect([other.status, newer.status]).toEqual(["resolved", "resolved"]);
    expect(keysOf(worker.ran)).toEqual(["busy", "ahead|chair|3", "ahead|table|2"]);
  });
});

describe("deadlines and the cap (R144)", () => {
  it("posts a deadline for every outstanding job under the key, on the shared clock, and nothing for a key with none", () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "exact", "chair"));
    track(renderer.render(INPUT, "exact", "table"));
    track(renderer.render(INPUT, "exact", "chair"));
    renderer.deadline("chair", 1234.5);
    renderer.deadline("nothing", 99);
    const chairs = worker.posted.filter((job) => job.key === "chair").map((job) => job.id);
    expect(worker.messages.filter((message) => message.kind === "deadline")).toEqual([{ kind: "deadline", ids: chairs, atEpochMs: performance.timeOrigin + 1234.5 }]);
  });

  it("refuses a deadline that is not a finite time", () => {
    const { renderer, worker } = made();
    track(renderer.render(INPUT, "exact", "chair"));
    for (const time of [Number.NaN, Number.POSITIVE_INFINITY]) expect(() => { renderer.deadline("chair", time); }).toThrow(RangeError);
    expect(worker.messages).toHaveLength(1);
  });

  it("rejects a job the Worker dropped unrendered at its deadline with SetDownCancelled naming expired, and renders one whose deadline holds", async () => {
    const { renderer, worker } = madeOnQueue();
    const now = performance.now();
    worker.clockEpochMs = sharedClockMs(now);
    const busy = track(renderer.render(INPUT, "exact", "busy"));
    const late = track(renderer.render(INPUT, "exact", "late"));
    const onTime = track(renderer.render(INPUT, "exact", "on-time"));
    renderer.deadline("late", now + 20);
    renderer.deadline("on-time", now + 500);
    // "busy" takes 100 ms of the Worker's time.
    worker.whileRunning((job) => { if (job.key === "busy") worker.clockEpochMs += 100; });
    worker.settle();
    await flush();
    expect(late.status).toBe("rejected");
    expect(late.reason).toBeInstanceOf(SetDownCancelled);
    expect(late.reason).toMatchObject({ name: "SetDownCancelled", reason: "expired", key: "late" });
    expect(String(late.reason)).toMatch(/"late" was dropped unrendered: its deadline passed before it started/);
    expect([busy.status, onTime.status]).toEqual(["resolved", "resolved"]);
    expect(keysOf(worker.ran)).toEqual(["busy", "on-time"]);
  });

  it("rejects a job the Worker's full queue refused, or evicted for a more urgent one, with SetDownCancelled naming full", async () => {
    const { renderer, worker } = madeOnQueue();
    const halls = Array.from({ length: 33 }, (_, i) => track(renderer.hall(48000, `hall-${String(i + 1)}`)));
    const chair = track(renderer.render(INPUT, "exact", "chair"));
    worker.settle();
    await flush();
    for (const [dropped, key] of [[halls[32], "hall-33"], [halls[31], "hall-32"]] as const) {
      expect(dropped?.reason).toMatchObject({ name: "SetDownCancelled", reason: "full", key });
      expect(String(dropped?.reason)).toMatch(/the Worker's queue was full/);
    }
    expect(chair.status).toBe("resolved");
    expect(halls.slice(0, 31).every((hall) => hall.status === "resolved")).toBe(true);
    expect(keysOf(worker.ran)[0]).toBe("chair");
  });
});

describe("answers", () => {
  it("resolve a render as Float32Array views on exactly the buffers the Worker transferred", async () => {
    const { renderer, worker } = made();
    const render = track(renderer.render(INPUT, "exact", "chair"));
    const sent = worker.answer(worker.job("chair"), 6);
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
    const sent = worker.answer(worker.job("room"), 8);
    await flush();
    expect(tail.value?.left.buffer).toBe(sent.left);
    expect(tail.value?.right.buffer).toBe(sent.right);
    expect(tail.value).toMatchObject({ sampleRate: 48000, workMs: 61 });
  });

  it("carry the Worker's own render through, bytewise", async () => {
    const { renderer, worker } = made();
    const render = track(renderer.render(INPUT, "exact", "chair"));
    const { answer, transfer } = runSetDownJob(structuredClone(worker.job("chair")));
    worker.send(structuredClone({ kind: "batch", seq: 1, results: [answer] }, { transfer }));
    await flush();
    const expected = renderSetDown(INPUT);
    const value = render.value;
    if (value === undefined) throw new Error("no render");
    expect(sameSamples(value.left, expected.left)).toBe(true);
    expect(sameSamples(value.right, expected.right)).toBe(true);
    expect(value.peakDb).toBe(expected.peakDb);
  });

  it("reject only their own job when they fail a check, each result read on its own within one batch", async () => {
    const { renderer, worker } = made();
    const faults: readonly (readonly [string, (job: SetDownJob) => unknown, RegExp])[] = [
      ["the other kind", (job) => answerFor({ kind: "tail", id: job.id, key: "x", rt: RT, ...TAIL }), /tail/],
      ["a hall impulse", (job) => answerFor({ kind: "hall", id: job.id, key: "x", sampleRate: 48000 }), /hall impulse/],
      ["channels of unequal length", (job) => ({ ...answerFor(job), right: new Float32Array(3).buffer }), /length/],
      ["a channel that is not an ArrayBuffer", (job) => ({ ...answerFor(job), left: new Float32Array(4) }), /answer\.left/],
      ["a channel not whole samples", (job) => ({ ...answerFor(job), left: new ArrayBuffer(10), right: new ArrayBuffer(10) }), /whole/],
      ["another sample rate", (job) => ({ ...answerFor(job), sampleRate: 44100 }), /44100/],
      ["a refusal", (job) => ({ kind: "render", id: job.id, ok: false, error: "job.input.seed is not a whole number" }), /refused render "chair": job\.input\.seed/],
      ["a malformed answer naming it", (job) => ({ kind: "render", id: job.id, ok: true }), /answer to render "chair" is malformed/],
      ["a drop for no reason it knows", (job) => ({ kind: "drop", id: job.id, reason: "bored" }), /answer to render "chair" is malformed: drop\.reason/],
    ];
    const outcomes = faults.map(() => track(renderer.render(INPUT, "exact", "chair")));
    const last = track(renderer.render(INPUT, "exact", "last"));
    const posted = worker.posted;
    worker.batch(...faults.map(([, makeAnswer], i) => makeAnswer(posted[i] ?? worker.job("last"))), answerFor(worker.job("last")));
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

  it("ignore a result naming no outstanding job, sound or not: the job resolves on its own answer", async () => {
    const { renderer, worker } = made();
    const a = track(renderer.render(INPUT, "exact", "a"));
    const b = track(renderer.render(INPUT, "exact", "b"));
    const jobA = worker.job("a");
    worker.batch({ ...answerFor(jobA), id: jobA.id + 100 }, { kind: "render", id: jobA.id + 101, ok: true });
    await flush();
    expect([a.status, b.status]).toEqual(["pending", "pending"]);
    expect(renderer.broken).toBe(false);

    const sent = worker.answer(jobA, 5);
    await flush();
    expect(a.status).toBe("resolved");
    expect(a.value?.left.buffer).toBe(sent.left);
    expect(b.status).toBe("pending");
    worker.answer(worker.job("b"));
    await flush();
    expect(b.status).toBe("resolved");
  });

  it("leave the watch as it is when a batch settles no outstanding job", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const a = track(renderer.render(INPUT, "exact", "a"));
    vi.advanceTimersByTime(4_000);
    worker.batch({ ...answerFor(worker.job("a")), id: worker.job("a").id + 1 });
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 4_000 - 1);
    await flush();
    expect(a.status).toBe("pending");
    vi.advanceTimersByTime(1);
    await flush();
    expect(a.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(a.reason)).toMatch(/did not answer render "a" within 10 s/);
  });

  it("break the renderer when a result names no job, since no job can be failed for it, after settling the rest of its batch", async () => {
    const nameless: readonly (readonly [string, unknown, RegExp])[] = [
      ["a refusal of what was not a job, with no id", { kind: null, id: null, ok: false, error: "the job is not an object: null" }, /refused a message naming no job: the job is not an object/],
      ["not an object", "rendered", /sent a result naming no job: the answer is not an object/],
    ];
    for (const [what, result, message] of nameless) {
      const { renderer, worker } = made();
      const a = track(renderer.render(INPUT, "exact", "a"));
      const b = track(renderer.render(INPUT, "exact", "b"));
      worker.batch(answerFor(worker.job("a")), result);
      await flush();
      expect(a.status, what).toBe("resolved");
      expect(b.reason, what).toBeInstanceOf(SetDownRendererBroken);
      expect(String(b.reason), what).toMatch(message);
      expect(renderer.broken, what).toBe(true);
      expect(worker.terminated, what).toBe(true);
    }
  });

  it("break the renderer on a message that is neither the ready message nor a batch: which jobs it carried cannot be told", async () => {
    const { renderer, worker } = made();
    const a = track(renderer.render(INPUT, "exact", "a"));
    worker.send(answerFor(worker.job("a")));
    await flush();
    expect(a.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(a.reason)).toMatch(/sent a message that is not a batch of answers: message\.kind is not "batch"/);
    expect(renderer.broken).toBe(true);
  });

  it("break the renderer when a batch cannot be read: the jobs it carried cannot be told, and it cannot be acknowledged", async () => {
    const { renderer, worker } = made();
    const lost = track(renderer.render(INPUT, "exact", "lost"));
    const next = track(renderer.hall(48000, "next"));
    worker.onmessageerror?.(new MessageEvent("messageerror", { data: null }));
    await flush();
    for (const job of [lost, next]) {
      expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
      expect(String(job.reason)).toMatch(/answers could not be read/);
    }
    expect(renderer.broken).toBe(true);
  });

  it("reject a job the Worker cannot be sent, and post the next", async () => {
    const { renderer, worker } = made();
    worker.refuseKey = "uncloneable";
    const refused = track(renderer.render(INPUT, "exact", "uncloneable"));
    const next = track(renderer.render(INPUT, "exact", "next"));
    expect(keysOf(worker.posted)).toEqual(["next"]);
    worker.answer(worker.job("next"));
    await flush();
    expect(refused.status).toBe("rejected");
    expect(String(refused.reason)).toMatch(/could not be sent render "uncloneable"/);
    expect(causeOf(refused.reason)).toBeInstanceOf(DOMException);
    expect(next.status).toBe("resolved");
  });
});

describe("one read path for every answer's audio (R172)", () => {
  // Renders and tails carry two channels, a hall impulse one buffer: each is read by the same checks, in the same order,
  // with the same messages, word for word. An answer wrong in two ways is named by the first check it fails.
  it("rejects each malformed answer with the message it always had, render, tail and hall alike, the checks in their order", async () => {
    const { renderer, worker } = made();
    const cases: readonly (readonly [string, () => Promise<unknown>, string, (job: SetDownJob) => unknown, string])[] = [
      ["render, unequal channels", () => renderer.render(INPUT, "exact", "chair"), "chair", (job) => ({ ...answerFor(job), right: new Float32Array(3).buffer }), 'The set-down Worker answered render "chair" with channels of unequal length (16 and 12 bytes)'],
      ["render, not whole samples", () => renderer.render(INPUT, "exact", "chair-2"), "chair-2", (job) => ({ ...answerFor(job), left: new ArrayBuffer(10), right: new ArrayBuffer(10) }), 'The set-down Worker answered render "chair-2" with channels that are not whole 4-byte samples (10 bytes)'],
      ["render, another rate", () => renderer.render(INPUT, "exact", "chair-3"), "chair-3", (job) => ({ ...answerFor(job), sampleRate: 44100 }), 'The set-down Worker answered render "chair-3" at 44100 Hz, not the 48000 Hz asked'],
      ["render, unequal channels at another rate", () => renderer.render(INPUT, "exact", "chair-4"), "chair-4", (job) => ({ ...answerFor(job), right: new ArrayBuffer(6), sampleRate: 44100 }), 'The set-down Worker answered render "chair-4" with channels of unequal length (16 and 6 bytes)'],
      ["render, not whole samples at another rate", () => renderer.render(INPUT, "exact", "chair-5"), "chair-5", (job) => ({ ...answerFor(job), left: new ArrayBuffer(6), right: new ArrayBuffer(6), sampleRate: 44100 }), 'The set-down Worker answered render "chair-5" with channels that are not whole 4-byte samples (6 bytes)'],
      ["tail, unequal channels", () => renderer.tail(RT, TAIL, "room"), "room", (job) => ({ ...answerFor(job), left: new Float32Array(5).buffer }), 'The set-down Worker answered tail "room" with channels of unequal length (20 and 16 bytes)'],
      ["tail, not whole samples", () => renderer.tail(RT, TAIL, "room-2"), "room-2", (job) => ({ ...answerFor(job), left: new ArrayBuffer(6), right: new ArrayBuffer(6) }), 'The set-down Worker answered tail "room-2" with channels that are not whole 4-byte samples (6 bytes)'],
      ["tail, another rate", () => renderer.tail(RT, TAIL, "room-3"), "room-3", (job) => ({ ...answerFor(job), sampleRate: 96000 }), 'The set-down Worker answered tail "room-3" at 96000 Hz, not the 48000 Hz asked'],
      ["hall, no samples", () => renderer.hall(48000, "hall"), "hall", (job) => ({ ...answerFor(job), samples: new ArrayBuffer(0) }), 'The set-down Worker answered hall "hall" with no samples'],
      ["hall, not whole samples", () => renderer.hall(48000, "hall-2"), "hall-2", (job) => ({ ...answerFor(job), samples: new ArrayBuffer(10) }), 'The set-down Worker answered hall "hall-2" with samples that are not whole 4-byte samples (10 bytes)'],
      ["hall, another rate", () => renderer.hall(48000, "hall-3"), "hall-3", (job) => ({ ...answerFor(job), sampleRate: 44100 }), 'The set-down Worker answered hall "hall-3" at 44100 Hz, not the 48000 Hz asked'],
      ["hall, no samples at another rate", () => renderer.hall(48000, "hall-4"), "hall-4", (job) => ({ ...answerFor(job), samples: new ArrayBuffer(0), sampleRate: 44100 }), 'The set-down Worker answered hall "hall-4" with no samples'],
      ["hall, not whole samples at another rate", () => renderer.hall(48000, "hall-5"), "hall-5", (job) => ({ ...answerFor(job), samples: new ArrayBuffer(6), sampleRate: 44100 }), 'The set-down Worker answered hall "hall-5" with samples that are not whole 4-byte samples (6 bytes)'],
    ];
    const outcomes = cases.map(([, ask]) => track(ask()));
    worker.batch(...cases.map(([, , key, makeAnswer]) => makeAnswer(worker.job(key))));
    await flush();
    cases.forEach(([what, , , , message], i) => {
      expect(outcomes[i]?.status, what).toBe("rejected");
      expect(outcomes[i]?.reason, what).toBeInstanceOf(Error);
      expect(String(outcomes[i]?.reason), what).toBe(`Error: ${message}`);
    });
    expect(renderer.broken).toBe(false);
  });

  it("resolves sound audio as views on the buffers sent, two channels or one, at the rate asked", async () => {
    const { renderer, worker } = made();
    const render = track(renderer.render(INPUT, "exact", "chair"));
    const tail = track(renderer.tail(RT, TAIL, "room"));
    const hall = track(renderer.hall(48000, "hall"));
    const sent = [worker.job("chair"), worker.job("room"), worker.job("hall")].map((job) => answerFor(job, 5));
    worker.batch(...sent);
    await flush();
    const [r, t, h] = sent;
    if (r?.ok !== true || r.kind !== "render" || t?.ok !== true || t.kind !== "tail" || h?.ok !== true || h.kind !== "hall") throw new Error("not sound answers");
    expect(render.value?.left.buffer).toBe(r.left);
    expect(render.value?.right.buffer).toBe(r.right);
    expect(render.value?.sampleRate).toBe(48000);
    expect(tail.value?.left.buffer).toBe(t.left);
    expect(tail.value?.right.buffer).toBe(t.right);
    expect(tail.value?.left.length).toBe(5);
    expect(hall.value?.samples.buffer).toBe(h.samples);
    expect(hall.value?.samples.length).toBe(5);
    expect(hall.value?.sampleRate).toBe(48000);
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
    expect(worker.posted).toHaveLength(3);
    // A cancel or a deadline after the break posts nothing.
    renderer.cancel(() => true);
    renderer.deadline("later", 5);
    expect(worker.messages).toHaveLength(3);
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

  it("a remake carries nothing over: every job the broken Worker held rejects with SetDownRendererBroken, and the new Worker is posted none of them", async () => {
    const first = new FakeSetDownWorker();
    const breaks: unknown[] = [];
    const broken = createSetDownRenderer({ createWorker: () => first, onBreak: (error) => { breaks.push(error); } });
    if (broken === null) throw new Error("expected a renderer");
    renderers.push(broken);
    const held = [
      track(broken.render(INPUT, "exact", "chair")),
      track(broken.render(INPUT, "ahead", "ahead|chair|1", "chair")),
      track(broken.tail(RT, TAIL, "room")),
      track(broken.hall(48000, "hall")),
    ];
    first.onerror?.(new ErrorEvent("error", { message: "out of memory" }));
    await flush();
    for (const job of held) expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(breaks).toHaveLength(1);

    // The owner makes a new one (R122): it starts empty, and takes only what is asked of it.
    const { renderer, worker } = on(new FakeSetDownWorker());
    expect(worker.messages).toEqual([]);
    const again = track(renderer.render(INPUT, "exact", "chair"));
    expect(keysOf(worker.posted)).toEqual(["chair"]);
    worker.answer(worker.job("chair"));
    await flush();
    expect(again.status).toBe("resolved");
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

  it("counts the 10 s from the Worker's last answer, not from the first post", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const first = track(renderer.render(INPUT, "exact", "first"));
    const second = track(renderer.render(INPUT, "exact", "second"));
    vi.advanceTimersByTime(9_000);
    worker.answer(worker.job("first"));
    vi.advanceTimersByTime(9_999);
    await flush();
    expect(first.status).toBe("resolved");
    expect(second.status).toBe("pending");
    expect(renderer.broken).toBe(false);
    worker.answer(worker.job("second"));
    vi.advanceTimersByTime(60_000);
    await flush();
    expect(second.status).toBe("resolved");
    expect(renderer.broken).toBe(false);
    expect(worker.terminated).toBe(false);
  });

  it("keeps counting while jobs keep being asked: a new job does not give a silent Worker more time", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const first = track(renderer.render(INPUT, "exact", "first"));
    vi.advanceTimersByTime(9_000);
    track(renderer.render(INPUT, "exact", "second"));
    vi.advanceTimersByTime(1_000);
    await flush();
    expect(first.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(first.reason)).toMatch(/did not answer render "first" within 10 s \(1 more waiting\)/);
    expect(worker.terminated).toBe(true);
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

  it("stops while the page is hidden, and gives the outstanding jobs a fresh 10 s when it is visible again", async () => {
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
    const sent = worker.answer(worker.job("chair"));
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
    // Its watches went with it: nothing breaks later, and a late batch is ignored.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(LOAD_WITHIN_MS * 2);
    expect(renderer.broken).toBe(false);
    expect(() => { worker.batch(answerFor(worker.job("chair"))); }).not.toThrow();
    expect(worker.acks).toEqual([]);
    expect(() => { renderer.dispose(); }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Cancels settle (R171 limit c). A cancelled job stays outstanding until the
// Worker answers it, so every way the Worker can stop answering must settle it
// too: an error, a dispose, a hang (bounded by the answer watch, or the load
// watch before the Worker is ready, both in visible time, ruling R99).
// ---------------------------------------------------------------------------

describe("a cancel settles however the Worker stops answering (R171 limit c)", () => {
  /** The ids a cancel message carried, in the order posted. */
  const cancelledIds = (worker: FakeSetDownWorker): number[] =>
    worker.messages.flatMap((message) => (message.kind === "cancel" ? message.ids : []));

  it("an error from the Worker rejects a job whose cancel is pending, with every other job, as broken", async () => {
    const { renderer, worker } = made();
    const cancelled = track(renderer.render(INPUT, "ahead", "deck|1"));
    const alsoCancelled = track(renderer.tail(RT, TAIL, "room"));
    const kept = track(renderer.render(INPUT, "exact", "chair"));
    renderer.cancel((key) => key === "deck|1" || key === "room");
    expect(cancelledIds(worker)).toEqual([worker.job("deck|1").id, worker.job("room").id]);

    const event = new ErrorEvent("error", { message: "out of memory" });
    worker.onerror?.(event);
    await flush();
    for (const job of [cancelled, alsoCancelled, kept]) {
      expect(job.status).toBe("rejected");
      expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
      expect(causeOf(job.reason)).toBe(event);
    }
    expect(worker.terminated).toBe(true);
    // The Worker's late answer to the cancel changes nothing.
    expect(() => { worker.batch({ kind: "drop", id: worker.job("deck|1").id, reason: "cancelled" }); }).not.toThrow();
    expect(cancelled.reason).toBeInstanceOf(SetDownRendererBroken);
  });

  it("an error with only cancelled jobs outstanding settles them all", async () => {
    const { renderer, worker } = made();
    const only = track(renderer.render(INPUT, "ahead", "deck|1"));
    renderer.cancel(() => true);
    worker.onerror?.(new ErrorEvent("error", { message: "boom" }));
    await flush();
    expect(only.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(only.reason)).toMatch(/boom/);
  });

  it("a message the Worker's answers could not be read from rejects a job whose cancel is pending, as broken", async () => {
    const { renderer, worker } = made();
    const cancelled = track(renderer.render(INPUT, "ahead", "deck|1"));
    renderer.cancel((key) => key === "deck|1");
    const event = new MessageEvent("messageerror");
    worker.onmessageerror?.(event);
    await flush();
    expect(cancelled.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(causeOf(cancelled.reason)).toBe(event);
    expect(worker.terminated).toBe(true);
  });

  it("dispose rejects a job whose cancel is pending with SetDownCancelled naming disposed and its key, and ignores the Worker's late answer", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const cancelled = track(renderer.render(INPUT, "ahead", "deck|1"));
    const kept = track(renderer.render(INPUT, "exact", "chair"));
    renderer.cancel((key) => key === "deck|1");
    renderer.dispose();
    await flush();
    expect(cancelled.status).toBe("rejected");
    expect(cancelled.reason).toBeInstanceOf(SetDownCancelled);
    expect(cancelled.reason).toMatchObject({ reason: "disposed", key: "deck|1" });
    expect(kept.reason).toMatchObject({ reason: "disposed", key: "chair" });
    expect(worker.terminated).toBe(true);
    expect(() => { worker.batch({ kind: "drop", id: worker.job("deck|1").id, reason: "cancelled" }); }).not.toThrow();
    expect(cancelled.reason).toMatchObject({ reason: "disposed" });
    // Nothing is left to break the renderer afterwards.
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(ANSWER_WITHIN_MS * 2);
    expect(renderer.broken).toBe(false);
  });

  it("a Worker that never answers a cancelled job, the only one outstanding, is broken after 10 s and the job rejects as broken", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const only = track(renderer.render(INPUT, "ahead", "deck|1"));
    renderer.cancel((key) => key === "deck|1");
    // The cancel gives the Worker no more time and none less.
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    await flush();
    expect(only.status).toBe("pending");
    expect(renderer.broken).toBe(false);
    vi.advanceTimersByTime(1);
    await flush();
    expect(only.status).toBe("rejected");
    expect(only.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(only.reason)).toMatch(/did not answer render "deck\|1" within 10 s/);
    expect(worker.terminated).toBe(true);
    expect(renderer.broken).toBe(true);
  });

  it("once the others are answered, a cancelled job left alone is watched from the last answer, and the watch breaks the Worker", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const cancelled = track(renderer.render(INPUT, "ahead", "deck|1"));
    const kept = track(renderer.render(INPUT, "exact", "chair"));
    renderer.cancel((key) => key === "deck|1");
    vi.advanceTimersByTime(4_000);
    worker.answer(worker.job("chair"));
    await flush();
    expect(kept.status).toBe("resolved");
    expect(cancelled.status).toBe("pending");
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    await flush();
    expect(cancelled.status).toBe("pending");
    vi.advanceTimersByTime(1);
    await flush();
    expect(cancelled.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(renderer.broken).toBe(true);
  });

  it("a Worker that never delivers a started job whose cancel came too late is bounded the same way", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = madeOnQueue();
    worker.ready();
    const running = track(renderer.render(INPUT, "ahead", "deck|1"));
    worker.work();
    renderer.cancel((key) => key === "deck|1");
    // The Worker has the render ready, but the answer is never taken.
    expect(worker.outbox).toHaveLength(1);
    vi.advanceTimersByTime(ANSWER_WITHIN_MS);
    await flush();
    expect(running.reason).toBeInstanceOf(SetDownRendererBroken);
  });

  it("an answer to the cancel in time settles the job and stops the watch: the Worker is not broken afterwards", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const cancelled = track(renderer.render(INPUT, "ahead", "deck|1"));
    renderer.cancel((key) => key === "deck|1");
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    worker.batch({ kind: "drop", id: worker.job("deck|1").id, reason: "cancelled" });
    await flush();
    expect(cancelled.reason).toMatchObject({ name: "SetDownCancelled", reason: "cancelled", key: "deck|1" });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10 * ANSWER_WITHIN_MS);
    expect(renderer.broken).toBe(false);
    expect(worker.terminated).toBe(false);
  });

  it("a Worker that never loads, with only a cancelled job outstanding, is broken by the 30 s load watch", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    const cancelled = track(renderer.render(INPUT, "ahead", "deck|1"));
    renderer.cancel((key) => key === "deck|1");
    vi.advanceTimersByTime(LOAD_WITHIN_MS - 1);
    await flush();
    expect(cancelled.status).toBe("pending");
    vi.advanceTimersByTime(1);
    await flush();
    expect(cancelled.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(String(cancelled.reason)).toMatch(/did not load within 30 s/);
    expect(worker.terminated).toBe(true);
  });

  it("a hang while the page is hidden is bounded in visible time (R99): a cancelled job waits out the hiding, then 10 s of a visible page", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const only = track(renderer.render(INPUT, "ahead", "deck|1"));
    renderer.cancel((key) => key === "deck|1");
    vi.advanceTimersByTime(3_000);
    changeVisibility("hidden");
    // A frozen Worker looks like a hung one: neither is broken for the time the page was hidden.
    vi.advanceTimersByTime(60 * 60_000);
    await flush();
    expect(only.status).toBe("pending");
    expect(renderer.broken).toBe(false);

    changeVisibility("visible");
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    await flush();
    expect(only.status).toBe("pending");
    vi.advanceTimersByTime(1);
    await flush();
    expect(only.reason).toBeInstanceOf(SetDownRendererBroken);
    expect(worker.terminated).toBe(true);
  });

  it("a Worker that was only frozen with a hidden page answers its cancel when the page is visible again, and is not broken", async () => {
    vi.useFakeTimers();
    const { renderer, worker } = made();
    worker.ready();
    const dropped = track(renderer.render(INPUT, "ahead", "deck|1"));
    const started = track(renderer.render(INPUT, "ahead", "deck|2"));
    renderer.cancel(() => true);
    changeVisibility("hidden");
    vi.advanceTimersByTime(60 * 60_000);
    changeVisibility("visible");
    vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
    worker.batch({ kind: "drop", id: worker.job("deck|1").id, reason: "cancelled" }, answerFor(worker.job("deck|2")));
    await flush();
    expect(dropped.reason).toMatchObject({ reason: "cancelled", key: "deck|1" });
    expect(started.status).toBe("resolved");
    expect(renderer.broken).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The palette's hall impulse (T-700, ruling R147): a job like a tail, queued
// Worker-side with the tails behind every exact render and render ahead, never
// replaced, cancelled by key.
// ---------------------------------------------------------------------------

describe("the hall impulse: a job for the Worker, not the main thread (R147)", () => {
  const HALL_RATE = 48000;

  describe("its place in the queue", () => {
    it("runs a hall impulse behind every exact render and render ahead, in turn with tails, never stopping a running job", async () => {
      const { renderer, worker } = madeOnQueue();
      const jobs: Tracked<unknown>[] = [track(renderer.render(INPUT, "ahead", "ahead-1"))];
      worker.whileRunning((job) => {
        if (job.key !== "ahead-1") return;
        jobs.push(
          track(renderer.hall(HALL_RATE, "hall")),
          track(renderer.tail(RT, TAIL, "room")),
          track(renderer.render(INPUT, "ahead", "ahead-2")),
          // Asked after the hall impulse, an exact render still goes first.
          track(renderer.render(INPUT, "exact", "exact-1")),
          track(renderer.render(INPUT, "exact", "exact-2")),
        );
      });
      worker.settle();
      await flush();
      expect(keysOf(worker.ran)).toEqual(["ahead-1", "exact-1", "exact-2", "ahead-2", "hall", "room"]);
      expect(jobs.every((job) => job.status === "resolved")).toBe(true);
    });

    it("never pre-empts a running hall impulse: an exact render asked while it runs waits for it, then goes next", async () => {
      const { renderer, worker } = madeOnQueue();
      const hall = track(renderer.hall(HALL_RATE, "hall"));
      worker.work();
      const ahead = track(renderer.render(INPUT, "ahead", "ahead"));
      const exact = track(renderer.render(INPUT, "exact", "exact"));
      worker.settle();
      await flush();
      expect([hall.status, exact.status, ahead.status]).toEqual(["resolved", "resolved", "resolved"]);
      expect(keysOf(worker.ran)).toEqual(["hall", "exact", "ahead"]);
    });

    it("posts the job with its own id, its key and the rate asked", () => {
      const { renderer, worker } = made();
      track(renderer.render(INPUT, "exact", "chair"));
      track(renderer.hall(44100, "palette-hall"));
      const [render, hall] = worker.posted;
      expect(hall).toEqual({ kind: "hall", id: hall?.id, key: "palette-hall", sampleRate: 44100 });
      expect(hall?.id).not.toBe(render?.id);
    });
  });

  describe("replacing and cancelling", () => {
    it("is not replaced by a tail, nor a tail by it: a newer tail takes its older tail's place and the hall impulse keeps its own", async () => {
      const { renderer, worker } = madeOnQueue();
      track(renderer.render(INPUT, "ahead", "busy"));
      worker.work();
      const olderTail = track(renderer.tail(RT, TAIL, "room-1"));
      const hall = track(renderer.hall(HALL_RATE, "hall"));
      const newerTail = track(renderer.tail([1, 1, 1, 1, 1, 1, 1], TAIL, "room-2"));
      worker.settle();
      await flush();
      expect(olderTail.status).toBe("rejected");
      expect(olderTail.reason).toMatchObject({ name: "SetDownCancelled", reason: "replaced", key: "room-1" });
      expect(keysOf(worker.ran)).toEqual(["busy", "room-2", "hall"]);
      expect([hall.status, newerTail.status]).toEqual(["resolved", "resolved"]);
    });

    it("replaces no queued tail when it is asked for", async () => {
      const { renderer, worker } = madeOnQueue();
      track(renderer.render(INPUT, "ahead", "busy"));
      worker.work();
      const tail = track(renderer.tail(RT, TAIL, "room"));
      const hall = track(renderer.hall(HALL_RATE, "hall"));
      worker.settle();
      await flush();
      expect([tail.status, hall.status]).toEqual(["resolved", "resolved"]);
      expect(keysOf(worker.ran)).toEqual(["busy", "room", "hall"]);
    });

    it("is not latest-wins: two hall impulses queued both render, in the order asked, even at different rates", async () => {
      const { renderer, worker } = madeOnQueue();
      const first = track(renderer.hall(HALL_RATE, "hall-1"));
      const second = track(renderer.hall(44100, "hall-2"));
      const third = track(renderer.hall(96000, "hall-2"));
      worker.settle();
      await flush();
      expect(keysOf(worker.ran)).toEqual(["hall-1", "hall-2", "hall-2"]);
      expect(worker.ran.map((job) => (job.kind === "hall" ? job.sampleRate : null))).toEqual([48000, 44100, 96000]);
      expect([first.value?.sampleRate, second.value?.sampleRate, third.value?.sampleRate]).toEqual([48000, 44100, 96000]);
    });

    it("cancel drops a queued hall impulse by its key with SetDownCancelled, and keeps the rest", async () => {
      const { renderer, worker } = madeOnQueue();
      track(renderer.render(INPUT, "ahead", "busy"));
      worker.work();
      const dropped = track(renderer.hall(HALL_RATE, "palette|hall"));
      const kept = track(renderer.hall(HALL_RATE, "other|hall"));
      const tail = track(renderer.tail(RT, TAIL, "room"));
      renderer.cancel((key) => key.startsWith("palette|"));
      worker.settle();
      await flush();
      expect(dropped.status).toBe("rejected");
      expect(dropped.reason).toBeInstanceOf(SetDownCancelled);
      expect(dropped.reason).toMatchObject({ name: "SetDownCancelled", reason: "cancelled", key: "palette|hall" });
      expect([kept.status, tail.status]).toEqual(["resolved", "resolved"]);
      expect(keysOf(worker.ran)).toEqual(["busy", "other|hall", "room"]);
    });

    it("cancel never drops a hall impulse the Worker has started", async () => {
      const { renderer, worker } = madeOnQueue();
      const hall = track(renderer.hall(HALL_RATE, "palette|hall"));
      worker.work();
      renderer.cancel(() => true);
      worker.settle();
      await flush();
      expect(hall.status).toBe("resolved");
      expect(hall.value?.samples).toBeInstanceOf(Float32Array);
    });
  });

  describe("its answer", () => {
    it("resolves as a Float32Array view on exactly the buffer the Worker transferred, with the rate and the Worker's time", async () => {
      const { renderer, worker } = made();
      const hall = track(renderer.hall(44100, "hall"));
      const sent = worker.answer(worker.job("hall"), 6);
      await flush();
      const value = hall.value;
      if (value === undefined) throw new Error("no hall impulse");
      expect(value.samples).toBeInstanceOf(Float32Array);
      expect(value.samples.buffer).toBe(sent.left);
      expect(Array.from(value.samples)).toEqual([0, 1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6].map(Math.fround));
      expect(value).toMatchObject({ sampleRate: 44100, workMs: 33 });
    });

    it("carries the Worker's own impulse through, sample for sample as renderHallImpulse makes it", async () => {
      const { renderer, worker } = made();
      const hall = track(renderer.hall(HALL_RATE, "hall"));
      const { answer, transfer } = runSetDownJob(structuredClone(worker.job("hall")));
      worker.send(structuredClone({ kind: "batch", seq: 1, results: [answer] }, { transfer }));
      await flush();
      const value = hall.value;
      if (value === undefined) throw new Error("no hall impulse");
      expect(sameSamples(value.samples, renderHallImpulse(HALL_RATE))).toBe(true);
      expect(value.sampleRate).toBe(HALL_RATE);
      expect(value.workMs).toBeGreaterThanOrEqual(0);
    });

    it("rejects only its own job when its answer fails a check", async () => {
      const { renderer, worker } = made();
      const faults: readonly (readonly [string, (job: SetDownJob) => unknown, RegExp])[] = [
        ["a tail", (job) => answerFor({ kind: "tail", id: job.id, key: "x", rt: RT, ...TAIL }), /answered hall "hall" with a tail/],
        ["a render", (job) => answerFor({ kind: "render", id: job.id, key: "x", priority: "exact", cls: null, input: INPUT }), /answered hall "hall" with a render/],
        ["another sample rate", (job) => ({ ...answerFor(job), sampleRate: 44100 }), /44100 Hz, not the 48000 Hz asked/],
        ["samples that are not whole 4-byte samples", (job) => ({ ...answerFor(job), samples: new ArrayBuffer(10) }), /whole/],
        ["no samples at all", (job) => ({ ...answerFor(job), samples: new ArrayBuffer(0) }), /no samples/],
        ["samples that are not an ArrayBuffer", (job) => ({ ...answerFor(job), samples: new Float32Array(4) }), /answer\.samples/],
        ["a refusal", (job) => ({ kind: "hall", id: job.id, ok: false, error: "job.sampleRate is not a sample rate" }), /refused hall "hall": job\.sampleRate/],
      ];
      const outcomes = faults.map(() => track(renderer.hall(HALL_RATE, "hall")));
      const last = track(renderer.hall(HALL_RATE, "last"));
      const posted = worker.posted;
      worker.batch(...faults.map(([, makeAnswer], i) => makeAnswer(posted[i] ?? worker.job("last"))), answerFor(worker.job("last")));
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

    it("rejects a tail whose answer is a hall impulse", async () => {
      const { renderer, worker } = made();
      const tail = track(renderer.tail(RT, TAIL, "room"));
      worker.batch(answerFor({ kind: "hall", id: worker.job("room").id, key: "x", sampleRate: TAIL.sampleRate }));
      await flush();
      expect(tail.status).toBe("rejected");
      expect(String(tail.reason)).toMatch(/answered tail "room" with a hall impulse/);
      expect(renderer.broken).toBe(false);
    });

    it("rejects a hall impulse the Worker cannot be sent, and posts the next", async () => {
      const { renderer, worker } = made();
      worker.refuseKey = "uncloneable";
      const refused = track(renderer.hall(HALL_RATE, "uncloneable"));
      const next = track(renderer.hall(HALL_RATE, "next"));
      expect(keysOf(worker.posted)).toEqual(["next"]);
      worker.answer(worker.job("next"));
      await flush();
      expect(String(refused.reason)).toMatch(/could not be sent hall "uncloneable"/);
      expect(next.status).toBe("resolved");
    });
  });

  describe("a Worker that stops, and dispose", () => {
    it("a Worker error rejects every hall impulse it held with its cause, and later hall calls reject at once", async () => {
      const { renderer, worker } = made();
      const running = track(renderer.hall(HALL_RATE, "hall-1"));
      const queued = track(renderer.hall(HALL_RATE, "hall-2"));
      const event = new ErrorEvent("error", { message: "Uncaught SyntaxError: Unexpected token" });
      worker.onerror?.(event);
      await flush();
      for (const job of [running, queued]) {
        expect(job.status).toBe("rejected");
        expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
        expect(String(job.reason)).toMatch(/Unexpected token/);
        expect(causeOf(job.reason)).toBe(event);
      }
      expect(worker.terminated).toBe(true);
      expect(renderer.broken).toBe(true);

      const later = track(renderer.hall(HALL_RATE, "later"));
      await flush();
      expect(later.status).toBe("rejected");
      expect(later.reason).toBeInstanceOf(SetDownRendererBroken);
      expect(causeOf(later.reason)).toBe(running.reason);
      expect(worker.posted).toHaveLength(2);
    });

    it("no answer within 10 s of posting a hall impulse to a ready Worker breaks it, naming the hall impulse", async () => {
      vi.useFakeTimers();
      const { renderer, worker } = made();
      worker.ready();
      const hall = track(renderer.hall(HALL_RATE, "hall"));
      const queued = track(renderer.hall(HALL_RATE, "queued"));
      vi.advanceTimersByTime(ANSWER_WITHIN_MS - 1);
      await flush();
      expect(hall.status).toBe("pending");
      vi.advanceTimersByTime(1);
      await flush();
      for (const job of [hall, queued]) {
        expect(job.reason).toBeInstanceOf(SetDownRendererBroken);
        expect(String(job.reason)).toMatch(/did not answer hall "hall" within 10 s/);
      }
      expect(renderer.broken).toBe(true);
      expect(worker.terminated).toBe(true);
    });

    it("dispose rejects every hall impulse it held with SetDownCancelled, and a later hall call rejects at once", async () => {
      const { renderer, worker } = made();
      const running = track(renderer.hall(HALL_RATE, "hall-1"));
      const queued = track(renderer.hall(HALL_RATE, "hall-2"));
      renderer.dispose();
      await flush();
      for (const job of [running, queued]) {
        expect(job.status).toBe("rejected");
        expect(job.reason).toBeInstanceOf(SetDownCancelled);
        expect(job.reason).toMatchObject({ reason: "disposed" });
      }
      expect(worker.terminated).toBe(true);

      const later = track(renderer.hall(HALL_RATE, "later"));
      await flush();
      expect(later.reason).toMatchObject({ name: "SetDownCancelled", reason: "disposed", key: null });
      expect(worker.posted).toHaveLength(2);
    });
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

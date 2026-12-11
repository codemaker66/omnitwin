import { afterEach, describe, expect, it, vi } from "vitest";
import type { BandValues } from "../bands.js";
import type { SetDownJobResult } from "../worker-jobs.js";
import { SET_DOWN_QUEUE_CAP, createSetDownQueue, epochNowMs, inTaskOfItsOwn } from "../worker-queue.js";
import {
  sharedClockMs,
  type SetDownAnswer,
  type SetDownBatch,
  type SetDownHallJob,
  type SetDownJob,
  type SetDownRenderJob,
  type SetDownResult,
  type SetDownTailJob,
} from "../worker-protocol.js";
import { inputFor } from "./set-down-kit.js";

// ---------------------------------------------------------------------------
// The set-down Worker's queue (R144 and R100 condition 2), run as the
// Worker runs it but with a stand-in engine, a fake clock, a fake post and a
// task list the test turns by hand: priority and FIFO, a running job never
// pre-empted, one render ahead per class, a tail's latest wins, a hall impulse
// never replaced, the cap, expiry on the shared clock, every message read
// between jobs, and batches held until acknowledged. Then the task of its own
// each job runs in, including when its channel's message is held back.
// ---------------------------------------------------------------------------

const INPUT = inputFor("chiavari-chair", "oak-boards-joists", { seed: 7 });
const RT: BandValues = [1.8, 2.2, 2.6, 2.9, 2.7, 2.0, 1.2];

let lastId = 0;

function exact(key: string, cls: string | null = null): SetDownRenderJob {
  return { kind: "render", id: (lastId += 1), key, priority: "exact", cls, input: INPUT };
}

function ahead(key: string, cls: string | null = null): SetDownRenderJob {
  return { kind: "render", id: (lastId += 1), key, priority: "ahead", cls, input: INPUT };
}

function tail(key: string): SetDownTailJob {
  return { kind: "tail", id: (lastId += 1), key, rt: RT, sampleRate: 48000, seed: 7, onsetSeconds: 0.03 };
}

function hall(key: string): SetDownHallJob {
  return { kind: "hall", id: (lastId += 1), key, sampleRate: 48000 };
}

/** What the stand-in engine answers: a job's kind, with fresh buffers of four samples. */
function answerFor(job: SetDownJob): SetDownJobResult {
  const left = new Float32Array(4).buffer;
  const right = new Float32Array(4).buffer;
  if (job.kind === "hall") return { answer: { kind: "hall", id: job.id, ok: true, samples: left, sampleRate: 48000, workMs: 1 }, transfer: [left] };
  if (job.kind === "tail") return { answer: { kind: "tail", id: job.id, ok: true, left, right, sampleRate: 48000, workMs: 1 }, transfer: [left, right] };
  return { answer: { kind: "render", id: job.id, ok: true, left, right, sampleRate: 48000, peakDb: -18, onsetSeconds: 0.002, limitDb: 0, workMs: 1 }, transfer: [left, right] };
}

interface Posted {
  readonly batch: SetDownBatch;
  readonly transfer: readonly ArrayBuffer[];
}

/** A queue on a stand-in engine, a clock the test sets, a post that keeps each batch, and tasks the test runs one by one. */
function rig(clock: (() => number) | null = null) {
  const ran: SetDownJob[] = [];
  const posted: Posted[] = [];
  const tasks: (() => void)[] = [];
  const answers = new Map<number, SetDownAnswer>();
  const time = { nowEpochMs: 1_000_000 };
  let during: ((job: SetDownJob) => void) | null = null;
  const queue = createSetDownQueue({
    run: (job) => {
      ran.push(job);
      during?.(job);
      const result = answerFor(job);
      answers.set(job.id, result.answer);
      return result;
    },
    post: (batch, transfer) => { posted.push({ batch, transfer }); },
    schedule: (task) => { tasks.push(task); },
    ...(clock === null ? { nowEpochMs: () => time.nowEpochMs } : {}),
  });
  const send = (...jobs: SetDownJob[]): void => { for (const job of jobs) queue.receive(structuredClone(job)); };
  const ack = (): void => {
    const last = posted.at(-1);
    if (last !== undefined) queue.receive({ kind: "ack", seq: last.batch.seq });
  };
  /** Runs the next task the queue asked for: one job. */
  const turn = (): boolean => {
    const task = tasks.shift();
    task?.();
    return task !== undefined;
  };
  return {
    queue,
    ran,
    posted,
    tasks,
    time,
    answers,
    send,
    ack,
    turn,
    /** Runs every job, the client acknowledging each batch as it comes, as an idle main thread would. */
    drain(): void {
      ack();
      while (turn()) ack();
    },
    /** Something done while the stand-in engine runs a job: what reaches the queue then is read before the next job. */
    whileRunning(act: (job: SetDownJob) => void): void { during = act; },
    keysRun: (): string[] => ran.map((job) => job.key),
    results: (): SetDownResult[] => posted.flatMap(({ batch }) => batch.results),
    /** What became of the job: "answered", or the reason it was dropped. */
    outcome(job: SetDownJob): string | undefined {
      const result = posted.flatMap(({ batch }) => batch.results).find((one) => one.id === job.id);
      if (result === undefined) return undefined;
      if (result.kind === "drop") return result.reason;
      return result.ok ? "answered" : `refused: ${result.error}`;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the order jobs run in", () => {
  it("runs exact renders first, then renders ahead, then tails and hall impulses, each in the order asked", () => {
    const q = rig();
    q.send(ahead("ahead-1"), tail("room"), hall("hall"), ahead("ahead-2"), exact("exact-1"), exact("exact-2"));
    q.drain();
    expect(q.keysRun()).toEqual(["exact-1", "exact-2", "ahead-1", "ahead-2", "room", "hall"]);
  });

  it("runs one job in each task, and asks for a task of its own for the next, never a loop", () => {
    const q = rig();
    q.send(exact("a"), exact("b"), exact("c"));
    expect(q.tasks).toHaveLength(1);
    expect(q.ran).toHaveLength(0);
    q.turn();
    expect(q.keysRun()).toEqual(["a"]);
    expect(q.tasks).toHaveLength(1);
    q.turn();
    expect(q.keysRun()).toEqual(["a", "b"]);
    q.turn();
    expect(q.keysRun()).toEqual(["a", "b", "c"]);
    expect(q.tasks).toHaveLength(0);
  });

  it("never stops a running job: an exact render that comes while a tail runs goes next, after it", () => {
    const q = rig();
    const room = tail("room");
    const chair = exact("chair");
    q.send(room);
    q.whileRunning((job) => { if (job.key === "room") q.send(chair); });
    q.turn();
    expect(q.keysRun()).toEqual(["room"]);
    expect(q.outcome(room)).toBe("answered");
    q.drain();
    expect(q.keysRun()).toEqual(["room", "chair"]);
  });

  it("reads every message waiting before it chooses the next job: a cancel and an exact render posted while a job ran", () => {
    const q = rig();
    const deck = ahead("deck");
    const room = tail("room");
    q.send(deck, room);
    q.turn();
    expect(q.keysRun()).toEqual(["deck"]);
    // Both reach the Worker while "deck" runs, so they are read before it chooses again.
    const chair = exact("chair");
    q.send(chair);
    q.queue.receive({ kind: "cancel", ids: [room.id] });
    q.drain();
    expect(q.keysRun()).toEqual(["deck", "chair"]);
    expect(q.outcome(room)).toBe("cancelled");
  });
});

describe("one render ahead per class (R100 condition 2)", () => {
  it("a newer render ahead of a class whose render ahead is still queued takes its place, and the older is dropped as replaced", () => {
    const q = rig();
    const older = ahead("ahead|chair|1", "chair");
    const table = ahead("ahead|table|2", "table");
    const newer = ahead("ahead|chair|3", "chair");
    q.send(older, table, newer);
    q.drain();
    expect(q.outcome(older)).toBe("replaced");
    // In the older one's place: before the table's, asked between them.
    expect(q.keysRun()).toEqual(["ahead|chair|3", "ahead|table|2"]);
  });

  it("one whose class's render ahead is running waits behind it, and the newest waiting takes a waiting one's place", () => {
    const q = rig();
    const running = ahead("ahead|chair|1", "chair");
    const second = ahead("ahead|chair|2", "chair");
    const third = ahead("ahead|chair|3", "chair");
    q.send(running);
    q.whileRunning((job) => { if (job.id === running.id) q.send(second, third); });
    q.drain();
    expect(q.keysRun()).toEqual(["ahead|chair|1", "ahead|chair|3"]);
    expect(q.outcome(running)).toBe("answered");
    expect(q.outcome(second)).toBe("replaced");
    expect(q.outcome(third)).toBe("answered");
  });

  it("a cancel drops a queued render ahead; one already running finishes and its answer is delivered, to be kept as a variant", () => {
    const q = rig();
    const queued = ahead("ahead|chair|1", "chair");
    q.send(exact("busy"), queued);
    q.queue.receive({ kind: "cancel", ids: [queued.id] });
    const running = ahead("ahead|chair|2", "chair");
    q.send(running);
    q.whileRunning((job) => { if (job.id === running.id) q.queue.receive({ kind: "cancel", ids: [running.id] }); });
    q.drain();
    expect(q.outcome(queued)).toBe("cancelled");
    expect(q.outcome(running)).toBe("answered");
    expect(q.keysRun()).toEqual(["busy", "ahead|chair|2"]);
  });

  it("replaces only a render ahead of the same named class: not another class's, not one with no class, not an exact render", () => {
    const q = rig();
    const jobs = [ahead("a", "chair"), ahead("b", "table"), ahead("c"), ahead("d"), exact("e", "chair"), exact("f", "chair")];
    q.send(...jobs);
    q.drain();
    for (const job of jobs) expect(q.outcome(job), job.key).toBe("answered");
    expect(q.keysRun()).toEqual(["e", "f", "a", "b", "c", "d"]);
  });
});

describe("tails and hall impulses", () => {
  it("a newer tail takes a queued older one's place (latest wins), and the older is dropped as replaced", () => {
    const q = rig();
    const busy = ahead("busy");
    const older = tail("room-1");
    const after = hall("after");
    const newer = tail("room-2");
    q.send(busy, older, after, newer);
    q.drain();
    expect(q.outcome(older)).toBe("replaced");
    expect(q.keysRun()).toEqual(["busy", "room-2", "after"]);
  });

  it("never replaces a running tail: both it and the newer one are answered", () => {
    const q = rig();
    const first = tail("room-1");
    const second = tail("room-2");
    q.send(first);
    q.whileRunning((job) => { if (job.id === first.id) q.send(second); });
    q.drain();
    expect([q.outcome(first), q.outcome(second)]).toEqual(["answered", "answered"]);
  });

  it("never replaces a hall impulse, and a hall impulse replaces nothing: every one is rendered, in turn with the tails", () => {
    const q = rig();
    const olderTail = tail("room-1");
    const newerTail = tail("room-2");
    q.send(hall("hall-1"), olderTail, hall("hall-2"), hall("hall-2"), newerTail);
    q.drain();
    expect(q.outcome(olderTail)).toBe("replaced");
    expect(q.keysRun()).toEqual(["hall-1", "room-2", "hall-2", "hall-2"]);
  });
});

describe("the cap", () => {
  it(`holds at most ${String(SET_DOWN_QUEUE_CAP)} jobs waiting, the running one aside: one more of the lowest priority is refused as full`, () => {
    expect(SET_DOWN_QUEUE_CAP).toBe(32);
    const q = rig();
    const running = tail("room");
    const halls = Array.from({ length: SET_DOWN_QUEUE_CAP + 1 }, (_, i) => hall(`hall-${String(i + 1)}`));
    q.send(running);
    q.whileRunning((job) => { if (job.id === running.id) q.send(...halls); });
    q.drain();
    expect(q.outcome(halls.at(-1) ?? running)).toBe("full");
    expect(halls.slice(0, -1).every((job) => q.outcome(job) === "answered")).toBe(true);
    expect(q.ran).toHaveLength(1 + SET_DOWN_QUEUE_CAP);
  });

  it("a job that comes when it is full takes the place of the most recently queued job of a lower priority, which is dropped as full", () => {
    // Halls queued first, renders ahead after: the newest of the lower lanes is a render ahead.
    const first = rig();
    const halls = Array.from({ length: 10 }, (_, i) => hall(`hall-${String(i)}`));
    const aheads = Array.from({ length: SET_DOWN_QUEUE_CAP - 10 }, (_, i) => ahead(`ahead-${String(i)}`));
    first.send(...halls, ...aheads);
    const chair = exact("chair");
    first.send(chair);
    first.drain();
    expect(first.outcome(chair)).toBe("answered");
    expect(first.outcome(aheads.at(-1) ?? chair)).toBe("full");
    expect(first.results().filter((result) => result.kind === "drop")).toHaveLength(1);

    // Renders ahead first, then halls: the newest of the lower lanes is a hall impulse. A render ahead evicts one too.
    const second = rig();
    const aheads2 = Array.from({ length: SET_DOWN_QUEUE_CAP - 10 }, (_, i) => ahead(`ahead-${String(i)}`));
    const halls2 = Array.from({ length: 10 }, (_, i) => hall(`hall-${String(i)}`));
    second.send(...aheads2, ...halls2);
    const chair2 = exact("chair");
    const deck = ahead("deck");
    second.send(chair2, deck);
    second.drain();
    expect(second.outcome(halls2.at(-1) ?? chair2)).toBe("full");
    expect(second.outcome(halls2.at(-2) ?? chair2)).toBe("full");
    expect([second.outcome(chair2), second.outcome(deck)]).toEqual(["answered", "answered"]);
  });

  it("refuses a job that comes when it is full and nothing queued is of a lower priority", () => {
    const q = rig();
    const exacts = Array.from({ length: SET_DOWN_QUEUE_CAP }, (_, i) => exact(`chair-${String(i)}`));
    const late = exact("late");
    const deck = ahead("deck");
    q.send(...exacts, late, deck);
    q.drain();
    expect([q.outcome(late), q.outcome(deck)]).toEqual(["full", "full"]);
    expect(exacts.every((job) => q.outcome(job) === "answered")).toBe(true);
  });

  it("drops a queued job whose deadline has passed before refusing or evicting a live one", () => {
    const q = rig();
    const halls = Array.from({ length: SET_DOWN_QUEUE_CAP }, (_, i) => hall(`hall-${String(i)}`));
    q.send(...halls);
    q.queue.receive({ kind: "deadline", ids: [halls[3]?.id ?? 0], atEpochMs: q.time.nowEpochMs - 1 });
    const more = hall("more");
    q.send(more);
    q.drain();
    expect(q.outcome(halls[3] ?? more)).toBe("expired");
    expect(q.outcome(more)).toBe("answered");
    expect(q.results().filter((result) => result.kind === "drop")).toHaveLength(1);
  });
});

describe("deadlines on the shared clock", () => {
  it("drops a job unrendered, as expired, whose deadline has passed when it would start, and runs one whose deadline has not", () => {
    const q = rig();
    const busy = exact("busy");
    const late = exact("late");
    const atStart = exact("at-start");
    const onTime = exact("on-time");
    q.send(busy, late, atStart, onTime);
    const start = q.time.nowEpochMs;
    q.queue.receive({ kind: "deadline", ids: [late.id], atEpochMs: start + 20 });
    q.queue.receive({ kind: "deadline", ids: [atStart.id], atEpochMs: start + 50 });
    q.queue.receive({ kind: "deadline", ids: [onTime.id], atEpochMs: start + 51 });
    // "busy" takes 50 ms: the next job could start at start + 50.
    q.whileRunning((job) => { if (job.id === busy.id) q.time.nowEpochMs += 50; });
    q.drain();
    expect(q.outcome(late)).toBe("expired");
    // Not started by then: dropped.
    expect(q.outcome(atStart)).toBe("expired");
    expect(q.outcome(onTime)).toBe("answered");
    expect(q.keysRun()).toEqual(["busy", "on-time"]);
  });

  it("changes nothing with a deadline for a job running, done or never sent", () => {
    const q = rig();
    const running = exact("running");
    const done = exact("done");
    q.send(done);
    q.drain();
    q.send(running);
    q.whileRunning((job) => {
      if (job.id === running.id) q.queue.receive({ kind: "deadline", ids: [running.id, done.id, 999_999], atEpochMs: 0 });
    });
    q.drain();
    expect([q.outcome(done), q.outcome(running)]).toEqual(["answered", "answered"]);
    expect(q.results()).toHaveLength(2);
  });

  it("reads its clock as performance.timeOrigin + performance.now(), the clock the main thread's deadlines are sent on", () => {
    vi.spyOn(performance, "now").mockReturnValue(5_000);
    expect(epochNowMs()).toBe(performance.timeOrigin + 5_000);
    expect(sharedClockMs(5_000)).toBe(performance.timeOrigin + 5_000);
    const q = rig(epochNowMs);
    const passed = exact("passed");
    const coming = exact("coming");
    q.send(passed, coming);
    q.queue.receive({ kind: "deadline", ids: [passed.id], atEpochMs: sharedClockMs(5_000) });
    q.queue.receive({ kind: "deadline", ids: [coming.id], atEpochMs: sharedClockMs(5_001) });
    q.drain();
    expect([q.outcome(passed), q.outcome(coming)]).toEqual(["expired", "answered"]);
  });
});

describe("batches until acknowledged (R144)", () => {
  it("posts every result finished since its last post together, buffers transferred, then nothing until that batch is acknowledged", () => {
    const q = rig();
    const [a, b, c] = [exact("a"), exact("b"), exact("c")];
    q.send(a, b, c);
    q.turn();
    expect(q.posted).toHaveLength(1);
    expect(q.posted[0]?.batch).toMatchObject({ kind: "batch", seq: 1, results: [{ kind: "render", id: a.id, ok: true }] });
    q.turn();
    q.turn();
    // b and c are done; the first batch is not acknowledged.
    expect(q.posted).toHaveLength(1);
    q.queue.receive({ kind: "ack", seq: 1 });
    expect(q.posted).toHaveLength(2);
    const second = q.posted[1];
    expect(second?.batch.seq).toBe(2);
    expect(second?.batch.results.map((result) => result.id)).toEqual([b.id, c.id]);
    // Exactly the answers' own buffers, each once.
    const answerB = q.answers.get(b.id);
    const answerC = q.answers.get(c.id);
    if (answerB?.ok !== true || answerB.kind !== "render" || answerC?.ok !== true || answerC.kind !== "render") throw new Error("expected renders");
    expect(second?.transfer).toEqual([answerB.left, answerB.right, answerC.left, answerC.right]);
    expect(second?.transfer[0]).toBe(answerB.left);
  });

  it("an acknowledgement of another batch changes nothing", () => {
    const q = rig();
    q.send(exact("a"), exact("b"));
    q.turn();
    q.turn();
    q.queue.receive({ kind: "ack", seq: 7 });
    expect(q.posted).toHaveLength(1);
    q.queue.receive({ kind: "ack", seq: 1 });
    expect(q.posted).toHaveLength(2);
  });

  it("sends drops in the same batches as answers, in the order they happened", () => {
    const q = rig();
    const [first, dropped, second] = [exact("first"), ahead("dropped"), exact("second")];
    q.send(first, dropped, second);
    q.turn();
    q.queue.receive({ kind: "cancel", ids: [dropped.id] });
    q.turn();
    expect(q.posted).toHaveLength(1);
    q.ack();
    expect(q.posted[1]?.batch.results).toEqual([
      { kind: "drop", id: dropped.id, reason: "cancelled" },
      expect.objectContaining({ kind: "render", id: second.id, ok: true }),
    ]);
  });

  it("posts a drop at once when no batch is waiting to be acknowledged", () => {
    const q = rig();
    const dropped = ahead("dropped");
    q.send(dropped);
    q.queue.receive({ kind: "cancel", ids: [dropped.id] });
    expect(q.posted.map(({ batch }) => batch.results)).toEqual([[{ kind: "drop", id: dropped.id, reason: "cancelled" }]]);
    expect(q.posted[0]?.transfer).toEqual([]);
  });

  it("names each buffer once in a transfer, even where two answers share one", () => {
    const shared = new Float32Array(4).buffer;
    const posted: Posted[] = [];
    const tasks: (() => void)[] = [];
    const queue = createSetDownQueue({
      run: (job) => ({ answer: { kind: "hall", id: job.id, ok: true, samples: shared, sampleRate: 48000, workMs: 1 }, transfer: [shared] }),
      post: (batch, transfer) => { posted.push({ batch, transfer }); },
      schedule: (task) => { tasks.push(task); },
      nowEpochMs: () => 0,
    });
    queue.receive(hall("one"));
    queue.receive(hall("two"));
    queue.receive(hall("three"));
    for (let task = tasks.shift(); task !== undefined; task = tasks.shift()) task();
    queue.receive({ kind: "ack", seq: 1 });
    expect(posted.map(({ transfer }) => transfer)).toEqual([[shared], [shared]]);
    expect(posted[1]?.batch.results).toHaveLength(2);
    expect(() => structuredClone(posted[1]?.batch, { transfer: [...(posted[1]?.transfer ?? [])] })).not.toThrow();
  });
});

describe("messages it cannot read", () => {
  it("refuses a malformed job at once, by its kind and id, naming the field at fault, and never queues it", () => {
    const q = rig();
    q.queue.receive({ ...exact("bad"), priority: "soon" });
    q.ack();
    q.queue.receive({ ...tail("room"), sampleRate: Number.NaN });
    q.drain();
    expect(q.ran).toHaveLength(0);
    const [render, room] = q.results();
    expect(render).toMatchObject({ kind: "render", ok: false });
    expect(room).toMatchObject({ kind: "tail", ok: false });
    expect(render?.kind === "render" && !render.ok ? render.error : "").toMatch(/job\.priority/);
    expect(room?.kind === "tail" && !room.ok ? room.error : "").toMatch(/job\.sampleRate/);
  });

  it("refuses a message that is no job, cancel, deadline or acknowledgement with neither kind nor id", () => {
    const q = rig();
    for (const value of [null, "render", { kind: "chime" }, { kind: "cancel", ids: "all" }, { kind: "deadline", ids: [1], atEpochMs: Number.NaN }, { kind: "ack", seq: 0.5 }]) {
      q.queue.receive(value);
      q.ack();
    }
    const results = q.results();
    expect(results).toHaveLength(6);
    for (const result of results) expect(result).toMatchObject({ kind: null, id: null, ok: false });
    expect(results.map((result) => (result.kind !== "drop" && !result.ok ? result.error : ""))).toEqual([
      expect.stringMatching(/not an object/),
      expect.stringMatching(/not an object/),
      expect.stringMatching(/message\.kind/),
      expect.stringMatching(/message\.ids/),
      expect.stringMatching(/message\.atEpochMs/),
      expect.stringMatching(/message\.seq/),
    ]);
  });
});

describe("a task of its own for each job", () => {
  it("runs each task later, in the order asked, never inside the call", async () => {
    const schedule = inTaskOfItsOwn();
    const order: string[] = [];
    schedule(() => { order.push("first"); });
    schedule(() => { order.push("second"); });
    order.push("now");
    await vi.waitFor(() => { expect(order).toEqual(["now", "first", "second"]); });
  });

  // Node orders the messages of two different ports by platform (libuv runs its async handles in the order they were
  // made on Linux, in the order they were posted on Windows), so a message on another port is not ordered against these
  // tasks here. What holds everywhere, and what a task of its own means: each task runs after the microtasks of the task
  // that asked for it, and after those of the task before it.
  it("runs each task after the current task's microtasks, and after the microtasks of the task before it (R172)", async () => {
    const schedule = inTaskOfItsOwn();
    const order: string[] = [];
    schedule(() => {
      order.push("the first task");
      queueMicrotask(() => { order.push("the first task's microtask"); });
    });
    schedule(() => { order.push("the second task"); });
    queueMicrotask(() => { order.push("a microtask"); });
    await vi.waitFor(() => { expect(order).toEqual(["a microtask", "the first task", "the first task's microtask", "the second task"]); });
  });
});

/**
 * Puts a stand-in MessageChannel in place whose messages wait until the test lets them through, oldest first, as a
 * Worker's own channel waits for the page's main thread on WebKit builds before 315709@main.
 */
function holdChannel(): { release: (count?: number) => void } {
  let reader: { onmessage: (() => void) | null } | null = null;
  let waiting = 0;
  vi.stubGlobal("MessageChannel", class {
    readonly port1: { onmessage: (() => void) | null } = { onmessage: null };
    readonly port2 = { postMessage: (): void => { waiting += 1; } };
    constructor() { reader = this.port1; }
  });
  return {
    release(count = waiting) {
      for (let left = Math.min(count, waiting); left > 0; left -= 1) {
        waiting -= 1;
        reader?.onmessage?.();
      }
    },
  };
}

describe("a task of its own when its channel is held back (R177)", () => {
  // On WebKit builds before 315709@main (23 June 2026), a Worker's own MessageChannel goes through the page's main
  // thread, so a long frame there holds its message back. A Worker timer races it: the first of the two runs the task
  // (R177), so a busy main thread cannot starve the Worker there (R144).
  it("still runs the task by a Worker timer 4 ms after it is asked, and only once", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const channel = holdChannel();
    const schedule = inTaskOfItsOwn();
    expect(vi.getTimerCount()).toBe(0);
    const ran: string[] = [];
    schedule(() => { ran.push("the task"); });
    vi.advanceTimersByTime(3);
    expect(ran).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ran).toEqual(["the task"]);
    // The channel's message comes at last, when the page's main thread is free: it finds its task gone.
    channel.release();
    vi.advanceTimersByTime(100);
    expect(ran).toEqual(["the task"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("runs tasks in the order asked, each once, whichever comes first, and keeps a timer only while a task waits", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const channel = holdChannel();
    const schedule = inTaskOfItsOwn();
    const ran: string[] = [];
    schedule(() => { ran.push("first"); });
    schedule(() => {
      ran.push("second");
      schedule(() => { ran.push("third, asked while the second ran"); });
    });
    expect(vi.getTimerCount()).toBe(2);
    // The first's message comes in time: the channel runs it, and its timer is cleared.
    channel.release(1);
    expect(ran).toEqual(["first"]);
    expect(vi.getTimerCount()).toBe(1);
    // The second's message is held: its timer runs it.
    vi.advanceTimersByTime(4);
    expect(ran).toEqual(["first", "second"]);
    // The second's message, late, runs nothing: not the third, which waits for its own message or timer.
    channel.release(1);
    expect(ran).toEqual(["first", "second"]);
    channel.release(1);
    expect(ran).toEqual(["first", "second", "third, asked while the second ran"]);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(100);
    expect(ran).toHaveLength(3);
  });

  it("keeps the queue running one job per task while its channel is held back, as a long frame on the page holds it", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    holdChannel();
    const ran: string[] = [];
    const queue = createSetDownQueue({
      run: (job) => {
        ran.push(job.key);
        return answerFor(job);
      },
      post: () => undefined,
      schedule: inTaskOfItsOwn(),
      nowEpochMs: () => 0,
    });
    for (const job of [exact("a"), exact("b"), exact("c")]) queue.receive(job);
    expect(ran).toEqual([]);
    vi.advanceTimersByTime(4);
    expect(ran).toEqual(["a"]);
    vi.advanceTimersByTime(4);
    expect(ran).toEqual(["a", "b"]);
    vi.advanceTimersByTime(4);
    expect(ran).toEqual(["a", "b", "c"]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

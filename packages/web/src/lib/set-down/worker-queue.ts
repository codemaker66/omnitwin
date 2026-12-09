// ---------------------------------------------------------------------------
// The set-down Worker's queue (T-700, ruling R144 with A2, and R100's
// condition 2). The client posts every job the moment it is asked; this keeps
// them, chooses which runs next, and sends the results back in batches.
// set-down.worker.ts is only its shell, so this is tested in Node with a
// stand-in engine, a fake clock and tasks turned by hand.
//
// - Order: exact renders, then renders ahead, then tails and hall impulses,
//   each lane first come first served. A running job is never pre-empted.
// - One job runs in each task, and the next is chosen in a task of its own
//   (inTaskOfItsOwn), so every message that reached the Worker while a job ran
//   (a new job, a cancel, a deadline, an acknowledgement) is read before the
//   next job is chosen, never a loop that holds them back.
// - Latest wins where only the newest is wanted: a tail takes a queued older
//   tail's place (a room has one tail), and a render ahead takes the place of
//   its class's queued render ahead (R100 condition 2: one render ahead per
//   class waiting; one whose class's render ahead is running waits behind it).
//   The older is dropped as "replaced". A hall impulse replaces nothing and
//   nothing replaces it.
// - A cancel drops the jobs it names that have not started ("cancelled"). One
//   that has started finishes and is answered (a render ahead is then kept as
//   a variant, R127).
// - A deadline drops a job, unrendered, that has not started by then
//   ("expired"): at each choice every waiting job whose deadline has passed is
//   dropped. Deadlines come on the shared clock, ms since the epoch
//   (performance.timeOrigin + performance.now() on either thread).
// - At most SET_DOWN_QUEUE_CAP jobs wait, the running one aside. A job that
//   comes when it is full drops the expired first, then takes the place of the
//   most recently queued job of a lower priority, else it is refused; either
//   is dropped as "full".
// - Every result (an answer, a refusal, a drop) goes into the next batch.
//   A batch is posted when there is something to send and no earlier batch is
//   waiting for the client's acknowledgement (A2), its buffers transferred,
//   each named once; what finishes meanwhile waits for the next.
// - A message it cannot read is refused by name, with the kind and id it has
//   where it has them; a malformed job is never queued.
// ---------------------------------------------------------------------------

import type { SetDownJobResult } from "./worker-jobs.js";
import {
  isSetDownMessage,
  refusalOf,
  setDownMessageProblem,
  sharedClockMs,
  type SetDownBatch,
  type SetDownDropReason,
  type SetDownJob,
  type SetDownResult,
} from "./worker-protocol.js";

/** The most jobs that wait at once, the running one aside (R144). */
export const SET_DOWN_QUEUE_CAP = 32;

/** What the queue needs of the Worker it runs in. */
export interface SetDownQueueHost {
  /** Renders one job, and never throws (runSetDownJob). */
  run(job: SetDownJob): SetDownJobResult;
  /** Posts a batch to the client with `transfer`'s buffers moved, not copied. */
  post(batch: SetDownBatch, transfer: ArrayBuffer[]): void;
  /** Runs `task` in a task of its own, after the messages already waiting (inTaskOfItsOwn). */
  schedule(task: () => void): void;
  /** Now on the shared clock, ms since the epoch: epochNowMs unless given. */
  nowEpochMs?: () => number;
}

export interface SetDownQueue {
  /** One message from the client: a job, a cancel, a deadline or an acknowledgement. */
  receive(data: unknown): void;
}

/** Now on the clock both threads share: this thread's performance.timeOrigin + performance.now(). */
export function epochNowMs(): number {
  return sharedClockMs(performance.now());
}

/**
 * Runs each task in a task of its own, in the order given, after the
 * messages already waiting: a MessageChannel's message, which is queued behind
 * the messages the client posted meanwhile and is not held back like a chain
 * of setTimeout(0), which browsers clamp to 4 ms a link after the fifth.
 * Where there is no MessageChannel, setTimeout(0).
 */
export function inTaskOfItsOwn(): (task: () => void) => void {
  if (typeof MessageChannel === "undefined") {
    return (task) => {
      setTimeout(task, 0);
    };
  }
  const channel = new MessageChannel();
  const tasks: (() => void)[] = [];
  channel.port1.onmessage = () => {
    tasks.shift()?.();
  };
  return (task) => {
    tasks.push(task);
    channel.port2.postMessage(null);
  };
}

/** The lanes jobs wait in, in the order they run. */
const EXACT = 0;
const AHEAD = 1;
const LAST = 2;
type Lane = typeof EXACT | typeof AHEAD | typeof LAST;

interface Waiting {
  readonly job: SetDownJob;
  readonly lane: Lane;
  /** Its place in the order jobs came: the cap evicts the most recent of a lower lane. */
  readonly came: number;
  /** When it must have started by, on the shared clock, or null. */
  deadlineEpochMs: number | null;
}

function laneOf(job: SetDownJob): Lane {
  if (job.kind !== "render") return LAST;
  return job.priority === "exact" ? EXACT : AHEAD;
}

/**
 * Whether `newer` takes `older`'s place while `older` waits: a tail any
 * tail's (latest wins), a render ahead its own class's (R100 condition 2). A
 * hall impulse, an exact render and a render ahead with no class take none.
 */
function replaces(newer: SetDownJob, older: SetDownJob): boolean {
  if (newer.kind === "tail") return older.kind === "tail";
  if (newer.kind !== "render" || older.kind !== "render") return false;
  return newer.priority === "ahead" && older.priority === "ahead" && newer.cls !== null && newer.cls === older.cls;
}

export function createSetDownQueue(host: SetDownQueueHost): SetDownQueue {
  const now = host.nowEpochMs ?? epochNowMs;
  const lanes: readonly [Waiting[], Waiting[], Waiting[]] = [[], [], []];
  let came = 0;
  let turnAsked = false;
  /** The results since the last batch, and their buffers. */
  let results: SetDownResult[] = [];
  let buffers: ArrayBuffer[] = [];
  let lastSeq = 0;
  /** The batch posted and not yet acknowledged, by its seq, or null. */
  let unacknowledged: number | null = null;

  const waitingCount = (): number => lanes[EXACT].length + lanes[AHEAD].length + lanes[LAST].length;

  const result = (one: SetDownResult, transfer: readonly ArrayBuffer[] = []): void => {
    results.push(one);
    buffers.push(...transfer);
  };

  const drop = (job: SetDownJob, reason: SetDownDropReason): void => {
    result({ kind: "drop", id: job.id, reason });
  };

  /** Posts every result since the last batch together, unless that batch is not yet acknowledged (A2). */
  const post = (): void => {
    if (unacknowledged !== null || results.length === 0) return;
    lastSeq += 1;
    unacknowledged = lastSeq;
    const batch: SetDownBatch = { kind: "batch", seq: lastSeq, results };
    // Each buffer once: a buffer named twice in a transfer list fails the post.
    const transfer = [...new Set(buffers)];
    results = [];
    buffers = [];
    host.post(batch, transfer);
  };

  /** The waiting job with this id, taken out of its lane, or null. */
  const takeOut = (id: number): Waiting | null => {
    for (const lane of lanes) {
      const at = lane.findIndex((waiting) => waiting.job.id === id);
      if (at >= 0) return lane.splice(at, 1)[0] ?? null;
    }
    return null;
  };

  const find = (id: number): Waiting | null => {
    for (const lane of lanes) {
      const found = lane.find((waiting) => waiting.job.id === id);
      if (found !== undefined) return found;
    }
    return null;
  };

  /** Drops, unrendered, every waiting job whose deadline has passed: it has not started by then. */
  const expire = (): void => {
    const at = now();
    for (const lane of lanes) {
      const kept = lane.filter((waiting) => waiting.deadlineEpochMs === null || at < waiting.deadlineEpochMs);
      if (kept.length === lane.length) continue;
      for (const waiting of lane) if (!kept.includes(waiting)) drop(waiting.job, "expired");
      lane.splice(0, lane.length, ...kept);
    }
  };

  /** The most recently queued job in a lane below `lane`, taken out, or null where there is none. */
  const evictBelow = (lane: Lane): Waiting | null => {
    let newest: Waiting | null = null;
    for (const below of lanes.slice(lane + 1)) {
      for (const waiting of below) if (newest === null || waiting.came > newest.came) newest = waiting;
    }
    return newest === null ? null : takeOut(newest.job.id);
  };

  const enqueue = (job: SetDownJob): void => {
    const lane = laneOf(job);
    came += 1;
    const waiting: Waiting = { job, lane, came, deadlineEpochMs: null };
    const queue = lanes[lane];
    const older = queue.findIndex((other) => replaces(job, other.job));
    if (older >= 0) {
      const [replaced] = queue.splice(older, 1, waiting);
      if (replaced !== undefined) drop(replaced.job, "replaced");
      return;
    }
    if (waitingCount() >= SET_DOWN_QUEUE_CAP) expire();
    if (waitingCount() >= SET_DOWN_QUEUE_CAP) {
      const evicted = evictBelow(lane);
      if (evicted === null) {
        drop(job, "full");
        return;
      }
      drop(evicted.job, "full");
    }
    queue.push(waiting);
  };

  const cancel = (ids: readonly number[]): void => {
    for (const id of ids) {
      const waiting = takeOut(id);
      if (waiting !== null) drop(waiting.job, "cancelled");
    }
  };

  const deadline = (ids: readonly number[], atEpochMs: number): void => {
    for (const id of ids) {
      const waiting = find(id);
      if (waiting !== null) waiting.deadlineEpochMs = atEpochMs;
    }
  };

  /** One job, chosen now from what waits: every message that came meanwhile has been read. */
  const turn = (): void => {
    turnAsked = false;
    expire();
    const next = lanes[EXACT].shift() ?? lanes[AHEAD].shift() ?? lanes[LAST].shift();
    if (next !== undefined) {
      const { answer, transfer } = host.run(next.job);
      result(answer, transfer);
    }
    post();
    turnSoon();
  };

  const turnSoon = (): void => {
    if (turnAsked || waitingCount() === 0) return;
    turnAsked = true;
    host.schedule(turn);
  };

  return {
    receive(data) {
      if (!isSetDownMessage(data)) {
        result(refusalOf(data, setDownMessageProblem(data) ?? "the message is malformed"));
      } else if (data.kind === "cancel") {
        cancel(data.ids);
      } else if (data.kind === "deadline") {
        deadline(data.ids, data.atEpochMs);
      } else if (data.kind === "ack") {
        if (data.seq === unacknowledged) unacknowledged = null;
      } else {
        enqueue(data);
      }
      post();
      turnSoon();
    },
  };
}

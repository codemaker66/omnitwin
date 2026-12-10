// ---------------------------------------------------------------------------
// The set-down renderer (T-700): the main thread's client of the set-down
// Worker (set-down.worker.ts). Rulings R48, R15 and R147: every set-down, every
// room's tail and the palette's hall impulse is rendered in the Worker, never
// here, so this module imports only the engine's types.
//
// - Every job is posted to the Worker the moment it is asked (R144): the
//   client keeps no queue and waits for no answer before posting the next, so
//   a busy main thread cannot leave an idle Worker without work. The Worker's
//   queue (worker-queue.ts) chooses the order: exact renders (a set-down at its
//   drop) before renders ahead (variants rendered before they are needed),
//   both before tails and hall impulses; first come first served within each;
//   a running job never pre-empted.
// - A room has one tail: a newer tail takes a queued older one's place in the
//   Worker's queue (latest wins), and the older rejects as replaced. A running
//   tail finishes. A hall impulse is not a tail: it is never replaced, and
//   replaces nothing.
// - A render ahead may name its render class (render's fourth argument): the
//   Worker keeps one per class waiting (R100 condition 2), so a newer one takes
//   its class's queued one's place, which rejects as replaced; one whose class's
//   render ahead is running waits behind it.
// - `cancel` posts the outstanding jobs whose keys match: the Worker drops each
//   it has not started (rejected as cancelled); one it has started finishes and
//   resolves (a render ahead is kept as a variant, R127). So a cancelled job's
//   promise settles when the Worker answers, not at the call.
// - `deadline` posts a time by which the jobs under a key must have started:
//   the Worker drops one that has not, unrendered (rejected as expired). Times
//   cross the threads on the shared clock, performance.timeOrigin + the page
//   clock (sharedClockMs), since each thread's performance.now() counts from
//   its own origin.
// - The Worker holds at most SET_DOWN_QUEUE_CAP jobs waiting: one asked when it
//   is full displaces the most recently queued job of a lower priority, or is
//   itself refused; either rejects as full.
// - Answers come in batches (A2): everything the Worker finished since its
//   last batch, in one message, buffers transferred, so a busy main thread
//   takes every render ready in one task. The client acknowledges each batch
//   as it takes it, before settling its promises, and the Worker posts no
//   other batch until then.
// - Every promise settles. A job cancelled, replaced, expired, refused as full,
//   or outstanding at `dispose`, rejects with SetDownCancelled naming why, so a
//   caller can tell a cancellation from a failure. A Worker error, a Worker that
//   has not said it is ready within LOAD_WITHIN_MS, a Worker that answers
//   nothing for ANSWER_WITHIN_MS while jobs are outstanding, or a message that
//   leaves jobs it cannot name (a batch that cannot be read or is not a batch, a
//   result naming no job), rejects every outstanding job with
//   SetDownRendererBroken naming the cause; the renderer is then broken, its
//   Worker terminated, and later calls reject at once. `onBreak` hears the
//   break once, with or without a job outstanding, so its owner can make a new
//   one (R122). Nothing outstanding is carried to the new Worker: each job was
//   rejected as broken, and its caller drops it (and logs it) or asks again.
// - The watches count only time the Worker could have worked (ruling R99). The
//   answer watch starts once the Worker has posted its ready message (its script
//   loaded and evaluated), so a slow first load on a weak connection is the load
//   watch's. It runs while jobs are outstanding, from the first job posted to an
//   idle Worker and afresh from each batch that settles one; a job asked while
//   others are outstanding gives no more time, and a batch that settles none
//   (naming jobs not outstanding) leaves it as it is. Both watches stop while the
//   page is hidden (a locked phone, another app or tab, where the Worker may be
//   frozen with the page), and start afresh when it is visible again.
// - Each result is checked, for its shape (worker-protocol.ts) and against the
//   job it answers, which it names by id. One that fails is an error for that
//   job alone. One naming a job not outstanding is ignored.
// - The channels (the hall impulse's one buffer) come back as the Worker's own
//   buffers, transferred, and the Float32Arrays handed out are views on
//   exactly those buffers: no copy.
//
// There is no main-thread fallback, for the tail either (ruling R95). Where
// module Workers are refused there are no set-downs (R83), and a room's tail
// is heard only through set-downs, so createSetDownRenderer answers null. What
// the hall impulse's caller does without a renderer is the caller's to say.
// ---------------------------------------------------------------------------

import type { BandValues } from "./bands.js";
import type { SetDownInput, SetDownRender } from "./render.js";
import type { Stereo } from "./tail.js";
import {
  isSetDownAnswer,
  isSetDownBatchEnvelope,
  isSetDownDrop,
  isSetDownReady,
  resultJobId,
  setDownBatchProblem,
  setDownResultProblem,
  sharedClockMs,
  type SetDownDropReason,
  type SetDownHallAnswer,
  type SetDownHallJob,
  type SetDownJob,
  type SetDownMessage,
  type SetDownPriority,
  type SetDownRenderAnswer,
  type SetDownRenderJob,
  type SetDownTailAnswer,
  type SetDownTailJob,
  type TailOptions,
} from "./worker-protocol.js";

export type { SetDownPriority } from "./worker-protocol.js";

/**
 * How long the Worker may answer nothing, milliseconds, while jobs are
 * outstanding, before it is taken to have stopped: counted from the first job
 * posted to an idle Worker, or from its last batch that settled a job, or from
 * its ready message if that comes later, and only while the page is visible.
 */
export const ANSWER_WITHIN_MS = 10_000;

/**
 * How long the Worker's ready message is waited for, milliseconds, while the
 * page is visible: a script that fails to load fires an error at once, so this
 * catches one that never evaluates, with room for a slow first load.
 */
export const LOAD_WITHIN_MS = 30_000;

/** A set-down as rendered, with the Worker's time for it (for Task 16's evidence and the device day). */
export type SetDownRendered = SetDownRender & { readonly workMs: number };

/** A room's tail as rendered, with the Worker's time for it. */
export type SetDownTail = Stereo & { readonly workMs: number };

/** The palette's hall impulse as rendered, at the rate asked, with the Worker's time for it. */
export type SetDownHall = { readonly samples: Float32Array; readonly sampleRate: number; readonly workMs: number };

/** What the client needs of a Worker: a real module Worker, or a test's stand-in. */
export interface WorkerLike {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: SetDownMessage): void;
  terminate(): void;
}

export interface SetDownRenderer {
  /**
   * Renders a set-down in the Worker; `key` names it for `cancel` and
   * `deadline`. A render ahead may name its render class, `cls`: the Worker
   * keeps one per class waiting (R100 condition 2).
   */
  render(input: SetDownInput, priority: SetDownPriority, key: string, cls?: string): Promise<SetDownRendered>;
  /** Renders a room's tail in the Worker, behind exact renders and renders ahead. Latest wins: a newer tail replaces a queued one. */
  tail(rt: BandValues, options: TailOptions, key: string): Promise<SetDownTail>;
  /**
   * Renders the palette's hall impulse (renderHallImpulse) in the Worker at
   * `sampleRate`, behind exact renders and renders ahead, in turn with tails.
   * Never replaced: every call is rendered, unless cancelled by its key.
   */
  hall(sampleRate: number, key: string): Promise<SetDownHall>;
  /** Asks the Worker to drop every outstanding job whose key matches that it has not started; one it has started finishes. */
  cancel(matches: (key: string) => boolean): void;
  /**
   * Asks the Worker to drop, unrendered, every outstanding job under `key`
   * that has not started by `deadlinePerfMs`, a time on this page's clock
   * (performance.now()'s basis). It must be finite.
   */
  deadline(key: string, deadlinePerfMs: number): void;
  /** Drops every outstanding job and terminates the Worker. */
  dispose(): void;
  /** True once a Worker error, a Worker that stopped answering, or an answer that names no job has stopped it. */
  readonly broken: boolean;
  /**
   * True once the Worker has said it is ready: its script loaded and
   * evaluated. A job asked for before then waited for the Worker's start-up
   * as well as its own render.
   */
  readonly ready: boolean;
}

export type SetDownCancelReason = SetDownDropReason | "disposed";

/** A job the caller cancelled or disposed of, or one the Worker's queue let go (replaced, expired, full): not a failure. */
export class SetDownCancelled extends Error {
  readonly reason: SetDownCancelReason;
  /** The dropped job's key, or null for a call made after dispose. */
  readonly key: string | null;

  constructor(reason: SetDownCancelReason, key: string | null) {
    super(cancelledMessage(reason, key));
    this.name = "SetDownCancelled";
    this.reason = reason;
    this.key = key;
  }
}

/** The Worker stopped (an error, no answer in time, or answers that cannot be read): every outstanding job, and every later call, rejects with this. */
export class SetDownRendererBroken extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SetDownRendererBroken";
  }
}

function cancelledMessage(reason: SetDownCancelReason, key: string | null): string {
  if (key === null) return "The set-down renderer was disposed";
  switch (reason) {
    case "replaced":
      return `The set-down job "${key}" was replaced by a newer one`;
    case "expired":
      return `The set-down job "${key}" was dropped unrendered: its deadline passed before it started`;
    case "full":
      return `The set-down job "${key}" was dropped: the Worker's queue was full`;
    case "disposed":
      return `The set-down job "${key}" was dropped: the renderer was disposed`;
    case "cancelled":
      return `The set-down job "${key}" was cancelled`;
  }
}

/**
 * Whether `new Worker(url, { type: "module" })` is understood: a browser that
 * reads the option reads its `type` (hall-detail.ts and crafted-textures.ts
 * ask the same; the throwaway Worker is terminated at once, or its URL
 * refused, harmlessly).
 */
function moduleWorkers(): boolean {
  let read = false;
  const probe: WorkerOptions = { get type(): WorkerType { read = true; return "module"; } };
  try {
    new Worker("blob://", probe).terminate();
  } catch {
    // The URL is refused; the option was still read where module Workers exist.
  }
  return read;
}

/** The set-down Worker, or null where module Workers do not run. */
function startSetDownWorker(): WorkerLike | null {
  if (typeof Worker === "undefined" || !moduleWorkers()) return null;
  return new Worker(new URL("./set-down.worker.ts", import.meta.url), { type: "module" });
}

/**
 * A renderer on its own Worker, started now, or null where module Workers are
 * refused (ruling R83): no Worker constructor, no module Workers, or a
 * constructor that throws (a sandboxed frame, a policy against the script). A
 * script that fails to load later breaks the renderer instead.
 */
export function createSetDownRenderer(options: {
  readonly createWorker?: () => WorkerLike;
  /** Hears, once, the error that broke the renderer (R122). */
  readonly onBreak?: (error: SetDownRendererBroken) => void;
} = {}): SetDownRenderer | null {
  let worker: WorkerLike | null;
  try {
    worker = options.createWorker === undefined ? startSetDownWorker() : options.createWorker();
  } catch {
    // Refused outright: no set-downs here, as where module Workers do not run.
    return null;
  }
  return worker === null ? null : rendererOn(worker, options.onBreak);
}

interface Outstanding {
  readonly job: SetDownJob;
  /** Settles the job's promise from its result: resolved from a sound answer, rejected otherwise (a drop as SetDownCancelled). */
  readonly answered: (result: unknown) => void;
  readonly reject: (reason: Error) => void;
}

/** How a job is named in errors: `render "chair|oak"`. */
function named(job: SetDownJob): string {
  return `${job.kind} "${job.key}"`;
}

/** Whether the page is hidden (a locked phone, another app or tab), where the Worker may be frozen with it. */
export function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/** Why a result naming no job could not be taken, for the break it causes. */
function namelessResult(result: unknown): string {
  if (isSetDownAnswer(result) && !result.ok) return `refused a message naming no job: ${result.error}`;
  return `sent a result naming no job: ${setDownResultProblem(result) ?? "it has no id"}`;
}

function rendererOn(worker: WorkerLike, onBreak?: (error: SetDownRendererBroken) => void): SetDownRenderer {
  /** Every job posted and not yet settled, by id, in the order posted. */
  const outstanding = new Map<number, Outstanding>();
  /** The answer watch: armed only while jobs are outstanding, the Worker ready and the page visible. */
  let answerWatch: ReturnType<typeof setTimeout> | null = null;
  /** The watch on the Worker's ready message: armed only until it comes, and only while the page is visible. */
  let loadWatch: ReturnType<typeof setTimeout> | null = null;
  let ready = false;
  let brokenBy: SetDownRendererBroken | null = null;
  let disposed = false;
  let stopped = false;
  let lastId = 0;
  const page = typeof document === "undefined" ? null : document;

  const clearAnswerWatch = (): void => {
    if (answerWatch !== null) clearTimeout(answerWatch);
    answerWatch = null;
  };

  const clearLoadWatch = (): void => {
    if (loadWatch !== null) clearTimeout(loadWatch);
    loadWatch = null;
  };

  /** Gives the Worker a fresh ANSWER_WITHIN_MS, if it can be watched now: jobs outstanding, the Worker ready, the page visible. */
  const watchAnswers = (): void => {
    clearAnswerWatch();
    if (outstanding.size === 0 || !ready || pageHidden()) return;
    answerWatch = setTimeout(() => {
      // Named by the job waiting longest; the watch is cleared whenever none is outstanding.
      const oldest = outstanding.values().next().value;
      if (oldest === undefined) return;
      const more = outstanding.size - 1;
      breakDown(new SetDownRendererBroken(`The set-down Worker did not answer ${named(oldest.job)} within ${String(ANSWER_WITHIN_MS / 1000)} s${more > 0 ? ` (${String(more)} more waiting)` : ""}`));
    }, ANSWER_WITHIN_MS);
  };

  /** Gives the Worker a fresh LOAD_WITHIN_MS to say it is ready, unless it has, or the page is hidden. */
  const watchLoad = (): void => {
    clearLoadWatch();
    if (ready || pageHidden()) return;
    loadWatch = setTimeout(() => {
      breakDown(new SetDownRendererBroken(`The set-down Worker did not load within ${String(LOAD_WITHIN_MS / 1000)} s`));
    }, LOAD_WITHIN_MS);
  };

  /** Hidden: no watch runs. Visible again: each starts afresh. */
  const onVisibility = (): void => {
    if (pageHidden()) {
      clearAnswerWatch();
      clearLoadWatch();
      return;
    }
    watchLoad();
    watchAnswers();
  };

  const stopWorker = (): void => {
    clearAnswerWatch();
    clearLoadWatch();
    if (stopped) return;
    stopped = true;
    page?.removeEventListener("visibilitychange", onVisibility);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    worker.terminate();
  };

  /** Every outstanding job, in the order posted, no longer outstanding. */
  const takeAll = (): Outstanding[] => {
    const all = [...outstanding.values()];
    outstanding.clear();
    return all;
  };

  const breakDown = (error: SetDownRendererBroken): void => {
    if (disposed || brokenBy !== null) return;
    brokenBy = error;
    stopWorker();
    for (const job of takeAll()) job.reject(error);
    onBreak?.(error);
  };

  /** Settles each result of a batch by the job it names: how many settled, and why the first that names no job could not be taken. */
  const settle = (results: readonly unknown[]): { readonly settled: number; readonly nameless: string | null } => {
    let settled = 0;
    let nameless: string | null = null;
    for (const result of results) {
      const id = resultJobId(result);
      if (id === null) {
        nameless ??= namelessResult(result);
        continue;
      }
      const job = outstanding.get(id);
      // A result for a job not outstanding (none should come) changes nothing.
      if (job === undefined) continue;
      outstanding.delete(id);
      settled += 1;
      try {
        job.answered(result);
      } catch (error) {
        job.reject(new Error(`The set-down Worker's answer to ${named(job.job)} could not be taken`, { cause: error }));
      }
    }
    return { settled, nameless };
  };

  worker.onmessage = (event) => {
    const data = event.data;
    // The Worker's one ready message comes before any batch and answers no job: from it on, jobs are watched.
    if (isSetDownReady(data)) {
      if (!ready) {
        ready = true;
        clearLoadWatch();
        watchAnswers();
      }
      return;
    }
    if (!isSetDownBatchEnvelope(data)) {
      breakDown(new SetDownRendererBroken(`The set-down Worker sent a message that is not a batch of answers: ${setDownBatchProblem(data) ?? "unreadable"}`));
      return;
    }
    // Acknowledged on receipt, so the Worker may post what it finishes next while these settle (A2).
    worker.postMessage({ kind: "ack", seq: data.seq });
    const { settled, nameless } = settle(data.results);
    // A result that names no job leaves a job that may never settle: the Worker and this client disagree.
    if (nameless !== null) {
      breakDown(new SetDownRendererBroken(`The set-down Worker ${nameless}`));
      return;
    }
    if (settled > 0) watchAnswers();
  };

  // A batch that cannot be read carried results for jobs that cannot be named, and cannot be acknowledged.
  worker.onmessageerror = (event) => {
    breakDown(new SetDownRendererBroken("The set-down Worker's answers could not be read", { cause: event }));
  };

  worker.onerror = (event) => {
    // A script that fails to load is reported with a plain Event, which has no message at all; an error thrown in
    // the Worker comes as an ErrorEvent with its message.
    const message: unknown = Reflect.get(event, "message");
    const why = typeof message === "string" && message !== "" ? message : "its script did not load or run";
    breakDown(new SetDownRendererBroken(`The set-down Worker stopped: ${why}`, { cause: event }));
  };

  page?.addEventListener("visibilitychange", onVisibility);
  watchLoad();

  /** Why a new job cannot be taken, or null when it can. */
  const refusal = (): Error | null => {
    if (disposed) return new SetDownCancelled("disposed", null);
    if (brokenBy !== null) return new SetDownRendererBroken("The set-down renderer is broken", { cause: brokenBy });
    return null;
  };

  const nextId = (): number => {
    lastId += 1;
    return lastId;
  };

  /** Posts `job` now, and settles its promise from its result as `read` reads it. */
  const ask = <J extends SetDownJob, T>(job: J, read: (job: J, result: unknown) => T | Error): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      try {
        worker.postMessage(job);
      } catch (error) {
        // The job cannot be sent (a structured clone that refuses part of it): its own failure, not the Worker's.
        reject(new Error(`The set-down Worker could not be sent ${named(job)}`, { cause: error }));
        return;
      }
      const idle = outstanding.size === 0;
      outstanding.set(job.id, {
        job,
        reject,
        answered: (result) => {
          const value = read(job, result);
          if (value instanceof Error) reject(value);
          else resolve(value);
        },
      });
      // A first job starts the watch; one asked while others are outstanding gives a silent Worker no more time.
      if (idle) watchAnswers();
    });

  /** The ids of the outstanding jobs whose keys match, every key asked before anything is done. */
  const idsOf = (matches: (key: string) => boolean): number[] => {
    const ids: number[] = [];
    for (const { job } of outstanding.values()) if (matches(job.key)) ids.push(job.id);
    return ids;
  };

  return {
    get broken() {
      return brokenBy !== null;
    },

    get ready() {
      return ready;
    },

    render(input, priority, key, cls) {
      const refused = refusal();
      if (refused !== null) return Promise.reject(refused);
      const job: SetDownRenderJob = { kind: "render", id: nextId(), key, priority, cls: cls ?? null, input };
      return ask(job, readRender);
    },

    tail(rt, options, key) {
      const refused = refusal();
      if (refused !== null) return Promise.reject(refused);
      const job: SetDownTailJob = { kind: "tail", id: nextId(), key, rt, sampleRate: options.sampleRate, seed: options.seed, onsetSeconds: options.onsetSeconds };
      return ask(job, readTail);
    },

    hall(sampleRate, key) {
      const refused = refusal();
      if (refused !== null) return Promise.reject(refused);
      const job: SetDownHallJob = { kind: "hall", id: nextId(), key, sampleRate };
      return ask(job, readHall);
    },

    cancel(matches) {
      // Every match is asked before anything is posted, so a match that throws changes nothing.
      const ids = idsOf(matches);
      if (ids.length > 0) worker.postMessage({ kind: "cancel", ids });
    },

    deadline(key, deadlinePerfMs) {
      if (!Number.isFinite(deadlinePerfMs)) throw new RangeError(`A set-down deadline must be a finite time on the page clock, not ${String(deadlinePerfMs)}`);
      const ids = idsOf((other) => other === key);
      if (ids.length > 0) worker.postMessage({ kind: "deadline", ids, atEpochMs: sharedClockMs(deadlinePerfMs) });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      stopWorker();
      for (const { job, reject } of takeAll()) reject(new SetDownCancelled("disposed", job.key));
    },
  };
}

// --- Reading results -------------------------------------------------------------------

/**
 * The answer, if its shape is sound and it is neither a refusal nor a drop;
 * otherwise the error that rejects `job`: SetDownCancelled for a drop, naming
 * why. A result reaches here only by naming `job` by its id (resultJobId).
 */
function answerTo(job: SetDownJob, data: unknown): SetDownRenderAnswer | SetDownTailAnswer | SetDownHallAnswer | Error {
  if (isSetDownDrop(data)) return new SetDownCancelled(data.reason, job.key);
  if (!isSetDownAnswer(data)) return new Error(`The set-down Worker's answer to ${named(job)} is malformed: ${setDownResultProblem(data) ?? "unreadable"}`);
  const answer = data;
  if (!answer.ok) return new Error(`The set-down Worker refused ${named(job)}: ${answer.error}`, { cause: answer.error });
  return answer;
}

/** An answer of a kind the job did not ask for, as a job's error names it. */
function wrongKind(job: SetDownJob, answer: SetDownRenderAnswer | SetDownTailAnswer | SetDownHallAnswer): Error {
  const what = { render: "a render", tail: "a tail", hall: "a hall impulse" }[answer.kind];
  return new Error(`The set-down Worker answered ${named(job)} with ${what}`);
}

/** The error for an answer at a rate other than the job's, or null when it is at the rate asked. */
function wrongRate(job: SetDownJob, answered: number, asked: number): Error | null {
  return answered === asked ? null : new Error(`The set-down Worker answered ${named(job)} at ${String(answered)} Hz, not the ${String(asked)} Hz asked`);
}

/**
 * What is wrong with an answer's audio, or null: the one read path for every answer's audio (R172). A render's or a
 * tail's two channels must be as long as each other, a hall impulse's samples at least one; then whole 4-byte samples,
 * at the rate asked.
 */
function audioProblem(job: SetDownJob, buffers: readonly ArrayBuffer[], what: "channels" | "samples", answered: number, asked: number): Error | null {
  const bytes = buffers[0]?.byteLength ?? 0;
  if (buffers.some((buffer) => buffer.byteLength !== bytes)) {
    return new Error(`The set-down Worker answered ${named(job)} with channels of unequal length (${buffers.map((buffer) => String(buffer.byteLength)).join(" and ")} bytes)`);
  }
  if (what === "samples" && bytes === 0) return new Error(`The set-down Worker answered ${named(job)} with no samples`);
  if (bytes % Float32Array.BYTES_PER_ELEMENT !== 0) {
    return new Error(`The set-down Worker answered ${named(job)} with ${what} that are not whole 4-byte samples (${String(bytes)} bytes)`);
  }
  return wrongRate(job, answered, asked);
}

/** Views on a render's or a tail's own two channels, once audioProblem finds nothing wrong. */
function channelsOf(job: SetDownJob, answer: SetDownRenderAnswer | SetDownTailAnswer, sampleRate: number): Stereo | Error {
  const { left, right } = answer;
  return audioProblem(job, [left, right], "channels", answer.sampleRate, sampleRate) ?? { left: new Float32Array(left), right: new Float32Array(right), sampleRate };
}

function readRender(job: SetDownRenderJob, data: unknown): SetDownRendered | Error {
  const answer = answerTo(job, data);
  if (answer instanceof Error) return answer;
  if (answer.kind !== "render") return wrongKind(job, answer);
  const stereo = channelsOf(job, answer, job.input.sampleRate);
  if (stereo instanceof Error) return stereo;
  return { ...stereo, peakDb: answer.peakDb, onsetSeconds: answer.onsetSeconds, limitDb: answer.limitDb, workMs: answer.workMs };
}

function readTail(job: SetDownTailJob, data: unknown): SetDownTail | Error {
  const answer = answerTo(job, data);
  if (answer instanceof Error) return answer;
  if (answer.kind !== "tail") return wrongKind(job, answer);
  const stereo = channelsOf(job, answer, job.sampleRate);
  if (stereo instanceof Error) return stereo;
  return { ...stereo, workMs: answer.workMs };
}

/** A view on the answer's own buffer, once audioProblem finds nothing wrong: whole samples, at least one, at the rate asked. */
function readHall(job: SetDownHallJob, data: unknown): SetDownHall | Error {
  const answer = answerTo(job, data);
  if (answer instanceof Error) return answer;
  if (answer.kind !== "hall") return wrongKind(job, answer);
  const { samples } = answer;
  return audioProblem(job, [samples], "samples", answer.sampleRate, job.sampleRate) ?? { samples: new Float32Array(samples), sampleRate: job.sampleRate, workMs: answer.workMs };
}

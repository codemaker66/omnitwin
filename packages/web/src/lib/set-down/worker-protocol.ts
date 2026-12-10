// ---------------------------------------------------------------------------
// The set-down Worker's messages (T-700, rulings R48 and R144 with A2): what
// the main thread posts, what the Worker posts back, and a runtime check of
// each.
//
// The main thread posts jobs, each the moment it is asked (R144): a set-down to
// render (renderSetDown's input, with its priority and, for a render ahead, its
// class), a room's late tail (renderRoomTail's) or the palette's hall impulse
// (renderHallImpulse's, ruling R147). It also posts a cancel (jobs to drop if
// they have not started), a deadline (jobs to drop if they have not started by
// then) and an acknowledgement of each batch it takes.
//
// The Worker posts one ready message, then batches (A2): every result finished
// since its last batch, together, then nothing more until that batch is
// acknowledged. A result is an answer (the rendered channels, or the hall
// impulse's one buffer, as the Worker's own buffers, transferred, never copied,
// with the Worker's time for the work), a refusal, or a drop (a job the queue
// let go unrendered: cancelled, replaced, expired or refused as full).
//
// A message crosses a thread, so neither side trusts its shape: the Worker
// checks every message and the client every batch and result (AGENTS.md). The
// checks cover every field the engine reads and name the first one at fault, so
// a job the engine would read as NaN, or throw on, is refused by name.
//
// Each check is written against its type, so a field added to the engine's
// input fails to compile here until it is checked. Only types are imported,
// so the main thread's client takes this module without the engine.
// ---------------------------------------------------------------------------

import type { BandValues } from "./bands.js";
import type { BodyFamily, BodyPart, Foot, FootCap, PartKind, SetDownBody } from "./bodies.js";
import type { Reflection } from "./reflections.js";
import type { SetDownInput } from "./render.js";
import type { ModeBank, SurfaceKind, SurfaceResponse } from "./surfaces.js";

/**
 * The rates a job may ask for, Hz: those renderSetDown renders at as asked
 * (render.ts's saneRate renders any other rate at 48 kHz, so the answer would
 * not be at the rate asked). At the highest, a tail's 5 s cap is 15.4 MB of
 * two channels, and the hall impulse's 1.2 s is 1.8 MB.
 */
export const SET_DOWN_RATES_HZ = { lowest: 8000, highest: 384000 } as const;

/** A tail's options, as renderRoomTail takes them. */
export interface TailOptions {
  readonly sampleRate: number;
  readonly seed: number;
  readonly onsetSeconds: number;
}

/**
 * A render's place in the Worker's queue: an "exact" render (a set-down at its
 * drop) goes before every "ahead" render (a variant rendered before it is
 * needed), and both before tails and hall impulses.
 */
export type SetDownPriority = "exact" | "ahead";

/** A set-down to render. `key` is the caller's name for it, for cancelling and caching; `id` is the client's own. */
export interface SetDownRenderJob {
  readonly kind: "render";
  readonly id: number;
  readonly key: string;
  readonly priority: SetDownPriority;
  /**
   * The render class of a render ahead (R100 condition 2: one render ahead per
   * class queued at a time), or null where the caller named none. The Worker
   * reads it only on an "ahead" render.
   */
  readonly cls: string | null;
  readonly input: SetDownInput;
}

/** A room's late tail to render. */
export interface SetDownTailJob extends TailOptions {
  readonly kind: "tail";
  readonly id: number;
  readonly key: string;
  readonly rt: BandValues;
}

/**
 * The palette's hall impulse to render (renderHallImpulse), at the rate of the
 * audio context that will play it (ruling R147). It is the same impulse every
 * time at a rate: nothing else of it varies.
 */
export interface SetDownHallJob {
  readonly kind: "hall";
  readonly id: number;
  readonly key: string;
  readonly sampleRate: number;
}

export type SetDownJob = SetDownRenderJob | SetDownTailJob | SetDownHallJob;

/** Drop these jobs if they have not started: each is answered as dropped ("cancelled"); one already started finishes and is answered. */
export interface SetDownCancel {
  readonly kind: "cancel";
  readonly ids: readonly number[];
}

/**
 * Drop these jobs, unrendered, if they have not started by `atEpochMs`: each
 * is then answered as dropped ("expired"). The time is on the clock both
 * threads share (sharedClockMs), since each thread's performance.now() counts
 * from its own timeOrigin.
 */
export interface SetDownDeadline {
  readonly kind: "deadline";
  readonly ids: readonly number[];
  readonly atEpochMs: number;
}

/** The client has taken the batch `seq`: the Worker may post its next (A2). */
export interface SetDownAck {
  readonly kind: "ack";
  readonly seq: number;
}

/** Everything the main thread posts to the Worker. */
export type SetDownMessage = SetDownJob | SetDownCancel | SetDownDeadline | SetDownAck;

/** A rendered set-down: renderSetDown's figures, its channels as transferred buffers, and the Worker's time. */
export interface SetDownRenderAnswer {
  readonly kind: "render";
  readonly id: number;
  readonly ok: true;
  readonly left: ArrayBuffer;
  readonly right: ArrayBuffer;
  readonly sampleRate: number;
  readonly peakDb: number;
  readonly onsetSeconds: number;
  readonly limitDb: number;
  readonly workMs: number;
}

/** A rendered tail, its channels as transferred buffers, and the Worker's time. */
export interface SetDownTailAnswer {
  readonly kind: "tail";
  readonly id: number;
  readonly ok: true;
  readonly left: ArrayBuffer;
  readonly right: ArrayBuffer;
  readonly sampleRate: number;
  readonly workMs: number;
}

/** A rendered hall impulse, its samples as the Worker's own transferred buffer, and the Worker's time. */
export interface SetDownHallAnswer {
  readonly kind: "hall";
  readonly id: number;
  readonly ok: true;
  readonly samples: ArrayBuffer;
  readonly sampleRate: number;
  readonly workMs: number;
}

/**
 * A job the Worker refused or failed, and why. Its kind and id are the job's
 * where the job had them: a message that is not a job has neither.
 */
export interface SetDownRefusal {
  readonly kind: SetDownJob["kind"] | null;
  readonly id: number | null;
  readonly ok: false;
  readonly error: string;
}

export type SetDownAnswer = SetDownRenderAnswer | SetDownTailAnswer | SetDownHallAnswer | SetDownRefusal;

/**
 * Why the Worker's queue let a job go unrendered: a cancel reached it first, a
 * newer job took its place (a tail's, or a render ahead's of its class), its
 * deadline passed before it could start, or the queue was full (R144).
 */
export type SetDownDropReason = "cancelled" | "replaced" | "expired" | "full";

/** A job the Worker's queue let go, unrendered. */
export interface SetDownDrop {
  readonly kind: "drop";
  readonly id: number;
  readonly reason: SetDownDropReason;
}

/** What becomes of one job: its answer (or refusal), or its drop. */
export type SetDownResult = SetDownAnswer | SetDownDrop;

/**
 * Every result the Worker finished since its last batch, in the order they
 * came, with their buffers transferred (A2). It posts no other batch until the
 * client acknowledges this one by its `seq`.
 */
export interface SetDownBatch {
  readonly kind: "batch";
  readonly seq: number;
  readonly results: readonly SetDownResult[];
}

/** A batch as the client first reads it: each result is checked on its own, so one at fault fails only its own job. */
export interface SetDownBatchEnvelope {
  readonly kind: "batch";
  readonly seq: number;
  readonly results: readonly unknown[];
}

/**
 * The Worker's first message, posted once as its module evaluates: from then
 * on it takes jobs, and the client watches its answers (ruling R99).
 */
export interface SetDownReady {
  readonly kind: "ready";
}

export const SET_DOWN_READY: SetDownReady = { kind: "ready" };

/**
 * A time on this thread's page clock (performance.now()'s basis), as ms since
 * the epoch: the clock both threads share. A Worker's timeOrigin is its own, so
 * the two threads' performance.now() differ; timeOrigin + now() does not (R144).
 */
export function sharedClockMs(perfMs: number): number {
  return performance.timeOrigin + perfMs;
}

// --- Checks --------------------------------------------------------------------

/** What is wrong with a value, by its path in the message, or null when nothing is. */
type Check = (value: unknown, path: string) => string | null;

/** One check per field of T, every field required, so a type and its check cannot drift apart. */
type Checks<T> = { readonly [K in keyof T]-?: Check };

/** A value as an error names it: a primitive as itself, anything else by its sort. */
function shown(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (Array.isArray(value)) return "a list";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const finite: Check = (value, path) =>
  typeof value === "number" && Number.isFinite(value) ? null : `${path} is not a finite number: ${shown(value)}`;

const whole: Check = (value, path) => (Number.isSafeInteger(value) ? null : `${path} is not a whole number: ${shown(value)}`);

const text: Check = (value, path) => (typeof value === "string" ? null : `${path} is not a string: ${shown(value)}`);

const flag: Check = (value, path) => (typeof value === "boolean" ? null : `${path} is not true or false: ${shown(value)}`);

const rate: Check = (value, path) =>
  typeof value === "number" && value >= SET_DOWN_RATES_HZ.lowest && value <= SET_DOWN_RATES_HZ.highest
    ? null
    : `${path} is not a sample rate from ${String(SET_DOWN_RATES_HZ.lowest)} to ${String(SET_DOWN_RATES_HZ.highest)} Hz: ${shown(value)}`;

const buffer: Check = (value, path) => (value instanceof ArrayBuffer ? null : `${path} is not an ArrayBuffer: ${shown(value)}`);

/**
 * `Listed` when it names every member of `All`, else never: a list given to exactlyEvery() that leaves a member
 * out, or names one `All` does not have, fails typecheck.
 */
export type EveryOf<All, Listed extends readonly All[]> = [Exclude<All, Listed[number]>] extends [never] ? Listed : never;

/** One of the values `allowed` lists, each named in its error. */
function inList(allowed: readonly (string | number | boolean)[]): Check {
  return (value, path) =>
    allowed.some((one) => one === value) ? null : `${path} is not ${allowed.map(shown).join(" or ")}: ${shown(value)}`;
}

function exactly(...allowed: readonly (string | number | boolean)[]): Check {
  return inList(allowed);
}

/**
 * exactly() for a list that must name every member of `All`, given again as `Listed`, so one that leaves a member
 * out, or names one `All` does not have, fails typecheck. Lists are written out, never spread: a spread keeps a
 * validator its side never uses in its bundle (R172).
 */
function exactlyEvery<All extends string, Listed extends readonly All[]>(...listed: EveryOf<All, Listed>): Check {
  return inList(listed);
}

/** A string naming one of `names`' keys. */
function oneOf(names: Readonly<Record<string, true>>, what: string): Check {
  return (value, path) => (typeof value === "string" && Object.hasOwn(names, value) ? null : `${path} is not ${what}: ${shown(value)}`);
}

function nullable(check: Check): Check {
  return (value, path) => (value === null ? null : check(value, path));
}

function list(check: Check): Check {
  return (value, path) => {
    if (!Array.isArray(value)) return `${path} is not a list: ${shown(value)}`;
    const items: readonly unknown[] = value;
    for (let i = 0; i < items.length; i += 1) {
      const problem = check(items[i], `${path}[${String(i)}]`);
      if (problem !== null) return problem;
    }
    return null;
  };
}

/** Seven finite values, one per octave band. */
const bands: Check = (value, path) =>
  Array.isArray(value) && value.length === 7 ? list(finite)(value, path) : `${path} is not seven band values: ${shown(value)}`;

function shape<T>(checks: Checks<T>): Check {
  return (value, path) => {
    if (!isRecord(value)) return `${path} is not an object: ${shown(value)}`;
    for (const key in checks) {
      const problem = checks[key](value[key], `${path}.${key}`);
      if (problem !== null) return problem;
    }
    return null;
  };
}

// --- The engine's names, each list exhaustive by its type -----------------------------

const FOOT_CAPS: Readonly<Record<FootCap, true>> = { glide: true, rubber: true, felt: true, steel: true, castor: true, "panel-edge": true };

const PART_KINDS: Readonly<Record<PartKind, true>> = {
  "beech-frame": true,
  "steel-tube-frame": true,
  "aluminium-frame": true,
  "ply-top": true,
  "mdf-top": true,
  "phenolic-deck": true,
  "cast-base": true,
  "cabinet-carcass": true,
  "av-plastic": true,
  "av-glass": true,
  upholstery: true,
};

const BODY_FAMILIES: Readonly<Record<BodyFamily, true>> = {
  chair: true,
  "round-table": true,
  "rect-table": true,
  poseur: true,
  stage: true,
  "dance-floor": true,
  lectern: true,
  "av-stand": true,
  "av-small": true,
  cabinet: true,
  divider: true,
  highchair: true,
};

const SURFACE_KINDS: Readonly<Record<SurfaceKind, true>> = {
  "oak-boards-joists": true,
  "oak-parquet": true,
  "timber-on-slab": true,
  carpet: true,
  "stage-deck": true,
  "dance-floor": true,
  "table-top": true,
};

// --- Jobs -------------------------------------------------------------------------

const modeBank = shape<ModeBank>({ lowHz: finite, highHz: finite, count: finite, eta: finite, gainDb: finite });

const surface = shape<SurfaceResponse>({
  kind: oneOf(SURFACE_KINDS, "a surface kind"),
  hardness: finite,
  boards: nullable(modeBank),
  thump: nullable(shape<NonNullable<SurfaceResponse["thump"]>>({ hz: finite, zeta: finite })),
  cavity: nullable(modeBank),
  highCutHz: finite,
  beneath: nullable(modeBank),
});

const body = shape<SetDownBody>({
  slug: text,
  family: oneOf(BODY_FAMILIES, "a body family"),
  massKg: finite,
  feet: list(shape<Foot>({ x: finite, z: finite, cap: oneOf(FOOT_CAPS, "a foot cap") })),
  parts: list(shape<BodyPart>({ kind: oneOf(PART_KINDS, "a part kind"), lengthM: finite, thicknessM: finite, share: finite })),
  legRattle: flag,
  seatPuff: flag,
  castorRoll: flag,
});

const reflection = shape<Reflection>({ delaySeconds: finite, gain: bands, azimuthRad: finite, order: exactly(1, 2) });

const inputShape = shape<SetDownInput>({
  body,
  surfaces: list(surface),
  speed: finite,
  kind: exactly("drop", "settle"),
  clothed: flag,
  direct: shape<SetDownInput["direct"]>({ gain: finite, azimuthRad: finite }),
  reflections: list(reflection),
  seed: whole,
  sampleRate: rate,
});

/** The input's shape, then one surface for each foot, in the feet's order (as SetDownInput says). */
const input: Check = (value, path) => {
  const problem = inputShape(value, path);
  if (problem !== null || !isRecord(value) || !isRecord(value["body"])) return problem;
  const feet = value["body"]["feet"];
  const surfaces = value["surfaces"];
  if (!Array.isArray(feet) || !Array.isArray(surfaces) || feet.length === surfaces.length) return null;
  return `${path}.surfaces has ${String(surfaces.length)} surfaces for ${String(feet.length)} feet`;
};

const renderJob = shape<SetDownRenderJob>({
  kind: exactly("render"),
  id: whole,
  key: text,
  priority: exactlyEvery<SetDownPriority, ["exact", "ahead"]>("exact", "ahead"),
  cls: nullable(text),
  input,
});

const tailJob = shape<SetDownTailJob>({ kind: exactly("tail"), id: whole, key: text, rt: bands, sampleRate: rate, seed: whole, onsetSeconds: finite });

const hallJob = shape<SetDownHallJob>({ kind: exactly("hall"), id: whole, key: text, sampleRate: rate });

/** What is wrong with a job, naming the first field at fault, or null if it is a sound job. */
export function setDownJobProblem(value: unknown): string | null {
  if (!isRecord(value)) return `the job is not an object: ${shown(value)}`;
  if (value["kind"] === "render") return renderJob(value, "job");
  if (value["kind"] === "tail") return tailJob(value, "job");
  if (value["kind"] === "hall") return hallJob(value, "job");
  return `job.kind is not "render", "tail" or "hall": ${shown(value["kind"])}`;
}

export function isSetDownJob(value: unknown): value is SetDownJob {
  return setDownJobProblem(value) === null;
}

// --- The client's other messages, and the Worker's refusal ---------------------------

const cancelMessage = shape<SetDownCancel>({ kind: exactly("cancel"), ids: list(whole) });

const deadlineMessage = shape<SetDownDeadline>({ kind: exactly("deadline"), ids: list(whole), atEpochMs: finite });

const ackMessage = shape<SetDownAck>({ kind: exactly("ack"), seq: whole });

/** What is wrong with a message from the client (a job, a cancel, a deadline or an acknowledgement), naming the first field at fault, or null. */
export function setDownMessageProblem(value: unknown): string | null {
  if (!isRecord(value)) return `the message is not an object: ${shown(value)}`;
  const kind = value["kind"];
  if (kind === "cancel") return cancelMessage(value, "message");
  if (kind === "deadline") return deadlineMessage(value, "message");
  if (kind === "ack") return ackMessage(value, "message");
  if (kind === "render" || kind === "tail" || kind === "hall") return setDownJobProblem(value);
  return `message.kind is not "render", "tail", "hall", "cancel", "deadline" or "ack": ${shown(kind)}`;
}

export function isSetDownMessage(value: unknown): value is SetDownMessage {
  return setDownMessageProblem(value) === null;
}

/**
 * The Worker's refusal of `data`, a message it could not take, carrying the
 * kind and id of the job it was where it has them: a message that is no job,
 * or whose id cannot be read, has neither. Reading them cannot throw out of here.
 */
export function refusalOf(data: unknown, error: string): SetDownRefusal {
  let kind: SetDownRefusal["kind"] = null;
  let id: number | null = null;
  try {
    if (isRecord(data)) {
      const named: unknown = data["kind"];
      const numbered: unknown = data["id"];
      if (named === "render" || named === "tail" || named === "hall") kind = named;
      if (typeof numbered === "number" && Number.isSafeInteger(numbered)) id = numbered;
    }
  } catch {
    // A message whose kind or id cannot even be read is refused with neither.
  }
  return { kind, id, ok: false, error };
}

// --- Answers --------------------------------------------------------------------------

const renderAnswer = shape<SetDownRenderAnswer>({
  kind: exactly("render"),
  id: whole,
  ok: exactly(true),
  left: buffer,
  right: buffer,
  sampleRate: rate,
  peakDb: finite,
  onsetSeconds: finite,
  limitDb: finite,
  workMs: finite,
});

const tailAnswer = shape<SetDownTailAnswer>({ kind: exactly("tail"), id: whole, ok: exactly(true), left: buffer, right: buffer, sampleRate: rate, workMs: finite });

const hallAnswer = shape<SetDownHallAnswer>({ kind: exactly("hall"), id: whole, ok: exactly(true), samples: buffer, sampleRate: rate, workMs: finite });

const refusal = shape<SetDownRefusal>({ kind: nullable(exactly("render", "tail", "hall")), id: nullable(whole), ok: exactly(false), error: text });

/** What is wrong with an answer's shape, naming the first field at fault, or null if it is a sound answer. */
export function setDownAnswerProblem(value: unknown): string | null {
  if (!isRecord(value)) return `the answer is not an object: ${shown(value)}`;
  if (value["ok"] === false) return refusal(value, "answer");
  if (value["kind"] === "render") return renderAnswer(value, "answer");
  if (value["kind"] === "tail") return tailAnswer(value, "answer");
  if (value["kind"] === "hall") return hallAnswer(value, "answer");
  return `answer.kind is not "render", "tail" or "hall": ${shown(value["kind"])}`;
}

export function isSetDownAnswer(value: unknown): value is SetDownAnswer {
  return setDownAnswerProblem(value) === null;
}

// --- Batches -----------------------------------------------------------------------

const drop = shape<SetDownDrop>({
  kind: exactly("drop"),
  id: whole,
  reason: exactlyEvery<SetDownDropReason, ["cancelled", "replaced", "expired", "full"]>("cancelled", "replaced", "expired", "full"),
});

export function isSetDownDrop(value: unknown): value is SetDownDrop {
  return drop(value, "drop") === null;
}

/** What is wrong with one result of a batch (an answer, a refusal or a drop), naming the first field at fault, or null. */
export function setDownResultProblem(value: unknown): string | null {
  if (isRecord(value) && value["kind"] === "drop") return drop(value, "drop");
  return setDownAnswerProblem(value);
}

/**
 * The id of the job a result names, read without trusting anything else of
 * it, or null where it names none: a refusal of a message that was no job, or
 * something that is not a result at all.
 */
export function resultJobId(value: unknown): number | null {
  if (!isRecord(value)) return null;
  const id = value["id"];
  return typeof id === "number" && Number.isSafeInteger(id) ? id : null;
}

/** Its results are read one by one (setDownResultProblem), so here only that they are a list. */
const batchEnvelope = shape<SetDownBatchEnvelope>({
  kind: exactly("batch"),
  seq: whole,
  results: (value, path) => (Array.isArray(value) ? null : `${path} is not a list: ${shown(value)}`),
});

/** What is wrong with a message from the Worker that should be a batch, naming the first field at fault, or null. */
export function setDownBatchProblem(value: unknown): string | null {
  return batchEnvelope(value, "message");
}

export function isSetDownBatchEnvelope(value: unknown): value is SetDownBatchEnvelope {
  return setDownBatchProblem(value) === null;
}

const ready = shape<SetDownReady>({ kind: exactly("ready") });

/** Whether a message from the Worker is its ready message. */
export function isSetDownReady(value: unknown): value is SetDownReady {
  return ready(value, "message") === null;
}

import { z } from "zod";
import { ACTION_LOG_MAX_BATCH, utf8ByteLength, type Action, type ActionLogBatch } from "@omnitwin/types";
import { ActionLogLimitsSchema, type ActionLogLimits } from "../lib/action-log-limits.js";
import { useActionLogStore, type ActionSetAsideReason } from "./action-log-store.js";

// ---------------------------------------------------------------------------
// action-log-sync — G4 Slice 3. Ships the log's unsent tail to the API on
// the existing save/config boundaries (the log never does per-frame work).
//
// Contract: a fresh batchId per request, requests packed to about 256 kB
// (an entry larger than that goes alone, never split), the cursor advances
// only over entries the API recorded or set aside, and failures are swallowed
// — the audit channel must never break the save it rides beside. Overlapping
// retries are harmless: the server dedups by action id (ON CONFLICT DO
// NOTHING). One upload per layout is in flight at a time; a save that comes
// meanwhile asks for exactly one more flush once it settles, and keeps a copy
// of what it found unsent, which that flush sends even after another layout
// opened. Each request is given up after 30 seconds, as a network failure.
//
// What can never be recorded is the server's word, not this file's: an entry
// a 400 names, or one refused when sent alone (400 or 413), is set aside in
// the store and never sent again. Anything else (a network failure, 401, 403,
// 404, 408, 429, any 5xx, or a refusal that names the request's revision or
// batch id rather than an entry) waits for the next save. An API that states no
// limits in its answers is older than this sender, so its refusals are waited
// out too: during a deploy it may refuse a large entry the new API takes a few
// minutes later. The one local refusal is for what no request could ever
// carry: an entry that cannot be serialized, or one larger on its own than the
// request limit the server has stated.
// ---------------------------------------------------------------------------

export type { ActionLogLimits } from "../lib/action-log-limits.js";

/** About how much one request carries, unless a single entry is larger. */
export const ACTION_LOG_PACK_BYTES = 256 * 1024;

export type ActionLogPost = (
  configId: string,
  batch: ActionLogBatch,
  signal?: AbortSignal,
) => Promise<{ readonly accepted: number; readonly duplicates: number; readonly limits?: ActionLogLimits | undefined }>;

/** The longest one upload may take before it is given up as a network
 *  failure: long enough for a large batch over a venue's slow uplink. An
 *  upload given up may still have landed; sent again, its entries are
 *  answered as duplicates (the server keeps each id once) and settle. */
export const ACTION_LOG_UPLOAD_TIMEOUT_MS = 30_000;

/** The limits the server stated in the latest answer that stated any; null
 *  until one has, or when the API is older than this sender. */
let statedLimits: ActionLogLimits | null = null;

interface Flight {
  done: Promise<void>;
  /** The revision of the latest save that arrived while this flight was up. */
  again: number | null;
  /** What each save that arrived while this flight was up found unsent, by
   *  the log it found it in (the store's generation). Opening another layout
   *  replaces the log, so after a switch this is the only copy of what was
   *  recorded during the upload. It holds the same entries the log held, and
   *  goes when the flight ends. */
  readonly kept: Map<number, readonly Action[]>;
  /** The ids this flight has settled, recorded or set aside, lower-cased. */
  readonly settled: Set<string>;
}

/** One flight per layout: a stale layout's upload never holds back another's. */
const flights = new Map<string, Flight>();

export function resetActionLogSyncForTests(): void {
  statedLimits = null;
  flights.clear();
}

export function flushActionLog(options: {
  readonly revision: number;
  readonly post: ActionLogPost;
}): Promise<void> {
  const state = useActionLogStore.getState();
  const configId = state.configId;
  if (configId === null) return Promise.resolve();
  const running = flights.get(configId);
  if (running !== undefined) {
    // Kept now, while the store still holds this layout's log: the caller
    // may open another layout in the same tick.
    running.again = options.revision;
    running.kept.set(state.generation, unsentOf(configId));
    return running.done;
  }
  const flight: Flight = { done: Promise.resolve(), again: null, kept: new Map(), settled: new Set() };
  flights.set(configId, flight);
  flight.done = fly(configId, flight, options);
  return flight.done;
}

async function fly(
  configId: string,
  flight: Flight,
  options: { readonly revision: number; readonly post: ActionLogPost },
): Promise<void> {
  // The whole body is fenced (not just the POST): callers fire-and-forget
  // this promise with no .catch, so even a store subscriber throwing from
  // markSentThrough must never surface as an unhandled rejection.
  try {
    let revision = options.revision;
    // Taken before the first await, while the store still holds this log.
    let entries = unsentOf(configId);
    for (;;) {
      const outcome = await flushUnsent(configId, revision, options.post, entries, flight.settled);
      const again = flight.again;
      flight.again = null;
      if (again === null) break;
      // A failed upload ends the flight while its log is still the open one:
      // the entries wait in the store for the next save. Once another log has
      // opened, what a save handed over has no other way out, so it gets one
      // request of its own, as it would have without this upload in the air.
      // Only an absorbed save sets `again`, so this is never a loop.
      const now = useActionLogStore.getState();
      const orphaned = [...flight.kept.keys()].some((generation) => now.configId !== configId || generation !== now.generation);
      if (outcome === "waiting" && !orphaned) break;
      entries = followUp(configId, flight);
      if (entries.length === 0) break;
      revision = again;
    }
  } catch (error) {
    // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure
    console.error("action log flush failed unexpectedly", error);
  } finally {
    flights.delete(configId);
  }
}

/** Entries of the open log, after the cursor, that are not set aside. */
function unsentOf(configId: string): readonly Action[] {
  const state = useActionLogStore.getState();
  if (state.configId !== configId) return [];
  const aside = new Set(state.setAside.filter((item) => item.configId === configId).map((item) => item.action.id));
  return state.entries.slice(state.sentCount).filter((entry) => !aside.has(entry.id));
}

/** What the follow-up sends, in order, once: what saves during the flight kept
 *  from a log the store no longer holds, then what the open log still has
 *  unsent if it is this layout's. Nothing this flight already settled. */
function followUp(configId: string, flight: Flight): readonly Action[] {
  const state = useActionLogStore.getState();
  const holds = state.configId === configId;
  const next: Action[] = [];
  const taken = new Set<string>();
  const take = (action: Action): void => {
    const id = action.id.toLowerCase();
    if (flight.settled.has(id) || taken.has(id)) return;
    taken.add(id);
    next.push(action);
  };
  for (const [generation, kept] of flight.kept) {
    if (!holds || generation !== state.generation) kept.forEach(take);
  }
  flight.kept.clear();
  if (holds) unsentOf(configId).forEach(take);
  return next;
}

interface Measured {
  readonly action: Action;
  /** UTF-8 bytes of its JSON, or null when it cannot be serialized. */
  readonly bytes: number | null;
}

function measure(action: Action): Measured {
  try {
    return { action, bytes: utf8ByteLength(JSON.stringify(action)) };
  } catch {
    // Nested too deep for JSON.stringify: no request could ever carry it.
    return { action, bytes: null };
  }
}

async function flushUnsent(
  configId: string,
  revision: number,
  post: ActionLogPost,
  entries: readonly Action[],
  settled: Set<string>,
): Promise<"settled" | "waiting"> {
  // A snapshot: opening another layout starts a fresh log, so after a switch
  // this is the only copy of the old log's unsent entries, and they are still
  // sent (their answers never touch the new log).
  const unsent = entries.map(measure);
  const envelope = utf8ByteLength(JSON.stringify({ batchId: crypto.randomUUID(), revision, actions: [] }));
  const neverTravels = (item: Measured): boolean =>
    item.bytes === null || (statedLimits !== null && envelope + item.bytes > statedLimits.requestBytes);

  let index = 0;
  while (index < unsent.length) {
    const first = unsent[index];
    if (first === undefined) break;
    if (neverTravels(first)) {
      setAside(configId, first, first.bytes === null ? "unserializable" : "too-large", settled);
      index += 1;
      continue;
    }
    // Pack in order to about ACTION_LOG_PACK_BYTES (within the stated request
    // limit and batch size), never two entries with one id in one request,
    // however its letters are cased (a uuid column holds them as one).
    const budget = Math.min(ACTION_LOG_PACK_BYTES, statedLimits?.requestBytes ?? ACTION_LOG_PACK_BYTES);
    const most = Math.min(ACTION_LOG_MAX_BATCH, statedLimits?.batchActions ?? ACTION_LOG_MAX_BATCH);
    const chunk: Measured[] = [first];
    const ids = new Set([first.action.id.toLowerCase()]);
    let bytes = envelope + (first.bytes ?? 0);
    let next = index + 1;
    for (; next < unsent.length && chunk.length < most; next += 1) {
      const candidate = unsent[next];
      if (candidate === undefined || neverTravels(candidate) || ids.has(candidate.action.id.toLowerCase())) break;
      if (bytes + 1 + (candidate.bytes ?? 0) > budget) break;
      chunk.push(candidate);
      ids.add(candidate.action.id.toLowerCase());
      bytes += 1 + (candidate.bytes ?? 0);
    }
    if (await send(configId, revision, chunk, post, settled) === "waiting") return "waiting";
    index = next;
  }
  return "settled";
}

const RefusalSchema = z.object({
  status: z.number(),
  details: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) }).loose()).optional().catch(undefined),
  body: z.object({ limits: ActionLogLimitsSchema.optional().catch(undefined) }).loose().optional().catch(undefined),
}).loose();

/** What a failed request's error says: its status, the limits the answer
 *  stated (none from an older API, a proxy or the network), the positions of
 *  the entries it named, and whether it named the request itself (its
 *  revision or batch id) rather than anything in its list of actions. */
function readRefusal(error: unknown): {
  readonly status: number | null;
  readonly limits: ActionLogLimits | null;
  readonly named: readonly number[];
  readonly namesRequest: boolean;
} {
  const parsed = RefusalSchema.safeParse(error);
  if (!parsed.success) return { status: null, limits: null, named: [], namesRequest: false };
  const issues = parsed.data.details ?? [];
  const named = issues.flatMap((issue) => {
    const [field, position] = issue.path;
    return field === "actions" && typeof position === "number" ? [position] : [];
  });
  return {
    status: parsed.data.status,
    limits: parsed.data.body?.limits ?? null,
    named: [...new Set(named)],
    namesRequest: issues.some((issue) => issue.path[0] !== "actions"),
  };
}

/** One request, given up after ACTION_LOG_UPLOAD_TIMEOUT_MS: the request is
 *  aborted and the upload fails as a network failure does. */
async function upload(post: ActionLogPost, configId: string, batch: ActionLogBatch): ReturnType<ActionLogPost> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`action log upload gave no answer in ${String(ACTION_LOG_UPLOAD_TIMEOUT_MS / 1000)} seconds`));
    }, ACTION_LOG_UPLOAD_TIMEOUT_MS);
  });
  try {
    return await Promise.race([post(configId, batch, controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function send(
  configId: string,
  revision: number,
  chunk: readonly Measured[],
  post: ActionLogPost,
  settled: Set<string>,
): Promise<"sent" | "waiting"> {
  try {
    const answer = await upload(post, configId, {
      batchId: crypto.randomUUID(),
      revision,
      actions: chunk.map((item) => item.action),
    });
    if (answer.limits !== undefined) statedLimits = answer.limits;
    for (const item of chunk) settled.add(item.action.id.toLowerCase());
    acknowledge(configId, chunk);
    return "sent";
  } catch (error) {
    const refusal = readRefusal(error);
    if (refusal.limits !== null) statedLimits = refusal.limits;
    // Only an API that states its limits decides that an entry is refused for
    // good, and only by a 400 or a 413; everything else waits for a later save.
    // A refusal that names the request itself says nothing about any entry:
    // sent one by one, every entry would be refused and set aside for it. A
    // refusal naming a position that is no entry of this request does not
    // conform, and is waited out rather than answered by sending again.
    const isEntry = (position: number): boolean => Number.isInteger(position) && position >= 0 && position < chunk.length;
    if (refusal.limits === null || (refusal.status !== 400 && refusal.status !== 413) || refusal.namesRequest
      || (refusal.status === 400 && !refusal.named.every(isEntry))) {
      // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure; the tail retries next boundary
      console.error("action log flush failed", configId, error);
      return "waiting";
    }
    const named = refusal.status === 400 ? refusal.named : [];
    if (named.length > 0) {
      for (const position of [...named].sort((a, b) => a - b)) {
        const item = chunk[position];
        if (item !== undefined) setAside(configId, item, "refused", settled);
      }
      const rest = chunk.filter((_, position) => !named.includes(position));
      return rest.length === 0 ? "sent" : send(configId, revision, rest, post, settled);
    }
    if (chunk.length > 1) {
      // The refusal names no entry: find it by sending them one at a time.
      for (const item of chunk) {
        if (await send(configId, revision, [item], post, settled) === "waiting") return "waiting";
      }
      return "sent";
    }
    const [only] = chunk;
    if (only !== undefined) setAside(configId, only, refusal.status === 413 ? "too-large" : "refused", settled);
    return "sent";
  }
}

/** The answer may come after another layout opened: it then touches nothing
 *  (the new log is not this one). Fold-safe: resolved by the last id. */
function acknowledge(configId: string, chunk: readonly Measured[]): void {
  if (useActionLogStore.getState().configId !== configId) return;
  const last = chunk.at(-1);
  if (last !== undefined) useActionLogStore.getState().markSentThrough(last.action.id);
}

/** Kept in the store for the session, with one console line that says what
 *  was given up and why, and nothing a person typed. */
function setAside(configId: string, item: Measured, reason: ActionSetAsideReason, settled: Set<string>): void {
  settled.add(item.action.id.toLowerCase());
  useActionLogStore.getState().setAsideAction(configId, item.action, reason, item.bytes);
  // eslint-disable-next-line no-console -- deliberate: the one trace of a change the server will never record
  console.warn("action log entry set aside", {
    layout: configId,
    id: item.action.id,
    kind: item.action.intent,
    reason,
    bytes: item.bytes,
  });
}

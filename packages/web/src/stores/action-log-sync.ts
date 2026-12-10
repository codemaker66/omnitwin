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
// meanwhile asks for exactly one more flush once it settles.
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
) => Promise<{ readonly accepted: number; readonly duplicates: number; readonly limits?: ActionLogLimits | undefined }>;

/** The limits the server stated in the latest answer that stated any; null
 *  until one has, or when the API is older than this sender. */
let statedLimits: ActionLogLimits | null = null;

interface Flight {
  done: Promise<void>;
  /** The revision of the latest save that arrived while this flight was up. */
  again: number | null;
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
  const configId = useActionLogStore.getState().configId;
  if (configId === null) return Promise.resolve();
  const running = flights.get(configId);
  if (running !== undefined) {
    running.again = options.revision;
    return running.done;
  }
  const flight: Flight = { done: Promise.resolve(), again: null };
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
    for (;;) {
      const outcome = await flushUnsent(configId, revision, options.post);
      const again = flight.again;
      flight.again = null;
      // A failed upload ends the flight; the next save tries again.
      if (outcome === "waiting" || again === null || !hasUnsent(configId)) break;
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

function hasUnsent(configId: string): boolean {
  return unsentOf(configId).length > 0;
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

async function flushUnsent(configId: string, revision: number, post: ActionLogPost): Promise<"settled" | "waiting"> {
  // A snapshot: opening another layout starts a fresh log, so after a switch
  // this is the only copy of the old log's unsent entries, and they are still
  // sent (their answers never touch the new log).
  const unsent = unsentOf(configId).map(measure);
  const envelope = utf8ByteLength(JSON.stringify({ batchId: crypto.randomUUID(), revision, actions: [] }));
  const neverTravels = (item: Measured): boolean =>
    item.bytes === null || (statedLimits !== null && envelope + item.bytes > statedLimits.requestBytes);

  let index = 0;
  while (index < unsent.length) {
    const first = unsent[index];
    if (first === undefined) break;
    if (neverTravels(first)) {
      setAside(configId, first, first.bytes === null ? "unserializable" : "too-large");
      index += 1;
      continue;
    }
    // Pack in order to about ACTION_LOG_PACK_BYTES (within the stated request
    // limit and batch size), never two entries with one id in one request.
    const budget = Math.min(ACTION_LOG_PACK_BYTES, statedLimits?.requestBytes ?? ACTION_LOG_PACK_BYTES);
    const most = Math.min(ACTION_LOG_MAX_BATCH, statedLimits?.batchActions ?? ACTION_LOG_MAX_BATCH);
    const chunk: Measured[] = [first];
    const ids = new Set([first.action.id]);
    let bytes = envelope + (first.bytes ?? 0);
    let next = index + 1;
    for (; next < unsent.length && chunk.length < most; next += 1) {
      const candidate = unsent[next];
      if (candidate === undefined || neverTravels(candidate) || ids.has(candidate.action.id)) break;
      if (bytes + 1 + (candidate.bytes ?? 0) > budget) break;
      chunk.push(candidate);
      ids.add(candidate.action.id);
      bytes += 1 + (candidate.bytes ?? 0);
    }
    if (await send(configId, revision, chunk, post) === "waiting") return "waiting";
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

async function send(configId: string, revision: number, chunk: readonly Measured[], post: ActionLogPost): Promise<"sent" | "waiting"> {
  try {
    const answer = await post(configId, {
      batchId: crypto.randomUUID(),
      revision,
      actions: chunk.map((item) => item.action),
    });
    if (answer.limits !== undefined) statedLimits = answer.limits;
    acknowledge(configId, chunk);
    return "sent";
  } catch (error) {
    const refusal = readRefusal(error);
    if (refusal.limits !== null) statedLimits = refusal.limits;
    // Only an API that states its limits decides that an entry is refused for
    // good, and only by a 400 or a 413; everything else waits for a later save.
    // A refusal that names the request itself says nothing about any entry:
    // sent one by one, every entry would be refused and set aside for it.
    if (refusal.limits === null || (refusal.status !== 400 && refusal.status !== 413) || refusal.namesRequest) {
      // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure; the tail retries next boundary
      console.error("action log flush failed", configId, error);
      return "waiting";
    }
    const named = refusal.status === 400 ? refusal.named.filter((position) => position < chunk.length) : [];
    if (named.length > 0) {
      for (const position of [...named].sort((a, b) => a - b)) {
        const item = chunk[position];
        if (item !== undefined) setAside(configId, item, "refused");
      }
      const rest = chunk.filter((_, position) => !named.includes(position));
      return rest.length === 0 ? "sent" : send(configId, revision, rest, post);
    }
    if (chunk.length > 1) {
      // The refusal names no entry: find it by sending them one at a time.
      for (const item of chunk) {
        if (await send(configId, revision, [item], post) === "waiting") return "waiting";
      }
      return "sent";
    }
    const [only] = chunk;
    if (only !== undefined) setAside(configId, only, refusal.status === 413 ? "too-large" : "refused");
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
function setAside(configId: string, item: Measured, reason: ActionSetAsideReason): void {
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

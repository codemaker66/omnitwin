import {
  ACTION_LOG_MAX_BATCH,
  ACTION_LOG_MAX_REQUEST_BYTES,
  ACTION_MAX_DEPTH,
  BoundedActionSchema,
  jsonDepth,
  type Action,
  type ActionLogBatch,
} from "@omnitwin/types";
import { useActionLogStore, type ActionSetAsideReason } from "./action-log-store.js";

// ---------------------------------------------------------------------------
// action-log-sync — G4 Slice 3. Ships the log's unsent tail to the API on
// the existing save/config boundaries (the log never does per-frame work).
// Contract: a fresh batchId per chunk, chunks the API takes (by count and by
// body size), the cursor advances only on a confirmed chunk, and failures
// are swallowed — the audit channel must never break the save it rides
// beside. Overlapping retries are harmless: the server dedups by action id
// (ON CONFLICT DO NOTHING). An entry the API could never take is set aside
// in the store (useActionLogStore's setAside), not retried for ever: a
// refused entry used to hold back every entry after it until the layout
// closed, and then all of them were gone.
// ---------------------------------------------------------------------------

export type ActionLogPost = (
  configId: string,
  batch: ActionLogBatch,
) => Promise<{ readonly accepted: number; readonly duplicates: number }>;

export async function flushActionLog(options: {
  readonly revision: number;
  readonly post: ActionLogPost;
}): Promise<void> {
  // The whole body is fenced (not just the POST): callers fire-and-forget
  // this promise with no .catch, so even a store subscriber throwing from
  // markSentThrough must never surface as an unhandled rejection.
  try {
    await flushUnsent(options);
  } catch (error) {
    // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure
    console.error("action log flush failed unexpectedly", error);
  }
}

/** One step of a flush, in log order. */
type FlushStep =
  | { readonly kind: "send"; readonly actions: readonly Action[] }
  | { readonly kind: "set-aside"; readonly action: Action; readonly reason: ActionSetAsideReason };

const encoder = new TextEncoder();

/** A JSON text's length as the request body carries it. */
function utf8Length(text: string): number {
  return encoder.encode(text).length;
}

/**
 * The unsent tail, in order, as requests the API takes: at most
 * ACTION_LOG_MAX_BATCH actions and ACTION_LOG_MAX_REQUEST_BYTES of body each,
 * and no action id twice in one. An entry the API's own schema refuses
 * (BoundedActionSchema, which the API runs on every action), or one too large
 * to travel even alone, is set aside where it stands: sending it could only
 * be refused again, and every entry behind it with it.
 */
function planFlush(unsent: readonly Action[], revision: number): readonly FlushStep[] {
  // The batch's own JSON around its actions.
  const envelope = utf8Length(JSON.stringify({ batchId: crypto.randomUUID(), revision, actions: [] }));
  const steps: FlushStep[] = [];
  let actions: Action[] = [];
  let ids = new Set<string>();
  let bytes = envelope;
  const close = (): void => {
    if (actions.length === 0) return;
    steps.push({ kind: "send", actions });
    actions = [];
    ids = new Set<string>();
    bytes = envelope;
  };
  for (const action of unsent) {
    // The depth is measured first and without recursion, as the API does, so
    // serializing a pathological entry can never overflow the stack here.
    const size = jsonDepth(action) > ACTION_MAX_DEPTH ? null : utf8Length(JSON.stringify(action));
    if (size !== null && envelope + size > ACTION_LOG_MAX_REQUEST_BYTES) {
      close();
      steps.push({ kind: "set-aside", action, reason: "too-large" });
      continue;
    }
    if (size === null || !BoundedActionSchema.safeParse(action).success) {
      close();
      steps.push({ kind: "set-aside", action, reason: "refused" });
      continue;
    }
    // A comma parts each action from the one before it.
    if (actions.length === ACTION_LOG_MAX_BATCH || ids.has(action.id) || bytes + 1 + size > ACTION_LOG_MAX_REQUEST_BYTES) close();
    bytes += (actions.length === 0 ? 0 : 1) + size;
    actions.push(action);
    ids.add(action.id);
  }
  close();
  return steps;
}

async function flushUnsent(options: {
  readonly revision: number;
  readonly post: ActionLogPost;
}): Promise<void> {
  const { configId, entries, sentCount } = useActionLogStore.getState();
  if (configId === null) return;
  const unsent = entries.slice(sentCount);
  if (unsent.length === 0) return;

  for (const step of planFlush(unsent, options.revision)) {
    if (step.kind === "set-aside") {
      // Kept in the open log. After another layout has been opened the old
      // log is gone, and the API could not take this entry in any case.
      if (useActionLogStore.getState().configId === configId) {
        useActionLogStore.getState().setAsideAction(step.action, step.reason);
      }
      continue;
    }
    const chunk = step.actions;
    try {
      await options.post(configId, {
        batchId: crypto.randomUUID(),
        revision: options.revision,
        actions: [...chunk],
      });
    } catch (error) {
      // eslint-disable-next-line no-console -- deliberate: the only trace of a swallowed audit-flush failure; the tail retries next boundary
      console.error("action log flush failed", configId, error);
      return;
    }
    // The ack may resolve after a config switch: a stale ack must never
    // touch the new log (same race class as the slice-2 save guard). The
    // old log's remaining chunks are still sent: opening another layout
    // starts a fresh log, so this snapshot is the only copy of them left.
    if (useActionLogStore.getState().configId !== configId) continue;
    // Fold-safe ack (reviewer CRITICAL): acks resolve the chunk's last
    // action ID against the CURRENT array — an index accumulated across
    // this await would live in a stale frame once a fold renumbers the
    // log, stranding the cursor past reality and orphaning the tail. An
    // id absorbed by a fold no-ops; its constituents' persistence is
    // already recorded server-side and the cursor was renumbered at
    // append time.
    const lastAcked = chunk[chunk.length - 1];
    if (lastAcked !== undefined) useActionLogStore.getState().markSentThrough(lastAcked.id);
  }
}

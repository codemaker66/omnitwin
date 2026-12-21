import { openCache, type CacheHandle } from "./idb-cache.js";

// ---------------------------------------------------------------------------
// progress-sync-queue — offline-resilient checkbox state syncer
//
// The hallkeeper tablet uses `PATCH /hallkeeper/:configId/progress`
// to toggle a row's checkbox state. When the WiFi drops mid-setup
// (common in older venues), each of those PATCH calls fails. Before
// this queue, the toggle was lost — the optimistic UI flip stayed
// but the server never heard about it, so another hallkeeper loading
// the same sheet didn't see the check.
//
// Design:
//   - On toggle, the HallkeeperPage attempts the PATCH immediately.
//   - If the PATCH rejects (network error / 5xx), the operation is
//     enqueued to IndexedDB under `{configId}:{rowKey}`.
//   - The open sheet drains the whole device's queue, every sheet's
//     ticks, by re-issuing each PATCH: when a sheet is opened, when the
//     device comes back online, when the page is shown again, and
//     every QUEUE_RETRY_MS while anything still waits.
//   - Successful re-issues delete the queue entry.
//
// The queue value shape is `{ configId, rowKey, desiredChecked,
// queuedAt }`. Toggling the same row twice while offline collapses
// to a single queued state (last-write-wins on the same IDB key).
//
// Order. The server keeps the last write it hears for a row and has no
// way to tell an old one from a new one, so the order is this device's
// to keep: every write for a row (a tap's PATCH, a queued tick's replay,
// the queue entry being written or cleared) takes its turn through
// `inRowOrder`. A tap the server takes retires whatever is still queued
// for its row, and a replay first checks its tick is still the one
// queued (`isSameQueuedTick`), so an older tick is never sent, or
// cleared, in place of a newer one.
// ---------------------------------------------------------------------------

export interface QueuedProgressOp {
  readonly configId: string;
  /**
   * The address the tick was made at: the event the sheet was opened for (its
   * ?eventId=), which the replay asks by, so the server chooses where the tick
   * is kept as it would for a tap made now. Null or absent when the sheet
   * named none — including every op queued before ticks belonged to events.
   * An op queued by a sheet from before every request asked by the sheet's own
   * address holds the scope that sheet had learned from the server instead
   * (`isEarlierScopeTick`); the sheet at the address takes it as its own when
   * it opens (`adoptEarlierTicks`).
   */
  readonly eventId?: string | null;
  readonly rowKey: string;
  /**
   * The user's INTENT: `true` = should be checked, `false` = should
   * be unchecked. Replaying the PATCH converges to this state; the
   * server's own toggle semantics handle the delta.
   */
  readonly desiredChecked: boolean;
  readonly queuedAt: string;
}

const DB_NAME = "omnitwin-hallkeeper";
const STORE_NAME = "progress-queue";

/**
 * How often an open sheet tries the queue again while any tick waits. A tick
 * queued on a 5xx or a blip has no reconnect to wait for: the browser never
 * went offline, so no "online" event will come. The Day Board's own queue
 * keeps the same beat (`use-slot-observations.ts`).
 */
export const QUEUE_RETRY_MS = 30_000;

/**
 * How often an open sheet reads the shared checks again while it is in view,
 * so another hallkeeper's ticks arrive without a reload. The Day Board's line
 * for the same sheet ("12 of 43 checked") is read on the same beat.
 */
export const SHARED_CHECKS_REFRESH_MS = 60_000;

/** The IndexedDB key of a queued tick. A tick with no event keeps the key ops
 *  were stored under before ticks belonged to events, so an op already queued
 *  on a device still acks: this format is load-bearing, change it never. */
export function progressQueueKey(configId: string, rowKey: string, eventId: string | null | undefined): string {
  return eventId === null || eventId === undefined ? `${configId}:${rowKey}` : `${configId}:${eventId}:${rowKey}`;
}
const keyFor = progressQueueKey;

/**
 * Open the progress-queue cache. Lazy-instantiated once per module
 * load; the handle is stateless so a singleton is fine.
 */
let cachedHandle: CacheHandle<QueuedProgressOp> | null = null;
function queueCache(): CacheHandle<QueuedProgressOp> {
  if (cachedHandle !== null) return cachedHandle;
  cachedHandle = openCache<QueuedProgressOp>({ dbName: DB_NAME, storeName: STORE_NAME });
  return cachedHandle;
}

/** Enqueue a failed progress toggle for later replay. */
export async function enqueueProgress(
  configId: string,
  rowKey: string,
  desiredChecked: boolean,
  eventId: string | null = null,
): Promise<void> {
  await queueCache().put(keyFor(configId, rowKey, eventId), {
    configId,
    eventId,
    rowKey,
    desiredChecked,
    queuedAt: new Date().toISOString(),
  });
}

/** List everything currently queued. Primarily for the flush loop + debug UI. */
export async function listPendingProgress(): Promise<readonly QueuedProgressOp[]> {
  const rows = await queueCache().list();
  return rows.map((r) => r.stored.value);
}

/** Remove a queued entry after a successful replay. */
export async function ackProgress(configId: string, rowKey: string, eventId: string | null = null): Promise<void> {
  await queueCache().delete(keyFor(configId, rowKey, eventId));
}

/**
 * Is `now` the very tick `then` was when it was read from the queue? False
 * once a newer tap on the row has replaced it: the queue holds one tick per
 * row, so a replay asks this of a fresh listing before it sends or clears.
 */
export function isSameQueuedTick(now: QueuedProgressOp, then: QueuedProgressOp): boolean {
  return keyFor(now.configId, now.rowKey, now.eventId) === keyFor(then.configId, then.rowKey, then.eventId)
    && now.queuedAt === then.queuedAt && now.desiredChecked === then.desiredChecked;
}

/**
 * When sheets began to queue a tick under their own address: the moment the
 * change that made every request of a sheet ask by its address was merged. A tick
 * queued before it was queued under the scope its sheet had learned from the
 * server; one queued after it, under the sheet's address. Ticks carry no other
 * mark, so the time they were queued is what tells the two apart.
 */
export const ADDRESSED_TICKS_FROM = "2026-12-21T10:18:33.000Z";

/**
 * Is this queued tick one a sheet from before every request asked by its own
 * address made, for the sheet at `address` whose ticks the server now answers
 * for with `scope` (an event's id, or null for no event)?
 *
 * Such a sheet queued a tick under the scope it had learned from the server,
 * not under its address, before ADDRESSED_TICKS_FROM. The two differ whenever
 * the layout's events decided otherwise: a sheet opened with no event on a
 * layout serving one event learned that event, and one opened for an event that
 * was not going ahead learned another or none. Once sheets asked by their
 * address, such a tick was no longer its sheet's own: it did not show as
 * ticked, was not counted as waiting, was never retired by a newer tap on its
 * row, and took a turn of its own, so a tap on the row did not wait for it.
 *
 * It is taken to be this sheet's when the scope it was queued under is the very
 * scope the server answers with for this address now, and is not the address:
 * asking by the address then lands it where asking by that scope does. A tick
 * queued after ADDRESSED_TICKS_FROM is under the address of the sheet that made
 * it, and a sheet at another address that the server answers with the same
 * scope has no claim on it. A tick with no event recorded is the open sheet's
 * already (`eventOf` in the page), and another layout's is no concern of this
 * sheet.
 */
export function isEarlierScopeTick(
  op: QueuedProgressOp,
  configId: string,
  address: string | null,
  scope: string | null,
): boolean {
  return op.configId === configId && op.queuedAt < ADDRESSED_TICKS_FROM
    && op.eventId !== undefined && op.eventId !== address && op.eventId === scope;
}

/**
 * Take the earlier ticks (`isEarlierScopeTick`) among `queued`, the queue as it
 * was listed, as the sheet at `address`'s own: each moves to the sheet's address
 * in the queue, keeping its wish and its time, and the queue is answered as the
 * sheet should show it. Where a row holds both an earlier tick and a tick of the
 * sheet's own, the newer stands and the other goes. The queue given is answered
 * itself when no tick is an earlier one.
 *
 * A tick is moved only while it is still the one queued under its old key, and
 * it is written under the new key before the old key is cleared, so a drain that
 * sent or cleared it meanwhile is never undone and a stop between the two steps
 * leaves the tick queued twice (a second send of a tick is harmless), never
 * lost. It runs while the sheet loads, before a tap is possible, so it takes no
 * turn on the rows. A queue that cannot be written is answered as it was given.
 */
export async function adoptEarlierTicks(
  queued: readonly QueuedProgressOp[],
  configId: string,
  address: string | null,
  scope: string | null,
): Promise<readonly QueuedProgressOp[]> {
  const earlier = queued.filter((op) => isEarlierScopeTick(op, configId, address, scope));
  if (earlier.length === 0) return queued;
  const leaving = new Set<QueuedProgressOp>();
  const moves: QueuedProgressOp[] = [];
  const superseded: QueuedProgressOp[] = [];
  for (const op of earlier) {
    const own = queued.find((other) => other.configId === configId && other.rowKey === op.rowKey && other.eventId === address);
    leaving.add(op);
    if (own !== undefined && own.queuedAt >= op.queuedAt) {
      superseded.push(op);
      continue;
    }
    if (own !== undefined) leaving.add(own);
    moves.push(op);
  }
  try {
    const handle = queueCache();
    for (const op of moves) {
      const from = keyFor(op.configId, op.rowKey, op.eventId);
      await handle.putUnless(
        keyFor(configId, op.rowKey, address),
        { ...op, eventId: address },
        from,
        (guard) => guard === null || !isSameQueuedTick(guard.value, op),
      );
      await handle.deleteIf(from, (stored) => isSameQueuedTick(stored.value, op));
    }
    for (const op of superseded) {
      await handle.deleteIf(keyFor(op.configId, op.rowKey, op.eventId), (stored) => isSameQueuedTick(stored.value, op));
    }
  } catch {
    return queued;
  }
  return [...queued.filter((op) => !leaving.has(op)), ...moves.map((op): QueuedProgressOp => ({ ...op, eventId: address }))];
}

/** Each row's line of writes: the last turn asked for, settled or not. */
const rowTurns = new Map<string, Promise<void>>();

/**
 * Take a turn at one row of one sheet. Turns for the same row run one at a
 * time, in the order they were asked for; other rows do not wait. A turn
 * that fails does not hold up the next.
 *
 * `eventId` is the address the write asks by: the event the sheet's link
 * named, or none, and for a tick queued before ticks carried an event the
 * open sheet's, not the absent one it was stored under. It is never the scope
 * the server last said the sheet's ticks were kept in. The server chooses that
 * from the address and the layout's events each time it takes a write, and it
 * moves when those events do, so a turn keyed on the scope would split a tap
 * made after the move from a tick still waiting from before it, and let the
 * older land over the newer.
 */
export function inRowOrder<T>(
  configId: string,
  rowKey: string,
  eventId: string | null,
  turn: () => Promise<T>,
): Promise<T> {
  const key = keyFor(configId, rowKey, eventId);
  const run = (rowTurns.get(key) ?? Promise.resolve()).then(turn);
  const settled = run.then(() => undefined, () => undefined);
  rowTurns.set(key, settled);
  void settled.then(() => {
    if (rowTurns.get(key) === settled) rowTurns.delete(key);
  });
  return run;
}

/**
 * Pure helper — given a set of queued operations and the current
 * known server state, decide which ones still need replaying. An op
 * is a no-op when the server already reflects its desiredChecked.
 *
 * Kept pure so it's unit-testable without the IDB handle.
 */
export function opsStillNeedingReplay(
  queued: readonly QueuedProgressOp[],
  serverChecked: ReadonlySet<string>,
): readonly QueuedProgressOp[] {
  return queued.filter((op) => {
    const isCurrentlyChecked = serverChecked.has(op.rowKey);
    return isCurrentlyChecked !== op.desiredChecked;
  });
}

/**
 * Split the queue against AUTHORITATIVE server state into the ops that
 * still need a PATCH (`replay` — server differs from intent) and the
 * ops the server already satisfies (`converged` — safe to drop without
 * touching the network).
 *
 * `serverChecked` MUST be freshly fetched server truth, never the
 * optimistic local UI state. Feeding it optimistic state classifies
 * every op as already-converged and silently discards offline edits —
 * the exact data-loss bug this partition exists to prevent.
 */
export interface ReplayPartition {
  readonly replay: readonly QueuedProgressOp[];
  readonly converged: readonly QueuedProgressOp[];
}

export function partitionReplay(
  queued: readonly QueuedProgressOp[],
  serverChecked: ReadonlySet<string>,
): ReplayPartition {
  const replay = opsStillNeedingReplay(queued, serverChecked);
  const replayKeys = new Set(replay.map((op) => op.rowKey));
  const converged = queued.filter((op) => !replayKeys.has(op.rowKey));
  return { replay, converged };
}

/** Outcome of a single replayed PATCH, normalised for disposition. */
export interface ReplayResult {
  readonly ok: boolean;
  /** HTTP status, or `null` when the request never produced a response (network error). */
  readonly status: number | null;
}

export type ReplayDisposition = "ack" | "keep";

/**
 * Is this HTTP status a TERMINAL failure for a replayed progress PATCH?
 *
 * 4xx means the request itself is unacceptable (deleted config, revoked
 * access, malformed row) — replaying it can never succeed, so the op
 * must be dropped rather than retried forever (poison-message guard).
 * The exceptions are worth retrying: 401 says the session has ended, not
 * that the tick is wrong, and the same tick lands once someone is signed in
 * again, under whoever signs in next (a tick is a fact about the room, not
 * the person's word); 408 (timeout) and 429 (rate limited) are transient.
 * 5xx is a server-side blip — retriable.
 */
export function isReplayStatusTerminal(status: number): boolean {
  if (status === 401 || status === 408 || status === 429) return false;
  return status >= 400 && status < 500;
}

/**
 * Decide whether a replayed op can be acknowledged (removed from the
 * queue) or must be kept for a later flush.
 *
 *   - success               → ack
 *   - network error         → keep (we'll retry when back online)
 *   - terminal 4xx          → ack (drop the poison op; it can never land)
 *   - 401 (session ended)   → keep (it lands under whoever signs in next)
 *   - 403 (not this person) → keep: a tablet goes round, and someone who may
 *     read the sheet but not tick it (who drew the layout, and is not of the
 *     venue's floor) signing in says nothing of the last hallkeeper's tick,
 *     which waits for someone who may send it. A live tap refused 403 is still taken back at once
 *     (isReplayStatusTerminal). The drain sends no more of that sheet's
 *     ticks for them, goes on to the other sheets, and an open sheet tries
 *     again on its QUEUE_RETRY_MS beat, as for 401.
 *   - retriable 5xx/408/429  → keep
 */
export function resolveReplayDisposition(result: ReplayResult): ReplayDisposition {
  if (result.ok) return "ack";
  if (result.status === null || result.status === 403) return "keep";
  return isReplayStatusTerminal(result.status) ? "ack" : "keep";
}

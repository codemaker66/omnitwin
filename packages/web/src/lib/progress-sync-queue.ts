import { openCache, type CacheHandle } from "./idb-cache.js";
import type { KeptWork } from "./kept-work.js";
import { newOperationId } from "./operation-id.js";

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
//   - An open sheet, and the Day Board, drain the ticks of the person
//     signed in, every sheet's, by re-issuing each PATCH: when the page
//     is opened, when the device comes back online, when the page is
//     shown again, and every QUEUE_RETRY_MS while any of theirs still
//     waits. They go by one sender (lib/sheet-tick-sender.ts). Another
//     person's ticks wait for them (lib/kept-work.ts).
//   - An old tick is not sent by itself, and one the sheet has moved on
//     from since is not sent at all (lib/kept-ticks.ts).
//   - Successful re-issues delete the queue entry.
//
// The queue value shape is `{ configId, rowKey, desiredChecked,
// queuedAt }`. Toggling the same row twice while offline collapses
// to a single queued state (last-write-wins on the same IDB key).
//
// Order. Every write goes with the moment it was pressed, and the server
// weighs it. One from before that keeps the last one it hears, so their
// order is this device's to keep as well: every write for a row (a tap's
// PATCH, a queued tick's replay, the queue entry being written or cleared)
// takes its turn through `inRowOrder`. A tap the server takes retires
// whatever is still queued for its row, and a replay first checks its tick
// is still the one queued (`isStillQueued`), so an older tick is never
// sent, or cleared, in place of a newer one.
// ---------------------------------------------------------------------------

/** With who tapped it, their name, and the venue (KeptWork), when someone was
 *  signed in: a tick is sent only while they are the one signed in. Ticks
 *  queued before ticks carried them have none, or the author's id alone. */
export interface QueuedProgressOp extends KeptWork {
  readonly configId: string;
  /**
   * The address the tick was made at: the event the sheet was opened for (its
   * ?eventId=), which the replay asks by, so the server chooses where the tick
   * is kept as it would for a tap made now. Null or absent when the sheet
   * named none — including every op queued before ticks belonged to events.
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
  /**
   * The tap's own id, minted when it was made and never changed: what the
   * tick is known by when it is cleared or compared. Two taps can share a
   * millisecond and a desired state, and a clock can step back; no two taps
   * share this. Absent on ticks queued before ticks carried one.
   */
  readonly opId?: string;
  /**
   * When it was tapped, by the venue's clock as far as this device knows it
   * (lib/clock-offset.ts): what it is compared by with the server's time of
   * the row's check. Absent on ticks queued before ticks carried it, which
   * have `queuedAt`, the device's own clock.
   */
  readonly tappedAt?: string;
  /**
   * For the clearing of a check: the check it cleared, as the server's own
   * time for it that the sheet showed when it was tapped. The server holding
   * that very check still is the plainest sign that nobody has touched the row
   * since. Absent when the sheet did not know it.
   */
  readonly against?: string;
  /**
   * On a row that the shared sheet had open: its author's own checks that waited
   * here and that this tick has taken the place of, each by when it was tapped. A
   * clearing takes back those, and no other (lib/kept-ticks.ts).
   */
  readonly undoes?: readonly string[];
  /**
   * For a check: how many pieces the row read when it was tapped, which goes
   * with it to the server. A row that has since come to read another number is
   * open again (@omnitwin/types tickStandsFor). Absent on a clearing, and on
   * checks queued before they carried it.
   */
  readonly quantity?: number;
  /**
   * For a check: when the sheet it was tapped on was read, by the server's
   * clock. The row's number is from then: a check that somebody gave at another
   * number since may be from a newer sheet (lib/kept-ticks.ts). Absent on a
   * clearing, and on checks queued before they carried it.
   */
  readonly sheetReadAt?: string;
  /**
   * From a sheet opened for an event: the event its checks counted on when it
   * was tapped, as the server last said, or null for none. It is not always the
   * one in the address: a sheet whose own event is cancelled shows the checks
   * of the one still going ahead. The tick is for that event alone
   * (lib/kept-ticks.ts eventOfPress). Absent from a sheet opened with none, and
   * on ticks queued before they carried it.
   */
  readonly countsOn?: string | null;
  /** For a check: what its sheet had of the row's changes, its approved
   *  version and the number of the row's last change (0 for none). The server
   *  holds it against a note that was changed since. */
  readonly lineRead?: { readonly version: number; readonly last: number };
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

/**
 * How long a read of the shared checks may go unanswered before it counts as
 * failed, and the sheet says from when the checks on screen are: a half-open
 * connection never answers. An answer that comes after all still lands, until
 * the read is given up (`READING_LIMIT_MS`). The Day Board gives its rota the
 * same time (`ROTA_READ_TIMEOUT_MS`).
 */
export const SHARED_CHECKS_READ_TIMEOUT_MS = 25_000;

/**
 * How long the shared checks may stay unread on a sheet that shows none yet,
 * when it is opened and when "Reload checks" is pressed: the sheet then says so
 * and offers to read them again. Sooner than the reads above, which have checks
 * on screen to stand on. An answer that comes after all still lands, unless the
 * checks were asked for again meanwhile.
 */
export const UNREAD_CHECKS_TIMEOUT_MS = 15_000;

/** The IndexedDB key of a queued tick. A tick with no event keeps the key ops
 *  were stored under before ticks belonged to events, so an op already queued
 *  on a device still acks: this format is load-bearing, change it never. */
export function progressQueueKey(configId: string, rowKey: string, eventId: string | null | undefined): string {
  return eventId === null || eventId === undefined ? `${configId}:${rowKey}` : `${configId}:${eventId}:${rowKey}`;
}
const keyFor = progressQueueKey;

/** A name for one kept tick, whatever its row holds later. */
export function tickName(op: QueuedProgressOp): string {
  return `${progressQueueKey(op.configId, op.rowKey, op.eventId)}:${op.opId ?? op.queuedAt}`;
}

/** The page of the sheet a kept tick was made on. */
export function sheetOf(op: QueuedProgressOp): string {
  return `/hallkeeper/${op.configId}${typeof op.eventId === "string" ? `?eventId=${encodeURIComponent(op.eventId)}` : ""}`;
}

/** The ticks that this tab has tried to send and has left on the device for
 *  their author to settle on their sheet. Forgotten with the tab. */
const leftForTheirSheet = new Set<string>();
export function leaveForItsSheet(op: QueuedProgressOp): void {
  leftForTheirSheet.add(tickName(op));
}
export function isLeftForItsSheet(op: QueuedProgressOp): boolean {
  return leftForTheirSheet.has(tickName(op));
}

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

/** What a queue says when the device cannot keep work for later: the
 *  browser has no IndexedDB, so the queue would live in the page's memory and
 *  go with the page. The sheet then says the tick could not be saved; it
 *  never says the tick waits. */
export const DEVICE_KEEPS_NOTHING = "This device has no storage that outlasts the page, so nothing can wait here to be sent.";

/** Keep a progress toggle on the device for sending, or sending again.
 *  Settles with the tick as kept once the device has kept it (the store's
 *  write has committed); rejects when it has not, or when the device cannot
 *  keep work at all. The sheet writes a tap here BEFORE it sends it, so a
 *  page closed while the tap is on its way leaves it for the next sync. */
export async function enqueueProgress(
  configId: string,
  rowKey: string,
  desiredChecked: boolean,
  eventId: string | null = null,
  author: KeptWork | null = null,
  tap: Pick<QueuedProgressOp, "tappedAt" | "against" | "quantity" | "sheetReadAt" | "countsOn" | "lineRead"> = {},
  /** Whether the shared sheet has the row open, as its page last heard: a check on it is then this device's alone. */
  openThere = false,
): Promise<QueuedProgressOp> {
  if (!queueCache().durable) throw new Error(DEVICE_KEEPS_NOTHING);
  const before = openThere ? await queuedTick(configId, rowKey, eventId).catch(() => null) : null;
  const undoes = before === null || before.authorUserId !== author?.authorUserId ? []
    : [...(before.undoes ?? []), ...(before.desiredChecked ? [before.tappedAt ?? before.queuedAt] : [])];
  const op: QueuedProgressOp = {
    configId,
    eventId,
    rowKey,
    desiredChecked,
    queuedAt: new Date().toISOString(),
    opId: newOperationId(),
    ...(author ?? {}),
    ...tap,
    ...(undoes.length === 0 ? {} : { undoes }),
  };
  await queueCache().put(keyFor(configId, rowKey, eventId), op);
  return op;
}

/** List everything currently queued. Primarily for the flush loop + debug UI. */
export async function listPendingProgress(): Promise<readonly QueuedProgressOp[]> {
  const rows = await queueCache().list();
  return rows.map((r) => r.stored.value);
}

/** Remove a row's queued entry, whatever tick it holds. */
export async function ackProgress(configId: string, rowKey: string, eventId: string | null = null): Promise<void> {
  await queueCache().delete(keyFor(configId, rowKey, eventId));
}

/** Clear this very tick from the device: only while its row still holds it,
 *  compared and deleted in one step of the store. A newer tick written over
 *  it meanwhile (a later tap, another tab of the sheet) stays queued.
 *  Resolves whether it was cleared; a row already gone is no error. */
export function ackProgressIf(op: QueuedProgressOp): Promise<boolean> {
  return queueCache().deleteIf(keyFor(op.configId, op.rowKey, op.eventId), (stored) => isSameQueuedTick(stored.value, op));
}

/** Is this very tick still the one waiting for its row? Read by the tick's own
 *  key, one entry of the store and never the whole list: a sync asks it of
 *  every tick it is about to send. The key is made from the tick's own address,
 *  also an absent one, which is what ticks from before they carried an event
 *  were stored under. Not once a newer tap on the row has replaced it, or it
 *  was cleared; rejects when the store cannot be read. */
export async function isStillQueued(op: QueuedProgressOp): Promise<boolean> {
  const stored = await queueCache().get(keyFor(op.configId, op.rowKey, op.eventId));
  return stored !== null && isSameQueuedTick(stored.value, op);
}

/** Puts back the tick a row held before `replaced` was written over it, only
 *  while the row still holds `replaced`: compared and written in one step of
 *  the store, so a newer tap (here or in another tab) written over it
 *  meanwhile stays. For a tap the server refused: the person's word before
 *  it is theirs again, on screen and on the device. Resolves whether it wrote. */
export function restoreProgressIf(replaced: QueuedProgressOp, previous: QueuedProgressOp): Promise<boolean> {
  const key = keyFor(replaced.configId, replaced.rowKey, replaced.eventId);
  return queueCache().putUnless(key, previous, key, (guard) => guard === null || !isSameQueuedTick(guard.value, replaced));
}

/**
 * Is `now` the very tick `then` was when it was read from the queue? False
 * once a newer tap on the row has replaced it: the queue holds one tick per
 * row, so a replay asks this of what the row holds now (`isStillQueued`)
 * before it sends or clears.
 * A tick is known by its own id (opId); only two ticks from before ticks
 * carried one are compared by their time and desired state.
 */
export function isSameQueuedTick(now: QueuedProgressOp, then: QueuedProgressOp): boolean {
  if (keyFor(now.configId, now.rowKey, now.eventId) !== keyFor(then.configId, then.rowKey, then.eventId)) return false;
  if (now.opId !== undefined || then.opId !== undefined) return now.opId === then.opId;
  return now.queuedAt === then.queuedAt && now.desiredChecked === then.desiredChecked;
}

/** The tick that waits for a row at one of its sheet's addresses, or null. Read
 *  by its own key, as `isStillQueued` does; rejects when the store cannot be
 *  read. */
export async function queuedTick(configId: string, rowKey: string, eventId: string | null): Promise<QueuedProgressOp | null> {
  return (await queueCache().get(keyFor(configId, rowKey, eventId)))?.value ?? null;
}

/** Each row's line of writes: the last turn asked for, settled or not. */
const rowTurns = new Map<string, Promise<void>>();
const turnOf = (configId: string, rowKey: string): string => `${configId}|${rowKey}`;

/** Whether a write of this row is on its way or waits its turn, in this tab: the
 *  server is about to be told something newer than what a read of it says. */
export function rowInTurn(configId: string, rowKey: string): boolean {
  return rowTurns.has(turnOf(configId, rowKey));
}

/**
 * Take a turn at one row of one layout. Turns for the same row run one at a
 * time, in the order they were asked for; other rows do not wait. A turn
 * that fails does not hold up the next.
 *
 * The turn is the row's at every address of its sheet: the layout's own, with
 * no event, and each event's. The server chooses where a tick is kept from the
 * address it asks by and the layout's events, each time it takes one, so two
 * addresses can be one place there, and two that are can stop being it while a
 * tick waits. A turn for each address, or for each place, would let two writes
 * of one row pass each other, and the older land over the newer.
 */
export function inRowOrder<T>(
  configId: string,
  rowKey: string,
  turn: () => Promise<T>,
): Promise<T> {
  const key = turnOf(configId, rowKey);
  const run = (rowTurns.get(key) ?? Promise.resolve()).then(turn);
  const settled = run.then(() => undefined, () => undefined);
  rowTurns.set(key, settled);
  void settled.then(() => {
    if (rowTurns.get(key) === settled) rowTurns.delete(key);
  });
  return run;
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
 * that the tick is wrong, and the same tick lands once the person who made
 * it is signed in again; 408 (timeout) and 429 (rate limited) are transient.
 * 5xx is a server-side blip — retriable.
 */
export function isReplayStatusTerminal(status: number): boolean {
  if (status === 401 || status === 408 || status === 429) return false;
  return status >= 400 && status < 500;
}

/**
 * Decide whether a replayed op leaves the queue or must be kept for a later
 * flush.
 *
 *   - success               → ack
 *   - network error         → keep (we'll retry when back online)
 *   - terminal 4xx          → ack: it can never land, so it leaves the queue;
 *     the sheet sets it aside on the device first and names it, with Copy
 *     and Discard, to the person who made it (never dropped without a press)
 *   - 401 (session ended)   → keep (it lands once they are signed in again)
 *   - 403 (not this person) → keep: a role can be given back, and somebody
 *     else can have signed in while the tick was on its way, whom the answer
 *     may be about. A live tap refused 403 is still taken back at once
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

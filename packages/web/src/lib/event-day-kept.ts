import type { CreateEventDayIssueInput } from "@omnitwin/types";
import { openCache, type CacheHandle } from "./idb-cache.js";
import type { QueueAuthor, QueuedEventDayOp } from "./event-day-offline-queue.js";

// ---------------------------------------------------------------------------
// event-day-kept — what the event-day board keeps on the device before it
// sends, and the time it orders its presses by
//
// The offline queue (event-day-offline-queue.ts) holds work that could not be
// sent. Two things belong before that point, and live here so the queue and
// the board share one definition of each:
//
//   - An issue is written to the queue's own store BEFORE it is sent, as the
//     very row the queue would write after a failure. A page that is closed,
//     reloaded or discarded while the issue is on its way leaves that row
//     behind, and the next sync sends it. When the answer comes, the row is
//     cleared.
//
//   - A press and a queued row are ordered by a time that never runs
//     backwards on this device (deviceStamp), whatever its clock does.
// ---------------------------------------------------------------------------

/** Where the event-day queue keeps its rows. */
export const EVENT_DAY_QUEUE_STORE = { dbName: "omnitwin-event-day", storeName: "ops-queue" } as const;

export type QueuedIssue = Extract<QueuedEventDayOp, { readonly kind: "issue_create" }>;

/** The queue key of an issue, from its operation id. */
export function issueQueueKey(clientOperationId: string): string {
  return `issue:${clientOperationId}`;
}

/** The operation id of an issue that carries its own id: however often the
 *  issue is written to the device (before it is sent, again after a failed
 *  send, a second press of the same words), it is one row. */
export function issueOperationId(issueId: string): string {
  return `issue-${issueId}`;
}

/** A row's author fields: none when no author is known. */
export function authorFields(author: QueueAuthor | null): Partial<QueueAuthor> {
  if (author === null) return {};
  return {
    authorUserId: author.authorUserId,
    ...(author.authorName === undefined ? {} : { authorName: author.authorName }),
    ...(author.venueId === undefined ? {} : { venueId: author.venueId }),
  };
}

/** An issue's row, kept with the id it was logged under beside what is sent
 *  (issueId): a tablet may go back to a page from before issues carried an
 *  id, and that page must still be able to send it. */
export function queuedIssueRow(
  eventId: string,
  report: CreateEventDayIssueInput,
  clientOperationId: string,
  author: QueueAuthor | null,
  standsFor?: string,
): QueuedIssue {
  const key = issueQueueKey(clientOperationId);
  const { id: issueId, ...input } = report;
  return {
    kind: "issue_create",
    queueKey: key,
    eventId,
    input,
    ...(issueId === undefined ? {} : { issueId }),
    ...(standsFor === undefined ? {} : { standsFor }),
    queuedAt: new Date().toISOString(),
    ...authorFields(author),
  };
}

let cachedHandle: CacheHandle<QueuedEventDayOp> | null = null;
function queueStore(): CacheHandle<QueuedEventDayOp> {
  cachedHandle ??= openCache<QueuedEventDayOp>(EVENT_DAY_QUEUE_STORE);
  return cachedHandle;
}

/** Whether this device keeps event-day work from one visit to the next. A
 *  browser without IndexedDB does not: nothing is ever left waiting there. */
export function deviceKeepsEventDayWork(): boolean {
  return queueStore().durable;
}

/**
 * Writes an issue to the device before it is sent. Resolves the row written,
 * or null when there is none: the device cannot keep it (no storage that
 * outlasts the page, or a write that did not commit), or the issue has no id
 * of its own to be known by. Never rejects: the issue is sent either way, and
 * what the page says of the device is decided when the send's answer is in.
 * It may never settle, on a device whose store never answers: whoever waits
 * for it puts an end to the wait (device-answer.ts).
 */
export async function keepIssueWhileSending(
  eventId: string,
  report: CreateEventDayIssueInput,
  author: QueueAuthor | null,
  standsFor?: string,
): Promise<QueuedIssue | null> {
  if (report.id === undefined) return null;
  try {
    const store = queueStore();
    if (!store.durable) return null;
    const row = queuedIssueRow(eventId, report, issueOperationId(report.id), author, standsFor);
    await store.put(row.queueKey, row);
    return row;
  } catch {
    return null;
  }
}

/** Clears an issue from the device, by its own id. The presses of one issue
 *  share one row, so whichever of them wrote the row that stands, it is this
 *  issue: whether it may go is for the board to say, which knows them all.
 *  `mayGo` is asked as the row is deleted, in the same step of the store, and
 *  not before: a device can carry out what it was asked long after, when a
 *  later press of the issue already counts on the row.
 *  A store that cannot be reached leaves the row, which the next sync sends
 *  again under the issue's own id. */
export async function letGoKeptIssue(issueId: string, mayGo: () => boolean): Promise<void> {
  try {
    await queueStore().deleteIf(issueQueueKey(issueOperationId(issueId)), mayGo);
  } catch {
    // Left queued: sent again under its own id, and answered with the issue it made.
  }
}

/** Whether a stored row is still the very one a page read: the same press,
 *  issue, fact or step, kept at the same time, under the same name. */
function isSameRow(stored: QueuedEventDayOp, read: QueuedEventDayOp): boolean {
  return stored.queueKey === read.queueKey && stored.queuedAt === read.queuedAt && stored.authorUserId === read.authorUserId
    && (stored.kind !== "task_status" || read.kind !== "task_status" || stored.input.idempotencyKey === read.input.idempotencyKey);
}

/** Takes a row off the device, as long as it is still the one that was read:
 *  a later press written over it stays. Resolves whether it went; rejects
 *  when the device could not do it. */
export function removeKeptRow(read: QueuedEventDayOp): Promise<boolean> {
  return queueStore().deleteIf(read.queueKey, (stored) => isSameRow(stored.value, read));
}

/** Puts the name of the person who asked for it with a row that has none, so
 *  that it is sent as theirs. Its key and its times stay. Resolves whether it
 *  did: not when the row has gone, or is another's by now. */
export function putNameWithRow(read: QueuedEventDayOp, author: QueueAuthor): Promise<boolean> {
  // A row's own venue stands: it is where the work was done.
  const named = { ...read, ...authorFields(author), ...(read.venueId === undefined ? {} : { venueId: read.venueId }) };
  return queueStore().putUnless(read.queueKey, named, read.queueKey,
    (stored) => stored === null || stored.value.authorUserId !== undefined || !isSameRow(stored.value, read));
}

const STAMP_KEY = "omnitwin-event-day:last-stamp";
/** This page's own last stamp, for a browser that keeps nothing shared. */
let lastStamp = 0;

/**
 * A time to order presses and queued rows by on this device: the clock's,
 * but never at or behind the last one handed out here, in any tab. A clock
 * that steps back between two presses (a correction from the network, a hand
 * on the settings) would otherwise make the later press read as the earlier
 * one. The last stamp is kept where every tab of the device reads it at once;
 * where the browser keeps nothing shared, each tab still never runs
 * backwards against itself.
 */
export function deviceStamp(): string {
  let last = lastStamp;
  try {
    const kept = Number(window.localStorage.getItem(STAMP_KEY));
    if (Number.isFinite(kept)) last = Math.max(last, kept);
  } catch {
    // No shared storage: this tab's own last stamp stands.
  }
  const stamp = Math.max(Date.now(), last + 1);
  lastStamp = stamp;
  try {
    window.localStorage.setItem(STAMP_KEY, String(stamp));
  } catch {
    // As above.
  }
  return new Date(stamp).toISOString();
}

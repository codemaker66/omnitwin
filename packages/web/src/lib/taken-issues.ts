import { removeKeptRow, type QueuedIssue } from "./event-day-kept.js";
import { listPendingEventDayOps } from "./event-day-offline-queue.js";
import { keptBy, type KeptWork } from "./kept-work.js";
import { openRefusedWork } from "./refused-work.js";

// ---------------------------------------------------------------------------
// A colleague's issue waits on this device, and the person signed in logs it
// under their own name from its words (EventDayOpsPage). Once theirs is with
// the server the kept one goes, and its author is told who logged it when they
// next sign in here, so nobody logs one thing twice or wonders where it went.
// ---------------------------------------------------------------------------

/** An issue of somebody's that a colleague logged for them: the row as it
 *  waited, and who logged it. */
export interface LoggedForThem {
  readonly op: QueuedIssue;
  readonly loggedBy: string;
}

/** What the authors of such issues are to be told, on this device. */
export const toldStore = openRefusedWork<LoggedForThem>("omnitwin-event-day-told");

/** The issue written from the kept one is logged: the kept one goes, and its
 *  author is told. Told first, then cleared; where the device cannot tell
 *  them, theirs stays, to be logged twice rather than lost. */
export async function settleTakenIssue(queueKey: string, by: KeptWork | null): Promise<void> {
  try {
    const op = (await listPendingEventDayOps()).find((row) => row.queueKey === queueKey);
    if (op?.kind !== "issue_create" || op.authorUserId === by?.authorUserId) return;
    await toldStore.setAside(op.queueKey, { op, loggedBy: keptBy(by ?? {}) }, 0);
    if (!(await removeKeptRow(op))) await toldStore.discard(op.queueKey);
  } catch {
    // Left waiting for its author.
  }
}

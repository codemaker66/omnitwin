import { ApiError } from "../api/client.js";
import { createEventDayIssue, updateOpsTaskStatus } from "../api/event-day-ops.js";
import { recordVenueObservation } from "../api/observations.js";
import { moveVenueRequest } from "../api/requests.js";
import { correctedNowMs } from "./clock-offset.js";
import { answeredWithin, SEND_HOLDS_SYNC_MS } from "./device-answer.js";
import { removeKeptRow } from "./event-day-kept.js";
import { listPendingEventDayOps, type QueuedEventDayOp } from "./event-day-offline-queue.js";
import { judgeKeptTick } from "./kept-ticks.js";
import { isTheirs } from "./kept-work.js";
import { nightWorkOf } from "./night-kept.js";
import { ackProgressIf, inRowOrder, isStillQueued, listPendingProgress, type QueuedProgressOp } from "./progress-sync-queue.js";
import { loadOptional } from "../route-error-boundary.js";
import { progressHeaders, progressUrl } from "./sheet-progress.js";
import { settleTakenIssue } from "./taken-issues.js";

// ---------------------------------------------------------------------------
// One more try at everything a person left on this device, from wherever they
// are: as they sign in (components/auth/kept-work-at-sign-in.ts), and at the
// question before sign-out (components/auth/sign-out-kept-work.tsx).
//
// Each row goes by the call its own page makes and under the key it was kept
// with, so a page that is sending it at the same moment changes nothing. What
// the server takes leaves the device. Whatever else comes back (no connection,
// a refusal, a sheet that has moved on) leaves the row where it was, for the
// page it belongs to, which tells its author what became of it.
//
// What was pressed on a night goes by the night's own outbox, in its order and
// with its photographs (night-outbox.ts): the same one that the Day Board
// drives, so nothing goes twice where that page is the one that is open.
// ---------------------------------------------------------------------------

/** What a kept row is: one of the event-day queue's kinds, or a check on a
 *  setup sheet. */
export type KeptKind = QueuedEventDayOp["kind"] | "check";

/** No way through now, for this row or any other. */
function noWayThrough(cause: unknown): boolean {
  return cause instanceof ApiError && (cause.status === 0 || cause.status === 401);
}

async function sendOp(op: QueuedEventDayOp): Promise<void> {
  if (op.kind === "observation_record") {
    await recordVenueObservation(op.venueId, op.input);
  } else if (op.kind === "task_status") {
    await updateOpsTaskStatus(op.opsTaskId, op.input);
  } else if (op.kind === "issue_create") {
    await createEventDayIssue(op.eventId, { ...op.input, ...(op.issueId === undefined ? {} : { id: op.issueId }) });
  } else {
    await moveVenueRequest(op.requestId, {
      ...op.transition,
      expectedState: op.expectedState,
      expectedOwnerUserId: op.expectedOwnerUserId,
      ...(op.expectedRoundStartedAt === undefined ? {} : { expectedRoundStartedAt: op.expectedRoundStartedAt }),
    }, op.commandId);
  }
}

/** The board's, the Day Board's and the floor requests' rows. Resolves whether
 *  there is any use in going on. */
async function sendFloorWork(personId: string, sentHere: readonly KeptKind[], landed: () => void): Promise<boolean> {
  // A later step on a request goes only after the one before it.
  const heldUp = new Set<string>();
  for (const op of await listPendingEventDayOps()) {
    if (!isTheirs(op, personId) || sentHere.includes(op.kind) || (op.kind === "request_step" && heldUp.has(op.requestId))) continue;
    // An issue with no id of its own would be logged twice by a second send:
    // it waits for the board, which knows whether it is sending it.
    if (op.kind === "issue_create" && op.issueId === undefined) continue;
    if (!isTheirs(op)) return false;
    try {
      await sendOp(op);
    } catch (cause) {
      if (noWayThrough(cause)) return false;
      if (op.kind === "request_step") heldUp.add(op.requestId);
      continue;
    }
    landed();
    await removeKeptRow(op);
    if (op.kind === "issue_create" && op.standsFor !== undefined) await settleTakenIssue(op.standsFor, op);
  }
  return true;
}

/** One sheet's checks, judged against what it holds now. */
async function sendTicks(ops: readonly QueuedProgressOp[], configId: string, eventId: string | null, landed: () => void): Promise<void> {
  const heard = await answeredWithin(progressHeaders().then((headers) => fetch(progressUrl(configId, eventId), { headers })), SEND_HOLDS_SYNC_MS);
  if (!heard.answered || !heard.value.ok) return;
  const { data } = (await heard.value.json()) as { data: { checked: Readonly<Record<string, string>> } };
  for (const op of ops) {
    await inRowOrder(configId, op.rowKey, eventId, async () => {
      if (!isTheirs(op) || !(await isStillQueued(op))) return;
      const verdict = judgeKeptTick(op, data.checked[op.rowKey], correctedNowMs());
      if (verdict === "ask" || verdict === "overtaken") return;
      if (verdict === "send") {
        const answer = await fetch(progressUrl(configId, eventId), {
          method: "PATCH", headers: await progressHeaders(), body: JSON.stringify({ rowKey: op.rowKey, checked: op.desiredChecked }),
        });
        if (!answer.ok) return;
      }
      landed();
      await ackProgressIf(op);
    });
  }
}

/** What they pressed on any night. The code that sends it is read only where there is some. */
async function sendNights(personId: string): Promise<void> {
  try {
    if ((await nightWorkOf(personId)).waiting === 0) return;
    const { nightOutbox } = await loadOptional(() => import("./night-outbox.js"));
    await nightOutbox().send();
  } catch {
    // No connection for the code, or a device that failed: what waits still waits.
  }
}

/** Tries to send everything that waits here under the name of the person
 *  signed in, but for the kinds the open page is sending by itself
 *  (`sentHere`). Never rejects: what is left is counted afresh by who asked. */
export async function sendKeptWork(personId: string, sentHere: readonly KeptKind[] = []): Promise<void> {
  // Neither is held up by the other, or left out because the other ended early.
  await Promise.all([sendQueues(personId, sentHere), sendNights(personId)]);
}

async function sendQueues(personId: string, sentHere: readonly KeptKind[]): Promise<void> {
  const landed = { any: false };
  const didLand = (): void => { landed.any = true; };
  try {
    if (!(await sendFloorWork(personId, sentHere, didLand)) || sentHere.includes("check")) return;
    const sheets = new Map<string, { readonly configId: string; readonly eventId: string | null; readonly ops: QueuedProgressOp[] }>();
    for (const op of await listPendingProgress()) {
      // A check from before checks kept their event is its own open sheet's.
      if (!isTheirs(op, personId) || op.eventId === undefined) continue;
      const key = `${op.configId}|${op.eventId ?? ""}`;
      const sheet = sheets.get(key) ?? { configId: op.configId, eventId: op.eventId, ops: [] };
      sheet.ops.push(op);
      sheets.set(key, sheet);
    }
    for (const { ops, configId, eventId } of sheets.values()) await sendTicks(ops, configId, eventId, didLand);
  } catch {
    // No connection, or a device that failed: what waits still waits.
  } finally {
    // The page open here reads its queue again, as it does when the connection
    // is back, for a person who stays.
    if (landed.any) window.dispatchEvent(new Event("online"));
  }
}

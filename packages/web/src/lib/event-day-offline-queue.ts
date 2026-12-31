import type {
  CreateEventDayIssueInput,
  RecordObservation,
  RequestState,
  RequestTransition,
  UpdateOpsTaskStatusInput,
} from "@omnitwin/types";
import { openCache, type CacheHandle } from "./idb-cache.js";
import { authorFields, deviceStamp, issueOperationId, queuedIssueRow, type QueuedIssue } from "./event-day-kept.js";

/** The most earlier-press keys a task's row keeps: the API's bound
 *  (MAX_EARLIER_PRESS_KEYS in @omnitwin/types), copied here rather than
 *  imported. The Day Board route loads this queue, and a value import from
 *  @omnitwin/types brought its event-day schemas into that route: 2.9 kB
 *  (1.0 kB gzipped), measured by two builds (#418, review DR7). A test pins
 *  the two equal. */
export const MAX_EARLIER_PRESS_KEYS = 20;

// ---------------------------------------------------------------------------
// event-day-offline-queue
//
// Mobile ops staff can lose WiFi during setup. This queue mirrors the
// hallkeeper progress queue: failed status/issue writes are stored in IndexedDB
// and replayed when the device is online again. Task status keeps one row per
// task, the latest press, with the status it was pressed against
// (input.expectedStatus) and the keys of the device's earlier presses for the
// task (input.earlierPressKeys): the server refuses its replay once the task
// has moved on, unless its last write was one of those presses (#418). Issue
// creation keeps every queued issue; a step on a floor request keeps every
// press, in the order pressed, each under its own key. Every row keeps who did
// it, when, and at which venue (QueueAuthor): it is sent only while that person
// is the one signed in (kept-work.ts), and whoever else is signed in is told
// that it waits. A row that a page of before this rule wrote may lack any of
// them, and that page still reads and sends the rows written here: what is new
// in a row stands beside its input, never in it.
// ---------------------------------------------------------------------------

/** The keys a task's new row carries: those the replaced row carried, the
 *  replaced press's own, then the ones the page names, each once, never the
 *  new press's own, the newest MAX_EARLIER_PRESS_KEYS kept. Of another
 *  person's row it carries none: that press waited for them and was not sent,
 *  so no write of the server's is under its keys, and this person's press is
 *  not written over theirs by one. */
function earlierPressKeysFor(replaced: QueuedEventDayOp | undefined, input: UpdateOpsTaskStatusInput, ownKey: string, author: QueueAuthor | null): readonly string[] {
  const fromRow = replaced?.kind === "task_status" && replaced.authorUserId === author?.authorUserId
    ? [...(replaced.input.earlierPressKeys ?? []), ...(replaced.input.idempotencyKey === undefined ? [] : [replaced.input.idempotencyKey])]
    : [];
  const keys = [...new Set([...fromRow, ...(input.earlierPressKeys ?? [])])].filter((key) => key !== ownKey);
  return keys.slice(-MAX_EARLIER_PRESS_KEYS);
}

/** Who did what a row holds. The row is sent only while that person is signed
 *  in; on a shared tablet the next person on shift is told that it waits, with
 *  the time it was pressed (a status's pressedAt, a fact's observedAt) or
 *  queued (an issue's queuedAt). Rows queued before rows carried this have none
 *  of these, and are sent or removed on a person's press alone. */
export interface QueueAuthor {
  readonly authorUserId: string;
  /** Absent when the account has no name. Never the sign-in email: the row
   *  sits on the device, readable by whoever uses it next, until it is sent. */
  readonly authorName?: string;
  /** The venue whose work it is: somebody of another venue is not told what it
   *  says or whose it is. */
  readonly venueId?: string;
}

export type QueuedEventDayOp =
  | ({
    readonly kind: "task_status";
    readonly queueKey: string;
    readonly opsTaskId: string;
    readonly input: UpdateOpsTaskStatusInput;
    readonly queuedAt: string;
    /** When the press was made, kept on the device for the record and never
     *  sent. A press put back in the queue keeps it; queuedAt is then when it
     *  was put back. Rows queued before rows carried this have none. */
    readonly pressedAt?: string;
    /** When the row was queued, on a time that never runs backwards on this
     *  device, in any of its tabs (deviceStamp): what a press landed on the
     *  board is judged against, since the device's clock can step back
     *  between two presses. Rows queued before rows carried this have none,
     *  and are judged by queuedAt. */
    readonly order?: string;
  } & Partial<QueueAuthor>)
  | ({
    readonly kind: "issue_create";
    readonly queueKey: string;
    readonly eventId: string;
    /** What is sent, in the shape every version of the page sends: never
     *  with the issue's own id, which a page from before issues carried one
     *  refuses (its schema is strict), keeping the row unsent for good. */
    readonly input: Omit<CreateEventDayIssueInput, "id">;
    /** The id the issue was logged under on the device, sent with it by a
     *  page that knows it (EventDayOpsPage, sendIssue). Rows queued before
     *  issues carried one have none. */
    readonly issueId?: string;
    /** The queue key of a colleague's issue that this one was written from:
     *  once this one is logged, theirs goes and they are told. */
    readonly standsFor?: string;
    readonly queuedAt: string;
  } & Partial<QueueAuthor>)
  | ({
    /** Goal 19 S5: a fact about the room, tapped while offline. The key was
     *  minted at the tap, so the replay is the same fact; observedAt is the
     *  tap's own (corrected) time, never the replay's. */
    readonly kind: "observation_record";
    readonly queueKey: string;
    readonly venueId: string;
    readonly input: RecordObservation;
    readonly queuedAt: string;
  } & Partial<QueueAuthor>)
  | QueuedRequestStep;

/** L9: a step on a floor request (Seen, I'll do it, Done …) pressed with no
 *  connection. The commandId was minted at the press and travels as the
 *  Idempotency-Key, so the replay is that press: one step on the server's
 *  ledger however often it is sent. Who pressed it is kept, and the replay is
 *  sent only while that person is the one signed in. */
export interface QueuedRequestStep {
  readonly kind: "request_step";
  readonly queueKey: string;
  readonly venueId: string;
  readonly requestId: string;
  /** The slot the request sits on, so what the replay could not do is said there. */
  readonly bookingId: string | null;
  /** What was asked ("Chairs × 10"), for those words. */
  readonly summary: string;
  readonly transition: RequestTransition;
  /** The state the request was in, as this person saw it, when the step was
   *  pressed: the replay is refused if the request has moved on since. */
  readonly expectedState: RequestState;
  /** Whose the request was, as this person saw it, when the step was
   *  pressed (null for nobody's): the replay is refused if it has changed
   *  hands since, which its state alone cannot show. */
  readonly expectedOwnerUserId: string | null;
  /** Which round of the request the step was pressed in: when it was made or
   *  last reopened, as this person saw it. Finished, reopened and taken by the
   *  same person, a request reads as it did, and only this differs. Absent
   *  when the page could not tell: from a server or a page one release behind,
   *  or a step pressed on top of a reopening that waits itself. */
  readonly expectedRoundStartedAt?: string;
  readonly commandId: string;
  readonly authorUserId: string;
  readonly authorName: string;
  readonly queuedAt: string;
}

export type RequestStepInput = Omit<QueuedRequestStep, "kind" | "queueKey" | "queuedAt">;

/** What the server said when a replayed op reached it; or "left", when the
 *  op is not this drainer's to send and stays queued for the screen that
 *  owns it (the Day Board drains facts about rooms, its requests provider the
 *  request steps, the event-day page the rest), or for the person who
 *  pressed it to be signed in again. */
export type EventDayOpOutcome = "applied" | "replayed" | "refused" | "left";

const DB_NAME = "omnitwin-event-day";
const STORE_NAME = "ops-queue";

function taskKey(opsTaskId: string): string {
  return `task:${opsTaskId}`;
}

function observationKey(idempotencyKey: string): string {
  return `observation:${idempotencyKey}`;
}

function requestStepKey(commandId: string): string {
  return `request:${commandId}`;
}

function makeClientOperationId(prefix: string): string {
  const random = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

let cachedHandle: CacheHandle<QueuedEventDayOp> | null = null;
function queueCache(): CacheHandle<QueuedEventDayOp> {
  if (cachedHandle !== null) return cachedHandle;
  cachedHandle = openCache<QueuedEventDayOp>({ dbName: DB_NAME, storeName: STORE_NAME });
  return cachedHandle;
}

/** What the queue says when the device cannot keep work for later: the
 *  browser has no IndexedDB, so the queue would live in the page's memory and
 *  go with the page. The board then says the change could not be saved on
 *  this device; it never says it is saved there. */
export const DEVICE_KEEPS_NOTHING = "This device has no storage that outlasts the page, so nothing can wait here to be sent.";

export function createEventDayQueue(handle: CacheHandle<QueuedEventDayOp>) {
  /** A task status, an issue or a step on a request is accepted only where it
   *  will still be there after the page has gone: the board tells the person
   *  that it is saved on this device, or waits there to be sent. (A fact about
   *  a room says what it says on the Day Board.) */
  function refuseUnlessKept(): void {
    if (!handle.durable) throw new Error(DEVICE_KEEPS_NOTHING);
  }

  async function list(): Promise<readonly QueuedEventDayOp[]> {
    const rows = await handle.list();
    return rows
      .map((row) => row.stored.value)
      .slice()
      .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }

  async function ack(queueKey: string): Promise<void> {
    await handle.delete(queueKey);
  }

  /** Acks a task status only while its row still holds the press with this
   *  idempotency key. A task keeps one row, so a later press (on this page or
   *  another) writes over an earlier one's; that later press stays queued.
   *  The compare and the delete are one step of the store (one readwrite
   *  transaction on IndexedDB). Resolves whether the row was deleted; a row
   *  already gone is no error. */
  async function ackIf(queueKey: string, idempotencyKey: string): Promise<boolean> {
    return handle.deleteIf(queueKey, (stored) =>
      stored.value.kind === "task_status" && stored.value.input.idempotencyKey === idempotencyKey);
  }

  /** A request step replays after every step pressed before it on this
   *  device: its stamp is never behind the latest kept one, even under a
   *  clock that stood still or stepped back between the presses. */
  async function nextRequestStepStamp(): Promise<string> {
    const latest = (await list())
      .filter((op) => op.kind === "request_step")
      .map((op) => Date.parse(op.queuedAt))
      .filter((stamp) => Number.isFinite(stamp))
      .reduce((max, stamp) => Math.max(max, stamp), Number.NEGATIVE_INFINITY);
    return new Date(Math.max(Date.now(), latest + 1)).toISOString();
  }

  // Request steps are written one at a time, so two presses stored at once
  // still take their stamps in the order they were pressed.
  let requestStepWrites: Promise<void> = Promise.resolve();

  return {
    /** The task's one row, now this press. A press made against a status
     *  (expectedStatus) keeps the keys of this person's earlier presses for
     *  the task on the device: the replaced row's, read and written in the
     *  same step of the store (#418, ruling A). A row of another person's
     *  that says something else is set aside for them first, by the board. */
    async enqueueTaskStatus(
      opsTaskId: string,
      input: UpdateOpsTaskStatusInput,
      author: QueueAuthor | null = null,
      pressedAt?: string,
    ): Promise<void> {
      refuseUnlessKept();
      const key = taskKey(opsTaskId);
      const idempotencyKey = input.idempotencyKey ?? makeClientOperationId("task");
      await handle.upsert(key, (replaced): QueuedEventDayOp => {
        const { earlierPressKeys: _named, ...pressed } = input;
        const earlierPressKeys = input.expectedStatus === undefined ? [] : earlierPressKeysFor(replaced?.value, input, idempotencyKey, author);
        return {
          kind: "task_status",
          queueKey: key,
          opsTaskId,
          input: { ...pressed, idempotencyKey, ...(earlierPressKeys.length === 0 ? {} : { earlierPressKeys: [...earlierPressKeys] }) },
          queuedAt: new Date().toISOString(),
          order: deviceStamp(),
          // The row is this press now, so its author and its time are this press's.
          ...authorFields(author),
          ...(pressedAt === undefined ? {} : { pressedAt }),
        };
      });
    },

    /** An issue, kept with the id it was logged under beside what is sent
     *  (issueId): a tablet may go back to a page from before issues carried
     *  an id, and that page must still be able to send it. The row is the
     *  one the board writes before it sends the issue (event-day-kept.ts),
     *  so either replaces the other. Resolves the row written, which the
     *  board clears if it lands only after the wait for it has ended. */
    async enqueueIssueCreate(
      eventId: string,
      report: CreateEventDayIssueInput,
      clientOperationId = makeClientOperationId("issue"),
      author: QueueAuthor | null = null,
      standsFor?: string,
    ): Promise<QueuedIssue> {
      refuseUnlessKept();
      const row = queuedIssueRow(eventId, report, clientOperationId, author, standsFor);
      await handle.put(row.queueKey, row);
      return row;
    },

    /** A tap about the room (goal 19 S5). Keyed by the tap's own key, so the
     *  same tap pressed twice while offline is one op, and the replay is the
     *  same fact the server would have had online. With who tapped it. */
    async enqueueObservationRecord(venueId: string, input: RecordObservation, author: QueueAuthor | null = null): Promise<void> {
      const key = observationKey(input.idempotencyKey);
      // A second press keeps the first press's place in the replay order.
      const existing = await handle.get(key);
      await handle.put(key, {
        kind: "observation_record",
        queueKey: key,
        ...authorFields(author),
        venueId,
        input,
        queuedAt: existing?.value.queuedAt ?? new Date().toISOString(),
      });
    },

    /** A step on a floor request (L9), keyed by its own commandId: the same
     *  press stored twice is one op and keeps its first place in the order. */
    async enqueueRequestStep(step: RequestStepInput): Promise<void> {
      refuseUnlessKept();
      const write = requestStepWrites.then(async () => {
        const key = requestStepKey(step.commandId);
        const existing = await handle.get(key);
        await handle.put(key, {
          ...step,
          kind: "request_step",
          queueKey: key,
          queuedAt: existing?.value.queuedAt ?? await nextRequestStepStamp(),
        });
      });
      requestStepWrites = write.catch(() => undefined);
      await write;
    },

    list,
    ack,
    ackIf,

    /** Replay in the order the ops were made. An op is acked only once the
     *  server has it, fresh or replayed; the first failure stops the drain so
     *  the order is kept for the next attempt. Returns what was acked. */
    async drain(
      perform: (op: QueuedEventDayOp) => Promise<EventDayOpOutcome>,
    ): Promise<readonly QueuedEventDayOp[]> {
      const acked: QueuedEventDayOp[] = [];
      for (const op of await list()) {
        let outcome: EventDayOpOutcome;
        try {
          outcome = await perform(op);
        } catch {
          break;
        }
        // "left": not this drainer's op; it stays for the screen that owns it.
        if (outcome === "left") continue;
        await ack(op.queueKey);
        acked.push(op);
      }
      return acked;
    },
  } as const;
}

const defaultQueue = createEventDayQueue(queueCache());

export function enqueueEventDayTaskStatus(
  opsTaskId: string,
  input: UpdateOpsTaskStatusInput,
  author: QueueAuthor | null = null,
  pressedAt?: string,
): Promise<void> {
  return defaultQueue.enqueueTaskStatus(opsTaskId, input, author, pressedAt);
}

/** An issue that carries its own id is kept under it: one row however often
 *  it is written (before it is sent, after a failed send, a second press of
 *  the same words). */
export function enqueueEventDayIssueCreate(
  eventId: string,
  input: CreateEventDayIssueInput,
  author: QueueAuthor | null = null,
  standsFor?: string,
): Promise<QueuedIssue> {
  return defaultQueue.enqueueIssueCreate(eventId, input, input.id === undefined ? undefined : issueOperationId(input.id), author, standsFor);
}

export function enqueueEventDayObservation(venueId: string, input: RecordObservation, author: QueueAuthor | null = null): Promise<void> {
  return defaultQueue.enqueueObservationRecord(venueId, input, author);
}

export function enqueueEventDayRequestStep(step: RequestStepInput): Promise<void> {
  return defaultQueue.enqueueRequestStep(step);
}

export function listPendingEventDayOps(): Promise<readonly QueuedEventDayOp[]> {
  return defaultQueue.list();
}

export function ackEventDayOp(queueKey: string): Promise<void> {
  return defaultQueue.ack(queueKey);
}

/** Acks a queued task status only while its row still holds that press. */
export function ackEventDayOpIf(queueKey: string, idempotencyKey: string): Promise<boolean> {
  return defaultQueue.ackIf(queueKey, idempotencyKey);
}

export function drainEventDayOps(
  perform: (op: QueuedEventDayOp) => Promise<EventDayOpOutcome>,
): Promise<readonly QueuedEventDayOp[]> {
  return defaultQueue.drain(perform);
}

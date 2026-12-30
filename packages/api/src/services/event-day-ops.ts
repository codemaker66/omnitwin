import { and, desc, eq, inArray, isNull, notLike, sql } from "drizzle-orm";
import {
  CreateEventDayIssueInputSchema,
  EventDayChangesSinceLastHandoffSchema,
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  EventPhaseSchema,
  EventSchema,
  OpenUrgentIssueSchema,
  OpsStatusUpdateSchema,
  OpsTaskSchema,
  TaskAssignmentSchema,
  TaskCompletionEventSchema,
  UpdateEventDayIssueInputSchema,
  UpdateOpsTaskStatusInputSchema,
  eventDaySetupProgress,
  resolveRotaTimeZone,
  type CreateEventDayIssueInput,
  type Event,
  type EventDayChangesSinceLastHandoff,
  type EventDayIssue,
  type EventDayOpsBoard,
  type EventDaySupplierArrival,
  type EventPhase,
  type OpenUrgentIssue,
  type OpsStatusUpdate,
  type OpsTask,
  type OpsTaskStatus,
  type TaskAssignment,
  type TaskCompletionEvent,
  type UpdateEventDayIssueInput,
  type UpdateOpsTaskStatusInput,
  type EventPlanAudienceRole,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import {
  eventDayIssues,
  eventPhases,
  events,
  handoffPacks,
  opsStatusUpdates,
  opsTasks,
  taskAssignments,
  taskCompletionEvents,
} from "../db/schema.js";
import { getOpsHandoffPackBundle } from "./ops-compiler.js";
import { newestHandoffPack } from "./newest-handoff-pack.js";
import { mayBeGiven } from "./venue-stands.js";
import { recordEventPlanChange } from "./event-plan-lifecycle.js";
import { clipped } from "./client-answer-notice.js";
import { heldTogether, staffNote, statusLine } from "./event-day-staff-words.js";
import { wallDay, wallTime } from "./booking-move-feed.js";
import { listEventArrivals, type EventArrival } from "./supplier-arrivals.js";

/**
 * Who the event's change feed names for a tick or a logged issue (the signed-in
 * user). Given, the feed's copy is written in the same transaction as the tick
 * or the issue, after the event is held: an erasure of the event's person that
 * comes later finds it and rewords it with the task or the issue, and one that
 * came first has finished before the copy quotes anything. Written after the
 * commit, as it once was, an erasure in between would miss it, and the text it
 * took out of the task or the issue would live on in the feed and its notices
 * (people-erasure.ts). Absent (a seed, a test), no copy is written.
 */
export interface EventDayChangeActor {
  readonly actorRole: EventPlanAudienceRole;
  readonly actorLabel: string;
}

/** The change feed's label for who acted, within its 160 characters
 *  (RecordEventPlanChangeInputSchema): a longer sign-in email is clipped, so
 *  the tick or the issue never fails on the copy's label. */
function feedActorLabel(label: string): string {
  return clipped(label, 160);
}

/** A change-feed summary within the feed's 800-character bound. */
function boundedLifecycleSummary(summary: string): string {
  const trimmed = summary.trim();
  if (trimmed.length === 0) return "Event-day operation changed.";
  return trimmed.length <= 800 ? trimmed : `${trimmed.slice(0, 797)}...`;
}

type EventRow = typeof events.$inferSelect;
type EventPhaseRow = typeof eventPhases.$inferSelect;
type OpsTaskRow = typeof opsTasks.$inferSelect;
type EventDayIssueRow = typeof eventDayIssues.$inferSelect;
type TaskAssignmentRow = typeof taskAssignments.$inferSelect;
type TaskCompletionEventRow = typeof taskCompletionEvents.$inferSelect;
type OpsStatusUpdateRow = typeof opsStatusUpdates.$inferSelect;

export interface TaskStatusTransition {
  readonly changed: boolean;
  readonly fromStatus: OpsTaskStatus;
  readonly toStatus: OpsTaskStatus;
}

export interface UpdateOpsTaskStatusResult {
  readonly task: OpsTask;
  readonly completionEvent: TaskCompletionEvent | null;
  readonly idempotentReplay: boolean;
}

export class EventDayTaskNotFoundError extends Error {}
export class EventDayIssueNotFoundError extends Error {}

/** The person an issue would go to is not there, or works at another venue. */
export class EventDayIssueAssigneeError extends Error {}

/** A new issue whose id, made on the device, is already another event's
 *  issue: nothing was written. */
export class EventDayIssueIdTakenError extends Error {}

/** A replayed status pressed against a status the task no longer holds
 *  (#418): nothing was written, and `task` is the task as it stands. */
export class EventDayTaskStatusConflictError extends Error {
  constructor(readonly task: OpsTask) {
    super(`Task ${task.id} moved on before this status arrived.`);
  }
}

function toIso(value: Date): string {
  return value.toISOString();
}

function toIsoOrNull(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

export function resolveTaskStatusTransition(
  fromStatus: OpsTaskStatus,
  toStatus: OpsTaskStatus,
): TaskStatusTransition {
  return {
    changed: fromStatus !== toStatus,
    fromStatus,
    toStatus,
  };
}

function serializeEvent(row: EventRow): Event {
  return EventSchema.parse({
    id: row.id,
    venueId: row.venueId,
    createdBy: row.createdBy,
    name: row.name,
    eventType: row.eventType,
    status: row.status,
    startsAt: toIsoOrNull(row.startsAt),
    endsAt: toIsoOrNull(row.endsAt),
    guestCount: row.guestCount,
    clientName: row.clientName,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializePhase(row: EventPhaseRow): EventPhase {
  return EventPhaseSchema.parse({
    id: row.id,
    eventId: row.eventId,
    spaceId: row.spaceId,
    templateKey: row.templateKey,
    name: row.name,
    sortOrder: row.sortOrder,
    startsAt: toIsoOrNull(row.startsAt),
    durationMinutes: row.durationMinutes,
    guestCount: row.guestCount,
    opsTasksCount: row.opsTasksCount,
    reviewGatesCount: row.reviewGatesCount,
    densityStatus: row.densityStatus,
    densityLabel: row.densityLabel,
    staffConflictsStatus: row.staffConflictsStatus,
    staffConflictsLabel: row.staffConflictsLabel,
    notes: row.notes,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeOpsTask(row: OpsTaskRow): OpsTask {
  return OpsTaskSchema.parse({
    id: row.id,
    handoffPackId: row.handoffPackId,
    taskGroupId: row.taskGroupId,
    phaseId: row.phaseId,
    kind: row.kind,
    title: row.title,
    detail: row.detail,
    status: row.status,
    sortOrder: row.sortOrder,
    dueLabel: row.dueLabel,
    sourceRef: row.sourceRef,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeIssue(row: EventDayIssueRow): EventDayIssue {
  return EventDayIssueSchema.parse({
    id: row.id,
    eventId: row.eventId,
    phaseId: row.phaseId,
    opsTaskId: row.opsTaskId,
    title: row.title,
    detail: row.detail,
    status: row.status,
    severity: row.severity,
    source: row.source,
    reportedBy: row.reportedBy,
    assignedTo: row.assignedTo,
    escalationNote: row.escalationNote,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    resolvedAt: toIsoOrNull(row.resolvedAt),
  });
}

function serializeAssignment(row: TaskAssignmentRow): TaskAssignment {
  return TaskAssignmentSchema.parse({
    id: row.id,
    opsTaskId: row.opsTaskId,
    eventId: row.eventId,
    assignedTo: row.assignedTo,
    assigneeLabel: row.assigneeLabel,
    roleLabel: row.roleLabel,
    status: row.status,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  });
}

function serializeCompletionEvent(row: TaskCompletionEventRow): TaskCompletionEvent {
  return TaskCompletionEventSchema.parse({
    id: row.id,
    opsTaskId: row.opsTaskId,
    eventId: row.eventId,
    actorUserId: row.actorUserId,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    idempotencyKey: row.idempotencyKey,
    note: row.note,
    createdAt: toIso(row.createdAt),
  });
}

function serializeStatusUpdate(row: OpsStatusUpdateRow): OpsStatusUpdate {
  return OpsStatusUpdateSchema.parse({
    id: row.id,
    eventId: row.eventId,
    phaseId: row.phaseId,
    kind: row.kind,
    message: row.message,
    createdBy: row.createdBy,
    createdAt: toIso(row.createdAt),
  });
}

/** "Fri 13 Nov, 16:00": an instant on the venue's clock, in the house's words. */
function dayAndTime(at: Date, timeZone: string): string {
  return `${wallDay(at, timeZone)}, ${wallTime(at, timeZone)}`;
}

/** ", leaving by 18:00", naming the day when it is not the day the words
 *  before it name; nothing when the office gave no leaving time. */
function leavingWords(leavesBy: Date | null, after: Date, timeZone: string): string {
  if (leavesBy === null) return "";
  const sameDay = wallDay(leavesBy, timeZone) === wallDay(after, timeZone);
  return `, leaving by ${sameDay ? wallTime(leavesBy, timeZone) : dayAndTime(leavesBy, timeZone)}`;
}

/** Where a supplier stands, always with its day: they come from two days
 *  before their booking to a day after it. */
function arrivalStatus(arrival: EventArrival, now: Date, timeZone: string, planned: string): string {
  if (arrival.leftAt !== null) return `Gone ${dayAndTime(arrival.leftAt, timeZone)}`;
  if (arrival.arrivedAt !== null) {
    return `Arrived ${dayAndTime(arrival.arrivedAt, timeZone)}${leavingWords(arrival.leavesBy, arrival.arrivedAt, timeZone)}`;
  }
  // What the record holds, not that they are late or missing: the floor may
  // simply not have pressed the button.
  return `Due ${planned}${arrival.arrivesAt.getTime() < now.getTime() ? " · not marked in" : ""}`;
}

/**
 * One line of the board's "Supplier arrivals": a supplier the office recorded
 * for one of the event's bookings on the Day Board (supplier-arrivals.ts),
 * when they are due or came, and at which door, on the venue's own clock.
 *
 * Only a recorded arrival is one. The compiler also emits prompts derived from
 * the approved snapshot ("Decor supplier handoff", "Supplier coordination
 * check"): those are notes about what to check, not people turning up at a
 * door, and listing them here told a hallkeeper vans were booked when none
 * were. They stay on the board as handoff notes (rendered from
 * `handoffPack.supplierInstructions`), so nothing is hidden.
 */
export function supplierArrivalLine(arrival: EventArrival, now: Date): EventDaySupplierArrival {
  // A venue whose stored zone cannot be read must not take the board down.
  const timeZone = resolveRotaTimeZone(arrival.timeZone);
  const planned = `${dayAndTime(arrival.arrivesAt, timeZone)}${leavingWords(arrival.leavesBy, arrival.arrivesAt, timeZone)}`;
  const door = arrival.entrance === null ? "Door not recorded" : `Door: ${arrival.entrance}`;
  return {
    // The arrival's own id. The key's name is older than what it now holds: it
    // was a handoff pack's supplier instruction. The page uses it only to tell
    // the cards apart, and pages open since before refuse a key they don't know.
    instructionId: arrival.id,
    title: arrival.supplierName,
    category: arrival.category ?? "supplier",
    arrivalWindow: planned,
    // Staff's own words to staff, under the public-wording rule in the board's
    // schema: held together, so a door's name never fails the whole board.
    detail: heldTogether(`${arrival.room} · ${door}`),
    statusLabel: arrivalStatus(arrival, now, timeZone, planned),
  };
}

function buildChanges(bundle: EventDayOpsBoard["handoffPack"]): EventDayChangesSinceLastHandoff {
  if (bundle === null) {
    return EventDayChangesSinceLastHandoffSchema.parse({
      handoffPackId: null,
      summary: "No handoff is linked to this event yet.",
      added: [],
      removed: [],
      changed: [],
      currentSnapshotHash: null,
      previousSnapshotHash: null,
    });
  }
  return EventDayChangesSinceLastHandoffSchema.parse({
    handoffPackId: bundle.pack.id,
    summary: bundle.snapshotDiff.summary,
    added: bundle.snapshotDiff.payload.added,
    removed: bundle.snapshotDiff.payload.removed,
    changed: bundle.snapshotDiff.payload.changed,
    currentSnapshotHash: bundle.snapshotDiff.currentSnapshotHash,
    previousSnapshotHash: bundle.snapshotDiff.previousSnapshotHash,
  });
}

/** The newest status lines the board carries. Every tick and every issue
 *  writes one, and the board is read again every few seconds. */
const STATUS_LINES_ON_THE_BOARD = 100;

/** The most escalation notes the board shows. */
const ESCALATION_NOTES_ON_THE_BOARD = 8;

/** An event's escalation lines, but not the lines written about an issue
 *  ("Issue logged: ...", "Issue "..." updated to ..."). The issue speaks for
 *  itself while it is open, and its lines, which no row ties to it, would
 *  otherwise stay on the board after it was closed. */
function standingEscalationLines(eventId: string) {
  return and(
    eq(opsStatusUpdates.eventId, eventId),
    eq(opsStatusUpdates.kind, "escalation"),
    notLike(opsStatusUpdates.message, "Issue logged: %"),
    notLike(opsStatusUpdates.message, 'Issue "%" updated to %'),
  );
}

function buildEscalationNotes(
  issues: readonly EventDayIssue[],
  lines: readonly string[],
): readonly string[] {
  const notes: string[] = [];
  for (const issue of issues) {
    if (issue.severity === "urgent" && issue.status !== "closed") {
      // The staff's own words, as written (event-day-staff-words.ts).
      notes.push(staffNote(issue.escalationNote ?? `${issue.title}: ${issue.detail}`));
    }
  }
  return [...notes, ...lines].slice(0, ESCALATION_NOTES_ON_THE_BOARD);
}

/** More than a floor ever has open at once. */
const OPEN_URGENT_ISSUES_LIMIT = 200;

/** The urgent issues of these events that are still open or in hand, newest
 *  first, in the words the bell was given when each was logged. The caller has
 *  settled which events may be read. */
export async function openUrgentIssues(db: Database, eventIds: readonly string[]): Promise<OpenUrgentIssue[]> {
  if (eventIds.length === 0) return [];
  const rows = await db.select({
    id: eventDayIssues.id, eventId: eventDayIssues.eventId, title: eventDayIssues.title, detail: eventDayIssues.detail,
    createdAt: eventDayIssues.createdAt, spaceId: eventPhases.spaceId,
  })
    .from(eventDayIssues)
    .leftJoin(eventPhases, eq(eventPhases.id, eventDayIssues.phaseId))
    .where(and(
      inArray(eventDayIssues.eventId, [...eventIds]),
      eq(eventDayIssues.severity, "urgent"),
      inArray(eventDayIssues.status, ["open", "in_progress"]),
    ))
    .orderBy(desc(eventDayIssues.createdAt), desc(eventDayIssues.id))
    .limit(OPEN_URGENT_ISSUES_LIMIT);
  return rows.map(({ title, detail, createdAt, ...row }) => OpenUrgentIssueSchema.parse({
    ...row, words: boundedLifecycleSummary(`${title}: ${detail}`), loggedAt: createdAt.toISOString(),
  }));
}

export async function loadEventForOpsBoard(db: Database, eventId: string): Promise<EventRow | null> {
  const [eventRow] = await db.select().from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)))
    .limit(1);
  return eventRow ?? null;
}

export async function getEventDayOpsBoard(db: Database, eventRow: EventRow): Promise<EventDayOpsBoard> {
  // The pack that stands for the event, by the one rule the compiler and the
  // supplier passes share (newest-handoff-pack.ts).
  const latestPackRow = await newestHandoffPack(db, { eventId: eventRow.id, venueId: eventRow.venueId });

  const handoffPack = latestPackRow === null
    ? null
    : await getOpsHandoffPackBundle(db, latestPackRow.id);

  const [phaseRows, assignmentRows, issueRows, updateRows, escalationRows, arrivals] = await Promise.all([
    db.select().from(eventPhases).where(eq(eventPhases.eventId, eventRow.id)).orderBy(eventPhases.sortOrder),
    db.select().from(taskAssignments).where(eq(taskAssignments.eventId, eventRow.id)).orderBy(taskAssignments.createdAt),
    db.select().from(eventDayIssues).where(eq(eventDayIssues.eventId, eventRow.id)).orderBy(desc(eventDayIssues.createdAt)),
    db.select().from(opsStatusUpdates).where(eq(opsStatusUpdates.eventId, eventRow.id))
      .orderBy(desc(opsStatusUpdates.createdAt)).limit(STATUS_LINES_ON_THE_BOARD),
    db.select({ message: opsStatusUpdates.message }).from(opsStatusUpdates).where(standingEscalationLines(eventRow.id))
      .orderBy(desc(opsStatusUpdates.createdAt)).limit(ESCALATION_NOTES_ON_THE_BOARD),
    listEventArrivals(db, eventRow),
  ]);
  const now = new Date();

  const phases = phaseRows.map(serializePhase);
  const assignments = assignmentRows.map(serializeAssignment);
  const issues = issueRows.map(serializeIssue);
  const statusUpdates = updateRows.map(serializeStatusUpdate);

  return EventDayOpsBoardSchema.parse({
    event: serializeEvent(eventRow),
    phases,
    handoffPack,
    assignments,
    issues,
    statusUpdates,
    setupProgress: eventDaySetupProgress(handoffPack?.opsTasks ?? []),
    // Whether or not a plan was ever compiled: the florist is due all the same.
    supplierArrivals: arrivals.map((arrival) => supplierArrivalLine(arrival, now)),
    escalationNotes: buildEscalationNotes(issues, escalationRows.map((row) => row.message)),
    changesSinceLastHandoff: buildChanges(handoffPack),
    sourceStatus: handoffPack === null ? "missing_handoff" : "ready",
  });
}

async function loadTaskWithEvent(db: Database, opsTaskId: string): Promise<{
  readonly task: OpsTaskRow;
  readonly event: EventRow;
} | null> {
  const [joined] = await db.select({ task: opsTasks, event: events })
    .from(opsTasks)
    .innerJoin(handoffPacks, eq(opsTasks.handoffPackId, handoffPacks.id))
    .innerJoin(events, eq(handoffPacks.eventId, events.id))
    .where(and(eq(opsTasks.id, opsTaskId), isNull(events.deletedAt)))
    .limit(1);
  return joined ?? null;
}

type DatabaseOrTransaction = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/** The answer to a status whose idempotency key is already recorded for the
 *  task: the task as it stands, and the completion event the key wrote. */
async function recordedStatusAnswer(
  db: DatabaseOrTransaction,
  task: OpsTaskRow,
  idempotencyKey: string,
): Promise<UpdateOpsTaskStatusResult | null> {
  const [existing] = await db.select().from(taskCompletionEvents)
    .where(and(
      eq(taskCompletionEvents.opsTaskId, task.id),
      eq(taskCompletionEvents.idempotencyKey, idempotencyKey),
    ))
    .limit(1);
  if (existing === undefined) return null;
  const [reloaded] = await db.select().from(opsTasks).where(eq(opsTasks.id, task.id)).limit(1);
  return {
    task: serializeOpsTask(reloaded ?? task),
    completionEvent: serializeCompletionEvent(existing),
    idempotentReplay: true,
  };
}

/** When a status write is made: the database's own clock while the task's
 *  row is held. Every status write first takes the task's event (FOR KEY
 *  SHARE, the house order an erasure keeps), then the row (SELECT … FOR NO
 *  KEY UPDATE, the lock its UPDATE takes anyway), then stamps the task's
 *  updated_at and inserts its completion event with this, so both follow
 *  the order the writes were made in. A column default, now(), is the time
 *  the transaction began, and the API's new Date() is another machine's
 *  clock read before the lock: either can put two writes that wait on one
 *  another in the other order (#418, review DQ5). An UPDATE that waits for
 *  a row another transaction only locked computes its SET before the wait,
 *  so the row is taken first. */
const WRITTEN_UNDER_THE_ROW_LOCK = sql`clock_timestamp()`;

/** Whether the task's last write was made under one of these keys: the
 *  latest completion event of the task, by the database's own order, left
 *  the status the task holds and carries one of them. Only the latest
 *  counts: an earlier write under one of the keys, followed by anyone
 *  else's, does not. Read while the task's row is held. The status check is
 *  defensive: every status write here inserts its event in the same
 *  transaction, so it holds today; it refuses the key once anything changes
 *  the status without an event. */
async function lastWriteMadeUnder(
  tx: DatabaseOrTransaction,
  task: OpsTaskRow,
  keys: readonly string[],
): Promise<boolean> {
  if (keys.length === 0) return false;
  const [last] = await tx.select({ idempotencyKey: taskCompletionEvents.idempotencyKey, toStatus: taskCompletionEvents.toStatus })
    .from(taskCompletionEvents)
    .where(eq(taskCompletionEvents.opsTaskId, task.id))
    .orderBy(desc(taskCompletionEvents.createdAt), desc(taskCompletionEvents.id))
    .limit(1);
  return last !== undefined && last.toStatus === task.status
    && last.idempotencyKey !== null && keys.includes(last.idempotencyKey);
}

/** A status write's change-feed copy, in the write's own transaction, quoting
 *  the title as the write returned it after the event lock (EventDayChangeActor). */
async function recordTickCopy(
  tx: DatabaseOrTransaction,
  event: EventRow,
  updatedTask: OpsTaskRow,
  completionId: string,
  move: { readonly fromStatus: OpsTaskStatus; readonly toStatus: OpsTaskStatus },
  actorUserId: string | null,
  changeActor: EventDayChangeActor | undefined,
): Promise<void> {
  if (changeActor === undefined) return;
  await recordEventPlanChange(tx, {
    eventId: event.id,
    venueId: event.venueId,
    handoffPackId: updatedTask.handoffPackId,
    actorUserId,
    actorRole: changeActor.actorRole,
    actorLabel: feedActorLabel(changeActor.actorLabel),
    sourceKind: "ops_task",
    sourceId: completionId,
    title: "Hallkeeper task updated",
    summary: boundedLifecycleSummary(`Task "${updatedTask.title}" moved from ${move.fromStatus} to ${move.toStatus}.`),
    affectedSurfaces: ["ops_tasks"],
    audienceRoles: ["staff", "hallkeeper"],
    riskLevel: move.toStatus === "blocked" ? "blocker" : "info",
    requiresHallkeeperAcknowledgement: false,
    actionPath: `/ops/events/${event.id}`,
  });
}

/**
 * A status pressed on the event-day board while the task held
 * `expectedStatus` (#418), sent as it was pressed or queued on the device and
 * replayed now: written only while the task still holds it, or while the
 * task's last write was made under one of `earlierPressKeys`, the device's
 * own earlier presses (round four, ruling A: a press whose answer was lost,
 * or that landed while this one was on its way or sat queued). Otherwise it
 * is refused, so neither a stale replay nor a press that arrives late undoes
 * a later press.
 *
 * One decision under the task's row lock. The task's event is taken first
 * (FOR KEY SHARE), the house order an erasure keeps (people-erasure.ts): it
 * locks the event, then rewords the task, so a replay holding the task's
 * row that then reached the event through the completion event's key would
 * meet it in a deadlock. Then the SELECT … FOR NO KEY UPDATE holds the row
 * from the comparison, through the look at the task's last write, to the
 * write and its completion event. A second replay or a live press that
 * reaches the row meanwhile waits for this transaction to commit, and a
 * replay that waited reads the row as committed. A key recorded meanwhile
 * gets its recorded answer; a refusal writes nothing: no completion event,
 * board line or recorded key.
 */
async function updateOpsTaskStatusIfStillHeld(
  db: Database,
  joined: { readonly task: OpsTaskRow; readonly event: EventRow },
  parsed: UpdateOpsTaskStatusInput & { readonly expectedStatus: OpsTaskStatus },
  actorUserId: string | null,
  changeActor: EventDayChangeActor | undefined,
): Promise<UpdateOpsTaskStatusResult> {
  const expected = parsed.expectedStatus;
  return db.transaction(async (tx) => {
    await tx.select({ id: events.id }).from(events).where(eq(events.id, joined.event.id)).for("key share");
    const [current] = await tx.select().from(opsTasks).where(eq(opsTasks.id, joined.task.id)).limit(1).for("no key update");
    if (current === undefined) throw new EventDayTaskNotFoundError(joined.task.id);
    const recorded = parsed.idempotencyKey === undefined
      ? null
      : await recordedStatusAnswer(tx, current, parsed.idempotencyKey);
    if (recorded !== null) return recorded;
    const follows = current.status === expected || await lastWriteMadeUnder(tx, current, parsed.earlierPressKeys ?? []);
    if (!follows) throw new EventDayTaskStatusConflictError(serializeOpsTask(current));
    const fromStatus = serializeOpsTask(current).status;
    if (fromStatus === parsed.status) {
      return { task: serializeOpsTask(current), completionEvent: null, idempotentReplay: parsed.idempotencyKey !== undefined };
    }

    const [updatedTask] = await tx.update(opsTasks)
      .set({ status: parsed.status, updatedAt: WRITTEN_UNDER_THE_ROW_LOCK })
      .where(eq(opsTasks.id, current.id))
      .returning();
    if (updatedTask === undefined) throw new EventDayTaskNotFoundError(joined.task.id);

    const [completion] = await tx.insert(taskCompletionEvents).values({
      opsTaskId: joined.task.id,
      eventId: joined.event.id,
      actorUserId,
      fromStatus,
      toStatus: parsed.status,
      idempotencyKey: parsed.idempotencyKey ?? null,
      note: parsed.note ?? null,
      createdAt: WRITTEN_UNDER_THE_ROW_LOCK,
    }).returning();
    if (completion === undefined) throw new Error("Task completion event insertion returned no row.");

    await tx.insert(opsStatusUpdates).values({
      eventId: joined.event.id,
      phaseId: updatedTask.phaseId,
      kind: parsed.status === "blocked" ? "escalation" : "setup",
      message: statusLine(`Task "${updatedTask.title}" moved from ${fromStatus} to ${parsed.status}.`),
      createdBy: actorUserId,
    });
    await recordTickCopy(tx, joined.event, updatedTask, completion.id, { fromStatus, toStatus: parsed.status }, actorUserId, changeActor);

    return {
      task: serializeOpsTask(updatedTask),
      completionEvent: serializeCompletionEvent(completion),
      idempotentReplay: false,
    };
  });
}

export async function updateOpsTaskStatus(
  db: Database,
  input: UpdateOpsTaskStatusInput & {
    readonly opsTaskId: string;
    readonly actorUserId: string | null;
    readonly changeActor?: EventDayChangeActor;
  },
): Promise<UpdateOpsTaskStatusResult> {
  const parsed = UpdateOpsTaskStatusInputSchema.parse({
    status: input.status,
    idempotencyKey: input.idempotencyKey,
    note: input.note,
    expectedStatus: input.expectedStatus,
    earlierPressKeys: input.earlierPressKeys,
  });
  const joined = await loadTaskWithEvent(db, input.opsTaskId);
  if (joined === null) throw new EventDayTaskNotFoundError(input.opsTaskId);

  if (parsed.idempotencyKey !== undefined) {
    const recorded = await recordedStatusAnswer(db, joined.task, parsed.idempotencyKey);
    if (recorded !== null) return recorded;
  }

  if (parsed.expectedStatus !== undefined) {
    return updateOpsTaskStatusIfStillHeld(db, joined, { ...parsed, expectedStatus: parsed.expectedStatus }, input.actorUserId, input.changeActor);
  }

  const transition = resolveTaskStatusTransition(serializeOpsTask(joined.task).status, parsed.status);
  if (!transition.changed) {
    return {
      task: serializeOpsTask(joined.task),
      completionEvent: null,
      idempotentReplay: parsed.idempotencyKey !== undefined,
    };
  }

  return db.transaction(async (tx) => {
    // The event first (FOR KEY SHARE, which the rows below take through their
    // keys anyway), the house order an erasure keeps (people-erasure.ts): this
    // waits on an erasure of the event's person rather than meeting it.
    await tx.select({ id: events.id }).from(events).where(eq(events.id, joined.event.id)).for("key share");
    // Then the task's row, so the stamps below are taken while it is held
    // (WRITTEN_UNDER_THE_ROW_LOCK). The transition is still decided above,
    // before the lock, as it always was (review DS9, a follow-up).
    await tx.select({ id: opsTasks.id }).from(opsTasks).where(eq(opsTasks.id, joined.task.id)).for("no key update");
    const [updatedTask] = await tx.update(opsTasks)
      .set({ status: transition.toStatus, updatedAt: WRITTEN_UNDER_THE_ROW_LOCK })
      .where(eq(opsTasks.id, joined.task.id))
      .returning();
    if (updatedTask === undefined) throw new EventDayTaskNotFoundError(input.opsTaskId);

    const [completion] = await tx.insert(taskCompletionEvents).values({
      opsTaskId: joined.task.id,
      eventId: joined.event.id,
      actorUserId: input.actorUserId,
      fromStatus: transition.fromStatus,
      toStatus: transition.toStatus,
      idempotencyKey: parsed.idempotencyKey ?? null,
      note: parsed.note ?? null,
      createdAt: WRITTEN_UNDER_THE_ROW_LOCK,
    }).returning();
    if (completion === undefined) throw new Error("Task completion event insertion returned no row.");

    await tx.insert(opsStatusUpdates).values({
      eventId: joined.event.id,
      phaseId: updatedTask.phaseId,
      kind: transition.toStatus === "blocked" ? "escalation" : "setup",
      message: statusLine(`Task "${updatedTask.title}" moved from ${transition.fromStatus} to ${transition.toStatus}.`),
      createdBy: input.actorUserId,
    });

    await recordTickCopy(tx, joined.event, updatedTask, completion.id, transition, input.actorUserId, input.changeActor);

    return {
      task: serializeOpsTask(updatedTask),
      completionEvent: serializeCompletionEvent(completion),
      idempotentReplay: false,
    };
  });
}

/**
 * Who a logged issue reaches: createEventDayIssue records it as a plan change
 * addressed to these roles, which raises one notification per role. The event-day board
 * tells the person logging it exactly this ("Staff and hallkeepers are
 * notified."), so changing the list means changing that sentence too
 * (web/src/pages/EventDayOpsPage.tsx). Who else should hear about an urgent
 * problem is Blake's question C4 in the platform roadmap.
 */
export const EVENT_DAY_ISSUE_AUDIENCE: readonly EventPlanAudienceRole[] = ["staff", "hallkeeper"];

/** A logged issue, and whether it was already held: a report sent again
 *  under the id the device made for it (replayed), answered with the issue
 *  as it stands and nothing written. */
export interface LoggedEventDayIssue {
  readonly issue: EventDayIssue;
  readonly replayed: boolean;
}

export async function createEventDayIssue(
  db: Database,
  input: CreateEventDayIssueInput & {
    readonly eventId: string;
    readonly actorUserId: string | null;
    readonly changeActor?: EventDayChangeActor;
  },
): Promise<EventDayIssue> {
  return (await logEventDayIssue(db, input)).issue;
}

/**
 * Logs an issue, with its board line and its change-feed copy, in one
 * transaction. An issue sent with the id the device made for it, which this
 * event already holds, is that same report sent again (its answer never came
 * and the page queued it, or two syncs sent it at once): it is answered with
 * the issue as it stands, and nothing more is written, so the floor is not
 * told twice. The primary key decides, so two such sends at once write one
 * issue: the second waits on the first's insert and finds it. An id another
 * event holds is refused (EventDayIssueIdTakenError), with nothing written.
 */
export async function logEventDayIssue(
  db: Database,
  input: CreateEventDayIssueInput & {
    readonly eventId: string;
    readonly actorUserId: string | null;
    readonly changeActor?: EventDayChangeActor;
  },
): Promise<LoggedEventDayIssue> {
  const parsed = CreateEventDayIssueInputSchema.parse({
    id: input.id,
    phaseId: input.phaseId,
    opsTaskId: input.opsTaskId,
    title: input.title,
    detail: input.detail,
    severity: input.severity,
    escalationNote: input.escalationNote,
  });

  return db.transaction(async (tx) => {
    // The event first (FOR KEY SHARE), the house order an erasure keeps
    // (people-erasure.ts): this waits on an erasure of the event's person
    // rather than meeting it, and holds the event until the issue and its
    // change-feed copy commit together.
    const [event] = await tx.select({ id: events.id, venueId: events.venueId }).from(events)
      .where(eq(events.id, input.eventId)).for("key share");
    if (event === undefined) throw new Error("The event-day issue's event no longer exists.");
    const [created] = await tx.insert(eventDayIssues).values({
      ...(parsed.id === undefined ? {} : { id: parsed.id }),
      eventId: input.eventId,
      phaseId: parsed.phaseId ?? null,
      opsTaskId: parsed.opsTaskId ?? null,
      title: parsed.title,
      detail: parsed.detail,
      status: "open",
      severity: parsed.severity,
      source: "hallkeeper",
      reportedBy: input.actorUserId,
      assignedTo: null,
      escalationNote: parsed.escalationNote ?? null,
    }).onConflictDoNothing({ target: eventDayIssues.id }).returning();
    if (created === undefined) {
      // Only an id the device made can meet one already held.
      const [held] = parsed.id === undefined
        ? []
        : await tx.select().from(eventDayIssues).where(eq(eventDayIssues.id, parsed.id)).limit(1);
      if (held === undefined || held.eventId !== event.id) {
        throw new EventDayIssueIdTakenError("This issue's id is already another issue's.");
      }
      return { issue: serializeIssue(held), replayed: true };
    }

    await tx.insert(opsStatusUpdates).values({
      eventId: input.eventId,
      phaseId: created.phaseId,
      kind: parsed.severity === "urgent" ? "escalation" : "general",
      message: statusLine(`Issue logged: ${created.title}.`),
      createdBy: input.actorUserId,
    });

    const issue = serializeIssue(created);
    if (input.changeActor !== undefined) {
      await recordEventPlanChange(tx, {
        eventId: event.id,
        venueId: event.venueId,
        actorUserId: input.actorUserId,
        actorRole: input.changeActor.actorRole,
        actorLabel: feedActorLabel(input.changeActor.actorLabel),
        sourceKind: "ops_issue",
        sourceId: issue.id,
        title: "Event-day issue logged",
        summary: boundedLifecycleSummary(`${issue.title}: ${issue.detail}`),
        affectedSurfaces: ["ops_tasks", "service_notes"],
        audienceRoles: [...EVENT_DAY_ISSUE_AUDIENCE],
        riskLevel: issue.severity === "urgent" ? "blocker" : issue.severity,
        requiresHallkeeperAcknowledgement: false,
        actionPath: `/ops/events/${event.id}`,
      });
    }

    return { issue, replayed: false };
  });
}

export async function updateEventDayIssue(
  db: Database,
  input: UpdateEventDayIssueInput & {
    readonly eventId: string;
    readonly issueId: string;
    readonly actorUserId: string | null;
  },
): Promise<EventDayIssue> {
  const parsed = UpdateEventDayIssueInputSchema.parse({
    status: input.status,
    severity: input.severity,
    title: input.title,
    detail: input.detail,
    assignedTo: input.assignedTo,
    escalationNote: input.escalationNote,
  });

  return db.transaction(async (tx) => {
    // The event first (FOR KEY SHARE, which the rows below take through their
    // keys anyway), the house order an erasure keeps (people-erasure.ts): this
    // waits on an erasure of the event's person rather than meeting it.
    const [event] = await tx.select({ venueId: events.venueId }).from(events).where(eq(events.id, input.eventId)).for("key share");
    // Then the issue, held until this commits: a change that names no status
    // keeps the one a colleague has just given it, and never puts back the
    // status it had before.
    const [existing] = await tx.select().from(eventDayIssues)
      .where(and(eq(eventDayIssues.id, input.issueId), eq(eventDayIssues.eventId, input.eventId)))
      .for("update");
    if (event === undefined || existing === undefined) throw new EventDayIssueNotFoundError(input.issueId);
    // One already given keeps its person, so an edit that repeats them is not refused.
    const { assignedTo } = parsed;
    if (typeof assignedTo === "string" && assignedTo !== existing.assignedTo
      && !(await mayBeGiven(tx, assignedTo, { venueId: event.venueId, by: input.actorUserId }))) {
      throw new EventDayIssueAssigneeError(input.issueId);
    }
    const nextStatus = parsed.status ?? existing.status;
    const resolvedAt = nextStatus === "resolved" || nextStatus === "closed"
      ? existing.resolvedAt ?? new Date()
      : null;
    // Only the columns the change names: the rest keep what the row holds
    // when this runs, not what was read before (an erasure that rewrote the
    // text meanwhile stays done), and the status line quotes the title as
    // the update returns it.
    const [updated] = await tx.update(eventDayIssues).set({
      ...(parsed.title === undefined ? {} : { title: parsed.title }),
      ...(parsed.detail === undefined ? {} : { detail: parsed.detail }),
      ...(parsed.severity === undefined ? {} : { severity: parsed.severity }),
      status: nextStatus,
      ...(parsed.assignedTo === undefined ? {} : { assignedTo: parsed.assignedTo }),
      ...(parsed.escalationNote === undefined ? {} : { escalationNote: parsed.escalationNote }),
      resolvedAt,
      updatedAt: new Date(),
    }).where(eq(eventDayIssues.id, existing.id)).returning();
    if (updated === undefined) throw new EventDayIssueNotFoundError(input.issueId);

    await tx.insert(opsStatusUpdates).values({
      eventId: input.eventId,
      phaseId: updated.phaseId,
      kind: updated.severity === "urgent" && updated.status !== "closed" ? "escalation" : "general",
      message: statusLine(`Issue "${updated.title}" updated to ${updated.status}.`),
      createdBy: input.actorUserId,
    });

    return serializeIssue(updated);
  });
}

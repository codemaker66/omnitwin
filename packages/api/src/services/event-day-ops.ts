import { and, desc, eq, inArray, isNull, notLike, sql } from "drizzle-orm";
import {
  BOARD_EVERY_ROOM,
  CreateEventDayIssueInputSchema,
  EventDayChangesSinceLastHandoffSchema,
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  EventPhaseSchema,
  EventSchema,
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
  type EventDayRoomPack,
  type EventDaySupplierArrival,
  type EventPhase,
  type OpsHandoffPackBundle,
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
  bookings,
  configurations,
  eventDayIssues,
  eventPhases,
  events,
  handoffPacks,
  opsStatusUpdates,
  opsTasks,
  spaces,
  supplierInstructions,
  taskAssignments,
  taskCompletionEvents,
} from "../db/schema.js";
import { getOpsHandoffPackBundle, serializeSupplierInstruction } from "./ops-compiler.js";
import { newestHandoffPack, newestHandoffPackOfEachRoom, type RoomHandoffPack } from "./newest-handoff-pack.js";
import { mayBeGiven } from "./venue-stands.js";
import { recordEventPlanChange } from "./event-plan-lifecycle.js";
import { clipped } from "./client-answer-notice.js";
import { heldTogether, staffNote, statusLine } from "./event-day-staff-words.js";
import { wallDay, wallTime } from "./booking-move-feed.js";
import { BOOKING_LIVE, listEventArrivals, type EventArrival } from "./supplier-arrivals.js";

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
      summary: "No compiled handoff pack is linked to this event yet.",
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

export async function loadEventForOpsBoard(db: Database, eventId: string): Promise<EventRow | null> {
  const [eventRow] = await db.select().from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)))
    .limit(1);
  return eventRow ?? null;
}

/**
 * Which rooms' tasks a page asked the board for (BOARD_ROOMS_HEADER): every
 * room of the event, or the room of one layout; or null, when it asked
 * nothing, as every page from before an event was read room by room does. That
 * page is answered as it always was, with the event's newest pack alone: its
 * schemas refuse a key they do not know, and a setup sheet from before refuses
 * tasks of more than one pack.
 */
export type BoardRoomsAsked = typeof BOARD_EVERY_ROOM | { readonly configId: string } | null;

/** What a title may hold: OpsTaskSchema's, and SupplierInstructionSchema's. */
const TASK_TITLE_MAX = 240;
const SUPPLIER_TITLE_MAX = 200;

/** A line of a pack with its room before its title: "Grand Hall: Set 10 x
 *  Round table". Its own title, when no room is given. */
function inRoom<Line extends { readonly title: string }>(line: Line, room: string | undefined, longest: number): Line {
  return room === undefined ? line : { ...line, title: clipped(`${room}: ${line.title}`, longest) };
}

/** The rooms of an event's board, and the name of the room each phase of its
 *  running order is in (none for a phase with no room). */
interface RoomsOnTheBoard {
  readonly rooms: readonly RoomHandoffPack[];
  readonly roomOfPhase: ReadonlyMap<string, string>;
}

/**
 * The rooms whose tasks an event's board holds: each room with a standing pack
 * of the event, in the venue's order. A room is left out only when the Diary
 * says the event is somewhere else: an event that moved from the Saloon to the
 * Grand Hall still has the Saloon's old pack, and nobody should set the
 * Saloon. So, once a booking of the event is live, a room counts when one of
 * them is in it or the running order names it. With none live the Diary says
 * nothing, and every room counts. The room of the event's newest pack always
 * does: it is the pack that every other reader of the event is shown.
 */
async function roomsOnTheBoard(db: Database, event: EventRow): Promise<RoomsOnTheBoard> {
  const [rooms, booked, phases] = await Promise.all([
    newestHandoffPackOfEachRoom(db, { eventId: event.id, venueId: event.venueId }),
    db.selectDistinct({ spaceId: bookings.spaceId }).from(bookings)
      .where(and(eq(bookings.eventId, event.id), eq(bookings.venueId, event.venueId), BOOKING_LIVE)),
    db.select({ id: eventPhases.id, spaceId: spaces.id, room: spaces.name }).from(eventPhases)
      .innerJoin(spaces, eq(spaces.id, eventPhases.spaceId))
      .where(eq(eventPhases.eventId, event.id)),
  ]);
  const inTheDiary = new Set(booked.map((booking) => booking.spaceId));
  const inTheRunningOrder = new Set(phases.map((phase) => phase.spaceId));
  return {
    rooms: inTheDiary.size === 0 ? rooms : rooms.filter((room) =>
      room.newestOfEvent || inTheDiary.has(room.spaceId) || inTheRunningOrder.has(room.spaceId)),
    roomOfPhase: new Map(phases.map((phase) => [phase.id, phase.room])),
  };
}

/** A task as the board of these rooms lists it: with its room before its title
 *  when there is more than one. A room flip is named by the room of its phase,
 *  whichever pack lists it, and by none when the phase has none; any other
 *  task by `roomOfPack`, the room its pack sets. */
function taskOnTheBoard(task: OpsTask, { rooms, roomOfPhase }: RoomsOnTheBoard, roomOfPack: string): OpsTask {
  if (rooms.length < 2) return task;
  const room = task.kind !== "room_flip" ? roomOfPack : task.phaseId === null ? undefined : roomOfPhase.get(task.phaseId);
  return inRoom(task, room, TASK_TITLE_MAX);
}

/** The handoff half of the board; `roomPacks` only for a page that asked for every room. */
interface BoardHandoff {
  readonly handoffPack: OpsHandoffPackBundle | null;
  readonly roomPacks?: readonly EventDayRoomPack[];
}

/**
 * The event's newest pack, whole, but holding the set-up tasks and the
 * supplier lines of every room (roomsOnTheBoard), room by room, each named by
 * its room when there is more than one. The room flips are the newest pack's
 * alone: every pack repeats the same ones, and the newest carries their ticks
 * (compileOpsHandoffPackFromConfiguration). The other kinds of task are left
 * out: the board has no button for them, and counts again over this very list
 * after a press.
 */
async function everyRoomsHandoff(db: Database, eventRow: EventRow): Promise<BoardHandoff> {
  const board = await roomsOnTheBoard(db, eventRow);
  const { rooms } = board;
  const newest = rooms.find((room) => room.newestOfEvent);
  if (newest === undefined) return { handoffPack: null, roomPacks: [] };

  const others = rooms.filter((room) => room !== newest).map((room) => room.id);
  const [bundle, otherTasks, otherSupplierLines] = await Promise.all([
    getOpsHandoffPackBundle(db, newest.id),
    others.length === 0 ? [] : db.select().from(opsTasks)
      .where(and(inArray(opsTasks.handoffPackId, others), eq(opsTasks.kind, "setup")))
      .orderBy(opsTasks.sortOrder, opsTasks.id),
    others.length === 0 ? [] : db.select().from(supplierInstructions)
      .where(inArray(supplierInstructions.handoffPackId, others))
      .orderBy(supplierInstructions.sortOrder, supplierInstructions.id),
  ]);
  if (bundle === null) return { handoffPack: null, roomPacks: [] };

  const setupTasks = [...bundle.opsTasks, ...otherTasks.map(serializeOpsTask)].filter((task) => task.kind === "setup");
  const supplierLines = [...bundle.supplierInstructions, ...otherSupplierLines.map(serializeSupplierInstruction)];
  return {
    handoffPack: {
      ...bundle,
      opsTasks: [
        ...rooms.flatMap((room) => setupTasks.filter((task) => task.handoffPackId === room.id)
          .map((task) => taskOnTheBoard(task, board, room.roomName))),
        ...bundle.opsTasks.filter((task) => task.kind === "room_flip")
          .map((task) => taskOnTheBoard(task, board, newest.roomName)),
      ],
      supplierInstructions: rooms.flatMap((room) => supplierLines.filter((line) => line.handoffPackId === room.id)
        .map((line) => inRoom(line, rooms.length > 1 ? room.roomName : undefined, SUPPLIER_TITLE_MAX))),
    },
    roomPacks: rooms.map((room) => ({
      handoffPackId: room.id, configId: room.configId, roomName: room.roomName, version: room.version, sourceLabel: room.sourceLabel,
    })),
  };
}

/** The room of a layout of the venue, or null: another venue's layout, a
 *  deleted one and an id that is no layout all read alike, so an answer never
 *  says which of them it was. */
async function roomOfLayout(db: Database, venueId: string, configId: string): Promise<string | null> {
  const [layout] = await db.select({ spaceId: configurations.spaceId }).from(configurations)
    .where(and(eq(configurations.id, configId), eq(configurations.venueId, venueId), isNull(configurations.deletedAt)))
    .limit(1);
  return layout?.spaceId ?? null;
}

/** A room's own pack with each room flip as it stands for the event: on the
 *  event's newest pack, where the floor ticks it (everyRoomsHandoff). Every
 *  pack lists the flips, so the sheet of a room compiled earlier would
 *  otherwise ask for one that is done. */
async function withTheEventsFlips(db: Database, eventRow: EventRow, bundle: OpsHandoffPackBundle): Promise<OpsHandoffPackBundle> {
  if (!bundle.opsTasks.some((task) => task.kind === "room_flip")) return bundle;
  const newest = await newestHandoffPack(db, { eventId: eventRow.id, venueId: eventRow.venueId });
  if (newest === null || newest.id === bundle.pack.id) return bundle;
  const flips = await db.select().from(opsTasks).where(and(eq(opsTasks.handoffPackId, newest.id), eq(opsTasks.kind, "room_flip")));
  // One flip for each phase that turns the room round (compileRoomFlipTasks). Its
  // `sourceRef` goes on naming the phase when that is deleted and `phaseId` is empty.
  const ofPhase = new Map(flips.map((flip) => [flip.sourceRef, serializeOpsTask(flip)]));
  return {
    ...bundle,
    opsTasks: bundle.opsTasks.map((task) => {
      const flip = task.kind === "room_flip" && task.sourceRef !== null ? ofPhase.get(task.sourceRef) : undefined;
      return flip === undefined ? task : { ...task, status: flip.status, updatedAt: flip.updatedAt };
    }),
  };
}

async function boardHandoff(db: Database, eventRow: EventRow, asked: BoardRoomsAsked): Promise<BoardHandoff> {
  if (asked === BOARD_EVERY_ROOM) return everyRoomsHandoff(db, eventRow);
  const spaceId = asked === null ? null : await roomOfLayout(db, eventRow.venueId, asked.configId);
  // The pack that stands for the event, by the one rule the compiler and the
  // supplier passes share (newest-handoff-pack.ts); or for the room asked for.
  const pack = await newestHandoffPack(db, { eventId: eventRow.id, venueId: eventRow.venueId, ...(spaceId === null ? {} : { spaceId }) });
  const bundle = pack === null ? null : await getOpsHandoffPackBundle(db, pack.id);
  return { handoffPack: bundle === null || spaceId === null ? bundle : await withTheEventsFlips(db, eventRow, bundle) };
}

export async function getEventDayOpsBoard(db: Database, eventRow: EventRow, asked: BoardRoomsAsked = null): Promise<EventDayOpsBoard> {
  const { handoffPack, roomPacks } = await boardHandoff(db, eventRow, asked);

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
    ...(roomPacks === undefined ? {} : { roomPacks }),
  });
}

/**
 * A task as the board of every room lists it, for the answer to a press there:
 * the page puts that answer in the row's place until its next reading, and the
 * row would lose its room's name for as long. By the same rooms and the same
 * words as the board. Only the title is another; nothing stored is changed.
 */
export async function taskOnEveryRoomsBoard(db: Database, task: OpsTask): Promise<OpsTask> {
  const [pack] = await db.select({ event: events, room: spaces.name })
    .from(handoffPacks)
    .innerJoin(events, eq(handoffPacks.eventId, events.id))
    .innerJoin(configurations, eq(handoffPacks.configId, configurations.id))
    .innerJoin(spaces, eq(configurations.spaceId, spaces.id))
    .where(eq(handoffPacks.id, task.handoffPackId))
    .limit(1);
  if (pack === undefined) return task;
  return taskOnTheBoard(task, await roomsOnTheBoard(db, pack.event), pack.room);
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

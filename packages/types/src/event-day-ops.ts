import { z } from "zod";
import { EventIdSchema, EventPhaseIdSchema, EventPhaseSchema, EventSchema } from "./event-phase-graph.js";
import { HandoffPackIdSchema, HandoffPackSchema, OpsHandoffPackBundleSchema, OpsTaskIdSchema, OpsTaskSchema, OpsTaskStatusSchema, SafeOpsTextSchema, SupplierInstructionIdSchema, type OpsTask } from "./ops-compiler.js";
import { UserIdSchema } from "./user.js";

// ---------------------------------------------------------------------------
// Event-day mobile ops v0
//
// Live execution state for hallkeepers and venue operations staff. Immutable
// handoff packs stay in ops-compiler; this module only models day-of status,
// issue, assignment, and board read payloads.
// ---------------------------------------------------------------------------

const UUID = z.uuid();

export const EventDayIssueIdSchema = UUID;
export type EventDayIssueId = z.infer<typeof EventDayIssueIdSchema>;

export const TaskAssignmentIdSchema = UUID;
export type TaskAssignmentId = z.infer<typeof TaskAssignmentIdSchema>;

export const TaskCompletionEventIdSchema = UUID;
export type TaskCompletionEventId = z.infer<typeof TaskCompletionEventIdSchema>;

export const OpsStatusUpdateIdSchema = UUID;
export type OpsStatusUpdateId = z.infer<typeof OpsStatusUpdateIdSchema>;

export const EventDayIssueStatusSchema = z.enum(["open", "in_progress", "resolved", "closed"]);
export type EventDayIssueStatus = z.infer<typeof EventDayIssueStatusSchema>;

export const EventDayIssueSeveritySchema = z.enum(["info", "attention", "urgent"]);
export type EventDayIssueSeverity = z.infer<typeof EventDayIssueSeveritySchema>;

export const EventDayIssueSourceSchema = z.enum(["hallkeeper", "staff", "system"]);
export type EventDayIssueSource = z.infer<typeof EventDayIssueSourceSchema>;

export const TaskAssignmentStatusSchema = z.enum(["assigned", "accepted", "released"]);
export type TaskAssignmentStatus = z.infer<typeof TaskAssignmentStatusSchema>;

export const OpsStatusUpdateKindSchema = z.enum(["phase", "setup", "supplier", "escalation", "general"]);
export type OpsStatusUpdateKind = z.infer<typeof OpsStatusUpdateKindSchema>;

export const EventDaySafeTextSchema = SafeOpsTextSchema;
export type EventDaySafeText = z.infer<typeof EventDaySafeTextSchema>;

/**
 * Staff's own words to each other on the event day: an issue's title and
 * detail, a task's note, and the board's escalation notes built from an
 * issue. They are internal reports, read only by the venue's own team (the
 * board answers venue staff alone, canManageVenue), so they are not held to
 * the rule that stops the venue making claims in public (the owner's decision
 * of 5 December 2026): plain text, trimmed, 1 to 4,000 characters, served as
 * written and never reworded. Everything a client, a supplier or the public
 * could come to read keeps EventDaySafeTextSchema, and so does what a person
 * writes into an issue's escalation note.
 *
 * In two steps, so that no release order and no rollback of one step leaves a
 * page or an API unable to read what is stored. The first: what is READ takes
 * staff's words (the issue's detail, the completion note, the escalation
 * notes), while every input still refused the rule's phrases. This second
 * step, live only once the first is: the inputs take them too (an issue's
 * detail, new or changed, and a task's note). Rolled back alone, it leaves
 * the first, which reads everything this one stores.
 *
 * Pages from before this rule read these words with EventDaySafeTextSchema and
 * refuse a whole board over one of them. The API serves them as written only
 * to a page that asks for them so (STAFF_WORDS_HEADER); any other reader gets
 * the same words with each refused phrase held together by a no-break space or
 * hyphen, so they read exactly as written and pass the rule that page carries.
 */
export const EventDayStaffTextSchema = z.string().trim().min(1).max(4000);

/**
 * The first thing in a text that PostgreSQL cannot store as written, or null:
 * a NUL character, which its text columns refuse, or half of a surrogate pair
 * (an emoji cut in two), which has no UTF-8 form. Either passes a length
 * check. Without this, an issue holding a NUL failed at the insert with a
 * server error, so a report queued on a tablet with it was sent again for
 * ever; half of an emoji was stored as the replacement character, so the
 * words kept were not the words written.
 */
export function unstorableCharacter(text: string): "a NUL character" | "half of a surrogate pair" | null {
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit === 0) return "a NUL character";
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return "half of a surrogate pair";
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return "half of a surrogate pair";
    }
  }
  return null;
}

/** Refuses, on the way in, text the database cannot store. As a format, not
 *  a custom rule: the event-day board reads a custom refusal of an issue's
 *  detail or a task's note as the public-wording rule of an API from before
 *  staff's own words, and keeps the change waiting for one that takes them,
 *  while no API takes this. */
export function refuseUnstorable(text: string, ctx: z.RefinementCtx<string>): void {
  const problem = unstorableCharacter(text);
  if (problem !== null) ctx.addIssue({ code: "invalid_format", format: "storable_text", message: `Holds ${problem}, which cannot be stored.` });
}

/** An issue's title, as written in. */
const IssueTitleInputSchema = z.string().trim().min(1).max(180).superRefine(refuseUnstorable);
/** Staff's own words, as written in. */
const StaffTextInputSchema = EventDayStaffTextSchema.superRefine(refuseUnstorable);
/** Words under the public-wording rule, as written in. */
const SafeTextInputSchema = EventDaySafeTextSchema.superRefine(refuseUnstorable);

/** The request header a page sends to be served staff's own words as written
 *  (EventDayStaffTextSchema), with its one value. */
export const STAFF_WORDS_HEADER = "x-staff-words";
export const STAFF_WORDS_AS_WRITTEN = "as-written";

/**
 * The request header by which a page says which rooms of the event it wants
 * the board for. Its value is BOARD_EVERY_ROOM, or the id of a layout, whose
 * room's own handoff pack the board then holds (a setup sheet asks so). With
 * none, or anything else, the board holds the event's newest pack alone, as it
 * did before an event in two rooms was read whole: a page from before this
 * refuses tasks of more than one pack, and a key it does not know.
 */
export const BOARD_ROOMS_HEADER = "x-board-rooms";
export const BOARD_EVERY_ROOM = "every-room";

export const EventDayIssueSchema = z.object({
  id: EventDayIssueIdSchema,
  eventId: EventIdSchema,
  phaseId: EventPhaseIdSchema.nullable(),
  opsTaskId: OpsTaskIdSchema.nullable(),
  title: z.string().trim().min(1).max(180),
  detail: EventDayStaffTextSchema,
  status: EventDayIssueStatusSchema,
  severity: EventDayIssueSeveritySchema,
  source: EventDayIssueSourceSchema,
  reportedBy: UserIdSchema.nullable(),
  assignedTo: UserIdSchema.nullable(),
  escalationNote: EventDaySafeTextSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
}).strict();
export type EventDayIssue = z.infer<typeof EventDayIssueSchema>;

export const TaskAssignmentSchema = z.object({
  id: TaskAssignmentIdSchema,
  opsTaskId: OpsTaskIdSchema,
  eventId: EventIdSchema,
  assignedTo: UserIdSchema.nullable(),
  assigneeLabel: z.string().trim().min(1).max(160).nullable(),
  roleLabel: z.string().trim().min(1).max(80).nullable(),
  status: TaskAssignmentStatusSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).strict();
export type TaskAssignment = z.infer<typeof TaskAssignmentSchema>;

export const TaskCompletionEventSchema = z.object({
  id: TaskCompletionEventIdSchema,
  opsTaskId: OpsTaskIdSchema,
  eventId: EventIdSchema,
  actorUserId: UserIdSchema.nullable(),
  fromStatus: OpsTaskStatusSchema,
  toStatus: OpsTaskStatusSchema,
  idempotencyKey: z.string().trim().min(1).max(160).nullable(),
  note: EventDayStaffTextSchema.nullable(),
  createdAt: z.iso.datetime(),
}).strict();
export type TaskCompletionEvent = z.infer<typeof TaskCompletionEventSchema>;

export const OpsStatusUpdateSchema = z.object({
  id: OpsStatusUpdateIdSchema,
  eventId: EventIdSchema,
  phaseId: EventPhaseIdSchema.nullable(),
  kind: OpsStatusUpdateKindSchema,
  message: EventDaySafeTextSchema,
  createdBy: UserIdSchema.nullable(),
  createdAt: z.iso.datetime(),
}).strict();
export type OpsStatusUpdate = z.infer<typeof OpsStatusUpdateSchema>;

export const EventDaySetupProgressSchema = z.object({
  totalTasks: z.number().int().nonnegative(),
  doneTasks: z.number().int().nonnegative(),
  blockedTasks: z.number().int().nonnegative(),
  activeTasks: z.number().int().nonnegative(),
  percent: z.number().min(0).max(100),
}).strict();
export type EventDaySetupProgress = z.infer<typeof EventDaySetupProgressSchema>;

/** Whether the event-day board has a button to tick this line of the handoff
 *  pack: the set-up and room-flip lines. The pack's supplier and pack-down
 *  lines, and any other kind, are read elsewhere and cannot be ticked there. */
export function isTickedOnTheBoard(task: Pick<OpsTask, "kind">): boolean {
  return task.kind === "setup" || task.kind === "room_flip";
}

/**
 * The board's "Setup progress": the lines it lets people tick
 * (isTickedOnTheBoard), less the waived ones, which nobody has to do and so
 * are neither to do nor done. A finished room therefore reads 100%, and only
 * a finished one does: with 199 of 200 done, rounding alone would say 100.
 *
 * The rule is written here once: the API counts the board with it, and so does
 * the page after a press, so that the two never disagree.
 */
export function eventDaySetupProgress(tasks: readonly Pick<OpsTask, "kind" | "status">[]): EventDaySetupProgress {
  const counted = tasks.filter((task) => isTickedOnTheBoard(task) && task.status !== "waived");
  const totalTasks = counted.length;
  const doneTasks = counted.filter((task) => task.status === "done").length;
  const blockedTasks = counted.filter((task) => task.status === "blocked").length;
  const activeTasks = totalTasks - doneTasks - blockedTasks;
  const percent = totalTasks === 0 ? 0
    : doneTasks === totalTasks ? 100
      : Math.min(99, Math.round((doneTasks / totalTasks) * 100));
  return { totalTasks, doneTasks, blockedTasks, activeTasks, percent };
}

export const EventDaySupplierArrivalSchema = z.object({
  instructionId: SupplierInstructionIdSchema,
  title: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(80),
  arrivalWindow: z.string().trim().min(1).max(120).nullable(),
  detail: EventDaySafeTextSchema,
  statusLabel: z.string().trim().min(1).max(120),
}).strict();
export type EventDaySupplierArrival = z.infer<typeof EventDaySupplierArrivalSchema>;

export const EventDayChangesSinceLastHandoffSchema = z.object({
  handoffPackId: HandoffPackIdSchema.nullable(),
  summary: EventDaySafeTextSchema,
  added: z.array(z.string().trim().min(1).max(200)),
  removed: z.array(z.string().trim().min(1).max(200)),
  changed: z.array(z.string().trim().min(1).max(240)),
  currentSnapshotHash: z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
  previousSnapshotHash: z.string().regex(/^[a-f0-9]{64}$/u).nullable(),
}).strict();
export type EventDayChangesSinceLastHandoff = z.infer<typeof EventDayChangesSinceLastHandoffSchema>;

/** A room of the event on its board: the handoff pack that stands for it. */
export const EventDayRoomPackSchema = z.object({
  handoffPackId: HandoffPackSchema.shape.id,
  configId: HandoffPackSchema.shape.configId,
  roomName: z.string().trim().min(1).max(200),
  version: HandoffPackSchema.shape.version,
  sourceLabel: HandoffPackSchema.shape.sourceLabel,
}).strict();
export type EventDayRoomPack = z.infer<typeof EventDayRoomPackSchema>;

export const EventDayOpsBoardSchema = z.object({
  event: EventSchema,
  phases: z.array(EventPhaseSchema),
  handoffPack: OpsHandoffPackBundleSchema.nullable(),
  assignments: z.array(TaskAssignmentSchema),
  issues: z.array(EventDayIssueSchema),
  statusUpdates: z.array(OpsStatusUpdateSchema),
  setupProgress: EventDaySetupProgressSchema,
  supplierArrivals: z.array(EventDaySupplierArrivalSchema),
  /** The board's escalation notes: an urgent issue's own words (its
   *  escalation note, or its title and detail, as written) and the board's
   *  escalation lines. Staff-only, like the board, so read as staff text
   *  (EventDayStaffTextSchema). */
  escalationNotes: z.array(EventDayStaffTextSchema),
  changesSinceLastHandoff: EventDayChangesSinceLastHandoffSchema,
  sourceStatus: z.enum(["ready", "missing_handoff"]),
  /** Every room whose tasks the board holds, in the venue's order. Sent only
   *  to a page that asked for every room (BOARD_ROOMS_HEADER): a page from
   *  before it refuses a board that has it. */
  roomPacks: z.array(EventDayRoomPackSchema).optional(),
}).strict();
export type EventDayOpsBoard = z.infer<typeof EventDayOpsBoardSchema>;

/** The most earlier-press keys a status carries. A press names the keys of
 *  the board's earlier presses on one task that the server did not refuse
 *  (on their way, failed or landed), and a queued row those of the rows it
 *  replaced too: on the floor that is a handful (Start, Done, Block, a
 *  correction), so twenty is several times the most a day needs, while the
 *  body stays a few kilobytes and the server's check a short list. One
 *  past it keeps the newest twenty: the press most likely to be the task's
 *  last write is the latest one sent. */
export const MAX_EARLIER_PRESS_KEYS = 20;

const IdempotencyKeySchema = z.string().trim().min(1).max(160);

export const UpdateOpsTaskStatusInputSchema = z.object({
  status: OpsTaskStatusSchema,
  idempotencyKey: IdempotencyKeySchema.optional(),
  /** Staff's own words (EventDayStaffTextSchema), storable. */
  note: StaffTextInputSchema.nullable().optional(),
  /** The status the server last held, as the event-day board knew it, when
   *  this status was pressed, or when it last refused it: moved on only by
   *  the board's own earlier presses that have landed, never the board's
   *  drawn, unconfirmed status for a press of its own (#418, ruling B). A
   *  press of the board carries it, sent at once (T-1041) or queued on the
   *  device and replayed later; it is refused (409, with the task as it
   *  stands) once the task has moved on, so neither a stale replay nor a
   *  press that arrives late undoes a later press. Only an older page's live
   *  press, and a row queued before replays carried it, send none and are
   *  applied as pressed. */
  expectedStatus: OpsTaskStatusSchema.optional(),
  /** Meaningful only with expectedStatus: the idempotency keys of the
   *  board's earlier presses for the task, and of the presses whose queued
   *  rows this one replaced, kept in the queued row (#418, ruling A). The
   *  press is also written when the task's last write was made under one of
   *  them: a press whose answer was lost, or that landed while this one was
   *  on its way or sat queued. Absent or empty, only expectedStatus decides. */
  earlierPressKeys: z.array(IdempotencyKeySchema).max(MAX_EARLIER_PRESS_KEYS).optional(),
}).strict();
export type UpdateOpsTaskStatusInput = z.infer<typeof UpdateOpsTaskStatusInputSchema>;

/** The details of that 409 (code TASK_STATUS_CONFLICT): the task as it
 *  stands, for the board to show. */
export const UpdateOpsTaskStatusConflictSchema = z.object({
  task: OpsTaskSchema,
}).strict();
export type UpdateOpsTaskStatusConflict = z.infer<typeof UpdateOpsTaskStatusConflictSchema>;

export const CreateEventDayIssueInputSchema = z.object({
  /** The issue's own id, made on the device when the issue was logged. A
   *  report sent again because its answer never came (the page queues it
   *  then) carries the same id, and the server answers it with the issue it
   *  already holds instead of logging it twice. Absent, the server makes one:
   *  a page or a queued row from before reports carried it. */
  id: EventDayIssueIdSchema.optional(),
  phaseId: EventPhaseIdSchema.nullable().optional(),
  opsTaskId: OpsTaskIdSchema.nullable().optional(),
  title: IssueTitleInputSchema,
  /** Staff's own words (EventDayStaffTextSchema), storable. */
  detail: StaffTextInputSchema,
  severity: EventDayIssueSeveritySchema.default("attention"),
  escalationNote: SafeTextInputSchema.nullable().optional(),
}).strict();
export type CreateEventDayIssueInput = z.infer<typeof CreateEventDayIssueInputSchema>;

export const UpdateEventDayIssueInputSchema = z.object({
  status: EventDayIssueStatusSchema.optional(),
  severity: EventDayIssueSeveritySchema.optional(),
  title: IssueTitleInputSchema.optional(),
  detail: StaffTextInputSchema.optional(),
  assignedTo: UserIdSchema.nullable().optional(),
  escalationNote: SafeTextInputSchema.nullable().optional(),
}).strict().refine((input) => Object.keys(input).length > 0, {
  message: "At least one issue field must be provided.",
});
export type UpdateEventDayIssueInput = z.infer<typeof UpdateEventDayIssueInputSchema>;

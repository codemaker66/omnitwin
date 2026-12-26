import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, desc, eq, isNull, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import {
  BOARD_EVERY_ROOM,
  BOARD_ROOMS_HEADER,
  ChangeFeedItemSchema,
  ConfigurationIdSchema,
  CreateEventDayIssueInputSchema,
  EventDayChangesSinceLastHandoffSchema,
  toEventPlanAudienceRole,
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  OpsTaskSchema,
  STAFF_WORDS_AS_WRITTEN,
  STAFF_WORDS_HEADER,
  UpdateEventDayIssueInputSchema,
  UpdateOpsTaskStatusConflictSchema,
  UpdateOpsTaskStatusInputSchema,
  type EventDayIssue,
  type OpsTask,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { eventPhases, eventPlanChangeAcknowledgements, eventPlanChanges, events, handoffPacks, opsTasks } from "../db/schema.js";
import { authenticate } from "../middleware/auth.js";
import { outerColumn } from "../utils/outer-column.js";
import { lockConflictOf, RETRY_ANSWER } from "../utils/sql-state.js";
import { canAccessInternalEvent } from "../utils/query.js";
import {
  EventDayIssueIdTakenError,
  EventDayIssueAssigneeError,
  EventDayIssueNotFoundError,
  EventDayTaskNotFoundError,
  EventDayTaskStatusConflictError,
  getEventDayOpsBoard,
  loadEventForOpsBoard,
  logEventDayIssue,
  taskOnEveryRoomsBoard,
  updateEventDayIssue,
  updateOpsTaskStatus,
  type BoardRoomsAsked,
  type LoggedEventDayIssue,
} from "../services/event-day-ops.js";
import { boardForOlderPages, issueForOlderPages } from "../services/event-day-staff-words.js";
import { serializeEventPlanChange } from "../services/event-plan-lifecycle.js";
import { ASSIGNEE_ELSEWHERE } from "../services/venue-stands.js";

/** More than a floor ever has waiting. A list cut here is still not empty, so
 *  the board can never be told nothing waits when something does. */
const AWAITING_ACKNOWLEDGEMENT_LIMIT = 200;

const EventIdParam = z.object({ id: z.uuid() });
const IssueParam = z.object({ id: z.uuid(), issueId: z.uuid() });
const OpsTaskIdParam = z.object({ id: z.uuid() });

type FastifyRequestUser = Parameters<typeof canAccessInternalEvent>[0];
type EventRow = typeof events.$inferSelect;

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details });
}

/** Whether the page asked to be served staff's own words as written
 *  (STAFF_WORDS_HEADER). A page from before them does not ask, and gets the
 *  same words with each phrase its rule refuses held together
 *  (services/event-day-staff-words.ts). */
function readsStaffWords(request: FastifyRequest): boolean {
  return request.headers[STAFF_WORDS_HEADER] === STAFF_WORDS_AS_WRITTEN;
}

/** Which rooms' tasks the page asked for (BOARD_ROOMS_HEADER). A page from
 *  before the question does not ask, and any other words, or two answers at
 *  once, ask for nothing. */
function boardRoomsAsked(request: FastifyRequest): BoardRoomsAsked {
  const asked = request.headers[BOARD_ROOMS_HEADER];
  if (asked === BOARD_EVERY_ROOM) return BOARD_EVERY_ROOM;
  const layout = ConfigurationIdSchema.safeParse(asked);
  return layout.success ? { configId: layout.data } : null;
}

/** An answer whose form depends on a header of the request says so (Vary), so
 *  that no cache, now or later, hands one page the form meant for another.
 *  Added to what the reply already varies by (the CORS layer's Origin), never
 *  over it. */
function varyBy(reply: FastifyReply, ...headers: readonly string[]): void {
  const current = reply.getHeader("vary");
  const listed = typeof current === "string" ? current : Array.isArray(current) ? current.join(",") : "";
  const names = listed.split(",").map((name) => name.trim()).filter((name) => name.length > 0);
  for (const header of headers) {
    if (!names.some((name) => name === "*" || name.toLowerCase() === header)) names.push(header);
  }
  reply.header("vary", names.join(", "));
}

/** An issue as this request's page can read it. */
function issueFor(request: FastifyRequest, issue: EventDayIssue): EventDayIssue {
  return readsStaffWords(request) ? issue : issueForOlderPages(issue);
}

/**
 * The task a press is answered with, as this request's page lists it: with its
 * room before its title for a page that asked for every room. Read once the
 * tick is committed, or refused, and it is only a name: if it cannot be read,
 * the answer keeps the task's own title and the log says why. A tick that was
 * saved must never come back as a failure.
 */
async function taskFor(db: Database, request: FastifyRequest, task: OpsTask): Promise<OpsTask> {
  if (boardRoomsAsked(request) !== BOARD_EVERY_ROOM) return task;
  try {
    return await taskOnEveryRoomsBoard(db, task);
  } catch (err) {
    request.log.warn({ event: "event_day.task_room_unread", opsTaskId: task.id, err }, "a pressed task was answered without its room's name");
    return task;
  }
}

async function requireEventAccess(
  db: Database,
  request: FastifyRequest,
  reply: FastifyReply,
  eventId: string,
): Promise<EventRow | null> {
  const eventRow = await loadEventForOpsBoard(db, eventId);
  if (eventRow === null) {
    void reply.status(404).send({ error: "Event not found", code: "NOT_FOUND" });
    return null;
  }
  if (!canAccessInternalEvent(request.user, eventRow.venueId)) {
    void reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    return null;
  }
  return eventRow;
}

async function opsTaskAccessResponse(
  db: Database,
  user: FastifyRequestUser,
  opsTaskId: string,
): Promise<"missing" | "forbidden" | "ok"> {
  const [joined] = await db.select({
    venueId: events.venueId,
  })
    .from(opsTasks)
    .innerJoin(handoffPacks, eq(opsTasks.handoffPackId, handoffPacks.id))
    .innerJoin(events, eq(handoffPacks.eventId, events.id))
    .where(and(eq(opsTasks.id, opsTaskId), isNull(events.deletedAt)))
    .limit(1);

  if (joined === undefined) return "missing";
  return canAccessInternalEvent(user, joined.venueId) ? "ok" : "forbidden";
}

async function validateIssueReferences(
  db: Database,
  eventId: string,
  refs: {
    readonly phaseId?: string | null;
    readonly opsTaskId?: string | null;
  },
): Promise<"ok" | "phase_mismatch" | "task_mismatch"> {
  if (refs.phaseId !== undefined && refs.phaseId !== null) {
    const [phase] = await db.select({ eventId: eventPhases.eventId })
      .from(eventPhases)
      .where(eq(eventPhases.id, refs.phaseId))
      .limit(1);
    if (phase === undefined || phase.eventId !== eventId) return "phase_mismatch";
  }

  if (refs.opsTaskId !== undefined && refs.opsTaskId !== null) {
    const [task] = await db.select({ eventId: handoffPacks.eventId })
      .from(opsTasks)
      .innerJoin(handoffPacks, eq(opsTasks.handoffPackId, handoffPacks.id))
      .where(eq(opsTasks.id, refs.opsTaskId))
      .limit(1);
    if (task === undefined || task.eventId !== eventId) return "task_mismatch";
  }

  return "ok";
}

export async function eventDayEventRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.get("/:id/ops-board", { preHandler: [authenticate] }, async (request, reply) => {
    // Never kept by a browser or a cache, as the board's sibling reads are not.
    reply.header("Cache-Control", "private, no-store");
    varyBy(reply, STAFF_WORDS_HEADER, BOARD_ROOMS_HEADER);
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    const board = await getEventDayOpsBoard(db, eventRow, boardRoomsAsked(request));
    return { data: EventDayOpsBoardSchema.parse(readsStaffWords(request) ? board : boardForOlderPages(board)) };
  });

  server.get("/:id/changes-since-last-handoff", { preHandler: [authenticate] }, async (request, reply) => {
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    const board = await getEventDayOpsBoard(db, eventRow);
    return { data: EventDayChangesSinceLastHandoffSchema.parse(board.changesSinceLastHandoff) };
  });

  // The changes to this event that ask for a hallkeeper's acknowledgement and
  // have none yet, newest first.
  //
  // The board used to find these by reading the newest 25 changes of every
  // kind (GET /:eventId/change-feed) and filtering in the browser. Every task
  // move and every issue is a change too, so on a busy set-up an unacknowledged
  // guest-count change fell off that page and the board said nothing was
  // waiting. This asks the question the board means, so no number of later
  // changes can hide one. One acknowledgement by anybody on the floor settles a
  // change for the room, which is how the board has always read them.
  server.get("/:id/changes-awaiting-acknowledgement", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    const waiting = await db
      .select()
      .from(eventPlanChanges)
      .where(and(
        eq(eventPlanChanges.eventId, eventRow.id),
        eq(eventPlanChanges.requiresHallkeeperAcknowledgement, true),
        notExists(
          db.select({ one: sql`1` })
            .from(eventPlanChangeAcknowledgements)
            // The change's id, named with its table: a bare "id" here would be
            // the acknowledgement's own (utils/outer-column.ts).
            .where(eq(eventPlanChangeAcknowledgements.changeId, outerColumn(eventPlanChanges.id))),
        ),
      ))
      .orderBy(desc(eventPlanChanges.createdAt))
      .limit(AWAITING_ACKNOWLEDGEMENT_LIMIT);

    return { data: z.array(ChangeFeedItemSchema).parse(waiting.map(serializeEventPlanChange)) };
  });

  server.post("/:id/issues", { preHandler: [authenticate] }, async (request, reply) => {
    varyBy(reply, STAFF_WORDS_HEADER);
    const params = EventIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    const parsed = CreateEventDayIssueInputSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    const refStatus = await validateIssueReferences(db, eventRow.id, parsed.data);
    if (refStatus !== "ok") {
      return reply.status(400).send({
        error: "Issue reference does not belong to this event",
        code: "EVENT_DAY_REFERENCE_MISMATCH",
      });
    }

    // The issue and its change-feed copy commit together (the service records
    // the copy in its transaction), so an erasure of the event's person never
    // falls between them.
    let logged: LoggedEventDayIssue;
    try {
      logged = await logEventDayIssue(db, {
        ...parsed.data,
        eventId: eventRow.id,
        actorUserId: request.user.id,
        changeActor: { actorRole: toEventPlanAudienceRole(request.user.role), actorLabel: request.user.email },
      });
    } catch (err) {
      // An erasure of the event's person does not fail it: the issue takes
      // the event first, waits for the erasure and then is logged. This only
      // guards a lock conflict PostgreSQL ends by rolling the issue back (none
      // reaches it today); the board then keeps it to send again ("will sync
      // when the connection returns"), as for a tick (#418).
      if (lockConflictOf(err) !== null) return reply.status(409).send(RETRY_ANSWER);
      if (err instanceof EventDayIssueIdTakenError) {
        return reply.status(409).send({ error: "This issue's id is already in use.", code: "ISSUE_ID_TAKEN" });
      }
      throw err;
    }

    // A report this event already holds under the id the device made for it
    // is answered with the issue as it stands (200), nothing written again.
    return reply.status(logged.replayed ? 200 : 201).send({ data: EventDayIssueSchema.parse(issueFor(request, logged.issue)) });
  });

  server.patch("/:id/issues/:issueId", { preHandler: [authenticate] }, async (request, reply) => {
    varyBy(reply, STAFF_WORDS_HEADER);
    const params = IssueParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    const parsed = UpdateEventDayIssueInputSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const eventRow = await requireEventAccess(db, request, reply, params.data.id);
    if (eventRow === null) return;

    try {
      const issue = await updateEventDayIssue(db, {
        ...parsed.data,
        eventId: eventRow.id,
        issueId: params.data.issueId,
        actorUserId: request.user.id,
      });
      return { data: EventDayIssueSchema.parse(issueFor(request, issue)) };
    } catch (err) {
      if (err instanceof EventDayIssueNotFoundError) {
        return reply.status(404).send({ error: "Issue not found", code: "NOT_FOUND" });
      }
      if (err instanceof EventDayIssueAssigneeError) {
        return reply.status(400).send(ASSIGNEE_ELSEWHERE);
      }
      // An erasure of a person whose event this is holds the event while it
      // rewords this row: one of the two is rolled back (people-erasure.ts).
      if (lockConflictOf(err) !== null) return reply.status(409).send(RETRY_ANSWER);
      throw err;
    }
  });
}

export async function eventDayOpsTaskRoutes(server: FastifyInstance, opts: { db: Database }): Promise<void> {
  const { db } = opts;

  server.patch("/:id/status", { preHandler: [authenticate] }, async (request, reply) => {
    varyBy(reply, BOARD_ROOMS_HEADER);
    const params = OpsTaskIdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);

    const parsed = UpdateOpsTaskStatusInputSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const access = await opsTaskAccessResponse(db, request.user, params.data.id);
    if (access === "missing") {
      return reply.status(404).send({ error: "Task not found", code: "NOT_FOUND" });
    }
    if (access === "forbidden") {
      return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    }

    try {
      // The tick and its change-feed copy commit together (the service records
      // the copy in its transaction, quoting the title as read after the event
      // lock), so an erasure of the event's person never falls between them.
      const result = await updateOpsTaskStatus(db, {
        ...parsed.data,
        opsTaskId: params.data.id,
        actorUserId: request.user.id,
        changeActor: { actorRole: toEventPlanAudienceRole(request.user.role), actorLabel: request.user.email },
      });

      return { data: OpsTaskSchema.parse(await taskFor(db, request, result.task)) };
    } catch (err) {
      if (err instanceof EventDayTaskNotFoundError) {
        return reply.status(404).send({ error: "Task not found", code: "NOT_FOUND" });
      }
      // A replayed status pressed against one the task has left (#418):
      // nothing was written, and the board is given the task as it stands.
      if (err instanceof EventDayTaskStatusConflictError) {
        return reply.status(409).send({
          error: "This task moved on before this status arrived.",
          code: "TASK_STATUS_CONFLICT",
          details: UpdateOpsTaskStatusConflictSchema.parse({ task: await taskFor(db, request, err.task) }),
        });
      }
      // An erasure of a person whose event this is holds the event while it
      // rewords this row: one of the two is rolled back (people-erasure.ts).
      if (lockConflictOf(err) !== null) return reply.status(409).send(RETRY_ANSWER);
      throw err;
    }
  });
}

import type { FastifyBaseLogger } from "fastify";
import type { VenueRequest } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { emit } from "../observability/event-bus.js";
import { pushForRequestEscalated, pushForRequestLanded, pushForRequestReopened, tell } from "./push-triggers.js";
import type { EscalatedRequest } from "./requests.js";

// ---------------------------------------------------------------------------
// A committed change to a request, told to the house.
//
// A request changes through several doors: the slab over REST, the same step
// kept on a phone and sent later, the socket, a client's page, and the
// escalation sweep, which runs on its own and as an endpoint. What the floor
// hears must not depend on the door, so every door calls this file AFTER its
// commit, and never for a replay.
//
// Two events on the house bus, deliberately: the request stream drives the
// boards, the notification stream drives the inbox and its count. The push to
// a phone in a pocket goes with them where the house sends one: a request
// that landed, one that was reopened, and one that escalated.
// ---------------------------------------------------------------------------

function inRoom(request: VenueRequest): string {
  return request.roomName === null ? "" : ` in ${request.roomName}`;
}

function announceChange(
  log: FastifyBaseLogger,
  kind: "request.created" | "request.updated" | "request.escalated",
  request: VenueRequest,
  actorUserId: string | null,
  at: string,
): void {
  emit(log, "request.changed", {
    venueId: request.venueId,
    kind,
    requestId: request.id,
    bookingId: request.bookingId,
    roomId: request.roomId,
    state: request.state,
    audienceRoles: request.audienceRoles,
    actorUserId,
    at,
  });
}

/** A request was made: everyone it was asked of. */
export function announceRequestMade(
  log: FastifyBaseLogger,
  request: VenueRequest,
  notificationIds: readonly string[],
  actorUserId: string,
): void {
  const at = new Date().toISOString();
  announceChange(log, "request.created", request, actorUserId, at);
  announceToAudience(log, request, notificationIds, `A request was made${inRoom(request)}`, at);
}

/** A request took a step. A reopening wrote the floor's inbox, so it is news
 *  to everyone it was first asked of; any other step only moves the boards. */
export function announceRequestStep(
  log: FastifyBaseLogger,
  request: VenueRequest,
  notificationIds: readonly string[],
  actorUserId: string,
): void {
  const at = new Date().toISOString();
  announceChange(log, "request.updated", request, actorUserId, at);
  announceToAudience(log, request, notificationIds, `A request was reopened${inRoom(request)}`, at);
}

function announceToAudience(
  log: FastifyBaseLogger,
  request: VenueRequest,
  notificationIds: readonly string[],
  title: string,
  at: string,
): void {
  if (notificationIds.length === 0) return;
  emit(log, "notification.created", {
    venueId: request.venueId,
    audienceRoles: request.audienceRoles,
    recipientUserIds: [],
    notificationIds,
    title,
    severity: request.urgency === "now" ? "urgent" : "attention",
    at,
  });
}

/** A request escalated: its board, and the people it was escalated to, BY
 *  NAME. The inbox copy was written per person, so the live frame is addressed
 *  the same way; addressed to a role, it would tell the whole floor that
 *  something is waiting for them that is waiting for somebody else. */
export function announceEscalation(db: Database, log: FastifyBaseLogger, item: EscalatedRequest): void {
  const at = new Date().toISOString();
  announceChange(log, "request.escalated", item.request, null, at);
  tell(pushForRequestEscalated(db, item.request, item.recipientUserIds, { logger: log }), log, "request.escalated");
  if (item.notificationIds.length === 0) return;
  emit(log, "notification.created", {
    venueId: item.request.venueId,
    audienceRoles: [],
    recipientUserIds: item.recipientUserIds,
    notificationIds: item.notificationIds,
    title: item.request.roomName === null ? "A request is still waiting" : `A request in ${item.request.roomName} is still waiting`,
    severity: "urgent",
    at,
  });
}

/** The phones of those a new request was asked of, less whoever made it: the
 *  one who asked, or wrote down what a client asked for by phone. */
export function pushRequestMade(db: Database, log: FastifyBaseLogger | undefined, request: VenueRequest, madeByUserId: string): void {
  tell(pushForRequestLanded(db, request, { logger: log }, madeByUserId), log, "request.landed");
}

/** The phones of those a reopened request was asked of, less whoever reopened
 *  it. Any other step tells no phone. */
export function pushRequestStep(
  db: Database,
  log: FastifyBaseLogger | undefined,
  request: VenueRequest,
  actor: { readonly id: string; readonly name: string },
): void {
  if (request.state !== "reopened") return;
  tell(pushForRequestReopened(db, request, actor, { logger: log }), log, "request.reopened");
}

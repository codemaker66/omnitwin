import { and, eq, inArray } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import {
  isClientSideRole,
  PlatformRoleSchema,
  dayBoardRequestPath,
  summariseRequest,
  threadAudienceAdmits,
  type AudienceThread,
  type Thread,
  type VenueRequest,
} from "@omnitwin/types";
import { requests, spaces, users } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { keptUntilClosed, unattended } from "../db/connection-wait.js";
import { clipWords } from "../utils/clip-name.js";
import { maySeeEvent } from "./event-participation.js";
import { sendPush, type PushDeps, type PushSendRecord } from "./push.js";
import type { UnheardTold } from "./unheard-words.js";

// ---------------------------------------------------------------------------
// The three things a device is ever told (goal 19 S7, D8):
//   a request landed for you      everyone the request's audience names,
//                                 less whoever sent it in; and again when it
//                                 is reopened, less whoever reopened it
//   a request escalated to you    the duty admins the escalation reached
//   a reply to your request       the person who raised the request, when
//                                 someone else wrote; and whoever has the
//                                 request, when its client wrote, or
//                                 everyone it was asked of when nobody has
//                                 it in hand
// What a client wrote is on none of them: an alert can stand on a locked
// screen. It says who, and about which request; the words are on the page
// that it opens.
// Each is fire-and-forget at its call site: `tell(...)`. Nothing here
// changes a request, a message or a time; it only tells people. Nobody waits
// for it, so its waits for a database connection take the pool's own limit,
// not the request's that set it off (db/connection-wait.ts): a busy minute
// delays a push instead of dropping it, and a closing pool waits for it.
// ---------------------------------------------------------------------------

function roomWords(request: VenueRequest): string {
  return request.roomName ?? "a room";
}

/** `madeByUserId`: whoever sent it in, who is not told of it. That is the one
 *  who asked, unless somebody at the venue wrote it down for a client. */
export function pushForRequestLanded(
  db: Database,
  request: VenueRequest,
  deps: PushDeps = {},
  madeByUserId: string | null = request.requestedByUserId,
): Promise<readonly PushSendRecord[]> {
  return keptUntilClosed(unattended(() => requestLanded(db, request, madeByUserId, deps)));
}

/** Everyone the request was asked of as they stand now, less one person. */
async function audienceLess(db: Database, request: Pick<VenueRequest, "venueId" | "audienceRoles">, userId: string | null): Promise<readonly string[]> {
  const audience = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.venueId, request.venueId), inArray(users.role, [...request.audienceRoles])))
    .limit(200);
  return audience.map((person) => person.id).filter((id) => id !== userId);
}

async function requestLanded(db: Database, request: VenueRequest, madeByUserId: string | null, deps: PushDeps): Promise<readonly PushSendRecord[]> {
  const userIds = await audienceLess(db, request, madeByUserId);
  return sendPush(db, {
    venueId: request.venueId,
    userIds,
    event: "request.landed",
    title: summariseRequest({ kind: request.kind, quantity: request.quantity, roomName: request.roomName }),
    body: `${request.requestedByName} asked, ${roomWords(request)}.`,
    url: dayBoardRequestPath(request.id),
    tag: `request:${request.id}`,
    idempotencyKeyBase: `push:request.landed:${request.id}`,
  }, deps);
}

/** A reopened request is asked of the floor again, so it lands again: once per
 *  reopening, so the instant is part of the key. */
export function pushForRequestReopened(
  db: Database,
  request: VenueRequest,
  reopenedBy: { readonly id: string; readonly name: string },
  deps: PushDeps = {},
  /** What they wrote as they reopened it. */
  words: string | null = null,
): Promise<readonly PushSendRecord[]> {
  return keptUntilClosed(unattended(() => requestReopened(db, request, reopenedBy, words, deps)));
}

/** As much of what somebody wrote as a notice on a phone shows. */
function onAPhone(words: string): string {
  return clipWords(words, 140);
}

async function requestReopened(
  db: Database,
  request: VenueRequest,
  reopenedBy: { readonly id: string; readonly name: string },
  words: string | null,
  deps: PushDeps,
): Promise<readonly PushSendRecord[]> {
  const reopenedAt = request.reopenedAt ?? request.createdAt;
  const userIds = await audienceLess(db, request, reopenedBy.id);
  const again = (body: string, skipDeviceKinds: readonly PushDeviceKind[]): Promise<readonly PushSendRecord[]> => sendPush(db, {
    venueId: request.venueId,
    userIds,
    event: "request.landed",
    title: `Asked for again: ${summariseRequest({ kind: request.kind, quantity: request.quantity, roomName: request.roomName })}`,
    body,
    url: dayBoardRequestPath(request.id),
    tag: `request:${request.id}`,
    idempotencyKeyBase: `push:request.reopened:${request.id}:${String(Date.parse(reopenedAt))}`,
    skipDeviceKinds,
  }, deps);
  const plain = `${reopenedBy.name} reopened this, ${roomWords(request)}.`;
  if (words === null) return again(plain, []);
  // As for a reply, a wall in a corridor says that it was asked again, and
  // never in whose words (D11).
  return [...await again(onAPhone(`${reopenedBy.name}: ${words}`), ["wall"]), ...await again(plain, ["phone", "desk"])];
}

/** An escalation tells its duty admins once per escalation: a request can
 *  escalate unowned and later again, handed to a relief who never took it,
 *  so the claim instant is part of the key. A handover names the relief. */
export function pushForRequestEscalated(
  db: Database,
  request: VenueRequest,
  recipientUserIds: readonly string[],
  deps: PushDeps = {},
): Promise<readonly PushSendRecord[]> {
  return keptUntilClosed(unattended(() => requestEscalated(db, request, recipientUserIds, deps)));
}

async function requestEscalated(
  db: Database,
  request: VenueRequest,
  recipientUserIds: readonly string[],
  deps: PushDeps,
): Promise<readonly PushSendRecord[]> {
  const claimedAt = request.escalatedAt === null ? "unclaimed" : String(Date.parse(request.escalatedAt));
  const body = request.state === "handed-over"
    ? `${request.ownerName ?? "A colleague"} handed this to ${request.handoverToName ?? "a colleague"}, who has not taken it yet, ${roomWords(request)}.`
    : `Nobody has this, ${roomWords(request)}.`;
  return sendPush(db, {
    venueId: request.venueId,
    userIds: recipientUserIds,
    event: "request.escalated",
    title: `Still waiting: ${summariseRequest({ kind: request.kind, quantity: request.quantity, roomName: request.roomName })}`,
    body,
    url: dayBoardRequestPath(request.id),
    tag: `request:${request.id}`,
    idempotencyKeyBase: `push:request.escalated:${request.id}:${claimedAt}`,
  }, deps);
}

export interface ReplyContext {
  readonly requestId: string;
  readonly messageId: string;
  readonly authorUserId: string | null;
  readonly authorName: string;
  readonly body: string;
  /** The thread the reply was written on: its raiser is told only while it still admits them. */
  readonly thread: AudienceThread & { readonly eventId: string | null };
  /** A client's words about a request nobody has in hand: everyone it was asked
   *  of is told, once for the notice they have in the inbox. */
  readonly unheard?: UnheardTold | null;
}

/**
 * Whether a thread admits this person as they stand now. A device keeps its
 * push subscription when its person is moved to another venue or taken off
 * the floor, so a reply's words are held to the arbiter that would refuse
 * them the thread itself (threadAudienceAdmits), read at the moment of
 * sending, as pushForRequestLanded reads its audience.
 */
async function threadAdmitsNow(db: Database, userId: string, thread: ReplyContext["thread"]): Promise<boolean> {
  const [person] = await db
    .select({ role: users.role, venueId: users.venueId, platformRole: users.platformRole })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (person === undefined) return false;
  const platformRole = PlatformRoleSchema.safeParse(person.platformRole);
  const holdsEventLink = isClientSideRole(person.role) && thread.eventId !== null
    ? await maySeeEvent(db, userId, thread.eventId)
    : false;
  return threadAudienceAdmits(
    { role: person.role, venueId: person.venueId, platformRole: platformRole.success ? platformRole.data : "none" },
    thread,
    { holdsEventLink },
  );
}

/** A reply on a request's thread tells the person who raised it, when
 *  someone else wrote and the thread still admits them. The author is never
 *  told of their own words. Words of the client's tell whoever has the
 *  request, finished or not, and the relief it is being handed to: a request
 *  nobody has waits on the board and escalates as it is. Where nobody has it in
 *  hand any more, everyone it was asked of is told (services/unheard-words.ts). */
export function pushForReply(
  db: Database,
  reply: ReplyContext,
  deps: PushDeps = {},
): Promise<readonly PushSendRecord[]> {
  return keptUntilClosed(unattended(() => replied(db, reply, deps)));
}

async function replied(db: Database, reply: ReplyContext, deps: PushDeps): Promise<readonly PushSendRecord[]> {
  const [request] = await db
    .select({
      venueId: requests.venueId,
      requestedByUserId: requests.requestedByUserId,
      requestedByRole: requests.requestedByRole,
      ownerUserId: requests.ownerUserId,
      handoverToUserId: requests.handoverToUserId,
      eventId: requests.eventId,
    })
    .from(requests)
    .where(eq(requests.id, reply.requestId))
    .limit(1);
  if (request === undefined) return [];
  const board = dayBoardRequestPath(reply.requestId);
  // A client reads replies on their event's own page, the floor on its board.
  const raisedAt = request.eventId !== null && isClientSideRole(request.requestedByRole) ? `/events/${request.eventId}` : board;
  const told = new Map<string, string>();
  if (await isClients(db, reply.authorUserId)) {
    for (const userId of [request.ownerUserId, request.handoverToUserId]) if (userId !== null) told.set(userId, board);
  }
  if (request.requestedByUserId !== null) told.set(request.requestedByUserId, raisedAt);
  const records: PushSendRecord[] = [];
  for (const [userId, url] of told) {
    if (userId === reply.authorUserId || !(await threadAdmitsNow(db, userId, reply.thread))) continue;
    records.push(...await sendPush(db, {
      venueId: request.venueId,
      userIds: [userId],
      event: "request.replied",
      title: `${reply.authorName} replied`,
      body: onAPhone(reply.body),
      url,
      tag: `request:${reply.requestId}:reply`,
      idempotencyKeyBase: `push:request.replied:${reply.messageId}`,
      // The words of a reply are the floor's own; a wall display in a corridor
      // never shows them (D11), whoever is signed in on it.
      skipDeviceKinds: ["wall"],
    }, deps));
  }
  const unheard = reply.unheard ?? null;
  if (unheard === null || unheard.notificationIds.length === 0) return records;
  records.push(...await sendPush(db, {
    venueId: request.venueId,
    userIds: (await audienceLess(db, unheard.request, reply.authorUserId)).filter((userId) => !told.has(userId)),
    event: "request.replied",
    title: unheard.title,
    body: onAPhone(`${reply.authorName}: ${reply.body}`),
    url: board,
    tag: `request:${reply.requestId}:reply`,
    idempotencyKeyBase: `push:request.replied:${reply.messageId}`,
    skipDeviceKinds: ["wall"],
  }, deps));
  return records;
}

/** Whether this person writes from the client's side. */
async function isClients(db: Database, userId: string | null): Promise<boolean> {
  if (userId === null) return false;
  const [person] = await db.select({ role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  return person !== undefined && isClientSideRole(person.role);
}

/** A message that has just committed (never a replay) on a request's thread
 *  tells the person who raised the request, or who has it. Every door a
 *  message comes in by calls this: the REST routes and the socket's command
 *  path. */
export function tellOfMessage(
  db: Database,
  thread: Pick<Thread, "requestId" | "venueId" | "audience" | "subject" | "eventId">,
  message: { readonly id: string; readonly authorUserId: string | null; readonly authorName: string; readonly body: string },
  logger: FastifyBaseLogger | undefined,
  unheard: UnheardTold | null = null,
): void {
  if (thread.requestId === null) return;
  tell(pushForReply(db, {
    requestId: thread.requestId,
    messageId: message.id,
    authorUserId: message.authorUserId,
    authorName: message.authorName,
    body: message.body,
    thread,
    unheard,
  }, { logger }), logger, "request.replied");
}

/** Fire-and-forget at a call site: a push never fails what caused it. */
export function tell(work: Promise<unknown>, logger: FastifyBaseLogger | undefined, what: string): void {
  void work.catch((error: unknown) => {
    logger?.warn({ err: error, what }, "push.trigger_failed");
  });
}

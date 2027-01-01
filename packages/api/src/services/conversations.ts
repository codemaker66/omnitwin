import { and, asc, desc, eq, gt, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import {
  isClientSideRole,
  isOfficeRole,
  threadAudienceAdmits,
  type ConversationSnapshot,
  type CreateThread,
  type MarkReceipt,
  type Message,
  type MessageListQuery,
  type MessageReceipt,
  type SendMessage,
  type Thread,
  type ThreadAudience,
  type ThreadListQuery,
} from "@omnitwin/types";
import {
  bookings,
  configurations,
  eventConfigurationLinks,
  events,
  messageReceipts,
  messages,
  threads,
  users,
} from "../db/schema.js";
import type { Database } from "../db/client.js";
import { isPlatformAdmin, type JwtUser } from "../middleware/auth.js";
import { clipName } from "../utils/clip-name.js";
import { canManageVenue } from "../utils/query.js";
import { holdRequestEvent } from "./request-notices.js";
import { requestNobodyHas, tellOfUnheardWords, toldOf, unheardWordsFor, type RequestToldOf, type UnheardTold } from "./unheard-words.js";

// ---------------------------------------------------------------------------
// Conversations — the core (goal 19 S1; D4, D6, D11).
//
// Everything that decides anything lives here; the route files parse, call
// and shape a reply. The guarantees:
//
//   THE AUDIENCE IS FIXED AT CREATION and checked on every read and write by
//   threadAudienceAdmits, the one arbiter the hub's replay and the client
//   share. No function here writes the audience column after the insert.
//
//   A CLIENT IS ADMITTED BY THE LINK, NEVER BY THE ROLE. clientHoldsEventLink
//   is read against the rows on every call (client-event-schedule's rule: a
//   configuration they own, linked to the event). Revoking the link closes
//   the client's reads and writes the same instant because nothing caches it.
//
//   THE UNIQUE INDEX IS THE IDEMPOTENCY GUARD. A send carries ON CONFLICT DO
//   NOTHING against messages(thread_id, idempotency_key) and a losing writer
//   reads the winner's row back. Opening a thread is the same shape against
//   threads_one_per_subject: the slot's conversation exists once.
//
//   RECEIPTS ARE FACTS. "Delivered" is written when the recipient's screen
//   asks for what comes after the message, which only a screen that has it can
//   do; "read" and "acknowledged" when that screen said so. Nobody's tick is
//   ever assumed: an answer that was sent may never have arrived.
//
// Nothing here writes a booking, a layout or stock.
// ---------------------------------------------------------------------------

export type ConversationActor = Pick<JwtUser, "id" | "name" | "role" | "venueId" | "platformRole">;

export interface ConversationDeny {
  readonly ok: false;
  readonly status: number;
  readonly code: string;
  readonly error: string;
}

type ThreadRow = typeof threads.$inferSelect;
type MessageRow = typeof messages.$inferSelect;
/** The surface both a Database and a transaction expose. */
type Conn = Pick<Database, "select" | "insert" | "update" | "execute">;

const CLIENT_LINK_TYPES = ["source_configuration", "variant_configuration", "approved_snapshot_source"] as const;
const SYSTEM_AUTHOR_NAME = "Venviewer";
const SYSTEM_AUTHOR_ROLE = "system";
/** How many messages a client's poll may carry at once, and the most any page
 *  holds (MessageListQuerySchema). */
const SNAPSHOT_LIMIT = 200;

function deny(status: number, code: string, error: string): ConversationDeny {
  return { ok: false, status, code, error };
}

const FORBIDDEN = deny(403, "FORBIDDEN", "This conversation is not yours to read.");
const THREAD_NOT_FOUND = deny(404, "NOT_FOUND", "That conversation no longer exists.");
const MESSAGE_NOT_FOUND = deny(404, "NOT_FOUND", "That message no longer exists.");

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

export function serializeThread(row: ThreadRow): Thread {
  return {
    id: row.id,
    venueId: row.venueId,
    audience: row.audience,
    subject: row.subject,
    bookingId: row.bookingId,
    eventId: row.eventId,
    requestId: row.requestId,
    subjectUserId: row.subjectUserId,
    title: row.title,
    createdByUserId: row.createdByUserId,
    messageCount: row.messageCount,
    lastMessageAt: iso(row.lastMessageAt),
    lastCursor: row.lastCursor,
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeMessage(row: MessageRow, receipts: readonly MessageReceipt[]): Message {
  return {
    id: row.id,
    threadId: row.threadId,
    cursor: row.cursor,
    kind: row.kind,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    authorRole: row.authorRole,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    receipts: [...receipts],
  };
}

// ---------------------------------------------------------------------------
// The link, and who is admitted
// ---------------------------------------------------------------------------

/**
 * Whether this person holds a live link to the event: a configuration they
 * own and that still exists, linked to it, not a public preview, on an event
 * that still exists. The office revokes by deleting the plan, and the link
 * row outlives it, so the plan's own deletedAt is read here (goal 19 S4).
 * The same rows client-event-schedule reads; read every time, cached never.
 */
export async function clientHoldsEventLink(conn: Conn, userId: string, eventId: string): Promise<boolean> {
  const [link] = await conn
    .select({ id: eventConfigurationLinks.id })
    .from(eventConfigurationLinks)
    .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
    .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
    .where(and(eq(configurations.userId, userId), liveClientLink([eventId])))
    .limit(1);
  return link !== undefined;
}

/** The live links to any of these events, as `<event>:<person>`: what
 *  clientHoldsEventLink asks about one, for a whole list at once. */
export async function liveClientLinksOf(conn: Conn, eventIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (eventIds.length === 0) return new Set();
  const rows = await conn
    .select({ eventId: eventConfigurationLinks.eventId, userId: configurations.userId })
    .from(eventConfigurationLinks)
    .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
    .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
    .where(liveClientLink(eventIds));
  return new Set(rows.flatMap((row) => (row.userId === null ? [] : [`${row.eventId}:${row.userId}`])));
}

/** What makes a link to one of these events a live one, whoever's it is. */
function liveClientLink(eventIds: readonly string[]): SQL | undefined {
  return and(
    inArray(eventConfigurationLinks.eventId, [...new Set(eventIds)]),
    eq(configurations.isPublicPreview, false),
    isNull(configurations.deletedAt),
    inArray(eventConfigurationLinks.linkType, [...CLIENT_LINK_TYPES]),
    isNull(events.deletedAt),
  );
}

/** Everybody on the client's side who holds a live link to the event, by
 *  name: the same rows clientHoldsEventLink asks about one person. */
export async function clientsOfEvent(conn: Conn, eventId: string): Promise<readonly { readonly id: string; readonly name: string; readonly role: string }[]> {
  const rows = await conn
    .select({ id: users.id, name: users.name, role: users.role })
    .from(eventConfigurationLinks)
    .innerJoin(configurations, eq(configurations.id, eventConfigurationLinks.configurationId))
    .innerJoin(events, eq(events.id, eventConfigurationLinks.eventId))
    .innerJoin(users, eq(users.id, configurations.userId))
    .where(liveClientLink([eventId]))
    .orderBy(asc(users.name), asc(users.id));
  // One plan or several, each person once; and staff who own a plan on the
  // event are no client of it.
  const clients = new Map(rows.filter((row) => isClientSideRole(row.role)).map((row) => [row.id, row]));
  return [...clients.values()];
}

/** The audience decision for one thread, with the link proved for the
 *  client's side. Platform administrators pass, as everywhere. */
async function admits(conn: Conn, actor: ConversationActor, thread: ThreadRow): Promise<boolean> {
  if (isPlatformAdmin(actor)) return true;
  const holdsEventLink = isClientSideRole(actor.role) && thread.eventId !== null
    ? await clientHoldsEventLink(conn, actor.id, thread.eventId)
    : false;
  return threadAudienceAdmits(actor, thread, { holdsEventLink });
}

async function loadThread(conn: Conn, threadId: string): Promise<ThreadRow | null> {
  const [row] = await conn.select().from(threads).where(eq(threads.id, threadId)).limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Opening a thread
// ---------------------------------------------------------------------------

export interface OpenThreadOk {
  readonly ok: true;
  /** False when the thread already existed: the slot's conversation is one. */
  readonly created: boolean;
  readonly thread: Thread;
}

interface ThreadSeed {
  readonly venueId: string;
  readonly audience: ThreadAudience;
  readonly subject: ThreadRow["subject"];
  readonly bookingId: string | null;
  readonly eventId: string | null;
  readonly requestId: string | null;
  readonly title: string | null;
  readonly createdByUserId: string | null;
}

/** threads.title is varchar(160). A request's thread takes the request's
 *  summary, which holds its room's name (up to 200 characters): unclipped, a
 *  room longer than about 140 refused the request at its raise (22001; found
 *  under #495's review, LN2). */
export const THREAD_TITLE_MAX = 160;

/** Insert-or-read against threads_one_per_subject: the index decides. */
async function getOrCreateThread(conn: Conn, seed: ThreadSeed): Promise<{ created: boolean; row: ThreadRow }> {
  const inserted = await conn
    .insert(threads)
    .values({
      venueId: seed.venueId,
      audience: seed.audience,
      subject: seed.subject,
      bookingId: seed.bookingId,
      eventId: seed.eventId,
      requestId: seed.requestId,
      subjectUserId: null,
      title: seed.title === null ? null : clipName(seed.title, THREAD_TITLE_MAX),
      createdByUserId: seed.createdByUserId,
    })
    .onConflictDoNothing()
    .returning();
  const fresh = inserted[0];
  if (fresh !== undefined) return { created: true, row: fresh };

  const ref = seed.subject === "booking"
    ? eq(threads.bookingId, seed.bookingId ?? "")
    : seed.subject === "request"
      ? eq(threads.requestId, seed.requestId ?? "")
      : eq(threads.eventId, seed.eventId ?? "");
  const [existing] = await conn
    .select()
    .from(threads)
    .where(and(
      eq(threads.venueId, seed.venueId),
      eq(threads.audience, seed.audience),
      eq(threads.subject, seed.subject),
      ref,
    ))
    .limit(1);
  if (existing === undefined) throw new Error("thread vanished between insert and read");
  return { created: false, row: existing };
}

export async function openThreadCore(
  db: Database,
  actor: ConversationActor,
  venueId: string,
  input: CreateThread,
): Promise<OpenThreadOk | ConversationDeny> {
  if (!canManageVenue(actor, venueId)) return FORBIDDEN;
  if (input.audience === "client-facing" && !isOfficeRole(actor.role) && !isPlatformAdmin(actor)) {
    return deny(403, "FORBIDDEN", "Only the office opens a conversation the client can read.");
  }

  let seed: ThreadSeed;
  if (input.subject === "booking") {
    const [booking] = await db
      .select({ id: bookings.id, eventId: bookings.eventId })
      .from(bookings)
      .where(and(eq(bookings.id, input.bookingId), eq(bookings.venueId, venueId), isNull(bookings.deletedAt)))
      .limit(1);
    if (booking === undefined) return deny(400, "BOOKING_NOT_IN_VENUE", "That booking is not in this venue's diary.");
    seed = {
      venueId, audience: input.audience, subject: "booking",
      bookingId: booking.id, eventId: booking.eventId, requestId: null,
      title: input.title ?? null, createdByUserId: actor.id,
    };
  } else {
    const [event] = await db
      .select({ id: events.id })
      .from(events)
      .where(and(eq(events.id, input.eventId), eq(events.venueId, venueId), isNull(events.deletedAt)))
      .limit(1);
    if (event === undefined) return deny(400, "EVENT_NOT_IN_VENUE", "That event is not one of this venue's events.");
    seed = {
      venueId, audience: input.audience, subject: "event",
      bookingId: null, eventId: event.id, requestId: null,
      title: input.title ?? null, createdByUserId: actor.id,
    };
  }

  const { created, row } = await getOrCreateThread(db, seed);
  return { ok: true, created, thread: serializeThread(row) };
}

/** A request's thread, made inside the request's own transaction with its
 *  first message (the ask). Staff-private when the floor asked, client-facing
 *  when the client did. Returns the thread id for the request row. */
export async function createRequestThread(
  conn: Conn,
  seed: {
    readonly venueId: string;
    readonly audience: ThreadAudience;
    readonly requestId: string;
    readonly bookingId: string | null;
    readonly eventId: string | null;
    readonly title: string;
    readonly author: { readonly userId: string; readonly name: string; readonly role: string };
    readonly body: string;
    readonly idempotencyKey: string;
  },
): Promise<string> {
  const { row } = await getOrCreateThread(conn, {
    venueId: seed.venueId, audience: seed.audience, subject: "request",
    bookingId: seed.bookingId, eventId: seed.eventId, requestId: seed.requestId,
    title: seed.title, createdByUserId: seed.author.userId,
  });
  await appendMessage(conn, row, {
    kind: "request",
    authorUserId: seed.author.userId,
    authorName: seed.author.name,
    authorRole: seed.author.role,
    body: seed.body,
    idempotencyKey: seed.idempotencyKey,
  });
  return row.id;
}

// ---------------------------------------------------------------------------
// Reading threads
// ---------------------------------------------------------------------------

export async function listThreadsCore(
  db: Database,
  actor: ConversationActor,
  venueId: string,
  query: ThreadListQuery,
): Promise<readonly Thread[] | ConversationDeny> {
  if (!canManageVenue(actor, venueId)) return FORBIDDEN;
  const rows = await db
    .select()
    .from(threads)
    .where(and(
      eq(threads.venueId, venueId),
      query.bookingId === undefined ? undefined : eq(threads.bookingId, query.bookingId),
      query.eventId === undefined ? undefined : eq(threads.eventId, query.eventId),
      query.audience === undefined ? undefined : eq(threads.audience, query.audience),
    ))
    .orderBy(asc(threads.createdAt))
    .limit(200);
  // Staff hold no event link; the stored audience on each row decides.
  const admitted = rows.filter((row) => isPlatformAdmin(actor) || threadAudienceAdmits(actor, row, { holdsEventLink: false }));
  return admitted.map(serializeThread);
}

export async function readThreadCore(
  db: Database,
  actor: ConversationActor,
  threadId: string,
): Promise<Thread | ConversationDeny> {
  const row = await loadThread(db, threadId);
  if (row === null) return THREAD_NOT_FOUND;
  if (!(await admits(db, actor, row))) return FORBIDDEN;
  return serializeThread(row);
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

interface MessageSeed {
  readonly kind: MessageRow["kind"];
  readonly authorUserId: string | null;
  readonly authorName: string;
  readonly authorRole: string;
  readonly body: string;
  readonly idempotencyKey: string | null;
}

/** The key that orders one venue's messages: see appendMessage. */
export function conversationCursorLockKey(venueId: string): string {
  return `conversation-cursor:${venueId}`;
}

/** Insert one message and move the thread's counters, or read back the
 *  message the same key already made. Every caller is inside a transaction.
 *
 *  A message's cursor comes from a sequence, and a sequence hands out numbers
 *  in the order they are asked for, not the order they commit. Two sends in
 *  one venue could commit out of cursor order: a read between the commits
 *  saw the higher cursor and handed it out, and every read on from there
 *  (`after=<cursor>`) never fetched the lower one. So a venue's messages are
 *  written one at a time, from taking the cursor until commit, under a
 *  transaction-scoped lock: the messages any read can see are then always
 *  every one of the venue's messages up to some cursor, and no cursor a read
 *  hands out (a snapshot's, a replay's, a caught-up frame's) is passed by a
 *  message that commits later. Messages come at the pace people type; the
 *  wait is the length of one send's transaction. */
async function appendMessage(
  conn: Conn,
  thread: Pick<ThreadRow, "id" | "venueId">,
  seed: MessageSeed,
): Promise<{ replay: boolean; row: MessageRow }> {
  await conn.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${conversationCursorLockKey(thread.venueId)}, 0))`);
  const now = new Date();
  const inserted = await conn
    .insert(messages)
    .values({
      threadId: thread.id,
      venueId: thread.venueId,
      kind: seed.kind,
      authorUserId: seed.authorUserId,
      // Every message is written here: a name longer than the column is
      // kept to it, never refused.
      authorName: clipName(seed.authorName),
      authorRole: seed.authorRole,
      body: seed.body,
      idempotencyKey: seed.idempotencyKey,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning();
  const fresh = inserted[0];
  if (fresh !== undefined) {
    await conn
      .update(threads)
      .set({
        messageCount: sql`${threads.messageCount} + 1`,
        lastMessageAt: now,
        lastCursor: sql`GREATEST(${threads.lastCursor}, ${fresh.cursor})`,
        updatedAt: now,
      })
      .where(eq(threads.id, thread.id));
    return { replay: false, row: fresh };
  }
  if (seed.idempotencyKey === null) throw new Error("a message without a key cannot conflict");
  const [existing] = await conn
    .select()
    .from(messages)
    .where(and(eq(messages.threadId, thread.id), eq(messages.idempotencyKey, seed.idempotencyKey)))
    .limit(1);
  if (existing === undefined) throw new Error("message vanished between insert and read");
  return { replay: true, row: existing };
}

/** A step the system records in a request's thread ("Elaine has this"). */
export async function postSystemMessage(
  conn: Conn,
  threadId: string,
  body: string,
): Promise<Message | null> {
  const thread = await loadThread(conn, threadId);
  if (thread === null) return null;
  const { row } = await appendMessage(conn, thread, {
    kind: "system", authorUserId: null, authorName: SYSTEM_AUTHOR_NAME, authorRole: SYSTEM_AUTHOR_ROLE,
    body, idempotencyKey: null,
  });
  return serializeMessage(row, []);
}

/** A message, and its thread as the message left it. */
export interface MessageInThread {
  readonly thread: Thread;
  readonly message: Message;
}

/** The words somebody wrote as they took a step of a request ("Reopen this
 *  request"), kept in the step's own transaction: a message of theirs like any
 *  other, so that whoever reads the thread reads it as their words. */
export async function postStepWords(
  conn: Conn,
  threadId: string,
  author: Pick<ConversationActor, "id" | "name" | "role">,
  body: string,
  key: string | null,
): Promise<MessageInThread | null> {
  const thread = await loadThread(conn, threadId);
  if (thread === null) return null;
  const { row } = await appendMessage(conn, thread, {
    kind: "text", authorUserId: author.id, authorName: author.name, authorRole: author.role, body, idempotencyKey: key,
  });
  return { thread: serializeThread(await loadThread(conn, threadId) ?? thread), message: serializeMessage(row, []) };
}

export interface SendMessageOk extends MessageInThread {
  readonly ok: true;
  readonly replay: boolean;
  /** Whom the house tells of a client's words that nobody would hear; null
   *  where somebody has the request in hand, or it is about none. */
  readonly unheard: UnheardTold | null;
}

export async function sendMessageCore(
  db: Database,
  actor: ConversationActor,
  threadId: string,
  input: SendMessage,
): Promise<SendMessageOk | ConversationDeny> {
  const thread = await loadThread(db, threadId);
  if (thread === null) return THREAD_NOT_FOUND;
  if (!(await admits(db, actor, thread))) return FORBIDDEN;

  // The thread as the message leaves it, and a replay's receipts, are read on
  // the message's own connection before it commits. Read after, they could be
  // refused in a full pool: the message stood, the sender was told 503, and
  // their retry (the same key) was a replay, which is never announced, so the
  // other side was never told of the message.
  const sent = await db.transaction(async (tx) => {
    // A client's words about a request may have to be told in the inbox, which
    // takes the event: before the thread, as every other writer takes it.
    const ofRequest = isClientSideRole(actor.role) ? thread.requestId : null;
    if (ofRequest !== null) await holdRequestEvent(tx, thread.eventId);
    const appended = await appendMessage(tx, thread, {
      kind: "text", authorUserId: actor.id, authorName: actor.name, authorRole: actor.role,
      body: input.body, idempotencyKey: input.idempotencyKey,
    });
    const after = await loadThread(tx, threadId);
    const receipts = appended.replay ? (await receiptsFor(tx, [appended.row.id])).get(appended.row.id) ?? [] : [];
    const unheard = ofRequest === null || appended.replay ? null : await tellOfUnheardWords(tx, ofRequest, appended.row);
    return { ...appended, after, receipts, unheard };
  });
  return {
    ok: true,
    replay: sent.replay,
    thread: serializeThread(sent.after ?? thread),
    message: serializeMessage(sent.row, sent.receipts),
    unheard: sent.unheard,
  };
}

/** The receipts of these messages, named: what the author is shown. The first
 *  to read a message stands first, whenever it is asked. */
async function receiptsFor(conn: Conn, messageIds: readonly string[]): Promise<ReadonlyMap<string, readonly MessageReceipt[]>> {
  const map = new Map<string, MessageReceipt[]>();
  if (messageIds.length === 0) return map;
  const rows = await conn
    .select({ receipt: messageReceipts, name: users.name })
    .from(messageReceipts)
    .innerJoin(users, eq(users.id, messageReceipts.recipientUserId))
    .where(inArray(messageReceipts.messageId, [...messageIds]))
    .orderBy(asc(messageReceipts.readAt), asc(messageReceipts.deliveredAt), asc(messageReceipts.recipientUserId));
  for (const { receipt, name } of rows) {
    const list = map.get(receipt.messageId) ?? [];
    list.push({
      messageId: receipt.messageId,
      recipientUserId: receipt.recipientUserId,
      // An account's name may be longer than a receipt carries: one long
      // name must not refuse the author their own messages.
      recipientName: clipName(name),
      deliveredAt: receipt.deliveredAt.toISOString(),
      readAt: iso(receipt.readAt),
      acknowledgedAt: iso(receipt.acknowledgedAt),
    });
    map.set(receipt.messageId, list);
  }
  return map;
}

/** The fact of delivery: a screen that asks for what comes after a cursor has
 *  what these threads hold up to it. Sending an answer proves nothing, since it
 *  may be lost on the way, so a page is recorded by the ask that follows it.
 *
 *  `inThreads` names the threads the screen was shown. A cursor counts the
 *  whole venue's messages, so it is past many this person never saw. A screen
 *  asks onward page by page, so the newest page's worth passes none over.
 *
 *  Callers do this last: nothing they still have to read can then be refused
 *  after the write has committed. */
async function recordDelivered(conn: Conn, actor: ConversationActor, inThreads: SQL, after: number): Promise<void> {
  if (after === 0) return;
  const held = await conn
    .select({ id: messages.id, authorUserId: messages.authorUserId, receiptOf: messageReceipts.recipientUserId })
    .from(messages)
    .leftJoin(messageReceipts, and(eq(messageReceipts.messageId, messages.id), eq(messageReceipts.recipientUserId, actor.id)))
    .where(and(inThreads, lte(messages.cursor, after)))
    .orderBy(desc(messages.cursor))
    .limit(SNAPSHOT_LIMIT);
  const arrived = held.filter((row) => row.receiptOf === null && row.authorUserId !== actor.id);
  if (arrived.length === 0) return;
  await conn
    .insert(messageReceipts)
    .values(arrived.map((row) => ({ messageId: row.id, recipientUserId: actor.id })))
    .onConflictDoNothing();
}

async function presentMessages(conn: Conn, actor: ConversationActor, rows: readonly MessageRow[]): Promise<readonly Message[]> {
  const own = rows.filter((row) => row.authorUserId === actor.id).map((row) => row.id);
  const receipts = await receiptsFor(conn, own);
  return rows.map((row) => serializeMessage(row, receipts.get(row.id) ?? []));
}

export interface MessagePageOk {
  readonly ok: true;
  readonly thread: Thread;
  readonly messages: readonly Message[];
  /** The newest cursor on the page, or the `after` asked for. */
  readonly cursor: number;
}

export async function listMessagesCore(
  db: Database,
  actor: ConversationActor,
  threadId: string,
  query: MessageListQuery,
): Promise<MessagePageOk | ConversationDeny> {
  const thread = await loadThread(db, threadId);
  if (thread === null) return THREAD_NOT_FOUND;
  if (!(await admits(db, actor, thread))) return FORBIDDEN;

  const inThread = eq(messages.threadId, threadId);
  const rows = await db
    .select()
    .from(messages)
    .where(and(inThread, gt(messages.cursor, query.after)))
    .orderBy(asc(messages.cursor))
    .limit(query.limit);
  const page = await presentMessages(db, actor, rows);
  const last = rows[rows.length - 1];
  await recordDelivered(db, actor, inThread, query.after);
  return { ok: true, thread: serializeThread(thread), messages: page, cursor: last?.cursor ?? query.after };
}

export interface MarkReceiptOk {
  readonly ok: true;
  readonly receipt: MessageReceipt;
  /** The request whose client is heard with this tick: it stops waiting on
   *  every board. Null for any other. */
  readonly heard: RequestToldOf | null;
}

export async function markReceiptCore(
  db: Database,
  actor: ConversationActor,
  messageId: string,
  input: MarkReceipt,
): Promise<MarkReceiptOk | ConversationDeny> {
  const [found] = await db
    .select({ message: messages, thread: threads })
    .from(messages)
    .innerJoin(threads, eq(threads.id, messages.threadId))
    .where(eq(messages.id, messageId))
    .limit(1);
  if (found === undefined) return MESSAGE_NOT_FOUND;
  if (!(await admits(db, actor, found.thread))) return FORBIDDEN;
  if (found.message.authorUserId === actor.id) {
    return deny(409, "OWN_MESSAGE", "You wrote this; there is nothing to mark.");
  }

  // The newest of a client's unheard words: with it, they are all heard.
  const about = isClientSideRole(actor.role) || !isClientSideRole(found.message.authorRole) ? null : found.thread.requestId;
  const waited = about === null ? null : await requestNobodyHas(db, about);
  const lastUnheard = waited === null ? undefined : (await unheardWordsFor(db, [waited.id])).get(waited.id)?.messageId;

  const now = new Date();
  const [row] = await db
    .insert(messageReceipts)
    .values({
      messageId,
      recipientUserId: actor.id,
      deliveredAt: now,
      readAt: now,
      acknowledgedAt: input.mark === "acknowledged" ? now : null,
    })
    .onConflictDoUpdate({
      target: [messageReceipts.messageId, messageReceipts.recipientUserId],
      // A tick, once given, stays at its first instant.
      set: {
        readAt: sql`COALESCE(${messageReceipts.readAt}, ${now})`,
        acknowledgedAt: input.mark === "acknowledged"
          ? sql`COALESCE(${messageReceipts.acknowledgedAt}, ${now})`
          : messageReceipts.acknowledgedAt,
      },
    })
    .returning();
  if (row === undefined) return MESSAGE_NOT_FOUND;
  return {
    ok: true,
    receipt: {
      messageId: row.messageId,
      recipientUserId: row.recipientUserId,
      recipientName: clipName(actor.name),
      deliveredAt: row.deliveredAt.toISOString(),
      readAt: iso(row.readAt),
      acknowledgedAt: iso(row.acknowledgedAt),
    },
    heard: waited !== null && lastUnheard === messageId ? toldOf(waited) : null,
  };
}

// ---------------------------------------------------------------------------
// The client's side: one event, its client-facing threads, from a cursor
// ---------------------------------------------------------------------------

async function clientEvent(
  db: Database,
  actor: ConversationActor,
  eventId: string,
): Promise<{ venueId: string } | ConversationDeny> {
  const [event] = await db
    .select({ id: events.id, venueId: events.venueId })
    .from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt)))
    .limit(1);
  if (event === undefined) return deny(404, "NOT_FOUND", "That event no longer exists.");
  if (isPlatformAdmin(actor) || (isOfficeRole(actor.role) && actor.venueId === event.venueId)) return { venueId: event.venueId };
  if (isClientSideRole(actor.role) && await clientHoldsEventLink(db, actor.id, eventId)) return { venueId: event.venueId };
  return FORBIDDEN;
}

export async function clientConversationSnapshot(
  db: Database,
  actor: ConversationActor,
  eventId: string,
  after: number,
): Promise<ConversationSnapshot | ConversationDeny> {
  const event = await clientEvent(db, actor, eventId);
  if ("ok" in event) return event;

  // The messages and the threads they are on are read in one statement
  // (supplier-requests-5): read apart, a thread opened between the two reads
  // could hold a message the cursor handed out had already passed.
  const eventThreads = and(eq(threads.venueId, event.venueId), eq(threads.eventId, eventId), eq(threads.audience, "client-facing"));
  const inEventThreads = inArray(messages.threadId, db.select({ id: threads.id }).from(threads).where(eventThreads));
  const rows = await db
    .select()
    .from(messages)
    .where(and(inEventThreads, gt(messages.cursor, after)))
    .orderBy(asc(messages.cursor))
    .limit(SNAPSHOT_LIMIT);
  const listed = await db.select().from(threads).where(eventThreads).orderBy(asc(threads.createdAt)).limit(100);
  // Past the first hundred threads, a message still comes with its thread.
  const listedIds = new Set(listed.map((row) => row.id));
  const unlisted = [...new Set(rows.map((row) => row.threadId))].filter((id) => !listedIds.has(id));
  const threadRows = unlisted.length === 0 ? listed : [...listed, ...await db.select().from(threads).where(inArray(threads.id, unlisted))];
  const page = await presentMessages(db, actor, rows);
  const last = rows[rows.length - 1];
  // Only what this page is shown: the floor's own notes are behind its cursor too.
  await recordDelivered(db, actor, inEventThreads, after);
  return {
    eventId,
    threads: threadRows.map(serializeThread),
    messages: [...page],
    cursor: last?.cursor ?? after,
    serverNowMs: Date.now(),
  };
}

/** The client writes into the event's own client-facing thread, which is
 *  opened on first use. Staff may use the same door for the same thread. */
export async function sendClientMessageCore(
  db: Database,
  actor: ConversationActor,
  eventId: string,
  input: SendMessage,
): Promise<SendMessageOk | ConversationDeny> {
  const event = await clientEvent(db, actor, eventId);
  if ("ok" in event) return event;
  const { row } = await getOrCreateThread(db, {
    venueId: event.venueId, audience: "client-facing", subject: "event",
    bookingId: null, eventId, requestId: null, title: null, createdByUserId: actor.id,
  });
  return sendMessageCore(db, actor, row.id, input);
}

import { and, asc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
import { dayBoardRequestPath, summariseRequest, type UnheardWords, type VenueRequest } from "@omnitwin/types";
import { eventPlanNotifications, messages, requests, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { clipName, clipWords } from "../utils/clip-name.js";
import { outerColumn } from "../utils/outer-column.js";
import { CLIENT_SIDE_ROLES, REQUEST_HANDLER_ROLES } from "../utils/query.js";
import { NOTIFICATION_TITLE_MAX, insertNotifications } from "./request-notices.js";

// ---------------------------------------------------------------------------
// What a client writes under a request that nobody at the venue has in hand
// (T-1117): one that is finished, or whose holder is no longer on the venue's
// team. An open request that somebody has tells that person; one that nobody
// has taken waits on the board and escalates. These did neither, so they are
// put in the venue's inbox as a reopening is, stand on the board with the
// request they are about, and count among what waits, until somebody of the
// venue has opened the conversation. The request itself takes no step: whether
// to open it again is for whoever reads them.
//
// OPENED is a fact of the thread, never a tick of its own: somebody who is not
// this event's client marked the message, or a later one, as read, or wrote
// after it. Somebody who read it and has left the team since did read it. A
// client of the event is whoever the venue let in to it, also once taken off,
// or whoever wrote here as one: an erasure takes the first away.
//
// The rules are SQL about the row of `requests` in the query around them, so
// that the list, the count and the notice cannot disagree.
// ---------------------------------------------------------------------------

type Conn = Pick<Database, "select" | "insert">;

function anyOf(roles: ReadonlySet<string>): SQL {
  return sql`(${sql.join([...roles].map((role) => sql`${role}`), sql`, `)})`;
}

/** The request is finished, or nobody on the venue's team as it stands now has
 *  it, though somebody once took it. */
function nobodyHasIt(): SQL {
  const state = outerColumn(requests.state);
  return sql`(${state} = 'resolved' or (${state} in ('accepted', 'underway', 'handed-over') and not exists (
    select 1 from users as holder
    where holder.venue_id = ${outerColumn(requests.venueId)} and holder.role in ${anyOf(REQUEST_HANDLER_ROLES)}
      and (holder.id = ${outerColumn(requests.ownerUserId)}
        or (${state} = 'handed-over' and holder.id = ${outerColumn(requests.handoverToUserId)}))
  )))`;
}

/** The message named `word` is one of the client's, written since the request
 *  was finished, that nobody of the venue has opened. */
function unheard(word: SQL): SQL {
  return sql`(${word}.kind = 'text' and ${word}.author_role in ${anyOf(CLIENT_SIDE_ROLES)}
    and (${outerColumn(requests.state)} <> 'resolved' or ${word}.created_at > ${outerColumn(requests.resolvedAt)})
    and not exists (
      select 1 from messages as later
      where later.thread_id = ${word}.thread_id and later.cursor >= ${word}.cursor and (
        (later.kind = 'text' and later.author_role not in ${anyOf(CLIENT_SIDE_ROLES)})
        or exists (
          select 1 from message_receipts as seen inner join users as reader on reader.id = seen.recipient_user_id
          where seen.message_id = later.id and seen.read_at is not null
            and not (reader.platform_role = 'admin' and reader.venue_id is distinct from later.venue_id)
            and not (reader.role in ${anyOf(CLIENT_SIDE_ROLES)} and (
              exists (select 1 from event_participants as let_in where let_in.event_id = ${outerColumn(requests.eventId)} and let_in.user_id = reader.id)
              or exists (select 1 from messages as own where own.thread_id = later.thread_id and own.author_user_id = reader.id and own.author_role in ${anyOf(CLIENT_SIDE_ROLES)})))
        )
      )
    ))`;
}

/** Whether the request of the row has any such words. */
export function hasUnheardWords(): SQL {
  return sql`(${nobodyHasIt()} and exists (
    select 1 from messages as word where word.thread_id = ${outerColumn(requests.threadId)} and ${unheard(sql.raw("word"))}))`;
}

/** Everything unheard is given, up to this many characters of it. */
const WORDS_MAX = 600;

/** The words themselves, by request: only for those that have any. */
export async function unheardWordsFor(conn: Pick<Database, "select">, requestIds: readonly string[]): Promise<ReadonlyMap<string, UnheardWords>> {
  const found = new Map<string, UnheardWords>();
  if (requestIds.length === 0) return found;
  const rows = await conn
    .select({ requestId: requests.id, messageId: messages.id, by: messages.authorName, at: messages.createdAt, body: messages.body })
    .from(requests)
    .innerJoin(messages, eq(messages.threadId, requests.threadId))
    .where(and(inArray(requests.id, [...requestIds]), nobodyHasIt(), unheard(sql.raw("messages"))))
    .orderBy(asc(messages.cursor));
  for (const row of rows) {
    const before = found.get(row.requestId);
    found.set(row.requestId, {
      // The newest: whoever has read it has read them all.
      messageId: row.messageId,
      by: before === undefined || before.by.split(", ").includes(row.by) ? before?.by ?? row.by : clipName(`${before.by}, ${row.by}`),
      at: before?.at ?? row.at.toISOString(),
      count: (before?.count ?? 0) + 1,
      words: before === undefined ? row.body : `${before.words}\n${row.body}`,
    });
  }
  for (const [id, said] of found) found.set(id, { ...said, words: clipWords(said.words, WORDS_MAX) });
  return found;
}

/** What the house is told of a request without it having taken a step. */
export type RequestToldOf = Pick<VenueRequest, "id" | "venueId" | "bookingId" | "roomId" | "roomName" | "state" | "urgency" | "audienceRoles">;

export interface UnheardTold {
  readonly request: RequestToldOf;
  /** What the notice is called, in the inbox and on a phone. */
  readonly title: string;
  /** Who wrote, and why everyone is told: the inbox says it before the words, and an alert says it without them. */
  readonly why: string;
  /** The inbox rows; none for a message that follows close on another. */
  readonly notificationIds: readonly string[];
}

/** The request, if nobody at the venue has it in hand; else null. */
export async function requestNobodyHas(conn: Pick<Database, "select">, requestId: string): Promise<(typeof requests.$inferSelect & { readonly roomName: string | null }) | null> {
  const [row] = await conn
    .select({ request: requests, roomName: spaces.name })
    .from(requests)
    .leftJoin(spaces, eq(spaces.id, requests.roomId))
    .where(and(eq(requests.id, requestId), nobodyHasIt()))
    .limit(1);
  return row === undefined ? null : { ...row.request, roomName: row.roomName };
}

export function toldOf(row: typeof requests.$inferSelect & { readonly roomName: string | null }): RequestToldOf {
  const { id, venueId, bookingId, roomId, roomName, state, urgency } = row;
  return { id, venueId, bookingId, roomId, roomName, state, urgency, audienceRoles: [...row.audienceRoles] as VenueRequest["audienceRoles"] };
}

/** Five messages in a minute are not five bells: words that follow others
 *  nobody has opened yet ring again only once this long has passed. */
const RINGS_AGAIN_AFTER = sql`interval '10 minutes'`;

/** A client's message has just been written, in this transaction: if nobody at
 *  the venue has its request in hand, everyone it was asked of finds it in the
 *  inbox. Null when somebody has it, and is told in person. The caller holds
 *  the request's event (holdRequestEvent). */
export async function tellOfUnheardWords(
  tx: Conn,
  requestId: string,
  message: { readonly authorName: string; readonly body: string },
): Promise<UnheardTold | null> {
  const row = await requestNobodyHas(tx, requestId);
  if (row === null) return null;
  const request = toldOf(row);
  const title = clipName(`A client wrote: ${summariseRequest(row)}`, NOTIFICATION_TITLE_MAX);
  const why = row.state === "resolved"
    ? `${message.authorName} wrote after this was finished`
    : `${message.authorName} wrote, and ${row.ownerName ?? "whoever had this"} is no longer on the team`;
  if (((await unheardWordsFor(tx, [requestId])).get(requestId)?.count ?? 0) > 1) {
    const [rang] = await tx
      .select({ id: eventPlanNotifications.id })
      .from(eventPlanNotifications)
      .where(and(
        eq(eventPlanNotifications.venueId, row.venueId),
        eq(eventPlanNotifications.actionPath, dayBoardRequestPath(requestId)),
        eq(eventPlanNotifications.title, title),
        gte(eventPlanNotifications.createdAt, sql`now() - ${RINGS_AGAIN_AFTER}`),
      ))
      .limit(1);
    if (rang !== undefined) return { request, title, why, notificationIds: [] };
  }
  const notificationIds = await insertNotifications(tx, row.audienceRoles.map((role) => ({
    requestId,
    venueId: row.venueId,
    eventId: row.eventId,
    audienceRole: role as typeof eventPlanNotifications.$inferInsert["audienceRole"],
    recipientUserId: null,
    title,
    body: `${why}: ${message.body}`,
    severity: row.urgency === "now" ? "urgent" as const : "attention" as const,
  })));
  return { request, title, why, notificationIds };
}

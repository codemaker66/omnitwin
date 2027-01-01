import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { FirstResponseChannelSchema, type DecisionEmail, type SentEmail } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { emailSends, enquiries, enquiryReplies, enquiryStatusHistory, generalAuditLog, spaces, users, venues } from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { outerColumn } from "../utils/outer-column.js";
import { isVenueCommercialMember } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { bookedEmail } from "./booked-email.js";
import { BOOKED_KEY, bookedLetter, bookedLettersGone, bookedNotGone, confirmedRooms, nobodysRooms, roomsStand, saysBooked, type BookedRoom } from "./booked-letter.js";
import { ONCE_QUIET_SECONDS, sendEmail, type EmailTransaction, type OnceOnlySend } from "./email.js";
import { NOT_BEGUN, emailStanding, readEmails, recordNotPrepared, waitedFor } from "./email-standing.js";
import { enquiryApproved, enquiryRejected } from "./email-templates.js";
import { enquiryAddress } from "./enquiry-contact.js";
import { proposalsSentFor, stampFirstResponse } from "./enquiry-funnel.js";
import { zoneOfVenue } from "./proposal-days.js";

// ---------------------------------------------------------------------------
// The email that tells a client what the venue decided (T-1025).
//
// The decision is one thing and its email another. The decision is written
// first and stands whatever becomes of the email; the email is its client's
// first reply only once it has gone, and until then the desk says that it has
// not. "Send it again" sends the same decision's email, under the same key, and
// never makes the decision a second time. A decision taken back and made again
// is another decision, with an email and a key of its own; the same decision
// pressed again, or put away and brought back, is not.
//
// Until it has gone, its client may have been told another way: by telephone,
// in a letter from the desk, by a proposal. That is read from what is recorded
// after the decision, never from an answer they were given before it.
//
// An approved client with a confirmed booking is told that they are booked: the
// room, the day and the hours (booked-email.tsx). Where confirming it was the
// decision (booked-client.ts), that is the decision's own email. Where they had
// been told of the approval before, it goes under the booking's key
// (booked-letter.ts), and is then the one that everything here speaks of.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

export type Decision = "approved" | "rejected";
const DECISIONS: readonly string[] = ["approved", "rejected"] satisfies readonly Decision[];
const isDecision = (status: string | null | undefined): status is Decision => DECISIONS.includes(status ?? "");

/** What each decision's email is, as its key names it (email-venue.ts reads the venue from it). */
const KEY_OF = { approved: "enquiry-approved:", rejected: "enquiry-rejected:" } as const satisfies Record<Decision, string>;

/**
 * The moves by which an enquiry came to be so decided, as rows of `at`: the
 * first, and each one after the decision had been taken back. One that found it
 * so decided, or put away as that, is the same decision pressed again.
 */
const timesDecided = (enquiryId: SQL, decision: SQL): SQL => sql`SELECT made.created_at AS at FROM ${enquiryStatusHistory} made
  WHERE made.enquiry_id = ${enquiryId} AND made.to_status = ${decision} AND made.to_status IS DISTINCT FROM (
    CASE made.from_status WHEN 'archived' THEN (SELECT away.from_status FROM ${enquiryStatusHistory} away
      WHERE away.enquiry_id = made.enquiry_id AND away.to_status = 'archived' AND away.from_status <> 'archived' AND away.created_at <= made.created_at
      ORDER BY away.created_at DESC LIMIT 1) ELSE made.from_status END)`;

/** The key of the email of a first decision: its enquiry. */
const firstEmailKey = (enquiryId: SQL, decision: SQL): SQL<string> => sql<string>`CASE ${decision} WHEN 'approved' THEN ${KEY_OF.approved}::text ELSE ${KEY_OF.rejected}::text END || ${enquiryId}::text`;

/** When an enquiry was last so decided; null where that was never written down. */
const lastDecided = (enquiryId: SQL, decision: SQL): SQL => sql`(SELECT max(times.at) FROM (${timesDecided(enquiryId, decision)}) AS times)`;

/** The newest letter of a booking confirmed since it was so decided, where it is approved (bookedLetter). */
const bookedSince = (column: "idempotency_key" | "created_at", enquiryId: SQL, decision: SQL): SQL =>
  sql`CASE WHEN ${decision} = 'approved' THEN ${bookedLetter(column, enquiryId, lastDecided(enquiryId, decision))} END`;

/** The key of a decision's own email: its enquiry, and which time it was so decided where that was not the first. */
const ordinaryKey = (enquiryId: SQL, decision: SQL): SQL<string> => sql<string>`${firstEmailKey(enquiryId, decision)} || (
  SELECT CASE WHEN count(*) > 1 THEN ':' || count(*)::text ELSE '' END FROM (${timesDecided(enquiryId, decision)}) AS times)`;

/** The key the email that tells of a decision goes under: that of the letter of a booking confirmed since, else the decision's own. */
const decisionEmailKey = (enquiryId: SQL, decision: SQL): SQL<string> => sql<string>`coalesce(${bookedSince("idempotency_key", enquiryId, decision)}, ${ordinaryKey(enquiryId, decision)})`;

async function readKey(db: Reader, key: SQL<string>): Promise<string> {
  const [row] = await db.select({ key }).from(sql`(SELECT 1) AS one`);
  if (row === undefined) throw new Error("A decision's email key returned no row");
  return row.key;
}

/** The key of the email that tells of the decision an enquiry stands at. */
export function decisionKeyOf(db: Reader, enquiryId: string, decision: Decision): Promise<string> {
  return readKey(db, decisionEmailKey(sql`${enquiryId}::uuid`, sql`${decision}::text`));
}

/** The key of the decision's own email, whatever was confirmed since. */
export function ordinaryKeyOf(db: Reader, enquiryId: string, decision: Decision): Promise<string> {
  return readKey(db, ordinaryKey(sql`${enquiryId}::uuid`, sql`${decision}::text`));
}

/** What the email is written from, and whose decision it tells. */
export interface DecisionToTell {
  readonly enquiry: Pick<typeof enquiries.$inferSelect, "id" | "venueId" | "spaceId" | "roomChosen" | "configurationId" | "preferredDate" | "eventId" | "eventType" | "name">;
  readonly decision: Decision;
  readonly to: string;
  /** The words a refusal carries to the client. */
  readonly note: string | null;
  /** The member of the venue's team who decided; null for anybody else. */
  readonly byUserId: string | null;
}

/**
 * Writes the decision's email and hands it over, once. It never throws: the
 * decision is recorded and is what its request was for, so an email that cannot
 * be prepared is logged, reported, and recorded as one that did not go.
 */
export async function tellDecision(db: Database, log: FastifyBaseLogger, told: DecisionToTell): Promise<void> {
  const { enquiry, decision, to } = told;
  let key: string | null = null;
  let booked: readonly BookedRoom[] = [];
  const once: OnceOnlySend = {
    // A booking confirmed since has a letter of its own, which says all that this one would.
    stillThere: async (tx) => await decisionStands(tx, enquiry.id, decision) && await roomsStand(tx, booked)
      && (key === null || await decisionKeyOf(tx, enquiry.id, decision) === key),
    // The venue has answered now, and by its team where one of them decided.
    whenSent: async (tx) => {
      await stampFirstResponse(tx, { enquiryId: enquiry.id, venueId: enquiry.venueId, at: "now", byUserId: told.byUserId, channel: "decision" });
    },
  };
  try {
    key = await decisionKeyOf(db, enquiry.id, decision);
    if (decision === "approved") booked = await confirmedRooms(db, enquiry, new Date());
    // The booking it was for was called off, or is over, since: whoever was to hear that they are booked is not sent another email in its place.
    if (booked.length === 0 && (key.startsWith(BOOKED_KEY) || saysBooked((await readEmails(db, [key])).get(key)?.subject))) return;
    const written = await writeDecision(db, told, booked);
    await sendEmail({ to, ...written }, { db, idempotencyKey: key, logger: log, once });
  } catch (err) {
    // The request is answered as a success, so the error normaliser never sees this: reported and logged here.
    reportFailureAfterWrite(log, err, {
      event: "enquiry.decision_email_failed",
      message: "enquiry decision recorded but its email to the guest could not be prepared",
      fields: { enquiryId: enquiry.id, venueId: enquiry.venueId, status: decision },
      tags: {
        "enquiry.event": "enquiry.decision_email_failed", "enquiry.id": enquiry.id, "enquiry.venue": enquiry.venueId,
        "enquiry.status": decision,
      },
    });
    // Without a key nothing could be read or written: it is read later as an email nothing is recorded of.
    if (key === null) return;
    try {
      await recordNotPrepared(db, { key, to }, once.stillThere);
    } catch (unrecorded) {
      // Read later as an email nothing is known to have been done with, which is said not to have gone.
      log.warn({ event: "enquiry.decision_email_unrecorded", enquiryId: enquiry.id, err: unrecorded }, "enquiry.decision_email_unrecorded");
    }
  }
}

async function writeDecision(db: Database, { enquiry, decision, note }: DecisionToTell, booked: readonly BookedRoom[]): Promise<{ readonly subject: string; readonly html: string }> {
  // A guest who named no room is never told they asked for the room the
  // enquiry is filed under; nor for a room that can no longer be read.
  const [space] = enquiry.roomChosen
    ? await db.select({ name: spaces.name }).from(spaces).where(eq(spaces.id, enquiry.spaceId)).limit(1)
    : [];
  const [venue] = await db.select({ name: venues.name }).from(venues).where(eq(venues.id, enquiry.venueId)).limit(1);
  const about = { venueName: venue?.name ?? "Unknown venue", roomName: space?.name ?? null, eventDate: enquiry.preferredDate };
  if (decision === "rejected") return enquiryRejected({ ...about, note });
  const configUrl = enquiry.configurationId === null ? null
    : `${process.env["FRONTEND_URL"] ?? "http://localhost:5173"}/plan/${enquiry.configurationId}`;
  if (booked.length > 0) {
    return bookedEmail({
      venueName: about.venueName, clientName: enquiry.name, eventType: enquiry.eventType, timeZone: await zoneOfVenue(db, enquiry.venueId), rooms: booked, configUrl,
    });
  }
  return enquiryApproved({ ...about, configUrl });
}

/** Whether the enquiry is still there and still decided so: a decision taken
 *  back meanwhile is never emailed. Held until the transaction ends, so that no
 *  erasure passes it. */
async function decisionStands(tx: EmailTransaction, enquiryId: string, decision: Decision): Promise<boolean> {
  const [row] = await tx.select({ state: enquiries.state }).from(enquiries).where(eq(enquiries.id, enquiryId)).limit(1).for("key share");
  return row !== undefined && (row.state === decision || row.state === "archived");
}

type EnquiryDecided = typeof enquiries.$inferSelect;

/** A decision told, as far as it is known when the answer has to go. */
export interface DecisionTold {
  readonly email: SentEmail;
  /** The email says that they are booked. */
  readonly booked: boolean;
  /** The enquiry as it stands with its email gone; null while that is not yet so, or cannot be read. */
  readonly enquiry: EnquiryDecided | null;
}

/**
 * Tells a decision beside the request (db/connection-wait.ts): a busy minute
 * delays the email rather than dropping it. The answer waits `waitMs` for it at
 * most, and an email still on its way by then is said to be.
 */
export async function tellDecisionBeside(db: Database, log: FastifyBaseLogger, told: DecisionToTell, waitMs: number): Promise<DecisionTold> {
  let known: DecisionTold = { email: { state: "going", sentAt: null, why: null, canSendAgain: false }, booked: false, enquiry: null };
  await waitedFor(waitMs, besideTheRequest(async () => {
    await tellDecision(db, log, told);
    try {
      const key = await decisionKeyOf(db, told.enquiry.id, told.decision);
      const record = (await readEmails(db, [key])).get(key);
      known = { email: emailStanding(record, false), booked: saysBooked(record?.subject), enquiry: await enquiryDecided(db, told.enquiry.id) ?? null };
    } catch (err) {
      known = { email: { state: "unknown", sentAt: null, why: null, canSendAgain: false }, booked: false, enquiry: null };
      log.warn({ event: "enquiry.decision_email_unread", enquiryId: told.enquiry.id, err }, "enquiry.decision_email_unread");
    }
  }));
  return known;
}

/**
 * How an enquiry's client was told after it was decided, other than by the
 * decision's own email, as rows of `at`, `channel` and `by_user_id`: its first
 * reply, every reply reported by hand (the enquiry keeps only the earliest, and
 * the audit log each one) but one that a later report put right by taking its
 * place as the first, a letter from the desk that went, one that said they are
 * booked, whatever has become of the booking, and a proposal sent. A
 * first reply recorded as "decision" is that email itself, or was
 * stamped at the press before anybody knew whether it went, so it tells
 * nothing here. A decision never written down is counted from the arrival, and
 * what was said before a booking was confirmed did not say that it is.
 */
function toldSinceDecided(enquiryId: SQL, venueId: SQL, decision: SQL): SQL {
  return sql`SELECT since.at, since.channel, since.by_user_id FROM (
      SELECT answered.first_response_at AS at, answered.first_response_channel::text AS channel, answered.first_response_by AS by_user_id
      FROM ${enquiries} answered WHERE answered.id = ${enquiryId} AND answered.first_response_channel <> 'decision'
      UNION ALL
      SELECT coalesce((report.metadata ->> 'respondedAt')::timestamptz, report.created_at), report.metadata ->> 'channel', (report.metadata ->> 'respondedBy')::uuid
      FROM ${generalAuditLog} report
      WHERE report.target_type = 'enquiry' AND report.target_id = ${enquiryId}::text AND report.action = 'enquiry.first_response_reported'
        AND NOT EXISTS (SELECT 1 FROM ${generalAuditLog} righted
          WHERE righted.target_type = report.target_type AND righted.target_id = report.target_id AND righted.action = report.action
            AND righted.metadata ->> 'changed' = 'true'
            AND (righted.metadata #>> '{previous,recordedAt}')::timestamptz = date_trunc('milliseconds', report.created_at))
      UNION ALL
      SELECT gone.sent_at, 'email', letter.sent_by_user_id
      FROM ${enquiryReplies} letter
      JOIN ${emailSends} gone ON gone.idempotency_key = 'enquiry-reply:' || letter.enquiry_id::text || ':' || letter.id::text
      WHERE letter.enquiry_id = ${enquiryId} AND gone.status IN ('sent', 'complained')
      UNION ALL
      SELECT gone.sent_at, 'email', NULL::uuid FROM (${bookedLettersGone(enquiryId)}) gone
      UNION ALL
      SELECT offer.at, 'proposal', offer.by_user_id FROM (${proposalsSentFor(enquiryId, venueId)}) offer
    ) since
    WHERE since.at >= coalesce(${bookedSince("created_at", enquiryId, decision)}, ${lastDecided(enquiryId, decision)}, (SELECT arrived.created_at FROM ${enquiries} arrived WHERE arrived.id = ${enquiryId}))`;
}

/**
 * The condition, on `enquiries`, that one was decided and its client has not
 * been told: the decision's email is recorded as one that did not go, or that
 * nobody can tell of, or nothing at all is recorded of it a while after the
 * decision (the API stopped between the two, or could not write it down), and
 * nobody has told them another way since. An answer they had before the
 * decision does not count. One that nobody was written to about (no address)
 * is not among them.
 */
export function decidedButUntold(): SQL | undefined {
  const [id, venueId, decision] = [outerColumn(enquiries.id), outerColumn(enquiries.venueId), outerColumn(enquiries.state)] as const;
  const aWhileAgo = sql`now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`;
  const itsEmail = sql`SELECT 1 FROM ${emailSends} told WHERE told.idempotency_key = ${decisionEmailKey(id, decision)}`;
  return and(
    inArray(enquiries.state, [...DECISIONS]),
    or(
      sql`EXISTS (${itsEmail}
        AND ((told.status IN ('failed', 'dev_mode', 'not_sent') AND (told.last_error IS DISTINCT FROM ${NOT_BEGUN} OR told.updated_at < ${aWhileAgo}))
          OR (told.status = 'pending' AND (told.last_error IS NOT NULL OR told.updated_at < ${aWhileAgo}))))`,
      and(
        sql`NOT EXISTS (${itsEmail})`,
        // Somebody to write to, as enquiryAddress reads it.
        sql`concat(${enquiries.guestEmail}, ${enquiries.email}) ~ '[^[:space:]]'`,
        sql`${lastDecided(id, decision)} < ${aWhileAgo}`,
        // Nobody wrote the sample enquiries of a venue's demonstration, so nobody waits to be told.
        isNull(enquiries.fixtureSource),
      ),
    ),
    sql`NOT EXISTS (${toldSinceDecided(id, venueId, decision)})`,
  );
}

/**
 * The decided enquiries of a venue whose client has not been told, by id
 * (`decidedButUntold`). The open question goes first, as one join: which of
 * them have no email that went under their first key, or were so decided more
 * than once; and with them those with a letter of a booking that has not gone.
 * Only of those few is the rest asked, enquiry by enquiry.
 */
export async function untoldEnquiries(conn: Pick<Database, "select">, venueId: string): Promise<string[]> {
  const [id, decision] = [outerColumn(enquiries.id), outerColumn(enquiries.state)] as const;
  const open = await conn.select({ id: enquiries.id }).from(enquiries)
    .leftJoin(enquiryStatusHistory, and(eq(enquiryStatusHistory.enquiryId, enquiries.id), eq(enquiryStatusHistory.toStatus, enquiries.state)))
    .leftJoin(emailSends, and(eq(emailSends.idempotencyKey, firstEmailKey(id, decision)), inArray(emailSends.status, ["sent", "complained"])))
    .where(and(eq(enquiries.venueId, venueId), inArray(enquiries.state, [...DECISIONS])))
    .groupBy(enquiries.id)
    .having(sql`count(${enquiryStatusHistory.id}) > 1 OR count(${emailSends.id}) = 0`);
  const asked = [...new Set([...open.map((row) => row.id), ...await bookedNotGone(conn, venueId)])];
  if (asked.length === 0) return [];
  const untold = await conn.select({ id: enquiries.id }).from(enquiries)
    .where(and(sql`${enquiries.id} = ANY(${sql.param(asked)}::uuid[])`, decidedButUntold()));
  return untold.map((row) => row.id);
}

// --- Asked for later ----------------------------------------------------------

/** The decision an enquiry stands at, with what its email would be written from. */
export interface StandingDecision {
  readonly decision: Decision | null;
  /** Null where no decision stands, or nothing could be sent to anybody. */
  readonly email: SentEmail | null;
  /** That email says that they are booked, or would. */
  readonly booked: boolean;
  /** A booking of theirs stands confirmed; undefined where one stands at their event and nobody can say whose it is. */
  readonly bookedNow: boolean | undefined;
  /** Another letter told them since the decision that they are booked, whatever has become of that booking. */
  readonly heardBooked: boolean;
  /** How they were told since, where that email did not tell them. */
  readonly toldSince: DecisionEmail["toldSince"];
  readonly tell: DecisionToTell | null;
}

/** The decision an enquiry stands at: the one its state is, or, once it has been put away, the one it was put away with. */
export async function decisionStoodAt(db: Reader, enquiry: Pick<EnquiryDecided, "id" | "state">): Promise<Decision | null> {
  const [latest] = enquiry.state === "archived"
    ? await db.select({ from: enquiryStatusHistory.fromStatus }).from(enquiryStatusHistory)
      .where(and(eq(enquiryStatusHistory.enquiryId, enquiry.id), eq(enquiryStatusHistory.toStatus, "archived")))
      .orderBy(desc(enquiryStatusHistory.createdAt)).limit(1)
    : [{ from: enquiry.state }];
  return isDecision(latest?.from) ? latest.from : null;
}

/**
 * The decision an enquiry stands at (decisionStoodAt), with its email. That is
 * not looked for where nobody was written to: an enquiry with no address and no
 * email of the decision, and the sample enquiries a venue's demonstration is
 * made of.
 */
export async function readStandingDecision(db: Database, enquiry: EnquiryDecided): Promise<StandingDecision> {
  const none: StandingDecision = { decision: null, email: null, booked: false, bookedNow: false, heardBooked: false, toldSince: null, tell: null };
  const decision = await decisionStoodAt(db, enquiry);
  if (decision === null) return none;
  const theirs = decision === "approved" && (await confirmedRooms(db, enquiry, new Date())).length > 0;
  // One that stands at their event and is nobody's may be theirs: then neither is said.
  const bookedNow = !theirs && decision === "approved" && await nobodysRooms(db, enquiry.id) ? undefined : theirs;
  const heardBooked = decision === "approved" && await heardOfBooking(db, enquiry.id);

  const key = await decisionKeyOf(db, enquiry.id, decision);
  const decidedAt = outerColumn(enquiryStatusHistory.createdAt);
  const [made] = await db.select({
    note: enquiryStatusHistory.note,
    // The note is the client's only where the decision's own press began its email: there was an address then,
    // and the note was written to them. "Send it again" begins none so soon (`just`), and with none begun the
    // note may have been for the team alone.
    noteIsTheirs: sql<boolean>`EXISTS (SELECT 1 FROM ${emailSends} begun WHERE begun.idempotency_key = ${key}
      AND begun.created_at >= ${decidedAt} AND begun.created_at < ${decidedAt} + make_interval(secs => ${ONCE_QUIET_SECONDS}))`,
    byUserId: enquiryStatusHistory.changedBy,
    role: users.role,
    venueId: users.venueId,
    just: sql<boolean>`${enquiryStatusHistory.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
  }).from(enquiryStatusHistory)
    .leftJoin(users, eq(users.id, enquiryStatusHistory.changedBy))
    .where(and(eq(enquiryStatusHistory.enquiryId, enquiry.id), eq(enquiryStatusHistory.toStatus, decision)))
    .orderBy(desc(enquiryStatusHistory.createdAt)).limit(1);
  const record = (await readEmails(db, [key])).get(key);
  const to = enquiryAddress(enquiry);
  if (record === undefined && (to === null || enquiry.fixtureSource !== null)) {
    return { ...none, decision, bookedNow, heardBooked, toldSince: await firstToldSince(db, enquiry, decision) };
  }

  const byTheTeam = made !== undefined && made.role !== null && isVenueCommercialMember({ role: made.role, venueId: made.venueId }, enquiry.venueId);
  const email = emailStanding(record, made?.just ?? false);
  const booked = saysBooked(record?.subject);
  // With no address left there is nowhere to send it again. Once they are booked no longer, nor is one sent that says they are, or an ordinary approval to somebody who heard that they were.
  const sendable = to !== null && (bookedNow === true || !(booked || heardBooked));
  return {
    decision,
    email: sendable ? email : { ...email, canSendAgain: false },
    booked,
    bookedNow,
    heardBooked: heardBooked && !booked,
    toldSince: email.state === "sent" || email.state === "going" ? null : await firstToldSince(db, enquiry, decision),
    tell: to === null || !sendable ? null : { enquiry, decision, to, note: made?.noteIsTheirs === true ? made.note : null, byUserId: byTheTeam ? made.byUserId : null },
  };
}

/** Whether a letter of a booking has told its client, since the approval, that they are booked. */
async function heardOfBooking(db: Reader, enquiryId: string): Promise<boolean> {
  const id = sql`${enquiryId}::uuid`;
  const [row] = await db.select({ heard: sql<boolean>`EXISTS (SELECT 1 FROM (${bookedLettersGone(id)}) gone WHERE gone.sent_at >= coalesce(${lastDecided(id, sql`'approved'::text`)}, gone.sent_at))` }).from(sql`(SELECT 1) AS one`);
  return row?.heard === true;
}

/** The first way its client was told after the decision, its own email apart; null while none is recorded. */
async function firstToldSince(db: Database, enquiry: EnquiryDecided, decision: Decision): Promise<DecisionEmail["toldSince"]> {
  const [first] = await db.select({
    at: sql`first.at`.mapWith(enquiries.createdAt),
    channel: sql`first.channel`.mapWith((value: unknown) => FirstResponseChannelSchema.parse(value)),
    id: users.id,
    name: userDisplayName,
  }).from(sql`(${toldSinceDecided(sql`${enquiry.id}::uuid`, sql`${enquiry.venueId}::uuid`, sql`${decision}::text`)}) AS first`)
    .leftJoin(users, sql`${users.id} = first.by_user_id`)
    .orderBy(sql`first.at`)
    .limit(1);
  if (first === undefined) return null;
  return { at: first.at.toISOString(), channel: first.channel, by: first.id === null || first.name === null ? null : { id: first.id, name: first.name } };
}

/** How long "Send it again" waits for the email before it says that it is on its way. */
const AGAIN_ANSWER_MS = 12_000;

/** Sends the standing decision's email again where it did not go, or nobody can
 *  tell, and never where that could make two. Answers with what is known of it. */
export async function tellDecisionAgain(db: Database, log: FastifyBaseLogger, enquiryId: string, standing: StandingDecision): Promise<DecisionEmail> {
  const { decision, email, booked, bookedNow, heardBooked, toldSince, tell } = standing;
  if (tell === null || email?.canSendAgain !== true) return { enquiryId, decision, email, booked, bookedNow, heardBooked, toldSince };
  log.info({ event: "enquiry.decision_email_again", enquiryId, venueId: tell.enquiry.venueId, status: tell.decision }, "enquiry.decision_email_again");
  const told = await tellDecisionBeside(db, log, tell, AGAIN_ANSWER_MS);
  return { enquiryId, decision, email: told.email, booked: told.booked, bookedNow, heardBooked: heardBooked && !told.booked, toldSince: told.email.state === "sent" || told.email.state === "going" ? null : toldSince };
}

/** The enquiry, for whoever may read or send its decision's email. */
export async function enquiryDecided(db: Database, enquiryId: string): Promise<EnquiryDecided | undefined> {
  const [row] = await db.select().from(enquiries).where(eq(enquiries.id, enquiryId)).limit(1);
  return row;
}

import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { DecisionEmail, SentEmail } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { emailSends, enquiries, enquiryStatusHistory, spaces, users, venues } from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { outerColumn } from "../utils/outer-column.js";
import { isVenueCommercialMember } from "../utils/query.js";
import { ONCE_QUIET_SECONDS, sendEmail, type EmailTransaction, type OnceOnlySend } from "./email.js";
import { emailStanding, readEmails, recordNotPrepared, waitedFor } from "./email-standing.js";
import { enquiryApproved, enquiryRejected } from "./email-templates.js";
import { enquiryAddress } from "./enquiry-contact.js";
import { stampFirstResponse } from "./enquiry-funnel.js";

// ---------------------------------------------------------------------------
// The email that tells a client what the venue decided (T-1025).
//
// The decision is one thing and its email another. The decision is written
// first and stands whatever becomes of the email; the email is its client's
// first reply only once it has gone, and until then the desk says that it has
// not. "Send it again" sends the same decision's email, under the same key, and
// never makes the decision a second time.
// ---------------------------------------------------------------------------

export type Decision = "approved" | "rejected";
const DECISIONS: readonly string[] = ["approved", "rejected"] satisfies readonly Decision[];
const isDecision = (status: string | null | undefined): status is Decision => DECISIONS.includes(status ?? "");

const decisionEmailKey = (enquiryId: string, decision: Decision): string =>
  decision === "approved" ? `enquiry-approved:${enquiryId}` : `enquiry-rejected:${enquiryId}`;

/** What the email is written from, and whose decision it tells. */
export interface DecisionToTell {
  readonly enquiry: Pick<typeof enquiries.$inferSelect, "id" | "venueId" | "spaceId" | "roomChosen" | "configurationId" | "preferredDate">;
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
async function tellDecision(db: Database, log: FastifyBaseLogger, told: DecisionToTell): Promise<void> {
  const { enquiry, decision, to } = told;
  const key = decisionEmailKey(enquiry.id, decision);
  const once: OnceOnlySend = {
    stillThere: (tx) => decisionStands(tx, enquiry.id, decision),
    // The venue has answered now, and by its team where one of them decided.
    whenSent: async (tx) => {
      await stampFirstResponse(tx, { enquiryId: enquiry.id, venueId: enquiry.venueId, at: "now", byUserId: told.byUserId, channel: "decision" });
    },
  };
  try {
    const written = await writeDecision(db, told);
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
    try {
      await recordNotPrepared(db, { key, to }, once.stillThere);
    } catch (unrecorded) {
      // Read later as an email nothing is known to have been done with, which is said not to have gone.
      log.warn({ event: "enquiry.decision_email_unrecorded", enquiryId: enquiry.id, err: unrecorded }, "enquiry.decision_email_unrecorded");
    }
  }
}

async function writeDecision(db: Database, { enquiry, decision, note }: DecisionToTell): Promise<{ subject: string; html: string }> {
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
  /** The enquiry as it stands with its email gone; null while that is not yet so, or cannot be read. */
  readonly enquiry: EnquiryDecided | null;
}

/**
 * Tells a decision beside the request (db/connection-wait.ts): a busy minute
 * delays the email rather than dropping it. The answer waits `waitMs` for it at
 * most, and an email still on its way by then is said to be.
 */
export async function tellDecisionBeside(db: Database, log: FastifyBaseLogger, told: DecisionToTell, waitMs: number): Promise<DecisionTold> {
  let known: DecisionTold = { email: { state: "going", sentAt: null, why: null, canSendAgain: false }, enquiry: null };
  await waitedFor(waitMs, besideTheRequest(async () => {
    await tellDecision(db, log, told);
    const key = decisionEmailKey(told.enquiry.id, told.decision);
    try {
      const email = emailStanding((await readEmails(db, [key])).get(key), false);
      known = { email, enquiry: await enquiryDecided(db, told.enquiry.id) ?? null };
    } catch (err) {
      known = { email: { state: "unknown", sentAt: null, why: null, canSendAgain: false }, enquiry: null };
      log.warn({ event: "enquiry.decision_email_unread", enquiryId: told.enquiry.id, err }, "enquiry.decision_email_unread");
    }
  }));
  return known;
}

/**
 * The condition, on `enquiries`, that one was decided and its client has not
 * been told: the decision's email is recorded as one that did not go, or that
 * nobody can tell of, or nothing at all is recorded of it a while after the
 * decision (the API stopped between the two, or could not write it down). One
 * that nobody was written to about (no address) is not among them.
 */
export function decidedButUntold(): SQL | undefined {
  const aWhileAgo = sql`now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`;
  const itsEmail = sql`SELECT 1 FROM ${emailSends} told
    WHERE told.idempotency_key = 'enquiry-' || ${outerColumn(enquiries.state)} || ':' || ${outerColumn(enquiries.id)}::text`;
  return and(
    inArray(enquiries.state, [...DECISIONS]),
    or(
      sql`EXISTS (${itsEmail}
        AND (told.status IN ('failed', 'dev_mode', 'not_sent')
          OR (told.status = 'pending' AND (told.last_error IS NOT NULL OR told.updated_at < ${aWhileAgo}))))`,
      and(
        sql`NOT EXISTS (${itsEmail})`,
        // Somebody to write to, as enquiryAddress reads it.
        sql`concat(${enquiries.guestEmail}, ${enquiries.email}) ~ '[^[:space:]]'`,
        sql`(SELECT max(made.created_at) FROM ${enquiryStatusHistory} made
          WHERE made.enquiry_id = ${outerColumn(enquiries.id)} AND made.to_status = ${outerColumn(enquiries.state)}) < ${aWhileAgo}`,
      ),
    ),
  );
}

// --- Asked for later ----------------------------------------------------------

/** The decision an enquiry stands at, with what its email would be written from. */
export interface StandingDecision {
  readonly decision: Decision | null;
  /** Null where no decision stands, or nothing could be sent to anybody. */
  readonly email: SentEmail | null;
  readonly tell: DecisionToTell | null;
}

/**
 * The decision an enquiry stands at: the one its state is, or, once it has been
 * put away, the one it was put away with. Its email is not looked for where
 * nobody was written to: an enquiry with no address and no email of the
 * decision, and the sample enquiries a venue's demonstration is made of.
 */
export async function readStandingDecision(db: Database, enquiry: EnquiryDecided): Promise<StandingDecision> {
  const none: StandingDecision = { decision: null, email: null, tell: null };
  const [latest] = enquiry.state === "archived"
    ? await db.select({ from: enquiryStatusHistory.fromStatus }).from(enquiryStatusHistory)
      .where(and(eq(enquiryStatusHistory.enquiryId, enquiry.id), eq(enquiryStatusHistory.toStatus, "archived")))
      .orderBy(desc(enquiryStatusHistory.createdAt)).limit(1)
    : [{ from: enquiry.state }];
  const decision = latest?.from;
  if (!isDecision(decision)) return none;

  const [made] = await db.select({
    note: enquiryStatusHistory.note,
    byUserId: enquiryStatusHistory.changedBy,
    role: users.role,
    venueId: users.venueId,
    just: sql<boolean>`${enquiryStatusHistory.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
  }).from(enquiryStatusHistory)
    .leftJoin(users, eq(users.id, enquiryStatusHistory.changedBy))
    .where(and(eq(enquiryStatusHistory.enquiryId, enquiry.id), eq(enquiryStatusHistory.toStatus, decision)))
    .orderBy(desc(enquiryStatusHistory.createdAt)).limit(1);
  const key = decisionEmailKey(enquiry.id, decision);
  const record = (await readEmails(db, [key])).get(key);
  const to = enquiryAddress(enquiry);
  if (record === undefined && (to === null || enquiry.fixtureSource !== null)) return { ...none, decision };

  const byTheTeam = made !== undefined && made.role !== null && isVenueCommercialMember({ role: made.role, venueId: made.venueId }, enquiry.venueId);
  const email = emailStanding(record, made?.just ?? false);
  return {
    decision,
    // With no address left there is nowhere to send it again.
    email: to === null ? { ...email, canSendAgain: false } : email,
    tell: to === null ? null : { enquiry, decision, to, note: made?.note ?? null, byUserId: byTheTeam ? made.byUserId : null },
  };
}

/** How long "Send it again" waits for the email before it says that it is on its way. */
const AGAIN_ANSWER_MS = 12_000;

/** Sends the standing decision's email again where it did not go, or nobody can
 *  tell, and never where that could make two. Answers with what is known of it. */
export async function tellDecisionAgain(db: Database, log: FastifyBaseLogger, enquiryId: string, standing: StandingDecision): Promise<DecisionEmail> {
  const { decision, email, tell } = standing;
  if (tell === null || email?.canSendAgain !== true) return { enquiryId, decision, email };
  log.info({ event: "enquiry.decision_email_again", enquiryId, venueId: tell.enquiry.venueId, status: tell.decision }, "enquiry.decision_email_again");
  const told = await tellDecisionBeside(db, log, tell, AGAIN_ANSWER_MS);
  return { enquiryId, decision, email: told.email };
}

/** The enquiry, for whoever may read or send its decision's email. */
export async function enquiryDecided(db: Database, enquiryId: string): Promise<EnquiryDecided | undefined> {
  const [row] = await db.select().from(enquiries).where(eq(enquiries.id, enquiryId)).limit(1);
  return row;
}

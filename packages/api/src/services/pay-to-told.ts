import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { EMAILED_YOU, type PayToEmails } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { generalAuditLog, users } from "../db/schema.js";
import { emit } from "../observability/event-bus.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { userDisplayName } from "../utils/user-display-name.js";
import { ONCE_QUIET_SECONDS, sendEmail, type OnceOnlySend } from "./email.js";
import { emailStanding, readEmails, recordNotPrepared, waitedFor } from "./email-standing.js";
import { bankDetailsChanged } from "./email-templates.js";

// ---------------------------------------------------------------------------
// What follows a stored change of the venue's bank details (T-NNN). The change
// and its notice are kept together (services/pay-to.ts); once they are:
//
//   - the notice is announced to the open pages of the administrators and
//     managers, so that a bell shows it now and not at their next page;
//   - each of them is sent an email, whoever made the change among them: it is
//     how somebody hears of a change made with their own sign-in. The email
//     says who, when and where to look, and never the account.
//
// An email that cannot go never undoes the change. Whom it did not reach is
// read afterwards from the emails' own rows and said beside the change, to the
// venue's administrators.
// ---------------------------------------------------------------------------

/** Who is told: whoever runs the venue. */
export const PAY_TO_TOLD_ROLES = ["admin", "manager"] as const;
/** How the audit log names a change of them. */
export const PAY_TO_AUDIT_ACTION = "venue_pay_to.changed";
export const PAY_TO_SETTINGS_PATH = "/dashboard?view=settings#bank-transfers";
/** How long the answer to a save waits for the emails, at most. */
const EMAILS_ANSWER_MS = 6_000;
/** How long it is said that an email did not go. */
const EMAILS_SAID_DAYS = 7;

interface Colleague { readonly id: string; readonly name: string | null; readonly email: string }

/** A change that was stored, with everything that is to be told of it. */
export interface PayToChange {
  readonly venueId: string;
  readonly venueName: string;
  readonly revision: number;
  readonly became: "given" | "changed" | "taken away";
  readonly by: Colleague;
  /** The moment by the venue's own clock, in words. */
  readonly when: string;
  readonly notice: { readonly ids: readonly string[]; readonly title: string };
  /** Who is sent an email; nobody at a test venue. */
  readonly to: readonly Colleague[];
}

const emailKey = (venueId: string, revision: number, userId: string): string => `venue-pay-to:${venueId}:${String(revision)}:${userId}`;

/** Tells a stored change, and what is known of its emails by the time the save is answered. It never throws. */
export async function tellPayToChange(db: Database, log: FastifyBaseLogger, change: PayToChange): Promise<PayToEmails | undefined> {
  emit(log, "notification.created", {
    venueId: change.venueId,
    audienceRoles: PAY_TO_TOLD_ROLES,
    recipientUserIds: [],
    notificationIds: change.notice.ids,
    title: change.notice.title,
    severity: "urgent",
    at: new Date().toISOString(),
  });
  if (change.to.length === 0) return undefined;
  let done = false;
  await waitedFor(EMAILS_ANSWER_MS, besideTheRequest(async () => {
    await Promise.all(change.to.map((person) => writeTo(db, log, change, person)));
    done = true;
  }));
  return await payToEmails(db, log, change, { readBy: change.by.id, going: !done })
    // The change stands, and nobody can say what became of them.
    ?? { notSent: [], going: [], unknown: asRead(change.to.map(({ id, name, email }) => ({ id, name: name ?? email })), change.by.id) };
}

/** The names as this person reads them: their own as "you", at the end. */
function asRead(people: readonly { readonly id: string; readonly name: string }[], readBy: string): string[] {
  const others = people.filter(({ id }) => id !== readBy).map(({ name }) => name);
  return others.length === people.length ? others : [...others, EMAILED_YOU];
}

async function writeTo(db: Database, log: FastifyBaseLogger, change: PayToChange, person: Colleague): Promise<void> {
  const key = emailKey(change.venueId, change.revision, person.id);
  const once: OnceOnlySend = {
    // Somebody who has left the venue meanwhile, or is leaving it at this moment, is told nothing of it.
    stillThere: async (tx) => (await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, person.id), eq(users.venueId, change.venueId), inArray(users.role, [...PAY_TO_TOLD_ROLES]))).for("share")).length > 0,
    whenSent: () => Promise.resolve(),
  };
  try {
    const written = await bankDetailsChanged({
      venueName: change.venueName, became: change.became, byName: change.by.name, byEmail: change.by.email, when: change.when,
      ownSignIn: person.id === change.by.id,
      settingsUrl: `${(process.env["FRONTEND_URL"] ?? "http://localhost:5173").replace(/\/+$/u, "")}${PAY_TO_SETTINGS_PATH}`,
    });
    await sendEmail({ to: person.email, ...written }, { db, idempotencyKey: key, logger: log, once });
  } catch (err) {
    // The save is answered as saved, so the error normaliser never sees this.
    reportFailureAfterWrite(log, err, {
      event: "venue_pay_to.email_failed",
      message: "the venue's bank details were changed but the email about it could not be prepared",
      fields: { venueId: change.venueId, revision: String(change.revision), userId: person.id },
      tags: { "venue_pay_to.event": "venue_pay_to.email_failed", "venue_pay_to.venue": change.venueId },
    });
    try {
      await recordNotPrepared(db, { key, to: person.email }, once.stillThere);
    } catch (unrecorded) {
      log.warn({ event: "venue_pay_to.email_unrecorded", venueId: change.venueId, err: unrecorded }, "venue_pay_to.email_unrecorded");
    }
  }
}

/**
 * Whom the email about the change that stands has not reached, as far as is
 * known: those it was for (the audit log has their ids) who still run the
 * venue; three empty lists where all of them went. Undefined where none was to
 * go, the change is older than some days, or it cannot be read. `readBy` is who
 * is told of it. `going` is whether they are being sent now; left out, it goes
 * by how lately it was.
 */
export async function payToEmails(
  db: Database, log: FastifyBaseLogger, change: Pick<PayToChange, "venueId" | "revision">, { readBy, going }: { readonly readBy: string; readonly going?: boolean },
): Promise<PayToEmails | undefined> {
  const { venueId, revision } = change;
  try {
    const meant = await db.select({
      id: users.id,
      name: userDisplayName,
      just: sql<boolean>`${generalAuditLog.createdAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
    }).from(generalAuditLog)
      .innerJoin(users, and(
        sql`${generalAuditLog.metadata} -> 'emailTo' ? ${users.id}::text`,
        eq(users.venueId, venueId),
        inArray(users.role, [...PAY_TO_TOLD_ROLES]),
      ))
      .where(and(
        eq(generalAuditLog.targetType, "venue"),
        eq(generalAuditLog.targetId, venueId),
        eq(generalAuditLog.action, PAY_TO_AUDIT_ACTION),
        sql`${generalAuditLog.metadata} ->> 'revision' = ${String(revision)}`,
        sql`${generalAuditLog.createdAt} > now() - make_interval(days => ${EMAILS_SAID_DAYS})`,
      ))
      .orderBy(users.name, users.id);
    if (meant.length === 0) return undefined;
    const records = await readEmails(db, meant.map(({ id }) => emailKey(venueId, revision, id)));
    const standing = meant.map(({ id, name, just }) => ({ id, name: name ?? "", state: emailStanding(records.get(emailKey(venueId, revision, id)), going ?? just).state }));
    const those = (state: string): string[] => asRead(standing.filter((one) => one.state === state), readBy);
    return { notSent: those("not_sent"), going: those("going"), unknown: those("unknown") };
  } catch (err) {
    log.warn({ event: "venue_pay_to.emails_unread", venueId, err }, "venue_pay_to.emails_unread");
    return undefined;
  }
}

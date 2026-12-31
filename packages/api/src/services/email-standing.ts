import { eq, inArray, sql } from "drizzle-orm";
import type { EmailNotSentReason, SentEmail } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { emailSends } from "../db/schema.js";
import { ONCE_KNOWN_HOURS, ONCE_QUIET_SECONDS, isEmailDeliveryConfigured, type EmailTransaction, type OnceOnlySend } from "./email.js";

// ---------------------------------------------------------------------------
// What is known of an email that goes once (OnceOnlySend in services/email.ts),
// read from its email_sends row by its key: sent, not sent, on its way, or
// nobody can tell. The row is the one record of it, so nothing that shows an
// email's state keeps a second. "Sent" is the email service's word that it took
// it; nothing here says that it arrived, or was read.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

export interface EmailRecord {
  readonly status: string;
  readonly lastError: string | null;
  readonly sentAt: Date | null;
  readonly updatedAt: Date;
  /** Still for longer than any send takes: nobody is working on it. */
  readonly quiet: boolean;
  /** Begun recently enough that the email service still knows its key. */
  readonly known: boolean;
}

/** The records of these emails, with the address and the subject of each, by their keys; a key nothing was recorded under is absent. */
export async function readEmails(conn: Reader, keys: readonly string[]): Promise<ReadonlyMap<string, EmailRecord & { readonly to: string; readonly subject: string }>> {
  if (keys.length === 0) return new Map();
  const rows = await conn.select({
    key: emailSends.idempotencyKey,
    to: emailSends.recipient,
    subject: emailSends.subject,
    status: emailSends.status,
    lastError: emailSends.lastError,
    sentAt: emailSends.sentAt,
    updatedAt: emailSends.updatedAt,
    quiet: sql<boolean>`${emailSends.updatedAt} < now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`,
    known: sql<boolean>`coalesce(${emailSends.firstTriedAt} > now() - make_interval(hours => ${ONCE_KNOWN_HOURS}), false)`,
  }).from(emailSends).where(inArray(emailSends.idempotencyKey, [...keys]));
  return new Map(rows.map(({ key, ...record }) => [key, record]));
}

/** Why an email that is written down before anybody has begun to send it has not gone (services/booked-client.ts). */
export const NOT_BEGUN = "Not sent yet";

const SAID_NOTHING_MORE = { sentAt: null, why: null, canSendAgain: false } as const;

/**
 * What to say of an email. `justAsked` is whether it was asked for so lately
 * that its row may still be on its way: with no row and nobody working on it,
 * the process stopped before it was handed to anyone, so nothing went.
 */
export function emailStanding(record: EmailRecord | undefined, justAsked: boolean): SentEmail {
  if (record === undefined) {
    return justAsked ? { ...SAID_NOTHING_MORE, state: "going" } : { ...SAID_NOTHING_MORE, state: "not_sent", canSendAgain: true };
  }
  switch (record.status) {
    case "sent":
    case "complained":
      return { ...SAID_NOTHING_MORE, state: "sent", sentAt: (record.sentAt ?? record.updatedAt).toISOString() };
    case "queued":
      return { ...SAID_NOTHING_MORE, state: "going" };
    case "pending":
      return record.lastError === null && !record.quiet
        ? { ...SAID_NOTHING_MORE, state: "going" }
        : { ...SAID_NOTHING_MORE, state: "unknown", canSendAgain: record.known };
    case "failed":
      if (record.lastError === NOT_BEGUN && !record.quiet) return { ...SAID_NOTHING_MORE, state: "going" };
      return { ...SAID_NOTHING_MORE, state: "not_sent", why: whyRefused(record.lastError), canSendAgain: true };
    case "dev_mode":
    case "not_sent":
      return { ...SAID_NOTHING_MORE, state: "not_sent", why: "not_set_up", canSendAgain: isEmailDeliveryConfigured() };
    case "bounced":
      return { ...SAID_NOTHING_MORE, state: "not_sent", why: "address_refused" };
    default:
      return { ...SAID_NOTHING_MORE, state: "not_sent" };
  }
}

/** Why the email service refused it, from the number and the name that
 *  sendEmail puts before its words; null where nobody here can act on it. */
function whyRefused(lastError: string | null): EmailNotSentReason | null {
  const [, code, words = ""] = /^(\d{3})\b[: ]*([\s\S]*)$/u.exec(lastError ?? "") ?? [];
  if (code === "429") return "service_busy";
  if (code === "401" || code === "403" || words.startsWith("invalid_from_address")) return "not_set_up";
  // Its words name the field it refused, and nothing in them is passed on.
  return (code === "400" || code === "422") && /`to`/u.test(words) ? "address_refused" : null;
}

/**
 * An email that could not even be written: recorded as one that did not go, so
 * that whoever looks next is told so at once and may send it again. Never over
 * a row that is there, but one that nobody had begun, and never for a record
 * that has gone.
 */
export async function recordNotPrepared(db: Database, email: { readonly key: string; readonly to: string; readonly why?: string }, stillThere: OnceOnlySend["stillThere"]): Promise<void> {
  await db.transaction(async (tx: EmailTransaction) => {
    if (!await stillThere(tx)) return;
    const lastError = email.why ?? "The email could not be prepared";
    await tx.insert(emailSends).values({ idempotencyKey: email.key, recipient: email.to, subject: "", status: "failed", lastError })
      .onConflictDoUpdate({ target: emailSends.idempotencyKey, set: { lastError, updatedAt: sql`now()` }, setWhere: eq(emailSends.lastError, NOT_BEGUN) });
  });
}

/**
 * Waits for work an answer would like to tell of, `ms` at most. The work is
 * not stopped: it reports its own failures, and carries on when the answer has
 * gone without it.
 */
export async function waitedFor(ms: number, work: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

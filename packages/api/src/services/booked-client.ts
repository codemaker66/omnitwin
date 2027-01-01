import { and, asc, desc, eq, inArray, max, ne, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { BookingClient, ClientToTell, ClientUnsentReason } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { bookings, bookingStatusHistory, emailSends, enquiries, enquiryStatusHistory } from "../db/schema.js";
import { enquiryKind } from "../state-machines/enquiry.js";
import { BOOKED_SUBJECT, bookedKeyOf, isClosed, subjectSaysBooked, toldOf } from "./booked-letter.js";
import type { BookingRow } from "./booking-mutations.js";
import { NOT_BEGUN, emailStanding, readEmails } from "./email-standing.js";
import type { EmailTransaction } from "./email.js";
import { enquiryAddress } from "./enquiry-contact.js";
import { decisionKeyOf, decisionStoodAt, enquiryDecided, ordinaryKeyOf, readStandingDecision, tellDecision } from "./enquiry-decision-email.js";
import { ensureEnquiryEvent } from "./enquiry-event.js";
import { readsAsAName } from "./greetable-name.js";

// ---------------------------------------------------------------------------
// A confirmed booking and its client: confirming one approves the enquiry it
// is for, where nobody has decided that yet, and emails the client that they
// are booked, once.
//
// `judge` is the one answer to "who hears of it, and does it settle anything":
// the drawer says it before the press (clientOf), and the confirmation acts on
// it (settleWithBooking), so the two cannot differ but by what happened between.
//
// The email is written down as one to send in the confirming transaction, and
// sent after it (tellBooked), so a process that stops in between leaves an
// email that is seen not to have gone, never one that nobody knows of. A send
// that failed is seen, and sent again, where a decision's is: at the enquiry.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type Enquiry = typeof enquiries.$inferSelect;

/** What the enquiry's history says of a decision that nobody pressed at the enquiry. */
export const SETTLED_NOTE = "Settled when the booking was confirmed in the Diary.";

/** The one enquiry a booking is for: the one it was made from, or the one of its event. Of several, the one that was told of it, or else the one that
 *  is not closed (isTheirs in booked-letter.ts reads the same the other way about). */
async function enquiryFor(conn: Reader, booking: Pick<BookingRow, "id" | "enquiryId" | "eventId" | "venueId">): Promise<Enquiry | "no_enquiry" | "several_enquiries"> {
  const joined = booking.enquiryId !== null ? eq(enquiries.id, booking.enquiryId) : booking.eventId !== null ? eq(enquiries.eventId, booking.eventId) : null;
  if (joined === null) return "no_enquiry";
  const sent = (await conn.select().from(enquiries)
    .where(and(eq(enquiries.venueId, booking.venueId), ne(enquiries.state, "draft"), joined))
    .orderBy(asc(enquiries.createdAt), asc(enquiries.id)))
    .filter(({ eventType }) => enquiryKind(eventType) !== "request");
  const [first, ...others] = sent;
  if (first === undefined) return "no_enquiry";
  if (others.length === 0) return first;
  const told = await conn.select({ id: enquiries.id }).from(enquiries)
    .where(and(inArray(enquiries.id, sent.map(({ id }) => id)), toldOf(sql`${enquiries}`, sql`${booking.id}::uuid`)));
  if (told.length > 0) return (told.length === 1 ? sent.find(({ id }) => id === told[0]?.id) : undefined) ?? "several_enquiries";
  const [open, ...rest] = sent.filter(({ state }) => !isClosed(state));
  return open === undefined || rest.length > 0 ? "several_enquiries" : open;
}

interface Judged {
  readonly settles: boolean;
  readonly unsent: ClientUnsentReason | null;
}

/** Who hears of it when this booking is confirmed, and whether that decides its enquiry. */
async function judge(conn: Reader, enquiry: Enquiry, booking: Pick<BookingRow, "id" | "endsAt">, now: Date): Promise<Judged> {
  const nothing = (unsent: ClientUnsentReason): Judged => ({ settles: false, unsent });
  if (booking.endsAt <= now) return nothing("over");
  if (enquiry.state === "withdrawn") return nothing("withdrawn");
  const stood = await decisionStoodAt(conn, enquiry);
  if (stood === "rejected") return nothing("declined");
  if (stood === null && enquiry.state === "archived") return nothing("put_away");
  const settles = stood === null;
  if (enquiry.fixtureSource !== null) return { settles, unsent: "sample" };
  if (!settles && await confirmedAt(conn, booking.id) !== null) return nothing("confirmed_before");
  return { settles, unsent: enquiryAddress(enquiry) === null ? "no_address" : null };
}

/** When a booking was last confirmed; null for one that never was. */
async function confirmedAt(conn: Reader, bookingId: string): Promise<Date | null> {
  const [row] = await conn.select({ at: max(bookingStatusHistory.createdAt) }).from(bookingStatusHistory)
    .where(and(eq(bookingStatusHistory.bookingId, bookingId), eq(bookingStatusHistory.toState, "ink")));
  return row?.at ?? null;
}

const isConfirmed = (booking: Pick<BookingRow, "kind" | "status">): boolean => booking.kind === "ink" && booking.status === "active";

/** Whose a booking is and what confirming it tells them, or what became of the email that did; for whoever may confirm it. */
export async function clientOf(conn: Reader, booking: BookingRow, now: Date): Promise<BookingClient | undefined> {
  const confirmed = isConfirmed(booking);
  if (!confirmed && (booking.status !== "active" || (booking.kind !== "hold" && booking.kind !== "prospect"))) return undefined;
  const enquiry = await enquiryFor(conn, booking);
  if (typeof enquiry === "string") {
    return { enquiryId: null, name: null, address: null, phone: null, settles: false, unsent: confirmed && enquiry === "no_enquiry" ? null : enquiry, email: null };
  }
  const phone = enquiry.guestPhone?.trim() ?? "";
  const whose = {
    enquiryId: enquiry.id,
    name: readsAsAName(enquiry.name) ? enquiry.name : null,
    address: enquiryAddress(enquiry),
    phone: phone === "" ? null : phone,
  };
  if (!confirmed) return { ...whose, ...await judge(conn, enquiry, booking, now), email: null };
  const email = await emailOf(conn, enquiry, booking.id);
  if (email !== null) return { ...whose, settles: false, unsent: null, email };
  // Confirmed where nobody was told whom that emails, it may have left their enquiry to be decided, and that emails them;
  // or it emailed nobody for a reason, which is said: that it had been confirmed by then says less than that they gave no address.
  const left = await judge(conn, enquiry, booking, now);
  return { ...whose, ...left, unsent: left.unsent === "confirmed_before" && whose.address === null ? "no_address" : left.unsent, email };
}

/**
 * What became of the email that said this booking is confirmed. A letter names
 * every booking of theirs that stands, so any that was begun since it was
 * confirmed is one: the first that went, else the first there is.
 */
async function emailOf(conn: Reader, enquiry: Enquiry, bookingId: string): Promise<BookingClient["email"]> {
  const since = await confirmedAt(conn, bookingId);
  if (since === null) return null;
  const theirs = conn.select({ key: sql<string>`${bookedKeyOf(enquiry.id, "")}::text || ${bookings.id}::text` }).from(bookings)
    .where(and(eq(bookings.venueId, enquiry.venueId), or(eq(bookings.enquiryId, enquiry.id), enquiry.eventId === null ? undefined : eq(bookings.eventId, enquiry.eventId))));
  const [letter] = await conn.select({ key: emailSends.idempotencyKey }).from(emailSends)
    .where(and(
      or(eq(emailSends.idempotencyKey, await ordinaryKeyOf(conn, enquiry.id, "approved")), inArray(emailSends.idempotencyKey, theirs)),
      subjectSaysBooked(),
      sql`${emailSends.createdAt} >= ${since.toISOString()}::timestamptz`,
    ))
    .orderBy(desc(sql`${emailSends.status} IN ('sent', 'complained')`), asc(emailSends.createdAt)).limit(1);
  if (letter === undefined) return null;
  const email = emailStanding((await readEmails(conn, [letter.key])).get(letter.key), false);
  return enquiryAddress(enquiry) === null ? { ...email, canSendAgain: false } : email;
}

/** What confirming a booking tells its client, or settles, is no longer what was said beside the press: thrown so that the confirmation rolls back. */
export class TellsOtherwise extends Error {
  constructor() {
    super("What confirming the booking tells its client has changed");
    this.name = "TellsOtherwise";
  }
}

/**
 * Settles the enquiry a booking is for with its confirmation, and writes down
 * the email that says so. Call it in the confirming transaction, once the
 * booking is written and before its history is, with the booking as it now
 * stands: it takes the enquiry's lock after the booking's and before the
 * event's. `said` is what was said beside the press: where it would do
 * anything else by now, it throws TellsOtherwise, and nothing is saved. An
 * enquiry approved meanwhile is as it was said it would be, and no matter.
 * Answers with the enquiry whose client is to be told, or null.
 */
export async function settleWithBooking(tx: EmailTransaction, booking: BookingRow, byUserId: string, said: ClientToTell): Promise<string | null> {
  const found = await enquiryFor(tx, booking);
  if (typeof found === "string") throw new TellsOtherwise();
  const [enquiry] = await tx.select().from(enquiries).where(eq(enquiries.id, found.id)).limit(1).for("no key update");
  if (enquiry === undefined) throw new TellsOtherwise();
  const { settles, unsent } = await judge(tx, enquiry, booking, new Date());
  const to = unsent === null ? enquiryAddress(enquiry) : null;
  const approved = settles || await decisionStoodAt(tx, enquiry) === "approved";
  if (enquiry.id !== said.enquiryId || to !== said.address || (settles ? !said.settles : said.settles && !approved)) throw new TellsOtherwise();
  if (settles) {
    await tx.update(enquiries).set({ state: "approved", updatedAt: new Date() }).where(eq(enquiries.id, enquiry.id));
    await tx.insert(enquiryStatusHistory).values({ enquiryId: enquiry.id, fromStatus: enquiry.state, toStatus: "approved", changedBy: byUserId, note: SETTLED_NOTE });
    await ensureEnquiryEvent(tx, enquiry.id, byUserId);
  }
  if (to === null) return null;
  // The decision's own email where this decided it; a letter of this booking's where they had been told before.
  const key = settles ? await decisionKeyOf(tx, enquiry.id, "approved") : bookedKeyOf(enquiry.id, booking.id);
  // A letter counts for what it says since the decision, so it is dated after the row that made it.
  await tx.insert(emailSends)
    .values({ idempotencyKey: key, recipient: to, subject: BOOKED_SUBJECT, status: "failed", lastError: NOT_BEGUN, createdAt: sql`clock_timestamp()`, updatedAt: sql`clock_timestamp()` })
    .onConflictDoNothing({ target: emailSends.idempotencyKey });
  return enquiry.id;
}

/** Sends what settleWithBooking wrote down, once its transaction has committed. Beside the request, and never rejecting: what fails is seen at the enquiry. */
export function tellBooked(db: Database, log: FastifyBaseLogger, enquiryId: string | null | undefined): void {
  if (enquiryId === null || enquiryId === undefined) return;
  void besideTheRequest(async () => {
    try {
      const enquiry = await enquiryDecided(db, enquiryId);
      const told = enquiry === undefined ? null : (await readStandingDecision(db, enquiry)).tell;
      if (told !== null) await tellDecision(db, log, told);
    } catch (err) {
      log.error({ event: "enquiry.booked_email_unread", enquiryId, err }, "enquiry.booked_email_unread");
    }
  });
}

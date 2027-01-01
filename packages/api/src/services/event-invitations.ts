import type { FastifyBaseLogger } from "fastify";
import { and, asc, desc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  EVENT_ENDED_STATUSES, LET_IN_SOURCES, LetInToEventSchema, eventDisplayName, holdsEmailAddress, rotaLocalDate,
  type EventParticipant, type InvitationEvent, type InvitationRefusal, type LetInCandidate, type LetInSource, type SentEmail,
} from "@omnitwin/types";
import { besideTheRequest } from "../db/connection-wait.js";
import type { Database } from "../db/client.js";
import { emailSends, enquiries, eventParticipants, events, opportunities, proposals, users, venues } from "../db/schema.js";
import { reportFailureAfterWrite } from "../observability/report-failure.js";
import { ONCE_QUIET_SECONDS, isDefaultEmailFrom, isEmailDeliveryConfigured, sendEmail, type EmailTransaction } from "./email.js";
import { emailStanding, recordNotPrepared, waitedFor, type EmailRecord } from "./email-standing.js";
import { enquiryAddress } from "./enquiry-contact.js";
import { eventInvitationEmail } from "./event-invitation-email.js";
import { nameGiven, proposalClient } from "./proposal-client.js";

// ---------------------------------------------------------------------------
// The one letter that tells a client their event's page is open to them.
//
// ONE LETTER FOR ONE ROW of event_participants. The row is what the office
// wanted, and the letter goes after it is written, under the row's own key: it
// goes once, however often it is asked for (OnceOnlySend in services/email.ts).
// What became of it is read from its email_sends row and kept nowhere else.
// Somebody let in for whom there is no such row, and nobody working on it, was
// never written to: the process stopped between the two, and the desk says
// that the letter did not go and may send it.
//
// It is held back by what is true as it goes, not as it was asked for: somebody
// taken off meanwhile, or an event called off, gets no letter.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** What the letter of this row is recorded under. */
export function invitationKey(participantId: string): string {
  return `event-invitation:${participantId}`;
}

/** Longer than the email service takes on an ordinary day; the letter goes on without the answer. */
const LETTER_ANSWER_MS = 12_000;

/** Why no letter goes from this deployment; null when one can. */
export function invitationRefusal(): InvitationRefusal | null {
  if (!isEmailDeliveryConfigured()) return "EMAIL_NOT_SET_UP";
  return isDefaultEmailFrom() ? "NO_SENDER_OF_ITS_OWN" : null;
}

export function notGoingAhead(status: string): boolean {
  return EVENT_ENDED_STATUSES.some((ended) => ended === status);
}

/** The event's own page, as the letter gives it. */
export function eventPageUrl(eventId: string): string {
  return `${(process.env["FRONTEND_URL"] ?? "http://localhost:5173").replace(/\/+$/u, "")}/events/${eventId}`;
}

export interface LetterAsked {
  /** Let in so lately that the letter may still be on its way to the email service. */
  readonly justAsked: boolean;
  /** Somebody may still be written to: the event is going ahead, and they have not come yet. */
  readonly wanted: boolean;
}

/** What is known of a row's letter, and whether it may be sent again. */
export function invitationStanding(record: EmailRecord | undefined, { justAsked, wanted }: LetterAsked): SentEmail {
  const refused = invitationRefusal() !== null;
  // Nothing was ever handed over, and nothing can be.
  if (record === undefined && refused) return { state: "not_sent", sentAt: null, why: "not_set_up", canSendAgain: false };
  const standing = emailStanding(record, justAsked && wanted);
  return { ...standing, canSendAgain: standing.canSendAgain && wanted && !refused };
}

/** What is kept of these rows' letters goes with the person: before the rows do, while their ids are known, and once
 *  the rows are held, so that no letter begins meanwhile. Returns how many there were. */
export async function forgetInvitations(tx: EmailTransaction, participantIds: readonly string[]): Promise<number> {
  if (participantIds.length === 0) return 0;
  const forgotten = await tx.delete(emailSends).where(inArray(emailSends.idempotencyKey, participantIds.map(invitationKey))).returning({ id: emailSends.id });
  return forgotten.length;
}

// ---------------------------------------------------------------------------
// What the letter says
// ---------------------------------------------------------------------------

export interface EventToLetInTo extends Omit<InvitationEvent, "signedBy"> {
  readonly status: string;
  readonly testVenue: boolean;
}

/** What the letter says of the event, as it stands. */
export async function readEventToLetInTo(conn: Reader, eventId: string): Promise<EventToLetInTo | null> {
  const [row] = await conn.select({
    name: events.name, eventType: events.eventType, startsAt: events.startsAt, status: events.status,
    venueName: venues.name, timeZone: venues.timezone, testMailTo: venues.testMailTo,
  }).from(events).innerJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1);
  if (row === undefined) return null;
  return {
    venueName: row.venueName,
    eventName: eventDisplayName(row, row.timeZone),
    day: row.startsAt === null ? null : rotaLocalDate(row.startsAt.getTime(), row.timeZone),
    status: row.status,
    testVenue: row.testMailTo !== null,
  };
}

// ---------------------------------------------------------------------------
// Whom the venue's own records name for the event
// ---------------------------------------------------------------------------

/** How many records of one kind are looked through: an event has one or two. */
const RECORDS_READ = 20;

/**
 * The client of the event's proposals, of its deals and of its enquiries, each
 * address once and the surest source first: an accepted proposal, another one,
 * a deal, an enquiry. Read at the event's own venue. Nobody is let in by this:
 * it only spares a colleague the typing.
 */
export async function clientsOnRecord(conn: Reader, eventId: string): Promise<readonly LetInCandidate[]> {
  const [event] = await conn.select({ venueId: events.venueId, opportunityId: events.opportunityId }).from(events).where(eq(events.id, eventId)).limit(1);
  if (event === undefined) return [];
  const { venueId } = event;
  const ofEvent = event.opportunityId === null ? eq(opportunities.eventId, eventId) : or(eq(opportunities.eventId, eventId), eq(opportunities.id, event.opportunityId));
  const deals = await conn.select({ id: opportunities.id, sourceEnquiryId: opportunities.sourceEnquiryId }).from(opportunities)
    .where(and(eq(opportunities.venueId, venueId), isNull(opportunities.deletedAt), ofEvent))
    .orderBy(desc(opportunities.createdAt), asc(opportunities.id)).limit(RECORDS_READ);
  const dealIds = deals.map((deal) => deal.id);
  const offered = await conn.select({ status: proposals.status, opportunityId: proposals.opportunityId, enquiryId: proposals.enquiryId }).from(proposals)
    .where(and(
      eq(proposals.venueId, venueId), isNull(proposals.deletedAt),
      or(eq(proposals.eventId, eventId), dealIds.length === 0 ? undefined : and(isNull(proposals.eventId), inArray(proposals.opportunityId, dealIds))),
    ))
    .orderBy(sql`(${proposals.status} = 'accepted') desc`, desc(proposals.createdAt), asc(proposals.id)).limit(RECORDS_READ);
  // One a guest began and never sent is no enquiry yet.
  const asked = await conn.select({ name: enquiries.name, guestPhone: enquiries.guestPhone, guestEmail: enquiries.guestEmail, email: enquiries.email }).from(enquiries)
    .where(and(eq(enquiries.venueId, venueId), eq(enquiries.eventId, eventId), ne(enquiries.state, "draft")))
    .orderBy(desc(enquiries.createdAt), asc(enquiries.id)).limit(RECORDS_READ);

  const found: { readonly from: LetInSource; readonly name: string | null; readonly email: string | null }[] = [];
  for (const { status, ...proposal } of offered) {
    found.push({ from: status === "accepted" ? "accepted_proposal" : "proposal", ...await proposalClient(conn, { venueId, ...proposal }) });
  }
  for (const deal of deals) found.push({ from: "deal", ...await proposalClient(conn, { venueId, opportunityId: deal.id, enquiryId: null }) });
  for (const enquiry of asked) found.push({ from: "enquiry", name: nameGiven(enquiry.name, enquiry.guestPhone), email: enquiryAddress(enquiry) });

  const clients = new Map<string, LetInCandidate>();
  for (const from of LET_IN_SOURCES) {
    for (const person of found.filter((one) => one.from === from)) {
      // As it would be kept, so that one person written in two ways is offered once.
      const email = LetInToEventSchema.shape.email.safeParse(person.email);
      const given = person.name?.trim() ?? "";
      const name = given === "" || holdsEmailAddress(given) ? null : given;
      if (!email.success) continue;
      const before = clients.get(email.data);
      if (before === undefined) clients.set(email.data, { email: email.data, name, from });
      else if (before.name === null && name !== null) clients.set(email.data, { ...before, name });
    }
  }
  return [...clients.values()];
}

// ---------------------------------------------------------------------------
// The letter goes
// ---------------------------------------------------------------------------

const adder = alias(users, "invited_by");

/** Whether somebody is still let in to an event that is going ahead. Both are
 *  held until the letter's record is written, so taking them off, calling the
 *  event off and erasing the person each come before it or after it. */
async function stillLetIn(tx: EmailTransaction, eventId: string, participantId: string): Promise<boolean> {
  const [event] = await tx.select({ status: events.status }).from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1).for("share");
  if (event === undefined || notGoingAhead(event.status)) return false;
  const [row] = await tx.select({ id: eventParticipants.id }).from(eventParticipants)
    .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId), isNull(eventParticipants.removedAt)))
    .limit(1).for("share");
  return row !== undefined;
}

/** Hands a row's letter to the email service. It throws nothing: what is known of the letter is read from its record. */
async function handOver(db: Database, log: FastifyBaseLogger, eventId: string, participantId: string): Promise<void> {
  const stillThere = (tx: EmailTransaction): Promise<boolean> => stillLetIn(tx, eventId, participantId);
  let to: string | null = null;
  try {
    const [row] = await db.select({ email: eventParticipants.email, name: eventParticipants.name, signedBy: adder.name }).from(eventParticipants)
      .leftJoin(adder, eq(adder.id, eventParticipants.addedBy))
      .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId))).limit(1);
    const event = await readEventToLetInTo(db, eventId);
    if (row === undefined || event === null) return;
    to = row.email;
    const { subject, html } = await eventInvitationEmail({
      venueName: event.venueName, eventName: event.eventName, day: event.day,
      name: row.name, email: row.email, signedBy: row.signedBy, link: eventPageUrl(eventId),
    });
    await sendEmail({ to, subject, html }, {
      db, idempotencyKey: invitationKey(participantId), logger: log,
      // Nothing else is true only once it has gone. A row keeps its address for good.
      once: { stillThere, whenSent: () => Promise.resolve(), oneAddress: true },
    });
  } catch (err) {
    reportFailureAfterWrite(log, err, {
      event: "event.invitation_failed",
      message: "somebody was let in to an event but what became of their letter could not be recorded",
      fields: { eventId, participantId },
      tags: { "event.event": "event.invitation_failed", "event.id": eventId },
    });
    // Where nothing was begun, nothing went: the desk is told so at once, and not after it has waited.
    if (to !== null) await recordNotPrepared(db, { key: invitationKey(participantId), to }, stillThere).catch(() => undefined);
  }
}

/**
 * Sends the letter of somebody who is let in, and answers with them as they
 * stand once the email service has said something, or after a little while
 * without it. Called once the row is written, never before, and beside the
 * request: whoever was let in stays let in, so a busy database is no reason to
 * tell the colleague that it failed. Where it cannot be read back in time, the
 * letter is on its way, and the list says more when it is read again.
 */
export async function sendInvitation(
  db: Database, log: FastifyBaseLogger, eventId: string, participant: EventParticipant,
  readBack: (db: Database, eventId: string, participantId: string) => Promise<EventParticipant | null>,
): Promise<EventParticipant> {
  if (invitationRefusal() !== null) return participant;
  let answer: EventParticipant = { ...participant, letter: { state: "going", sentAt: null, why: null, canSendAgain: false } };
  await waitedFor(LETTER_ANSWER_MS, besideTheRequest(async () => {
    await handOver(db, log, eventId, participant.id);
    try {
      answer = await readBack(db, eventId, participant.id) ?? answer;
    } catch (err) {
      log.warn({ err, event: "event.invitation_not_read_back", eventId, participantId: participant.id }, "event.invitation_not_read_back");
    }
  }));
  return answer;
}

/** Within this long of being let in, a letter with no record may still be on its way. */
export function justLetIn(): SQL<boolean> {
  return sql<boolean>`${eventParticipants.addedAt} > now() - make_interval(secs => ${ONCE_QUIET_SECONDS})`;
}

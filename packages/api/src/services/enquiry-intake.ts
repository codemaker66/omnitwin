import { and, desc, eq, or, sql, type SQL } from "drizzle-orm";
import {
  KNOWN_CALLERS_LIMIT,
  normaliseEmail,
  normalisePhone,
  occasionPhrase,
  type KnownCallers,
  type LogCall,
  type LoggedCall,
} from "@omnitwin/types";
import { clientAccounts, contactPoints, contacts, enquiries, enquiryStatusHistory, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { cutToCharacters } from "../lib/cut-text.js";
import type { CommercialNotificationInput } from "./commercial-notifications.js";
import { ensureEnquiryEvent } from "./enquiry-event.js";
import { stampFirstResponse } from "./enquiry-funnel.js";
import { flagshipRoom } from "./flagship-room.js";
import { keepGuestLead } from "./guest-lead-lock.js";
import { linkEnquiryToChosenPerson, linkEnquiryToNewPerson, linkEnquiryToPerson } from "./people-link.js";
import { liveAccount, liveContact, type PeopleTx } from "./people-records.js";
import { lockLiveRoom } from "./room-liveness.js";

// ---------------------------------------------------------------------------
// "Log it": a phone call kept as an enquiry (T-1024).
//
// The enquiry, its history, the person it joins, the guest lead and the reply
// are written together or not at all: the person at the desk is still there,
// so a failure is said to them and they press again. A press carries a key,
// and the key makes one enquiry however often it is pressed: the first press
// writes it, any other of the same call is answered with what the first made.
//
// Nothing is sent to the caller. The venue's team is told in the app only,
// once the call is kept (routes/enquiry-intake.ts).
// ---------------------------------------------------------------------------

/** enquiries.name holds 200 characters; an address may be longer. */
const ENQUIRY_NAME_MAX = 200;

type EnquiryRow = typeof enquiries.$inferSelect;

export interface CallLogged {
  readonly ok: true;
  /** Whether an earlier press of the same call had already kept it. */
  readonly replay: boolean;
  readonly logged: LoggedCall;
  /** The room they asked for, by name; null when they named none. */
  readonly roomName: string | null;
}

export interface CallRefused {
  readonly ok: false;
  readonly status: 400 | 409;
  readonly code: "SPACE_VENUE_MISMATCH" | "VENUE_HAS_NO_ROOM" | "PERSON_CHANGED" | "IDEMPOTENCY_KEY_REUSED";
  readonly error: string;
  /** The enquiry the key already made, when that is the reason. */
  readonly enquiryId?: string;
}

/** Thrown inside the transaction so that nothing of a refused call is kept. */
class Refused extends Error {
  constructor(readonly refusal: CallRefused) {
    super(refusal.code);
  }
}

/** Whether the enquiry a key made still reads as the call now sent with it,
 *  from the same person at the desk. It does not when they changed the words
 *  between two presses, nor when a colleague has corrected the enquiry since:
 *  either way the call is in the list, and what stands there is said to
 *  differ. Whether somebody spoke to the caller is read from the reply: one
 *  written with the enquiry, in the same moment, is the call's own, and
 *  nothing replaces it (stampFirstResponse); a later one is a colleague's. */
function isSameCall(row: EnquiryRow, call: LogCall, actorId: string): boolean {
  return row.loggedByUserId === actorId
    && row.guestName === call.name
    && row.guestPhone === call.phone
    && row.guestEmail === call.email
    && row.preferredDate === call.date
    && row.estimatedGuests === call.guests
    && row.eventType === call.occasion
    && row.message === call.sentence
    && (row.roomChosen ? row.spaceId : null) === call.spaceId
    && (row.firstResponseRecordedAt !== null && row.firstResponseRecordedAt.getTime() === row.createdAt.getTime()) === call.spoke
    && (call.contactId === null || row.contactId === call.contactId);
}

/** The call as it stands in the database, never as it was asked for. */
async function readLogged(tx: PeopleTx, venueId: string, enquiryId: string): Promise<LoggedCall> {
  const [row] = await tx
    .select({
      enquiryId: enquiries.id,
      answeredAt: enquiries.firstResponseAt,
      contactId: contacts.id,
      name: contacts.name,
      madeFrom: contacts.sourceEnquiryId,
    })
    .from(enquiries)
    .leftJoin(contacts, and(eq(contacts.id, enquiries.contactId), eq(contacts.venueId, enquiries.venueId), liveContact()))
    .where(and(eq(enquiries.id, enquiryId), eq(enquiries.venueId, venueId)))
    .limit(1);
  if (row === undefined) throw new Error("The logged call could not be read back");
  return {
    enquiryId: row.enquiryId,
    person: row.contactId === null || row.name === null
      ? null
      : { contactId: row.contactId, name: row.name, isNew: row.madeFrom === row.enquiryId },
    answered: row.answeredAt !== null,
  };
}

/** The room the enquiry is filed under, and its name when the caller chose it. */
async function roomFor(tx: PeopleTx, venueId: string, spaceId: string | null): Promise<{ id: string; chosenName: string | null }> {
  if (spaceId === null) {
    const flagship = await flagshipRoom(tx, venueId);
    if (flagship === undefined) {
      throw new Refused({
        ok: false, status: 409, code: "VENUE_HAS_NO_ROOM",
        error: "This venue has no room in use yet, and an enquiry is kept with one. Add a room first.",
      });
    }
    return { id: flagship.id, chosenName: null };
  }
  const [room] = await lockLiveRoom(tx, venueId, spaceId)
    ? await tx.select({ id: spaces.id, name: spaces.name }).from(spaces).where(eq(spaces.id, spaceId)).limit(1)
    : [];
  if (room === undefined) {
    throw new Refused({
      ok: false, status: 400, code: "SPACE_VENUE_MISMATCH",
      error: "That room is no longer in use at this venue. Choose another, or none.",
    });
  }
  return { id: room.id, chosenName: room.name };
}

/** What an earlier press of this key made, or null when there was none. */
async function earlierPress(tx: PeopleTx, input: LogCallInput): Promise<CallLogged | null> {
  const [row] = await tx.select().from(enquiries)
    .where(and(eq(enquiries.venueId, input.venueId), eq(enquiries.idempotencyKey, input.key)))
    .limit(1);
  if (row === undefined) return null;
  const logged = await readLogged(tx, input.venueId, row.id);
  // Somebody new, asked for by a second press: only the record this call made is that.
  if (!isSameCall(row, input.call, input.actorId) || (input.call.newPerson && logged.person?.isNew !== true)) {
    throw new Refused({
      ok: false, status: 409, code: "IDEMPOTENCY_KEY_REUSED",
      error: "This call is already in the list. What stands there differs from what is written here.",
      enquiryId: row.id,
    });
  }
  return { ok: true, replay: true, logged, roomName: null };
}

export interface LogCallInput {
  readonly venueId: string;
  readonly actorId: string;
  readonly key: string;
  readonly call: LogCall;
}

/** Who the enquiry is listed as: their name, else their email, else their number. */
export function callerShownAs(call: Pick<LogCall, "name" | "email" | "phone">): string {
  const shown = call.name ?? call.email ?? call.phone;
  if (shown === null) throw new Error("A call with neither a number nor an email is never kept");
  return shown;
}

/** Keeps the call; the caller has checked who is asking and that the venue is live. */
export async function logCall(db: Database, input: LogCallInput): Promise<CallLogged | CallRefused> {
  const { venueId, actorId, key, call } = input;
  try {
    return await db.transaction(async (tx) => {
      const earlier = await earlierPress(tx, input);
      if (earlier !== null) return earlier;

      const room = await roomFor(tx, venueId, call.spaceId);
      const [enquiry] = await tx.insert(enquiries).values({
        venueId,
        spaceId: room.id,
        roomChosen: room.chosenName !== null,
        userId: null,
        loggedByUserId: actorId,
        idempotencyKey: key,
        state: "submitted",
        source: "phone",
        name: cutToCharacters(callerShownAs(call), ENQUIRY_NAME_MAX),
        email: call.email,
        guestName: call.name,
        guestEmail: call.email,
        guestPhone: call.phone,
        preferredDate: call.date,
        eventType: call.occasion,
        estimatedGuests: call.guests,
        message: call.sentence,
      }).onConflictDoNothing({ target: [enquiries.venueId, enquiries.idempotencyKey] }).returning();
      if (enquiry === undefined) {
        // The same press landed twice at once: this one waited for the other
        // to be kept, and is answered with it.
        const first = await earlierPress(tx, input);
        if (first === null) throw new Error("The logged call was neither written nor found");
        return first;
      }

      await tx.insert(enquiryStatusHistory).values({
        enquiryId: enquiry.id,
        fromStatus: "draft",
        toStatus: "submitted",
        changedBy: actorId,
        note: "Logged from a phone call",
      });

      const forLink = { id: enquiry.id, venueId, contactId: null, email: call.email, name: call.name, phone: call.phone };
      if (call.newPerson) {
        await linkEnquiryToNewPerson(tx, forLink);
      } else if (call.contactId === null) {
        // Two people who share the number: joined to neither, and the answer
        // says so. Nobody is chosen for the person at the desk.
        await linkEnquiryToPerson(tx, forLink, { ownerUserId: null, whenShared: "leave" });
      } else if (!(await linkEnquiryToChosenPerson(tx, forLink, call.contactId))) {
        throw new Refused({
          ok: false, status: 409, code: "PERSON_CHANGED",
          error: "That person's record was merged or removed a moment ago. Nothing was logged. Look them up again.",
        });
      }

      if (call.email !== null) {
        await keepGuestLead(tx, { email: call.email, phone: call.phone, name: call.name, enquiryId: enquiry.id });
      }
      if (call.spoke) {
        await stampFirstResponse(tx, { enquiryId: enquiry.id, venueId, byUserId: actorId, channel: "phone", at: "now" });
        // A call somebody answered is the enquiry's first reply, and a reply
        // gives an enquiry its event in the same step, as every other first
        // reply does (services/enquiry-event.ts). A message left makes none
        // until somebody works it. A refusal is no error: the call is kept.
        await ensureEnquiryEvent(tx, enquiry.id, actorId);
      }
      return { ok: true, replay: false, logged: await readLogged(tx, venueId, enquiry.id), roomName: room.chosenName };
    });
  } catch (error) {
    if (error instanceof Refused) return error.refusal;
    throw error;
  }
}

/** "2027-06-14" as the venue writes it: "14 June 2027". */
function dayInWords(isoDay: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${isoDay}T00:00:00Z`));
}

/**
 * The team's notice of a logged call. It opens as a public enquiry's does
 * ("<shown> enquired …"), which is how an erasure finds and removes it
 * (removeEnquiryNotices), and says who has it: a caller somebody spoke to
 * needs no second call from a colleague who has just read the notice.
 */
export function loggedCallNotice(input: {
  readonly venueId: string;
  readonly call: LogCall;
  readonly roomName: string | null;
  readonly actor: { readonly id: string; readonly name: string };
}): CommercialNotificationInput {
  const { call, roomName, actor } = input;
  const occasion = occasionPhrase(call.occasion);
  const colleague = actor.name.trim() === "" ? "A colleague" : actor.name.trim();
  const asked = [
    `${callerShownAs(call)} enquired by phone`,
    roomName === null ? "" : ` about ${roomName}`,
    occasion === null ? "" : ` for ${occasion}`,
    call.date === null ? "" : ` on ${dayInWords(call.date)}`,
  ].join("");
  return {
    venueId: input.venueId,
    title: "New enquiry by phone",
    body: `${asked}. ${call.spoke ? `${colleague} took the call.` : `${colleague} logged it, and no reply is recorded yet.`} Open Enquiries to read it.`,
    severity: call.spoke ? "info" : "attention",
    actionPath: "/dashboard?view=enquiries",
    alreadyReadBy: actor.id,
  };
}

/** The venue's own live people who hold the number or the address. */
export async function findKnownCallers(
  db: Pick<Database, "select">,
  venueId: string,
  asked: { readonly phone: string | null; readonly email: string | null },
): Promise<KnownCallers> {
  const phone = normalisePhone(asked.phone);
  const email = normaliseEmail(asked.email);
  const held: SQL[] = [];
  if (phone !== null) held.push(sql`(${contactPoints.kind} = 'phone' and ${contactPoints.value} = ${phone})`);
  if (email !== null) held.push(sql`(${contactPoints.kind} = 'email' and ${contactPoints.value} = ${email})`);
  if (held.length === 0) return { people: [], more: false };

  // One row for each person, whichever they were found by: both ranks first,
  // then whoever the venue heard from last.
  const rows = await db
    .select({
      contactId: contacts.id,
      name: contacts.name,
      email: contacts.email,
      phone: contacts.phone,
      organisationName: clientAccounts.name,
      matchedBy: sql<("phone" | "email")[]>`array_agg(distinct ${contactPoints.kind} order by ${contactPoints.kind} desc)`,
    })
    .from(contactPoints)
    .innerJoin(contacts, and(eq(contacts.id, contactPoints.contactId), eq(contacts.venueId, contactPoints.venueId)))
    .leftJoin(clientAccounts, and(
      eq(clientAccounts.id, contacts.clientAccountId),
      eq(clientAccounts.venueId, contacts.venueId),
      eq(clientAccounts.kind, "organisation"),
      liveAccount(),
    ))
    .where(and(eq(contactPoints.venueId, venueId), liveContact(), or(...held)))
    .groupBy(contacts.id, clientAccounts.name)
    .orderBy(desc(sql`count(distinct ${contactPoints.kind})`), sql`${contacts.lastContactAt} desc nulls last`, contacts.id)
    .limit(KNOWN_CALLERS_LIMIT + 1);
  return { people: rows.slice(0, KNOWN_CALLERS_LIMIT), more: rows.length > KNOWN_CALLERS_LIMIT };
}

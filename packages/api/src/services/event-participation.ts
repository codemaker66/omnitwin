import { and, asc, count, eq, inArray, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  LET_IN_AN_HOUR, PlatformRoleSchema, holdsEmailAddress, toEventPlanAudienceRole,
  type EventParticipant, type EventParticipants, type InvitationRefusal, type LetInToEvent,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { eventParticipants, events, users, venues } from "../db/schema.js";
import { lockAuthEmail, type JwtUser } from "../middleware/auth.js";
import { clipName } from "../utils/clip-name.js";
import { canAccessInternalEvent, canWriteEvents, isClientSideRole } from "../utils/query.js";
import { readEmails } from "./email-standing.js";
import { answersTo } from "./enquiry-replies.js";
import {
  clientsOnRecord, eventPageUrl, forgetInvitations, invitationKey, invitationRefusal, invitationStanding, justLetIn, notGoingAhead, readEventToLetInTo,
} from "./event-invitations.js";
import { recordEventPlanChange } from "./event-plan-lifecycle.js";

// ---------------------------------------------------------------------------
// Who on the client's side may see an event (T-1155).
//
// ONE QUESTION OF ONE TABLE. Somebody on the client's side may see an event
// while there is a live row for it with their account on it. The schedule and
// the planning context, the client's home, messages, requests, a room's day,
// proposing a time and what a phone is told all ask it here. It is read against
// the rows every time and kept nowhere, so taking somebody off an event closes
// every door with the next question.
//
// NOTHING ELSE LETS A CLIENT IN: not a floor plan of theirs that is linked to
// the event, not an address on its enquiry, its proposal or its contract, not
// being in the People Book. A colleague names an address for this event, by a
// press, and whoever proves the address takes the row up (takeUpInvitations).
// Somebody with no account yet is made one by their first sign-in for as long
// as such a row waits for them (getUserByClerkId, middleware/auth.ts).
//
// THE LOCKS, in this order: the address (lockAuthEmail), an account, the
// event, the rows by their ids, and last the venue's count of the hour
// (tooManyLately), after which nothing is waited for. Whatever writes or ends a
// row for an address says beside it whether it takes the first of them.
//
// The rule says who may see an event, not what is listed: the home leaves out
// events that were lost or cancelled, and the schedule lists only plans that
// are the reader's own.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Colleague = Pick<JwtUser, "id" | "name" | "role" | "venueId" | "platformRole">;

const CLIENT_ROLES = ["client", "planner"] as const;

/** A row that lets its account in: not removed, taken up by an account on the
 *  client's side, on an event and at a venue that are still there. For a query
 *  that joins events, venues and users to event_participants. */
export function letsIn(): SQL | undefined {
  return and(
    isNull(eventParticipants.removedAt),
    isNotNull(eventParticipants.userId),
    inArray(users.role, [...CLIENT_ROLES]),
    isNull(events.deletedAt),
    isNull(venues.deletedAt),
  );
}

/** Whether this person, on the client's side, may see the event. */
export async function maySeeEvent(conn: Reader, userId: string, eventId: string): Promise<boolean> {
  const [row] = await conn.select({ id: eventParticipants.id }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .innerJoin(users, eq(users.id, eventParticipants.userId))
    .where(and(eq(eventParticipants.userId, userId), eq(eventParticipants.eventId, eventId), letsIn()))
    .limit(1);
  return row !== undefined;
}

/** Of these events, those that this person, on the client's side, may see. */
export async function eventsLetInTo(conn: Reader, userId: string, eventIds: readonly string[]): Promise<readonly string[]> {
  if (eventIds.length === 0) return [];
  const rows = await conn.select({ eventId: eventParticipants.eventId }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .innerJoin(users, eq(users.id, eventParticipants.userId))
    .where(and(eq(eventParticipants.userId, userId), inArray(eventParticipants.eventId, [...eventIds]), letsIn()));
  const seen = new Set(rows.map((row) => row.eventId));
  return eventIds.filter((eventId) => seen.has(eventId));
}

/** Who may see any of these events, each as `<event>:<person>`: what maySeeEvent
 *  asks about one person and one event, for a whole list at once. */
export async function letInToAnyOf(conn: Reader, eventIds: readonly string[]): Promise<ReadonlySet<string>> {
  if (eventIds.length === 0) return new Set();
  const rows = await conn.select({ eventId: eventParticipants.eventId, userId: users.id }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .innerJoin(users, eq(users.id, eventParticipants.userId))
    .where(and(inArray(eventParticipants.eventId, [...new Set(eventIds)]), letsIn()));
  return new Set(rows.map((row) => `${row.eventId}:${row.userId}`));
}

/** Everybody on the client's side who may see the event, by name. */
export async function clientsOfEvent(conn: Reader, eventId: string): Promise<readonly { readonly id: string; readonly name: string; readonly role: string }[]> {
  return conn.select({ id: users.id, name: users.name, role: users.role }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .innerJoin(venues, eq(venues.id, events.venueId))
    .innerJoin(users, eq(users.id, eventParticipants.userId))
    .where(and(eq(eventParticipants.eventId, eventId), letsIn()))
    .orderBy(asc(users.name), asc(users.id));
}

// ---------------------------------------------------------------------------
// The venue's side: who is let in, letting somebody in, and taking them off
// ---------------------------------------------------------------------------

export interface ParticipationDeny {
  readonly ok: false;
  readonly status: 403 | 404 | 409 | 422 | 429;
  readonly code: "NOT_FOUND" | "FORBIDDEN" | "EVENT_ENDED" | "PARTICIPANT_NOT_FOUND" | "EVENT_CHANGED" | "ALREADY_TAKEN_UP" | "PARTICIPANT_REMOVED" | "TOO_MANY_LET_IN" | InvitationRefusal;
  readonly error: string;
}

const EVENT_NOT_FOUND: ParticipationDeny = { ok: false, status: 404, code: "NOT_FOUND", error: "Event not found" };
const MAY_NOT: ParticipationDeny = { ok: false, status: 403, code: "FORBIDDEN", error: "Your role does not let clients in to an event." };
const NOT_ON_THE_LIST: ParticipationDeny = { ok: false, status: 404, code: "PARTICIPANT_NOT_FOUND", error: "That person is not on this event's list." };
const TOO_MANY_LATELY: ParticipationDeny = {
  ok: false, status: 429, code: "TOO_MANY_LET_IN",
  error: `${String(LET_IN_AN_HOUR)} people were let in to events here in the last hour, which is as many as can be at once. Try again in an hour. Nobody was let in now.`,
};

const adder = alias(users, "adder");
const remover = alias(users, "remover");

async function readParticipants(conn: Reader, eventId: string, id?: string): Promise<readonly EventParticipant[]> {
  const rows = await conn.select({
    id: eventParticipants.id,
    email: eventParticipants.email,
    name: eventParticipants.name,
    part: eventParticipants.part,
    origin: eventParticipants.origin,
    eventStatus: events.status,
    justAsked: justLetIn(),
    addedAt: eventParticipants.addedAt,
    addedByName: adder.name,
    takenUpAt: eventParticipants.takenUpAt,
    removedAt: eventParticipants.removedAt,
    removedByName: remover.name,
  }).from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .leftJoin(adder, eq(adder.id, eventParticipants.addedBy))
    .leftJoin(remover, eq(remover.id, eventParticipants.removedBy))
    .where(and(eq(eventParticipants.eventId, eventId), id === undefined ? undefined : eq(eventParticipants.id, id)))
    // Those who may see it first; of those who no longer may, the last to go first.
    .orderBy(sql`${eventParticipants.removedAt} desc nulls first`, asc(eventParticipants.addedAt), asc(eventParticipants.id));
  // A letter is for somebody a colleague let in, for as long as they may see it.
  const written = (row: (typeof rows)[number]): boolean => row.origin === "staff" && row.removedAt === null;
  const letters = await readEmails(conn, rows.filter(written).map((row) => invitationKey(row.id)));
  return rows.map(({ origin, eventStatus, justAsked, addedAt, takenUpAt, removedAt, ...row }) => ({
    ...row,
    letter: origin !== "staff" || removedAt !== null ? null
      : invitationStanding(letters.get(invitationKey(row.id)), { justAsked, wanted: takenUpAt === null && !notGoingAhead(eventStatus) }),
    // The release that brought this list wrote the rows of those who saw the
    // event before it, and its own time says nothing of them.
    addedAt: origin === "migration" ? null : addedAt.toISOString(),
    takenUp: takenUpAt !== null,
    takenUpAt: origin === "migration" ? null : takenUpAt?.toISOString() ?? null,
    removedAt: removedAt?.toISOString() ?? null,
  }));
}

/** The colleague as stored now, never as their session remembers them. */
async function colleagueNow(tx: Transaction, colleague: Colleague): Promise<Colleague | null> {
  const [row] = await tx.select({ id: users.id, role: users.role, venueId: users.venueId, platformRole: users.platformRole })
    .from(users).where(eq(users.id, colleague.id)).limit(1);
  if (row === undefined) return null;
  const platformRole = PlatformRoleSchema.safeParse(row.platformRole);
  return { ...row, name: colleague.name, platformRole: platformRole.success ? platformRole.data : "none" };
}

/** Whether the venue has let in as many as an hour takes, decided one press at a time: whoever was let in and taken off
 *  again was written to as well, and counts. */
async function tooManyLately(tx: Transaction, venueId: string): Promise<boolean> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended('event-invitations-of:' || ${venueId}::text, 0))`);
  const [lately] = await tx.select({ added: count() }).from(eventParticipants)
    .where(and(eq(eventParticipants.venueId, venueId), eq(eventParticipants.origin, "staff"), sql`${eventParticipants.addedAt} > now() - interval '1 hour'`));
  return (lately?.added ?? 0) >= LET_IN_AN_HOUR;
}

/** A line in the event's record of what changed, for whoever opens the event.
 *  It names nobody: who may see the page stands on the list itself, where it is
 *  put right or taken out in one place. It rings no bell: nobody has anything
 *  to do about it. */
async function tellTheEvent(tx: Transaction, colleague: Colleague, event: { readonly id: string; readonly venueId: string }, title: string, summary: string): Promise<void> {
  // The record keeps 160 characters of a name, an account 200: cut to fit, never refused for it.
  const called = clipName(colleague.name.trim()).trim();
  await recordEventPlanChange(tx, {
    eventId: event.id, venueId: event.venueId,
    actorUserId: colleague.id, actorRole: toEventPlanAudienceRole(colleague.role), actorLabel: called === "" ? "A colleague" : called,
    sourceKind: "event", sourceId: event.id, title, summary,
    affectedSurfaces: ["comments"], audienceRoles: ["staff"], noticeRoles: [], riskLevel: "info", requiresHallkeeperAcknowledgement: false,
    actionPath: `/ops/events/${event.id}`,
  });
}

function tellOfRemoval(tx: Transaction, colleague: Colleague, event: { readonly id: string; readonly venueId: string }): Promise<void> {
  return tellTheEvent(tx, colleague, event, "Client taken off the event's page", "Somebody on the client's side can no longer open this event's own page.");
}

/** Whether this colleague may read and change who is let in to the event, with
 *  nothing held: why not, or null. Another venue's people are told that there
 *  is no such event. */
async function refusal(conn: Reader, colleague: Colleague, eventId: string): Promise<ParticipationDeny | null> {
  const [event] = await conn.select({ venueId: events.venueId }).from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1);
  if (event === undefined) return EVENT_NOT_FOUND;
  if (canWriteEvents(colleague, event.venueId)) return null;
  return canAccessInternalEvent(colleague, event.venueId) ? MAY_NOT : EVENT_NOT_FOUND;
}

/** The event held for a change to who sees it, or why this colleague may not
 *  make one. The event is held (FOR NO KEY UPDATE), so two changes to one
 *  event's list wait for each other and the second reads what the first did.
 *  Whether the colleague may is read again after that wait: somebody taken off
 *  the team meanwhile changes nothing. */
async function holdEvent(tx: Transaction, colleague: Colleague, eventId: string): Promise<{ readonly venueId: string; readonly status: string } | ParticipationDeny> {
  const [event] = await tx.select({ venueId: events.venueId, status: events.status }).from(events)
    .where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1).for("no key update");
  const now = await colleagueNow(tx, colleague);
  if (event === undefined || now === null) return EVENT_NOT_FOUND;
  if (canWriteEvents(now, event.venueId)) return event;
  return canAccessInternalEvent(now, event.venueId) ? MAY_NOT : EVENT_NOT_FOUND;
}

/**
 * Who can open the event's page. Whoever may let somebody in reads all of it,
 * with whom the venue's records name for the event and what the letter would
 * say. The venue's other people read who can open it, by name, and no address:
 * nor one that somebody wrote down for a name.
 */
export async function readEventClients(db: Database, colleague: Colleague, eventId: string): Promise<{ readonly ok: true; readonly clients: EventParticipants } | ParticipationDeny> {
  const refused = await refusal(db, colleague, eventId);
  if (refused !== null && refused.code !== "FORBIDDEN") return refused;
  const participants = await readParticipants(db, eventId);
  const inNow = participants.filter((person) => person.removedAt === null);
  if (refused !== null) {
    return { ok: true, clients: { mayChange: false, eventId, people: inNow.map(({ id, name, takenUp }) => ({ id, name: name !== null && holdsEmailAddress(name) ? null : name, takenUp })) } };
  }
  const event = await readEventToLetInTo(db, eventId);
  if (event === null) return EVENT_NOT_FOUND;
  const { status, testVenue, ...letter } = event;
  const addresses = new Set(inNow.map((person) => person.email));
  return {
    ok: true,
    clients: {
      mayChange: true, eventId, goingAhead: !notGoingAhead(status), participants: [...participants],
      candidates: (await clientsOnRecord(db, eventId)).filter((client) => !addresses.has(client.email)),
      letter: { ...letter, signedBy: colleague.name },
      pageUrl: eventPageUrl(eventId),
      sending: { refusal: invitationRefusal(), answersTo: answersTo(), testVenue },
    },
  };
}

/** One person let in to the event, as they stand now; null when the row has gone. */
export async function readEventClient(db: Database, eventId: string, participantId: string): Promise<EventParticipant | null> {
  return (await readParticipants(db, eventId, participantId))[0] ?? null;
}

/** Somebody let in, or who was in already. `toTell`: their letter may go now. */
export interface PersonLetIn {
  readonly ok: true;
  readonly created: boolean;
  readonly toTell: boolean;
  readonly participant: EventParticipant;
}

/**
 * Lets the person at this address in to the event. Whether an account has the
 * address is not looked at and not said. The same address again lets nobody in
 * and is answered with the row that stands (`created` false). Somebody who was
 * taken off is let in anew, and the old row stays as what happened.
 *
 * What the venue calls them is put right on the row that stands for as long as
 * nobody has taken it up; from then on the person has come, and it stays. A
 * name alone is no reason to write to anybody.
 *
 * `insteadOf` puts an address right: the row it names is taken off in the same
 * transaction, unless somebody has come in by it meanwhile. `shown` is what the
 * letter on the colleague's page said of the event: where that has changed,
 * nobody is let in, for the letter that would go is not the one they read.
 *
 * Every refusal comes before anything is written: a transaction that answers
 * with one is committed like any other.
 *
 * It sends nothing. The letter goes once this is written (event-invitations.ts).
 */
export async function letIn(db: Database, colleague: Colleague, eventId: string, person: LetInToEvent): Promise<PersonLetIn | ParticipationDeny> {
  // Nobody holds up an address who may not write one here.
  const refused = await refusal(db, colleague, eventId);
  if (refused !== null) return refused;
  const before = person.insteadOf === undefined ? undefined : await writtenOf(db, eventId, person.insteadOf);
  const wrong = before?.email;
  return db.transaction(async (tx) => {
    // The address's lock comes first, as in a sign-in and in a venue's
    // invitation to it: what this gives an address is given before one of
    // those looks, or after it, and none of them waits in a circle. Two are
    // taken in one order.
    for (const address of [...new Set([person.email, ...(wrong === undefined ? [] : [wrong])])].sort()) await lockAuthEmail(tx, address);
    const event = await holdEvent(tx, colleague, eventId);
    if ("ok" in event) return event;
    // Theirs, and the one whose address was wrong, unless the address given is its own: held together, by their ids.
    const live = await holdRows(tx, and(eq(eventParticipants.eventId, eventId), isNull(eventParticipants.removedAt), or(
      eq(eventParticipants.email, person.email), person.insteadOf === undefined ? undefined : eq(eventParticipants.id, person.insteadOf),
    )));
    const mistaken = wrong === person.email ? undefined : live.find((row) => row.id === person.insteadOf);
    const standing = live.find((row) => row !== mistaken);
    if (standing === undefined && notGoingAhead(event.status)) {
      return { ok: false, status: 409, code: "EVENT_ENDED", error: "This event is not going ahead, so nobody was let in to it." };
    }
    if (standing === undefined && person.shown !== undefined) {
      const now = await readEventToLetInTo(tx, eventId);
      if (now?.eventName !== person.shown.eventName || now.day !== person.shown.day) {
        return { ok: false, status: 409, code: "EVENT_CHANGED", error: "The event's name or day has changed since you opened this, so nobody was let in and no letter has gone." };
      }
    }
    if (mistaken !== undefined && mistaken.userId !== null) {
      return { ok: false, status: 409, code: "ALREADY_TAKEN_UP", error: "Somebody has signed in with that address since you opened this, so nothing was changed." };
    }
    if (standing === undefined && await tooManyLately(tx, event.venueId)) return TOO_MANY_LATELY;

    if (mistaken !== undefined) await tx.update(eventParticipants).set({ removedAt: sql`now()`, removedBy: colleague.id }).where(eq(eventParticipants.id, mistaken.id));
    // The name that stood in the form is nobody's correction: whoever has this address already keeps their own.
    const name = person.name ?? null;
    const given = person.name !== undefined && (before === undefined ? name !== null : name !== before.name);
    const renamed = standing !== undefined && standing.userId === null && given && name !== standing.name;
    if (renamed) await tx.update(eventParticipants).set({ name }).where(eq(eventParticipants.id, standing.id));
    const added = standing ?? (await tx.insert(eventParticipants).values({
      eventId, venueId: event.venueId, email: person.email, name, part: person.part, addedBy: colleague.id,
    }).returning({ id: eventParticipants.id }))[0];
    const [participant] = added === undefined ? [] : await readParticipants(tx, eventId, added.id);
    if (participant === undefined) throw new Error("the row of somebody let in to an event was not found again");
    if (standing === undefined) {
      await tellTheEvent(tx, colleague, { id: eventId, venueId: event.venueId }, "Client let in to the event's page",
        "Somebody on the client's side can now open this event's own page, signed in with the address given.");
    } else if (mistaken !== undefined) {
      await tellOfRemoval(tx, colleague, { id: eventId, venueId: event.venueId });
    }
    return { ok: true, created: standing === undefined, toTell: !renamed && person.insteadOf !== participant.id, participant };
  });
}

/** Takes somebody off the event. It holds from the next question they ask.
 *  Pressed again, it is answered with the row as it was taken off. */
export async function takeOff(db: Database, colleague: Colleague, eventId: string, participantId: string, now: Date = new Date()): Promise<{ readonly ok: true; readonly participant: EventParticipant } | ParticipationDeny> {
  const refused = await refusal(db, colleague, eventId);
  if (refused !== null) return refused;
  const written = await writtenOf(db, eventId, participantId);
  return db.transaction(async (tx) => {
    // The address's lock comes first, so that a first sign-in under way with
    // it finishes before the row goes, or finds it gone. The row is read again
    // below, under the lock.
    if (written !== undefined) await lockAuthEmail(tx, written.email);
    const event = await holdEvent(tx, colleague, eventId);
    if ("ok" in event) return event;
    const taken = await tx.update(eventParticipants).set({ removedAt: now, removedBy: colleague.id })
      .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId), isNull(eventParticipants.removedAt)))
      .returning({ id: eventParticipants.id });
    const [participant] = await readParticipants(tx, eventId, participantId);
    if (participant === undefined) return NOT_ON_THE_LIST;
    if (taken.length > 0) await tellOfRemoval(tx, colleague, { id: eventId, venueId: event.venueId });
    return { ok: true, participant };
  });
}

/** What a row of this event was written with, whether it still stands or not. Its address is never given another; its name can be. */
async function writtenOf(conn: Reader, eventId: string, participantId: string): Promise<{ readonly email: string; readonly name: string | null } | undefined> {
  const [row] = await conn.select({ email: eventParticipants.email, name: eventParticipants.name }).from(eventParticipants)
    .where(and(eq(eventParticipants.id, participantId), eq(eventParticipants.eventId, eventId))).limit(1);
  return row;
}

/**
 * Whether this colleague may send somebody's letter again, with the row as it
 * stands. Whether the letter itself may go again is the row's own word
 * (`letter.canSendAgain`), and the sending asks once more what is true by then.
 */
export async function mayWriteAgain(db: Database, colleague: Colleague, eventId: string, participantId: string): Promise<{ readonly ok: true; readonly participant: EventParticipant } | ParticipationDeny> {
  const refused = await refusal(db, colleague, eventId);
  if (refused !== null) return refused;
  const participant = await readEventClient(db, eventId, participantId);
  if (participant === null) return NOT_ON_THE_LIST;
  if (participant.removedAt !== null) {
    return { ok: false, status: 409, code: "PARTICIPANT_REMOVED", error: "They have been taken off this event, so no letter has gone." };
  }
  const event = await readEventToLetInTo(db, eventId);
  if (event === null) return EVENT_NOT_FOUND;
  if (notGoingAhead(event.status)) return { ok: false, status: 409, code: "EVENT_ENDED", error: "This event is not going ahead, so no letter has gone." };
  const unsendable = invitationRefusal();
  if (unsendable !== null) return { ok: false, status: 422, code: unsendable, error: "Sending email is not set up here, so no letter has gone. Tell them yourself." };
  return { ok: true, participant };
}

// ---------------------------------------------------------------------------
// The person's own side
// ---------------------------------------------------------------------------

/**
 * Takes up every event that this person's address was let in to and nobody has
 * taken up yet. Returns how many, or null for an account that works for a venue
 * or for Venviewer: it takes up nothing. An account that is no longer there
 * takes up nothing either, and nothing is said of a venue.
 *
 * The address's lock is not taken: with an account on record the row makes
 * nobody another, and the rows themselves are held.
 *
 * The address is the account's own row, which is written only from an address
 * that the sign-in service has verified (middleware/auth.ts, routes/
 * webhooks.ts). It is read under a share lock, so an account that is being
 * closed, moved to a venue's team or given another address is seen either
 * before or after that, never halfway.
 *
 * From then on the row is the account's, whatever address it has later. When
 * the same account takes up a second row for one event, let in anew under a new
 * address, the first one ends: an account has one live row for an event.
 */
export async function takeUpInvitations(db: Database, userId: string, now: Date = new Date()): Promise<number | null> {
  return db.transaction(async (tx) => {
    const [person] = await tx.select({ email: users.email, role: users.role, platformRole: users.platformRole })
      .from(users).where(eq(users.id, userId)).limit(1).for("share");
    if (person === undefined) return 0;
    if (!isClientSideRole(person.role) || person.platformRole !== "none") return null;
    // Every live row of theirs is held first, those for their address and
    // those taken up, in the order every writer of several takes them. Two
    // pages of one person ask at once: the second waits here, finds the rows
    // taken up and has nothing left to do.
    const theirs = await holdRows(tx, and(isNull(eventParticipants.removedAt), or(
      eq(eventParticipants.userId, userId),
      and(isNull(eventParticipants.userId), eq(eventParticipants.email, person.email.trim().toLowerCase())),
    )));
    const waiting = theirs.filter((row) => row.userId === null);
    if (waiting.length === 0) return 0;
    const again = new Set(waiting.map((row) => row.eventId));
    const before = theirs.filter((row) => row.userId !== null && again.has(row.eventId)).map((row) => row.id);
    if (before.length > 0) await tx.update(eventParticipants).set({ removedAt: now }).where(inArray(eventParticipants.id, before));
    await tx.update(eventParticipants).set({ userId, takenUpAt: now })
      .where(inArray(eventParticipants.id, waiting.map((row) => row.id)));
    return waiting.length;
  });
}

// ---------------------------------------------------------------------------
// An account that leaves
// ---------------------------------------------------------------------------

/** These rows held for a change, in one order, so that two writers of several
 *  wait for each other and never in a circle. */
export async function holdRows(tx: Transaction, where: SQL | undefined): Promise<readonly { readonly id: string; readonly eventId: string; readonly userId: string | null; readonly name: string | null }[]> {
  return tx.select({ id: eventParticipants.id, eventId: eventParticipants.eventId, userId: eventParticipants.userId, name: eventParticipants.name })
    .from(eventParticipants).where(where).orderBy(asc(eventParticipants.id)).for("update");
}

/**
 * Ends what an account was let in to, and what its address was let in to and
 * nobody has taken up: everywhere where the account is deleted; with `atVenue`,
 * at that venue where somebody is taken off its team, as the plans they made
 * there stop being theirs. A new account with the same address, or the same
 * one as a customer, is let in again only by a colleague. No colleague did
 * this, so the row names none. The address's lock is the caller's, who took it
 * before the account's row (routes/webhooks.ts, services/venue-team-removal.ts).
 * What was kept of their letters goes. Returns the rows' ids.
 */
export async function endWithAccount(tx: Transaction, userId: string, email: string, now: Date, atVenue?: string): Promise<readonly string[]> {
  const ended = await holdRows(tx, and(
    isNull(eventParticipants.removedAt),
    or(eq(eventParticipants.userId, userId), and(isNull(eventParticipants.userId), eq(eventParticipants.email, email))),
    atVenue === undefined ? undefined : eq(eventParticipants.venueId, atVenue),
  ));
  const ids = ended.map((row) => row.id);
  if (ids.length > 0) await tx.update(eventParticipants).set({ removedAt: now }).where(inArray(eventParticipants.id, ids));
  await forgetInvitations(tx, ids);
  return ids;
}

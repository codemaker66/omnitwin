import { and, asc, desc, eq, gt, inArray, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  DEPARTMENT_NOT_NAMED, FORMER_COLLEAGUE, NUMBERS_NOT_ASKED, NUMBERS_SETTLED_STATUSES,
  departmentKey, eventNumbersOf, knowsNumbers, numbersChasedUntil, resolveRotaTimeZone, sameNumbers, stillToTell,
  type EventStatus, type NumbersOnTheFloor, type NumbersSaid, type NumbersSaidOf, type NumbersSeen, type NumbersToPassOn, type SayTheyKnow,
} from "@omnitwin/types";
import { eventNumbersTold, eventPlanChangeAcknowledgements, eventPlanChanges, events, users, venues } from "../db/schema.js";
import type { Database } from "../db/client.js";
import type { JwtUser } from "../middleware/auth.js";
import { canAccessInternalEvent, canEverAccessInternalEvent, canSetNumbersTold } from "../utils/query.js";
import { userDisplayName } from "../utils/user-display-name.js";
import type { BindConn } from "./event-binding.js";
import { departmentsToTell } from "./numbers-told.js";

// ---------------------------------------------------------------------------
// Who knows an event's guest numbers (T-1160): the one reader and the one writer
// of "event_numbers_told".
//
// A member of staff tells a department the three numbers as they stand, and
// says so. What it knows is what it was last told and nobody took back
// (@omnitwin/types, numbers-seen.ts). A press holds the event's row, as a change
// of the numbers does (services/event-mutations.ts), so that the two come one
// after the other: a press is written for the numbers that stood on the page,
// and its answer says which stand now. Two presses for one department and the
// same numbers are one row. One for numbers that stand no more writes nothing
// over a colleague's word that the department knows the ones that do, where
// that was said after the page was read. An older word is no reason: a number
// that went and came back finds a department that was told the one between.
//
// The floor is asked by the change itself and acknowledges it on the event's
// day. That is read here, and never written.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type EventRow = typeof events.$inferSelect;

/** What an event's page may be told instead. */
export interface NumbersRefused {
  readonly ok: false;
  readonly status: 403 | 404 | 409;
  readonly code: string;
  readonly error: string;
}
export type NumbersAnswer<T> = { readonly ok: true; readonly data: T } | NumbersRefused;

const NOT_ALLOWED: NumbersRefused = { ok: false, status: 403, code: "FORBIDDEN", error: "Insufficient permissions" };
const NO_EVENT: NumbersRefused = { ok: false, status: 404, code: "NOT_FOUND", error: "Event not found" };
const NOT_SAID: NumbersRefused = { ok: false, status: 404, code: "NOT_FOUND", error: "Nobody said that of this event." };
const SETTLED: NumbersRefused = {
  ok: false, status: 409, code: NUMBERS_NOT_ASKED, error: "This event is over or is not going ahead, so nothing was written down.",
};

/** How long an event is taken to last at most where nobody wrote down its end: a night runs past midnight. */
const WITHOUT_AN_END_MS = 24 * 60 * 60 * 1_000;

/**
 * Whether no department is asked about the event's numbers any more: it has
 * been, was closed, or will not be. The event's page and a press there go by
 * this, and the first screen counts no event that is over by it.
 */
export function isOver({ status, startsAt, endsAt }: Pick<EventRow, "status" | "startsAt" | "endsAt">, nowMs: number): boolean {
  if (NUMBERS_SETTLED_STATUSES.some((settled) => settled === status)) return true;
  if (endsAt !== null) return endsAt.getTime() <= nowMs;
  return startsAt !== null && startsAt.getTime() + WITHOUT_AN_END_MS <= nowMs;
}

const takingBack = alias(eventNumbersTold, "taking_back");

/** What was last said of each department and not taken back, by event and then by the department's key. */
async function lastSaid(db: Reader, eventIds: readonly string[]): Promise<ReadonlyMap<string, ReadonlyMap<string, NumbersSaid>>> {
  if (eventIds.length === 0) return new Map();
  const rows = await db.select({
    id: eventNumbersTold.id, eventId: eventNumbersTold.eventId, department: eventNumbersTold.department, at: eventNumbersTold.recordedAt, name: userDisplayName,
    headcountGuaranteed: eventNumbersTold.headcountGuaranteed, headcountExpected: eventNumbersTold.headcountExpected, headcountSetFor: eventNumbersTold.headcountSetFor,
  }).from(eventNumbersTold)
    .leftJoin(users, eq(users.id, eventNumbersTold.saidBy))
    .where(and(
      inArray(eventNumbersTold.eventId, [...eventIds]),
      eq(eventNumbersTold.kind, "told"),
      notExists(db.select({ id: takingBack.id }).from(takingBack).where(eq(takingBack.takesBackId, eventNumbersTold.id))),
    ))
    .orderBy(asc(eventNumbersTold.recordedAt), asc(eventNumbersTold.id));
  const said = new Map<string, Map<string, NumbersSaid>>();
  for (const { id, eventId, department, at, name, ...numbers } of rows) {
    const ofEvent = said.get(eventId) ?? new Map<string, NumbersSaid>();
    // In the order they were said: the last one stands.
    ofEvent.set(departmentKey(department), { id, numbers, saidBy: name ?? FORMER_COLLEAGUE, at: at.toISOString() });
    said.set(eventId, ofEvent);
  }
  return said;
}

/** The venue's departments in its order, each with what it was last told of this event's numbers. */
export async function departmentsOfEvent(db: Reader, event: Pick<EventRow, "id" | "venueId">): Promise<NumbersSeen["departments"]> {
  const named = await departmentsToTell(db, event.venueId);
  if (named.length === 0) return [];
  const said = (await lastSaid(db, [event.id])).get(event.id);
  return named.map((name) => ({ name, last: said?.get(departmentKey(name)) ?? null }));
}

/** The floor and the numbers that stand: their last change, and who took it in hand for all of the floor. */
async function floorOf(db: Reader, eventId: string): Promise<NumbersOnTheFloor> {
  const [change] = await db.select({ id: eventPlanChanges.id, at: eventPlanChanges.createdAt }).from(eventPlanChanges)
    .where(and(
      eq(eventPlanChanges.eventId, eventId),
      eq(eventPlanChanges.sourceKind, "event"),
      // The event's own change: a part of the day and a booking stand there by ids of their own.
      eq(eventPlanChanges.sourceId, eventId),
      eq(eventPlanChanges.requiresHallkeeperAcknowledgement, true),
      sql`${eventPlanChanges.affectedSurfaces} @> '["guest_count"]'::jsonb`,
    ))
    .orderBy(desc(eventPlanChanges.createdAt), desc(eventPlanChanges.id))
    .limit(1);
  if (change === undefined) return { state: "not_asked" };
  const [first] = await db.select({ at: eventPlanChangeAcknowledgements.createdAt, name: userDisplayName }).from(eventPlanChangeAcknowledgements)
    .leftJoin(users, eq(users.id, eventPlanChangeAcknowledgements.acknowledgedBy))
    .where(eq(eventPlanChangeAcknowledgements.changeId, change.id))
    .orderBy(asc(eventPlanChangeAcknowledgements.createdAt), asc(eventPlanChangeAcknowledgements.id))
    .limit(1);
  return first === undefined
    ? { state: "asked", since: change.at.toISOString() }
    : { state: "acknowledged", by: first.name ?? FORMER_COLLEAGUE, at: first.at.toISOString() };
}

async function seenOf(db: Reader, user: JwtUser, event: EventRow): Promise<NumbersSeen> {
  return {
    numbers: eventNumbersOf(event),
    floor: await floorOf(db, event.id),
    departments: await departmentsOfEvent(db, event),
    over: isOver(event, Date.now()),
    mayName: canSetNumbersTold(user, event.venueId),
  };
}

const liveEvent = (eventId: string) => and(eq(events.id, eventId), isNull(events.deletedAt));

/** Somebody outside the house is refused before the event is looked up, so that no answer tells them there is one. */
function admitted(user: JwtUser, event: EventRow | undefined): NumbersRefused | null {
  if (event === undefined) return NO_EVENT;
  return canAccessInternalEvent(user, event.venueId) ? null : NOT_ALLOWED;
}

/** The event's numbers, and who knows them: for everybody who works the venue's floor. */
export async function readNumbersSeen(db: Database, user: JwtUser, eventId: string): Promise<NumbersAnswer<NumbersSeen>> {
  if (!canEverAccessInternalEvent(user)) return NOT_ALLOWED;
  const [event] = await db.select().from(events).where(liveEvent(eventId)).limit(1);
  const refused = admitted(user, event);
  if (refused !== null || event === undefined) return refused ?? NO_EVENT;
  return { ok: true, data: await seenOf(db, user, event) };
}

/** One press at a time on an event, and none while its numbers are being changed. */
async function onEvent<T>(db: Database, user: JwtUser, eventId: string, press: (tx: BindConn, event: EventRow) => Promise<NumbersAnswer<T>>): Promise<NumbersAnswer<T>> {
  if (!canEverAccessInternalEvent(user)) return NOT_ALLOWED;
  // Read before it is held: nobody from another venue makes this one's people wait.
  const [found] = await db.select().from(events).where(liveEvent(eventId)).limit(1);
  const refused = admitted(user, found);
  if (refused !== null) return refused;
  return db.transaction(async (tx) => {
    const [event] = await tx.select().from(events).where(liveEvent(eventId)).for("no key update");
    if (event === undefined) return NO_EVENT;
    return isOver(event, Date.now()) ? SETTLED : press(tx, event);
  });
}

/** Whether a department's last word came after the one that a page showed, which may have been taken back meanwhile. */
async function saidSince(db: Reader, eventId: string, last: NumbersSaid, over: string | null): Promise<boolean> {
  if (over === null || last.id === over) return last.id !== over;
  const [shown] = await db.select({ at: eventNumbersTold.recordedAt }).from(eventNumbersTold)
    .where(and(eq(eventNumbersTold.id, over), eq(eventNumbersTold.eventId, eventId))).limit(1);
  return shown === undefined || Date.parse(last.at) > shown.at.getTime();
}

/** "They know": written once for a department and the numbers it was told, as they stood on the page. */
export async function sayTheyKnow(db: Database, user: JwtUser, eventId: string, { department, numbers, over }: SayTheyKnow): Promise<NumbersAnswer<NumbersSaidOf>> {
  return onEvent(db, user, eventId, async (tx, event) => {
    const before = (await departmentsOfEvent(tx, event)).find(({ name }) => departmentKey(name) === departmentKey(department));
    if (before === undefined) {
      return { ok: false, status: 409, code: DEPARTMENT_NOT_NAMED, error: `${department} is no longer on the venue’s list, so nothing was written down.` };
    }
    const { last } = before, stand = eventNumbersOf(event);
    const known = knowsNumbers(last?.numbers ?? null, numbers);
    // This page had yet to read the change: whoever has told the department since told it later.
    const newer = last !== null && !sameNumbers(numbers, stand) && knowsNumbers(last.numbers, stand) && await saidSince(tx, event.id, last, over);
    const first = !known && !newer;
    if (first) {
      await tx.insert(eventNumbersTold).values({
        venueId: event.venueId, eventId: event.id, department: before.name, kind: "told", ...numbers, saidByKind: "staff", saidBy: user.id,
      });
    }
    return { ok: true, data: { department: before.name, numbers, first, seen: await seenOf(tx, user, event) } };
  });
}

/** Takes back what somebody said of a department. Taken back already, it stays so: one row. */
export async function takeBackSaid(db: Database, user: JwtUser, eventId: string, saidId: string): Promise<NumbersAnswer<NumbersSeen>> {
  return onEvent(db, user, eventId, async (tx, event) => {
    const [said] = await tx.select({ department: eventNumbersTold.department }).from(eventNumbersTold)
      .where(and(eq(eventNumbersTold.id, saidId), eq(eventNumbersTold.eventId, event.id), eq(eventNumbersTold.kind, "told"))).limit(1);
    if (said === undefined) return NOT_SAID;
    const [already] = await tx.select({ id: eventNumbersTold.id }).from(eventNumbersTold).where(eq(eventNumbersTold.takesBackId, saidId)).limit(1);
    if (already === undefined) {
      await tx.insert(eventNumbersTold).values({
        venueId: event.venueId, eventId: event.id, department: said.department, kind: "taken_back", takesBackId: saidId, takesBackKind: "told", saidByKind: "staff", saidBy: user.id,
      });
    }
    return { ok: true, data: await seenOf(tx, user, event) };
  });
}

/** An event that is going ahead and has not been: what is still a hold may never need a kitchen. */
export const GOING_AHEAD: readonly EventStatus[] = ["confirmed", "in_planning", "ready_for_ops"];

/**
 * The venue's events of the days ahead with numbers that a department has yet
 * to be told. One that goes on now counts to its end; without an end nobody
 * knows how long that is, and it counts until it begins.
 */
export async function readNumbersToPassOn(db: Reader, venueId: string, nowMs: number): Promise<NumbersToPassOn> {
  const named = await departmentsToTell(db, venueId);
  if (named.length === 0) return { events: 0, soonest: null };
  const [venue] = await db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  const now = new Date(nowMs), until = new Date(numbersChasedUntil(nowMs, resolveRotaTimeZone(venue?.timeZone)));
  const ahead = await db.select({
    id: events.id, guestCount: events.guestCount,
    headcountGuaranteed: events.headcountGuaranteed, headcountExpected: events.headcountExpected, headcountSetFor: events.headcountSetFor,
  }).from(events)
    .where(and(
      eq(events.venueId, venueId), isNull(events.deletedAt), inArray(events.status, [...GOING_AHEAD]),
      lt(events.startsAt, until), or(gt(events.endsAt, now), and(isNull(events.endsAt), gt(events.startsAt, now))),
    ))
    .orderBy(asc(events.startsAt), asc(events.id));
  const said = await lastSaid(db, ahead.map(({ id }) => id));
  const waiting = ahead.filter((event) => stillToTell(
    named.map((name) => ({ name, last: said.get(event.id)?.get(departmentKey(name))?.numbers ?? null })), eventNumbersOf(event),
  ).length > 0);
  return { events: waiting.length, soonest: waiting[0]?.id ?? null };
}

import { and, eq, isNull } from "drizzle-orm";
import {
  EventStatusSchema,
  deriveEventStatus,
  eventStatusAgreesWithDiary,
  summariseEventBookings,
  toEventPlanAudienceRole,
  UpdateEventSchema,
  sha256Hex,
  stableCanonicalJson,
  EVENT_NUMBER_FIELDS,
  EVENT_NUMBERS_CHANGED_SINCE_SEEN,
  eventNumbersChangedSinceSeen,
  eventNumbersOf,
  type EventNumbers,
  type EventNumbersCarried,
  type EventNumbersSeen,
  type EventNumbersWritten,
  type EventPlanChangeSurface,
  type UpdateEvent,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookings, events, venues } from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { canWriteEvents, isEventWriteRole } from "../utils/query.js";
import { eventSpanFromBookings } from "./event-binding.js";
import {
  anythingCarried,
  carriedWords,
  carryExpectedNumber,
  departmentsLastTold,
  holdNumberFollowers,
  NO_FOLLOWERS,
  NOTHING_CARRIED,
} from "./event-numbers.js";
import { recordEventPlanChange } from "./event-plan-lifecycle.js";
import { wallRange } from "./booking-move-feed.js";

type EventRow = typeof events.$inferSelect;
export type EventDbConn = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];
export type EventMutationActor = Pick<JwtUser, "id" | "email" | "role" | "venueId" | "platformRole">;

export interface EventMutationPrecondition {
  /** Digest of the authoritative event read when the decision was prepared. */
  expectedStateDigest: string;
}

export type EventMutationResult =
  | { ok: true; event: EventRow; stateDigest: string; changed: boolean; numbers: EventNumbersWritten }
  | { ok: false; status: 400 | 403 | 404 | 409; code: string; error: string; details?: unknown };

/** Stable semantic basis, including fields not exposed by the legacy PATCH.
 * An updatedAt timestamp alone misses writes from other domain paths. This
 * digest binds this event only; it is not proof of a layout, quote or release.
 */
export function eventStateDigest(row: EventRow): string {
  return sha256Hex(`venviewer.event-mutation-state.v1\n${stableCanonicalJson({
    id: row.id, venueId: row.venueId, createdBy: row.createdBy,
    name: row.name, eventType: row.eventType, status: row.status,
    startsAt: row.startsAt?.toISOString() ?? null, endsAt: row.endsAt?.toISOString() ?? null,
    guestCount: row.guestCount, clientName: row.clientName,
    clientAccountId: row.clientAccountId, opportunityId: row.opportunityId,
    headcountGuaranteed: row.headcountGuaranteed, headcountExpected: row.headcountExpected,
    headcountSetFor: row.headcountSetFor, notes: row.notes,
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  })}`);
}

/** The numbers a change gives: the guest count and the expected number are one, under either name (0 is none). */
function numbersGiven(patch: UpdateEvent): EventNumbersSeen {
  const counted = patch.guestCount === 0 ? null : patch.guestCount;
  const expected = patch.headcountExpected === undefined ? counted : patch.headcountExpected;
  return {
    ...(patch.headcountGuaranteed === undefined ? {} : { headcountGuaranteed: patch.headcountGuaranteed }),
    ...(expected === undefined ? {} : { headcountExpected: expected }),
    ...(patch.headcountSetFor === undefined ? {} : { headcountSetFor: patch.headcountSetFor }),
  };
}

function numbersMoved(before: EventNumbers, after: EventNumbers): boolean {
  return EVENT_NUMBER_FIELDS.some((field) => before[field] !== after[field]);
}

function changedSurfaces(before: EventRow, after: EventRow): EventPlanChangeSurface[] {
  const surfaces: EventPlanChangeSurface[] = [];
  if (numbersMoved(eventNumbersOf(before), eventNumbersOf(after))) surfaces.push("guest_count");
  if (before.startsAt?.getTime() !== after.startsAt?.getTime()
    || before.endsAt?.getTime() !== after.endsAt?.getTime()) surfaces.push("timings");
  if (before.name !== after.name || before.eventType !== after.eventType
    || before.clientName !== after.clientName || before.notes !== after.notes) surfaces.push("service_notes");
  if (before.status !== after.status) surfaces.push("evidence");
  return surfaces;
}

/** An event's hours as the floor reads them, or that none are set. */
function eventHours(row: Pick<EventRow, "startsAt" | "endsAt">, timeZone: string): string {
  if (row.startsAt === null || row.endsAt === null) return "no hours set";
  return wallRange({ startsAt: row.startsAt, endsAt: row.endsAt }, timeZone);
}

/** One of the three numbers as the floor reads it: how a change to it is said, and how it stands. */
const NUMBER_WORDS = {
  headcountExpected: {
    first: (now: number) => `guests now ${String(now)}`,
    moved: (was: number, now: number) => `guests ${String(was)} to ${String(now)}`,
    taken: "guest count no longer set",
    stands: (count: number | null) => (count === null ? "no guest count set" : `${String(count)} guests`),
  },
  headcountGuaranteed: {
    first: (now: number) => `guaranteed now ${String(now)}`,
    moved: (was: number, now: number) => `guaranteed ${String(was)} to ${String(now)}`,
    taken: "guaranteed number no longer set",
    stands: (count: number | null) => (count === null ? "no guaranteed number" : `${String(count)} guaranteed`),
  },
  headcountSetFor: {
    first: (now: number) => `room set for ${String(now)}`,
    moved: (was: number, now: number) => `room set for ${String(now)}, not ${String(was)}`,
    taken: "number the room is set for no longer given",
    stands: (count: number | null) => (count === null ? "no number to set the room for" : `room set for ${String(count)}`),
  },
} as const;

/**
 * What an event edit changed, in the floor's words (the Day Board shows them
 * until someone acknowledges the change). Names the guests and the hours in
 * the venue's clock; for the written details it says only which changed,
 * never their words. `carried` are the records the expected number took with
 * it, said last with what they held before.
 */
export function describeEventEdit(
  before: EventRow,
  after: EventRow,
  timeZone: string,
  carried: EventNumbersCarried = NOTHING_CARRIED,
): {
  readonly summary: string;
  readonly beforeSummary: string | null;
  readonly afterSummary: string | null;
} {
  const parts: string[] = [];
  const was: string[] = [];
  const now: string[] = [];
  const held = eventNumbersOf(before);
  const given = eventNumbersOf(after);
  for (const field of ["headcountExpected", "headcountGuaranteed", "headcountSetFor"] as const) {
    const [from, to, words] = [held[field], given[field], NUMBER_WORDS[field]];
    if (from === to) continue;
    parts.push(to === null ? words.taken : from === null ? words.first(to) : words.moved(from, to));
    was.push(words.stands(from));
    now.push(words.stands(to));
  }
  if (before.startsAt?.getTime() !== after.startsAt?.getTime() || before.endsAt?.getTime() !== after.endsAt?.getTime()) {
    parts.push(`hours now ${eventHours(after, timeZone)}`);
    was.push(eventHours(before, timeZone));
    now.push(eventHours(after, timeZone));
  }
  const details: string[] = [];
  if (before.name !== after.name) details.push("name");
  if (before.eventType !== after.eventType) details.push("occasion");
  if (before.clientName !== after.clientName) details.push("client");
  if (before.notes !== after.notes) details.push("notes");
  if (details.length > 0) parts.push(`${details.join(", ")} changed`);
  if (before.status !== after.status) parts.push(`status ${before.status.replace(/_/g, " ")} to ${after.status.replace(/_/g, " ")}`);
  // Nothing of the event's own moved: only a record beside it was brought back to the number it gives.
  if (parts.length === 0) parts.push(NUMBER_WORDS.headcountExpected.stands(given.headcountExpected));
  const summary = `${after.name}: ${parts.join("; ")}. ${carriedWords(carried, held.headcountExpected, given.headcountExpected)}`.trimEnd();
  return {
    summary: summary.length <= 1000 ? summary : `${summary.slice(0, 999)}…`,
    beforeSummary: was.length === 0 ? null : was.join(" · ").slice(0, 1000),
    afterSummary: now.length === 0 ? null : now.join(" · ").slice(0, 1000),
  };
}

function dateOrNull(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

/** Shared by direct editing and future decision execution. The caller may pass
 * an existing transaction; Drizzle then nests a savepoint. The lock, merged
 * state validation, source mutation, change record and notifications succeed
 * together. No external delivery happens here.
 */
export async function updateEventCore(
  conn: EventDbConn,
  actor: EventMutationActor,
  eventId: string,
  input: UpdateEvent,
  precondition?: EventMutationPrecondition,
): Promise<EventMutationResult> {
  if (!isEventWriteRole(actor)) {
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Insufficient permissions" };
  }
  const parsed = UpdateEventSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, status: 400, code: "VALIDATION_ERROR", error: "Validation failed", details: parsed.error.issues };
  }
  if (precondition !== undefined && !/^[a-f0-9]{64}$/.test(precondition.expectedStateDigest)) {
    return { ok: false, status: 400, code: "VALIDATION_ERROR", error: "Invalid event state digest" };
  }
  const patch = parsed.data;
  const given = numbersGiven(patch);
  return conn.transaction(async (tx): Promise<EventMutationResult> => {
    // The enquiries and the deal the number goes to are held before the event,
    // the house order. Whose event it is is read first, so nobody who may not
    // write here holds anything; the refusals below say why.
    let followers = NO_FOLLOWERS;
    if (typeof given.headcountExpected === "number") {
      const [known] = await tx.select({ venueId: events.venueId }).from(events)
        .where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1);
      if (known !== undefined && canWriteEvents(actor, known.venueId)) followers = await holdNumberFollowers(tx, eventId);
    }
    // FOR NO KEY UPDATE, as a writer that deletes no event takes one: a booking being
    // written onto it holds FOR KEY SHARE through its key, and may next want
    // the enquiry held above.
    const [row] = await tx.select().from(events)
      .where(and(eq(events.id, eventId), isNull(events.deletedAt))).limit(1).for("no key update");
    if (row === undefined) return { ok: false, status: 404, code: "NOT_FOUND", error: "Event not found" };
    if (!canWriteEvents(actor, row.venueId)) {
      return { ok: false, status: 403, code: "FORBIDDEN", error: "Insufficient permissions" };
    }
    if (precondition !== undefined && eventStateDigest(row) !== precondition.expectedStateDigest) {
      return { ok: false, status: 409, code: "EVENT_STATE_CHANGED", error: "The event changed. Prepare the decision again using the current event." };
    }

    // The numbers as the person read them. One a colleague has set to
    // something else since is never written over unseen; one that both set to
    // the same is no quarrel.
    const stood = eventNumbersOf(row);
    if (patch.seen !== undefined) {
      const fields = eventNumbersChangedSinceSeen(stood, patch.seen, given);
      if (fields.length > 0) {
        return {
          ok: false,
          status: 409,
          code: EVENT_NUMBERS_CHANGED_SINCE_SEEN,
          error: "This event's numbers have changed since you read them, so nothing was saved.",
          details: { fields, numbers: stood },
        };
      }
    }

    // The bind: an event's status follows its Diary bookings
    // (deriveEventStatus). People may record the steps the bookings allow
    // (proposed while options stand; in planning, ready for ops, executed and
    // closed while a confirmed booking stands), never a status the Diary
    // contradicts. The bookings are read after the event lock, so a booking
    // write committed meanwhile is seen.
    if (patch.status !== undefined && patch.status !== row.status) {
      const held = await tx.select({ kind: bookings.kind, status: bookings.status, deletedAt: bookings.deletedAt })
        .from(bookings)
        .where(eq(bookings.eventId, row.id));
      const summary = summariseEventBookings(held);
      if (!eventStatusAgreesWithDiary(patch.status, summary)) {
        const current = EventStatusSchema.parse(row.status);
        return {
          ok: false,
          status: 409,
          code: "EVENT_STATUS_FOLLOWS_DIARY",
          error: "This event's status follows its bookings in the Diary. Confirm, release or cancel the booking there.",
          details: { requested: patch.status, diaryStatus: deriveEventStatus(current, summary) },
        };
      }
    }

    const numbers: EventNumbers = { ...stood, ...given };
    const expectedMoved = numbers.headcountExpected !== stood.headcountExpected;
    const next: EventRow = {
      ...row,
      name: patch.name ?? row.name,
      eventType: patch.eventType === undefined ? row.eventType : patch.eventType,
      status: patch.status ?? row.status,
      startsAt: patch.startsAt === undefined ? row.startsAt : dateOrNull(patch.startsAt),
      endsAt: patch.endsAt === undefined ? row.endsAt : dateOrNull(patch.endsAt),
      guestCount: expectedMoved ? numbers.headcountExpected ?? 0 : row.guestCount,
      headcountExpected: expectedMoved ? numbers.headcountExpected : row.headcountExpected,
      headcountGuaranteed: numbers.headcountGuaranteed,
      headcountSetFor: numbers.headcountSetFor,
      clientName: patch.clientName === undefined ? row.clientName : patch.clientName,
      notes: patch.notes === undefined ? row.notes : patch.notes,
    };
    if (next.startsAt !== null && next.endsAt !== null && next.endsAt <= next.startsAt) {
      return { ok: false, status: 400, code: "VALIDATION_ERROR", error: "Event end must be after its start" };
    }
    // Its hours follow the same bookings (syncEventStatus): other ones would
    // stand only until the next change in the Diary put these back, unsaid.
    // An end is judged where it is given, so hours that already differ can be
    // put right one end at a time. With no live booking the event's hours are
    // its own.
    if (row.startsAt?.getTime() !== next.startsAt?.getTime() || row.endsAt?.getTime() !== next.endsAt?.getTime()) {
      const held = await tx.select({
        kind: bookings.kind, status: bookings.status, deletedAt: bookings.deletedAt, startsAt: bookings.startsAt, endsAt: bookings.endsAt,
      }).from(bookings).where(eq(bookings.eventId, row.id));
      const span = eventSpanFromBookings(held);
      const startIsAnother = patch.startsAt !== undefined && next.startsAt?.getTime() !== span?.startsAt.getTime();
      const endIsAnother = patch.endsAt !== undefined && next.endsAt?.getTime() !== span?.endsAt.getTime();
      if (span !== null && (startIsAnother || endIsAnother)) {
        return {
          ok: false,
          status: 409,
          code: "EVENT_TIMES_FOLLOW_DIARY",
          error: "This event's hours follow its bookings in the Diary, so nothing was changed. Move the booking there.",
          details: { diaryStartsAt: span.startsAt.toISOString(), diaryEndsAt: span.endsAt.toISOString() },
        };
      }
    }
    const affectedSurfaces = changedSurfaces(row, next);
    const carried = await carryExpectedNumber(tx, {
      eventId: row.id, followers, was: stood.headcountExpected, now: numbers.headcountExpected,
    });
    // Whom somebody tells by hand, as that stands now and not as it stood when the form was opened.
    const written: EventNumbersWritten = { ...numbers, carried, ...(Object.keys(given).length === 0 ? {} : { departments: await departmentsLastTold(tx, next) }) };
    // The event already says all of it. A deal or an enquiry that said another
    // number is put right and recorded, and nobody is asked again to
    // acknowledge what they have already been told.
    const eventMoved = affectedSurfaces.length > 0;
    if (!eventMoved && !anythingCarried(carried)) {
      return { ok: true, event: row, stateDigest: eventStateDigest(row), changed: false, numbers: written };
    }
    const [updated] = eventMoved ? await tx.update(events).set({
      name: next.name, eventType: next.eventType, status: next.status,
      startsAt: next.startsAt, endsAt: next.endsAt, guestCount: next.guestCount,
      headcountGuaranteed: next.headcountGuaranteed, headcountExpected: next.headcountExpected, headcountSetFor: next.headcountSetFor,
      clientName: next.clientName, notes: next.notes, updatedAt: new Date(),
    }).where(and(eq(events.id, row.id), eq(events.venueId, row.venueId), isNull(events.deletedAt))).returning() : [row];
    if (updated === undefined) throw new Error("Locked event update returned no row");

    const requiresAcknowledgement = affectedSurfaces.some(surface => surface !== "evidence");
    const [venue] = await tx.select({ timezone: venues.timezone }).from(venues).where(eq(venues.id, updated.venueId)).limit(1);
    const words = describeEventEdit(row, updated, venue?.timezone ?? "Europe/London", carried);
    await recordEventPlanChange(tx, {
      eventId: updated.id, venueId: updated.venueId,
      actorUserId: actor.id, actorRole: toEventPlanAudienceRole(actor.role), actorLabel: actor.email,
      sourceKind: "event", sourceId: updated.id, title: "Event plan updated",
      summary: words.summary,
      beforeSummary: words.beforeSummary, afterSummary: words.afterSummary,
      affectedSurfaces: eventMoved ? affectedSurfaces : ["guest_count"], audienceRoles: ["staff", "hallkeeper"],
      ...(eventMoved ? {} : { noticeRoles: [] }),
      riskLevel: requiresAcknowledgement ? "attention" : "info",
      requiresHallkeeperAcknowledgement: requiresAcknowledgement,
      actionPath: `/ops/events/${updated.id}`,
    });
    return { ok: true, event: updated, stateDigest: eventStateDigest(updated), changed: true, numbers: written };
  });
}

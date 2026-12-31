import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  BOOKING_MOVED_AGAIN,
  BookingReadinessSchema,
  BookViewingSchema,
  BringAlongSchema,
  JoinOptionsQuerySchema,
  JoinOptionsSchema,
  ConvertEnquirySchema,
  CreateBookingSchema,
  TransitionBookingSchema,
  UpdateBookingSchema,
  VIEWING_BOOKING_KIND,
  isBookingEnquiry,
  type DayLeftBehind,
  type DiaryCommand,
} from "@omnitwin/types";
import { z } from "zod";
import { bookings, enquiries, spaces } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { emit, type EventPayload } from "../observability/event-bus.js";
import {
  canWriteBookings,
  createBookingCore,
  DIARY_WRITE_ROLES,
  HOLD_OWNER_ROLES,
  loadAccessibleBooking,
  OWNER_VENUE_MISMATCH,
  ownerWorksAtVenue,
  pgErrorCode,
  PG_CHECK_VIOLATION,
  PG_UNIQUE_VIOLATION,
  serializeBooking,
  transitionBookingCore,
  updateBookingCore,
  type BookingMutationDeny,
  type BookingRow,
} from "../services/booking-mutations.js";
import {
  ackToHttpReply,
  executeDiaryCommand,
  executeRecorded,
  realDiaryCommandDeps,
} from "../services/diary-commands.js";
import { bringAlong, movedAgain, startLeft, tellLeftBehind } from "../services/moved-date.js";
import { announcePromotionNotices, loadPromotionDraft } from "../services/hold-promotion.js";
import { bookingReadiness } from "../services/booking-readiness.js";
import { readyToConfirm } from "../services/ready-to-confirm.js";
import { joinOptions } from "../services/join-booking.js";
import { BOOKING_TITLE_LENGTH } from "../services/event-binding.js";
import { ensureEnquiryEvent, enquiryTitleName } from "../services/enquiry-event.js";
import { ENQUIRY_NOT_FOUND, holdFromEnquiryCore } from "../services/enquiry-hold.js";
import { lockLiveRoom } from "../services/room-liveness.js";
import { canManageCommercial, canReadDiary } from "../utils/query.js";

// ---------------------------------------------------------------------------
// Booking write surface (T-487/T-488/T-491; Canon §1–§3).
//
// The Diary's commitment axis over HTTP. Since T-537 the create/update/
// transition handlers are thin adapters over the mutation cores in
// services/booking-mutations.ts — the SAME cores the /ws/diary command
// channel dispatches (Canon §9: one validation dialect, two transports).
// Hold hygiene, the two-layer state machine, and the exclusion-constraint
// ink-race arbitration (23P01 → calm 409) all live in the cores now; this
// file only parses, delegates, publishes, and shapes replies.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });

/** GET /bookings reads exactly one enquiry's bookings: a missing, malformed,
 *  repeated or unknown parameter is a 400, never a wider read. */
const EnquiryBookingsQuery = z.object({ enquiryId: z.uuid() }).strict();

/** GET /bookings/ready-to-confirm is asked for one venue. */
const VenueQuery = z.object({ venueId: z.uuid() }).strict();

/** Far above the bookings any one enquiry holds; the list is never paged. */
const ENQUIRY_BOOKINGS_LIMIT = 100;

// Who a hold made from an enquiry is titled after, offered here as it always
// was; it lives with the enquiry's event, which is named the same way.
export { enquiryTitleName };

function validationError(reply: FastifyReply, details: unknown): FastifyReply {
  return reply.status(400).send({
    error: "Validation failed",
    code: "VALIDATION_ERROR",
    details,
  });
}

function sendDeny(reply: FastifyReply, deny: BookingMutationDeny): FastifyReply {
  return reply.status(deny.status).send({
    error: deny.error,
    code: deny.code,
    ...(deny.details === undefined ? {} : { details: deny.details }),
  });
}

type DiaryChangeKind = EventPayload<"diary.changed">["kind"];

/** Emit AFTER the mutation's transaction has committed (Canon §9: commit →
 *  broadcast). Fire-and-forget — the hot path never waits on subscribers. */
function publishDiaryChanged(
  request: FastifyRequest,
  venueId: string,
  kind: DiaryChangeKind,
  bookingId: string,
): void {
  emit(request.log, "diary.changed", {
    venueId,
    kind,
    bookingId,
    actorUserId: request.user.id,
    at: new Date().toISOString(),
  });
}

export { serializeBooking } from "../services/booking-mutations.js";

// --- REST command idempotency (T-538) --------------------------------------
// A mutation carrying an `Idempotency-Key` header (a client-minted uuid
// commandId) runs THROUGH executeDiaryCommand — the same envelope dispatch,
// diary_commands ledger, savepoint law, and replay authorization the
// /ws/diary transport uses. One dialect, two transports, ONE ledger: a
// resend across EITHER transport replays the recorded outcome instead of
// re-executing. Keyless requests take the exact pre-T-538 path.

const IdempotencyKeyValue = z.uuid();

type IdempotencyHeader =
  | { readonly kind: "absent" }
  | { readonly kind: "invalid" }
  | { readonly kind: "key"; readonly commandId: string };

function readIdempotencyKey(request: FastifyRequest): IdempotencyHeader {
  const raw = request.headers["idempotency-key"];
  if (raw === undefined) return { kind: "absent" };
  const parsed = IdempotencyKeyValue.safeParse(raw);
  if (!parsed.success) return { kind: "invalid" };
  return { kind: "key", commandId: parsed.data };
}

function invalidIdempotencyKey(reply: FastifyReply): FastifyReply {
  return validationError(reply, [
    { path: ["idempotency-key"], message: "Idempotency-Key must be a uuid" },
  ]);
}

/** Dispatch a keyed mutation through the command path and shape the reply
 *  exactly like the keyless adapters (plus the Idempotency-Replay header). */
async function runKeyedCommand(
  db: Database,
  request: FastifyRequest,
  reply: FastifyReply,
  command: DiaryCommand,
): Promise<FastifyReply> {
  const actorVenueId = request.user.venueId;
  if (actorVenueId === null) {
    // The ledger records the actor's venue scope (the ws door has the same
    // requirement — "the diary is a venue surface"). Keyless requests from
    // the same actor are unaffected.
    return reply.status(400).send({
      error: "Idempotent diary writes require a venue-scoped session",
      code: "IDEMPOTENCY_REQUIRES_VENUE",
    });
  }
  const execution = await executeDiaryCommand(
    db,
    request.user,
    actorVenueId,
    command,
    realDiaryCommandDeps(db, request.log),
  );
  if (execution.changed !== null) {
    // Fresh commit → broadcast, exactly like the keyless adapters (the
    // booking's own venue scopes the event). Replays publish nothing.
    publishDiaryChanged(
      request,
      execution.ack.booking?.venueId ?? actorVenueId,
      execution.changed.kind,
      execution.changed.bookingId,
    );
    announcePromotionNotices(request.log, execution.changed.notices);
  }
  const http = ackToHttpReply(command.kind, execution.ack);
  return reply
    .status(http.status)
    .header("idempotency-replay", String(http.replay))
    .send(http.body);
}

export async function bookingRoutes(
  server: FastifyInstance,
  opts: { db: Database },
): Promise<void> {
  const { db } = opts;

  server.post("", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = CreateBookingSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const key = readIdempotencyKey(request);
    if (key.kind === "invalid") return invalidIdempotencyKey(reply);
    if (key.kind === "key") {
      return runKeyedCommand(db, request, reply, {
        kind: "booking.create",
        commandId: key.commandId,
        payload: parsed.data,
      });
    }

    const result = await createBookingCore(db, request.user, parsed.data);
    if (!result.ok) return sendDeny(reply, result);
    publishDiaryChanged(request, result.booking.venueId, result.changeKind, result.booking.id);
    announcePromotionNotices(request.log, result.promotionNotices);
    return reply.status(result.status).send({ data: serializeBooking(result.booking) });
  });

  // An enquiry's own live bookings (T-635): the Enquiries desk reads where an
  // enquiry stands in the Diary. Live is the Diary's meaning (isLiveBooking:
  // active and not deleted), and only in rooms the Diary still shows, so
  // nothing comes back that GET /calendar would not draw. Gated as the Diary
  // is, by canReadDiary at the enquiry's venue: an unknown enquiry is 404, one
  // the caller may not read is 403, as GET /:id answers for a booking.
  server.get("", { preHandler: [authenticate] }, async (request, reply) => {
    const query = EnquiryBookingsQuery.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);

    const [enquiry] = await db
      .select({ id: enquiries.id, venueId: enquiries.venueId })
      .from(enquiries)
      .where(eq(enquiries.id, query.data.enquiryId))
      .limit(1);
    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "ENQUIRY_NOT_FOUND" });
    }
    if (!canReadDiary(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    }

    const rows = await db
      .select({ booking: bookings })
      .from(bookings)
      // The calendar's rooms: this venue's spaces that are not soft-deleted.
      .innerJoin(spaces, and(
        eq(spaces.id, bookings.spaceId),
        eq(spaces.venueId, enquiry.venueId),
        isNull(spaces.deletedAt),
      ))
      .where(and(
        eq(bookings.enquiryId, enquiry.id),
        eq(bookings.venueId, enquiry.venueId),
        eq(bookings.status, "active"),
        isNull(bookings.deletedAt),
      ))
      .orderBy(asc(bookings.startsAt), asc(bookings.id))
      .limit(ENQUIRY_BOOKINGS_LIMIT);
    return { data: rows.map((row) => serializeBooking(row.booking)) };
  });

  // The soonest booking that can be confirmed by the venue's rule, for the
  // first screen (T-1116). Only whoever may confirm one is answered: it is
  // there for one press.
  server.get("/ready-to-confirm", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const query = VenueQuery.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);
    if (!canWriteBookings(request.user, query.data.venueId)) {
      return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    }
    return { data: await readyToConfirm(db, query.data.venueId, new Date()) };
  });

  // What a booking has on record of what its venue's rule asks for, what is
  // missing, and what it was confirmed on (T-1116). Read by whoever reads the
  // booking; the sums only by whoever works the pipeline.
  server.get("/:id/readiness", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const row = await loadAccessibleBooking(db, request.user, params.data.id);
    if ("ok" in row) return sendDeny(reply, row);
    const seesSums = canManageCommercial(request.user, row.venueId);
    return { data: BookingReadinessSchema.parse(await bookingReadiness(db, row, seesSums, HOLD_OWNER_ROLES)) };
  });

  // Whose this booking could be: the venue's open enquiries and accepted
  // proposals (services/join-booking.ts). Read by whoever may join it, which is
  // PATCH /bookings/:id with that one's event.
  server.get("/:id/join-options", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const query = JoinOptionsQuerySchema.safeParse(request.query);
    if (!query.success) return validationError(reply, query.error.issues);
    const row = await loadAccessibleBooking(db, request.user, params.data.id);
    if ("ok" in row) return sendDeny(reply, row);
    if (!canWriteBookings(request.user, row.venueId)) return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    return { data: JoinOptionsSchema.parse(await joinOptions(db, row, query.data.q)) };
  });

  server.get("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    // One copy of the fetch + venue policy — the same loadAccessibleBooking
    // the mutation cores use (reviewer P2, T-537). Wire shape unchanged:
    // 404 BOOKING_NOT_FOUND / 403 FORBIDDEN, exactly as before.
    const row = await loadAccessibleBooking(db, request.user, params.data.id);
    if ("ok" in row) return sendDeny(reply, row);
    return { data: serializeBooking(row) };
  });

  // The drafted email for a hold that has become 1st option (Blake, 26 Sep):
  // composed for the person reading it, addressed to the client of record,
  // and never sent from here. A person reads it and sends it themselves.
  server.get("/:id/promotion-draft", { preHandler: [authenticate] }, async (request, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const result = await loadPromotionDraft(db, request.user, params.data.id);
    if (!result.ok) return reply.status(result.status).send({ error: result.error, code: result.code });
    return { data: result.draft };
  });

  server.patch("/:id", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const parsed = UpdateBookingSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const key = readIdempotencyKey(request);
    if (key.kind === "invalid") return invalidIdempotencyKey(reply);
    if (key.kind === "key") {
      return runKeyedCommand(db, request, reply, {
        kind: "booking.update",
        commandId: key.commandId,
        bookingId: params.data.id,
        payload: parsed.data,
      });
    }

    // Refused before the database is asked for anything, as the core refuses it.
    if (!DIARY_WRITE_ROLES.has(request.user.role)) return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    // What still carries the day it left is read before the move commits, for this answer alone (T-948).
    let leftBehind: DayLeftBehind | null | undefined;
    const result = await db.transaction(async (tx) => {
      const change = await updateBookingCore(tx, request.user, params.data.id, parsed.data);
      const left = change.ok ? startLeft(parsed.data, change.startedAt ?? null) : null;
      if (left !== null) leftBehind = await tellLeftBehind(tx, request.user, params.data.id, left, request.log);
      return change;
    });
    if (!result.ok) return sendDeny(reply, result);
    publishDiaryChanged(request, result.booking.venueId, result.changeKind, result.booking.id);
    announcePromotionNotices(request.log, result.promotionNotices);
    return { data: serializeBooking(result.booking), ...(leftBehind === undefined ? {} : { leftBehind }) };
  });

  // The enquiry and the deal that still carry the day a moved booking left are brought to its new one (T-948): a press
  // of its own, never done by the move. It writes the dates it names and only where they are still what the person saw.
  server.post("/:id/bring-along", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const parsed = BringAlongSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const result = await bringAlong(db, request.user, params.data.id, parsed.data, request.log);
    if (!result.ok && result.code === BOOKING_MOVED_AGAIN) {
      return reply.status(result.status).send({
        error: result.error, code: result.code, details: await movedAgain(db, request.user, params.data.id, parsed.data.from),
      });
    }
    if (!result.ok) return sendDeny(reply, result);
    return { data: result.answer };
  });

  server.post("/:id/transition", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return validationError(reply, params.error.issues);
    const parsed = TransitionBookingSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);

    const key = readIdempotencyKey(request);
    if (key.kind === "invalid") return invalidIdempotencyKey(reply);
    if (key.kind === "key") {
      return runKeyedCommand(db, request, reply, {
        kind: "booking.transition",
        commandId: key.commandId,
        bookingId: params.data.id,
        payload: parsed.data,
      });
    }

    const result = await transitionBookingCore(db, request.user, params.data.id, parsed.data);
    if (!result.ok) return sendDeny(reply, result);
    publishDiaryChanged(request, result.booking.venueId, result.changeKind, result.booking.id);
    announcePromotionNotices(request.log, result.promotionNotices);
    return {
      data: serializeBooking(result.booking),
      // The Canon §3 human ping: promotions ride the response so the caller
      // can tell someone "this hold is now 1st option".
      resequence: result.resequence ?? null,
    };
  });

  // Enquiry→hold conversion (T-496; Canon §12 P0 "enquiry→hold"), written by
  // services/enquiry-hold.ts. REST-only for now: the tray conversion is not a
  // board-latency surface, so it is deliberately NOT a ws command kind
  // (architecture doc §13). It carries an Idempotency-Key like the commands,
  // on the same record, so a hold whose answer was lost is asked for again
  // without a second one being made (T-1031).
  server.post("/from-enquiry", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = ConvertEnquirySchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const input = parsed.data;

    const key = readIdempotencyKey(request);
    if (key.kind === "invalid") return invalidIdempotencyKey(reply);
    if (key.kind === "key") {
      // Recorded at the enquiry's own venue: a platform admin may have none.
      const [asked] = await db
        .select({ venueId: enquiries.venueId })
        .from(enquiries)
        .where(eq(enquiries.id, input.enquiryId))
        .limit(1);
      if (asked === undefined) return sendDeny(reply, ENQUIRY_NOT_FOUND);
      if (!canWriteBookings(request.user, asked.venueId)) {
        return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
      }
      const execution = await executeRecorded(
        db,
        request.user,
        asked.venueId,
        { commandId: key.commandId, kind: "enquiry.convert" },
        (tx) => holdFromEnquiryCore(tx, request.user, input),
        realDiaryCommandDeps(db, request.log),
      );
      if (execution.changed !== null) {
        publishDiaryChanged(request, execution.changed.venueId, execution.changed.kind, execution.changed.bookingId);
      }
      const http = ackToHttpReply("enquiry.convert", execution.ack);
      return reply.status(http.status).header("idempotency-replay", String(http.replay)).send(http.body);
    }

    const result = await holdFromEnquiryCore(db, request.user, input);
    if (!result.ok) return sendDeny(reply, result);
    publishDiaryChanged(request, result.booking.venueId, result.changeKind, result.booking.id);
    return reply.status(result.status).send({ data: serializeBooking(result.booking) });
  });

  // A viewing booked for an enquiry (migration 0100): a show-round of a room,
  // hosted by its owner (by default whoever books it). Gated as the hold
  // conversion is, by the Diary's write roles at the enquiry's venue. It
  // takes no event itself (its enquiry gets one: ensureEnquiryEvent below),
  // carries no hold's hygiene and never blocks a date: the
  // conflict engine says when it overlaps a confirmed booking or another
  // viewing. Show-rounds per booking, a funnel measure, counts these. The same
  // viewing asked for twice (a double press, a retry) is booked once: the
  // second answer is the first viewing (bookings_viewing_once). One asked for
  // again with another end, host, title or note is not the same viewing: it
  // is refused with the viewing that stands, which keeps its own.
  server.post("/viewings", { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = BookViewingSchema.safeParse(request.body);
    if (!parsed.success) return validationError(reply, parsed.error.issues);
    const input = parsed.data;

    const [enquiry] = await db
      .select({
        id: enquiries.id,
        venueId: enquiries.venueId,
        spaceId: enquiries.spaceId,
        roomChosen: enquiries.roomChosen,
        name: enquiries.name,
        email: enquiries.email,
        guestPhone: enquiries.guestPhone,
        state: enquiries.state,
        eventType: enquiries.eventType,
      })
      .from(enquiries)
      .where(eq(enquiries.id, input.enquiryId))
      .limit(1);
    if (enquiry === undefined) {
      return reply.status(404).send({ error: "Enquiry not found", code: "ENQUIRY_NOT_FOUND" });
    }
    if (!canWriteBookings(request.user, enquiry.venueId)) {
      return reply.status(403).send({ error: "Forbidden", code: "FORBIDDEN" });
    }
    // A viewing is shown to someone asking to book a room: never for a draft
    // nobody has sent, nor for a request that books nothing (workspace access,
    // an enquiry about Venviewer itself).
    if (enquiry.state === "draft" || !isBookingEnquiry(enquiry.eventType)) {
      return reply.status(422).send({
        error: "A viewing is booked for an enquiry asking to book a room.",
        code: "NOT_A_BOOKING_ENQUIRY",
      });
    }
    // The room the guest chose, or one someone chooses: never the room an
    // enquiry that named none is only filed under (roadmap N6).
    if (input.spaceId === undefined && !enquiry.roomChosen) {
      return reply.status(400).send({
        error: "Choose a room for this viewing. The guest did not choose one.",
        code: "ROOM_NOT_CHOSEN",
      });
    }
    const spaceId = input.spaceId ?? enquiry.spaceId;
    const [space] = await db
      .select({ id: spaces.id, venueId: spaces.venueId })
      .from(spaces)
      .where(and(eq(spaces.id, spaceId), isNull(spaces.deletedAt)))
      .limit(1);
    if (space === undefined || space.venueId !== enquiry.venueId) {
      return reply.status(400).send({ error: "The space does not belong to this venue", code: "SPACE_VENUE_MISMATCH" });
    }
    const ownerUserId = input.ownerUserId ?? request.user.id;
    if (!(await ownerWorksAtVenue(db, ownerUserId, enquiry.venueId))) {
      return reply.status(OWNER_VENUE_MISMATCH.status).send({ error: OWNER_VENUE_MISMATCH.error, code: OWNER_VENUE_MISMATCH.code });
    }
    const title = input.title ?? enquiryTitleName(enquiry).slice(0, BOOKING_TITLE_LENGTH);
    const notes = input.notes ?? null;

    try {
      // The room as it stands now, held until the viewing is written, so a
      // room being deleted never takes it (admin-venues-3).
      const created = await db.transaction(async (tx): Promise<BookingRow | "room_deleted" | undefined> => {
        if (!(await lockLiveRoom(tx, enquiry.venueId, spaceId))) return "room_deleted";
        // A viewing works the enquiry: the enquiry gets its event now, locked
        // before the viewing that references it is written
        // (services/enquiry-event.ts). The viewing itself never has one. A
        // refusal (a closed enquiry, or one whose records reach several
        // events) is no error: the viewing is booked.
        await ensureEnquiryEvent(tx, enquiry.id, request.user.id);
        const [row] = await tx
          .insert(bookings)
          .values({
            // No event, ever: the column's default, and
            // bookings_viewing_has_no_event refuses any other.
            venueId: enquiry.venueId,
            spaceId,
            kind: VIEWING_BOOKING_KIND,
            status: "active",
            title,
            eventType: null,
            startsAt: new Date(input.startsAt),
            endsAt: new Date(input.endsAt),
            rank: null,
            jointFlag: false,
            ownerUserId,
            notes,
            createdBy: request.user.id,
            enquiryId: enquiry.id,
          })
          .returning();
        return row;
      });
      if (created === "room_deleted") {
        return await reply.status(400).send({ error: "The space does not belong to this venue", code: "SPACE_VENUE_MISMATCH" });
      }
      if (created === undefined) {
        return await reply.status(500).send({ error: "Failed to book the viewing", code: "BOOKING_CREATE_FAILED" });
      }
      publishDiaryChanged(request, created.venueId, "booking.created", created.id);
      return await reply.status(201).send({ data: serializeBooking(created) });
    } catch (error) {
      const code = pgErrorCode(error);
      if (code === PG_UNIQUE_VIOLATION) {
        const [booked] = await db.select().from(bookings).where(and(
          eq(bookings.enquiryId, enquiry.id),
          eq(bookings.spaceId, spaceId),
          eq(bookings.startsAt, new Date(input.startsAt)),
          eq(bookings.kind, VIEWING_BOOKING_KIND),
          eq(bookings.status, "active"),
          isNull(bookings.deletedAt),
        )).limit(1);
        if (booked !== undefined) {
          // Answered as booked only when it is what this request would have
          // written: the viewing that stands keeps its own end, host, title
          // and note, so "booked" over a different one would say they were
          // saved when they were not.
          // A host id may be asked for in capitals; the database gives it
          // back in small letters, and it is the same person either way.
          const same = booked.endsAt.getTime() === new Date(input.endsAt).getTime()
            && booked.ownerUserId?.toLowerCase() === ownerUserId.toLowerCase()
            && booked.title === title
            && booked.notes === notes;
          if (same) return reply.status(200).send({ data: serializeBooking(booked) });
          return reply.status(409).send({
            error: "This enquiry already has a viewing in that room at that start, with a different end, host, title or note. Nothing was booked or changed.",
            code: "VIEWING_EXISTS",
            details: { booking: serializeBooking(booked) },
          });
        }
      }
      if (code === PG_CHECK_VIOLATION) {
        return reply.status(400).send({ error: "Booking violates a database integrity rule", code: "BOOKING_INTEGRITY_VIOLATION" });
      }
      throw error;
    }
  });
}

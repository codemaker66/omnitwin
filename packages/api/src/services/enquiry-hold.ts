import { and, eq, isNull } from "drizzle-orm";
import { HOLDABLE_ENQUIRY_STATES, type ConvertEnquiryInput } from "@omnitwin/types";
import { bookings, enquiries, spaces } from "../db/schema.js";
import {
  canWriteBookings,
  OWNER_VENUE_MISMATCH,
  ownerWorksAtVenue,
  pgErrorCode,
  PG_CHECK_VIOLATION,
  type BookingDbConn,
  type BookingMutationDeny,
  type BookingMutationResult,
  type BookingRow,
  type MutationActor,
} from "./booking-mutations.js";
import { bindBookingToEvent, occasionAsHeld, syncEventStatus } from "./event-binding.js";
import { enquiryEventNaming } from "./enquiry-event.js";
import { lockRoomOptions, optionTaken } from "./hold-option.js";
import { lockLiveRoom } from "./room-liveness.js";

// ---------------------------------------------------------------------------
// Enquiry→hold conversion (T-496; Canon §12 P0 "enquiry→hold"). Always a
// hold, always hygienic — the schema requires the quartet. The enquiry's
// own lifecycle is deliberately untouched: the commitment axis and the
// enquiry axis stay independent (Canon §1); provenance lives on
// bookings.enquiry_id. Since the bind (migration 0090) the hold is born
// with its event: the enquiry's event when it already has one, otherwise a
// new one (services/event-binding.ts).
//
// The guest may withdraw, or a colleague decline them, while the drawer is
// open (T-1031): the enquiry's stage is judged again where the hold is
// written, under the enquiry's lock, and a closed one holds no date.
// ---------------------------------------------------------------------------

export const ENQUIRY_NOT_FOUND: BookingMutationDeny = {
  ok: false, status: 404, code: "ENQUIRY_NOT_FOUND", error: "Enquiry not found",
};

const SPACE_VENUE_MISMATCH: BookingMutationDeny = {
  ok: false, status: 400, code: "SPACE_VENUE_MISMATCH", error: "The space does not belong to this venue",
};

const ENQUIRY_CHANGED: BookingMutationDeny = {
  ok: false, status: 409, code: "ENQUIRY_CHANGED",
  error: "This enquiry changed while the hold was being made. Open it again and hold the date.",
};

const CLOSED_WORDS: Readonly<Record<string, string>> = {
  draft: "has not been sent yet",
  rejected: "has been declined",
  withdrawn: "has been withdrawn",
  archived: "has been closed",
};

export const ENQUIRY_CLOSED = "ENQUIRY_CLOSED";

function enquiryClosed(state: string): BookingMutationDeny {
  return {
    ok: false,
    status: 409,
    code: ENQUIRY_CLOSED,
    error: `This enquiry ${CLOSED_WORDS[state] ?? "is no longer open"}, so no date was held for it.`,
    details: { state },
  };
}

/** Thrown so a refusal, or an insert that returned no row, takes a newly made
 *  event back with it. */
class HoldNotWritten extends Error {}

export async function holdFromEnquiryCore(
  conn: BookingDbConn,
  actor: MutationActor,
  input: ConvertEnquiryInput,
): Promise<BookingMutationResult> {
  const [enquiry] = await conn
    .select()
    .from(enquiries)
    .where(eq(enquiries.id, input.enquiryId))
    .limit(1);
  if (enquiry === undefined) return ENQUIRY_NOT_FOUND;
  if (!canWriteBookings(actor, enquiry.venueId)) {
    return { ok: false, status: 403, code: "FORBIDDEN", error: "Forbidden" };
  }

  // An enquiry whose guest named no room is only filed under one (roadmap
  // N6), so its hold takes the room someone chose, never the filing room.
  if (input.spaceId === undefined && !enquiry.roomChosen) {
    return {
      ok: false, status: 400, code: "ROOM_NOT_CHOSEN",
      error: "Choose a room for this hold. The guest did not choose one.",
    };
  }
  const spaceId = input.spaceId ?? enquiry.spaceId;
  const [space] = await conn
    .select({ id: spaces.id, venueId: spaces.venueId })
    .from(spaces)
    .where(and(eq(spaces.id, spaceId), isNull(spaces.deletedAt)))
    .limit(1);
  if (space === undefined || space.venueId !== enquiry.venueId) return SPACE_VENUE_MISMATCH;
  if (!(await ownerWorksAtVenue(conn, input.ownerUserId, enquiry.venueId))) return OWNER_VENUE_MISMATCH;

  // The hold's default title, "<who> — <occasion>" cut to a booking title's
  // length, and the client name for the event, which the Diary card and the
  // handoff pack carry: none when the enquiry's name is an email address
  // (N7, A4), since a guest who gave no name is filed under their email and
  // a name can hold another address; none either for a caller filed under the
  // number they rang from. One statement of it, shared with the
  // event an enquiry gets when it is first worked (enquiryEventNaming).
  const naming = enquiryEventNaming(enquiry);
  const clientName = naming.clientName;
  const title = input.title ?? naming.title;
  // A new event takes the hold's title unless it holds an email address,
  // which eventNameFor counts as no title (the bind itself drops only an
  // address cut at 200 characters, titleWithoutEnquiryEmail, and a caller's
  // number, titleWithoutCallersNumber): the event is
  // then named by its occasion and day.
  // The guest's own occasion can be longer than a booking holds: cut as the
  // event's is, never refused for its length.
  const eventType = occasionAsHeld(input.eventType ?? enquiry.eventType);
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);

  try {
    // The bind: the hold joins the event this enquiry's other holds already
    // have (a second room for the same wedding), or makes the enquiry's
    // first event, in the hold's own transaction. The enquiry row is locked
    // while it does, so two holds pencilled at once still share one event.
    return await conn.transaction(async (tx): Promise<BookingMutationResult> => {
      if (input.rank !== undefined) await lockRoomOptions(tx, spaceId);
      // The room as it stands now, held until this commits, so a room
      // being deleted never takes the hold (admin-venues-3).
      if (!(await lockLiveRoom(tx, enquiry.venueId, spaceId))) return SPACE_VENUE_MISMATCH;
      // The enquiry as it stands now, held as the bind below holds it.
      const [asked] = await tx
        .select({ state: enquiries.state })
        .from(enquiries)
        .where(eq(enquiries.id, enquiry.id))
        .limit(1)
        .for("no key update");
      if (asked === undefined) return ENQUIRY_CHANGED;
      if (!HOLDABLE_ENQUIRY_STATES.includes(asked.state)) return enquiryClosed(asked.state);
      if (input.rank !== undefined) {
        const taken = await optionTaken(tx, {
          spaceId, startsAt, endsAt, rank: input.rank, jointFlag: input.jointFlag ?? false,
        });
        if (taken !== null) return taken;
      }
      const bound = await bindBookingToEvent(tx, {
        venueId: enquiry.venueId,
        title,
        eventType,
        startsAt,
        endsAt,
        createdBy: actor.id,
        clientName,
      }, { join: "enquiry", enquiryId: enquiry.id });
      // The enquiry was read at this venue above; a mismatch here means it
      // changed meanwhile, and nothing is written.
      if (!bound.ok) return ENQUIRY_CHANGED;
      const [row]: (BookingRow | undefined)[] = await tx
        .insert(bookings)
        .values({
          venueId: enquiry.venueId,
          spaceId,
          eventId: bound.eventId,
          kind: "hold",
          status: "active",
          title,
          eventType,
          startsAt,
          endsAt,
          rank: input.rank ?? null,
          jointFlag: input.jointFlag ?? false,
          decisionAt: new Date(input.decisionAt),
          ownerUserId: input.ownerUserId,
          nextAction: input.nextAction,
          nextActionDueAt: new Date(input.nextActionDueAt),
          seriesId: null,
          notes: input.notes ?? null,
          createdBy: actor.id,
          enquiryId: enquiry.id,
        })
        .returning();
      if (row === undefined) throw new HoldNotWritten("The enquiry's hold insert returned no row");
      await syncEventStatus(tx, bound.eventId);
      return { ok: true, status: 201, booking: row, changeKind: "enquiry.converted" };
    });
  } catch (error) {
    if (pgErrorCode(error) === PG_CHECK_VIOLATION) {
      return {
        ok: false, status: 400, code: "BOOKING_INTEGRITY_VIOLATION",
        error: "Booking violates a database integrity rule",
      };
    }
    throw error;
  }
}

import { polygonBoundingBox, type FloorPlanPoint } from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookings, pricingRules, spaces, users, venues } from "../db/schema.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// The journeys' venue: the records each journey starts from, and nothing more.
//
// One venue, marked as a fixture, with three rooms, a rate list, one member of
// staff for each role, a client, and the Diary records the first four journeys
// start from. Every person is on a reserved example.test address. Every id is
// fixed, so a run is the same run every time; the manifest returned here is
// what the stack hands the journeys, so the web side holds no id of its own.
//
// Two journeys read a date, so their records sit on fixed dates in June 2031,
// and the manifest names the clock their browser is set to. Two read the
// present (today's events, a fact about a room now): the API refuses a fact
// ahead of its own clock, so their records are anchored on the clock the seed
// is given, from an hour before it to five hours after.
//
// Bookings are written through insertBoundBookings, so each hold and each
// confirmed booking has its event exactly as the API would have made it.
// ---------------------------------------------------------------------------

/** The mark on every booking and event this seed writes (bookings.fixture_source). */
export const JOURNEYS_FIXTURE_SOURCE = "journeys:stack";

const id = (n: number): string => `7a000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const VENUE_ID = id(1);
const ROOMS = {
  assemblyHall: { id: id(21), name: "Assembly Hall", slug: "assembly-hall", widthM: 21, lengthM: 10, heightM: 7 },
  gardenRoom: { id: id(22), name: "Garden Room", slug: "garden-room", widthM: 12, lengthM: 7, heightM: 4 },
  library: { id: id(23), name: "Library", slug: "library", widthM: 8, lengthM: 6, heightM: 3 },
} as const;

export interface JourneyPerson {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: string;
  /** The venue the person works at; null for the client, who belongs to none. */
  readonly venueId: string | null;
}

const person = (n: number, role: string, name: string, venueId: string | null): JourneyPerson =>
  ({ id: id(n), email: `${name.toLowerCase().replace(/\s+/gu, ".")}@example.test`, name, role, venueId });

const PEOPLE = {
  admin: person(11, "admin", "Ada Admin", VENUE_ID),
  manager: person(12, "manager", "Morag Manager", VENUE_ID),
  staff: person(13, "staff", "Stuart Staff", VENUE_ID),
  sales: person(14, "sales", "Sorcha Sales", VENUE_ID),
  hallkeeper: person(15, "hallkeeper", "Hamish Hallkeeper", VENUE_ID),
  client: person(16, "client", "Catriona Client", null),
} as const;

/** One Diary record a journey starts from. */
export interface JourneyBooking {
  readonly bookingId: string;
  readonly title: string;
  readonly kind: "ink" | "hold";
  readonly roomId: string;
  readonly roomName: string;
  readonly startsAt: string;
  readonly endsAt: string;
  /** A hold's place on its date's ladder; null for a confirmed booking. */
  readonly rank: number | null;
}

/** What the stack hands the journeys: who to sign in as and which records each job starts from. */
export interface JourneysManifest {
  readonly venue: { readonly id: string; readonly name: string; readonly slug: string; readonly timeZone: string };
  readonly rooms: readonly { readonly id: string; readonly name: string }[];
  readonly people: Readonly<Record<keyof typeof PEOPLE, JourneyPerson>>;
  /** Job 3: one day across the rooms. The browser's clock is set to `clock`. */
  readonly checkADate: {
    readonly clock: string;
    readonly date: string;
    readonly confirmed: JourneyBooking;
    readonly hold: JourneyBooking;
    readonly freeRoom: { readonly id: string; readonly name: string };
  };
  /** Job 5: a hold in the week of `clock`, moved later by `moveMinutes`. */
  readonly moveAHold: { readonly clock: string; readonly hold: JourneyBooking; readonly moveMinutes: number };
  /** Jobs 16 and 17: today, as the stack's own clock had it when it seeded. */
  readonly today: {
    readonly anchoredAt: string;
    readonly confirmed: JourneyBooking;
    readonly hold: JourneyBooking;
    readonly emptyRoom: { readonly id: string; readonly name: string };
  };
}

function rectangle(widthM: number, lengthM: number): FloorPlanPoint[] {
  const halfWidth = widthM / 2;
  const halfLength = lengthM / 2;
  return [{ x: -halfWidth, y: -halfLength }, { x: halfWidth, y: -halfLength }, { x: halfWidth, y: halfLength }, { x: -halfWidth, y: halfLength }];
}

const QUARTER_HOUR_MS = 15 * 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

type BookingInsert = typeof bookings.$inferInsert;

function described(row: BookingInsert & { readonly id: string }, room: { readonly id: string; readonly name: string }): JourneyBooking {
  if (row.kind !== "ink" && row.kind !== "hold") throw new Error("A journey starts from a hold or a confirmed booking");
  return {
    bookingId: row.id, title: row.title, kind: row.kind, roomId: room.id, roomName: room.name,
    startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(), rank: row.rank ?? null,
  };
}

/**
 * Writes the journeys' venue into an empty, migrated database and returns its
 * manifest. `nowMs` is the clock today's records are anchored on.
 */
export async function seedJourneys(db: Database, nowMs: number): Promise<JourneysManifest> {
  await db.insert(venues).values({
    id: VENUE_ID,
    name: "Journey House",
    slug: "journey-house",
    address: "A fixture for the journeys suite; not a real venue",
    timezone: "Europe/London",
  });

  await db.insert(spaces).values(Object.values(ROOMS).map((room, index) => {
    const outline = rectangle(room.widthM, room.lengthM);
    const box = polygonBoundingBox(outline);
    return {
      id: room.id, venueId: VENUE_ID, name: room.name, slug: room.slug,
      widthM: String(box.widthM), lengthM: String(box.lengthM), heightM: String(room.heightM),
      floorPlanOutline: outline, sortOrder: index,
    };
  }));

  await db.insert(users).values(Object.values(PEOPLE).map((one) => ({
    id: one.id, email: one.email, name: one.name, role: one.role, venueId: one.venueId,
  })));

  await db.insert(pricingRules).values(([[ROOMS.assemblyHall, "1200"], [ROOMS.gardenRoom, "600"], [ROOMS.library, "350"]] as const)
    .map(([room, amount]) => ({
      venueId: VENUE_ID, spaceId: room.id, name: `${room.name} — Full day`, type: "flat_rate", amount, currency: "GBP", isActive: true,
    })));

  // A hold always carries a decision date, an owner and a dated next action, as the API requires of one.
  const held = (decisionAt: Date, owner: JourneyPerson, nextAction: string): Pick<BookingInsert, "rank" | "decisionAt" | "ownerUserId" | "nextAction" | "nextActionDueAt"> =>
    ({ rank: 1, decisionAt, ownerUserId: owner.id, nextAction, nextActionDueAt: new Date(decisionAt.getTime() - 2 * DAY_MS) });
  const base = { venueId: VENUE_ID, createdBy: PEOPLE.admin.id, fixtureSource: JOURNEYS_FIXTURE_SOURCE } as const;

  // Job 3. Saturday 14 June 2031 (British Summer Time): the hall confirmed, the Garden Room held, the Library free.
  const dateConfirmed = {
    ...base, id: id(31), spaceId: ROOMS.assemblyHall.id, kind: "ink", title: "Fraser wedding", eventType: "wedding",
    startsAt: new Date("2031-06-14T13:00:00+01:00"), endsAt: new Date("2031-06-14T23:00:00+01:00"),
  } satisfies BookingInsert;
  const dateHold = {
    ...base, id: id(32), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Lindsay dinner", eventType: "dinner",
    startsAt: new Date("2031-06-14T18:00:00+01:00"), endsAt: new Date("2031-06-14T23:00:00+01:00"),
    ...held(new Date("2031-05-30T12:00:00+01:00"), PEOPLE.sales, "Ring the client about numbers"),
  } satisfies BookingInsert;

  // Job 5. A hold on Tuesday 17 June 2031, in the week the journey's clock (Monday 16 June) opens the Diary on.
  const movedHold = {
    ...base, id: id(33), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Hartley reception", eventType: "reception",
    startsAt: new Date("2031-06-17T12:00:00+01:00"), endsAt: new Date("2031-06-17T17:00:00+01:00"),
    ...held(new Date("2031-06-20T12:00:00+01:00"), PEOPLE.staff, "Send the menu choices"),
  } satisfies BookingInsert;

  // Jobs 16 and 17. Today, whatever day the stack is started on: a dinner under way in the hall and a hold later
  // in the Garden Room. Both span the present, so they are on today's board wherever the venue's day begins.
  const anchor = Math.floor(nowMs / QUARTER_HOUR_MS) * QUARTER_HOUR_MS;
  const todayConfirmed = {
    ...base, id: id(34), spaceId: ROOMS.assemblyHall.id, kind: "ink", title: "Stewart anniversary dinner", eventType: "dinner",
    startsAt: new Date(anchor - HOUR_MS), endsAt: new Date(anchor + 5 * HOUR_MS),
  } satisfies BookingInsert;
  const todayHold = {
    ...base, id: id(35), spaceId: ROOMS.gardenRoom.id, kind: "hold", title: "Guild committee meeting", eventType: "meeting",
    startsAt: new Date(anchor - HOUR_MS), endsAt: new Date(anchor + 3 * HOUR_MS),
    ...held(new Date(anchor + 7 * DAY_MS), PEOPLE.sales, "Confirm the room layout"),
  } satisfies BookingInsert;

  const rows = [dateConfirmed, dateHold, movedHold, todayConfirmed, todayHold];
  const written = await insertBoundBookings(db, rows);
  if (written.length !== rows.length) throw new Error("The journeys' seed did not write every Diary record");

  return {
    venue: { id: VENUE_ID, name: "Journey House", slug: "journey-house", timeZone: "Europe/London" },
    rooms: Object.values(ROOMS).map((room) => ({ id: room.id, name: room.name })),
    people: PEOPLE,
    checkADate: {
      clock: "2031-03-03T10:00:00.000Z",
      date: "2031-06-14",
      confirmed: described(dateConfirmed, ROOMS.assemblyHall),
      hold: described(dateHold, ROOMS.gardenRoom),
      freeRoom: { id: ROOMS.library.id, name: ROOMS.library.name },
    },
    moveAHold: { clock: "2031-06-16T08:00:00.000Z", hold: described(movedHold, ROOMS.gardenRoom), moveMinutes: 120 },
    today: {
      anchoredAt: new Date(anchor).toISOString(),
      confirmed: described(todayConfirmed, ROOMS.assemblyHall),
      hold: described(todayHold, ROOMS.gardenRoom),
      emptyRoom: { id: ROOMS.library.id, name: ROOMS.library.name },
    },
  };
}

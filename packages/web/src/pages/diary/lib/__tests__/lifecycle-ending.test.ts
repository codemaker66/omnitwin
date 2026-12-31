import { describe, expect, it } from "vitest";
import type { CalendarBookingEntry, CalendarEntry } from "@omnitwin/types";
import { confirmedOver, isEndingTransition, ladderAfterExit, roomStanding, type RoomStanding } from "../lifecycle-ending.js";

// ---------------------------------------------------------------------------
// Who stands first on a date once a booking leaves it: the same answer the
// API's resequence gives afterwards (api/services/hold-hygiene.ts), read off
// the board so the confirmation can say it first (roadmap N3).
// ---------------------------------------------------------------------------

const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
let next = 0;

function entry(overrides: Partial<CalendarBookingEntry>): CalendarBookingEntry {
  next += 1;
  return {
    entryType: "booking", id: `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`, spaceId: HALL,
    kind: "hold", status: "active", state: "hold", title: `Booking ${String(next)}`, eventType: null,
    startsAt: "2026-09-19T13:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z",
    rank: 1, jointFlag: false, decisionAt: "2026-09-10T11:00:00.000Z", ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
    ...overrides,
  };
}

describe("isEndingTransition", () => {
  it("asks first only for the changes that end a booking's claim on its date", () => {
    expect(["released", "expired", "lost", "cancelled"].every((state) => isEndingTransition(state as never))).toBe(true);
    expect(["hold", "ink", "prospect", "internal_block"].some((state) => isEndingTransition(state as never))).toBe(false);
  });
});

/** The whole of 19 September at the venue, read. */
const DAY = { fromMs: Date.parse("2026-09-18T23:00:00.000Z"), toMs: Date.parse("2026-09-19T23:00:00.000Z") };

/** A time on 19 September, as the API sends it. */
function at(hour: number): string {
  return new Date(Date.UTC(2026, 8, 19, hour)).toISOString();
}

function hold(rank: number | null, from: number, to: number, title: string, jointFlag = false): CalendarBookingEntry {
  return entry({ rank, startsAt: at(from), endsAt: at(to), title, jointFlag });
}

function ink(from: number, to: number, title = "Chamber dinner"): CalendarBookingEntry {
  return entry({ kind: "ink", state: "ink", rank: null, decisionAt: null, startsAt: at(from), endsAt: at(to), title });
}

function room(...others: readonly CalendarBookingEntry[]): RoomStanding {
  return { holds: others.filter((one) => one.kind === "hold"), confirmed: others.filter((one) => one.kind === "ink"), read: DAY };
}

function said(booking: CalendarBookingEntry, standing: RoomStanding | null): { promoted: string[]; unnamed: boolean; free: string[] } {
  const after = ladderAfterExit(booking, standing);
  return { promoted: after.promoted.map((one) => one.title), unnamed: after.unnamed, free: after.free.map((one) => one.title) };
}

const NOTHING = { promoted: [], unnamed: false, free: [] };

describe("roomStanding", () => {
  it("keeps the other holds and confirmed bookings live in the booking's room, whether or not they cross it", () => {
    const booking = ink(13, 22);
    const crossing = hold(2, 20, 23, "Crossing");
    const morning = hold(1, 8, 10, "Morning");
    const other = ink(8, 10, "Breakfast");
    const phase: CalendarEntry = { entryType: "phase", id: "phase-1", spaceId: HALL, eventId: "event-1", eventName: "Dinner",
      name: "Setup", startsAt: at(12), endsAt: at(14), sortOrder: 0 };
    const elsewhere = entry({ spaceId: SALOON });
    const released = entry({ status: "released", state: "released" });
    const interest = entry({ kind: "prospect", state: "prospect", rank: null });
    expect(roomStanding([booking, crossing, morning, other, elsewhere, released, interest, phase], booking, DAY))
      .toEqual({ holds: [crossing, morning], confirmed: [other], read: DAY });
  });
});

describe("ladderAfterExit — a hold leaves", () => {
  it("names the 2nd option when the 1st option leaves", () => {
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(3, 13, 22, "Guild"), hold(2, 13, 22, "Robertson"))))
      .toEqual({ ...NOTHING, promoted: ["Robertson"] });
  });

  it("names both of a joint 2nd, which the API promotes together", () => {
    expect(said(hold(1, 13, 22, "MacLeod"), room(hold(2, 13, 22, "Fraser", true), hold(2, 13, 22, "Guild", true))))
      .toEqual({ ...NOTHING, promoted: ["Fraser", "Guild"] });
  });

  // One long 1st option over a morning 2nd and an evening 3rd: with it gone the
  // two contest nothing, and the API makes each 1st. Only the 2nd was named.
  it("names the first of each of the two slots only the leaving hold joined", () => {
    expect(said(hold(1, 10, 16, "Long lunch"), room(hold(2, 10, 12, "Breakfast talk"), hold(3, 14, 16, "Tea dance"))))
      .toEqual({ ...NOTHING, promoted: ["Breakfast talk", "Tea dance"] });
  });

  it("names a hold that moves up without touching the one that left, at the end of a chain", () => {
    // Late supper crosses only the reception; the reception crossed the fair.
    expect(said(hold(1, 9, 14, "Fair"), room(hold(3, 13, 18, "Reception"), hold(2, 17, 22, "Late supper"))))
      .toEqual({ ...NOTHING, promoted: ["Late supper"] });
  });

  it("names the hold behind a 2nd option that leaves, when no 1st option contests its time", () => {
    expect(said(hold(2, 12, 18, "Robertson"), room(hold(1, 9, 13, "Fraser"), hold(3, 16, 22, "Guild"))))
      .toEqual({ ...NOTHING, promoted: ["Guild"] });
  });

  it("promotes no one while the slot keeps a 1st option: a joint 1st leaving, or a hold behind it", () => {
    expect(said(hold(1, 13, 22, "Fraser", true), room(hold(1, 13, 22, "Guild", true), hold(2, 13, 22, "MacLeod")))).toEqual(NOTHING);
    expect(said(hold(2, 13, 22, "MacLeod"), room(hold(1, 13, 22, "Fraser"), hold(3, 13, 22, "Guild")))).toEqual(NOTHING);
  });

  it("names a hold alone behind it that has no option yet, which the API makes 1st", () => {
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(null, 13, 22, "Guild")))).toEqual({ ...NOTHING, promoted: ["Guild"] });
  });

  // The API parts holds that stand level by which was made first, which the
  // board does not carry: it says that holds move up, and names none.
  it("names nobody of two that stand level, and says holds move up", () => {
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(2, 13, 22, "Guild"), hold(2, 13, 22, "MacLeod"))))
      .toEqual({ ...NOTHING, unnamed: true });
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(null, 13, 22, "Guild"), hold(null, 13, 22, "MacLeod"))))
      .toEqual({ ...NOTHING, unnamed: true });
    // Joint is said only of a group whose every hold is joint.
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(2, 13, 22, "Guild", true), hold(2, 13, 22, "MacLeod"))))
      .toEqual({ ...NOTHING, unnamed: true });
  });

  it("names nobody in a slot that runs past what the board has read, where a 1st option may stand", () => {
    const pastMidnight = hold(2, 21, 25, "Late ceilidh");
    expect(said(hold(1, 13, 22, "Fraser"), room(pastMidnight))).toEqual({ ...NOTHING, unnamed: true });
    // The slot the board has read whole is still named beside it.
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(2, 13, 15, "Tea dance"), pastMidnight)))
      .toEqual({ ...NOTHING, promoted: ["Tea dance"], unnamed: true });
  });

  it("says only that holds move up from a date the board has not read", () => {
    expect(said(hold(1, 13, 22, "Fraser"), null)).toEqual({ ...NOTHING, unnamed: true });
    expect(said(hold(1, 21, 25, "Fraser"), room())).toEqual({ ...NOTHING, unnamed: true });
  });

  it("says nothing where the board has read the time and nothing contests it", () => {
    expect(said(hold(1, 13, 22, "Fraser"), room(hold(1, 8, 13, "Morning"), hold(2, 22, 23, "Night")))).toEqual(NOTHING);
  });
});

describe("ladderAfterExit — a confirmed booking leaves", () => {
  it("names the 1st option nothing confirmed then stands over", () => {
    expect(said(ink(13, 22), room(hold(2, 13, 22, "Guild"), hold(1, 13, 22, "MacLeod")))).toEqual({ ...NOTHING, free: ["MacLeod"] });
    expect(said(ink(13, 22), room())).toEqual(NOTHING);
  });

  // MacLeod runs 11:00 to 15:00 between a confirmed morning and a confirmed
  // afternoon: with the morning gone, the afternoon still bars it.
  it("does not name a hold another confirmed booking still stands over", () => {
    expect(said(ink(10, 12, "Morning fair"), room(hold(1, 11, 15, "MacLeod"), ink(14, 16, "Tea dance")))).toEqual(NOTHING);
    expect(said(ink(10, 12, "Morning fair"), room(hold(1, 11, 14, "MacLeod"), ink(14, 16, "Tea dance"))))
      .toEqual({ ...NOTHING, free: ["MacLeod"] });
  });

  it("names the next in line where the 1st option is still barred, and one for each slot", () => {
    expect(said(ink(10, 12, "Morning fair"), room(hold(1, 11, 15, "MacLeod"), hold(2, 10, 12, "Guild"), ink(14, 16, "Tea dance"))))
      .toEqual({ ...NOTHING, free: ["Guild"] });
    expect(said(ink(10, 20), room(hold(1, 10, 12, "Guild"), hold(1, 18, 20, "MacLeod"))))
      .toEqual({ ...NOTHING, free: ["Guild", "MacLeod"] });
  });

  it("does not name a hold whose time the board has not read whole", () => {
    expect(said(ink(13, 22), room(hold(1, 20, 25, "Late ceilidh")))).toEqual(NOTHING);
    expect(said(ink(13, 22), null)).toEqual(NOTHING);
  });

  it("says nothing of the ladder for interest only, a viewing or a house block", () => {
    for (const kind of ["prospect", "internal_block", "viewing"] as const) {
      expect(said(entry({ kind, state: kind, rank: null }), room(hold(1, 13, 22, "MacLeod")))).toEqual(NOTHING);
      expect(said(entry({ kind, state: kind, rank: null }), null)).toEqual(NOTHING);
    }
  });
});

describe("confirmedOver", () => {
  it("names each confirmed booking whose time crosses one of the holds", () => {
    const standing = room(ink(10, 12, "Morning fair"), ink(20, 22, "Late supper"), ink(14, 16, "Tea dance"));
    expect(confirmedOver([hold(1, 11, 14, "MacLeod"), hold(1, 15, 18, "Guild")], standing)).toEqual(["Morning fair", "Tea dance"]);
    expect(confirmedOver([hold(1, 12, 14, "MacLeod")], standing)).toEqual([]);
  });
});

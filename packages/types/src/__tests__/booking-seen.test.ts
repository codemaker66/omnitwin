import { describe, expect, it } from "vitest";
import {
  BOOKING_SEEN_FIELDS,
  BookingChangedSinceSeenSchema,
  BookingSchema,
  BookingSeenSchema,
  DiaryCommandSchema,
  TransitionBookingSchema,
  TransitionHoldSchema,
  UpdateBookingSchema,
  bookingFieldsChangedSinceSeen,
  type Booking,
} from "../index.js";

// What a Diary write says the person saw (the owner's decision of
// 5 December 2026), and the one rule the API judges it by.

const BOOKING: Booking = BookingSchema.parse({
  id: "00000000-0000-4000-8000-0000000000c1",
  venueId: "00000000-0000-4000-8000-000000000001",
  spaceId: "00000000-0000-4000-8000-0000000000a1",
  eventId: null,
  kind: "hold",
  status: "active",
  state: "hold",
  title: "Chamber dinner",
  eventType: null,
  startsAt: "2027-03-12T18:00:00.000Z",
  endsAt: "2027-03-12T23:00:00.000Z",
  rank: 1,
  jointFlag: false,
  decisionAt: "2027-02-01T12:00:00.000Z",
  ownerUserId: null,
  nextAction: "Call the client",
  nextActionDueAt: null,
  seriesId: null,
  notes: "Doors at 18:30",
  createdBy: null,
  enquiryId: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-05T14:32:00.000Z",
});

describe("bookingFieldsChangedSinceSeen", () => {
  it("names a field stored as neither what was seen nor what is being set", () => {
    expect(bookingFieldsChangedSinceSeen(BOOKING, { notes: "Doors at 18:00" }, { notes: "Doors at 18:00, cake by the south door" }))
      .toEqual(["notes"]);
  });

  it("lets a field through that holds what was seen, or what is being set", () => {
    expect(bookingFieldsChangedSinceSeen(BOOKING, { notes: "Doors at 18:30" }, { notes: "Doors at 19:00" })).toEqual([]);
    expect(bookingFieldsChangedSinceSeen(BOOKING, { notes: "Doors at 18:00" }, { notes: "Doors at 18:30" })).toEqual([]);
  });

  it("judges only the fields it was told were seen", () => {
    expect(bookingFieldsChangedSinceSeen(BOOKING, { title: "Chamber dinner" }, { title: "Chamber supper" })).toEqual([]);
  });

  it("reads an instant by the moment it names, whatever its spelling", () => {
    expect(bookingFieldsChangedSinceSeen(BOOKING, { startsAt: "2027-03-12T18:00:00+00:00" }, { startsAt: "2027-03-12T19:00:00.000Z" }))
      .toEqual([]);
    expect(bookingFieldsChangedSinceSeen(BOOKING, { startsAt: "2027-03-12T17:00:00.000Z" }, { startsAt: "2027-03-12T19:00:00.000Z" }))
      .toEqual(["startsAt"]);
  });

  it("tells a note someone wrote from no note at all, and a note someone erased from the one seen", () => {
    expect(bookingFieldsChangedSinceSeen(BOOKING, { notes: null }, { notes: "Cake by the south door" })).toEqual(["notes"]);
    const erased = { ...BOOKING, notes: null };
    expect(bookingFieldsChangedSinceSeen(erased, { notes: "Doors at 18:30" }, { notes: "Doors at 18:30, cake" })).toEqual(["notes"]);
    expect(bookingFieldsChangedSinceSeen(erased, { notes: "Doors at 18:30" }, { notes: null })).toEqual([]);
  });

  it("holds a step to the standing it was pressed on, which it never sets itself", () => {
    const seen = { state: "hold", spaceId: BOOKING.spaceId, startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt } as const;
    expect(bookingFieldsChangedSinceSeen(BOOKING, seen, {})).toEqual([]);
    expect(bookingFieldsChangedSinceSeen({ ...BOOKING, state: "ink", rank: null }, seen, {})).toEqual(["state"]);
    expect(bookingFieldsChangedSinceSeen({ ...BOOKING, endsAt: "2027-03-13T00:00:00.000Z" }, seen, {})).toEqual(["endsAt"]);
  });

  it("names the fields in one order, whatever order they were sent in", () => {
    const moved = { ...BOOKING, notes: "Piper at 18:45", title: "Chamber supper", spaceId: "00000000-0000-4000-8000-0000000000a2" };
    const seen = { notes: "Doors at 18:30", title: "Chamber dinner", spaceId: BOOKING.spaceId };
    expect(bookingFieldsChangedSinceSeen(moved, seen, { notes: "x", title: "y", spaceId: BOOKING.spaceId }))
      .toEqual(BOOKING_SEEN_FIELDS.filter((field) => field in seen));
  });
});

describe("a booking's two hours are judged as one thing (T-1000)", () => {
  type Hours = readonly [start: number, end: number];
  const at = (hour: number): string => `2027-03-12T${String(hour)}:00:00.000Z`;
  const standing = ([start, end]: Hours): Booking => ({ ...BOOKING, startsAt: at(start), endsAt: at(end) });
  const shown = ([start, end]: Hours): { startsAt: string; endsAt: string } => ({ startsAt: at(start), endsAt: at(end) });

  const TABLE: readonly { what: string; stored: Hours; seen: Hours; set: { startsAt?: string; endsAt?: string }; named: string[] }[] = [
    { what: "a move an hour later, over an evening a colleague made start later",
      stored: [19, 22], seen: [18, 22], set: shown([19, 23]), named: ["startsAt"] },
    { what: "an Undo, over a start a colleague has pulled back to where it was",
      stored: [17, 23], seen: [18, 23], set: shown([17, 22]), named: ["startsAt"] },
    { what: "a move an hour earlier, over an evening a colleague made end earlier",
      stored: [18, 21], seen: [18, 22], set: shown([17, 21]), named: ["endsAt"] },
    { what: "the same write sent twice, its first answer lost",
      stored: [19, 23], seen: [18, 22], set: shown([19, 23]), named: [] },
    { what: "the very move a colleague has already made",
      stored: [20, 23], seen: [18, 21], set: shown([20, 23]), named: [] },
    { what: "an end set alone, to the end a colleague has already set",
      stored: [18, 23], seen: [18, 22], set: { endsAt: at(23) }, named: [] },
    { what: "an end set alone, over a start a colleague has moved",
      stored: [19, 22], seen: [18, 22], set: { endsAt: at(23) }, named: ["startsAt"] },
    { what: "an end set alone, to the end a colleague has already set, over a start they moved as well",
      stored: [19, 23], seen: [18, 22], set: { endsAt: at(23) }, named: ["startsAt"] },
    { what: "a move with nothing changed since",
      stored: [18, 22], seen: [18, 22], set: shown([19, 23]), named: [] },
  ];
  it.each(TABLE.map((row) => [row.what, row.named.length === 0 ? "goes ahead" : `is refused over ${row.named.join(" and ")}`, row] as const))("%s %s", (_what, _outcome, { stored, seen, set, named }) => {
    expect(bookingFieldsChangedSinceSeen(standing(stored), shown(seen), set)).toEqual(named);
  });

  it("takes the same write sent twice whatever way its instants are spelt", () => {
    expect(bookingFieldsChangedSinceSeen(standing([19, 23]), shown([18, 22]),
      { startsAt: "2027-03-12T19:00:00+00:00", endsAt: "2027-03-13T00:00:00+01:00" })).toEqual([]);
  });

  it("judges every other field as before, beside hours that are refused", () => {
    const stored = { ...standing([19, 22]), notes: "Piper at 18:45", title: "Chamber supper" };
    expect(bookingFieldsChangedSinceSeen(stored,
      { ...shown([18, 22]), notes: "Doors at 18:30", title: "Chamber dinner" },
      { ...shown([19, 23]), notes: "Piper at 18:45", title: "Chamber lunch" })).toEqual(["title", "startsAt"]);
  });

  it("lets a move to the room a colleague has already moved it to go ahead at the hours seen", () => {
    const saloon = "00000000-0000-4000-8000-0000000000a2";
    expect(bookingFieldsChangedSinceSeen({ ...standing([18, 22]), spaceId: saloon },
      { spaceId: BOOKING.spaceId, ...shown([18, 22]) }, { spaceId: saloon, ...shown([19, 23]) })).toEqual([]);
  });
});

describe("UpdateBookingSchema with what was seen", () => {
  it("takes what was seen of exactly the fields it changes", () => {
    expect(UpdateBookingSchema.safeParse({ notes: "Doors at 19:00", seen: { notes: "Doors at 18:30" } }).success).toBe(true);
    expect(UpdateBookingSchema.safeParse({ notes: null, seen: { notes: "Doors at 18:30" } }).success).toBe(true);
    expect(UpdateBookingSchema.safeParse({
      spaceId: BOOKING.spaceId, startsAt: "2027-03-12T19:00:00.000Z", endsAt: "2027-03-13T00:00:00.000Z",
      seen: { spaceId: BOOKING.spaceId, startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt },
    }).success).toBe(true);
    // A stored title may be "", and the person saw it so.
    expect(UpdateBookingSchema.safeParse({ title: "Chamber dinner", seen: { title: "" } }).success).toBe(true);
  });

  it("still takes a change that says nothing of what it saw (a page from before)", () => {
    expect(UpdateBookingSchema.safeParse({ notes: "Doors at 19:00" }).success).toBe(true);
  });

  it("takes what a change assumed of the booking's standing, room, event and hours, beside what it saw of the fields it changes", () => {
    const standing = { state: "hold", spaceId: BOOKING.spaceId, eventId: null, startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt } as const;
    // A decision date set on a hold that stood where it was shown.
    expect(UpdateBookingSchema.safeParse({
      decisionAt: "2027-02-08T12:00:00.000Z", seen: { decisionAt: BOOKING.decisionAt, ...standing },
    }).success).toBe(true);
    // A room changed, the hours it kept assumed as shown.
    expect(UpdateBookingSchema.safeParse({
      spaceId: "00000000-0000-4000-8000-0000000000a2",
      seen: { spaceId: BOOKING.spaceId, startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt },
    }).success).toBe(true);
    // What it assumed is judged like what it changes.
    expect(bookingFieldsChangedSinceSeen({ ...BOOKING, state: "ink", rank: null }, { decisionAt: BOOKING.decisionAt, ...standing },
      { decisionAt: "2027-02-08T12:00:00.000Z" })).toEqual(["state"]);
  });

  it("refuses what was seen of any other set of fields than the change makes", () => {
    for (const body of [
      { notes: "Doors at 19:00", seen: {} },
      { notes: "Doors at 19:00", seen: { notes: "Doors at 18:30", title: "Chamber dinner" } },
      { notes: "Doors at 19:00", title: "Chamber supper", seen: { notes: "Doors at 18:30" } },
      { notes: "Doors at 19:00", seen: { title: "Chamber dinner" } },
      // Beside the fields it changes, it may assume only the standing.
      { notes: "Doors at 19:00", seen: { notes: "Doors at 18:30", nextAction: "Call the client" } },
      { notes: "Doors at 19:00", seen: { state: "hold" } },
    ]) {
      const parsed = UpdateBookingSchema.safeParse(body);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["seen"]]);
    }
  });

  it("refuses a field it does not know inside what was seen", () => {
    expect(UpdateBookingSchema.safeParse({ notes: "x", seen: { notes: "y", colour: "red" } }).success).toBe(false);
  });

  it("travels as the live channel's command unchanged", () => {
    const command = DiaryCommandSchema.parse({
      kind: "booking.update",
      commandId: "00000000-0000-4000-8000-0000000000d1",
      bookingId: BOOKING.id,
      payload: { notes: "Doors at 19:00", seen: { notes: "Doors at 18:30" } },
    });
    expect(command.kind === "booking.update" ? command.payload.seen : undefined).toEqual({ notes: "Doors at 18:30" });
  });
});

describe("TransitionBookingSchema with what was seen", () => {
  const standing = { state: "hold", spaceId: BOOKING.spaceId, eventId: null, startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt } as const;

  it("takes the standing, room, event and hours a step was pressed on", () => {
    expect(TransitionBookingSchema.safeParse({ toState: "released", seen: standing }).success).toBe(true);
    expect(TransitionBookingSchema.safeParse({ toState: "released" }).success).toBe(true);
  });

  it("takes what was seen of each hold detail a step to provisional gives, and no other", () => {
    const hold = { nextAction: "Call on Tuesday", decisionAt: "2027-02-01T12:00:00.000Z" };
    expect(TransitionBookingSchema.safeParse({
      toState: "hold", hold, seen: { ...standing, state: "prospect", nextAction: "Call on Monday", decisionAt: null },
    }).success).toBe(true);
    expect(TransitionBookingSchema.safeParse({ toState: "hold", hold, seen: { ...standing, state: "prospect" } }).success).toBe(false);
    expect(TransitionBookingSchema.safeParse({ toState: "released", seen: { ...standing, notes: "Doors at 18:30" } }).success).toBe(false);
  });

  it("refuses a step that names only part of its standing", () => {
    const { state: _state, ...withoutState } = standing;
    expect(TransitionBookingSchema.safeParse({ toState: "released", seen: withoutState }).success).toBe(false);
  });

  it("takes a step's event with its standing, and refuses a standing named without it", () => {
    const withEvent = { ...standing, eventId: "00000000-0000-4000-8000-0000000000e1" };
    expect(TransitionBookingSchema.safeParse({ toState: "released", seen: withEvent }).success).toBe(true);
    expect(TransitionBookingSchema.safeParse({
      toState: "hold", hold: { nextAction: "Call on Tuesday" }, seen: { ...withEvent, state: "prospect", nextAction: "Call on Monday" },
    }).success).toBe(true);
    const { eventId: _event, ...withoutEvent } = standing;
    expect(TransitionBookingSchema.safeParse({ toState: "released", seen: withoutEvent }).success).toBe(false);
    // A booking moved to another event since is refused by it.
    expect(bookingFieldsChangedSinceSeen({ ...BOOKING, eventId: "00000000-0000-4000-8000-0000000000e2" }, withEvent, {})).toEqual(["eventId"]);
  });
});

describe("Every field a change can set has a word for what was seen of it", () => {
  it("names each field of a change, and each hold detail of a step to provisional, among the fields seen", () => {
    const seenFields: readonly string[] = BOOKING_SEEN_FIELDS;
    expect(Object.keys(BookingSeenSchema.shape).sort()).toEqual([...seenFields].sort());
    // Otherwise a save of that field that says what it saw would be refused as
    // malformed, and nothing would send it again without it.
    expect(Object.keys(UpdateBookingSchema.shape).filter((key) => key !== "seen" && !seenFields.includes(key))).toEqual([]);
    expect(Object.keys(TransitionHoldSchema.shape).filter((key) => !seenFields.includes(key))).toEqual([]);
  });
});

describe("BookingChangedSinceSeenSchema", () => {
  it("reads the refusal's details: the fields and the booking as it stands", () => {
    expect(BookingChangedSinceSeenSchema.parse({ fields: ["notes"], booking: BOOKING })).toEqual({ fields: ["notes"], booking: BOOKING });
    expect(BookingChangedSinceSeenSchema.safeParse({ fields: ["colour"], booking: BOOKING }).success).toBe(false);
  });
});

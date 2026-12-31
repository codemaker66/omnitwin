import { describe, expect, it } from "vitest";
import type { Booking, CalendarBookingEntry, CalendarEntry, CalendarPhaseEntry, CalendarRoom } from "@omnitwin/types";
import { dayAnswer } from "../../../../pages/diary/lib/day-answer.js";
import { approveUnread, enquiryStanding, occasionFormat, type StandingInput } from "../enquiry-standing.js";

// ---------------------------------------------------------------------------
// Where an enquiry stands in the Diary, in the panel's words: every state the
// fact, the In the Diary list and Approve's sentence can be in. Days are
// worded by the Diary's own dayAnswer, as the panel words them.
// ---------------------------------------------------------------------------

const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const RECEPTION = "00000000-0000-4000-8000-0000000000a3";
const ADAM = "00000000-0000-4000-8000-0000000000a4";
const NORTH = "00000000-0000-4000-8000-0000000000a5";
const SOUTH = "00000000-0000-4000-8000-0000000000a6";
const ROOMS: readonly CalendarRoom[] = [
  { id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
  { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
  { id: RECEPTION, name: "Reception Room", slug: "reception-room", sortOrder: 2 },
  { id: ADAM, name: "Robert Adam Room", slug: "robert-adam-room", sortOrder: 3 },
  { id: NORTH, name: "North Gallery", slug: "north-gallery", sortOrder: 4 },
  { id: SOUTH, name: "South Gallery", slug: "south-gallery", sortOrder: 5 },
];
/** Rooms the venue lets with no figure published for them. */
const WINE_CELLAR: CalendarRoom = { id: "00000000-0000-4000-8000-0000000000a7", name: "Wine Cellar", slug: "wine-cellar", sortOrder: 6 };
const VESTIBULE: CalendarRoom = { id: "00000000-0000-4000-8000-0000000000a8", name: "Vestibule", slug: "vestibule", sortOrder: 7 };

/** Friday 14 May 2027, midnight to midnight in Glasgow (BST). */
const DAY = { startMs: Date.parse("2027-05-13T23:00:00.000Z"), endMs: Date.parse("2027-05-14T23:00:00.000Z") };
/** Wednesday 14 October 2026. */
const NOW = Date.parse("2026-10-14T09:00:00.000Z");

let next = 0;
function entry(overrides: Partial<CalendarBookingEntry>): CalendarBookingEntry {
  next += 1;
  return {
    entryType: "booking", id: `00000000-0000-4000-9000-${String(next).padStart(12, "0")}`, spaceId: HALL, kind: "ink",
    status: "active", state: "ink", title: "Smith wedding", eventType: "wedding", startsAt: "2027-05-14T11:00:00.000Z",
    endsAt: "2027-05-14T22:00:00.000Z", rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, ...overrides,
  };
}

function phase(overrides: Partial<CalendarPhaseEntry>): CalendarPhaseEntry {
  next += 1;
  return {
    entryType: "phase", id: `00000000-0000-4000-a000-${String(next).padStart(12, "0")}`, spaceId: SALOON,
    eventId: "00000000-0000-4000-b000-000000000001", eventName: "Fraser wedding", name: "Drinks reception",
    startsAt: "2027-05-14T16:00:00.000Z", endsAt: "2027-05-14T17:30:00.000Z", sortOrder: 0, ...overrides,
  };
}

/** The enquiry's own booking, as GET /bookings?enquiryId= serves it. */
function own(of: CalendarBookingEntry): Booking {
  return {
    id: of.id, venueId: "00000000-0000-4000-8000-0000000000f1", spaceId: of.spaceId, eventId: null, kind: of.kind,
    status: of.status, state: of.state, title: of.title, eventType: of.eventType, startsAt: of.startsAt, endsAt: of.endsAt,
    rank: of.rank, jointFlag: of.jointFlag, decisionAt: of.decisionAt, ownerUserId: null, nextAction: null,
    nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: "00000000-0000-4000-8000-0000000000e1",
    createdAt: "2026-10-01T09:00:00.000Z", updatedAt: "2026-10-01T09:00:00.000Z",
  };
}

const ENQUIRY: StandingInput["enquiry"] = {
  state: "under_review", spaceId: HALL, roomChosen: true, estimatedGuests: 140, eventType: "wedding",
  guestEmail: "isla@example.test", email: "isla@example.test",
};
/** A caller who gave only a phone number: a decision emails them nothing. */
const RANG: Partial<StandingInput["enquiry"]> = { guestEmail: null, email: null };

function standingFor(options: {
  readonly enquiry?: Partial<StandingInput["enquiry"]>;
  readonly entries?: readonly CalendarEntry[];
  readonly own?: readonly Booking[];
  readonly published?: boolean | null;
  readonly noDay?: boolean;
  /** Rooms of the venue beside the six, all of which have figures. */
  readonly extraRooms?: readonly CalendarRoom[];
} = {}) {
  const venueRooms = [...ROOMS, ...options.extraRooms ?? []];
  return enquiryStanding({
    enquiry: { ...ENQUIRY, ...options.enquiry },
    day: options.noDay === true ? null : { rooms: dayAnswer(options.entries ?? [], venueRooms, DAY, NOW), ...DAY },
    own: options.own ?? [],
    rooms: new Map(venueRooms.map((room) => [room.id, { name: room.name, slug: room.slug }])),
    published: options.published === undefined ? true : options.published,
    nowMs: NOW,
  });
}

describe("the room asked for, that day", () => {
  it("is free, and Approve says nothing holds it for this enquiry yet", () => {
    const standing = standingFor();
    expect([standing.fact, standing.mark, standing.said]).toEqual(["Free", "free", "In the Diary: Free."]);
    expect(standing.approve).toBe("The Grand Hall is free that day. Nothing holds it for this enquiry yet.");
  });

  it("sets the guests against the room's published figure only when the room is smaller than the party", () => {
    const saloon = standingFor({ enquiry: { spaceId: SALOON } });
    expect(saloon.fact).toBe("Free · seats 60 for dinner");
    expect(saloon.approve).toBe("The Saloon is free that day and seats 60 for dinner. Nothing holds it for this enquiry yet.");
    // No figure is ever guessed: none without the venue's figures, a guest
    // count, or an occasion the public composer measures.
    expect(standingFor({ enquiry: { spaceId: SALOON }, published: false }).fact).toBe("Free");
    expect(standingFor({ enquiry: { spaceId: SALOON, estimatedGuests: null } }).fact).toBe("Free");
    expect(standingFor({ enquiry: { spaceId: SALOON, estimatedGuests: 0 } }).fact).toBe("Free");
    expect(standingFor({ enquiry: { spaceId: SALOON, eventType: "corporate" } }).fact).toBe("Free");
    expect(standingFor({ enquiry: { spaceId: SALOON, estimatedGuests: 40 } }).fact).toBe("Free");
  });

  // T-1096: "Free" and "The Saloon is free that day" stood there without a
  // word of the 60 it seats, because the venue's rooms could not be read.
  it("says that it cannot tell yet whether a free room is large enough while the venue could not be read", () => {
    const saloon = standingFor({ enquiry: { spaceId: SALOON }, published: null });
    expect([saloon.fact, saloon.mark]).toEqual(["Free · cannot tell yet whether it seats 140 for dinner", "free"]);
    expect(saloon.said).toBe("In the Diary: Free · cannot tell yet whether it seats 140 for dinner.");
    expect(saloon.approve).toBe("The Saloon is free that day. This page cannot tell yet whether it seats 140 for dinner. "
      + "Nothing holds it for this enquiry yet.");
    expect(saloon.figuresUnread).toBe(true);
    expect(saloon.rooms.map((room) => room.figure)).toEqual(ROOMS.map(() => null));
    expect(standingFor({ enquiry: { spaceId: SALOON, eventType: "reception", estimatedGuests: 90 }, published: null }).fact)
      .toBe("Free · cannot tell yet whether it holds 90 standing");
    // Without a guest count there is nothing to set against the room, and
    // without a format no figure would be shown at all.
    expect(standingFor({ enquiry: { estimatedGuests: null }, published: null })).toMatchObject({ fact: "Free", figuresUnread: true });
    expect(standingFor({ enquiry: { eventType: "corporate" }, published: null })).toMatchObject({ fact: "Free", figuresUnread: false });
    for (const published of [true, false]) expect(standingFor({ published }).figuresUnread, String(published)).toBe(false);
    // A room that is taken is said as it is: its size decides nothing.
    expect(standingFor({ entries: [entry({})], published: null }).fact).toBe("Confirmed, Smith wedding, 12:00–23:00");
  });

  it("says what has the room in the Diary's words, and Approve says the email does not mention it", () => {
    const standing = standingFor({ entries: [entry({})] });
    expect([standing.fact, standing.mark]).toEqual(["Confirmed, Smith wedding, 12:00–23:00", "taken"]);
    expect(standing.approve)
      .toBe("That day the Diary has the Grand Hall: Confirmed, Smith wedding, 12:00–23:00. The email does not mention it.");
    // Nobody is emailed about a caller who gave no address, so no email is spoken of.
    expect(standingFor({ entries: [entry({})], enquiry: RANG }).approve)
      .toBe("That day the Diary has the Grand Hall: Confirmed, Smith wedding, 12:00–23:00.");
  });

  it("says several bookings briefly, their titles left to the list", () => {
    const standing = standingFor({
      entries: [
        entry({ title: "Breakfast briefing", startsAt: "2027-05-14T07:00:00.000Z", endsAt: "2027-05-14T10:00:00.000Z" }),
        entry({ kind: "hold", state: "hold", rank: 1, title: "MacLeod wedding", startsAt: "2027-05-14T17:00:00.000Z",
          decisionAt: "2026-12-01T12:00:00.000Z" }),
      ],
    });
    expect(standing.fact).toBe("2 bookings: Confirmed 08:00–11:00 · 1st option 18:00–23:00, decides Tue 1 Dec");
    expect(standing.approve).toBe("That day the Diary has the Grand Hall: 2 bookings, Confirmed 08:00–11:00 · "
      + "1st option 18:00–23:00, decides Tue 1 Dec. The email does not mention it.");
    expect(standing.rooms[0]?.lines.map((line) => line.text)).toEqual([
      "Confirmed, Breakfast briefing, 08:00–11:00",
      "1st option MacLeod wedding, 18:00–23:00, decides Tue 1 Dec",
    ]);
  });

  it("says a decision that has passed as the Diary does", () => {
    const standing = standingFor({
      entries: [entry({ kind: "hold", state: "hold", rank: 1, title: "MacLeod wedding", decisionAt: "2026-10-05T12:00:00.000Z" })],
    });
    expect(standing.fact).toBe("1st option MacLeod wedding, 12:00–23:00, decision was due Mon 5 Oct");
  });

  it("counts another event's phase in the room as using it", () => {
    const standing = standingFor({ enquiry: { spaceId: SALOON }, entries: [phase({})] });
    expect([standing.fact, standing.mark]).toEqual(["In use for Fraser wedding (Drinks reception), 17:00–18:30", "taken"]);
  });

  it("says so when the room asked for is no longer in the Diary", () => {
    const standing = standingFor({ enquiry: { spaceId: "00000000-0000-4000-8000-0000000000ff" } });
    expect(standing.fact).toBe("The room asked for is not in the Diary");
    expect(standing.approve).toBe("The room asked for is not in the Diary, so this does not say whether it is free.");
  });
});

describe("the enquiry's own bookings", () => {
  it("are said as booked once one is confirmed and not over, whatever the day asked for, and never for an option", () => {
    const ink = entry({ title: "Smith wedding" });
    const eve = entry({ spaceId: SALOON, title: "Smith rehearsal", startsAt: "2027-05-13T17:00:00.000Z", endsAt: "2027-05-13T21:00:00.000Z" });
    expect(standingFor({ entries: [ink], own: [own(ink)] }).booked).toBe("the Grand Hall on Fri 14 May 2027");
    expect(standingFor({ entries: [ink], own: [own(eve), own(ink)] }).booked).toBe("the Saloon on Thu 13 May 2027 and the Grand Hall on Fri 14 May 2027");
    expect(standingFor({ own: [own(ink)], noDay: true }).booked).toBe("the Grand Hall on Fri 14 May 2027");
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const past = entry({ title: "Smith tasting", startsAt: "2026-10-02T11:00:00.000Z", endsAt: "2026-10-02T13:00:00.000Z" });
    expect(standingFor({ entries: [hold], own: [own(hold), own(past)] }).booked).toBeNull();
    // Somebody else's booking that day is nothing of theirs.
    expect(standingFor({ entries: [ink] }).booked).toBeNull();
  });

  it("lead when the room asked for is held for this enquiry, and are marked in the list", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding", decisionAt: "2026-12-01T12:00:00.000Z" });
    const standing = standingFor({ entries: [hold], own: [own(hold)] });
    expect([standing.fact, standing.mark]).toEqual(["1st option for this enquiry, decides Tue 1 Dec", "own"]);
    expect(standing.approve).toBe("The Diary holds the Grand Hall for this enquiry: 1st option, decides Tue 1 Dec.");
    expect(standing.rooms[0]?.lines).toEqual([
      { key: hold.id, kind: "hold", text: "1st option Smith wedding, 12:00–23:00, decides Tue 1 Dec", own: true, beside: "provisional" },
    ]);
    expect(standing.elsewhere).toEqual([]);
  });

  it("say when a confirmed booking has part of this enquiry's hold, though the day's list shows both", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 2, title: "Smith wedding", decisionAt: "2026-12-01T12:00:00.000Z" });
    const ink = entry({ title: "Law Society dinner", startsAt: "2027-05-14T16:00:00.000Z" });
    const standing = standingFor({ entries: [hold, ink], own: [own(hold)] });
    expect([standing.fact, standing.mark]).toEqual(["2nd option for this enquiry, behind Confirmed, Law Society dinner, 17:00–23:00", "own"]);
    expect(standing.approve).toBe("That day the Diary has the Grand Hall: Confirmed, Law Society dinner, 17:00–23:00. "
      + "This enquiry is held behind it (2nd option). The email does not mention it.");
    expect(standing.rooms[0]?.lines.map((line) => [line.text, line.own])).toEqual([
      ["2nd option Smith wedding, 12:00–23:00, decides Tue 1 Dec", true],
      ["Confirmed, Law Society dinner, 17:00–23:00", false],
    ]);
    expect(standing.elsewhere).toEqual([]);
  });

  it("are not behind a confirmed booking that is over when they start", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 2, title: "Smith wedding", decisionAt: "2026-12-01T12:00:00.000Z" });
    const lunch = entry({ title: "Law Society lunch", startsAt: "2027-05-14T08:00:00.000Z", endsAt: "2027-05-14T11:00:00.000Z" });
    const standing = standingFor({ entries: [hold, lunch], own: [own(hold)] });
    expect(standing.fact).toBe("2nd option for this enquiry, decides Tue 1 Dec");
    expect(standing.approve).toBe("The Diary holds the Grand Hall for this enquiry: 2nd option, decides Tue 1 Dec.");
  });

  it("are behind the house's own closure and a confirmed event's use of the room, which give way to no option", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const closure = entry({ kind: "internal_block", state: "internal_block", title: "Floor polishing", startsAt: "2027-05-14T08:00:00.000Z", endsAt: "2027-05-14T15:00:00.000Z" });
    const behindIt = standingFor({ entries: [hold, closure], own: [own(hold)] });
    expect(behindIt.fact).toBe("1st option for this enquiry, behind House block, Floor polishing, 09:00–16:00");
    expect(behindIt.approve).toContain("This enquiry is held behind it (1st option).");
    const drinks = phase({ spaceId: HALL, eventBooking: "ink" });
    const behindDrinks = "1st option for this enquiry, behind In use for Fraser wedding (Drinks reception), 17:00–18:30";
    expect(standingFor({ entries: [hold, drinks], own: [own(hold)] }).fact).toBe(behindDrinks);
    // An older API does not say how that event is booked: the use of the room stands.
    expect(standingFor({ entries: [hold, phase({ spaceId: HALL })], own: [own(hold)] }).fact).toBe(behindDrinks);
    // An event that is only an option, or is not booked at all, takes no room from an option.
    for (const eventBooking of ["hold", null] as const) {
      const planned = standingFor({ entries: [hold, phase({ spaceId: HALL, eventBooking })], own: [own(hold)] });
      expect([planned.fact, planned.rooms[0]?.behind], String(eventBooking)).toEqual(["1st option for this enquiry", []]);
      expect(planned.approve).toBe("The Diary holds the Grand Hall for this enquiry: 1st option.");
    }
    // The event they are booked for has the room themselves; and another option gives way.
    expect(standingFor({ entries: [hold, drinks], own: [{ ...own(hold), eventId: drinks.eventId }] }).fact).toBe("1st option for this enquiry");
    const other = entry({ kind: "hold", state: "hold", rank: 2, title: "Guild supper", startsAt: "2027-05-14T10:00:00.000Z" });
    expect(standingFor({ entries: [hold, other], own: [own(hold)] }).fact).toBe("1st option for this enquiry");
  });

  it("are led by the one that nothing is ahead of, though a hold behind another starts earlier", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 2, title: "Smith wedding", decisionAt: "2026-12-01T12:00:00.000Z" });
    const dinner = entry({ title: "Smith wedding dinner", startsAt: "2027-05-14T16:00:00.000Z" });
    const standing = standingFor({ entries: [hold, dinner], own: [own(hold), own(dinner)] });
    expect(standing.fact).toBe("Confirmed for this enquiry · 1 more below");
    expect(standing.approve).toBe("The Diary holds the Grand Hall for this enquiry: Confirmed.");
  });

  it("name what has their time, not whatever the room has first that day", () => {
    const breakfast = entry({ title: "Guild breakfast", startsAt: "2027-05-14T07:00:00.000Z", endsAt: "2027-05-14T09:00:00.000Z" });
    const ink = entry({ title: "Law Society dinner" });
    const hold = entry({ kind: "hold", state: "hold", rank: 2, title: "Smith wedding", startsAt: "2027-05-14T16:00:00.000Z" });
    expect(standingFor({ entries: [breakfast, ink, hold], own: [own(hold)] }).fact)
      .toBe("2nd option for this enquiry, behind Confirmed, Law Society dinner, 12:00–23:00");
    const interest = entry({ kind: "prospect", state: "prospect", title: "Smith wedding", startsAt: "2027-05-14T16:00:00.000Z" });
    const option = entry({ kind: "hold", state: "hold", rank: 1, title: "Guild supper", startsAt: "2027-05-14T17:00:00.000Z" });
    expect(standingFor({ entries: [breakfast, option, interest], own: [own(interest)] }).fact)
      .toBe("Interest only for this enquiry, behind 1st option Guild supper, 18:00–23:00");
    const clear = standingFor({ entries: [breakfast, interest], own: [own(interest)] });
    expect([clear.fact, clear.mark]).toEqual(["Interest only for this enquiry · Confirmed, Guild breakfast, 08:00–10:00", "own"]);
    expect(clear.approve).toBe("That day the Diary has the Grand Hall: Confirmed, Guild breakfast, 08:00–10:00. "
      + "This enquiry has interest only there. The email does not mention it.");
  });

  it("say when this enquiry's hold is behind a confirmed booking, which the day's lines leave out", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 2, title: "Smith wedding", decisionAt: "2026-12-01T12:00:00.000Z",
      startsAt: "2027-05-14T16:00:00.000Z" });
    const ink = entry({ title: "Law Society dinner", startsAt: "2027-05-14T16:00:00.000Z" });
    const standing = standingFor({ entries: [hold, ink], own: [own(hold)] });
    expect(standing.fact).toBe("2nd option for this enquiry, behind Confirmed, Law Society dinner, 17:00–23:00");
    expect(standing.approve).toBe("That day the Diary has the Grand Hall: Confirmed, Law Society dinner, 17:00–23:00. "
      + "This enquiry is held behind it (2nd option). The email does not mention it.");
    expect(standing.elsewhere).toEqual([
      { key: hold.id, text: "2nd option for this enquiry: Grand Hall, Fri 14 May 2027, decides Tue 1 Dec" },
    ]);
  });

  it("lead from another date, and Approve says the email names a date that is not held", () => {
    const hold = entry({ spaceId: SALOON, kind: "hold", state: "hold", rank: 1, title: "Smith wedding",
      startsAt: "2027-05-21T11:00:00.000Z", endsAt: "2027-05-21T22:00:00.000Z", decisionAt: "2026-12-01T12:00:00.000Z" });
    const standing = standingFor({ own: [own(hold)] });
    expect(standing.fact).toBe("1st option for this enquiry: Saloon, Fri 21 May 2027, decides Tue 1 Dec");
    expect(standing.approve).toBe("The Diary holds the Saloon on Fri 21 May 2027 for this enquiry (1st option), not the date the email names.");
    expect(standingFor({ own: [own(hold)], enquiry: RANG }).approve)
      .toBe("The Diary holds the Saloon on Fri 21 May 2027 for this enquiry (1st option), not the date they asked for.");
    expect(standing.elsewhere.map((line) => line.text)).toEqual([standing.fact]);
    // The day asked for is still listed, room by room.
    expect(standing.rooms.map((room) => room.name)[0]).toBe("Grand Hall");
  });

  it("lead from another room that day, which Approve names beside the room the email names", () => {
    const hold = entry({ spaceId: SALOON, kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const standing = standingFor({ entries: [hold], own: [own(hold)] });
    expect(standing.fact).toBe("1st option for this enquiry: Saloon, Fri 14 May 2027");
    expect(standing.approve).toBe("The Diary holds the Saloon for this enquiry that day (1st option), not the Grand Hall, which the email names.");
    // Confirmed, it is what the email names.
    const ink = entry({ spaceId: SALOON, title: "Smith wedding" });
    expect(standingFor({ entries: [ink], own: [own(ink)] }).approve).toBe("The Diary holds the Saloon for this enquiry that day (Confirmed), not the Grand Hall, which they asked for.");
    expect(standingFor({ entries: [hold], own: [own(hold)], enquiry: RANG }).approve)
      .toBe("The Diary holds the Saloon for this enquiry that day (1st option), not the Grand Hall, which they asked for.");
    expect(standing.rooms.find((room) => room.id === SALOON)?.lines[0]?.own).toBe(true);
  });

  it("say how many more there are", () => {
    const first = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const second = entry({ spaceId: SALOON, kind: "hold", state: "hold", rank: 1, title: "Smith wedding",
      startsAt: "2027-05-21T11:00:00.000Z", endsAt: "2027-05-21T22:00:00.000Z" });
    expect(standingFor({ entries: [first], own: [own(second), own(first)] }).fact).toBe("1st option for this enquiry · 1 more below");
  });

  it("of a closed enquiry are all it says: what it still holds, or nothing", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const declined = { state: "rejected" };
    expect(standingFor({ enquiry: declined, own: [own(hold)], noDay: true }).fact)
      .toBe("Still held for this enquiry: 1st option, Grand Hall, Fri 14 May 2027");
    expect(standingFor({ enquiry: declined, noDay: true })).toMatchObject({ fact: "Nothing held for this enquiry", mark: "none" });
  });

  it("are in a room whose name could not be read, or in one that is no longer listed, and neither is said for the other", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding", spaceId: "00000000-0000-4000-8000-0000000000af" });
    const said = (published: boolean | null): string =>
      standingFor({ enquiry: { state: "rejected" }, own: [own(hold)], noDay: true, published }).fact;
    expect(said(null)).toBe("Still held for this enquiry: 1st option, a room (its name could not be read), Fri 14 May 2027");
    expect(said(true)).toBe("Still held for this enquiry: 1st option, Room not listed, Fri 14 May 2027");
    expect(standingFor({ own: [own(hold)], published: null }).approve).toBe("The Diary holds a room (its name could not be read) "
      + "for this enquiry that day (1st option), not the Grand Hall, which the email names.");
  });

  // T-1096: an enquiry that holds the room is the likeliest to be approved,
  // and nothing beside the button said that the room is too small for it.
  it("say beside Approve that the room they hold is too small for the guests, or that nobody can tell yet", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const interest = entry({ kind: "prospect", state: "prospect", title: "Smith wedding", startsAt: "2027-05-14T16:00:00.000Z" });
    const morning = entry({ title: "Guild breakfast", startsAt: "2027-05-14T07:00:00.000Z", endsAt: "2027-05-14T09:00:00.000Z" });
    const evening = entry({ title: "Law Society dinner", startsAt: "2027-05-14T16:00:00.000Z" });
    const behind = entry({ kind: "hold", state: "hold", rank: 2, title: "Smith wedding" });
    const unsent = " The email does not mention it.";
    for (const { entries, held, says, end = "" } of [
      { entries: [hold], held: hold, says: "The Diary holds the Grand Hall for this enquiry: 1st option." },
      { entries: [], held: interest, says: "The Grand Hall is free that day; this enquiry has interest only there.", end: unsent },
      { entries: [morning], held: interest, end: unsent,
        says: "That day the Diary has the Grand Hall: Confirmed, Guild breakfast, 08:00–10:00. This enquiry has interest only there." },
      { entries: [behind, evening], held: behind, end: unsent,
        says: "That day the Diary has the Grand Hall: Confirmed, Law Society dinner, 17:00–23:00. This enquiry is held behind it (2nd option)." },
    ]) {
      const approve = (estimatedGuests: number | null, published: boolean | null): string =>
        standingFor({ entries, own: [own(held)], enquiry: { estimatedGuests }, published }).approve;
      expect(approve(200, true)).toBe(`${says} The room seats 180 for dinner.${end}`);
      expect(approve(200, null)).toBe(`${says} This page cannot tell yet whether the room seats 200 for dinner.${end}`);
      // Large enough, without a guest count, or at a venue with no figures: nothing is added.
      for (const [guests, published] of [[180, true], [null, true], [null, null], [200, false]] as const) {
        expect(approve(guests, published), `${String(guests)} ${String(published)}`).toBe(`${says}${end}`);
      }
    }
  });
});

describe("the enquiry's own viewing (migration 0100)", () => {
  /** A show-round for this enquiry: Saturday 10 April 2027, 14:00–15:00 BST. */
  function show(overrides: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
    return entry({
      kind: "viewing", state: "viewing", title: "Smith wedding", eventType: null,
      startsAt: "2027-04-10T13:00:00.000Z", endsAt: "2027-04-10T14:00:00.000Z", ...overrides,
    });
  }

  it("reads as a viewing booked for its time and room, and never stands for the date asked for", () => {
    const viewing = show();
    const standing = standingFor({ own: [own(viewing)] });
    expect([standing.fact, standing.mark]).toEqual(["Free", "free"]);
    expect(standing.approve).toBe("The Grand Hall is free that day. Nothing holds it for this enquiry yet.");
    expect(standing.elsewhere).toEqual([
      { key: viewing.id, text: "Viewing for this enquiry: Grand Hall, Sat 10 Apr 2027, 14:00–15:00" },
    ]);
  });

  it("on the day and in the room asked for, leaves the room free: a show-round holds nothing", () => {
    const viewing = show({ startsAt: "2027-05-14T09:00:00.000Z", endsAt: "2027-05-14T10:00:00.000Z" });
    const standing = standingFor({ entries: [viewing], own: [own(viewing)] });
    expect([standing.fact, standing.mark]).toEqual(["Free", "free"]);
    expect(standing.rooms[0]?.lines).toEqual([{ key: "free", kind: "free", text: "Free", own: false, beside: null }]);
    expect(standing.elsewhere.map((line) => line.text))
      .toEqual(["Viewing for this enquiry: Grand Hall, Fri 14 May 2027, 10:00–11:00"]);
  });

  it("lets the enquiry's hold lead, and is counted among those below", () => {
    const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding", decisionAt: "2026-12-01T12:00:00.000Z" });
    const viewing = show();
    const standing = standingFor({ entries: [hold], own: [own(viewing), own(hold)] });
    expect([standing.fact, standing.mark]).toEqual(["1st option for this enquiry, decides Tue 1 Dec · 1 more below", "own"]);
    expect(standing.approve).toBe("The Diary holds the Grand Hall for this enquiry: 1st option, decides Tue 1 Dec.");
    expect(standing.elsewhere.map((line) => line.text))
      .toEqual(["Viewing for this enquiry: Grand Hall, Sat 10 Apr 2027, 14:00–15:00"]);
  });

  it("of a closed enquiry holds nothing, and is still listed", () => {
    const viewing = show();
    const standing = standingFor({ enquiry: { state: "rejected" }, own: [own(viewing)], noDay: true });
    expect([standing.fact, standing.mark]).toEqual(["Nothing held for this enquiry", "none"]);
    expect(standing.elsewhere).toHaveLength(1);
  });
});

describe("no room chosen", () => {
  const roomless = { roomChosen: false };

  it("names the free rooms that hold the guests by the published figure", () => {
    const standing = standingFor({ enquiry: roomless });
    expect([standing.fact, standing.mark]).toEqual(["Free and seats 140 for dinner: Grand Hall", "free"]);
    expect(standing.approve).toBe("No room was chosen. Free that day and seats 140 for dinner: Grand Hall.");
    const conference = standingFor({ enquiry: { ...roomless, eventType: "conference", estimatedGuests: 80 } });
    expect(conference.fact).toBe("Free and seats 80 theatre style: Grand Hall, Saloon, Reception Room and Robert Adam Room");
    expect(standingFor({ enquiry: { ...roomless, eventType: "reception", estimatedGuests: 200 } }).fact)
      .toBe("Free and holds 200 standing: Grand Hall");
  });

  it("says when no room that holds the guests is free, and when none holds them at all", () => {
    const taken = standingFor({ enquiry: roomless, entries: [entry({})] });
    expect([taken.fact, taken.mark]).toEqual(["No room that seats 140 for dinner is free", "taken"]);
    expect(taken.approve).toBe("No room was chosen. No room that seats 140 for dinner is free that day. The email does not mention it.");
    expect(standingFor({ enquiry: { ...roomless, estimatedGuests: 300 } }).fact).toBe("No room seats 300 for dinner");
  });

  it("does not call a room too small when its capacity is not recorded", () => {
    const extraRooms = [WINE_CELLAR];
    const party = { ...roomless, estimatedGuests: 300 };
    const tooMany = standingFor({ enquiry: party, extraRooms });
    expect([tooMany.fact, tooMany.mark]).toEqual(["Free, capacity not recorded: Wine Cellar", "none"]);
    expect(tooMany.approve).toBe("No room was chosen. By the published figures, no room that seats 300 for dinner is free that day. "
      + "Free, with no capacity recorded: Wine Cellar. The email does not mention it.");
    // The one room known to hold the guests is taken.
    const hallTaken = standingFor({ enquiry: roomless, entries: [entry({})], extraRooms });
    expect([hallTaken.fact, hallTaken.mark]).toEqual(["Free, capacity not recorded: Wine Cellar", "none"]);
    expect(hallTaken.approve).toBe("No room was chosen. By the published figures, no room that seats 140 for dinner is free that day. "
      + "Free, with no capacity recorded: Wine Cellar. The email does not mention it.");
    expect(standingFor({ enquiry: { ...party, eventType: "reception" }, extraRooms }).approve)
      .toBe("No room was chosen. By the published figures, no room that holds 300 standing is free that day. "
        + "Free, with no capacity recorded: Wine Cellar. The email does not mention it.");
    const two = standingFor({ enquiry: party, extraRooms: [WINE_CELLAR, VESTIBULE] });
    expect(two.fact).toBe("Free, capacity not recorded: Wine Cellar and Vestibule");
    expect(two.approve).toBe("No room was chosen. By the published figures, no room that seats 300 for dinner is free that day. "
      + "Free, with no capacity recorded: Wine Cellar and Vestibule. The email does not mention it.");
    // Only those that are free that day are named.
    expect(standingFor({
      enquiry: party, entries: [entry({ spaceId: WINE_CELLAR.id })], extraRooms: [WINE_CELLAR, VESTIBULE],
    }).fact).toBe("Free, capacity not recorded: Vestibule");
    // Nobody is emailed about a caller who gave no address, so no email is spoken of.
    expect(standingFor({ enquiry: { ...party, ...RANG }, extraRooms }).approve)
      .toBe("No room was chosen. By the published figures, no room that seats 300 for dinner is free that day. "
        + "Free, with no capacity recorded: Wine Cellar.");
  });

  it("does not say that no room holds them while a room with no recorded capacity is taken", () => {
    const standing = standingFor({
      enquiry: { ...roomless, estimatedGuests: 300 }, entries: [entry({ spaceId: WINE_CELLAR.id })], extraRooms: [WINE_CELLAR],
    });
    expect([standing.fact, standing.mark]).toEqual(["No room that seats 300 for dinner is free", "taken"]);
    expect(standing.approve).toBe("No room was chosen. No room that seats 300 for dinner is free that day. The email does not mention it.");
  });

  it("names the rooms known to hold the guests, and no others beside them", () => {
    const standing = standingFor({ enquiry: roomless, extraRooms: [WINE_CELLAR] });
    expect([standing.fact, standing.mark]).toEqual(["Free and seats 140 for dinner: Grand Hall", "free"]);
    expect(standing.approve).toBe("No room was chosen. Free that day and seats 140 for dinner: Grand Hall.");
  });

  it("counts the free rooms without a guest count, a format or published figures", () => {
    expect(standingFor({ enquiry: { ...roomless, estimatedGuests: null } }).fact).toBe("All 6 rooms free");
    const one = standingFor({ enquiry: { ...roomless, eventType: "private" }, entries: [entry({})] });
    expect(one.fact).toBe("5 of 6 rooms free");
    expect(one.approve).toBe("No room was chosen. 5 of 6 rooms free that day.");
    expect(standingFor({ enquiry: roomless, published: false }).fact).toBe("All 6 rooms free");
  });

  it("says that it cannot tell yet whether a free room holds the guests while the venue could not be read", () => {
    const standing = standingFor({ enquiry: roomless, entries: [entry({})], published: null });
    expect([standing.fact, standing.mark]).toEqual(["5 of 6 rooms free · cannot tell yet whether one seats 140 for dinner", "none"]);
    expect(standing.approve)
      .toBe("No room was chosen. 5 of 6 rooms free that day. This page cannot tell yet whether one of them seats 140 for dinner.");
    expect(standingFor({ enquiry: { ...roomless, estimatedGuests: null }, published: null }).fact).toBe("All 6 rooms free");
    // No room is free: their size decides nothing.
    const full = standingFor({ enquiry: roomless, entries: ROOMS.map((room) => entry({ spaceId: room.id })), published: null });
    expect([full.fact, full.mark, full.approve]).toEqual(["No room free", "taken", "No room was chosen. No room free that day."]);
  });
});

// The desk holds words back for the venue's rooms, for their first moments,
// only where the rooms would change them (T-1096).
describe("words that wait for the venue's rooms", () => {
  const waits = (options: Parameters<typeof standingFor>[0]): boolean => standingFor({ published: null, ...options }).waitsForRooms;
  const hold = entry({ kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
  const elsewhere = entry({ spaceId: SALOON, kind: "hold", state: "hold", rank: 1, title: "Smith wedding",
    startsAt: "2027-05-21T11:00:00.000Z", endsAt: "2027-05-21T22:00:00.000Z" });
  const full = ROOMS.map((room) => entry({ spaceId: room.id }));

  it("are those that a room's name or size would change", () => {
    expect(waits({})).toBe(true);
    expect(waits({ entries: [hold], own: [own(hold)] })).toBe(true);
    expect(waits({ enquiry: { roomChosen: false } })).toBe(true);
    // "No room free" becomes "No room seats 300 for dinner".
    expect(waits({ enquiry: { roomChosen: false, estimatedGuests: 300 }, entries: full })).toBe(true);
    expect(standingFor({ enquiry: { roomChosen: false, estimatedGuests: 300 }, entries: full }).fact).toBe("No room seats 300 for dinner");
  });

  it("are none that the Diary has said already", () => {
    const unsized = [{ estimatedGuests: null }, { eventType: "corporate" }];
    expect(waits({ entries: [entry({})] })).toBe(false);
    expect(waits({ noDay: true })).toBe(false);
    expect(waits({ enquiry: { state: "rejected" }, noDay: true })).toBe(false);
    for (const enquiry of unsized) {
      expect(waits({ enquiry })).toBe(false);
      expect(waits({ enquiry: { ...enquiry, roomChosen: false } })).toBe(false);
    }
    expect(waits({ published: true })).toBe(false);
    expect(waits({ published: false })).toBe(false);
  });

  it("are not those about a room that the Diary has named itself, while a room it has not named waits", () => {
    const nameless = (options: Parameters<typeof standingFor>[0]): boolean => {
      const day = options?.noDay === true ? null : { rooms: dayAnswer(options?.entries ?? [], ROOMS, DAY, NOW), ...DAY };
      return enquiryStanding({ enquiry: { ...ENQUIRY, estimatedGuests: null }, day, own: options?.own ?? [], rooms: new Map(), published: null, nowMs: NOW }).waitsForRooms;
    };
    expect(nameless({ entries: [hold], own: [own(hold)] })).toBe(false);
    expect(nameless({ own: [own(elsewhere)] })).toBe(true);
    expect(nameless({ own: [own(elsewhere)], noDay: true })).toBe(true);
  });
});

describe("the In the Diary list", () => {
  it("puts the room asked for first, then the rooms that hold the guests, then the rest, with their figures", () => {
    const standing = standingFor({ enquiry: { spaceId: SALOON } });
    expect(standing.rooms.map((room) => [room.name, room.asked, room.figure])).toEqual([
      ["Saloon", true, "seats 60 for dinner"],
      ["Grand Hall", false, "seats 180 for dinner"],
      ["Reception Room", false, "seats 60 for dinner"],
      ["Robert Adam Room", false, "seats 60 for dinner"],
      ["North Gallery", false, "seats 40 for dinner"],
      ["South Gallery", false, "seats 40 for dinner"],
    ]);
    // Another venue's rooms of the same names never borrow Trades Hall's figures.
    expect(standingFor({ published: false }).rooms.every((room) => room.figure === null)).toBe(true);
  });
});

describe("without a day", () => {
  it("says there is no date to look up, and Approve says the Diary was not read", () => {
    const standing = standingFor({ noDay: true });
    expect([standing.fact, standing.rooms]).toEqual(["No date to look up", []]);
    expect(standing.approve).toBe("No date was given, so the Diary was not read.");
  });

  it("still leads with the enquiry's own booking, wherever it is", () => {
    const hold = entry({ spaceId: SALOON, kind: "hold", state: "hold", rank: 1, title: "Smith wedding" });
    const standing = standingFor({ own: [own(hold)], noDay: true });
    expect(standing.fact).toBe("1st option for this enquiry: Saloon, Fri 14 May 2027");
    expect(standing.approve).toBe("The Diary holds the Saloon on Fri 14 May 2027 for this enquiry: 1st option.");
  });
});

describe("approveUnread", () => {
  it("says what the confirmation cannot tell when the Diary could not be read", () => {
    expect(approveUnread({ roomChosen: true, preferredDate: "2027-05-14" }, "Grand Hall"))
      .toBe("The Diary could not be read, so this does not say whether the Grand Hall is free.");
    expect(approveUnread({ roomChosen: false, preferredDate: "2027-05-14" }, null))
      .toBe("The Diary could not be read, so this does not say which rooms are free that day.");
    expect(approveUnread({ roomChosen: true, preferredDate: null }, "Grand Hall"))
      .toBe("The Diary could not be read, so this does not say what it holds for this enquiry.");
  });
});

describe("occasionFormat", () => {
  it("reads an occasion by the public composer's formats, and guesses none for the rest", () => {
    expect(["wedding", "dinner", "conference", "reception", " Wedding "].map(occasionFormat))
      .toEqual(["dinner", "dinner", "theatre", "reception", "dinner"]);
    expect(["corporate", "Wedding reception", ""].map(occasionFormat)).toEqual([null, null, null]);
    expect(occasionFormat(null)).toBeNull();
  });
});

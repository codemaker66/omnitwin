import { describe, expect, it } from "vitest";
import { lookFirst, mostGuests } from "../look-first.js";
import type { TemplateEvent } from "../template-format.js";

// ---------------------------------------------------------------------------
// What somebody would have noticed on the way from an enquiry to its proposal,
// looked for before the first version saves itself.
// ---------------------------------------------------------------------------

const HALL = "00000000-0000-4000-8000-000000000011";
const SALOON = "00000000-0000-4000-8000-000000000012";
const event: TemplateEvent = { spaceId: HALL, roomName: "Grand Hall", eventDate: "2027-11-13", guestCount: 120, occasion: "wedding" };
const now = Date.parse("2027-10-02T09:00:00.000Z");
const look = (over: Partial<Parameters<typeof lookFirst>[0]> = {}) =>
  lookFirst({ event, beside: { booked: [], askedBy: "Fiona Baird" }, name: "Fiona Baird", expected: 120, takes: null, now, ...over });
const NOTHING = { stops: [], notes: [] };
const saloon = { spaceId: SALOON, roomName: "Saloon", day: "2027-11-20" };
const hall = { spaceId: HALL, roomName: "Grand Hall", day: "2027-11-13" };

describe("what the Diary has for this client", () => {
  it("says nothing without a confirmed booking, of an API that does not tell, or where the room and the day are theirs", () => {
    expect(look()).toEqual(NOTHING);
    expect(look({ beside: {} })).toEqual(NOTHING);
    expect(look({ beside: { booked: [hall] } })).toEqual(NOTHING);
    // A second room beside it, or the morning's, is no other event.
    expect(look({ beside: { booked: [saloon, hall] } })).toEqual(NOTHING);
  });

  it("stops at another day, another room and both, and names what each has", () => {
    expect(look({ beside: { booked: [saloon] } }).stops).toEqual([
      "In the Diary this client is booked for the Saloon on Saturday 20 November 2027.", "This version is for the Grand Hall on Saturday 13 November 2027.",
    ]);
    expect(look({ beside: { booked: [{ ...hall, day: "2027-11-20" }] } }).stops[0]).toBe("In the Diary this client is booked for the Grand Hall on Saturday 20 November 2027.");
    expect(look({ beside: { booked: [{ ...saloon, day: "2027-11-13" }] } }).stops[0]).toBe("In the Diary this client is booked for the Saloon on Saturday 13 November 2027.");
    // The room on one day and the day in another room is neither.
    expect(look({ beside: { booked: [{ ...hall, day: "2027-11-20" }, { ...saloon, day: "2027-11-13" }] } }).stops[0])
      .toBe("In the Diary this client is booked for the Grand Hall on Saturday 20 November 2027, and the Saloon on Saturday 13 November 2027.");
  });

  it("stops where the proposal has no day or no room of its own", () => {
    const bare = look({ event: { ...event, eventDate: null, spaceId: null, roomName: null }, beside: { booked: [saloon] } });
    expect(bare.stops[1]).toBe("This version is for no room and no date.");
  });
});

describe("a day that is over", () => {
  it("stops from the day after, by the venue's clock", () => {
    const on = (moment: string): readonly string[] => look({ now: Date.parse(moment) }).stops;
    expect(on("2027-11-13T23:59:00.000Z")).toEqual([]);
    expect(on("2027-11-14T00:00:00.000Z")).toEqual(["The day it is for, Saturday 13 November 2027, has passed."]);
    expect(look({ event: { ...event, eventDate: null } }).stops).toEqual([]);
  });
});

describe("who it is addressed to", () => {
  it.each<[string | null, string | null]>([
    ["Fiona Baird", "Fiona Baird"], ["fiona  baird", "Fiona Baird"], ["Ms Fiona Baird", "Fiona Baird"], ["Baird, Fiona", "Fiona Baird"], ["Zo\u00eb \u017bak", "Zo\u00eb \u017bak"], [null, "Fiona Baird"], ["Fiona Baird", null],
  ])("says nothing of %s and %s", (askedBy, name) => {
    expect(look({ beside: { askedBy }, name })).toEqual(NOTHING);
  });

  it.each([["Fiona Baird", "Angus Baird"], ["Zo\u00eb Reid", "Zoltan Reid"]])("says that %s asked and %s is written to, and stops nothing", (askedBy, name) => {
    expect(look({ beside: { askedBy }, name })).toEqual({ stops: [], notes: [`The enquiry is from ${askedBy}, and the proposal is addressed to ${name}.`] });
  });
});

describe("more guests than the room takes", () => {
  const room = { slug: "grand-hall", widthM: "10", lengthM: "20", floorPlanOutline: [] };

  it("goes by the venue's own highest figure where it publishes one, else by the floor, and by nothing where neither is known", () => {
    expect(mostGuests(room, "trades-hall")).toEqual({ most: 250, by: "published" });
    expect(mostGuests(room, "other")).toEqual({ most: 307, by: "estimate" });
    expect(mostGuests({ ...room, slug: "crypt" }, "trades-hall")).toEqual({ most: 307, by: "estimate" });
    for (const venue of ["reading", "unknown"] as const) expect(mostGuests(room, venue)).toBeNull();
    for (const widthM of ["0", ""]) expect(mostGuests({ ...room, widthM }, "other")).toBeNull();
  });

  it("is said beside the question, never of as many as it takes", () => {
    expect(look({ expected: 250, takes: { most: 250, by: "published" } })).toEqual(NOTHING);
    expect(look({ expected: null, takes: { most: 250, by: "published" } })).toEqual(NOTHING);
    expect(look({ expected: 251, takes: { most: 250, by: "published" } })).toEqual({ stops: [], notes: ["251 guests is more than the venue publishes for the Grand Hall in any layout (250)."] });
    expect(look({ expected: 400, takes: { most: 307, by: "estimate" } }).notes).toEqual(["400 guests is more than we estimate for the Grand Hall in any layout (about 307)."]);
  });
});

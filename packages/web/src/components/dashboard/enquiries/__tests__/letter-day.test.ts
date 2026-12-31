import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking, CalendarBookingEntry, CalendarResponse } from "@omnitwin/types";
import type { Enquiry } from "../../../../api/enquiries.js";
import { letterDayState, readLetterDay } from "../letter-day.js";
import { enquiryDayPlan, type EnquiryDayAnswer } from "../use-enquiry-day.js";
import type { VenueDirectory } from "../use-venue-rooms.js";
import { readByTheClockOf } from "../../../../lib/venue-zone.js";

// ---------------------------------------------------------------------------
// The Diary's answer as a letter speaks of it: from what the panel read, and
// read once more by itself for a letter that is about to go.
// ---------------------------------------------------------------------------

const { getCalendar, listEnquiryBookings } = vi.hoisted(() => ({ getCalendar: vi.fn(), listEnquiryBookings: vi.fn() }));
vi.mock("../../../../api/diary.js", () => ({ getCalendar, listEnquiryBookings }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const WEDDING = "00000000-0000-4000-8000-0000000000e1";
const DAY = "2027-05-14";

const enquiry: Enquiry = {
  id: WEDDING, venueId: "venue-1", spaceId: HALL, configurationId: null, userId: null, guestEmail: null, guestPhone: null, guestName: null,
  state: "submitted", name: "Fiona Baird", email: "fiona@example.test", preferredDate: DAY, eventType: "wedding", estimatedGuests: 120, message: null,
  roomChosen: true, createdAt: "2026-09-24T08:00:00.000Z", updatedAt: "2026-09-24T08:00:00.000Z",
};
const venue: VenueDirectory = { name: "Trades Hall Glasgow", rooms: new Map([[HALL, { name: "Grand Hall", slug: "grand-hall" }]]), published: true };
const hold: CalendarBookingEntry = {
  entryType: "booking", id: "00000000-0000-4000-9000-000000000001", spaceId: HALL, kind: "hold", status: "active", state: "hold", title: "Baird wedding",
  eventType: "wedding", startsAt: "2027-05-14T11:00:00.000Z", endsAt: "2027-05-14T22:00:00.000Z", rank: 1, jointFlag: false, decisionAt: null,
  ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
};
const theirs: Booking = {
  id: hold.id, venueId: "venue-1", spaceId: HALL, eventId: null, kind: "hold", status: "active", state: "hold", title: hold.title, eventType: "wedding",
  startsAt: hold.startsAt, endsAt: hold.endsAt, rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null,
  seriesId: null, notes: null, createdBy: null, enquiryId: WEDDING, createdAt: "2026-09-20T09:00:00.000Z", updatedAt: "2026-09-20T09:00:00.000Z",
};
function calendar(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: "venue-1", range: { from: "2027-05-13T23:00:00.000Z", to: "2027-05-14T23:00:00.000Z" }, entries,
    rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "Checked" },
    } },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  getCalendar.mockReset().mockResolvedValue(calendar([]));
  listEnquiryBookings.mockReset().mockResolvedValue([]);
});
afterEach(() => { vi.useRealTimers(); });

describe("the day as the panel has it", () => {
  const plan = { enquiryId: WEDDING, venueId: "venue-1", day: { iso: DAY, startMs: 0, endMs: 1 } };
  const read: EnquiryDayAnswer = { day: { rooms: [], entries: [], startMs: 0, endMs: 1 }, own: [], readAtMs: NOW };
  const rooms = { rooms: [{ id: HALL, name: "Grand Hall", asked: true, figure: null, free: true, lines: [], behind: [] }] };

  it("is nothing to wait for when no day is asked for, or this reader reads no Diary", () => {
    expect(letterDayState({ status: "off", plan: null, answer: null }, null).status).toBe("off");
    expect(letterDayState({ status: "ready", plan: { ...plan, day: null }, answer: { ...read, day: null } }, rooms).status).toBe("off");
  });

  it("is waited for until it is read, and said to be unread when it could not be", () => {
    for (const status of ["waiting", "reading"] as const) expect(letterDayState({ status, plan, answer: null }, null).status).toBe("reading");
    expect(letterDayState({ status: "failed", plan, answer: null }, null)).toEqual({ status: "failed", reading: null });
    expect(letterDayState({ status: "ready", plan, answer: read }, rooms)).toEqual({
      status: "ready", reading: { day: { iso: DAY, rooms: [{ id: HALL, name: "Grand Hall", standing: "free" }] }, readAtMs: NOW },
    });
  });
});

describe("the day read once more", () => {
  it("asks for the whole day on the venue's clock, and says how each room stands for them", async () => {
    getCalendar.mockResolvedValue(calendar([hold]));
    listEnquiryBookings.mockResolvedValue([theirs]);
    expect(await readLetterDay(enquiry, DAY, venue)).toEqual({
      day: { iso: DAY, rooms: [{ id: HALL, name: "Grand Hall", standing: "held_for_them" }, { id: SALOON, name: "Saloon", standing: "free" }] },
      readAtMs: NOW,
    });
    expect(getCalendar).toHaveBeenCalledWith("venue-1", "2027-05-13T23:00:00.000Z", "2027-05-14T23:00:00.000Z", expect.any(AbortSignal));
    expect(listEnquiryBookings).toHaveBeenCalledWith(WEDDING, expect.any(AbortSignal));
  });

  it("gives the last day of their hold with it", async () => {
    const decisionAt = "2027-04-01T11:00:00.000Z";
    getCalendar.mockResolvedValue(calendar([{ ...hold, decisionAt }]));
    listEnquiryBookings.mockResolvedValue([{ ...theirs, decisionAt }]);
    expect((await readLetterDay(enquiry, DAY, venue)).day.rooms[0]).toEqual({ id: HALL, name: "Grand Hall", standing: "held_for_them", heldUntil: { day: "2027-04-01", time: "12:00" } });
  });

  it.each([
    ["has part of its time", "2027-05-14T13:00:00.000Z", "booked"],
    ["is over when it starts", "2027-05-14T11:00:00.000Z", "held_for_them"],
  ])("goes by the time of their first option: a confirmed booking there that day %s", async (_case, endsAt, standing) => {
    const lunch: CalendarBookingEntry = {
      ...hold, id: "00000000-0000-4000-9000-000000000002", kind: "ink", state: "ink", rank: null, title: "Law Society lunch", startsAt: "2027-05-14T07:00:00.000Z", endsAt,
    };
    getCalendar.mockResolvedValue(calendar([lunch, hold]));
    listEnquiryBookings.mockResolvedValue([theirs]);
    expect((await readLetterDay(enquiry, DAY, venue)).day.rooms[0]).toEqual({ id: HALL, name: "Grand Hall", standing });
    // The same in a room that they did not ask for.
    expect((await readLetterDay({ ...enquiry, roomChosen: false }, DAY, venue)).day.rooms[0]).toEqual({ id: HALL, name: "Grand Hall", standing });
  });

  it("does not stand for what could not be read: half an answer is none", async () => {
    listEnquiryBookings.mockRejectedValue(new Error("offline"));
    await expect(readLetterDay(enquiry, DAY, venue)).rejects.toThrow("offline");
  });
});

describe("the day of a venue in another country", () => {
  afterEach(() => { readByTheClockOf(null); });

  it.each([
    ["America/New_York", "2027-01-15", "2027-01-15T05:00:00.000Z", "2027-01-16T05:00:00.000Z"],
    ["Pacific/Auckland", "2027-01-15", "2027-01-14T11:00:00.000Z", "2027-01-15T11:00:00.000Z"],
    ["Europe/London", "2027-05-14", "2027-05-13T23:00:00.000Z", "2027-05-14T23:00:00.000Z"],
  ])("is its own, from midnight to midnight in %s, for the panel and for the letter alike", async (zone, day, from, to) => {
    readByTheClockOf(zone);
    const asked = { ...enquiry, preferredDate: day };
    const plan = enquiryDayPlan(asked, "venue-1")?.day;
    expect([new Date(plan?.startMs ?? 0).toISOString(), new Date(plan?.endMs ?? 0).toISOString()]).toEqual([from, to]);
    await readLetterDay(asked, day, venue);
    expect(getCalendar.mock.calls[0]?.slice(1, 3)).toEqual([from, to]);
  });
});

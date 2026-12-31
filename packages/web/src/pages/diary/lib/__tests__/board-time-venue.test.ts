import { afterEach, describe, expect, it } from "vitest";
import type { CalendarBookingEntry } from "@omnitwin/types";
import { readByTheClockOf } from "../../../../lib/venue-zone.js";
import { bookingTimeLabel } from "../board-overview.js";
import { boardRange, formatWallTime, msToWallInput, noonOf, offsetName, readWallInput, wallInputToMs, wallInstant } from "../board-time.js";

// ---------------------------------------------------------------------------
// The Diary at a venue outside this country: every hour typed or read is the
// hour in that hall. Nothing here names a zone but the sign-in's.
// ---------------------------------------------------------------------------

const iso = (ms: number | null): string | null => ms === null ? null : new Date(ms).toISOString();
const dayOf = (day: string): readonly (string | null)[] => {
  const { fromMs, toMs } = boardRange(noonOf(day), "day");
  return [iso(fromMs), iso(toMs)];
};

afterEach(() => { readByTheClockOf(null); });

describe("a venue in New York", () => {
  it("saves six in the evening as New York's, and reads it back as the same", () => {
    readByTheClockOf("America/New_York");
    const saved = wallInputToMs("2026-01-15T18:00");
    expect(iso(saved)).toBe("2026-01-15T23:00:00.000Z");
    expect(msToWallInput(saved ?? 0)).toBe("2026-01-15T18:00");
    expect(formatWallTime(saved ?? 0)).toBe("18:00");
    expect(iso(wallInputToMs("2026-07-15T18:00"))).toBe("2026-07-15T22:00:00.000Z");
    // The booking's own form reads its hours so.
    expect(iso(wallInstant("2026-01-15T18:00"))).toBe("2026-01-15T23:00:00.000Z");
  });

  it("begins and ends its day at its own midnight, so an evening at nine is on it", () => {
    readByTheClockOf("America/New_York");
    expect(dayOf("2026-01-15")).toEqual(["2026-01-15T05:00:00.000Z", "2026-01-16T05:00:00.000Z"]);
    // Its clocks go forward on 8 March 2026, three weeks before Glasgow's: a day of 23 hours, without half past two.
    expect(dayOf("2026-03-08")).toEqual(["2026-03-08T05:00:00.000Z", "2026-03-09T04:00:00.000Z"]);
    expect(readWallInput("2026-03-08T02:30")).toEqual({ kind: "skipped" });
    expect(readWallInput("2026-03-29T01:30").kind).toBe("instant");
  });

  it("says a booking's days, its hours and the name of its clock by the hall's", () => {
    readByTheClockOf("America/New_York");
    const night = { startsAt: "2026-11-01T03:00:00.000Z", endsAt: "2026-11-01T07:00:00.000Z" } as CalendarBookingEntry;
    expect(offsetName(Date.parse(night.startsAt))).toBe("GMT-4");
    expect(bookingTimeLabel(night)).toContain("31 Oct");
    expect(bookingTimeLabel(night)).toContain("23:00 GMT-4");
    expect(bookingTimeLabel(night)).toContain("02:00 GMT-5");
  });
});

it("reads the whole of the day asked for at a venue half a day ahead, where noon in Greenwich is the next morning", () => {
  readByTheClockOf("Pacific/Auckland");
  expect(msToWallInput(Date.parse("2026-01-15T12:00:00.000Z"))).toBe("2026-01-16T01:00");
  expect(msToWallInput(noonOf("2026-01-15"))).toBe("2026-01-15T12:00");
  expect(dayOf("2026-01-15")).toEqual(["2026-01-14T11:00:00.000Z", "2026-01-15T11:00:00.000Z"]);
});

it("names no noon of what is no day", () => {
  for (const no of ["", "2027-02-30", "tomorrow", "2027-5-1"]) expect(Number.isNaN(noonOf(no)), no).toBe(true);
});

it("reads Glasgow as it did, whether the sign-in names its clock or not", () => {
  const read = (): unknown => [
    iso(wallInputToMs("2026-01-15T18:00")), iso(wallInputToMs("2026-07-15T18:00")),
    dayOf("2026-03-29"), dayOf("2026-10-25"), readWallInput("2026-03-29T01:30"), offsetName(Date.parse("2026-07-15T12:00:00Z")),
  ];
  const before = read();
  expect(before).toEqual([
    "2026-01-15T18:00:00.000Z", "2026-07-15T17:00:00.000Z",
    ["2026-03-29T00:00:00.000Z", "2026-03-29T23:00:00.000Z"], ["2026-10-24T23:00:00.000Z", "2026-10-26T00:00:00.000Z"], { kind: "skipped" }, "BST",
  ]);
  readByTheClockOf("Europe/London");
  expect(read()).toEqual(before);
});

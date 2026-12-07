import { describe, expect, it } from "vitest";
import { SUPPLIER_ARRIVAL_LEAD_MS } from "@omnitwin/types";
import { plannedAfterMove, SUPPLIER_ARRIVAL_AFTER_MS, type BookingTimes, type PlannedVisit } from "../services/supplier-arrivals.js";

// ---------------------------------------------------------------------------
// Where a supplier's planned times go when their booking's times change
// (T-692, review SS1): moved whole, every arrival moves with the booking; a
// change of length leaves an arrival inside the booking's new times where it
// is, moves one wholly before the new start on with the start and one after
// the new end on with the end; and none ends outside the window the service
// allows a new one. A wedding on Saturday 14 November 2026 from 14:00 to 01:00
// (UTC, as the venue's clock reads November).
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** An instant on Saturday 14 November 2026, or `days` after it. */
function at(time: string, days = 0): Date {
  return new Date(Date.parse(`2026-11-14T${time}:00.000Z`) + days * DAY);
}

/** A moment, `ms` milliseconds after another. */
function plus(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms);
}

const WEDDING: BookingTimes = { startsAt: at("14:00"), endsAt: at("01:00", 1) };

function visit(arrives: Date, leaves: Date | null = null): PlannedVisit {
  return { arrivesAt: arrives, leavesBy: leaves };
}

function iso(date: Date | null): string | null {
  return date === null ? null : date.toISOString();
}

/** The visit's times, as ISO strings, after the booking's change. */
function after(to: BookingTimes, planned: PlannedVisit, from: BookingTimes = WEDDING): readonly [string | null, string | null] {
  const moved = plannedAfterMove(from, to, planned);
  return [iso(moved.arrivesAt), iso(moved.leavesBy)];
}

/** Where it was: the visit's own times. */
function unmoved(planned: PlannedVisit): readonly [string | null, string | null] {
  return [iso(planned.arrivesAt), iso(planned.leavesBy)];
}

const florist = visit(at("11:00"), at("13:00"));
const caterer = visit(at("12:00"));
const band = visit(at("19:00"), at("00:30", 1));
const collection = visit(at("01:30", 1));
const delivery = visit(at("08:00"), at("09:00"));

describe("plannedAfterMove", () => {
  it("carries every arrival with a booking moved whole, by however far it moved", () => {
    const nextWeek: BookingTimes = { startsAt: at("14:00", 7), endsAt: at("01:00", 8) };
    expect(after(nextWeek, florist)).toEqual([iso(at("11:00", 7)), iso(at("13:00", 7))]);
    expect(after(nextWeek, band)).toEqual([iso(at("19:00", 7)), iso(at("00:30", 8))]);
    expect(after(nextWeek, collection)).toEqual([iso(at("01:30", 8)), null]);
    // An hour earlier: the band, inside the booking, moves with it all the same.
    const hourEarlier: BookingTimes = { startsAt: at("13:00"), endsAt: at("00:00", 1) };
    expect(after(hourEarlier, band)).toEqual([iso(at("18:00")), iso(at("23:30"))]);
    expect(after(hourEarlier, collection)).toEqual([iso(at("00:30", 1)), null]);
  });

  it("leaves everyone inside the room's new hours where they are when only the start comes earlier", () => {
    const fromTen: BookingTimes = { startsAt: at("10:00"), endsAt: WEDDING.endsAt };
    expect(after(fromTen, florist)).toEqual(unmoved(florist));
    expect(after(fromTen, caterer)).toEqual(unmoved(caterer));
    expect(after(fromTen, band)).toEqual(unmoved(band));
    // After the end, which has not moved: where it was.
    expect(after(fromTen, collection)).toEqual(unmoved(collection));
    // Wholly before the new start: keeps its lead on it.
    expect(after(fromTen, delivery)).toEqual([iso(at("04:00")), iso(at("05:00"))]);
  });

  it("moves those before a later start on with it, and leaves the rest", () => {
    const fromFour: BookingTimes = { startsAt: at("16:00"), endsAt: WEDDING.endsAt };
    expect(after(fromFour, florist)).toEqual([iso(at("13:00")), iso(at("15:00"))]);
    // Due at 15:00 with no leaving time: before 16:00, so it moves on with the start.
    expect(after(fromFour, visit(at("15:00")))).toEqual([iso(at("17:00")), null]);
    expect(after(fromFour, band)).toEqual(unmoved(band));
    expect(after(fromFour, collection)).toEqual(unmoved(collection));
  });

  it("moves a collection on with an end brought forward, and leaves anyone still in the room at the new end", () => {
    const toMidnight: BookingTimes = { startsAt: WEDDING.startsAt, endsAt: at("00:00", 1) };
    expect(after(toMidnight, collection)).toEqual([iso(at("00:30", 1)), null]);
    // The band arrives before midnight and is still there at the start: inside.
    expect(after(toMidnight, band)).toEqual(unmoved(band));
    // Due at 00:30 with no leaving time: after the new end, so it moves on with it.
    expect(after(toMidnight, visit(at("00:30", 1)))).toEqual([iso(at("23:30")), null]);
    // Wholly before a start that has not moved: where it was.
    expect(after(toMidnight, florist)).toEqual(unmoved(florist));
  });

  it("leaves a collection a later end now covers where it is, and moves one still after it on with the end", () => {
    const toTwo: BookingTimes = { startsAt: WEDDING.startsAt, endsAt: at("02:00", 1) };
    expect(after(toTwo, collection)).toEqual(unmoved(collection));
    expect(after(toTwo, visit(at("03:00", 1)))).toEqual([iso(at("04:00", 1)), null]);
  });

  it("counts a visit as inside when it meets the booking's new times, to the instant, and a visit with no leaving time as the instant it arrives", () => {
    const fromThree: BookingTimes = { startsAt: at("15:00"), endsAt: WEDDING.endsAt };
    // Leaving at the very moment the booking now starts: still there at its start.
    const toTheStart = visit(at("12:00"), at("15:00"));
    expect(after(fromThree, toTheStart)).toEqual(unmoved(toTheStart));
    // Leaving a moment before it: wholly before, so it moves on with the start.
    expect(after(fromThree, visit(at("12:00"), plus(at("15:00"), -1)))).toEqual([iso(at("13:00")), iso(plus(at("16:00"), -1))]);
    // With no leaving time, arriving at the new start is inside; a moment before is not.
    expect(after(fromThree, visit(at("15:00")))).toEqual([iso(at("15:00")), null]);
    expect(after(fromThree, visit(plus(at("15:00"), -1)))).toEqual([iso(plus(at("16:00"), -1)), null]);
    // A leaving time keeps a visit that began before the new start inside it;
    // the same arrival with none is wholly before.
    const overlapping = visit(at("14:30"), at("16:00"));
    expect(after(fromThree, overlapping)).toEqual(unmoved(overlapping));
    expect(after(fromThree, visit(at("14:30")))).toEqual([iso(at("15:30")), null]);
    // Arriving at the very new end is inside; a moment after is not.
    const toMidnight: BookingTimes = { startsAt: WEDDING.startsAt, endsAt: at("00:00", 1) };
    expect(after(toMidnight, visit(at("00:00", 1)))).toEqual([iso(at("00:00", 1)), null]);
    expect(after(toMidnight, visit(plus(at("00:00", 1), 1)))).toEqual([iso(plus(at("23:00"), 1)), null]);
  });

  it("reads a move and a change of length made together as the move both edges make, then the change of length", () => {
    // A week later, starting an hour later still: the move is the week, the
    // hour is the start's alone. The florist keeps her lead on the new start;
    // the band, inside, moves only the week; so does the collection, after an
    // end that moved only the week.
    const weekOn: BookingTimes = { startsAt: at("15:00", 7), endsAt: at("01:00", 8) };
    expect(after(weekOn, florist)).toEqual([iso(at("12:00", 7)), iso(at("14:00", 7))]);
    expect(after(weekOn, band)).toEqual([iso(at("19:00", 7)), iso(at("00:30", 8))]);
    expect(after(weekOn, collection)).toEqual([iso(at("01:30", 8)), null]);
    // Two hours earlier, ending three earlier: the move is two hours back, and
    // the end's hour more takes the collection on with it.
    const earlierShorter: BookingTimes = { startsAt: at("12:00"), endsAt: at("22:00") };
    expect(after(earlierShorter, collection)).toEqual([iso(at("22:30")), null]);
    expect(after(earlierShorter, band)).toEqual([iso(at("17:00")), iso(at("22:30"))]);
    // Opened earlier and closed later: no move, and everyone inside stays.
    const longer: BookingTimes = { startsAt: at("10:00"), endsAt: at("03:00", 1) };
    expect(after(longer, band)).toEqual(unmoved(band));
    expect(after(longer, delivery)).toEqual([iso(at("04:00")), iso(at("05:00"))]);
    expect(after(longer, collection)).toEqual(unmoved(collection));
  });

  it("never leaves an arrival outside the window the service allows a new one, keeping the length of its stay", () => {
    const exhibition: BookingTimes = { startsAt: at("08:00", -1), endsAt: at("18:00", 1) };
    // Cut to its last day: a Saturday evening crew moving on with the start
    // would land past a day after the end, so lands on that edge.
    const lastDay: BookingTimes = { startsAt: at("08:00", 1), endsAt: at("18:00", 1) };
    const latest = plus(at("18:00", 1), SUPPLIER_ARRIVAL_AFTER_MS);
    expect(after(lastDay, visit(at("20:00"), at("23:00")), exhibition)).toEqual([iso(latest), iso(plus(latest, 3 * HOUR))]);
    // Cut to its first hour: a crew due just after that hour, moving on with
    // the end, would land more than two days before the start, so lands on that edge.
    const firstHour: BookingTimes = { startsAt: at("08:00", -1), endsAt: at("09:00", -1) };
    const earliest = plus(at("08:00", -1), -SUPPLIER_ARRIVAL_LEAD_MS);
    expect(after(firstHour, visit(at("10:00", -1), at("13:00", -1)), exhibition)).toEqual([iso(earliest), iso(plus(earliest, 3 * HOUR))]);
  });

  it("changes nothing when the booking's times do not change", () => {
    expect(after(WEDDING, band)).toEqual(unmoved(band));
    expect(after(WEDDING, delivery)).toEqual(unmoved(delivery));
    expect(after(WEDDING, collection)).toEqual(unmoved(collection));
  });
});

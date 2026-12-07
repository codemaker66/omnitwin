import { describe, expect, it } from "vitest";
import { SUPPLIER_ARRIVAL_LEAD_MS } from "@omnitwin/types";
import { plannedAfterMove, SUPPLIER_ARRIVAL_AFTER_MS, type BookingTimes, type PlannedVisit } from "../services/supplier-arrivals.js";

// ---------------------------------------------------------------------------
// Where a supplier's planned times go when their booking's times change
// (T-692, review SS1, ruled 7 December 2026): a booking moved carries every
// arrival with it, by the move both its edges make; a change of its length
// moves no one, so undoing one puts everyone back exactly. A wedding on
// Saturday 14 November 2026 from 14:00 to 01:00 (UTC, as the venue's clock
// reads November).
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** An instant on Saturday 14 November 2026, or `days` after it. */
function at(time: string, days = 0): Date {
  return new Date(Date.parse(`2026-11-14T${time}:00.000Z`) + days * DAY);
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

const delivery = visit(at("08:00"), at("09:00"));
const florist = visit(at("11:00"), at("13:00"));
const caterer = visit(at("12:00"));
const band = visit(at("19:00"), at("00:30", 1));
const collection = visit(at("01:30", 1));
const everyone = [delivery, florist, caterer, band, collection] as const;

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

  it("leaves every arrival where it is when only the start changes, earlier or later", () => {
    // The couple ask for the room from 10:00; or the start goes back to 16:00.
    const fromTen: BookingTimes = { startsAt: at("10:00"), endsAt: WEDDING.endsAt };
    const fromFour: BookingTimes = { startsAt: at("16:00"), endsAt: WEDDING.endsAt };
    for (const planned of everyone) {
      expect(after(fromTen, planned)).toEqual(unmoved(planned));
      expect(after(fromFour, planned)).toEqual(unmoved(planned));
    }
  });

  it("leaves every arrival where it is when only the end changes, a collection a later end now covers included", () => {
    const toMidnight: BookingTimes = { startsAt: WEDDING.startsAt, endsAt: at("00:00", 1) };
    const toTwo: BookingTimes = { startsAt: WEDDING.startsAt, endsAt: at("02:00", 1) };
    for (const planned of everyone) {
      expect(after(toMidnight, planned)).toEqual(unmoved(planned));
      expect(after(toTwo, planned)).toEqual(unmoved(planned));
    }
  });

  it("puts every arrival back exactly where it was when a change is undone", () => {
    const changes: readonly BookingTimes[] = [
      { startsAt: at("10:00"), endsAt: WEDDING.endsAt }, // opened earlier
      { startsAt: at("16:00"), endsAt: WEDDING.endsAt }, // opened later
      { startsAt: WEDDING.startsAt, endsAt: at("00:00", 1) }, // closed earlier
      { startsAt: WEDDING.startsAt, endsAt: at("03:00", 1) }, // closed later
      { startsAt: at("16:00"), endsAt: at("00:00", 1) }, // shorter at both ends
      { startsAt: at("10:00"), endsAt: at("03:00", 1) }, // longer at both ends
      { startsAt: at("15:00", 7), endsAt: at("01:00", 8) }, // a week on, an hour shorter
      { startsAt: at("12:00"), endsAt: at("22:00") }, // two hours earlier, three shorter
    ];
    for (const changed of changes) {
      for (const planned of everyone) {
        const there = plannedAfterMove(WEDDING, changed, planned);
        const back = plannedAfterMove(changed, WEDDING, there);
        expect([iso(back.arrivesAt), iso(back.leavesBy)]).toEqual(unmoved(planned));
      }
    }
  });

  it("reads a move and a change of length made together as the move both edges make, and nothing more", () => {
    // A week later, starting an hour later still: the move is the week.
    const weekOn: BookingTimes = { startsAt: at("15:00", 7), endsAt: at("01:00", 8) };
    expect(after(weekOn, florist)).toEqual([iso(at("11:00", 7)), iso(at("13:00", 7))]);
    expect(after(weekOn, band)).toEqual([iso(at("19:00", 7)), iso(at("00:30", 8))]);
    expect(after(weekOn, collection)).toEqual([iso(at("01:30", 8)), null]);
    // Two hours earlier, ending three earlier: the move is two hours back.
    const earlierShorter: BookingTimes = { startsAt: at("12:00"), endsAt: at("22:00") };
    expect(after(earlierShorter, band)).toEqual([iso(at("17:00")), iso(at("22:30"))]);
    expect(after(earlierShorter, collection)).toEqual([iso(at("23:30")), null]);
    // Opened earlier and closed later: no move, so no one moves.
    const longer: BookingTimes = { startsAt: at("10:00"), endsAt: at("03:00", 1) };
    for (const planned of everyone) expect(after(longer, planned)).toEqual(unmoved(planned));
  });

  it("keeps the time agreed with an arrival a change of length leaves further off than a new one may be", () => {
    // A five-day exhibition from Thursday cut to its last day, Monday: the crew
    // due on Thursday keeps Thursday, further before the new start than a new
    // arrival may be. The office changes or removes them.
    const exhibition: BookingTimes = { startsAt: at("08:00", -2), endsAt: at("18:00", 2) };
    const lastDay: BookingTimes = { startsAt: at("08:00", 2), endsAt: at("18:00", 2) };
    const crew = visit(at("07:00", -2), at("10:00", -2));
    expect(after(lastDay, crew, exhibition)).toEqual(unmoved(crew));
    expect(crew.arrivesAt.getTime()).toBeLessThan(lastDay.startsAt.getTime() - SUPPLIER_ARRIVAL_LEAD_MS);
    // Cut to its first day: a crew due on the last day keeps it, past a day after the new end.
    const firstDay: BookingTimes = { startsAt: at("08:00", -2), endsAt: at("18:00", -2) };
    const lastCrew = visit(at("17:00", 2));
    expect(after(firstDay, lastCrew, exhibition)).toEqual(unmoved(lastCrew));
    expect(lastCrew.arrivesAt.getTime()).toBeGreaterThan(firstDay.endsAt.getTime() + SUPPLIER_ARRIVAL_AFTER_MS);
  });

  it("changes nothing when the booking's times do not change", () => {
    for (const planned of everyone) expect(after(WEDDING, planned)).toEqual(unmoved(planned));
  });
});

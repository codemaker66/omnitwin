import { describe, expect, it } from "vitest";
import { SUPPLIER_ARRIVAL_LEAD_MS } from "@omnitwin/types";
import { plannedAfterMove, SUPPLIER_ARRIVAL_AFTER_MS, type BookingTimes, type PlannedVisit } from "../services/supplier-arrivals.js";

// ---------------------------------------------------------------------------
// Where a supplier's planned times go when their booking's times change
// (T-692, review SS1, ruled 7 December 2026): a booking moved carries every
// arrival with it, by the move both its edges make; a change of its length
// moves no one, so undoing one puts everyone back exactly. A wedding on
// Saturday 14 November 2026 from 14:00 to 01:00 (UTC, as the venue's clock
// reads November). And a booking running through the night the clocks
// change, moved whole by its times on the venue's clock (review KU3).
// ---------------------------------------------------------------------------

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TZ = "Europe/London";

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
  const moved = plannedAfterMove(from, to, planned, TZ);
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
        const there = plannedAfterMove(WEDDING, changed, planned, TZ);
        const back = plannedAfterMove(changed, WEDDING, there, TZ);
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

describe("plannedAfterMove across a change of the clocks", () => {
  // The clocks go back at 01:00 UTC on Sunday 25 October 2026, and forward at
  // 01:00 UTC on Sunday 28 March 2027. Instants in UTC; the clock's reading beside.
  const utc = (instant: string): Date => new Date(`${instant}:00.000Z`);
  /** Saturday 24 October, 14:00 BST, to Sunday 25 October, 01:30 GMT: through the night the clocks go back. */
  const AUTUMN: BookingTimes = { startsAt: utc("2026-10-24T13:00"), endsAt: utc("2026-10-25T01:30") };
  /** The same times on the clock a week later, both GMT: Saturday 31 October 14:00 to Sunday 1 November 01:30. */
  const AUTUMN_WEEK_ON: BookingTimes = { startsAt: utc("2026-10-31T14:00"), endsAt: utc("2026-11-01T01:30") };
  const autumnFlorist = visit(utc("2026-10-24T10:00"), utc("2026-10-24T12:00")); // 11:00 to 13:00 BST
  const autumnBand = visit(utc("2026-10-24T18:00"), utc("2026-10-24T23:30")); // 19:00 BST to 00:30 BST
  const autumnCollection = visit(utc("2026-10-25T02:30")); // 02:30 GMT, after the clocks went back
  /** Saturday 27 March 2027, 14:00 GMT, to Sunday 28 March, 03:00 BST: through the night the clocks go forward. */
  const SPRING: BookingTimes = { startsAt: utc("2027-03-27T14:00"), endsAt: utc("2027-03-28T02:00") };
  /** The same times on the clock a week later, both BST. */
  const SPRING_WEEK_ON: BookingTimes = { startsAt: utc("2027-04-03T13:00"), endsAt: utc("2027-04-04T02:00") };
  const springFlorist = visit(utc("2027-03-27T11:00")); // 11:00 GMT
  const springCollection = visit(utc("2027-03-28T03:00")); // 04:00 BST, after the clocks went forward

  it("carries a booking through the night the clocks go back, moved by its times on the clock, by the start's move: everyone due before the change keeps their time on the clock", () => {
    // The start moves 169 hours, the end 168: read in instants, a move and an
    // hour's change of length; on the venue's clock, the same times a week on.
    expect(after(AUTUMN_WEEK_ON, autumnFlorist, AUTUMN)).toEqual([iso(utc("2026-10-31T11:00")), iso(utc("2026-10-31T13:00"))]);
    expect(after(AUTUMN_WEEK_ON, autumnBand, AUTUMN)).toEqual([iso(utc("2026-10-31T19:00")), iso(utc("2026-11-01T00:30"))]);
    // One move for everyone: the collection, due after the clocks changed
    // that night, keeps its place beside the start and reads an hour later.
    expect(after(AUTUMN_WEEK_ON, autumnCollection, AUTUMN)).toEqual([iso(utc("2026-11-01T03:30")), null]);
    // Moved back by its times, everyone is where they were.
    for (const planned of [autumnFlorist, autumnBand, autumnCollection]) {
      const there = plannedAfterMove(AUTUMN, AUTUMN_WEEK_ON, planned, TZ);
      expect(after(AUTUMN, there, AUTUMN_WEEK_ON)).toEqual(unmoved(planned));
    }
  });

  it("carries a booking through the night the clocks go forward, moved by its times on the clock, by the start's move, and back exactly", () => {
    // The start moves 167 hours, the end 168.
    expect(after(SPRING_WEEK_ON, springFlorist, SPRING)).toEqual([iso(utc("2027-04-03T10:00")), null]); // 11:00 BST
    expect(after(SPRING_WEEK_ON, springCollection, SPRING)).toEqual([iso(utc("2027-04-04T02:00")), null]); // 03:00 BST, an hour earlier on the clock
    for (const planned of [springFlorist, springCollection]) {
      const there = plannedAfterMove(SPRING, SPRING_WEEK_ON, planned, TZ);
      expect(after(SPRING, there, SPRING_WEEK_ON)).toEqual(unmoved(planned));
    }
  });

  it("carries a booking dragged across the change, its length in hours kept, by that drag, and reads a change of length on the change night as one", () => {
    // Dragged a week on: both edges 168 hours, so everyone 168 hours.
    const dragged: BookingTimes = { startsAt: utc("2026-10-31T13:00"), endsAt: utc("2026-11-01T01:30") };
    expect(after(dragged, autumnFlorist, AUTUMN)).toEqual([iso(utc("2026-10-31T10:00")), iso(utc("2026-10-31T12:00"))]);
    // The end put back from 00:30 BST to 01:30 GMT: an hour on the clock, two
    // in instants, the start unchanged. A change of length: no one moves.
    const evening: BookingTimes = { startsAt: AUTUMN.startsAt, endsAt: utc("2026-10-24T23:30") };
    for (const planned of [autumnFlorist, autumnBand, autumnCollection]) expect(after(AUTUMN, planned, evening)).toEqual(unmoved(planned));
  });

  it("puts every supplier back exactly when edits around both changes of the clocks are undone, newest first", () => {
    // A fixed sequence of pseudo-random edits, so a failure can be replayed.
    // Multiplied in 32 bits (a plain product passes 2^53 and loses its low
    // bits), and read from the high bits, which a power-of-two modulus leaves
    // well mixed.
    let seed = 20261207;
    const next = (count: number): number => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
      return (seed >>> 16) % count;
    };
    // Edge changes that meet the clocks: an hour, a day, a week and a week
    // an hour either way, each way, or none.
    const steps = [0, HOUR, -HOUR, DAY, -DAY, 167 * HOUR, -167 * HOUR, 168 * HOUR, -168 * HOUR, 169 * HOUR, -169 * HOUR];
    // What the runs covered, so a generator that stops exploring fails here.
    const runLengths = new Map<number, number>();
    const offsets = new Set<number>();
    let hourApart = 0;
    for (const booking of [AUTUMN, SPRING]) {
      for (let run = 0; run < 2_000; run += 1) {
        const edits: BookingTimes[] = [booking];
        const count = 1 + next(8);
        while (edits.length <= count) {
          const last = edits[edits.length - 1] ?? booking;
          const startStep = steps[next(steps.length)] ?? 0;
          const endStep = steps[next(steps.length)] ?? 0;
          const changed = { startsAt: new Date(last.startsAt.getTime() + startStep), endsAt: new Date(last.endsAt.getTime() + endStep) };
          if (changed.endsAt.getTime() <= changed.startsAt.getTime()) continue;
          edits.push(changed);
          // The edits the clock rule reads: both edges the same way, an hour apart.
          if (Math.sign(startStep) === Math.sign(endStep) && Math.abs(startStep - endStep) === HOUR) hourApart += 1;
        }
        runLengths.set(count, (runLengths.get(count) ?? 0) + 1);
        const offset = next(16);
        offsets.add(offset);
        const planned = visit(new Date(booking.startsAt.getTime() - 3 * HOUR + offset * HOUR));
        let moved = planned;
        for (let index = 1; index < edits.length; index += 1) moved = plannedAfterMove(edits[index - 1] ?? booking, edits[index] ?? booking, moved, TZ);
        for (let index = edits.length - 1; index > 0; index -= 1) moved = plannedAfterMove(edits[index] ?? booking, edits[index - 1] ?? booking, moved, TZ);
        expect(iso(moved.arrivesAt)).toBe(iso(planned.arrivesAt));
      }
    }
    // Every run length from one edit to eight, each in at least a twentieth
    // of its share; arrivals at every offset; and many edits an hour apart.
    for (let length = 1; length <= 8; length += 1) expect(runLengths.get(length) ?? 0, `runs of ${String(length)}`).toBeGreaterThan(4_000 / 8 / 20);
    expect(offsets.size).toBe(16);
    expect(hourApart).toBeGreaterThan(500);
  });
});

import { describe, expect, it } from "vitest";
import { DECISION_APPROVER_ROLES } from "@omnitwin/types";
import { DIARY_WRITE_ROLES, type BookingRow } from "../services/booking-mutations.js";
import { detectCalendarConflicts, type ConflictPhaseInput } from "../services/calendar-conflicts.js";
import { carriedPhases, clip, moveConsequences, phasesMovedBy, type Neighbourhood } from "../services/decisions.js";
import { carriedPhaseAfter, phaseMovesWithBooking, type CarriedPhase } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// The prepared decision's pure parts (goal 09 M1). Its behaviour on the
// Diary's real tables is in decisions-postgres.test.ts.
// ---------------------------------------------------------------------------

describe("who approves a time move", () => {
  // Release review, 27 October 2026: an approver the Diary will not let write
  // would see every approval end as a failure for good (FORBIDDEN).
  it("is exactly who may write the Diary", () => {
    expect([...DECISION_APPROVER_ROLES.booking_time_move].sort()).toEqual([...DIARY_WRITE_ROLES].sort());
  });
});

describe("a decision's sentence, cut to length", () => {
  it("keeps a short sentence as it is, and cuts a long one with an ellipsis", () => {
    expect(clip("Move the booking.")).toBe("Move the booking.");
    expect(clip("a".repeat(600))).toBe(`${"a".repeat(499)}\u2026`);
    expect(clip("a".repeat(600))).toHaveLength(500);
  });

  // Release review: a sentence cut through a character outside the basic
  // plane left half of it, which PostgreSQL refused as JSON.
  it("never cuts a character in half", () => {
    const cut = clip(`${"a".repeat(498)}\u{1F37E}tail`);
    expect(cut).toBe(`${"a".repeat(498)}\u2026`);
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/u.test(cut)).toBe(false);
  });
});

describe("the event phases a booking's move carries", () => {
  // Release review: the decision moved only the phases inside the booking,
  // while the Diary moves the event's phases in that room from a day before
  // the booking until it ends, set-up included.
  const room = "room";
  const at = (hours: number): Date => new Date(Date.UTC(2030, 2, 10, hours));
  const move = { bookingId: "wedding", eventId: "event", from: { spaceId: room, startsAt: at(14), endsAt: at(18) } };
  const phase = (startsAt: Date | null, spaceId: string | null = room, eventId = "event") => ({ eventId, spaceId, startsAt });

  it("carries a set-up before the booking and a phase running past its end", () => {
    expect(phaseMovesWithBooking(phase(at(12)), move, [])).toBe(true);
    expect(phaseMovesWithBooking(phase(at(17)), move, [])).toBe(true);
    expect(phaseMovesWithBooking(phase(new Date(Date.UTC(2030, 2, 9, 15))), move, [])).toBe(true);
  });

  it("leaves a phase from more than a day before, from the booking's end on, in another room, of another event, or untimed", () => {
    expect(phaseMovesWithBooking(phase(new Date(Date.UTC(2030, 2, 9, 13))), move, [])).toBe(false);
    expect(phaseMovesWithBooking(phase(at(18)), move, [])).toBe(false);
    expect(phaseMovesWithBooking(phase(at(15), "other room"), move, [])).toBe(false);
    expect(phaseMovesWithBooking(phase(at(15), room, "other event"), move, [])).toBe(false);
    expect(phaseMovesWithBooking(phase(null), move, [])).toBe(false);
  });

  it("leaves a phase inside another live booking of the same event in the room, which it belongs to", () => {
    const dayBefore = { id: "rehearsal", eventId: "event", spaceId: room, startsAt: new Date(Date.UTC(2030, 2, 9, 16)), endsAt: new Date(Date.UTC(2030, 2, 9, 19)) };
    expect(phaseMovesWithBooking(phase(new Date(Date.UTC(2030, 2, 9, 17))), move, [dayBefore])).toBe(false);
    expect(phaseMovesWithBooking(phase(new Date(Date.UTC(2030, 2, 9, 17))), move, [{ ...dayBefore, eventId: "other event" }])).toBe(true);
  });
});

describe("where a change of a booking's times puts its phases", () => {
  // A booking's start is the start of its hire, set-up included (ruled 5
  // December 2026): its phases follow it moved whole, by its suppliers' rule,
  // and a change of its length moves none of them, its arrival among them; the
  // room's Setup that began at its start keeps opening with the hire, whatever
  // its length, and keeps its end, unless the new start passes that end.
  const LONDON = "Europe/London";
  const at = (iso: string): Date => new Date(iso);
  // A wedding booked 09:00 to 02:00, its Setup from 09:00 for four hours and its ceremony and reception from 13:00.
  const hire = { startsAt: at("2030-03-09T09:00:00.000Z"), endsAt: at("2030-03-10T02:00:00.000Z") };
  const setup: CarriedPhase = { templateKey: null, name: "Setup", startsAt: at("2030-03-09T09:00:00.000Z"), durationMinutes: 240 };
  const ceremony: CarriedPhase = { templateKey: null, name: "Ceremony & reception", startsAt: at("2030-03-09T13:00:00.000Z"), durationMinutes: 690 };
  const placed = (phase: CarriedPhase, to: { startsAt: Date; endsAt: Date }, from = hire): [string, number] => {
    const next = carriedPhaseAfter(phase, from, to, LONDON);
    return [next.startsAt.toISOString(), next.durationMinutes];
  };
  /** The change and its reverse put the phase back exactly. */
  const undone = (phase: CarriedPhase, to: { startsAt: Date; endsAt: Date }, from = hire): [string, number] => {
    const next = carriedPhaseAfter(phase, from, to, LONDON);
    return placed({ ...phase, ...next }, from, to);
  };
  const as = (phase: CarriedPhase): [string, number] => [phase.startsAt.toISOString(), phase.durationMinutes];

  it("moves every phase with a booking moved whole", () => {
    const week = { startsAt: at("2030-03-16T09:00:00.000Z"), endsAt: at("2030-03-17T02:00:00.000Z") };
    expect([placed(setup, week), placed(ceremony, week)]).toEqual([["2030-03-16T09:00:00.000Z", 240], ["2030-03-16T13:00:00.000Z", 690]]);
    expect([undone(setup, week), undone(ceremony, week)]).toEqual([as(setup), as(ceremony)]);
  });

  it("moves none with a change of length: the Setup takes a new start and keeps its end", () => {
    const later = { startsAt: at("2030-03-09T10:00:00.000Z"), endsAt: hire.endsAt };
    const earlier = { startsAt: at("2030-03-09T08:00:00.000Z"), endsAt: hire.endsAt };
    const longer = { startsAt: hire.startsAt, endsAt: at("2030-03-10T03:00:00.000Z") };
    expect([placed(setup, later), placed(ceremony, later)]).toEqual([["2030-03-09T10:00:00.000Z", 180], as(ceremony)]);
    expect([placed(setup, earlier), placed(ceremony, earlier)]).toEqual([["2030-03-09T08:00:00.000Z", 300], as(ceremony)]);
    expect([placed(setup, longer), placed(ceremony, longer)]).toEqual([as(setup), as(ceremony)]);
    for (const to of [later, earlier, longer]) expect([undone(setup, to), undone(ceremony, to)]).toEqual([as(setup), as(ceremony)]);
  });

  it("leaves the Setup no length at a new start at its end, and where it stood at one past it", () => {
    const atItsEnd = { startsAt: at("2030-03-09T13:00:00.000Z"), endsAt: hire.endsAt };
    const pastItsEnd = { startsAt: at("2030-03-09T14:00:00.000Z"), endsAt: hire.endsAt };
    expect(placed(setup, atItsEnd)).toEqual(["2030-03-09T13:00:00.000Z", 0]);
    expect(placed(setup, pastItsEnd)).toEqual(as(setup));
    expect(undone(setup, pastItsEnd)).toEqual(as(setup));
    // Left no length, it still began at the hire's start: the start going back opens it again.
    expect(undone(setup, atItsEnd)).toEqual(as(setup));
  });

  it("opens the ribbon's own hour of Setup with the hire too, so a start moved either way never leaves it before the hire", () => {
    // A dinner booked 19:00 to 23:00 with the ribbon's default Setup 19:00 to 20:00.
    const dinner = { startsAt: at("2030-03-09T19:00:00.000Z"), endsAt: at("2030-03-09T23:00:00.000Z") };
    const ribbonSetup: CarriedPhase = { templateKey: null, name: "Setup", startsAt: dinner.startsAt, durationMinutes: 60 };
    // The office pulls the start to 17:30 for set-up: the Setup opens at 17:30 and still ends at 20:00.
    const earlier = { startsAt: at("2030-03-09T17:30:00.000Z"), endsAt: dinner.endsAt };
    expect(placed(ribbonSetup, earlier, dinner)).toEqual(["2030-03-09T17:30:00.000Z", 150]);
    // A start half an hour later takes the Setup along: 19:30 to 20:00, inside the hire, not left at 19:00 before it.
    const later = { startsAt: at("2030-03-09T19:30:00.000Z"), endsAt: dinner.endsAt };
    expect(placed(ribbonSetup, later, dinner)).toEqual(["2030-03-09T19:30:00.000Z", 30]);
    for (const to of [earlier, later]) expect(undone(ribbonSetup, to, dinner)).toEqual(as(ribbonSetup));
  });

  it("opens again a chosen Setup that a later start shrank to an hour or less, so the start going back restores it", () => {
    // Chosen as 09:00 to 10:30; the start moves to 09:45 and back.
    const chosen: CarriedPhase = { ...setup, durationMinutes: 90 };
    const later = { startsAt: at("2030-03-09T09:45:00.000Z"), endsAt: hire.endsAt };
    expect(placed(chosen, later)).toEqual(["2030-03-09T09:45:00.000Z", 45]);
    expect(undone(chosen, later)).toEqual(as(chosen));
  });

  it("moves by the part both edges share when they change by different amounts", () => {
    // Start two hours later and end one: moved an hour, and the Setup opens with the new start.
    const apart = { startsAt: at("2030-03-09T11:00:00.000Z"), endsAt: at("2030-03-10T03:00:00.000Z") };
    expect([placed(setup, apart), placed(ceremony, apart)]).toEqual([["2030-03-09T11:00:00.000Z", 180], ["2030-03-09T14:00:00.000Z", 690]]);
    // Start two hours earlier and end one: moved an hour earlier, and the Setup still opens with the start.
    const back = { startsAt: at("2030-03-09T07:00:00.000Z"), endsAt: at("2030-03-10T01:00:00.000Z") };
    expect([placed(setup, back), placed(ceremony, back)]).toEqual([["2030-03-09T07:00:00.000Z", 300], ["2030-03-09T12:00:00.000Z", 690]]);
    // Start and end the opposite ways: no move.
    const wider = { startsAt: at("2030-03-09T08:00:00.000Z"), endsAt: at("2030-03-10T03:00:00.000Z") };
    expect(placed(ceremony, wider)).toEqual(as(ceremony));
    for (const to of [apart, back, wider]) expect([undone(setup, to), undone(ceremony, to)]).toEqual([as(setup), as(ceremony)]);
  });

  it("keeps an arrival at the start, a Setup the office keyed otherwise and one that began later where the move puts them", () => {
    const earlier = { startsAt: at("2030-03-09T07:30:00.000Z"), endsAt: hire.endsAt };
    const arrival: CarriedPhase = { templateKey: "arrival", name: "Arrival", startsAt: hire.startsAt, durationMinutes: 30 };
    const keyed: CarriedPhase = { templateKey: "room-flip", name: "Setup", startsAt: hire.startsAt, durationMinutes: 240 };
    const laterSetup: CarriedPhase = { ...setup, startsAt: at("2030-03-09T09:30:00.000Z") };
    expect([placed(arrival, earlier), placed(keyed, earlier), placed(laterSetup, earlier)]).toEqual([as(arrival), as(keyed), as(laterSetup)]);
  });

  it("keeps a phase's place on the clock when a booking through the night the clocks go back is moved whole a week on", () => {
    // Saturday 24 October 2026 20:00 BST to Sunday 04:00 GMT, moved to Saturday 31 October 20:00 to Sunday 04:00 GMT.
    const night = { startsAt: at("2026-10-24T19:00:00.000Z"), endsAt: at("2026-10-25T04:00:00.000Z") };
    const weekOn = { startsAt: at("2026-10-31T20:00:00.000Z"), endsAt: at("2026-11-01T04:00:00.000Z") };
    const nightSetup: CarriedPhase = { templateKey: null, name: "Setup", startsAt: night.startsAt, durationMinutes: 120 };
    const supper: CarriedPhase = { templateKey: null, name: "Supper", startsAt: at("2026-10-24T22:00:00.000Z"), durationMinutes: 60 };
    // 20:00 and 23:00 on the clock before; 20:00 and 23:00 on the clock after.
    expect([placed(nightSetup, weekOn, night), placed(supper, weekOn, night)])
      .toEqual([["2026-10-31T20:00:00.000Z", 120], ["2026-10-31T23:00:00.000Z", 60]]);
    expect([undone(nightSetup, weekOn, night), undone(supper, weekOn, night)]).toEqual([as(nightSetup), as(supper)]);
  });

  it("holds three rules over generated sequences of edits around both clock changes", () => {
    // A small seeded generator, so a failing sequence can be found again by its number.
    let state = 20261216;
    const random = (): number => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(list: readonly T[]): T => {
      const item = list[Math.floor(random() * list.length)];
      if (item === undefined) throw new Error("nothing to pick from");
      return item;
    };
    const QUARTER = 15 * 60_000;
    const quarters = (from: number, to: number): number => Math.round(from + random() * (to - from)) * QUARTER;
    const bases = ["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31", "2030-07-13"].map((date) => Date.parse(`${date}T00:00:00.000Z`));
    const kinds = ["whole", "start", "end", "both", "room"] as const;
    let edits = 0;
    let opened = 0;
    let restored = 0;
    for (let sequence = 0; sequence < 300; sequence += 1) {
      const startMs = pick(bases) + quarters(-96, 96);
      let booking = { startsAt: new Date(startMs), endsAt: new Date(startMs + quarters(8, 120)) };
      // Setups of every length, some from the booking's start and some not, and another phase beside them.
      let phases: CarriedPhase[] = Array.from({ length: 1 + Math.floor(random() * 3) }, (): CarriedPhase => ({
        templateKey: null, name: "Setup",
        startsAt: random() < 0.6 ? booking.startsAt : new Date(booking.startsAt.getTime() + quarters(-40, 40)),
        durationMinutes: pick([0, 15, 45, 60, 61, 90, 120, 240, Math.floor(random() * 20) * 15]),
      }));
      phases.push({ templateKey: null, name: "Dinner", startsAt: new Date(booking.startsAt.getTime() + quarters(0, 40)), durationMinutes: 90 });
      for (let step = 0; step < 8; step += 1) {
        const kind = pick(kinds);
        const s0 = booking.startsAt.getTime();
        const e0 = booking.endsAt.getTime();
        const whole = quarters(-200, 200);
        const [s1, e1]: readonly [number, number] = kind === "whole" ? [s0 + whole, e0 + whole]
          : kind === "start" ? [s0 + quarters(-24, 24), e0]
            : kind === "end" ? [s0, e0 + quarters(-24, 24)]
              : kind === "both" ? [s0 + quarters(-24, 24), e0 + quarters(-24, 24)]
                : [s0, e0];
        if (e1 - s1 < QUARTER) continue;
        const to = { startsAt: new Date(s1), endsAt: new Date(e1) };
        const label = `sequence ${String(sequence)}, step ${String(step)}, ${kind}: ${JSON.stringify({ booking, to, phases })}`;
        const next = phases.map((phase): CarriedPhase => ({ ...phase, ...carriedPhaseAfter(phase, booking, to, LONDON) }));
        const back = next.map((phase): CarriedPhase => ({ ...phase, ...carriedPhaseAfter(phase, to, booking, LONDON) }));
        phases.forEach((before, index) => {
          const after = next[index];
          const reversed = back[index];
          if (after === undefined || reversed === undefined || before.name !== "Setup") return;
          const endOf = (phase: CarriedPhase): number => phase.startsAt.getTime() + phase.durationMinutes * 60_000;
          // 1. A Setup that began at the hire's start, whatever its length, begins at the new start after an edit of the
          //    start alone, unless the new start is past its end.
          if (kind === "start" && before.startsAt.getTime() === s0 && s1 <= endOf(before)) {
            expect(after.startsAt.getTime(), label).toBe(s1);
            opened += 1;
          }
          // 2. An edit of an edge alone, or of the room, never moves a Setup's end.
          if (kind === "start" || kind === "end" || kind === "room") expect(endOf(after), label).toBe(endOf(before));
          // 3. Reversed, the edit restores every Setup, unless it set one on the hire's new start from elsewhere: that
          //    one is then the hire's own Setup by every mark it has, and opens with the hire.
          const landedOnTheStart = before.startsAt.getTime() !== s0 && after.startsAt.getTime() === s1;
          if (!landedOnTheStart) {
            expect([reversed.startsAt.toISOString(), reversed.durationMinutes], label).toEqual([before.startsAt.toISOString(), before.durationMinutes]);
            restored += 1;
          }
        });
        booking = to;
        phases = next;
        edits += 1;
      }
    }
    // The generator reaches every rule often enough to mean something.
    expect(edits).toBeGreaterThan(1500);
    expect(opened).toBeGreaterThan(100);
    expect(restored).toBeGreaterThan(500);
  });
});

// A move's consequences, from the Diary's own conflict engine, on rooms built
// here. Their PostgreSQL reading is in decisions-postgres.test.ts.
const ROOM = "room";
const day = (date: number, hours: number, minutes = 0): Date => new Date(Date.UTC(2030, 2, date, hours, minutes));

function bookingRow(id: string, eventId: string | null, startsAt: Date, endsAt: Date): BookingRow {
  return {
    id, venueId: "venue", spaceId: ROOM, eventId, kind: "ink", status: "active", title: id, eventType: null, startsAt, endsAt,
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null,
    notes: null, createdBy: null, createdAt: startsAt, updatedAt: startsAt, deletedAt: null, enquiryId: null, fixtureSource: null,
    lostReason: null,
  };
}

function timedPhase(id: string, eventId: string, startsAt: Date, endsAt: Date): ConflictPhaseInput {
  return { id, spaceId: ROOM, eventId, eventName: eventId, name: "Set-up", eventType: null, startsAt, endsAt };
}

function held(bookings: readonly BookingRow[], phases: readonly ConflictPhaseInput[], minutes: number): Neighbourhood {
  return { bookings, phases, endedEventPhases: [], rules: [{ spaceId: ROOM, eventType: null, name: "Room turnaround", minutes, isActive: true }], timeZone: "Europe/London" };
}

/** The turnarounds the Diary's conflict view shows for a room, as "before>after minutes". */
function diary(world: Neighbourhood): string[] {
  return detectCalendarConflicts({ bookings: world.bookings, phases: world.phases, turnaroundRules: world.rules, timeZone: world.timeZone }).conflicts
    .filter((conflict) => conflict.type === "insufficient_turnaround")
    .map((conflict) => `${conflict.entryIds.join(">")} ${/^Only (\d+) minutes/u.exec(conflict.explanation)?.[1] ?? "?"}`);
}

describe("a decision moves the phases where the Diary puts them", () => {
  it("leaves a set-up where it is when only the booking's start moves, so breakfast keeps its gap", () => {
    // Breakfast 08:00 to 10:00; the wedding 14:00 to 18:00 with its set-up from 12:00. The office asks to start at 12:00.
    const breakfast = bookingRow("breakfast", "breakfast-event", day(10, 8), day(10, 10));
    const wedding = bookingRow("wedding", "wedding-event", day(10, 14), day(10, 18));
    const setUp = timedPhase("set-up", "wedding-event", day(10, 12), day(10, 14));
    const world = held([breakfast, wedding], [setUp], 60);
    const to = { startsAt: day(10, 12), endsAt: day(10, 18) };
    // Carried by the booking, and put nowhere else: the hour after breakfast stays two.
    expect(carriedPhases(world, wedding).map((phase) => phase.id)).toEqual(["set-up"]);
    expect(phasesMovedBy(world, wedding, to, carriedPhases(world, wedding))).toEqual([]);
    expect(moveConsequences(world, wedding, to)).toEqual([]);
    // Moved whole two hours earlier, the set-up goes too, and meets breakfast's end.
    const whole = { startsAt: day(10, 12), endsAt: day(10, 16) };
    expect(phasesMovedBy(world, wedding, whole, carriedPhases(world, wedding)).map((phase) => phase.id)).toEqual(["set-up"]);
    expect(moveConsequences(world, wedding, whole).map((consequence) => consequence.kind)).toEqual(["insufficient_turnaround"]);
  });

  it("opens the room's Setup with a new start, keeping its end", () => {
    const wedding = bookingRow("wedding", "wedding-event", day(10, 14), day(10, 18));
    const setup = { ...timedPhase("setup", "wedding-event", day(10, 14), day(10, 16)), name: "Setup", templateKey: null };
    const world = held([wedding], [setup], 60);
    const moved = phasesMovedBy(world, wedding, { startsAt: day(10, 12), endsAt: day(10, 18) }, carriedPhases(world, wedding));
    expect(moved.map((phase) => phase.id)).toEqual(["setup"]);
  });
});

describe("a move beside its own event's other pieces (T-695 review of #400, Y1)", () => {
  // The decision weighs the moved booking's block apart from the rest of its
  // event. The engine's rule that an event's set stayed in the room must still
  // see those pieces as the event's, or the block is measured from a client
  // who left before the event's own piece arrived, which the Diary never does.
  it("lists no turnaround when the move lands on a later phase of its own event that the room already holds", () => {
    const lunch = bookingRow("lunch", "lunch-event", day(12, 12, 30), day(12, 13, 30));
    const ceremony = bookingRow("ceremony", "wedding", day(12, 10), day(12, 12));
    const setUp = timedPhase("set-up", "wedding", day(12, 14), day(12, 16));
    const before = held([lunch, ceremony], [setUp], 120);
    expect(moveConsequences(before, ceremony, { startsAt: day(12, 14, 30), endsAt: day(12, 16, 30) })).toEqual([]);
    // The Diary has the wedding 30 minutes after lunch before the move and after it.
    expect(diary(before)).toEqual(["ceremony>lunch 30", "lunch>set-up 30"]);
    expect(diary(held([lunch, { ...ceremony, startsAt: day(12, 14, 30), endsAt: day(12, 16, 30) }], [setUp], 120))).toEqual(["lunch>ceremony 30"]);
  });

  it("lists no turnaround when the move lands on its ceremony and the room flip that belongs to it", () => {
    const lunch = bookingRow("lunch", "lunch-event", day(10, 10), day(10, 12));
    const ceremony = bookingRow("ceremony", "wedding", day(10, 12, 30), day(10, 13, 30));
    // The flip starts inside the ceremony, so it is the ceremony's and stays with it.
    const flip = timedPhase("flip", "wedding", day(10, 13, 15), day(10, 15));
    const reception = bookingRow("reception", "wedding", day(10, 16), day(10, 20));
    const before = held([lunch, ceremony, reception], [flip], 120);
    expect(moveConsequences(before, reception, { startsAt: day(10, 13, 45), endsAt: day(10, 17, 45) })).toEqual([]);
    expect(diary(before)).toEqual(["lunch>reception 30"]);
    expect(diary(held([lunch, ceremony, { ...reception, startsAt: day(10, 13, 45), endsAt: day(10, 17, 45) }], [flip], 120))).toEqual(["lunch>reception 30"]);
  });

  it("lists no turnaround when a set-up the move carries lands inside the event's other booking", () => {
    const lunch = bookingRow("lunch", "lunch-event", day(10, 9, 30), day(10, 13, 15));
    const dinner = bookingRow("dinner", "conference", day(10, 15), day(10, 19));
    // The breakfast's set-up the evening before moves with it, into the dinner.
    const setUp = timedPhase("set-up", "conference", day(10, 19, 15), day(10, 20, 30));
    const breakfast = bookingRow("breakfast", "conference", day(11, 10), day(11, 10, 45));
    const before = held([lunch, dinner, breakfast], [setUp], 180);
    expect(moveConsequences(before, breakfast, { startsAt: day(11, 6, 45), endsAt: day(11, 7, 30) })).toEqual([]);
    const after = held([lunch, dinner, { ...breakfast, startsAt: day(11, 6, 45), endsAt: day(11, 7, 30) }],
      [{ ...setUp, startsAt: day(10, 16), endsAt: day(10, 17, 15) }], 180);
    expect([diary(before), diary(after)]).toEqual([["lunch>dinner 105"], ["lunch>dinner 105"]]);
  });

  it("lists no turnaround when the move lands on its own event's set-up that began before lunch left", () => {
    const lunch = bookingRow("lunch", "lunch-event", day(12, 10), day(12, 12));
    const ceremony = bookingRow("ceremony", "wedding", day(12, 8), day(12, 9));
    // The reception's set-up begins while lunch is still in the room, after the ceremony, so it stays where it is.
    const setUp = timedPhase("set-up", "wedding", day(12, 11), day(12, 15));
    const before = held([lunch, ceremony], [setUp], 120);
    expect(moveConsequences(before, ceremony, { startsAt: day(12, 13), endsAt: day(12, 16) })).toEqual([]);
    // The Diary holds the set-up and the moved ceremony as one stay, which lunch overlaps.
    expect(diary(before)).toEqual(["ceremony>lunch 60"]);
    expect(diary(held([lunch, { ...ceremony, startsAt: day(12, 13), endsAt: day(12, 16) }], [setUp], 120))).toEqual([]);
  });
});

describe("a turnaround the move makes longer, under another name (T-695 review of #400, Y2)", () => {
  // The engine holds an event's pieces as one stay or several, by the
  // venue's days and by who is between them, and names each stay by its last
  // booking. A move can change both, so the decision reads an arrival by the
  // piece that comes into the room first.
  it("lists nothing when a set-up the evening before moves past midnight and joins the wedding's day", () => {
    const dinner = bookingRow("dinner", "dinner-event", day(9, 18), day(9, 21, 30));
    const wedding = bookingRow("wedding", "wedding-event", day(10, 10), day(10, 16));
    const setUp = timedPhase("set-up", "wedding-event", day(9, 22), day(9, 23, 30));
    const before = held([dinner, wedding], [setUp], 120);
    // An hour later: 90 minutes after dinner, up from 30.
    expect(moveConsequences(before, wedding, { startsAt: day(10, 11), endsAt: day(10, 17) })).toEqual([]);
    expect(diary(before)).toEqual(["dinner>set-up 30"]);
    expect(diary(held([dinner, { ...wedding, startsAt: day(10, 11), endsAt: day(10, 17) }],
      [{ ...setUp, startsAt: day(9, 23), endsAt: day(10, 0, 30) }], 120))).toEqual(["dinner>wedding 90"]);
  });

  it("lists nothing when the move leaves from between another event's morning and afternoon, which become one stay", () => {
    const breakfast = bookingRow("breakfast", "breakfast-event", day(10, 7), day(10, 8, 30));
    const morning = bookingRow("morning", "conference", day(10, 9), day(10, 10));
    const press = bookingRow("press", "press-event", day(10, 11), day(10, 12));
    const afternoon = bookingRow("afternoon", "conference", day(10, 13), day(10, 14));
    const before = held([breakfast, morning, press, afternoon], [], 120);
    expect(moveConsequences(before, press, { startsAt: day(11, 11), endsAt: day(11, 12) })).toEqual([]);
    // The conference's 30 minutes after breakfast were there before the move.
    expect(diary(before)).toEqual(["breakfast>morning 30", "morning>press 60", "press>afternoon 60"]);
    expect(diary(held([breakfast, morning, { ...press, startsAt: day(11, 11), endsAt: day(11, 12) }, afternoon], [], 120)))
      .toEqual(["breakfast>afternoon 30"]);
  });

  it("still lists the wedding's own turnaround made short when its set-up the evening before already had one", () => {
    const dinner = bookingRow("dinner", "dinner-event", day(10, 16), day(10, 18, 30));
    const setUp = timedPhase("set-up", "wedding-event", day(10, 19), day(10, 21));
    const breakfast = bookingRow("breakfast", "breakfast-event", day(11, 7), day(11, 8, 30));
    const wedding = bookingRow("wedding", "wedding-event", day(11, 10), day(11, 16));
    const before = held([dinner, breakfast, wedding], [setUp], 60);
    const found = moveConsequences(before, wedding, { startsAt: day(11, 9), endsAt: day(11, 15) });
    expect(found).toHaveLength(1);
    expect(found[0]?.summary).toMatch(/^Only 30 minutes next to the room's use \(Mon, 11 Mar 2030, 07:00 .*\); the turnaround guideline is 60 minutes\.$/u);
    expect(diary(before)).toEqual(["dinner>set-up 30"]);
  });
});

describe("what a consequence concerns (T-695 review of #400, Y5)", () => {
  // The other bookings or phases it concerns: never the move's own set-up.
  it("names the lunch a carried set-up now follows, not the set-up", () => {
    const lunch = bookingRow("lunch", "lunch-event", day(9, 11), day(9, 13));
    const wedding = bookingRow("wedding", "wedding-event", day(10, 14), day(10, 18));
    const setUp = timedPhase("set-up", "wedding-event", day(9, 14), day(9, 15));
    const found = moveConsequences(held([lunch, wedding], [setUp], 60), wedding, { startsAt: day(10, 13), endsAt: day(10, 17) });
    expect(found.map((consequence) => [consequence.kind, consequence.concerns])).toEqual([["insufficient_turnaround", ["lunch"]]]);
  });
});

// The release lead's ruling of 15 November 2026 on the round above: three
// shapes are kept as they are and pinned here as they behave now, so that a
// later fix shows as a change to a test and not as a surprise.
describe("kept as they are for now (T-695 review of #400, the ruling of 15 November)", () => {
  // The departure side. A reception is moved to end at midnight. Its
  // clear-down starts at the booking's old end, so the move does not carry
  // it, and it runs to 00:45. A party arrives at 00:30: it already overlaps
  // the clear-down, before the move and after it, and no check reports a
  // phase that overlaps another client, so the Diary says nothing either
  // way. That silence is the defect, to follow up. The decision measures the
  // party from the moved booking's end and warns, which errs on the side of
  // caution: the true turnaround is less than nothing.
  it("warns of the next client from the moved booking's end while the event's own clear-down is still in the room", () => {
    const reception = bookingRow("reception", "wedding-event", day(10, 18), day(10, 22));
    const clearDown = timedPhase("clear-down", "wedding-event", day(10, 22), day(11, 0, 45));
    const party = bookingRow("party", "party-event", day(11, 0, 30), day(11, 3));
    const before = held([reception, party], [clearDown], 120);
    const to = { startsAt: day(10, 20), endsAt: day(11, 0) };
    const found = moveConsequences(before, reception, to);
    expect(found.map((consequence) => [consequence.kind, consequence.concerns])).toEqual([["insufficient_turnaround", ["party"]]]);
    expect(found[0]?.summary).toMatch(/^Only 30 minutes next to the room's use/u);
    expect(diary(before)).toEqual([]);
    expect(diary(held([{ ...reception, ...to }, party], [clearDown], 120))).toEqual([]);
  });

  // A known false caution (review finding YA2). The move begins at the same
  // instant as its event's own set-up, which the room already holds. The
  // Diary shows the same 30 minutes after lunch before the move and after
  // it, under another name; the decision lists it as new, in every id order.
  it("still warns when the move begins at the same instant as its event's own phase", () => {
    const lunch = bookingRow("lunch", "lunch-event", day(12, 12, 30), day(12, 13, 30));
    const ceremony = bookingRow("ceremony", "wedding", day(12, 10), day(12, 12));
    const setUp = timedPhase("set-up", "wedding", day(12, 14), day(12, 17));
    const before = held([lunch, ceremony], [setUp], 120);
    const to = { startsAt: day(12, 14), endsAt: day(12, 16) };
    const found = moveConsequences(before, ceremony, to);
    expect(found.map((consequence) => [consequence.kind, consequence.concerns])).toEqual([["insufficient_turnaround", ["lunch"]]]);
    expect(found[0]?.summary).toMatch(/^Only 30 minutes next to the room's use/u);
    expect(diary(before)).toEqual(["ceremony>lunch 30", "lunch>set-up 30"]);
    expect(diary(held([lunch, { ...ceremony, ...to }], [setUp], 120))).toEqual(["lunch>ceremony 30"]);
  });

  // A known false caution (review finding YB2, the mirror of the Y2 case
  // above). A wedding whose set-up is the evening before is moved to the
  // evening, so the set-up now follows the breakfast meeting by 45 minutes.
  // The Diary shows breakfast to wedding going from 30 minutes to 45, a
  // turnaround the move made longer; the decision lists the 45 as new.
  it("still lists as new a turnaround the Diary shows the move lengthening, when a carried set-up is what now follows", () => {
    const dinner = bookingRow("dinner", "dinner-event", day(9, 15), day(9, 19));
    const setUp = timedPhase("set-up", "wedding-event", day(9, 22), day(9, 23));
    const breakfast = bookingRow("breakfast", "breakfast-event", day(10, 7), day(10, 8));
    const wedding = bookingRow("wedding", "wedding-event", day(10, 8, 30), day(10, 12));
    const before = held([dinner, breakfast, wedding], [setUp], 120);
    const to = { startsAt: day(10, 19, 15), endsAt: day(10, 22, 45) };
    const found = moveConsequences(before, wedding, to);
    expect(found.map((consequence) => [consequence.kind, consequence.concerns])).toEqual([["insufficient_turnaround", ["breakfast"]]]);
    expect(found[0]?.summary).toMatch(/^Only 45 minutes next to the room's use/u);
    expect(diary(before)).toEqual(["breakfast>wedding 30"]);
  });
});

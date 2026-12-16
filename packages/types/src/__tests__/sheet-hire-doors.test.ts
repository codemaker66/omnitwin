import { describe, expect, it } from "vitest";
import type { HallkeeperSheetV2, Timing } from "../hallkeeper-v2.js";
import type { EventInstructions } from "../hallkeeper-instructions.js";
import { crowdedTradesHallDay } from "../crowded-day.js";
import {
  hireDoors,
  NO_TIME_TO_SET,
  readyByWords,
  setupFromWords,
  sheetClock,
  sheetRunningOrder,
  sheetTimes,
  type HireRoomPhase,
} from "../sheet-brief.js";

// A booking's start is the hire window, set-up included, and the sheet takes
// Guests in from the event's doors (the owner, 5 December 2026). hireDoors
// reads the doors the planner saved, as the When ribbon reads them, and the
// setup start that goes with them; without saved doors it answers null and
// the sheet reads the booking's start as guests in, as before.

const LONDON = "Europe/London";
const MINUTE = 60_000;

/** A phase from its start and length, as the API reads a stored row. */
function phase(name: string, startsAt: string, minutes: number, templateKey: string | null = null): HireRoomPhase {
  return { templateKey, name, startsAt, endsAt: new Date(Date.parse(startsAt) + minutes * MINUTE).toISOString() };
}

function timingOf(hire: { readonly startsAt: string; readonly endsAt: string }, phases: readonly HireRoomPhase[]): Timing {
  const doors = hireDoors(hire, phases);
  if (doors === null) throw new Error("these phases put doors inside the hire");
  return {
    eventStart: doors.guestsIn,
    setupBy: doors.setupFrom,
    bufferMinutes: Math.round((Date.parse(doors.guestsIn) - Date.parse(doors.setupFrom)) / MINUTE),
  };
}

const EMPTY_INSTRUCTIONS: EventInstructions = {
  specialInstructions: "", dayOfContact: null, phaseDeadlines: [], accessNotes: "",
  accessibility: null, dietary: null, doorSchedule: null,
};

function sheet(timing: Timing, instructions: EventInstructions | null = null): HallkeeperSheetV2 {
  return {
    config: { id: "6d1f8a52-3c1b-4f6e-9b1a-0a4c2b7e9d10", name: "Wedding", guestCount: 120, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", logoUrl: null, timezone: LONDON },
    space: { name: "Grand Hall", widthM: 21, lengthM: 10.5, heightM: 7 },
    timing,
    instructions,
    phases: [],
    totals: { entries: [], totalRows: 0, totalItems: 0 },
    diagramUrl: null,
    floorPlan: null,
    webViewUrl: "https://example.test/hallkeeper/x",
    generatedAt: "2026-09-19T06:00:00.000Z",
    approval: null,
  };
}

const clock = (iso: string, guestsIn: string): string => sheetClock(iso, guestsIn, LONDON);

// The seed's wedding (Saturday 19 September 2026, BST): booked 09:00 to 02:00,
// its Setup phase in the room from 09:00 for four hours, the ceremony and
// reception from 13:00, the teardown from 00:30.
const WEDDING = { startsAt: "2026-09-19T08:00:00.000Z", endsAt: "2026-09-20T01:00:00.000Z" };
const WEDDING_PHASES: readonly HireRoomPhase[] = [
  phase("Setup", "2026-09-19T08:00:00.000Z", 240),
  phase("Ceremony & reception", "2026-09-19T12:00:00.000Z", 690),
  phase("Teardown", "2026-09-19T23:30:00.000Z", 90),
];

describe("hireDoors: the doors the planner saved, inside the hire", () => {
  it("reads the seed's wedding as setup from 09:00 and guests in at 13:00, where its Setup phase ends", () => {
    expect(hireDoors(WEDDING, WEDDING_PHASES)).toEqual({ guestsIn: "2026-09-19T12:00:00.000Z", setupFrom: "2026-09-19T08:00:00.000Z" });
    const timing = timingOf(WEDDING, WEDDING_PHASES);
    const times = sheetTimes({ timing, instructions: null });
    expect([clock(times.setupFrom ?? "", timing.eventStart), clock(times.readyBy ?? "", timing.eventStart), clock(times.guestsIn ?? "", timing.eventStart)])
      .toEqual(["09:00", "13:00", "13:00"]);
    expect(setupFromWords(times)).toBe("4 h to set the room");
    expect(readyByWords(times)).toBe("when guests come in");
    expect(sheetRunningOrder(sheet(timing)).map((line) => `${clock(line.at, timing.eventStart)} ${line.title}`))
      .toEqual(["09:00 Setup starts", "13:00 Room ready, guests in"]);
  });

  it("takes the doors from the event's arrival phase, which outranks a Setup that ends elsewhere", () => {
    // Before the Setup's end and after it: the arrival is the doors either way.
    for (const at of ["2026-09-19T11:30:00.000Z", "2026-09-19T12:30:00.000Z"]) {
      expect(hireDoors(WEDDING, [...WEDDING_PHASES, phase("Arrival", at, 30, "arrival")])?.guestsIn, at).toBe(at);
    }
  });

  it("finds the arrival by its key whatever it is called, and a key-less phase named Arrival as the ribbon does", () => {
    const renamed = phase("Guests arrive", "2026-09-19T12:15:00.000Z", 30, "arrival");
    expect(hireDoors(WEDDING, [renamed])?.guestsIn).toBe("2026-09-19T12:15:00.000Z");
    expect(hireDoors(WEDDING, [phase("  arrival ", "2026-09-19T12:45:00.000Z", 30)])?.guestsIn).toBe("2026-09-19T12:45:00.000Z");
    // A phase of another kind is the office's, whatever its name says.
    expect(hireDoors(WEDDING, [phase("Arrival", "2026-09-19T12:45:00.000Z", 30, "dinner")])).toBeNull();
    expect(hireDoors(WEDDING, [phase("Setup", "2026-09-19T08:00:00.000Z", 240, "room-flip")])).toBeNull();
  });

  it("takes the first of two arrivals inside the hire", () => {
    const phases = [phase("Arrival", "2026-09-19T12:30:00.000Z", 30, "arrival"), phase("Arrival", "2026-09-19T12:00:00.000Z", 30)];
    expect(hireDoors(WEDDING, phases)?.guestsIn).toBe("2026-09-19T12:00:00.000Z");
    expect(hireDoors(WEDDING, [...phases].reverse())?.guestsIn).toBe("2026-09-19T12:00:00.000Z");
  });

  it("takes the last of two Setup ends inside the hire, as setup runs until the doors", () => {
    const phases = [phase("Setup", "2026-09-19T08:00:00.000Z", 120), phase("Setup", "2026-09-19T10:00:00.000Z", 120)];
    expect(hireDoors(WEDDING, phases)?.guestsIn).toBe("2026-09-19T12:00:00.000Z");
    expect(hireDoors(WEDDING, [...phases].reverse())?.guestsIn).toBe("2026-09-19T12:00:00.000Z");
  });

  it("reads the Setup a plain click on the ribbon saved for a 19:00 to 23:00 dinner as no doors", () => {
    // Booked 19:00 to 23:00 (BST); the ribbon saved a Setup for its default hour from the start.
    const dinner = { startsAt: "2026-09-19T18:00:00.000Z", endsAt: "2026-09-19T22:00:00.000Z" };
    expect(hireDoors(dinner, [phase("Setup", dinner.startsAt, 60)])).toBeNull();
    // An hour and a minute is no default: someone chose it.
    expect(hireDoors(dinner, [phase("Setup", dinner.startsAt, 61)])?.guestsIn).toBe("2026-09-19T19:01:00.000Z");
    // An hour or less is no one's doors wherever it starts: the booking's start may have moved from under it.
    expect(hireDoors(dinner, [phase("Setup", "2026-09-19T18:30:00.000Z", 60)])).toBeNull();
    expect(hireDoors({ ...dinner, startsAt: "2026-09-19T16:30:00.000Z" }, [phase("Setup", dinner.startsAt, 60)])).toBeNull();
  });

  it("reads the shorter default the ribbon saved on a short booking as no doors", () => {
    // A two-hour reception: the ribbon's Setup shrank to the booking's length less 1 h 45.
    const reception = { startsAt: "2026-09-19T17:00:00.000Z", endsAt: "2026-09-19T19:00:00.000Z" };
    expect(hireDoors(reception, [phase("Setup", reception.startsAt, 15)])).toBeNull();
    // An arrival the planner saved is still the doors beside it.
    expect(hireDoors(reception, [phase("Setup", reception.startsAt, 15), phase("Arrival", "2026-09-19T17:30:00.000Z", 30, "arrival")])?.guestsIn)
      .toBe("2026-09-19T17:30:00.000Z");
  });

  it("still reads a four-hour Setup from the booking's start as the doors where it ends", () => {
    expect(hireDoors(WEDDING, [phase("Setup", WEDDING.startsAt, 240)])?.guestsIn).toBe("2026-09-19T12:00:00.000Z");
  });

  it("no longer reads a chosen Setup that a later start shrank to 45 minutes, so the booking reads as before", () => {
    // Chosen as 09:00 to 10:30; the hire's start moved to 09:45, and the Setup with it, keeping its end.
    expect(hireDoors({ startsAt: "2026-09-19T08:45:00.000Z", endsAt: WEDDING.endsAt }, [phase("Setup", "2026-09-19T08:45:00.000Z", 45)])).toBeNull();
  });

  it("answers null, so the sheet reads the booking's start as before, when nothing saved puts doors inside the hire", () => {
    expect(hireDoors(WEDDING, [])).toBeNull();
    expect(hireDoors(WEDDING, [phase("Ceremony & reception", "2026-09-19T12:00:00.000Z", 690)])).toBeNull();
  });

  it("does not take an arrival before the hire, at its end or after it as its doors", () => {
    for (const at of ["2026-09-19T07:30:00.000Z", "2026-09-20T01:00:00.000Z", "2026-09-20T09:00:00.000Z"]) {
      expect(hireDoors(WEDDING, [phase("Arrival", at, 30, "arrival")]), at).toBeNull();
    }
    // The first minute of the hire is inside it.
    expect(hireDoors(WEDDING, [phase("Arrival", WEDDING.startsAt, 30, "arrival")])?.guestsIn).toBe(WEDDING.startsAt);
  });

  it("does not take a Setup that ends before the hire, or at its end, as its doors", () => {
    expect(hireDoors(WEDDING, [phase("Setup", "2026-09-19T05:00:00.000Z", 120)])).toBeNull();
    expect(hireDoors(WEDDING, [phase("Setup", "2026-09-19T20:00:00.000Z", 300)])).toBeNull();
  });

  it("reads the crowded day's hour of Setup before its breakfast as no doors, so the booking reads as before", () => {
    // The crowded day's breakfast: Setup phase 07:00 to 08:00, booked from 08:00 (the Diary's older way, doors at the start).
    const day = crowdedTradesHallDay();
    const booking = day.calendar.entries.find((entry) => entry.entryType === "booking" && entry.title === "Merchants' Breakfast Briefing");
    if (booking?.entryType !== "booking") throw new Error("the crowded day has a Grand Hall breakfast");
    const phases = day.calendar.entries.flatMap((entry) => (entry.entryType === "phase" && entry.eventId === booking.eventId && entry.spaceId === booking.spaceId ? [entry] : []));
    // The calendar's phase entries are read as they are, with no template key; an hour of Setup gives no doors.
    expect(phases.map((entry) => [entry.name, entry.startsAt, entry.endsAt])).toEqual([["Setup", "2026-11-14T07:00:00.000Z", booking.startsAt]]);
    expect(hireDoors(booking, phases)).toBeNull();
    // Longer, it is read: the doors at the booking's start, the setup from 06:30.
    const longer = phases.map((entry) => ({ ...entry, startsAt: "2026-11-14T06:30:00.000Z" }));
    expect(hireDoors(booking, longer)).toEqual({ guestsIn: booking.startsAt, setupFrom: "2026-11-14T06:30:00.000Z" });
  });

  it("opens the setup window at the hire's start, or at an earlier phase of the event in the room within the day before it", () => {
    const arrival = phase("Arrival", "2026-09-19T12:00:00.000Z", 30, "arrival");
    expect(hireDoors(WEDDING, [arrival])?.setupFrom).toBe(WEDDING.startsAt);
    expect(hireDoors(WEDDING, [arrival, phase("Load in", "2026-09-18T19:00:00.000Z", 60)])?.setupFrom).toBe("2026-09-18T19:00:00.000Z");
    // A phase more than a day before is another day's work, not this hire's setup.
    expect(hireDoors(WEDDING, [arrival, phase("Load in", "2026-09-18T07:59:00.000Z", 60)])?.setupFrom).toBe(WEDDING.startsAt);
    // A phase later in the hire never moves the window's opening.
    expect(hireDoors(WEDDING, [arrival, phase("Load in", "2026-09-19T09:00:00.000Z", 60)])?.setupFrom).toBe(WEDDING.startsAt);
  });

  it("says there is no time to set the room when the doors are the hire's very start", () => {
    const timing = timingOf(WEDDING, [phase("Arrival", WEDDING.startsAt, 30, "arrival")]);
    const times = sheetTimes({ timing, instructions: null });
    expect(times).toMatchObject({ setupFrom: WEDDING.startsAt, readyBy: WEDDING.startsAt, guestsIn: WEDDING.startsAt, noTimeToSet: true });
    expect(setupFromWords(times)).toBe(NO_TIME_TO_SET);
  });

  it("keeps the planner's final-touches time as Ready by, counted against the doors", () => {
    const timing = timingOf(WEDDING, WEDDING_PHASES);
    const instructions: EventInstructions = { ...EMPTY_INSTRUCTIONS, phaseDeadlines: [{ phase: "final", deadline: "2026-09-19T11:30:00.000Z", reason: "" }] };
    const times = sheetTimes({ timing, instructions });
    expect(times).toMatchObject({ readyBy: "2026-09-19T11:30:00.000Z", guestsIn: "2026-09-19T12:00:00.000Z", readyFromPlanner: true });
    expect(readyByWords(times)).toBe("30 min before guests come in");
    expect(setupFromWords(times)).toBe("3 h 30 min to set the room");
  });

  it("reads a hire over midnight: setup on the evening before leads with its weekday", () => {
    // Friday 22:00 to Saturday 06:00 (BST), Setup until 00:30.
    const hire = { startsAt: "2026-09-18T21:00:00.000Z", endsAt: "2026-09-19T05:00:00.000Z" };
    const timing = timingOf(hire, [phase("Setup", hire.startsAt, 150)]);
    expect(timing).toEqual({ eventStart: "2026-09-18T23:30:00.000Z", setupBy: hire.startsAt, bufferMinutes: 150 });
    expect([clock(hire.startsAt, timing.eventStart), clock(timing.eventStart, timing.eventStart)]).toEqual(["Fri 22:00", "00:30"]);
    const order = sheetRunningOrder(sheet(timing));
    expect(order.map((line) => [line.title, line.otherDay])).toEqual([["Setup starts", true], ["Room ready, guests in", false]]);
  });

  it("counts real minutes and prints the wall clock across the clocks going back", () => {
    // Saturday 24 October 2026 20:00 BST; the clocks go back at 02:00 BST on Sunday.
    const hire = { startsAt: "2026-10-24T19:00:00.000Z", endsAt: "2026-10-25T06:00:00.000Z" };
    const timing = timingOf(hire, [phase("Setup", hire.startsAt, 360)]);
    const times = sheetTimes({ timing, instructions: null });
    // Six hours of work; the wall clock moves only five.
    expect([clock(hire.startsAt, timing.eventStart), clock(timing.eventStart, timing.eventStart)]).toEqual(["Sat 20:00", "01:00"]);
    expect(setupFromWords(times)).toBe("6 h to set the room");
  });

  it("counts real minutes and prints the wall clock across the clocks going forward", () => {
    // Saturday 27 March 2027 22:00 GMT; the clocks go forward at 01:00 GMT on Sunday.
    const hire = { startsAt: "2027-03-27T22:00:00.000Z", endsAt: "2027-03-28T08:00:00.000Z" };
    const timing = timingOf(hire, [phase("Arrival", "2027-03-28T02:00:00.000Z", 30, "arrival")]);
    const times = sheetTimes({ timing, instructions: null });
    expect([clock(hire.startsAt, timing.eventStart), clock(timing.eventStart, timing.eventStart)]).toEqual(["Sat 22:00", "03:00"]);
    expect(setupFromWords(times)).toBe("4 h to set the room");
  });

  it("skips a time it cannot read, and knows no doors for a hire it cannot read", () => {
    expect(hireDoors(WEDDING, [{ templateKey: "arrival", name: "Arrival", startsAt: "not a time", endsAt: "not a time" }])).toBeNull();
    expect(hireDoors({ startsAt: "not a time", endsAt: WEDDING.endsAt }, WEDDING_PHASES)).toBeNull();
    expect(hireDoors({ startsAt: WEDDING.endsAt, endsAt: WEDDING.startsAt }, WEDDING_PHASES)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Generated days: random hires and phases around both clock changes, against
// rules a hallkeeper would recognise.
// ---------------------------------------------------------------------------

/** A small seeded generator, so a failing day can be found again by its number. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Days either side of the clocks changing, and two ordinary ones (midnight UTC). */
const AROUND = ["2026-03-29", "2026-10-25", "2027-03-28", "2027-10-31", "2026-07-11", "2027-01-16"];

const KINDS: readonly { readonly name: string; readonly templateKey: string | null }[] = [
  { name: "Arrival", templateKey: "arrival" },
  { name: "Guests arrive", templateKey: "arrival" },
  { name: "Arrival", templateKey: null },
  { name: "Setup", templateKey: null },
  { name: " SETUP ", templateKey: null },
  { name: "Load in", templateKey: null },
  { name: "Dinner", templateKey: "dinner" },
  { name: "Arrival", templateKey: "dinner" },
  { name: "Setup", templateKey: "breakdown" },
];

const isArrivalLike = (p: HireRoomPhase): boolean => p.templateKey === "arrival" || (p.templateKey === null && p.name.trim().toLowerCase() === "arrival");
const isSetupLike = (p: HireRoomPhase): boolean => p.templateKey === null && p.name.trim().toLowerCase() === "setup";
const minuteOf = (ms: number): number => Math.floor(ms / MINUTE);
const wallClock = (iso: string): string => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: LONDON });

describe("generated days: the sheet's three times keep a hallkeeper's rules", () => {
  it("holds on 2000 days around both clock changes", () => {
    const random = generator(20261205);
    const pick = <T,>(list: readonly T[]): T => {
      const item = list[Math.floor(random() * list.length)];
      if (item === undefined) throw new Error("nothing to pick from");
      return item;
    };
    let withDoors = 0;
    for (let day = 0; day < 2000; day += 1) {
      const base = Date.parse(`${pick(AROUND)}T00:00:00.000Z`);
      const startMs = base + Math.round((random() * 72 - 36) * 4) * 15 * MINUTE;
      const endMs = startMs + Math.round(1 + random() * 29) * 60 * MINUTE;
      const hire = { startsAt: new Date(startMs).toISOString(), endsAt: new Date(endMs).toISOString() };
      const phases: HireRoomPhase[] = [];
      const count = Math.floor(random() * 6);
      for (let index = 0; index < count; index += 1) {
        const kind = pick(KINDS);
        const at = startMs + Math.round((random() * 62 - 30) * 12) * 5 * MINUTE;
        phases.push(phase(kind.name, new Date(at).toISOString(), Math.floor(random() * 600), kind.templateKey));
      }
      // A Setup from the hire's start, as the ribbon writes one: its default hour or less, or longer.
      if (random() < 0.3) phases.push(phase("Setup", hire.startsAt, pick([0, 15, 45, 60, 61, 90, 240])));
      const label = `day ${String(day)}: ${JSON.stringify({ hire, phases })}`;
      const doors = hireDoors(hire, phases);
      const inHire = (ms: number): boolean => ms >= startMs && ms < endMs;

      // A Setup's end is doors when it lasts more than an hour, wherever it starts.
      const setupEnds = phases
        .filter((p) => isSetupLike(p) && inHire(Date.parse(p.endsAt)))
        .filter((p) => Date.parse(p.endsAt) - Date.parse(p.startsAt) > 60 * MINUTE)
        .map((p) => Date.parse(p.endsAt));
      if (doors === null) {
        // Null only when nothing saved puts doors inside the hire.
        expect(phases.some((p) => isArrivalLike(p) && inHire(Date.parse(p.startsAt))), label).toBe(false);
        expect(setupEnds, label).toEqual([]);
        continue;
      }
      withDoors += 1;
      const guestsMs = Date.parse(doors.guestsIn);
      const setupMs = Date.parse(doors.setupFrom);
      // Guests come in inside the hire, at a time someone saved.
      expect(inHire(guestsMs), label).toBe(true);
      const arrivals = phases.filter((p) => isArrivalLike(p) && inHire(Date.parse(p.startsAt))).map((p) => Date.parse(p.startsAt));
      if (arrivals.length > 0) expect(guestsMs, label).toBe(Math.min(...arrivals));
      else expect(guestsMs, label).toBe(Math.max(...setupEnds));
      // The setup window opens at the hire's start, or earlier only at a phase someone placed within the day before.
      expect(setupMs <= startMs && setupMs >= startMs - 24 * 60 * MINUTE, label).toBe(true);
      if (setupMs < startMs) expect(phases.some((p) => Date.parse(p.startsAt) === setupMs), label).toBe(true);
      // Setup from is never after Guests in.
      expect(setupMs <= guestsMs, label).toBe(true);

      // Through the sheet, with or without a final-touches time from the planner.
      const finalMs = random() < 0.4 ? guestsMs + Math.round((random() * 8 - 6) * 4) * 15 * MINUTE : null;
      const instructions: EventInstructions | null = finalMs === null
        ? null
        : { ...EMPTY_INSTRUCTIONS, phaseDeadlines: [{ phase: "final", deadline: new Date(finalMs).toISOString(), reason: "" }] };
      const timing: Timing = { eventStart: doors.guestsIn, setupBy: doors.setupFrom, bufferMinutes: Math.round((guestsMs - setupMs) / MINUTE) };
      const times = sheetTimes({ timing, instructions });
      const readyMs = Date.parse(times.readyBy ?? "");
      // Ready by is never after Guests in unless the planner typed it.
      if (readyMs > guestsMs) expect(times.readyFromPlanner, label).toBe(true);
      if (!times.readyFromPlanner) expect(times.readyBy, label).toBe(doors.guestsIn);
      // Setup from is never after Ready by unless the sheet says so.
      if (minuteOf(setupMs) >= minuteOf(readyMs)) expect([times.noTimeToSet, setupFromWords(times)], label).toEqual([true, NO_TIME_TO_SET]);
      else expect(setupFromWords(times), label).not.toBe(NO_TIME_TO_SET);
      // The hours printed are the venue's wall clock, and the window is real minutes.
      expect(clock(doors.guestsIn, doors.guestsIn), label).toBe(wallClock(doors.guestsIn));
      expect(times.setupMinutes, label).toBe(minuteOf(readyMs) - minuteOf(setupMs));
      // The day in order says the same three times.
      const order = sheetRunningOrder(sheet(timing, instructions));
      const at = (title: string): string | undefined => order.find((line) => line.title === title)?.at;
      expect(at("Setup starts"), label).toBe(times.setupFrom);
      expect(at("Room ready") ?? at("Room ready, guests in"), label).toBe(times.readyBy);
      expect(at("Guests in") ?? at("Room ready, guests in"), label).toBe(times.guestsIn);
    }
    // The generator reaches both outcomes often enough to mean something.
    expect(withDoors).toBeGreaterThan(200);
    expect(withDoors).toBeLessThan(1800);
  }, 60_000);
});

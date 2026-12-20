import { describe, expect, it } from "vitest";
import { hireDoors, type EventPhase, type EventPhaseMove } from "@omnitwin/types";
import {
  deriveRibbonHandles,
  moveRibbonHandle,
  planRibbonPhases,
  ribbonPhaseWrites,
  type RibbonHandles,
  type RibbonPhaseWrite,
} from "../when-ribbon-model.js";
import { phaseInputsFor, ribbonPhaseMove } from "../when-ribbon-phases.js";
import { apiDefaultPhases, apiEventPhase } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// The hallkeeper's sheet takes Guests in from the event's doors phase, its
// arrival, and never from the end of a Setup (the owner's ruling of 5 December
// 2026; hireDoors in @omnitwin/types). It trusts the arrival's start as a time
// a person set, so the When ribbon must never store one nobody set. Here the
// ribbon's own planner saves into a stand-in that writes a move as the route
// does (POST /events/:id/phase-moves), and the sheet's reader is asked for the
// doors after each save: they are the booking's start (no doors read) or a
// time a person set, never a Doors the ribbon only drew.
//
// One booking first: typed as the doors, 18:00 to 23:00, its start then pulled
// back to 15:00 to take in the set-up, as the ruling asks. Then the two states
// in which the ribbon draws Doors where none is set on the booking: an arrival
// with no time yet, and one the booking has left behind. Then every evening a
// generator can draw.
// ---------------------------------------------------------------------------

const MIN = 60_000;
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const OTHER_ROOM = "00000000-0000-4000-8000-0000000000a2";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const SETUP_ID = "00000000-0000-4000-8000-000000000050";
const iso = (ms: number): string => new Date(ms).toISOString();
const WALL = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** What the sheet prints as Guests in: the doors on the venue's clock, or the booking's start when it reads none. */
const guestsIn = (doors: number | null): string => (doors === null ? "the booking's start" : WALL.format(doors));

interface Slot { readonly label: string; readonly startMs: number; readonly endMs: number }
type Marker = "doors" | "live" | "clear-down";

/** Saturday 19 September 2026, BST: 18:00 on the clock is 17:00 UTC. */
const sept = (utc: string): number => Date.parse(`2026-09-19T${utc}:00.000Z`);
const TYPED: Slot = { label: "typed as the doors, 18:00 to 23:00", startMs: sept("17:00"), endMs: sept("22:00") };
const PULLED: Slot = { label: "its start pulled to 15:00", startMs: sept("14:00"), endMs: sept("22:00") };

function markerMs(handles: RibbonHandles, marker: Marker): number {
  return marker === "doors" ? handles.doorsMs : marker === "live" ? handles.liveMs : handles.clearDownMs;
}

let made = 0;
/** What the route writes for a move: each change as asked, and the one phase it makes. */
function written(stored: readonly EventPhase[], move: EventPhaseMove): EventPhase[] {
  let next = stored.map((phase) => {
    const change = move.changes.find((candidate) => candidate.phaseId === phase.id);
    return change === undefined ? phase : { ...phase, startsAt: change.write.startsAt, durationMinutes: change.write.durationMinutes, spaceId: change.write.spaceId };
  });
  const create = move.create;
  if (create !== undefined) {
    made += 1;
    next = [...next, apiEventPhase({
      id: `00000000-0000-4000-8000-${(0x900 + made).toString(16).padStart(12, "0")}`,
      eventId: EVENT, templateKey: create.templateKey ?? null, name: create.name, sortOrder: next.length,
      spaceId: create.spaceId ?? null, startsAt: create.startsAt ?? null, durationMinutes: create.durationMinutes,
    })];
  }
  return next;
}

/** The sheet's doors for the booking, as its reader takes the event's timed phases in the booking's room; null for none. */
function sheetDoors(slot: Slot, stored: readonly EventPhase[]): number | null {
  const roomPhases = stored.flatMap((phase) => (phase.spaceId === ROOM && phase.startsAt !== null
    ? [{ templateKey: phase.templateKey, name: phase.name, startsAt: phase.startsAt }]
    : []));
  const doors = hireDoors({ startsAt: iso(slot.startMs), endsAt: iso(slot.endMs) }, roomPhases);
  return doors === null ? null : Date.parse(doors.guestsIn);
}

interface Saved {
  /** The phases after the save; null when nothing was sent. */
  readonly stored: EventPhase[] | null;
  /** The Doors the person set in it (moved, or set from the line), if any. */
  readonly set: number | null;
  /** Where the ribbon drew Doors before it. */
  readonly drawn: number;
  /** The line asked for Doors. */
  readonly asked: boolean;
}

/** One marker let go, moved by `minutes`, and saved as the ribbon saves it; `setDoors` presses the line's control when it asks. */
function release(slot: Slot, stored: readonly EventPhase[], marker: Marker, minutes: number, setDoors = false, fine = false): Saved {
  const booking = { spaceId: ROOM, startMs: slot.startMs, endMs: slot.endMs };
  const inputs = phaseInputsFor(stored);
  const before = deriveRibbonHandles(booking, inputs);
  const after = moveRibbonHandle(before, marker, markerMs(before, marker) + minutes * MIN, { fine });
  const moved = markerMs(after, marker) !== markerMs(before, marker);
  let writes: readonly RibbonPhaseWrite[] = ribbonPhaseWrites(after, inputs, booking);
  // A move that plans nothing may be one the line asks Doors for.
  const asked = moved && writes.length === 0 && planRibbonPhases(after, inputs, booking).doorsUnset !== null;
  const pressed = asked && setDoors;
  if (pressed) writes = planRibbonPhases(after, inputs, booking, [], { doorsSet: true }).writes;
  const move = writes.length === 0 ? null : ribbonPhaseMove(writes, stored, { id: BOOKING, startsAt: iso(slot.startMs), endsAt: iso(slot.endMs), spaceId: ROOM });
  return {
    stored: move === null ? null : written(stored, move),
    set: pressed || after.doorsMs !== before.doorsMs ? after.doorsMs : null,
    drawn: before.doorsMs,
    asked,
  };
}

/** The event's phases as the product makes them, with some placed. */
function eventWith(places: { readonly arrival?: readonly [string | null, string | null, number]; readonly breakdown?: readonly [string | null, string | null, number]; readonly setup?: readonly [string | null, string | null, number] }): EventPhase[] {
  const at = (placement: readonly [string | null, string | null, number] | undefined, phase: EventPhase): EventPhase =>
    placement === undefined ? phase : { ...phase, spaceId: placement[0], startsAt: placement[1], durationMinutes: placement[2] };
  const phases = apiDefaultPhases(EVENT).map((phase) =>
    phase.templateKey === "arrival" ? at(places.arrival, phase) : phase.templateKey === "breakdown" ? at(places.breakdown, phase) : phase);
  const setup = places.setup;
  if (setup !== undefined) {
    phases.push(apiEventPhase({ id: SETUP_ID, eventId: EVENT, name: "Setup", sortOrder: 8, spaceId: setup[0], startsAt: setup[1], durationMinutes: setup[2] }));
  }
  return phases;
}

describe("the sheet's doors after the When ribbon saves a booking typed as the doors", () => {
  it("a plain click on any marker saves nothing, and the sheet keeps the booking's start", () => {
    for (const marker of ["doors", "live", "clear-down"] as const) {
      const saved = release(TYPED, apiDefaultPhases(EVENT), marker, 0);
      expect(saved.stored, marker).toBeNull();
      expect(sheetDoors(TYPED, apiDefaultPhases(EVENT)), marker).toBeNull();
    }
  });

  it("never prints the doors at 19:00, an hour after the guests, once the start is pulled to 15:00 and any marker is let go", () => {
    // The Setup an earlier ribbon saved on a plain click, 18:00 to 19:00, where the Diary left it when the start moved:
    // opened with the new start and keeping its end, or where it stood. And the event as the product made it.
    const placements: readonly (readonly [string, readonly EventPhase[]])[] = [
      ["the Setup where it stood", eventWith({ setup: [ROOM, iso(sept("17:00")), 60] })],
      ["the Setup opened with the new start", eventWith({ setup: [ROOM, iso(sept("14:00")), 240] })],
      ["the event as the product made it", apiDefaultPhases(EVENT)],
    ];
    let lets = 0;
    for (const [name, stored] of placements) {
      for (const marker of ["doors", "live", "clear-down"] as const) {
        for (const minutes of [-15, 0, 15]) {
          const label = `${name}, ${marker} moved ${String(minutes)} min`;
          const saved = release(PULLED, stored, marker, minutes);
          const doors = saved.stored === null ? sheetDoors(PULLED, stored) : sheetDoors(PULLED, saved.stored);
          // The sheet reads the Doors the person moved, or none: never the Doors the ribbon drew.
          expect(guestsIn(doors), label).toBe(guestsIn(saved.set));
          lets += 1;
        }
      }
    }
    expect(lets).toBe(27);
  });

  it("reads the doors phase once it is saved, at the time the guests come", () => {
    const stored = eventWith({ setup: [ROOM, iso(sept("14:00")), 180], arrival: [ROOM, iso(sept("17:00")), 30] });
    expect(deriveRibbonHandles({ spaceId: ROOM, startMs: PULLED.startMs, endMs: PULLED.endMs }, phaseInputsFor(stored)).doorsMs).toBe(sept("17:00"));
    expect(guestsIn(sheetDoors(PULLED, stored))).toBe("18:00");
  });
});

describe("Live alone, where the ribbon only draws Doors, leaves the sheet the booking's start or the arrival stored", () => {
  it("an arrival with no time yet: Live alone stores nothing, and the sheet reads the booking's start, not the Doors drawn at 19:00; Set Doors stores the Doors shown, which the person then chose", () => {
    const stored = apiDefaultPhases(EVENT);
    const alone = release(TYPED, stored, "live", -15);
    expect(guestsIn(sheetDoors(TYPED, alone.stored ?? stored))).toBe("the booking's start");
    expect(alone.stored).toBeNull();
    expect(alone.asked).toBe(true);
    const set = release(TYPED, stored, "live", -15, true);
    expect(guestsIn(sheetDoors(TYPED, set.stored ?? stored))).toBe("19:00");
    expect(set.set).toBe(sept("18:00"));
  });

  it("an arrival its booking has left behind (15:00 to 23:00 with the arrival at 18:00, the start then moved to 18:30): Live alone stores nothing, and the sheet reads the booking's start, not the Doors drawn at 19:30", () => {
    const stored = eventWith({ setup: [ROOM, iso(sept("14:00")), 180], arrival: [ROOM, iso(sept("17:00")), 30] });
    const moved: Slot = { label: "its start moved to 18:30", startMs: sept("17:30"), endMs: sept("22:00") };
    // Before the move the sheet read the arrival.
    expect(guestsIn(sheetDoors(PULLED, stored))).toBe("18:00");
    expect(guestsIn(deriveRibbonHandles({ spaceId: ROOM, startMs: moved.startMs, endMs: moved.endMs }, phaseInputsFor(stored)).doorsMs)).toBe("19:30");
    const alone = release(moved, stored, "live", -15);
    expect(guestsIn(sheetDoors(moved, alone.stored ?? stored))).toBe("the booking's start");
    expect(alone.stored).toBeNull();
    expect(alone.asked).toBe(true);
  });

  it("an arrival the booking still holds at Doors: Live alone saves, and the sheet keeps the arrival stored", () => {
    const stored = eventWith({ arrival: [ROOM, iso(sept("17:00")), 30] });
    const alone = release(TYPED, stored, "live", -15);
    expect(alone.asked).toBe(false);
    expect(alone.stored).not.toBeNull();
    expect(guestsIn(sheetDoors(TYPED, alone.stored ?? stored))).toBe("18:00");
  });
});

describe("every evening a generator draws: the sheet's doors are a time a person set, or the booking's start", () => {
  // December: the venue's clock is UTC, so the times read as the planner shows them.
  const dec = (clock: string): number => Date.parse(`2026-12-09T${clock}:00.000Z`);
  const SLOTS: readonly Slot[] = [
    { label: "typed as the doors, 18:00 to 23:00", startMs: dec("18:00"), endMs: dec("23:00") },
    { label: "18:30 to 23:30", startMs: dec("18:30"), endMs: dec("23:30") },
    { label: "its start pulled to 15:00 for the set-up, 15:00 to 23:00", startMs: dec("15:00"), endMs: dec("23:00") },
    { label: "cut to 18:30 to 20:30", startMs: dec("18:30"), endMs: dec("20:30") },
  ];
  type Placement = { readonly label: string; readonly at: readonly [string | null, string | null, number] };
  const ARRIVALS: readonly Placement[] = [
    { label: "arrival as made", at: [null, null, 30] },
    { label: "arrival saved 18:00 to 18:45 in the room", at: [ROOM, iso(dec("18:00")), 45] },
    { label: "arrival saved 19:15 to 20:00 in no room", at: [null, iso(dec("19:15")), 45] },
    { label: "arrival saved 17:00 to 17:30, before the booking", at: [ROOM, iso(dec("17:00")), 30] },
    { label: "arrival saved 19:00 to 19:30 in a room the event gave up", at: [OTHER_ROOM, iso(dec("19:00")), 30] },
  ];
  const SETUPS: readonly (Placement | null)[] = [
    null,
    { label: "Setup saved 18:00 to 19:00", at: [ROOM, iso(dec("18:00")), 60] },
    { label: "Setup saved 15:00 to 18:00", at: [ROOM, iso(dec("15:00")), 180] },
    { label: "Setup untimed", at: [null, null, 60] },
  ];
  const BREAKDOWNS: readonly Placement[] = [
    { label: "clear-down as made", at: [null, null, 45] },
    { label: "clear-down saved 22:30 to 23:00", at: [ROOM, iso(dec("22:30")), 30] },
  ];
  const MARKERS: readonly Marker[] = ["doors", "live", "clear-down"];
  const STEPS: readonly { readonly minutes: number; readonly fine: boolean }[] = [
    { minutes: -60, fine: false }, { minutes: -15, fine: false }, { minutes: -7, fine: true },
    { minutes: 7, fine: true }, { minutes: 15, fine: false }, { minutes: 60, fine: false },
  ];

  it("over runs of one to four gestures, the line pressed or left at random, on every placement and booking", () => {
    let seed = 20261216;
    const random = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const pick = <T,>(list: readonly T[]): T => {
      const one = list[Math.floor(random() * list.length)];
      if (one === undefined) throw new Error("empty list");
      return one;
    };
    const clock = (ms: number): string => iso(ms).slice(11, 16);
    const violations: string[] = [];
    const counts = { saves: 0, doorsRead: 0, asked: 0, pressed: 0 };
    for (const slot of SLOTS) {
      for (const arrival of ARRIVALS) {
        for (const setup of SETUPS) {
          for (const breakdown of BREAKDOWNS) {
            for (let run = 0; run < 10; run += 1) {
              let stored = eventWith({ arrival: arrival.at, breakdown: breakdown.at, ...(setup === null ? {} : { setup: setup.at }) });
              const chosen = new Set<number>();
              const held = arrival.at[1];
              if (held !== null) chosen.add(Date.parse(held));
              const story: string[] = [];
              const gestures = 1 + Math.floor(random() * 4);
              for (let g = 0; g < gestures; g += 1) {
                const marker = pick(MARKERS);
                const step = pick(STEPS);
                const press = random() < 0.5;
                const saved = release(slot, stored, marker, step.minutes, press, step.fine);
                story.push(`${marker} ${step.minutes > 0 ? "+" : ""}${String(step.minutes)}m${saved.asked ? (press ? " then Set Doors" : " then Leave it") : ""}`);
                if (saved.asked) counts.asked += 1;
                if (saved.asked && press) counts.pressed += 1;
                if (saved.stored === null) continue;
                stored = saved.stored;
                counts.saves += 1;
                if (saved.set !== null) chosen.add(saved.set);
                const doors = sheetDoors(slot, stored);
                if (doors === null) continue;
                counts.doorsRead += 1;
                if (doors !== slot.startMs && !chosen.has(doors)) {
                  violations.push(`booking ${slot.label}, ${arrival.label}, ${setup?.label ?? "no Setup"}, ${breakdown.label}, after ${story.join(", ")}: the sheet's doors ${clock(doors)}, a time nobody set (the ribbon drew Doors at ${clock(saved.drawn)})`);
                }
              }
            }
          }
        }
      }
    }
    expect(violations.length <= 4 ? violations : [...violations.slice(0, 4), `... and ${String(violations.length - 4)} more`]).toEqual([]);
    // Not empty: the sheet read doors the ribbon saved, the line asked for Doors, and its control saved.
    expect(counts.doorsRead).toBeGreaterThanOrEqual(200);
    expect(counts.asked).toBeGreaterThanOrEqual(100);
    expect(counts.pressed).toBeGreaterThanOrEqual(50);
  }, 60_000);
});

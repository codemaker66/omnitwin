import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EventPhaseSchema,
  type EventPhase,
  type EventPhaseMove,
} from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { apiDefaultPhases, apiEventPhase } from "./event-phase-fixtures.js";
import {
  deriveRibbonHandles,
  moveRibbonHandle,
  planRibbonPhases,
  ribbonPhaseWrites,
  type RibbonHandle,
  type RibbonHandleKey,
  type RibbonHandles,
  type RibbonPhaseWrite,
} from "../when-ribbon-model.js";
import { phaseInputsFor, ribbonMoveLanded, ribbonPhaseMove, saveRibbonMove } from "../when-ribbon-phases.js";

// ---------------------------------------------------------------------------
// The ribbon's save as a plan, tried on every event shape its markers meet.
//
// An event the product makes (POST /events, and the booking bind) carries
// eight default phases, one per template key, with no time and no room. The
// markers stand for three phases: Setup, a key-less phase named "Setup" (the
// table's CHECK keeps template_key to the eight), from the booking's start to
// Doors; "arrival", from Doors to Live; and "breakdown", from Clear-down to
// the booking's end. Each is tried as the API makes it, timed inside the
// booking, crossing its start or its end, wholly outside it, overlapping
// another, and placed in another room; on an evening booking of five hours
// and on the same booking cut to three hours and to two, where defaults
// must give way; each inner marker is moved alone, by small and large steps,
// and not at all.
//
// The save goes through the ribbon's own sender to a small server that keeps
// the move route's rules (POST /events/:id/phase-moves in routes/events.ts):
// every phase named must read as the planner's copy held it, the phase to make
// must not be there already, and then everything is written, or nothing. The
// server can also refuse a move unwritten, or write it and lose the answer.
// ---------------------------------------------------------------------------

const { moveMock } = vi.hoisted(() => ({ moveMock: vi.fn() }));
vi.mock("../../../../api/events.js", () => ({ moveEventPhases: moveMock }));

const MIN = 60_000;
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const OTHER_ROOM = "00000000-0000-4000-8000-0000000000a2";
/** December: the venue's clock is UTC, so these read as the planner shows them. */
const at = (clock: string): string => `2026-12-09T${clock}:00.000Z`;

interface Slot {
  readonly label: string;
  readonly spaceId: string;
  readonly startMs: number;
  readonly endMs: number;
}

/** An evening booking (18:30 to 23:30), and the same booking cut short. */
const SLOT: Slot = { label: "18:30 to 23:30", spaceId: ROOM, startMs: Date.parse(at("18:30")), endMs: Date.parse(at("23:30")) };
const SLOTS: readonly Slot[] = [
  SLOT,
  { label: "cut to 18:30 to 21:30", spaceId: ROOM, startMs: Date.parse(at("18:30")), endMs: Date.parse(at("21:30")) },
  { label: "cut to 18:30 to 20:30", spaceId: ROOM, startMs: Date.parse(at("18:30")), endMs: Date.parse(at("20:30")) },
];

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
}

function row(fields: Partial<EventPhase> & Pick<EventPhase, "id" | "name" | "sortOrder" | "durationMinutes">): EventPhase {
  return apiEventPhase({ eventId: EVENT, ...fields });
}

function defaultPhases(): EventPhase[] {
  return apiDefaultPhases(EVENT);
}

// --- the server ------------------------------------------------------------

let stored: EventPhase[] = [];
let createdCount = 0;
/** What the server does with a move: write it; refuse it unwritten; or write
 *  it and lose the answer (the connection goes after the commit). */
let answering: "write" | "refuse" | "lose" = "write";

function sameInstant(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return Date.parse(a) === Date.parse(b);
}

function serverMove(eventId: string, move: EventPhaseMove): EventPhase[] {
  for (const change of move.changes) {
    const now = stored.find((phase) => phase.id === change.phaseId && phase.eventId === eventId);
    if (now === undefined) throw new ApiError(404, "Event phase not found", "NOT_FOUND");
    if (!sameInstant(now.startsAt, change.before.startsAt) || now.durationMinutes !== change.before.durationMinutes || now.spaceId !== change.before.spaceId) {
      throw new ApiError(409, "Changed", "EVENT_PHASES_CHANGED", { phases: stored });
    }
  }
  const create = move.create;
  if (create !== undefined) {
    const key = create.templateKey ?? null;
    const name = create.name.trim().toLowerCase();
    const taken = key !== null
      ? stored.some((phase) => phase.templateKey === key)
      : stored.some((phase) => phase.templateKey === null && phase.name.trim().toLowerCase() === name
        && (phase.spaceId === null || phase.spaceId === (create.spaceId ?? null)));
    if (taken) throw new ApiError(409, "Exists", "EVENT_PHASE_EXISTS", { phases: stored });
  }
  let next = stored.map((phase) => {
    const change = move.changes.find((candidate) => candidate.phaseId === phase.id);
    return change === undefined
      ? phase
      : EventPhaseSchema.parse({ ...phase, startsAt: change.write.startsAt, durationMinutes: change.write.durationMinutes, spaceId: change.write.spaceId });
  });
  if (create !== undefined) {
    createdCount += 1;
    next = [...next, row({
      id: uuid(100 + createdCount),
      spaceId: create.spaceId ?? null,
      templateKey: create.templateKey ?? null,
      name: create.name,
      sortOrder: Math.max(-1, ...stored.map((phase) => phase.sortOrder)) + 1,
      startsAt: create.startsAt ?? null,
      durationMinutes: create.durationMinutes,
    })];
  }
  stored = next;
  return next;
}

beforeEach(() => {
  moveMock.mockReset();
  answering = "write";
  moveMock.mockImplementation((eventId: string, move: EventPhaseMove) => Promise.resolve().then(() => {
    if (answering === "refuse") throw new ApiError(503, "Service unavailable", "UNKNOWN");
    const phases = serverMove(eventId, move);
    if (answering === "lose") throw new ApiError(0, "Network error", "NETWORK_ERROR");
    return { phases };
  }));
});

/** The booking the markers were planned on, as the request names it. */
function bookingOf(slot: Slot): EventPhaseMove["booking"] {
  return { id: BOOKING, startsAt: new Date(slot.startMs).toISOString(), endsAt: new Date(slot.endMs).toISOString(), spaceId: slot.spaceId };
}

/** The one request a plan is sent as; every plan here makes one phase at most. */
function moveOf(writes: readonly RibbonPhaseWrite[], phases: readonly EventPhase[], slot: Slot): EventPhaseMove {
  const move = ribbonPhaseMove(writes, phases, bookingOf(slot));
  if (move === null) throw new Error("a plan one request cannot carry whole");
  return move;
}

/** The ribbon's whole save of one plan, against the server. */
function save(writes: readonly RibbonPhaseWrite[], phases: readonly EventPhase[], slot: Slot) {
  return saveRibbonMove(EVENT, moveOf(writes, phases, slot), 5_000);
}

// --- the event shapes --------------------------------------------------------

interface Placement {
  readonly label: string;
  readonly spaceId: string | null;
  readonly startsAt: string | null;
  readonly durationMinutes: number;
}

const ARRIVAL: readonly Placement[] = [
  { label: "arrival as made (untimed, no room)", spaceId: null, startsAt: null, durationMinutes: 30 },
  { label: "arrival 19:15 to 20:00 in this room", spaceId: ROOM, startsAt: at("19:15"), durationMinutes: 45 },
  { label: "arrival 19:15 to 20:00 in no room", spaceId: null, startsAt: at("19:15"), durationMinutes: 45 },
  { label: "arrival 17:45 to 18:15, before the booking", spaceId: ROOM, startsAt: at("17:45"), durationMinutes: 30 },
  { label: "arrival 18:00 to 19:00, crossing the booking's start", spaceId: ROOM, startsAt: at("18:00"), durationMinutes: 60 },
  { label: "arrival 23:00 to 00:00, crossing the booking's end", spaceId: ROOM, startsAt: at("23:00"), durationMinutes: 60 },
  { label: "arrival 21:00 to 22:00, crossing a cut booking's end and over the breakdown", spaceId: ROOM, startsAt: at("21:00"), durationMinutes: 60 },
  { label: "arrival in another room", spaceId: OTHER_ROOM, startsAt: at("19:15"), durationMinutes: 45 },
  { label: "arrival untimed in another room", spaceId: OTHER_ROOM, startsAt: null, durationMinutes: 30 },
];

const BREAKDOWN: readonly Placement[] = [
  { label: "breakdown as made (untimed, no room)", spaceId: null, startsAt: null, durationMinutes: 45 },
  { label: "breakdown 22:45 to 23:30 in this room", spaceId: ROOM, startsAt: at("22:45"), durationMinutes: 45 },
  { label: "breakdown 22:45 to 23:30 in no room", spaceId: null, startsAt: at("22:45"), durationMinutes: 45 },
  { label: "breakdown 23:30 to 00:30, after the booking", spaceId: ROOM, startsAt: at("23:30"), durationMinutes: 60 },
  { label: "breakdown 23:00 to 00:00, crossing the booking's end", spaceId: ROOM, startsAt: at("23:00"), durationMinutes: 60 },
  { label: "breakdown 20:00 to 21:45, crossing a cut booking's end", spaceId: ROOM, startsAt: at("20:00"), durationMinutes: 105 },
  { label: "breakdown in another room", spaceId: OTHER_ROOM, startsAt: at("22:45"), durationMinutes: 45 },
  { label: "breakdown untimed in another room", spaceId: OTHER_ROOM, startsAt: null, durationMinutes: 45 },
];

/** A key-less Setup is a room's own (no unique key holds it), so one in
 *  another room is that room's and leaves this booking free to make its own. */
const SETUP: readonly (Placement | null)[] = [
  null,
  { label: "Setup 18:30 to 19:30", spaceId: ROOM, startsAt: at("18:30"), durationMinutes: 60 },
  { label: "Setup 18:45 to 19:30, after the booking's start", spaceId: ROOM, startsAt: at("18:45"), durationMinutes: 45 },
  { label: "Setup 14:00 to 18:00, hours before the booking", spaceId: ROOM, startsAt: at("14:00"), durationMinutes: 240 },
  { label: "Setup 18:00 to 19:00, crossing the booking's start", spaceId: ROOM, startsAt: at("18:00"), durationMinutes: 60 },
  { label: "Setup untimed in no room", spaceId: null, startsAt: null, durationMinutes: 60 },
  { label: "Setup in another room", spaceId: OTHER_ROOM, startsAt: at("18:30"), durationMinutes: 60 },
];

const SETUP_ID = uuid(50);

/** What a move may do for one marker key: change this phase, make one (the
 *  event has none of that kind), or nothing (a saved phase it must leave alone). */
type Target = { readonly phaseId: string; readonly timed: boolean } | "create" | "kept";

interface EventShape {
  readonly label: string;
  readonly phases: readonly EventPhase[];
  readonly placements: Readonly<Record<RibbonHandleKey, Placement | null>>;
}

function place(phase: EventPhase, placement: Placement): EventPhase {
  return { ...phase, spaceId: placement.spaceId, startsAt: placement.startsAt, durationMinutes: placement.durationMinutes };
}

function eventShapes(): readonly EventShape[] {
  const shapes: EventShape[] = [];
  for (const arrival of ARRIVAL) {
    for (const breakdown of BREAKDOWN) {
      for (const setup of SETUP) {
        const phases = defaultPhases().map((phase) =>
          phase.templateKey === "arrival" ? place(phase, arrival)
            : phase.templateKey === "breakdown" ? place(phase, breakdown)
              : phase);
        if (setup !== null) {
          phases.push(row({ id: SETUP_ID, name: "Setup", sortOrder: 8, spaceId: setup.spaceId, startsAt: setup.startsAt, durationMinutes: setup.durationMinutes }));
        }
        shapes.push({
          label: [arrival.label, breakdown.label, setup?.label ?? "no Setup phase"].join("; "),
          phases,
          placements: { setup, arrival, breakdown },
        });
      }
    }
  }
  return shapes;
}

/** The rule, written out apart from the code: a timed phase is the booking's
 *  (shown, and written by its markers) when it is in this room or in none and
 *  shares some time with the booking. One in this room or in none that does
 *  not is written by its own marker, not shown, when it carries a key (one per
 *  event, so it can never be made again; the event has no other booking here
 *  to hold it), and kept when it is the key-less Setup. A keyed phase in
 *  another room, where the event has no live booking in these cases, is
 *  written by its own marker into this room; a key-less one there is that
 *  room's own. */
function targetOf(shape: EventShape, key: RibbonHandleKey, slot: Slot): Target {
  const placement = shape.placements[key];
  const id = key === "setup" ? SETUP_ID : shape.phases.find((phase) => phase.templateKey === key)?.id ?? "";
  if (placement === null) return "create";
  if (placement.spaceId === OTHER_ROOM) return key === "setup" ? "create" : { phaseId: id, timed: false };
  if (placement.startsAt === null) return { phaseId: id, timed: false };
  const startMs = Date.parse(placement.startsAt);
  const endMs = startMs + placement.durationMinutes * MIN;
  if (startMs < slot.endMs && endMs > slot.startMs) return { phaseId: id, timed: true };
  return key === "setup" ? "kept" : { phaseId: id, timed: false };
}

/** The markers that stand on saved times, which nothing but their own move may shift. */
function savedMarkers(shape: EventShape, slot: Slot): readonly RibbonHandle[] {
  const timed = (key: RibbonHandleKey): boolean => {
    const target = targetOf(shape, key, slot);
    return typeof target === "object" && target.timed;
  };
  const markers: RibbonHandle[] = ["setup-start", "end"];
  if (timed("arrival") || timed("setup")) markers.push("doors");
  if (timed("arrival")) markers.push("live");
  if (timed("breakdown")) markers.push("clear-down");
  return markers;
}

const INNER: readonly RibbonHandle[] = ["doors", "live", "clear-down"];
const BOUNDED: Readonly<Record<string, readonly RibbonHandleKey[]>> = {
  doors: ["setup", "arrival"],
  live: ["arrival"],
  "clear-down": ["breakdown"],
};
/** Minutes to move by (0 is a click with no movement); the last is a fine step. */
const STEPS: readonly { readonly minutes: number; readonly fine: boolean }[] = [
  { minutes: 0, fine: false },
  { minutes: -15, fine: false },
  { minutes: 15, fine: false },
  { minutes: -60, fine: false },
  { minutes: 60, fine: false },
  { minutes: -24 * 60, fine: false },
  { minutes: 24 * 60, fine: false },
  { minutes: 7, fine: true },
];

function markerMs(handles: RibbonHandles, handle: RibbonHandle): number {
  switch (handle) {
    case "setup-start": return handles.setupStartMs;
    case "doors": return handles.doorsMs;
    case "live": return handles.liveMs;
    case "clear-down": return handles.clearDownMs;
    case "end": return handles.endMs;
  }
}

function spanOf(handles: RibbonHandles, key: RibbonHandleKey): readonly [number, number] {
  if (key === "setup") return [handles.setupStartMs, handles.doorsMs];
  if (key === "arrival") return [handles.doorsMs, handles.liveMs];
  return [handles.clearDownMs, handles.endMs];
}

function sameSpan(a: readonly [number, number], b: readonly [number, number]): boolean {
  return a[0] === b[0] && a[1] === b[1];
}

function clock(ms: number): string {
  return new Date(ms).toISOString().slice(11, 16);
}

function describeWrite(write: RibbonPhaseWrite): string {
  return `${write.op} ${write.templateKey}${write.phaseId === null ? "" : ` (${write.phaseId.slice(-2)})`} ${write.startsAt.slice(11, 16)} +${String(write.durationMinutes)}m`;
}

interface Case {
  readonly where: string;
  readonly shape: EventShape;
  readonly slot: Slot;
  readonly marker: RibbonHandle;
  readonly minutes: number;
  readonly before: RibbonHandles;
  readonly after: RibbonHandles;
  readonly writes: readonly RibbonPhaseWrite[];
}

function* cases(steps: readonly { readonly minutes: number; readonly fine: boolean }[] = STEPS): Generator<Case> {
  for (const shape of eventShapes()) {
    const inputs = phaseInputsFor(shape.phases);
    for (const slot of SLOTS) {
      const before = deriveRibbonHandles(slot, inputs);
      for (const marker of INNER) {
        for (const step of steps) {
          const after = moveRibbonHandle(before, marker, markerMs(before, marker) + step.minutes * MIN, { fine: step.fine });
          yield {
            where: `${marker} ${step.minutes >= 0 ? "+" : ""}${String(step.minutes)}m, booking ${slot.label}, [${shape.label}]`,
            shape,
            slot,
            marker,
            minutes: step.minutes,
            before,
            after,
            writes: ribbonPhaseWrites(after, inputs, slot),
          };
        }
      }
    }
  }
}

/** The first few violations, in words, so a failure reads as the case it is. */
function report(violations: readonly string[]): readonly string[] {
  return violations.length <= 4 ? violations : [...violations.slice(0, 4), `... and ${String(violations.length - 4)} more`];
}

const LONG = 180_000;

describe("the ribbon's save as a plan, on every event shape its markers meet", () => {
  it("the shapes are the API's: eight default kinds, one each, and a key-less Setup", () => {
    const shapes = eventShapes();
    expect(shapes).toHaveLength(ARRIVAL.length * BREAKDOWN.length * SETUP.length);
    for (const shape of shapes) {
      const keyed = shape.phases.flatMap((phase) => (phase.templateKey === null ? [] : [phase.templateKey]));
      expect(keyed).toEqual(["arrival", "ceremony", "room-flip", "dinner", "speeches", "bar-queue", "dancing", "breakdown"]);
    }
  });

  it("a click with no movement plans nothing", () => {
    const violations: string[] = [];
    for (const one of cases()) {
      const unmoved = markerMs(one.after, one.marker) === markerMs(one.before, one.marker);
      if (unmoved && one.writes.length > 0) {
        violations.push(`${one.where}: plans ${one.writes.map(describeWrite).join(", ")}`);
      }
    }
    expect(report(violations)).toEqual([]);
  }, LONG);

  it("never asks for a second phase of a kind the event already has", () => {
    const violations: string[] = [];
    for (const one of cases()) {
      for (const write of one.writes) {
        if (write.op === "create" && targetOf(one.shape, write.templateKey, one.slot) !== "create") {
          violations.push(`${one.where}: ${describeWrite(write)}`);
        }
      }
    }
    expect(report(violations)).toEqual([]);
  }, LONG);

  it("a saved phase the booking shares time with stands on the markers at its saved edges inside the booking, never squeezed for a default", () => {
    const violations: string[] = [];
    for (const shape of eventShapes()) {
      const inputs = phaseInputsFor(shape.phases);
      for (const slot of SLOTS) {
        const shown = deriveRibbonHandles(slot, inputs);
        const clip = (ms: number): number => Math.min(Math.max(ms, slot.startMs), slot.endMs);
        const edges = (key: RibbonHandleKey): readonly [number, number] | null => {
          const target = targetOf(shape, key, slot);
          const placement = shape.placements[key];
          if (typeof target !== "object" || !target.timed || placement === null || placement.startsAt === null) return null;
          const startMs = Date.parse(placement.startsAt);
          return [clip(startMs), clip(startMs + placement.durationMinutes * MIN)];
        };
        const where = `booking ${slot.label}, [${shape.label}]`;
        const arrival = edges("arrival");
        const setup = edges("setup");
        const breakdown = edges("breakdown");
        if (arrival !== null && (shown.doorsMs !== arrival[0] || shown.liveMs !== arrival[1])) {
          violations.push(`${where}: Doors and Live read ${clock(shown.doorsMs)} and ${clock(shown.liveMs)}, the arrival is saved ${clock(arrival[0])} to ${clock(arrival[1])}`);
        }
        if (setup !== null && shown.setupStartMs !== setup[0]) violations.push(`${where}: Setup reads ${clock(shown.setupStartMs)}, saved from ${clock(setup[0])}`);
        if (setup !== null && arrival === null && shown.doorsMs !== setup[1]) violations.push(`${where}: Doors reads ${clock(shown.doorsMs)}, the Setup is saved to ${clock(setup[1])}`);
        if (breakdown !== null && shown.clearDownMs !== breakdown[0]) violations.push(`${where}: Clear-down reads ${clock(shown.clearDownMs)}, saved from ${clock(breakdown[0])}`);
      }
    }
    expect(report(violations)).toEqual([]);
  }, LONG);

  it("writes exactly the phases whose span the person moved, to the span the markers now show, and never a saved phase it does not show", () => {
    const violations: string[] = [];
    for (const one of cases()) {
      const expected: string[] = [];
      // Doors is the time guests arrive: a Doors move that cannot set the
      // event's arrival (kept: held by another booking of the event) saves
      // nothing, its Setup included.
      const doorsWithoutArrival = one.marker === "doors" && targetOf(one.shape, "arrival", one.slot) === "kept";
      // And Live ends the arrival that starts at Doors: Live alone writes the
      // arrival only where the event already holds it starting where Doors
      // stands. Anywhere else Doors is only drawn (the default, a Setup's end,
      // a saved start cut to the booking's), and Live alone plans nothing.
      const arrivalStart = one.shape.placements.arrival?.startsAt ?? null;
      const liveWithoutDoors = one.marker === "live" && (arrivalStart === null || Date.parse(arrivalStart) !== one.before.doorsMs);
      for (const key of doorsWithoutArrival || liveWithoutDoors ? [] : BOUNDED[one.marker] ?? []) {
        const span = spanOf(one.after, key);
        if (sameSpan(spanOf(one.before, key), span)) continue;
        // Markers left crossed describe no span: nothing to write.
        if (span[1] < span[0]) continue;
        const target = targetOf(one.shape, key, one.slot);
        if (target === "kept") continue;
        const minutes = Math.round((span[1] - span[0]) / MIN);
        if (target === "create" && minutes === 0) continue;
        const op = target === "create" ? "create" : minutes === 0 ? "delete" : "update";
        expected.push(`${op} ${key}${target === "create" ? "" : ` (${target.phaseId.slice(-2)})`} ${clock(span[0])} +${String(minutes)}m`);
      }
      // Changes first and the one new phase last, the order the request lists them in.
      const ordered = [...expected.filter((line) => !line.startsWith("create")), ...expected.filter((line) => line.startsWith("create"))];
      const planned = one.writes.map(describeWrite);
      if (JSON.stringify(planned) !== JSON.stringify(ordered)) {
        violations.push(`${one.where}: planned [${planned.join(", ")}], expected [${ordered.join(", ")}]`);
      }
    }
    expect(report(violations)).toEqual([]);
  }, LONG);

  it("the API takes every plan; the eight kinds stay eight, nothing else moves, and the markers then show what the person set", async () => {
    const violations: string[] = [];
    for (const one of cases()) {
      if (one.writes.length === 0) continue;
      stored = [...one.shape.phases];
      createdCount = 0;
      const outcome = await save(one.writes, one.shape.phases, one.slot);
      if (outcome.kind !== "saved") {
        violations.push(`${one.where}: the server answered ${outcome.kind}`);
        continue;
      }
      const saved = outcome.phases;
      const byId = (list: readonly EventPhase[]): string => JSON.stringify([...list].sort((a, b) => a.id.localeCompare(b.id)));
      if (byId(saved) !== byId(stored)) violations.push(`${one.where}: the ribbon's copy differs from the server's`);
      const keys = stored.flatMap((phase) => (phase.templateKey === null ? [] : [phase.templateKey]));
      if (keys.length !== 8 || new Set(keys).size !== 8) violations.push(`${one.where}: template kinds now ${keys.join(",")}`);
      const written = new Set(one.writes.map((write) => write.phaseId));
      for (const phase of one.shape.phases) {
        if (written.has(phase.id)) continue;
        const now = stored.find((candidate) => candidate.id === phase.id);
        if (JSON.stringify(now) !== JSON.stringify(phase)) violations.push(`${one.where}: ${phase.name} changed without being moved`);
      }
      const shown = deriveRibbonHandles(one.slot, phaseInputsFor(stored));
      for (const write of one.writes) {
        if (!sameSpan(spanOf(shown, write.templateKey), spanOf(one.after, write.templateKey))) {
          violations.push(`${one.where}: after saving, ${write.templateKey} shows ${spanOf(shown, write.templateKey).map(clock).join("-")}`);
        }
      }
      // Saved markers stay put, and so does the moved one where it was written;
      // a marker still at its default may give way to what was saved.
      const moved = one.writes.some((write) => (BOUNDED[one.marker] ?? []).includes(write.templateKey));
      const holding = [...savedMarkers(one.shape, one.slot), ...(moved ? [one.marker] : [])];
      for (const marker of holding) {
        if (markerMs(shown, marker) !== markerMs(one.after, marker)) {
          violations.push(`${one.where}: after saving, ${marker} reads ${clock(markerMs(shown, marker))}, left at ${clock(markerMs(one.after, marker))}`);
        }
      }
      const again = ribbonPhaseWrites(shown, phaseInputsFor(stored), one.slot);
      if (again.length > 0) violations.push(`${one.where}: planning again with no movement gives ${again.map(describeWrite).join(", ")}`);
    }
    expect(report(violations)).toEqual([]);
  }, LONG);

  it("never stores a Doors time nobody set: whenever a plan writes the arrival and Doors did not move, it writes the start the event already held, and that is often", () => {
    const violations: string[] = [];
    /** Plans that wrote the arrival with Doors unmoved, from the start the event held. */
    let keptStart = 0;
    for (const one of cases()) {
      const held = one.shape.placements.arrival?.startsAt ?? null;
      if (one.after.doorsMs !== one.before.doorsMs) continue;
      for (const write of one.writes) {
        if (write.templateKey !== "arrival") continue;
        if (held === null || Date.parse(write.startsAt) !== Date.parse(held)) {
          violations.push(`${one.where}: writes the arrival from ${clock(Date.parse(write.startsAt))}, the event held ${held === null ? "no start" : clock(Date.parse(held))}, and Doors did not move`);
        } else {
          keptStart += 1;
        }
      }
    }
    expect(report(violations)).toEqual([]);
    // The promise is not kept by refusing everything: Live alone still saves
    // where the event holds the arrival starting at Doors.
    expect(keptStart).toBeGreaterThanOrEqual(1000);
  }, LONG);

  it("Live alone where Doors is only drawn plans nothing and names Doors as drawn, often; with Doors set at the time shown it writes the arrival alone, from Doors to the Live asked for, and the server takes it", async () => {
    const violations: string[] = [];
    /** Plans that would have stored Doors as drawn, and planned nothing. */
    let refused = 0;
    /** The same markers with Doors set at the time shown (the line's control), saved. */
    let setAndSaved = 0;
    for (const one of cases()) {
      const inputs = phaseInputsFor(one.shape.phases);
      const doorsMoved = one.after.doorsMs !== one.before.doorsMs;
      const plan = planRibbonPhases(one.after, inputs, one.slot);
      if (plan.doorsUnset === null) continue;
      refused += 1;
      if (plan.writes.length > 0 || doorsMoved || plan.doorsUnset !== one.after.doorsMs) {
        violations.push(`${one.where}: asks for Doors at ${clock(plan.doorsUnset)} yet plans ${plan.writes.map(describeWrite).join(", ") || "nothing"}`);
        continue;
      }
      const withDoors = planRibbonPhases(one.after, inputs, one.slot, [], { doorsSet: true });
      const expected = `${clock(one.after.doorsMs)} +${String(Math.round((one.after.liveMs - one.after.doorsMs) / MIN))}m`;
      const planned = withDoors.writes.map(describeWrite);
      // The arrival alone (collapsed to no length where Live was put onto Doors).
      const arrivalAlone = planned.length === 1 && /^(update|delete) arrival /u.test(planned[0] ?? "") && (planned[0] ?? "").endsWith(expected);
      if (withDoors.doorsUnset !== null || !arrivalAlone) {
        violations.push(`${one.where}: with Doors set at ${clock(one.after.doorsMs)}, plans [${planned.join(", ")}], expected the arrival alone at ${expected}`);
        continue;
      }
      stored = [...one.shape.phases];
      createdCount = 0;
      const outcome = await save(withDoors.writes, one.shape.phases, one.slot);
      if (outcome.kind !== "saved") {
        violations.push(`${one.where}: with Doors set, the server answered ${outcome.kind}`);
        continue;
      }
      const shown = deriveRibbonHandles(one.slot, phaseInputsFor(stored));
      if (shown.doorsMs !== one.after.doorsMs || shown.liveMs !== one.after.liveMs) {
        violations.push(`${one.where}: with Doors set and saved, Doors and Live read ${clock(shown.doorsMs)} and ${clock(shown.liveMs)}, set at ${clock(one.after.doorsMs)} and ${clock(one.after.liveMs)}`);
        continue;
      }
      setAndSaved += 1;
    }
    expect(report(violations)).toEqual([]);
    // The drawn Doors is met often, and every time the line's control saves.
    expect(refused).toBeGreaterThanOrEqual(1000);
    expect(setAndSaved).toBe(refused);
  }, LONG);

  it("a save that gets no answer is known by reading the event again: whole when the server wrote it, untouched when it did not, and the same save sent again is refused, never made twice", async () => {
    const violations: string[] = [];
    const steps = [{ minutes: -15, fine: false }, { minutes: 60, fine: false }];
    for (const one of cases(steps)) {
      if (one.writes.length === 0) continue;
      const move = moveOf(one.writes, one.shape.phases, one.slot);
      stored = [...one.shape.phases];
      createdCount = 0;
      const written = await save(one.writes, one.shape.phases, one.slot);
      const whole = written.kind === "saved" ? written.phases : [];
      for (const lost of ["refuse", "lose"] as const) {
        const where = `${one.where}, answer ${lost === "refuse" ? "refused unwritten" : "lost after writing"}`;
        stored = [...one.shape.phases];
        createdCount = 0;
        answering = lost;
        const outcome = await save(one.writes, one.shape.phases, one.slot);
        answering = "write";
        if (outcome.kind !== "unanswered") violations.push(`${where}: the save was ${outcome.kind}`);
        const landed = ribbonMoveLanded(move, stored, one.shape.phases);
        if (landed !== (lost === "lose")) violations.push(`${where}: read again, it says ${landed ? "landed" : "not landed"}`);
        const expected = lost === "lose" ? whole : one.shape.phases;
        if (JSON.stringify(stored) !== JSON.stringify(expected)) violations.push(`${where}: the event is neither as it began nor as the whole move`);
        if (lost === "lose") {
          // The person's copy is from before the save: the same save again must not write twice.
          const again = await save(one.writes, one.shape.phases, one.slot);
          if (again.kind !== "changed") violations.push(`${where}: sent again, the save was ${again.kind}`);
          if (JSON.stringify(stored) !== JSON.stringify(whole)) violations.push(`${where}: sent again, the event changed`);
        }
      }
    }
    expect(report(violations)).toEqual([]);
  }, LONG);
});

describe("a dinner with its Setup saved hours before the booking, step by step", () => {
  // A retirement dinner: the booking 18:30 to 23:30 in
  // the Grand Hall, the eight default phases, a Setup added at 14:00 for four
  // hours and the template Dinner placed at 18:30 for five hours.
  function dinnerEvent(): EventPhase[] {
    const phases = defaultPhases().map((phase) =>
      phase.templateKey === "dinner" ? { ...phase, spaceId: ROOM, startsAt: at("18:30"), durationMinutes: 300 } : phase);
    phases.push(row({ id: SETUP_ID, name: "Setup", sortOrder: 8, spaceId: ROOM, startsAt: at("14:00"), durationMinutes: 240 }));
    return phases;
  }

  it("Doors, then Clear-down, change the arrival and breakdown phases and leave the saved Setup alone; a click then plans nothing", async () => {
    stored = dinnerEvent();
    createdCount = 0;
    const setupBefore = stored.find((phase) => phase.id === SETUP_ID);

    let phases: readonly EventPhase[] = stored;
    let handles = deriveRibbonHandles(SLOT, phaseInputsFor(phases));
    expect(handles).toEqual({
      setupStartMs: Date.parse(at("18:30")),
      doorsMs: Date.parse(at("19:30")),
      liveMs: Date.parse(at("20:00")),
      clearDownMs: Date.parse(at("22:30")),
      endMs: Date.parse(at("23:30")),
    });

    const doors = ribbonPhaseWrites(moveRibbonHandle(handles, "doors", Date.parse(at("19:15"))), phaseInputsFor(phases), SLOT);
    expect(doors.map(describeWrite)).toEqual(["update arrival (01) 19:15 +45m"]);
    const first = await save(doors, phases, SLOT);
    if (first.kind !== "saved") throw new Error(`Doors was ${first.kind}`);
    phases = first.phases;

    handles = deriveRibbonHandles(SLOT, phaseInputsFor(phases));
    const clearDown = ribbonPhaseWrites(moveRibbonHandle(handles, "clear-down", Date.parse(at("22:45"))), phaseInputsFor(phases), SLOT);
    expect(clearDown.map(describeWrite)).toEqual(["update breakdown (08) 22:45 +45m"]);
    const second = await save(clearDown, phases, SLOT);
    if (second.kind !== "saved") throw new Error(`Clear-down was ${second.kind}`);
    phases = second.phases;

    handles = deriveRibbonHandles(SLOT, phaseInputsFor(phases));
    expect(ribbonPhaseWrites(handles, phaseInputsFor(phases), SLOT)).toEqual([]);
    expect(moveMock.mock.calls.map((call: unknown[]) => (call[1] as EventPhaseMove).create)).toEqual([undefined, undefined]);
    expect(stored).toHaveLength(9);
    expect(stored.find((phase) => phase.id === SETUP_ID)).toEqual(setupBefore);
    // The phases the ribbon timed are now in the booking's room, so the Diary
    // carries them when it moves the booking.
    expect(stored.filter((phase) => phase.templateKey === "arrival" || phase.templateKey === "breakdown")
      .map((phase) => [phase.templateKey, phase.name, phase.spaceId, phase.startsAt, phase.durationMinutes])).toEqual([
      ["arrival", "Arrival", ROOM, at("19:15"), 45],
      ["breakdown", "Breakdown", ROOM, at("22:45"), 45],
    ]);
  });

  it("then the booking's end is pulled in to 23:00: the saved clear-down still stands at 22:45, and its own marker moves it within the booking", () => {
    stored = dinnerEvent().map((phase) => (phase.templateKey === "breakdown" ? { ...phase, spaceId: ROOM, startsAt: at("22:45"), durationMinutes: 45 } : phase));
    const cut = { spaceId: ROOM, startMs: SLOT.startMs, endMs: Date.parse(at("23:00")) };
    const handles = deriveRibbonHandles(cut, phaseInputsFor(stored));
    expect(clock(handles.clearDownMs)).toBe("22:45");
    expect(ribbonPhaseWrites(handles, phaseInputsFor(stored), cut)).toEqual([]);
    const later = ribbonPhaseWrites(moveRibbonHandle(handles, "clear-down", Date.parse(at("22:50")), { fine: true }), phaseInputsFor(stored), cut);
    expect(later.map(describeWrite)).toEqual(["update breakdown (08) 22:50 +10m"]);
  });
});

describe("Doors when the event's arrival cannot be written from this booking", () => {
  // Doors is the time guests arrive: a Doors move that cannot set the arrival
  // saves nothing, not a Setup on its own. The event has two dinners in the
  // Grand Hall on two days, and its one arrival was saved on the first.
  const firstDay: Slot = { label: "first day", spaceId: ROOM, startMs: Date.parse(at("18:30")), endMs: Date.parse(at("23:30")) };
  const secondDay: Slot = { label: "second day", spaceId: ROOM, startMs: firstDay.startMs + 24 * 60 * MIN, endMs: firstDay.endMs + 24 * 60 * MIN };
  const heldOnTheFirstDay = [{ spaceId: ROOM, startMs: firstDay.startMs, endMs: firstDay.endMs }];
  function withArrival(spaceId: string, setup: EventPhase | null): EventPhase[] {
    const phases = defaultPhases().map((phase) => (phase.templateKey === "arrival" ? { ...phase, spaceId, startsAt: at("19:00"), durationMinutes: 30 } : phase));
    return setup === null ? phases : [...phases, setup];
  }
  /** The second day's Doors moved a quarter hour earlier than where the markers show it. */
  function doorsEarlier(phases: readonly EventPhase[], others: readonly { spaceId: string; startMs: number; endMs: number }[]): readonly RibbonPhaseWrite[] {
    const inputs = phaseInputsFor(phases);
    const handles = deriveRibbonHandles(secondDay, inputs);
    return ribbonPhaseWrites(moveRibbonHandle(handles, "doors", handles.doorsMs - 15 * MIN), inputs, secondDay, others);
  }

  it("with no Setup on the event, plans nothing when the first day's booking holds the arrival", () => {
    expect(doorsEarlier(withArrival(ROOM, null), heldOnTheFirstDay)).toEqual([]);
  });

  it("with a Setup that has no time, plans nothing when the first day's booking holds the arrival, and leaves the Setup untimed", () => {
    const untimedSetup = row({ id: SETUP_ID, name: "Setup", sortOrder: 8, spaceId: null, startsAt: null, durationMinutes: 60 });
    expect(doorsEarlier(withArrival(ROOM, untimedSetup), heldOnTheFirstDay)).toEqual([]);
  });

  it("with the arrival in another room where the event has a live booking, plans nothing", () => {
    const saloon = [{ spaceId: OTHER_ROOM, startMs: firstDay.startMs, endMs: firstDay.endMs }];
    expect(doorsEarlier(withArrival(OTHER_ROOM, null), saloon)).toEqual([]);
  });

  it("with the arrival in a room the event no longer holds (its option there given up), sets the arrival again in this room", () => {
    const phases = withArrival(OTHER_ROOM, null);
    const writes = doorsEarlier(phases, []);
    expect(writes.map((write) => `${write.op} ${write.templateKey}`)).toEqual(["update arrival", "create setup"]);
    expect(moveOf(writes, phases, secondDay).changes.map((change) => change.write.spaceId)).toEqual([ROOM]);
  });
});

describe("a phase left behind by its booking", () => {
  // The dinner's Clear-down was saved 22:45 to 23:30 in the Grand Hall; then
  // its booking's end was pulled in to 22:30, so the Clear-down lies wholly
  // after it.
  const cut: Slot = { label: "cut to 18:30 to 22:30", spaceId: ROOM, startMs: Date.parse(at("18:30")), endMs: Date.parse(at("22:30")) };
  function leftBehind(spaceId: string | null): EventPhase[] {
    return defaultPhases().map((phase) => (phase.templateKey === "breakdown" ? { ...phase, spaceId, startsAt: at("22:45"), durationMinutes: 45 } : phase));
  }
  /** Clear-down moved a quarter hour earlier than where the markers show it. */
  function clearDownEarlier(phases: readonly EventPhase[], others: readonly { spaceId: string; startMs: number; endMs: number }[] = []): readonly RibbonPhaseWrite[] {
    const inputs = phaseInputsFor(phases);
    const handles = deriveRibbonHandles(cut, inputs);
    return ribbonPhaseWrites(moveRibbonHandle(handles, "clear-down", handles.clearDownMs - 15 * MIN), inputs, cut, others);
  }

  it("is not drawn, and its own marker writes it again, to the span the markers show: one write", async () => {
    const phases = leftBehind(ROOM);
    expect(clock(deriveRibbonHandles(cut, phaseInputsFor(phases)).clearDownMs)).toBe("21:30");
    const writes = clearDownEarlier(phases);
    expect(writes.map(describeWrite)).toEqual(["update breakdown (08) 21:15 +75m"]);
    stored = [...phases];
    createdCount = 0;
    const outcome = await save(writes, phases, cut);
    expect(outcome.kind).toBe("saved");
    expect(stored.find((phase) => phase.templateKey === "breakdown")).toMatchObject({ spaceId: ROOM, startsAt: at("21:15"), durationMinutes: 75 });
  });

  it("is that booking's when another live booking of the event in the same room holds it: nothing is written", () => {
    const later = { spaceId: ROOM, startMs: Date.parse(at("22:30")), endMs: Date.parse(at("23:45")) };
    expect(clearDownEarlier(leftBehind(ROOM), [later])).toEqual([]);
  });

  it("is still this booking's to write when the event's other booking at that hour is in another room", () => {
    const saloon = { spaceId: OTHER_ROOM, startMs: Date.parse(at("22:30")), endMs: Date.parse(at("23:45")) };
    expect(clearDownEarlier(leftBehind(ROOM), [saloon]).map(describeWrite)).toEqual(["update breakdown (08) 21:15 +75m"]);
  });

  it("with a time and no room, left on the old day when its booking moved weeks away, is set again by its marker, in the booking's room", () => {
    // The booking now stands four weeks later; the Clear-down kept its day, with no room.
    const weeksLater: Slot = { label: "four weeks later", spaceId: ROOM, startMs: cut.startMs + 28 * 24 * 60 * MIN, endMs: cut.endMs + 28 * 24 * 60 * MIN };
    const phases = leftBehind(null);
    const inputs = phaseInputsFor(phases);
    const handles = deriveRibbonHandles(weeksLater, inputs);
    const writes = ribbonPhaseWrites(moveRibbonHandle(handles, "clear-down", handles.clearDownMs - 15 * MIN), inputs, weeksLater);
    expect(writes.map((write) => [write.op, write.templateKey, write.phaseId?.slice(-2)])).toEqual([["update", "breakdown", "08"]]);
    expect(moveOf(writes, phases, weeksLater).changes.map((change) => change.write.spaceId)).toEqual([ROOM]);
  });

  it("a Setup left outside the booking, and a keyed phase in another room, are kept: nothing is written over them", () => {
    const setupBefore = [...defaultPhases(), row({ id: SETUP_ID, name: "Setup", sortOrder: 8, spaceId: ROOM, startsAt: at("14:00"), durationMinutes: 240 })];
    const doorsWrites = (phases: readonly EventPhase[]): readonly string[] => {
      const inputs = phaseInputsFor(phases);
      const handles = deriveRibbonHandles(cut, inputs);
      return ribbonPhaseWrites(moveRibbonHandle(handles, "doors", handles.doorsMs - 15 * MIN), inputs, cut).map((write) => `${write.op} ${write.templateKey}`);
    };
    expect(doorsWrites(setupBefore)).toEqual(["update arrival"]);
    const saloon = { spaceId: OTHER_ROOM, startMs: cut.startMs - 24 * 60 * MIN, endMs: cut.endMs - 24 * 60 * MIN };
    expect(clearDownEarlier(leftBehind(OTHER_ROOM), [saloon])).toEqual([]);
  });

  it("a keyed phase in a room where the event has no live booking left is set again by its own marker, into the booking's room", () => {
    const phases = leftBehind(OTHER_ROOM);
    const writes = clearDownEarlier(phases);
    expect(writes.map(describeWrite)).toEqual(["update breakdown (08) 21:15 +75m"]);
    expect(moveOf(writes, phases, cut).changes.map((change) => change.write.spaceId)).toEqual([ROOM]);
  });

  it("an event with none of the three phases plans two to make, and the request carries neither rather than one", () => {
    const bare = defaultPhases().filter((phase) => phase.templateKey !== "arrival" && phase.templateKey !== "breakdown");
    const inputs = phaseInputsFor(bare);
    const handles = deriveRibbonHandles(SLOT, inputs);
    const writes = ribbonPhaseWrites(moveRibbonHandle(handles, "doors", handles.doorsMs - 15 * MIN), inputs, SLOT);
    expect(writes.map((write) => `${write.op} ${write.templateKey}`)).toEqual(["create setup", "create arrival"]);
    expect(ribbonPhaseMove(writes, bare, bookingOf(SLOT))).toBeNull();
  });
});

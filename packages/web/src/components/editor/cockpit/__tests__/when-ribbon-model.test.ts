import { describe, expect, it } from "vitest";
import type { CalendarResponse } from "@omnitwin/types";
import {
  MIN_INGOT_DURATION_MS,
  RIBBON_HANDLE_DEFAULTS,
  beginRibbonDrag,
  buildClientRibbonDay,
  buildRibbonDay,
  CLIENT_DRAFT_SLOT_ID,
  deriveRibbonHandles,
  dropRibbonDrag,
  eventBookingElsewhere,
  moveRibbonDrag,
  moveRibbonHandle,
  planRibbonPhases,
  resolveTurnaroundGuideline,
  ribbonBookingTitle,
  ribbonPhaseWrites,
  ribbonStampedMarkers,
  typedRibbonDrag,
  type RibbonHandle,
  type RibbonHandles,
  type RibbonPhaseInput,
  type RibbonPhaseWrite,
} from "../when-ribbon-model.js";

// ---------------------------------------------------------------------------
// The When ribbon's pure model (Day Board S2) — tests written FIRST.
//
// Everything the ribbon believes is decided here, deterministically: which
// booking is the plan's ingot, which bookings are ghosts, where the hard
// (inked) exclusion zones and the hatched guideline buffers sit, how a drag
// proposal snaps/clamps/records overshoot for the rubber-band, and what a
// release commits. The DOM shell only converts pixels to milliseconds.
//
// Doctrine pinned here:
//  - Ink-vs-ink is DB truth → HARD clamp (the bounce).
//  - Turnaround is guidance → soft flag, never a clamp (the team judges).
//  - A pencil under an ink is a warning, never a block (diary parity).
//  - Buffers mirror the server engine EXACTLY: ink occupancies only, rule
//    resolved for the INCOMING side's eventType, most-specific wins, ties
//    toward the largest minutes.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const OTHER_ROOM = "00000000-0000-4000-8000-0000000000a2";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const GHOST = "00000000-0000-4000-8000-0000000000c1";
const GHOST_2 = "00000000-0000-4000-8000-0000000000c2";

const MIN = 60_000;
/** Noon UTC, a September Wednesday — 13:00 venue wall time. */
const NOON = Date.parse("2026-09-16T12:00:00.000Z");

function booking(
  id: string,
  startMs: number,
  endMs: number,
  overrides: Record<string, unknown> = {},
): CalendarResponse["entries"][number] {
  return {
    entryType: "booking",
    id,
    spaceId: ROOM,
    kind: "ink",
    status: "active",
    state: "ink",
    title: `Booking ${id.slice(-2)}`,
    eventType: "dinner",
    startsAt: new Date(startMs).toISOString(),
    endsAt: new Date(endMs).toISOString(),
    rank: null,
    jointFlag: false,
    decisionAt: null,
    ownerUserId: null,
    nextAction: null,
    nextActionDueAt: null,
    eventId: null,
    seriesId: null,
    ...overrides,
  } as CalendarResponse["entries"][number];
}

function response(
  entries: CalendarResponse["entries"],
  turnaroundRules?: CalendarResponse["turnaroundRules"],
): CalendarResponse {
  return {
    venueId: VENUE,
    range: {
      from: new Date(NOON - 24 * 60 * MIN).toISOString(),
      to: new Date(NOON + 24 * 60 * MIN).toISOString(),
    },
    rooms: [
      { id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: OTHER_ROOM, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries,
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
      },
    },
    ...(turnaroundRules === undefined ? {} : { turnaroundRules }),
  };
}

const HOUSE_RULES = [
  { spaceId: null, eventType: null, name: "House default", minutes: 90, isActive: true },
  { spaceId: ROOM, eventType: null, name: "Grand Hall", minutes: 120, isActive: true },
  { spaceId: ROOM, eventType: "wedding", name: "Grand Hall wedding", minutes: 180, isActive: true },
];

function selfBooking(startMs: number, endMs: number, overrides: Record<string, unknown> = {}) {
  return booking(SELF, startMs, endMs, { eventId: EVENT, ...overrides });
}

// --- rule resolution: the server engine's semantics, mirrored --------------

describe("resolveTurnaroundGuideline", () => {
  it("falls back to the house-wide default", () => {
    const hit = resolveTurnaroundGuideline(HOUSE_RULES, OTHER_ROOM, "dinner");
    expect(hit).toEqual({ minutes: 90, name: "House default" });
  });

  it("a space rule beats the default; space+type beats space", () => {
    expect(resolveTurnaroundGuideline(HOUSE_RULES, ROOM, "dinner")?.minutes).toBe(120);
    expect(resolveTurnaroundGuideline(HOUSE_RULES, ROOM, "wedding")?.minutes).toBe(180);
  });

  it("a typed rule never matches a null incoming eventType", () => {
    const rules = [
      { spaceId: null, eventType: "wedding", name: "Weddings", minutes: 180, isActive: true },
    ];
    expect(resolveTurnaroundGuideline(rules, ROOM, null)).toBeNull();
  });

  it("inactive rules are ignored; ties resolve toward the LARGEST minutes", () => {
    const rules = [
      { spaceId: ROOM, eventType: null, name: "Old", minutes: 240, isActive: false },
      { spaceId: ROOM, eventType: null, name: "Short", minutes: 60, isActive: true },
      { spaceId: ROOM, eventType: null, name: "Long", minutes: 150, isActive: true },
    ];
    expect(resolveTurnaroundGuideline(rules, ROOM, "dinner")).toEqual({
      minutes: 150,
      name: "Long",
    });
  });

  it("no rules → null (guidelines unavailable, not zero)", () => {
    expect(resolveTurnaroundGuideline(undefined, ROOM, "dinner")).toBeNull();
    expect(resolveTurnaroundGuideline([], ROOM, "dinner")).toBeNull();
  });
});

// --- day construction ------------------------------------------------------

describe("buildRibbonDay", () => {
  it("finds the plan's booking by eventId and anchors the day on it", () => {
    const day = buildRibbonDay(
      response([selfBooking(NOON, NOON + 120 * MIN)], HOUSE_RULES),
      EVENT,
      ROOM,
    );
    expect(day?.self.id).toBe(SELF);
    expect(day?.range.fromMs).toBeLessThanOrEqual(NOON);
    expect(day?.range.toMs).toBeGreaterThan(NOON + 120 * MIN);
  });

  it("names a booking stored without a title by its event, else as untitled, the bar and every ghost alike (API-9)", () => {
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON, NOON + 60 * MIN, { title: "", eventName: "Chamber dinner" }),
          booking(GHOST, NOON + 120 * MIN, NOON + 180 * MIN, { title: "   ", eventName: " Burns supper " }),
          booking(GHOST_2, NOON + 240 * MIN, NOON + 300 * MIN, { title: "", eventName: "  " }),
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    expect(day?.self.title).toBe("Chamber dinner");
    expect(day?.ghosts.map((ghost) => ghost.title)).toEqual(["Burns supper", "Untitled booking"]);
    // A title, even beside an event name, is the booking's own.
    expect(ribbonBookingTitle("Speeches", "Chamber dinner", "Untitled booking")).toBe("Speeches");
    expect(ribbonBookingTitle("", undefined, "Untitled booking")).toBe("Untitled booking");
    // Shown without the spaces it was stored with (GET /calendar keeps a title as stored).
    expect(ribbonBookingTitle("  Speeches ", "Chamber dinner", "Untitled booking")).toBe("Speeches");
  });

  it("no booking carries the plan's eventId → null (the not-in-the-Diary state)", () => {
    expect(buildRibbonDay(response([booking(GHOST, NOON, NOON + 60 * MIN)]), EVENT, ROOM)).toBeNull();
  });

  it("the bar is the event's booking in the plan's own room: the Saloon's booking of the same event, though it starts first, is never the Grand Hall's bar", () => {
    const SALOON_BOOKING = "00000000-0000-4000-8000-0000000000b2";
    // The calendar lists by start, then id: the Saloon's booking comes first.
    const saloon = booking(SALOON_BOOKING, NOON, NOON + 120 * MIN, { eventId: EVENT, spaceId: OTHER_ROOM });
    const both = response([saloon, selfBooking(NOON + 15 * MIN, NOON + 135 * MIN)]);
    const hall = buildRibbonDay(both, EVENT, ROOM);
    expect([hall?.self.id, hall?.spaceId, hall?.self.startMs]).toEqual([SELF, ROOM, NOON + 15 * MIN]);
    const saloonPlan = buildRibbonDay(both, EVENT, OTHER_ROOM);
    expect([saloonPlan?.self.id, saloonPlan?.spaceId]).toEqual([SALOON_BOOKING, OTHER_ROOM]);
    // A booking kept from an earlier read stays on the bar only while it stands in this room.
    expect(buildRibbonDay(both, EVENT, ROOM, SALOON_BOOKING)?.self.id).toBe(SELF);
    // With none of the event's bookings in the plan's room the bar is empty, whatever another room holds.
    expect(buildRibbonDay(response([saloon]), EVENT, ROOM)).toBeNull();
    expect(eventBookingElsewhere(response([saloon]), EVENT, ROOM)).toEqual({ room: "Saloon", startMs: NOON, more: 0 });
    expect(eventBookingElsewhere(response([saloon]), EVENT, OTHER_ROOM)).toBeNull();
    expect(eventBookingElsewhere(response([{ ...saloon, status: "released" } as CalendarResponse["entries"][number]]), EVENT, ROOM)).toBeNull();
    expect(eventBookingElsewhere(response([booking(GHOST, NOON, NOON + 60 * MIN, { spaceId: OTHER_ROOM })]), EVENT, ROOM)).toBeNull();
  });

  it("says where the event is booked when it is not in the plan's room: the soonest booking elsewhere, its room by name, and how many more", () => {
    const THIRD_ROOM = "00000000-0000-4000-8000-0000000000a3";
    const later = booking("00000000-0000-4000-8000-0000000000b4", NOON + 240 * MIN, NOON + 300 * MIN, { eventId: EVENT, spaceId: OTHER_ROOM });
    const sooner = booking("00000000-0000-4000-8000-0000000000b5", NOON + 60 * MIN, NOON + 120 * MIN, { eventId: EVENT, spaceId: THIRD_ROOM });
    // Listed later first; the room of the soonest is not among the rooms the read names.
    expect(eventBookingElsewhere(response([later, sooner]), EVENT, ROOM)).toEqual({ room: null, startMs: NOON + 60 * MIN, more: 1 });
    expect(eventBookingElsewhere(response([later]), EVENT, ROOM)).toEqual({ room: "Saloon", startMs: NOON + 240 * MIN, more: 0 });
  });

  it("keeps the booking on the bar while it is live on the event in this room, takes the event's first live booking here only once that one is gone, and lists the event's other live bookings in every room", () => {
    const SALOON_BOOKING = "00000000-0000-4000-8000-0000000000b2";
    const NEXT_DAY = "00000000-0000-4000-8000-0000000000b3";
    const DAY_MS = 24 * 60 * MIN;
    const saloon = booking(SALOON_BOOKING, NOON, NOON + 120 * MIN, { eventId: EVENT, spaceId: OTHER_ROOM });
    const nextDay = (status: string): CalendarResponse["entries"][number] =>
      booking(NEXT_DAY, NOON + DAY_MS, NOON + DAY_MS + 120 * MIN, { eventId: EVENT, status });
    const all = response([saloon, selfBooking(NOON + 15 * MIN, NOON + 135 * MIN), nextDay("active")]);
    expect(buildRibbonDay(all, EVENT, ROOM)?.self.id).toBe(SELF);
    const kept = buildRibbonDay(all, EVENT, ROOM, NEXT_DAY);
    expect([kept?.self.id, kept?.spaceId, kept?.self.startMs]).toEqual([NEXT_DAY, ROOM, NOON + DAY_MS]);
    expect(kept?.otherBookings).toEqual([
      { spaceId: OTHER_ROOM, startMs: NOON, endMs: NOON + 120 * MIN },
      { spaceId: ROOM, startMs: NOON + 15 * MIN, endMs: NOON + 135 * MIN },
    ]);
    const released = response([saloon, selfBooking(NOON + 15 * MIN, NOON + 135 * MIN), nextDay("released")]);
    const fallen = buildRibbonDay(released, EVENT, ROOM, NEXT_DAY);
    expect(fallen?.self.id).toBe(SELF);
    expect(fallen?.otherBookings).toEqual([{ spaceId: OTHER_ROOM, startMs: NOON, endMs: NOON + 120 * MIN }]);
  });

  it("ghosts are the same room's bookings; other rooms and self are excluded", () => {
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON, NOON + 60 * MIN),
          booking(GHOST, NOON + 120 * MIN, NOON + 180 * MIN),
          booking(GHOST_2, NOON + 120 * MIN, NOON + 180 * MIN, { spaceId: OTHER_ROOM }),
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    expect(day?.ghosts.map((ghost) => ghost.id)).toEqual([GHOST]);
  });

  it("a booking read for another day is a ghost too: a move past midnight can land on it", () => {
    const day = buildRibbonDay(
      response([selfBooking(NOON, NOON + 60 * MIN), booking(GHOST, NOON + 780 * MIN, NOON + 900 * MIN)], HOUSE_RULES),
      EVENT,
      ROOM,
    );
    if (day === null) throw new Error("fixture day");
    expect(day.range.toMs).toBeLessThan(NOON + 780 * MIN);
    expect(typedRibbonDrag(day, day.self, NOON + 720 * MIN, NOON + 840 * MIN).ok).toBe(false);
    // Moved there an hour at a time, it stops at that booking.
    expect(moveRibbonDrag(beginRibbonDrag("move", day.self), day, 750 * MIN, false).proposedEndMs).toBe(NOON + 780 * MIN);
  });

  it("ink ghosts are HARD exclusions for an ink self, warnings for a pencil self", () => {
    const inkGhost = booking(GHOST, NOON + 120 * MIN, NOON + 180 * MIN);
    const asInk = buildRibbonDay(
      response([selfBooking(NOON, NOON + 60 * MIN), inkGhost], HOUSE_RULES),
      EVENT,
      ROOM,
    );
    expect(asInk?.ghosts[0]?.exclusion).toBe("hard");

    const asPencil = buildRibbonDay(
      response(
        [selfBooking(NOON, NOON + 60 * MIN, { kind: "hold", state: "hold" }), inkGhost],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    expect(asPencil?.ghosts[0]?.exclusion).toBe("warning");
  });

  it("a pencil ghost is never an exclusion — holds overlap by design", () => {
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON, NOON + 60 * MIN),
          booking(GHOST, NOON + 120 * MIN, NOON + 180 * MIN, { kind: "hold", state: "hold" }),
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    expect(day?.ghosts[0]?.exclusion).toBe("none");
  });

  it("buffers hug ink ghosts only, sized by the engine's own resolution: incoming side's type", () => {
    // Ghost is a wedding — the buffer BEFORE it protects the changeover INTO
    // the wedding (180m); the buffer AFTER it protects the changeover into
    // the incoming self, a dinner (120m in this room).
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON, NOON + 60 * MIN),
          booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN, { eventType: "wedding" }),
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    const before = day?.buffers.find((buffer) => buffer.side === "before");
    const after = day?.buffers.find((buffer) => buffer.side === "after");
    expect(before?.minutes).toBe(180);
    expect(before?.endMs).toBe(NOON + 300 * MIN);
    expect(after?.minutes).toBe(120);
    expect(after?.startMs).toBe(NOON + 420 * MIN);
    expect(day?.guidelinesAvailable).toBe(true);
  });

  it("a pencil self earns no buffers — the engine never measures pencil turnarounds", () => {
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON, NOON + 60 * MIN, { kind: "hold", state: "hold" }),
          booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN),
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    expect(day?.buffers).toEqual([]);
  });

  it("without rules on the response, buffers are absent and honestly flagged unavailable", () => {
    const day = buildRibbonDay(
      response([selfBooking(NOON, NOON + 60 * MIN), booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN)]),
      EVENT,
      ROOM,
    );
    expect(day?.buffers).toEqual([]);
    expect(day?.guidelinesAvailable).toBe(false);
  });

  it("a ghost's occupancy stretches over its event's phases in the room", () => {
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON, NOON + 60 * MIN),
          booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN, { eventId: "00000000-0000-4000-8000-0000000000e2" }),
          {
            entryType: "phase",
            id: "00000000-0000-4000-8000-0000000000f1",
            spaceId: ROOM,
            eventId: "00000000-0000-4000-8000-0000000000e2",
            eventName: "Ghost do",
            name: "Setup",
            startsAt: new Date(NOON + 240 * MIN).toISOString(),
            endsAt: new Date(NOON + 300 * MIN).toISOString(),
            sortOrder: 0,
          } as CalendarResponse["entries"][number],
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    expect(day?.ghosts[0]?.occStartMs).toBe(NOON + 240 * MIN);
    expect(day?.ghosts[0]?.occEndMs).toBe(NOON + 420 * MIN);
  });
});

// --- the drag reducer ------------------------------------------------------

function dayWithGhost(selfOverrides: Record<string, unknown> = {}) {
  const day = buildRibbonDay(
    response(
      [
        selfBooking(NOON, NOON + 120 * MIN, selfOverrides),
        booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN),
      ],
      HOUSE_RULES,
    ),
    EVENT,
    ROOM,
  );
  if (day === null) throw new Error("fixture day did not build");
  return day;
}

describe("moveRibbonDrag", () => {
  it("snaps a move to 15 minutes, preserving duration exactly", () => {
    const day = dayWithGhost();
    const drag = moveRibbonDrag(beginRibbonDrag("move", day.self), day, 22 * MIN, false);
    expect(drag.proposedStartMs).toBe(NOON + 15 * MIN);
    expect(drag.proposedEndMs - drag.proposedStartMs).toBe(120 * MIN);
  });

  it("fine mode snaps to the minute", () => {
    const day = dayWithGhost();
    const drag = moveRibbonDrag(beginRibbonDrag("move", day.self), day, 22.4 * MIN, true);
    expect(drag.proposedStartMs).toBe(NOON + 22 * MIN);
  });

  it("an ink self CLAMPS at an ink ghost's edge and records the overshoot for the rubber-band", () => {
    const day = dayWithGhost();
    // Dragging right by 240m would land 16:00–18:00 over the 17:00 ghost.
    const drag = moveRibbonDrag(beginRibbonDrag("move", day.self), day, 240 * MIN, false);
    expect(drag.proposedEndMs).toBe(NOON + 300 * MIN); // touching, half-open, legal
    expect(drag.overshootMs).toBe(60 * MIN);
  });

  it("clamps from the left too when dragging back across a ghost", () => {
    const day = buildRibbonDay(
      response(
        [
          selfBooking(NOON + 480 * MIN, NOON + 540 * MIN),
          booking(GHOST, NOON + 300 * MIN, NOON + 420 * MIN),
        ],
        HOUSE_RULES,
      ),
      EVENT,
      ROOM,
    );
    if (day === null) throw new Error("fixture");
    const drag = moveRibbonDrag(beginRibbonDrag("move", day.self), day, -120 * MIN, false);
    expect(drag.proposedStartMs).toBe(NOON + 420 * MIN);
    expect(drag.overshootMs).toBe(-60 * MIN);
  });

  it("a pencil self passes UNDER the ink with a warning, never a clamp", () => {
    const day = dayWithGhost({ kind: "hold", state: "hold" });
    const drag = moveRibbonDrag(beginRibbonDrag("move", day.self), day, 240 * MIN, false);
    expect(drag.proposedStartMs).toBe(NOON + 240 * MIN);
    expect(drag.overshootMs).toBe(0);
    expect(drag.coveredInkTitle).not.toBeNull();
  });

  it("entering a hatched buffer sets the soft flag — guidance, not a wall", () => {
    const day = dayWithGhost();
    // Move to 14:30–16:30: the tail sits inside the 120m guideline before the
    // 17:00 ghost (buffer 15:00–17:00) without touching the ghost itself.
    const drag = moveRibbonDrag(beginRibbonDrag("move", day.self), day, 150 * MIN, false);
    expect(drag.overshootMs).toBe(0);
    expect(drag.bufferHit?.minutes).toBe(120);
  });

  it("resize-end honours the minimum duration and clamps at a hard ghost", () => {
    const day = dayWithGhost();
    const shrink = moveRibbonDrag(beginRibbonDrag("resize-end", day.self), day, -600 * MIN, false);
    expect(shrink.proposedEndMs - shrink.proposedStartMs).toBe(MIN_INGOT_DURATION_MS);

    const grow = moveRibbonDrag(beginRibbonDrag("resize-end", day.self), day, 400 * MIN, false);
    expect(grow.proposedEndMs).toBe(NOON + 300 * MIN); // ghost start
    expect(grow.proposedStartMs).toBe(NOON); // the anchored edge never moves
  });

  it("resize-start moves only the opening edge", () => {
    const day = dayWithGhost();
    const drag = moveRibbonDrag(beginRibbonDrag("resize-start", day.self), day, 30 * MIN, false);
    expect(drag.proposedStartMs).toBe(NOON + 30 * MIN);
    expect(drag.proposedEndMs).toBe(NOON + 120 * MIN);
  });
});

describe("dropRibbonDrag", () => {
  it("an unmoved release is a noop — no PATCH, no confirm", () => {
    const day = dayWithGhost();
    const drop = dropRibbonDrag(moveRibbonDrag(beginRibbonDrag("move", day.self), day, 4 * MIN, false), day);
    // 4m snaps back to 0 — unchanged.
    expect(drop.effect).toBe("noop");
  });

  it("a moved ink requires the confirm step — ink resists", () => {
    const day = dayWithGhost();
    const drop = dropRibbonDrag(moveRibbonDrag(beginRibbonDrag("move", day.self), day, 60 * MIN, false), day);
    expect(drop.effect).toBe("commit");
    if (drop.effect !== "commit") return;
    expect(drop.needsInkConfirm).toBe(true);
    expect(drop.startsAt).toBe(new Date(NOON + 60 * MIN).toISOString());
    expect(drop.endsAt).toBe(new Date(NOON + 180 * MIN).toISOString());
  });

  it("a moved pencil commits without the confirm step, carrying its warning", () => {
    const day = dayWithGhost({ kind: "hold", state: "hold" });
    const drop = dropRibbonDrag(moveRibbonDrag(beginRibbonDrag("move", day.self), day, 240 * MIN, false), day);
    expect(drop.effect).toBe("commit");
    if (drop.effect !== "commit") return;
    expect(drop.needsInkConfirm).toBe(false);
    expect(drop.warning).toContain("cannot be confirmed");
  });

  it("a release inside a buffer commits WITH the guideline copy — the team judges", () => {
    const day = dayWithGhost();
    const drop = dropRibbonDrag(moveRibbonDrag(beginRibbonDrag("move", day.self), day, 150 * MIN, false), day);
    expect(drop.effect).toBe("commit");
    if (drop.effect !== "commit") return;
    expect(drop.warning).toContain("guideline");
    expect(drop.warning).toContain("120");
  });
});

// --- the phase handles (goal 19 S6) -----------------------------------------
//
// Four handles — setup, doors, live, clear-down — plus the end. The outer two
// are the booking's own edges (the Diary slot); the inner boundaries are the
// phases the ribbon owns by key: "setup", "arrival" (doors to live) and
// "breakdown" (shown as Clear-down). Every instant below is an explicit UTC
// ISO string, so the machine's zone cannot leak in.

const DAY = "2026-11-07";

/** An absolute UTC instant on the hire day from an "HH:MM" clock. */
function at(clock: string): number {
  return Date.parse(`${DAY}T${clock}:00.000Z`);
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

/** A full-day hire, 09:00 to 23:00 UTC, in the Grand Hall. */
const HIRE = { spaceId: ROOM, startMs: at("09:00"), endMs: at("23:00") };
const MIDNIGHT = Date.parse("2026-11-08T00:00:00.000Z");
const ALL_HANDLES: readonly RibbonHandle[] = ["setup-start", "doors", "live", "clear-down", "end"];

function phaseInput(
  id: string,
  templateKey: string | null,
  name: string,
  startMs: number,
  endMs: number,
): RibbonPhaseInput {
  return { id, templateKey, name, spaceId: null, startsAt: iso(startMs), endsAt: iso(endMs) };
}

const SETUP_PHASE = phaseInput("p-setup", "setup", "Setup", at("09:00"), at("10:30"));
const ARRIVAL_PHASE = phaseInput("p-arrival", "arrival", "Arrival", at("10:30"), at("11:15"));
const BREAKDOWN_PHASE = phaseInput("p-breakdown", "breakdown", "Clear-down", at("21:30"), at("23:00"));
const STORED = [SETUP_PHASE, ARRIVAL_PHASE, BREAKDOWN_PHASE];

function expectHandleInvariant(handles: RibbonHandles): void {
  for (const value of Object.values(handles)) expect(Number.isFinite(value)).toBe(true);
  expect(handles.setupStartMs).toBeLessThanOrEqual(handles.doorsMs);
  expect(handles.doorsMs).toBeLessThanOrEqual(handles.liveMs);
  expect(handles.liveMs + MIN_INGOT_DURATION_MS).toBeLessThanOrEqual(handles.clearDownMs);
  expect(handles.clearDownMs).toBeLessThanOrEqual(handles.endMs);
}

/** What the office's store would hold after the shell sent these writes. */
function applyWrites(
  phases: readonly RibbonPhaseInput[],
  writes: readonly RibbonPhaseWrite[],
): readonly RibbonPhaseInput[] {
  let next = [...phases];
  for (const write of writes) {
    const startMs = Date.parse(write.startsAt);
    const endMs = startMs + write.durationMinutes * MIN;
    if (write.op === "delete") {
      next = next.filter((phase) => phase.id !== write.phaseId);
    } else if (write.op === "create") {
      next.push(phaseInput(`new-${write.templateKey}`, write.templateKey, write.name, startMs, endMs));
    } else {
      next = next.map((phase) =>
        phase.id === write.phaseId ? { ...phase, startsAt: write.startsAt, endsAt: iso(endMs) } : phase,
      );
    }
  }
  return next;
}

describe("phase handles (goal 19 S6)", () => {
  describe("deriveRibbonHandles", () => {
    it("no phases → the defaults: setup 60, arrival 30, clear-down 60, hugging the slot", () => {
      const handles = deriveRibbonHandles(HIRE, []);
      expect(handles).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("10:00"),
        liveMs: at("10:30"),
        clearDownMs: at("22:00"),
        endMs: at("23:00"),
      });
      expect(deriveRibbonHandles(HIRE, [], RIBBON_HANDLE_DEFAULTS)).toEqual(handles);
      expectHandleInvariant(handles);
    });

    it("honours custom defaults", () => {
      const handles = deriveRibbonHandles(HIRE, [], {
        setupMinutes: 120,
        arrivalMinutes: 45,
        clearDownMinutes: 90,
      });
      expect(iso(handles.doorsMs)).toBe(`${DAY}T11:00:00.000Z`);
      expect(iso(handles.liveMs)).toBe(`${DAY}T11:45:00.000Z`);
      expect(iso(handles.clearDownMs)).toBe(`${DAY}T21:30:00.000Z`);
    });

    it("stored arrival and breakdown phases place doors, live and clear-down", () => {
      expect(deriveRibbonHandles(HIRE, STORED)).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("10:30"),
        liveMs: at("11:15"),
        clearDownMs: at("21:30"),
        endMs: at("23:00"),
      });
    });

    it("without an arrival phase, doors fall where the setup phase ends; arrival takes the default", () => {
      const handles = deriveRibbonHandles(HIRE, [SETUP_PHASE]);
      expect(iso(handles.doorsMs)).toBe(`${DAY}T10:30:00.000Z`);
      expect(iso(handles.liveMs)).toBe(`${DAY}T11:00:00.000Z`);
      expect(iso(handles.clearDownMs)).toBe(`${DAY}T22:00:00.000Z`);
    });

    it("an arrival phase outranks a disagreeing setup end for doors", () => {
      const lateSetup = phaseInput("p-setup", "setup", "Setup", at("09:00"), at("12:00"));
      const handles = deriveRibbonHandles(HIRE, [lateSetup, ARRIVAL_PHASE]);
      expect(iso(handles.doorsMs)).toBe(`${DAY}T10:30:00.000Z`);
      expect(iso(handles.liveMs)).toBe(`${DAY}T11:15:00.000Z`);
    });

    it("phases wholly outside the slot, touching its edges at most, are not shown: the markers stay on the bar", () => {
      const outside = [
        phaseInput("p-arrival", "arrival", "Arrival", at("07:30"), at("08:00")),
        phaseInput("p-breakdown", "breakdown", "Clear-down", at("23:00"), at("23:30")),
        phaseInput("p-setup", "setup", "Setup", at("08:00"), at("09:00")),
      ];
      expect(deriveRibbonHandles(HIRE, outside)).toEqual(deriveRibbonHandles(HIRE, []));
    });

    it("a saved phase that crosses the booking's edge is shown at its saved edge inside the booking", () => {
      // A Setup from 08:30 and a clear-down to 23:30 on a 09:00 to 23:00 booking.
      const crossing = [
        phaseInput("p-setup", null, "Setup", at("08:30"), at("09:30")),
        phaseInput("p-breakdown", "breakdown", "Breakdown", at("22:30"), at("23:30")),
      ];
      expect(deriveRibbonHandles(HIRE, crossing)).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("09:30"),
        liveMs: at("10:00"),
        clearDownMs: at("22:30"),
        endMs: at("23:00"),
      });
    });

    it("after the booking is made shorter, the saved phases keep their times and the defaults fit into what they leave", () => {
      // Setup 09:00 to 10:00 and Arrival 10:00 to 11:00 saved; the booking cut to 09:00 to 12:00.
      const shortSlot = { spaceId: ROOM, startMs: at("09:00"), endMs: at("12:00") };
      const saved = [
        phaseInput("p-setup", null, "Setup", at("09:00"), at("10:00")),
        phaseInput("p-arrival", "arrival", "Arrival", at("10:00"), at("11:00")),
      ];
      const shown = deriveRibbonHandles(shortSlot, saved);
      // The default clear-down gives way (60 to 45) so the live stretch keeps the smallest ingot.
      expect(shown).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("10:00"),
        liveMs: at("11:00"),
        clearDownMs: at("11:15"),
        endMs: at("12:00"),
      });
      // Nudging Live keeps the arrival's saved start; Doors put back on its own saved time writes nothing.
      expect(ribbonPhaseWrites(moveRibbonHandle(shown, "live", at("10:45")), saved, shortSlot)).toEqual([
        { op: "update", phaseId: "p-arrival", templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:00")), durationMinutes: 45 },
      ]);
      expect(ribbonPhaseWrites(moveRibbonHandle(shown, "doors", at("10:00")), saved, shortSlot)).toEqual([]);
    });

    it("a phase with no time yet, or one placed in another room, leaves its markers at the defaults", () => {
      const untimed = { ...ARRIVAL_PHASE, startsAt: null, endsAt: null };
      const elsewhere = { ...BREAKDOWN_PHASE, spaceId: OTHER_ROOM };
      expect(deriveRibbonHandles(HIRE, [untimed, elsewhere])).toEqual(deriveRibbonHandles(HIRE, []));
    });

    it("a setup saved inside the booking shows where it starts, which may be after the booking's start", () => {
      const lateSetup = phaseInput("p-setup", null, "Setup", at("09:30"), at("10:30"));
      expect(deriveRibbonHandles(HIRE, [lateSetup])).toEqual({
        setupStartMs: at("09:30"),
        doorsMs: at("10:30"),
        liveMs: at("11:00"),
        clearDownMs: at("22:00"),
        endMs: at("23:00"),
      });
    });

    it("a phase whose times cannot be read is ignored; NaN never reaches a handle", () => {
      const broken: RibbonPhaseInput = {
        id: "p-x",
        templateKey: "arrival",
        name: "Arrival",
        startsAt: "not a date",
        endsAt: "",
        spaceId: null,
      };
      const handles = deriveRibbonHandles(HIRE, [broken]);
      expectHandleInvariant(handles);
      expect(handles).toEqual(deriveRibbonHandles(HIRE, []));
    });

    it("a short slot shrinks setup first, then clear-down, then arrival, keeping the live minimum", () => {
      // 2 h: 60 + 30 + 15 + 60 = 165 > 120, so setup gives up 45.
      const twoHours = deriveRibbonHandles({ spaceId: ROOM, startMs: at("09:00"), endMs: at("11:00") }, []);
      expect(twoHours).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("09:15"),
        liveMs: at("09:45"),
        clearDownMs: at("10:00"),
        endMs: at("11:00"),
      });
      // 75 min: setup is gone and clear-down gives up 30.
      const short = deriveRibbonHandles({ spaceId: ROOM, startMs: at("09:00"), endMs: at("10:15") }, []);
      expect(short).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("09:00"),
        liveMs: at("09:30"),
        clearDownMs: at("09:45"),
        endMs: at("10:15"),
      });
      // 30 min: setup and clear-down are gone and arrival halves.
      const half = deriveRibbonHandles({ spaceId: ROOM, startMs: at("09:00"), endMs: at("09:30") }, []);
      expect(half).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("09:00"),
        liveMs: at("09:15"),
        clearDownMs: at("09:30"),
        endMs: at("09:30"),
      });
      for (const handles of [twoHours, short, half]) expectHandleInvariant(handles);
    });

    it("a slot of exactly the smallest ingot collapses every phase; live takes the whole slot", () => {
      const start = at("09:00");
      const end = start + MIN_INGOT_DURATION_MS;
      const handles = deriveRibbonHandles({ spaceId: ROOM, startMs: start, endMs: end }, []);
      expect(handles).toEqual({
        setupStartMs: start,
        doorsMs: start,
        liveMs: start,
        clearDownMs: end,
        endMs: end,
      });
      expectHandleInvariant(handles);
    });

    it("stored phases are shown at their saved times, never squeezed, even where they overlap; a marker then writes only its own phases", () => {
      // A clear-down saved from 11:00 overlaps the arrival saved to 11:15.
      const overlapping = [
        SETUP_PHASE,
        ARRIVAL_PHASE,
        phaseInput("p-breakdown", "breakdown", "Clear-down", at("11:00"), at("23:00")),
      ];
      const shown = deriveRibbonHandles(HIRE, overlapping);
      expect(shown).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("10:30"),
        liveMs: at("11:15"),
        clearDownMs: at("11:00"),
        endMs: at("23:00"),
      });
      expect(ribbonPhaseWrites(shown, overlapping, HIRE)).toEqual([]);
      expect(ribbonPhaseWrites({ ...shown, clearDownMs: at("11:30") }, overlapping, HIRE)).toEqual([
        { op: "update", phaseId: "p-breakdown", templateKey: "breakdown", name: "Clear-down", startsAt: iso(at("11:30")), durationMinutes: 690 },
      ]);
    });
  });

  describe("saved markers and the defaults around them", () => {
    it("an arrival crossing the booking's end puts Live at the booking's end, not past it", () => {
      const cut = { spaceId: ROOM, startMs: at("09:00"), endMs: at("11:30") };
      const shown = deriveRibbonHandles(cut, [phaseInput("p-arrival", "arrival", "Arrival", at("10:00"), at("12:00"))]);
      expect(iso(shown.doorsMs)).toBe(`${DAY}T10:00:00.000Z`);
      expect(iso(shown.liveMs)).toBe(`${DAY}T11:30:00.000Z`);
    });

    it("with only a clear-down saved, 75 minutes after the start, Doors and Live are fitted into those 75 minutes", () => {
      expect(deriveRibbonHandles(HIRE, [phaseInput("p-breakdown", "breakdown", "Clear-down", at("10:15"), at("23:00"))])).toEqual({
        setupStartMs: at("09:00"),
        doorsMs: at("09:30"),
        liveMs: at("10:00"),
        clearDownMs: at("10:15"),
        endMs: at("23:00"),
      });
    });
  });

  describe("moveRibbonHandle", () => {
    // setup 09:00 | doors 10:30 | live 11:15 | clear-down 21:30 | end 23:00
    const base = deriveRibbonHandles(HIRE, STORED);

    it("snaps to the quarter hour, or to the minute when fine", () => {
      expect(iso(moveRibbonHandle(base, "doors", at("10:07")).doorsMs)).toBe(`${DAY}T10:00:00.000Z`);
      expect(iso(moveRibbonHandle(base, "doors", at("10:08"), { fine: false }).doorsMs)).toBe(
        `${DAY}T10:15:00.000Z`,
      );
      expect(iso(moveRibbonHandle(base, "doors", at("10:07") + 20_000, { fine: true }).doorsMs)).toBe(
        `${DAY}T10:07:00.000Z`,
      );
    });

    it("moves only the handle asked for and always returns a new object", () => {
      const moved = moveRibbonHandle(base, "live", at("12:00"));
      expect(moved).toEqual({ ...base, liveMs: at("12:00") });
      expect(moved).not.toBe(base);
      const same = moveRibbonHandle(base, "live", base.liveMs);
      expect(same).toEqual(base);
      expect(same).not.toBe(base);
    });

    it("inner handles clamp between their neighbours and never push them", () => {
      expect(moveRibbonHandle(base, "doors", at("13:00")).doorsMs).toBe(base.liveMs);
      expect(moveRibbonHandle(base, "doors", at("06:00")).doorsMs).toBe(base.setupStartMs);
      expect(moveRibbonHandle(base, "live", at("22:45")).liveMs).toBe(base.clearDownMs - MIN_INGOT_DURATION_MS);
      expect(moveRibbonHandle(base, "live", at("09:30")).liveMs).toBe(base.doorsMs);
      expect(moveRibbonHandle(base, "clear-down", at("10:00")).clearDownMs).toBe(base.liveMs + MIN_INGOT_DURATION_MS);
      expect(moveRibbonHandle(base, "clear-down", at("23:45")).clearDownMs).toBe(base.endMs);
      for (const handle of ["doors", "live", "clear-down"] as const) {
        const moved = moveRibbonHandle(base, handle, MIDNIGHT);
        expect(moved.setupStartMs).toBe(base.setupStartMs);
        expect(moved.endMs).toBe(base.endMs);
      }
    });

    it("the outer handles are the booking's edges: the start stops at doors, the end at clear-down", () => {
      expect(moveRibbonHandle(base, "setup-start", at("12:00")).setupStartMs).toBe(base.doorsMs);
      expect(moveRibbonHandle(base, "end", at("12:00")).endMs).toBe(base.clearDownMs);
      expect(iso(moveRibbonHandle(base, "setup-start", at("07:00")).setupStartMs)).toBe(`${DAY}T07:00:00.000Z`);
      expect(moveRibbonHandle(base, "end", MIDNIGHT).endMs).toBe(MIDNIGHT);
    });

    it("the invariant survives a table of moves, including absurd and non-finite values", () => {
      const FAR = 1_000_000_000_000; // about 31.7 years in ms
      const values = [
        base.setupStartMs - FAR,
        base.endMs + FAR,
        0,
        -1,
        at("00:00"),
        at("12:00"),
        MIDNIGHT,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];
      for (const handle of ALL_HANDLES) {
        for (const value of values) {
          for (const fine of [false, true]) {
            const moved = moveRibbonHandle(base, handle, value, { fine });
            expectHandleInvariant(moved);
            if (!Number.isFinite(value)) expect(moved).toEqual(base);
          }
        }
      }
    });

    it("a marker standing outside its own bounds moves only toward them: a later step never lands earlier, nor an earlier one later", () => {
      const crossed: readonly { readonly name: string; readonly slot: { spaceId: string; startMs: number; endMs: number }; readonly phases: readonly RibbonPhaseInput[] }[] = [
        {
          // The booking's end pulled in to 20:00, inside an arrival saved 19:30 to 20:30.
          name: "a booking cut inside the arrival",
          slot: { spaceId: ROOM, startMs: at("18:30"), endMs: at("20:00") },
          phases: [phaseInput("p-arrival", "arrival", "Arrival", at("19:30"), at("20:30"))],
        },
        {
          name: "an arrival saved over the clear-down",
          slot: { spaceId: ROOM, startMs: at("18:30"), endMs: at("23:30") },
          phases: [
            phaseInput("p-arrival", "arrival", "Arrival", at("19:30"), at("22:45")),
            phaseInput("p-breakdown", "breakdown", "Clear-down", at("22:30"), at("23:30")),
          ],
        },
        {
          name: "a Setup saved to start after Doors",
          slot: { spaceId: ROOM, startMs: at("18:30"), endMs: at("23:30") },
          phases: [
            phaseInput("p-setup", null, "Setup", at("19:45"), at("20:15")),
            phaseInput("p-arrival", "arrival", "Arrival", at("19:30"), at("20:00")),
          ],
        },
      ];
      const values = (handles: RibbonHandles, handle: "doors" | "live" | "clear-down"): number =>
        handle === "doors" ? handles.doorsMs : handle === "live" ? handles.liveMs : handles.clearDownMs;
      const wrong: string[] = [];
      for (const shape of crossed) {
        const shown = deriveRibbonHandles(shape.slot, shape.phases);
        for (const handle of ["doors", "live", "clear-down"] as const) {
          const from = values(shown, handle);
          for (const minutes of [1, 15, 60]) {
            for (const fine of [false, true]) {
              const later = values(moveRibbonHandle(shown, handle, from + minutes * MIN, { fine }), handle);
              const earlier = values(moveRibbonHandle(shown, handle, from - minutes * MIN, { fine }), handle);
              if (later < from) wrong.push(`${shape.name}: ${handle} ${String(minutes)}m later lands ${iso(later).slice(11, 16)}, from ${iso(from).slice(11, 16)}`);
              if (earlier > from) wrong.push(`${shape.name}: ${handle} ${String(minutes)}m earlier lands ${iso(earlier).slice(11, 16)}, from ${iso(from).slice(11, 16)}`);
            }
          }
        }
      }
      expect(wrong).toEqual([]);
    });

    it("a Setup saved to start after Doors: moving Doors within the crossing writes the arrival, never the Setup cut to no length", () => {
      const slot = { spaceId: ROOM, startMs: at("18:30"), endMs: at("23:30") };
      const phases = [
        phaseInput("p-setup", null, "Setup", at("19:45"), at("20:15")),
        phaseInput("p-arrival", "arrival", "Arrival", at("19:30"), at("20:00")),
      ];
      const shown = deriveRibbonHandles(slot, phases);
      const later = moveRibbonHandle(shown, "doors", shown.doorsMs + 7 * MIN, { fine: true });
      expect(ribbonPhaseWrites(later, phases, slot).map((write) => [write.op, write.templateKey])).toEqual([["update", "arrival"]]);
    });

    it("degenerate handles (a slot shorter than the smallest ingot) move nothing rather than lie", () => {
      const start = at("09:00");
      const degenerate: RibbonHandles = {
        setupStartMs: start,
        doorsMs: start,
        liveMs: start,
        clearDownMs: start + 5 * MIN,
        endMs: start + 5 * MIN,
      };
      expect(moveRibbonHandle(degenerate, "live", at("12:00"))).toEqual(degenerate);
      expect(moveRibbonHandle(degenerate, "clear-down", at("06:00"))).toEqual(degenerate);
    });

    it("200 seeded pseudo-random moves never break the invariant", () => {
      let state = 20261107;
      const next = (): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
      };
      const reach = 48 * 60 * MIN;
      let current = deriveRibbonHandles(HIRE, []);
      for (let step = 0; step < 200; step += 1) {
        const handle = ALL_HANDLES[Math.floor(next() * ALL_HANDLES.length)] ?? "doors";
        const proposed = step % 23 === 22 ? Number.NaN : HIRE.startMs + (next() * 2 - 1) * reach;
        const moved = moveRibbonHandle(current, handle, proposed, { fine: next() < 0.5 });
        expectHandleInvariant(moved);
        expect(moved).not.toBe(current);
        current = moved;
      }
      expect(current.endMs - current.setupStartMs).toBeGreaterThanOrEqual(MIN_INGOT_DURATION_MS);
    });
  });

  describe("ribbonPhaseWrites", () => {
    it("no writes when the handles match the stored phases", () => {
      expect(ribbonPhaseWrites(deriveRibbonHandles(HIRE, STORED), STORED, HIRE)).toEqual([]);
    });

    it("nothing moved, nothing written, even where no phase exists; a first move makes only the phases it moved, new ones last", () => {
      const resting = deriveRibbonHandles(HIRE, []);
      expect(ribbonPhaseWrites(resting, [], HIRE)).toEqual([]);
      const arrivalOnly = deriveRibbonHandles(HIRE, [ARRIVAL_PHASE]);
      expect(ribbonPhaseWrites(moveRibbonHandle(arrivalOnly, "doors", at("10:15")), [ARRIVAL_PHASE], HIRE)).toEqual([
        { op: "update", phaseId: "p-arrival", templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:15")), durationMinutes: 60 },
        { op: "create", phaseId: null, templateKey: "setup", name: "Setup", startsAt: iso(at("09:00")), durationMinutes: 75 },
      ]);
      expect(ribbonPhaseWrites(moveRibbonHandle(resting, "clear-down", at("21:45")), [], HIRE)).toEqual([
        { op: "create", phaseId: null, templateKey: "breakdown", name: "Clear-down", startsAt: iso(at("21:45")), durationMinutes: 75 },
      ]);
    });

    it("updates only the phases a move changed", () => {
      const moved = moveRibbonHandle(deriveRibbonHandles(HIRE, STORED), "doors", at("10:00"));
      expect(ribbonPhaseWrites(moved, STORED, HIRE)).toEqual([
        { op: "update", phaseId: "p-setup", templateKey: "setup", name: "Setup", startsAt: iso(at("09:00")), durationMinutes: 60 },
        { op: "update", phaseId: "p-arrival", templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:00")), durationMinutes: 75 },
      ]);
    });

    it("a collapsed span deletes the stored phase, and writes nothing when none exists", () => {
      const noSetup = moveRibbonHandle(deriveRibbonHandles(HIRE, STORED), "doors", at("09:00"));
      const writes = ribbonPhaseWrites(noSetup, STORED, HIRE);
      expect(writes.map((write) => [write.op, write.templateKey])).toEqual([
        ["delete", "setup"],
        ["update", "arrival"],
      ]);
      expect(writes[0]).toMatchObject({ phaseId: "p-setup", durationMinutes: 0 });
      // The same handles against a store that never had a setup phase: nothing to delete.
      expect(ribbonPhaseWrites(noSetup, [ARRIVAL_PHASE, BREAKDOWN_PHASE], HIRE).map((write) => write.op)).toEqual([
        "update",
      ]);
    });

    it("matches key-less phases by name, Clear-down included, but never claims the office's keyed phases", () => {
      const officeNamedSetup = phaseInput("o-ceremony", "ceremony", "Setup", at("12:00"), at("12:30"));
      const named = [
        phaseInput("n-setup", null, " setup ", at("09:00"), at("10:30")),
        phaseInput("n-arrival", null, "ARRIVAL", at("10:30"), at("11:15")),
        phaseInput("n-clear", null, "Clear-down", at("21:30"), at("23:00")),
        officeNamedSetup,
      ];
      const handles = deriveRibbonHandles(HIRE, named);
      expect(iso(handles.doorsMs)).toBe(`${DAY}T10:30:00.000Z`);
      expect(ribbonPhaseWrites(handles, named, HIRE)).toEqual([]);
      const moved = moveRibbonHandle(handles, "clear-down", at("21:00"));
      expect(ribbonPhaseWrites(moved, named, HIRE)).toEqual([
        { op: "update", phaseId: "n-clear", templateKey: "breakdown", name: "Clear-down", startsAt: iso(at("21:00")), durationMinutes: 120 },
      ]);
      const officeOnly = deriveRibbonHandles(HIRE, [officeNamedSetup]);
      const onlyOffice = ribbonPhaseWrites(moveRibbonHandle(officeOnly, "doors", at("10:15")), [officeNamedSetup], HIRE);
      expect(onlyOffice.map((write) => [write.op, write.templateKey, write.phaseId])).toEqual([
        ["create", "setup", null],
        ["create", "arrival", null],
      ]);
    });

    it("writes keep the stable order setup, arrival, breakdown whatever moved first", () => {
      const base = deriveRibbonHandles(HIRE, STORED);
      const moved = moveRibbonHandle(moveRibbonHandle(base, "clear-down", at("22:00")), "doors", at("10:45"));
      expect(ribbonPhaseWrites(moved, STORED, HIRE).map((write) => write.templateKey)).toEqual([
        "setup",
        "arrival",
        "breakdown",
      ]);
    });

    it("the outer edges are the booking's: markers whose start or end differ from it write nothing", () => {
      const base = deriveRibbonHandles(HIRE, STORED);
      expect(ribbonPhaseWrites(moveRibbonHandle(base, "end", MIDNIGHT), STORED, HIRE)).toEqual([]);
      expect(ribbonPhaseWrites(moveRibbonHandle(base, "setup-start", at("07:00")), STORED, HIRE)).toEqual([]);
      // Stale markers from before the booking moved: only the inner edges count.
      const stale = { ...base, setupStartMs: base.setupStartMs - 60 * MIN, endMs: base.endMs - 60 * MIN };
      expect(ribbonPhaseWrites(stale, STORED, HIRE)).toEqual([]);
    });

    it("applying the writes and deriving again is a fixed point", () => {
      const base = deriveRibbonHandles(HIRE, STORED);
      const moved = moveRibbonHandle(moveRibbonHandle(base, "live", at("12:00")), "clear-down", at("22:15"));
      const applied = applyWrites(STORED, ribbonPhaseWrites(moved, STORED, HIRE));
      expect(deriveRibbonHandles(HIRE, applied)).toEqual(moved);
      expect(ribbonPhaseWrites(moved, applied, HIRE)).toEqual([]);
    });

    it("of two key-less Setups, the one the booking shows is the one written", () => {
      const earlier = phaseInput("s-earlier", null, "Setup", at("06:00"), at("07:00"));
      const shownSetup = phaseInput("s-shown", null, "Setup", at("09:00"), at("10:30"));
      const phases = [earlier, shownSetup, ARRIVAL_PHASE, BREAKDOWN_PHASE];
      const moved = moveRibbonHandle(deriveRibbonHandles(HIRE, phases), "doors", at("10:00"));
      expect(ribbonPhaseWrites(moved, phases, HIRE).map((write) => [write.phaseId, write.templateKey])).toEqual([
        ["s-shown", "setup"],
        ["p-arrival", "arrival"],
      ]);
    });

    describe("Doors is stored only at a time a person set", () => {
      // The defaults on this hire: Doors 10:00, an hour after the start, and Live 10:30.
      const UNTIMED_ARRIVAL: RibbonPhaseInput = { ...ARRIVAL_PHASE, startsAt: null, endsAt: null };
      const liveTo = (phases: readonly RibbonPhaseInput[], clock: string, slot = HIRE): RibbonHandles =>
        moveRibbonHandle(deriveRibbonHandles(slot, phases), "live", at(clock));

      it.each([
        ["an untimed arrival: the default an hour after the start", [UNTIMED_ARRIVAL], "10:15", "10:00"],
        ["no arrival phase at all: the same default", [], "10:15", "10:00"],
        ["only a Setup saved: the Setup's end", [SETUP_PHASE], "10:45", "10:30"],
        ["an arrival saved from before the booking's start: its start cut to the booking's", [phaseInput("p-arrival", "arrival", "Arrival", at("08:30"), at("10:00"))], "09:45", "09:00"],
        ["an arrival the booking has left behind, saved 07:30 when the booking began earlier: the default hour", [phaseInput("p-arrival", "arrival", "Arrival", at("07:30"), at("08:00"))], "10:15", "10:00"],
        ["an untimed arrival, Live put onto Doors: no length, still a start", [UNTIMED_ARRIVAL], "09:00", "10:00"],
      ] as const)("moving Live alone where Doors is only drawn plans nothing and names Doors as drawn: %s", (_name, phases, live, doors) => {
        const next = liveTo(phases, live);
        expect(next.liveMs).not.toBe(deriveRibbonHandles(HIRE, phases).liveMs);
        expect(ribbonPhaseWrites(next, phases, HIRE)).toEqual([]);
        expect(planRibbonPhases(next, phases, HIRE)).toEqual({ writes: [], doorsUnset: at(doors) });
      });

      it("where the arrival is saved starting at Doors, Live alone writes it from that start", () => {
        expect(planRibbonPhases(liveTo([ARRIVAL_PHASE], "11:00"), [ARRIVAL_PHASE], HIRE)).toEqual({
          writes: [{ op: "update", phaseId: "p-arrival", templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:30")), durationMinutes: 30 }],
          doorsUnset: null,
        });
      });

      it("with Doors set at the time shown, Live alone writes one arrival from Doors as shown to the Live asked for, and no Setup", () => {
        const set = { doorsSet: true } as const;
        expect(planRibbonPhases(liveTo([UNTIMED_ARRIVAL], "10:15"), [UNTIMED_ARRIVAL], HIRE, [], set)).toEqual({
          writes: [{ op: "update", phaseId: "p-arrival", templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:00")), durationMinutes: 15 }],
          doorsUnset: null,
        });
        expect(planRibbonPhases(liveTo([], "10:15"), [], HIRE, [], set).writes).toEqual([
          { op: "create", phaseId: null, templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:00")), durationMinutes: 15 },
        ]);
        expect(planRibbonPhases(liveTo([SETUP_PHASE], "10:45"), [SETUP_PHASE], HIRE, [], set).writes).toEqual([
          { op: "create", phaseId: null, templateKey: "arrival", name: "Arrival", startsAt: iso(at("10:30")), durationMinutes: 15 },
        ]);
      });

      it("a Doors move sets Doors: its save goes, and writes the arrival from where Doors was put", () => {
        const next = moveRibbonHandle(deriveRibbonHandles(HIRE, [UNTIMED_ARRIVAL]), "doors", at("09:45"));
        const plan = planRibbonPhases(next, [UNTIMED_ARRIVAL], HIRE);
        expect(plan.doorsUnset).toBeNull();
        expect(plan.writes.map((write) => [write.op, write.templateKey, write.startsAt])).toEqual([
          ["update", "arrival", iso(at("09:45"))],
          ["create", "setup", iso(at("09:00"))],
        ]);
      });

      it("a save names only Live as stored where nobody moved it: a first Doors move stores Live as drawn; Doors set by the line is not named", () => {
        const doorsMoved = moveRibbonHandle(deriveRibbonHandles(HIRE, [UNTIMED_ARRIVAL]), "doors", at("09:45"));
        const firstDoors = planRibbonPhases(doorsMoved, [UNTIMED_ARRIVAL], HIRE).writes;
        expect(ribbonStampedMarkers(doorsMoved, [UNTIMED_ARRIVAL], HIRE, firstDoors)).toEqual([{ marker: "live", ms: at("10:30") }]);
        const liveAsked = liveTo([UNTIMED_ARRIVAL], "10:15");
        const withDoorsSet = planRibbonPhases(liveAsked, [UNTIMED_ARRIVAL], HIRE, [], { doorsSet: true }).writes;
        expect(ribbonStampedMarkers(liveAsked, [UNTIMED_ARRIVAL], HIRE, withDoorsSet)).toEqual([]);
      });
    });

    it("phase names a client may read carry none of the office's words", () => {
      const resting = deriveRibbonHandles(HIRE, []);
      const firstMoves = moveRibbonHandle(moveRibbonHandle(resting, "doors", at("10:15")), "clear-down", at("21:45"));
      const names = ribbonPhaseWrites(firstMoves, [], HIRE).map((write) => write.name);
      expect(names).toEqual(["Setup", "Arrival", "Clear-down"]);
      for (const name of names) {
        expect(name).not.toMatch(/\b(pencil\w*|ink(ed|s)?|hold|prospects?|ladder)\b/iu);
      }
    });
  });
});

describe("the client's day (goal 19 S6)", () => {
  const ROOM_S6 = { id: "00000000-0000-4000-8000-0000000000d1", name: "Grand Hall" };
  const OWN_ID = "00000000-0000-4000-8000-0000000000d2";
  const OTHER_OWN_ID = "00000000-0000-4000-8000-0000000000d3";
  const T = (hhmm: string, day = "2030-05-10"): number => Date.parse(`${day}T${hhmm}:00.000Z`);
  const iso = (ms: number): string => new Date(ms).toISOString();
  const spans = [
    { kind: "busy" as const, startsAt: iso(T("08:00")), endsAt: iso(T("13:00")) },
    { kind: "held" as const, startsAt: iso(T("14:00")), endsAt: iso(T("16:00")) },
    { kind: "yours" as const, bookingId: OWN_ID, title: "Our dinner", startsAt: iso(T("17:00")), endsAt: iso(T("22:00")) },
    { kind: "yours" as const, bookingId: OTHER_OWN_ID, title: "Our rehearsal", startsAt: iso(T("06:00")), endsAt: iso(T("07:00")) },
    { kind: "busy" as const, startsAt: iso(T("12:00", "2030-05-12")), endsAt: iso(T("14:00", "2030-05-12")) },
    { kind: "busy" as const, startsAt: "not a date", endsAt: iso(T("10:00")) },
  ];
  const own = { bookingId: OWN_ID, kind: "hold" as const, title: "Our dinner", startMs: T("17:00"), endMs: T("22:00") };
  const base = { spans, space: ROOM_S6, timeZone: "Europe/London", turnaroundMinutes: 90, eventName: "Our dinner", own, draft: null };

  it("places the client's own slot, shows the rest of the room anonymously, and keeps what was read for another day", () => {
    const day = buildClientRibbonDay(base);
    expect(day).not.toBeNull();
    if (day === null) return;
    expect(day.spaceId).toBe(ROOM_S6.id);
    expect(day.self).toMatchObject({ id: OWN_ID, title: "Our dinner", kind: "hold", startMs: T("17:00"), endMs: T("22:00") });
    // The venue day on the venue's clock: BST midnight is 23:00Z the evening before.
    expect(day.range).toEqual({ view: "day", fromMs: T("23:00", "2030-05-09"), toMs: T("23:00", "2030-05-10") });
    expect(day.ghosts.map((ghost) => [ghost.title, ghost.kind, ghost.exclusion, ghost.startMs])).toEqual([
      ["Our rehearsal", "hold", "none", T("06:00")],
      ["Booked", "ink", "hard", T("08:00")],
      ["Held", "hold", "none", T("14:00")],
      ["Booked", "ink", "hard", T("12:00", "2030-05-12")],
    ]);
    expect(JSON.stringify(day)).not.toContain("not a date");
  });

  it("names the client's own booking stored without a title by its event, and as theirs when the event has no name (API-9)", () => {
    expect(buildClientRibbonDay({ ...base, own: { ...own, title: "" }, eventName: "Fraser dinner" })?.self.title).toBe("Fraser dinner");
    expect(buildClientRibbonDay({ ...base, own: { ...own, title: "   " }, eventName: "" })?.self.title).toBe("Your booking");
    expect(buildClientRibbonDay({ ...base, own: null, draft: { startMs: T("18:00"), endMs: T("23:00"), title: "" }, eventName: "" })?.self.title).toBe("Your booking");
  });

  it("names another of the client's bookings stored without a title by its event, and as theirs when the event has no name (API-9)", () => {
    const untitled = spans.map((span) => (span.kind === "yours" && span.bookingId === OTHER_OWN_ID ? { ...span, title: "" } : span));
    const ghostTitle = (eventName: string): string | undefined =>
      buildClientRibbonDay({ ...base, spans: untitled, eventName })?.ghosts.find((ghost) => ghost.id === OTHER_OWN_ID)?.title;
    expect(ghostTitle("Fraser dinner")).toBe("Fraser dinner");
    expect(ghostTitle("")).toBe("Your booking");
  });

  it("draws the venue's turnaround on both sides of every booked span, and none when the venue has no guideline", () => {
    const day = buildClientRibbonDay(base);
    expect(day?.guidelinesAvailable).toBe(true);
    expect(day?.buffers.map((buffer) => [buffer.side, buffer.startMs, buffer.endMs, buffer.minutes, buffer.ruleName])).toEqual([
      ["before", T("06:30"), T("08:00"), 90, "venue's"],
      ["after", T("13:00"), T("14:30"), 90, "venue's"],
      ["before", T("10:30", "2030-05-12"), T("12:00", "2030-05-12"), 90, "venue's"],
      ["after", T("14:00", "2030-05-12"), T("15:30", "2030-05-12"), 90, "venue's"],
    ]);
    const bare = buildClientRibbonDay({ ...base, turnaroundMinutes: 0 });
    expect(bare?.guidelinesAvailable).toBe(false);
    expect(bare?.buffers).toEqual([]);
  });

  it("rests on the draft when nothing is booked yet, and on nothing when there is no draft either", () => {
    const draft = buildClientRibbonDay({ ...base, own: null, draft: { startMs: T("18:00"), endMs: T("23:00"), title: "Our dinner" } });
    expect(draft?.self).toMatchObject({ id: CLIENT_DRAFT_SLOT_ID, kind: "hold", startMs: T("18:00"), endMs: T("23:00") });
    expect(draft?.ghosts.some((ghost) => ghost.id === OWN_ID)).toBe(true);
    expect(buildClientRibbonDay({ ...base, own: null, draft: null })).toBeNull();
  });

  describe("typedRibbonDrag", () => {
    const day = buildClientRibbonDay(base);
    if (day === null) throw new Error("fixture day");

    it("is exact, never snapped, and lands as a commit without a confirm for a provisional slot", () => {
      const typed = typedRibbonDrag(day, day.self, T("18:07"), T("21:03"));
      expect(typed.ok).toBe(true);
      if (!typed.ok) return;
      expect(typed.drag).toMatchObject({ mode: "move", originStartMs: T("17:00"), proposedStartMs: T("18:07"), proposedEndMs: T("21:03"), overshootMs: 0, bufferHit: null, coveredInkTitle: null });
      expect(dropRibbonDrag(typed.drag, day)).toEqual({ effect: "commit", startsAt: iso(T("18:07")), endsAt: iso(T("21:03")), needsInkConfirm: false, warning: null });
    });

    it("refuses a window on a booked span by name instead of clamping it", () => {
      expect(typedRibbonDrag(day, day.self, T("12:00"), T("15:00"))).toEqual({ ok: false, blockedBy: "Booked" });
      expect(typedRibbonDrag(day, day.self, T("13:00"), T("16:00")).ok).toBe(true);
    });

    it("carries the guideline it sits inside, so the drop warns the same way a drag would", () => {
      const typed = typedRibbonDrag(day, day.self, T("13:30"), T("17:00"));
      expect(typed.ok).toBe(true);
      if (!typed.ok) return;
      expect(typed.drag.bufferHit?.side).toBe("after");
      const drop = dropRibbonDrag(typed.drag, day);
      expect(drop.effect === "commit" ? drop.warning : null).toContain("turnaround guideline");
    });
  });
});

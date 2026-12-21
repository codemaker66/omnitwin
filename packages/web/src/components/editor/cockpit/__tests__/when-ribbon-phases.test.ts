import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventPhase, EventPhaseMove } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { phaseInputsFor, ribbonMoveLanded, ribbonMoveUnwritten, ribbonPhaseMove, saveRibbonMove } from "../when-ribbon-phases.js";

// The phase handles' save (goal 19 S6): what the ribbon reads of the event's
// phases, the one request a save sends (naming the booking it was planned on,
// and what this copy held of each phase it changes), how its answer is read,
// and whether a save that got no answer landed, from the event as read again.

const { moveMock } = vi.hoisted(() => ({ moveMock: vi.fn() }));
vi.mock("../../../../api/events.js", () => ({ moveEventPhases: moveMock }));

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const OTHER_ROOM = "00000000-0000-4000-8000-0000000000a2";
const START = "2030-05-10T17:00:00.000Z";
/** The booking the markers were planned on: 16:30 to 22:00 in the room. */
const BOOKING = { id: "00000000-0000-4000-8000-0000000000c1", startsAt: "2030-05-10T16:30:00.000Z", endsAt: "2030-05-10T22:00:00.000Z", spaceId: ROOM };

function phase(id: string, overrides: Partial<EventPhase> = {}): EventPhase {
  return {
    id, eventId: EVENT, spaceId: ROOM, templateKey: null, name: "Phase", sortOrder: 0, startsAt: START, durationMinutes: 60,
    guestCount: null, opsTasksCount: 0, reviewGatesCount: 0, densityStatus: "not_checked", densityLabel: "Density not checked",
    staffConflictsStatus: "not_checked", staffConflictsLabel: "Staff conflicts not checked", notes: null,
    createdAt: "2030-05-01T09:00:00.000Z", updatedAt: "2030-05-01T09:00:00.000Z",
    ...overrides,
  };
}

const ARRIVAL = phase("00000000-0000-4000-8000-0000000000b1", { templateKey: "arrival", name: "Arrival", spaceId: null, startsAt: null, durationMinutes: 30 });
const BREAKDOWN = phase("00000000-0000-4000-8000-0000000000b2", { templateKey: "breakdown", name: "Breakdown", startsAt: "2030-05-10T21:00:00.000Z", durationMinutes: 60 });

/** Arrival timed 17:15 for 45 in the booking's room, and a Setup made 16:30 for 45. */
const MOVE: EventPhaseMove = {
  booking: BOOKING,
  changes: [{
    phaseId: ARRIVAL.id,
    before: { startsAt: null, durationMinutes: 30, spaceId: null },
    write: { startsAt: "2030-05-10T17:15:00.000Z", durationMinutes: 45, spaceId: ROOM },
  }],
  create: { templateKey: null, spaceId: ROOM, name: "Setup", startsAt: "2030-05-10T16:30:00.000Z", durationMinutes: 45, opsTasksCount: 0, reviewGatesCount: 0 },
};

beforeEach(() => {
  moveMock.mockReset();
});

describe("phaseInputsFor", () => {
  it("reads every phase of the event: one with no time yet has no times, and each keeps its room, or none", () => {
    const inputs = phaseInputsFor([
      phase("p1", { templateKey: "arrival", durationMinutes: 30 }),
      phase("p2", { spaceId: null, name: "Setup" }),
      phase("p3", { spaceId: OTHER_ROOM }),
      phase("p4", { templateKey: "breakdown", spaceId: null, startsAt: null }),
    ]);
    expect(inputs).toEqual([
      { id: "p1", templateKey: "arrival", name: "Phase", spaceId: ROOM, startsAt: START, endsAt: "2030-05-10T17:30:00.000Z" },
      { id: "p2", templateKey: null, name: "Setup", spaceId: null, startsAt: START, endsAt: "2030-05-10T18:00:00.000Z" },
      { id: "p3", templateKey: null, name: "Phase", spaceId: OTHER_ROOM, startsAt: START, endsAt: "2030-05-10T18:00:00.000Z" },
      { id: "p4", templateKey: "breakdown", name: "Phase", spaceId: null, startsAt: null, endsAt: null },
    ]);
  });
});

describe("ribbonPhaseMove: the one request a save sends", () => {
  it("names the booking it was planned on and what this copy held of each phase it changes, gives one with no room the booking's, writes a collapsed one to no length, and makes the Setup key-less", () => {
    expect(ribbonPhaseMove([
      { op: "update", phaseId: ARRIVAL.id, templateKey: "arrival", name: "Arrival", startsAt: "2030-05-10T17:15:00.000Z", durationMinutes: 45 },
      { op: "delete", phaseId: BREAKDOWN.id, templateKey: "breakdown", name: "Clear-down", startsAt: "2030-05-10T22:00:00.000Z", durationMinutes: 0 },
      { op: "create", phaseId: null, templateKey: "setup", name: "Setup", startsAt: "2030-05-10T16:30:00.000Z", durationMinutes: 45 },
    ], [ARRIVAL, BREAKDOWN], BOOKING)).toEqual({
      booking: BOOKING,
      changes: [
        { phaseId: ARRIVAL.id, before: { startsAt: null, durationMinutes: 30, spaceId: null }, write: { startsAt: "2030-05-10T17:15:00.000Z", durationMinutes: 45, spaceId: ROOM } },
        { phaseId: BREAKDOWN.id, before: { startsAt: "2030-05-10T21:00:00.000Z", durationMinutes: 60, spaceId: ROOM }, write: { startsAt: "2030-05-10T22:00:00.000Z", durationMinutes: 0, spaceId: ROOM } },
      ],
      create: MOVE.create,
    });
  });

  it("sends no phase to make when the move makes none", () => {
    expect(ribbonPhaseMove([
      { op: "update", phaseId: ARRIVAL.id, templateKey: "arrival", name: "Arrival", startsAt: START, durationMinutes: 30 },
    ], [ARRIVAL], BOOKING)).not.toHaveProperty("create");
  });

  it("sends nothing of a plan it cannot send whole: two phases to make, or a phase this copy does not hold", () => {
    const setup = { op: "create", phaseId: null, templateKey: "setup", name: "Setup", startsAt: "2030-05-10T16:30:00.000Z", durationMinutes: 45 } as const;
    const arrival = { op: "create", phaseId: null, templateKey: "arrival", name: "Arrival", startsAt: "2030-05-10T17:15:00.000Z", durationMinutes: 45 } as const;
    expect(ribbonPhaseMove([setup, arrival], [BREAKDOWN], BOOKING)).toBeNull();
    expect(ribbonPhaseMove([
      { op: "update", phaseId: ARRIVAL.id, templateKey: "arrival", name: "Arrival", startsAt: START, durationMinutes: 30 },
      { op: "update", phaseId: "p-gone", templateKey: "breakdown", name: "Clear-down", startsAt: START, durationMinutes: 30 },
    ], [ARRIVAL], BOOKING)).toBeNull();
  });
});

describe("ribbonMoveLanded: whether a save that got no answer landed, from the event as read again", () => {
  const landedArrival = { ...ARRIVAL, startsAt: "2030-05-10T17:15:00.000Z", durationMinutes: 45, spaceId: ROOM };
  const madeSetup = phase("p-setup", { name: "Setup", startsAt: "2030-05-10T16:30:00.000Z", durationMinutes: 45 });

  it("says yes when every phase it changes reads as written and the phase it makes is there, new", () => {
    expect(ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN, madeSetup], [ARRIVAL, BREAKDOWN])).toBe(true);
  });

  it("says no when a phase reads otherwise (unwritten, or a colleague's since), or the phase to make is not there", () => {
    expect(ribbonMoveLanded(MOVE, [ARRIVAL, BREAKDOWN], [ARRIVAL, BREAKDOWN])).toBe(false);
    expect(ribbonMoveLanded(MOVE, [{ ...landedArrival, startsAt: "2030-05-10T17:00:00.000Z" }, BREAKDOWN, madeSetup], [ARRIVAL, BREAKDOWN])).toBe(false);
    expect(ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN], [ARRIVAL, BREAKDOWN])).toBe(false);
  });

  it("never takes a phase this copy already held for the one the move made", () => {
    expect(ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN, madeSetup], [ARRIVAL, BREAKDOWN, madeSetup])).toBe(false);
  });

  it("ribbonMoveUnwritten says the event stands as before only when every phase it changes reads as held and nothing of the kind it makes is new; a mixture is neither", () => {
    const before = [ARRIVAL, BREAKDOWN];
    expect({
      untouched: ribbonMoveUnwritten(MOVE, [ARRIVAL, BREAKDOWN], before),
      asAsked: ribbonMoveUnwritten(MOVE, [landedArrival, BREAKDOWN, madeSetup], before),
      arrivalOnly: ribbonMoveUnwritten(MOVE, [landedArrival, BREAKDOWN], before),
      setupOnly: ribbonMoveUnwritten(MOVE, [ARRIVAL, BREAKDOWN, madeSetup], before),
      aColleaguesArrival: ribbonMoveUnwritten(MOVE, [{ ...ARRIVAL, startsAt: "2030-05-10T17:00:00.000Z" }, BREAKDOWN], before),
    }).toEqual({ untouched: true, asAsked: false, arrivalOnly: false, setupOnly: false, aColleaguesArrival: false });
    expect([ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN], before), ribbonMoveLanded(MOVE, [ARRIVAL, BREAKDOWN, madeSetup], before)]).toEqual([false, false]);
  });

  it("looks at the room a changed phase is in, and at the time, length and room of the phase it made", () => {
    const before = [ARRIVAL, BREAKDOWN];
    expect({
      asAsked: ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN, madeSetup], before),
      arrivalInAnotherRoom: ribbonMoveLanded(MOVE, [{ ...landedArrival, spaceId: OTHER_ROOM }, BREAKDOWN, madeSetup], before),
      madeAtAnotherTime: ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN, { ...madeSetup, startsAt: "2030-05-10T16:00:00.000Z" }], before),
      madeAtAnotherLength: ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN, { ...madeSetup, durationMinutes: 30 }], before),
      madeInAnotherRoom: ribbonMoveLanded(MOVE, [landedArrival, BREAKDOWN, { ...madeSetup, spaceId: OTHER_ROOM }], before),
    }).toEqual({ asAsked: true, arrivalInAnotherRoom: false, madeAtAnotherTime: false, madeAtAnotherLength: false, madeInAnotherRoom: false });
  });
});

describe("saveRibbonMove: how the answer is read", () => {
  it("sends the move once, with a signal, and takes the event's phases as saved", async () => {
    moveMock.mockResolvedValue({ phases: [ARRIVAL] });
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "saved", phases: [ARRIVAL] });
    expect(moveMock).toHaveBeenCalledTimes(1);
    expect(moveMock.mock.calls[0]?.slice(0, 2)).toEqual([EVENT, MOVE]);
    expect(moveMock.mock.calls[0]?.[2]).toBeInstanceOf(AbortSignal);
  });

  it("a refusal because the times changed takes the phases it carries", async () => {
    moveMock.mockRejectedValue(new ApiError(409, "Changed", "EVENT_PHASES_CHANGED", { phases: [BREAKDOWN] }));
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "changed", phases: [BREAKDOWN] });
    moveMock.mockRejectedValue(new ApiError(409, "Exists", "EVENT_PHASE_EXISTS", { phases: [ARRIVAL] }));
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "changed", phases: [ARRIVAL] });
  });

  it("a refusal because the booking moved since the calendar was read takes the phases it carries, as its own outcome", async () => {
    moveMock.mockRejectedValue(new ApiError(409, "Moved", "EVENT_BOOKING_MOVED", { phases: [BREAKDOWN] }));
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "booking-moved", phases: [BREAKDOWN] });
  });

  it("a refusal because another booking of the event holds a phase takes the phases it carries, as its own outcome", async () => {
    moveMock.mockRejectedValue(new ApiError(409, "Other booking", "EVENT_PHASE_OTHER_BOOKING", { phases: [ARRIVAL] }));
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "other-booking", phases: [ARRIVAL] });
  });

  it.each([
    ["a 409 that carries no phases", new ApiError(409, "Conflict", "CONFLICT")],
    ["a body refused", new ApiError(400, "Invalid", "VALIDATION_ERROR")],
    ["a person refused", new ApiError(403, "Forbidden", "FORBIDDEN")],
    ["an event or phase gone", new ApiError(404, "Event phase not found", "NOT_FOUND")],
    ["an API from before the route", new ApiError(404, "Route POST /events/e/phase-moves not found.", "NOT_FOUND")],
    ["a room deleted", new ApiError(422, "Room", "EVENT_PHASE_SPACE_MISMATCH")],
  ])("%s is refused, nothing written", async (_name, error) => {
    moveMock.mockRejectedValue(error);
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "refused" });
  });

  it.each([
    ["a lost connection", new ApiError(0, "Network error", "NETWORK_ERROR")],
    ["a server error", new ApiError(500, "Internal", "INTERNAL_ERROR")],
    ["a proxy with no answer", new ApiError(504, "Gateway", "UNKNOWN")],
    ["an answer that cannot be read", new ApiError(0, "Shape", "RESPONSE_VALIDATION_ERROR")],
    ["something thrown that is not an answer", new TypeError("fetch failed")],
  ])("%s may have landed: unanswered", async (_name, error) => {
    moveMock.mockRejectedValue(error);
    await expect(saveRibbonMove(EVENT, MOVE, 1000)).resolves.toEqual({ kind: "unanswered" });
  });

  it("a request that does not answer within the bound is aborted and counted unanswered, whether or not it heeds the abort", async () => {
    let seen: AbortSignal | undefined;
    moveMock.mockImplementation((_event: string, _move: EventPhaseMove, signal: AbortSignal) => {
      seen = signal;
      return new Promise(() => {});
    });
    await expect(saveRibbonMove(EVENT, MOVE, 20)).resolves.toEqual({ kind: "unanswered" });
    expect(seen?.aborted).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import type { CalendarResponse, SupplierArrival } from "@omnitwin/types";
import { boardRange } from "../../../diary/lib/board-time.js";
import { boardSignals, type BoardSignals } from "../day-board-signals.js";
import { deriveDayBoard, type DayBoardSlotRequest } from "../day-board-state.js";
import type { TurnRoundCrew } from "../turn-round-crew.js";
import { NOTHING_TOLD, pulseEnded, tell, type Told } from "../use-cue-pulses.js";

// ---------------------------------------------------------------------------
// When a booking's edge owes a pulse: for an instruction the floor has not
// been given, never for one that was already standing, and never because a
// read has only just landed. Each case walks one booking through the day on
// the board's own derivation and asks, at each step, who owes a new pulse.
// ---------------------------------------------------------------------------

const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const MIN = 60_000;
const VENUE = "00000000-0000-4000-8000-000000000001";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const DINNER = "dinner";
const at = (minutes: number): string => new Date(NOW + minutes * MIN).toISOString();

function response(entries: readonly unknown[], conflicts: readonly unknown[] = []): CalendarResponse {
  const day = boardRange(NOW, "day", TZ);
  return {
    venueId: VENUE,
    range: { from: new Date(day.fromMs).toISOString(), to: new Date(day.toMs).toISOString() },
    rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: entries as CalendarResponse["entries"],
    conflicts: { conflicts: conflicts as CalendarResponse["conflicts"]["conflicts"], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }],
  };
}

function booking(from: number, to: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    entryType: "booking", id: DINNER, spaceId: HALL, kind: "ink", status: "active", state: "ink", title: "Dinner", eventType: "dinner",
    startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null,
    nextActionDueAt: null, eventId: null, seriesId: null, ...overrides,
  };
}

function arrival(id: string, due: number, arrivedAt: number | null = null): SupplierArrival {
  return {
    id, venueId: VENUE, bookingId: DINNER, supplierName: "Supplier", category: null, arrivesAt: at(due), leavesBy: null, entrance: null,
    contact: null, note: null, arrivedAt: arrivedAt === null ? null : at(arrivedAt), arrivedByName: null, leftAt: null, leftByName: null,
    revision: 1, updatedAt: at(-600),
  };
}

function request(id: string, urgency: "now" | "soon", ownerUserId: string | null = null): DayBoardSlotRequest {
  return { id, kind: "refreshments", bookingId: DINNER, state: ownerUserId === null ? "sent" : "accepted", urgency, quantity: 5, createdAt: at(-1), ownerUserId } as DayBoardSlotRequest;
}

interface Moment {
  readonly entries?: readonly unknown[];
  readonly requests?: readonly DayBoardSlotRequest[];
  readonly conflicts?: readonly unknown[];
  readonly changes?: number;
  /** Undefined while the suppliers have not been read. */
  readonly suppliers?: readonly SupplierArrival[] | undefined;
  readonly crew?: TurnRoundCrew | undefined;
  readonly wall?: boolean;
}

const RUNNING = [booking(-60, 120)];

function signalsAt(minutes: number, moment: Moment = {}): BoardSignals {
  const now = NOW + minutes * MIN;
  const { lanes } = deriveDayBoard(response(moment.entries ?? RUNNING, moment.conflicts), now, TZ, moment.requests ?? []);
  return boardSignals(lanes, now, new Map(moment.changes === undefined ? [] : [[DINNER, moment.changes]]), moment.wall === true ? null : {
    suppliers: moment.suppliers === undefined ? undefined : new Map([[DINNER, moment.suppliers]]),
    crew: moment.crew === undefined ? undefined : new Map([[DINNER, moment.crew]]),
  });
}

/** A board watched over a day: `see` shows it one moment and says whether the
 *  dinner's edge starts a new pulse for it. */
function watch(): { readonly see: (minutes: number, moment?: Moment, frozen?: boolean) => boolean; readonly told: () => Told } {
  let told = NOTHING_TOLD;
  return {
    see: (minutes, moment, frozen = false) => {
      const before = told.pulses.get(DINNER);
      const signals = signalsAt(minutes, moment);
      told = tell(told, signals, frozen);
      // Asked again on every render, it answers the same.
      expect(tell(told, signals, frozen)).toBe(told);
      const after = told.pulses.get(DINNER);
      return after !== undefined && after !== before;
    },
    told: () => told,
  };
}

describe("the pulse a booking's edge owes", () => {
  it("is owed for each new instruction and not for the countdown between them", () => {
    const board = watch();
    expect(board.see(0)).toBe(false);
    expect(board.see(104)).toBe(false);
    expect(board.see(105)).toBe(true);
    expect(board.see(110)).toBe(false);
    expect(board.see(115)).toBe(true);
    // Clear-down begins, and has five minutes left.
    expect(board.see(120)).toBe(true);
    expect(board.see(174)).toBe(false);
    expect(board.see(175)).toBe(true);
  });

  it("is never owed for a request, which a card does not show: the requests nobody has are listed beside the rooms", () => {
    const board = watch();
    board.see(0);
    expect(board.see(1, { requests: [request("tea", "soon")] })).toBe(false);
    expect(board.see(2, { requests: [request("tea", "soon"), request("chairs", "now")] })).toBe(false);
    expect(signalsAt(2, { requests: [request("chairs", "now")] }).byBooking.get(DINNER)?.tone).toBe("live");
  });

  it("is not owed when a change is acknowledged, and is for one more change to read", () => {
    const board = watch();
    board.see(0);
    expect(board.see(1, { changes: 1 })).toBe(true);
    expect(board.see(2, { changes: 2 })).toBe(true);
    expect(board.see(3, { changes: 1 })).toBe(false);
    expect(board.see(4)).toBe(false);
  });

  it("is not owed when an activity's two minutes are over, whatever shows again behind it", () => {
    const eventId = "visit";
    const phase = { entryType: "phase", id: "toast", name: "Toast", eventName: "Visit", eventId, spaceId: HALL, sortOrder: 0, startsAt: at(20), endsAt: at(40) };
    const day = [booking(-60, 120, { eventId }), phase];
    const board = watch();
    board.see(0, { entries: day });
    expect(board.see(10, { entries: day })).toBe(true);
    expect(board.see(20, { entries: day })).toBe(true);
    expect(signalsAt(22, { entries: day }).byBooking.get(DINNER)?.tone).toBe("live");
    expect(board.see(22, { entries: day })).toBe(false);
    // Over a booking's last quarter hour, whose own words were covered meanwhile.
    const closing = [booking(-60, 34, { eventId }), phase];
    const late = watch();
    late.see(17, { entries: closing });
    expect(late.see(19, { entries: closing })).toBe(false);
    expect(late.see(20, { entries: closing })).toBe(true);
    expect(signalsAt(22, { entries: closing }).byBooking.get(DINNER)?.task?.words).toBe("Ends in 12 min");
    expect(late.see(22, { entries: closing })).toBe(false);
  });

  it("is not owed when the suppliers are first read, nor when a failed read lands again saying the same", () => {
    const board = watch();
    board.see(0);
    expect(board.see(1, { suppliers: [arrival("flowers", -5)] })).toBe(false);
    expect(signalsAt(1, { suppliers: [arrival("flowers", -5)] }).byBooking.get(DINNER)?.task?.words).toBe("Supplier due");
    expect(board.see(2, {})).toBe(false);
    expect(board.see(3, { suppliers: [arrival("flowers", -5)] })).toBe(false);
    // One that fell late while the read was failing has not been said yet.
    expect(board.see(4, {})).toBe(false);
    expect(board.see(6, { suppliers: [arrival("flowers", -5)] })).toBe(true);
  });

  it("is owed for a second late supplier and not when one is marked in", () => {
    const board = watch();
    const both = [arrival("flowers", -5), arrival("band", 5)];
    board.see(0, { suppliers: both });
    expect(board.see(5, { suppliers: both })).toBe(true);
    expect(board.see(15, { suppliers: both })).toBe(true);
    expect(signalsAt(15, { suppliers: both }).byBooking.get(DINNER)?.task?.words).toBe("2 suppliers late");
    expect(board.see(16, { suppliers: [arrival("flowers", -5, 16), arrival("band", 5)] })).toBe(false);
    expect(board.see(17, { suppliers: [arrival("flowers", -5, 16), arrival("band", 5, 17)] })).toBe(false);
    // One is marked in as another falls late: as many as before, and one of them is new.
    const swapped = watch();
    swapped.see(5, { suppliers: both });
    expect(signalsAt(14, { suppliers: both }).byBooking.get(DINNER)?.task?.words).toBe("Supplier late");
    expect(swapped.see(14, { suppliers: both })).toBe(false);
    const next = [arrival("flowers", -5, 15), arrival("band", 5)];
    expect(signalsAt(15, { suppliers: next }).byBooking.get(DINNER)?.task?.words).toBe("Supplier late");
    expect(swapped.see(15, { suppliers: next })).toBe(true);
  });

  it("is not owed when the rota is first read, and is when somebody is then taken off the turn-round", () => {
    const entries = [booking(60, 120)];
    const crew = (hands: number): TurnRoundCrew => ({
      hands: Array.from({ length: hands }, (_, index) => ({ name: `Hand ${String(index)}`, spans: [], rostered: { kind: "room" } })),
      unfilled: 0, startMs: NOW, endMs: NOW + 60 * MIN, over: false,
    });
    const first = watch();
    first.see(1, { entries });
    expect(signalsAt(2, { entries, crew: crew(0) }).byBooking.get(DINNER)?.tone).toBe("staffing");
    expect(first.see(2, { entries, crew: crew(0) })).toBe(false);
    const later = watch();
    later.see(1, { entries, crew: crew(1) });
    expect(later.see(2, { entries, crew: crew(0) })).toBe(true);
  });

  it("is owed for the booking's own next instruction while a risk keeps the edge", () => {
    const board = watch();
    // A dance that comes too soon after the dinner holds both at risk.
    const tight: Moment = {
      entries: [booking(-60, 120), booking(125, 240, { id: "dance", title: "Dance" })],
      conflicts: [{ id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: HALL, entryIds: [DINNER, "dance"], explanation: "5 minutes between events; this changeover needs 60." }],
    };
    board.see(100, tight);
    expect(board.see(105, tight)).toBe(true);
    expect(board.see(115, tight)).toBe(true);
    const signal = signalsAt(115, tight).byBooking.get(DINNER);
    expect(signal?.tone).toBe("risk");
    expect(signal?.task).toEqual({ tone: "finish", words: "Ends in 5 min" });
  });

  it("waits while the board is frozen, and is owed once for what changed meanwhile", () => {
    const board = watch();
    board.see(100);
    expect(board.see(105, {}, true)).toBe(false);
    expect(board.see(106)).toBe(true);
    // Under way when the board freezes: it stops, and is not run again.
    expect(board.see(107, {}, true)).toBe(false);
    expect(board.see(108)).toBe(false);
  });

  it("ends once it has run, or once what it was for is no longer on show", () => {
    const board = watch();
    board.see(100);
    board.see(105);
    expect(pulseEnded(board.told(), DINNER).pulses.size).toBe(0);
    expect(pulseEnded(board.told(), "another")).toBe(board.told());
    // Never painted (a line the short wall leaves out), then overtaken.
    const taken = watch();
    taken.see(0);
    taken.see(1, { changes: 1 });
    expect(taken.told().pulses.has(DINNER)).toBe(true);
    taken.see(2);
    expect(taken.told().pulses.has(DINNER)).toBe(false);
  });

  it("starts afresh for a booking new to the board and for a day come back to", () => {
    const board = watch();
    expect(board.see(105)).toBe(false);
    expect(tell(board.told(), null, false)).toBe(NOTHING_TOLD);
  });
});

describe("the instants a booking's instructions change", () => {
  /** Every instant the board would wake for between two moments, by its own `next`. */
  function wakes(from: number, to: number, moment: Moment): readonly number[] {
    const found: number[] = [];
    for (let minute = from; minute < to;) {
      const { next } = signalsAt(minute, moment);
      if (!Number.isFinite(next) || next >= NOW + to * MIN) break;
      minute = (next - NOW) / MIN;
      found.push(minute);
    }
    return found;
  }

  it("wakes for an activity ten minutes ahead, at its start and when its words go", () => {
    const eventId = "visit";
    const phase = { entryType: "phase", id: "toast", name: "Toast", eventName: "Visit", eventId, spaceId: HALL, sortOrder: 0, startsAt: at(20), endsAt: at(40) };
    expect(wakes(0, 60, { entries: [booking(-60, 120, { eventId }), phase] })).toEqual([10, 20, 22]);
  });

  it("wakes for a supplier a quarter of an hour ahead, when due, when late and when no longer said to be", () => {
    expect(wakes(0, 300, { entries: [booking(10, 600)], suppliers: [arrival("flowers", 30)] })).toEqual([15, 30, 40, 210]);
    expect(wakes(0, 300, { entries: [booking(10, 600)], suppliers: [arrival("flowers", 30, 0)] })).toEqual([]);
  });

  it("says a supplier is late of a provisional booking too, as the day's sentence does, and nothing else", () => {
    const hold = [booking(60, 180, { kind: "hold", state: "hold", rank: 1 })];
    expect(signalsAt(5, { entries: hold, suppliers: [arrival("flowers", 0)] }).byBooking.size).toBe(0);
    expect(signalsAt(12, { entries: hold, suppliers: [arrival("flowers", 0)] }).byBooking.get(DINNER)?.task?.words).toBe("Supplier late");
  });

  it("says a supplier is due before a booking shorter than a quarter of an hour", () => {
    expect(signalsAt(0, { entries: [booking(20, 30)], suppliers: [arrival("flowers", 10)] }).byBooking.get(DINNER)?.task?.words).toBe("Supplier in 10 min");
  });
});

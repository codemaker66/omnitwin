import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import type { CalendarResponse, SupplierArrival } from "@omnitwin/types";
import { boardSignals } from "../lib/day-board-signals.js";
import { useCuePulses } from "../lib/use-cue-pulses.js";
import { boardRange } from "../../diary/lib/board-time.js";
import { DAY_BOARD_LEGEND, deriveDayBoard } from "../lib/day-board-state.js";
import { roomDay } from "../lib/day-board-rooms.js";
import { RoomCard, StateIcon } from "../DayBoardRooms.js";

// ---------------------------------------------------------------------------
// A short turn-round runs from the end of the booking it runs from (the one
// its words measure) to the next setup, not from whatever is listed before
// it: a talk held inside a running exhibition, or a first option beside the
// second, is not where it runs from. The room's card says it in words on the
// slot's line under All of today; the sentence-first board (T-753) draws no
// bar for it.
// ---------------------------------------------------------------------------

afterEach(() => { cleanup(); });

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = boardRange(NOW, "day", TZ);
/** The words a short turn-round says when the house needs an hour and the
 *  room has half of one, whatever space holds the number to its unit. */
const HALF_AN_HOUR_SHORT = /Turn-round 30\smin · needs 1\sh/u;

function response(entries: CalendarResponse["entries"]): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: new Date(DAY.fromMs).toISOString(), to: new Date(DAY.toMs).toISOString() },
    rooms: [{ id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries,
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }],
  };
}

/** A booking in the Grand Hall, its times in minutes from 13:00; a hold when it has a rank. */
function booking(id: string, title: string, startOffsetMin: number, endOffsetMin: number, rank: number | null = null): CalendarResponse["entries"][number] {
  const kind = rank === null ? "ink" : "hold";
  return {
    entryType: "booking", id, spaceId: GRAND_HALL, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt: new Date(NOW + startOffsetMin * MIN).toISOString(), endsAt: new Date(NOW + endOffsetMin * MIN).toISOString(),
    rank, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** The day with these pairs held at risk by the Diary, each for a reason that names the two. */
function heldAtRisk(entries: CalendarResponse["entries"], pairs: readonly (readonly [string, string])[]): CalendarResponse {
  const day = response(entries);
  return { ...day, conflicts: { ...day.conflicts, conflicts: pairs.map(([one, other]) => ({
    id: `${one}-${other}`, type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL, entryIds: [one, other], explanation: `${one} and ${other}`,
  })) } } as CalendarResponse;
}

/** The room's card for these bookings, with All of today unfolded. */
function unfoldedCard(entries: CalendarResponse["entries"]): void {
  const lane = deriveDayBoard(response(entries), NOW, TZ).lanes[0];
  if (lane === undefined) throw new Error("no lane");
  render(
    <ul>
      <RoomCard day={roomDay(lane)} nowMs={NOW} timeZone={TZ} venueSlug={null} today selectedId={null} onOpen={() => undefined} wall={false} frozen={false} />
    </ul>,
  );
  fireEvent.click(screen.getByRole("button", { name: "All of today" }));
}

/** The words on a slot's line, found by the title its name begins with. */
function lineWords(title: string): string {
  return screen.getByRole("button", { name: new RegExp(`^${title},`, "u") }).textContent ?? "";
}

const NO_CHANGES: ReadonlyMap<string, number> = new Map();

/** The Grand Hall's card at an instant, its cues as the page works them out. */
function Card({ day, now, frozen = false, wall = true, changed = NO_CHANGES, desk = {} }: {
  readonly day: CalendarResponse;
  readonly now: number;
  readonly frozen?: boolean;
  readonly wall?: boolean;
  readonly changed?: ReadonlyMap<string, number>;
  /** What only the desk may read: the suppliers and the rota. */
  readonly desk?: NonNullable<Parameters<typeof boardSignals>[3]>;
}): ReactElement {
  const { lanes } = deriveDayBoard(day, now, TZ);
  const signals = boardSignals(lanes, now, changed, wall ? null : desk);
  const cues = useCuePulses(signals, frozen);
  if (lanes[0] === undefined) throw new Error("missing lane");
  return (
    <ol>
      <RoomCard day={roomDay(lanes[0])} nowMs={now} timeZone={TZ} venueSlug={null} today selectedId={null} onOpen={() => undefined}
        wall={wall} frozen={frozen} changed={changed} signals={signals.byBooking} pulses={cues.pulses} onPulseEnd={cues.ended} />
    </ol>
  );
}

describe("the hallkeeper's colour cues", () => {
  const at = (minutes: number): string => new Date(NOW + minutes * MIN).toISOString();
  const id = "dinner";
  const meals = response([booking(id, "Dinner", -30, 30)]);
  const noChanges = new Map<string, number>();
  const emptyDesk = {};
  const deskSignals = (minutes: number) => {
    const now = NOW + minutes * MIN;
    return boardSignals(deriveDayBoard(meals, now, TZ).lanes, now, noChanges, emptyDesk);
  };

  it("uses the same corrected clock through doors, the closing warnings and both clear-down cues", () => {
    const cue = (offset: number) => deskSignals(offset).byBooking.get(id);
    expect(cue(-91)).toBeUndefined();
    expect(cue(-90)?.tone).toBe("green");
    expect(cue(-60)?.tone).toBe("amber");
    expect(cue(-40)?.tone).toBe("amber-deep");
    expect(cue(-30)?.tone).toBe("live");
    expect(deskSignals(0).next).toBe(NOW + 15 * MIN);
    expect(cue(15)?.task).toEqual({ tone: "finish", words: "Ends in 15 min" });
    expect(cue(24)?.shown).toEqual(cue(15)?.shown);
    expect(cue(25)?.shown).not.toEqual(cue(24)?.shown);
    expect(cue(30)?.tone).toBe("reset");
    expect(cue(85)?.shown).not.toEqual(cue(84)?.shown);
    expect(cue(90)).toBeUndefined();
    const hold = deriveDayBoard(response([booking(id, "Provisional", -30, 10, 1)]), NOW, TZ);
    expect(boardSignals(hold.lanes, NOW, noChanges, null).byBooking.size).toBe(0);
  });

  it("limits a phase to this visit and keeps running-order free text off the wall", () => {
    const eventId = "visit";
    const phase = { entryType: "phase", eventName: "Visit", eventId, spaceId: GRAND_HALL, sortOrder: 0 } as const;
    const day = response([
      { ...booking(id, "Dinner", -30, 30), eventId },
      { ...phase, id: "later", name: "Next visit", startsAt: at(60), endsAt: at(90) },
      { ...phase, id: "talk", name: "Guest speaker", startsAt: at(10), endsAt: at(20) },
    ]);
    const signals = (minutes: number, wall: boolean) => {
      const now = NOW + minutes * MIN;
      return boardSignals(deriveDayBoard(day, now, TZ).lanes, now, noChanges, wall ? null : {}).byBooking.get(id);
    };
    expect(signals(-1, false)?.tone).toBe("live");
    expect(signals(0, false)?.task?.words).toBe("Guest speaker in 10 min");
    expect(signals(0, true)?.task?.words).toBe("Phase in 10 min");
    expect(signals(10, false)?.task?.words).toBe("Guest speaker due now");
    expect(signals(12, false)?.tone).toBe("live");
  });

  it("says nothing of a request, keeps the deadline under a risk, and stops when the room is cleared", () => {
    const now = NOW + 25 * MIN;
    const request = { id: "tea", kind: "refreshments", bookingId: id, state: "sent", urgency: "now", quantity: 5, createdAt: at(24) } as const;
    const asked = deriveDayBoard(meals, now, TZ, [request]);
    // The next action and the panel carry it; an edge for it would be a colour with no words on the card.
    expect(boardSignals(asked.lanes, now, noChanges, null)).toEqual(boardSignals(deriveDayBoard(meals, now, TZ).lanes, now, noChanges, null));
    const past = NOW + 36 * MIN;
    const seen = { bookingId: id, kind: "live", observedAt: at(10) } as const;
    const overrun = deriveDayBoard(meals, past, TZ, [], [seen]);
    expect(boardSignals(overrun.lanes, past, noChanges, null).byBooking.get(id)?.tone).toBe("risk");
    const cleared = deriveDayBoard(meals, past, TZ, [], [seen, { ...seen, observedAt: at(35), kind: "done" }]);
    expect(boardSignals(cleared.lanes, past, noChanges, null).byBooking.size).toBe(0);
    // A pair held at risk while the first of them has five minutes to run.
    const held = deriveDayBoard(heldAtRisk([booking(id, "Dinner", -30, 30), booking("late", "Late bar", 35, 90)], [[id, "late"]]), now, TZ);
    expect(boardSignals(held.lanes, now, noChanges, null).byBooking.get(id)).toMatchObject({ tone: "risk", task: { tone: "finish", words: "Ends in 5 min" } });
  });

  it("uses only waiting suppliers and the published cover for an imminent turn-round", () => {
    const lanes = deriveDayBoard(response([booking(id, "Dinner", 60, 120)]), NOW, TZ).lanes;
    const arrival: SupplierArrival = {
      id: "arrival", venueId: VENUE, bookingId: id, supplierName: "Supplier", category: null,
      arrivesAt: at(10), leavesBy: null, entrance: null, contact: null, note: null, arrivedAt: null,
      arrivedByName: null, leftAt: null, leftByName: null, revision: 1, updatedAt: at(-60),
    };
    const supplier = (minutes: number, arrivedAt: string | null) => {
      const suppliers = new Map([[id, [{ ...arrival, arrivedAt }]]]);
      return boardSignals(lanes, NOW + minutes * MIN, noChanges, { suppliers }).byBooking.get(id);
    };
    expect(supplier(0, null)?.task?.words).toBe("Supplier in 10 min");
    expect(supplier(10, null)?.task?.words).toBe("Supplier due");
    expect(supplier(20, null)?.task?.words).toBe("Supplier late");
    expect(supplier(20, at(18))?.tone).toBe("green");
    // From a read that has failed since, a tap at the door may be missing: nobody is called late, and the edge stays.
    const old = (waiting: readonly SupplierArrival[]): ReturnType<typeof boardSignals> => boardSignals(lanes, NOW + 20 * MIN, noChanges, { suppliers: new Map([[id, waiting]]), suppliersOld: true });
    expect(old([arrival]).byBooking.get(id)).toMatchObject({ tone: supplier(20, null)?.tone, task: { words: "Supplier due", otherwise: "Supplier late" } });
    expect(old([arrival, { ...arrival, id: "second" }]).byBooking.get(id)?.task).toMatchObject({ words: "2 suppliers due", otherwise: "2 suppliers late" });
    // The tag is as wide as the longer of the two whichever is said; a supplier not late yet has the one wording.
    expect(supplier(20, null)?.task?.otherwise).toBe("Supplier due");
    expect(supplier(10, null)?.task?.otherwise).toBeUndefined();
    const { container } = render(<Card day={response([booking(id, "Dinner", 60, 120)])} now={NOW + 20 * MIN} wall={false} desk={{ suppliers: new Map([[id, [arrival]]]) }} />);
    expect(container.querySelector(".dayboard-duty")?.textContent).toBe("Supplier late");
    expect(container.querySelector(".dayboard-duty > .dayboard-duty-words")?.getAttribute("data-otherwise")).toBe("Supplier due");
    const missing = { suppliers: new Map([[id, [arrival]]]) };
    for (const minutes of [20, 25, 30]) {
      const now = NOW + minutes * MIN;
      const closing = deriveDayBoard(meals, now, TZ);
      expect(boardSignals(closing.lanes, now, noChanges, missing).byBooking.get(id)?.tone).toBe(minutes < 30 ? "finish" : "reset");
    }
    const crew = new Map([[id, { hands: [], unfilled: 1, startMs: NOW, endMs: NOW + HOUR, over: false }]]);
    expect(boardSignals(lanes, NOW, noChanges, { crew }).byBooking.get(id)?.tone).toBe("staffing");
    expect(boardSignals(lanes, NOW, new Map([[id, 1]]), null).byBooking.get(id)?.tone).toBe("changed");
  });

  it("keeps the pulse when what comes then becomes the lead at doors", () => {
    const day = response([booking("first", "Lunch", -60, 0), booking("next", "Dinner", 0, 60)]);
    const { container, rerender } = render(<Card day={day} now={NOW - MIN} />);
    expect(container.querySelector('.dayboard-then[data-booking="next"]')).toBeTruthy();
    rerender(<Card day={day} now={NOW} />);
    expect(container.querySelector('.is-lead[data-booking="next"] .dayboard-signal[data-pulse]')).toBeTruthy();
  });

  it("only pulses when the instruction changes and keeps the new words in the accessible name", () => {
    const card = (offset: number, frozen = false): ReactElement => <Card day={meals} now={NOW + offset * MIN} frozen={frozen} />;
    const { container, rerender } = render(card(14));
    const edge = (): Element | null => container.querySelector(".dayboard-signal");
    const moving = (): boolean => edge()?.getAttribute("data-pulse") === "true";
    expect(moving()).toBe(false);
    rerender(card(15));
    expect(screen.getByRole("group", { name: /Ends in 15 min/u })).toBeTruthy();
    const first = edge();
    expect(moving()).toBe(true);
    // The countdown ticks on the same edge, which keeps the pulse it is running.
    rerender(card(16));
    expect(edge()).toBe(first);
    // A new instruction takes a new edge, so its pulse starts from the beginning.
    rerender(card(25));
    expect(edge()).not.toBe(first);
    expect(moving()).toBe(true);
    // Frozen, the words and the edge stand and nothing moves; nothing is replayed after.
    rerender(card(26, true));
    expect(screen.getByRole("group", { name: /Ends in 4 min/u })).toBeTruthy();
    expect(edge()).not.toBeNull();
    expect(moving()).toBe(false);
    rerender(card(27));
    expect(moving()).toBe(false);
  });

  it("keeps the instruction's own colour and icon while a risk has the edge", () => {
    const day = heldAtRisk([booking(id, "Dinner", -30, 30), booking("late", "Late bar", 35, 90)], [[id, "late"]]);
    const { container } = render(<Card day={day} now={NOW + 20 * MIN} />);
    expect(container.querySelector(".dayboard-slab")?.getAttribute("data-signal")).toBe("risk");
    const duty = container.querySelector(".dayboard-duty");
    expect(duty?.textContent).toBe("Ends in 10 min");
    expect(duty?.getAttribute("data-duty")).toBe("finish");
    expect(duty?.querySelector("svg")?.getAttribute("class")).toContain("lucide-hourglass");
  });
});

describe("what comes then, and what All of today folds away", () => {
  const at = (minutes: number): string => new Date(NOW + minutes * MIN).toISOString();
  const then = (): Element | null => document.querySelector(".dayboard-then");
  const fold = (): HTMLElement => screen.getByRole("button", { name: /^All of today/u });

  it("says on the line what the next function asks for already, in the edge's colour, and pulses there when it is new", () => {
    // Setting up from 14:05 for a supper at 15:00, once the lunch has gone, in a house with no turn-round rule.
    const day = { ...response([booking("lunch", "Lunch", -60, 60), booking("supper", "Supper", 120, 240)]), turnaroundRules: [] };
    const desk = { suppliers: new Map([["supper", [{
      id: "arrival", venueId: VENUE, bookingId: "supper", supplierName: "Supplier", category: null,
      arrivesAt: at(65), leavesBy: null, entrance: null, contact: null, note: null, arrivedAt: null,
      arrivedByName: null, leftAt: null, leftByName: null, revision: 1, updatedAt: at(-60),
    } satisfies SupplierArrival]]]) };
    const { rerender } = render(<Card day={day} now={NOW + 49 * MIN} wall={false} desk={desk} />);
    // Its state alone puts no colour on the line, which does not say its state.
    expect(then()?.getAttribute("data-signal")).toBeNull();
    expect(then()?.textContent).toBe("then 15:00 · Supper");
    rerender(<Card day={day} now={NOW + 50 * MIN} wall={false} desk={desk} />);
    expect(then()?.textContent).toBe("then 15:00 · SupperSupplier in 15 min");
    expect(then()?.getAttribute("data-signal")).toBe("supplier");
    expect(then()?.querySelector(".dayboard-signal[data-pulse]")).toBeTruthy();
    fireEvent.animationEnd(then()?.querySelector(".dayboard-signal") as Element);
    expect(then()?.querySelector(".dayboard-signal[data-pulse]")).toBeNull();
    // Beside the fold, so the fold does not say it again.
    expect(fold().textContent).toBe("All of today");
    // The wall is never told who delivers, so its line asks for nothing.
    rerender(<Card day={day} now={NOW + 50 * MIN} />);
    expect(then()?.textContent).toBe("then 15:00 · Supper");
    expect(then()?.getAttribute("data-signal")).toBeNull();
  });

  it("marks the fold with the changes and the instruction it hides, and stops once it is open", () => {
    // Under All of today: an exhibition talk in its last ten minutes, and a late bar with two changes to read.
    const day = response([
      booking("exhibition", "Exhibition", -120, 240), booking("talk", "Talk", -30, 10),
      booking("supper", "Supper", 300, 360), booking("bar", "Late bar", 420, 480),
    ]);
    render(<Card day={day} now={NOW} wall={false} changed={new Map([["bar", 2], ["supper", 1]])} />);
    // One function, though it has two changes; the supper's is on the line beside the fold.
    expect(fold().getAttribute("aria-label")).toBe("All of today, 1 changed, a function with a change to read, Ends in 10 min");
    expect(fold().textContent).toBe("All of today1 changedEnds in 10 min");
    expect(then()?.textContent).toBe("then 18:00 · SupperChanged");
    expect(then()?.getAttribute("data-signal")).toBe("changed");
    fireEvent.click(fold());
    expect(fold().getAttribute("aria-label")).toBeNull();
    expect(fold().textContent).toBe("All of today");
    expect(lineWords("Late bar")).toContain("2 changes");
    expect(lineWords("Talk")).toContain("Ends in 10 min");
  });

  it("counts on the fold the functions at risk whose reason the card does not give", () => {
    const entries = [
      booking("lunch", "Lunch", -60, 60), booking("tea", "Tea", 65, 120), booking("supper", "Supper", 300, 400), booking("bar", "Late bar", 405, 480),
    ];
    // The lunch and the tea hold one reason; the supper and the late bar another.
    render(<Card day={heldAtRisk(entries, [["lunch", "tea"], ["supper", "bar"]])} now={NOW} wall={false} />);
    // The lead gives its own reason, the line says the tea is at risk, and the fold counts the other two.
    expect(document.querySelector(".is-lead .dayboard-slab-why")?.textContent).toBe("lunch and tea");
    expect(then()?.textContent).toBe("then 14:05 · TeaAt risk");
    expect(fold().getAttribute("aria-label")).toBe("All of today, 2 at risk");
    cleanup();
    // With only the later pair at risk, the card gives the supper's reason itself, and the fold counts the bar.
    render(<Card day={heldAtRisk(entries, [["supper", "bar"]])} now={NOW} wall={false} />);
    expect(document.querySelector(".dayboard-room-why")?.textContent).toBe("supper and bar");
    expect(then()?.textContent).toBe("then 14:05 · TeaTurn-round 5\u00a0min · needs 1\u00a0h");
    expect(fold().getAttribute("aria-label")).toBe("All of today, 1 at risk");
  });
});

describe("a dinner that is running beside an option nobody let go", () => {
  // The option opened an hour before the dinner. It ends inside it, or runs on.
  it.each([["has ended", -30], ["runs on", 90]])("is what the card names, on the wall too, when the option %s", (_, end) => {
    const day = response([booking("drinks", "Rotary drinks", -210, end, 1), booking("dinner", "Chamber dinner", -150, 150)]);
    const { container, rerender } = render(<Card day={day} now={NOW} />);
    const lead = (): string => container.querySelector(".dayboard-slab.is-lead")?.textContent ?? "";
    expect(lead()).toMatch(/^LIVE · 2\sh\s30 elapsedChamber dinner/u);
    // The wall reads out what is on. An option is counted in the day's sentence.
    expect(screen.queryByText("Rotary drinks")).toBeNull();

    rerender(<Card day={day} now={NOW} wall={false} />);
    expect(lead()).toMatch(/^LIVE · 2\sh\s30 elapsedChamber dinner/u);
    fireEvent.click(screen.getByRole("button", { name: "All of today" }));
    expect(lineWords("Rotary drinks")).toContain(end < 0 ? "Clear-down" : "LIVE");
  });
});

describe("the legend", () => {
  it("keys each state by the icon a slot in that state wears", () => {
    const states: readonly (readonly [number, string])[] = [
      [-300, "quiet"], [-80, "green"], [-50, "amber"], [-35, "amber-deep"], [0, "live"], [40, "sage"], [200, "faded"],
    ];
    const worn = new Map<string, string | null>();
    const icon = (): string | null => document.querySelector(".dayboard-slab .dayboard-verb svg")?.getAttribute("class") ?? null;
    const dinner = response([booking("dinner", "Dinner", -30, 30)]);
    for (const [minutes, tone] of states) {
      render(<Card day={dinner} now={NOW + minutes * MIN} wall={false} />);
      expect(document.querySelector(".dayboard-slab")?.getAttribute("data-tone")).toBe(tone);
      worn.set(tone, icon());
      cleanup();
    }
    render(<Card day={heldAtRisk([booking("dinner", "Dinner", -30, 30), booking("bar", "Late bar", 35, 90)], [["dinner", "bar"]])} now={NOW} />);
    worn.set("red", icon());
    cleanup();
    for (const entry of DAY_BOARD_LEGEND) {
      const { container, unmount } = render(<StateIcon icon={entry.icon} />);
      expect([entry.tone, worn.get(entry.tone)]).toEqual([entry.tone, container.querySelector("svg")?.getAttribute("class")]);
      unmount();
    }
    expect(DAY_BOARD_LEGEND.map((entry) => entry.tone).sort()).toEqual([...worn.keys()].sort());
  });
});

describe("a short turn-round, said on the room's card", () => {
  it("runs from the exhibition's end to the dinner's setup, not from a talk held inside the exhibition", () => {
    // Exhibition 10:00–18:00 with a talk 10:30–11:00 inside it; dinner at
    // 18:30, half an hour after the exhibition where the house needs an hour.
    // From the talk it would be seven and a half hours, and not short.
    unfoldedCard([
      booking("exhibition", "Exhibition", -180, 300),
      booking("talk", "Talk", -150, -120),
      booking("dinner", "Dinner", 330, 570),
    ]);
    expect(lineWords("Dinner")).toMatch(HALF_AN_HOUR_SHORT);
  });

  it("runs a second option's from the lunch before both options, not from the first option beside it", () => {
    // Lunch 12:00–14:00, then a 1st and a 2nd option from 14:30.
    unfoldedCard([
      booking("lunch", "Lunch", -60, 60),
      booking("first", "Awards dinner", 90, 390, 1),
      booking("second", "Charity dinner", 90, 390, 2),
    ]);
    expect(lineWords("Awards dinner")).toMatch(HALF_AN_HOUR_SHORT);
    expect(lineWords("Charity dinner")).toMatch(HALF_AN_HOUR_SHORT);
  });
});

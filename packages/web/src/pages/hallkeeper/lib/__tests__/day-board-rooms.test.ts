import { describe, expect, it } from "vitest";
import type { CalendarResponse } from "@omnitwin/types";
import { boardRange } from "../../../diary/lib/board-time.js";
import { deriveDayBoard, runningDays, type DayBoardSlotObservation, type DayBoardSlotRequest } from "../day-board-state.js";
import { boardWindow } from "../day-board-layout.js";
import { boardHeadline, boardSummary, countWord, dayCounts, roomDay, roomInFocus, showingLine, summaryText, thenLine, type SentenceReads, type SummaryPart } from "../day-board-rooms.js";
import { turnRound } from "../../DayBoardRooms.js";

// The rooms board's reading of a day: a room's slots fall into earlier, lead,
// next and later, and its card names the lead, what comes next and why it is
// at risk; the line of counts filters; the sentence says only what the board
// knows. The crowded day is read in day-board-crowded.test.ts; these are the
// edges.

const VENUE = "00000000-0000-4000-8000-000000000001";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const TZ = "Europe/London";
/** 13:00 on a summer Wednesday in Glasgow. */
const NOW = Date.parse("2026-09-16T12:00:00.000Z");
const HOUR = 3_600_000;
const MIN = 60_000;
const DAY = boardRange(NOW, "day", TZ);

function response(entries: CalendarResponse["entries"] = []): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: new Date(DAY.fromMs).toISOString(), to: new Date(DAY.toMs).toISOString() },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries,
    conflicts: { conflicts: [], checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "" } } },
    turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 60, isActive: true }],
  };
}

function booking(id: string, startOffsetMin: number, endOffsetMin: number, overrides: Partial<{ spaceId: string; title: string }> = {}): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId: overrides.spaceId ?? GRAND_HALL, kind: "ink", status: "active", state: "ink", title: overrides.title ?? `Booking ${id}`,
    eventType: "dinner", startsAt: new Date(NOW + startOffsetMin * MIN).toISOString(), endsAt: new Date(NOW + endOffsetMin * MIN).toISOString(),
    rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** An option on the room: a hold at the given rank, which may not happen. */
function hold(id: string, startOffsetMin: number, endOffsetMin: number, rank: number, title: string): CalendarResponse["entries"][number] {
  return { ...booking(id, startOffsetMin, endOffsetMin, { title }), kind: "hold", state: "hold", rank } as CalendarResponse["entries"][number];
}

function request(id: string, bookingId: string, minutesAgo: number, ownerUserId: string | null = null): DayBoardSlotRequest {
  return {
    id, bookingId, roomId: GRAND_HALL, kind: "chairs", quantity: 4, urgency: "soon",
    state: ownerUserId === null ? "sent" : "accepted", ownerUserId, ownerName: ownerUserId === null ? null : "Elaine",
    createdAt: new Date(NOW - minutesAgo * MIN).toISOString(),
  };
}

describe("a room's day", () => {
  it("puts the finished first, then what the room is doing, what comes next and what comes after", () => {
    const board = deriveDayBoard(response([
      booking("a", -6 * 60, -5 * 60), booking("b", -60, 60), booking("c", 3 * 60, 4 * 60), booking("d", 6 * 60, 7 * 60),
    ]), NOW, TZ);
    const lane = board.lanes[0];
    if (lane === undefined) throw new Error("no lane");
    const day = roomDay(lane);
    expect(day.earlier.map((slot) => slot.bookingId)).toEqual(["a"]);
    expect(day.lead?.bookingId).toBe("b");
    expect(day.next?.bookingId).toBe("c");
    expect(day.later.map((slot) => slot.bookingId)).toEqual(["d"]);
    expect(day.tone).toBe("live");
  });

  it("reddens a room's edge while anything ahead of it is at risk, not only what it shows first", () => {
    const blocking = response([booking("a", -60, 60), booking("b", 3 * 60, 4 * 60), booking("c", 4 * 60 + 10, 5 * 60)]);
    const board = deriveDayBoard({
      ...blocking,
      conflicts: { ...blocking.conflicts, conflicts: [{ id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL, entryIds: ["b", "c"], explanation: "10 minutes between events; this changeover needs 60." }] },
    } as CalendarResponse, NOW, TZ);
    const lane = board.lanes[0];
    if (lane === undefined) throw new Error("no lane");
    const day = roomDay(lane);
    // The live dinner leads; the risk is under Next and Later.
    expect(day.lead?.state).toBe("live");
    expect(day.later.map((slot) => slot.state)).toEqual(["exception"]);
    expect(day.tone).toBe("red");
  });

  it("names every function under way beside the lead \"Also now\", whatever its state, never \"Next\" or \"Later\"", () => {
    const exhibition = { ...booking("x", -50 * 60, 52 * 60), title: "Exhibition" } as CalendarResponse["entries"][number];
    // Inside the running exhibition: two talks live, a coffee clearing down
    // (nothing after it until the dinner, so its clear-down runs on), and a
    // dinner still to come.
    const board = deriveDayBoard(response([
      exhibition, booking("t", -30, 60), booking("u", -20, 40), booking("c", -15, -5), booking("d", 3 * 60, 5 * 60),
    ]), NOW, TZ);
    const lane = board.lanes[0];
    if (lane === undefined) throw new Error("no lane");
    const day = roomDay(lane);
    expect(day.lead?.bookingId).toBe("x");
    expect(day.alsoNow.map((slot) => [slot.bookingId, slot.state])).toEqual([["t", "live"], ["u", "live"], ["c", "clear-down"]]);
    expect(day.next?.bookingId).toBe("d");
    expect(day.later).toEqual([]);
    // Alone, the exhibition has nothing beside it.
    expect(roomDay({ ...lane, slots: lane.slots.slice(0, 1) }).alsoNow).toEqual([]);
  });

  it("keeps a function under way \"Also now\" when an exception lays its state over it: held at risk while live or clearing down, or running over", () => {
    /** The room's day with the Diary holding one changeover blocking. */
    const held = (entries: CalendarResponse["entries"], pair: readonly [string, string], observations: readonly DayBoardSlotObservation[] = []): ReturnType<typeof roomDay> => {
      const day = response(entries);
      const board = deriveDayBoard({
        ...day,
        conflicts: { ...day.conflicts, conflicts: [{ id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL, entryIds: [...pair], explanation: "10 minutes between events; this changeover needs 60." }] },
      } as CalendarResponse, NOW, TZ, [], observations);
      const lane = board.lanes[0];
      if (lane === undefined) throw new Error("no lane");
      return roomDay(lane);
    };
    // A talk live inside the running exhibition, held at risk with the
    // private view ten minutes after it: the talk is happening now.
    const exhibition = { ...booking("x", -50 * 60, 52 * 60), title: "Exhibition" } as CalendarResponse["entries"][number];
    const talk = held([exhibition, booking("t", -30, 60), booking("v", 70, 150)], ["t", "v"]);
    expect(talk.lead?.bookingId).toBe("x");
    expect(talk.alsoNow.map((slot) => [slot.bookingId, slot.state, slot.underWay])).toEqual([["t", "exception", true]]);
    expect(talk.next?.bookingId).toBe("v");
    expect(talk.next?.underWay).toBe(false);
    expect(talk.later).toEqual([]);
    // A coffee clearing down beside the live lunch, held at risk with the
    // talk set up 25 minutes after it ends.
    const coffee = held([booking("l", -120, 120), booking("c", -40, -5), booking("n", 20, 100)], ["c", "n"]);
    expect(coffee.alsoNow.map((slot) => [slot.bookingId, slot.state, slot.underWay])).toEqual([["c", "exception", true]]);
    expect(coffee.next?.bookingId).toBe("n");
    // Seen in use past its end and not marked done: running over, and so
    // under way, as before.
    const seen: DayBoardSlotObservation = { bookingId: "o", spaceId: GRAND_HALL, kind: "live", observedAt: new Date(NOW - 60 * MIN).toISOString(), actorName: "Elaine" };
    const overrun = held([booking("l", -120, 120), booking("o", -90, -30), booking("n", 3 * 60, 4 * 60)], ["l", "n"], [seen]);
    expect(overrun.alsoNow.map((slot) => [slot.bookingId, slot.exception, slot.underWay])).toEqual([["o", "overrun", true]]);
    expect(overrun.next?.bookingId).toBe("n");
  });

  describe("with bookings over each other's hours", () => {
    /** The confirmed dinner, live since 10:30. */
    const dinner = booking("dinner", -150, 150, { title: "Chamber dinner" });
    const other = (kind: string, from: number, to: number): CalendarResponse["entries"][number] =>
      ({ ...hold("other", from, to, 1, "Rotary drinks"), kind, state: kind, rank: kind === "hold" ? 1 : null }) as CalendarResponse["entries"][number];
    /** What the card leads with and names beside it, and the booking the next action is about. */
    const said = (entries: CalendarResponse["entries"], seen: readonly DayBoardSlotObservation[] = []): readonly unknown[] => {
      const { lanes, nextAction } = deriveDayBoard(response(entries), NOW, TZ, [], seen);
      if (lanes[0] === undefined) throw new Error("no lane");
      const day = roomDay(lanes[0]);
      return [day.lead?.bookingId, day.lead?.state, day.alsoNow.map((slot) => slot.bookingId), nextAction.bookingId];
    };

    it.each([
      ["an option that opened before it and is being cleared away", "hold", -210, -30],
      ["an option that opened with it and is being cleared away", "hold", -150, -30],
      ["a house block that opened before it and is being cleared away", "internal_block", -210, -30],
      ["an option that opened before it and still runs", "hold", -210, 60],
      ["an option that opened with it and runs on after it", "hold", -150, 240],
      ["a house block that opened before it and still runs", "internal_block", -210, 60],
      ["a viewing that opened before it and still runs", "viewing", -160, 10],
    ])("leads with the confirmed dinner that is running, not with %s", (_, kind, from, to) => {
      expect(said([other(kind, from, to), dinner])).toEqual(["dinner", "live", ["other"], "dinner"]);
    });

    it("leads with a confirmed booking while it is cleared away, not with an option that runs on past it", () => {
      const drinks = booking("drinks", -180, -30);
      expect(said([drinks, other("hold", -120, 180)])).toEqual(["drinks", "clear-down", ["other"], "drinks"]);
      expect(said([other("hold", -240, 180), drinks])).toEqual(["drinks", "clear-down", ["other"], "drinks"]);
    });

    it("leads with an option only where nothing confirmed is under way, and then with one that runs before one that has ended", () => {
      expect(said([other("hold", -60, 240), booking("later", 180, 300)])).toEqual(["other", "live", [], "other"]);
      expect(said([other("hold", -180, -30), hold("second", -120, 120, 2, "Guild supper")])).toEqual(["second", "live", ["other"], "second"]);
    });

    it("takes an option a hallkeeper has seen in use for what it is, and never hides that one beside the lead is at risk", () => {
      const inUse: DayBoardSlotObservation = { bookingId: "other", spaceId: GRAND_HALL, kind: "live", observedAt: new Date(NOW - 60 * MIN).toISOString() };
      expect(said([other("hold", -210, 60), dinner], [inUse])).toEqual(["other", "live", ["dinner"], "other"]);

      const day = response([other("hold", -210, 60), dinner, booking("next", 70, 200)]);
      const conflicts = { ...day.conflicts, conflicts: [{ id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL, entryIds: ["other", "next"], explanation: "10 minutes between events." }] };
      const { lanes, nextAction } = deriveDayBoard({ ...day, conflicts } as CalendarResponse, NOW, TZ);
      if (lanes[0] === undefined) throw new Error("no lane");
      const room = roomDay(lanes[0]);
      expect([room.lead?.bookingId, room.atRisk?.bookingId, room.tone]).toEqual(["dinner", "other", "red"]);
      expect(nextAction.bookingId).toBe("other");
    });
  });

  it("dimensions no turn-round between two bookings at once: a second option, a talk inside an exhibition", () => {
    const board = deriveDayBoard(response([booking("first", 6 * 60, 10 * 60), booking("second", 6 * 60, 10 * 60)]), NOW, TZ);
    expect(board.lanes[0]?.slots.map((slot) => slot.gapBefore)).toEqual([null, null]);
    // Back to back is still a changeover, short of its rule.
    const tight = deriveDayBoard(response([booking("a", 60, 120), booking("b", 120, 180)]), NOW, TZ);
    expect(tight.lanes[0]?.slots[1]?.gapBefore).toEqual({ minutes: 0, neededMinutes: 60, short: true });
  });

  it("runs the turn-round after an exhibition from the exhibition, not a talk held inside it", () => {
    const board = deriveDayBoard(response([
      booking("exhibition", 60, 11 * 60), booking("talk", 3 * 60, 4 * 60), booking("dinner", 12 * 60, 14 * 60),
    ]), NOW, TZ);
    const [exhibition, talk, dinner] = board.lanes[0]?.slots ?? [];
    expect([exhibition?.previousBookingId, talk?.previousBookingId, dinner?.previousBookingId]).toEqual([null, null, "exhibition"]);
    expect(talk?.gapBefore).toBeNull();
    // An hour from the exhibition's end, not eight from the talk's.
    expect(dinner?.gapBefore).toEqual({ minutes: 60, neededMinutes: 60, short: false });
  });

  it("runs a function inside a longer booking from the function before it, still warning when that room is not cleared", () => {
    // An exhibition runs all week; today a talk runs 12:00–13:00 inside it,
    // then a private view from 18:30. The talk was marked done, not cleaned.
    const exhibition = { ...booking("exhibition", -50 * 60, 52 * 60), title: "Exhibition" } as CalendarResponse["entries"][number];
    const day = response([exhibition, booking("talk", -60, 0, { title: "Talk" }), booking("view", 330, 480, { title: "Private view" })]);
    const seen: DayBoardSlotObservation[] = [{ bookingId: "talk", spaceId: GRAND_HALL, kind: "done", observedAt: new Date(NOW + 5 * MIN).toISOString() }];
    const atSix = NOW + 5 * HOUR;
    const [, talk, view] = deriveDayBoard(day, atSix, TZ, [], seen).lanes[0]?.slots ?? [];
    // The talk sits inside the running exhibition: no turn-round of its own.
    expect([talk?.previousBookingId, talk?.gapBefore]).toEqual([null, null]);
    expect(view?.previousBookingId).toBe("talk");
    expect(view?.gapBefore).toEqual({ minutes: 330, neededMinutes: 60, short: false });
    expect([view?.stateLabel, view?.exceptionDetail]).toEqual(["Changeover at risk", "Talk not yet cleared · 30\u00a0min until doors, 1\u00a0h needed"]);
  });

  it("runs no turn-round for a function inside a booking that took the room after the one before it", () => {
    // Breakfast leaves the room, an exhibition opens in it for the week, and a
    // talk runs inside the exhibition at noon: the room the talk finds is the
    // exhibition's, not the breakfast's, so the talk has no turn-round to
    // dimension and no breakfast to warn about.
    const seen: DayBoardSlotObservation[] = [{ bookingId: "breakfast", spaceId: GRAND_HALL, kind: "done", observedAt: new Date(NOW - 3 * HOUR).toISOString() }];
    const board = deriveDayBoard(response([
      booking("breakfast", -5 * 60, -3 * 60), booking("exhibition", -2 * 60, 52 * 60), booking("talk", 60, 120),
    ]), NOW, TZ, [], seen);
    const talk = board.lanes[0]?.slots.find((slot) => slot.bookingId === "talk");
    expect([talk?.previousBookingId, talk?.gapBefore, talk?.exception ?? null]).toEqual([null, null, null]);
  });

  it("runs a turn-round from the longer booking when one inside it ends at the same time", () => {
    // An exhibition to 18:00 with a closing talk 17:00 to 18:00 inside it, then
    // a dinner at 19:00: the room the dinner finds is the exhibition's.
    const board = deriveDayBoard(response([
      booking("exhibition", -2 * 60, 6 * 60), booking("talk", 5 * 60, 6 * 60), booking("dinner", 7 * 60, 10 * 60),
    ]), NOW, TZ);
    expect(board.lanes[0]?.slots.find((slot) => slot.bookingId === "dinner")?.previousBookingId).toBe("exhibition");
  });

  it("knows a function inside a booking that opened with it, whichever the read lists first", () => {
    // Breakfast leaves; an exhibition and a talk inside it open together at noon.
    const breakfast = booking("breakfast", -5 * 60, -3 * 60);
    const exhibition = booking("exhibition", 0, 52 * 60);
    const talk = booking("talk", 0, 60);
    for (const order of [[breakfast, exhibition, talk], [breakfast, talk, exhibition]]) {
      const found = deriveDayBoard(response(order), NOW, TZ).lanes[0]?.slots.find((slot) => slot.bookingId === "talk");
      expect([found?.previousBookingId, found?.gapBefore]).toEqual([null, null]);
    }
  });

  it("runs each option from the booking before them at any hours, the shorter one inside the longer included", () => {
    // Lunch to 14:00; a wedding 16:00–22:00 and a guild dinner 15:00–23:00
    // hold the evening as alternatives, either rank inside the other's hours.
    const lunch = booking("lunch", -60, 120, { title: "Lunch" });
    for (const [wedding, guild] of [
      [hold("wedding", 240, 600, 1, "Wedding"), hold("guild", 180, 660, 2, "Guild dinner")],
      [hold("wedding", 240, 600, 2, "Wedding"), hold("guild", 180, 660, 1, "Guild dinner")],
    ] as const) {
      const slots = deriveDayBoard(response([lunch, guild, wedding]), NOW, TZ).lanes[0]?.slots ?? [];
      const of = (id: string) => slots.find((slot) => slot.bookingId === id);
      expect([of("wedding")?.previousBookingId, of("guild")?.previousBookingId]).toEqual(["lunch", "lunch"]);
      expect(of("wedding")?.gapBefore).toEqual({ minutes: 120, neededMinutes: 60, short: false });
      expect(of("guild")?.gapBefore).toEqual({ minutes: 60, neededMinutes: 60, short: false });
    }
  });

  it("keeps a confirmed dinner's turn-round and its warning under a longer option held behind it", () => {
    // Lunch until noon, marked done, not cleaned. A 2nd-option hold has the
    // room 13:00–00:00; the confirmed dinner inside it, 14:00–23:00, is the
    // booking that will happen, and the lunch is still in its way.
    const seen: DayBoardSlotObservation[] = [{ bookingId: "lunch", spaceId: GRAND_HALL, kind: "done", observedAt: new Date(NOW + 5 * MIN).toISOString() }];
    const day = response([
      booking("lunch", -120, 0, { title: "Lunch" }), hold("option", 60, 12 * 60, 2, "Option"), booking("dinner", 120, 11 * 60, { title: "Dinner" }),
    ]);
    const dinner = deriveDayBoard(day, NOW + 70 * MIN, TZ, [], seen).lanes[0]?.slots.find((slot) => slot.bookingId === "dinner");
    expect(dinner?.previousBookingId).toBe("lunch");
    expect(dinner?.gapBefore).toEqual({ minutes: 120, neededMinutes: 60, short: false });
    expect([dinner?.stateLabel, dinner?.exceptionDetail]).toEqual(["Changeover at risk", "Lunch not yet cleared · 50\u00a0min until doors, 1\u00a0h needed"]);
  });

  it("still runs no turn-round for an option inside a confirmed booking that took the room after the one before it", () => {
    // Breakfast leaves; a confirmed exhibition runs on; a talk held as a 1st
    // option sits inside it. A booking that will happen still holds an option.
    const board = deriveDayBoard(response([
      booking("breakfast", -5 * 60, -3 * 60), booking("exhibition", -2 * 60, 52 * 60), hold("talk", 60, 120, 1, "Talk"),
    ]), NOW, TZ);
    const talk = board.lanes[0]?.slots.find((slot) => slot.bookingId === "talk");
    expect([talk?.previousBookingId, talk?.gapBefore]).toEqual([null, null]);
  });

  it("runs a turn-round from the booking still in the room when setup starts, not an earlier one", () => {
    // The dinner's setup starts at 13:30, half an hour before the lunch
    // ends: the turn-round runs from the lunch (none to spare), not from the
    // breakfast that left the room at 09:00.
    const DINNER_EVENT = "00000000-0000-4000-8000-0000000000e1";
    const setup = {
      entryType: "phase", id: "00000000-0000-4000-8000-0000000000f1", spaceId: GRAND_HALL, eventId: DINNER_EVENT, eventName: "Dinner",
      name: "Setup", startsAt: new Date(NOW + 30 * MIN).toISOString(), endsAt: new Date(NOW + 90 * MIN).toISOString(), sortOrder: 0,
    } as CalendarResponse["entries"][number];
    const board = deriveDayBoard(response([
      booking("breakfast", -5 * 60, -4 * 60), booking("lunch", -60, 60),
      { ...booking("dinner", 90, 300), eventId: DINNER_EVENT } as CalendarResponse["entries"][number], setup,
    ]), NOW, TZ);
    const dinner = board.lanes[0]?.slots.find((slot) => slot.bookingId === "dinner");
    expect(dinner?.previousBookingId).toBe("lunch");
    expect(dinner?.gapBefore).toEqual({ minutes: 0, neededMinutes: 60, short: true });
  });

  it("fades a room whose day is done, and keeps a room with nothing on quiet", () => {
    const board = deriveDayBoard(response([booking("a", -6 * 60, -5 * 60)]), NOW, TZ);
    const [grandHall, saloon] = board.lanes.map(roomDay);
    expect(grandHall?.lead).toBeNull();
    expect(grandHall?.tone).toBe("faded");
    expect(saloon?.slots).toEqual([]);
    expect(saloon?.tone).toBe("quiet");
  });
});

describe("the turn-round's words", () => {
  /** The day under a house rule of an hour and a half, with any blocking
   *  turnaround conflicts the Diary reports. */
  function ruled(entries: CalendarResponse["entries"], blocking: readonly (readonly [string, string])[] = []): CalendarResponse {
    const base = response(entries);
    return {
      ...base,
      turnaroundRules: [{ spaceId: null, eventType: null, name: "House", minutes: 90, isActive: true }],
      conflicts: { ...base.conflicts, conflicts: blocking.map(([first, second], index) => ({
        id: `c${String(index)}`, type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL,
        entryIds: [first, second], explanation: "45 minutes between events; this changeover needs 90.",
      })) },
    } as CalendarResponse;
  }
  function slotOf(response: CalendarResponse, id: string): Parameters<typeof turnRound>[0] {
    const slot = deriveDayBoard(response, NOW, TZ).lanes[0]?.slots.find((candidate) => candidate.bookingId === id);
    if (slot === undefined) throw new Error(`no slot ${id}`);
    return slot;
  }

  it("says a short turn-round whose setup is still ahead, and what the rule needs", () => {
    const day = ruled([booking("a", 60, 120), booking("b", 165, 240)]);
    expect(turnRound(slotOf(day, "b"), NOW)).toBe("Turn-round 45\u00a0min · needs 1\u00a0h\u00a030");
  });

  it("gives a turn-round the rule covers by its length alone", () => {
    expect(turnRound(slotOf(ruled([booking("a", 60, 120), booking("b", 240, 300)]), "b"), NOW)).toBe("Turn-round 2\u00a0h");
  });

  it("says nothing before a room's first function, once setup is due, or when the changeover is at risk and says why itself", () => {
    const day = ruled([booking("a", 60, 120), booking("b", 165, 240)]);
    expect(turnRound(slotOf(day, "a"), NOW)).toBeNull();
    // Setup is due at 165 minutes: by then the turn-round has been spent.
    expect(turnRound(slotOf(day, "b"), NOW + 165 * MIN)).toBeNull();
    expect(turnRound(slotOf(day, "b"), NOW + 164 * MIN)).toBe("Turn-round 45\u00a0min · needs 1\u00a0h\u00a030");
    const atRisk = slotOf(ruled([booking("a", 60, 120), booking("b", 165, 240)], [["a", "b"]]), "b");
    expect(atRisk.exception).not.toBeNull();
    expect(atRisk.exceptionDetail).toBe("45 minutes between events; this changeover needs 90.");
    expect(turnRound(atRisk, NOW)).toBeNull();
  });
});

describe("the line of counts", () => {
  it("counts functions at risk, live, setting up and still to come, and each count finds the rooms it names", () => {
    const board = deriveDayBoard(
      response([booking("a", -60, 60), booking("b", 3 * 60, 4 * 60, { spaceId: SALOON }), booking("c", 50, 120, { spaceId: SALOON })]),
      NOW, TZ, [request("r1", "a", 5)],
    );
    // No bookings total (it invited a sum that does not add up), and no
    // requests: they are counted on the panel's heading.
    expect(dayCounts(board.lanes)).toEqual([
      { focus: "risk", count: 0, words: "0 at risk" },
      { focus: "live", count: 1, words: "1 live" },
      { focus: "setup", count: 1, words: "1 setting up" },
      { focus: "ahead", count: 1, words: "1 still to come" },
    ]);
    const rooms = board.lanes.map(roomDay);
    expect(rooms.filter((day) => roomInFocus(day, "live")).map((day) => day.room.name)).toEqual(["Grand Hall"]);
    expect(rooms.filter((day) => roomInFocus(day, "ahead")).map((day) => day.room.name)).toEqual(["Saloon"]);
    expect(rooms.filter((day) => roomInFocus(day, "all"))).toHaveLength(2);
  });

  it("says what the list shows by naming its rooms, never a second count beside the line's", () => {
    expect(showingLine(["Grand Hall", "Saloon", "Reception Room", "Robert Adam Room", "North Gallery", "South Gallery"], "all")).toBe("Six rooms in use");
    expect(showingLine(["Grand Hall"], "risk")).toBe("At risk in Grand Hall");
    expect(showingLine(["Saloon", "Robert Adam Room", "North Gallery"], "live")).toBe("Live now in Saloon, Robert Adam Room and North Gallery");
    expect(showingLine(["A", "B", "C", "D"], "ahead")).toBe("Still to come in four rooms");
    expect(showingLine([], "live")).toBe("Nothing is live");
    expect(countWord(10)).toBe("Ten");
    expect(countWord(11)).toBe("11");
  });
});

describe("a room's card", () => {
  it("names what comes next by its time, keeps every other slot for All of today, and finds the reason a room is at risk", () => {
    const blocking = response([booking("a", -3 * 60, -2 * 60), booking("b", -60, 60), booking("c", 3 * 60, 4 * 60, { title: "Ceilidh" }), booking("d", 4 * 60 + 10, 5 * 60)]);
    const board = deriveDayBoard({
      ...blocking,
      conflicts: { ...blocking.conflicts, conflicts: [{ id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL, entryIds: ["c", "d"], explanation: "10 minutes between events; this changeover needs 60." }] },
    } as CalendarResponse, NOW, TZ);
    const lane = board.lanes[0];
    if (lane === undefined) throw new Error("no lane");
    const day = roomDay(lane);
    // 16:00 in Glasgow: the ceilidh's doors.
    expect(thenLine(day, TZ)).toBe("then 16:00 · Ceilidh");
    expect(day.others.map((slot) => slot.bookingId)).toEqual(["a", "c", "d"]);
    // The live dinner leads; the first function at risk ahead of it gives the reason.
    expect(day.lead?.bookingId).toBe("b");
    expect(day.atRisk?.bookingId).toBe("c");
    expect(day.atRisk?.exceptionDetail).toBe("10 minutes between events; this changeover needs 60.");
  });

  it("has nothing next and no reason on a quiet room, and every slot for All of today once the day is done", () => {
    const board = deriveDayBoard(response([booking("a", -6 * 60, -5 * 60), booking("b", -4 * 60, -3 * 60)]), NOW, TZ);
    const [grandHall, saloon] = board.lanes.map(roomDay);
    expect(grandHall?.lead).toBeNull();
    expect(grandHall === undefined ? "" : thenLine(grandHall, TZ)).toBeNull();
    expect(grandHall?.others.map((slot) => slot.bookingId)).toEqual(["a", "b"]);
    expect(grandHall?.atRisk).toBeNull();
    expect(saloon?.others).toEqual([]);
  });
});

describe("the sentence under the title", () => {
  const today = (entries: CalendarResponse["entries"], requests: readonly DayBoardSlotRequest[] = [], observations: readonly DayBoardSlotObservation[] = []): string | null => {
    const board = deriveDayBoard(response(entries), NOW, TZ, requests, observations);
    const parts = boardSummary({ lanes: board.lanes, unowned: board.unowned, today: true, nowMs: NOW });
    return parts === null ? null : summaryText(parts);
  };

  it("says nothing when nothing is booked: the board says so in its own words", () => {
    expect(today([])).toBeNull();
    // A request waits on a day with nothing booked: it is said there first too.
    const waiting = deriveDayBoard(response([]), NOW, TZ, [request("r", "elsewhere", 4)]);
    expect(summaryText(boardSummary({ lanes: waiting.lanes, unowned: waiting.unowned, today: true, nowMs: NOW }) ?? []))
      .toBe("One request has no one on it, waiting 4\u00a0min. Nothing scheduled today.");
    // Another day's board says only what that day holds.
    expect(boardSummary({ lanes: waiting.lanes, unowned: waiting.unowned, today: false, nowMs: NOW })).toBeNull();
  });

  it("says apart what clients wrote that nobody has opened, and never then that every request is in hand", () => {
    const wrote = (id: string, minutesAgo: number): DayBoardSlotRequest => ({
      ...request(id, "a", 300, "00000000-0000-4000-8000-0000000000ff"), state: "resolved",
      clientWrote: { messageId: "00000000-0000-4000-8000-0000000000e1", by: "Morag", words: "Two are broken.", count: 1, at: new Date(NOW - minutesAgo * MIN).toISOString() },
    });
    const inHand = request("r2", "a", 60, "00000000-0000-4000-8000-0000000000ff");
    expect(today([booking("a", -60, 60)], [wrote("r1", 7), inHand])).toBe("A client’s message has not been opened yet, waiting 7\u00a0min. One function is live.");
    expect(today([booking("a", -60, 60)], [wrote("r1", 7), wrote("r3", 9), request("r4", "a", 3)]))
      .toBe("One request has no one on it, waiting 3\u00a0min. Messages about two requests have not been opened yet; the longest has waited 9\u00a0min. One function is live.");
  });

  it("names one request and how long it has waited, or that every request is in hand", () => {
    expect(today([booking("a", -60, 60)], [request("r1", "a", 7)])).toBe("One request has no one on it, waiting 7\u00a0min. One function is live.");
    expect(today([booking("a", -60, 60)], [request("r1", "a", 7, "00000000-0000-4000-8000-0000000000ff")]))
      .toBe("Every request is in hand. One function is live.");
  });

  it("never says that no one is on a request a colleague was handed", () => {
    const handed: DayBoardSlotRequest = {
      ...request("r1", "a", 60, "user-fiona"), state: "handed-over", handoverToUserId: "user-callum", handoverToName: "Callum",
      handedOverAt: new Date(NOW - 7 * MIN).toISOString(),
    };
    expect(today([booking("a", -60, 60)], [handed])).toBe("One request was handed on and is not taken yet, waiting 7\u00a0min. One function is live.");
    expect(today([booking("a", -60, 60)], [handed, request("r2", "a", 9)]))
      .toBe("Two requests are not taken yet; the longest has waited 9\u00a0min. One function is live.");
  });

  it("counts functions, so one room live and getting ready for its next says both", () => {
    // The lunch is live; the next function's organisers are due now, its setup an hour off.
    expect(today([booking("a", -60, 30), booking("b", 60, 160)])).toBe("One function is live and one is getting ready.");
  });

  it("calls only a confirmed booking, or a room seen in use, a function", () => {
    // An option whose time has come may never have been taken up.
    expect(today([hold("a", -60, 60, 1, "Supper club")])).toBe("One option is down for this time.");
    expect(today([booking("a", -60, 60), hold("b", -60, 60, 2, "Supper club")])).toBe("One function is live. One option is down for this time.");
    // Somebody saw the room in use: then it is one, whatever the Diary calls it.
    const seen: DayBoardSlotObservation = { bookingId: "a", spaceId: GRAND_HALL, kind: "live", observedAt: new Date(NOW - 30 * MIN).toISOString(), actorName: "Elaine" };
    expect(today([hold("a", -60, 60, 1, "Supper club")], [], [seen])).toBe("One function is live.");
  });

  it("names what else has its time now by what it is", () => {
    const viewing = { ...booking("v", -15, 30, { spaceId: SALOON }), kind: "viewing", state: "viewing" } as CalendarResponse["entries"][number];
    const block = { ...booking("w", -60, 60, { spaceId: SALOON }), kind: "internal_block", state: "internal_block" } as CalendarResponse["entries"][number];
    expect(today([viewing])).toBe("One viewing is down for this time.");
    expect(today([hold("a", -60, 60, 1, "Supper club"), hold("b", -60, 60, 2, "Gala"), viewing, block]))
      .toBe("Two options, one viewing and one house block are down for this time.");
  });

  it("never says an option is getting ready or clearing down, and never leaves the day without a sentence", () => {
    // The hour before an option's doors, when a booking would be getting ready.
    expect(today([booking("a", 30, 160)])).toBe("One function is getting ready.");
    expect(today([hold("a", 30, 160, 1, "Supper club")])).toBe("One booking is still to come.");
    expect(today([hold("a", -60, 60, 1, "Supper club"), booking("b", 5 * 60, 6 * 60, { spaceId: SALOON })]))
      .toBe("One option is down for this time. One booking is still to come.");
    // Just past its end, when a booking's room would be clearing down.
    expect(today([booking("a", -120, -5)])).toBe("One room is clearing down.");
    expect(today([hold("a", -120, -5, 1, "Supper club")])).toBe("Every room is done for the day.");
  });

  it("names a room running over, from what was seen in it", () => {
    const seen: DayBoardSlotObservation = { bookingId: "a", spaceId: GRAND_HALL, kind: "live", observedAt: new Date(NOW - 2 * HOUR).toISOString(), actorName: "Elaine" };
    expect(today([booking("a", -3 * 60, -30)], [], [seen])).toBe("Grand Hall is running over.");
  });

  it("says what is still to come before anything starts, and when the day is done", () => {
    expect(today([booking("a", 4 * 60, 5 * 60), booking("b", 6 * 60, 7 * 60, { spaceId: SALOON })])).toBe("Two bookings are still to come.");
    expect(today([booking("a", -6 * 60, -5 * 60)])).toBe("Every room is done for the day.");
  });

  it("on another day says how much is booked, and what is at risk without calling it now", () => {
    const board = deriveDayBoard(response([booking("a", 4 * 60, 5 * 60), booking("b", 6 * 60, 7 * 60, { spaceId: SALOON }), booking("c", 8 * 60, 9 * 60)]), NOW, TZ);
    const parts = boardSummary({ lanes: board.lanes, unowned: board.unowned, today: false, nowMs: NOW });
    expect(summaryText(parts ?? [])).toBe("Three bookings across two rooms.");
    const pairs = response([booking("a", 4 * 60, 5 * 60), booking("b", 5 * 60 + 5, 6 * 60), booking("c", 4 * 60, 5 * 60, { spaceId: SALOON }), booking("d", 5 * 60 + 5, 6 * 60, { spaceId: SALOON })]);
    const atRisk = deriveDayBoard({
      ...pairs,
      conflicts: { ...pairs.conflicts, conflicts: [
        { id: "x", type: "insufficient_turnaround", severity: "blocking", spaceId: GRAND_HALL, entryIds: ["a", "b"], explanation: "5 minutes; needs 60." },
        { id: "y", type: "insufficient_turnaround", severity: "blocking", spaceId: SALOON, entryIds: ["c", "d"], explanation: "5 minutes; needs 60." },
      ] },
    } as CalendarResponse, NOW, TZ);
    // The names are rooms, so the count is of rooms.
    expect(summaryText(boardSummary({ lanes: atRisk.lanes, unowned: [], today: false, nowMs: NOW }) ?? []))
      .toBe("Four bookings across two rooms. Two rooms have a changeover at risk: Grand Hall and Saloon.");
  });

  it("carries each room it names, so a phone can link the name to the room's card", () => {
    const pairs = response([booking("a", 4 * 60, 5 * 60), booking("b", 5 * 60 + 5, 6 * 60), booking("c", 4 * 60, 5 * 60, { spaceId: SALOON }), booking("d", 5 * 60 + 5, 6 * 60, { spaceId: SALOON })]);
    const conflict = (id: string, room: string, entryIds: readonly string[]): unknown => ({ id, type: "insufficient_turnaround", severity: "blocking", spaceId: room, entryIds, explanation: "5 minutes; needs 60." });
    const both = deriveDayBoard({ ...pairs, conflicts: { ...pairs.conflicts, conflicts: [conflict("x", GRAND_HALL, ["a", "b"]), conflict("y", SALOON, ["c", "d"])] } } as CalendarResponse, NOW, TZ);
    const parts = boardSummary({ lanes: both.lanes, unowned: [], today: true, nowMs: NOW }) ?? [];
    expect(parts.filter((part) => typeof part !== "string" && "room" in part)).toEqual([
      { room: "Grand Hall", roomId: GRAND_HALL }, { room: "Saloon", roomId: SALOON },
    ]);
    expect(summaryText(parts)).toMatch(/^Two rooms need you now: Grand Hall and Saloon\./u);
    // One room at risk is named in the strong run that carries the risk.
    const one = deriveDayBoard({ ...pairs, conflicts: { ...pairs.conflicts, conflicts: [conflict("y", SALOON, ["c", "d"])] } } as CalendarResponse, NOW, TZ);
    expect(boardSummary({ lanes: one.lanes, unowned: [], today: true, nowMs: NOW })?.[0]).toEqual({ strong: "Saloon", tone: "risk", roomId: SALOON });
  });

  it("has the same wordings whichever of its reads stand, one said and each other once, so the page can keep room for them all", () => {
    const say = ({ suppliers, requests }: SentenceReads): readonly SummaryPart[] => [
      { strong: "Thistle Flowers" }, ` ${suppliers ? "is late: due" : "was due"} at 12:40. Every request ${requests ? "is" : "was"} in hand.`,
    ];
    const ways = [true, false].flatMap((suppliers) => [true, false].map((requests) => ({ suppliers, requests })));
    const all = ways.map((stands) => summaryText(say(stands))).sort();
    expect(new Set(all).size).toBe(4);
    for (const stands of ways) {
      const headline = boardHeadline(say, stands);
      expect(headline?.said).toEqual(say(stands));
      expect([headline?.said ?? [], ...(headline?.otherwise ?? [])].map(summaryText).sort()).toEqual(all);
    }
    // One that speaks of neither has no other wording; a day without a sentence has none at all.
    expect(boardHeadline(() => ["Nothing scheduled today."], { suppliers: true, requests: false })).toEqual({ said: ["Nothing scheduled today."], otherwise: [] });
    expect(boardHeadline(() => null, { suppliers: true, requests: true })).toBeNull();
  });

  it("names the rooms with a change to read, after anything at risk and before the requests", () => {
    const board = deriveDayBoard(response([booking("a", -60, 60)]), NOW, TZ, [request("r1", "a", 7)]);
    const said = (rooms: readonly string[], today = true, count = 1): string => summaryText(boardSummary({
      lanes: board.lanes, unowned: board.unowned, today, nowMs: NOW, changed: rooms.map((room) => ({ room, count })),
    }) ?? []);
    expect(said(["Grand Hall"])).toBe("Grand Hall has a change to read. One request has no one on it, waiting 7\u00a0min. One function is live.");
    // One room holding more than one change says so.
    expect(said(["Grand Hall"], true, 3)).toBe("Grand Hall has changes to read. One request has no one on it, waiting 7\u00a0min. One function is live.");
    expect(said(["Grand Hall", "Saloon"])).toBe("Two rooms have changes to read: Grand Hall and Saloon. One request has no one on it, waiting 7\u00a0min. One function is live.");
    // Past three, the rooms are counted, not listed.
    expect(said(["A", "B", "C", "D"])).toMatch(/^Four rooms have changes to read\. /u);
    expect(said(["Grand Hall"], false)).toBe("One booking across one room. Grand Hall has a change to read.");
    expect(said([])).toBe("One request has no one on it, waiting 7\u00a0min. One function is live.");
  });
});

describe("a booking that runs for days", () => {
  it("is counted in its days, venue-local, and a dinner past midnight is not", () => {
    const doors = Date.parse("2026-11-12T10:00:00.000Z");
    const end = Date.parse("2026-11-16T17:00:00.000Z");
    expect(runningDays(doors, end, Date.parse("2026-11-14T14:20:00.000Z"), TZ)).toEqual({ day: 3, of: 5 });
    expect(runningDays(doors, end, Date.parse("2026-11-16T09:00:00.000Z"), TZ)).toEqual({ day: 5, of: 5 });
    expect(runningDays(Date.parse("2026-11-14T18:30:00.000Z"), Date.parse("2026-11-15T00:30:00.000Z"), Date.parse("2026-11-15T00:10:00.000Z"), TZ)).toBeNull();
    // Ten to ten across the October clock change (25 hours) reads as it does
    // any other weekend (24 hours): two days either way.
    expect(runningDays(Date.parse("2026-10-24T09:00:00.000Z"), Date.parse("2026-10-25T10:00:00.000Z"), Date.parse("2026-10-24T12:00:00.000Z"), TZ)).toEqual({ day: 1, of: 2 });
    expect(runningDays(Date.parse("2026-10-17T09:00:00.000Z"), Date.parse("2026-10-18T09:00:00.000Z"), Date.parse("2026-10-17T12:00:00.000Z"), TZ)).toEqual({ day: 1, of: 2 });
  });

  it("counts its days on the board's day, rolling at the venue's boundary hour as the heading does", () => {
    // Thursday 12 to Monday 16 November; at 01:00 on Sunday a board whose
    // day ends at 04:00 still shows Saturday, and so does the count.
    const doors = Date.parse("2026-11-12T10:00:00.000Z");
    const end = Date.parse("2026-11-16T17:00:00.000Z");
    const sundayOneAm = Date.parse("2026-11-15T01:00:00.000Z");
    expect(runningDays(doors, end, sundayOneAm, TZ, 4)).toEqual({ day: 3, of: 5 });
    // A venue that keeps midnight counts the calendar's day, as before.
    expect(runningDays(doors, end, sundayOneAm, TZ)).toEqual({ day: 4, of: 5 });
    // At the boundary the board rolls, and the count with it.
    expect(runningDays(doors, end, Date.parse("2026-11-15T04:00:00.000Z"), TZ, 4)).toEqual({ day: 4, of: 5 });
    // An end in the small hours belongs to the board's day before it.
    expect(runningDays(doors, Date.parse("2026-11-16T02:00:00.000Z"), sundayOneAm, TZ, 4)).toEqual({ day: 3, of: 4 });
    // The slot's verb reads the same count.
    const show = { ...booking("x", 0, 60), startsAt: new Date(doors).toISOString(), endsAt: new Date(end).toISOString() } as CalendarResponse["entries"][number];
    const verb = (hour: number): string | undefined => deriveDayBoard(response([show]), sundayOneAm, TZ, [], [], hour).lanes[0]?.slots[0]?.countdown;
    expect(verb(4)).toBe("LIVE · day 3 of 5");
    expect(verb(0)).toBe("LIVE · day 4 of 5");
  });

  it("widens the window only by its own moments on the day", () => {
    // An exhibition from two days ago to two days on, and a lunch.
    const exhibition = { ...booking("x", -50 * 60, 52 * 60), title: "Exhibition" } as CalendarResponse["entries"][number];
    const board = deriveDayBoard(response([exhibition, booking("l", 0, 90, { spaceId: SALOON })]), NOW, TZ);
    expect(boardWindow(DAY, board.lanes, NOW, TZ)).toEqual({ fromMs: DAY.fromMs + 7 * HOUR, toMs: DAY.fromMs + 23 * HOUR });
    // On its last day, ending at five, it leaves the working day as it is.
    const lastDay = deriveDayBoard(response([{ ...booking("x", -74 * 60, 4 * 60), title: "Exhibition" } as CalendarResponse["entries"][number]]), NOW, TZ);
    expect(boardWindow(DAY, lastDay.lanes, NOW, TZ)).toEqual({ fromMs: DAY.fromMs + 7 * HOUR, toMs: DAY.fromMs + 23 * HOUR });
  });
});

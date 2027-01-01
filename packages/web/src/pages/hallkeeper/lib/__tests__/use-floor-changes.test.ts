import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { CalendarResponse, EventAwaitingAcknowledgement, FloorChange } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { bareAnswer, clientFailure, cutOffFailure, unreadableAnswer } from "../../../../test/client-failure.js";
import { deriveDayBoard } from "../day-board-state.js";
import { changesForDay, floorChangesBySlot, movedOffDay, seenWith, unsentWords, useFloorChanges, type FloorChangesApi } from "../use-floor-changes.js";

// The floor's two calls, answered case by case: the read of what waits, and a Got it.
const floor = vi.hoisted(() => ({
  awaiting: vi.fn<(eventIds: readonly string[]) => Promise<EventAwaitingAcknowledgement[]>>(),
  acknowledge: vi.fn<(eventId: string, input: { readonly changeId: string }) => Promise<unknown>>(),
}));
vi.mock("../../../../api/plan-changes.js", () => ({
  getAwaitingAcknowledgement: (eventIds: readonly string[]) => floor.awaiting(eventIds),
}));
vi.mock("../../../../api/notifications.js", () => ({
  acknowledgeEventPlanChange: (eventId: string, input: { readonly changeId: string }) => floor.acknowledge(eventId, input),
}));

// ---------------------------------------------------------------------------
// Which slot a change belongs to. A wedding across three rooms is one event;
// its dinner's move belongs on the dinner, its phase on the room that holds
// it, and an edit to the wedding itself (its guests) on every room of it. A
// two-day conference is one event too: Saturday's booking moved is Saturday's
// to show, never Friday's.
// ---------------------------------------------------------------------------

const WEDDING = "00000000-0000-4000-8000-0000000000e1";
const CEREMONY = "00000000-0000-4000-8000-0000000000b1";
const DINNER = "00000000-0000-4000-8000-0000000000b2";
const SPEECHES = "00000000-0000-4000-8000-0000000000f1";
const SATURDAY = "00000000-0000-4000-8000-0000000000b9";
const HALL = "00000000-0000-4000-8000-0000000000a1";

/** A waiting change, as the API answers it; `eventWide` is left out as an
 *  API from before it was sent leaves it out. */
function change(id: string, sourceId: string, movedTo: FloorChange["movedTo"] = null, eventWide?: boolean): FloorChange {
  return {
    id, eventId: WEDDING, venueId: "00000000-0000-4000-8000-000000000001", configurationId: null, proposalId: null,
    handoffPackId: null, actorUserId: null, actorRole: "staff", actorLabel: "Events desk", sourceKind: "event", sourceId,
    title: "Changed", summary: "Something changed.", beforeSummary: null, afterSummary: null, affectedSurfaces: ["timings"],
    audienceRoles: ["staff", "hallkeeper"], riskLevel: "attention", requiresHallkeeperAcknowledgement: true,
    createdAt: "2026-11-14T13:00:00.000Z", movedTo, ...(eventWide === undefined ? {} : { eventWide }),
  };
}

function waiting(...changes: FloorChange[]): ReadonlyMap<string, EventAwaitingAcknowledgement> {
  return new Map([[WEDDING, { eventId: WEDDING, changes, lastAcknowledgement: null }]]);
}

interface Phase { readonly id: string; readonly startsAt: string; readonly endsAt: string }

/** A slot of the board, its hours on Friday 13 November (UTC) as the board reads them. */
function slot(bookingId: string, eventId: string | null, title: string, hours: readonly [string, string], phases: readonly Phase[] = []) {
  return { bookingId, eventId, title, startsAtMs: Date.parse(`2026-11-13T${hours[0]}:00Z`), endsAtMs: Date.parse(`2026-11-13T${hours[1]}:00Z`), phases };
}

function phase(id: string, from: string, to: string): Phase {
  return { id, startsAt: `2026-11-13T${from}:00.000Z`, endsAt: `2026-11-13T${to}:00.000Z` };
}

const friday = [
  { slots: [slot(CEREMONY, WEDDING, "Wedding ceremony", ["14:00", "15:00"])] },
  { slots: [
    slot(DINNER, WEDDING, "Wedding dinner", ["18:00", "23:00"], [phase(SPEECHES, "20:00", "20:20")]),
    slot("00000000-0000-4000-8000-0000000000b3", null, "House block", ["09:00", "12:00"]),
  ] },
];

describe("floorChangesBySlot", () => {
  it("puts a moved booking's change on its own slot, and an edit to the event on every slot of it", () => {
    const bySlot = floorChangesBySlot(friday, waiting(change("c1", DINNER), change("c2", WEDDING), change("c3", SPEECHES)), seenWith(undefined, friday));
    expect(bySlot.get(CEREMONY)?.map((item) => item.id)).toEqual(["c2"]);
    expect(bySlot.get(DINNER)?.map((item) => item.id)).toEqual(["c1", "c2", "c3"]);
    // A booking with no event has nothing to read.
    expect(bySlot.has("00000000-0000-4000-8000-0000000000b3")).toBe(false);
  });

  it("keeps another day's booking move off this day's slots, so this day's Got it cannot take it", () => {
    const moved = waiting(change("c4", SATURDAY));
    const bySlot = floorChangesBySlot(friday, moved, seenWith(undefined, friday));
    expect(bySlot.get(CEREMONY)).toEqual([]);
    expect(bySlot.get(DINNER)).toEqual([]);
    // Saturday's board, which shows that booking, carries it on its slot.
    const saturday = [{ slots: [{ ...slot(SATURDAY, WEDDING, "Conference day two", ["10:00", "17:00"]), startsAtMs: Date.parse("2026-11-14T10:00:00Z"), endsAtMs: Date.parse("2026-11-14T17:00:00Z") }] }];
    expect(floorChangesBySlot(saturday, moved, seenWith(undefined, saturday)).get(SATURDAY)?.map((item) => item.id)).toEqual(["c4"]);
  });

  it("keeps a phase placed on another day off this day's slots", () => {
    const bySlot = floorChangesBySlot(friday, waiting(change("c5", "00000000-0000-4000-8000-0000000000f9", null, false)), seenWith(undefined, friday));
    expect([...bySlot.values()].flat()).toEqual([]);
  });

  it("shows a change with no place of its own on every slot of its event: a phase with no room, an enquiry's date", () => {
    const roomless = change("c9", "00000000-0000-4000-8000-0000000000f8", null, true);
    const enquiry = change("c10", "00000000-0000-4000-8000-0000000000b8", null, true);
    const bySlot = floorChangesBySlot(friday, waiting(roomless, enquiry), seenWith(undefined, friday));
    expect(bySlot.get(CEREMONY)?.map((item) => item.id)).toEqual(["c9", "c10"]);
    expect(bySlot.get(DINNER)?.map((item) => item.id)).toEqual(["c9", "c10"]);
  });

  it("reads an answer from before the server marked a change's place as it read one then", () => {
    // No eventWide: an edit to the event is on every slot, and a source never
    // seen on this day stays off it.
    const bySlot = floorChangesBySlot(friday, waiting(change("c11", WEDDING), change("c12", "00000000-0000-4000-8000-0000000000f9")), seenWith(undefined, friday));
    expect(bySlot.get(CEREMONY)?.map((item) => item.id)).toEqual(["c11"]);
    expect(bySlot.get(DINNER)?.map((item) => item.id)).toEqual(["c11"]);
  });

  it("puts a phase's change on the slots of its room its hours overlap, and on each of them when it falls between them", () => {
    const LUNCH = "00000000-0000-4000-8000-0000000000b4";
    const SETUP = "00000000-0000-4000-8000-0000000000f2";
    const RECEPTION = "00000000-0000-4000-8000-0000000000f3";
    // One room, one event, two bookings: every phase of the event in the room is on both slots.
    const hall = [phase(SETUP, "16:00", "17:30"), phase(RECEPTION, "14:30", "18:30"), phase(SPEECHES, "20:00", "20:20")];
    const lunchAndDinner = [{ slots: [
      slot(LUNCH, WEDDING, "Wedding lunch", ["12:00", "15:00"], hall),
      slot(DINNER, WEDDING, "Wedding dinner", ["18:00", "23:00"], hall),
    ] }];
    const bySlot = floorChangesBySlot(lunchAndDinner,
      waiting(change("c13", SPEECHES), change("c14", SETUP), change("c15", RECEPTION)), seenWith(undefined, lunchAndDinner));
    // The dinner's speeches are the dinner's alone; a phase across both is both's.
    expect(bySlot.get(DINNER)?.map((item) => item.id)).toEqual(["c13", "c14", "c15"]);
    // The setup between them could be either's, so neither loses it.
    expect(bySlot.get(LUNCH)?.map((item) => item.id)).toEqual(["c14", "c15"]);
  });

  it("still shows a change to a set-up between two visits on both of them", () => {
    const LUNCH = "00000000-0000-4000-8000-0000000000b4";
    const SETUP = "00000000-0000-4000-8000-0000000000f2";
    const RECEPTION = "00000000-0000-4000-8000-0000000000f3";
    const SALOON = "00000000-0000-4000-8000-0000000000a2";
    type Entry = CalendarResponse["entries"][number];
    const at = (time: string): string => `2026-11-13T${time}:00.000Z`;
    const booked = (id: string, spaceId: string, title: string, from: string, to: string): Entry => ({
      entryType: "booking", id, spaceId, kind: "ink", status: "active", state: "ink", title, eventType: "wedding",
      startsAt: at(from), endsAt: at(to), rank: null, jointFlag: false, decisionAt: null, ownerUserId: null,
      nextAction: null, nextActionDueAt: null, eventId: WEDDING, seriesId: null,
    } as Entry);
    const planned = (id: string, name: string, from: string, to: string): Entry => ({
      entryType: "phase", id, spaceId: HALL, eventId: WEDDING, eventName: "Wedding", name, startsAt: at(from), endsAt: at(to), sortOrder: 0,
    } as Entry);
    // The board as it is read: each visit's slot holds its own phases alone.
    const { lanes } = deriveDayBoard({
      venueId: "00000000-0000-4000-8000-000000000001",
      range: { from: "2026-11-13T00:00:00.000Z", to: "2026-11-14T00:00:00.000Z" },
      rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }, { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 }],
      entries: [
        booked(LUNCH, HALL, "Wedding lunch", "12:00", "15:00"),
        booked(DINNER, HALL, "Wedding dinner", "18:00", "23:00"),
        booked(CEREMONY, SALOON, "Wedding ceremony", "10:00", "11:00"),
        planned(SETUP, "Setup", "16:00", "17:30"),
        planned(RECEPTION, "Reception", "14:30", "18:30"),
        planned(SPEECHES, "Speeches", "20:00", "20:20"),
      ],
      conflicts: {
        conflicts: [],
        checks: {
          inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
          turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
        },
      },
    }, Date.parse(at("09:00")));
    const bySlot = floorChangesBySlot(lanes,
      waiting(change("c14", SETUP), change("c15", RECEPTION), change("c13", SPEECHES)), seenWith(undefined, lanes));
    // The setup is in neither's hours and the reception in both's: each could be waiting to hear of it.
    expect(bySlot.get(LUNCH)?.map((item) => item.id)).toEqual(["c14", "c15"]);
    expect(bySlot.get(DINNER)?.map((item) => item.id)).toEqual(["c14", "c15", "c13"]);
    // Nor does the same wedding's ceremony, in another room, answer for the hall's setup.
    expect(bySlot.get(CEREMONY)).toEqual([]);
  });

  it("keeps a set-up on its own event's slot when another event's booking overlaps it in the room", () => {
    const SETUP = "00000000-0000-4000-8000-0000000000f2";
    const MEETING = "00000000-0000-4000-8000-0000000000b5";
    const hall = [{ slots: [
      slot(MEETING, "00000000-0000-4000-8000-0000000000e2", "Trustees' meeting", ["15:00", "17:00"]),
      slot(DINNER, WEDDING, "Wedding dinner", ["18:00", "23:00"], [phase(SETUP, "16:00", "17:30")]),
    ] }];
    const bySlot = floorChangesBySlot(hall, waiting(change("c16", SETUP)), seenWith(undefined, hall));
    expect(bySlot.get(DINNER)?.map((item) => item.id)).toEqual(["c16"]);
  });

  it("tells the slots that remain of a booking seen on this day that has moved away", () => {
    const seen = seenWith(undefined, friday);
    const afterwards = [{ slots: [slot(CEREMONY, WEDDING, "Wedding ceremony", ["14:00", "15:00"])] }];
    const bySlot = floorChangesBySlot(afterwards, waiting(change("c6", DINNER)), seenWith(seen, afterwards));
    expect(bySlot.get(CEREMONY)?.map((item) => item.id)).toEqual(["c6"]);
  });
});

describe("a function that has left the day", () => {
  const day = { fromMs: Date.parse("2026-11-13T00:00:00Z"), toMs: Date.parse("2026-11-14T04:00:00Z") };

  it("keeps the changes that concern the day: the event's own, its bookings and phases seen here, and those with no place", () => {
    const seen = seenWith(undefined, friday);
    const kept = changesForDay(WEDDING, waiting(
      change("c1", DINNER), change("c2", WEDDING), change("c3", SATURDAY), change("c13", "00000000-0000-4000-8000-0000000000f8", null, true),
    ).get(WEDDING), seen);
    expect(kept.map((item) => item.id)).toEqual(["c1", "c2", "c13"]);
  });

  it("knows a move off the day by where it put the booking, never by its words", () => {
    const at = (startsAt: string, endsAt: string): FloorChange => change("c7", DINNER, { spaceId: HALL, startsAt, endsAt });
    expect(movedOffDay(at("2026-11-14T18:00:00Z", "2026-11-14T23:00:00Z"), day)).toBe(true);
    expect(movedOffDay(at("2026-11-12T18:00:00Z", "2026-11-12T23:00:00Z"), day)).toBe(true);
    // Late into the night is still the day, up to its boundary hour.
    expect(movedOffDay(at("2026-11-13T22:00:00Z", "2026-11-14T02:00:00Z"), day)).toBe(false);
    expect(movedOffDay(change("c8", WEDDING), day)).toBe(false);
  });
});

// When a Got it does not go, the board says why in the failure's own words and
// then asks for another go, once: never a second "Try again" after words that
// already ask for one, as the client's own words for a failure with none do.

describe("a Got it that did not go", () => {
  it.each([
    ["a bare 502, as a proxy gives while the API restarts", () => clientFailure(bareAnswer(502), "POST"), "No clear answer came back (error 502). It may or may not have gone through. Try again."],
    ["a dropped connection", () => Promise.resolve(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")), "That may not have gone through: Network error — check your connection. Try again."],
    ["a limit met", () => clientFailure(bareAnswer(429), "POST"), "Couldn’t send that: That did not work (error 429). Try again in a moment."],
  ])("asks for another go once after %s", async (_case, failure, said) => {
    const error = await failure();
    expect(error).toBeInstanceOf(ApiError);
    expect(unsentWords(error)).toBe(said);
  });

  it("asks for another go after a page that is not the API's, never in the browser's words for it", async () => {
    expect(unsentWords(await cutOffFailure("POST"))).toBe("No clear answer came back. It may or may not have gone through. Try again.");
  });

  it("asks for another go after words that do not ask for one", () => {
    expect(unsentWords(new Error("the connection dropped."))).toBe("Couldn’t send that: the connection dropped. Try again.");
  });

  it("leaves the server's own ask as it came", () => {
    expect(unsentWords(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY_ANSWER")))
      .toBe("Couldn’t send that: Someone else changed this at the same moment. Please try again.");
  });
});

// The board says from when its marks are, and shows that it is reading them
// again: a day whose changes were never read has no such time.

describe("what is known of the last read", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    floor.awaiting.mockReset();
  });

  const friday13 = { fromMs: Date.parse("2026-11-13T04:00:00.000Z"), toMs: Date.parse("2026-11-14T04:00:00.000Z") };
  const saturday14 = { fromMs: Date.parse("2026-11-14T04:00:00.000Z"), toMs: Date.parse("2026-11-15T04:00:00.000Z") };

  it("keeps when the marks were asked for through a read that fails, and says while one is under way", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-11-13T13:00:00.000Z") });
    let fail: (reason: Error) => void = () => undefined;
    floor.awaiting.mockResolvedValueOnce([]).mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; })).mockResolvedValueOnce([]);
    const { result } = renderHook(() => useFloorChanges([WEDDING], true, friday13));
    expect(result.current.reading).toBe(true);
    expect(result.current.readAtMs).toBeNull();
    await waitFor(() => { expect(result.current.reading).toBe(false); });
    expect(result.current.readAtMs).toBe(Date.parse("2026-11-13T13:00:00.000Z"));

    vi.setSystemTime(Date.parse("2026-11-13T13:04:00.000Z"));
    act(() => { result.current.refresh(); });
    expect(result.current.reading).toBe(true);
    await act(async () => { fail(new Error("offline")); await Promise.resolve(); });
    expect(result.current.reading).toBe(false);
    expect(result.current.notRead).toBe(true);
    expect(result.current.readAtMs).toBe(Date.parse("2026-11-13T13:00:00.000Z"));

    // It is no better read for being asked for again.
    act(() => { result.current.refresh(); });
    expect(result.current.notRead).toBe(true);
    await act(async () => { await Promise.resolve(); });
    expect(result.current.notRead).toBe(false);
    expect(result.current.readAtMs).toBe(Date.parse("2026-11-13T13:04:00.000Z"));
  });

  it("does not call another day's marks this day's", async () => {
    floor.awaiting.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("offline"));
    const { result, rerender } = renderHook(({ day }) => useFloorChanges([WEDDING], true, day), { initialProps: { day: friday13 } });
    await waitFor(() => { expect(result.current.readAtMs).not.toBeNull(); });
    rerender({ day: saturday14 });
    await waitFor(() => { expect(result.current.notRead).toBe(true); });
    expect(result.current.readAtMs).toBeNull();
    expect(result.current.reading).toBe(false);
  });
});

// A Got it answered 2xx went through, though the board could not read the
// answer: it is never told of as not sent, and the changes after it are sent.

describe("a Got it whose answer cannot be read", () => {
  afterEach(() => {
    cleanup();
    floor.awaiting.mockReset();
    floor.acknowledge.mockReset();
  });

  /** The wedding's two changes waiting, newest first as the floor answers: c1 is sent first. */
  const twoWaiting: EventAwaitingAcknowledgement[] = [{ eventId: WEDDING, changes: [change("c2", WEDDING), change("c1", WEDDING)], lastAcknowledgement: null }];
  const noneWaiting: EventAwaitingAcknowledgement[] = [{ eventId: WEDDING, changes: [], lastAcknowledgement: null }];

  /** The board, read once with both changes waiting, then Got it pressed for both from one slot. */
  async function pressGotItForBoth(): Promise<{ readonly current: FloorChangesApi }> {
    const unreadable = await clientFailure(unreadableAnswer(201), "POST");
    floor.awaiting.mockResolvedValueOnce(twoWaiting);
    floor.acknowledge.mockRejectedValueOnce(unreadable).mockResolvedValueOnce({});
    const { result } = renderHook(() => useFloorChanges([WEDDING], true, null));
    await waitFor(() => { expect(result.current.status).toBe("ready"); });
    expect(result.current.byEvent.get(WEDDING)?.changes.map((item) => item.id)).toEqual(["c2", "c1"]);
    return result;
  }

  it("sends the change after it, and says nothing failed, when the floor's answer shows both taken", async () => {
    const result = await pressGotItForBoth();
    floor.awaiting.mockResolvedValueOnce(noneWaiting);
    await act(async () => { await result.current.acknowledge("slot-dinner", WEDDING, ["c1", "c2"]); });
    expect(floor.acknowledge.mock.calls.map(([, input]) => input.changeId)).toEqual(["c1", "c2"]);
    expect(result.current.notes.get("slot-dinner")).toBeUndefined();
    expect(result.current.byEvent.get(WEDDING)?.changes).toEqual([]);
  });

  it("takes both off the board as acknowledged, and says nothing failed, when the floor cannot be read after", async () => {
    const result = await pressGotItForBoth();
    floor.awaiting.mockRejectedValueOnce(await clientFailure(bareAnswer(503), "GET"));
    await act(async () => { await result.current.acknowledge("slot-dinner", WEDDING, ["c1", "c2"]); });
    expect(floor.acknowledge.mock.calls.map(([, input]) => input.changeId)).toEqual(["c1", "c2"]);
    expect(result.current.notes.get("slot-dinner")).toBeUndefined();
    const entry = result.current.byEvent.get(WEDDING);
    expect(entry?.changes).toEqual([]);
    expect(entry?.lastAcknowledgement?.by).toBe("you");
  });
});

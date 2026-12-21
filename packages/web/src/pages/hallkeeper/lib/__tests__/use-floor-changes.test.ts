import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { EventAwaitingAcknowledgement, FloorChange } from "@omnitwin/types";
import { ApiError, api } from "../../../../api/client.js";
import { changesForDay, failureWords, floorChangesBySlot, movedOffDay, seenWith, unsentWords } from "../use-floor-changes.js";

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

const fetchMock = vi.fn<typeof fetch>();

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

/** What the real client makes of an answer, as the board is handed it. */
async function clientFailure(answer: Response, method: "GET" | "POST"): Promise<unknown> {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockResolvedValueOnce(answer);
  const schema = z.object({ acknowledged: z.literal(true) });
  const call = method === "GET" ? api.get("/events/awaiting", schema) : api.post("/events/acknowledge", {}, false, schema);
  return call.then(() => null, (error: unknown) => error);
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("a Got it that did not go", () => {
  it.each([
    ["a bare 502, as a proxy gives while the API restarts", () => clientFailure(new Response(null, { status: 502 }), "POST"), "Couldn’t send that: That did not work (error 502). Try again in a moment."],
    ["an answer to a read it cannot read", () => clientFailure(json({ data: { acknowledged: "yes" } }, 200), "GET"), "Couldn’t send that: Something went wrong at our end. Try again in a moment."],
    ["an answer to the Got it itself it cannot read", () => clientFailure(json({ data: { acknowledged: "yes" } }, 200), "POST"), "Couldn’t send that: It reached us, but the answer could not be read. Reload to see where it stands before you try again."],
  ])("asks for another go once after %s", async (_case, failure, said) => {
    const error = await failure();
    expect(error).toBeInstanceOf(ApiError);
    expect(unsentWords(failureWords(error))).toBe(said);
  });

  it("asks for another go after words that do not ask for one", () => {
    expect(unsentWords(failureWords(new Error("the connection dropped.")))).toBe("Couldn’t send that: the connection dropped. Try again.");
  });

  it("leaves the server's own ask as it came", () => {
    expect(unsentWords(failureWords(new ApiError(409, "Someone else changed this at the same moment. Please try again.", "RETRY_ANSWER"))))
      .toBe("Couldn’t send that: Someone else changed this at the same moment. Please try again.");
  });
});

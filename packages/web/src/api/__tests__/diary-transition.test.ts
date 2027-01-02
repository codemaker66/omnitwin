import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking, DiaryCommand, DiaryCommandAck } from "@omnitwin/types";
import { bookViewing, createBooking, transitionBooking } from "../diary.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { setDiaryCommandChannel } from "../../pages/diary/lib/diary-command-channel.js";

// ---------------------------------------------------------------------------
// A transition's promotions reach the drawer (roadmap N3). When a hold
// leaves, the API resequences its date and names the holds now 1st option,
// beside the booking in the REST reply and in the live channel's ack. The
// client used to parse the booking alone and drop them.
// ---------------------------------------------------------------------------

const BOOKING_ID = "00000000-0000-4000-8000-0000000000c1";
const ROBERTSON = "00000000-0000-4000-8000-0000000000c3";

function releasedRow(): Booking {
  return {
    id: BOOKING_ID, venueId: "00000000-0000-4000-8000-000000000001", spaceId: "00000000-0000-4000-8000-0000000000a1",
    eventId: null, kind: "hold", status: "released", state: "released", title: "MacLeod wedding", eventType: "wedding",
    startsAt: "2026-09-19T13:00:00.000Z", endsAt: "2026-09-19T22:30:00.000Z", rank: null, jointFlag: false,
    decisionAt: "2026-09-21T11:00:00.000Z", ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null,
    notes: null, createdBy: "00000000-0000-4000-8000-0000000000ff", enquiryId: null,
    createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T08:00:00.000Z",
  };
}

const RESEQUENCE = {
  changes: [{ id: ROBERTSON, fromRank: 2, toRank: 1 }],
  promotedToFirst: [{ id: ROBERTSON, title: "Robertson ceilidh", ownerUserId: null }],
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});

afterEach(() => {
  setDiaryCommandChannel(null);
  vi.unstubAllGlobals();
});

describe("transitionBooking", () => {
  it("returns who became 1st option from the REST reply, with the reason sent and the call keyed", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: releasedRow(), resequence: RESEQUENCE })));
    const outcome = await transitionBooking(BOOKING_ID, "released", "Chose another date");
    expect(outcome.booking.state).toBe("released");
    expect(outcome.promotedToFirst).toEqual([{ id: ROBERTSON, title: "Robertson ceilidh" }]);

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toEqual(expect.stringContaining(`/bookings/${BOOKING_ID}/transition`));
    expect(typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null).toEqual({ toState: "released", note: "Chose another date" });
    expect(new Headers(init?.headers).get("Idempotency-Key")).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it("returns no one when nothing was resequenced", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: releasedRow(), resequence: null })));
    expect((await transitionBooking(BOOKING_ID, "cancelled")).promotedToFirst).toEqual([]);
  });

  it("returns who became 1st option from the live channel's ack", async () => {
    const sender = vi.fn((command: DiaryCommand): Promise<DiaryCommandAck> => Promise.resolve({
      type: "diary.ack", commandId: command.commandId, outcome: "applied", replay: false, status: 200,
      booking: releasedRow(), resequence: RESEQUENCE,
    }));
    setDiaryCommandChannel(sender);
    const outcome = await transitionBooking(BOOKING_ID, "released");
    expect(outcome.promotedToFirst).toEqual([{ id: ROBERTSON, title: "Robertson ceilidh" }]);
    expect(sender.mock.calls[0]?.[0]).toMatchObject({ kind: "booking.transition", bookingId: BOOKING_ID, payload: { toState: "released" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the reason over the live channel", async () => {
    const sender = vi.fn((command: DiaryCommand): Promise<DiaryCommandAck> => Promise.resolve({
      type: "diary.ack", commandId: command.commandId, outcome: "applied", replay: false, status: 200, booking: releasedRow(), resequence: null,
    }));
    setDiaryCommandChannel(sender);
    await transitionBooking(BOOKING_ID, "ink", undefined, undefined, undefined, undefined, undefined, "Signed on paper.");
    expect(sender.mock.calls[0]?.[0]).toMatchObject({ payload: { toState: "ink", exceptionReason: "Signed on paper." } });
  });

  it("sends the reason over the plain request", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: releasedRow(), resequence: null })));
    await transitionBooking(BOOKING_ID, "ink", undefined, undefined, undefined, undefined, undefined, "Signed on paper.");
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null).toEqual({ toState: "ink", exceptionReason: "Signed on paper." });
  });

  it("sends why a booking was lost with the loss, and nothing of it when none was chosen (migration 0100)", async () => {
    const lostRow = { ...releasedRow(), status: "lost" as const, state: "lost" as const, lostReason: "price" as const };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: lostRow, resequence: null })));
    const outcome = await transitionBooking(BOOKING_ID, "lost", "Quoted too high.", undefined, "price");
    expect(outcome.booking.lostReason).toBe("price");
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null)
      .toEqual({ toState: "lost", note: "Quoted too high.", lostReason: "price" });

    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: { ...lostRow, lostReason: null }, resequence: null })));
    await transitionBooking(BOOKING_ID, "lost");
    const [, unsaid] = fetchMock.mock.calls[1] ?? [];
    expect(typeof unsaid?.body === "string" ? JSON.parse(unsaid.body) as unknown : null).toEqual({ toState: "lost" });
  });

  it("carries the lost reason over the live channel too", async () => {
    const sender = vi.fn((command: DiaryCommand): Promise<DiaryCommandAck> => Promise.resolve({
      type: "diary.ack", commandId: command.commandId, outcome: "applied", replay: false, status: 200,
      booking: { ...releasedRow(), status: "lost", state: "lost", lostReason: "no_reply" },
    }));
    setDiaryCommandChannel(sender);
    await transitionBooking(BOOKING_ID, "lost", undefined, undefined, "no_reply");
    expect(sender.mock.calls[0]?.[0]).toMatchObject({ kind: "booking.transition", payload: { toState: "lost", lostReason: "no_reply" } });
  });
});

describe("bookViewing", () => {
  it("posts the viewing to POST /bookings/viewings and reads the booking back (migration 0100)", async () => {
    const viewing: Booking = { ...releasedRow(), kind: "viewing", status: "active", state: "viewing", decisionAt: null,
      title: "Elaine Fraser", enquiryId: "00000000-0000-4000-8000-0000000000e9", lostReason: null };
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ data: viewing }), { status: 201 }));
    const input = {
      enquiryId: "00000000-0000-4000-8000-0000000000e9", spaceId: "00000000-0000-4000-8000-0000000000a1",
      startsAt: "2026-10-24T10:00:00.000Z", endsAt: "2026-10-24T11:00:00.000Z",
    };
    const booked = await bookViewing(input);
    expect(booked.kind).toBe("viewing");
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toEqual(expect.stringMatching(/\/bookings\/viewings$/u));
    expect(init?.method).toBe("POST");
    expect(typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null).toEqual(input);
  });
});

describe("createBooking", () => {
  it("sends the command id it is given as the Idempotency-Key, so Save again replays a create that landed (hallkeeper-web-8)", async () => {
    const created: Booking = { ...releasedRow(), kind: "prospect", status: "active", state: "prospect", decisionAt: null, title: "Fraser wedding" };
    fetchMock.mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: created }), { status: 201 })));
    const input = {
      venueId: created.venueId, spaceId: created.spaceId, kind: "prospect" as const, title: "Fraser wedding",
      startsAt: created.startsAt, endsAt: created.endsAt,
    };
    const given = "00000000-0000-4000-8000-0000000000f8";
    await createBooking(input, given);
    await createBooking(input);
    const keys = fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key"));
    expect(keys[0]).toBe(given);
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(keys[1]).not.toBe(given);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking, ConvertEnquiryInput } from "@omnitwin/types";
import { bookViewing, convertEnquiry, createBooking, transitionBooking, updateBookingAsSeen } from "../diary.js";
import { ApiError } from "../client.js";

// ---------------------------------------------------------------------------
// A Diary write is asked for again under the id it first went with, and never
// waits for ever on an answer that is not coming (T-1031).
// ---------------------------------------------------------------------------

const ID = "00000000-0000-4000-8000-0000000000c9";
const BOOKING: Booking = {
  id: "00000000-0000-4000-8000-0000000000c1", venueId: "00000000-0000-4000-8000-000000000001", spaceId: "00000000-0000-4000-8000-0000000000a1",
  eventId: null, kind: "prospect", status: "active", state: "prospect", title: "Fraser wedding", eventType: null,
  startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z", rank: null, jointFlag: false, decisionAt: null,
  ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null,
  createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-01T09:00:00.000Z",
};
const HOLD: ConvertEnquiryInput = {
  enquiryId: "00000000-0000-4000-8000-0000000000e1", startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt,
  decisionAt: "2026-09-10T11:00:00.000Z", ownerUserId: "00000000-0000-4000-8000-0000000000aa", nextAction: "Call", nextActionDueAt: "2026-09-08T09:00:00.000Z",
};
const VIEWING = { enquiryId: HOLD.enquiryId, startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt };

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const WRITES: readonly (readonly [string, () => Promise<unknown>])[] = [
  ["a new booking", () => createBooking({ venueId: BOOKING.venueId, spaceId: BOOKING.spaceId, kind: "prospect", title: "Fraser wedding", startsAt: BOOKING.startsAt, endsAt: BOOKING.endsAt }, ID)],
  ["a hold from an enquiry", () => convertEnquiry(HOLD, ID)],
  ["a change", () => updateBookingAsSeen(BOOKING.id, { title: "Fraser supper" }, undefined, ID)],
  ["a step", () => transitionBooking(BOOKING.id, "ink", undefined, undefined, undefined, undefined, ID)],
];

describe("a Diary write asked for again", () => {
  it.each(WRITES)("sends %s under the id it is given", async (_what, write) => {
    fetchMock.mockImplementation(() => Promise.resolve(Response.json({ data: BOOKING })));
    await write();
    await write();
    const keys = fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key"));
    expect(keys).toEqual([ID, ID]);
  });

  it.each([...WRITES, ["a viewing", () => bookViewing(VIEWING)] as const])("gives up on %s after half a minute without an answer", async (_what, write) => {
    vi.useFakeTimers();
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => { reject(new DOMException("Aborted", "AbortError")); });
    }));
    const settled = vi.fn<(failure: unknown) => void>();
    const waiting = write().catch(settled);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    await waiting;
    const failure = settled.mock.calls[0]?.[0];
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
  });
});

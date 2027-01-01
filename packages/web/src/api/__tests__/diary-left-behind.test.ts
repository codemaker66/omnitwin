import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking, DayLeftBehind, DiaryCommand, DiaryCommandAck } from "@omnitwin/types";
import { ApiError } from "../client.js";
import { bringDatesAlong, movedAgain, updateBookingAsSeen } from "../diary.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { setDiaryCommandChannel } from "../../pages/diary/lib/diary-command-channel.js";

// ---------------------------------------------------------------------------
// The answer to a saved move says what still carries the day the booking left
// (T-948). The page and the API go live minutes apart: an answer that says
// nothing of it is told apart from one that says nothing is left, and a word
// of it that this page cannot read never makes a saved move look like a
// failed one.
// ---------------------------------------------------------------------------

const BOOKING_ID = "00000000-0000-4000-8000-0000000000c1";
const DEAL = "00000000-0000-4000-8000-0000000000d1";
const MOVE = {
  startsAt: "2027-03-12T14:00:00.000Z", endsAt: "2027-03-12T23:00:00.000Z",
  seen: { startsAt: "2027-03-13T14:00:00.000Z", endsAt: "2027-03-13T23:00:00.000Z" },
};
const BOOKING: Booking = {
  id: BOOKING_ID, venueId: "00000000-0000-4000-8000-000000000001", spaceId: "00000000-0000-4000-8000-0000000000a1",
  eventId: null, kind: "hold", status: "active", state: "hold", title: "Grant wedding", eventType: null,
  startsAt: MOVE.startsAt, endsAt: MOVE.endsAt, rank: 1, jointFlag: false,
  decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null,
  notes: null, createdBy: null, enquiryId: null, createdAt: "2027-01-01T09:00:00.000Z", updatedAt: "2027-01-01T09:00:00.000Z",
};
const LEFT: DayLeftBehind = {
  held: { from: "2027-03-12", to: "2027-03-12" }, eventDays: [{ from: "2027-03-12", to: "2027-03-12" }], enquiries: [], proposals: [], showing: [],
  deals: [{ id: DEAL, title: "Grant wedding", day: "2027-03-13", mayBring: true }],
};
const ASKED = { eventDays: [{ from: "2027-03-12", to: "2027-03-12" }], from: "2027-03-13", to: "2027-03-12", enquiryIds: [], dealIds: [DEAL] };

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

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

describe("a saved move", () => {
  it("tells what it left behind, and that nothing was, and gives the booking back as before", async () => {
    const hears = vi.fn();
    fetchMock.mockResolvedValueOnce(reply(200, { data: BOOKING, leftBehind: LEFT })).mockResolvedValueOnce(reply(200, { data: BOOKING, leftBehind: null }));
    expect(await updateBookingAsSeen(BOOKING_ID, MOVE, undefined, undefined, hears)).toEqual(BOOKING);
    expect(await updateBookingAsSeen(BOOKING_ID, MOVE, undefined, undefined, hears)).toEqual(BOOKING);
    expect(hears.mock.calls).toEqual([[LEFT], [null]]);
  });

  it("tells nothing where the API says nothing of it, or says it in a way this page cannot read", async () => {
    const hears = vi.fn();
    fetchMock.mockResolvedValueOnce(reply(200, { data: BOOKING })).mockResolvedValueOnce(reply(200, { data: BOOKING, leftBehind: { held: "soon" } }));
    expect(await updateBookingAsSeen(BOOKING_ID, MOVE, undefined, undefined, hears)).toEqual(BOOKING);
    expect(await updateBookingAsSeen(BOOKING_ID, MOVE, undefined, undefined, hears)).toEqual(BOOKING);
    expect(hears).not.toHaveBeenCalled();
  });

  it("tells it from the live channel's answer too, and from the second road when the first was lost", async () => {
    const hears = vi.fn();
    setDiaryCommandChannel((command: DiaryCommand): Promise<DiaryCommandAck> => Promise.resolve({
      type: "diary.ack", commandId: command.commandId, outcome: "applied", status: 200, replay: false, booking: BOOKING, leftBehind: LEFT,
    }));
    await updateBookingAsSeen(BOOKING_ID, MOVE, undefined, undefined, hears);
    expect(fetchMock).not.toHaveBeenCalled();
    setDiaryCommandChannel(() => Promise.reject(new Error("the socket went")));
    fetchMock.mockResolvedValueOnce(reply(200, { data: BOOKING, leftBehind: LEFT }));
    await updateBookingAsSeen(BOOKING_ID, MOVE, undefined, undefined, hears);
    expect(hears.mock.calls).toEqual([[LEFT], [LEFT]]);
  });
});

describe("bringing dates along", () => {
  it("sends exactly what it names, to the booking", async () => {
    const answer = { brought: { enquiryIds: [], dealIds: [DEAL] }, left: [] };
    fetchMock.mockResolvedValue(reply(200, { data: answer }));
    expect(await bringDatesAlong(BOOKING_ID, ASKED)).toEqual(answer);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect([(url as string).endsWith(`/bookings/${BOOKING_ID}/bring-along`), init?.method, JSON.parse(init?.body as string)]).toEqual([true, "POST", ASKED]);
  });

  it("knows a booking that was moved again from every other refusal", async () => {
    const NOW = { held: { from: "2027-03-10", to: "2027-03-11" }, eventDays: [{ from: "2027-03-10", to: "2027-03-11" }, { from: "2027-03-13", to: "2027-03-13" }] };
    fetchMock.mockResolvedValue(reply(409, { error: "It has been moved again.", code: "BOOKING_MOVED_AGAIN", details: NOW }));
    const caught: unknown = await bringDatesAlong(BOOKING_ID, ASKED).catch((error: unknown) => error);
    expect(movedAgain(caught)).toEqual(NOW);
    // Without where it stands, "no longer holds a day" would be a guess.
    expect(movedAgain(new ApiError(409, "It has been moved again.", "BOOKING_MOVED_AGAIN"))).toBeNull();
    expect(movedAgain(new ApiError(409, "Try again", "RETRY"))).toBeNull();
    expect(movedAgain(new TypeError("Failed to fetch"))).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking, DiaryCommand, DiaryCommandAck } from "@omnitwin/types";
import { ApiError } from "../client.js";
import { changedSinceSeen, updateBookingAsSeen } from "../diary.js";
import { _resetTokenGetterForTests } from "../auth-bridge.js";
import { ChannelDispatchError, setDiaryCommandChannel } from "../../pages/diary/lib/diary-command-channel.js";

// ---------------------------------------------------------------------------
// A Diary change says what the person saw (the owner's decision of
// 5 December 2026). The API refuses it when someone else changed one of its
// fields since; an API from before refuses the word itself, and the change
// is then sent once more as it used to be, by either road.
// ---------------------------------------------------------------------------

const { reportFailureMock } = vi.hoisted(() => ({ reportFailureMock: vi.fn() }));

// Each time the way back for an API from before is used, the page says so
// once, so that way back can be removed when nothing uses it.
vi.mock("../../observability/failure-reports.js", () => ({ reportFailure: reportFailureMock }));

const BOOKING_ID = "00000000-0000-4000-8000-0000000000c1";

function booking(notes: string | null): Booking {
  return {
    id: BOOKING_ID, venueId: "00000000-0000-4000-8000-000000000001", spaceId: "00000000-0000-4000-8000-0000000000a1",
    eventId: null, kind: "ink", status: "active", state: "ink", title: "Chamber dinner", eventType: null,
    startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z", rank: null, jointFlag: false,
    decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null,
    notes, createdBy: null, enquiryId: null,
    createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T14:32:00.000Z",
  };
}

const CHANGE = { notes: "Doors at 18:00\nCake by the south door", seen: { notes: "Doors at 18:00" } };

/** What an API from before says of a key its strict schema does not know. */
const UNKNOWN_SEEN = {
  error: "Validation failed",
  code: "VALIDATION_ERROR",
  details: [{ code: "unrecognized_keys", keys: ["seen"], path: [], message: "Unrecognized key: \"seen\"" }],
};

function reply(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function sentBody(call: number): unknown {
  const init = fetchMock.mock.calls[call]?.[1];
  return typeof init?.body === "string" ? JSON.parse(init.body) as unknown : null;
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  reportFailureMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  _resetTokenGetterForTests();
});

afterEach(() => {
  setDiaryCommandChannel(null);
  vi.unstubAllGlobals();
});

describe("updateBookingAsSeen", () => {
  it("sends what was seen with the change", async () => {
    fetchMock.mockResolvedValue(reply(200, { data: booking(CHANGE.notes) }));
    await updateBookingAsSeen(BOOKING_ID, CHANGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBody(0)).toEqual(CHANGE);
  });

  it("passes the refusal over a change made elsewhere to the caller, once, with the booking as it stands", async () => {
    const theirs = booking("Doors at 18:30");
    fetchMock.mockResolvedValue(reply(409, {
      error: "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      code: "BOOKING_CHANGED_SINCE_SEEN",
      details: { fields: ["notes"], booking: theirs },
    }));
    const caught: unknown = await updateBookingAsSeen(BOOKING_ID, CHANGE).catch((error: unknown) => error);
    expect(caught).toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await changedSinceSeen(caught, BOOKING_ID, CHANGE.seen, { notes: CHANGE.notes }))
      .toEqual({ fields: ["notes"], booking: theirs });
  });

  it("sends the change once more as it used to be when an API from before does not know the word", async () => {
    fetchMock
      .mockResolvedValueOnce(reply(400, UNKNOWN_SEEN))
      .mockResolvedValueOnce(reply(200, { data: booking(CHANGE.notes) }));
    const saved = await updateBookingAsSeen(BOOKING_ID, CHANGE);
    expect(saved.notes).toBe(CHANGE.notes);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBody(0)).toEqual(CHANGE);
    expect(sentBody(1)).toEqual({ notes: CHANGE.notes });
    expect(reportFailureMock.mock.calls).toEqual([["seen-refused-by-an-older-api"]]);
  });

  it("does not send it again for any other refusal", async () => {
    fetchMock.mockResolvedValue(reply(400, {
      error: "Validation failed",
      code: "VALIDATION_ERROR",
      details: [{ code: "unrecognized_keys", keys: ["colour"], path: [], message: "Unrecognized key: \"colour\"" }],
    }));
    await expect(updateBookingAsSeen(BOOKING_ID, CHANGE)).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(reportFailureMock).not.toHaveBeenCalled();
  });

  it("over the live channel, sends the word in the command, and once the API from before refuses it, goes again without", async () => {
    // An API from before closes the socket on a command it cannot read, and
    // the change goes by request with the same id; that request is refused
    // for the word, and the change goes once more without it.
    const sender = vi.fn((_command: DiaryCommand): Promise<DiaryCommandAck> => Promise.reject(new ChannelDispatchError(true, "closed")));
    setDiaryCommandChannel(sender);
    fetchMock
      .mockResolvedValueOnce(reply(400, UNKNOWN_SEEN))
      .mockResolvedValueOnce(reply(200, { data: booking(CHANGE.notes) }));
    await updateBookingAsSeen(BOOKING_ID, CHANGE);
    expect(sender.mock.calls[0]?.[0]).toMatchObject({ kind: "booking.update", bookingId: BOOKING_ID, payload: CHANGE });
    expect(sentBody(0)).toEqual(CHANGE);
    expect(sentBody(1)).toEqual({ notes: CHANGE.notes });
  });
});

describe("changedSinceSeen", () => {
  it("reads the booking when a refusal replayed from the API's record carries only its code, and judges it by the API's rule", async () => {
    fetchMock.mockResolvedValue(reply(200, { data: booking("Doors at 18:30") }));
    const replayed = new ApiError(409, "The command was rejected", "BOOKING_CHANGED_SINCE_SEEN");
    expect(await changedSinceSeen(replayed, BOOKING_ID, CHANGE.seen, { notes: CHANGE.notes }))
      .toEqual({ fields: ["notes"], booking: booking("Doors at 18:30") });
    expect(fetchMock.mock.calls[0]?.[0]).toEqual(expect.stringContaining(`/bookings/${BOOKING_ID}`));
  });

  it("is nothing for any other failure", async () => {
    expect(await changedSinceSeen(new ApiError(409, "Taken", "INK_SLOT_TAKEN"), BOOKING_ID, CHANGE.seen, {})).toBeNull();
    expect(await changedSinceSeen(new Error("offline"), BOOKING_ID, CHANGE.seen, {})).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

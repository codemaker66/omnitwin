import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BookingChangedSinceSeenSchema,
  TransitionBookingSchema,
  UpdateBookingSchema,
  type BookingChangedSinceSeen,
  type BookingSeen,
  type DiaryCommand,
  type EventPhaseMove,
} from "@omnitwin/types";
import { ChannelDispatchError, setDiaryCommandChannel } from "../../../../pages/diary/lib/diary-command-channel.js";
import { COMMAND_ACK_TIMEOUT_MS } from "../../../../pages/diary/lib/live-protocol.js";
import { ribbonChange, ribbonSeen, saveRibbonMove, sendBookingMove } from "../when-ribbon-phases.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// The ribbon's two writes through the real API client, against a stand-in
// for fetch: the phase save and the booking's own move. Each is bounded in
// time, and the bound reaches the request it belongs to: aborted when its time
// is up, never before it has been sent. The booking's move travels as the
// Diary sends it, on the live channel when one is open; a channel that
// answers nothing hands the same command to REST, and that request is sent
// and answered.
// ---------------------------------------------------------------------------

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
/** How long the ribbon lets a request it has sent take. */
const REQUEST_BOUND_MS = 10_000;
const SPAN = { startsAt: "2026-09-16T18:30:00.000Z", endsAt: "2026-09-16T23:30:00.000Z" };
const phases = apiDefaultPhases(EVENT);
const arrival = phases.find((phase) => phase.templateKey === "arrival");
const MOVE: EventPhaseMove = {
  booking: { id: BOOKING, startsAt: SPAN.startsAt, endsAt: SPAN.endsAt, spaceId: ROOM },
  changes: [{ phaseId: arrival?.id ?? "", before: { startsAt: null, durationMinutes: 30, spaceId: null }, write: { startsAt: "2026-09-16T18:15:00.000Z", durationMinutes: 45, spaceId: ROOM } }],
  create: { templateKey: null, spaceId: ROOM, name: "Setup", startsAt: "2026-09-16T17:30:00.000Z", durationMinutes: 45, opsTasksCount: 0, reviewGatesCount: 0 },
};
const BOOKING_ROW = {
  id: BOOKING, venueId: VENUE, spaceId: ROOM, eventId: null, kind: "hold", status: "active", state: "hold", title: "Chamber dinner", eventType: null,
  startsAt: SPAN.startsAt, endsAt: SPAN.endsAt, rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null,
  nextActionDueAt: null, seriesId: null, notes: null, createdBy: null, enquiryId: null, createdAt: SPAN.startsAt, updatedAt: SPAN.startsAt,
};
/** What the person saw of the booking before the move: the bar a quarter hour earlier, its room, event and standing. */
const SEEN: BookingSeen = { state: "hold", spaceId: ROOM, eventId: EVENT, startsAt: "2026-09-16T18:15:00.000Z", endsAt: "2026-09-16T23:15:00.000Z" };

interface Sent {
  readonly method: string | undefined;
  readonly path: string;
  readonly idempotencyKey: string | undefined;
  readonly signal: AbortSignal | null;
  /** Whether the request's signal was already aborted when it was handed to fetch. */
  readonly abortedWhenSent: boolean;
  /** The request's body, as JSON. */
  readonly body: unknown;
}

const realFetch = globalThis.fetch;

/** Stands in for fetch: records each request and answers it as `answer` says. */
function standIn(answer: (sent: Sent) => Promise<Response>): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = ((url: unknown, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const one: Sent = {
      method: init?.method,
      path: String(url).replace(/^https?:\/\/[^/]+/u, ""),
      idempotencyKey: headers["Idempotency-Key"],
      signal: init?.signal ?? null,
      abortedWhenSent: init?.signal?.aborted === true,
      body: typeof init?.body === "string" ? JSON.parse(init.body) as unknown : undefined,
    };
    sent.push(one);
    if (one.abortedWhenSent) return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
    return answer(one);
  }) as typeof fetch;
  return sent;
}

const jsonAnswer = (status: number, body: unknown): Promise<Response> =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

/** A request that never answers, and rejects as fetch does when its signal aborts. */
const hanging = (sent: Sent): Promise<Response> => new Promise((_resolve, reject) => {
  sent.signal?.addEventListener("abort", () => { reject(new DOMException("The operation was aborted.", "AbortError")); });
});

/** The sender the Diary's live socket registers, on a socket that carries
 *  nothing: the command goes out and no ack comes back, so after the
 *  channel's own wait it fails as sent. */
const channelCommands: DiaryCommand[] = [];
const silentChannel = (command: DiaryCommand): Promise<never> => new Promise((_resolve, reject) => {
  channelCommands.push(command);
  setTimeout(() => { reject(new ChannelDispatchError(true, "command ack timed out")); }, COMMAND_ACK_TIMEOUT_MS);
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setDiaryCommandChannel(null);
  channelCommands.length = 0;
  vi.useRealTimers();
});

describe("the booking's own move, as the Diary sends it", () => {
  it("on a live channel that answers nothing, the same command goes on by REST once the channel gives up, is sent live, and the move is answered", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    setDiaryCommandChannel(silentChannel);
    const sent = standIn(() => jsonAnswer(200, { data: BOOKING_ROW }));
    const outcome = sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN);
    await vi.advanceTimersByTimeAsync(COMMAND_ACK_TIMEOUT_MS + 50);
    expect(await outcome).toEqual({ kind: "moved" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: "PATCH", path: `/bookings/${BOOKING}`, abortedWhenSent: false });
    // The same command: the retry carries the id the channel sent, so the server
    // records one move, whichever of the two reached it.
    expect(channelCommands).toHaveLength(1);
    expect(sent[0]?.idempotencyKey).toBe(channelCommands[0]?.commandId);
    // Both say what the person saw.
    expect(channelCommands[0]).toMatchObject({ kind: "booking.update", bookingId: BOOKING, payload: { ...SPAN, seen: SEEN } });
    expect(sent[0]?.body).toEqual({ ...SPAN, seen: SEEN });
  });

  it("with no channel open, one REST request is sent and answered", async () => {
    const sent = standIn(() => jsonAnswer(200, { data: BOOKING_ROW }));
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "moved" });
    expect(sent.map((one) => [one.method, one.path, one.abortedWhenSent])).toEqual([["PATCH", `/bookings/${BOOKING}`, false]]);
  });

  it("a REST request that never answers is aborted at its bound and counted as unanswered", async () => {
    const sent = standIn(hanging);
    const outcome = await sendBookingMove(BOOKING, SPAN, 60, SEEN);
    expect(outcome).toEqual({ kind: "unanswered" });
    expect(sent.map((one) => one.signal?.aborted)).toEqual([true]);
  });

  it("a refusal is a refusal with its code, and a server error may have landed", async () => {
    standIn(() => jsonAnswer(409, { error: "Taken", code: "INK_SLOT_TAKEN" }));
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "refused", code: "INK_SLOT_TAKEN" });
    standIn(() => jsonAnswer(500, { error: "Internal server error.", code: "INTERNAL_ERROR" }));
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "unanswered" });
  });

  it("the move says what the person saw, and an API from before that word is sent the same move once more without it", async () => {
    let answered = 0;
    const sent = standIn(() => {
      answered += 1;
      return answered === 1
        ? jsonAnswer(400, { error: "Validation failed", code: "VALIDATION_ERROR", details: [{ code: "unrecognized_keys", keys: ["seen"], path: [], message: "Unrecognized key: \"seen\"" }] })
        : jsonAnswer(200, { data: BOOKING_ROW });
    });
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "moved" });
    expect(sent.map((one) => one.body)).toEqual([{ ...SPAN, seen: SEEN }, { ...SPAN }]);
    expect(sent.map((one) => one.abortedWhenSent)).toEqual([false, false]);
  });

  it("a refusal because someone changed the booking since is told with what changed and the booking as it stands, or with nothing more when the answer carries only its code", async () => {
    const later = { startsAt: "2026-09-16T19:30:00.000Z", endsAt: "2026-09-17T00:30:00.000Z" };
    standIn(() => jsonAnswer(409, {
      error: "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      code: "BOOKING_CHANGED_SINCE_SEEN",
      details: { fields: ["startsAt", "endsAt"], booking: { ...BOOKING_ROW, ...later } },
    }));
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "changed", change: "moved" });
    standIn(() => jsonAnswer(409, { error: "This booking was changed elsewhere.", code: "BOOKING_CHANGED_SINCE_SEEN" }));
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "changed", change: "changed" });
  });

  it("a booking that has left the Diary is told as a change made since the person saw it, not as a refusal of the move", async () => {
    // The Diary says so before it judges what was seen: the person saw it active.
    standIn(() => jsonAnswer(409, { error: "This booking has exited the diary (released).", code: "BOOKING_NOT_ACTIVE" }));
    expect(await sendBookingMove(BOOKING, SPAN, REQUEST_BOUND_MS, SEEN)).toEqual({ kind: "changed", change: "left" });
  });
});

describe("what the ribbon says the person saw", () => {
  const shown = { startMs: Date.parse(SEEN.startsAt ?? ""), endMs: Date.parse(SEEN.endsAt ?? "") };

  it("is accepted by the API's own rules: a move names the hours it changes beside the standing, room and event it assumed; a confirmation names all five", () => {
    expect(ribbonSeen(shown, ROOM, EVENT, "hold")).toEqual(SEEN);
    expect(UpdateBookingSchema.safeParse({ ...SPAN, seen: ribbonSeen(shown, ROOM, EVENT, "hold") }).success).toBe(true);
    // With a confirmation of the planner's own untold, its standing is not said, and the move is still one the API takes.
    const unsaid = ribbonSeen(shown, ROOM, EVENT, null);
    expect("state" in unsaid).toBe(false);
    expect(UpdateBookingSchema.safeParse({ ...SPAN, seen: unsaid }).success).toBe(true);
    expect(TransitionBookingSchema.safeParse({ toState: "ink", seen: ribbonSeen(shown, ROOM, EVENT, "hold") }).success).toBe(true);
    // A step must name its standing: the confirmation always says it.
    expect(TransitionBookingSchema.safeParse({ toState: "ink", seen: unsaid }).success).toBe(false);
  });

  it("a refusal is told by what changed: a booking out of the Diary or on another event first, whatever else changed with it, then the room before the hours, and a confirmation beside either only when the booking has been confirmed since", () => {
    const told = (fields: BookingChangedSinceSeen["fields"], state: "hold" | "ink" | "released" = "hold"): BookingChangedSinceSeen =>
      BookingChangedSinceSeenSchema.parse({ fields, booking: { ...BOOKING_ROW, state, kind: state === "released" ? "hold" : state, status: state === "released" ? "released" : "active" } });
    expect(ribbonChange(told(["spaceId", "startsAt", "endsAt"]))).toBe("room");
    expect(ribbonChange(told(["startsAt", "endsAt"]))).toBe("moved");
    expect(ribbonChange(told(["endsAt"]))).toBe("moved");
    expect(ribbonChange(told(["state"], "ink"))).toBe("confirmed");
    expect(ribbonChange(told(["state", "startsAt"], "ink"))).toBe("moved-confirmed");
    expect(ribbonChange(told(["state", "spaceId", "startsAt"], "ink"))).toBe("room-confirmed");
    // Confirmed already when it was read here: only its move is news.
    expect(ribbonChange(told(["startsAt", "endsAt"], "ink"))).toBe("moved");
    expect(ribbonChange(told(["spaceId"], "ink"))).toBe("room");
    expect(ribbonChange(told(["state"], "released"))).toBe("left");
    expect(ribbonChange(told(["state", "startsAt", "endsAt"], "released"))).toBe("left");
    expect(ribbonChange(told(["eventId"]))).toBe("other-event");
    expect(ribbonChange(told(["eventId", "startsAt", "endsAt"]))).toBe("other-event");
    expect(ribbonChange(told(["eventId", "spaceId"]))).toBe("other-event");
    expect(ribbonChange(null)).toBe("changed");
  });
});

describe("the phase save", () => {
  it("a save that never answers is aborted at the bound, and the abort reaches the request", async () => {
    const sent = standIn(hanging);
    const outcome = await saveRibbonMove(EVENT, MOVE, 60);
    expect(outcome).toEqual({ kind: "unanswered" });
    expect(sent.map((one) => [one.method, one.path, one.signal?.aborted])).toEqual([["POST", `/events/${EVENT}/phase-moves`, true]]);
  });
});

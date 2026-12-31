import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import {
  enqueueEventDayRequestStep,
  listPendingEventDayOps,
  type EventDayOpOutcome,
  type QueuedEventDayOp,
  type RequestStepInput,
} from "../../../lib/event-day-offline-queue.js";
import type { RequestsLiveEvent } from "../../../lib/requests-live.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { RequestsProvider } from "../RequestsProvider.js";
import { useSlotRequests, type ReplayNotice } from "../requests-context.js";

// The venue's requests when they cannot be read, inside the real provider and
// against a mocked request client. Somebody in a room waits for chairs, so:
//   - a list that could not be read is read again without a press, and says
//     from when it is meanwhile;
//   - a reading that nobody answers is one that failed, and its answer is
//     still taken if it comes;
//   - none of it goes on while the list is current, or once nobody is signed in.
// And a step pressed out of signal that the house refused is told to whoever
// pressed it, also when the request belongs to no booking.

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  make: vi.fn(),
  move: vi.fn(),
  subscribe: vi.fn(),
  handlers: vi.fn(),
}));
vi.mock("../../../api/requests.js", () => ({
  listVenueRequests: mocks.list,
  makeVenueRequest: mocks.make,
  moveVenueRequest: mocks.move,
  listVenueHandlers: mocks.handlers,
}));
// The real offline queue over an in-memory store that each case starts empty.
const queueSeam = vi.hoisted(() => ({ reset: (): void => undefined }));
vi.mock("../../../lib/event-day-offline-queue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/event-day-offline-queue.js")>();
  const cache = await import("../../../lib/idb-cache.js");
  const fresh = () => actual.createEventDayQueue(cache.withBackend<QueuedEventDayOp>(cache.memoryBackend()));
  let queue = fresh();
  queueSeam.reset = () => { queue = fresh(); };
  return {
    ...actual,
    enqueueEventDayRequestStep: (step: RequestStepInput) => queue.enqueueRequestStep(step),
    listPendingEventDayOps: () => queue.list(),
    drainEventDayOps: (perform: (op: QueuedEventDayOp) => Promise<EventDayOpOutcome>) => queue.drain(perform),
  };
});
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { ...actual, subscribeRequestsLive: mocks.subscribe };
});

const VENUE = "00000000-0000-4000-8000-00000000a001";
const hallkeeper: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test",
  role: "hallkeeper", platformRole: "none", venueId: VENUE,
};

/** Ten chairs for a room, asked for by a colleague and nobody's yet. */
function chairs(overrides: Partial<VenueRequest> = {}): VenueRequest {
  return {
    id: "00000000-0000-4000-8000-0000000000c1", venueId: VENUE, bookingId: "00000000-0000-4000-8000-0000000000b1", eventId: null,
    roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall", kind: "chairs", quantity: 10, urgency: "soon", detail: null,
    requestedByUserId: "00000000-0000-4000-8000-0000000000fe", requestedByName: "Morag", requestedByRole: "hallkeeper",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent", outcome: null,
    outcomeNote: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null,
    reopenedAt: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null,
    createdAt: "2026-09-26T10:00:00.000Z", updatedAt: "2026-09-26T10:00:00.000Z", ...overrides,
  };
}

const listeners = new Set<(event: RequestsLiveEvent) => void>();

/** What the provider hands to the page. */
interface Handed {
  readonly status: string;
  readonly asReadAtMs: number | null;
  readonly requests: number;
  readonly notices: readonly ReplayNotice[];
}

/** The step a press sends, as the page has it. */
let move: ReturnType<typeof useSlotRequests>["move"] | null = null;
/** What "Try again" and the board's Refresh press. */
let retry: ReturnType<typeof useSlotRequests>["retry"] | null = null;

function Handing(): ReactElement {
  const api = useSlotRequests();
  move = api.move;
  retry = api.retry;
  const handed: Handed = { status: api.status, asReadAtMs: api.asReadAtMs ?? null, requests: api.requests.length, notices: api.notices ?? [] };
  return <output data-testid="handed">{JSON.stringify(handed)}</output>;
}

function handed(): Handed {
  return JSON.parse(screen.getByTestId("handed").textContent ?? "") as Handed;
}

function renderProvider(): void {
  render(<RequestsProvider><Handing /></RequestsProvider>);
}

/** Time passes, and what it set going settles. */
async function pass(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** The live word that a request changed somewhere in the venue, and the read it asks for. */
async function liveWord(): Promise<void> {
  act(() => {
    for (const listener of [...listeners]) listener({ kind: "request", venueId: VENUE, requestId: chairs().id, bookingId: chairs().bookingId });
  });
  await pass(200);
}

/** Somebody takes the chairs, and the house answers. */
async function take(): Promise<void> {
  act(() => { move?.(chairs(), { to: "accepted" }); });
  await pass(0);
}

/** An answer that comes when the case says so. */
function answerLater(): { readonly promise: Promise<readonly VenueRequest[]>; readonly answer: (list: readonly VenueRequest[]) => Promise<void> } {
  let settle: (list: readonly VenueRequest[]) => void = () => undefined;
  const promise = new Promise<readonly VenueRequest[]>((resolve) => { settle = resolve; });
  return { promise, answer: async (list) => { settle(list); await pass(0); } };
}

beforeEach(() => {
  vi.useFakeTimers();
  // Reset, not clear: an answer queued for one case must never reach the next.
  vi.resetAllMocks();
  queueSeam.reset();
  listeners.clear();
  mocks.list.mockResolvedValue([]);
  mocks.subscribe.mockImplementation((listener: (event: RequestsLiveEvent) => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  mocks.handlers.mockResolvedValue([]);
  useAuthStore.getState().setUser(hallkeeper);
});
afterEach(() => { cleanup(); forgetUnsentWords(); useAuthStore.getState().setUser(null); vi.useRealTimers(); });

describe("the venue's requests when they cannot be read", () => {
  it("reads the requests again every 30 seconds once they could not be read", async () => {
    mocks.list.mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(new Error("Offline")).mockResolvedValue([chairs()]);
    renderProvider();
    await pass(0);
    expect(handed()).toEqual({ status: "error", asReadAtMs: null, requests: 0, notices: [] });
    await pass(29_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    // Tried again and failed again: it says the same all along.
    expect(handed().status).toBe("error");
    await pass(30_000);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });
  });

  it("keeps the list and says from when it is", async () => {
    const first = answerLater();
    mocks.list.mockReturnValueOnce(first.promise);
    const askedAtMs = Date.now();
    renderProvider();
    // The list is as it was when it was asked for, not when its answer came.
    await pass(5_000);
    await first.answer([chairs()]);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });

    await pass(60_000);
    mocks.list.mockRejectedValueOnce(new Error("Offline"));
    await liveWord();
    expect(handed()).toEqual({ status: "error", asReadAtMs: askedAtMs, requests: 1, notices: [] });

    mocks.list.mockResolvedValue([chairs()]);
    await pass(30_000);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });
  });

  it("takes no answer for 25 seconds as a failure, and still takes the answer when it comes", async () => {
    const newest = answerLater();
    mocks.list.mockReturnValueOnce(answerLater().promise).mockReturnValueOnce(newest.promise);
    renderProvider();
    await pass(20_000);
    // A newer question does not give the first one its 25 seconds again.
    await liveWord();
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(handed().status).toBe("loading");
    await pass(5_000);
    expect(handed()).toEqual({ status: "error", asReadAtMs: null, requests: 0, notices: [] });

    await pass(10_000);
    await newest.answer([chairs()]);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });
  });

  it("takes the list on a line where every answer takes longer than the 30 seconds between two questions", async () => {
    const slowly = (list: readonly VenueRequest[]) => (): Promise<readonly VenueRequest[]> =>
      new Promise((resolve) => { setTimeout(() => { resolve(list); }, 35_000); });
    mocks.list.mockRejectedValueOnce(new Error("Offline"))
      .mockImplementationOnce(slowly([chairs()]))
      .mockImplementationOnce(slowly([chairs(), chairs({ id: "00000000-0000-4000-8000-0000000000c2" })]));
    renderProvider();
    await pass(0);
    // Asked again after 30 seconds and after 60; the first of the two is answered at 65.
    await pass(64_000);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(handed()).toMatchObject({ status: "error", requests: 0 });
    await pass(1_000);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });
    // The later one is newer, so it is taken too; and nothing more is asked.
    await pass(30_000);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 2, notices: [] });
    await pass(5 * 60_000);
    expect(mocks.list).toHaveBeenCalledTimes(3);
  });

  it("keeps the newer list when the older of two questions is answered last", async () => {
    const older = answerLater();
    mocks.list.mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce([chairs(), chairs({ id: "00000000-0000-4000-8000-0000000000c2" })]);
    renderProvider();
    // The first failure reaches the page, and only then does the asking again begin.
    await pass(0);
    await pass(60_000);
    expect(handed()).toMatchObject({ status: "ready", requests: 2 });
    await older.answer([chairs()]);
    expect(handed()).toMatchObject({ status: "ready", requests: 2 });
  });

  it("takes no answer to a question asked before the person signed out", async () => {
    const late = answerLater();
    mocks.list.mockReturnValueOnce(late.promise);
    renderProvider();
    await pass(1_000);
    act(() => { useAuthStore.getState().setUser(null); });
    await late.answer([chairs()]);
    expect(handed()).toEqual({ status: "loading", asReadAtMs: null, requests: 0, notices: [] });

    // Signed out, the page is handed nothing whatever was kept. Whoever signs in next is handed what was: no list,
    // until their own question is answered.
    mocks.list.mockReturnValueOnce(answerLater().promise);
    act(() => { useAuthStore.getState().setUser({ ...hallkeeper, id: "00000000-0000-4000-8000-0000000000fd", name: "Graham", email: "graham@example.test" }); });
    await pass(0);
    expect(handed()).toEqual({ status: "loading", asReadAtMs: null, requests: 0, notices: [] });
  });

  it("says nothing of a question that fails once another has been answered, and says it of the next one", async () => {
    const slow = answerLater();
    let fail: () => void = () => undefined;
    const failing = new Promise<readonly VenueRequest[]>((_resolve, reject) => { fail = () => { reject(new Error("Offline")); }; });
    mocks.list.mockRejectedValueOnce(new Error("Offline")).mockReturnValueOnce(slow.promise).mockReturnValueOnce(failing);
    renderProvider();
    await pass(0);
    await pass(60_000);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    await slow.answer([chairs()]);
    expect(handed().status).toBe("ready");
    fail();
    await pass(0);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });

    // Refresh asks a new question of a list that is current.
    mocks.list.mockRejectedValueOnce(new Error("Offline"));
    act(() => { void retry?.(); });
    await pass(0);
    expect(handed()).toMatchObject({ status: "error", requests: 1 });
  });

  it("does not take a list asked for before a press once the house has answered the press", async () => {
    const before = answerLater();
    const after = answerLater();
    const taken = chairs({ state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine", updatedAt: "2026-09-26T10:05:00.000Z" });
    mocks.list.mockResolvedValueOnce([chairs()]).mockRejectedValueOnce(new Error("Offline"))
      .mockReturnValueOnce(before.promise).mockReturnValueOnce(after.promise);
    mocks.move.mockResolvedValue(taken);
    renderProvider();
    await pass(0);
    await liveWord();
    await pass(30_000);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    await take();
    expect(mocks.list).toHaveBeenCalledTimes(4);
    await before.answer([]);
    expect(handed()).toMatchObject({ status: "error", requests: 1 });
    await after.answer([taken]);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });
  });

  it("asks nothing more while the list is current", async () => {
    renderProvider();
    await pass(5 * 60_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(handed().status).toBe("ready");
  });

  it("reads an old list again at once when the house has answered a press on it, and a current one not", async () => {
    const taken = chairs({ state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine", updatedAt: "2026-09-26T10:05:00.000Z" });
    mocks.list.mockResolvedValue([chairs()]);
    mocks.move.mockResolvedValue(taken);
    renderProvider();
    await pass(0);
    await take();
    expect(mocks.list).toHaveBeenCalledTimes(1);

    mocks.list.mockRejectedValueOnce(new Error("Offline"));
    await liveWord();
    expect(handed().status).toBe("error");
    expect(mocks.list).toHaveBeenCalledTimes(2);
    mocks.list.mockResolvedValue([taken]);
    await take();
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1, notices: [] });
    // The list that landed is current again, so the next press asks nothing more.
    await take();
    expect(mocks.list).toHaveBeenCalledTimes(3);
  });

  it("stops when nobody is signed in", async () => {
    mocks.list.mockResolvedValueOnce([chairs()]);
    renderProvider();
    await pass(0);
    mocks.list.mockRejectedValue(new Error("Offline"));
    await liveWord();
    expect(handed()).toMatchObject({ status: "error", requests: 1 });
    expect(handed().asReadAtMs).not.toBeNull();
    const reads = mocks.list.mock.calls.length;

    act(() => { useAuthStore.getState().setUser(null); });
    await pass(60_000);
    expect(mocks.list).toHaveBeenCalledTimes(reads);
    expect(handed()).toEqual({ status: "loading", asReadAtMs: null, requests: 0, notices: [] });

    // Whoever signs in next is told of no list that they never had.
    act(() => { useAuthStore.getState().setUser(hallkeeper); });
    await pass(0);
    expect(mocks.list).toHaveBeenCalledTimes(reads + 1);
    expect(handed()).toEqual({ status: "error", asReadAtMs: null, requests: 0, notices: [] });
  });

  it("does not count a question asked before a sign-in against the one asked after it", async () => {
    mocks.list.mockReturnValue(answerLater().promise);
    renderProvider();
    await pass(20_000);
    act(() => { useAuthStore.getState().setUser(null); });
    await pass(1_000);
    act(() => { useAuthStore.getState().setUser(hallkeeper); });
    await pass(24_000);
    expect(handed().status).toBe("loading");
    await pass(1_000);
    expect(handed().status).toBe("error");
  });
});

describe("a step kept while offline", () => {
  // A hall's Wi-Fi that asks to sign in answers any request with a page of its
  // own, and 200: the house never had the step.
  it.each([
    ["a page that is not JSON", new SyntaxError("Unexpected token '<'")],
    ["JSON that is not the API's answer", new ApiError(200, "Response validation failed", "RESPONSE_VALIDATION_ERROR")],
  ])("keeps a step answered with %s, pressed or replayed, and sends it under the same key", async (_name, answer) => {
    mocks.list.mockResolvedValue([chairs()]);
    mocks.move.mockRejectedValueOnce(answer).mockRejectedValueOnce(answer).mockResolvedValue(chairs({ state: "accepted" }));
    renderProvider();
    await pass(0);
    await take();
    const [kept] = await listPendingEventDayOps();
    expect(kept).toMatchObject({ kind: "request_step", authorUserId: hallkeeper.id });

    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(100);
    expect(mocks.move).toHaveBeenCalledTimes(2);
    expect(await listPendingEventDayOps()).toHaveLength(1);
    expect(handed().notices).toEqual([]);

    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(100);
    expect(await listPendingEventDayOps()).toEqual([]);
    expect(new Set(mocks.move.mock.calls.map((call) => call[2] as string)).size).toBe(1);
  });

  it("keeps the refusal of a step on a request with no booking", async () => {
    const loose = chairs({ bookingId: null });
    mocks.list.mockResolvedValue([loose]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this.", "REQUEST_TAKEN"));
    await enqueueEventDayRequestStep({
      venueId: VENUE, requestId: loose.id, bookingId: null, summary: "Chairs × 10",
      transition: { to: "accepted" }, expectedState: "sent", expectedOwnerUserId: null,
      commandId: "00000000-0000-4000-8000-0000000000d8", authorUserId: hallkeeper.id, authorName: "Elaine",
    });
    renderProvider();
    await pass(100);
    expect(handed().notices).toEqual([{
      id: "00000000-0000-4000-8000-0000000000d8", bookingId: null, requestId: loose.id,
      message: "Your “I’ll do it” on Chairs × 10 was not sent. Graham has this.",
    }]);
    expect(await listPendingEventDayOps()).toEqual([]);
  });
});

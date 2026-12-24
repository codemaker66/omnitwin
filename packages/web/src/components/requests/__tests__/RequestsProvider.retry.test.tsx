import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import type { EventDayOpOutcome, QueuedEventDayOp, RequestStepInput } from "../../../lib/event-day-offline-queue.js";
import type { RequestsLiveEvent } from "../../../lib/requests-live.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { RequestsProvider } from "../RequestsProvider.js";
import { useSlotRequests } from "../requests-context.js";

// The venue's requests when they cannot be read, inside the real provider and
// against a mocked request client. Somebody in a room waits for chairs, so:
//   - a list that could not be read is read again without a press, and says
//     from when it is meanwhile;
//   - a reading that nobody answers is one that failed, and its answer is
//     still taken if it comes;
//   - none of it goes on while the list is current, or once nobody is signed in.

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
}

function Handing(): ReactElement {
  const api = useSlotRequests();
  const handed: Handed = { status: api.status, asReadAtMs: api.asReadAtMs ?? null, requests: api.requests.length };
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
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); vi.useRealTimers(); });

describe("the venue's requests when they cannot be read", () => {
  it("reads the requests again every 30 seconds once they could not be read", async () => {
    mocks.list.mockRejectedValueOnce(new Error("Offline")).mockRejectedValueOnce(new Error("Offline")).mockResolvedValue([chairs()]);
    renderProvider();
    await pass(0);
    expect(handed()).toEqual({ status: "error", asReadAtMs: null, requests: 0 });
    await pass(29_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    // Tried again and failed again: it says the same all along.
    expect(handed().status).toBe("error");
    await pass(30_000);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1 });
  });

  it("keeps the list and says from when it is", async () => {
    const first = answerLater();
    mocks.list.mockReturnValueOnce(first.promise);
    const askedAtMs = Date.now();
    renderProvider();
    // The list is as it was when it was asked for, not when its answer came.
    await pass(5_000);
    await first.answer([chairs()]);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1 });

    await pass(60_000);
    mocks.list.mockRejectedValueOnce(new Error("Offline"));
    await liveWord();
    expect(handed()).toEqual({ status: "error", asReadAtMs: askedAtMs, requests: 1 });

    mocks.list.mockResolvedValue([chairs()]);
    await pass(30_000);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1 });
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
    expect(handed()).toEqual({ status: "error", asReadAtMs: null, requests: 0 });

    await pass(10_000);
    await newest.answer([chairs()]);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    expect(handed()).toEqual({ status: "ready", asReadAtMs: null, requests: 1 });
  });

  it("asks nothing more while the list is current", async () => {
    renderProvider();
    await pass(5 * 60_000);
    expect(mocks.list).toHaveBeenCalledTimes(1);
    expect(handed().status).toBe("ready");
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
    expect(handed()).toEqual({ status: "loading", asReadAtMs: null, requests: 0 });

    // Whoever signs in next is told of no list that they never had.
    act(() => { useAuthStore.getState().setUser(hallkeeper); });
    await pass(0);
    expect(mocks.list).toHaveBeenCalledTimes(reads + 1);
    expect(handed()).toEqual({ status: "error", asReadAtMs: null, requests: 0 });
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

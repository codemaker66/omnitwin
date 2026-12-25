import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import type { EventDayOpOutcome, QueuedEventDayOp, RequestStepInput } from "../../../lib/event-day-offline-queue.js";
import { RETURN_SPREAD_MS } from "../../../lib/when-looked-at.js";
import { nextBackoffMs } from "../../../pages/diary/lib/live-protocol.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { RequestsProvider } from "../RequestsProvider.js";

// The bell of a board in a hidden tab, over the real live channel: the desk
// stands behind somebody's mail when the floor asks for something "now", and a
// line that dropped must be back there as soon as on a page in view.

const mocks = vi.hoisted(() => ({ list: vi.fn(), ring: vi.fn() }));
vi.mock("../../../api/client.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/client.js")>(),
  getAuthToken: () => Promise.resolve("token-1"),
}));
vi.mock("../../../api/requests.js", () => ({
  listVenueRequests: mocks.list, makeVenueRequest: vi.fn(), moveVenueRequest: vi.fn(), listVenueHandlers: vi.fn(),
}));
vi.mock("../../../lib/sound-registry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../lib/sound-registry.js")>(),
  playArrivalChime: mocks.ring,
}));
// The real offline queue over an in-memory store, which stays empty here.
vi.mock("../../../lib/event-day-offline-queue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/event-day-offline-queue.js")>();
  const cache = await import("../../../lib/idb-cache.js");
  const queue = actual.createEventDayQueue(cache.withBackend<QueuedEventDayOp>(cache.memoryBackend()));
  return {
    ...actual,
    enqueueEventDayRequestStep: (step: RequestStepInput) => queue.enqueueRequestStep(step),
    listPendingEventDayOps: () => queue.list(),
    drainEventDayOps: (perform: (op: QueuedEventDayOp) => Promise<EventDayOpOutcome>) => queue.drain(perform),
  };
});

const VENUE = "00000000-0000-4000-8000-00000000a001";

function fromTheFloor(id: string): VenueRequest {
  return {
    id, venueId: VENUE, bookingId: "00000000-0000-4000-8000-0000000000b1", eventId: null,
    roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall",
    kind: "chairs", quantity: 10, urgency: "now", detail: null, requestedByUserId: "00000000-0000-4000-8000-0000000000aa", requestedByName: "Morag",
    requestedByRole: "client", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null,
    state: "sent", outcome: null, outcomeNote: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null,
    underwayAt: null, reopenedAt: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
    resolvedAt: null, createdAt: "2026-09-26T10:00:00.000Z", updatedAt: "2026-09-26T10:00:00.000Z",
  };
}
const KNOWN = fromTheFloor("00000000-0000-4000-8000-0000000000c1");
const NEW = fromTheFloor("00000000-0000-4000-8000-0000000000c2");

class FakeSocket {
  static readonly OPEN = 1;
  static made: FakeSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((frame: { readonly data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { FakeSocket.made.push(this); }
  send(): void { /* what the page says is not looked at here */ }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

function show(state: "visible" | "hidden"): void {
  Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

async function comesUp(index: number): Promise<FakeSocket> {
  const socket = FakeSocket.made[index];
  if (socket === undefined) throw new Error(`no line ${String(index)}`);
  socket.readyState = FakeSocket.OPEN;
  act(() => { socket.onopen?.(); });
  await pass(0);
  act(() => { socket.onmessage?.({ data: JSON.stringify({ type: "hello", venueId: VENUE, presence: [] }) }); });
  // The list waits a moment, so a burst of news is one read.
  await pass(200);
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  FakeSocket.made = [];
  vi.stubGlobal("WebSocket", FakeSocket);
  // The longest wait the spread can add.
  vi.spyOn(Math, "random").mockReturnValue(1);
  mocks.list.mockResolvedValue([KNOWN]);
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test",
    role: "hallkeeper", platformRole: "none", venueId: VENUE,
  });
});

afterEach(() => {
  cleanup();
  show("visible");
  useAuthStore.getState().setUser(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the arrival bell on a hidden board whose line dropped", () => {
  it("rings for a request that came while the line was down, as soon as on a board in view", async () => {
    render(<RequestsProvider><p>The board</p></RequestsProvider>);
    await pass(0);
    const first = await comesUp(0);
    expect(mocks.ring).not.toHaveBeenCalled();

    act(() => { show("hidden"); });
    mocks.list.mockResolvedValue([NEW, KNOWN]);
    act(() => { first.close(); });
    await pass(nextBackoffMs(0) + RETURN_SPREAD_MS.inView);
    expect(FakeSocket.made).toHaveLength(2);
    await comesUp(1);
    expect(mocks.ring).toHaveBeenCalledTimes(1);
  });
});

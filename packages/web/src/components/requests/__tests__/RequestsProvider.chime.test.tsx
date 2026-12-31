import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VenueRequest } from "@omnitwin/types";
import type { EventDayOpOutcome, QueuedEventDayOp, RequestStepInput } from "../../../lib/event-day-offline-queue.js";
import type { RequestsLiveEvent } from "../../../lib/requests-live.js";
import { CHIME_STORAGE_KEY, __resetChimeForTests } from "../../../lib/sound-registry.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { RequestsProvider } from "../RequestsProvider.js";
import { useSlotRequests } from "../requests-context.js";

// The arrival bell on a board that was reloaded, inside the real provider: a
// browser keeps the new page's sound shut until somebody presses something on
// it, and any press on the board will do. Nobody who has the bell off, or who
// is not house staff, pays anything for that.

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
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { ...actual, subscribeRequestsLive: mocks.subscribe };
});

const VENUE = "00000000-0000-4000-8000-00000000a001";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const hallkeeper: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test",
  role: "hallkeeper", platformRole: "none", venueId: VENUE,
};
const client: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000aa", name: "Morag", email: "morag@example.test",
  role: "client", platformRole: "none", venueId: VENUE,
};

/** A request from the client that nobody at the venue has taken. */
function unowned(id: string): VenueRequest {
  return {
    id, venueId: VENUE, bookingId: BOOKING, eventId: null, roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall",
    kind: "chairs", quantity: 10, urgency: "soon", detail: null, requestedByUserId: client.id, requestedByName: "Morag",
    requestedByRole: "client", audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null,
    state: "sent", outcome: null, outcomeNote: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null,
    underwayAt: null, reopenedAt: null, escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null,
    resolvedAt: null, createdAt: "2026-09-26T10:00:00.000Z", updatedAt: "2026-09-26T10:00:00.000Z",
  };
}
const KNOWN = unowned("00000000-0000-4000-8000-0000000000c1");
const NEW = unowned("00000000-0000-4000-8000-0000000000c2");

/** The new page's sound: shut, until a resume that the case lets through. */
class PageSound {
  static made: PageSound[] = [];
  static started = 0;
  readonly currentTime = 0;
  readonly destination = {};
  state = "suspended";
  readonly asks: (() => void)[] = [];
  constructor() { PageSound.made.push(this); }
  resume(): Promise<void> {
    return new Promise((allow) => { this.asks.push(allow); });
  }
  createGain() {
    return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
  createOscillator() {
    return { type: "sine", frequency: { setValueAtTime() {} }, connect() {}, start() { PageSound.started += 1; }, stop() {} };
  }
  async letItSound(): Promise<void> {
    this.state = "running";
    for (const allow of this.asks.splice(0)) allow();
    await new Promise((settle) => { setTimeout(settle, 0); });
  }
}

const PRESSES = ["pointerdown", "pointerup", "touchend", "keydown"] as const;

function pressEveryWay(): void {
  for (const press of PRESSES) fireEvent(window, new Event(press));
}

/** The live channel: whoever on the page listens to it now. */
const channel = new Set<(event: RequestsLiveEvent) => void>();
async function hearOfARequest(): Promise<void> {
  await act(async () => {
    for (const listener of [...channel]) listener({ kind: "request", venueId: VENUE, requestId: NEW.id, bookingId: BOOKING });
    // The list waits a moment, so a burst of events is one read.
    await new Promise((settle) => { setTimeout(settle, 160); });
  });
}

function Board(): ReactElement {
  const { requests } = useSlotRequests();
  return (
    <>
      <p>{String(requests.length)} open</p>
      <button type="button">Next day</button>
    </>
  );
}

function openTheBoard(): { readonly leave: () => void } {
  const { unmount } = render(<RequestsProvider><Board /></RequestsProvider>);
  return { leave: unmount };
}

beforeEach(() => {
  vi.resetAllMocks();
  channel.clear();
  mocks.list.mockResolvedValueOnce([KNOWN]).mockResolvedValue([NEW, KNOWN]);
  mocks.handlers.mockResolvedValue([]);
  mocks.subscribe.mockImplementation((listener: (event: RequestsLiveEvent) => void) => {
    channel.add(listener);
    return () => { channel.delete(listener); };
  });
  PageSound.made = [];
  PageSound.started = 0;
  vi.stubGlobal("AudioContext", PageSound);
  __resetChimeForTests();
  // Turned on before the page was reloaded.
  localStorage.setItem(CHIME_STORAGE_KEY, "true");
  useAuthStore.getState().setUser(hallkeeper);
});

afterEach(() => {
  cleanup();
  useAuthStore.getState().setUser(null);
  vi.unstubAllGlobals();
  localStorage.clear();
  __resetChimeForTests();
});

describe("the arrival bell on a board that was reloaded", () => {
  it("chimes for a request that arrives after a reload, once somebody has pressed anything on the page", async () => {
    openTheBoard();
    await screen.findByText("1 open");
    expect(PageSound.made).toHaveLength(0);
    fireEvent.pointerUp(window);
    expect(PageSound.made).toHaveLength(1);
    expect(PageSound.made[0]?.asks).toHaveLength(1);
    await PageSound.made[0]?.letItSound();
    expect(PageSound.started).toBe(0);
    await hearOfARequest();
    await screen.findByText("2 open");
    expect(PageSound.started).toBe(2);
  });

  it.each(PRESSES)("takes a %s for a press, even one that a control keeps to itself", async (press) => {
    openTheBoard();
    await screen.findByText("1 open");
    const control = screen.getByRole("button", { name: "Next day" });
    control.addEventListener(press, (event) => { event.stopPropagation(); });
    fireEvent(control, new Event(press, { bubbles: true }));
    expect(PageSound.made).toHaveLength(1);
    expect(PageSound.made[0]?.asks).toHaveLength(1);
  });

  it("makes no sound machinery while the chime is off", async () => {
    localStorage.setItem(CHIME_STORAGE_KEY, "false");
    openTheBoard();
    await screen.findByText("1 open");
    pressEveryWay();
    await hearOfARequest();
    await screen.findByText("2 open");
    pressEveryWay();
    expect(PageSound.made).toHaveLength(0);
  });

  it("does nothing for a guest", () => {
    useAuthStore.getState().setUser(client);
    openTheBoard();
    pressEveryWay();
    expect(PageSound.made).toHaveLength(0);
  });

  it("lets go of the page when it is left", async () => {
    const board = openTheBoard();
    await screen.findByText("1 open");
    board.leave();
    pressEveryWay();
    expect(PageSound.made).toHaveLength(0);
  });

  it("lets go of the page when the person signs out", async () => {
    openTheBoard();
    await screen.findByText("1 open");
    act(() => { useAuthStore.getState().setUser(null); });
    pressEveryWay();
    expect(PageSound.made).toHaveLength(0);
  });
});

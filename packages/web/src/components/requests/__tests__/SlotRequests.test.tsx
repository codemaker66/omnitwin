import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreateVenueRequest, Message, RequestTransition, VenueRequest } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import {
  enqueueEventDayRequestStep,
  listPendingEventDayOps,
  type EventDayOpOutcome,
  type QueuedEventDayOp,
  type RequestStepInput,
} from "../../../lib/event-day-offline-queue.js";
import type { RequestsLiveEvent } from "../../../lib/requests-live.js";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { ToastContainer } from "../../shared/ToastContainer.js";
import { RequestsProvider } from "../RequestsProvider.js";
import { SlotRequests } from "../SlotRequests.js";
import { ASK_NOT_CONFIRMED, useSlotRequests } from "../requests-context.js";
import { __resetRequestsOnTheirWayForTests } from "../requests-on-their-way.js";

// The request slab on a Day Board slot, inside the real provider, against a
// mocked request client. What it promises the person holding the phone:
//   - "Send it" either makes the request or says, in that composer, why not,
//     keeping what was chosen and typed so it can be sent again;
//   - sending again after a failure replays the same request (same key), so
//     a lost answer never becomes two requests;
//   - a failure is said where it happened, and nowhere else on the board.

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  make: vi.fn(),
  move: vi.fn(),
  subscribe: vi.fn(),
  handlers: vi.fn(),
  clients: vi.fn(),
  threads: vi.fn(),
  messages: vi.fn(),
  openThread: vi.fn(),
  sendMessage: vi.fn(),
  markReceipt: vi.fn(),
}));
vi.mock("../../../api/requests.js", () => ({
  listVenueRequests: mocks.list,
  makeVenueRequest: mocks.make,
  moveVenueRequest: mocks.move,
  listVenueHandlers: mocks.handlers,
  listBookingClients: mocks.clients,
}));
// The slot's conversation (goal 19 S4) sits in the same region; here it is
// quiet so the slab's own promises are what is proved.
vi.mock("../../../api/conversations.js", () => ({
  listThreads: mocks.threads,
  listMessages: mocks.messages,
  openThread: mocks.openThread,
  sendMessage: mocks.sendMessage,
  markReceipt: mocks.markReceipt,
}));
// L9: the real offline queue (its ordering, keys and acks), over an
// in-memory store that each case starts empty.
const queueSeam = vi.hoisted(() => ({ reset: (): void => undefined, forgets: (): void => undefined, full: false }));
vi.mock("../../../lib/event-day-offline-queue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../lib/event-day-offline-queue.js")>();
  const cache = await import("../../../lib/idb-cache.js");
  const fresh = (durable = true) => actual.createEventDayQueue(cache.withBackend<QueuedEventDayOp>(cache.memoryBackend(), durable));
  let queue = fresh();
  queueSeam.reset = () => { queue = fresh(); };
  queueSeam.forgets = () => { queue = fresh(false); };
  return {
    ...actual,
    enqueueEventDayRequestStep: (step: RequestStepInput) => (
      queueSeam.full ? Promise.reject(new Error("This device has no room left.")) : queue.enqueueRequestStep(step)
    ),
    listPendingEventDayOps: () => queue.list(),
    drainEventDayOps: (perform: (op: QueuedEventDayOp) => Promise<EventDayOpOutcome>) => queue.drain(perform),
  };
});
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  // The conversation hook reads the cursor from the same module: keep the
  // real exports and replace only the subscription.
  return { ...actual, subscribeRequestsLive: mocks.subscribe };
});

const VENUE = "00000000-0000-4000-8000-00000000a001";
const GRAND_HALL = { bookingId: "00000000-0000-4000-8000-0000000000b1", roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall" };
const SALOON = { bookingId: "00000000-0000-4000-8000-0000000000b2", roomId: "00000000-0000-4000-8000-0000000000a2", roomName: "Saloon" };

const hallkeeper: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test",
  role: "hallkeeper", platformRole: "none", venueId: VENUE,
};

function venueRequest(overrides: Partial<VenueRequest> & Pick<VenueRequest, "id" | "bookingId">): VenueRequest {
  return {
    venueId: VENUE,
    eventId: null,
    roomId: GRAND_HALL.roomId,
    roomName: "Grand Hall",
    kind: "refreshments",
    quantity: null,
    urgency: "soon",
    detail: null,
    requestedByUserId: hallkeeper.id,
    requestedByName: "Elaine",
    requestedByRole: "hallkeeper",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"],
    ownerUserId: null,
    ownerName: null,
    state: "sent",
    outcome: null,
    outcomeNote: null,
    threadId: null,
    handoverToUserId: null,
    handoverToName: null,
    handedOverAt: null,
    underwayAt: null,
    reopenedAt: null,
    escalationDueAt: null,
    escalatedAt: null,
    acknowledgedAt: null,
    acceptedAt: null,
    resolvedAt: null,
    createdAt: "2026-09-26T10:00:00.000Z",
    updatedAt: "2026-09-26T10:00:00.000Z",
    ...overrides,
  };
}

function madeFrom(input: CreateVenueRequest, id: string): VenueRequest {
  return venueRequest({
    id,
    bookingId: input.bookingId ?? null,
    roomId: input.roomId,
    roomName: input.roomId === SALOON.roomId ? SALOON.roomName : GRAND_HALL.roomName,
    kind: input.kind,
    urgency: input.urgency,
    quantity: input.quantity ?? null,
    detail: input.detail ?? null,
    createdAt: new Date().toISOString(),
    ...(input.forClientUserId === undefined || input.forClientUserId === null
      ? {}
      : { requestedByUserId: input.forClientUserId, requestedByName: "Ada Example", requestedByRole: "client" }),
  });
}

function slot(room: typeof GRAND_HALL, eventId: string | null = null): ReactElement {
  return (
    <SlotRequests
      bookingId={room.bookingId}
      eventId={eventId}
      roomId={room.roomId}
      roomName={room.roomName}
      startsAtMs={Date.parse("2026-09-26T09:00:00.000Z")}
      endsAtMs={Date.parse("2026-09-26T23:00:00.000Z")}
    />
  );
}

function renderBoard(): void {
  render(
    <RequestsProvider>
      {slot(GRAND_HALL)}
      {slot(SALOON)}
    </RequestsProvider>,
  );
}

/** A board whose slot closes and opens, and that says what could not be sent while it is closed. */
function BoardWithOneSlot(): ReactElement {
  const [open, setOpen] = useState(true);
  const { notices = [] } = useSlotRequests();
  return (
    <>
      <button type="button" onClick={() => { setOpen((was) => !was); }}>The slot</button>
      {open ? slot(GRAND_HALL) : notices.map((notice) => <p key={notice.id}>{notice.message}</p>)}
    </>
  );
}

function region(room: typeof GRAND_HALL): HTMLElement {
  return screen.getByRole("region", { name: `Requests for ${room.roomName}` });
}

/** Under a field whose words no client reads. */
const TEAM_READS = "Only the venue’s team and Venviewer’s administrators read this.";

/** What the client throws when the connection drops before an answer. */
function lostAnswer(): ApiError {
  return new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
}

async function openComposer(room: typeof GRAND_HALL): Promise<HTMLElement> {
  const place = await screen.findByRole("region", { name: `Requests for ${room.roomName}` });
  fireEvent.click(within(place).getByRole("button", { name: "Ask for something" }));
  return place;
}

function sentKey(call: number): string {
  const input = mocks.make.mock.calls[call]?.[1] as CreateVenueRequest | undefined;
  if (input === undefined) throw new Error(`No request was made on call ${String(call)}`);
  return input.idempotencyKey;
}

beforeEach(() => {
  // Reset, not clear: an answer queued for one case must never reach the next.
  vi.resetAllMocks();
  queueSeam.reset();
  queueSeam.full = false;
  mocks.list.mockResolvedValue([]);
  mocks.subscribe.mockReturnValue(() => undefined);
  mocks.handlers.mockResolvedValue([]);
  mocks.clients.mockResolvedValue([]);
  mocks.threads.mockResolvedValue([]);
  mocks.messages.mockResolvedValue({ thread: null, messages: [], cursor: 0, serverNowMs: Date.now() });
  useAuthStore.getState().setUser(hallkeeper);
});
afterEach(() => { cleanup(); forgetUnsentWords(); __resetRequestsOnTheirWayForTests(); useAuthStore.getState().setUser(null); __resetClockForTests(); });

const FIONA = { id: "00000000-0000-4000-8000-0000000000f1", name: "Fiona", role: "staff" as const };
const GRAHAM_BOOKING = GRAND_HALL.bookingId;
const GRAHAM = { id: "00000000-0000-4000-8000-0000000000f2", name: "Graham", role: "hallkeeper" as const };

// Goal 19 S4: the longer ladder from the slab — hand over to a named
// colleague, finish another way with a note, and a handover that is only for
// the person it was handed to.
describe("handing over and finishing another way", () => {
  it("hands a request over to a named colleague, never to yourself", async () => {
    const owned = venueRequest({
      id: "00000000-0000-4000-8000-0000000000e3", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10,
      state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine", acceptedAt: "2026-09-26T10:01:00.000Z",
    });
    mocks.list.mockResolvedValue([owned]);
    mocks.handlers.mockResolvedValue([{ id: hallkeeper.id, name: "Elaine", role: "hallkeeper" }, FIONA, GRAHAM]);
    mocks.move.mockResolvedValueOnce({ ...owned, state: "handed-over", handoverToUserId: FIONA.id, handoverToName: "Fiona", handedOverAt: "2026-09-26T10:05:00.000Z" });
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "Hand over" }));
    const picker = await within(hall).findByLabelText("Hand to");
    const names = Array.from((picker as HTMLSelectElement).options).map((option) => option.textContent);
    expect(names).toEqual(["Choose a colleague", "Fiona", "Graham"]);
    expect(within(hall).getByRole("button", { name: "Hand it over" })).toHaveProperty("disabled", true);

    fireEvent.change(picker, { target: { value: FIONA.id } });
    fireEvent.click(within(hall).getByRole("button", { name: "Hand it over" }));
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledWith(owned.id, { to: "handed-over", toUserId: FIONA.id, expectedOwnerUserId: hallkeeper.id }, expect.any(String)); });
    expect(await within(hall).findByText("This is being handed to Fiona. It stays yours until they take it.")).toBeTruthy();
  });

  it("finishes a request another way, with the words the client will read, and never without them", async () => {
    const owned = venueRequest({
      id: "00000000-0000-4000-8000-0000000000e4", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10,
      state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine",
      requestedByUserId: "00000000-0000-4000-8000-0000000000fd", requestedByName: "Ada Example", requestedByRole: "client",
    });
    mocks.list.mockResolvedValue([owned]);
    mocks.move.mockResolvedValueOnce({ ...owned, state: "resolved", outcome: "substituted", outcomeNote: "Benches instead." });
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const another = await within(hall).findByRole("button", { name: "Done another way" });
    fireEvent.click(another);
    expect(within(hall).getByRole("alert").textContent).toBe("Write what was done instead, then press “Done another way”.");
    const reply = within(hall).getByLabelText("Reply to the client");
    expect(document.activeElement).toBe(reply);
    expect(mocks.move).not.toHaveBeenCalled();
    fireEvent.change(reply, { target: { value: "Benches instead." } });
    expect(within(hall).queryByRole("alert")).toBeNull();
    fireEvent.click(another);
    await waitFor(() => {
      expect(mocks.move).toHaveBeenCalledWith(owned.id, { to: "resolved", outcome: "substituted", note: "Benches instead.", expectedOwnerUserId: hallkeeper.id }, expect.any(String));
    });
  });

  it("offers I’ll do it on a handover only to the person it was handed to", async () => {
    const toMe = venueRequest({
      id: "00000000-0000-4000-8000-0000000000e5", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 4,
      state: "handed-over", ownerUserId: FIONA.id, ownerName: "Fiona", handoverToUserId: hallkeeper.id, handoverToName: "Elaine",
    });
    const toGraham = venueRequest({
      id: "00000000-0000-4000-8000-0000000000e6", bookingId: SALOON.bookingId, roomId: SALOON.roomId, roomName: "Saloon", kind: "av",
      state: "handed-over", ownerUserId: FIONA.id, ownerName: "Fiona", handoverToUserId: GRAHAM.id, handoverToName: "Graham",
      createdAt: "2026-09-26T09:30:00.000Z",
    });
    mocks.list.mockResolvedValue([toMe, toGraham]);
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(await within(hall).findByText("Fiona handed this to you.")).toBeTruthy();
    expect(within(hall).getByRole("button", { name: "I’ll do it" })).toBeTruthy();

    const saloon = screen.getByRole("region", { name: "Requests for Saloon" });
    expect(await within(saloon).findByText("Fiona is handing this to Graham.")).toBeTruthy();
    expect(within(saloon).queryByRole("button", { name: "I’ll do it" })).toBeNull();
    // Nobody else starts or hands over what they do not own.
    expect(within(saloon).queryByRole("button", { name: "On it" })).toBeNull();
    expect(within(saloon).queryByRole("button", { name: "Hand over" })).toBeNull();
  });

  it("lets the person who handed it on take it back when their relief never came, and says that it is still theirs", async () => {
    const mine = venueRequest({
      id: "00000000-0000-4000-8000-0000000000e7", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 4,
      state: "handed-over", ownerUserId: hallkeeper.id, ownerName: "Elaine", handoverToUserId: GRAHAM.id, handoverToName: "Graham",
      handedOverAt: "2026-09-26T10:05:00.000Z",
    });
    mocks.list.mockResolvedValue([mine]);
    mocks.move.mockResolvedValueOnce({ ...mine, state: "accepted", handoverToUserId: null, handoverToName: null, updatedAt: "2026-09-26T10:20:00.000Z" });
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(await within(hall).findByText("This is being handed to Graham. It stays yours until they take it.")).toBeTruthy();
    fireEvent.click(within(hall).getByRole("button", { name: "I’ll do it" }));
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledWith(mine.id, { to: "accepted", expectedOwnerUserId: hallkeeper.id }, expect.any(String)); });
    await waitFor(() => { expect(within(hall).queryByText(/handing this to Graham/u)).toBeNull(); });
    expect(within(hall).getByRole("button", { name: "On it" })).toBeTruthy();
  });
});

// A press is judged against the card it was made on. The server refuses a
// step for a request that has changed hands or been opened again since.
describe("what a press says of the card it was made on", () => {
  const ROUND = "2026-09-26T11:00:00.000Z";
  const chairs = (overrides: Partial<VenueRequest> = {}): VenueRequest => venueRequest({
    id: "00000000-0000-4000-8000-0000000000c1", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10, ...overrides,
  });

  it("names the owner and the round the card showed, never the state, so Done closes nothing a colleague has taken since", async () => {
    const open = chairs({ roundStartedAt: ROUND, reopenedAt: ROUND, state: "reopened" });
    mocks.list.mockResolvedValue([open]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT"));
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const done = await within(hall).findByRole("button", { name: "Done" });
    mocks.list.mockResolvedValue([{ ...open, state: "accepted", ownerUserId: GRAHAM.id, ownerName: "Graham", updatedAt: "2026-09-26T11:02:00.000Z" }]);
    fireEvent.click(done);

    expect((await within(hall).findByRole("alert")).querySelector("p")?.textContent).toBe("Your “Done” on Chairs × 10 was not sent. Graham has this now.");
    expect(mocks.move.mock.calls[0]?.[1]).toEqual({ to: "resolved", outcome: "done", expectedOwnerUserId: null, expectedRoundStartedAt: ROUND });
    // The card is still there, as it stands now.
    await waitFor(() => { expect(within(hall).getByText(/· Graham$/u)).toBeTruthy(); });
  });

  it("names no round to a server that says none, which would refuse the whole step", async () => {
    mocks.list.mockResolvedValue([chairs()]);
    mocks.move.mockResolvedValueOnce(chairs({ state: "acknowledged" }));
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "Seen" }));
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(1); });
    expect(Object.keys(mocks.move.mock.calls[0]?.[1] as object).sort()).toEqual(["expectedOwnerUserId", "to"]);
  });

  it("keeps the round with a step pressed out of signal, and sends it with that press", async () => {
    const open = chairs({ roundStartedAt: ROUND, reopenedAt: ROUND, state: "reopened" });
    mocks.list.mockResolvedValue([open]);
    mocks.move.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "I’ll do it" }));
    await within(hall).findByText("Waiting to send: I’ll do it");
    expect((await listPendingEventDayOps())[0]).toMatchObject({ expectedState: "reopened", expectedOwnerUserId: null, expectedRoundStartedAt: ROUND });
    mocks.move.mockResolvedValueOnce({ ...open, state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine" });
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(2); });
    expect(mocks.move.mock.calls[1]?.[1]).toEqual({ to: "accepted", expectedState: "reopened", expectedOwnerUserId: null, expectedRoundStartedAt: ROUND });
  });
});

/** A list or an answer that lands when the case says so. */
interface Held<T> {
  readonly promise: Promise<T>;
  readonly land: (value: T) => Promise<void>;
}
function held<T>(): Held<T> {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => { settle = resolve; });
  return { promise, land: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); } };
}

/** What the live channel tells every surface that listens. */
async function hear(event: RequestsLiveEvent): Promise<void> {
  await act(async () => {
    for (const call of mocks.subscribe.mock.calls) {
      const listener = call[0] as (heard: RequestsLiveEvent) => void;
      listener(event);
    }
    // The list waits a moment, so a burst of events is one read.
    await new Promise((settle) => { setTimeout(settle, 160); });
  });
}
const CHANGED: RequestsLiveEvent = { kind: "request", venueId: VENUE, requestId: "any", bookingId: GRAND_HALL.bookingId };

// Two answers may cross on the way. The one that knows more stands, and where
// that cannot be told the list is read again.
describe("answers that arrive out of order", () => {
  const chairs = (overrides: Partial<VenueRequest> = {}): VenueRequest => venueRequest({
    id: "00000000-0000-4000-8000-0000000000c1", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10,
    state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine", ...overrides,
  });
  const tables = venueRequest({ id: "00000000-0000-4000-8000-0000000000c2", bookingId: GRAND_HALL.bookingId, kind: "tables", quantity: 2, createdAt: "2026-09-26T09:30:00.000Z" });

  it("does not put a finished request back from a list asked for before it was finished", async () => {
    mocks.list.mockResolvedValueOnce([chairs(), tables]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    await within(hall).findByText(/Chairs × 10/u);
    const late = held<readonly VenueRequest[]>();
    mocks.list.mockReturnValueOnce(late.promise).mockResolvedValue([tables]);
    await hear(CHANGED);
    expect(mocks.list).toHaveBeenCalledTimes(2);

    mocks.move.mockResolvedValueOnce(chairs({ state: "resolved", outcome: "done", updatedAt: "2026-09-26T10:30:00.000Z" }));
    const card = within(hall).getAllByRole("listitem").find((item) => item.textContent?.includes("Chairs × 10") === true);
    if (card === undefined) throw new Error("The chairs should be on the slab");
    fireEvent.click(within(card).getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(within(hall).queryByText(/Chairs × 10/u)).toBeNull(); });

    await late.land([chairs(), tables]);
    expect(within(hall).queryByText(/Chairs × 10/u)).toBeNull();
    expect(within(hall).getByText(/Tables × 2/u)).toBeTruthy();
    // The list that was dropped is asked for again: something else may be new in it.
    expect(mocks.list).toHaveBeenCalledTimes(3);
  });

  it("keeps a request just made when a list asked for before it lands after it", async () => {
    mocks.list.mockResolvedValueOnce([tables]);
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    const late = held<readonly VenueRequest[]>();
    const made = venueRequest({ id: "00000000-0000-4000-8000-0000000000d1", bookingId: GRAND_HALL.bookingId, detail: "Two jugs of water" });
    mocks.list.mockReturnValueOnce(late.promise).mockResolvedValue([made, tables]);
    await hear(CHANGED);
    mocks.make.mockResolvedValueOnce(made);
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    await within(hall).findByText("Two jugs of water");
    await late.land([tables]);
    expect(within(hall).getByText("Two jugs of water")).toBeTruthy();
  });

  it("shows a request just made though a list without it landed while its answer was on its way", async () => {
    mocks.list.mockResolvedValue([tables]);
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    const answer = held<VenueRequest>();
    mocks.make.mockReturnValueOnce(answer.promise);
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    await hear(CHANGED);
    expect(mocks.list).toHaveBeenCalledTimes(2);
    // It is not in that list for being made after it was read, not for being finished; and the read that would tell is lost.
    mocks.list.mockRejectedValue(new Error("Network error — check your connection"));
    await answer.land(venueRequest({ id: "00000000-0000-4000-8000-0000000000d3", bookingId: GRAND_HALL.bookingId, detail: "Two jugs of water" }));
    expect(within(hall).getByText("Two jugs of water")).toBeTruthy();
  });

  it("leaves a colleague's later step on the card when this press's own answer comes after it", async () => {
    const sent = chairs({ state: "sent", ownerUserId: null, ownerName: null });
    mocks.list.mockResolvedValueOnce([sent]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const answer = held<VenueRequest>();
    mocks.move.mockReturnValueOnce(answer.promise);
    fireEvent.click(await within(hall).findByRole("button", { name: "Seen" }));
    mocks.list.mockResolvedValue([{ ...sent, state: "accepted", ownerUserId: GRAHAM.id, ownerName: "Graham", updatedAt: "2026-09-26T10:03:00.000Z" }]);
    await hear(CHANGED);
    // The read that would tell is itself lost: nothing but the rule stands between.
    mocks.list.mockRejectedValue(new Error("Network error — check your connection"));
    await answer.land({ ...sent, state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" });
    expect(within(hall).getByText(/· Graham$/u)).toBeTruthy();
    expect(within(hall).queryByRole("button", { name: "I’ll do it" })).toBeNull();
  });

  it("does not bring back a request a colleague finished while this press's answer was on its way", async () => {
    const sent = chairs({ state: "sent", ownerUserId: null, ownerName: null });
    mocks.list.mockResolvedValueOnce([sent, tables]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    await within(hall).findByText(/Chairs × 10/u);
    const card = within(hall).getAllByRole("listitem").find((item) => item.textContent?.includes("Chairs × 10") === true);
    if (card === undefined) throw new Error("The chairs should be on the slab");
    const answer = held<VenueRequest>();
    mocks.move.mockReturnValueOnce(answer.promise);
    fireEvent.click(within(card).getByRole("button", { name: "Seen" }));
    mocks.list.mockResolvedValue([tables]);
    await hear(CHANGED);
    // The read that would tell is itself lost: nothing but the rule stands between.
    mocks.list.mockRejectedValue(new Error("Network error — check your connection"));
    await answer.land({ ...sent, state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" });
    expect(within(hall).queryByText(/Chairs × 10/u)).toBeNull();
  });

  it("reads the list again when the channel says that it is open: a request made before that was not heard", async () => {
    mocks.list.mockResolvedValueOnce([]).mockResolvedValue([tables]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(within(hall).queryByText(/Tables × 2/u)).toBeNull();
    await hear({ kind: "connection", connected: true });
    await hear({ kind: "reconnected" });
    expect(await within(hall).findByText(/Tables × 2/u)).toBeTruthy();
  });
});

describe("whether the list can be behind what was asked", () => {
  function Line(): ReactElement {
    const { lineDown, asReadAtMs } = useSlotRequests();
    return <output>{lineDown === true ? `behind, ${(asReadAtMs ?? null) === null ? "from nobody knows when" : "as read before"}` : "as it is"}</output>;
  }
  const said = (): string | null => screen.getByRole("status").textContent;
  const showLine = async (): Promise<void> => {
    render(<RequestsProvider><Line /></RequestsProvider>);
    await hear({ kind: "connection", connected: true });
    await hear({ kind: "reconnected" });
  };

  it("may be from the moment its line is down until the list is read again on the next one", async () => {
    mocks.list.mockResolvedValue([]);
    await showLine();
    expect(said()).toBe("as it is");
    await hear({ kind: "connection", connected: false });
    expect(said()).toBe("behind, as read before");
    // A list read while the line is down is right for that moment and no longer.
    await hear(CHANGED);
    expect(mocks.list).toHaveBeenCalledTimes(3);
    expect(said()).toBe("behind, as read before");

    // The line is up, and what was asked meanwhile is still on its way.
    const answer = held<readonly VenueRequest[]>();
    mocks.list.mockReturnValueOnce(answer.promise);
    await hear({ kind: "connection", connected: true });
    await hear({ kind: "reconnected" });
    expect(said()).toBe("behind, as read before");
    await answer.land([]);
    expect(said()).toBe("as it is");
  });

  it("says no more of the line once that reading has failed: the list says that itself", async () => {
    mocks.list.mockResolvedValue([]);
    await showLine();
    await hear({ kind: "connection", connected: false });
    mocks.list.mockRejectedValue(new Error("Network error — check your connection"));
    await hear({ kind: "connection", connected: true });
    await hear({ kind: "reconnected" });
    expect(said()).toBe("as it is");
  });
});

describe("how long ago, by the venue's clock", () => {
  it("counts from the venue's own time on a tablet whose clock is an hour slow, and at once when the venue's time is first heard", async () => {
    const venueNow = Date.now() + 3_600_000;
    mocks.list.mockResolvedValue([venueRequest({
      id: "00000000-0000-4000-8000-0000000000c3", bookingId: GRAND_HALL.bookingId, createdAt: new Date(venueNow - 40 * 60_000).toISOString(),
    })]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(await within(hall).findByText(/just now/u)).toBeTruthy();
    act(() => { observeServerNow(venueNow); });
    expect(await within(hall).findByText(/40 minutes ago/u)).toBeTruthy();
  });

  it("keeps the mark of a request wanted now until somebody has taken it, seen or not", async () => {
    const wanted = venueRequest({ id: "00000000-0000-4000-8000-0000000000c4", bookingId: GRAND_HALL.bookingId, urgency: "now", state: "acknowledged" });
    const taken = venueRequest({
      id: "00000000-0000-4000-8000-0000000000c5", bookingId: SALOON.bookingId, urgency: "now", state: "accepted", ownerUserId: GRAHAM.id, ownerName: "Graham",
    });
    mocks.list.mockResolvedValue([wanted, taken]);
    renderBoard();
    await screen.findAllByText(/Refreshments/u);
    expect(region(GRAND_HALL).querySelector(".vv-request-urgent")?.textContent).toBe("Now");
    expect(region(GRAND_HALL).querySelector(".vv-requests-summary")?.textContent).toBe("One request waiting");
    expect(region(SALOON).querySelector(".vv-request-urgent")).toBeNull();
  });
});

// Most presses here take their own button away. The keyboard stays with the
// request, and never goes back to the top of the board.
describe("the keyboard on the slab", () => {
  const chairs = venueRequest({ id: "00000000-0000-4000-8000-0000000000c1", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10 });
  const what = (hall: HTMLElement): HTMLElement => {
    const line = hall.querySelector<HTMLElement>(".vv-request-what");
    if (line === null) throw new Error("The request says what was asked for");
    return line;
  };

  it("stays on the request while a step is sent and once it lands", async () => {
    mocks.list.mockResolvedValue([chairs]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const answer = held<VenueRequest>();
    mocks.move.mockReturnValueOnce(answer.promise);
    const seen = await within(hall).findByRole("button", { name: "Seen" });
    seen.focus();
    fireEvent.click(seen);
    expect(within(hall).getByText("Sending…")).toBeTruthy();
    expect(document.activeElement).toBe(what(hall));
    await answer.land({ ...chairs, state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" });
    // On the request, not on "Done" below it: a second press of the same key finishes nothing.
    expect(within(hall).getByRole("button", { name: "Done" })).toBeTruthy();
    expect(document.activeElement).toBe(what(hall));
  });

  it("goes to where the next ask begins when a finished request takes its card away, and over the composer and back", async () => {
    mocks.list.mockResolvedValue([chairs]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    mocks.move.mockResolvedValueOnce({ ...chairs, state: "resolved", outcome: "done", updatedAt: "2026-09-26T10:02:00.000Z" });
    const done = await within(hall).findByRole("button", { name: "Done" });
    done.focus();
    fireEvent.click(done);
    await waitFor(() => { expect(hall.querySelector(".vv-request")).toBeNull(); });
    const ask = within(hall).getByRole("button", { name: "Ask for something" });
    expect(document.activeElement).toBe(ask);

    fireEvent.click(ask);
    const composer = hall.querySelector(".vv-request-composer");
    expect(composer?.contains(document.activeElement)).toBe(true);
    const notNow = within(hall).getByRole("button", { name: "Not now" });
    notNow.focus();
    fireEvent.click(notNow);
    expect(document.activeElement).toBe(within(hall).getByRole("button", { name: "Ask for something" }));
  });

  it("is never taken from somewhere else by a change on the slab", async () => {
    mocks.list.mockResolvedValue([chairs]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    await within(hall).findByRole("button", { name: "Seen" });
    const elsewhere = within(region(SALOON)).getByRole("button", { name: "Ask for something" });
    elsewhere.focus();
    mocks.list.mockResolvedValue([]);
    await hear(CHANGED);
    await waitFor(() => { expect(hall.querySelector(".vv-request")).toBeNull(); });
    expect(document.activeElement).toBe(elsewhere);
    // Nor when it was on nothing at all.
    elsewhere.blur();
    mocks.list.mockResolvedValue([chairs]);
    await hear(CHANGED);
    await within(hall).findByRole("button", { name: "Seen" });
    expect(document.activeElement).toBe(document.body);
  });
});

describe("asking for something from a Day Board slot", () => {
  it("keeps a failed ask open, says why there, and sends it again as the same request", async () => {
    mocks.make
      .mockRejectedValueOnce(lostAnswer())
      .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) =>
        Promise.resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000d1")));
    renderBoard();
    const hall = await openComposer(GRAND_HALL);

    // The composer's own field: the slot's conversation (goal 19 S4) keeps a
    // textbox of its own in the same region.
    fireEvent.change(within(hall).getByRole("textbox", { name: "Anything to add" }), { target: { value: "Two jugs of water" } });
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));

    const alert = await within(hall).findByRole("alert");
    expect(alert.textContent).toBe(ASK_NOT_CONFIRMED);
    // Still open, still holding what was typed: nothing to write twice.
    expect(within(hall).getByRole("textbox", { name: "Anything to add" })).toHaveProperty("value", "Two jugs of water");

    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    await waitFor(() => {
      expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy();
    });
    expect(mocks.make).toHaveBeenCalledTimes(2);
    expect(sentKey(1)).toBe(sentKey(0));
    expect(within(hall).queryByRole("alert")).toBeNull();
    expect(within(hall).getByText("Two jugs of water")).toBeTruthy();
  });

  it("does not take a correction for a resend: the first request stands as it was sent, the changed one waits to be sent", async () => {
    let first: CreateVenueRequest | null = null;
    mocks.make
      .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => { first = input; return Promise.reject(lostAnswer()); })
      // The house has the first one under this key, and answers with it.
      .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) =>
        Promise.resolve(madeFrom(first ?? input, "00000000-0000-4000-8000-0000000000d3")))
      .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) =>
        Promise.resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000d4")));
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    fireEvent.click(within(hall).getByRole("button", { name: "Chairs" }));
    fireEvent.change(within(hall).getByRole("spinbutton", { name: "How many" }), { target: { value: "10" } });
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    expect((await within(hall).findByRole("alert")).textContent).toBe(ASK_NOT_CONFIRMED);

    fireEvent.change(within(hall).getByRole("spinbutton", { name: "How many" }), { target: { value: "20" } });
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));

    await within(hall).findByText("Your request for Chairs × 10 was sent, as it stood then. What you have changed here has not been sent. “Send it” asks for it as a second request.");
    expect(sentKey(1)).toBe(sentKey(0));
    expect(within(hall).getByRole("spinbutton", { name: "How many" })).toHaveProperty("value", "20");

    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    await waitFor(() => { expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy(); });
    expect(sentKey(2)).not.toBe(sentKey(0));
    expect((mocks.make.mock.calls[2]?.[1] as CreateVenueRequest).quantity).toBe(20);
  });

  it("keeps what was changed while the request was on its way, and says it was not sent", async () => {
    let answer: (made: VenueRequest) => void = () => undefined;
    let sent: CreateVenueRequest | null = null;
    mocks.make.mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => {
      sent = input;
      return new Promise<VenueRequest>((resolve) => { answer = resolve; });
    });
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    const box = within(hall).getByRole("textbox", { name: "Anything to add" });
    fireEvent.change(box, { target: { value: "Oat milk too" } });
    const input = sent as CreateVenueRequest | null;
    if (input === null) throw new Error("nothing was sent");
    await act(async () => {
      answer(madeFrom(input, "00000000-0000-4000-8000-0000000000d5"));
      await Promise.resolve();
    });

    expect((await within(hall).findByRole("alert")).textContent).toContain("What you have changed here has not been sent.");
    expect(within(hall).getByRole("textbox", { name: "Anything to add" })).toHaveProperty("value", "Oat milk too");
    // The very box they are typing in: the cursor stays where it was.
    expect(within(hall).getByRole("textbox", { name: "Anything to add" })).toBe(box);
  });

  it("says of a refusal after a lost answer that the try before it may have been sent", async () => {
    mocks.make
      .mockRejectedValueOnce(lostAnswer())
      .mockRejectedValueOnce(new ApiError(409, "This booking is in the Saloon now, so nothing was sent. Ask again from there.", "BOOKING_ROOM_CHANGED"));
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
    await within(hall).findByText(ASK_NOT_CONFIRMED);
    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));

    await within(hall).findByText("This booking is in the Saloon now, so nothing was sent. Ask again from there. This try was not sent; the one before it may have been.");
  });

  it("says a failed ask only in the composer that sent it", async () => {
    mocks.make.mockRejectedValueOnce(new Error("The house could not be reached. Try again in a moment."));
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    const saloon = await openComposer(SALOON);

    fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));

    await within(hall).findByRole("alert");
    expect(within(saloon).queryByRole("alert")).toBeNull();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  describe("when the form that asked has gone by the time its answer comes", () => {
    const CHAIRS_IN_THE_HALL = "Chairs × 10 (Grand Hall)";

    function slowAnswer(): { readonly arrive: () => Promise<void>; readonly fail: (cause: unknown) => Promise<void> } {
      let settle: { arrive: () => void; fail: (cause: unknown) => void } | null = null;
      mocks.make.mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => new Promise<VenueRequest>((resolve, reject) => {
        settle = { arrive: () => { resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000e1")); }, fail: reject };
      }));
      const landed = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
      return {
        arrive: async () => { settle?.arrive(); await landed(); },
        fail: async (cause) => { settle?.fail(cause); await landed(); },
      };
    }

    function askForTenChairs(place: HTMLElement): void {
      fireEvent.click(within(place).getByRole("button", { name: "Chairs" }));
      fireEvent.change(within(place).getByRole("spinbutton", { name: "How many" }), { target: { value: "10" } });
      fireEvent.click(within(place).getByRole("button", { name: "Send it" }));
    }

    function page(booking: ReactElement): ReactElement {
      return <RequestsProvider>{booking}<ToastContainer /></RequestsProvider>;
    }

    afterEach(() => { useToastStore.setState({ toasts: [] }); });

    it("closes no other form: one opened since keeps its words", async () => {
      const first = slowAnswer();
      renderBoard();
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      fireEvent.click(within(hall).getByRole("button", { name: "Ask for something" }));
      fireEvent.change(within(hall).getByRole("textbox", { name: "Anything to add" }), { target: { value: "Two high chairs by the door" } });
      await first.arrive();

      expect(within(hall).getByRole<HTMLInputElement>("textbox", { name: "Anything to add" }).value).toBe("Two high chairs by the door");
      expect(within(hall).queryByRole("alert")).toBeNull();
      expect(await within(hall).findByText(/Chairs × 10/u)).toBeTruthy();
    });

    it("says over the page that nobody can tell, when the booking was closed and no answer came", async () => {
      const first = slowAnswer();
      const view = render(page(slot(GRAND_HALL)));
      askForTenChairs(await openComposer(GRAND_HALL));
      view.rerender(page(<p>The board</p>));
      await first.fail(lostAnswer());

      const said = `No clear answer came back to your request for ${CHAIRS_IN_THE_HALL}, so this page cannot tell whether it was sent. `
        + "It is kept on the booking: send it again there as it is, and it will not be asked for twice.";
      expect(screen.getByText(said)).toBeTruthy();
      expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({ stays: true, person: hallkeeper.id })]);
    });

    it("says over the page why it was refused, after Not now", async () => {
      const first = slowAnswer();
      render(page(slot(GRAND_HALL)));
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      await first.fail(new ApiError(409, "This booking is in the Saloon now, so nothing was sent. Ask again from there.", "BOOKING_ROOM_CHANGED"));

      expect(screen.getByText(`Your request for ${CHAIRS_IN_THE_HALL} was not sent. This booking is in the Saloon now, so nothing was sent. Ask again from there. It is kept on the booking.`)).toBeTruthy();
    });

    it("says of a refusal that the try before it may have been sent, when that one was left open", async () => {
      mocks.make.mockRejectedValueOnce(lostAnswer());
      render(page(slot(GRAND_HALL)));
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      await within(hall).findByRole("alert");
      const second = slowAnswer();
      fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      await second.fail(new ApiError(403, "Requests are for the venue's own team.", "FORBIDDEN"));

      expect(screen.getByText(`Your request for ${CHAIRS_IN_THE_HALL} was not sent this time. Requests are for the venue's own team. An earlier try may have arrived. It is kept on the booking.`)).toBeTruthy();
    });

    it("says over the page what a request that was made does not have, when it was changed on its way, and keeps that on the booking", async () => {
      const sent = slowAnswer();
      const view = render(page(slot(GRAND_HALL)));
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      fireEvent.change(within(hall).getByRole("spinbutton", { name: "How many" }), { target: { value: "12" } });
      view.rerender(page(<p>The board</p>));
      await sent.arrive();
      expect(screen.getByText(`Your request for ${CHAIRS_IN_THE_HALL} was sent, as it stood then. What you have changed in it since has not been sent. It is kept on the booking.`)).toBeTruthy();
      // It is no failure, and stays until it is put away.
      expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({ type: "info", stays: true, person: hallkeeper.id })]);
      view.rerender(page(slot(GRAND_HALL)));
      const again = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      expect(within(again).getByRole<HTMLInputElement>("spinbutton", { name: "How many" }).value).toBe("12");
    });

    it("names the request the house has, not the one last pressed, when the first send had no answer and was changed before the second", async () => {
      let first: CreateVenueRequest | null = null;
      let answer: () => void = () => undefined;
      mocks.make
        .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => { first = input; return Promise.reject(lostAnswer()); })
        // The house has the first one under this key, and answers with it.
        .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => new Promise<VenueRequest>((resolve) => {
          answer = () => { resolve(madeFrom(first ?? input, "00000000-0000-4000-8000-0000000000e2")); };
        }));
      const view = render(page(slot(GRAND_HALL)));
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      await within(hall).findByRole("alert");
      fireEvent.change(within(hall).getByRole("spinbutton", { name: "How many" }), { target: { value: "12" } });
      fireEvent.click(within(hall).getByRole("button", { name: "Send it" }));
      expect(sentKey(1)).toBe(sentKey(0));
      view.rerender(page(<p>The board</p>));
      await act(async () => { answer(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

      // Ten were asked for. Nobody has been asked for twelve.
      expect(screen.getByText(`Your request for ${CHAIRS_IN_THE_HALL} was sent, as it stood then. What you have changed in it since has not been sent. It is kept on the booking.`)).toBeTruthy();
      expect(screen.queryByText(/× 12/u)).toBeNull();
      view.rerender(page(slot(GRAND_HALL)));
      const again = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      expect(within(again).getByRole<HTMLInputElement>("spinbutton", { name: "How many" }).value).toBe("12");
    });

    it("names the room the house has it for, when the booking has moved to another since the first send", async () => {
      const MOVED = { ...SALOON, bookingId: GRAND_HALL.bookingId };
      const answers: (() => void)[] = [];
      let first: CreateVenueRequest | null = null;
      mocks.make
        .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => { first = input; return Promise.reject(lostAnswer()); })
        .mockImplementation((_venueId: string, input: CreateVenueRequest) => new Promise<VenueRequest>((resolve) => {
          answers.push(() => { resolve(madeFrom(first ?? input, "00000000-0000-4000-8000-0000000000e3")); });
        }));
      const heard = async (): Promise<void> => {
        await act(async () => { answers.shift()?.(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
      };
      const view = render(page(slot(GRAND_HALL)));
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      await within(hall).findByRole("alert");
      view.rerender(page(slot(MOVED)));
      const saloon = await screen.findByRole("region", { name: "Requests for Saloon" });
      fireEvent.click(within(saloon).getByRole("button", { name: "Send it" }));
      await heard();
      // The form closes on it, so it is said that the chairs go to the other room.
      expect(useToastStore.getState().toasts).toEqual([expect.objectContaining({
        message: "Your request for Chairs × 10 is for Grand Hall, where this booking was when it was first sent. If it is needed in Saloon, ask for it again.",
        type: "info", stays: true, person: hallkeeper.id,
      })]);
      expect(within(saloon).queryByRole("spinbutton", { name: "How many" })).toBeNull();
    });

    it("names that room too when the form, changed again, is gone before the house answers", async () => {
      const MOVED = { ...SALOON, bookingId: GRAND_HALL.bookingId };
      let first: CreateVenueRequest | null = null;
      let answer: () => void = () => undefined;
      mocks.make
        .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => { first = input; return Promise.reject(lostAnswer()); })
        .mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => new Promise<VenueRequest>((resolve) => {
          answer = () => { resolve(madeFrom(first ?? input, "00000000-0000-4000-8000-0000000000e4")); };
        }));
      const view = render(page(slot(GRAND_HALL)));
      const hall = await openComposer(GRAND_HALL);
      askForTenChairs(hall);
      await within(hall).findByRole("alert");
      view.rerender(page(slot(MOVED)));
      const saloon = await screen.findByRole("region", { name: "Requests for Saloon" });
      fireEvent.change(within(saloon).getByRole("spinbutton", { name: "How many" }), { target: { value: "12" } });
      fireEvent.click(within(saloon).getByRole("button", { name: "Send it" }));
      view.rerender(page(<p>The board</p>));
      await act(async () => { answer(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
      // The ten chairs go to the Grand Hall, not to where the booking stands now.
      expect(screen.getByText(`Your request for ${CHAIRS_IN_THE_HALL} was sent, as it stood then. What you have changed in it since has not been sent. It is kept on the booking.`)).toBeTruthy();
      expect(screen.queryByText(/\(Saloon\)/u)).toBeNull();
    });

    it("says nothing over the page of a request that was made, nor to the next person on a shared tablet", async () => {
      const first = slowAnswer();
      const view = render(page(slot(GRAND_HALL)));
      askForTenChairs(await openComposer(GRAND_HALL));
      view.rerender(page(<p>The board</p>));
      await first.arrive();
      expect(useToastStore.getState().toasts).toEqual([]);

      view.rerender(page(slot(GRAND_HALL)));
      const second = slowAnswer();
      askForTenChairs(await openComposer(GRAND_HALL));
      view.rerender(page(<p>The board</p>));
      act(() => { useAuthStore.getState().setUser({ ...hallkeeper, id: "00000000-0000-4000-8000-0000000000fe", name: "Graham" }); });
      await second.fail(lostAnswer());
      expect(useToastStore.getState().toasts).toEqual([]);
    });
  });

  // -------------------------------------------------------------------------
  // The slot is closed, or the form put away, with a request half written: it
  // stays the person's, on that booking, with the key it was sent under.
  // -------------------------------------------------------------------------
  describe("when the slot is closed, or the form put away, and come back to", () => {
    const anything = (place: HTMLElement): HTMLInputElement => within(place).getByRole<HTMLInputElement>("textbox", { name: "Anything to add" });
    const howMany = (place: HTMLElement): HTMLInputElement => within(place).getByRole<HTMLInputElement>("spinbutton", { name: "How many" });
    const page = (...slots: readonly ReactElement[]): ReactElement => <RequestsProvider>{slots}<ToastContainer /></RequestsProvider>;
    const grandHall = <div key="hall">{slot(GRAND_HALL)}</div>;
    const board = <p key="board">The board</p>;
    /** Whether the browser would ask before the page is reloaded or closed. */
    const asksBeforeReload = (): boolean => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    function writeTenChairs(place: HTMLElement): void {
      fireEvent.click(within(place).getByRole("button", { name: "Chairs" }));
      fireEvent.change(howMany(place), { target: { value: "10" } });
      fireEvent.change(anything(place), { target: { value: "Two by the stage door" } });
    }
    const send = (place: HTMLElement): void => { fireEvent.click(within(place).getByRole("button", { name: "Send it" })); };
    /** Holds the answer to the next request made. */
    function holdAnswer(): { readonly arrive: () => Promise<void>; readonly fail: (cause: unknown) => Promise<void> } {
      let arrive: () => void = () => undefined;
      let fail: (cause: unknown) => void = () => undefined;
      mocks.make.mockImplementationOnce((_venueId: string, input: CreateVenueRequest) => new Promise<VenueRequest>((resolve, reject) => {
        arrive = () => { resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000f7")); };
        fail = reject;
      }));
      const landed = async (): Promise<void> => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };
      return { arrive: async () => { arrive(); await landed(); }, fail: async (cause) => { fail(cause); await landed(); } };
    }

    afterEach(() => { useToastStore.setState({ toasts: [] }); });

    it("has what was chosen and typed, and asks before a reload would take it", async () => {
      const view = render(page(grandHall));
      writeTenChairs(await openComposer(GRAND_HALL));
      view.rerender(page(board));
      expect(asksBeforeReload()).toBe(true);
      view.rerender(page(grandHall));
      const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      expect(within(hall).getByRole("button", { name: "Chairs" }).getAttribute("aria-pressed")).toBe("true");
      expect(howMany(hall).value).toBe("10");
      expect(anything(hall).value).toBe("Two by the stage door");
      expect(mocks.make).not.toHaveBeenCalled();
    });

    it("has it after Not now, behind a button that says so", async () => {
      render(page(grandHall));
      const hall = await openComposer(GRAND_HALL);
      writeTenChairs(hall);
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      expect(within(hall).queryByRole("textbox", { name: "Anything to add" })).toBeNull();
      expect(asksBeforeReload()).toBe(false);
      fireEvent.click(within(hall).getByRole("button", { name: "Go on with your request" }));
      expect(howMany(hall).value).toBe("10");
      expect(anything(hall).value).toBe("Two by the stage door");
    });

    it("leaves no empty form standing where nothing was chosen or typed", async () => {
      const view = render(page(grandHall));
      await openComposer(GRAND_HALL);
      view.rerender(page(board));
      expect(asksBeforeReload()).toBe(false);
      view.rerender(page(grandHall));
      const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy();
    });

    it("keeps it on its own booking, and from whoever signs in next", async () => {
      const view = render(page(grandHall, <div key="saloon">{slot(SALOON)}</div>));
      writeTenChairs(await openComposer(GRAND_HALL));
      const saloon = await openComposer(SALOON);
      expect(anything(saloon).value).toBe("");
      act(() => { useAuthStore.getState().setUser({ ...hallkeeper, id: "00000000-0000-4000-8000-0000000000fe", name: "Graham" }); });
      view.rerender(page(grandHall));
      const hall = await openComposer(GRAND_HALL);
      expect(anything(hall).value).toBe("");
      act(() => { useAuthStore.getState().setUser(hallkeeper); });
      expect(anything(await screen.findByRole("region", { name: "Requests for Grand Hall" })).value).toBe("Two by the stage door");
    });

    it("sends it again as the same request when its answer was lost after the slot was closed", async () => {
      const first = holdAnswer();
      const view = render(page(grandHall));
      const before = await openComposer(GRAND_HALL);
      writeTenChairs(before);
      send(before);
      view.rerender(page(board));
      expect(asksBeforeReload()).toBe(true);
      await first.fail(lostAnswer());
      view.rerender(page(grandHall));
      const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      expect(within(hall).getByRole("alert").textContent).toBe(ASK_NOT_CONFIRMED);
      expect(anything(hall).value).toBe("Two by the stage door");
      const second = holdAnswer();
      send(hall);
      await second.arrive();
      expect(sentKey(1)).toBe(sentKey(0));
      expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy();
      expect(asksBeforeReload()).toBe(false);
    });

    it("asks before a reload about one put away that may have arrived: its key would go with the page", async () => {
      const first = holdAnswer();
      render(page(grandHall));
      const hall = await openComposer(GRAND_HALL);
      writeTenChairs(hall);
      send(hall);
      await first.fail(lostAnswer());
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      expect(within(hall).getByRole("button", { name: "Go on with your request" })).toBeTruthy();
      expect(asksBeforeReload()).toBe(true);
    });

    it("shows it still on its way when the slot is opened again before the answer, and never sends it twice", async () => {
      const first = holdAnswer();
      const view = render(page(grandHall));
      const before = await openComposer(GRAND_HALL);
      writeTenChairs(before);
      send(before);
      view.rerender(page(board));
      view.rerender(page(grandHall));
      const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      fireEvent.click(within(hall).getByRole("button", { name: "Sending…" }));
      expect(mocks.make).toHaveBeenCalledTimes(1);
      await first.fail(new ApiError(403, "Requests are for the venue's own team.", "FORBIDDEN"));
      // Said beside the form that is there to read, and not a second time over the page.
      expect(within(hall).getByRole("alert").textContent).toBe("Requests are for the venue's own team.");
      expect(useToastStore.getState().toasts).toEqual([]);
    });

    it("keeps a request that failed behind a newer one, says so, and leaves the newer one alone", async () => {
      const first = holdAnswer();
      render(page(grandHall));
      const hall = await openComposer(GRAND_HALL);
      writeTenChairs(hall);
      send(hall);
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      fireEvent.click(within(hall).getByRole("button", { name: "Ask for something" }));
      expect(anything(hall).value).toBe("");
      await first.fail(lostAnswer());
      // Not a letter typed in it yet, and it still stands.
      expect(within(hall).queryByRole("alert")).toBeNull();
      expect(anything(hall).value).toBe("");
      fireEvent.change(anything(hall), { target: { value: "Two high chairs" } });
      expect(anything(hall).value).toBe("Two high chairs");
      expect(screen.getByText(/^No clear answer came back to your request for Chairs × 10 \(Grand Hall\).*It is kept on the booking/u)).toBeTruthy();
    });

    it("goes on with the one that failed once the newer one is sent, under the key it was first sent with", async () => {
      const first = holdAnswer();
      render(page(grandHall));
      const hall = await openComposer(GRAND_HALL);
      writeTenChairs(hall);
      send(hall);
      fireEvent.click(within(hall).getByRole("button", { name: "Not now" }));
      fireEvent.click(within(hall).getByRole("button", { name: "Ask for something" }));
      const second = holdAnswer();
      fireEvent.change(anything(hall), { target: { value: "Two high chairs" } });
      send(hall);
      await second.arrive();
      expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy();
      await first.fail(lostAnswer());
      fireEvent.click(within(hall).getByRole("button", { name: "Go on with your request" }));
      expect(anything(hall).value).toBe("Two by the stage door");
      expect(within(hall).getByRole("alert").textContent).toBe(ASK_NOT_CONFIRMED);
      const third = holdAnswer();
      send(hall);
      await third.arrive();
      expect(sentKey(2)).toBe(sentKey(0));
      expect(sentKey(1)).not.toBe(sentKey(0));
    });
  });

  it("says Sending… only in the composer that is sending, and sends once however often it is pressed", async () => {
    let answer: (made: VenueRequest) => void = () => undefined;
    mocks.make.mockImplementationOnce(() => new Promise<VenueRequest>((resolve) => { answer = resolve; }));
    renderBoard();
    const hall = await openComposer(GRAND_HALL);
    const saloon = await openComposer(SALOON);

    const send = within(hall).getByRole("button", { name: "Send it" });
    send.focus();
    fireEvent.click(send);
    fireEvent.click(within(hall).getByRole("button", { name: "Sending…" }));

    // Said to be off, and not switched off: that would take the keyboard's place.
    expect(send.getAttribute("aria-disabled")).toBe("true");
    expect(send).toHaveProperty("disabled", false);
    expect(document.activeElement).toBe(send);
    expect(within(saloon).getByRole("button", { name: "Send it" }).getAttribute("aria-disabled")).toBe("false");
    expect(mocks.make).toHaveBeenCalledTimes(1);

    await act(async () => {
      answer(venueRequest({ id: "00000000-0000-4000-8000-0000000000d2", bookingId: GRAND_HALL.bookingId }));
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy();
    });
    expect(within(saloon).getByRole("button", { name: "Send it" })).toBeTruthy();
  });
});

describe("when the venue's requests cannot be loaded", () => {
  it("says so on every slot rather than showing rooms where nothing was asked, and tries again", async () => {
    let answer: (snapshot: readonly VenueRequest[]) => void = () => undefined;
    mocks.list
      .mockRejectedValueOnce(new Error("Network error — check your connection"))
      .mockImplementationOnce(() => new Promise<readonly VenueRequest[]>((resolve) => { answer = resolve; }));
    renderBoard();

    const said = await screen.findAllByText("This room’s requests could not be loaded just now.");
    expect(said).toHaveLength(2);
    const hall = region(GRAND_HALL);

    fireEvent.click(within(hall).getByRole("button", { name: "Try again" }));
    // The region also holds the conversation's live announcer (goal 19 S4),
    // so the working state is found by its words.
    const working = (): string[] => within(hall).getAllByRole("status").map((element) => element.textContent ?? "");
    expect(working()).toContain("Loading requests…");
    expect(mocks.list).toHaveBeenCalledTimes(2);

    await act(async () => {
      answer([venueRequest({ id: "00000000-0000-4000-8000-0000000000f1", bookingId: GRAND_HALL.bookingId })]);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByText("This room’s requests could not be loaded just now.")).toBeNull();
    });
    expect(working()).not.toContain("Loading requests…");
    expect(within(hall).getByText("Refreshments")).toBeTruthy();
  });

  it("keeps a list read before as it was, and says from when it is on the line that counts it, with nothing above Seen", async () => {
    mocks.list.mockResolvedValue([venueRequest({ id: "00000000-0000-4000-8000-0000000000f1", bookingId: GRAND_HALL.bookingId })]);
    /** As the board hands it on: from when the requests are, once it says that they are old. */
    function OnTheBoard(): ReactElement {
      const { status, asReadAtMs } = useSlotRequests();
      return (
        <SlotRequests
          bookingId={GRAND_HALL.bookingId}
          eventId={null}
          roomId={GRAND_HALL.roomId}
          roomName={GRAND_HALL.roomName}
          startsAtMs={0}
          endsAtMs={0}
          asReadAtMs={status === "error" ? asReadAtMs : null}
          timeZone="Europe/London"
        />
      );
    }
    render(<RequestsProvider><OnTheBoard /></RequestsProvider>);
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    await within(hall).findByRole("button", { name: "Seen" });
    const calm = [...hall.children].map((child) => child.className);
    const count = within(hall).getByText("One request waiting");
    expect(count.nextElementSibling).toBeNull();

    mocks.list.mockRejectedValue(new Error("Network error — check your connection"));
    await hear(CHANGED);
    await waitFor(() => { expect(count.nextElementSibling?.textContent).toMatch(/^as read at \d{2}:\d{2}$/u); });
    // Nothing has come above, below or between: Seen is where it was.
    expect([...hall.children].map((child) => child.className)).toEqual(calm);
    expect(screen.queryByText("This room’s requests could not be loaded just now.")).toBeNull();
    expect(within(hall).getByRole("button", { name: "Seen" })).toBeTruthy();
  });
});

describe("moving a request on the slab", () => {
  it("says a failed step on that request's card and on no other", async () => {
    const first = venueRequest({ id: "00000000-0000-4000-8000-0000000000e1", bookingId: GRAND_HALL.bookingId, kind: "refreshments" });
    const second = venueRequest({ id: "00000000-0000-4000-8000-0000000000e2", bookingId: GRAND_HALL.bookingId, kind: "cleaning", createdAt: "2026-09-26T09:30:00.000Z" });
    mocks.list.mockResolvedValue([first, second]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Somebody has already taken this one.", "REQUEST_TAKEN"));
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const cards = await within(hall).findAllByRole("listitem");
    const cleaning = cards.find((card) => card.textContent?.includes("Cleaning") === true);
    const refreshments = cards.find((card) => card.textContent?.includes("Refreshments") === true);
    if (cleaning === undefined || refreshments === undefined) throw new Error("Both cards should be on the slab");

    fireEvent.click(within(cleaning).getByRole("button", { name: "Seen" }));

    expect(await within(cleaning).findByRole("alert")).toBeTruthy();
    expect(within(cleaning).getByRole("alert").textContent).toBe("Somebody has already taken this one.");
    expect(within(refreshments).queryByRole("alert")).toBeNull();
    expect(within(region(SALOON)).queryByRole("alert")).toBeNull();
  });
});

// L9: request steps through the event-day offline queue. A step pressed with
// no connection waits under the key it was pressed with, said beside its card
// and never shown as done; the queue replays it, in the order pressed, when
// the browser or the socket comes back; and whatever the replay could not do
// is said on the slot, in plain words.
describe("steps pressed with no connection", () => {
  const OFFLINE = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const chairs = (overrides: Partial<VenueRequest> = {}): VenueRequest => venueRequest({
    id: "00000000-0000-4000-8000-0000000000c1", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10, ...overrides,
  });

  function keyOf(call: number): string {
    const key = mocks.move.mock.calls[call]?.[2] as string | undefined;
    if (key === undefined) throw new Error(`No step was sent on call ${String(call)}`);
    return key;
  }

  function stepOf(call: number): RequestTransition | undefined {
    return mocks.move.mock.calls[call]?.[1] as RequestTransition | undefined;
  }

  /** What the replay could not do: each a card of its own, read politely. */
  function noticesIn(place: HTMLElement): readonly HTMLElement[] {
    return [...place.querySelectorAll<HTMLElement>(".vv-request-notice")];
  }

  async function noticeIn(place: HTMLElement): Promise<HTMLElement> {
    await waitFor(() => { expect(noticesIn(place).length).toBeGreaterThan(0); });
    const card = noticesIn(place)[0];
    if (card === undefined) throw new Error("A notice is a card of its own");
    expect(card.getAttribute("role")).toBe("status");
    return card;
  }

  async function backOnline(): Promise<void> {
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
  }

  it("keeps a step that could not be sent, under its own key, and sends that same press once the connection is back", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(OFFLINE());
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "Seen" }));

    expect(await within(hall).findByText("Waiting to send: Seen")).toBeTruthy();
    // Not shown as done, because it is not: the card still says what the server says.
    expect(within(hall).queryByText(/· Seen/u)).toBeNull();
    expect(within(hall).queryByRole("alert")).toBeNull();
    const pressed = keyOf(0);
    expect(pressed).toMatch(/^[0-9a-f-]{36}$/u);
    const waiting = await listPendingEventDayOps();
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({
      kind: "request_step", requestId: request.id, commandId: pressed, transition: { to: "acknowledged" },
      authorUserId: hallkeeper.id, authorName: "Elaine", summary: "Chairs × 10", bookingId: GRAND_HALL.bookingId,
    });

    const seen = { ...request, state: "acknowledged" as const, acknowledgedAt: "2026-09-26T10:02:00.000Z" };
    mocks.move.mockResolvedValueOnce(seen);
    mocks.list.mockResolvedValue([seen]);
    await backOnline();

    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(2); });
    // The replay is the same press: the same request, step and key, and the
    // state it was pressed against. The press itself named only the owner its
    // card showed.
    expect(mocks.move.mock.calls[1]?.[0]).toBe(request.id);
    expect(stepOf(0)).toEqual({ to: "acknowledged", expectedOwnerUserId: null });
    expect(stepOf(1)).toEqual({ to: "acknowledged", expectedState: "sent", expectedOwnerUserId: null });
    expect(keyOf(1)).toBe(pressed);
    await waitFor(() => { expect(within(hall).queryByText("Waiting to send: Seen")).toBeNull(); });
    expect(await listPendingEventDayOps()).toEqual([]);
    expect(noticesIn(hall)).toHaveLength(0);
  });

  it("offers the next step after one still waiting, and replays them in the order they were pressed", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValue(OFFLINE());
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "Seen" }));
    await within(hall).findByText("Waiting to send: Seen");
    // "Seen" is pressed already; the slab offers what comes after it.
    expect(within(hall).queryByRole("button", { name: "Seen" })).toBeNull();
    fireEvent.click(within(hall).getByRole("button", { name: "I’ll do it" }));
    expect(await within(hall).findByText("Waiting to send: Seen · I’ll do it")).toBeTruthy();
    // Still the server's word on the card: nobody owns it yet.
    expect(within(hall).queryByText(/· Elaine$/u)).toBeNull();

    const sentBeforeReconnect = mocks.move.mock.calls.length;
    const accepted = { ...request, state: "accepted" as const, ownerUserId: hallkeeper.id, ownerName: "Elaine" };
    mocks.move.mockReset();
    mocks.move
      .mockResolvedValueOnce({ ...request, state: "acknowledged" as const })
      .mockResolvedValueOnce(accepted);
    mocks.list.mockResolvedValue([accepted]);
    await backOnline();

    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(2); });
    // Each pressed against the state the one before it left.
    expect([stepOf(0), stepOf(1)]).toEqual([
      { to: "acknowledged", expectedState: "sent", expectedOwnerUserId: null },
      { to: "accepted", expectedState: "acknowledged", expectedOwnerUserId: null },
    ]);
    expect(keyOf(0)).not.toBe(keyOf(1));
    expect(sentBeforeReconnect).toBeGreaterThanOrEqual(1);
    await waitFor(() => { expect(within(hall).queryByText(/Waiting to send/u)).toBeNull(); });
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("sends a step the server already had as the same key again, and shows it once", async () => {
    // The first send reached the server; its answer was lost on the way back.
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "I’ll do it" }));
    await within(hall).findByText("Waiting to send: I’ll do it");

    // The server answers the replay from its ledger: the step it already took.
    const accepted = { ...request, state: "accepted" as const, ownerUserId: hallkeeper.id, ownerName: "Elaine" };
    mocks.move.mockResolvedValueOnce(accepted);
    mocks.list.mockResolvedValue([accepted]);
    await backOnline();
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(2); });
    expect(keyOf(1)).toBe(keyOf(0));

    // A second reconnect finds nothing waiting and sends nothing.
    await backOnline();
    await waitFor(() => { expect(within(hall).queryByText(/Waiting to send/u)).toBeNull(); });
    expect(mocks.move).toHaveBeenCalledTimes(2);
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("says on the slot, by name, that someone else took it first, and puts the step away", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "I’ll do it" }));
    await within(hall).findByText("Waiting to send: I’ll do it");

    const graham = { ...request, state: "accepted" as const, ownerUserId: GRAHAM.id, ownerName: "Graham" };
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this.", "REQUEST_TAKEN"));
    mocks.list.mockResolvedValue([graham]);
    const listedBefore = mocks.list.mock.calls.length;
    await backOnline();

    const notice = await noticeIn(hall);
    expect(notice.textContent).toContain("Your “I’ll do it” on Chairs × 10 was not sent. Graham has this.");
    // The server's word is read again: the card names the owner, and nothing waits.
    await waitFor(() => { expect(mocks.list.mock.calls.length).toBeGreaterThan(listedBefore); });
    expect(await within(hall).findByText(/Graham/u, { selector: ".vv-request-who" })).toBeTruthy();
    expect(within(hall).queryByText(/Waiting to send/u)).toBeNull();
    expect(await listPendingEventDayOps()).toEqual([]);
    // Said on its own slot only, and put away when read.
    expect(noticesIn(region(SALOON))).toHaveLength(0);
    fireEvent.click(within(notice).getByRole("button", { name: "OK" }));
    expect(noticesIn(hall)).toHaveLength(0);
  });

  it("refuses for good a step whose sender may no longer act on the venue's requests, and says so", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "Seen" }));
    await within(hall).findByText("Waiting to send: Seen");

    mocks.move.mockRejectedValueOnce(new ApiError(403, "Forbidden", "FORBIDDEN"));
    await backOnline();

    const notice = await noticeIn(hall);
    // It may have landed before access went: "not confirmed", never "not sent".
    expect(notice.textContent).toContain("Your “Seen” on Chairs × 10 could not be confirmed: this account can no longer act on this venue’s requests.");
    expect(await listPendingEventDayOps()).toEqual([]);
    // Refused for good: another reconnect sends nothing.
    await backOnline();
    expect(mocks.move).toHaveBeenCalledTimes(2);
  });

  it("keeps a step waiting while the session must be renewed, and stops there so the order holds", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValue(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "Seen" }));
    await within(hall).findByText("Waiting to send: Seen");
    fireEvent.click(within(hall).getByRole("button", { name: "I’ll do it" }));
    await within(hall).findByText("Waiting to send: Seen · I’ll do it");

    mocks.move.mockReset();
    mocks.move.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    await backOnline();
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(1); });
    // The first stopped the replay; the second was never sent ahead of it.
    expect(stepOf(0)).toEqual({ to: "acknowledged", expectedState: "sent", expectedOwnerUserId: null });
    expect(within(hall).getByText("Waiting to send: Seen · I’ll do it")).toBeTruthy();
    expect(noticesIn(hall)).toHaveLength(0);
    expect(await listPendingEventDayOps()).toHaveLength(2);
  });

  it("never sends a colleague's waiting step in the name of whoever is signed in now", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    await enqueueEventDayRequestStep({
      venueId: VENUE, requestId: request.id, bookingId: GRAND_HALL.bookingId, summary: "Chairs × 10",
      transition: { to: "accepted" }, expectedState: "sent", expectedOwnerUserId: null, commandId: "00000000-0000-4000-8000-0000000000d9",
      authorUserId: GRAHAM.id, authorName: "Graham",
    });
    renderBoard();

    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(await within(hall).findByText("Waiting for Graham to sign in on this device: I’ll do it")).toBeTruthy();
    await backOnline();
    expect(mocks.move).not.toHaveBeenCalled();
    expect(await listPendingEventDayOps()).toHaveLength(1);
    // Elaine is offered her own steps from the server's state, not Graham's,
    // and her own press goes at once: his waiting step holds nothing back.
    mocks.move.mockResolvedValueOnce({ ...request, state: "acknowledged" as const });
    fireEvent.click(within(hall).getByRole("button", { name: "Seen" }));
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(1); });
    expect(stepOf(0)).toEqual({ to: "acknowledged", expectedOwnerUserId: null });
    const left = await listPendingEventDayOps();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ authorUserId: GRAHAM.id, transition: { to: "accepted" } });
  });

  it("never sends a step pressed on top of one the server refused: a kept Done does not close a colleague's work", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValue(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "I’ll do it" }));
    await within(hall).findByText("Waiting to send: I’ll do it");
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    await within(hall).findByText("Waiting to send: I’ll do it · Done");

    // Graham took it while this phone was in the cellar.
    mocks.move.mockReset();
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this.", "REQUEST_TAKEN"));
    mocks.list.mockResolvedValue([{ ...request, state: "accepted" as const, ownerUserId: GRAHAM.id, ownerName: "Graham" }]);
    await backOnline();

    await waitFor(() => { expect(noticesIn(hall)).toHaveLength(2); });
    // Only the accept was asked; the Done behind it never left the phone.
    expect(mocks.move).toHaveBeenCalledTimes(1);
    expect(stepOf(0)).toEqual({ to: "accepted", expectedState: "sent", expectedOwnerUserId: null });
    expect(hall.textContent).toContain("Your “I’ll do it” on Chairs × 10 was not sent. Graham has this.");
    expect(hall.textContent).toContain("Your “Done” on Chairs × 10 was not sent: the step before it was not.");
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("sends a kept Done in a later replay with the owner it was pressed against, so the server can refuse it", async () => {
    // The refusal and the Done behind it land in different replays: the
    // signal drops on another request in between, so this replay's memory of
    // the refusal is gone when the Done is sent. The Done names the owner it
    // was pressed against (Elaine), which Graham's request does not have.
    const chairsReq = chairs();
    const tablesReq = chairs({ id: "00000000-0000-4000-8000-0000000000c2", kind: "tables", quantity: 2, createdAt: "2026-09-26T09:30:00.000Z" });
    mocks.list.mockResolvedValue([chairsReq, tablesReq]);
    mocks.move.mockRejectedValue(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const cardFor = (words: string): HTMLElement => {
      const card = within(hall).getAllByRole("listitem").find((item) => (item.textContent ?? "").includes(words));
      if (card === undefined) throw new Error(`No card for ${words}`);
      return card;
    };
    await within(hall).findByText(/Tables × 2/u);
    fireEvent.click(within(cardFor("Chairs × 10")).getByRole("button", { name: "I’ll do it" }));
    await within(cardFor("Chairs × 10")).findByText("Waiting to send: I’ll do it");
    fireEvent.click(within(cardFor("Tables × 2")).getByRole("button", { name: "Seen" }));
    await within(cardFor("Tables × 2")).findByText("Waiting to send: Seen");
    fireEvent.click(within(cardFor("Chairs × 10")).getByRole("button", { name: "Done" }));
    await within(cardFor("Chairs × 10")).findByText("Waiting to send: I’ll do it · Done");

    // Graham took the chairs; the tables step loses its signal once.
    let tablesDrops = 1;
    mocks.move.mockReset();
    mocks.move.mockImplementation((id: string, transition: RequestTransition) => {
      if (id === tablesReq.id) {
        if (tablesDrops > 0) { tablesDrops -= 1; return Promise.reject(OFFLINE()); }
        return Promise.resolve({ ...tablesReq, state: "acknowledged" as const });
      }
      if (transition.to === "accepted") return Promise.reject(new ApiError(409, "Graham has this.", "REQUEST_TAKEN"));
      return Promise.reject(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT"));
    });
    mocks.list.mockResolvedValue([{ ...chairsReq, state: "accepted" as const, ownerUserId: GRAHAM.id, ownerName: "Graham" }, tablesReq]);
    await backOnline();
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(2); });
    await backOnline();
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(4); });

    // The Done went in the second replay, pressed against Elaine's accepted.
    expect(mocks.move.mock.calls[3]?.[0]).toBe(chairsReq.id);
    expect(stepOf(3)).toEqual({ to: "resolved", outcome: "done", expectedState: "accepted", expectedOwnerUserId: hallkeeper.id });
    await waitFor(() => { expect(hall.textContent).toContain("Your “Done” on Chairs × 10 was not sent. Graham has this now."); });
    expect(hall.textContent).toContain("Your “I’ll do it” on Chairs × 10 was not sent. Graham has this.");
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("stops sending a person's kept steps the moment someone else is signed in", async () => {
    const first = chairs();
    const second = chairs({ id: "00000000-0000-4000-8000-0000000000c2", kind: "tables", quantity: 2, createdAt: "2026-09-26T09:30:00.000Z" });
    mocks.list.mockResolvedValue([first, second]);
    mocks.move.mockRejectedValue(OFFLINE());
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const cards = await within(hall).findAllByRole("listitem");
    for (const card of cards) fireEvent.click(within(card).getByRole("button", { name: "Seen" }));
    await waitFor(async () => { expect(await listPendingEventDayOps()).toHaveLength(2); });

    // The phone changes hands while the first replay is in flight.
    mocks.move.mockReset();
    mocks.move.mockImplementationOnce(() => {
      useAuthStore.getState().setUser({ ...hallkeeper, id: GRAHAM.id, name: "Graham" });
      return Promise.resolve({ ...first, state: "acknowledged" as const });
    });
    await backOnline();
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(1); });
    await act(async () => { await new Promise((settle) => { setTimeout(settle, 50); }); });
    expect(mocks.move).toHaveBeenCalledTimes(1);
    const left = await listPendingEventDayOps();
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ authorUserId: hallkeeper.id });
  });

  it("puts away a kept step it cannot read, says so, and still draws the board", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    const kept: RequestStepInput = {
      venueId: VENUE, requestId: request.id, bookingId: GRAHAM_BOOKING, summary: "Chairs × 10",
      transition: { to: "acknowledged" }, expectedState: "sent", expectedOwnerUserId: null,
      commandId: "00000000-0000-4000-8000-0000000000d8", authorUserId: hallkeeper.id, authorName: "Elaine",
    };
    // A step another version of the page kept, which this one does not know:
    // what the store hands back, not what this bundle's types allow.
    Reflect.set(kept, "transition", { to: "teleported" });
    await enqueueEventDayRequestStep(kept);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(await within(hall).findByRole("button", { name: "Seen" })).toBeTruthy();
    expect(within(hall).queryByText(/Waiting to send/u)).toBeNull();
    expect((await noticeIn(hall)).textContent).toContain("could not be read, so it was not sent");
    expect(mocks.move).not.toHaveBeenCalled();
    expect(await listPendingEventDayOps()).toEqual([]);
  });

  it("says a refusal that is not about the connection on the card at once, and keeps nothing", async () => {
    const request = chairs();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this.", "REQUEST_TAKEN"));
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    fireEvent.click(await within(hall).findByRole("button", { name: "I’ll do it" }));
    expect((await within(hall).findByRole("alert")).textContent).toBe("Graham has this.");
    expect(within(hall).queryByText(/Waiting to send/u)).toBeNull();
    expect(await listPendingEventDayOps()).toEqual([]);
  });
});

// One answer in one place (T-1117): the words for whoever asked go with how it
// finished, in one press. The field says who will read them before anything is
// pressed, and what was typed outlives the card, the page's data and a press
// that did not land.
describe("writing down what a client asked for by phone", () => {
  const EVENT = "00000000-0000-4000-8000-00000000e001";
  const ADA = { id: "00000000-0000-4000-8000-0000000000fd", name: "Ada Example" };
  const BEN = { id: "00000000-0000-4000-8000-0000000000fc", name: "Ben Example" };
  const LOG = "Log a request for the client";
  /** The Grand Hall's slot is part of an event; the Saloon's is not. */
  async function board(): Promise<HTMLElement> {
    render(<RequestsProvider>{slot(GRAND_HALL, EVENT)}{slot(SALOON)}</RequestsProvider>);
    return screen.findByRole("region", { name: "Requests for Grand Hall" });
  }
  async function openForm(): Promise<HTMLElement> {
    fireEvent.click(within(await board()).getByRole("button", { name: LOG }));
    return screen.findByRole("form", { name: "A request for the client" });
  }
  const sent = (call = 0): CreateVenueRequest => mocks.make.mock.calls[call]?.[1] as CreateVenueRequest;
  const press = (place: HTMLElement, name: string): void => { fireEvent.click(within(place).getByRole("button", { name })); };
  const say = (form: HTMLElement, words: string): void => { fireEvent.change(within(form).getByLabelText("What they said"), { target: { value: words } }); };

  it("is offered beside the team's own ask, and only where the slot is part of an event", async () => {
    const hall = await board();
    expect(within(hall).getByRole("button", { name: "Ask for something" })).toBeTruthy();
    expect(within(hall).getByRole("button", { name: LOG })).toBeTruthy();
    expect(within(region(SALOON)).queryByRole("button", { name: LOG })).toBeNull();
    // Nobody is read before somebody means to write.
    expect(mocks.clients).not.toHaveBeenCalled();
  });

  it("goes out as the client's own request, once it has said who asked and who will read it", async () => {
    mocks.clients.mockResolvedValue([ADA]);
    mocks.make.mockImplementation((_venue: string, input: CreateVenueRequest) => Promise.resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000c1")));
    const form = await openForm();
    expect(await within(form).findByText("Ada Example asked by phone.")).toBeTruthy();
    expect(mocks.clients).toHaveBeenCalledWith(VENUE, GRAND_HALL.bookingId);
    const words = within(form).getByLabelText("What they said");
    const readers = document.getElementById(words.getAttribute("aria-describedby") ?? "");
    expect(readers?.textContent).toBe("Ada Example, anyone else linked to this event and the venue’s team read this. It says that it was asked by phone and that you wrote it down.");
    press(form, "Chairs");
    press(form, "Now");
    fireEvent.change(within(form).getByLabelText("How many"), { target: { value: "10" } });
    say(form, "Ten more for the top table.");
    press(form, "Send it");
    const hall = region(GRAND_HALL);
    expect(await within(hall).findByText("Chairs × 10")).toBeTruthy();
    expect(within(hall).getByText(/^Ada Example \(client\)/u)).toBeTruthy();
    expect(screen.queryByRole("form", { name: "A request for the client" })).toBeNull();
    expect(sent()).toMatchObject({
      forClientUserId: ADA.id, bookingId: GRAND_HALL.bookingId, eventId: EVENT, kind: "chairs", quantity: 10, urgency: "now", detail: "Ten more for the top table.",
    });
  });

  it("says that only the team reads what is asked for in the team's own form, and names no client in it", async () => {
    mocks.make.mockImplementation((_venue: string, input: CreateVenueRequest) => Promise.resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000c1")));
    const hall = await board();
    press(hall, "Ask for something");
    const words = within(hall).getByLabelText("Anything to add");
    expect(document.getElementById(words.getAttribute("aria-describedby") ?? "")?.textContent).toBe(TEAM_READS);
    press(hall, "Send it");
    await waitFor(() => { expect(mocks.make).toHaveBeenCalledTimes(1); });
    expect(sent()).not.toHaveProperty("forClientUserId");
    expect(mocks.clients).not.toHaveBeenCalled();
  });

  it("guesses at nobody where the event has several clients", async () => {
    mocks.clients.mockResolvedValue([ADA, BEN]);
    const form = await openForm();
    const who = await within(form).findByRole("group", { name: "Who asked, by phone?" });
    expect(within(who).getAllByRole("button").map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false"]);
    say(form, "The side door, please.");
    press(form, "Send it");
    expect((await within(form).findByRole("alert")).textContent).toBe("Nothing was sent: choose who asked first.");
    expect(mocks.make).not.toHaveBeenCalled();
    press(who, "Ben Example");
    expect(within(form).queryByRole("alert")).toBeNull();
    mocks.make.mockRejectedValueOnce(lostAnswer());
    press(form, "Send it");
    await waitFor(() => { expect(mocks.make).toHaveBeenCalledTimes(1); });
    expect(sent()).toMatchObject({ forClientUserId: BEN.id, detail: "The side door, please." });
  });

  it("says that no client would see it where none has an account, and gives the words to the team on a press", async () => {
    mocks.make.mockImplementation((_venue: string, input: CreateVenueRequest) => Promise.resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000c1")));
    const form = await openForm();
    expect(await within(form).findByText(/^No client has an account on this event now/u)).toBeTruthy();
    say(form, "They would like the side door open.");
    press(form, "Send it");
    expect((await within(form).findByRole("alert")).textContent).toBe("Nothing was sent: no client has an account on this event.");
    press(form, "Write it down for the team instead");
    const hall = region(GRAND_HALL);
    expect(within(hall).getByLabelText("Anything to add")).toHaveProperty("value", "They would like the side door open.");
    expect(within(hall).getByText(TEAM_READS)).toBeTruthy();
    expect(within(hall).queryByRole("alert")).toBeNull();
    press(hall, "Send it");
    await waitFor(() => { expect(mocks.make).toHaveBeenCalledTimes(1); });
    expect(sent()).not.toHaveProperty("forClientUserId");
  });

  it("says when who the client is could not be read, sends nothing, and reads again on a press", async () => {
    mocks.clients.mockRejectedValueOnce(lostAnswer()).mockResolvedValueOnce([ADA]);
    const form = await openForm();
    expect(await within(form).findByText(/^Who this event’s client is could not be read\./u)).toBeTruthy();
    say(form, "The side door, please.");
    press(form, "Send it");
    expect((await within(form).findByRole("alert")).textContent).toBe("Nothing was sent: who this event’s client is could not be read.");
    press(form, "Try again");
    expect(await within(form).findByText("Ada Example asked by phone.")).toBeTruthy();
    expect(within(form).queryByRole("alert")).toBeNull();
    expect(within(form).getByLabelText("What they said")).toHaveProperty("value", "The side door, please.");
    expect(mocks.make).not.toHaveBeenCalled();
  });

  it("is kept behind a button of its own, and goes again under the same key for the same client", async () => {
    mocks.clients.mockResolvedValue([ADA]);
    mocks.make.mockRejectedValueOnce(lostAnswer());
    const form = await openForm();
    await within(form).findByText("Ada Example asked by phone.");
    say(form, "The side door, please.");
    press(form, "Send it");
    expect((await within(form).findByRole("alert")).textContent).toBe(ASK_NOT_CONFIRMED);
    press(form, "Not now");
    const hall = region(GRAND_HALL);
    // The team's own form opens empty: these words were for the client's eyes.
    press(hall, "Ask for something");
    expect(within(hall).getByLabelText("Anything to add")).toHaveProperty("value", "");
    press(hall, "Not now");
    // Her link has gone meanwhile: it is still the request she made.
    mocks.clients.mockResolvedValue([]);
    mocks.make.mockImplementation((_venue: string, input: CreateVenueRequest) => Promise.resolve(madeFrom(input, "00000000-0000-4000-8000-0000000000c1")));
    press(hall, "Go on with the client’s request");
    const again = await screen.findByRole("form", { name: "A request for the client" });
    expect(within(again).getByText("Ada Example asked by phone.")).toBeTruthy();
    expect(within(again).getByLabelText("What they said")).toHaveProperty("value", "The side door, please.");
    press(again, "Send it");
    await waitFor(() => { expect(screen.queryByRole("form", { name: "A request for the client" })).toBeNull(); });
    expect(sentKey(1)).toBe(sentKey(0));
    expect(sent(1).forClientUserId).toBe(ADA.id);
  });
});

describe("what was written about a request, on its card", () => {
  const THREAD = "00000000-0000-4000-8000-00000000c001";
  const ADA = "00000000-0000-4000-8000-0000000000fd";
  const asked = venueRequest({
    id: "00000000-0000-4000-8000-0000000000c8", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10, threadId: THREAD,
    requestedByUserId: ADA, requestedByName: "Ada Example", requestedByRole: "client",
  });
  const wrote = (cursor: number, body: string, over: Partial<Message> = {}): Message => ({
    id: `00000000-0000-4000-8000-0000000fd${String(cursor).padStart(3, "0")}`, threadId: THREAD, cursor, kind: "text",
    authorUserId: ADA, authorName: "Ada Example", authorRole: "client", body, createdAt: "2026-09-26T10:02:00.000Z", receipts: [], ...over,
  });
  const ASK = wrote(1, "Chairs × 10", { kind: "request" });
  const SEEN = wrote(2, "Elaine has seen this.", { kind: "system", authorUserId: null, authorName: "Venviewer", authorRole: "system" });
  /** What the thread holds, read forward from the cursor as the server does. */
  function hold(messages: () => readonly Message[]): void {
    mocks.messages.mockImplementation((_threadId: string, query: { readonly after: number }) => {
      const fresh = messages().filter((message) => message.cursor > query.after);
      return Promise.resolve({ thread: null, messages: fresh, cursor: fresh[fresh.length - 1]?.cursor ?? query.after, serverNowMs: Date.now() });
    });
  }
  const card = async (): Promise<HTMLElement> => {
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    return (await within(hall).findByText("Chairs × 10")).closest<HTMLElement>(".vv-request") ?? hall;
  };
  const bodies = (from: HTMLElement): readonly string[] =>
    [...from.querySelectorAll(".vv-request-words-body")].map((words) => words.textContent ?? "");

  it("shows the client's words and the team's above the field that answers them, and neither the ask nor a step again", async () => {
    mocks.list.mockResolvedValue([asked]);
    hold(() => [ASK, SEEN, wrote(3, "Could they be the gilt ones?"), wrote(4, "We have six of those.", { authorUserId: hallkeeper.id, authorName: "Elaine", authorRole: "hallkeeper" })]);
    renderBoard();
    const place = await card();
    const list = await within(place).findByRole("list", { name: "Messages about Chairs × 10" });
    expect(bodies(place)).toEqual(["Could they be the gilt ones?", "We have six of those."]);
    const [theirs, own] = within(list).getAllByRole("listitem");
    expect(theirs?.textContent).toContain("Ada Example (client)");
    expect(theirs?.dataset["client"]).toBe("true");
    expect(own?.textContent).toContain("You");
    expect(own?.dataset["client"]).toBe("false");
    expect(list.compareDocumentPosition(within(place).getByLabelText("Reply to the client")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Read on the card is not opened in the conversation: nothing is noted as seen.
    expect(mocks.markReceipt).not.toHaveBeenCalled();
  });

  it("reads a conversation longer than one page to its end", async () => {
    mocks.list.mockResolvedValue([asked]);
    const all = Array.from({ length: 230 }, (_, at) => wrote(at + 1, `Line ${String(at + 1)}`));
    mocks.messages.mockImplementation((_threadId: string, query: { readonly after: number; readonly limit: number }) => {
      const page = all.filter((message) => message.cursor > query.after).slice(0, query.limit);
      return Promise.resolve({ thread: null, messages: page, cursor: page[page.length - 1]?.cursor ?? query.after, serverNowMs: Date.now() });
    });
    renderBoard();
    const place = await card();
    await waitFor(() => { expect(bodies(place)).toEqual(["Line 228", "Line 229", "Line 230"]); });
  });

  it("on a shared tablet a colleague's waiting words are not shown, and not as one's own", async () => {
    mocks.list.mockResolvedValue([asked]);
    hold(() => []);
    await enqueueEventDayRequestStep({
      venueId: VENUE, requestId: asked.id, bookingId: GRAND_HALL.bookingId, summary: "Chairs × 10",
      transition: { to: "resolved", outcome: "done", note: "They are along the east wall." }, expectedState: "sent", expectedOwnerUserId: null, commandId: "00000000-0000-4000-8000-0000000000d8",
      authorUserId: GRAHAM.id, authorName: "Graham",
    });
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(await within(hall).findByText(/^Waiting for Graham to sign in on this device/u)).toBeTruthy();
    expect(within(hall).queryByText(/east wall/u)).toBeNull();
  });

  it("names whoever wrote down what the client asked for by phone, and nobody where the client typed it", async () => {
    mocks.list.mockResolvedValue([asked]);
    const byPhone = { ...ASK, body: "Asked by phone.\nChairs × 10 · Soon", authorUserId: FIONA.id, authorName: "Fiona", authorRole: "staff" } as const;
    hold(() => [byPhone]);
    renderBoard();
    expect(await within(await card()).findByText("Asked by phone, written down by Fiona.")).toBeTruthy();
    cleanup();
    hold(() => [{ ...byPhone, authorUserId: hallkeeper.id, authorName: "Elaine", authorRole: "hallkeeper" }]);
    renderBoard();
    expect(await within(await card()).findByText("Asked by phone, written down by you.")).toBeTruthy();
    cleanup();
    hold(() => [ASK, wrote(3, "Could they be the gilt ones?")]);
    renderBoard();
    expect(await within(await card()).findByText("Could they be the gilt ones?")).toBeTruthy();
    expect(screen.queryByText(/by phone/u)).toBeNull();
    cleanup();
    // What the team asked for itself was written down for nobody.
    mocks.list.mockResolvedValue([{ ...asked, requestedByUserId: FIONA.id, requestedByName: "Fiona", requestedByRole: "staff" }]);
    hold(() => [byPhone, wrote(3, "On the way.", { authorUserId: FIONA.id, authorName: "Fiona", authorRole: "staff" })]);
    renderBoard();
    expect(await within(await card()).findByText("On the way.")).toBeTruthy();
    expect(screen.queryByText(/by phone/u)).toBeNull();
  });

  it("shows the newest three, and those before them on a press", async () => {
    mocks.list.mockResolvedValue([asked]);
    hold(() => [ASK, ...[3, 4, 5, 6, 7].map((n) => wrote(n, `Message ${String(n)}`))]);
    renderBoard();
    const place = await card();
    fireEvent.click(await within(place).findByRole("button", { name: "Show the 2 messages before these" }));
    expect(bodies(place)).toEqual(["Message 3", "Message 4", "Message 5", "Message 6", "Message 7"]);
  });

  it("adds what the client writes while the card is open, and says that it came", async () => {
    mocks.list.mockResolvedValue([asked]);
    let thread: readonly Message[] = [ASK];
    hold(() => thread);
    renderBoard();
    const place = await card();
    await waitFor(() => { expect(within(place).queryByText("Reading what was written…")).toBeNull(); });
    expect(bodies(place)).toEqual([]);
    const heard = (threadId: string): RequestsLiveEvent => ({
      kind: "conversation", venueId: VENUE,
      event: {
        type: "conversation.event", venueId: VENUE, kind: "message.sent", threadId, audience: "client-facing", subject: "request",
        bookingId: GRAND_HALL.bookingId, eventId: null, requestId: asked.id, messageId: wrote(3, "").id, cursor: 3, actorUserId: ADA,
        at: "2026-09-26T10:02:00.000Z", serverNowMs: Date.now(),
      },
    });
    const reads = (): number => mocks.messages.mock.calls.filter((call) => call[0] === THREAD).length;
    const before = reads();
    await hear(heard("00000000-0000-4000-8000-00000000c009"));
    expect(reads()).toBe(before);
    thread = [ASK, wrote(3, "Could they be the gilt ones?")];
    await hear(heard(THREAD));
    await waitFor(() => { expect(bodies(place)).toEqual(["Could they be the gilt ones?"]); });
    expect(place.querySelector(".vv-conversation-announcer")?.textContent).toBe("Chairs × 10: new message from Ada Example");
  });

  it("says when what was written could not be read, and reads it on a press", async () => {
    mocks.list.mockResolvedValue([asked]);
    mocks.messages.mockRejectedValue(new ApiError(503, "Unavailable", "UNAVAILABLE"));
    renderBoard();
    const place = await card();
    expect(await within(place).findByText(/What has been written about this could not be read\./u)).toBeTruthy();
    // It can be answered all the same.
    expect(within(place).getByRole("button", { name: "Done" })).toBeTruthy();
    hold(() => [ASK, wrote(3, "Could they be the gilt ones?")]);
    fireEvent.click(within(place).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(bodies(place)).toEqual(["Could they be the gilt ones?"]); });
    expect(within(place).queryByText(/could not be read/u)).toBeNull();
  });
});

describe("what a client wrote that nobody has opened, on the card of its request", () => {
  const THREAD = "00000000-0000-4000-8000-00000000c002";
  const ADA = "00000000-0000-4000-8000-0000000000fd";
  const text = (cursor: number, body: string): Message => ({
    id: `00000000-0000-4000-8000-0000000fe${String(cursor).padStart(3, "0")}`, threadId: THREAD, cursor, kind: "text",
    authorUserId: ADA, authorName: "Ada Example", authorRole: "client", body, createdAt: "2026-09-26T10:32:00.000Z", receipts: [],
  });
  const WORDS = [text(5, "Two are broken."), text(6, "And one is short."), text(7, "The blue ones."), text(8, "By the door.")];
  const finished = venueRequest({
    id: "00000000-0000-4000-8000-0000000000c9", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10, threadId: THREAD,
    requestedByUserId: ADA, requestedByName: "Ada Example", requestedByRole: "client", state: "resolved", outcome: "done",
    outcomeNote: "They are along the east wall.", ownerUserId: GRAHAM.id, ownerName: "Graham", resolvedAt: "2026-09-26T10:20:00.000Z",
    clientWrote: { messageId: text(8, "").id, by: "Ada Example", words: "Two are broken.\nAnd one is short.\nThe blue ones.\nBy the door.", count: 4, at: "2026-09-26T10:32:00.000Z" },
  });
  const card = async (): Promise<HTMLElement> => {
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    return (await within(hall).findByText("Chairs × 10")).closest<HTMLElement>(".vv-request") ?? hall;
  };
  beforeEach(() => {
    mocks.list.mockResolvedValue([finished]);
    mocks.messages.mockImplementation((_threadId: string, query: { readonly after: number }) => {
      const fresh = WORDS.filter((message) => message.cursor > query.after);
      return Promise.resolve({ thread: null, messages: fresh, cursor: fresh[fresh.length - 1]?.cursor ?? query.after, serverNowMs: Date.now() });
    });
  });

  it("says why it is there, how the request was finished and every word, and has no field for an answer", async () => {
    renderBoard();
    const place = await card();
    expect(within(place).getByText("Ada Example wrote after this was finished. Nobody here has opened it yet.")).toBeTruthy();
    expect(within(place).getByText("It was finished as: Done. The words sent with it: “They are along the east wall.”")).toBeTruthy();
    // All four, though a card shows three: none of them is behind a press.
    await waitFor(() => {
      expect([...place.querySelectorAll(".vv-request-words-body")].map((words) => words.textContent)).toEqual(WORDS.map((message) => message.body));
    });
    expect(within(place).queryByRole("textbox")).toBeNull();
    expect(within(place).getAllByRole("button").map((button) => button.textContent)).toEqual(["Seen", "Reopen"]);
  });

  it("is seen by a press: the newest message is marked as read, and the request leaves the board by itself", async () => {
    const answer = held<unknown>();
    mocks.markReceipt.mockReturnValueOnce(answer.promise);
    renderBoard();
    const place = await card();
    fireEvent.click(within(place).getByRole("button", { name: "Seen" }));
    expect(within(place).getByText("Noting that it was seen…")).toBeTruthy();
    expect(within(place).queryByRole("button", { name: "Seen" })).toBeNull();
    expect(mocks.markReceipt.mock.calls).toEqual([[finished.clientWrote?.messageId, { mark: "read" }]]);
    mocks.list.mockResolvedValue([]);
    await answer.land({});
    await waitFor(() => { expect(document.querySelector(".vv-request")).toBeNull(); });
    // It is no step of the request.
    expect(mocks.move).not.toHaveBeenCalled();
  });

  it("says when nobody can tell whether that was saved, and takes the press again", async () => {
    mocks.markReceipt.mockRejectedValueOnce(lostAnswer());
    renderBoard();
    const place = await card();
    fireEvent.click(within(place).getByRole("button", { name: "Seen" }));
    expect((await within(place).findByRole("alert")).textContent).toBe("Nobody can tell whether this was noted as seen. Press “Seen” again when the connection is back.");
    mocks.markReceipt.mockResolvedValueOnce({});
    mocks.list.mockResolvedValue([]);
    fireEvent.click(within(place).getByRole("button", { name: "Seen" }));
    await waitFor(() => { expect(document.querySelector(".vv-request")).toBeNull(); });
    expect(mocks.markReceipt).toHaveBeenCalledTimes(2);
  });

  it("opens the request again on a press, as a request that waits for somebody", async () => {
    const { clientWrote: _heard, ...open } = finished;
    mocks.move.mockResolvedValueOnce({ ...open, state: "reopened", outcome: null, outcomeNote: null, ownerUserId: null, ownerName: null, resolvedAt: null, reopenedAt: "2026-09-26T10:40:00.000Z", updatedAt: "2026-09-26T10:40:00.000Z" });
    renderBoard();
    fireEvent.click(within(await card()).getByRole("button", { name: "Reopen" }));
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledWith(finished.id, expect.objectContaining({ to: "reopened" }), expect.any(String)); });
    expect(await within(await card()).findByLabelText("Reply to the client")).toBeTruthy();
    expect(within(await card()).getByRole("button", { name: "I’ll do it" })).toBeTruthy();
    expect(within(await card()).queryByText(/after this was finished/u)).toBeNull();
  });

  it("names whoever has left the team where the request is still open, and can be answered there and then", async () => {
    mocks.list.mockResolvedValue([{ ...finished, state: "accepted", outcome: null, outcomeNote: null, resolvedAt: null }]);
    renderBoard();
    const place = await card();
    expect(within(place).getByText("Ada Example wrote, and Graham is no longer on the team. Nobody here has opened it yet.")).toBeTruthy();
    expect(within(place).getByRole("button", { name: "Seen" })).toBeTruthy();
    expect(within(place).queryByRole("button", { name: "Reopen" })).toBeNull();
    expect(within(place).getByLabelText("Reply to the client")).toBeTruthy();
  });

  it("says what somebody had written for a request that was finished meanwhile, though its card is back for the client's words", async () => {
    mocks.list.mockResolvedValue([{ ...finished, state: "sent", outcome: null, outcomeNote: null, ownerUserId: null, ownerName: null, resolvedAt: null, clientWrote: null }]);
    renderBoard();
    fireEvent.change(await within(await card()).findByLabelText("Reply to the client"), { target: { value: "They are on" } });
    mocks.list.mockResolvedValue([finished]);
    await hear(CHANGED);
    const place = await card();
    expect(await within(place).findByText("Chairs × 10 is no longer on the board, so what you had written was not sent. What you wrote: “They are on”")).toBeTruthy();
  });
});

describe("the answer on a request's card", () => {
  const ADA = "Ada Example";
  const askedByClient = (overrides: Partial<VenueRequest> = {}): VenueRequest => venueRequest({
    id: "00000000-0000-4000-8000-0000000000c7", bookingId: GRAND_HALL.bookingId, kind: "chairs", quantity: 10,
    requestedByUserId: "00000000-0000-4000-8000-0000000000fd", requestedByName: ADA, requestedByRole: "client", ...overrides,
  });
  const finished = (request: VenueRequest, note: string | null): VenueRequest => ({
    ...request, state: "resolved", outcome: "done", outcomeNote: note, ownerUserId: hallkeeper.id, ownerName: "Elaine", updatedAt: "2026-09-26T10:05:00.000Z",
  });
  const readers = (hall: HTMLElement): string => hall.querySelector(".vv-request-readers")?.textContent ?? "";
  const COULD_NOT = "With no words, “Could not” says only that it could not be done.";
  const NOBODYS = "Finishing it makes it yours.";
  const NOT_SENT = "Chairs × 10 is no longer on the board, so what you had written was not sent. What you wrote: “They are on”";
  const REFUSED = "Your “Done” on Chairs × 10 was not sent. Graham has this now. What you wrote: “They are along the east wall.”";
  const takenByGraham = (request: VenueRequest): VenueRequest => ({ ...request, state: "accepted", ownerUserId: GRAHAM.id, ownerName: "Graham" });
  const notices = (hall: HTMLElement): readonly string[] =>
    [...hall.querySelectorAll<HTMLElement>(".vv-request-notice p")].map((words) => words.textContent ?? "");

  async function field(name: "Reply to the client" | "Note for the team"): Promise<{ readonly hall: HTMLElement; readonly box: HTMLTextAreaElement }> {
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    return { hall, box: await within(hall).findByLabelText<HTMLTextAreaElement>(name) };
  }

  it("sends the words with the outcome in one press, and once", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    const answer = held<VenueRequest>();
    mocks.move.mockReturnValueOnce(answer.promise);
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "  They are along the east wall. " } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    // On its way, nothing can be pressed again and the words can still be read.
    expect(within(hall).getByText("Sending…")).toBeTruthy();
    expect(within(hall).queryByRole("button", { name: "Done" })).toBeNull();
    expect(box.value).toBe("  They are along the east wall. ");
    expect(box.readOnly).toBe(true);
    await answer.land(finished(request, "They are along the east wall."));
    await waitFor(() => { expect(hall.querySelector(".vv-request")).toBeNull(); });

    expect(mocks.move.mock.calls.map((call) => call[1] as unknown)).toEqual([
      { to: "resolved", outcome: "done", note: "They are along the east wall.", expectedOwnerUserId: null },
    ]);
    // Not as a message beside it too.
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
    expect(notices(hall)).toEqual([]);
  });

  it("says “Sending…” on each card until that card's own answer comes, and never that one on its way was not sent", async () => {
    const chairs = askedByClient();
    const tables = askedByClient({ id: "00000000-0000-4000-8000-0000000000c8", kind: "tables", quantity: 2, createdAt: "2026-09-26T09:30:00.000Z" });
    mocks.list.mockResolvedValue([chairs, tables]);
    const first = held<VenueRequest>();
    const second = held<VenueRequest>();
    mocks.move.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const cardIn = (request: VenueRequest): HTMLElement | null => hall.querySelector<HTMLElement>(`[data-request-card="${request.id}"]`);
    const cardOf = (request: VenueRequest): HTMLElement => {
      const card = cardIn(request);
      if (card === null) throw new Error("The request has a card of its own");
      return card;
    };
    await waitFor(() => { expect(cardIn(tables)).toBeTruthy(); });
    fireEvent.change(within(cardOf(chairs)).getByLabelText("Reply to the client"), { target: { value: "They are along the east wall." } });
    fireEvent.click(within(cardOf(chairs)).getByRole("button", { name: "Done" }));
    fireEvent.click(within(cardOf(tables)).getByRole("button", { name: "Seen" }));
    expect(within(cardOf(chairs)).getByText("Sending…")).toBeTruthy();
    expect(within(cardOf(tables)).getByText("Sending…")).toBeTruthy();

    // The second answer comes first, and is the second card's alone.
    const seen: VenueRequest = { ...tables, state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" };
    await second.land(seen);
    await waitFor(() => { expect(within(cardOf(tables)).queryByText("Sending…")).toBeNull(); });
    expect(within(cardOf(chairs)).getByText("Sending…")).toBeTruthy();
    expect(within(cardOf(chairs)).queryByRole("button", { name: "Done" })).toBeNull();

    // The house has the first one's too, and the list says so before its answer does.
    mocks.list.mockResolvedValue([seen]);
    await hear(CHANGED);
    expect(cardIn(chairs)).toBeNull();
    expect(notices(hall)).toEqual([]);
    await first.land(finished(chairs, "They are along the east wall."));
    expect(notices(hall)).toEqual([]);
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
    expect(mocks.move).toHaveBeenCalledTimes(2);
  });

  it("still says “Sending…” to somebody who left the board and came back before the answer did", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    const answer = held<VenueRequest>();
    mocks.move.mockReturnValueOnce(answer.promise);
    renderBoard();
    const before = await field("Reply to the client");
    fireEvent.change(before.box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(before.hall).getByRole("button", { name: "Done" }));
    cleanup();

    renderBoard();
    const { hall, box } = await field("Reply to the client");
    expect(within(hall).getByText("Sending…")).toBeTruthy();
    expect(within(hall).queryByRole("button", { name: "Done" })).toBeNull();
    expect(box.value).toBe("They are along the east wall.");
    mocks.list.mockResolvedValue([]);
    await hear(CHANGED);
    expect(hall.querySelector(".vv-request")).toBeNull();
    expect(notices(hall)).toEqual([]);
    await answer.land(finished(request, "They are along the east wall."));
    expect(notices(hall)).toEqual([]);
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
  });

  it("says “Sending…” to nobody but the person who pressed", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockReturnValueOnce(held<VenueRequest>().promise);
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    expect(within(hall).getByText("Sending…")).toBeTruthy();

    // Somebody else signs in on this page before the answer comes.
    act(() => { useAuthStore.getState().setUser({ ...hallkeeper, id: GRAHAM.id, name: "Graham" }); });
    const his = await field("Reply to the client");
    expect(within(his.hall).queryByText("Sending…")).toBeNull();
    expect(within(his.hall).getByRole("button", { name: "Done" })).toBeTruthy();
    expect(his.box.value).toBe("");
    expect(his.box.readOnly).toBe(false);

    act(() => { useAuthStore.getState().setUser(hallkeeper); });
    const hers = await field("Reply to the client");
    expect(within(hers.hall).getByText("Sending…")).toBeTruthy();
    expect(hers.box.value).toBe("They are along the east wall.");
  });

  it("keeps an answer that nobody answers for 25 seconds, says so also on a board opened meanwhile, and sends that press again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
      const request = askedByClient();
      mocks.list.mockResolvedValue([request]);
      mocks.move.mockReturnValueOnce(held<VenueRequest>().promise);
      renderBoard();
      const before = await field("Reply to the client");
      fireEvent.change(before.box, { target: { value: "They are along the east wall." } });
      fireEvent.click(within(before.hall).getByRole("button", { name: "Done" }));
      cleanup();
      renderBoard();
      const { hall } = await field("Reply to the client");
      await pass(20_000);
      expect(within(hall).getByText("Sending…")).toBeTruthy();
      await pass(6_000);
      expect(within(hall).queryByText("Sending…")).toBeNull();
      expect(within(hall).getByText("Waiting to send: Done")).toBeTruthy();
      expect(within(hall).getByText("With your words: “They are along the east wall.”")).toBeTruthy();
      expect(within(hall).queryByRole("button", { name: "Done" })).toBeNull();

      mocks.move.mockResolvedValueOnce(finished(request, "They are along the east wall."));
      mocks.list.mockResolvedValue([]);
      await pass(30_000);
      expect(mocks.move).toHaveBeenCalledTimes(2);
      expect(mocks.move.mock.calls[1]?.[2]).toBe(mocks.move.mock.calls[0]?.[2]);
      expect(hall.querySelector(".vv-request")).toBeNull();
      expect(notices(hall)).toEqual([]);
      expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says who reads the words, what “Could not” says without them, and whose it becomes, before the press", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    const said = `${ADA}, anyone else linked to this event and the venue’s team read this. ${COULD_NOT} ${NOBODYS}`;
    expect(readers(hall)).toBe(said);
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(hall.querySelector(".vv-request-readers")?.id);
    // The same once there are words: nothing moves under the press that sends them.
    fireEvent.change(box, { target: { value: "There are no more in the house." } });
    expect(readers(hall)).toBe(said);
    fireEvent.change(box, { target: { value: "x".repeat(480) } });
    expect(readers(hall)).toContain("Room for 20 more characters.");
  });

  it("is one line until somebody turns to it, and what is said under it then stays", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    const print = (): HTMLElement => hall.querySelector<HTMLElement>(".vv-request-readers") ?? hall;
    const rows = (one: HTMLTextAreaElement): string | null => one.getAttribute("rows");
    expect(rows(box)).toBe("1");
    expect(print().hidden).toBe(true);
    // A screen reader is told of it from the first, all the same.
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(print().id);
    act(() => { box.focus(); });
    expect(rows(box)).toBe("2");
    expect(print().hidden).toBe(false);
    act(() => { box.blur(); });
    expect(rows(box)).toBe("2");
    expect(print().hidden).toBe(false);
    cleanup();
    // Words kept from before are there to be sent, with what is said of them.
    renderBoard();
    fireEvent.change((await field("Reply to the client")).box, { target: { value: "They are on" } });
    cleanup();
    renderBoard();
    const again = await field("Reply to the client");
    expect(again.box.value).toBe("They are on");
    expect(rows(again.box)).toBe("2");
    expect(again.hall.querySelector<HTMLElement>(".vv-request-readers")?.hidden).toBe(false);
  });

  it("has one leading button: I’ll do it, and Done once there are words to send with it", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    const leading = (): readonly (string | null)[] => [...hall.querySelectorAll("[data-request-card] :is(.vv-request-action--take, .vv-request-action--lead)")].map((button) => button.textContent);
    expect(leading()).toEqual(["I’ll do it"]);
    fireEvent.change(box, { target: { value: "  " } });
    expect(leading()).toEqual(["I’ll do it"]);
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    expect(leading()).toEqual(["Done"]);
    expect(within(hall).getByRole("button", { name: "Done" }).className).toContain("vv-request-action--lead");
    fireEvent.change(box, { target: { value: "" } });
    expect(leading()).toEqual(["I’ll do it"]);
  });

  it("promises no answer to a client who can no longer open the event's page, and says so before a word is written", async () => {
    mocks.list.mockResolvedValue([askedByClient({ threadAudience: "client-facing", clientCanRead: false })]);
    mocks.move.mockResolvedValueOnce({ ...askedByClient(), state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" });
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const REACH = `${ADA} can no longer open this event’s page, so ring or write to them.`;
    const reach = await within(hall).findByText(REACH);
    const box = within(hall).getByLabelText("Note with the answer");
    expect(within(hall).queryByLabelText("Reply to the client")).toBeNull();
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(reach.id);
    expect(readers(hall)).toBe(`Anyone else linked to this event and the venue’s team read this. ${NOBODYS}`);
    // The answer to a step does not say it, and it stays so.
    fireEvent.click(within(hall).getByRole("button", { name: "Seen" }));
    await waitFor(() => { expect(within(hall).queryByRole("button", { name: "Seen" })).toBeNull(); });
    expect(within(hall).getByText(REACH)).toBeTruthy();
    cleanup();
    // They can, or an older server does not say: nothing of it.
    for (const clientCanRead of [true, undefined]) {
      mocks.list.mockResolvedValue([askedByClient({ threadAudience: "client-facing", ...(clientCanRead === undefined ? {} : { clientCanRead }) })]);
      renderBoard();
      await field("Reply to the client");
      expect(screen.queryByText(REACH)).toBeNull();
      cleanup();
    }
  });

  it("says that a request already taken stays its owner's", async () => {
    mocks.list.mockResolvedValue([askedByClient({ state: "accepted", ownerUserId: hallkeeper.id, ownerName: "Elaine" })]);
    renderBoard();
    const { hall } = await field("Reply to the client");
    expect(readers(hall)).not.toContain(NOBODYS);
  });

  it("names no client on a request from the floor: only the team reads it", async () => {
    mocks.list.mockResolvedValue([askedByClient({ requestedByUserId: GRAHAM.id, requestedByName: "Graham", requestedByRole: "hallkeeper" })]);
    renderBoard();
    const { hall } = await field("Note for the team");
    expect(within(hall).queryByLabelText("Reply to the client")).toBeNull();
    expect(readers(hall)).toBe(`${TEAM_READS} ${NOBODYS}`);
  });

  it("names the client on a request that a colleague made where the client reads it, also after a step", async () => {
    const venviewers = askedByClient({
      requestedByUserId: GRAHAM.id, requestedByName: "Sam Example", requestedByRole: "admin", threadAudience: "client-facing",
    });
    mocks.list.mockResolvedValue([venviewers]);
    // The answer to a step does not say who reads the conversation.
    const { threadAudience: _unsaid, ...answered } = venviewers;
    mocks.move.mockResolvedValueOnce({ ...answered, state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" });
    renderBoard();
    const { hall } = await field("Reply to the client");
    const said = `The client, anyone else linked to this event and the venue’s team read this. ${COULD_NOT} ${NOBODYS}`;
    expect(readers(hall)).toBe(said);
    expect(within(hall).queryByLabelText("Note for the team")).toBeNull();
    // Whoever asked is still called what they are.
    expect(hall.querySelector(".vv-request-who")?.textContent).not.toContain("(client)");
    fireEvent.click(within(hall).getByRole("button", { name: "Seen" }));
    await waitFor(() => { expect(within(hall).queryByRole("button", { name: "Seen" })).toBeNull(); });
    await within(hall).findByRole("button", { name: "Done" });
    expect(readers(hall)).toBe(said);
  });

  it("keeps the words for the person who wrote them while the card is off the page", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    renderBoard();
    fireEvent.change((await field("Reply to the client")).box, { target: { value: "They are on" } });
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
    cleanup();
    act(() => { useAuthStore.getState().setUser({ ...hallkeeper, id: GRAHAM.id, name: "Graham" }); });
    renderBoard();
    expect((await field("Reply to the client")).box.value).toBe("");
    cleanup();
    act(() => { useAuthStore.getState().setUser(hallkeeper); });
    renderBoard();
    expect((await field("Reply to the client")).box.value).toBe("They are on");
  });

  it("keeps the words in the field when the press is refused and the request is still open", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT"));
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    mocks.list.mockResolvedValue([takenByGraham(request)]);
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    expect((await within(hall).findByRole("alert")).querySelector("p")?.textContent).toBe(REFUSED);
    expect((await field("Reply to the client")).box.value).toBe("They are along the east wall.");
    // Once, and on the card that was pressed.
    expect(notices(hall)).toEqual([REFUSED]);
    expect(hall.querySelector("[data-request-card] .vv-request-notice")).toBeTruthy();
  });

  it("says it with the words where the slot was closed before the answer was refused, though the request is still open", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    const answer = held<ApiError>();
    mocks.move.mockReturnValueOnce(answer.promise.then((refusal): VenueRequest => { throw refusal; }));
    render(<RequestsProvider><BoardWithOneSlot /></RequestsProvider>);
    const before = await field("Reply to the client");
    fireEvent.change(before.box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(before.hall).getByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("button", { name: "The slot" }));
    mocks.list.mockResolvedValue([takenByGraham(request)]);
    await answer.land(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT"));
    expect(await screen.findByText(REFUSED)).toBeTruthy();

    // Opened again, the slot says it once, on the card that has the words, until it is put away.
    fireEvent.click(screen.getByRole("button", { name: "The slot" }));
    const { hall, box } = await field("Reply to the client");
    await waitFor(() => { expect(notices(hall)).toEqual([REFUSED]); });
    expect(hall.querySelector("[data-request-card] .vv-request-notice")).toBeTruthy();
    expect(within(hall).queryByText("Graham has this now.")).toBeNull();
    expect(box.value).toBe("They are along the east wall.");
    fireEvent.click(within(hall).getByRole("button", { name: "OK" }));
    expect(notices(hall)).toEqual([]);
    expect(box.value).toBe("They are along the east wall.");
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
  });

  it("says a refused answer whatever is pressed on another card, and no longer once it has been sent again", async () => {
    const request = askedByClient();
    const tables = askedByClient({ id: "00000000-0000-4000-8000-0000000000c8", kind: "tables", quantity: 2, createdAt: "2026-09-26T09:30:00.000Z" });
    const seen: VenueRequest = { ...tables, state: "acknowledged", updatedAt: "2026-09-26T10:02:00.000Z" };
    mocks.list.mockResolvedValue([request, tables]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT")).mockResolvedValueOnce(seen);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const cardOf = (asked: VenueRequest): HTMLElement | null => hall.querySelector<HTMLElement>(`[data-request-card="${asked.id}"]`);
    await waitFor(() => { expect(cardOf(tables)).toBeTruthy(); });
    const onCard = (asked: VenueRequest) => within(cardOf(asked) ?? document.createElement("div"));
    fireEvent.change(onCard(request).getByLabelText("Reply to the client"), { target: { value: "They are along the east wall." } });
    fireEvent.click(onCard(request).getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(notices(hall)).toEqual([REFUSED]); });

    fireEvent.click(onCard(tables).getByRole("button", { name: "Seen" }));
    await onCard(tables).findByText(/· Seen/u);
    expect(notices(hall)).toEqual([REFUSED]);

    mocks.move.mockResolvedValueOnce(finished(request, "They are along the east wall."));
    fireEvent.click(onCard(request).getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(cardOf(request)).toBeNull(); });
    expect(notices(hall)).toEqual([]);
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
  });

  it("gives the keyboard to the card when what it says of a refused answer is put away, and keeps the words", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT"));
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    const ok = within(await within(hall).findByRole("alert")).getByRole("button", { name: "OK" });
    ok.focus();
    fireEvent.click(ok);

    expect(within(hall).queryByRole("alert")).toBeNull();
    expect(document.activeElement).toBe(hall.querySelector(".vv-request-what"));
    expect(box.value).toBe("They are along the east wall.");
  });

  it("says that nobody can tell when no answer came and the device could not keep the press", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(lostAnswer());
    queueSeam.full = true;
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    const said = "Nobody can tell whether your “Done” on Chairs × 10 was sent: no clear answer came back, and this device could not keep it to send again. "
      + "Look at the request when the connection is back. What you wrote: “They are along the east wall.”";
    await waitFor(() => { expect(notices(hall)).toEqual([said]); });
    expect(box.value).toBe("They are along the east wall.");
    // The house had it: the request leaves the list, and nothing says that it was not sent.
    mocks.list.mockResolvedValue([]);
    await hear(CHANGED);
    expect(hall.querySelector(".vv-request")).toBeNull();
    expect(notices(hall)).toEqual([said]);
  });

  it("claims no press on a device whose store does not outlast the page: it is said, with its words", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    mocks.move.mockRejectedValueOnce(lostAnswer());
    queueSeam.forgets();
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    await waitFor(() => { expect(notices(hall)[0]).toContain("Nobody can tell whether your “Done” on Chairs × 10 was sent"); });
    expect(within(hall).queryByText(/Waiting to send/u)).toBeNull();
    expect(box.value).toBe("They are along the east wall.");
  });

  it("says that an answer behind a waiting step was not sent when the device could not keep it", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    mocks.move.mockRejectedValue(lostAnswer());
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.click(within(hall).getByRole("button", { name: "Seen" }));
    await within(hall).findByText("Waiting to send: Seen");
    queueSeam.full = true;
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(await within(hall).findByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(notices(hall)).toEqual(["Your “Done” on Chairs × 10 was not sent, and this device could not keep it to send later. Press it again when the connection is back. What you wrote: “They are along the east wall.”"]);
    });
    expect(mocks.move).toHaveBeenCalledTimes(1);
  });

  it("names the step that was refused where its request has left the board, and never calls it an answer", async () => {
    mocks.list.mockResolvedValueOnce([askedByClient()]).mockResolvedValue([]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "This request is finished.", "REQUEST_STATE_CONFLICT"));
    renderBoard();
    const { hall } = await field("Reply to the client");
    fireEvent.click(within(hall).getByRole("button", { name: "I’ll do it" }));
    await waitFor(() => { expect(notices(hall)).toEqual(["Your “I’ll do it” on Chairs × 10 was not sent. This request is finished."]); });
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
  });

  it("says what was written when the press is refused because somebody else had finished it", async () => {
    mocks.list.mockResolvedValueOnce([askedByClient()]).mockResolvedValue([]);
    mocks.move.mockRejectedValueOnce(new ApiError(409, "This request is finished.", "REQUEST_STATE_CONFLICT"));
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    await waitFor(() => {
      expect(notices(hall)).toEqual(["Your “Done” on Chairs × 10 was not sent. This request is finished. What you wrote: “They are along the east wall.”"]);
    });
    expect(hall.querySelector(".vv-request")).toBeNull();
    // The notice has the only copy, so a reload and Sign Out ask first until it is put away.
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
    fireEvent.click(within(hall).getByRole("button", { name: "OK" }));
    expect(notices(hall)).toEqual([]);
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
  });

  it("says what was written when a colleague finishes the request meanwhile, and nothing when nothing was", async () => {
    const other = askedByClient({ id: "00000000-0000-4000-8000-0000000000c8", kind: "tables", quantity: 2, createdAt: "2026-09-26T09:30:00.000Z" });
    mocks.list.mockResolvedValueOnce([askedByClient(), other]).mockResolvedValue([]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    const [box] = await within(hall).findAllByLabelText("Reply to the client");
    if (box === undefined) throw new Error("The chairs have a field of their own");
    fireEvent.change(box, { target: { value: "They are on" } });
    await hear(CHANGED);
    expect(notices(hall)).toEqual([NOT_SENT]);
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
  });

  it("says it with the words where the slot was closed when a colleague finished the request, and once more on the slot", async () => {
    mocks.list.mockResolvedValueOnce([askedByClient()]).mockResolvedValue([]);
    render(<RequestsProvider><BoardWithOneSlot /></RequestsProvider>);
    fireEvent.change((await field("Reply to the client")).box, { target: { value: "They are on" } });
    fireEvent.click(screen.getByRole("button", { name: "The slot" }));
    expect(screen.queryByRole("region", { name: "Requests for Grand Hall" })).toBeNull();
    await hear(CHANGED);
    expect(screen.getByText(NOT_SENT)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "The slot" }));
    expect(notices(await screen.findByRole("region", { name: "Requests for Grand Hall" }))).toEqual([NOT_SENT]);
  });

  it("says it with the words to somebody who was away from the board when a colleague finished the request, until they put it away", async () => {
    mocks.list.mockResolvedValue([askedByClient()]);
    renderBoard();
    fireEvent.change((await field("Reply to the client")).box, { target: { value: "They are on" } });
    cleanup();
    mocks.list.mockResolvedValue([]);

    // Neither coming back nor leaving again unread takes it from them.
    for (const _visit of ["back", "back again"]) {
      renderBoard();
      const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
      await waitFor(() => { expect(notices(hall)).toEqual([NOT_SENT]); });
      expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
      cleanup();
    }
    renderBoard();
    fireEvent.click(await within(await screen.findByRole("region", { name: "Requests for Grand Hall" })).findByRole("button", { name: "OK" }));
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
    expect(screen.queryByText(NOT_SENT)).toBeNull();
  });

  it("never says it by a list that was read for somebody else", async () => {
    const fiona: AuthUser = { ...hallkeeper, id: FIONA.id, name: "Fiona", role: "staff" };
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    act(() => { useAuthStore.getState().setUser(fiona); });
    renderBoard();
    fireEvent.change((await field("Reply to the client")).box, { target: { value: "They are on" } });
    cleanup();

    // Elaine's list has no such request, and it is still up while Fiona's is read.
    act(() => { useAuthStore.getState().setUser(hallkeeper); });
    mocks.list.mockResolvedValue([]);
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    await act(async () => { await Promise.resolve(); });
    const hers = held<readonly VenueRequest[]>();
    mocks.list.mockReturnValue(hers.promise);
    act(() => { useAuthStore.getState().setUser(fiona); });
    expect(notices(hall)).toEqual([]);
    await hers.land([request]);
    expect((await field("Reply to the client")).box.value).toBe("They are on");
    expect(notices(hall)).toEqual([]);
  });

  it("keeps an answer that could not be sent with its words on the device, and sends that press once", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(lostAnswer());
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    expect(await within(hall).findByText("Waiting to send: Done")).toBeTruthy();
    expect(within(hall).getByText("With your words: “They are along the east wall.”")).toBeTruthy();
    // Nothing is left to press twice, and the words are the queue's to keep.
    expect(within(hall).queryByLabelText("Reply to the client")).toBeNull();
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);

    mocks.move.mockResolvedValueOnce(finished(request, "They are along the east wall."));
    mocks.list.mockResolvedValue([]);
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.move).toHaveBeenCalledTimes(2); });
    expect(mocks.move.mock.calls[1]?.[2]).toBe(mocks.move.mock.calls[0]?.[2]);
    expect(mocks.move.mock.calls[1]?.[1]).toMatchObject({ to: "resolved", outcome: "done", note: "They are along the east wall." });
    await waitFor(() => { expect(hall.querySelector(".vv-request")).toBeNull(); });
    expect(notices(hall)).toEqual([]);
  });

  it("gives the words back when an answer kept on the device is refused later", async () => {
    const request = askedByClient();
    mocks.list.mockResolvedValue([request]);
    mocks.move.mockRejectedValueOnce(lostAnswer());
    renderBoard();
    const { hall, box } = await field("Reply to the client");
    fireEvent.change(box, { target: { value: "They are along the east wall." } });
    fireEvent.click(within(hall).getByRole("button", { name: "Done" }));
    await within(hall).findByText("Waiting to send: Done");

    mocks.move.mockRejectedValueOnce(new ApiError(409, "Graham has this now.", "REQUEST_STATE_CONFLICT"));
    mocks.list.mockResolvedValue([{ ...request, state: "accepted", ownerUserId: GRAHAM.id, ownerName: "Graham" }]);
    await act(async () => { window.dispatchEvent(new Event("online")); await Promise.resolve(); });
    await waitFor(() => {
      expect(notices(hall)).toEqual(["Your “Done” on Chairs × 10 was not sent. Graham has this now. What you wrote: “They are along the east wall.”"]);
    });
    expect((await field("Reply to the client")).box.value).toBe("They are along the east wall.");
    // The card has them, so they are one answer and not two.
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
  });

  /** An answer kept on this device from an earlier visit, refused as the board opens. */
  async function refusedOnOpening(request: VenueRequest, why: string): Promise<string> {
    await enqueueEventDayRequestStep({
      venueId: VENUE, requestId: request.id, bookingId: request.bookingId, summary: "Chairs × 10",
      transition: { to: "resolved", outcome: "done", note: "They are along the east wall." }, expectedState: "sent", expectedOwnerUserId: null,
      commandId: "00000000-0000-4000-8000-0000000000d8", authorUserId: hallkeeper.id, authorName: "Elaine",
    });
    mocks.move.mockRejectedValue(new ApiError(409, why, "REQUEST_STATE_CONFLICT"));
    return `Your “Done” on Chairs × 10 was not sent. ${why} What you wrote: “They are along the east wall.”`;
  }

  it("puts the words back on the card when the answer is refused before the list has been read", async () => {
    const request = askedByClient();
    const said = await refusedOnOpening(request, "Graham has this now.");
    const list = held<readonly VenueRequest[]>();
    mocks.list.mockReturnValue(list.promise);
    renderBoard();
    await screen.findAllByText(said);
    await list.land([{ ...request, state: "accepted", ownerUserId: GRAHAM.id, ownerName: "Graham" }]);
    const { hall, box } = await field("Reply to the client");
    expect(box.value).toBe("They are along the east wall.");
    expect(notices(hall)).toEqual([said]);
    // Put away, the notice takes nothing with it.
    fireEvent.click(within(hall).getByRole("button", { name: "OK" }));
    expect(box.value).toBe("They are along the east wall.");
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
  });

  it("keeps the words in what it says when the answer is refused and the request has left the board", async () => {
    const said = await refusedOnOpening(askedByClient(), "This request is finished.");
    renderBoard();
    await screen.findByText(said);
    // The list as it is now has no such request.
    await hear(CHANGED);
    cleanup();
    renderBoard();
    const hall = await screen.findByRole("region", { name: "Requests for Grand Hall" });
    expect(notices(hall)).toEqual([said]);
    expect(unsentWordsNamed(hallkeeper.id)).toEqual(["an answer to a request"]);
    fireEvent.click(within(hall).getByRole("button", { name: "OK" }));
    expect(unsentWordsNamed(hallkeeper.id)).toEqual([]);
  });
});

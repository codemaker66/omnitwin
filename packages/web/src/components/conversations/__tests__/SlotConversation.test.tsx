import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, Thread, VenueRequest } from "@omnitwin/types";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import type { RequestsLiveEvent } from "../../../lib/requests-live.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { SlotConversation, receiptLine } from "../SlotConversation.js";

// ---------------------------------------------------------------------------
// The slot's conversation (goal 19 S4). What it promises the person holding
// the phone: the floor's thread opens on the first note and a resend after a
// failure is the same message; a client-facing thread is badged and nothing
// else is; a message is marked read once, as a fact, and never twice; a tick
// appears only on your own messages and only from the server's receipts; a
// live nudge fetches forward and says so once.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  threads: vi.fn(),
  messages: vi.fn(),
  openThread: vi.fn(),
  sendMessage: vi.fn(),
  markReceipt: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock("../../../api/conversations.js", () => ({
  listThreads: mocks.threads,
  listMessages: mocks.messages,
  openThread: mocks.openThread,
  sendMessage: mocks.sendMessage,
  markReceipt: mocks.markReceipt,
}));
vi.mock("../../../lib/requests-live.js", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/requests-live.js")>("../../../lib/requests-live.js");
  return { ...actual, subscribeRequestsLive: mocks.subscribe };
});

const VENUE = "00000000-0000-4000-8000-00000000a001";
const BOOKING = "00000000-0000-4000-8000-0000000000b1";
const REQUEST = "00000000-0000-4000-8000-0000000000d1";
const FLOOR_THREAD = "00000000-0000-4000-8000-00000000c001";
const REQUEST_THREAD = "00000000-0000-4000-8000-00000000c002";
const MORAG = "00000000-0000-4000-8000-0000000000aa";
const FIONA = "00000000-0000-4000-8000-0000000000f1";

const elaine: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000ff", name: "Elaine", email: "elaine@example.test",
  role: "hallkeeper", platformRole: "none", venueId: VENUE,
};

function thread(over: Partial<Thread> & Pick<Thread, "id" | "audience" | "subject">): Thread {
  return {
    venueId: VENUE, bookingId: BOOKING, eventId: null, requestId: null, subjectUserId: null, title: null,
    createdByUserId: null, messageCount: 0, lastMessageAt: null, lastCursor: 0, createdAt: "2026-10-10T09:00:00.000Z", ...over,
  };
}

function message(over: Partial<Message> & Pick<Message, "id" | "threadId" | "cursor">): Message {
  return {
    kind: "text", authorUserId: MORAG, authorName: "Morag", authorRole: "client",
    body: "Could we have ten more chairs?", createdAt: "2026-10-10T09:05:00.000Z", receipts: [], ...over,
  };
}

function page(threadRow: Thread, rows: readonly Message[]): { thread: Thread; messages: readonly Message[]; cursor: number; serverNowMs: number } {
  const last = rows[rows.length - 1];
  return { thread: threadRow, messages: rows, cursor: last?.cursor ?? 0, serverNowMs: Date.now() };
}

const chairs: VenueRequest = {
  id: REQUEST, venueId: VENUE, bookingId: BOOKING, eventId: null, roomId: "00000000-0000-4000-8000-0000000000a1", roomName: "Grand Hall",
  kind: "chairs", quantity: 10, urgency: "soon", detail: null, requestedByUserId: MORAG, requestedByName: "Morag", requestedByRole: "client",
  audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null,
  escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: REQUEST_THREAD,
  handoverToUserId: null, handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null,
  createdAt: "2026-10-10T09:04:00.000Z", updatedAt: "2026-10-10T09:04:00.000Z",
};

const listeners = new Set<(event: RequestsLiveEvent) => void>();

beforeEach(() => {
  vi.resetAllMocks();
  forgetUnsentWords();
  listeners.clear();
  mocks.subscribe.mockImplementation((listener: (event: RequestsLiveEvent) => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  });
  mocks.threads.mockResolvedValue([]);
  mocks.markReceipt.mockResolvedValue({});
  useAuthStore.getState().setUser(elaine);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

function renderSlot(requests: readonly VenueRequest[] = []): void {
  render(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={requests} />);
}

describe("the floor's notes", () => {
  it("opens the floor's thread on the first note and resends a failed note as the same message", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    mocks.openThread.mockResolvedValue(floor);
    mocks.messages.mockResolvedValue(page(floor, []));
    mocks.sendMessage
      .mockRejectedValueOnce(new Error("The house could not be reached."))
      .mockImplementationOnce((_threadId: string, input: { body: string; idempotencyKey: string }) =>
        Promise.resolve(message({ id: "00000000-0000-4000-8000-00000000e001", threadId: FLOOR_THREAD, cursor: 1, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body: input.body })));
    renderSlot();

    expect(await screen.findByText("No notes yet. The first one opens the floor’s thread for this slot.")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Floor notes" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.change(screen.getByLabelText("Note to the floor"), { target: { value: "Doors at six, chairs out by five." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect((await screen.findByRole("alert")).textContent).toBe("The house could not be reached.");
    expect(screen.getByLabelText("Note to the floor")).toHaveProperty("value", "Doors at six, chairs out by five.");
    expect(mocks.openThread).toHaveBeenCalledWith(VENUE, { audience: "staff-private", subject: "booking", bookingId: BOOKING });

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const list = await screen.findByRole("list", { name: "Messages" });
    expect(within(list).getByText("Doors at six, chairs out by five.")).toBeTruthy();
    expect(mocks.openThread).toHaveBeenCalledTimes(1);
    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
    const keys = mocks.sendMessage.mock.calls.map((call) => (call[1] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
    expect(screen.getByLabelText("Note to the floor")).toHaveProperty("value", "");
  });
});

describe("a note sent while the thread is being read", () => {
  const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
  const doors = message({ id: "00000000-0000-4000-8000-00000000e010", threadId: FLOOR_THREAD, cursor: 5, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "Doors at six." });
  const sent = message({ id: "00000000-0000-4000-8000-00000000e012", threadId: FLOOR_THREAD, cursor: 7, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body: "Chairs out by five." });

  function nudge(event: RequestsLiveEvent): void {
    for (const listener of listeners) listener(event);
  }

  async function send(body: string): Promise<void> {
    fireEvent.change(screen.getByLabelText("Note to the floor"), { target: { value: body } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => { expect(screen.getByLabelText("Note to the floor")).toHaveProperty("value", ""); });
  }

  it("keeps the note on screen when a full read asked before it answers after it", async () => {
    mocks.threads.mockResolvedValue([floor]);
    let answer: (value: unknown) => void = () => undefined;
    mocks.messages
      .mockResolvedValueOnce(page(floor, [doors]))
      .mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    mocks.sendMessage.mockResolvedValue(sent);
    renderSlot();
    await screen.findByText("Doors at six.");
    // The phone comes back: the server has replayed what it missed, and the
    // thread is read again whole. The note is sent while that read is out.
    await act(async () => { nudge({ kind: "caughtUp", cursor: 5 }); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.messages).toHaveBeenCalledTimes(2); });
    await send("Chairs out by five.");
    expect(await screen.findByText("Chairs out by five.")).toBeTruthy();
    // The read was taken before the note was saved, and answers last.
    await act(async () => { answer(page(floor, [doors])); await Promise.resolve(); });
    const list = screen.getByRole("list", { name: "Messages" });
    expect(within(list).getByText("Doors at six.")).toBeTruthy();
    expect(within(list).getByText("Chairs out by five.")).toBeTruthy();
  });

  it("reads on from where reading reached, so a colleague's message just before the note still arrives", async () => {
    // Fiona posts at cursor 6 while Elaine's note is on its way; the note
    // saves at 7. A read forward from the note's 7 would never fetch Fiona's.
    const lights = message({ id: "00000000-0000-4000-8000-00000000e011", threadId: FLOOR_THREAD, cursor: 6, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "And the lights." });
    const thread_ = [doors, lights, sent];
    mocks.threads.mockResolvedValue([floor]);
    mocks.messages
      .mockResolvedValueOnce(page(floor, [doors]))
      .mockImplementation((_threadId: string, query: { after: number }) =>
        Promise.resolve(page(floor, thread_.filter((row) => row.cursor > query.after))));
    mocks.sendMessage.mockResolvedValue(sent);
    renderSlot();
    await screen.findByText("Doors at six.");
    await send("Chairs out by five.");
    await act(async () => {
      nudge({
        kind: "conversation", venueId: VENUE,
        event: {
          type: "conversation.event", venueId: VENUE, kind: "message.sent", threadId: FLOOR_THREAD, audience: "staff-private", subject: "booking",
          bookingId: BOOKING, eventId: null, requestId: null, messageId: lights.id, cursor: 6, actorUserId: FIONA, at: "2026-10-10T09:06:00.000Z", serverNowMs: Date.now(),
        },
      });
      await Promise.resolve();
    });
    expect(await screen.findByText("And the lights.")).toBeTruthy();
    expect(mocks.messages).toHaveBeenLastCalledWith(FLOOR_THREAD, { after: 5, limit: 200 });
    const bodies = within(screen.getByRole("list", { name: "Messages" })).getAllByRole("listitem")
      .map((item) => ["Doors at six.", "And the lights.", "Chairs out by five."].find((body) => (item.textContent ?? "").includes(body)));
    expect(bodies).toEqual(["Doors at six.", "And the lights.", "Chairs out by five."]);
  });
});

describe("what the slot's threads hold", () => {
  const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
  const withClient = thread({ id: "00000000-0000-4000-8000-00000000c003", audience: "client-facing", subject: "booking" });
  const fromFiona = (cursor: number, body: string): Message => message({
    id: `00000000-0000-4000-8000-0000001${String(cursor).padStart(5, "0")}`, threadId: FLOOR_THREAD, cursor, authorUserId: FIONA, authorName: "Fiona", authorRole: "hallkeeper", body,
  });
  const UNREAD = "This conversation could not be read just now.";
  const BEHIND = "This conversation could not be read just now, so what is here may be out of date.";
  const said = (): string => document.querySelector(".vv-conversation-announcer")?.textContent ?? "";
  const rows = (): readonly HTMLElement[] => within(screen.getByRole("list", { name: "Messages" })).getAllByRole("listitem");

  async function arrives(row: Thread, bookingId: string = BOOKING): Promise<void> {
    await act(async () => {
      for (const listener of listeners) {
        listener({
          kind: "conversation", venueId: VENUE,
          event: {
            type: "conversation.event", venueId: VENUE, kind: "message.sent", threadId: row.id, audience: row.audience, subject: row.subject, bookingId,
            eventId: null, requestId: null, messageId: "00000000-0000-4000-8000-00000000e099", cursor: 1, actorUserId: FIONA, at: "2026-10-10T09:06:00.000Z", serverNowMs: Date.now(),
          },
        });
      }
      await Promise.resolve();
    });
  }
  /** A house that answers a read as the real one does: the oldest after the cursor, a page at most. */
  function houseHolds(all: () => readonly Message[]): void {
    mocks.messages.mockImplementation((_threadId: string, query: { readonly after: number; readonly limit: number }) =>
      Promise.resolve(page(floor, all().filter((row) => row.cursor > query.after).slice(0, query.limit))));
  }

  it("shows a colleague's first note to someone already looking at the empty conversation, and says so once", async () => {
    mocks.threads.mockResolvedValueOnce([]).mockResolvedValue([floor]);
    houseHolds(() => [fromFiona(1, "Fire door 3 is wedged, leave it.")]);
    renderSlot();
    await screen.findByText(/^No notes yet/u);
    // One about another booking is none of this slot's business.
    await arrives(floor, "00000000-0000-4000-8000-0000000000b9");
    expect(mocks.threads).toHaveBeenCalledTimes(1);

    await arrives(floor);
    expect(await screen.findByText("Fire door 3 is wedged, leave it.")).toBeTruthy();
    expect(screen.queryByText(/^No notes yet/u)).toBeNull();
    expect(said()).toBe("New message from Fiona");
  });

  it("shows the conversation the office has just opened with the client, and leaves the note being written alone", async () => {
    mocks.threads.mockResolvedValueOnce([floor]).mockResolvedValue([floor, withClient]);
    houseHolds(() => [fromFiona(1, "Doors at six.")]);
    renderSlot();
    await screen.findByText("Doors at six.");
    fireEvent.change(screen.getByLabelText("Note to the floor"), { target: { value: "Keep door 3 shut." } });
    await arrives(withClient);
    expect(await screen.findByRole("tab", { name: /With the client/u })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Floor notes" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByLabelText("Note to the floor")).toHaveProperty("value", "Keep door 3 shut.");
  });

  const long = Array.from({ length: 201 }, (_unused, index) => fromFiona(index + 1, `Note ${String(index + 1)}.`));

  it("reads a long conversation to its newest message, each once, as history and not as news", async () => {
    mocks.threads.mockResolvedValue([floor]);
    houseHolds(() => long);
    renderSlot();
    expect(await screen.findByText("Note 201.")).toBeTruthy();
    expect(rows()).toHaveLength(201);
    expect(mocks.messages.mock.calls.map((call) => (call[1] as { after: number }).after)).toEqual([0, 200]);
    expect(said()).toBe("");
  });

  it("keeps a note sent while the rest of a long conversation is still being read", async () => {
    mocks.threads.mockResolvedValue([floor]);
    let rest: () => void = () => undefined;
    const own = message({ id: "00000000-0000-4000-8000-00000000e012", threadId: FLOOR_THREAD, cursor: 202, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body: "Chairs out by five." });
    mocks.messages.mockResolvedValueOnce(page(floor, long.slice(0, 200)))
      .mockReturnValueOnce(new Promise((resolve) => { rest = () => { resolve(page(floor, long.slice(200))); }; }));
    mocks.sendMessage.mockResolvedValue(own);
    renderSlot();
    await screen.findByText("Note 200.");
    fireEvent.change(screen.getByLabelText("Note to the floor"), { target: { value: own.body } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Chairs out by five.");
    await act(async () => { rest(); await Promise.resolve(); });
    await screen.findByText("Note 201.");
    expect(rows().slice(-3).map((row) => row.querySelector(".vv-message-body")?.textContent)).toEqual(["Note 200.", "Note 201.", "Chairs out by five."]);
  });

  it("says a long conversation may be out of date when the rest of it could not be read, and reads on when asked", async () => {
    mocks.threads.mockResolvedValue([floor]);
    houseHolds(() => long);
    mocks.messages.mockResolvedValueOnce(page(floor, long.slice(0, 200))).mockRejectedValueOnce(new Error("Unavailable"));
    renderSlot();
    expect((await screen.findByText(BEHIND)).getAttribute("role")).toBe("alert");
    expect(rows()).toHaveLength(200);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Note 201.")).toBeTruthy();
    expect(rows()).toHaveLength(201);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("never calls a conversation empty that it could not read", async () => {
    mocks.threads.mockResolvedValue([floor]);
    houseHolds(() => [fromFiona(1, "Doors at six.")]);
    let answer: () => void = () => undefined;
    mocks.messages.mockRejectedValueOnce(new Error("Unavailable"))
      .mockReturnValueOnce(new Promise((resolve) => { answer = () => { resolve(page(floor, [fromFiona(1, "Doors at six.")])); }; }));
    renderSlot();
    expect((await screen.findByText(UNREAD)).getAttribute("role")).toBe("alert");
    expect(screen.queryByText("Nothing said here yet.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Reading…" })).toHaveProperty("disabled", true);
    await act(async () => { answer(); await Promise.resolve(); });
    expect(await screen.findByText("Doors at six.")).toBeTruthy();
    expect(screen.queryByText(UNREAD)).toBeNull();

    // A later read that fails leaves what is there, and says it may be behind.
    mocks.messages.mockRejectedValueOnce(new Error("Unavailable"));
    await arrives(floor);
    expect((await screen.findByText(BEHIND)).getAttribute("role")).toBe("alert");
    expect(screen.getByText("Doors at six.")).toBeTruthy();
  });

  it("does not say that a slot has no notes when its conversations could not be read", async () => {
    mocks.threads.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue([]);
    renderSlot();
    await screen.findByText(UNREAD);
    expect(screen.queryByText(/^No notes yet/u)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/^No notes yet/u)).toBeTruthy();
    expect(screen.queryByText(UNREAD)).toBeNull();
  });
});

describe("audiences", () => {
  it("badges a client-facing request thread, labels its composer for the client, and marks a message read once", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    const asked = thread({ id: REQUEST_THREAD, audience: "client-facing", subject: "request", requestId: REQUEST, title: "Chairs × 10 · Grand Hall", createdAt: "2026-10-10T09:04:00.000Z" });
    mocks.threads.mockResolvedValue([floor, asked]);
    const ask = message({ id: "00000000-0000-4000-8000-00000000e002", threadId: REQUEST_THREAD, cursor: 3, kind: "request" });
    mocks.messages.mockImplementation((threadId: string) => Promise.resolve(threadId === REQUEST_THREAD ? page(asked, [ask]) : page(floor, [])));
    renderSlot([chairs]);

    const floorTab = await screen.findByRole("tab", { name: "Floor notes" });
    expect(within(floorTab).queryByText("Client can read this")).toBeNull();
    // The floor's tab is there before the threads are read; the request's comes with them.
    const requestTab = await screen.findByRole("tab", { name: /Chairs × 10/u });
    expect(within(requestTab).getByText("Client can read this")).toBeTruthy();

    fireEvent.click(requestTab);
    expect(await screen.findByLabelText("Reply to the client")).toBeTruthy();
    expect(await screen.findByText("Could we have ten more chairs?")).toBeTruthy();
    await waitFor(() => { expect(mocks.markReceipt).toHaveBeenCalledWith(ask.id, { mark: "read" }); });
    // A client's message is not "noted" from the floor's side: it is answered.
    expect(screen.queryByRole("button", { name: "Noted" })).toBeNull();

    fireEvent.click(floorTab);
    expect(await screen.findByLabelText("Note to the floor")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Chairs × 10/u }));
    await screen.findByLabelText("Reply to the client");
    expect(mocks.markReceipt).toHaveBeenCalledTimes(1);
  });
});

describe("words not yet sent", () => {
  const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
  const asked = thread({ id: REQUEST_THREAD, audience: "client-facing", subject: "request", requestId: REQUEST, title: "Chairs × 10 · Grand Hall", createdAt: "2026-10-10T09:04:00.000Z" });
  const PRIVATE = "The father is difficult, keep him away from the top table.";
  const REPLY = "Ten more are on their way.";
  const EARLIER_ARRIVED = /first message had already arrived/u;

  function savedAs(threadId: string, cursor: number, body: string): Message {
    return message({ id: `00000000-0000-4000-8000-00000000e1${String(cursor).padStart(2, "0")}`, threadId, cursor, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body });
  }
  function held(): { readonly promise: Promise<Message>; readonly answer: (value: Message) => Promise<void>; readonly refuse: (cause: Error) => Promise<void> } {
    let resolve: (value: Message) => void = () => undefined;
    let reject: (cause: Error) => void = () => undefined;
    const promise = new Promise<Message>((accept, decline) => { resolve = accept; reject = decline; });
    return {
      promise,
      answer: (value) => act(async () => { resolve(value); await Promise.resolve(); }),
      refuse: (cause) => act(async () => { reject(cause); await Promise.resolve(); }),
    };
  }
  const box = (label: string): HTMLTextAreaElement => screen.getByLabelText<HTMLTextAreaElement>(label);
  const type = (label: string, words: string): void => { fireEvent.change(box(label), { target: { value: words } }); };
  const press = (): void => { fireEvent.click(screen.getByRole("button", { name: "Send" })); };
  const sentAt = (index: number): { readonly threadId: string; readonly body: string; readonly key: string } => {
    const call = mocks.sendMessage.mock.calls[index] as [string, { body: string; idempotencyKey: string }];
    return { threadId: call[0], body: call[1].body, key: call[1].idempotencyKey };
  };
  async function openBoth(): Promise<void> {
    mocks.threads.mockResolvedValue([floor, asked]);
    mocks.messages.mockImplementation((threadId: string) => Promise.resolve(page(threadId === REQUEST_THREAD ? asked : floor, [])));
    renderSlot([chairs]);
    await screen.findByRole("tab", { name: /Chairs × 10/u });
  }
  const toClient = (): void => { fireEvent.click(screen.getByRole("tab", { name: /Chairs × 10/u })); };
  const toFloor = (): void => { fireEvent.click(screen.getByRole("tab", { name: "Floor notes" })); };

  it("keeps a private floor note out of the thread the client reads, and each thread's words and key its own", async () => {
    mocks.sendMessage.mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(savedAs(threadId, 1, input.body)));
    await openBoth();
    type("Note to the floor", PRIVATE);
    toClient();
    expect(box("Reply to the client").value).toBe("");
    // The shortcut on the client's thread has nothing of the floor's to send.
    fireEvent.keyDown(box("Reply to the client"), { key: "Enter", ctrlKey: true });
    expect(mocks.sendMessage).not.toHaveBeenCalled();

    type("Reply to the client", REPLY);
    toFloor();
    expect(box("Note to the floor").value).toBe(PRIVATE);
    toClient();
    expect(box("Reply to the client").value).toBe(REPLY);
    fireEvent.keyDown(box("Reply to the client"), { key: "Enter", ctrlKey: true });
    await waitFor(() => { expect(box("Reply to the client").value).toBe(""); });
    expect(sentAt(0)).toMatchObject({ threadId: REQUEST_THREAD, body: REPLY });

    toFloor();
    expect(box("Note to the floor").value).toBe(PRIVATE);
    press();
    await waitFor(() => { expect(box("Note to the floor").value).toBe(""); });
    expect(sentAt(1)).toMatchObject({ threadId: FLOOR_THREAD, body: PRIVATE });
    expect(sentAt(1).key).not.toBe(sentAt(0).key);
  });

  it("says a failed or travelling send only on the thread it was sent to", async () => {
    const sending = held();
    mocks.sendMessage.mockReturnValueOnce(sending.promise);
    await openBoth();
    type("Note to the floor", PRIVATE);
    press();
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveProperty("disabled", true);
    toClient();
    expect(screen.queryByRole("button", { name: "Sending…" })).toBeNull();
    type("Reply to the client", REPLY);
    await sending.refuse(new Error("The house could not be reached."));
    expect(screen.queryByText("The house could not be reached.")).toBeNull();
    expect(box("Reply to the client").value).toBe(REPLY);
    toFloor();
    expect(screen.getByRole("alert").textContent).toBe("The house could not be reached.");
    expect(box("Note to the floor").value).toBe(PRIVATE);
  });

  it("stays on the thread chosen while the floor's first note is still opening its own", async () => {
    let open: (value: Thread) => void = () => undefined;
    mocks.openThread.mockReturnValueOnce(new Promise<Thread>((resolve) => { open = resolve; }));
    mocks.sendMessage.mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(savedAs(threadId, 1, input.body)));
    mocks.threads.mockResolvedValue([asked]);
    mocks.messages.mockImplementation((threadId: string) => Promise.resolve(page(threadId === REQUEST_THREAD ? asked : floor, [])));
    renderSlot([chairs]);
    await screen.findByRole("tab", { name: /Chairs × 10/u });
    type("Note to the floor", PRIVATE);
    press();
    toClient();
    type("Reply to the client", REPLY);
    await act(async () => { open(floor); await Promise.resolve(); });
    await waitFor(() => { expect(mocks.sendMessage).toHaveBeenCalledTimes(1); });
    expect(sentAt(0)).toMatchObject({ threadId: FLOOR_THREAD, body: PRIVATE });
    expect(box("Reply to the client").value).toBe(REPLY);
  });

  it("takes only the words that were sent out of the box when a send lands", async () => {
    const first = held();
    mocks.sendMessage.mockReturnValueOnce(first.promise)
      .mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(savedAs(threadId, 2, input.body)));
    await openBoth();
    type("Note to the floor", "Doors at six.");
    press();
    type("Note to the floor", "Doors at six.\nChairs out by five.");
    await first.answer(savedAs(FLOOR_THREAD, 1, "Doors at six."));
    expect(box("Note to the floor").value).toBe("Chairs out by five.");
    press();
    await waitFor(() => { expect(box("Note to the floor").value).toBe(""); });
    expect(sentAt(1).body).toBe("Chairs out by five.");
    expect(sentAt(1).key).not.toBe(sentAt(0).key);
    const list = screen.getByRole("list", { name: "Messages" });
    expect(within(list).getAllByText("Doors at six.")).toHaveLength(1);
    expect(within(list).getAllByText("Chairs out by five.")).toHaveLength(1);
  });

  it("keeps a new message whole when it only begins with the words that were sent", async () => {
    const first = held();
    mocks.sendMessage.mockReturnValueOnce(first.promise);
    await openBoth();
    type("Note to the floor", "Yes");
    press();
    type("Note to the floor", "");
    type("Note to the floor", "Yes please, both doors.");
    await first.answer(savedAs(FLOOR_THREAD, 1, "Yes"));
    expect(box("Note to the floor").value).toBe("Yes please, both doors.");
  });

  it("does not take a correction for a retry: the first message stands once, the changed words wait to be sent", async () => {
    // The first send was saved and its answer lost; the server answers its key with what it saved.
    mocks.sendMessage
      .mockRejectedValueOnce(new Error("Network error — check your connection"))
      .mockResolvedValueOnce(savedAs(FLOOR_THREAD, 1, "Doors at six."))
      .mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(savedAs(threadId, 2, input.body)));
    await openBoth();
    type("Note to the floor", "Doors at six.");
    press();
    await screen.findByText("Network error — check your connection");
    type("Note to the floor", "Doors at seven.");
    press();
    expect((await screen.findByText(EARLIER_ARRIVED)).getAttribute("role")).toBe("alert");
    expect(sentAt(1).key).toBe(sentAt(0).key);
    expect(box("Note to the floor").value).toBe("Doors at seven.");
    const list = screen.getByRole("list", { name: "Messages" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(1);
    expect(within(list).getByText("Doors at six.")).toBeTruthy();

    press();
    await waitFor(() => { expect(box("Note to the floor").value).toBe(""); });
    expect(sentAt(2)).toMatchObject({ body: "Doors at seven." });
    expect(sentAt(2).key).not.toBe(sentAt(0).key);
    expect(screen.queryByText(EARLIER_ARRIVED)).toBeNull();
  });

  it("sends once however often it is pressed before the answer", async () => {
    const first = held();
    mocks.sendMessage.mockReturnValue(first.promise);
    await openBoth();
    type("Note to the floor", "Doors at six.");
    press();
    fireEvent.keyDown(box("Note to the floor"), { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(box("Note to the floor"), { key: "Enter", ctrlKey: true });
    await first.answer(savedAs(FLOOR_THREAD, 1, "Doors at six."));
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps the words when the slot is closed and opened again, and a send that lands meanwhile takes only its own", async () => {
    const first = held();
    mocks.sendMessage.mockReturnValueOnce(first.promise);
    await openBoth();
    type("Note to the floor", "Doors at six.");
    press();
    type("Note to the floor", "Doors at six. Chairs out by five.");
    cleanup();
    renderSlot([chairs]);
    await screen.findByRole("tab", { name: /Chairs × 10/u });
    // Still on its way: no second press is offered.
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveProperty("disabled", true);
    await first.answer(savedAs(FLOOR_THREAD, 1, "Doors at six."));
    expect(box("Note to the floor").value).toBe("Chairs out by five.");
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("never shows one person's words to the next person signed in on the page", async () => {
    await openBoth();
    type("Note to the floor", PRIVATE);
    act(() => { useAuthStore.getState().setUser({ ...elaine, id: FIONA, name: "Fiona", email: "fiona@example.test" }); });
    expect(box("Note to the floor").value).toBe("");
    act(() => { useAuthStore.getState().setUser(elaine); });
    expect(box("Note to the floor").value).toBe(PRIVATE);
  });
});

describe("receipts", () => {
  it("shows the server's receipts on your own messages only, and lets you note a colleague's", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    mocks.threads.mockResolvedValue([floor]);
    const mine = message({
      id: "00000000-0000-4000-8000-00000000e003", threadId: FLOOR_THREAD, cursor: 1, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper",
      body: "Chairs are out.",
      receipts: [{ messageId: "00000000-0000-4000-8000-00000000e003", recipientUserId: FIONA, recipientName: "Fiona", deliveredAt: "2026-10-10T13:01:00.000Z", readAt: "2026-10-10T13:02:00.000Z", acknowledgedAt: null }],
    });
    const theirs = message({ id: "00000000-0000-4000-8000-00000000e004", threadId: FLOOR_THREAD, cursor: 2, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "Thanks. Doors at six." });
    mocks.messages.mockResolvedValue(page(floor, [mine, theirs]));
    renderSlot();

    const list = await screen.findByRole("list", { name: "Messages" });
    const items = within(list).getAllByRole("listitem");
    expect(within(items[0] as HTMLElement).getByText("Seen by Fiona 14:02")).toBeTruthy();
    expect(within(items[1] as HTMLElement).queryByText(/Seen by|Delivered to/u)).toBeNull();

    fireEvent.click(within(items[1] as HTMLElement).getByRole("button", { name: "Noted" }));
    await waitFor(() => { expect(mocks.markReceipt).toHaveBeenCalledWith(theirs.id, { mark: "acknowledged" }); });
    expect(within(items[1] as HTMLElement).queryByRole("button", { name: "Noted" })).toBeNull();
  });

  it("words a receipt by its strongest fact", () => {
    const base = message({ id: "00000000-0000-4000-8000-00000000e005", threadId: FLOOR_THREAD, cursor: 1, authorUserId: elaine.id, authorName: "Elaine" });
    const receipt = { messageId: base.id, recipientUserId: FIONA, recipientName: "Fiona", deliveredAt: "2026-10-10T13:01:00.000Z", readAt: null, acknowledgedAt: null };
    expect(receiptLine({ ...base, receipts: [receipt] }, elaine.id)).toBe("Delivered to Fiona");
    expect(receiptLine({ ...base, receipts: [{ ...receipt, readAt: "2026-10-10T13:02:00.000Z" }] }, elaine.id)).toBe("Seen by Fiona 14:02");
    expect(receiptLine({ ...base, receipts: [{ ...receipt, readAt: "2026-10-10T13:02:00.000Z", acknowledgedAt: "2026-10-10T13:03:00.000Z" }] }, elaine.id)).toBe("Noted by Fiona");
    expect(receiptLine({ ...base, receipts: [receipt] }, FIONA)).toBeNull();
    expect(receiptLine({ ...base, receipts: [] }, elaine.id)).toBeNull();
  });
});

describe("live", () => {
  it("fetches forward from its cursor on a nudge for the open thread, and says so once", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    mocks.threads.mockResolvedValue([floor]);
    const first = message({ id: "00000000-0000-4000-8000-00000000e006", threadId: FLOOR_THREAD, cursor: 5, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "Doors at six." });
    const second = message({ id: "00000000-0000-4000-8000-00000000e007", threadId: FLOOR_THREAD, cursor: 6, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "And the lights." });
    mocks.messages
      .mockResolvedValueOnce(page(floor, [first]))
      .mockResolvedValueOnce(page(floor, [second]));
    renderSlot();
    await screen.findByText("Doors at six.");

    await act(async () => {
      for (const listener of listeners) {
        listener({
          kind: "conversation", venueId: VENUE,
          event: {
            type: "conversation.event", venueId: VENUE, kind: "message.sent", threadId: FLOOR_THREAD, audience: "staff-private", subject: "booking",
            bookingId: BOOKING, eventId: null, requestId: null, messageId: second.id, cursor: 6, actorUserId: FIONA, at: "2026-10-10T09:06:00.000Z", serverNowMs: Date.now(),
          },
        });
      }
      await Promise.resolve();
    });

    expect(await screen.findByText("And the lights.")).toBeTruthy();
    expect(mocks.messages).toHaveBeenLastCalledWith(FLOOR_THREAD, { after: 5, limit: 200 });
    expect(screen.getByRole("status").textContent).toBe("New message from Fiona");
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Message, MessageReceipt, Thread, VenueRequest } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import type { RequestsLiveEvent } from "../../../lib/requests-live.js";
import { forgetUnsentWords, unsentWordsNamed } from "../../../lib/unsent-words.js";
import { VENUE_TIME_ZONE, formatWallTime } from "../../../pages/diary/lib/board-time.js";
import { CONVERSATION_AGAIN_MS, RECEIPTS_READ_EVERY_MS, SlotConversation, receiptLine } from "../SlotConversation.js";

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
/** Half past two that afternoon at the venue. */
const NOW_MS = Date.parse("2026-10-10T13:30:00.000Z");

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
  render(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={requests} nowMs={NOW_MS} />);
}

describe("the floor's notes", () => {
  it("opens the floor's thread on the first note and resends a failed note as the same message", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    mocks.openThread.mockResolvedValue(floor);
    mocks.messages.mockResolvedValue(page(floor, []));
    mocks.sendMessage
      .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockImplementationOnce((_threadId: string, input: { body: string; idempotencyKey: string }) =>
        Promise.resolve(message({ id: "00000000-0000-4000-8000-00000000e001", threadId: FLOOR_THREAD, cursor: 1, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body: input.body })));
    renderSlot();

    expect(await screen.findByText("No notes yet. The first one opens the floor’s thread for this slot.")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Floor notes" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.change(screen.getByLabelText("Note to the floor"), { target: { value: "Doors at six, chairs out by five." } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect((await screen.findByRole("alert")).textContent).toBe("We could not confirm that this was sent. Send it again: unchanged, it goes once.");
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

describe("each conversation of a slot keeps its own unsent words", () => {
  const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
  const asked = thread({ id: REQUEST_THREAD, audience: "client-facing", subject: "request", requestId: REQUEST, title: "Chairs × 10 · Grand Hall", createdAt: "2026-10-10T09:04:00.000Z" });
  const NOTE = "Doors at six.";
  const REPLY = "Ten more are on their way.";
  const REFUSED = new ApiError(403, "This conversation is closed to you now.", "FORBIDDEN");

  /** A send that answers when the test says so. */
  interface Held { readonly promise: Promise<Message>; readonly land: (threadId: string, body: string) => Promise<void>; readonly fail: () => Promise<void> }
  function held(): Held {
    let resolve: (value: Message) => void = () => undefined;
    let reject: (cause: Error) => void = () => undefined;
    const promise = new Promise<Message>((accept, decline) => { resolve = accept; reject = decline; });
    return {
      promise,
      land: (threadId, body) => act(async () => { resolve(saved(threadId, body)); await Promise.resolve(); }),
      fail: () => act(async () => { reject(REFUSED); await Promise.resolve(); }),
    };
  }
  let savedCount = 0;
  function saved(threadId: string, body: string): Message {
    savedCount += 1;
    return message({ id: `00000000-0000-4000-8000-0000000fe${String(savedCount).padStart(3, "0")}`, threadId, cursor: savedCount, authorUserId: elaine.id, authorName: elaine.name, authorRole: "hallkeeper", body });
  }
  const floorBox = (): HTMLTextAreaElement => screen.getByLabelText<HTMLTextAreaElement>("Note to the floor");
  const clientBox = (): HTMLTextAreaElement => screen.getByLabelText<HTMLTextAreaElement>("Reply to the client");
  const write = (box: HTMLTextAreaElement, words: string): void => { fireEvent.change(box, { target: { value: words } }); };
  const press = (): void => { fireEvent.click(screen.getByRole("button", { name: "Send" })); };
  const toFloor = (): void => { fireEvent.click(screen.getByRole("tab", { name: /^Floor notes/u })); };
  const toClient = (): void => { fireEvent.click(screen.getByRole("tab", { name: /Chairs × 10/u })); };
  function sent(index: number): { readonly to: string; readonly body: string; readonly key: string } {
    const [to, input] = mocks.sendMessage.mock.calls[index] as [string, { body: string; idempotencyKey: string }];
    return { to, body: input.body, key: input.idempotencyKey };
  }
  async function openSlot(rows: readonly Thread[] = [floor, asked]): Promise<ReturnType<typeof render>> {
    mocks.threads.mockResolvedValue(rows);
    mocks.messages.mockImplementation((threadId: string) => Promise.resolve(page(threadId === REQUEST_THREAD ? asked : floor, [])));
    const view = render(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={[chairs]} nowMs={NOW_MS} />);
    await screen.findByRole("tab", { name: /Chairs × 10/u });
    return view;
  }

  it("shows a note only in the floor's box and a reply only in the client's, and has both on return", async () => {
    await openSlot();
    write(floorBox(), NOTE);
    const floors = floorBox();
    toClient();
    expect(clientBox().value).toBe("");
    // A box of its own, with an undo of its own.
    expect(clientBox()).not.toBe(floors);
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    fireEvent.keyDown(clientBox(), { key: "Enter", ctrlKey: true });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    write(clientBox(), REPLY);
    toFloor();
    expect(floorBox().value).toBe(NOTE);
    toClient();
    expect(clientBox().value).toBe(REPLY);
  });

  it("sends the words of the tab shown with Ctrl+Enter, each tab's under its own key", async () => {
    mocks.sendMessage.mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(saved(threadId, input.body)));
    await openSlot();
    write(floorBox(), NOTE);
    toClient();
    write(clientBox(), REPLY);
    fireEvent.keyDown(clientBox(), { key: "Enter", ctrlKey: true });
    await waitFor(() => { expect(clientBox().value).toBe(""); });
    toFloor();
    expect(floorBox().value).toBe(NOTE);
    fireEvent.keyDown(floorBox(), { key: "Enter", ctrlKey: true });
    await waitFor(() => { expect(floorBox().value).toBe(""); });
    expect([sent(0), sent(1)]).toMatchObject([{ to: REQUEST_THREAD, body: REPLY }, { to: FLOOR_THREAD, body: NOTE }]);
    expect(sent(0).key).not.toBe(sent(1).key);
  });

  it("resends after a failure under that tab's first key, whatever was sent in another tab meanwhile", async () => {
    mocks.sendMessage
      .mockRejectedValueOnce(REFUSED)
      .mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(saved(threadId, input.body)));
    await openSlot();
    write(floorBox(), NOTE);
    press();
    await screen.findByText(REFUSED.message);
    toClient();
    write(clientBox(), REPLY);
    press();
    await waitFor(() => { expect(clientBox().value).toBe(""); });
    toFloor();
    press();
    await waitFor(() => { expect(floorBox().value).toBe(""); });
    expect(sent(2)).toEqual(sent(0));
    expect(sent(1).key).not.toBe(sent(0).key);
    // Once it has landed the same words are another message.
    write(floorBox(), NOTE);
    press();
    await waitFor(() => { expect(floorBox().value).toBe(""); });
    expect(sent(3).key).not.toBe(sent(0).key);
  });

  it("empties only the tab a message was sent from when it lands after the tab was changed", async () => {
    const note = held();
    mocks.sendMessage.mockReturnValueOnce(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveProperty("disabled", true);
    toClient();
    // The other tab is not sending, and its words can go meanwhile.
    write(clientBox(), REPLY);
    expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false);
    await note.land(FLOOR_THREAD, NOTE);
    expect(clientBox().value).toBe(REPLY);
    toFloor();
    expect(floorBox().value).toBe("");
    expect(within(screen.getByRole("list", { name: "Messages" })).getByText(NOTE)).toBeTruthy();
  });

  it.each([
    ["words typed after them on the same line", [`${NOTE} Chairs out by five.`], "Chairs out by five."],
    ["words typed after them on a new line", [`${NOTE}\nChairs out by five.`], "Chairs out by five."],
    ["a new message begun in their place", ["", "Doors at seven."], "Doors at seven."],
    ["a new message that begins alike", ["", `${NOTE} Chairs out by five.`], `${NOTE} Chairs out by five.`],
    ["a last word made longer", [`${NOTE}.. or half past`], `${NOTE}.. or half past`],
    ["nothing but a space", [`${NOTE} `], ""],
  ])("takes only what was sent out of the box when it lands, and keeps %s", async (_name, typing, left) => {
    const note = held();
    mocks.sendMessage.mockReturnValueOnce(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    for (const words of typing) write(floorBox(), words);
    await note.land(FLOOR_THREAD, NOTE);
    expect(floorBox().value).toBe(left);
  });

  it("says a failure in the tab it belongs to, marks that tab from the others, and still says it on return", async () => {
    const note = held();
    mocks.sendMessage.mockReturnValueOnce(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    toClient();
    await note.fail();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("tab", { name: "Floor notes Not sent" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Not sent: your message in “Floor notes”");
    toFloor();
    expect(screen.getByRole("alert").textContent).toBe(REFUSED.message);
    expect(floorBox().value).toBe(NOTE);
    // Beside its own words the tab needs no mark.
    expect(screen.getByRole("tab", { name: "Floor notes" })).toBeTruthy();
    toClient();
    toFloor();
    expect(screen.getByRole("alert").textContent).toBe(REFUSED.message);
    // Emptied, the box holds nothing that failed.
    write(floorBox(), "");
    expect(screen.queryByRole("alert")).toBeNull();
    toClient();
    expect(screen.getByRole("tab", { name: "Floor notes" })).toBeTruthy();
  });

  it.each([
    ["puts the words back when they were taken out while they travelled", "", NOTE, REFUSED.message],
    ["leaves a new message begun in their place, and names the one it speaks of", "Doors at seven.", "Doors at seven.",
      `This message was not sent:\n“${NOTE}”\n${REFUSED.message} What you have written since has not been sent either.`],
  ])("when a send fails, %s", async (_name, meanwhile, left, sentence) => {
    const note = held();
    mocks.sendMessage.mockReturnValueOnce(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    write(floorBox(), meanwhile);
    await note.fail();
    expect(floorBox().value).toBe(left);
    expect(screen.getByRole("alert").textContent).toBe(sentence);
  });

  it("says a floor's first note was not sent when its thread could not be opened, whatever stopped it", async () => {
    mocks.openThread.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    await openSlot([asked]);
    write(floorBox(), NOTE);
    press();
    toClient();
    expect(await screen.findByRole("tab", { name: "Floor notes Not sent" })).toBeTruthy();
    toFloor();
    expect(screen.getByRole("alert").textContent).toBe("Network error — check your connection");
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("keeps the floor's first note with the floor's tab while its thread is being opened, and stays on the tab chosen", async () => {
    let open: (value: Thread) => void = () => undefined;
    const note = held();
    mocks.openThread.mockReturnValueOnce(new Promise<Thread>((resolve) => { open = resolve; }));
    mocks.sendMessage.mockReturnValueOnce(note.promise)
      .mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(saved(threadId, input.body)));
    await openSlot([asked]);
    write(floorBox(), NOTE);
    press();
    toClient();
    write(clientBox(), REPLY);
    await act(async () => { open(floor); await Promise.resolve(); });
    expect(clientBox().value).toBe(REPLY);
    await note.fail();
    expect(clientBox().value).toBe(REPLY);
    toFloor();
    expect(screen.getByRole("alert").textContent).toBe(REFUSED.message);
    expect(floorBox().value).toBe(NOTE);
    press();
    await waitFor(() => { expect(floorBox().value).toBe(""); });
    expect(sent(1)).toEqual(sent(0));
    expect(mocks.openThread).toHaveBeenCalledTimes(1);
  });

  it("shows the floor's own words when the thread that was open leaves the list, and keeps its place when it comes back", async () => {
    const view = await openSlot();
    write(floorBox(), NOTE);
    toClient();
    write(clientBox(), REPLY);
    const readWith = async (rows: readonly Thread[], requests: readonly VenueRequest[]): Promise<void> => {
      mocks.threads.mockResolvedValue(rows);
      await act(async () => {
        view.rerender(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={requests} nowMs={NOW_MS} />);
        await Promise.resolve();
      });
    };
    await readWith([floor], []);
    expect(screen.queryByRole("tab", { name: /Chairs × 10/u })).toBeNull();
    expect(floorBox().value).toBe(NOTE);
    write(floorBox(), `${NOTE} Side door too.`);
    await readWith([floor, asked], [chairs]);
    await screen.findByRole("tab", { name: /Chairs × 10/u });
    expect(floorBox().value).toBe(`${NOTE} Side door too.`);
    toClient();
    expect(clientBox().value).toBe(REPLY);
  });

  it("sends once however often it is pressed before the answer", async () => {
    const note = held();
    mocks.sendMessage.mockReturnValue(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    fireEvent.keyDown(floorBox(), { key: "Enter", ctrlKey: true });
    fireEvent.keyDown(floorBox(), { key: "Enter", ctrlKey: true });
    await note.land(FLOOR_THREAD, NOTE);
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  /** The slot is closed, and opened again at the floor's tab. */
  async function closeAndOpen(): Promise<void> {
    cleanup();
    await openSlot();
  }
  const reloadIsAsked = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("has the words of every tab when the slot is closed and opened again, and a send that lands meanwhile takes only its own", async () => {
    const note = held();
    mocks.sendMessage.mockReturnValueOnce(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    write(floorBox(), `${NOTE} Chairs out by five.`);
    toClient();
    write(clientBox(), REPLY);
    await closeAndOpen();
    // Still on its way: no second press is offered.
    expect(screen.getByRole("button", { name: "Sending…" })).toHaveProperty("disabled", true);
    await note.land(FLOOR_THREAD, NOTE);
    expect(floorBox().value).toBe("Chairs out by five.");
    toClient();
    expect(clientBox().value).toBe(REPLY);
    expect(mocks.sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the same message when it is sent again unchanged", NOTE, true],
    ["another message once it is changed", "Doors at seven.", false],
  ])("keeps a message nobody could confirm when the slot is closed and opened again: %s", async (_name, words, same) => {
    mocks.sendMessage
      .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockImplementation((threadId: string, input: { body: string }) => Promise.resolve(saved(threadId, input.body)));
    await openSlot();
    write(floorBox(), NOTE);
    press();
    await screen.findByRole("alert");
    await closeAndOpen();
    expect(screen.getByRole("alert").textContent).toMatch(/^We could not confirm/u);
    expect(floorBox().value).toBe(NOTE);
    write(floorBox(), words);
    press();
    await waitFor(() => { expect(floorBox().value).toBe(""); });
    expect(sent(1).body).toBe(words);
    expect(sent(1).key === sent(0).key).toBe(same);
  });

  it("keeps each slot's words in that slot", async () => {
    await openSlot();
    write(floorBox(), NOTE);
    cleanup();
    render(<SlotConversation bookingId="00000000-0000-4000-8000-0000000000b9" roomName="Saloon" requests={[]} nowMs={NOW_MS} />);
    await screen.findByRole("tab", { name: "Floor notes" });
    expect(floorBox().value).toBe("");
    await closeAndOpen();
    expect(floorBox().value).toBe(NOTE);
  });

  it("shows one person's words, and says how they fared, to nobody else signed in on the page", async () => {
    const note = held();
    mocks.sendMessage.mockReturnValueOnce(note.promise);
    await openSlot();
    write(floorBox(), NOTE);
    press();
    toClient();
    const fiona: AuthUser = { ...elaine, id: FIONA, name: "Fiona", email: "fiona@example.test" };
    act(() => { useAuthStore.getState().setUser(fiona); });
    await note.fail();
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("tab", { name: "Floor notes" })).toBeTruthy();
    toFloor();
    expect(floorBox().value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => { useAuthStore.getState().setUser(elaine); });
    expect(floorBox().value).toBe(NOTE);
    expect(screen.getByRole("alert").textContent).toBe(REFUSED.message);
    // The next person's is a box of its own: undo in it cannot bring these words back.
    const elaines = floorBox();
    act(() => { useAuthStore.getState().setUser(fiona); });
    expect(floorBox()).not.toBe(elaines);
    expect(floorBox().value).toBe("");
  });

  it("has the browser ask before a reload while words are here or on their way, whichever tab holds them", async () => {
    const reply = held();
    mocks.sendMessage.mockReturnValueOnce(reply.promise);
    await openSlot();
    expect(reloadIsAsked()).toBe(false);
    toClient();
    write(clientBox(), REPLY);
    toFloor();
    expect(reloadIsAsked()).toBe(true);
    toClient();
    press();
    // Taken out of the box, they come back if the send fails.
    write(clientBox(), "");
    expect(reloadIsAsked()).toBe(true);
    await reply.land(REQUEST_THREAD, REPLY);
    expect(reloadIsAsked()).toBe(false);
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
  /** From when the messages are, on the line that names the box. */
  const asRead = (): string => document.querySelector(".vv-conversation-writing > .vv-conversation-as-read")?.textContent ?? "no place for it";
  const AS_READ = /^Messages as read at \d{2}:\d{2}$/u;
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

  it("shows the newest list of conversations, though an older one answers after it", async () => {
    let older: () => void = () => undefined;
    mocks.threads.mockReturnValueOnce(new Promise((resolve) => { older = () => { resolve([]); }; })).mockResolvedValue([floor]);
    houseHolds(() => [fromFiona(1, "Fire door 3 is wedged, leave it.")]);
    renderSlot();
    await arrives(floor);
    expect(await screen.findByText("Fire door 3 is wedged, leave it.")).toBeTruthy();
    await act(async () => { older(); await Promise.resolve(); });
    expect(screen.getByText("Fire door 3 is wedged, leave it.")).toBeTruthy();
    expect(screen.queryByText(/^No notes yet/u)).toBeNull();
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

  it("stops reading when a full page brings it no further", async () => {
    mocks.threads.mockResolvedValue([floor]);
    // The same page whatever is asked for; a fifth read would be one without end.
    mocks.messages.mockImplementation(() => (mocks.messages.mock.calls.length < 5
      ? Promise.resolve(page(floor, long.slice(0, 200)))
      : Promise.reject(new Error("Read without end"))));
    renderSlot();
    expect(await screen.findByText("Note 200.")).toBeTruthy();
    await waitFor(() => { expect(mocks.messages).toHaveBeenCalledTimes(2); });
    await act(async () => { await Promise.resolve(); });
    expect(mocks.messages).toHaveBeenCalledTimes(2);
    expect(rows()).toHaveLength(200);
    expect(screen.queryByRole("alert")).toBeNull();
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

    // A later read that fails leaves what is there, and says from when it is: beside the name of the
    // box, and not above it, where somebody may be typing.
    expect(asRead()).toBe("");
    mocks.messages.mockRejectedValueOnce(new Error("Unavailable"));
    await arrives(floor);
    await waitFor(() => { expect(asRead()).toMatch(AS_READ); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByText("Doors at six.")).toBeTruthy();
  });

  describe("while what was read before cannot be read again", () => {
    const AT = "2026-10-10T13:30:00.000Z";
    const settle = async (): Promise<void> => { await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); }); };
    const halfAMinute = async (): Promise<void> => {
      vi.setSystemTime(Date.now() + CONVERSATION_AGAIN_MS);
      act(() => { vi.advanceTimersByTime(CONVERSATION_AGAIN_MS); });
      await settle();
    };
    /** The line is back, and the house has said what was missed: all of it is asked for again. */
    const lineIsBack = async (): Promise<void> => {
      act(() => { for (const listener of listeners) listener({ kind: "caughtUp", cursor: 7 }); });
      await settle();
    };
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"], now: Date.parse(AT) });
      houseHolds(() => [fromFiona(1, "Doors at six.")]);
    });
    afterEach(() => { __resetClockForTests(); vi.useRealTimers(); vi.restoreAllMocks(); });

    it("says from when it is, and asks for it each half minute until it is read, but not while the page is out of sight", async () => {
      mocks.threads.mockResolvedValue([floor]);
      renderSlot();
      await settle();
      expect(screen.getByText("Doors at six.")).toBeTruthy();
      vi.setSystemTime(Date.parse(AT) + 5 * 60_000);
      mocks.threads.mockRejectedValue(new Error("Unavailable"));
      mocks.messages.mockRejectedValue(new Error("Unavailable"));
      await lineIsBack();
      // The list and the thread are both as they were at half past, and not as at the failure.
      expect(asRead()).toBe(`Messages as read at ${formatWallTime(Date.parse(AT), VENUE_TIME_ZONE)}`);

      const asked = { threads: mocks.threads.mock.calls.length, messages: mocks.messages.mock.calls.length };
      await halfAMinute();
      expect(mocks.threads).toHaveBeenCalledTimes(asked.threads + 1);
      expect(mocks.messages).toHaveBeenCalledTimes(asked.messages + 1);
      expect(asRead()).toMatch(AS_READ);

      const sight = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await halfAMinute();
      expect(mocks.threads).toHaveBeenCalledTimes(asked.threads + 1);
      sight.mockReturnValue("visible");

      mocks.threads.mockResolvedValue([floor]);
      houseHolds(() => [fromFiona(1, "Doors at six."), fromFiona(2, "The lift is back.")]);
      await halfAMinute();
      expect(screen.getByText("The lift is back.")).toBeTruthy();
      expect(asRead()).toBe("");
      // Read, it is not asked for by the clock any more.
      const landed = mocks.threads.mock.calls.length;
      await halfAMinute();
      expect(mocks.threads).toHaveBeenCalledTimes(landed);
    });

    it("is as old as its own thread, from when that was asked for, however the list of the threads fares", async () => {
      const after = (minutes: number): number => Date.parse(AT) + minutes * 60_000;
      // This device's clock is ten minutes slow, and the venue's time is what is said.
      observeServerNow(after(10));
      const asReadAfter = (minutes: number): string => `Messages as read at ${formatWallTime(after(10 + minutes), VENUE_TIME_ZONE)}`;
      let listLands: () => void = () => undefined;
      let notesLand: () => void = () => undefined;
      mocks.threads.mockReturnValueOnce(new Promise((resolve) => { listLands = () => { resolve([floor]); }; }));
      mocks.messages.mockReturnValueOnce(new Promise((resolve) => { notesLand = () => { resolve(page(floor, [fromFiona(1, "Doors at six.")])); }; }));
      renderSlot();
      // The list is a minute on its way, and then the notes are.
      vi.setSystemTime(after(1));
      listLands();
      await settle();
      vi.setSystemTime(after(2));
      notesLand();
      await settle();
      expect(screen.getByText("Doors at six.")).toBeTruthy();
      expect(asRead()).toBe("");

      mocks.threads.mockRejectedValue(new Error("Unavailable"));
      mocks.messages.mockRejectedValue(new Error("Unavailable"));
      await lineIsBack();
      expect(asRead()).toBe(asReadAfter(1));
      // The list can be read again, the notes cannot: they are no fresher for it.
      mocks.threads.mockResolvedValue([floor]);
      await halfAMinute();
      expect(asRead()).toBe(asReadAfter(1));
      // The notes can, the list cannot: nothing on the page is old, and the list is asked for all the same.
      mocks.threads.mockRejectedValue(new Error("Unavailable"));
      houseHolds(() => [fromFiona(1, "Doors at six."), fromFiona(2, "The lift is back.")]);
      await lineIsBack();
      expect(screen.getByText("The lift is back.")).toBeTruthy();
      expect(asRead()).toBe("");
      const lists = mocks.threads.mock.calls.length;
      await halfAMinute();
      expect(mocks.threads).toHaveBeenCalledTimes(lists + 1);
      expect(asRead()).toBe("");
    });

    it("goes by the newest read that was asked for, whichever answer comes last", async () => {
      const after = (minutes: number): number => Date.parse(AT) + minutes * 60_000;
      const asReadAfter = (minutes: number): string => `Messages as read at ${formatWallTime(after(minutes), VENUE_TIME_ZONE)}`;
      mocks.threads.mockResolvedValue([floor]);
      renderSlot();
      await settle();
      const answers: { readonly lands: () => void; readonly fails: () => void }[] = [];
      mocks.messages.mockImplementation(() => new Promise((resolve, reject) => {
        answers.push({ lands: () => { resolve(page(floor, [fromFiona(1, "Doors at six.")])); }, fails: () => { reject(new Error("Unavailable")); } });
      }));
      const asked = async (minutes: number): Promise<{ readonly lands: () => Promise<void>; readonly fails: () => Promise<void> }> => {
        vi.setSystemTime(after(minutes));
        await arrives(floor);
        const answer = answers.at(-1);
        return { lands: async () => { answer?.lands(); await settle(); }, fails: async () => { answer?.fails(); await settle(); } };
      };
      // The newer has landed: the older one's failure says nothing about what is on the page.
      let older = await asked(1);
      let newer = await asked(2);
      await newer.lands();
      await older.fails();
      expect(asRead()).toBe("");
      // The newer has failed: the notes are old, and from when the older one was asked for once it lands.
      older = await asked(3);
      newer = await asked(4);
      await newer.fails();
      expect(asRead()).toBe(asReadAfter(2));
      await older.lands();
      expect(asRead()).toBe(asReadAfter(3));
      // An older one that lands after a newer one does not set the time back.
      older = await asked(5);
      newer = await asked(6);
      await newer.lands();
      await older.lands();
      expect(asRead()).toBe("");
      await (await asked(7)).fails();
      expect(asRead()).toBe(asReadAfter(6));
      expect(answers).toHaveLength(7);
    });

    it("keeps saying that there are no notes yet, from when it read that", async () => {
      renderSlot();
      await settle();
      expect(screen.getByText(/^No notes yet/u)).toBeTruthy();
      mocks.threads.mockRejectedValue(new Error("Unavailable"));
      await lineIsBack();
      expect(screen.getByText(/^No notes yet/u)).toBeTruthy();
      expect(screen.queryByText(UNREAD)).toBeNull();
      expect(asRead()).toMatch(AS_READ);
    });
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

  describe("while the page is out of sight", () => {
    const sight = (state: DocumentVisibilityState): void => { vi.spyOn(document, "visibilityState", "get").mockReturnValue(state); };
    const hearsOfIt = (): void => { act(() => { document.dispatchEvent(new Event("visibilitychange")); }); };
    const settle = async (): Promise<void> => { await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); }); };
    const askedFrom = (): readonly number[] => mocks.messages.mock.calls.map((call) => (call[1] as { readonly after: number }).after);
    // What this device has marked as read is remembered from case to case, so a
    // case about marking has messages that no other has shown: cursors from 1001.
    let written: Message[] = [];

    beforeEach(() => {
      mocks.threads.mockResolvedValue([floor]);
      houseHolds(() => written);
    });
    afterEach(() => { vi.restoreAllMocks(); });

    it("marks what came while the page was out of sight as read when it is looked at again, once", async () => {
      const lift = fromFiona(1001, "The lift is out.");
      written = [lift];
      sight("hidden");
      const view = render(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={[]} nowMs={NOW_MS} />);
      await screen.findByText("The lift is out.");
      // The page is told of a change and is still out of sight.
      hearsOfIt();
      expect(mocks.markReceipt).not.toHaveBeenCalled();

      sight("visible");
      hearsOfIt();
      await waitFor(() => { expect(mocks.markReceipt.mock.calls).toEqual([[lift.id, { mark: "read" }]]); });
      hearsOfIt();
      expect(mocks.markReceipt).toHaveBeenCalledTimes(1);

      // Another comes, and the slot is closed before anybody has looked.
      sight("hidden");
      written = [lift, fromFiona(1002, "It is back.")];
      await arrives(floor);
      await screen.findByText("It is back.");
      view.unmount();
      sight("visible");
      hearsOfIt();
      expect(mocks.markReceipt).toHaveBeenCalledTimes(1);
    });

    it("says that a message was read again at the next look when the first word of it was lost", async () => {
      const lift = fromFiona(1003, "The lift is out.");
      written = [lift];
      mocks.markReceipt.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      renderSlot();
      await waitFor(() => { expect(mocks.markReceipt).toHaveBeenCalledTimes(1); });
      await settle();
      hearsOfIt();
      await waitFor(() => { expect(mocks.markReceipt.mock.calls).toEqual([[lift.id, { mark: "read" }], [lift.id, { mark: "read" }]]); });
    });

    it("asks once more for what comes after a message that arrives out of sight, and no further", async () => {
      written = [fromFiona(5, "Doors at six.")];
      sight("hidden");
      const opened = askedFrom().length;
      renderSlot();
      await screen.findByText("Doors at six.");
      await settle();
      // What it held when it was opened out of sight has arrived as well.
      expect(askedFrom().slice(opened)).toContain(5);
      let before = askedFrom().length;
      written = [...written, fromFiona(6, "And the lights.")];
      await arrives(floor);
      await screen.findByText("And the lights.");
      await settle();
      expect(askedFrom().slice(before)).toEqual([5, 6]);

      // Her own note from another phone: she has nobody to tell that it came.
      before = askedFrom().length;
      written = [...written, message({ id: "00000000-0000-4000-8000-00000000e015", threadId: FLOOR_THREAD, cursor: 7, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body: "Both seen to." })];
      await arrives(floor);
      await screen.findByText("Both seen to.");
      await settle();
      expect(askedFrom().slice(before)).toEqual([6]);

      // The whole conversation read again, with nothing in it that is new here.
      before = askedFrom().length;
      await act(async () => {
        for (const listener of listeners) listener({ kind: "caughtUp", cursor: 7 });
        await Promise.resolve();
      });
      await settle();
      expect(askedFrom().slice(before)).toEqual([0]);
    });

    it("asks nothing more about a message that arrives in sight, where it is marked as read at once", async () => {
      written = [fromFiona(5, "Doors at six.")];
      sight("visible");
      renderSlot();
      await screen.findByText("Doors at six.");
      await settle();
      const before = askedFrom().length;
      const lights = fromFiona(1004, "And the lights.");
      written = [...written, lights];
      await arrives(floor);
      await waitFor(() => { expect(mocks.markReceipt).toHaveBeenCalledWith(lights.id, { mark: "read" }); });
      await settle();
      expect(askedFrom().slice(before)).toEqual([5]);
    });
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

  describe("while a message of your own is among the last", () => {
    const OWN = "00000000-0000-4000-8000-00000000e013";
    const receipt: MessageReceipt = { messageId: OWN, recipientUserId: FIONA, recipientName: "Fiona", deliveredAt: "2026-10-10T13:01:00.000Z", readAt: null, acknowledgedAt: null };
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    const before = message({ id: "00000000-0000-4000-8000-00000000e012", threadId: FLOOR_THREAD, cursor: 4, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "Doors at six." });
    const own = (stamps: Partial<MessageReceipt>): Message => message({
      id: OWN, threadId: FLOOR_THREAD, cursor: 5, authorUserId: elaine.id, authorName: "Elaine", authorRole: "hallkeeper", body: "Chairs are out.",
      receipts: [{ ...receipt, ...stamps }],
    });
    const settle = async (): Promise<void> => { await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); }); };
    const pass = async (): Promise<void> => { act(() => { vi.advanceTimersByTime(RECEIPTS_READ_EVERY_MS); }); await settle(); };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      mocks.threads.mockResolvedValue([floor]);
      mocks.messages.mockResolvedValue(page(floor, [before, own({})]));
    });
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

    it("follows what its reader does, reads from that message on, says nothing new, and hears the next colleague once the first has noted it", async () => {
      renderSlot();
      await settle();
      expect(screen.getByText("Delivered to Fiona")).toBeTruthy();
      const opened = mocks.messages.mock.calls.length;

      mocks.messages.mockResolvedValue(page(floor, [own({ readAt: "2026-10-10T13:02:00.000Z" })]));
      await pass();
      expect(mocks.messages.mock.calls.slice(opened)).toEqual([[FLOOR_THREAD, expect.objectContaining({ after: 4 })]]);
      expect(screen.getByText("Seen by Fiona 14:02")).toBeTruthy();
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
      expect(screen.getByRole("status").textContent).toBe("");

      mocks.messages.mockResolvedValue(page(floor, [own({ readAt: "2026-10-10T13:02:00.000Z", acknowledgedAt: "2026-10-10T13:03:00.000Z" })]));
      await pass();
      expect(screen.getByText("Noted by Fiona")).toBeTruthy();

      // Callum opens the slot only now: until then there was nobody else to wait for.
      const stamps = { readAt: "2026-10-10T13:02:00.000Z", acknowledgedAt: "2026-10-10T13:03:00.000Z" };
      mocks.messages.mockResolvedValue(page(floor, [{ ...own({}), receipts: [
        { ...receipt, ...stamps },
        { ...receipt, ...stamps, recipientUserId: "00000000-0000-4000-8000-0000000000ca", recipientName: "Callum" },
      ] }]));
      await pass();
      expect(screen.getByText("Noted by Fiona, Callum")).toBeTruthy();
    });

    it("asks about a message that nobody has opened yet, as the server answers a send, and asks nothing while no message is yours", async () => {
      const unopened: Message = { ...own({}), receipts: [] };
      mocks.messages.mockResolvedValue(page(floor, [before]));
      mocks.sendMessage.mockResolvedValue(unopened);
      renderSlot();
      await settle();
      const opened = mocks.messages.mock.calls.length;
      await pass();
      expect(mocks.messages).toHaveBeenCalledTimes(opened);

      fireEvent.change(screen.getByRole("textbox"), { target: { value: "Chairs are out." } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await settle();
      expect(within(screen.getByRole("list", { name: "Messages" })).getByText("Chairs are out.")).toBeTruthy();
      mocks.messages.mockResolvedValue(page(floor, [unopened]));
      await pass();
      expect(screen.queryByText(/Delivered to|Seen by|Noted by/u)).toBeNull();

      mocks.messages.mockResolvedValue(page(floor, [own({})]));
      await pass();
      expect(screen.getByText("Delivered to Fiona")).toBeTruthy();
    });

    it("passes over no message a colleague saved just before yours", async () => {
      mocks.messages.mockResolvedValue(page(floor, [before]));
      // Elaine's note is the sixth: Fiona's fifth has not reached this screen.
      const sixth = { ...own({}), cursor: 6 };
      mocks.sendMessage.mockResolvedValue({ ...sixth, receipts: [] });
      renderSlot();
      await settle();
      fireEvent.change(screen.getByRole("textbox"), { target: { value: "Chairs are out." } });
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
      await settle();
      const fifth = message({ id: "00000000-0000-4000-8000-00000000e014", threadId: FLOOR_THREAD, cursor: 5, authorUserId: FIONA, authorName: "Fiona", authorRole: "staff", body: "Lift is back." });
      mocks.messages.mockImplementation((_threadId: string, { after }: { after: number }) => Promise.resolve(page(floor, [fifth, sixth].filter((row) => row.cursor > after))));
      await pass();
      expect(screen.getByText("Lift is back.")).toBeTruthy();
      expect(screen.getByRole("status").textContent).toBe("New message from Fiona");
    });

    it("asks again beside a read that is never answered, and never takes back who has seen a message when the older answer comes last", async () => {
      renderSlot();
      await settle();
      let answerLate: (value: ReturnType<typeof page>) => void = () => undefined;
      mocks.messages.mockReturnValueOnce(new Promise<ReturnType<typeof page>>((done) => { answerLate = done; }));
      mocks.messages.mockResolvedValue(page(floor, [own({ readAt: "2026-10-10T13:02:00.000Z" })]));
      await pass();
      const asked = mocks.messages.mock.calls.length;
      await pass();
      await pass();
      await pass();
      expect(mocks.messages).toHaveBeenCalledTimes(asked);
      await pass();
      expect(mocks.messages).toHaveBeenCalledTimes(asked + 1);
      expect(screen.getByText("Seen by Fiona 14:02")).toBeTruthy();

      answerLate(page(floor, [own({})]));
      await settle();
      expect(screen.getByText("Seen by Fiona 14:02")).toBeTruthy();
    });

    it("keeps what it last read when later reads fail, says that it may be behind once two in a row have, and asks nothing while the page is out of sight", async () => {
      renderSlot();
      await settle();
      mocks.messages.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
      await pass();
      // One read lost on a hall's Wi-Fi: nothing comes and goes above the box somebody may be typing in.
      expect(screen.getByText("Delivered to Fiona")).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      await pass();
      expect(screen.getByText("Delivered to Fiona")).toBeTruthy();
      const asRead = (): string => document.querySelector(".vv-conversation-as-read")?.textContent ?? "no place for it";
      expect(asRead()).toMatch(/^Messages as read at \d{2}:\d{2}$/u);
      expect(screen.queryByRole("alert")).toBeNull();
      mocks.messages.mockResolvedValue(page(floor, [own({ readAt: "2026-10-10T13:02:00.000Z" })]));
      await pass();
      expect(screen.getByText("Seen by Fiona 14:02")).toBeTruthy();
      expect(asRead()).toBe("");
      const asked = mocks.messages.mock.calls.length;
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      await pass();
      expect(mocks.messages).toHaveBeenCalledTimes(asked);
    });
  });

  it("words a receipt by its strongest fact", () => {
    const base = message({ id: "00000000-0000-4000-8000-00000000e005", threadId: FLOOR_THREAD, cursor: 1, authorUserId: elaine.id, authorName: "Elaine" });
    const receipt = { messageId: base.id, recipientUserId: FIONA, recipientName: "Fiona", deliveredAt: "2026-10-10T13:01:00.000Z", readAt: null, acknowledgedAt: null };
    expect(receiptLine({ ...base, receipts: [receipt] }, elaine.id, NOW_MS)).toBe("Delivered to Fiona");
    expect(receiptLine({ ...base, receipts: [{ ...receipt, readAt: "2026-10-10T13:02:00.000Z" }] }, elaine.id, NOW_MS)).toBe("Seen by Fiona 14:02");
    expect(receiptLine({ ...base, receipts: [{ ...receipt, readAt: "2026-10-08T13:02:00.000Z" }] }, elaine.id, NOW_MS)).toBe("Seen by Fiona Thu\u00a08\u00a0Oct\u00a0·\u00a014:02");
    expect(receiptLine({ ...base, receipts: [{ ...receipt, readAt: "2026-10-10T13:02:00.000Z", acknowledgedAt: "2026-10-10T13:03:00.000Z" }] }, elaine.id, NOW_MS)).toBe("Noted by Fiona");
    expect(receiptLine({ ...base, receipts: [receipt] }, FIONA, NOW_MS)).toBeNull();
    expect(receiptLine({ ...base, receipts: [] }, elaine.id, NOW_MS)).toBeNull();
  });

  it("says which day a message was sent when it was not today, by the venue's days, and never breaks that over two lines", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    const said = (cursor: number, body: string, createdAt: string): Message =>
      message({ id: `00000000-0000-4000-8000-00000000d00${String(cursor)}`, threadId: FLOOR_THREAD, cursor, body, createdAt });
    mocks.threads.mockResolvedValue([floor]);
    mocks.messages.mockResolvedValue(page(floor, [
      said(1, "Last year's plan is in the folder.", "2025-12-04T14:02:00.000Z"),
      said(2, "The client rang.", "2026-10-08T13:02:00.000Z"),
      // Ten past midnight at the venue, still the ninth by the world's clock.
      said(3, "Alarm set.", "2026-10-09T23:10:00.000Z"),
      said(4, "Chairs are out.", "2026-10-10T13:02:00.000Z"),
    ]));
    const view = render(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={[]} nowMs={NOW_MS} />);
    const whenOf = (words: string): string => {
      const said = screen.getByText(words).closest("li")?.querySelector("time")?.textContent ?? "";
      expect(said).not.toContain(" ");
      return said.replace(/\u00a0/gu, " ");
    };
    await screen.findByText("Chairs are out.");
    expect(whenOf("Last year's plan is in the folder.")).toBe("Thu 4 Dec 2025 · 14:02");
    expect(whenOf("The client rang.")).toBe("Thu 8 Oct · 14:02");
    expect(whenOf("Alarm set.")).toBe("00:10");
    expect(whenOf("Chairs are out.")).toBe("14:02");
    // Left open past midnight, today's messages become yesterday's.
    view.rerender(<SlotConversation bookingId={BOOKING} roomName="Grand Hall" requests={[]} nowMs={NOW_MS + 12 * 3_600_000} />);
    expect(whenOf("Chairs are out.")).toBe("Sat 10 Oct · 14:02");
  });

  it("has its unsent words named at Sign Out, one for each box written in", async () => {
    const floor = thread({ id: FLOOR_THREAD, audience: "staff-private", subject: "booking" });
    const client = thread({ id: "00000000-0000-4000-8000-00000000c003", audience: "client-facing", subject: "booking" });
    mocks.threads.mockResolvedValue([floor, client]);
    mocks.messages.mockResolvedValue(page(floor, []));
    renderSlot();
    fireEvent.click(await screen.findByRole("tab", { name: /With the client/u }));
    expect(unsentWordsNamed(elaine.id)).toEqual([]);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Yes, ten more is fine." } });
    expect(unsentWordsNamed(elaine.id)).toEqual(["a message about a slot"]);
    fireEvent.click(screen.getByRole("tab", { name: "Floor notes" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Ten more chairs." } });
    expect(unsentWordsNamed(elaine.id)).toEqual(["2 messages about slots"]);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " " } });
    expect(unsentWordsNamed(elaine.id)).toEqual(["a message about a slot"]);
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

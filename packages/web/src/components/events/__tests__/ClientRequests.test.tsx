import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientEventScheduleSlot, ConversationSnapshot, Message, Thread, VenueRequest } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { __resetClockForTests, clockSampleCount } from "../../../lib/clock-offset.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { REPLY_FINISHED, REPLY_NOT_CONFIRMED, REPLY_READERS } from "../ClientReply.js";
import {
  ALREADY_OPEN,
  ASK_NOT_CONFIRMED,
  ClientRequests,
  LINK_REVOKED,
  SENT_WAITING,
  preferredSlot,
  slotLabel,
  statusLine,
} from "../ClientRequests.js";

// ---------------------------------------------------------------------------
// The client's requests on their event page (goal 19 S4). What it promises:
// the ask is one gesture on the slot that is live or next; the state shown is
// the house's own, read from the poll; a request that could not be sent keeps
// its draft and its key, so sending again is the same request; a revoked link
// closes the composer at once, in one sentence. And what the house writes for
// the client to read is on the page: the poll fetching a message is what tells
// its sender "Delivered", so nothing fetched may go unshown (client-pages-1).
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  conversation: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  reopen: vi.fn(),
  send: vi.fn(),
}));
vi.mock("../../../api/conversations.js", () => ({
  getEventConversation: mocks.conversation,
  createEventRequest: mocks.create,
  listEventRequests: mocks.list,
  reopenEventRequest: mocks.reopen,
  sendMessage: mocks.send,
}));

const EVENT = "00000000-0000-4000-8000-00000000e001";
const HALL = { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" };
const SALOON = { id: "00000000-0000-4000-8000-0000000000a2", name: "Saloon" };
const THREAD = "00000000-0000-4000-8000-00000000c001";

const morag: AuthUser = {
  id: "00000000-0000-4000-8000-0000000000aa", name: "Morag", email: "morag@example.test", role: "client", platformRole: "none", venueId: null,
};

function slot(bookingId: string, space: typeof HALL, startsAt: string, endsAt: string): ClientEventScheduleSlot {
  return { bookingId, kind: "ink", title: "Three identities", space, startsAt, endsAt };
}

const NOW = Date.now();
const hour = 3_600_000;
const past = slot("00000000-0000-4000-8000-0000000000b1", SALOON, new Date(NOW - 5 * hour).toISOString(), new Date(NOW - 3 * hour).toISOString());
const live = slot("00000000-0000-4000-8000-0000000000b2", HALL, new Date(NOW - hour).toISOString(), new Date(NOW + hour).toISOString());
const later = slot("00000000-0000-4000-8000-0000000000b3", HALL, new Date(NOW + 3 * hour).toISOString(), new Date(NOW + 5 * hour).toISOString());

function snapshot(messages: readonly Message[] = [], threads: readonly Thread[] = []): ConversationSnapshot {
  const last = messages[messages.length - 1];
  return { eventId: EVENT, threads: [...threads], messages: [...messages], cursor: last?.cursor ?? 0, serverNowMs: Date.now() };
}

function made(input: { bookingId: string; kind: VenueRequest["kind"]; quantity: number | null; urgency: VenueRequest["urgency"]; detail: string | null }): VenueRequest {
  return {
    id: "00000000-0000-4000-8000-0000000000d1", venueId: "00000000-0000-4000-8000-00000000a001", bookingId: input.bookingId, eventId: EVENT,
    roomId: HALL.id, roomName: HALL.name, kind: input.kind, quantity: input.quantity, urgency: input.urgency, detail: input.detail,
    requestedByUserId: morag.id, requestedByName: "Morag", requestedByRole: "client", audienceRoles: ["admin", "manager", "staff", "hallkeeper"],
    ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null, escalatedAt: null,
    acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: THREAD, handoverToUserId: null, handoverToName: null,
    handedOverAt: null, underwayAt: null, reopenedAt: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
}

const step = (body: string, cursor: number): Message => ({
  id: `00000000-0000-4000-8000-0000000000e${String(cursor)}`, threadId: THREAD, cursor, kind: "system", authorUserId: null,
  authorName: "Venviewer", authorRole: "system", body, createdAt: new Date().toISOString(), receipts: [],
});

/** Words a person at the house typed into a thread the client can read, at
 *  14:02 in Glasgow on Saturday 10 October 2026. */
const said = (body: string, cursor: number, threadId: string = THREAD): Message => ({
  id: `00000000-0000-4000-8000-0000000000f${String(cursor)}`, threadId, cursor, kind: "text",
  authorUserId: "00000000-0000-4000-8000-0000000000ab", authorName: "Elaine", authorRole: "hallkeeper", body,
  createdAt: "2026-10-10T13:02:00.000Z", receipts: [],
});

let requestsNow: readonly VenueRequest[] = [];
let conversationNow: ConversationSnapshot | (() => Promise<ConversationSnapshot>) = snapshot();

beforeEach(() => {
  vi.resetAllMocks();
  forgetUnsentWords();
  __resetClockForTests();
  requestsNow = [];
  conversationNow = snapshot();
  mocks.list.mockImplementation(() => Promise.resolve(requestsNow));
  mocks.conversation.mockImplementation(() => (typeof conversationNow === "function" ? conversationNow() : Promise.resolve(conversationNow)));
  useAuthStore.getState().setUser(morag);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

function renderRequests(slots: readonly ClientEventScheduleSlot[] = [past, live, later]): void {
  render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={slots} timeZone="Europe/London" pollMs={40} />);
}

describe("asking the house", () => {
  it("asks in one gesture on the live slot, then reads the house's own steps", async () => {
    mocks.create.mockImplementation((_eventId: string, input: Parameters<typeof made>[0]) => {
      const request = made(input);
      requestsNow = [request];
      return Promise.resolve(request);
    });
    renderRequests();

    const region = screen.getByRole("region", { name: "Requests" });
    fireEvent.click(within(region).getByRole("button", { name: "Ask for something" }));
    expect(within(region).getByRole("button", { name: "Chairs" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(region).getByRole("button", { name: "Soon" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(region).getByLabelText("Room and time")).toHaveProperty("value", live.bookingId);
    fireEvent.change(within(region).getByLabelText("How many"), { target: { value: "10" } });
    fireEvent.click(within(region).getByRole("button", { name: "Send it" }));

    const list = await within(region).findByRole("list", { name: "Your requests" });
    expect(within(list).getByText("Chairs × 10")).toBeTruthy();
    expect(within(list).getByText(SENT_WAITING)).toBeTruthy();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null });
    expect(within(region).queryByRole("button", { name: "Send it" })).toBeNull();

    // The house takes it: the poll reads the step in the house's own words.
    conversationNow = snapshot([step("Elaine has seen this.", 1), step("Elaine has this.", 2)]);
    expect(await within(list).findByText("Elaine has this.")).toBeTruthy();
    await waitFor(() => { expect(within(region).getByRole("status").textContent).toBe("Chairs × 10: Elaine has this."); });
  });

  it("asks for 100 chairs when the field holds 1e2", async () => {
    mocks.create.mockImplementation((_eventId: string, input: Parameters<typeof made>[0]) => {
      const request = made(input);
      requestsNow = [request];
      return Promise.resolve(request);
    });
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    fireEvent.click(within(region).getByRole("button", { name: "Ask for something" }));
    fireEvent.change(within(region).getByLabelText("How many"), { target: { value: "1e2" } });
    // The form itself: happy-dom calls "1e2" bad input where a browser accepts it.
    fireEvent.submit(within(region).getByRole("form", { name: "Ask the venue for something" }));

    const list = await within(region).findByRole("list", { name: "Your requests" });
    expect(within(list).getByText("Chairs × 100")).toBeTruthy();
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ kind: "chairs", quantity: 100 });
  });

  it("keeps the draft and the key when the house cannot be reached, and sends again as the same request", async () => {
    mocks.create
      .mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockImplementationOnce((_eventId: string, input: Parameters<typeof made>[0]) => {
        const request = made(input);
        requestsNow = [request];
        return Promise.resolve(request);
      });
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    fireEvent.click(within(region).getByRole("button", { name: "Ask for something" }));
    fireEvent.change(within(region).getByLabelText("How many"), { target: { value: "10" } });
    fireEvent.click(within(region).getByRole("button", { name: "Send it" }));

    expect((await within(region).findByRole("alert")).textContent).toBe(ASK_NOT_CONFIRMED);
    expect(within(region).getByLabelText("How many")).toHaveProperty("value", "10");
    fireEvent.click(within(region).getByRole("button", { name: "Send again" }));
    await within(region).findByRole("list", { name: "Your requests" });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    const keys = mocks.create.mock.calls.map((call) => (call[1] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it("gives no count when the field holds 0", async () => {
    mocks.create.mockImplementation((_eventId: string, input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    fireEvent.click(within(region).getByRole("button", { name: "Ask for something" }));
    fireEvent.change(within(region).getByLabelText("How many"), { target: { value: "0" } });
    fireEvent.submit(within(region).getByRole("form", { name: "Ask the venue for something" }));
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledTimes(1); });
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ kind: "chairs", quantity: null });
  });

  it("sends no quantity for a kind that has none", async () => {
    mocks.create.mockImplementation((_eventId: string, input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    fireEvent.click(within(region).getByRole("button", { name: "Ask for something" }));
    fireEvent.change(within(region).getByLabelText("How many"), { target: { value: "4" } });
    fireEvent.click(within(region).getByRole("button", { name: "Access" }));
    expect(within(region).queryByLabelText("How many")).toBeNull();
    fireEvent.click(within(region).getByRole("button", { name: "Now" }));
    fireEvent.click(within(region).getByRole("button", { name: "Send it" }));
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledTimes(1); });
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ kind: "access", quantity: null, urgency: "now" });
  });

  it("closes the composer the instant the link is revoked, in one sentence", async () => {
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    fireEvent.click(within(region).getByRole("button", { name: "Ask for something" }));
    expect(within(region).getByRole("button", { name: "Send it" })).toHaveProperty("disabled", false);

    conversationNow = () => Promise.reject(new ApiError(403, "This conversation is not yours to read.", "FORBIDDEN"));
    expect((await within(region).findByText(LINK_REVOKED)).textContent).toBe(LINK_REVOKED);
    expect(within(region).getByRole("button", { name: "Send it" })).toHaveProperty("disabled", true);
    // Which rooms the event holds, and when, is no longer this person's to read.
    expect(within(region).queryByLabelText("Room and time")).toBeNull();
  });

  it("says when the house holds no slot yet, and offers nothing to send", () => {
    renderRequests([]);
    const region = screen.getByRole("region", { name: "Requests" });
    expect(within(region).getByText("The venue has not held a slot for this event yet, so there is nothing to ask about.")).toBeTruthy();
    expect(within(region).queryByRole("button", { name: "Ask for something" })).toBeNull();
  });
});

describe("a request written and not yet sent", () => {
  const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const region = (): HTMLElement => screen.getByRole("region", { name: "Requests" });
  const ask = (): void => { fireEvent.click(within(region()).getByRole("button", { name: "Ask for something" })); };
  const howMany = (): HTMLInputElement => within(region()).getByLabelText<HTMLInputElement>("How many");
  const toAdd = (): HTMLInputElement => within(region()).getByLabelText<HTMLInputElement>("Anything to add");
  const write = (box: HTMLInputElement, words: string): void => { fireEvent.change(box, { target: { value: words } }); };
  const press = (name: string): void => { fireEvent.click(within(region()).getByRole("button", { name })); };
  const reloadIsAsked = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  type Asked = Parameters<typeof made>[0] & { readonly idempotencyKey: string };
  const asked = (index: number): Asked => mocks.create.mock.calls[index]?.[1] as Asked;

  /** A house that keeps one request for each key, and answers a key it knows with the request it kept. */
  function house(): { readonly kept: Map<string, VenueRequest>; readonly take: (input: Asked) => VenueRequest } {
    const kept = new Map<string, VenueRequest>();
    return {
      kept,
      take: (input) => {
        const known = kept.get(input.idempotencyKey);
        if (known !== undefined) return known;
        const request = { ...made(input), id: `00000000-0000-4000-8000-0000000000d${String(kept.size + 1)}` };
        kept.set(input.idempotencyKey, request);
        requestsNow = [request, ...requestsNow];
        return request;
      },
    };
  }

  it("does not take a correction for a retry: the first request stands once, the changed one waits to be sent", async () => {
    const { kept, take } = house();
    // The house records the first and its answer is lost on the way back.
    mocks.create.mockImplementationOnce((_eventId: string, input: Asked) => { take(input); return Promise.reject(LOST); })
      .mockImplementation((_eventId: string, input: Asked) => Promise.resolve(take(input)));
    renderRequests();
    ask();
    write(howMany(), "10");
    press("Send it");
    await within(region()).findByRole("button", { name: "Send again" });
    write(howMany(), "12");
    press("Send again");

    expect((await within(region()).findByText(/The venue already has your request for Chairs × 10/u)).getAttribute("role")).toBe("alert");
    expect(asked(1).idempotencyKey).toBe(asked(0).idempotencyKey);
    expect(howMany().value).toBe("12");
    expect([...kept.values()].map((request) => request.quantity)).toEqual([10]);

    press("Send it");
    await waitFor(() => { expect(within(region()).queryByLabelText("How many")).toBeNull(); });
    expect(asked(2)).toMatchObject({ quantity: 12 });
    expect(asked(2).idempotencyKey).not.toBe(asked(0).idempotencyKey);
    const list = within(region()).getByRole("list", { name: "Your requests" });
    expect(within(list).getAllByText(/^Chairs × 1[02]$/u)).toHaveLength(2);
  });

  it.each([
    ["the room", () => { fireEvent.change(within(region()).getByLabelText("Room and time"), { target: { value: later.bookingId } }); }, { bookingId: later.bookingId }],
    ["what is asked for", () => { press("Tables"); }, { kind: "tables" }],
    ["how soon", () => { press("Now"); }, { urgency: "now" }],
  ])("does not take a request sent again with %s changed for the one the house holds", async (_what, change, changed) => {
    const { kept, take } = house();
    mocks.create.mockImplementationOnce((_eventId: string, input: Asked) => { take(input); return Promise.reject(LOST); })
      .mockImplementation((_eventId: string, input: Asked) => Promise.resolve(take(input)));
    renderRequests();
    ask();
    write(toAdd(), "By the north door.");
    press("Send it");
    await within(region()).findByRole("button", { name: "Send again" });
    change();
    press("Send again");

    expect((await within(region()).findByText(/The venue already has your request for Chairs/u)).getAttribute("role")).toBe("alert");
    expect(kept.size).toBe(1);
    press("Send it");
    await waitFor(() => { expect(within(region()).queryByLabelText("Anything to add")).toBeNull(); });
    expect(asked(2)).toMatchObject({ detail: "By the north door.", ...changed });
    expect(kept.size).toBe(2);
  });

  it("has the browser ask before a reload once a number is given, with nothing else written", () => {
    renderRequests();
    ask();
    expect(reloadIsAsked()).toBe(false);
    write(howMany(), "10");
    expect(reloadIsAsked()).toBe(true);
  });

  it("keeps what was changed while the request was on its way, and says the house has the first", async () => {
    const { take } = house();
    let land: () => void = () => undefined;
    mocks.create.mockImplementationOnce((_eventId: string, input: Asked) => new Promise<VenueRequest>((resolve) => { land = () => { resolve(take(input)); }; }));
    renderRequests();
    ask();
    write(toAdd(), "By the north door.");
    press("Send it");
    write(toAdd(), "By the north door, with the red seats.");
    await act(async () => { land(); await Promise.resolve(); });
    expect(await within(region()).findByText(/The venue already has your request for Chairs/u)).toBeTruthy();
    expect(toAdd().value).toBe("By the north door, with the red seats.");
    expect(within(region()).getByRole("button", { name: "Send it" })).toHaveProperty("disabled", false);
  });

  it("a question half written stays on the page when the event is called off meanwhile", async () => {
    const { rerender } = render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} />);
    ask();
    write(toAdd(), "By the north door.");
    // The schedule is read again: the venue has the event down as not going ahead.
    rerender(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} ended />);
    await waitFor(() => { expect(mocks.list).toHaveBeenCalled(); });
    expect(toAdd().value).toBe("By the north door.");
    expect(reloadIsAsked()).toBe(true);
    // Put away, nothing more is offered: there is no day left to ask for.
    press("Not now");
    expect(screen.queryByRole("button", { name: "Ask for something" })).toBeNull();
  });

  it("a finished request of an event that is called off does not lead to another", async () => {
    requestsNow = [{ ...made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null }), state: "resolved", outcome: "done", ownerName: "Elaine", resolvedAt: new Date(NOW).toISOString() }];
    const { rerender } = render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} />);
    expect(await screen.findByRole("button", { name: "Ask for something else" })).toBeTruthy();
    rerender(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} ended />);
    expect(screen.getByRole("list", { name: "Your requests" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask for something else" })).toBeNull();
  });

  it("an event that is called off, its slots let go, is not said to be waiting for one", async () => {
    conversationNow = snapshot([said("Your deposit goes back to you this week.", 5)], []);
    requestsNow = [made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null })];
    render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[]} timeZone="Europe/London" pollMs={40} ended />);
    expect(await screen.findByRole("list", { name: "Your requests" })).toBeTruthy();
    expect(screen.queryByText(/has not held a slot/u)).toBeNull();
  });

  it("keeps the words, and the key of a send nobody could confirm, when the form is put away and opened again", async () => {
    const { kept, take } = house();
    mocks.create.mockImplementationOnce((_eventId: string, input: Asked) => { take(input); return Promise.reject(LOST); })
      .mockImplementation((_eventId: string, input: Asked) => Promise.resolve(take(input)));
    renderRequests();
    ask();
    write(toAdd(), "By the north door.");
    press("Send it");
    await within(region()).findByRole("alert");
    expect(reloadIsAsked()).toBe(true);
    press("Not now");
    expect(within(region()).queryByLabelText("Anything to add")).toBeNull();
    // Nobody can tell whether the house has it: put away, it still holds up a reload.
    expect(reloadIsAsked()).toBe(true);
    ask();
    expect(toAdd().value).toBe("By the north door.");
    press("Send again");
    await waitFor(() => { expect(within(region()).queryByLabelText("Anything to add")).toBeNull(); });
    expect(asked(1).idempotencyKey).toBe(asked(0).idempotencyKey);
    expect(kept.size).toBe(1);
    // Sent, it is let go: the next form starts empty.
    expect(reloadIsAsked()).toBe(false);
    ask();
    expect(toAdd().value).toBe("");
    // Never sent, and put away by the person, it holds up nothing.
    write(toAdd(), "By the south door.");
    expect(reloadIsAsked()).toBe(true);
    press("Not now");
    expect(reloadIsAsked()).toBe(false);
  });

  it("opens the form again to say so when a request put away on its way did not go", async () => {
    let refuse: () => void = () => undefined;
    mocks.create.mockImplementationOnce(() => new Promise<VenueRequest>((_resolve, reject) => { refuse = () => { reject(LOST); }; }));
    renderRequests();
    ask();
    write(toAdd(), "By the north door.");
    press("Send it");
    press("Not now");
    expect(reloadIsAsked()).toBe(true);
    await act(async () => { refuse(); await Promise.resolve(); });
    expect((await within(region()).findByRole("alert")).textContent).toBe(ASK_NOT_CONFIRMED);
    expect(toAdd().value).toBe("By the north door.");
  });

  it("does not move a request to another room when the one chosen is no longer held", () => {
    const { rerender } = render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live, later]} timeZone="Europe/London" pollMs={40} />);
    ask();
    write(toAdd(), "By the north door.");
    const room = within(region()).getByLabelText("Room and time");
    fireEvent.change(room, { target: { value: later.bookingId } });
    rerender(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} />);
    expect(room).toHaveProperty("value", "");
    // On a line of its own, where a phone shows the whole of it, and said aloud.
    const notHeld = within(region()).getByRole("alert");
    expect(notHeld.textContent).toBe("That slot is no longer held. Choose another.");
    expect(room.getAttribute("aria-describedby")).toBe(notHeld.id);
    expect(within(region()).getByRole("button", { name: "Send it" })).toHaveProperty("disabled", true);
    expect(toAdd().value).toBe("By the north door.");
    fireEvent.change(room, { target: { value: live.bookingId } });
    expect(within(region()).getByRole("button", { name: "Send it" })).toHaveProperty("disabled", false);
    expect(within(region()).queryByRole("alert")).toBeNull();
  });
});

describe("the slot suggested on a phone whose clock is wrong", () => {
  // The phone is an hour fast: by it the Saloon has begun, but in the venue the Hall has 15 minutes left.
  const minute = 60_000;
  const hallNow = slot("00000000-0000-4000-8000-0000000000b4", HALL, new Date(NOW - 180 * minute).toISOString(), new Date(NOW - 45 * minute).toISOString());
  const saloonNext = slot("00000000-0000-4000-8000-0000000000b5", SALOON, new Date(NOW - 15 * minute).toISOString(), new Date(NOW + 120 * minute).toISOString());
  const venueNow = (): ConversationSnapshot => ({ ...snapshot(), serverNowMs: Date.now() - hour });
  const room = (): HTMLSelectElement => screen.getByLabelText<HTMLSelectElement>("Room and time");
  const ask = (): void => { fireEvent.click(screen.getByRole("button", { name: "Ask for something" })); };

  it("is the room in use by the venue's clock, and is the one asked for", async () => {
    let read: () => void = () => undefined;
    conversationNow = () => new Promise<ConversationSnapshot>((resolve) => { read = () => { resolve(venueNow()); }; });
    mocks.create.mockImplementation((_eventId: string, input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[hallNow, saloonNext]} timeZone="Europe/London" pollMs={60_000} />);
    // Asked before the house's clock was read: put right as soon as it is.
    ask();
    await act(async () => { read(); await Promise.resolve(); });
    await waitFor(() => { expect(room().value).toBe(hallNow.bookingId); });
    fireEvent.click(screen.getByRole("button", { name: "Send it" }));
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledTimes(1); });
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ bookingId: hallNow.bookingId });
  });

  it("stays the room something was written beside when the venue's clock is read only afterwards, and is the one asked for", async () => {
    let read: () => void = () => undefined;
    conversationNow = () => new Promise<ConversationSnapshot>((resolve) => { read = () => { resolve(venueNow()); }; });
    mocks.create.mockImplementation((_eventId: string, input: Parameters<typeof made>[0]) => Promise.resolve(made(input)));
    render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[hallNow, saloonNext]} timeZone="Europe/London" pollMs={60_000} />);
    ask();
    // Nothing has been read yet, so the phone's own clock makes the suggestion.
    expect(room().value).toBe(saloonNext.bookingId);
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "10" } });
    await act(async () => { read(); await Promise.resolve(); });
    await waitFor(() => { expect(clockSampleCount()).toBe(1); });
    expect(room().value).toBe(saloonNext.bookingId);
    fireEvent.click(screen.getByRole("button", { name: "Send it" }));
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledTimes(1); });
    expect(mocks.create.mock.calls[0]?.[1]).toMatchObject({ bookingId: saloonNext.bookingId, quantity: 10 });
  });

  it("is not swapped for another when the schedule changes before the venue's clock was read", () => {
    conversationNow = () => new Promise<ConversationSnapshot>(() => undefined);
    const { rerender } = render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[hallNow, saloonNext]} timeZone="Europe/London" pollMs={60_000} />);
    ask();
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "10" } });
    rerender(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[hallNow]} timeZone="Europe/London" pollMs={60_000} />);
    expect(clockSampleCount()).toBe(0);
    expect(room().value).toBe("");
    expect(screen.getByRole("button", { name: "Send it" })).toHaveProperty("disabled", true);
  });

  it("stays the room it was once something is written beside it, whatever the schedule holds later", async () => {
    conversationNow = () => Promise.resolve(venueNow());
    const { rerender } = render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[hallNow, saloonNext]} timeZone="Europe/London" pollMs={40} />);
    await waitFor(() => { expect(mocks.conversation.mock.calls.length).toBeGreaterThan(1); });
    ask();
    fireEvent.change(screen.getByLabelText("Anything to add"), { target: { value: "By the stage." } });
    rerender(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[saloonNext]} timeZone="Europe/London" pollMs={40} />);
    expect(room().value).toBe("");
    expect(screen.getByRole("button", { name: "Send it" })).toHaveProperty("disabled", true);
  });

  it("is the room in use when the form is opened again, not when it was first opened", () => {
    conversationNow = () => new Promise<ConversationSnapshot>(() => undefined);
    renderRequests();
    ask();
    expect(room().value).toBe(live.bookingId);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    const clock = vi.spyOn(Date, "now").mockReturnValue(NOW + 4 * hour);
    ask();
    expect(room().value).toBe(later.bookingId);
    clock.mockRestore();
  });

  it("leaves a room chosen by hand alone while the page goes on reading", async () => {
    conversationNow = () => Promise.resolve(venueNow());
    renderRequests([hallNow, saloonNext]);
    await waitFor(() => { expect(mocks.conversation.mock.calls.length).toBeGreaterThan(1); });
    ask();
    expect(room().value).toBe(hallNow.bookingId);
    fireEvent.change(room(), { target: { value: saloonNext.bookingId } });
    const polls = mocks.conversation.mock.calls.length;
    await waitFor(() => { expect(mocks.conversation.mock.calls.length).toBeGreaterThan(polls + 1); });
    expect(room().value).toBe(saloonNext.bookingId);
  });
});

describe("reading what the house wrote", () => {
  const chairs = (): VenueRequest => made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null });

  it("shows a reply from the floor under the request it answers, with who wrote it and when", async () => {
    requestsNow = [chairs()];
    conversationNow = snapshot([step("Elaine has seen this.", 1), said("We can only spare 6. Is that all right?", 2)]);
    renderRequests();

    const list = await screen.findByRole("list", { name: "Your requests" });
    const request = within(list).getByText("Chairs × 10").closest("li") as HTMLElement;
    const messages = await within(request).findByRole("list", { name: "Messages about Chairs × 10" });
    expect(within(messages).getByText("We can only spare 6. Is that all right?")).toBeTruthy();
    expect(within(messages).getByText("Elaine")).toBeTruthy();
    expect(within(messages).getByText("Sat 10 Oct · 14:02")).toBeTruthy();
    // Words are not a step: the line above still reads the house's latest step.
    expect(within(request).getByText("Elaine has seen this.")).toBeTruthy();
  });

  it("shows the outcome the house recorded at once, whatever older step the page has read, and once only", async () => {
    const request = { ...chairs(), state: "accepted" as const, ownerName: "Elaine" };
    requestsNow = [request];
    conversationNow = snapshot([step("Elaine has this.", 2)]);
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    expect(await within(region).findByText("Elaine has this.")).toBeTruthy();

    // The house finishes it another way; the messages cannot be read just now.
    conversationNow = () => Promise.reject(new ApiError(503, "Unavailable", "UNAVAILABLE"));
    requestsNow = [{ ...request, state: "resolved", outcome: "substituted", outcomeNote: "Benches instead.", updatedAt: new Date(Date.now() + 1_000).toISOString() }];
    expect(await within(region).findByText("Done another way: Benches instead.")).toBeTruthy();
    expect(within(region).queryByText("Elaine has this.")).toBeNull();
    expect((await within(region).findByText(/may be out of date/u)).getAttribute("role")).toBe("alert");

    // They are read again: the same outcome, in the step's own words.
    conversationNow = snapshot([step("Elaine has this.", 2), { ...step("Done another way: Benches instead.", 3), createdAt: new Date(Date.now() + 1_000).toISOString() }]);
    await waitFor(() => { expect(within(region).queryByText(/may be out of date/u)).toBeNull(); });
    expect(within(region).getAllByText("Done another way: Benches instead.")).toHaveLength(1);
  });

  it.each(["messages", "requests"] as const)("says that the %s could not be read rather than letting a request look unanswered", async (failing) => {
    requestsNow = [chairs()];
    const unavailable = (): Promise<never> => Promise.reject(new ApiError(503, "Unavailable", "UNAVAILABLE"));
    if (failing === "messages") conversationNow = unavailable;
    else mocks.list.mockImplementation(unavailable);
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    expect((await within(region).findByText(/What the venue has written could not be read/u)).getAttribute("role")).toBe("alert");
    conversationNow = snapshot([step("Elaine has this.", 2)]);
    mocks.list.mockImplementation(() => Promise.resolve(requestsNow));
    expect(await within(region).findByText("Elaine has this.")).toBeTruthy();
    await waitFor(() => { expect(within(region).queryByText(/could not be read/u)).toBeNull(); });
  });

  it("says once that a message has come, when it arrives on a later poll", async () => {
    requestsNow = [chairs()];
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    await within(region).findByRole("list", { name: "Your requests" });
    await waitFor(() => { expect(mocks.conversation).toHaveBeenCalled(); });
    expect(within(region).getByRole("status").textContent).toBe("");

    conversationNow = snapshot([said("We can only spare 6. Is that all right?", 2)]);
    expect(await within(region).findByText("We can only spare 6. Is that all right?")).toBeTruthy();
    await waitFor(() => { expect(within(region).getByRole("status").textContent).toBe("Chairs × 10: new message from Elaine"); });
  });

  it("does not announce what was already written when the page opened", async () => {
    requestsNow = [chairs()];
    conversationNow = snapshot([said("We can only spare 6. Is that all right?", 2)]);
    renderRequests();
    const region = screen.getByRole("region", { name: "Requests" });
    await within(region).findByText("We can only spare 6. Is that all right?");
    const polls = mocks.conversation.mock.calls.length;
    await waitFor(() => { expect(mocks.conversation.mock.calls.length).toBeGreaterThan(polls + 1); });
    expect(within(region).getByRole("status").textContent).toBe("");
  });

  it("does not repeat the ask itself as a message", async () => {
    const request = chairs();
    requestsNow = [request];
    const ask: Message = { ...said("Chairs × 10", 1), kind: "request", authorUserId: morag.id, authorName: "Morag", authorRole: "client" };
    conversationNow = snapshot([ask]);
    renderRequests();
    const list = await screen.findByRole("list", { name: "Your requests" });
    await waitFor(() => { expect(mocks.conversation).toHaveBeenCalled(); });
    await waitFor(() => { expect(mocks.list.mock.calls.length).toBeGreaterThan(1); });
    expect(within(list).queryByRole("list")).toBeNull();
    expect(within(list).getAllByText("Chairs × 10")).toHaveLength(1);
  });

  it("shows a message in a thread that is not one of this person's requests, under the thread's own name", async () => {
    const OTHER_THREAD = "00000000-0000-4000-8000-00000000c002";
    const thread: Thread = {
      id: OTHER_THREAD, venueId: "00000000-0000-4000-8000-00000000a001", audience: "client-facing", subject: "request",
      bookingId: live.bookingId, eventId: EVENT, requestId: "00000000-0000-4000-8000-0000000000d2", subjectUserId: null,
      title: "Tables × 2 · Grand Hall", createdByUserId: null, messageCount: 2, lastMessageAt: "2026-10-10T13:02:00.000Z",
      lastCursor: 5, createdAt: "2026-10-10T12:50:00.000Z",
    };
    requestsNow = [chairs()];
    conversationNow = snapshot([said("Two more tables are on their way.", 5, OTHER_THREAD)], [thread]);
    renderRequests();

    const region = screen.getByRole("region", { name: "Requests" });
    const others = await within(region).findByRole("list", { name: "Other messages about this event" });
    expect(within(others).getByText("Tables × 2 · Grand Hall")).toBeTruthy();
    expect(within(others).getByText("Two more tables are on their way.")).toBeTruthy();
    // It is not filed under a request it does not answer.
    const mine = within(region).getByRole("list", { name: "Your requests" });
    expect(within(mine).queryByText("Two more tables are on their way.")).toBeNull();
  });
});

describe("the words and the slot", () => {
  it("prefills the live slot, else the next, else the last", () => {
    expect(preferredSlot([past, live, later], NOW)?.bookingId).toBe(live.bookingId);
    expect(preferredSlot([past, later], NOW)?.bookingId).toBe(later.bookingId);
    expect(preferredSlot([past], NOW)?.bookingId).toBe(past.bookingId);
    expect(preferredSlot([], NOW)).toBeNull();
  });

  it("names a slot by its room, day and window, venue-local", () => {
    const fixed = slot("00000000-0000-4000-8000-0000000000b9", HALL, "2026-10-10T11:00:00.000Z", "2026-10-10T15:00:00.000Z");
    expect(slotLabel(fixed, "Europe/London")).toBe("Grand Hall · Sat 10 Oct · 12:00–16:00");
  });

  it("reads the house's latest step, and before any step says it is sent", () => {
    const request = made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null });
    expect(statusLine(request, [])).toBe(SENT_WAITING);
    expect(statusLine(request, [step("Elaine has seen this.", 1), step("Elaine has this.", 2)])).toBe("Elaine has this.");
    // A step from another request's thread is not this request's.
    expect(statusLine(request, [{ ...step("Fiona has this.", 3), threadId: "00000000-0000-4000-8000-00000000c009" }])).toBe(SENT_WAITING);
    expect(statusLine({ ...request, state: "resolved", outcome: "substituted", outcomeNote: "Benches instead." }, [])).toBe("Done another way: Benches instead.");
    expect(statusLine({ ...request, state: "accepted", ownerName: "Elaine" }, [])).toBe("Elaine has this.");
  });

  it("reads whichever is newer, the step or the request the house has moved on since", () => {
    const at = (minute: number): string => new Date(Date.UTC(2026, 9, 10, 13, minute)).toISOString();
    const request = made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null });
    const taken = { ...step("Elaine has this.", 2), createdAt: at(1) };
    const done = { ...step("Done.", 3), createdAt: at(5) };
    const moved = { ...request, ownerName: "Elaine", updatedAt: at(9) };
    expect(statusLine({ ...moved, state: "resolved", outcome: "not_possible" }, [taken])).toBe("Could not be done.");
    expect(statusLine({ ...moved, state: "underway" }, [taken])).toBe("Elaine is on it.");
    expect(statusLine({ ...moved, state: "handed-over", handoverToName: "Fiona" }, [taken])).toBe("Elaine handed this to Fiona.");
    expect(statusLine({ ...moved, state: "acknowledged", ownerName: null }, [taken])).toBe("The venue has seen this.");
    expect(statusLine({ ...moved, state: "reopened", ownerName: null }, [taken, done])).toBe("Open again · waiting for the venue");
    // The step is the newer when the messages were read last.
    expect(statusLine({ ...moved, state: "accepted", updatedAt: at(1) }, [taken, done])).toBe("Done.");
  });
});

describe("a request the client made by phone", () => {
  const opening = (over: Partial<Message>): Message => ({ ...said("Asked by phone.\nChairs × 10 · Soon\nTen more for the top table.", 1), kind: "request", ...over });
  const phoned = made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: "Ten more for the top table." });
  const LINE = "Asked by phone, written down by Elaine.";
  const card = async (): Promise<HTMLElement> => within(await screen.findByRole("list", { name: "Your requests" })).getByRole("listitem");

  it("stands among their own, says who wrote it down, and can be written back on", async () => {
    requestsNow = [phoned];
    conversationNow = snapshot([opening({})]);
    renderRequests();
    expect(await screen.findByText(LINE)).toBeTruthy();
    const place = await card();
    expect(within(place).getByText(LINE)).toBeTruthy();
    expect(within(place).getByText("Ten more for the top table.")).toBeTruthy();
    expect(within(place).getByRole("textbox", { name: "Write back about Chairs × 10" })).toBeTruthy();
    // The opening words are the request itself, and no message of the house's.
    expect(within(place).queryByRole("list", { name: "Messages about Chairs × 10" })).toBeNull();
  });

  it("says nothing of a phone where the client typed it", async () => {
    requestsNow = [phoned];
    conversationNow = snapshot([opening({ authorUserId: morag.id, authorName: "Morag", authorRole: "client" }), step("The venue has seen this.", 2)]);
    renderRequests();
    expect(await within(await card()).findByText("The venue has seen this.")).toBeTruthy();
    expect(screen.queryByText(/by phone/u)).toBeNull();
  });
});

describe("writing back on a request", () => {
  const WORDS = "Could they be the gilt ones?";
  const LOST = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
  const chairs = (over: Partial<VenueRequest> = {}): VenueRequest => ({
    ...made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null }), ...over,
  });
  const mine = (body: string, cursor: number): Message => ({ ...said(body, cursor), authorUserId: morag.id, authorName: "Morag", authorRole: "client" });
  const field = (): Promise<HTMLTextAreaElement> => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Write back about Chairs × 10" });
  const form = (): HTMLElement => screen.getByRole("form", { name: "Write back about Chairs × 10" });
  const press = (name: string): void => { fireEvent.click(within(form()).getByRole("button", { name })); };
  const trouble = async (): Promise<string> => (await within(form()).findByRole("alert")).textContent ?? "";
  const keys = (): readonly string[] => mocks.send.mock.calls.map((call) => (call[1] as { idempotencyKey: string }).idempotencyKey);
  async function write(words: string): Promise<void> { fireEvent.change(await field(), { target: { value: words } }); }

  it("goes into that request's own conversation and stands there at once, with the field empty again", async () => {
    requestsNow = [chairs()];
    conversationNow = snapshot([said("We can only spare 6. Is that all right?", 2)]);
    mocks.send.mockResolvedValue(mine(WORDS, 3));
    renderRequests();
    // Who reads it is said before anything is written.
    expect((await field()).getAttribute("aria-describedby")).not.toBeNull();
    expect(within(form()).getByText(REPLY_READERS)).toBeTruthy();
    await write(`  ${WORDS} `);
    press("Send");
    const messages = await screen.findByRole("list", { name: "Messages about Chairs × 10" });
    expect(await within(messages).findByText(WORDS)).toBeTruthy();
    expect(within(messages).getByText("You")).toBeTruthy();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(THREAD, { body: WORDS, idempotencyKey: expect.any(String) as string });
    expect((await field()).value).toBe("");
    const status = screen.getByRole("region", { name: "Requests" }).querySelector(".client-request-announcer");
    expect(status?.textContent).toBe("Chairs × 10: your message was sent");
    // The next readings bring it again, and it is no news to its writer.
    conversationNow = snapshot([said("We can only spare 6. Is that all right?", 2), mine(WORDS, 3)]);
    const polls = mocks.conversation.mock.calls.length;
    await waitFor(() => { expect(mocks.conversation.mock.calls.length).toBeGreaterThan(polls + 1); });
    expect(within(messages).getAllByText(WORDS)).toHaveLength(1);
    expect(status?.textContent).toBe("Chairs × 10: your message was sent");
  });

  it("sends nothing when nothing is written, and leads to the field", async () => {
    requestsNow = [chairs()];
    renderRequests();
    const box = await field();
    press("Send");
    expect(mocks.send).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box);
  });

  it("is kept when no clear answer comes, and goes under the same key when it is sent again as it is", async () => {
    requestsNow = [chairs()];
    mocks.send.mockRejectedValueOnce(LOST).mockResolvedValueOnce(mine(WORDS, 3));
    renderRequests();
    await write(WORDS);
    press("Send");
    expect(await trouble()).toBe(REPLY_NOT_CONFIRMED);
    expect((await field()).value).toBe(WORDS);
    press("Send again");
    await waitFor(() => { expect(within(form()).queryByRole("alert")).toBeNull(); });
    expect(await screen.findByText(WORDS)).toBeTruthy();
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
    expect((await field()).value).toBe("");
  });

  it("leaves the field by itself once the conversation shows that it had arrived", async () => {
    requestsNow = [chairs()];
    // The same words, sent earlier: they are no sign of this one.
    conversationNow = snapshot([mine(WORDS, 2)]);
    renderRequests();
    await screen.findByText(WORDS);
    mocks.send.mockRejectedValueOnce(LOST);
    await write(WORDS);
    press("Send");
    expect(await trouble()).toBe(REPLY_NOT_CONFIRMED);
    const polls = mocks.conversation.mock.calls.length;
    await waitFor(() => { expect(mocks.conversation.mock.calls.length).toBeGreaterThan(polls + 1); });
    expect((await field()).value).toBe(WORDS);
    conversationNow = snapshot([mine(WORDS, 2), mine(WORDS, 5)]);
    await waitFor(() => { expect(within(form()).queryByRole("alert")).toBeNull(); });
    expect((await field()).value).toBe("");
    expect(screen.getAllByText(WORDS)).toHaveLength(2);
  });

  it("is a new message once its words are changed, and says what is not known of the one before", async () => {
    requestsNow = [chairs()];
    mocks.send.mockRejectedValueOnce(LOST).mockResolvedValueOnce(mine("The red ones, please.", 4));
    renderRequests();
    await write(WORDS);
    press("Send");
    await trouble();
    await write("The red ones, please.");
    expect(await trouble()).toBe(`This page cannot tell whether the venue has “${WORDS}”. If it does, it shows above. What is written here now has not been sent.`);
    press("Send");
    await waitFor(() => { expect(mocks.send).toHaveBeenCalledTimes(2); });
    expect(keys()[1]).not.toBe(keys()[0]);
    expect(mocks.send.mock.calls[1]?.[1]).toMatchObject({ body: "The red ones, please." });
  });

  it("says a refusal in the house's words, and speaks of that try alone after one nobody could confirm", async () => {
    requestsNow = [chairs()];
    const busy = new ApiError(429, "Too many messages. Try again in a minute.", "RATE_LIMITED");
    mocks.send.mockRejectedValueOnce(busy).mockRejectedValueOnce(LOST).mockRejectedValueOnce(busy);
    renderRequests();
    await write(WORDS);
    press("Send");
    expect(await trouble()).toBe("Too many messages. Try again in a minute.");
    press("Send");
    await waitFor(async () => { expect(await trouble()).toBe(REPLY_NOT_CONFIRMED); });
    press("Send again");
    await waitFor(async () => { expect(await trouble()).toBe("Too many messages. Try again in a minute. This try was not sent; the venue may have the one before it."); });
    expect(new Set(keys()).size).toBe(1);
    expect((await field()).value).toBe(WORDS);
  });

  it("keeps what is written after it while it is on its way", async () => {
    requestsNow = [chairs()];
    let land: () => void = () => undefined;
    mocks.send.mockImplementation(() => new Promise<Message>((resolve) => { land = () => { resolve(mine(WORDS, 3)); }; }));
    renderRequests();
    await write(WORDS);
    press("Send");
    expect(within(form()).getByRole("button", { name: "Sending…" }).getAttribute("aria-busy")).toBe("true");
    press("Sending…");
    await write(`${WORDS} And two for the stage.`);
    await act(async () => { land(); await Promise.resolve(); });
    expect((await field()).value).toBe("And two for the stage.");
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("is kept for the person and the request while the page is open, and a reload asks first", async () => {
    const reloadIsAsked = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    requestsNow = [chairs()];
    renderRequests();
    await write(WORDS);
    expect(reloadIsAsked()).toBe(true);
    cleanup();
    renderRequests();
    expect((await field()).value).toBe(WORDS);
    act(() => { useAuthStore.getState().setUser({ ...morag, id: "00000000-0000-4000-8000-0000000000ac", name: "Isla" }); });
    expect(screen.queryByDisplayValue(WORDS)).toBeNull();
    act(() => { useAuthStore.getState().setUser(morag); });
    await write("");
    expect(reloadIsAsked()).toBe(false);
  });

  it("does not open a finished request again, says so, and offers to ask for something else", async () => {
    requestsNow = [chairs({ state: "resolved", outcome: "done", ownerName: "Elaine", resolvedAt: "2026-10-10T13:05:00.000Z" })];
    mocks.send.mockResolvedValue(mine(WORDS, 3));
    renderRequests();
    await field();
    expect(form().textContent).toContain(REPLY_FINISHED);
    await write(WORDS);
    press("Send");
    expect(await screen.findByText(WORDS)).toBeTruthy();
    expect(mocks.reopen).not.toHaveBeenCalled();
    expect(screen.getByText("Done.")).toBeTruthy();
    press("Ask for something else");
    const composer = await screen.findByRole("form", { name: "Ask the venue for something" });
    await waitFor(() => { expect(composer.contains(document.activeElement)).toBe(true); });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("says nothing of a finished request while it is open, and is offered only on this person's own", async () => {
    requestsNow = [
      chairs({ state: "accepted", ownerName: "Elaine" }),
      chairs({ id: "00000000-0000-4000-8000-0000000000d3", kind: "tables", quantity: 2, requestedByUserId: "00000000-0000-4000-8000-0000000000ab" }),
      chairs({ id: "00000000-0000-4000-8000-0000000000d4", kind: "cleaning", quantity: null, threadId: null }),
    ];
    renderRequests();
    await field();
    expect(screen.getAllByRole("form")).toHaveLength(1);
    expect(form().textContent).not.toContain(REPLY_FINISHED);
    expect(within(form()).queryByRole("button", { name: "Ask for something else" })).toBeNull();
  });

  it("stays, and cannot be sent, once the link to the event has gone", async () => {
    requestsNow = [chairs()];
    renderRequests();
    await write(WORDS);
    conversationNow = () => Promise.reject(new ApiError(403, "This conversation is not yours to read.", "FORBIDDEN"));
    await screen.findByText(LINK_REVOKED);
    expect((await field()).value).toBe(WORDS);
    expect(within(form()).getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
    fireEvent.submit(form());
    expect(mocks.send).not.toHaveBeenCalled();
  });
});

describe("a finished request that is not right", () => {
  const REASON = "The benches are too low for the older guests.";
  const finished = (): VenueRequest => ({
    ...made({ bookingId: live.bookingId, kind: "chairs", quantity: 10, urgency: "soon", detail: null }),
    state: "resolved", outcome: "substituted", outcomeNote: "Benches instead.", ownerName: "Elaine", resolvedAt: "2026-10-10T13:05:00.000Z",
  });
  const reopened = (): VenueRequest => ({ ...finished(), state: "reopened", outcome: null, outcomeNote: null, ownerName: null, resolvedAt: null, updatedAt: new Date(Date.now() + 1_000).toISOString() });
  const reason = (): HTMLInputElement => screen.getByLabelText<HTMLInputElement>("What is still needed");
  async function open(): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: "Reopen this request" }));
    fireEvent.change(await screen.findByLabelText("What is still needed"), { target: { value: REASON } });
  }

  it("is reopened by the person who asked, with their reason, as the same request", async () => {
    requestsNow = [finished()];
    mocks.reopen.mockImplementation(() => { requestsNow = [reopened()]; return Promise.resolve(reopened()); });
    renderRequests();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reopen it" }));
    expect(await screen.findByText("Open again · waiting for the venue")).toBeTruthy();
    expect(mocks.reopen).toHaveBeenCalledTimes(1);
    expect(mocks.reopen).toHaveBeenCalledWith(finished().id, REASON);
    expect(screen.queryByLabelText("What is still needed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Reopen this request" })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("has the browser ask before a reload while its reason is being written, and not once it is put away", async () => {
    const reloadIsAsked = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    requestsNow = [finished()];
    renderRequests();
    await open();
    expect(reloadIsAsked()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(reloadIsAsked()).toBe(false);
  });

  it("keeps what is written while it is being reopened, and says that it was not sent", async () => {
    requestsNow = [finished()];
    let land: () => void = () => undefined;
    mocks.reopen.mockImplementation(() => new Promise<VenueRequest>((resolve) => { land = () => { requestsNow = [reopened()]; resolve(reopened()); }; }));
    renderRequests();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reopen it" }));
    expect(screen.getByRole("button", { name: "Reopening…" })).toHaveProperty("disabled", true);
    fireEvent.change(reason(), { target: { value: `${REASON} And two are broken.` } });
    await act(async () => { land(); await Promise.resolve(); });
    expect(await screen.findByText("Open again · waiting for the venue")).toBeTruthy();
    expect(mocks.reopen).toHaveBeenCalledWith(finished().id, REASON);
    expect(reason().value).toBe(`${REASON} And two are broken.`);
    expect(screen.getByText(ALREADY_OPEN).getAttribute("role")).toBe("alert");
  });

  it("is not offered for a request still open, for another person's, or once the link has gone", async () => {
    requestsNow = [
      { ...finished(), id: "00000000-0000-4000-8000-0000000000d2", state: "accepted", outcome: null, resolvedAt: null },
      { ...finished(), id: "00000000-0000-4000-8000-0000000000d3", requestedByUserId: "00000000-0000-4000-8000-0000000000ab" },
    ];
    renderRequests();
    await waitFor(() => { expect(screen.getAllByText("Chairs × 10")).toHaveLength(2); });
    expect(screen.queryByRole("button", { name: "Reopen this request" })).toBeNull();
    requestsNow = [finished()];
    await screen.findByRole("button", { name: "Reopen this request" });
    mocks.list.mockRejectedValue(new ApiError(403, "Not yours", "FORBIDDEN"));
    await screen.findByText(LINK_REVOKED);
    expect(screen.queryByRole("button", { name: "Reopen this request" })).toBeNull();
  });

  it("is not offered once the event is not going ahead, and a reason half written stays to be read", async () => {
    requestsNow = [finished()];
    const { rerender } = render(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} />);
    await open();
    // The schedule is read again: the venue has the event down as not going ahead.
    rerender(<ClientRequests eventId={EVENT} startsAt={live.startsAt} slots={[live]} timeZone="Europe/London" pollMs={40} ended />);
    expect(reason().value).toBe(REASON);
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByRole("list", { name: "Your requests" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reopen this request" })).toBeNull();
  });

  it("keeps the reason when the answer is lost, until the thread shows the house has it", async () => {
    requestsNow = [finished()];
    conversationNow = snapshot([step("Done another way: Benches instead.", 3)]);
    mocks.reopen.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    renderRequests();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reopen it" }));
    expect((await screen.findByText(/cannot tell whether it was reopened/u)).getAttribute("role")).toBe("alert");
    expect(reason().value).toBe(REASON);

    // It had landed: the list says so first, and nothing is claimed about the reason.
    requestsNow = [reopened()];
    expect(await screen.findByText(/This request is open again/u)).toBeTruthy();
    expect(reason().value).toBe(REASON);
    expect(screen.getByRole("button", { name: "Reopen it" })).toHaveProperty("disabled", true);
    const reopenedBy = (words: string, cursor: number): Message => ({ ...step(words, cursor), createdAt: new Date(Date.now() + 2_000).toISOString() });
    const wrote = (body: string, cursor: number): Message => ({ ...said(body, cursor), authorUserId: morag.id, authorName: "Morag", authorRole: "client" });
    // The same words from before it was reopened are not these.
    conversationNow = snapshot([wrote(REASON, 2), reopenedBy("Reopened by Morag.", 4)]);
    expect(await screen.findByText("Reopened by Morag.")).toBeTruthy();
    expect(reason().value).toBe(REASON);
    // Nor are the same words from somebody else who is linked to the event.
    const theirs = (): readonly HTMLElement[] => within(screen.getByRole("list", { name: "Messages about Chairs × 10" })).getAllByText(REASON);
    const another: Message = { ...wrote(REASON, 5), authorUserId: "00000000-0000-4000-8000-0000000000ab", authorName: "Ruaridh" };
    conversationNow = snapshot([wrote(REASON, 2), reopenedBy("Reopened by Morag.", 4), another]);
    await waitFor(() => { expect(theirs()).toHaveLength(2); });
    expect(reason().value).toBe(REASON);
    conversationNow = snapshot([wrote(REASON, 2), reopenedBy("Reopened by Morag.", 4), another, wrote(REASON, 6)]);
    await waitFor(() => { expect(screen.queryByLabelText("What is still needed")).toBeNull(); });
    // It stands on the page as a message of theirs, under the house's own line.
    expect(theirs()).toHaveLength(3);
    expect(screen.getByText("Reopened by Morag.")).toBeTruthy();
  });

  it("knows its reason in the line of a house that keeps it there, and still shows it", async () => {
    requestsNow = [finished()];
    mocks.reopen.mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    renderRequests();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reopen it" }));
    await screen.findByText(/cannot tell whether it was reopened/u);
    requestsNow = [reopened()];
    conversationNow = snapshot([{ ...step(`Reopened by Morag: ${REASON}`, 4), createdAt: new Date(Date.now() + 2_000).toISOString() }]);
    await waitFor(() => { expect(screen.queryByLabelText("What is still needed")).toBeNull(); });
    expect(screen.getByText(`Reopened by Morag: ${REASON}`)).toBeTruthy();
  });
});

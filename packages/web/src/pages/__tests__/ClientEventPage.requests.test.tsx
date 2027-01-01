import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientEventSchedule, Message, VenueRequest } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { forgetUnsentWords } from "../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { onEachDrawing } from "../../test/each-drawing.js";
import { ClientEventPage } from "../ClientEventPage.js";

// The event page around the client's requests: the schedule read again takes
// nothing the client has written, and a link the office has withdrawn takes
// the event off the page.

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), conversation: vi.fn(), create: vi.fn(), list: vi.fn() }));
vi.mock("../../api/client-event-schedule.js", () => ({ getClientEventSchedule: mocks.schedule }));
vi.mock("../../api/event-invitations.js", () => ({ takeUpEventInvitations: () => Promise.resolve({ takenUp: 0, worksForAVenue: false }) }));
vi.mock("../../api/conversations.js", () => ({
  getEventConversation: mocks.conversation, createEventRequest: mocks.create, listEventRequests: mocks.list,
}));

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const VENUE = "00000000-0000-4000-8000-00000000a001";
const HALL = { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" };
const SALOON = { id: "00000000-0000-4000-8000-0000000000a2", name: "Saloon" };
const hour = 3_600_000;
const at = (offset: number): string => new Date(Date.now() + offset).toISOString();
const inHall = { bookingId: "00000000-0000-4000-8000-0000000000b1", kind: "ink" as const, title: "Dinner", space: HALL, startsAt: at(-hour), endsAt: at(hour) };
const inSaloon = { bookingId: "00000000-0000-4000-8000-0000000000b2", kind: "ink" as const, title: "Drinks", space: SALOON, startsAt: at(2 * hour), endsAt: at(3 * hour) };
const schedule: ClientEventSchedule = {
  event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", eventType: "dinner", status: "ready_for_ops", startsAt: at(-hour), endsAt: at(3 * hour), guestCount: 120 },
  venue: { id: VENUE, name: "City rooms", timezone: "Europe/London" }, scheduleState: "working",
  phases: [{ id: "00000000-0000-4000-8000-0000000000f1", name: "Speeches", startsAt: at(0), durationMinutes: 30, space: HALL }],
  layouts: [{ id: "00000000-0000-4000-8000-0000000000c1", name: "Banquet 120", space: HALL }], slots: [inHall, inSaloon],
};
const morag: AuthUser = { id: "00000000-0000-4000-8000-0000000000aa", name: "Morag", email: "morag@example.test", role: "client", platformRole: "none", venueId: null };

function show(): void {
  render(<MemoryRouter initialEntries={[`/events/${EVENT}`]}><Routes><Route path="/events/:eventId" element={<ClientEventPage />} /></Routes></MemoryRouter>);
}

beforeEach(() => {
  vi.resetAllMocks();
  forgetUnsentWords();
  // Each read is an answer of its own, as it is from the house.
  mocks.schedule.mockImplementation(() => Promise.resolve({ ...schedule }));
  mocks.list.mockResolvedValue([]);
  mocks.conversation.mockImplementation(() => Promise.resolve({ eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() }));
  useAuthStore.getState().setUser(morag);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("a request being written while the schedule is read again", () => {
  async function writeAndLose(): Promise<void> {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for something" }));
    fireEvent.change(await screen.findByLabelText("Anything to add"), { target: { value: "By the north door." } });
    fireEvent.change(screen.getByLabelText("Room and time"), { target: { value: inSaloon.bookingId } });
    mocks.create.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    fireEvent.click(screen.getByRole("button", { name: "Send it" }));
    await screen.findByRole("button", { name: "Send again" });
  }

  it("keeps its words, its room and its key, and sends again as the same request", async () => {
    await writeAndLose();
    fireEvent.click(screen.getByRole("button", { name: "Refresh schedule" }));
    await waitFor(() => { expect(mocks.schedule).toHaveBeenCalledTimes(2); });
    expect(await screen.findByLabelText("Anything to add")).toHaveProperty("value", "By the north door.");
    expect(screen.getByLabelText("Room and time")).toHaveProperty("value", inSaloon.bookingId);
    mocks.create.mockReturnValueOnce(new Promise(() => undefined));
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    const [first, second] = mocks.create.mock.calls.map((call) => call[1] as { bookingId: string; detail: string; idempotencyKey: string });
    expect(second).toEqual(first);
  });

  it("shows it to nobody else signed in on the page, and hides it when the event is refused", async () => {
    await writeAndLose();
    act(() => { useAuthStore.getState().setUser({ ...morag, id: "00000000-0000-4000-8000-0000000000ab", name: "Callum", email: "callum@example.test" }); });
    await screen.findByRole("button", { name: "Ask for something" });
    expect(screen.queryByDisplayValue("By the north door.")).toBeNull();
    act(() => { useAuthStore.getState().setUser(morag); });
    expect(await screen.findByDisplayValue("By the north door.")).toBeTruthy();

    mocks.schedule.mockRejectedValue(new ApiError(403, "Not yours", "FORBIDDEN"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh schedule" }));
    expect(await screen.findByText(/This event is not linked to the account you are signed in with/u)).toBeTruthy();
    expect(screen.queryByDisplayValue("By the north door.")).toBeNull();
    expect(within(screen.getByRole("main")).queryByRole("region", { name: /^(?:Questions for the venue|Requests)$/u })).toBeNull();
  });
});

describe("what the place to write to the venue is called", () => {
  // A room can be held before that day, to set it up.
  it("goes by the event's own day, not by the first room that is held for it", async () => {
    const DAY = 24 * hour;
    mocks.schedule.mockImplementation(() => Promise.resolve({ ...schedule, event: { ...schedule.event, startsAt: at(2 * DAY), endsAt: at(2 * DAY + hour) } }));
    show();
    expect(await screen.findByRole("region", { name: "Questions for the venue" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Questions for the venue" })).toBeTruthy();
    cleanup();
    mocks.schedule.mockImplementation(() => Promise.resolve({ ...schedule }));
    show();
    expect(await screen.findByRole("region", { name: "Requests" })).toBeTruthy();
  });
});

describe("a link the office has withdrawn", () => {
  const THREAD = "00000000-0000-4000-8000-00000000c001";
  const chairs: VenueRequest = {
    id: "00000000-0000-4000-8000-0000000000d1", venueId: VENUE, bookingId: inHall.bookingId, eventId: EVENT, roomId: HALL.id, roomName: HALL.name,
    kind: "chairs", quantity: 10, urgency: "soon", detail: null, requestedByUserId: morag.id, requestedByName: "Morag", requestedByRole: "client",
    audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null,
    escalationDueAt: null, escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: THREAD, handoverToUserId: null,
    handoverToName: null, handedOverAt: null, underwayAt: null, reopenedAt: null, createdAt: at(0), updatedAt: at(0),
  };
  const reply: Message = {
    id: "00000000-0000-4000-8000-0000000000f2", threadId: THREAD, cursor: 2, kind: "text", authorUserId: "00000000-0000-4000-8000-0000000000ac",
    authorName: "Elaine", authorRole: "hallkeeper", body: "We can only spare 6.", createdAt: at(0), receipts: [],
  };
  /** In a thread the office opened, which answers none of her requests. */
  const officeSaid: Message = { ...reply, id: "00000000-0000-4000-8000-0000000000f1", threadId: "00000000-0000-4000-8000-00000000c002", cursor: 1, authorName: "Fiona", body: "Come in by the Glassford Street door." };
  const REFUSED = new ApiError(403, "Not yours", "FORBIDDEN");
  const NOT_THEIRS = "This event is no longer linked to your account.";
  const words = (): string => screen.getByRole("main").textContent ?? "";
  // Both reads ask at once when the page is looked at again.
  const lookAgain = (): void => { act(() => { document.dispatchEvent(new Event("visibilitychange")); }); };

  function full(): void {
    mocks.list.mockResolvedValue([chairs]);
    mocks.conversation.mockImplementation(() => Promise.resolve({ eventId: EVENT, threads: [], messages: [officeSaid, reply], cursor: 2, serverNowMs: Date.now() }));
  }

  it.each(["messages", "requests"] as const)("takes the event off the page when the read of its %s is refused, and an older answer does not bring it back", async (refused) => {
    full();
    show();
    await screen.findByText("We can only spare 6.");
    for (const shown of ["Chamber dinner", "Speeches", "Banquet 120", "Grand Hall", "Chairs × 10", "Glassford Street"]) expect(words()).toContain(shown);
    fireEvent.click(screen.getByRole("button", { name: "Ask for something" }));
    fireEvent.change(await screen.findByLabelText("Anything to add"), { target: { value: "By the north door." } });

    let older: () => void = () => undefined;
    if (refused === "messages") {
      mocks.conversation.mockRejectedValue(REFUSED);
      mocks.list.mockImplementation(() => new Promise((resolve) => { older = () => { resolve([chairs]); }; }));
    } else {
      mocks.list.mockRejectedValue(REFUSED);
      mocks.conversation.mockImplementation(() => new Promise((resolve) => { older = () => { resolve({ eventId: EVENT, threads: [], messages: [{ ...reply, id: "00000000-0000-4000-8000-0000000000f3", cursor: 3 }], cursor: 3, serverNowMs: Date.now() }); }; }));
    }
    // The sentence never stands beside what it has taken from her, not for one drawing.
    const besideTheEvent: string[] = [];
    onEachDrawing(() => {
      const shown = document.body.textContent ?? "";
      if (shown.includes(NOT_THEIRS) && shown.includes("Chamber dinner")) besideTheEvent.push(shown);
    });
    lookAgain();
    await screen.findByText(NOT_THEIRS);
    expect(besideTheEvent).toEqual([]);
    const gone = (): void => {
      for (const hidden of ["Chamber dinner", "City rooms", "Speeches", "Banquet 120", "Grand Hall", "Saloon", "Chairs × 10", "We can only spare 6.", "Glassford Street"]) expect(words()).not.toContain(hidden);
      expect(screen.queryByRole("link", { name: /Open layout/u })).toBeNull();
    };
    gone();
    await act(async () => { older(); await Promise.resolve(); });
    gone();
    // What they were writing is theirs, and can no longer be sent from here.
    expect(screen.getByLabelText("Anything to add")).toHaveProperty("value", "By the north door.");
    expect(screen.getByRole("button", { name: "Send it" })).toHaveProperty("disabled", true);
  });

  it("asks the house again when the schedule is refreshed, and shows the event once access is back", async () => {
    full();
    show();
    await screen.findByText("Speeches");
    mocks.conversation.mockRejectedValue(REFUSED);
    lookAgain();
    await screen.findByText(NOT_THEIRS);
    expect(words()).not.toContain("Speeches");
    full();
    fireEvent.click(screen.getByRole("button", { name: "Refresh schedule" }));
    expect(await screen.findByText("Speeches")).toBeTruthy();
    expect(await screen.findByText("We can only spare 6.")).toBeTruthy();
  });

  it("leaves the schedule with a hallkeeper, who may read it but not the client's messages", async () => {
    useAuthStore.getState().setUser({ ...morag, role: "hallkeeper", venueId: VENUE });
    mocks.conversation.mockRejectedValue(REFUSED);
    mocks.list.mockRejectedValue(REFUSED);
    show();
    await screen.findByText(NOT_THEIRS);
    expect(words()).toContain("Speeches");
    expect(words()).toContain("Banquet 120");
  });
});

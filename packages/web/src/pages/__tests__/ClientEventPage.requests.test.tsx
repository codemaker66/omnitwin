import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientEventSchedule } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { forgetUnsentWords } from "../../lib/unsent-words.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { ClientEventPage } from "../ClientEventPage.js";

// The event page around the client's requests: the schedule read again takes
// nothing the client has written, and a link the office has withdrawn takes
// the event off the page.

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), conversation: vi.fn(), create: vi.fn(), list: vi.fn() }));
vi.mock("../../api/client-event-schedule.js", () => ({ getClientEventSchedule: mocks.schedule }));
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
  mocks.schedule.mockResolvedValue(schedule);
  mocks.list.mockResolvedValue([]);
  mocks.conversation.mockImplementation(() => Promise.resolve({ eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() }));
  useAuthStore.getState().setUser(morag);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("a request being written while the schedule is read again", () => {
  async function writeAndLose(): Promise<void> {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Ask for something" }));
    fireEvent.change(screen.getByLabelText("Anything to add"), { target: { value: "By the north door." } });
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
    expect(await screen.findByText(/This event is not available to your account/u)).toBeTruthy();
    expect(screen.queryByDisplayValue("By the north door.")).toBeNull();
    expect(within(screen.getByRole("main")).queryByRole("region", { name: "Requests" })).toBeNull();
  });
});

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EVENT_ENDED_STATUSES, EVENT_STATUSES, type ClientEventSchedule, type EventStatus } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { ClientEventPage } from "../ClientEventPage.js";

// An event that is not going ahead. The venue takes nobody off it, so its
// page still opens for whoever was let in. It says so instead of showing the
// times as a working plan, and offers nothing to ask for on a day that will
// not come. What was asked and said stays to be read.

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), takeUp: vi.fn(), conversation: vi.fn(), list: vi.fn() }));
vi.mock("../../api/client-event-schedule.js", () => ({ getClientEventSchedule: mocks.schedule }));
vi.mock("../../api/event-invitations.js", () => ({ takeUpEventInvitations: mocks.takeUp }));
vi.mock("../../api/conversations.js", () => ({ getEventConversation: mocks.conversation, createEventRequest: vi.fn(), listEventRequests: mocks.list }));

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const VENUE = "00000000-0000-4000-8000-00000000a001";
const HALL = { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" };
const THREAD = "00000000-0000-4000-8000-0000000000d1";
const SAID = "The venue has this event down as not going ahead.";
const ASK = " If that is not right, ask your contact there.";
/** What the place to write to the venue is called: before the event's day, and from that day on. */
const PLACE_TO_ASK = /^(?:Questions for the venue|Requests)$/u;

const morag: AuthUser = { id: "00000000-0000-4000-8000-0000000000aa", name: "Morag", email: "morag@example.test", role: "client", platformRole: "none", venueId: null };
const fiona: AuthUser = { id: "00000000-0000-4000-8000-0000000000bb", name: "Fiona", email: "fiona@example.test", role: "staff", platformRole: "none", venueId: VENUE };

/** The same event in each state, with its times, its room and a slot that is still in the Diary. */
function eventThatIs(status: EventStatus): ClientEventSchedule {
  return {
    event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", eventType: "dinner", status, startsAt: "2027-06-05T17:00:00.000Z", endsAt: "2027-06-05T22:00:00.000Z", guestCount: 120 },
    venue: { id: VENUE, name: "City rooms", timezone: "Europe/London" }, scheduleState: "working",
    phases: [{ id: "00000000-0000-4000-8000-0000000000f1", name: "Dinner", startsAt: "2027-06-05T18:00:00.000Z", durationMinutes: 120, space: HALL }],
    layouts: [],
    slots: [{ bookingId: "00000000-0000-4000-8000-0000000000b1", kind: "ink", title: "Chamber dinner", space: HALL, startsAt: "2027-06-05T17:00:00.000Z", endsAt: "2027-06-05T22:00:00.000Z" }],
  };
}

async function show(status: EventStatus): Promise<void> {
  mocks.schedule.mockImplementation(() => Promise.resolve(eventThatIs(status)));
  render(<MemoryRouter initialEntries={[`/events/${EVENT}`]}><Routes><Route path="/events/:eventId" element={<ClientEventPage />} /></Routes></MemoryRouter>);
  await screen.findByRole("heading", { level: 1, name: "Chamber dinner" });
  await waitFor(() => { expect(mocks.list).toHaveBeenCalled(); expect(mocks.conversation).toHaveBeenCalled(); });
}

const text = (): string => document.body.textContent ?? "";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.takeUp.mockResolvedValue({ takenUp: 0, worksForAVenue: false });
  mocks.list.mockResolvedValue([]);
  mocks.conversation.mockImplementation(() => Promise.resolve({ eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() }));
  useAuthStore.getState().setUser(morag);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("the page of an event that is not going ahead", () => {
  it.each([...EVENT_ENDED_STATUSES])("says so where it is %s, shows no times and offers nothing to ask for", async (status) => {
    await show(status);
    expect(screen.getByText(SAID + ASK)).toBeTruthy();
    expect(text()).not.toMatch(/Working plan|Times may change|Dinner(?! )|Ask the venue|has not held a slot/u);
    expect(screen.queryByRole("list", { name: "Event planning schedule" })).toBeNull();
    expect(screen.queryByRole("region", { name: PLACE_TO_ASK })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ask for something" })).toBeNull();
    // What the person drew is still theirs, and the way back to the rest is there.
    expect(screen.getByRole("region", { name: "Your saved layouts" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All your events" })).toBeTruthy();
  });

  it.each(EVENT_STATUSES.filter((status) => !(EVENT_ENDED_STATUSES as readonly EventStatus[]).includes(status)))("says nothing of the kind while it is %s", async (status) => {
    await show(status);
    expect(text()).not.toContain(SAID);
    expect(screen.getByRole("list", { name: "Event planning schedule" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask for something" })).toBeTruthy();
  });

  it("keeps what was said to be read, and still offers nothing to ask for", async () => {
    mocks.conversation.mockImplementation(() => Promise.resolve({
      eventId: EVENT, cursor: 1, serverNowMs: Date.now(),
      threads: [{
        id: THREAD, venueId: VENUE, audience: "client-facing", subject: "event", bookingId: null, eventId: EVENT, requestId: null, subjectUserId: null, title: "Your deposit",
        createdByUserId: fiona.id, messageCount: 1, lastMessageAt: "2027-05-01T10:00:00.000Z", lastCursor: 1, createdAt: "2027-05-01T10:00:00.000Z",
      }],
      messages: [{
        id: "00000000-0000-4000-8000-0000000000c1", threadId: THREAD, cursor: 1, kind: "text", body: "Your deposit goes back to you this week.",
        authorUserId: fiona.id, authorName: "Fiona", authorRole: "staff", createdAt: "2027-05-01T10:00:00.000Z", receipts: [],
      }],
    }));
    await show("cancelled");
    expect(await screen.findByText("Your deposit goes back to you this week.")).toBeTruthy();
    expect(screen.getByRole("region", { name: PLACE_TO_ASK })).toBeTruthy();
    expect(text()).not.toMatch(/Ask the venue|has not held a slot/u);
    expect(screen.queryByRole("button", { name: "Ask for something" })).toBeNull();
  });

  it("says that what was said could not be read, rather than nothing", async () => {
    mocks.conversation.mockRejectedValue(new ApiError(500, "Internal server error.", "INTERNAL_ERROR"));
    await show("cancelled");
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("region", { name: PLACE_TO_ASK })).toBeTruthy();
  });

  it("tells a colleague the same, and not to ask the venue they work for", async () => {
    useAuthStore.getState().setUser(fiona);
    await show("lost");
    expect(screen.getByText(SAID)).toBeTruthy();
    expect(text()).not.toContain(ASK.trim());
  });
});

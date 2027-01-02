import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientEventSchedule, TakenUp } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import type * as LeaveDevice from "../../components/auth/leave-device.js";
import { TAKE_UP_LIMIT_MS } from "../../lib/take-up-first.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { onEachDrawing } from "../../test/each-drawing.js";
import { ClientEventPage } from "../ClientEventPage.js";

// The event page and the venue's invitation. The letter's link opens this
// page: it takes the invitation up before it reads, so the first look shows
// the event, and where it does not open the page says which of three things
// is so: not this account, a work account, or not known.

const mocks = vi.hoisted(() => ({ schedule: vi.fn(), takeUp: vi.fn(), conversation: vi.fn(), list: vi.fn(), signOut: vi.fn<(leaving: { readonly next: string }) => Promise<boolean>>(), clerk: vi.fn<() => object>() }));
vi.mock("../../api/client-event-schedule.js", () => ({ getClientEventSchedule: mocks.schedule }));
vi.mock("../../api/event-invitations.js", () => ({ takeUpEventInvitations: mocks.takeUp }));
vi.mock("../../api/conversations.js", () => ({ getEventConversation: mocks.conversation, createEventRequest: vi.fn(), listEventRequests: mocks.list }));

// The way out goes through the sign-in provider, whose own answers are LeavingTheDevice.test.tsx's.
vi.mock("@clerk/react", () => ({ useClerk: () => mocks.clerk() }));
vi.mock("../../components/auth/leave-device.js", async (importOriginal) => ({ ...(await importOriginal<typeof LeaveDevice>()), signOutHere: mocks.signOut }));

const EVENT = "00000000-0000-4000-8000-0000000000e1";
const VENUE = "00000000-0000-4000-8000-00000000a001";
const schedule: ClientEventSchedule = {
  event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", eventType: "dinner", status: "in_planning", startsAt: null, endsAt: null, guestCount: 120 },
  venue: { id: VENUE, name: "City rooms", timezone: "Europe/London" }, scheduleState: "working", phases: [], layouts: [], slots: [],
};
const morag: AuthUser = { id: "00000000-0000-4000-8000-0000000000aa", name: "Morag", email: "morag@example.test", role: "client", platformRole: "none", venueId: null };
const NOT_THIS_ACCOUNT = "This event is not linked to the account you are signed in with. If the venue invited you, sign in with the address it wrote to.";
const NOT_CHECKED = "Whether the venue has invited you to this event could not be checked just now.";
const WORK_ACCOUNT = "You are signed in with a work account, and an invitation cannot be used with one. If you were invited to this event, ask the venue to invite another address of yours.";
const REFUSED = new ApiError(404, "Event unavailable", "NOT_FOUND");
const FOUND: TakenUp = { takenUp: 1, worksForAVenue: false };
const NOTHING: TakenUp = { takenUp: 0, worksForAVenue: false };

function show(): void {
  render(<MemoryRouter initialEntries={[`/events/${EVENT}`]}><Routes><Route path="/events/:eventId" element={<ClientEventPage />} /></Routes></MemoryRouter>);
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.schedule.mockImplementation(() => Promise.resolve({ ...schedule }));
  mocks.takeUp.mockResolvedValue(NOTHING);
  mocks.list.mockResolvedValue([]);
  mocks.signOut.mockResolvedValue(true);
  mocks.clerk.mockReturnValue({});
  mocks.conversation.mockImplementation(() => Promise.resolve({ eventId: EVENT, threads: [], messages: [], cursor: 0, serverNowMs: Date.now() }));
  useAuthStore.getState().setUser(morag);
});
afterEach(() => { cleanup(); useAuthStore.getState().setUser(null); });

describe("an event page opened from the venue's invitation", () => {
  it("takes the invitation up before it reads, and opens the event at the first look", async () => {
    let answer: (value: TakenUp) => void = () => undefined;
    mocks.takeUp.mockReturnValueOnce(new Promise<TakenUp>((resolve) => { answer = resolve; }));
    show();
    expect(screen.getByRole("status").textContent).toContain("Opening your event schedule…");
    expect(mocks.schedule).not.toHaveBeenCalled();
    await act(async () => { answer(FOUND); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
    expect(mocks.schedule).toHaveBeenCalledTimes(1);
  });

  it("says of their own layouts only that none is linked, and where they are", async () => {
    show();
    expect(await screen.findByText("None of your saved layouts is linked to this event. You find them all under “All your events”.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "All your events" }).getAttribute("href")).toBe("/events");
  });

  it("tells somebody who is not let in which account to use, and takes up again on Try again", async () => {
    mocks.schedule.mockRejectedValueOnce(REFUSED);
    show();
    expect((await screen.findByRole("alert")).textContent).toContain(NOT_THIS_ACCOUNT);
    // The venue lets them in meanwhile. The refusal is never drawn again on the way to the event.
    mocks.takeUp.mockResolvedValueOnce(FOUND);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    const refusedAgain: string[] = [];
    onEachDrawing(() => { if ((document.body.textContent ?? "").includes(NOT_THIS_ACCOUNT)) refusedAgain.push("drawn"); });
    expect(await screen.findByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
    expect(refusedAgain).toEqual([]);
    expect(mocks.takeUp).toHaveBeenCalledTimes(2);
  });

  it("signed in as somebody else than the venue wrote to, they change account there and come back to this event", async () => {
    mocks.schedule.mockRejectedValue(REFUSED);
    show();
    // The way out is fetched when it is shown, which takes a busy machine more than a second the first time.
    fireEvent.click(await screen.findByRole("button", { name: "Use another account", busy: false }, { timeout: 20_000 }));
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledTimes(1); });
    expect(mocks.signOut.mock.calls[0]?.[0]).toMatchObject({ next: `/login?returnTo=${encodeURIComponent(`/events/${EVENT}`)}` });
  }, 30_000);

  it("where the way out cannot be shown, the plain link in its place comes back to this event too", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.clerk.mockImplementation(() => { throw new Error("TEST ONLY: the sign-in provider did not load"); });
    mocks.schedule.mockRejectedValue(REFUSED);
    show();
    const link = await screen.findByRole("link", { name: "Use another account" }, { timeout: 20_000 });
    expect(link.getAttribute("href")).toBe(`/login?returnTo=${encodeURIComponent(`/events/${EVENT}`)}`);
    said.mockRestore();
  }, 30_000);

  it("does not wait for the taking up: without an answer it reads, and an event that opens is simply shown", async () => {
    vi.useFakeTimers();
    try {
      mocks.takeUp.mockReturnValue(new Promise(() => undefined));
      show();
      await act(async () => { await vi.advanceTimersByTimeAsync(TAKE_UP_LIMIT_MS); });
      expect(screen.getByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
      expect(screen.queryByText(NOT_CHECKED)).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["no connection", new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")],
    ["a failure at the server", new ApiError(503, "Internal server error.", "INTERNAL_ERROR")],
  ])("after %s says that the invitation could not be checked, never that there is none", async (_what, failure) => {
    mocks.takeUp.mockRejectedValueOnce(failure);
    mocks.schedule.mockRejectedValueOnce(REFUSED);
    show();
    expect((await screen.findByRole("alert")).textContent).toContain(NOT_CHECKED);
    expect(screen.queryByText(NOT_THIS_ACCOUNT)).toBeNull();
    mocks.takeUp.mockResolvedValueOnce(FOUND);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
  });

  it("where it could not be checked, another account is not offered as the way in", async () => {
    mocks.takeUp.mockRejectedValueOnce(new ApiError(503, "Internal server error.", "INTERNAL_ERROR"));
    mocks.schedule.mockRejectedValueOnce(REFUSED);
    show();
    expect((await screen.findByRole("alert")).textContent).toContain(NOT_CHECKED);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByText("Use another account")).toBeNull();
  });

  it("asks to sign in when the sign-in is refused", async () => {
    const expired = new ApiError(401, "Session expired", "UNAUTHORIZED");
    mocks.takeUp.mockRejectedValueOnce(expired);
    mocks.schedule.mockRejectedValueOnce(expired);
    show();
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByText(NOT_CHECKED)).toBeNull();
  });

  it("tells a work account that an invitation cannot be used with it, and what to ask the venue for", async () => {
    // Taken on by a venue since this page signed them in: the server knows, the page does not yet.
    mocks.takeUp.mockResolvedValue({ takenUp: 0, worksForAVenue: true });
    mocks.schedule.mockRejectedValue(REFUSED);
    show();
    expect((await screen.findByRole("alert")).textContent).toBe(WORK_ACCOUNT);
    cleanup();

    // Signed in as a colleague: only the client's side is ever invited, so nothing is asked.
    mocks.takeUp.mockClear();
    useAuthStore.getState().setUser({ ...morag, role: "staff", venueId: "00000000-0000-4000-8000-00000000a002" });
    show();
    expect(await screen.findByText(WORK_ACCOUNT)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("This event is not available to your account.");
    expect(mocks.takeUp).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    // Once another address of theirs is invited, they change to it here and come back to this event.
    fireEvent.click(await screen.findByRole("button", { name: "Use another account", busy: false }, { timeout: 20_000 }));
    await waitFor(() => { expect(mocks.signOut).toHaveBeenCalledTimes(1); });
    expect(mocks.signOut.mock.calls[0]?.[0]).toMatchObject({ next: `/login?returnTo=${encodeURIComponent(`/events/${EVENT}`)}` });
  }, 30_000);

  it("takes up for the next account before it reads for it: what came of the last one's asking says nothing of theirs", async () => {
    show();
    expect(await screen.findByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
    mocks.schedule.mockClear();
    let answer: (value: TakenUp) => void = () => undefined;
    mocks.takeUp.mockReturnValueOnce(new Promise<TakenUp>((resolve) => { answer = resolve; }));
    await act(async () => { useAuthStore.getState().setUser({ ...morag, id: "00000000-0000-4000-8000-0000000000ab", email: "callum@example.test" }); await Promise.resolve(); });
    expect(screen.queryByRole("heading", { name: "Chamber dinner" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening your event schedule…");
    expect(mocks.schedule).not.toHaveBeenCalled();
    await act(async () => { answer(FOUND); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
    expect(mocks.schedule).toHaveBeenCalledTimes(1);
  });

  it("stops with the page, and asks anew for the next account on it", async () => {
    mocks.takeUp.mockReturnValueOnce(new Promise(() => undefined));
    show();
    act(() => { useAuthStore.getState().setUser({ ...morag, id: "00000000-0000-4000-8000-0000000000ab", email: "callum@example.test" }); });
    expect((mocks.takeUp.mock.calls[0]?.[0] as AbortSignal).aborted).toBe(true);
    await waitFor(() => { expect(mocks.takeUp).toHaveBeenCalledTimes(2); });
    expect(await screen.findByRole("heading", { name: "Chamber dinner" })).toBeTruthy();
    expect(mocks.schedule).toHaveBeenCalledTimes(1);

    cleanup();
    mocks.schedule.mockClear();
    let late: (value: TakenUp) => void = () => undefined;
    mocks.takeUp.mockReturnValueOnce(new Promise<TakenUp>((resolve) => { late = resolve; }));
    show();
    cleanup();
    await act(async () => { late(FOUND); await Promise.resolve(); });
    expect(mocks.schedule).not.toHaveBeenCalled();
  });
});

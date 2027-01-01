import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientHome, ClientHomeEvent, ClientHomePlan } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { SIGN_OUT_UNFINISHED } from "../../components/auth/leave-device.js";
import { forgetUnsentWords, unsentWords } from "../../lib/unsent-words.js";
import { TAKE_UP_LIMIT_MS } from "../../lib/take-up-first.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { ClientHomePage, eventIsPast, eventWhen, homeSummary, planHref } from "../ClientHomePage.js";

// ---------------------------------------------------------------------------
// The client's own home (fix-first 12). What it promises: the next event is
// the one focal thing, with the way into it; other events and the person's
// own plans follow; with nothing yet, the page says what will appear and
// offers two ways forward; a failed read says so and offers a retry; and an
// answer for one account never shows on another's screen.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({ getClientHome: vi.fn(), takeUp: vi.fn() }));
vi.mock("../../api/client-home.js", () => ({ getClientHome: mocks.getClientHome }));
vi.mock("../../api/event-invitations.js", () => ({ takeUpEventInvitations: mocks.takeUp }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));

const VENUE = { id: "00000000-0000-4000-8000-0000000000f1", name: "Trades Hall Glasgow", timezone: "Europe/London" };
const DAY = 86_400_000;

function event(id: string, name: string, startsAt: string | null, endsAt: string | null = null): ClientHomeEvent {
  return { id, name, eventType: "dinner", startsAt, endsAt, guestCount: 120, venue: VENUE, layoutCount: 1 };
}

function plan(id: string, name: string, eventId: string | null): ClientHomePlan {
  return {
    id, name, updatedAt: "2026-10-15T10:00:00.000Z", eventId,
    space: { id: "00000000-0000-4000-8000-0000000000a1", name: "Grand Hall" },
    venue: { id: VENUE.id, name: VENUE.name },
  };
}

const NEXT_ID = "00000000-0000-4000-8000-0000000000e1";
const LATER_ID = "00000000-0000-4000-8000-0000000000e2";
const PAST_ID = "00000000-0000-4000-8000-0000000000e3";
const PLAN_ID = "00000000-0000-4000-8000-0000000000c1";
const LONE_PLAN_ID = "00000000-0000-4000-8000-0000000000c2";

const soon = new Date(Date.now() + 10 * DAY).toISOString();
const soonEnd = new Date(Date.now() + 10 * DAY + 5 * 3_600_000).toISOString();
const later = new Date(Date.now() + 90 * DAY).toISOString();
const gone = new Date(Date.now() - 30 * DAY).toISOString();

const FULL: ClientHome = {
  events: [
    event(PAST_ID, "Spring lunch", gone),
    event(NEXT_ID, "Winter dinner", soon, soonEnd),
    event(LATER_ID, "Summer ball", later),
  ],
  plans: [plan(LONE_PLAN_ID, "Long tables idea", null), plan(PLAN_ID, "Rounds of ten", NEXT_ID)],
  planTotal: 2,
};

const morag: AuthUser = { id: "00000000-0000-4000-8000-0000000000aa", name: "Morag Reid", email: "morag@example.test", role: "planner", platformRole: "none", venueId: null };
const struan: AuthUser = { id: "00000000-0000-4000-8000-0000000000bb", name: "Struan Bell", email: "struan@example.test", role: "client", platformRole: "none", venueId: null };

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function signIn(user: AuthUser): void {
  useAuthStore.setState({ user, isAuthenticated: true, isLoading: false });
}

function show(): void {
  render(<MemoryRouter><ClientHomePage /></MemoryRouter>);
}

beforeEach(() => {
  mocks.getClientHome.mockReset();
  mocks.takeUp.mockReset();
  mocks.takeUp.mockResolvedValue({ takenUp: 0, worksForAVenue: false });
  signIn(morag);
});

afterEach(() => {
  cleanup();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false });
});

describe("the client's home", () => {
  it("opens on the next event, then the others, then the person's own plans", async () => {
    const answer = deferred<ClientHome>();
    mocks.getClientHome.mockReturnValueOnce(answer.promise);
    show();
    expect(screen.getByRole("status").textContent).toContain("Opening your events…");
    await act(async () => { answer.resolve(FULL); await answer.promise; });

    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Your events" })).toBeTruthy();
    expect(screen.getByText("2 events coming up and 2 saved plans.")).toBeTruthy();

    const next = screen.getByRole("region", { name: "Winter dinner" });
    expect(within(next).getByText("Next")).toBeTruthy();
    expect(within(next).getByRole("link", { name: "Open your event" }).getAttribute("href")).toBe(`/events/${NEXT_ID}`);
    expect(within(next).getByText("1 of your layouts is linked to it.")).toBeTruthy();

    const comingUp = screen.getByRole("region", { name: "Coming up" });
    expect(within(comingUp).getByRole("link", { name: /Summer ball/ }).getAttribute("href")).toBe(`/events/${LATER_ID}`);
    const earlier = screen.getByRole("region", { name: "Earlier" });
    expect(within(earlier).getByRole("link", { name: /Spring lunch/ }).getAttribute("href")).toBe(`/events/${PAST_ID}`);

    const plans = screen.getByRole("region", { name: "Your room plans" });
    expect(within(plans).getByRole("link", { name: /Rounds of ten/ }).getAttribute("href")).toBe(`/plan/${PLAN_ID}?eventId=${NEXT_ID}`);
    expect(within(plans).getByText(/For Winter dinner/)).toBeTruthy();
    expect(within(plans).getByRole("link", { name: /Long tables idea/ }).getAttribute("href")).toBe(`/plan/${LONE_PLAN_ID}`);
    expect(within(plans).getByRole("link", { name: "Start a new plan" }).getAttribute("href")).toBe("/plan?new=1");
    expect(screen.getByText("Dates, times and guest numbers are as the venue team holds them.")).toBeTruthy();
    // The account's own name, and the way out, are on the sheet.
    expect(screen.getByText("Morag Reid")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("asks at Sign out about a request written on an event and not sent, keeps it on Cancel, and forgets it on Discard", async () => {
    const requests = unsentWords<string>((words) => words === "" ? 0 : 1, () => "a request to the venue");
    requests.change(morag.id, NEXT_ID, () => "Ten more chairs for the top table, please.");
    mocks.getClientHome.mockResolvedValueOnce(FULL);
    try {
      show();
      await screen.findByRole("region", { name: "Winter dinner" });
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      const asked = await screen.findByRole("dialog", { name: "Sign out with words not saved?" });
      expect(asked.textContent).toContain("You have not finished with a request to the venue. Signing out loses what you wrote.");
      fireEvent.click(within(asked).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(requests.recall(morag.id, NEXT_ID)).toBe("Ten more chairs for the top table, please.");
      expect(screen.queryByRole("alert")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Discard and sign out" }));
      expect(requests.recall(morag.id, NEXT_ID)).toBeNull();
      // It went on to the provider, which has not loaded in this test and so cannot sign anybody out.
      expect((await screen.findByRole("alert")).textContent).toBe(SIGN_OUT_UNFINISHED);
    } finally {
      forgetUnsentWords();
    }
  });

  it("names an event stored without a name by its occasion and the venue's day, on its card and its plans (the event-name ruling)", async () => {
    const untitled = { ...event(NEXT_ID, "", "2031-12-05T18:00:00.000Z"), eventType: "wedding" };
    mocks.getClientHome.mockResolvedValueOnce({ events: [untitled, event(LATER_ID, "Summer ball", "2032-06-05T18:00:00.000Z")], plans: [plan(PLAN_ID, "Rounds of ten", NEXT_ID)], planTotal: 1 });
    show();
    const next = await screen.findByRole("region", { name: "Wedding, 5 December 2031" });
    expect(within(next).getByRole("heading", { level: 2, name: "Wedding, 5 December 2031" })).toBeTruthy();
    const plans = screen.getByRole("region", { name: "Your room plans" });
    expect(within(plans).getByText(/For Wedding, 5 December 2031/)).toBeTruthy();
  });

  it("leaves a guest count nobody has stated off an event's facts, and says a stated one", async () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    mocks.getClientHome.mockResolvedValueOnce({
      events: [{ ...event(NEXT_ID, "Winter dinner", soon, soonEnd), guestCount: 0 }, { ...event(LATER_ID, "Summer ball", later), guestCount: 0 }],
      plans: [], planTotal: 0,
    });
    show();
    const next = await screen.findByRole("region", { name: "Winter dinner" });
    expect(within(next).getByText(/Trades Hall Glasgow/u).textContent).toMatch(/^[^·]+ · Trades Hall Glasgow$/u);
    const comingUp = screen.getByRole("region", { name: "Coming up" });
    expect(within(comingUp).getByText(/Trades Hall Glasgow/u).textContent).toMatch(/^[^·]+ · Trades Hall Glasgow$/u);
    cleanup();
    mocks.getClientHome.mockResolvedValueOnce({ events: [{ ...event(NEXT_ID, "Winter dinner", soon, soonEnd), guestCount: 1 }], plans: [], planTotal: 0 });
    show();
    const stated = await screen.findByRole("region", { name: "Winter dinner" });
    expect(within(stated).getByText(/Trades Hall Glasgow/u).textContent).toMatch(/^[^·]+ · Trades Hall Glasgow · 1 guest$/u);
  });

  it("with nothing yet, says what will appear and offers a way forward", async () => {
    mocks.getClientHome.mockResolvedValueOnce({ events: [], plans: [], planTotal: 0 });
    show();
    expect(await screen.findByText("No event is listed for your account.")).toBeTruthy();
    const empty = screen.getByRole("region", { name: "When the venue links your event, it opens here" });
    // True as well for somebody whose only event was cancelled: they were let in, and it left the list.
    expect(within(empty).getByText("An event that is not going ahead is no longer listed here.")).toBeTruthy();
    expect(within(empty).getByRole("link", { name: "Plan a room" }).getAttribute("href")).toBe("/plan");
    expect(within(empty).getByRole("link", { name: "Send an enquiry" }).getAttribute("href")).toBe("/#enquire");
    expect(screen.queryByRole("region", { name: "Your room plans" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("with plans but no event, lists the plans beneath the same way forward", async () => {
    mocks.getClientHome.mockResolvedValueOnce({ events: [], plans: [plan(LONE_PLAN_ID, "Long tables idea", null)], planTotal: 1 });
    show();
    expect(await screen.findByText("No event is listed for your account. You have 1 saved plan.")).toBeTruthy();
    expect(screen.getByRole("region", { name: "When the venue links your event, it opens here" })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Your room plans" })).getByRole("link", { name: /Long tables idea/ })).toBeTruthy();
  });

  it("says when more plans exist than are shown", async () => {
    mocks.getClientHome.mockResolvedValueOnce({ events: [], plans: [plan(LONE_PLAN_ID, "Long tables idea", null)], planTotal: 140 });
    show();
    expect(await screen.findByText("Showing your 1 most recently saved plans of 140.")).toBeTruthy();
  });

  it("says a failed read plainly and loads again on Try again", async () => {
    mocks.getClientHome.mockRejectedValueOnce(new ApiError(500, "Server error", "SERVER_ERROR"));
    show();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your events could not be loaded just now. Nothing on them has changed.");
    const retry = deferred<ClientHome>();
    mocks.getClientHome.mockReturnValueOnce(retry.promise);
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("status").textContent).toContain("Opening your events…");
    await act(async () => { retry.resolve(FULL); await retry.promise; });
    expect(screen.getByRole("region", { name: "Winter dinner" })).toBeTruthy();
    expect(mocks.getClientHome).toHaveBeenCalledTimes(2);
  });

  it("asks to sign in again when the session has gone", async () => {
    mocks.getClientHome.mockRejectedValueOnce(new ApiError(401, "Session expired", "UNAUTHORIZED"));
    show();
    const signInLink = await screen.findByRole("link", { name: "Sign in" });
    expect(signInLink.getAttribute("href")).toBe("/login?returnTo=%2Fevents");
  });

  it("never shows one account's answer to the next account", async () => {
    const forMorag = deferred<ClientHome>();
    const forStruan = deferred<ClientHome>();
    mocks.getClientHome.mockReturnValueOnce(forMorag.promise).mockReturnValueOnce(forStruan.promise);
    show();
    await waitFor(() => { expect(mocks.getClientHome).toHaveBeenCalledTimes(1); });
    act(() => { signIn(struan); });
    await waitFor(() => { expect(mocks.getClientHome).toHaveBeenCalledTimes(2); });
    // Morag's answer arrives after the switch: it was asked for her, so it is dropped.
    await act(async () => { forMorag.resolve(FULL); await forMorag.promise; });
    expect(screen.queryByText("Winter dinner")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Opening your events…");
    await act(async () => { forStruan.resolve({ events: [], plans: [], planTotal: 0 }); await forStruan.promise; });
    expect(screen.getByText("No event is listed for your account.")).toBeTruthy();
    expect(screen.queryByText("Winter dinner")).toBeNull();
  });
});

// The venue lets a person in by their address, and the event is theirs once
// they take that up: the page asks for it before it reads (lib/take-up-first.ts).
describe("an event the venue has invited somebody to", () => {
  const NONE: ClientHome = { events: [], plans: [], planTotal: 0 };
  const NOT_CHECKED = "Whether the venue has invited you to an event could not be checked just now.";

  it("is taken up before the page reads, so that the first look shows it", async () => {
    const answer = deferred<{ takenUp: number; worksForAVenue: boolean }>();
    mocks.takeUp.mockReturnValueOnce(answer.promise);
    mocks.getClientHome.mockResolvedValue({ ...NONE, events: [{ ...event(NEXT_ID, "Winter dinner", soon, soonEnd), layoutCount: 0 }] });
    show();
    expect(screen.getByRole("status").textContent).toContain("Opening your events…");
    expect(mocks.getClientHome).not.toHaveBeenCalled();
    await act(async () => { answer.resolve({ takenUp: 1, worksForAVenue: false }); await answer.promise; });
    const next = await screen.findByRole("region", { name: "Winter dinner" });
    // They saved no layout for it, and nothing is said of one.
    expect(next.textContent).not.toMatch(/layout/iu);
    expect(screen.getByText("You have not saved a room plan yet.")).toBeTruthy();
    expect(mocks.getClientHome).toHaveBeenCalledTimes(1);
  });

  it("does not keep the page waiting: without an answer it reads what it can and says what it does not know", async () => {
    vi.useFakeTimers();
    try {
      mocks.takeUp.mockReturnValue(new Promise(() => undefined));
      mocks.getClientHome.mockResolvedValue({ ...NONE, plans: [plan(LONE_PLAN_ID, "Long tables idea", null)], planTotal: 1 });
      show();
      await act(async () => { await vi.advanceTimersByTimeAsync(TAKE_UP_LIMIT_MS - 1); });
      expect(mocks.getClientHome).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole("alert").textContent).toContain(NOT_CHECKED);
      expect(screen.getByRole("link", { name: /Long tables idea/ })).toBeTruthy();
      // Not that nothing is linked: that is what it could not find out.
      expect(document.body.textContent).not.toMatch(/listed for your account|links your event/u);
      // The request it gave up is stopped.
      expect((mocks.takeUp.mock.calls[0]?.[0] as AbortSignal).aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ["no connection", new ApiError(0, "Network error — check your connection", "NETWORK_ERROR")],
    ["a failure at the server", new ApiError(500, "Internal server error.", "INTERNAL_ERROR")],
    ["too many at once", new ApiError(429, "Too many requests — please slow down.", "RATE_LIMITED")],
  ])("reads on after %s, and Check again takes up again", async (_what, failure) => {
    mocks.takeUp.mockRejectedValueOnce(failure);
    mocks.getClientHome.mockResolvedValueOnce(NONE);
    show();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(NOT_CHECKED);
    expect(screen.queryByText("No event is listed for your account.")).toBeNull();
    mocks.getClientHome.mockResolvedValueOnce({ ...NONE, events: [event(NEXT_ID, "Winter dinner", soon, soonEnd)] });
    fireEvent.click(within(alert).getByRole("button", { name: "Check again" }));
    expect(await screen.findByRole("region", { name: "Winter dinner" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mocks.takeUp).toHaveBeenCalledTimes(2);
  });

  it("still shows the events it has when the invitations could not be checked", async () => {
    mocks.takeUp.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    mocks.getClientHome.mockResolvedValueOnce(FULL);
    show();
    expect(await screen.findByRole("region", { name: "Winter dinner" })).toBeTruthy();
    expect(screen.getByText("2 events coming up and 2 saved plans.")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Whether the venue has invited you to another event could not be checked just now.");
  });

  it("asks to sign in when the sign-in is refused, and says nothing of invitations", async () => {
    mocks.takeUp.mockRejectedValueOnce(new ApiError(401, "Session expired", "UNAUTHORIZED"));
    mocks.getClientHome.mockRejectedValueOnce(new ApiError(401, "Session expired", "UNAUTHORIZED"));
    show();
    expect(await screen.findByRole("link", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByText(NOT_CHECKED)).toBeNull();
  });

  it("tells a work account that an invitation cannot be used with it, and never that an event will open here", async () => {
    mocks.takeUp.mockResolvedValueOnce({ takenUp: 0, worksForAVenue: true });
    mocks.getClientHome.mockResolvedValueOnce(NONE);
    show();
    expect(await screen.findByText("You are signed in with a work account, and an invitation cannot be used with one. "
      + "If you were invited to an event, ask the venue to invite another address of yours.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/listed for your account|links your event/u);
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it("stops with the page: gone back from, it reads nothing", async () => {
    const answer = deferred<{ takenUp: number; worksForAVenue: boolean }>();
    mocks.takeUp.mockReturnValueOnce(answer.promise);
    show();
    cleanup();
    expect((mocks.takeUp.mock.calls[0]?.[0] as AbortSignal).aborted).toBe(true);
    await act(async () => { answer.resolve({ takenUp: 1, worksForAVenue: false }); await answer.promise; });
    expect(mocks.getClientHome).not.toHaveBeenCalled();
  });
});

describe("the home's facts", () => {
  it("reads an event's date and times on the venue's clock", () => {
    // 18:00 UTC in December is 18:00 in Glasgow; in June it is 19:00.
    expect(eventWhen({ startsAt: "2026-12-05T18:00:00.000Z", endsAt: "2026-12-05T23:00:00.000Z", venue: VENUE }))
      .toEqual({ day: "5", monthYear: "December 2026", weekday: "Saturday", time: "18:00 to 23:00" });
    expect(eventWhen({ startsAt: "2027-06-05T18:00:00.000Z", endsAt: null, venue: VENUE }))
      .toEqual({ day: "5", monthYear: "June 2027", weekday: "Saturday", time: "19:00" });
    expect(eventWhen({ startsAt: null, endsAt: null, venue: VENUE })).toBeNull();
  });

  it("counts an event as past only once it has ended", () => {
    const now = Date.parse("2026-12-05T20:00:00.000Z");
    expect(eventIsPast({ startsAt: "2026-12-05T18:00:00.000Z", endsAt: "2026-12-05T23:00:00.000Z" }, now)).toBe(false);
    expect(eventIsPast({ startsAt: "2026-12-05T18:00:00.000Z", endsAt: null }, now)).toBe(true);
    expect(eventIsPast({ startsAt: null, endsAt: null }, now)).toBe(false);
  });

  it("summarises in plain counts", () => {
    expect(homeSummary(0, 0, 0)).toBe("No event is listed for your account.");
    expect(homeSummary(0, 0, 3)).toBe("No event is listed for your account. You have 3 saved plans.");
    expect(homeSummary(1, 2, 1)).toBe("1 event coming up and 1 saved plan.");
    expect(homeSummary(0, 2, 4)).toBe("2 past events and 4 saved plans.");
    expect(homeSummary(1, 0, 0)).toBe("1 event coming up.");
    expect(homeSummary(0, 1, 0)).toBe("1 past event.");
  });

  it("opens a linked plan inside its event", () => {
    expect(planHref({ id: PLAN_ID, eventId: NEXT_ID })).toBe(`/plan/${PLAN_ID}?eventId=${NEXT_ID}`);
    expect(planHref({ id: PLAN_ID, eventId: null })).toBe(`/plan/${PLAN_ID}`);
  });
});

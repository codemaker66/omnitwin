import { cleanup, render } from "@testing-library/react";
import { OPERATING_SETTINGS_DEFAULTS } from "@omnitwin/types";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetAnswersAhead } from "../../api/answers-ahead.js";
import { api } from "../../api/client.js";
import { DashboardPage } from "../../pages/DashboardPage.js";
import { DiaryBoardPage } from "../../pages/diary/DiaryBoardPage.js";
import { HallkeeperPage } from "../../pages/HallkeeperPage.js";
import { DayBoardRoute } from "../../pages/hallkeeper/DayBoardRoute.js";
import { firstBoundaryHour, noteBoundaryHour } from "../../pages/hallkeeper/lib/boundary-hours.js";
import { useAuthStore, type AuthUser } from "../../stores/auth-store.js";
import { listPendingProgress, type QueuedProgressOp } from "../progress-sync-queue.js";
import { askStaffPageAhead } from "../staff-questions-ahead.js";

// ---------------------------------------------------------------------------
// The questions asked as a staff link goes down have to be word for word what
// the page asks as it opens, or they cost a request and save nothing. So each
// page is opened here, for real, over a stand-in for the network, and every
// question asked ahead must be one it asks, and must not be asked again.
// ---------------------------------------------------------------------------

vi.mock("../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: () => ({ connected: false, dropped: false, presence: [] }),
}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../progress-sync-queue.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../progress-sync-queue.js")>(),
  listPendingProgress: vi.fn(() => Promise.resolve([])),
}));

const VENUE = "20000000-0000-4000-8000-000000000002";
const fetchMock = vi.fn<typeof fetch>();
const asked = (): string[] => fetchMock.mock.calls.map(([input]) => {
  const { pathname, search } = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  return pathname + search;
});

/** The settings are answered in full, for they decide what the Day Board asks
 *  next; to anything else there is nothing the page can read. */
function stand(input: RequestInfo | URL): Promise<Response> {
  const settings = (input instanceof Request ? input.url : String(input)).endsWith("/operating-settings");
  return Promise.resolve(new Response(JSON.stringify({ data: settings ? OPERATING_SETTINGS_DEFAULTS : null })));
}

const ACTOR: AuthUser = {
  id: "10000000-0000-4000-8000-000000000001", name: "Actor", email: "actor@example.test", venueId: VENUE, role: "admin", platformRole: "none",
};

beforeEach(() => {
  // An answer is handed over only while it is new. How long a busy machine takes to draw a page is not the matter here.
  vi.useFakeTimers({ toFake: ["Date"] });
  fetchMock.mockReset();
  fetchMock.mockImplementation(stand);
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.getState().setUser(ACTOR);
});
afterEach(() => {
  cleanup();
  forgetAnswersAhead();
  useAuthStore.getState().logout();
  // The device keeps each venue's hour, whoever signs in.
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const LAYOUT = "30000000-0000-4000-8000-000000000003";
const EVENT = "40000000-0000-4000-8000-000000000004";
const setupSheet = (): ReactElement => <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>;

const PAGES: readonly (readonly [address: string, page: () => ReactElement, questions: number])[] = [
  ["/diary", () => <DiaryBoardPage />, 2],
  ["/hallkeeper/today", () => <DayBoardRoute />, 3],
  ["/dashboard", () => <DashboardPage />, 8],
  ["/dashboard?view=enquiries", () => <DashboardPage />, 8],
  ["/dashboard?view=search", () => <DashboardPage />, 2],
  ["/dashboard?view=proposals", () => <DashboardPage />, 1],
  ["/dashboard?view=pipeline", () => <DashboardPage />, 1],
  ["/dashboard?view=settings", () => <DashboardPage />, 1],
  [`/hallkeeper/${LAYOUT}?eventId=${EVENT}`, setupSheet, 2],
  [`/hallkeeper/${LAYOUT}`, setupSheet, 2],
];

describe("a staff page's first questions, asked as its link goes down", () => {
  it.each(PAGES)("are the ones %s asks, and are not asked again", async (address, page, questions) => {
    const press = async (): Promise<readonly string[]> => {
      fetchMock.mockClear();
      askStaffPageAhead(new URL(address, window.location.href));
      await vi.waitFor(() => { expect(asked()).toHaveLength(questions); });
      return asked();
    };
    const open = async (): Promise<void> => {
      render(<MemoryRouter initialEntries={[address]}>{page()}</MemoryRouter>);
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    };
    const timesAsked = (question: string): number => asked().filter((one) => one === question).length;

    // Opened with nothing asked ahead, the page asks every one of them itself.
    const ahead = await press();
    forgetAnswersAhead();
    fetchMock.mockClear();
    await open();
    await vi.waitFor(() => { expect(asked()).toEqual(expect.arrayContaining([...ahead])); }, { timeout: 5_000 });
    // The page's own header reads the venue as well, so one question can be asked twice.
    const byItself = ahead.map(timesAsked);
    cleanup();

    // Opened by a press, no question is asked more often than that, the press's own included.
    expect(await press()).toEqual(expect.arrayContaining([...ahead]));
    await open();
    expect(ahead.map(timesAsked)).toEqual(byItself);
  });

  it("asks for the Day Board's hours beside the settings that place them, and again when a venue keeps another hour", async () => {
    const hour = (OPERATING_SETTINGS_DEFAULTS.dayBoundaryHour + 2) % 24;
    fetchMock.mockImplementation((input) => Promise.resolve(new Response(JSON.stringify({
      data: (input instanceof Request ? input.url : String(input)).endsWith("/operating-settings") ? { ...OPERATING_SETTINGS_DEFAULTS, dayBoundaryHour: hour } : null,
    }))));
    const days = (): string[] => asked().filter((question) => question.startsWith("/calendar"));
    const press = (): void => { askStaffPageAhead(new URL("/hallkeeper/today", window.location.href)); };

    press();
    await vi.waitFor(() => { expect(days()).toHaveLength(2); });
    const [guessed, right] = days();
    expect(guessed).not.toBe(right);
    // The next press knows, and asks for that one alone.
    fetchMock.mockClear();
    press();
    await vi.waitFor(() => { expect(asked()).toHaveLength(3); });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(days()).toEqual([right]);

    // And so does the board that opens: it reads and draws that day alone, not the standard hour's first.
    render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardRoute /></MemoryRouter>);
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    expect(new Set(days())).toEqual(new Set([right]));
  });

  // Opened on an hour of its own, the board asked for another day first and then for this one again (T-1080).
  it("has the Day Board that opens before the settings have answered ask for the day its press has asked for", async () => {
    let answerSettings: () => void = () => undefined;
    const settingsAnswer = new Promise<void>((resolve) => { answerSettings = resolve; });
    fetchMock.mockImplementation(async (input) => {
      if ((input instanceof Request ? input.url : String(input)).endsWith("/operating-settings")) await settingsAnswer;
      return stand(input);
    });
    // The days it could open on. The one after, which has not begun, it reads as well, for its line about tomorrow.
    const days = (): Set<string> => new Set(asked().filter((question) => question.startsWith("/calendar")
      && Date.parse(new URLSearchParams(question.split("?")[1]).get("from") ?? "") <= Date.now()));

    askStaffPageAhead(new URL("/hallkeeper/today", window.location.href));
    await vi.waitFor(() => { expect(days().size).toBe(1); });
    const pressed = days();
    const askedAtThePress = new Set(asked());
    render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardRoute /></MemoryRouter>);
    // It has asked what only an open board asks, and has had the time to ask for a day.
    await vi.waitFor(() => { expect(asked().some((question) => !askedAtThePress.has(question))).toBe(true); });
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    expect(days()).toEqual(pressed);

    answerSettings();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(days()).toEqual(pressed);
  });

  it.each([
    ["they sign out", (): void => { useAuthStore.getState().logout(); }],
    ["someone else signs in", (): void => { useAuthStore.getState().setUser({ ...ACTOR, id: "10000000-0000-4000-8000-000000000009" }); }],
    ["their venue changes", (): void => { useAuthStore.getState().setUser({ ...ACTOR, venueId: "20000000-0000-4000-8000-000000000009" }); }],
    ["their role changes", (): void => { useAuthStore.getState().confirmUser({ ...ACTOR, role: "staff" }); }],
  ])("lets go of what was asked for a person when %s", async (_when, change) => {
    const questions = (): number => asked().filter((question) => question === `/venues/${VENUE}`).length;
    const press = async (): Promise<void> => {
      askStaffPageAhead(new URL("/hallkeeper/today", window.location.href));
      await vi.waitFor(() => { expect(asked().filter((question) => question.endsWith("/operating-settings"))).not.toHaveLength(0); });
    };
    await press();
    await api.get(`/venues/${VENUE}`);
    expect(questions()).toBe(1);
    // The same person confirmed again changes nothing.
    await press();
    useAuthStore.getState().confirmUser({ ...ACTOR });
    await api.get(`/venues/${VENUE}`);
    expect(questions()).toBe(2);

    await press();
    const ownHour = OPERATING_SETTINGS_DEFAULTS.dayBoundaryHour + 2;
    noteBoundaryHour(VENUE, ownHour);
    expect(firstBoundaryHour(VENUE)).toBe(ownHour);
    change();
    expect(firstBoundaryHour(VENUE)).toBe(OPERATING_SETTINGS_DEFAULTS.dayBoundaryHour);
    await api.get(`/venues/${VENUE}`);
    expect(questions()).toBe(4);
  });

  // One that is sent between the press and the page would be in neither: no longer on the device, not yet in the answer.
  it("leaves a sheet's shared checks to its page while this device holds checks of that sheet to be sent", async () => {
    const waiting = (configId: string): QueuedProgressOp => ({ configId, eventId: EVENT, rowKey: "row", desiredChecked: true, queuedAt: "2026-12-26T20:00:00.000Z" });
    const press = async (): Promise<readonly string[]> => {
      fetchMock.mockClear();
      askStaffPageAhead(new URL(`/hallkeeper/${LAYOUT}?eventId=${EVENT}`, window.location.href));
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      return asked();
    };
    const sheet = `/hallkeeper/${LAYOUT}/v2?eventId=${EVENT}`;
    vi.mocked(listPendingProgress).mockResolvedValueOnce([waiting(LAYOUT)]);
    expect(await press()).toEqual([sheet]);
    vi.mocked(listPendingProgress).mockRejectedValueOnce(new Error("The device could not be read."));
    expect(await press()).toEqual([sheet]);
    vi.mocked(listPendingProgress).mockResolvedValueOnce([waiting(VENUE)]);
    expect(await press()).toEqual([sheet, `/hallkeeper/${LAYOUT}/progress?eventId=${EVENT}`]);
  });

  it("asks nothing for the desk that is on the screen already", async () => {
    window.history.replaceState(null, "", "/dashboard?view=enquiries&enquiry=1");
    try {
      askStaffPageAhead(new URL("/dashboard", window.location.href));
      askStaffPageAhead(new URL("/dashboard?view=enquiries", window.location.href));
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(asked()).toEqual([]);
      askStaffPageAhead(new URL("/dashboard?view=proposals", window.location.href));
      await vi.waitFor(() => { expect(asked()).toHaveLength(1); });
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("asks nothing for an address that names a day, a filter or a record, for any other page, or for someone with no venue", async () => {
    for (const address of ["/diary?date=2026-12-24", "/hallkeeper/today?register=wall", "/dashboard?view=enquiries&enquiry=1", "/dashboard?view=team", "/plan", "/"]) {
      askStaffPageAhead(new URL(address, window.location.href));
    }
    useAuthStore.getState().logout();
    askStaffPageAhead(new URL("/diary", window.location.href));
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(asked()).toEqual([]);
  });
});

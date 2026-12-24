import { cleanup, render } from "@testing-library/react";
import { OPERATING_SETTINGS_DEFAULTS } from "@omnitwin/types";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetAnswersAhead } from "../../api/answers-ahead.js";
import { DashboardPage } from "../../pages/DashboardPage.js";
import { DiaryBoardPage } from "../../pages/diary/DiaryBoardPage.js";
import { DayBoardRoute } from "../../pages/hallkeeper/DayBoardRoute.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { askStaffPageAhead } from "../staff-questions-ahead.js";

// ---------------------------------------------------------------------------
// The questions asked as a staff link goes down have to be word for word what
// the page asks as it opens, or they cost a request and save nothing. So each
// page is opened here, for real, over a stand-in for the network, and every
// question asked ahead must be one it asks, and then be asked only once.
// ---------------------------------------------------------------------------

vi.mock("../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: () => ({ connected: false, dropped: false, presence: [] }),
}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));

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

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(stand);
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.getState().setUser({
    id: "10000000-0000-4000-8000-000000000001", name: "Actor", email: "actor@example.test", venueId: VENUE, role: "admin", platformRole: "none",
  });
});
afterEach(() => {
  cleanup();
  forgetAnswersAhead();
  useAuthStore.getState().logout();
  vi.unstubAllGlobals();
});

const PAGES: readonly (readonly [address: string, page: () => ReactElement, questions: number])[] = [
  ["/diary", () => <DiaryBoardPage />, 2],
  ["/hallkeeper/today", () => <DayBoardRoute />, 3],
  ["/dashboard", () => <DashboardPage />, 7],
  ["/dashboard?view=enquiries", () => <DashboardPage />, 7],
  ["/dashboard?view=search", () => <DashboardPage />, 2],
  ["/dashboard?view=proposals", () => <DashboardPage />, 1],
  ["/dashboard?view=pipeline", () => <DashboardPage />, 1],
  ["/dashboard?view=settings", () => <DashboardPage />, 1],
];

describe("a staff page's first questions, asked as its link goes down", () => {
  it.each(PAGES)("are the ones %s asks, and are asked once", async (address, page, questions) => {
    const press = async (): Promise<readonly string[]> => {
      fetchMock.mockClear();
      askStaffPageAhead(new URL(address, window.location.href));
      await vi.waitFor(() => { expect(asked()).toHaveLength(questions); });
      return asked();
    };
    const open = (): void => { render(<MemoryRouter initialEntries={[address]}>{page()}</MemoryRouter>); };

    // Opened with nothing asked ahead, the page asks every one of them itself.
    const ahead = await press();
    forgetAnswersAhead();
    fetchMock.mockClear();
    open();
    await vi.waitFor(() => { expect(asked()).toEqual(expect.arrayContaining([...ahead])); }, { timeout: 5_000 });
    cleanup();

    // Opened by a press, it asks none of them again.
    expect(await press()).toEqual(expect.arrayContaining([...ahead]));
    open();
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    for (const question of ahead) expect(asked().filter((one) => one === question), question).toHaveLength(1);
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

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse } from "@omnitwin/types";
import { DiaryBoardPage } from "../DiaryBoardPage.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { welcomeStorageKey } from "../lib/welcome.js";

// ---------------------------------------------------------------------------
// Render budget of the Diary Board (the overview costs tens of milliseconds a
// render at board size): unrelated page state — palette typing, the refresh
// indicator, enquiry reloads — must not re-render the overview or the grid,
// and the enquiry tray's drag chip must follow the pointer on its own.
// ---------------------------------------------------------------------------

const { getCalendarMock, listEnquiriesMock, renders, countRendersInside } = vi.hoisted(() => {
  const counts = { overview: 0, grid: 0, page: 0 };
  /** Swap a React.memo component's inner render for a counting pass-through,
   *  so only renders the memo lets through are counted. Throws if the
   *  component is not (or is no longer) memoised. */
  function countInside(component: unknown, count: () => void): void {
    if (typeof component !== "object" || component === null || !("type" in component) || typeof component.type !== "function") {
      throw new Error("expected a React.memo component");
    }
    const inner = component.type;
    Object.assign(component, {
      type: (props: object): unknown => {
        count();
        return Reflect.apply(inner, undefined, [props]);
      },
    });
  }
  return { getCalendarMock: vi.fn(), listEnquiriesMock: vi.fn(), renders: counts, countRendersInside: countInside };
});

// Goal 19 S7: the Diary reads the venue's window for its line about the screens;
// a unit test has no venue settings, so the line says only that no screen is on.
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => Promise.resolve(null),
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));

vi.mock("../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  createBooking: vi.fn(),
  updateBookingAsSeen: vi.fn(),
  changedSinceSeen: vi.fn(),
  transitionBooking: vi.fn(),
  convertEnquiry: vi.fn(),
}));
vi.mock("../../../api/enquiries.js", () => ({ listEnquiries: listEnquiriesMock }));
// Asked for when a new hold's form opens: this venue has no rule.
vi.mock("../../../api/hold-rule.js", () => ({
  getHoldRule: () => Promise.resolve({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" }),
}));
// The header's Find searches clients for staff a moment after typing settles;
// this suite measures renders, so the search finds nothing.
vi.mock("../../../api/clients.js", () => ({
  searchClients: () => Promise.resolve({ users: [], guestLeads: [], configurations: [], contacts: [], accounts: [], deals: [], proposals: [] }),
}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../api/spaces.js", () => ({
  getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }),
}));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
// The shell reads the unread count for the nav chip; this suite does not
// exercise notifications, so the edge is stubbed like the rest of them.
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));
// The page calls useDiaryLive exactly once per render: a page render counter.
vi.mock("../hooks/useDiaryLive.js", () => ({
  useDiaryLive: () => {
    renders.page += 1;
    return { connected: true, presence: [] };
  },
}));
vi.mock("../components/BoardOverview.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/BoardOverview.js")>();
  countRendersInside(actual.BoardOverview, () => { renders.overview += 1; });
  return actual;
});
vi.mock("../components/BoardGrid.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/BoardGrid.js")>();
  countRendersInside(actual.BoardGrid, () => { renders.grid += 1; });
  return actual;
});

const VENUE = "00000000-0000-4000-8000-000000000001";
const STAFF_USER_ID = "00000000-0000-4000-8000-0000000000ff";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000b2";
const DATED_URL = "/diary?view=week&date=2026-09-16";

function fixture(): CalendarResponse {
  return {
    venueId: VENUE,
    range: { from: "2026-09-13T23:00:00.000Z", to: "2026-09-20T23:00:00.000Z" },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [
      {
        entryType: "booking", id: "00000000-0000-4000-8000-0000000000c1", spaceId: GRAND_HALL, kind: "ink",
        status: "active", state: "ink", title: "Chamber dinner", eventType: "dinner",
        startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z", rank: null, jointFlag: false,
        decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
      },
      {
        entryType: "booking", id: "00000000-0000-4000-8000-0000000000c2", spaceId: SALOON, kind: "hold",
        status: "active", state: "hold", title: "MacLeod wedding", eventType: "wedding",
        startsAt: "2026-09-19T12:00:00.000Z", endsAt: "2026-09-19T20:00:00.000Z", rank: 1, jointFlag: false,
        decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
      },
    ],
    conflicts: {
      conflicts: [],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps checked." },
      },
    },
  };
}

function renderPage(url: string): void {
  render(
    <MemoryRouter initialEntries={[url]}>
      <DiaryBoardPage />
    </MemoryRouter>,
  );
}

async function settled(): Promise<void> {
  await screen.findByText("Fiona MacLeod");
  await waitFor(() => {
    expect(screen.queryByText("Loading open enquiries…")).toBeNull();
    expect(screen.queryByText("Refreshing the Diary…")).toBeNull();
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-16T10:00:00.000Z"));
  renders.overview = 0;
  renders.grid = 0;
  renders.page = 0;
  getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
  listEnquiriesMock.mockResolvedValue([{
    id: "00000000-0000-4000-8000-0000000000e1", venueId: VENUE, spaceId: GRAND_HALL, configurationId: null,
    userId: null, guestEmail: null, guestPhone: null, guestName: "Fiona MacLeod", state: "submitted",
    name: "Fiona MacLeod", email: "fiona@example.com", preferredDate: "2026-09-19", eventType: "wedding",
    estimatedGuests: 120, message: null, createdAt: "2026-07-01T09:00:00.000Z", updatedAt: "2026-07-01T09:00:00.000Z",
  }]);
  useAuthStore.setState({
    user: { id: STAFF_USER_ID, email: "staff@test.com", role: "staff", platformRole: "none", venueId: VENUE, name: "Test Staff" },
    isAuthenticated: true, isLoading: false, error: null,
  });
  window.localStorage.setItem(welcomeStorageKey(STAFF_USER_ID), "1");
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(document, "elementsFromPoint");
  vi.useRealTimers();
  vi.clearAllMocks();
  window.localStorage.clear();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null });
});

describe("Diary Board render budget", () => {
  it.each([
    { link: "a dated link", url: DATED_URL },
    { link: "the nav's plain /diary link", url: "/diary" },
  ])("opening, typing in and closing Find never re-renders the page or its overview ($link)", async ({ url }) => {
    renderPage(url);
    await screen.findByRole("region", { name: "Room and day booking summaries" });
    await settled();
    const before = renders.overview;
    expect(before).toBeGreaterThan(0);
    // Without ?date= the anchor is the clock itself; let it move on.
    vi.setSystemTime(new Date("2026-09-16T10:00:05.000Z"));
    const pageBefore = renders.page;
    // Ctrl/Cmd-K is the header's Find now; opening it renders the header alone.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const find = screen.getByRole("dialog", { name: "Find" });
    const input = within(find).getByRole("combobox", { name: "Find" });
    for (const value of ["M", "Ma", "Mac", "MacL", "MacLe"]) fireEvent.change(input, { target: { value } });
    // The query lives in Find: keystrokes do not render the page at all.
    expect(renders.page).toBe(pageBefore);
    // The board's own findings come with it, under its heading.
    expect(within(find).getByText("On the board")).toBeDefined();
    expect(within(find).getByRole("option", { name: /^MacLeod wedding, booking/ })).toBeDefined();
    expect(within(find).getByRole("option", { name: /^Fiona MacLeod, enquiry/ })).toBeDefined();
    expect(renders.overview).toBe(before);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    // Reopening starts from an empty query, as before.
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("combobox", { name: "Find" })).toHaveProperty("value", "");
    expect(renders.page).toBe(pageBefore);
    expect(renders.overview).toBe(before);
  });

  it("a booking found closes Find and is focused on the board", async () => {
    renderPage(DATED_URL);
    await settled();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const input = screen.getByRole("combobox", { name: "Find" });
    fireEvent.change(input, { target: { value: "chamber" } });
    // A client may answer the words better than the board does, so Enter opens the best of both once both are in.
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByText("Searching clients, then opening the best match…")).toBeDefined();
    await waitFor(() => { expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull(); });
    expect(document.activeElement?.id).toBe("diary-block-00000000-0000-4000-8000-0000000000c1");
  });

  it("letters typed with Find open never reach the board behind it", async () => {
    renderPage(DATED_URL);
    await settled();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    const close = within(screen.getByRole("dialog", { name: "Find" })).getByRole("button", { name: "Close Find" });
    close.focus();
    const reads = getCalendarMock.mock.calls.length;
    // "d" re-ranges the board to a day, and so reads it, when nothing holds the keys.
    fireEvent.keyDown(close, { key: "d" });
    // Nor with focus dropped on the page itself while Find is open.
    fireEvent.keyDown(document.body, { key: "d" });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(getCalendarMock).toHaveBeenCalledTimes(reads);
    // The control: with Find put away, the same key does reach the board.
    fireEvent.click(close);
    expect(screen.queryByRole("dialog", { name: "Find" })).toBeNull();
    fireEvent.keyDown(document.body, { key: "d" });
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(reads); });
  });

  it("offers a read-only role no enquiry it could not hold a date for", async () => {
    useAuthStore.setState({
      user: { id: STAFF_USER_ID, email: "hk@test.com", role: "hallkeeper", platformRole: "none", venueId: VENUE, name: "Test Hallkeeper" },
    });
    renderPage(DATED_URL);
    await settled();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "macleod" } });
    expect(screen.getByRole("option", { name: /^MacLeod wedding, booking/u })).toBeDefined();
    expect(screen.queryByRole("option", { name: /^Fiona MacLeod, enquiry/u })).toBeNull();
  });

  it("offers only the bookings the board shows: a released one waits for Show released & cancelled", async () => {
    const withReleased = fixture();
    getCalendarMock.mockImplementation(() => Promise.resolve({
      ...withReleased,
      entries: [...withReleased.entries, {
        ...withReleased.entries[0], id: "00000000-0000-4000-8000-0000000000c9", status: "released", title: "Released lunch",
      }],
    } as CalendarResponse));
    renderPage(DATED_URL);
    await settled();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "lunch" } });
    expect(screen.queryByRole("option", { name: /^Released lunch/u })).toBeNull();
    expect(screen.queryByRole("option", { name: /^Chamber dinner/u })).toBeNull();
    fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "chamber" } });
    expect(screen.getByRole("option", { name: /^Chamber dinner, booking/u })).toBeDefined();
    // Once the board shows released and cancelled bookings, Find offers them too.
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Find" }), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show released & cancelled" }));
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "lunch" } });
    expect(screen.getByRole("option", { name: /^Released lunch, booking/u })).toBeDefined();
  });

  it("offers a room only where the board draws it: the overview's row, never the phone's agenda", async () => {
    renderPage(DATED_URL);
    await settled();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "grand" } });
    expect(screen.getByRole("option", { name: /^Grand Hall, room/u })).toBeDefined();
    cleanup();

    // A phone: the week reads as an agenda, with no room rows to bring into view.
    const matchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: query === "(max-width: 760px)", media: query, onchange: null,
        addEventListener: () => undefined, removeEventListener: () => undefined,
        addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
      }),
    });
    try {
      renderPage(DATED_URL);
      await settled();
      fireEvent.keyDown(window, { key: "k", ctrlKey: true });
      fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "grand" } });
      expect(screen.queryByRole("option", { name: /^Grand Hall, room/u })).toBeNull();
      // Its bookings are still there to be found and focused.
      fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "chamber" } });
      fireEvent.keyDown(screen.getByRole("combobox", { name: "Find" }), { key: "Enter" });
      await waitFor(() => { expect(document.activeElement?.id).toBe("diary-block-00000000-0000-4000-8000-0000000000c1"); });
    } finally {
      Object.defineProperty(window, "matchMedia", { configurable: true, value: matchMedia });
    }
  });

  it("brings the board's findings into an open Find once its week arrives", async () => {
    let answer: (response: CalendarResponse) => void = () => undefined;
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>((resolve) => { answer = resolve; }));
    renderPage(DATED_URL);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Find" }), { target: { value: "chamber" } });
    expect(screen.queryByRole("option", { name: /^Chamber dinner/u })).toBeNull();
    await act(async () => { answer(fixture()); await Promise.resolve(); });
    expect(await screen.findByRole("option", { name: /^Chamber dinner, booking/u })).toBeDefined();
  });

  it("a remote change renders the overview once, not once per follow-up state (refresh, overrides, enquiries)", async () => {
    renderPage(DATED_URL);
    await settled();
    const before = renders.overview;
    const calendarCalls = getCalendarMock.mock.calls.length;
    const enquiryCalls = listEnquiriesMock.mock.calls.length;
    // Refresh sits in the View menu; opening it renders only the menu.
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => { expect(getCalendarMock).toHaveBeenCalledTimes(calendarCalls + 1); });
    // Refresh re-reads the tray too (T-619); panning and zooming do not.
    await waitFor(() => { expect(listEnquiriesMock).toHaveBeenCalledTimes(enquiryCalls + 1); });
    await settled();
    expect(renders.overview).toBe(before + 1);
  });

  it("the enquiry chip follows the pointer without re-rendering the board, and the drop opens the hold form at the snapped slot", async () => {
    renderPage(DATED_URL);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const lane = document.querySelector<HTMLElement>(`[data-diary-lane="${GRAND_HALL}"]`);
    if (lane === null) throw new Error("expected the Grand Hall lane");
    Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [lane] });
    const slip = screen.getByText("Fiona MacLeod").closest("li");
    if (slip === null) throw new Error("expected the enquiry slip");
    const gridBefore = renders.grid;

    fireEvent.pointerDown(slip, { clientX: 300, clientY: 200 });
    const chip = document.querySelector<HTMLElement>(".diary-enquiry-ghost");
    if (chip === null) throw new Error("expected the drag chip");
    expect(chip.getAttribute("aria-hidden")).toBe("true");
    expect([chip.style.left, chip.style.top]).toEqual(["312px", "210px"]);
    expect(chip.textContent).toContain("Drop on a room lane");

    // Week zoom is 18 px an hour and the lane starts at x = 0: x = 99 is 05:30.
    fireEvent.pointerMove(window, { clientX: 99, clientY: 220 });
    expect(chip.textContent).toContain("Hold at 05:30");
    expect([chip.style.left, chip.style.top]).toEqual(["111px", "230px"]);
    const pageBefore = renders.page;
    for (const [clientX, clientY] of [[98, 240], [101, 250], [97, 255], [100, 260]] as const) {
      fireEvent.pointerMove(window, { clientX, clientY });
    }
    expect(chip.textContent).toContain("Hold at 05:30");
    expect([chip.style.left, chip.style.top]).toEqual(["112px", "270px"]);
    // Inside one slot the page settles without rendering (React may probe the
    // owner once before bailing out).
    expect(renders.page - pageBefore).toBeLessThanOrEqual(1);
    fireEvent.pointerMove(window, { clientX: 108, clientY: 260 });
    expect(chip.textContent).toContain("Hold at 06:00");
    // Re-rendering for the new time leaves the pointer-owned position alone.
    expect([chip.style.left, chip.style.top]).toEqual(["120px", "270px"]);
    expect(renders.grid).toBe(gridBefore);

    fireEvent.pointerUp(window, { clientX: 108, clientY: 260 });
    expect(await screen.findByRole("dialog", { name: "Hold a date for this enquiry" })).toBeDefined();
    expect(screen.getByDisplayValue("2026-09-14T06:00")).toBeDefined();
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
  });

  it.each([
    ["the browser takes the gesture back", () => { fireEvent.pointerCancel(window, { clientX: 99, clientY: 220 }); }],
    ["it is let go off the rooms", () => {
      Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [] });
      fireEvent.pointerMove(window, { clientX: 99, clientY: 900 });
    }],
  ])("holds no date for an enquiry when %s", async (_what, end) => {
    renderPage(DATED_URL);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const lane = document.querySelector<HTMLElement>(`[data-diary-lane="${GRAND_HALL}"]`);
    if (lane === null) throw new Error("expected the Grand Hall lane");
    Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => [lane] });
    const slip = screen.getByText("Fiona MacLeod").closest("li");
    if (slip === null) throw new Error("expected the enquiry slip");
    fireEvent.pointerDown(slip, { clientX: 300, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 99, clientY: 220 });
    expect(document.querySelector(".diary-enquiry-ghost")?.textContent).toContain("Hold at 05:30");
    end();
    fireEvent.pointerUp(window, { clientX: 99, clientY: 900 });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Hold a date for this enquiry" })).toBeNull();
  });

  it("Escape cancels an enquiry drag without opening the form", async () => {
    renderPage(DATED_URL);
    await settled();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const slip = screen.getByText("Fiona MacLeod").closest("li");
    if (slip === null) throw new Error("expected the enquiry slip");
    fireEvent.pointerDown(slip, { clientX: 300, clientY: 200 });
    expect(document.querySelector(".diary-enquiry-ghost")).not.toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
    fireEvent.pointerUp(window, { clientX: 300, clientY: 200 });
    expect(screen.queryByRole("dialog", { name: "Hold a date for this enquiry" })).toBeNull();
  });
});

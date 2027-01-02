import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { ReactElement } from "react";
import { ApiError } from "../../../api/client.js";
import { addRotaDays, bookingFieldsChangedSinceSeen, rotaLocalDate, type Booking, type CalendarBookingEntry, type CalendarEntry, type CalendarResponse, type TurnaroundRuleSetting, type TurnaroundRulesResponse } from "@omnitwin/types";
import type { EditBookingPatch } from "../../../api/diary.js";
import { DiaryBoardPage } from "../DiaryBoardPage.js";
import { shownFields } from "../lib/drawer-form.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { welcomeStorageKey } from "../lib/welcome.js";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import { describedBy, nameOf } from "../../../test/control-names.js";

/** A booking on the board (overview, agenda or timeline), found by the words
 *  its name starts with: the booking's own title first. `more` is looked for
 *  in its name, its description and the name of the square it stands in (the
 *  overview names each room-and-day square, so a booking there says neither). */
function onBoard(first: RegExp, more?: RegExp): (name: string, element: Element) => boolean {
  return (name, element) => element.id.startsWith("diary-block-") && first.test(name)
    && (more === undefined || more.test(`${name} ${describedBy(element)} ${element.closest("[role='group']")?.getAttribute("aria-label") ?? ""}`));
}

// ---------------------------------------------------------------------------
// Render contract for the Diary Board (T-493): lanes, blocks, conflict rail
// with honest checks, the needs-attention tray, role-gated read-only chip,
// and the error/retry path — against a mocked diary API.
// ---------------------------------------------------------------------------

const {
  getCalendarMock,
  createBookingMock,
  updateBookingAsSeenMock,
  transitionBookingMock,
  convertEnquiryMock,
  listEnquiriesMock,
  getEnquiryMock,
  getBookingMock,
  listTurnaroundRulesMock,
  createTurnaroundRuleMock,
  getOperatingSettingsMock,
  writeIds,
} = vi.hoisted(() => ({
  writeIds: [] as unknown[],
  getCalendarMock: vi.fn(),
  createBookingMock: vi.fn(),
  // A board move, an Undo and a drawer save each say what they saw (the
  // owner's decision of 5 December 2026), through the one client call.
  updateBookingAsSeenMock: vi.fn(),
  transitionBookingMock: vi.fn(),
  convertEnquiryMock: vi.fn(),
  listEnquiriesMock: vi.fn(),
  getEnquiryMock: vi.fn(),
  // Not answered unless a case says what stands.
  getBookingMock: vi.fn((): Promise<Booking> => Promise.reject(new TypeError("Failed to fetch"))),
  // Never answered unless a case says what the venue's times are.
  listTurnaroundRulesMock: vi.fn(() => new Promise<TurnaroundRulesResponse>(() => undefined)),
  createTurnaroundRuleMock: vi.fn(),
  getOperatingSettingsMock: vi.fn((_venueId: string) => Promise.resolve(null)),
}));

// Goal 19 S7: the Diary reads the venue's window for its line about the screens;
// a unit test has no venue settings, so the line says only that no screen is on.
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: getOperatingSettingsMock,
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));

vi.mock("../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/diary.js")>(),
  getCalendar: getCalendarMock,
  getBooking: getBookingMock,
  createBooking: createBookingMock,
  // A board from before that moved through moveBooking meets the same stand-in.
  moveBooking: updateBookingAsSeenMock,
  // The id a write goes under is kept apart from what it says.
  updateBookingAsSeen: (...args: unknown[]): unknown => {
    writeIds.push(args[3]);
    return updateBookingAsSeenMock(...args.slice(0, 2));
  },
  transitionBooking: (...args: unknown[]): unknown => transitionBookingMock(...args.slice(0, 6)),
  convertEnquiry: (...args: unknown[]): unknown => convertEnquiryMock(...args.slice(0, 1)),
}));

// What a confirmed booking was confirmed on is read by its own suite
// (components/__tests__/BookingDrawer.confirm-rule.test.tsx).
vi.mock("../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/confirm-rule.js")>(),
  getBookingReadiness: () => new Promise(() => undefined),
}));

// The venue has no rule for a new hold unless a case gives it one.
const { getHoldRuleMock } = vi.hoisted(() => ({ getHoldRuleMock: vi.fn() }));
vi.mock("../../../api/hold-rule.js", () => ({ getHoldRule: getHoldRuleMock }));

vi.mock("../../../api/enquiries.js", () => ({
  listEnquiries: listEnquiriesMock,
  getEnquiry: getEnquiryMock,
}));

// The changeover sheet reads the venue's times when it opens; only the case
// that sets one waits on them.
vi.mock("../../../api/turnaround-rules.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/turnaround-rules.js")>(),
  listTurnaroundRules: listTurnaroundRulesMock,
  createTurnaroundRule: createTurnaroundRuleMock,
}));

// The board now wears the app shell (DashboardLayout), which renders a Clerk
// sign-out and fetches the venue name for its topbar. In production /diary is
// withClerk()-wrapped so both are real; here they are stubbed so this file
// keeps testing the BOARD rather than the chrome around it.
vi.mock("@clerk/react", () => ({
  useClerk: () => ({ signOut: vi.fn() }),
}));

// The calls and notes on what is open are proven by themselves (dashboard/notes).
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../api/spaces.js", () => ({
  getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }),
}));

vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({
  NotificationCenter: () => null,
}));
// The shell reads the unread count for the nav chip; this suite does not
// exercise notifications, so the edge is stubbed like the rest of them.
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
}));

// Presence is mutable so a test can put THIS user in the roster, and the
// page's live-change callback is kept so a test can deliver a colleague's
// change (T-619).
const { liveState } = vi.hoisted(() => ({
  liveState: {
    connected: true,
    dropped: false,
    presence: [] as readonly { userId: string; name: string; role: string }[],
    onChange: null as ((why: "joined" | "rejoined" | "changed") => void | Promise<void>) | null,
  },
}));

vi.mock("../hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onChange: (why: "joined" | "rejoined" | "changed") => void | Promise<void>) => {
    liveState.onChange = onChange;
    return { connected: liveState.connected, dropped: liveState.dropped, presence: liveState.presence };
  },
}));

const VENUE = "00000000-0000-4000-8000-000000000001";
const STAFF_USER_ID = "00000000-0000-4000-8000-0000000000ff";
const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000b2";
const INK_ID = "00000000-0000-4000-8000-0000000000c1";
const HOLD_ID = "00000000-0000-4000-8000-0000000000c2";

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
        entryType: "booking",
        id: INK_ID,
        spaceId: GRAND_HALL,
        kind: "ink",
        status: "active",
        state: "ink",
        title: "Chamber dinner",
        eventType: "dinner",
        startsAt: "2026-09-18T17:00:00.000Z",
        endsAt: "2026-09-18T22:00:00.000Z",
        rank: null,
        jointFlag: false,
        decisionAt: null,
        ownerUserId: null,
        nextAction: null,
        nextActionDueAt: null,
        eventId: null,
        seriesId: null,
      },
      {
        entryType: "booking",
        id: HOLD_ID,
        spaceId: GRAND_HALL,
        kind: "hold",
        status: "active",
        state: "hold",
        title: "MacLeod wedding",
        eventType: "wedding",
        startsAt: "2026-09-18T18:00:00.000Z",
        endsAt: "2026-09-18T23:00:00.000Z",
        rank: 1,
        jointFlag: false,
        decisionAt: "2026-12-01T12:00:00.000Z",
        ownerUserId: null,
        nextAction: "Call Fiona MacLeod.",
        nextActionDueAt: "2026-07-01T09:00:00.000Z",
        eventId: null,
        seriesId: null,
      },
    ],
    conflicts: {
      conflicts: [
        {
          id: `hold_overlap:${INK_ID}:${HOLD_ID}`,
          type: "hold_overlap",
          severity: "warning",
          spaceId: GRAND_HALL,
          entryIds: [INK_ID, HOLD_ID],
          explanation:
            '"MacLeod wedding" (1st option) is provisional for a time "Chamber dinner" has confirmed. It cannot be confirmed while that booking stands; release it or offer another date.',
        },
      ],
      checks: {
        inkDoubleBook: { status: "checked" },
        holdOverlap: { status: "checked" },
        turnaround: {
          status: "not_checked",
          uncoveredPairCount: 1,
          detail:
            "No active turnaround rule covers these spaces yet — 1 occupancy gaps are not checked.",
        },
      },
    },
  };
}

/** A fixture booking's title, as its block and its words name it. */
function titleOf(id: string): string {
  const found = fixture().entries.find((entry) => entry.id === id);
  if (found?.entryType !== "booking") throw new Error("fixture changed");
  return found.title;
}

/** The MacLeod hold as the API gives it back from a save from the drawer. */
function macleodSavedAs(title: string, overrides: Partial<Booking> = {}): Booking {
  const macleod = fixture().entries.find((entry) => entry.id === HOLD_ID);
  if (macleod?.entryType !== "booking") throw new Error("fixture changed");
  return {
    id: HOLD_ID, venueId: VENUE, spaceId: macleod.spaceId, eventId: macleod.eventId, kind: macleod.kind, status: macleod.status,
    state: macleod.state, title, eventType: macleod.eventType, startsAt: macleod.startsAt, endsAt: macleod.endsAt, rank: macleod.rank,
    jointFlag: macleod.jointFlag, decisionAt: macleod.decisionAt, ownerUserId: macleod.ownerUserId, nextAction: macleod.nextAction,
    nextActionDueAt: macleod.nextActionDueAt, seriesId: macleod.seriesId, notes: null, createdBy: null, enquiryId: null,
    createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T08:00:00.000Z",
    ...overrides,
  };
}

/** The week the board opens on, and the next, as each read asks for them. */
const THIS_WEEK = "2026-09-13T23:00:00.000Z";
const NEXT_WEEK = "2026-09-20T23:00:00.000Z";

function setUser(role: string): void {
  useAuthStore.setState({
    user: {
      id: STAFF_USER_ID,
      email: "staff@test.com",
      role,
      platformRole: "none",
      venueId: VENUE,
      name: "Test Staff",
    },
    isAuthenticated: true,
    isLoading: false,
    error: null,
  });
}

const OTHER_VENUE = "00000000-0000-4000-8000-000000000002";

function trayEnquiry(index: number, state: string): Record<string, unknown> {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    venueId: VENUE, spaceId: GRAND_HALL, configurationId: null, userId: null,
    guestEmail: null, guestPhone: null, guestName: null, state,
    name: `Enquiry ${String(index)}`, email: "guest@example.com", preferredDate: null,
    eventType: "dinner", estimatedGuests: 40, message: null,
    createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-01T09:00:00.000Z",
  };
}

function trayEnquiryNames(): string[] {
  return [...document.querySelectorAll(".diary-tray-enquiry .diary-tray-item-title")].map((node) => node.textContent ?? "");
}

/** Opens the View menu (roadmap N3's reduced toolbar) and presses one of
 *  its buttons. */
function pressInViewMenu(name: string): void {
  fireEvent.click(screen.getByRole("button", { name: "View" }));
  fireEvent.click(screen.getByRole("button", { name }));
}

function renderPage(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={["/diary?view=week&date=2026-09-16"]}>
      <DiaryBoardPage />
    </MemoryRouter>,
  );
}

/** A colleague's change arrives live, and the board and its tray read again,
 *  a moment later: changes that come together are read once. */
async function colleagueChangeArrives(): Promise<void> {
  const board = getCalendarMock.mock.calls.length;
  const tray = listEnquiriesMock.mock.calls.length;
  act(() => { void liveState.onChange?.("changed"); });
  // The board sets out first and the tray in the drawing after it: both are waited for.
  await waitFor(() => {
    expect(getCalendarMock.mock.calls.length).toBeGreaterThan(board);
    expect(listEnquiriesMock.mock.calls.length).toBeGreaterThan(tray);
  }, { timeout: 3_000 });
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}

beforeEach(() => {
  getCalendarMock.mockResolvedValue(fixture());
  getHoldRuleMock.mockResolvedValue({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" });
  listEnquiriesMock.mockResolvedValue([
    {
      id: "00000000-0000-4000-8000-0000000000e1",
      venueId: VENUE,
      spaceId: GRAND_HALL,
      configurationId: null,
      userId: null,
      guestEmail: null,
      guestPhone: null,
      guestName: "Fiona MacLeod",
      state: "submitted",
      name: "Fiona MacLeod",
      email: "fiona@example.com",
      preferredDate: "2026-09-19",
      eventType: "wedding",
      estimatedGuests: 120,
      message: null,
      createdAt: "2026-07-01T09:00:00.000Z",
      updatedAt: "2026-07-01T09:00:00.000Z",
    },
  ]);
  setUser("staff");
  liveState.presence = [{ userId: "presence-1", name: "Elaine", role: "hallkeeper" }];
  liveState.onChange = null;
  liveState.connected = true;
  liveState.dropped = false;
  __resetClockForTests();
  // Most tests exercise a returning coordinator — the first-run welcome has
  // its own dedicated tests below.
  window.localStorage.setItem(welcomeStorageKey(STAFF_USER_ID), "1");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  window.localStorage.clear();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null, accessStatus: "signed_out" });
});

describe("DiaryBoardPage", () => {
  it("keeps move activity until all overlapping writes settle, including failure", async () => {
    let resolveFirst: (() => void) | undefined;
    let rejectSecond: ((reason: Error) => void) | undefined;
    const first = new Promise<void>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<void>((_resolve, reject) => { rejectSecond = reject; });
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(first).mockReturnValueOnce(second);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    const move = (): void => {
      fireEvent.keyDown(block, { key: " " });
      fireEvent.keyDown(block, { key: "ArrowRight" });
      fireEvent.keyDown(block, { key: " " });
    };
    move();
    move();
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Saving booking moves…").closest("[role='status']")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    await act(async () => { resolveFirst?.(); await first; });
    expect(screen.getByText("Saving booking moves…")).toBeTruthy();
    await act(async () => { rejectSecond?.(new ApiError(403, "Forbidden", "FORBIDDEN")); await second.catch(() => undefined); });
    expect(screen.queryByText("Saving booking moves…")).toBeNull();
    expect(screen.getByText(/could not be saved/)).toBeTruthy();
  });

  it("shows activity for Undo until its write finishes", async () => {
    let resolveUndo: (() => void) | undefined;
    const response = new Promise<void>((resolve) => { resolveUndo = resolve; });
    updateBookingAsSeenMock.mockReset().mockResolvedValueOnce({}).mockReturnValueOnce(response);
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(screen.getByText("Saving booking moves…")).toBeTruthy();
    await act(async () => { resolveUndo?.(); await response; });
    expect(screen.queryByText("Saving booking moves…")).toBeNull();
  });

  it("never lets Undo move a booking someone else has moved since: it says so and changes nothing (the owner's decision of 5 December 2026)", async () => {
    updateBookingAsSeenMock.mockReset()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
        "BOOKING_CHANGED_SINCE_SEEN"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    const moved = fixture().entries.find((candidate) => candidate.id === HOLD_ID);
    if (moved?.entryType !== "booking") throw new Error("fixture changed");
    expect(await screen.findByText(
      `${moved.title} has been moved since you last saw it, so nothing was changed. The board has been refreshed.`,
    )).toBeTruthy();
    // Undo goes back from where this board's own move left it, and no further.
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual([HOLD_ID, {
      spaceId: GRAND_HALL, startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" },
    }]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("refuses an Undo over a start a colleague has pulled back to where it was, and says the booking has been moved (T-1000)", async () => {
    // The Diary of this case holds the booking and judges each move by its own rule.
    const entry = fixture().entries.find((candidate) => candidate.id === HOLD_ID);
    if (entry?.entryType !== "booking") throw new Error("fixture changed");
    let stored = shownFields(entry);
    const written: string[] = [];
    updateBookingAsSeenMock.mockReset().mockImplementation((_id: string, { seen, ...patch }: EditBookingPatch) => {
      const fields = bookingFieldsChangedSinceSeen(stored, seen ?? {}, patch);
      if (fields.length > 0) {
        return Promise.reject(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
          "BOOKING_CHANGED_SINCE_SEEN"));
      }
      stored = { ...stored, ...patch };
      written.push(`${stored.startsAt} to ${stored.endsAt}`);
      return Promise.resolve({});
    });
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
    const undo = await screen.findByRole("button", { name: "Undo" });
    expect(written).toEqual(["2026-09-18T18:15:00.000Z to 2026-09-18T23:15:00.000Z"]);
    // A colleague pulls the start back to 18:00 and keeps the later end: a longer evening.
    stored = { ...stored, startsAt: "2026-09-18T18:00:00.000Z" };
    fireEvent.click(undo);
    expect(await screen.findByText(
      `${entry.title} has been moved since you last saw it, so nothing was changed. The board has been refreshed.`,
    )).toBeTruthy();
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(2);
    expect(written).toHaveLength(1);
    expect(stored).toMatchObject({ startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" });
  });

  it("says the ending of a booking moved elsewhere with the holds around it where it now stands, and reads the board again", async () => {
    const base = fixture();
    const ink = base.entries.find((entry) => entry.id === INK_ID);
    if (ink?.entryType !== "booking") throw new Error("fixture changed");
    const saloonOption: CalendarBookingEntry = {
      ...ink, id: "00000000-0000-4000-8000-0000000000c7", spaceId: SALOON, kind: "hold", state: "hold",
      title: "Saloon option", rank: 2, decisionAt: "2026-12-01T12:00:00.000Z",
    };
    getCalendarMock.mockResolvedValue({ ...base, entries: [...base.entries, saloonOption] });
    transitionBookingMock.mockRejectedValueOnce(new ApiError(409, "This booking was changed elsewhere after it was opened here, so nothing was saved.",
      "BOOKING_CHANGED_SINCE_SEEN", { fields: ["spaceId"], booking: {
        id: INK_ID, venueId: VENUE, spaceId: SALOON, eventId: null, kind: "ink", status: "active", state: "ink",
        title: ink.title, eventType: ink.eventType, startsAt: ink.startsAt, endsAt: ink.endsAt, rank: null, jointFlag: false,
        decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, seriesId: null, notes: null,
        createdBy: null, enquiryId: null, createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-16T08:00:00.000Z",
      } }));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel the booking…" }));
    const ending = screen.getByRole("group", { name: "Cancel Chamber dinner?" });
    expect(within(ending).getByText(new RegExp(`${titleOf(HOLD_ID)}, 1st option, can then be confirmed\\.`, "u"))).toBeTruthy();
    const reads = getCalendarMock.mock.calls.length;
    fireEvent.click(within(ending).getByRole("button", { name: "Cancel the booking" }));

    await within(ending).findByRole("alert");
    // The Saloon, where it now stands, and the hold there; not the Grand Hall's.
    expect(within(ending).getByText(/^Saloon, .*Saloon option, 2nd option, can then be confirmed\./u)).toBeTruthy();
    expect(within(ending).queryByText(new RegExp(titleOf(HOLD_ID), "u"))).toBeNull();
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(reads); });
  });

  it("says a quick second move refused while the board's own first was still out as one that could not be saved, not as someone else's", async () => {
    let resolveFirst: (() => void) | undefined;
    const first = new Promise<void>((resolve) => { resolveFirst = resolve; });
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(first).mockRejectedValueOnce(new ApiError(409,
      "This booking was changed elsewhere after it was opened here, so nothing was saved.", "BOOKING_CHANGED_SINCE_SEEN"));
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    for (let move = 0; move < 2; move += 1) {
      fireEvent.keyDown(block, { key: " " });
      fireEvent.keyDown(block, { key: "ArrowRight" });
      fireEvent.keyDown(block, { key: " " });
    }
    // Both go at once, each saying what it saw.
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("That move could not be saved — the board has been restored.")).toBeTruthy();
    expect(screen.queryByText(/has been moved since you last saw it/u)).toBeNull();
    await act(async () => { resolveFirst?.(); await first; });
  });

  it("judges a move on where the board showed the booking when it was lifted, and lands it only where it was dropped", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(block, { key: " " }); // lifted in the Grand Hall at 18:00
    fireEvent.keyDown(block, { key: "ArrowRight" }); // a quarter of an hour on
    // A colleague's move reaches the board during the drag: the Saloon, an hour on.
    const base = fixture();
    getCalendarMock.mockResolvedValue({ ...base, entries: base.entries.map((entry) => (entry.entryType === "booking" && entry.id === HOLD_ID
      ? { ...entry, spaceId: SALOON, startsAt: "2026-09-18T19:00:00.000Z", endsAt: "2026-09-19T00:00:00.000Z" } : entry)) });
    await colleagueChangeArrives();
    const moved = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional[\s\S]*Saloon/u) });
    fireEvent.keyDown(moved, { key: " " }); // dropped where the ghost stands: the Grand Hall, 18:15
    // Refused by the API as moved since, rather than written over the
    // colleague's move into a room the person never dropped it in.
    expect(updateBookingAsSeenMock).toHaveBeenCalledWith(HOLD_ID, {
      spaceId: GRAND_HALL, startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" },
    });
  });

  it("holds the board's own move over a read that set out before it was saved, so the next move says where this one left it", async () => {
    let resolveMove: (() => void) | undefined;
    const firstMove = new Promise<void>((resolve) => { resolveMove = resolve; });
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(firstMove).mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " }); // to 18:15, on its way
    // A read lands while the move is on its way, from before it was saved: a
    // read of its own, with the booking where it stood.
    getCalendarMock.mockResolvedValueOnce(fixture());
    await colleagueChangeArrives();
    // The move is saved; the board reads again, and that read is slow.
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>(() => undefined));
    await act(async () => { resolveMove?.(); await firstMove; });

    const again = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(again, { key: " " });
    fireEvent.keyDown(again, { key: "ArrowRight" });
    fireEvent.keyDown(again, { key: " " });
    // Said from where the person's own move left it, so it is never refused
    // as someone else's move.
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual([HOLD_ID, {
      spaceId: GRAND_HALL, startsAt: "2026-09-18T18:30:00.000Z", endsAt: "2026-09-18T23:30:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" },
    }]);
  });

  it("keeps the board's own move on its week through a visit to another week, until that week's own read is in", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    // From here on this week's reads are slow, and next week's answer at once.
    const nextWeekReads: Promise<CalendarResponse>[] = [];
    getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => {
      if (from === THIS_WEEK) return new Promise<CalendarResponse>(() => undefined);
      const answer = Promise.resolve({ ...fixture(), range: { from, to }, entries: [] });
      if (from === NEXT_WEEK) nextWeekReads.push(answer);
      return answer;
    });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
    expect(await screen.findByText("Moved MacLeod wedding.")).toBeDefined();
    // Next week, read and on screen before this week's read after the move is in.
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    await act(async () => { await Promise.all(nextWeekReads); });
    // Back again: this week's read from before the move is shown while it is
    // read again, and the move stands over it.
    fireEvent.click(screen.getByRole("button", { name: "Earlier" }));
    const back = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(back, { key: " " });
    fireEvent.keyDown(back, { key: "ArrowRight" });
    fireEvent.keyDown(back, { key: " " });
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual([HOLD_ID, {
      spaceId: GRAND_HALL, startsAt: "2026-09-18T18:30:00.000Z", endsAt: "2026-09-18T23:30:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" },
    }]);
  });

  it("shows another week's own read of a booking saved here, not what is held for the week it was saved on", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh"));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    // This week's read after the save is slow. Next week a colleague has since
    // moved MacLeod into it, under another title.
    const nextWeekReads: Promise<CalendarResponse>[] = [];
    getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => {
      if (from === THIS_WEEK) return new Promise<CalendarResponse>(() => undefined);
      const base = fixture();
      const answer = Promise.resolve({ ...base, range: { from, to }, entries: base.entries.flatMap((entry) => (
        entry.entryType === "booking" && entry.id === HOLD_ID
          ? [{ ...entry, title: "MacLeod reception", startsAt: "2026-09-23T17:00:00.000Z", endsAt: "2026-09-23T22:00:00.000Z" }]
          : [])) });
      if (from === NEXT_WEEK) nextWeekReads.push(answer);
      return answer;
    });
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    await act(async () => { await Promise.all(nextWeekReads); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: onBoard(/^MacLeod reception\b/u, /Provisional/u) })).not.toBeNull(); });
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod ceilidh\b/u) })).toBeNull();
  });

  it("shows a save from the drawer over the board's own earlier move of the booking, once that move is answered", async () => {
    updateBookingAsSeenMock.mockReset()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce(macleodSavedAs("MacLeod wedding", { startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-19T00:00:00.000Z" }))
      .mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    // The board's reads after each write are slow.
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>(() => undefined));
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " }); // 18:15 to 23:15
    expect(await screen.findByText("Moved MacLeod wedding.")).toBeDefined();
    // The drawer then ends it at 01:00, an hour and three quarters later.
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) }), { key: "Enter" });
    fireEvent.change(await screen.findByLabelText("Ends"), { target: { value: "2026-09-19T01:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod wedding.")).toBeDefined();
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual([HOLD_ID, {
      endsAt: "2026-09-19T00:00:00.000Z", seen: { endsAt: "2026-09-18T23:15:00.000Z" },
    }]);
    // The board shows the saved end, so the next move says it.
    const again = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    fireEvent.keyDown(again, { key: " " });
    fireEvent.keyDown(again, { key: "ArrowRight" });
    fireEvent.keyDown(again, { key: " " });
    expect(updateBookingAsSeenMock.mock.calls[2]).toEqual([HOLD_ID, {
      spaceId: GRAND_HALL, startsAt: "2026-09-18T18:30:00.000Z", endsAt: "2026-09-19T00:15:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-19T00:00:00.000Z" },
    }]);
  });

  it("keeps the board's own move still on its way over a save from the drawer that landed first", async () => {
    let resolveMove: (() => void) | undefined;
    const firstMove = new Promise<void>((resolve) => { resolveMove = resolve; });
    updateBookingAsSeenMock.mockReset()
      .mockReturnValueOnce(firstMove)
      .mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh"))
      .mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) });
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>(() => undefined));
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " }); // to 18:15, still on its way
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(new RegExp(`^${titleOf(HOLD_ID)}\\b`, "u"), /Provisional/u) }), { key: "Enter" });
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    // The save landed before the move: the move still stands where it goes.
    const again = await screen.findByRole("button", { name: onBoard(/^MacLeod ceilidh\b/u, /Provisional/u) });
    fireEvent.keyDown(again, { key: " " });
    fireEvent.keyDown(again, { key: "ArrowRight" });
    fireEvent.keyDown(again, { key: " " });
    expect(updateBookingAsSeenMock.mock.calls[2]).toEqual([HOLD_ID, {
      spaceId: GRAND_HALL, startsAt: "2026-09-18T18:30:00.000Z", endsAt: "2026-09-18T23:30:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" },
    }]);
    await act(async () => { resolveMove?.(); await firstMove; });
  });

  /** The board's reads, held slow. The case is handed each one the board sets out, `startsAfterMs` after it
   *  does (0 for a board that is not under load, more for one that starts a read late), and answers every one of
   *  them: those held when it answers and those the board starts after. */
  const slowBoardReads = (startsAfterMs: number): { readonly answerAll: (read: (from: string, to: string) => CalendarResponse) => void } => {
    const held: { readonly from: string; readonly to: string; readonly resolve: (response: CalendarResponse) => void }[] = [];
    let answeringWith: ((from: string, to: string) => CalendarResponse) | null = null;
    getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => new Promise<CalendarResponse>((resolve) => {
      const start = (): void => {
        if (answeringWith === null) held.push({ from, to, resolve });
        else resolve(answeringWith(from, to));
      };
      if (startsAfterMs === 0) start();
      else setTimeout(start, startsAfterMs);
    }));
    return {
      answerAll: (read) => {
        answeringWith = read;
        for (const waiting of held.splice(0)) waiting.resolve(read(waiting.from, waiting.to));
      },
    };
  };

  /** The board holds a booking saved from the drawer until a read set out after the saves is in. */
  const holdsASavedBookingUntilTheBoardHasRead = async (startsAfterMs: number): Promise<void> => {
    updateBookingAsSeenMock.mockReset()
      .mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh"))
      .mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh and supper"));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    // The board's reads after each save are slow to land.
    const reads = slowBoardReads(startsAfterMs);
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();

    // Reopened before that read is in: the booking as saved, and a change to
    // it says so. The board can show it a tick after the notice, so the case
    // waits for it.
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod ceilidh\b/u, /Provisional/u) }), { key: "Enter" });
    fireEvent.change(await screen.findByDisplayValue("MacLeod ceilidh"), { target: { value: "MacLeod ceilidh and supper" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh and supper.")).toBeDefined();
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual([HOLD_ID, { title: "MacLeod ceilidh and supper", seen: { title: "MacLeod ceilidh" } }]);

    // Once a read set out after the saves is in, the board shows what it read:
    // here a colleague's newer title. Every read the board has started is
    // answered, and every one it starts after.
    await act(async () => {
      reads.answerAll((from, to) => {
        const read = fixture();
        return {
          ...read, range: { from, to },
          entries: read.entries.map((entry) => (entry.entryType === "booking" && entry.id === HOLD_ID
            ? { ...entry, title: "MacLeod reception" } : entry)),
        };
      });
      await Promise.resolve();
    });
    expect(await screen.findByRole("button", { name: onBoard(/^MacLeod reception\b/u, /Provisional/u) })).toBeDefined();
  };

  it("holds a booking saved from the drawer until the board has read it again, so reopened at once it says what was saved", async () => {
    await holdsASavedBookingUntilTheBoardHasRead(0);
  });

  it("holds a booking saved from the drawer until the board has read it again, however late the board starts that read", async () => {
    await holdsASavedBookingUntilTheBoardHasRead(50);
  });

  it("keeps a booking saved from the drawer on the board when the read after the save fails", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh"));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    getCalendarMock.mockRejectedValue(new ApiError(500, "Internal error", "INTERNAL_ERROR"));
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // The board keeps what it last read, and over it the booking as saved.
    expect(await screen.findByText(/^Couldn't refresh at/u)).toBeDefined();
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod ceilidh\b/u, /Provisional/u) })).not.toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) })).toBeNull();
  });

  it("distinguishes pending and failed enquiry loads from an empty result and retries", async () => {
    let rejectRequest: ((reason: Error) => void) | undefined;
    const response = new Promise<never>((_resolve, reject) => { rejectRequest = reject; });
    listEnquiriesMock.mockReturnValue(response);
    renderPage();
    await screen.findByText("Loading open enquiries…");
    expect(screen.queryByText("No open enquiries right now.")).toBeNull();
    await act(async () => { rejectRequest?.(new Error("Offline")); await response.catch(() => undefined); });
    expect(screen.queryByText("Loading open enquiries…")).toBeNull();
    expect(screen.queryByText("No open enquiries right now.")).toBeNull();
    expect(screen.getByText(/Enquiries could not be refreshed/)).toBeTruthy();
    listEnquiriesMock.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: "Retry enquiries" }));
    expect(await screen.findByText("No open enquiries right now.")).toBeTruthy();
    expect(screen.queryByText(/Enquiries could not be refreshed/)).toBeNull();
  });

  it("preserves loaded enquiries during refresh and after its failure", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    await waitFor(() => { expect(screen.queryByText("Loading open enquiries…")).toBeNull(); });
    let rejectRequest: ((reason: Error) => void) | undefined;
    const response = new Promise<never>((_resolve, reject) => { rejectRequest = reject; });
    listEnquiriesMock.mockReturnValue(response);
    // The reload is an explicit act — Refresh — not a side effect of moving
    // the board (T-619).
    pressInViewMenu("Refresh");
    await screen.findByText("Loading open enquiries…");
    expect(screen.getByText("Fiona MacLeod")).toBeTruthy();
    await act(async () => { rejectRequest?.(new Error("Offline")); await response.catch(() => undefined); });
    expect(screen.queryByText("Loading open enquiries…")).toBeNull();
    expect(screen.getByText("Fiona MacLeod")).toBeTruthy();
    expect(screen.getByText(/Enquiries could not be refreshed/)).toBeTruthy();
  });

  it("asks the API for exactly the open states, newest first, for this board's venue", async () => {
    let resolveRequest: ((rows: unknown[]) => void) | undefined;
    listEnquiriesMock.mockReturnValue(new Promise((resolve) => { resolveRequest = resolve; }));
    renderPage();
    const loading = await screen.findByText("Loading open enquiries…");
    expect(loading.closest("[role='status']")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(listEnquiriesMock).toHaveBeenCalledWith(
      { states: ["submitted", "under_review"], order: "created_desc", venueId: VENUE, limit: 51 },
      expect.any(AbortSignal),
    );
    await act(async () => { resolveRequest?.([trayEnquiry(1, "submitted"), trayEnquiry(2, "under_review")]); await Promise.resolve(); });
    expect(screen.queryByText("Loading open enquiries…")).toBeNull();
    expect(trayEnquiryNames()).toEqual(["Enquiry 1", "Enquiry 2"]);
    expect(screen.queryByText(/newest open enquiries/)).toBeNull();
  });

  it("leaves access requests and Venviewer enquiries out of the tray: they ask for no room", async () => {
    listEnquiriesMock.mockResolvedValue([
      trayEnquiry(1, "submitted"),
      { ...trayEnquiry(2, "submitted"), name: "Access ask", eventType: "venue-access" },
      { ...trayEnquiry(3, "under_review"), name: "Pricing ask", eventType: "venue-enquiry" },
      trayEnquiry(4, "under_review"),
    ]);
    renderPage();
    await waitFor(() => { expect(trayEnquiryNames()).toEqual(["Enquiry 1", "Enquiry 4"]); });
  });

  it("keeps the server's newest-first order and says when more open enquiries exist", async () => {
    listEnquiriesMock.mockResolvedValue(Array.from({ length: 51 }, (_, index) => trayEnquiry(index, "submitted")));
    renderPage();
    expect(await screen.findByText("Showing the 50 newest open enquiries. Older ones are not listed here.")).toBeTruthy();
    expect(trayEnquiryNames()).toEqual(Array.from({ length: 50 }, (_, index) => `Enquiry ${String(index)}`));
  });

  it("cancels the previous venue's request and never shows its late response", async () => {
    let resolveOld: ((rows: unknown[]) => void) | undefined;
    listEnquiriesMock.mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }));
    renderPage();
    await waitFor(() => { expect(listEnquiriesMock).toHaveBeenCalledTimes(1); });
    const oldSignal = listEnquiriesMock.mock.calls[0]?.[1] as AbortSignal;
    expect(oldSignal.aborted).toBe(false);

    listEnquiriesMock.mockResolvedValue([{ ...trayEnquiry(7, "submitted"), venueId: OTHER_VENUE, name: "Other venue slip" }]);
    act(() => {
      const current = useAuthStore.getState().user;
      if (current !== null) useAuthStore.setState({ user: { ...current, venueId: OTHER_VENUE } });
    });
    expect(oldSignal.aborted).toBe(true);
    expect(listEnquiriesMock).toHaveBeenLastCalledWith(expect.objectContaining({ venueId: OTHER_VENUE }), expect.any(AbortSignal));
    expect(await screen.findByText("Other venue slip")).toBeTruthy();

    await act(async () => { resolveOld?.([{ ...trayEnquiry(8, "submitted"), name: "Stale first-venue slip" }]); await Promise.resolve(); });
    expect(screen.queryByText("Stale first-venue slip")).toBeNull();
    expect(screen.getByText("Other venue slip")).toBeTruthy();
  });
  it("renders lanes, blocks, and the legend from the calendar response", async () => {
    renderPage();
    expect(await screen.findByText("Grand Hall")).toBeDefined();
    expect(screen.getByText("Saloon")).toBeDefined();
    expect(screen.getByText("Chamber dinner")).toBeDefined();
    // The hold appears both as a lane block and as a tray item — by design.
    expect(screen.getAllByText("MacLeod wedding").length).toBeGreaterThanOrEqual(2);
    expect(document.querySelector(".diary-legend-item.is-ink")?.textContent).toBe("Confirmed");
    expect(screen.getByText(/Planning support only/)).toBeDefined();
  });

  it("surfaces conflict explanations and the honest turnaround status", async () => {
    renderPage();
    const warning = await screen.findByText("Warning");
    fireEvent.click(warning);
    expect(warning.closest("details")?.open).toBe(true);
    expect(
      await screen.findByText(/for a time "Chamber dinner" has confirmed/),
    ).toBeDefined();
    fireEvent.click(screen.getByText("What was checked"));
    expect(screen.getByText("Turnaround gaps: not checked").closest("details")?.open).toBe(true);
  });

  it("lists overdue pencils in the needs-attention tray", async () => {
    renderPage();
    expect(await screen.findByText("Needs attention")).toBeDefined();
    expect(screen.getByText(/Overdue next action: Call Fiona MacLeod\./)).toBeDefined();
  });

  it("shows the read-only chip for hallkeeper", async () => {
    setUser("hallkeeper");
    renderPage();
    expect(await screen.findByText(/Read-only/)).toBeDefined();
  });

  it("does not show the read-only chip for staff", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.queryByText(/Read-only/)).toBeNull();
  });

  it("recovers from a load failure via retry", async () => {
    getCalendarMock.mockRejectedValueOnce(new Error("boom"));
    renderPage();
    expect(await screen.findByText("The diary could not load.")).toBeDefined();
    screen.getByRole("button", { name: "Try again" }).click();
    expect(await screen.findByText("Grand Hall")).toBeDefined();
    // The failed read and its retry are both this week; any later reads are
    // its neighbours, read ahead.
    const weeks = getCalendarMock.mock.calls.map((call) => String(call[1]));
    expect(weeks.slice(0, 2)).toEqual(["2026-09-13T23:00:00.000Z", "2026-09-13T23:00:00.000Z"]);
  });

  it("keyboard-moves a pencil with Space and PATCHes the snapped window (review P2 coverage)", async () => {
    updateBookingAsSeenMock.mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " }); // lift (Space; Enter opens the drawer)
    fireEvent.keyDown(block, { key: "ArrowRight" }); // +15 minutes
    fireEvent.keyDown(block, { key: " " }); // drop → commit
    // The page PATCHes the full snapshot (undo symmetry); the API treats an
    // unchanged spaceId as a no-op. It says where the board showed it.
    expect(updateBookingAsSeenMock).toHaveBeenCalledWith(HOLD_ID, {
      spaceId: GRAND_HALL,
      startsAt: "2026-09-18T18:15:00.000Z",
      endsAt: "2026-09-18T23:15:00.000Z",
      seen: { spaceId: GRAND_HALL, startsAt: "2026-09-18T18:00:00.000Z", endsAt: "2026-09-18T23:00:00.000Z" },
    });
    expect(await screen.findByText("Moved MacLeod wedding.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
  });

  /** A notice is kept for somebody signed in, and shown to them alone. */
  function signedIn(): void {
    act(() => { useAuthStore.setState({ accessStatus: "ready" }); });
  }

  async function moveLater(): Promise<void> {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
  }

  it("restores the board and says so when a move is refused", async () => {
    updateBookingAsSeenMock.mockReset().mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    await moveLater();
    expect(await screen.findByText("That move could not be saved — the board has been restored.")).toBeDefined();
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(1);
  });

  // A move whose answer was lost was called "could not be saved", with the
  // booking put back where it no longer stood.
  it("asks once more about a move nobody answered, under the same id, and says it moved when it did", async () => {
    writeIds.length = 0;
    updateBookingAsSeenMock.mockReset().mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockResolvedValueOnce({});
    await moveLater();
    expect(await screen.findByText("Moved MacLeod wedding.")).toBeDefined();
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual(updateBookingAsSeenMock.mock.calls[0]);
    expect(writeIds).toHaveLength(2);
    expect(writeIds[0]).toMatch(/^[0-9a-f-]{36}$/u);
    expect(writeIds[1]).toBe(writeIds[0]);
  });

  it("says it cannot say whether a move was saved when it is never answered, until that is dismissed, and reads the board again", async () => {
    updateBookingAsSeenMock.mockReset().mockRejectedValue(new ApiError(502, "Bad gateway", "UNKNOWN"));
    signedIn();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    try {
      await moveLater();
      const unheard = "The Diary did not say whether MacLeod wedding was moved. Look where it stands on the board before you move it again.";
      const notices = screen.getByRole("status", { name: "Notifications" });
      expect(await within(notices).findByText(unheard)).toBeDefined();
      // Half a minute on it stands: nobody may have been looking.
      act(() => { vi.advanceTimersByTime(30_000); });
      expect(within(notices).getByText(unheard)).toBeDefined();
      fireEvent.click(within(notices).getByRole("button", { name: /^Dismiss/u }));
      expect(screen.queryByText(unheard)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // Read when it opened, and again for this.
    await waitFor(() => { expect(getCalendarMock.mock.calls.filter((call) => call[1] === THIS_WEEK)).toHaveLength(2); });
  });

  // The connection that lost the first answer can keep the sign-in from being
  // renewed too: a refusal of the second ask says nothing of the first.
  it.each([
    [401, "Session expired — please sign in again", "UNAUTHORIZED"],
    [403, "Forbidden", "FORBIDDEN"],
    [429, "Too many requests", "TOO_MANY_REQUESTS"],
  ])("says it cannot say whether a move was saved when asking once more is answered %i, and reads the board again", async (status, message, code) => {
    const readsOfThisWeek = (): number => getCalendarMock.mock.calls.filter((call) => call[1] === THIS_WEEK).length;
    updateBookingAsSeenMock.mockReset().mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(status, message, code));
    signedIn();
    await moveLater();
    expect(await screen.findByText(
      "The Diary did not say whether MacLeod wedding was moved. Look where it stands on the board before you move it again.",
    )).toBeDefined();
    expect(screen.queryByText(/could not be saved/u)).toBeNull();
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(2);
    // Read when it opened, and again for this.
    await waitFor(() => { expect(readsOfThisWeek()).toBe(2); });
  });

  // The drawer that asked has gone, so the page says it, until it is dismissed.
  it("says what is not known of a save once its drawer has been left, and reads the board again", async () => {
    updateBookingAsSeenMock.mockReset().mockRejectedValue(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"));
    signedIn();
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    fireEvent.change(within(drawer).getByLabelText("Title"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save changes" }));
    await within(drawer).findByRole("button", { name: "Ask again" });
    await waitFor(() => { expect(within(drawer).getByRole("button", { name: "Close" }).hasAttribute("disabled")).toBe(false); });
    const reads = getCalendarMock.mock.calls.length;
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    expect(await screen.findByText(
      "The Diary did not say whether MacLeod wedding was saved. Look for it on the board before you do it again.",
    )).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(reads); });
  });

  it("Enter opens the booking drawer prefilled from the block (T-495)", async () => {
    renderPage();
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: "Enter" });
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    expect(drawer).toBeDefined();
    expect(screen.getByDisplayValue("MacLeod wedding")).toBeDefined();
    // The pencil's lifecycle actions come from the shared matrix.
    expect(screen.getByRole("button", { name: "Confirm it" })).toBeDefined();
  });

  it("keeps a booking stored with no title on the board beside the rest, and the drawer puts it right (API-9)", async () => {
    const UNTITLED = "00000000-0000-4000-8000-0000000000c9";
    const base = fixture();
    const first = base.entries[0];
    if (first?.entryType !== "booking") throw new Error("fixture changed");
    getCalendarMock.mockResolvedValue({
      ...base,
      entries: [...base.entries, {
        ...first, id: UNTITLED, spaceId: SALOON, kind: "prospect", state: "prospect", title: "", eventType: null,
        startsAt: "2026-09-16T17:00:00.000Z", endsAt: "2026-09-16T22:00:00.000Z",
      }],
    });
    updateBookingAsSeenMock.mockResolvedValue({ title: "Fraser enquiry" });
    renderPage();
    // The rest of the range is there, and so is the untitled booking, by
    // what can be read of it.
    expect(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) })).toBeDefined();
    const untitled = await screen.findByRole("button", { name: onBoard(/^[\s\d:–,]*Interest only\b/u, /Saloon/u) });
    fireEvent.keyDown(untitled, { key: "Enter" });
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    const title = within(drawer).getByLabelText("Title");
    expect((title as HTMLInputElement).value).toBe("");
    fireEvent.change(title, { target: { value: "Fraser enquiry" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingAsSeenMock.mock.calls[0]?.slice(0, 2)).toEqual([UNTITLED, { title: "Fraser enquiry", seen: { title: "" } }]); });
  });

  it("converts an open enquiry through the drawer (T-496)", async () => {
    convertEnquiryMock.mockResolvedValue({ title: "Fiona MacLeod — Wedding" });
    renderPage();
    const convert = await screen.findByRole("button", { name: "Hold a date…" });
    convert.click();
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    expect(drawer).toBeDefined();
    expect(screen.getByDisplayValue("Fiona MacLeod — Wedding")).toBeDefined();
    expect(screen.getByText(/The enquiry stays at the stage it is at/)).toBeDefined();
  });

  it("opens the next enquiry's form without the last one's notice over its button (T-1157)", async () => {
    convertEnquiryMock.mockResolvedValue({ title: "Fiona MacLeod — Wedding" });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Hold a date…" }));
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    fireEvent.change(within(drawer).getByLabelText("Decision date"), { target: { value: "2026-09-11T12:00" } });
    fireEvent.change(within(drawer).getByLabelText("Next action"), { target: { value: "Send the brochure" } });
    fireEvent.change(within(drawer).getByLabelText("Next action due"), { target: { value: "2026-09-09T12:00" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Hold the date" }));
    await waitFor(() => { expect(document.querySelector(".diary-toast")?.textContent).toContain("Fiona MacLeod — Wedding"); });
    fireEvent.click(await screen.findByRole("button", { name: "Hold a date…" }));
    expect(await screen.findByRole("dialog", { name: "Hold a date for this enquiry" })).toBeDefined();
    expect(document.querySelector(".diary-toast")).toBeNull();
  });

  it("leaves an Undo where it is when a new form opens (T-1157)", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
    expect(await screen.findByRole("button", { name: "Undo" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    expect(screen.getByRole("dialog", { name: "New booking" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDefined();
  });

  it("shows the live presence chip from the channel (T-497)", async () => {
    renderPage();
    expect(await screen.findByText(/Live · 1/)).toBeDefined();
  });

  it("retargeting the drawer without closing starts a fresh form (review P1)", async () => {
    renderPage();
    // Open the edit drawer on the pencil…
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: "Enter" });
    expect(await screen.findByDisplayValue("MacLeod wedding")).toBeDefined();
    // …then jump straight to "New booking" without closing. The create form
    // must not inherit the edit form's fields.
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    expect(await screen.findByRole("dialog", { name: "New booking" })).toBeDefined();
    expect(screen.queryByDisplayValue("MacLeod wedding")).toBeNull();
  });

  it("keeps the drawer open while a save is in flight — Escape and Close wait (review P2)", async () => {
    let resolveSave: ((value: unknown) => void) | undefined;
    updateBookingAsSeenMock.mockImplementation(
      () =>
        new Promise((resolvePromise) => {
          resolveSave = resolvePromise;
        }),
    );
    renderPage();
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: "Enter" });
    const title = await screen.findByDisplayValue("MacLeod wedding");
    fireEvent.change(title, { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    // The PATCH is now pending: Escape must not tear the drawer down.
    const drawer = screen.getByRole("dialog", { name: "Booking details" });
    fireEvent.keyDown(drawer, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Booking details" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Close" }).hasAttribute("disabled")).toBe(true);
    resolveSave?.({ title: "MacLeod ceilidh" });
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
  });

  it("greets a first-time coordinator once, and dismissal persists (T-520)", async () => {
    window.localStorage.removeItem(welcomeStorageKey(STAFF_USER_ID));
    const first = renderPage();
    const panel = await screen.findByRole("dialog", { name: "Using the Diary" });
    expect(panel).toBeDefined();
    expect(screen.getByText(/Provisional holds may overlap/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Open Diary" }));
    expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
    first.unmount();

    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
  });

  it("a dismissed welcome never reopens on auth churn, even when storage writes fail (review P2)", async () => {
    window.localStorage.removeItem(welcomeStorageKey(STAFF_USER_ID));
    // Kiosk/private-browsing mode: persistence is denied.
    const denied = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    try {
      renderPage();
      await screen.findByRole("dialog", { name: "Using the Diary" });
      fireEvent.click(screen.getByRole("button", { name: "Open Diary" }));
      expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
      // Clerk sync replaces the user OBJECT (same identity, new reference) —
      // the panel must stay closed for the rest of the session.
      setUser("staff");
      await screen.findByText("Grand Hall");
      expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
    } finally {
      denied.mockRestore();
    }
  });

  it("the header reopens the welcome any time; Escape closes it (T-520)", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
    pressInViewMenu("How the Diary works");
    const panel = screen.getByRole("dialog", { name: "Using the Diary" });
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
  });

  it("tells an unassigned account that it has no venue", () => {
    useAuthStore.setState({
      user: {
        id: "00000000-0000-4000-8000-0000000000fe",
        email: "new@test.com",
        role: "staff",
        platformRole: "none",
        venueId: null,
        name: "New Staff",
      },
      isAuthenticated: true,
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "The Diary" })).toBeDefined();
    expect(screen.getByText("Your account is not connected to a venue yet, so there is no diary to show.")).toBeDefined();
    expect(screen.getByText("Your Venviewer contact can connect it.")).toBeDefined();
    expect(getCalendarMock).not.toHaveBeenCalled();
  });

  it("keeps its own line for a platform admin, who has no venue of its own", () => {
    useAuthStore.setState({
      user: {
        id: "00000000-0000-4000-8000-0000000000fd",
        email: "platform@test.com",
        role: "admin",
        platformRole: "admin",
        venueId: null,
        name: "Platform Admin",
      },
      isAuthenticated: true,
      isLoading: false,
      error: null,
    });
    renderPage();
    expect(screen.getByText(/no venue assigned/)).toBeDefined();
    expect(screen.queryByTestId("venue-not-connected")).toBeNull();
    expect(getCalendarMock).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// T-619 — the timetable (Lane 5) on master's board: the tray reads once,
// create-in-context, shortcuts that stay off a surface being typed into, a
// presence count of other people, the retired month board's deep links, the
// write roles, and the venue-wide decisions list the Diary opens with.
// ---------------------------------------------------------------------------

/** Pins Date only; timers stay real so the page's own effects still run. */
function pinDate(iso: string): () => void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(iso));
  return () => { vi.useRealTimers(); };
}

describe("DiaryBoardPage — the tray reads once (T-619)", () => {
  it("reads open enquiries once and does not re-read them when the board moves", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    expect(listEnquiriesMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(1); });
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(2); });
    expect(listEnquiriesMock).toHaveBeenCalledTimes(1);
  });

  it("reloads the board and the tray when a colleague's change arrives live", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    // The board's own week; its neighbours are read ahead as well.
    const readsOfThisWeek = (): number => getCalendarMock.mock.calls.filter((call) => call[1] === "2026-09-13T23:00:00.000Z").length;
    const before = readsOfThisWeek();
    expect(listEnquiriesMock).toHaveBeenCalledTimes(1);
    act(() => { void liveState.onChange?.("changed"); });
    await waitFor(() => { expect(listEnquiriesMock).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(readsOfThisWeek()).toBe(before + 1); });
  });

  it("reads the board again on the socket's first hello, and the tray stays read once (hallkeeper-web-4)", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    const readsOfThisWeek = (): number => getCalendarMock.mock.calls.filter((call) => call[1] === "2026-09-13T23:00:00.000Z").length;
    const before = readsOfThisWeek();
    act(() => { void liveState.onChange?.("joined"); });
    await waitFor(() => { expect(readsOfThisWeek()).toBe(before + 1); });
    expect(listEnquiriesMock).toHaveBeenCalledTimes(1);
  });

  it("tells the live socket when the board's own read is in, so it says Live only then (hallkeeper-web-4)", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    let answer: (value: CalendarResponse) => void = () => undefined;
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>((resolve) => { answer = resolve; }));

    let pending: unknown = null;
    act(() => { pending = liveState.onChange?.("joined"); });
    if (!(pending instanceof Promise)) throw new Error("the page does not say when its read is in");
    let settled = false;
    void pending.then(() => { settled = true; });
    await act(async () => { await Promise.resolve(); });
    expect(settled).toBe(false);

    await act(async () => { answer(fixture()); await Promise.resolve(); });
    await waitFor(() => { expect(settled).toBe(true); });
  });

  it("reloads the tray after a drawer save", async () => {
    updateBookingAsSeenMock.mockResolvedValue({ title: "MacLeod ceilidh" });
    renderPage();
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    await waitFor(() => { expect(listEnquiriesMock).toHaveBeenCalledTimes(1); });
    fireEvent.keyDown(block, { key: "Enter" });
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    await waitFor(() => { expect(listEnquiriesMock).toHaveBeenCalledTimes(2); });
  });
});

describe("DiaryBoardPage — create in context (T-619)", () => {
  it("seeds New booking with the day being looked at, not the range's first instant", async () => {
    // The board shows the week of 14 Sep; "now" is inside it, on the 16th.
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      renderPage();
      await screen.findByText("Grand Hall");
      fireEvent.click(screen.getByRole("button", { name: "New booking" }));
      const drawer = screen.getByRole("dialog", { name: "New booking" });
      expect(within(drawer).getByDisplayValue("2026-09-16T17:00")).toBeTruthy();
      expect(within(drawer).getByDisplayValue("Grand Hall")).toBeTruthy();
    } finally {
      restore();
    }
  });

  it("opens the drawer on an empty overview square's room and day", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    // One control per room-day square, named for what it will make.
    const cells = screen.getAllByRole("button", { name: /^New booking — Saloon, / });
    expect(cells).toHaveLength(7);
    fireEvent.click(cells[0] as HTMLElement);
    const drawer = screen.getByRole("dialog", { name: "New booking" });
    expect(within(drawer).getByDisplayValue("Saloon")).toBeTruthy();
    expect(within(drawer).getByDisplayValue("2026-09-14T17:00")).toBeTruthy();
  });

  it("opens the drawer at the instant clicked on an empty lane, snapped to the quarter hour", async () => {
    render(
      <MemoryRouter initialEntries={["/diary?view=day&date=2026-09-16"]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    const lane = await screen.findByRole("button", { name: /^New booking — Saloon, / });
    // happy-dom lays nothing out, so the lane starts at x = 0; the day view
    // is 96 px an hour, so x = 980 is 10:12:30, which snaps to 10:15.
    fireEvent.click(lane, { detail: 1, clientX: 980, clientY: 10 });
    const drawer = screen.getByRole("dialog", { name: "New booking" });
    expect(within(drawer).getByDisplayValue("Saloon")).toBeTruthy();
    expect(within(drawer).getByDisplayValue("2026-09-16T10:15")).toBeTruthy();
    // The house window's length (six hours) is kept as the duration.
    expect(within(drawer).getByDisplayValue("2026-09-16T16:15")).toBeTruthy();
  });

  it("falls back to the shown day when the lane control is reached from the keyboard", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    const lane = await screen.findByRole("button", { name: /^New booking — Grand Hall, / });
    // detail 0 is exactly what Enter or Space on a <button> produces; a time
    // must never come from a clientX the keyboard could not supply.
    fireEvent.click(lane, { detail: 0 });
    const drawer = screen.getByRole("dialog", { name: "New booking" });
    expect(within(drawer).getByDisplayValue("Grand Hall")).toBeTruthy();
    expect(within(drawer).getByDisplayValue("2026-09-16T17:00")).toBeTruthy();
  });

  it("names the day the lane control will pick, not the range it sits in", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    const lane = await screen.findByRole("button", { name: /^New booking — Grand Hall, / });
    const label = lane.getAttribute("aria-label") ?? "";
    expect(label).not.toMatch(/Week of|Fortnight of/u);
    expect(label).toContain("Click the lane for a particular time.");
  });

  it("offers no create control to a read-only role", async () => {
    setUser("hallkeeper");
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.queryByRole("button", { name: onBoard(/^New booking\b/u) })).toBeNull();
    expect(screen.queryByRole("button", { name: "New booking" })).toBeNull();
  });

  it.each(["manager", "sales"])("offers the %s no create control, a reader since goal 19 D2 (10 October 2026)", async (role) => {
    setUser(role);
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.queryByRole("button", { name: "New booking" })).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^New booking\b/u) })).toBeNull();
  });
});

describe("DiaryBoardPage — shortcuts, presence and retired views (T-619)", () => {
  it("does not re-range the board from a letter typed into the drawer's Room select", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    const drawer = screen.getByRole("dialog", { name: "New booking" });
    const room = within(drawer).getByLabelText("Room");
    room.focus();
    fireEvent.keyDown(room, { key: "d" });
    expect(screen.getByRole("dialog", { name: "New booking" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("holds board shortcuts while the drawer is open, even from the page body", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    fireEvent.keyDown(window, { key: "d" });
    expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("still re-ranges from a board shortcut once no drawer is open", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    fireEvent.keyDown(window, { key: "d" });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Day" }).getAttribute("aria-pressed")).toBe("true");
    });
  });

  it("counts other people in the presence chip, never yourself", async () => {
    liveState.presence = [
      { userId: STAFF_USER_ID, name: "Test Staff", role: "staff" },
      { userId: "presence-1", name: "Elaine", role: "hallkeeper" },
    ];
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.getByText("Live · 1")).toBeTruthy();
  });

  it("says only Live when you are the only person on the board", async () => {
    liveState.presence = [{ userId: STAFF_USER_ID, name: "Test Staff", role: "staff" }];
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.getByText("Live")).toBeTruthy();
    expect(screen.queryByText(/Live · /)).toBeNull();
  });

  it("lands an old ?view=month deep link on the week that date falls in, and ignores m", async () => {
    render(
      <MemoryRouter initialEntries={["/diary?view=month&date=2026-09-16"]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    await screen.findByText("Grand Hall");
    expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("button", { name: "Month" })).toBeNull();
    // The board's own read comes first; its neighbours are read ahead after.
    const requested = getCalendarMock.mock.calls[0] as [string, string, string] | undefined;
    expect(requested?.[1]).toBe("2026-09-13T23:00:00.000Z");
    expect(requested?.[2]).toBe("2026-09-20T23:00:00.000Z");
    fireEvent.keyDown(window, { key: "m" });
    expect(screen.getByRole("button", { name: "Week" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("DiaryBoardPage — decisions due, venue-wide (T-619)", () => {
  const OVERDUE_ID = "00000000-0000-4000-8000-0000000000d1";
  const SOON_ID = "00000000-0000-4000-8000-0000000000d2";

  function decisionHold(overrides: Partial<CalendarBookingEntry> & Pick<CalendarBookingEntry, "id" | "title">): CalendarBookingEntry {
    return {
      entryType: "booking",
      spaceId: SALOON,
      kind: "hold",
      status: "active",
      state: "hold",
      eventType: "wedding",
      startsAt: "2027-03-20T15:00:00.000Z",
      endsAt: "2027-03-20T23:00:00.000Z",
      rank: 2,
      jointFlag: false,
      decisionAt: "2026-09-15T12:00:00.000Z",
      ownerUserId: "00000000-0000-4000-8000-0000000000aa",
      ownerName: "Fiona Coordinator",
      nextAction: "Call the couple.",
      nextActionDueAt: "2026-10-01T09:00:00.000Z",
      eventId: null,
      seriesId: null,
      ...overrides,
    };
  }

  function withDecisions(): CalendarResponse {
    return {
      ...fixture(),
      decisionsDue: {
        holds: [
          decisionHold({ id: OVERDUE_ID, title: "Hartley wedding" }),
          decisionHold({
            id: SOON_ID,
            title: "Guild dinner",
            spaceId: GRAND_HALL,
            startsAt: "2026-11-14T18:00:00.000Z",
            endsAt: "2026-11-14T23:00:00.000Z",
            rank: 1,
            jointFlag: true,
            decisionAt: "2026-09-18T12:00:00.000Z",
            ownerUserId: null,
            ownerName: null,
          }),
        ],
        total: 2,
      },
    };
  }

  it("lists provisional holds from any week, overdue first, in Blake's words", async () => {
    getCalendarMock.mockResolvedValue(withDecisions());
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      renderPage();
      const panel = await screen.findByRole("region", { name: /Decisions due/ });
      const overdue = within(panel).getByRole("heading", { name: /Overdue/ }).closest("div");
      const soon = within(panel).getByRole("heading", { name: /Next 7 days/ }).closest("div");
      if (overdue === null || soon === null) throw new Error("expected both groups");
      // A hold next March, whose decision was due yesterday, is on this week's board.
      expect(within(overdue).getByText("Hartley wedding")).toBeTruthy();
      expect(within(overdue).getByText("Saloon · Sat 20 Mar 2027")).toBeTruthy();
      expect(within(overdue).getByText("2nd option · Fiona Coordinator")).toBeTruthy();
      // ICU's en-GB short September is "Sept" in current data, "Sep" in older.
      expect(within(overdue).getByText(/^Decision was due Tue 15 Sept?$/u)).toBeTruthy();
      expect(within(soon).getByText("Guild dinner")).toBeTruthy();
      expect(within(soon).getByText("Joint 1st · No owner")).toBeTruthy();
      expect(within(soon).getByText(/^Decide by Fri 18 Sept?$/u)).toBeTruthy();
      expect(panel.textContent ?? "").not.toMatch(/pencil|ink|ladder|prospect/iu);
    } finally {
      restore();
    }
  });

  it("opens a listed hold in the drawer without moving the board, and gives focus back", async () => {
    getCalendarMock.mockResolvedValue(withDecisions());
    renderPage();
    const row = await screen.findByRole("button", { name: /Hartley wedding/ });
    const title = document.querySelector(".diary-range-title")?.textContent;
    // The board reads its own week and its neighbours ahead, whenever those
    // land; no read reaches next March, where the hold is.
    const holdMs = Date.parse("2027-03-20T15:00:00.000Z");
    const readsOfTheHoldsDate = (): number => getCalendarMock.mock.calls.filter((call) =>
      Date.parse(String(call[1])) <= holdMs && Date.parse(String(call[2])) > holdMs).length;
    row.focus();
    fireEvent.click(row);
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    expect(within(drawer).getByDisplayValue("Hartley wedding")).toBeTruthy();
    expect(within(drawer).getByText("Fiona Coordinator")).toBeTruthy();
    expect(document.querySelector(".diary-range-title")?.textContent).toBe(title);
    expect(readsOfTheHoldsDate()).toBe(0);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(document.activeElement).toBe(row); });
  });

  it("gives focus back after closing only if it has not moved on", async () => {
    getCalendarMock.mockResolvedValue(withDecisions());
    renderPage();
    const row = await screen.findByRole("button", { name: /Hartley wedding/ });
    row.focus();
    fireEvent.click(row);
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    // Someone moves on before the hand-back's frame: it leaves them there.
    const elsewhere = screen.getByRole("button", { name: /Guild dinner/ });
    elsewhere.focus();
    await new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve); }); });
    expect(document.activeElement).toBe(elsewhere);
  });

  it("gives focus back to the latest opener, not to one an earlier close was waiting on", async () => {
    getCalendarMock.mockResolvedValue(withDecisions());
    renderPage();
    const first = await screen.findByRole("button", { name: /Hartley wedding/ });
    const second = screen.getByRole("button", { name: /Guild dinner/ });
    first.focus();
    fireEvent.click(first);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Booking details" })).getByRole("button", { name: "Close" }));
    // A second booking opens and closes before the first close's frame.
    second.focus();
    fireEvent.click(second);
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Booking details" })).getByRole("button", { name: "Close" }));
    await new Promise((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(resolve); }); });
    expect(document.activeElement).toBe(second);
  });

  it("leaves overdue decisions to the list rather than repeating them in Needs attention", async () => {
    const response = withDecisions();
    getCalendarMock.mockResolvedValue({
      ...response,
      entries: response.entries.map((entry) =>
        entry.id === HOLD_ID && entry.entryType === "booking" ? { ...entry, decisionAt: "2026-09-01T12:00:00.000Z" } : entry,
      ),
    });
    renderPage();
    await screen.findByRole("region", { name: /Decisions due/ });
    const tray = screen.getByRole("region", { name: "Needs attention" });
    expect(within(tray).getByText(/Overdue next action: Call Fiona MacLeod\./)).toBeTruthy();
    expect(within(tray).queryByText(/decision date has passed/)).toBeNull();
  });

  it("keeps the in-range decision reason, and shows no list, for an older API that sends none", async () => {
    getCalendarMock.mockResolvedValue({
      ...fixture(),
      entries: fixture().entries.map((entry) =>
        entry.id === HOLD_ID && entry.entryType === "booking" ? { ...entry, decisionAt: "2026-09-01T12:00:00.000Z" } : entry,
      ),
    });
    renderPage();
    const tray = await screen.findByRole("region", { name: "Needs attention" });
    expect(screen.queryByRole("region", { name: /Decisions due/ })).toBeNull();
    expect(within(tray).getByText(/decision date has passed/)).toBeTruthy();
  });

  it("says plainly when no decision is due", async () => {
    getCalendarMock.mockResolvedValue({ ...fixture(), decisionsDue: { holds: [], total: 0 } });
    renderPage();
    const panel = await screen.findByRole("region", { name: /Decisions due/ });
    expect(within(panel).getByText("No decision dates in the next 7 days.")).toBeTruthy();
  });
});

describe("DiaryBoardPage — a finger scrolls the tray, a long press lifts a slip (T-619)", () => {
  async function timelineSlip(): Promise<HTMLElement> {
    renderPage();
    await screen.findByText("Fiona MacLeod");
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const slip = screen.getByText("Fiona MacLeod").closest("li");
    if (slip === null) throw new Error("expected the enquiry slip");
    return slip;
  }

  afterEach(() => { vi.useRealTimers(); });

  it("lifts only after the press has rested, holding the scroll from the first touch", async () => {
    const slip = await timelineSlip();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const add = vi.spyOn(document, "addEventListener");
    fireEvent.pointerDown(slip, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 200 });
    // Registered at the touch, non-passive, before anything is lifted.
    expect(add.mock.calls.find(([type]) => type === "touchmove")?.[2]).toMatchObject({ passive: false });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
    act(() => { vi.advanceTimersByTime(399); });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(document.querySelector(".diary-enquiry-ghost")).not.toBeNull();
    expect(slip.classList.contains("is-lifted")).toBe(true);
    add.mockRestore();
  });

  it("abandons a press that travels, so a scroll never turns into a lift", async () => {
    const slip = await timelineSlip();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.pointerDown(slip, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 200 });
    fireEvent.pointerMove(slip, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 230 });
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
    expect(slip.classList.contains("is-lifted")).toBe(false);
  });

  it("lifts nothing from a press that stopped the tray gliding: the browser keeps that touch", async () => {
    const slip = await timelineSlip();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const remove = vi.spyOn(document, "removeEventListener");
    fireEvent.pointerDown(slip, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 200 });
    // Chromium dispatches the touchstart of a touch that lands on a glide
    // uncancelable, and the first touchmove with it.
    document.dispatchEvent(new Event("touchstart", { cancelable: false, bubbles: true }));
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
    expect(slip.classList.contains("is-lifted")).toBe(false);
    expect(remove.mock.calls.some(([type]) => type === "touchmove"), "the press gave the scroll back").toBe(true);
    remove.mockRestore();
  });

  it("lets a quick tap go without lifting anything", async () => {
    const slip = await timelineSlip();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.pointerDown(slip, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 200 });
    act(() => { vi.advanceTimersByTime(150); });
    fireEvent.pointerUp(slip, { pointerType: "touch", pointerId: 7, clientX: 300, clientY: 200 });
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(document.querySelector(".diary-enquiry-ghost")).toBeNull();
  });
});

describe("DiaryBoardPage — the board stays steady (roadmap N3)", () => {
  const NEXT_WEEK = "2026-09-20T23:00:00.000Z";

  function later<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
    let resolve: (value: T) => void = () => { throw new Error("Promise not initialised"); };
    const promise = new Promise<T>((settle) => { resolve = settle; });
    return { promise, resolve };
  }

  /** The fixture's bookings a week on, as the next week's read returns them. */
  function nextWeekFixture(): CalendarResponse {
    const base = fixture();
    const weekOn = (iso: string): string => new Date(Date.parse(iso) + 7 * 86_400_000).toISOString();
    return {
      ...base,
      range: { from: NEXT_WEEK, to: "2026-09-27T23:00:00.000Z" },
      entries: base.entries.map((entry) => ({ ...entry, startsAt: weekOn(entry.startsAt), endsAt: weekOn(entry.endsAt) })),
      conflicts: { ...base.conflicts, conflicts: [] },
    };
  }

  function readsOf(from: string): number {
    return getCalendarMock.mock.calls.filter((call) => call[1] === from).length;
  }

  it("keeps the rooms while a later week is on its way, and claims nothing about its bookings", async () => {
    const next = later<CalendarResponse>();
    getCalendarMock.mockImplementation((_venue: string, from: string) => (from === NEXT_WEEK ? next.promise : Promise.resolve(fixture())));
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.click(screen.getByRole("button", { name: "Later" }));

    // The rooms and the new week's days stand, and the board says what it is doing.
    expect(screen.getByText("Grand Hall")).toBeDefined();
    expect(screen.getByRole("button", { name: "Fri 25 Sept", description: "Open in Day view" })).toBeDefined();
    expect(screen.getByText("Opening the week of Mon, 21 Sept 2026…")).toBeDefined();
    expect(screen.queryByText("Opening the diary…")).toBeNull();
    expect(screen.getByRole("region", { name: "Booking overview" }).getAttribute("aria-busy")).toBe("true");
    // Nothing is said about bookings not yet read: no counts, no "none", no
    // conflicts, and nowhere offered to put a new one.
    expect(screen.queryByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).toBeNull();
    for (const count of document.querySelectorAll(".diary-overview-room small")) {
      expect(count.getAttribute("aria-hidden")).toBe("true");
    }
    expect(screen.queryByText("No bookings in this range.")).toBeNull();
    expect(screen.queryByText("No overdue next actions in this range.")).toBeNull();
    expect(screen.queryByRole("region", { name: "Conflicts" })).toBeNull();
    expect(document.querySelector(".diary-overview-new")).toBeNull();

    await act(async () => { next.resolve(nextWeekFixture()); await next.promise; });
    expect(await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u, /Fri 25 Sept/u) })).toBeDefined();
    expect(screen.queryByText(/^Opening the week of/)).toBeNull();
    expect(screen.getByRole("region", { name: "Booking overview" }).getAttribute("aria-busy")).toBe("false");
    expect(screen.getByRole("region", { name: "Conflicts" })).toBeDefined();
  });

  it("keeps the bookings when a refresh fails, and says when it last read them", async () => {
    let now = Date.parse("2026-09-16T08:00:00.000Z");
    vi.spyOn(Date, "now").mockImplementation(() => now);
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    // This week's neighbours are read ahead first, so the failure below is the refresh's own.
    await waitFor(() => { expect(getCalendarMock).toHaveBeenCalledTimes(3); });
    now += 3 * 60_000;
    getCalendarMock.mockRejectedValueOnce(new Error("offline"));
    pressInViewMenu("Refresh");

    // Venue time: 08:00 UTC is 09:00 in Glasgow in September.
    const notice = await screen.findByText("Couldn't refresh at 09:03. Showing the Diary as it was at 09:00.");
    expect(screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).toBeDefined();
    expect(screen.queryByText("The diary could not load.")).toBeNull();

    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(screen.queryByText(/^Couldn't refresh/u)).toBeNull(); });
    expect(screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).toBeDefined();
  });

  it("opens a week already read ahead at once, and reads it again", async () => {
    getCalendarMock.mockImplementation((_venue: string, from: string) => Promise.resolve(from === NEXT_WEEK ? nextWeekFixture() : fixture()));
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    await waitFor(() => { expect(readsOf(NEXT_WEEK)).toBe(1); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });

    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u, /Fri 25 Sept/u) })).toBeDefined();
    expect(screen.queryByText(/^Opening the week of/u)).toBeNull();
    await waitFor(() => { expect(readsOf(NEXT_WEEK)).toBe(2); });
  });

  it("says a week could not be read where its bookings would be, and keeps the rooms' side", async () => {
    getCalendarMock.mockImplementation((_venue: string, from: string) => (
      from === NEXT_WEEK ? Promise.reject(new Error("offline")) : Promise.resolve(fixture())));
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.click(screen.getByRole("button", { name: "Later" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The week of Mon, 21 Sept 2026 could not be read.");
    expect(screen.queryByText("The diary could not load.")).toBeNull();
    expect(screen.getByRole("region", { name: "Needs attention" })).toBeDefined();

    getCalendarMock.mockImplementation(() => Promise.resolve(nextWeekFixture()));
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u, /Fri 25 Sept/u) })).toBeDefined();
  });
});

describe("DiaryBoardPage — ending a booking asks first (roadmap N3)", () => {
  it("cannot cancel a confirmed booking without saying first who can then be confirmed", async () => {
    transitionBookingMock.mockResolvedValue({ booking: { title: "Chamber dinner" }, promotedToFirst: [] });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) }));
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Cancel the booking…" }));
    expect(transitionBookingMock).not.toHaveBeenCalled();

    // The 1st option is the fixture's own: MacLeod wedding, on the same room and evening.
    const question = within(drawer).getByRole("group", { name: "Cancel Chamber dinner?" });
    expect(within(question).getByText(
      "Grand Hall, Fri 18 Sept 18:00–23:00: the confirmed booking ends. MacLeod wedding, 1st option, can then be confirmed. Nothing is sent to the client.",
    )).toBeDefined();
    fireEvent.click(within(question).getByRole("button", { name: "Cancel the booking" }));

    expect(await screen.findByText("Cancelled Chamber dinner. MacLeod wedding, 1st option, can now be confirmed.")).toBeDefined();
    // Pressed on the standing, the room, the event and the hours shown.
    expect(transitionBookingMock).toHaveBeenCalledWith(INK_ID, "cancelled", undefined, undefined, undefined, {
      state: "ink", spaceId: GRAND_HALL, eventId: null, startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z",
    });
  });
});

describe("DiaryBoardPage — Needs attention, venue-wide (roadmap N3)", () => {
  const HARTLEY_ID = "00000000-0000-4000-8000-0000000000e1";
  const GUILD_ID = "00000000-0000-4000-8000-0000000000e2";

  function attentionHold(overrides: Partial<CalendarBookingEntry> & Pick<CalendarBookingEntry, "id" | "title">): CalendarBookingEntry {
    return {
      entryType: "booking",
      spaceId: SALOON,
      kind: "hold",
      status: "active",
      state: "hold",
      eventType: "wedding",
      startsAt: "2027-03-20T15:00:00.000Z",
      endsAt: "2027-03-20T23:00:00.000Z",
      rank: 1,
      jointFlag: false,
      decisionAt: null,
      ownerUserId: "00000000-0000-4000-8000-0000000000aa",
      ownerName: "Fiona Coordinator",
      nextAction: "Call the Hartleys about the menu.",
      nextActionDueAt: "2026-09-15T09:00:00.000Z",
      eventId: null,
      seriesId: null,
      ...overrides,
    };
  }

  function withAttention(holds: readonly CalendarBookingEntry[], total = holds.length): CalendarResponse {
    return { ...fixture(), decisionsDue: { holds: [], total: 0 }, nextActionsDue: { holds: [...holds], total } };
  }

  it("lists next actions overdue and due this week across the venue, and opens one where it stands", async () => {
    getCalendarMock.mockResolvedValue(withAttention([
      attentionHold({ id: HARTLEY_ID, title: "Hartley wedding" }),
      attentionHold({
        id: GUILD_ID, title: "Guild dinner", spaceId: GRAND_HALL, startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z",
        nextAction: null, nextActionDueAt: "2026-09-18T09:00:00.000Z", ownerUserId: null, ownerName: null,
      }),
    ]));
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      renderPage();
      const panel = await screen.findByRole("region", { name: "Needs attention" });
      const overdue = within(panel).getByRole("heading", { name: /^Overdue/u }).closest("div") as HTMLElement;
      const soon = within(panel).getByRole("heading", { name: /^Next 7 days/u }).closest("div") as HTMLElement;
      // A hold next March, whose next action was due yesterday, is on this week's board.
      expect(within(overdue).getByText("Saloon · Sat 20 Mar 2027")).toBeDefined();
      expect(within(overdue).getByText("Call the Hartleys about the menu.")).toBeDefined();
      expect(within(overdue).getByText(/^Was due Tue 15 Sept? · Fiona Coordinator$/u)).toBeDefined();
      expect(within(soon).getByText("No next action written.")).toBeDefined();
      expect(within(soon).getByText(/^Due Fri 18 Sept? · No owner$/u)).toBeDefined();
      expect(within(panel).queryByText("No overdue next actions in this range.")).toBeNull();

      const title = document.querySelector(".diary-range-title")?.textContent;
      fireEvent.click(within(overdue).getByRole("button", { name: /Hartley wedding/u }));
      const drawer = await screen.findByRole("dialog", { name: "Booking details" });
      expect(within(drawer).getByDisplayValue("Hartley wedding")).toBeTruthy();
      expect(document.querySelector(".diary-range-title")?.textContent).toBe(title);
    } finally {
      restore();
    }
  });

  it("says nothing is due only when the venue's list says so, keeps the range's holds with no option, and says when it is capped", async () => {
    const unranked = { ...fixture().entries[1], rank: null } as CalendarBookingEntry;
    getCalendarMock.mockResolvedValue({ ...withAttention([]), entries: [fixture().entries[0], unranked] as CalendarEntry[] });
    renderPage();
    const panel = await screen.findByRole("region", { name: "Needs attention" });
    await waitFor(() => { expect(within(panel).getByRole("heading", { name: /^No option yet/u })).toBeDefined(); });
    expect(within(panel).getByText("This provisional hold has no option yet — give it one.")).toBeDefined();
    expect(within(panel).queryByText("No next actions due in the next 7 days.")).toBeNull();
    cleanup();

    getCalendarMock.mockResolvedValue(withAttention([]));
    renderPage();
    expect(await screen.findByText("No next actions due in the next 7 days.")).toBeDefined();
    cleanup();

    getCalendarMock.mockResolvedValue(withAttention([attentionHold({ id: HARTLEY_ID, title: "Hartley wedding" })], 60));
    renderPage();
    expect(await screen.findByText("Showing the 1 most urgent of 60.")).toBeDefined();
  });

  it("opens a listed hold as the board holds it, so the person's own save still on its way is never met as a change made elsewhere", async () => {
    const macleod = fixture().entries.find((entry) => entry.id === HOLD_ID);
    if (macleod?.entryType !== "booking") throw new Error("fixture changed");
    getCalendarMock.mockResolvedValue(withAttention([macleod]));
    updateBookingAsSeenMock.mockReset()
      .mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh"))
      .mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh and supper"));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    // The board's reads after the save are slow to land.
    getCalendarMock.mockImplementation(() => new Promise<CalendarResponse>(() => undefined));
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();

    // Needs attention still lists what the read said; opened from there, the
    // drawer has the booking as saved, and a change to it says so.
    const panel = screen.getByRole("region", { name: "Needs attention" });
    fireEvent.click(within(panel).getByRole("button", { name: /MacLeod wedding/u }));
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    expect(within(drawer).queryByDisplayValue("MacLeod ceilidh")).not.toBeNull();
    fireEvent.change(within(drawer).getByDisplayValue("MacLeod ceilidh"), { target: { value: "MacLeod ceilidh and supper" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Saved MacLeod ceilidh and supper.")).toBeDefined();
    expect(updateBookingAsSeenMock.mock.calls[1]).toEqual([HOLD_ID, { title: "MacLeod ceilidh and supper", seen: { title: "MacLeod ceilidh" } }]);
  });

  it("keeps an older server's range list, and says it covers only the range", async () => {
    getCalendarMock.mockResolvedValue({ ...fixture(), entries: [fixture().entries[0]] as CalendarEntry[] });
    renderPage();
    expect(await screen.findByText("No overdue next actions in this range.")).toBeDefined();
  });
});

describe("DiaryBoardPage — a new hold's place on its ladder (roadmap N3)", () => {
  it("gives a new hold the next place on the date's ladder, and says what already holds the time", async () => {
    render(
      <MemoryRouter initialEntries={["/diary?view=day&date=2026-09-18"]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u) });
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    const drawer = screen.getByRole("dialog", { name: "New booking" });
    // The Grand Hall's evening, where MacLeod wedding is 1st option.
    expect(within(drawer).getByDisplayValue("2026-09-18T17:00")).toBeTruthy();
    expect(within(drawer).getByRole<HTMLInputElement>("spinbutton", { name: "Option" }).value).toBe("2");
    expect(within(drawer).getByText(
      "Chamber dinner is confirmed then; a hold cannot be confirmed while it stands. Held then: MacLeod wedding (1st option).",
    )).toBeDefined();
    // A free room takes the 1st place.
    fireEvent.change(within(drawer).getByLabelText("Room"), { target: { value: SALOON } });
    expect(within(drawer).getByRole<HTMLInputElement>("spinbutton", { name: "Option" }).value).toBe("1");
    expect(within(drawer).getByText("Nothing else holds the Saloon then.")).toBeDefined();
  });
});

describe("DiaryBoardPage — the reduced toolbar (roadmap N3)", () => {
  it("keeps New booking beside the title, and what changes how the board is read in View", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    const heading = screen.getByRole("heading", { level: 1, name: "The Diary" }).parentElement as HTMLElement;
    expect(within(heading).getByRole("button", { name: "New booking" }).getAttribute("aria-keyshortcuts")).toBe("N");
    expect(screen.getByRole("button", { name: "Earlier" }).getAttribute("title")).toBe("Earlier ([)");
    expect(screen.getByRole("button", { name: "Later" }).getAttribute("title")).toBe("Later (])");
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Show released & cancelled" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    expect(screen.getByRole("checkbox", { name: "Show released & cancelled" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeDefined();
  });

  it("answers o, ? and n, and no letter reaches behind the guide", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.keyDown(window, { key: "o" });
    expect(screen.getByRole("button", { name: "Timeline" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(window, { key: "o" });
    expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.keyDown(window, { key: "?" });
    const guide = screen.getByRole("dialog", { name: "Using the Diary" });
    expect(within(guide).getByText("Go to a date")).toBeDefined();
    // Behind the guide, n neither opens a booking nor moves the board.
    fireEvent.keyDown(window, { key: "n" });
    fireEvent.keyDown(window, { key: "]" });
    expect(screen.queryByRole("dialog", { name: "New booking" })).toBeNull();
    expect(screen.getByText("Week of Mon, 14 Sept 2026")).toBeDefined();
    fireEvent.keyDown(guide, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();

    fireEvent.keyDown(window, { key: "n" });
    expect(await screen.findByRole("dialog", { name: "New booking" })).toBeDefined();
  });
});

describe("DiaryBoardPage — Go to date (roadmap N3)", () => {
  /** The answer as shown: its day, then each room with its lines. */
  function goToAnswer(): { readonly day: string; readonly rooms: readonly (readonly [string, readonly string[]])[] } | null {
    const answer = document.querySelector(".diary-goto-answer");
    const day = answer?.querySelector(".diary-goto-day")?.textContent ?? null;
    if (answer === null || day === null) return null;
    return {
      day,
      rooms: Array.from(answer.querySelectorAll(".diary-goto-room")).map((room) => [
        room.querySelector("dt")?.textContent ?? "",
        Array.from(room.querySelectorAll("dd")).map((line) => line.textContent ?? ""),
      ] as const),
    };
  }

  it("goes to the week of a date as it was said, and answers per room", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.keyDown(window, { key: "g" });
    const field = await screen.findByRole("textbox", { name: "Go to date" });
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    fireEvent.change(field, { target: { value: "5 Jun 27" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);

    // The board reads the week of Saturday 5 June 2027, Monday 31 May onwards.
    await waitFor(() => {
      expect(getCalendarMock.mock.calls.some((call) => call[1] === "2027-05-30T23:00:00.000Z")).toBe(true);
    });
    expect(await screen.findByText("Week of Mon, 31 May 2027")).toBeDefined();
    await waitFor(() => {
      expect(goToAnswer()).toEqual({ day: "Sat, 5 Jun 2027", rooms: [["Grand Hall", ["Free"]], ["Saloon", ["Free"]]] });
    });
  });

  it("opens on a date found in the header's Find, answering per room, and keeps only the day in the address", async () => {
    function Address(): ReactElement {
      return <output data-testid="diary-address">{useLocation().search}</output>;
    }
    render(
      <MemoryRouter initialEntries={["/diary?date=2026-09-18&goto=2026-09-18"]}>
        <DiaryBoardPage />
        <Address />
      </MemoryRouter>,
    );
    const field = await screen.findByRole<HTMLInputElement>("textbox", { name: "Go to date" });
    expect(field.value).toBe("Friday 18 September 2026");
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    await waitFor(() => {
      expect(goToAnswer()).toEqual({
        day: "Fri, 18 Sept 2026",
        rooms: [["Grand Hall", ["Confirmed, Chamber dinner, 18:00–23:00", expect.stringMatching(/^1st option MacLeod wedding, 18 Sept? 19:00 – 19 Sept? 00:00/u)]], ["Saloon", ["Free"]]],
      });
    });
    // A reload or Back shows the day, not the question again.
    expect(screen.getByTestId("diary-address").textContent).toBe("?view=week&date=2026-09-18");
  });

  it("asks nothing for a goto that is not a real date, and drops it", async () => {
    function Address(): ReactElement {
      return <output data-testid="diary-address">{useLocation().search}</output>;
    }
    render(
      <MemoryRouter initialEntries={["/diary?view=week&date=2026-09-16&goto=2026-02-30"]}>
        <DiaryBoardPage />
        <Address />
      </MemoryRouter>,
    );
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    await waitFor(() => { expect(screen.getByTestId("diary-address").textContent).toBe("?view=week&date=2026-09-16"); });
    expect(screen.queryByRole("textbox", { name: "Go to date" })).toBeNull();
  });

  it("names what each room holds on a day the board has read", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.click(screen.getByRole("button", { name: "Go to date" }));
    const field = await screen.findByRole("textbox", { name: "Go to date" });
    fireEvent.change(field, { target: { value: "18/09/2026" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    // The confirmed dinner has all but the last hour of what the 1st option
    // asks for, so the 1st option is said too.
    await waitFor(() => {
      expect(goToAnswer()).toEqual({
        day: "Fri, 18 Sept 2026",
        rooms: [["Grand Hall", ["Confirmed, Chamber dinner, 18:00–23:00", expect.stringMatching(/^1st option MacLeod wedding, 18 Sept? 19:00 – 19 Sept? 00:00/u)]], ["Saloon", ["Free"]]],
      });
    });
  });

  it("names a hold by its own place on the ladder, with its time and decision date", async () => {
    // Before the hold's decision on 1 December, so it still decides.
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      const withoutTheDinner = fixture();
      getCalendarMock.mockResolvedValue({
        ...withoutTheDinner,
        entries: withoutTheDinner.entries.filter((entry) => entry.id !== INK_ID),
        conflicts: { ...withoutTheDinner.conflicts, conflicts: [] },
      });
      renderPage();
      await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u) });
      fireEvent.keyDown(window, { key: "g" });
      const field = await screen.findByRole("textbox", { name: "Go to date" });
      fireEvent.change(field, { target: { value: "Fri 18 Sept 2026" } });
      fireEvent.submit(field.closest("form") as HTMLFormElement);
      await waitFor(() => { expect(goToAnswer()?.rooms[0]?.[0]).toBe("Grand Hall"); });
      // It ends at midnight, so the board's own label names both days.
      expect(goToAnswer()?.rooms[0]?.[1]).toEqual([
        expect.stringMatching(/^1st option MacLeod wedding, 18 Sept? 19:00 – 19 Sept? 00:00, decides Tue 1 Dec( 2026)?$/u),
      ]);
      expect(screen.queryByRole("alert")).toBeNull();
    } finally {
      restore();
    }
  });

  it("says when the words are not a date, and leaves the board where it is", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.keyDown(window, { key: "g" });
    const field = await screen.findByRole("textbox", { name: "Go to date" });
    fireEvent.change(field, { target: { value: "next Thursday-ish" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect((await screen.findByRole("alert")).textContent).toBe("The Diary cannot read that as a date. Try 5 Jun 27 or 05/06/2027.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("Week of Mon, 14 Sept 2026")).toBeDefined();
  });

  it("goes to the date, and says so when the weekday said with it is another", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.keyDown(window, { key: "g" });
    const field = await screen.findByRole("textbox", { name: "Go to date" });
    fireEvent.change(field, { target: { value: "Fri 5 Jun 27" } });
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect((await screen.findByRole("alert")).textContent).toBe("That date is a Saturday, not a Friday.");
    expect(field.getAttribute("aria-invalid")).toBe("false");
    await waitFor(() => { expect(goToAnswer()?.day).toBe("Sat, 5 Jun 2027"); });
    // New words put the hint back.
    fireEvent.change(field, { target: { value: "Sat 5 Jun 27" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("As you would say it: 5 Jun 27, 05/06/2027 or 5th June.")).toBeDefined();
  });

  it("closes with Escape and gives focus back to its button", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.click(screen.getByRole("button", { name: "Go to date" }));
    const field = await screen.findByRole("textbox", { name: "Go to date" });
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("textbox", { name: "Go to date" })).toBeNull(); });
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "Go to date" })); });
  });

  it("moves the range with [ and ]", async () => {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    fireEvent.keyDown(window, { key: "]" });
    expect(await screen.findByText("Week of Mon, 21 Sept 2026")).toBeDefined();
    fireEvent.keyDown(window, { key: "[" });
    fireEvent.keyDown(window, { key: "[" });
    expect(await screen.findByText("Week of Mon, 7 Sept 2026")).toBeDefined();
  });

  it("opens on an enquiry slip's date from its tile, and gives focus back to the tile on closing", async () => {
    listEnquiriesMock.mockResolvedValue([{ ...trayEnquiry(2, "submitted"), name: "Law Society", preferredDate: "2027-06-05" }]);
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    const tile = await screen.findByRole("button", { description: "Show Saturday 5 June 2027 on the board" });
    tile.focus();
    fireEvent.click(tile);

    await waitFor(() => {
      expect(getCalendarMock.mock.calls.some((call) => call[1] === "2027-05-30T23:00:00.000Z")).toBe(true);
    });
    expect(await screen.findByText("Week of Mon, 31 May 2027")).toBeDefined();
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Go to date" });
    expect(field.value).toBe("Sat 5 Jun 2027");
    await waitFor(() => { expect(document.activeElement).toBe(field); });
    await waitFor(() => {
      expect(goToAnswer()).toEqual({ day: "Sat, 5 Jun 2027", rooms: [["Grand Hall", ["Free"]], ["Saloon", ["Free"]]] });
    });

    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => { expect(document.activeElement).toBe(tile); });
    expect(screen.queryByRole("textbox", { name: "Go to date" })).toBeNull();
  });
});

describe("DiaryBoardPage — enquiry slips carry their date (roadmap N3)", () => {
  /** Each slip as read: its tile's words, whether the tile can be pressed,
   *  and the line under the name. The tile's description sits in it, never
   *  drawn, and is not among its words. */
  function slips(): { readonly name: string; readonly tile: string; readonly pressable: boolean; readonly past: boolean; readonly line: string }[] {
    return Array.from(document.querySelectorAll(".diary-tray-enquiry")).map((slip) => {
      const tile = slip.querySelector(".diary-slip-date");
      return {
        name: slip.querySelector(".diary-tray-item-title")?.textContent ?? "",
        tile: Array.from(tile?.children ?? []).filter((part) => !part.hasAttribute("hidden")).map((part) => part.textContent ?? "").join(" "),
        pressable: tile?.tagName === "BUTTON",
        past: tile?.classList.contains("is-past") ?? false,
        line: slip.querySelector(".diary-tray-item-reason")?.textContent ?? "",
      };
    });
  }

  it("shows each enquiry's date as a tile, the year only when it is not this one, and how far off it is", async () => {
    const restore = pinDate("2026-09-16T09:00:00.000Z");
    try {
      listEnquiriesMock.mockResolvedValue([
        { ...trayEnquiry(1, "submitted"), name: "Fiona MacLeod", preferredDate: "2026-09-19", eventType: "wedding", estimatedGuests: 120 },
        { ...trayEnquiry(2, "submitted"), name: "Law Society", preferredDate: "2027-06-05" },
        { ...trayEnquiry(3, "submitted"), name: "Kerr anniversary", preferredDate: null, estimatedGuests: null },
        { ...trayEnquiry(4, "submitted"), name: "Spring ceilidh", preferredDate: "2026-04-11" },
      ]);
      renderPage();
      await screen.findByText("Law Society");
      expect(slips()).toEqual([
        { name: "Fiona MacLeod", tile: "Sat 19 Sep", pressable: true, past: false, line: "Wedding · 120 guests · in 3 days" },
        { name: "Law Society", tile: "Sat 5 Jun \u201927", pressable: true, past: false, line: "Dinner · 40 guests · in 8 months" },
        { name: "Kerr anniversary", tile: "Date TBC", pressable: false, past: false, line: "Dinner · date to be confirmed" },
        { name: "Spring ceilidh", tile: "Sat 11 Apr", pressable: true, past: true, line: "Dinner · 40 guests · date has passed" },
      ]);
      // The tile's words are read as one date, not as "Sat", "19", "Sep".
      expect(screen.getByRole("button", { description: "Show Saturday 19 September 2026 on the board" })).toBeDefined();
      expect(document.querySelector(".diary-slip-date.is-open")?.getAttribute("aria-hidden")).toBe("true");
    } finally {
      restore();
    }
  });
});

describe("DiaryBoardPage — contested dates, venue-wide (roadmap N3)", () => {
  function contestedEntry(overrides: Partial<CalendarBookingEntry> & Pick<CalendarBookingEntry, "id" | "title">): CalendarBookingEntry {
    return {
      entryType: "booking", spaceId: SALOON, kind: "hold", status: "active", state: "hold", eventType: "wedding",
      startsAt: "2027-03-20T15:00:00.000Z", endsAt: "2027-03-20T23:00:00.000Z", rank: 1, jointFlag: false,
      decisionAt: "2026-10-02T12:00:00.000Z", ownerUserId: "00000000-0000-4000-8000-0000000000aa",
      ownerName: "Fiona Coordinator", nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null, ...overrides,
    };
  }
  const FIRST = contestedEntry({ id: "00000000-0000-4000-8000-0000000000f1", title: "Hartley wedding" });
  const SECOND = contestedEntry({
    id: "00000000-0000-4000-8000-0000000000f2", title: "Guild dinner", rank: 2, startsAt: "2027-03-20T17:00:00.000Z",
    decisionAt: "2026-09-10T12:00:00.000Z", ownerUserId: null, ownerName: null,
  });
  const DINNER = contestedEntry({
    id: "00000000-0000-4000-8000-0000000000f3", title: "Law Society dinner", spaceId: GRAND_HALL, kind: "ink", state: "ink",
    rank: null, decisionAt: null, startsAt: "2026-11-14T18:00:00.000Z", endsAt: "2026-11-14T23:00:00.000Z",
  });
  const BEHIND = contestedEntry({
    id: "00000000-0000-4000-8000-0000000000f4", title: "Kerr reception", spaceId: GRAND_HALL,
    startsAt: "2026-11-14T17:00:00.000Z", endsAt: "2026-11-14T22:00:00.000Z",
  });

  function withContested(): CalendarResponse {
    return {
      ...fixture(),
      contested: {
        dates: [
          { spaceId: GRAND_HALL, startsAt: BEHIND.startsAt, endsAt: DINNER.endsAt, bookings: [DINNER, BEHIND] },
          { spaceId: SALOON, startsAt: FIRST.startsAt, endsAt: FIRST.endsAt, bookings: [FIRST, SECOND] },
        ],
        total: 3,
      },
    };
  }

  /** Each card as read: its heading, then each booking's lines. */
  function cards(): { readonly when: string; readonly ladder: string[][] }[] {
    return Array.from(document.querySelectorAll(".diary-contested-date")).map((card) => ({
      when: card.querySelector(".diary-contested-when")?.textContent ?? "",
      ladder: Array.from(card.querySelectorAll(".diary-contested-booking")).map((row) =>
        Array.from(row.children).map((line) => line.textContent ?? "")),
    }));
  }

  it("lists each contested date with its ladder, the confirmed booking first, in Blake's words", async () => {
    getCalendarMock.mockResolvedValue(withContested());
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      renderPage();
      const panel = await screen.findByRole("region", { name: "Contested dates" });
      expect(within(panel).getByRole("heading", { level: 2 }).textContent).toBe("Contested dates 3");
      expect(cards()).toEqual([
        { when: "Grand Hall · Sat 14 Nov", ladder: [
          ["Law Society dinner", "Confirmed · Fiona Coordinator", "18:00–23:00"],
          ["Kerr reception", "1st option · Fiona Coordinator", "17:00–22:00", "Decide by Fri 2 Oct"],
        ] },
        { when: "Saloon · Sat 20 Mar 2027", ladder: [
          ["Hartley wedding", "1st option · Fiona Coordinator", "15:00–23:00", "Decide by Fri 2 Oct"],
          ["Guild dinner", "2nd option · No owner", "17:00–23:00", "Decision was due Thu 10 Sept"],
        ] },
      ]);
      expect(within(panel).getByText("Showing the 2 soonest of 3.")).toBeDefined();
    } finally {
      restore();
    }
  });

  it("opens a contested booking where it stands, without moving the board, and gives focus back", async () => {
    getCalendarMock.mockResolvedValue(withContested());
    renderPage();
    const panel = await screen.findByRole("region", { name: "Contested dates" });
    const row = within(panel).getByRole("button", { name: /Guild dinner/ });
    const title = document.querySelector(".diary-range-title")?.textContent;
    row.focus();
    fireEvent.click(row);
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    expect(within(drawer).getByDisplayValue("Guild dinner")).toBeTruthy();
    expect(document.querySelector(".diary-range-title")?.textContent).toBe(title);
    fireEvent.click(within(drawer).getByRole("button", { name: "Close" }));
    await waitFor(() => { expect(document.activeElement).toBe(row); });
  });

  it("says when nothing is contested, and shows no list for an older API that sends none", async () => {
    getCalendarMock.mockResolvedValue({ ...fixture(), contested: { dates: [], total: 0 } });
    const view = renderPage();
    const panel = await screen.findByRole("region", { name: "Contested dates" });
    expect(within(panel).getByText("No date in the year ahead is wanted by more than one booking.")).toBeDefined();
    expect(within(panel).getByRole("heading", { level: 2 }).textContent).toBe("Contested dates");
    view.unmount();
    getCalendarMock.mockResolvedValue(fixture());
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
    expect(screen.queryByRole("region", { name: "Contested dates" })).toBeNull();
  });
});

describe("DiaryBoardPage — the week on a phone (roadmap N3)", () => {
  /** A screen as wide as a phone, or not, as the Diary's media query sees it. */
  function screenWidth(narrow: boolean): { mockRestore: () => void } {
    return vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
      matches: narrow && query === "(max-width: 760px)",
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }));
  }

  it("reads the week as an agenda, day by day, instead of a grid wider than the screen", async () => {
    const spy = screenWidth(true);
    try {
      renderPage();
      const agenda = await screen.findByRole("region", { name: "Bookings by day" });
      expect(await within(agenda).findByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).toBeDefined();
      expect(document.querySelector(".diary-overview-grid")).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the overview grid on a wider screen", async () => {
    const spy = screenWidth(false);
    try {
      renderPage();
      await screen.findByRole("button", { name: onBoard(/^Chamber dinner\b/u) });
      expect(document.querySelector(".diary-overview-grid")).not.toBeNull();
      expect(screen.queryByRole("region", { name: "Bookings by day" })).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("DiaryBoardPage — a date held from the Enquiries desk (roadmap N6)", () => {
  const LINKED = "00000000-0000-4000-8000-0000000000f6";

  function linkedEnquiry(fields: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: LINKED, venueId: VENUE, spaceId: GRAND_HALL, configurationId: null, userId: null,
      guestEmail: "elaine@example.com", guestPhone: null, guestName: null, state: "approved",
      name: "Elaine Fraser", email: "elaine@example.com", preferredDate: "2026-09-19", eventType: "corporate",
      estimatedGuests: 80, message: null, source: "walkthrough", roomChosen: false,
      createdAt: "2026-09-01T09:00:00.000Z", updatedAt: "2026-09-01T09:00:00.000Z",
      ...fields,
    };
  }

  function LocationProbe(): ReactElement {
    return <output data-testid="diary-location">{useLocation().search}</output>;
  }

  function renderLinked(): ReturnType<typeof render> {
    return render(
      <MemoryRouter initialEntries={[`/diary?view=week&date=2026-09-19&enquiry=${LINKED}`]}>
        <DiaryBoardPage />
        <LocationProbe />
      </MemoryRouter>,
    );
  }

  function field(drawer: HTMLElement, label: string): HTMLInputElement | HTMLSelectElement {
    const element = within(drawer).getByLabelText(label);
    if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLSelectElement)) throw new Error(`${label} is not a field`);
    return element;
  }

  it("opens the hold on the date asked for, asks for a room the guest did not choose, and forgets the link", async () => {
    getEnquiryMock.mockResolvedValue(linkedEnquiry());
    renderLinked();
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    expect(field(drawer, "Title").value).toBe("Elaine Fraser — Corporate event");
    expect(field(drawer, "Room").value).toBe("");
    expect(within(drawer).getByRole("option", { name: "Choose a room" })).toBeDefined();
    expect(field(drawer, "Starts").value.startsWith("2026-09-19T")).toBe(true);
    expect(getEnquiryMock).toHaveBeenCalledTimes(1);
    expect(getEnquiryMock.mock.calls[0]?.[0]).toBe(LINKED);
    // A reload or Back never opens a second hold.
    expect(screen.getByTestId("diary-location").textContent).toBe("?view=week&date=2026-09-19");
  });

  it("keeps the room a guest chose, and meets a first visit with the hold rather than the welcome", async () => {
    window.localStorage.removeItem(welcomeStorageKey(STAFF_USER_ID));
    getEnquiryMock.mockResolvedValue(linkedEnquiry({ spaceId: SALOON, roomChosen: true, state: "submitted" }));
    renderLinked();
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    expect(field(drawer, "Room").value).toBe(SALOON);
    expect(screen.queryByRole("dialog", { name: "Using the Diary" })).toBeNull();
  });

  it("fills the hold in from the venue's own rule, asked for with the enquiry and not before", async () => {
    const rule = { decideDays: 14, decideTime: "12:00", nextStep: "Ring to ask how they are getting on", nextStepDaysBefore: 2, fridayBefore: false };
    getHoldRuleMock.mockResolvedValue({ rule, revision: 1, changedBy: "Moira Brown", changedAt: "2026-09-01T09:00:00.000Z", timeZone: "Europe/London" });
    const plain = renderPage();
    await screen.findByRole("button", { name: "New booking" });
    expect(getHoldRuleMock).not.toHaveBeenCalled();
    plain.unmount();

    // Two years on, so that the event stands in the way of no date of the rule's.
    const year = String(new Date().getUTCFullYear() + 2);
    getEnquiryMock.mockResolvedValue(linkedEnquiry({ preferredDate: `${year}-09-19` }));
    renderLinked();
    expect(getHoldRuleMock).toHaveBeenCalledTimes(1);
    expect(getHoldRuleMock.mock.calls[0]?.[0]).toBe(VENUE);
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    await waitFor(() => { expect(field(drawer, "Next action").value).toBe(rule.nextStep); });
    const inDays = (days: number): string => addRotaDays(rotaLocalDate(Date.now(), "Europe/London"), days);
    expect(field(drawer, "Decision date").value).toBe(`${inDays(14)}T12:00`);
    expect(field(drawer, "Next action due").value).toBe(`${inDays(12)}T12:00`);
    // Read once for the enquiry and its drawer together.
    expect(getHoldRuleMock).toHaveBeenCalledTimes(1);
  });

  it.each([["admin", true], ["staff", false]] as const)("tells the venue's %s that a rule can be kept, if they may set one", async (role, told) => {
    setUser(role);
    getEnquiryMock.mockResolvedValue(linkedEnquiry());
    renderLinked();
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    await act(async () => { await Promise.resolve(); });
    expect(within(drawer).getByText("A provisional hold needs a decision date, a next action and the day it is due.")).toBeDefined();
    expect(within(drawer).queryByRole("link", { name: /^set it in Venue settings/u }) !== null).toBe(told);
  });

  it("asks for no rule while a booking that is there already is open", async () => {
    renderPage();
    fireEvent.click((await screen.findAllByRole("button", { name: new RegExp(titleOf(HOLD_ID), "u") }))[0] as HTMLElement);
    await screen.findByRole("dialog", { name: "Booking details" });
    expect(getHoldRuleMock).not.toHaveBeenCalled();
  });

  it("says why it holds no date for a declined enquiry, and lets that be dismissed", async () => {
    getEnquiryMock.mockResolvedValue(linkedEnquiry({ state: "rejected" }));
    renderLinked();
    const notice = await screen.findByText("Elaine Fraser's enquiry was declined, so no date was held.");
    expect(screen.queryByRole("dialog", { name: "Hold a date for this enquiry" })).toBeNull();
    expect(within(notice).queryByRole("button", { name: "Try again" })).toBeNull();
    fireEvent.click(within(notice).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Elaine Fraser's enquiry was declined, so no date was held.")).toBeNull();
  });

  it("says so when the enquiry cannot be found, or read, and reads it again on Try again", async () => {
    getEnquiryMock.mockRejectedValueOnce(new ApiError(404, "Enquiry not found", "NOT_FOUND"));
    const first = renderLinked();
    const missing = await screen.findByText("That enquiry could not be found, so no date was held.");
    expect(within(missing).queryByRole("button", { name: "Try again" })).toBeNull();
    first.unmount();

    getEnquiryMock.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(linkedEnquiry());
    renderLinked();
    const unread = await screen.findByText("The enquiry could not be read, so no date was held.");
    fireEvent.click(within(unread).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("dialog", { name: "Hold a date for this enquiry" })).toBeDefined();
  });

  it("holds nothing for someone who only reads the Diary", async () => {
    setUser("hallkeeper");
    renderLinked();
    await screen.findByText("Grand Hall");
    expect(getEnquiryMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Hold a date for this enquiry" })).toBeNull();
    expect(screen.getByTestId("diary-location").textContent).toBe("?view=week&date=2026-09-19");
  });

  it("opens nothing for an enquiry read before the account's venue changed and the rooms came in", async () => {
    getEnquiryMock.mockResolvedValue(linkedEnquiry());
    // This venue's diary is still on its way when the account's venue changes.
    getCalendarMock.mockImplementation((venue: string) => (venue === VENUE
      ? new Promise(() => undefined)
      : Promise.resolve({ ...fixture(), venueId: OTHER_VENUE, entries: [] })));
    renderLinked();
    await waitFor(() => { expect(getEnquiryMock).toHaveBeenCalledTimes(1); });
    await act(async () => { await Promise.resolve(); });
    act(() => {
      const current = useAuthStore.getState().user;
      if (current !== null) useAuthStore.setState({ user: { ...current, venueId: OTHER_VENUE } });
    });

    // The other venue's rooms are in: no drawer opens with this venue's guest.
    expect(await screen.findByText("No bookings in this range.")).toBeDefined();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole("dialog", { name: "Hold a date for this enquiry" })).toBeNull();
    expect(screen.queryByText(/Elaine Fraser/u)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The drawer is not modal: with one booking's save on its way, the board
// behind it still opens another booking, or a new one. A save that lands
// closes the drawer it came from, and only that one.
// ---------------------------------------------------------------------------

describe("DiaryBoardPage — keeps what was typed: a save that lands closes only its own drawer", () => {
  /** MacLeod's title changed and saved from its drawer, the save still on
   *  its way: what lands it. */
  async function saveOnItsWay(): Promise<(saved: Booking) => void> {
    let land: (saved: Booking) => void = () => undefined;
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(new Promise<Booking>((resolve) => { land = resolve; }));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(1); });
    return (saved) => { land(saved); };
  }

  it("leaves another booking's drawer open with what was typed in it, says the save and reads the board again", async () => {
    const land = await saveOnItsWay();
    fireEvent.keyDown(screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u) }), { key: "Enter" });
    await screen.findByDisplayValue("Chamber dinner");
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Piper at 18:45" } });
    const readsBefore = getCalendarMock.mock.calls.length;

    await act(async () => { land(macleodSavedAs("MacLeod ceilidh")); await Promise.resolve(); });
    // The save is said, the board reads again and shows the booking as saved.
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(readsBefore); });
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod ceilidh\b/u, /Provisional/u) })).not.toBeNull();
    // The drawer open now is not the one that saved: it stays, with its note.
    const drawer = screen.getByRole("dialog", { name: "Booking details" });
    expect(within(drawer).getByDisplayValue("Chamber dinner")).toBeTruthy();
    expect(within(drawer).getByRole<HTMLTextAreaElement>("textbox", { name: "Notes" }).value).toBe("Piper at 18:45");
  });

  it("leaves a new booking's drawer open with its title when the earlier save lands", async () => {
    const land = await saveOnItsWay();
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    const drawer = await screen.findByRole("dialog", { name: "New booking" });
    fireEvent.change(within(drawer).getByLabelText("Title"), { target: { value: "Fraser wedding" } });

    await act(async () => { land(macleodSavedAs("MacLeod ceilidh")); await Promise.resolve(); });
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    expect(within(screen.getByRole("dialog", { name: "New booking" })).getByLabelText<HTMLInputElement>("Title").value).toBe("Fraser wedding");
  });

  it("still closes the drawer that saved, when it is the one open", async () => {
    const land = await saveOnItsWay();
    expect(screen.getByRole("dialog", { name: "Booking details" })).toBeDefined();
    await act(async () => { land(macleodSavedAs("MacLeod ceilidh")); await Promise.resolve(); });
    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
  });

  // A step asked in the drawer waits for the save, and is then taken from the
  // same drawer: the page leaves it open, over the booking as saved.
  it.each([
    ["an ending", "hold", "Release…", (title: string) => `Release ${title}?`, "Reason (optional, kept with this change)", "They chose the Saloon"],
    ["the step to provisional", "prospect", "Make it provisional…", (title: string) => `Make ${title} provisional?`, "Next action due", "2026-10-01T10:00"],
  ] as const)("keeps the drawer that saved open while %s is still being asked in it, with what was typed there", async (
    _asked, state, step, question, label, typed,
  ) => {
    const read = fixture();
    getCalendarMock.mockResolvedValue({ ...read, entries: read.entries.map((entry) => (
      entry.entryType === "booking" && entry.id === HOLD_ID ? { ...entry, kind: state, state } : entry)) });
    updateBookingAsSeenMock.mockReset().mockResolvedValueOnce(macleodSavedAs("MacLeod ceilidh", { kind: state, state }));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional|Interest only/u) }), { key: "Enter" });
    const title = await screen.findByDisplayValue("MacLeod wedding");
    fireEvent.click(screen.getByRole("button", { name: step }));
    fireEvent.change(within(screen.getByRole("group", { name: question("MacLeod wedding") })).getByLabelText(label), { target: { value: typed } });
    fireEvent.change(title, { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    expect(await screen.findByText("Saved MacLeod ceilidh.")).toBeDefined();
    const drawer = screen.queryByRole("dialog", { name: "Booking details" });
    expect(drawer).not.toBeNull();
    // The question stands over the booking as saved, its words as typed.
    expect(within(screen.getByRole("group", { name: question("MacLeod ceilidh") })).getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label).value).toBe(typed);
  });
});

// ---------------------------------------------------------------------------
// The drawer and the changeover sheet show one venue's booking and rooms.
// When the account's venue changes under the open page, both close with the
// board they were opened from.
// ---------------------------------------------------------------------------

describe("DiaryBoardPage — keeps what was typed: a drawer belongs to the venue it was opened in", () => {
  const BREAKFAST_ID = "00000000-0000-4000-8000-0000000000c9";

  /** The same person, now of another venue, without the page being left. */
  function moveToOtherVenue(): void {
    act(() => {
      const current = useAuthStore.getState().user;
      if (current !== null) useAuthStore.setState({ user: { ...current, venueId: OTHER_VENUE } });
    });
  }

  it("closes a booking's drawer when the account's venue changes, and it stays closed once the other venue's diary is read", async () => {
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    expect(await screen.findByDisplayValue("MacLeod wedding")).toBeDefined();
    const readsBefore = getCalendarMock.mock.calls.length;
    getCalendarMock.mockResolvedValue({ ...fixture(), venueId: OTHER_VENUE, entries: [] });

    moveToOtherVenue();
    // Gone with the first render for the other venue, before its diary is read.
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    expect(screen.queryByDisplayValue("MacLeod wedding")).toBeNull();

    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(readsBefore); });
    expect(getCalendarMock.mock.calls.at(-1)?.[0]).toBe(OTHER_VENUE);
    expect(await screen.findByText("No bookings in this range.")).toBeDefined();
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    expect(screen.queryByDisplayValue("MacLeod wedding")).toBeNull();
  });

  it("closes the changeover sheet too", async () => {
    const read = fixture();
    const chamber = read.entries.find((entry) => entry.id === INK_ID);
    if (chamber?.entryType !== "booking") throw new Error("fixture changed");
    // A breakfast before the dinner, the same day and room: a gap between two functions.
    getCalendarMock.mockResolvedValue({
      ...read,
      entries: [...read.entries, { ...chamber, id: BREAKFAST_ID, title: "Guild breakfast",
        startsAt: "2026-09-18T07:00:00.000Z", endsAt: "2026-09-18T09:00:00.000Z" }],
    });
    render(
      <MemoryRouter initialEntries={["/diary?view=day&date=2026-09-18"]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Changeover in Grand Hall: .* between Guild breakfast and Chamber dinner/u }));
    expect(await screen.findByRole("dialog", { name: "Changeover" })).toBeDefined();

    moveToOtherVenue();
    expect(screen.queryByRole("dialog", { name: "Changeover" })).toBeNull();
  });

  it("shows the gap as the board has it now: moved, then gone, with what is being typed kept", async () => {
    const read = fixture();
    const chamber = read.entries.find((entry) => entry.id === INK_ID);
    if (chamber?.entryType !== "booking") throw new Error("fixture changed");
    const breakfast = { ...chamber, id: BREAKFAST_ID, title: "Guild breakfast", startsAt: "2026-09-18T07:00:00.000Z", endsAt: "2026-09-18T09:00:00.000Z" };
    const withBreakfast = (over: Partial<typeof chamber>): CalendarResponse =>
      ({ ...read, entries: [...read.entries, { ...breakfast, ...over }] });
    getCalendarMock.mockResolvedValue(withBreakfast({}));
    listTurnaroundRulesMock.mockResolvedValue({ rules: [], rooms: [{ id: GRAND_HALL, name: "Grand Hall" }], eventTypes: [] });
    render(
      <MemoryRouter initialEntries={["/diary?view=day&date=2026-09-18"]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Changeover in Grand Hall: .* between Guild breakfast and Chamber dinner/u }));
    const sheet = await screen.findByRole("dialog", { name: "Changeover" });
    expect(within(sheet).getByText("Guild breakfast ends at 10:00. Chamber dinner starts at 18:00.")).toBeDefined();
    fireEvent.click(await within(sheet).findByRole("button", { name: "Set a time for Grand Hall" }));
    fireEvent.change(within(sheet).getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "45" } });

    // A colleague moves the breakfast an hour later; the board reads it.
    getCalendarMock.mockResolvedValue(withBreakfast({ startsAt: "2026-09-18T08:00:00.000Z", endsAt: "2026-09-18T10:00:00.000Z" }));
    pressInViewMenu("Refresh");
    expect(await within(sheet).findByText("Guild breakfast ends at 11:00. Chamber dinner starts at 18:00.")).toBeDefined();
    expect(within(sheet).getByText("Changed while this was open. It was 8 h.")).toBeDefined();

    // Then the breakfast goes: the two follow one another no longer.
    getCalendarMock.mockResolvedValue(read);
    pressInViewMenu("Refresh");
    expect(await within(sheet).findByText("Guild breakfast and Chamber dinner no longer follow one another in this room.")).toBeDefined();
    expect(within(sheet).queryByText(/ends at 11:00/u)).toBeNull();
    // The time an administrator is typing is about the room, and stays.
    expect(within(sheet).getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" })).toHaveProperty("value", "45");
  });

  it("does not read the other venue's board for a changeover time that lands after the venue changed", async () => {
    const read = fixture();
    const chamber = read.entries.find((entry) => entry.id === INK_ID);
    if (chamber?.entryType !== "booking") throw new Error("fixture changed");
    getCalendarMock.mockResolvedValue({
      ...read,
      entries: [...read.entries, { ...chamber, id: BREAKFAST_ID, title: "Guild breakfast",
        startsAt: "2026-09-18T07:00:00.000Z", endsAt: "2026-09-18T09:00:00.000Z" }],
    });
    listTurnaroundRulesMock.mockResolvedValueOnce({ rules: [], rooms: [{ id: GRAND_HALL, name: "Grand Hall" }], eventTypes: [] });
    let land: (rule: TurnaroundRuleSetting) => void = () => undefined;
    createTurnaroundRuleMock.mockReturnValueOnce(new Promise<TurnaroundRuleSetting>((resolve) => { land = resolve; }));
    render(
      <MemoryRouter initialEntries={["/diary?view=day&date=2026-09-18"]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^Changeover in Grand Hall: .* between Guild breakfast and Chamber dinner/u }));
    fireEvent.click(await screen.findByRole("button", { name: "Set a time for Grand Hall" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "Minutes for Grand Hall, any event" }), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => { expect(createTurnaroundRuleMock).toHaveBeenCalledTimes(1); });
    getCalendarMock.mockResolvedValue({ ...read, venueId: OTHER_VENUE, entries: [], conflicts: { ...read.conflicts, conflicts: [] } });
    moveToOtherVenue();
    await waitFor(() => { expect(getCalendarMock.mock.calls.at(-1)?.[0]).toBe(OTHER_VENUE); });
    await answered(() => undefined);
    const readsBefore = getCalendarMock.mock.calls.length;

    await answered(() => { land({ id: "00000000-0000-4000-8000-0000000000d1", venueId: VENUE, spaceId: GRAND_HALL, eventType: null, name: "Grand Hall", minutes: 45,
      isActive: true, confirmedAt: "2026-09-16T08:00:00.000Z", updatedByName: "Morag Sinclair", createdAt: "2026-09-16T08:00:00.000Z", updatedAt: "2026-09-16T08:00:00.000Z" }); });
    expect(getCalendarMock.mock.calls.length).toBe(readsBefore);
  });

  it("applies nothing of a save that lands after the venue changed: no notice, and no read for it", async () => {
    let land: (saved: Booking) => void = () => undefined;
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(new Promise<Booking>((resolve) => { land = resolve; }));
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(1); });
    getCalendarMock.mockResolvedValue({ ...fixture(), venueId: OTHER_VENUE, entries: [] });
    moveToOtherVenue();
    expect(await screen.findByText("No bookings in this range.")).toBeDefined();
    const weekReads = (): number => getCalendarMock.mock.calls.filter((call) => call[0] === OTHER_VENUE && call[1] === THIS_WEEK).length;
    const readsBefore = weekReads();

    // The first venue's save lands now.
    await act(async () => { land(macleodSavedAs("MacLeod ceilidh")); await Promise.resolve(); await Promise.resolve(); });
    expect(screen.queryByText("Saved MacLeod ceilidh.")).toBeNull();
    expect(weekReads()).toBe(readsBefore);
  });

  /** The answer the first venue's booking still waits for, and what the board
   *  has read of the other venue's week. */
  interface AnswerStillOut {
    readonly land: (saved: Booking) => void;
    readonly refuse: (why: ApiError) => void;
    readonly weekReads: () => number;
  }

  /** One write of the first venue's booking sent by `send`, then the account's
   *  venue changed, and the other venue's diary read, before it is answered. */
  async function answeredAfterTheVenueChanged(send: () => Promise<void>): Promise<AnswerStillOut> {
    let land: (saved: Booking) => void = () => undefined;
    let refuse: (why: ApiError) => void = () => undefined;
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(new Promise<Booking>((resolve, reject) => { land = resolve; refuse = reject; }));
    renderPage();
    await send();
    await waitFor(() => { expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(1); });
    const empty = fixture();
    getCalendarMock.mockResolvedValue({ ...empty, venueId: OTHER_VENUE, entries: [], conflicts: { ...empty.conflicts, conflicts: [] } });
    moveToOtherVenue();
    expect(await screen.findByText("No bookings in this range.")).toBeDefined();
    return {
      land: (saved) => { land(saved); }, refuse: (why) => { refuse(why); },
      weekReads: () => getCalendarMock.mock.calls.filter((call) => call[0] === OTHER_VENUE && call[1] === THIS_WEEK).length,
    };
  }

  /** Lets an answer, and whatever it sets off, reach the board. */
  async function answered(answer: () => void): Promise<void> {
    await act(async () => { answer(); await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  }

  /** MacLeod moved a quarter of an hour on from the keyboard. */
  async function moveMacLeod(): Promise<void> {
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
  }

  const changedSince = (booking: Booking): ApiError => new ApiError(409,
    "This booking was changed elsewhere after it was opened here, so nothing was saved.", "BOOKING_CHANGED_SINCE_SEEN",
    { fields: ["title"], booking });

  it("applies nothing of a save refused after the venue changed: nothing of the booking is said, and the board does not read for it", async () => {
    const { refuse, weekReads } = await answeredAfterTheVenueChanged(async () => {
      fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
      fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
      fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    });
    const readsBefore = weekReads();

    // The first venue's refusal lands now: a colleague there had renamed it.
    await answered(() => { refuse(changedSince(macleodSavedAs("MacLeod reception"))); });
    expect(screen.queryByText(/MacLeod (?:wedding|ceilidh|reception)/u)).toBeNull();
    expect(screen.getByText("No bookings in this range.")).toBeDefined();
    expect(weekReads()).toBe(readsBefore);
  });

  it("says nothing of a move that lands after the venue changed, and offers no Undo of it", async () => {
    const { land, weekReads } = await answeredAfterTheVenueChanged(moveMacLeod);
    const readsBefore = weekReads();
    expect(screen.getByText("Saving booking moves…")).toBeDefined();

    await answered(() => { land(macleodSavedAs("MacLeod wedding", { startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" })); });
    expect(screen.queryByText("Saving booking moves…")).toBeNull();
    expect(screen.getByText("No bookings in this range.")).toBeDefined();
    expect(screen.queryByText("Moved MacLeod wedding.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // Ctrl+Z sends nothing to the first venue's booking either.
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(1);
    expect(weekReads()).toBe(readsBefore);
  });

  it("says nothing of a move that fails after the venue changed", async () => {
    const { refuse, weekReads } = await answeredAfterTheVenueChanged(moveMacLeod);
    const readsBefore = weekReads();
    expect(screen.getByText("Saving booking moves…")).toBeDefined();

    await answered(() => { refuse(changedSince(macleodSavedAs("MacLeod wedding"))); });
    expect(screen.queryByText("Saving booking moves…")).toBeNull();
    expect(screen.getByText("No bookings in this range.")).toBeDefined();
    expect(screen.queryByText(/^MacLeod wedding has been moved/u)).toBeNull();
    expect(screen.queryByText("That move could not be saved — the board has been restored.")).toBeNull();
    expect(weekReads()).toBe(readsBefore);
  });

  it("draws a moved booking where the venue's own read has it, when the board comes back to the venue it was moved in", async () => {
    const { land } = await answeredAfterTheVenueChanged(moveMacLeod);
    await answered(() => { land(macleodSavedAs("MacLeod wedding", { startsAt: "2026-09-18T18:15:00.000Z", endsAt: "2026-09-18T23:15:00.000Z" })); });

    // A colleague has moved it to the Saloon since.
    const base = fixture();
    getCalendarMock.mockResolvedValue({ ...base, entries: base.entries.map((entry) => (entry.entryType === "booking" && entry.id === HOLD_ID
      ? { ...entry, spaceId: SALOON } : entry)) });
    act(() => {
      const current = useAuthStore.getState().user;
      if (current !== null) useAuthStore.setState({ user: { ...current, venueId: VENUE } });
    });
    expect(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional[\s\S]*Saloon/u) })).toBeDefined();
  });

  it("leaves a second person of the same venue, signed in under the open page, no drawer, typed note, notice or Undo of the first one's", async () => {
    const COLLEAGUE_USER_ID = "00000000-0000-4000-8000-0000000000fe";
    window.localStorage.setItem(welcomeStorageKey(COLLEAGUE_USER_ID), "1");
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    await moveMacLeod();
    expect(await screen.findByText("Moved MacLeod wedding.")).toBeDefined();
    fireEvent.keyDown(screen.getByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    await screen.findByDisplayValue("MacLeod wedding");
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: "Fiona: price not agreed yet" } });

    act(() => {
      const current = useAuthStore.getState().user;
      if (current !== null) {
        useAuthStore.setState({ user: { ...current, id: COLLEAGUE_USER_ID, email: "colleague@venue.example.test", name: "Second Person" } });
      }
    });
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    expect(screen.queryByDisplayValue("Fiona: price not agreed yet")).toBeNull();
    expect(screen.queryByText("Moved MacLeod wedding.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // The diary itself is the venue's, and theirs to read too: it stays.
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) })).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A read answered 401 while the person is still signed in is a passing one:
// the request went without a token because the sign-in provider could not be
// reached for a moment, or with one that expired on a slow connection or
// while the laptop slept. It is a refresh that failed, not the diary refused:
// the board, the drawer and what was typed in it stay, the board says it
// could not refresh, and the read is tried again. A session that has really
// ended leaves nobody signed in, and an account no longer allowed at the
// venue is answered 403: those let go (the next block).
// ---------------------------------------------------------------------------

describe("DiaryBoardPage — keeps what was typed: a read answered 401 while the person is still signed in", () => {
  const NOTE = "Piper at 18:45, two coeliacs on table 4";
  const sessionExpired = (): ApiError => new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED");

  function readsOf(from: string): number {
    return getCalendarMock.mock.calls.filter((call) => call[1] === from).length;
  }

  /** The board on screen with this week's neighbours read ahead, so the next
   *  read of this week is a refresh of the board. */
  async function boardRead(): Promise<void> {
    renderPage();
    await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThanOrEqual(3); });
  }

  /** MacLeod's drawer open, with a note typed in it and not saved. */
  async function noteTyped(): Promise<void> {
    await boardRead();
    fireEvent.keyDown(screen.getByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    await screen.findByDisplayValue("MacLeod wedding");
    fireEvent.change(screen.getByRole("textbox", { name: "Notes" }), { target: { value: NOTE } });
  }

  /** The note in the open drawer; null when no drawer is open. */
  function noteInDrawer(): string | null {
    return screen.queryByRole<HTMLTextAreaElement>("textbox", { name: "Notes" })?.value ?? null;
  }

  /** The next read of the week on screen fails with this; every other read lands. */
  function nextRefreshAnswered(failure: () => ApiError): void {
    let answered = false;
    getCalendarMock.mockImplementation((_venue: string, from: string) => {
      if (from !== THIS_WEEK || answered) return Promise.resolve(fixture());
      answered = true;
      return Promise.reject(failure());
    });
  }

  it("keeps the drawer open with the note typed in it when one refresh of the board is answered 401", async () => {
    await noteTyped();
    nextRefreshAnswered(sessionExpired);
    await colleagueChangeArrives();
    expect(useAuthStore.getState().user).not.toBeNull();
    expect(screen.queryByRole("dialog", { name: "Booking details" })).not.toBeNull();
    expect(noteInDrawer()).toBe(NOTE);
  });

  it("keeps the drawer and the note when only next week's read ahead is answered 401", async () => {
    // Next week's read ahead is still out when the note is typed.
    let refuse: (reason: ApiError) => void = () => undefined;
    const ahead = new Promise<CalendarResponse>((_resolve, reject) => { refuse = reject; });
    getCalendarMock.mockImplementation((_venue: string, from: string) => (from === NEXT_WEEK ? ahead : Promise.resolve(fixture())));
    await noteTyped();
    expect(readsOf(NEXT_WEEK)).toBe(1);
    await act(async () => { refuse(sessionExpired()); await ahead.catch(() => undefined); });
    expect(noteInDrawer()).toBe(NOTE);
    expect(screen.queryByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).not.toBeNull();
    // A read ahead that fails says nothing.
    expect(screen.queryByText(/^Couldn't refresh/u)).toBeNull();
  });

  it("keeps a new booking being written, nothing of it saved yet", async () => {
    await boardRead();
    fireEvent.click(screen.getByRole("button", { name: "New booking" }));
    const drawer = await screen.findByRole("dialog", { name: "New booking" });
    fireEvent.change(within(drawer).getByLabelText("Title"), { target: { value: "Fraser wedding" } });
    nextRefreshAnswered(sessionExpired);
    await colleagueChangeArrives();
    expect(screen.queryByRole("dialog", { name: "New booking" })).not.toBeNull();
    expect(within(screen.getByRole("dialog", { name: "New booking" })).getByLabelText<HTMLInputElement>("Title").value).toBe("Fraser wedding");
  });

  it("still says a save that was on its way when the 401 came, once it lands", async () => {
    let land: (saved: Booking) => void = () => undefined;
    updateBookingAsSeenMock.mockReset().mockReturnValueOnce(new Promise<Booking>((resolve) => { land = resolve; }));
    await noteTyped();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => { expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(1); });
    nextRefreshAnswered(sessionExpired);
    await colleagueChangeArrives();

    await act(async () => { land(macleodSavedAs("MacLeod wedding", { notes: NOTE })); await Promise.resolve(); });
    expect(await screen.findByText("Saved MacLeod wedding.")).toBeDefined();
  });

  it("says the refresh failed, keeps the board, and reads the week again on Try again", async () => {
    await noteTyped();
    nextRefreshAnswered(sessionExpired);
    await colleagueChangeArrives();
    // Met as any refresh that failed on its way, with the board as it was read.
    const notice = await screen.findByText(/^Couldn't refresh at/u);
    expect(screen.queryByText("The diary could not load.")).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) })).not.toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).not.toBeNull();

    const weekReads = readsOf(THIS_WEEK);
    fireEvent.click(within(notice).getByRole("button", { name: "Try again" }));
    await waitFor(() => { expect(screen.queryByText(/^Couldn't refresh/u)).toBeNull(); });
    expect(readsOf(THIS_WEEK)).toBe(weekReads + 1);
    expect(noteInDrawer()).toBe(NOTE);
  });

  it("keeps the board and the drawer when a refresh fails on the server's side (500), as before", async () => {
    await noteTyped();
    nextRefreshAnswered(() => new ApiError(500, "Internal error", "INTERNAL_ERROR"));
    await colleagueChangeArrives();
    expect(noteInDrawer()).toBe(NOTE);
    expect(await screen.findByText(/^Couldn't refresh at/u)).toBeDefined();
    expect(screen.queryByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).not.toBeNull();
  });

  it("still lets go of the drawer, the note and the board when the read is answered 403, and says why", async () => {
    await noteTyped();
    nextRefreshAnswered(() => new ApiError(403, "Forbidden", "FORBIDDEN"));
    await colleagueChangeArrives();
    expect(noteInDrawer()).toBeNull();
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod wedding\b/u) })).toBeNull();
    expect(screen.getByText("The diary could not load.")).toBeDefined();
    expect(screen.getByText("Your account can no longer read this venue's diary, so nothing from it is shown — ask an administrator if it should.")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// A read the server refuses (no longer allowed at the venue, or answered 401
// with nobody signed in any more) leaves nothing read before on screen: not
// the board, not the drawer.
// ---------------------------------------------------------------------------

describe("DiaryBoardPage — a diary the server refuses shows nothing read before", () => {
  it("closes the open booking and clears the board when a read is refused with 403", async () => {
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    expect(await screen.findByDisplayValue("MacLeod wedding")).toBeDefined();

    getCalendarMock.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    await colleagueChangeArrives();
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    expect(screen.queryByDisplayValue("MacLeod wedding")).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod wedding\b/u) })).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).toBeNull();
    expect(screen.queryByText("Call Fiona MacLeod.")).toBeNull();
    expect(screen.getByText("The diary could not load.")).toBeDefined();
    expect(screen.getByText("Your account can no longer read this venue's diary, so nothing from it is shown — ask an administrator if it should.")).toBeDefined();
  });

  it("closes the open booking and clears the board when the session has ended: a read is answered 401 with nobody signed in any more", async () => {
    renderPage();
    fireEvent.keyDown(await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) }), { key: "Enter" });
    expect(await screen.findByDisplayValue("MacLeod wedding")).toBeDefined();

    // A refresh of the week is on its way when the session ends: by the time
    // it is answered 401 the sign-in store holds nobody.
    let answer401: () => void = () => undefined;
    getCalendarMock.mockImplementation((_venue: string, from: string) => (from !== THIS_WEEK ? Promise.resolve(fixture())
      : new Promise<CalendarResponse>((_resolve, reject) => {
        answer401 = () => { reject(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED")); };
      })));
    const weekReads = (): number => getCalendarMock.mock.calls.filter((call) => call[1] === THIS_WEEK).length;
    const readsBefore = weekReads();
    act(() => { void liveState.onChange?.("changed"); });
    await waitFor(() => { expect(weekReads()).toBe(readsBefore + 1); });
    await act(async () => {
      useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null });
      answer401();
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    });
    expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
    expect(screen.queryByDisplayValue("MacLeod wedding")).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^MacLeod wedding\b/u) })).toBeNull();
    expect(screen.queryByRole("button", { name: onBoard(/^Chamber dinner\b/u) })).toBeNull();
    expect(screen.queryByText("Call Fiona MacLeod.")).toBeNull();
  });

  it("takes away a move's notice, its Undo and the board's Undo history when a read is refused", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    fireEvent.keyDown(block, { key: " " });
    expect(await screen.findByText("Moved MacLeod wedding.")).toBeDefined();

    getCalendarMock.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    await colleagueChangeArrives();
    expect(screen.queryByText("Moved MacLeod wedding.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // Ctrl+Z moves nothing back either.
    const writes = updateBookingAsSeenMock.mock.calls.length;
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(updateBookingAsSeenMock.mock.calls.length).toBe(writes);
  });

  it("cancels a drag under way, and what it announces, when a read is refused", async () => {
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    expect(screen.getByText(/^MacLeod wedding, .* Arrow keys move/u)).toBeDefined();

    getCalendarMock.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    await colleagueChangeArrives();
    await waitFor(() => { expect(screen.queryByText(/^MacLeod wedding, /u)).toBeNull(); });
  });

  it("takes away an enquiry being dragged, with the guest's name, when a read is refused", async () => {
    renderPage();
    await screen.findByText("Fiona MacLeod");
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const slip = screen.getByText("Fiona MacLeod").closest("li");
    if (slip === null) throw new Error("expected the enquiry slip");
    fireEvent.pointerDown(slip, { pointerType: "mouse", clientX: 300, clientY: 200 });
    // Its paper chip follows the pointer, beside the slip in the tray.
    expect(screen.getAllByText("Fiona MacLeod")).toHaveLength(2);

    getCalendarMock.mockRejectedValue(new ApiError(403, "Forbidden", "FORBIDDEN"));
    await colleagueChangeArrives();
    expect(screen.getByText("The diary could not load.")).toBeDefined();
    expect(screen.queryByText("Fiona MacLeod")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The Day view reads one day, and the next day ahead. A booking dragged across
// midnight is judged against the next morning's bookings in that room too.
// ---------------------------------------------------------------------------

describe("DiaryBoardPage — a booking dragged past midnight meets the next morning's", () => {
  const EVENING_ID = "00000000-0000-4000-8000-0000000000d1";
  const LATE_ID = "00000000-0000-4000-8000-0000000000d2";

  // The board writes the year beside a day that is not in this year. These
  // evenings are in 2026, so they are read in 2026, whatever year it is.
  beforeEach(() => pinDate("2026-09-16T10:00:00.000Z"));

  function booking(id: string, title: string, kind: "ink" | "hold", startsAt: string, endsAt: string): CalendarBookingEntry {
    const model = fixture().entries.find((entry) => entry.id === (kind === "ink" ? INK_ID : HOLD_ID));
    if (model?.entryType !== "booking") throw new Error("fixture changed");
    return { ...model, id, title, spaceId: GRAND_HALL, startsAt, endsAt };
  }

  /** Each day's own read: the day shown, and the next morning, which the
   *  board reads ahead. */
  function readsByDay(days: Readonly<Record<string, readonly CalendarEntry[]>>): void {
    const base = fixture();
    getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => Promise.resolve({
      ...base, range: { from, to }, entries: [...(days[from] ?? [])], conflicts: { ...base.conflicts, conflicts: [] },
    }));
  }

  async function dayOnScreen(date: string, title: ReturnType<typeof onBoard>, nextFrom: string): Promise<HTMLElement> {
    render(
      <MemoryRouter initialEntries={[`/diary?view=day&date=${date}`]}>
        <DiaryBoardPage />
      </MemoryRouter>,
    );
    const block = await screen.findByRole("button", { name: title });
    // The next morning's read, ahead, is in.
    await waitFor(() => { expect(getCalendarMock.mock.calls.some((call) => call[1] === nextFrom)).toBe(true); });
    await act(async () => { await Promise.resolve(); });
    return block;
  }

  it("says a provisional evening moved to 19:00 to 02:00 lands under a confirmed booking at 00:30 the next morning", async () => {
    // Saturday 19 December 2026, GMT.
    readsByDay({
      "2026-12-19T00:00:00.000Z": [booking(EVENING_ID, "Christmas dinner", "hold", "2026-12-19T17:00:00.000Z", "2026-12-20T00:00:00.000Z")],
      "2026-12-20T00:00:00.000Z": [booking(LATE_ID, "Late party", "ink", "2026-12-20T00:30:00.000Z", "2026-12-20T03:30:00.000Z")],
    });
    const block = await dayOnScreen("2026-12-19", onBoard(/^Christmas dinner\b/u, /Provisional/u), "2026-12-20T00:00:00.000Z");

    fireEvent.keyDown(block, { key: " " });
    // Two hours later, a quarter at a time: 19:00 to 02:00.
    for (let quarter = 0; quarter < 8; quarter += 1) fireEvent.keyDown(block, { key: "ArrowRight" });
    expect(screen.getByText('Lands under "Late party" — a provisional hold here cannot be confirmed while that booking stands.')).toBeDefined();
    expect(screen.getByText(/^Christmas dinner, Grand Hall, Sat 19 Dec 19:00 to Sun 20 Dec 02:00\. Lands under "Late party"/u)).toBeDefined();
  });

  it.each([["Move it", 1], ["Keep it where it is", 0]] as const)(
    "asks about a confirmed booking's move by its name, room, day and hours, and gives focus back to it after \"%s\"", async (answer, sent) => {
      readsByDay({ "2026-12-19T00:00:00.000Z": [booking(EVENING_ID, "Christmas dinner", "ink", "2026-12-19T17:00:00.000Z", "2026-12-19T22:00:00.000Z")] });
      updateBookingAsSeenMock.mockReset().mockResolvedValue({});
      const block = await dayOnScreen("2026-12-19", onBoard(/^Christmas dinner\b/u, /Confirmed/u), "2026-12-20T00:00:00.000Z");
      act(() => { block.focus(); });

      fireEvent.keyDown(block, { key: " " });
      for (let quarter = 0; quarter < 4; quarter += 1) fireEvent.keyDown(block, { key: "ArrowRight" });
      fireEvent.keyDown(block, { key: "Enter" });
      const question = screen.getByRole("alertdialog", { name: "Move Christmas dinner?" });
      expect(Array.from(question.querySelectorAll("dl > div"), (line) => line.textContent)).toEqual([
        "FromGrand Hall, Sat 19 Dec, 17:00 to 22:00", "ToGrand Hall, Sat 19 Dec, 18:00 to 23:00",
      ]);
      expect(updateBookingAsSeenMock).not.toHaveBeenCalled();
      const button = within(question).getByRole("button", { name: answer });
      act(() => { button.focus(); });
      fireEvent.click(button);
      expect(screen.queryByRole("alertdialog")).toBeNull();
      await waitFor(() => { expect(document.activeElement?.id).toBe(`diary-block-${EVENING_ID}`); });
      expect(updateBookingAsSeenMock).toHaveBeenCalledTimes(sent);
    });

  it("goes by the day shown when it holds the next morning's booking cancelled and the next day's read still holds it", async () => {
    // The late party, 23:30 to 03:00, crosses midnight, so both days' reads
    // hold it: the day shown, read last, has it cancelled.
    const late = booking(LATE_ID, "Late party", "ink", "2026-12-19T23:30:00.000Z", "2026-12-20T03:00:00.000Z");
    readsByDay({
      "2026-12-19T00:00:00.000Z": [
        booking(EVENING_ID, "Christmas dinner", "hold", "2026-12-19T17:00:00.000Z", "2026-12-20T00:00:00.000Z"),
        { ...late, status: "cancelled" },
      ],
      "2026-12-20T00:00:00.000Z": [late],
    });
    const block = await dayOnScreen("2026-12-19", onBoard(/^Christmas dinner\b/u, /Provisional/u), "2026-12-20T00:00:00.000Z");
    // As the board opens, released and cancelled bookings are not drawn: the
    // day shown still speaks for the one it holds cancelled.
    expect(screen.queryByRole("button", { name: onBoard(/^Late party\b/u) })).toBeNull();

    fireEvent.keyDown(block, { key: " " });
    for (let quarter = 0; quarter < 8; quarter += 1) fireEvent.keyDown(block, { key: "ArrowRight" });
    expect(screen.getByText(/^Christmas dinner, Grand Hall, Sat 19 Dec 19:00 to Sun 20 Dec 02:00\./u)).toBeDefined();
    expect(screen.queryByText(/Lands under "Late party"/u)).toBeNull();
  });

  it("refuses a confirmed evening moved to 19:00 to 02:00 over a confirmed booking at 00:30, on the night the clocks go back", async () => {
    // Saturday 24 October 2026: 19:00 BST is 18:00Z, and the clocks go back at
    // 02:00 BST, so 02:00 is 02:00Z and the evening is eight hours long. The
    // late party, 00:30 BST to 03:00 GMT, begins after the shown day's last
    // instant (23:00Z), so only the next day's read holds it.
    readsByDay({
      "2026-10-23T23:00:00.000Z": [booking(EVENING_ID, "Harvest ball", "ink", "2026-10-24T14:00:00.000Z", "2026-10-24T22:00:00.000Z")],
      "2026-10-24T23:00:00.000Z": [booking(LATE_ID, "Late party", "ink", "2026-10-24T23:30:00.000Z", "2026-10-25T03:00:00.000Z")],
    });
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    const block = await dayOnScreen("2026-10-24", onBoard(/^Harvest ball\b/u, /Confirmed/u), "2026-10-24T23:00:00.000Z");

    fireEvent.keyDown(block, { key: " " });
    // Four hours later: 18:00Z to 02:00Z, 19:00 BST to 02:00 GMT.
    for (let quarter = 0; quarter < 16; quarter += 1) fireEvent.keyDown(block, { key: "ArrowRight" });
    expect(screen.getByText('Overlaps "Late party" — two confirmed bookings cannot share a room.')).toBeDefined();
    expect(screen.getByText(/^Harvest ball, Grand Hall, Sat 24 Oct 19:00 to Sun 25 Oct 02:00\. Overlaps "Late party"/u)).toBeDefined();
    fireEvent.keyDown(block, { key: " " });
    expect(await screen.findByText("That placement is blocked — the block returned to its slot.")).toBeDefined();
    expect(updateBookingAsSeenMock).not.toHaveBeenCalled();
  });
});

// A colleague releases, cancels or moves away the very booking someone here is
// carrying, or has been asked about. Its block goes, and with it whatever
// would have heard it let go.
describe("DiaryBoardPage — a booking that leaves the board while it is being moved", () => {
  const without = (id: string): CalendarResponse => {
    const read = fixture();
    return { ...read, entries: read.entries.filter((entry) => entry.id !== id), conflicts: { ...read.conflicts, conflicts: [] } };
  };
  const GONE = "MacLeod wedding is no longer on the board, so it was not moved.";
  async function lifted(title: ReturnType<typeof onBoard>): Promise<HTMLElement> {
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    const block = await screen.findByRole("button", { name: title });
    act(() => { block.focus(); });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    return block;
  }

  it("says that one being carried is no longer there, moves nothing, and lets the next one be carried", async () => {
    await lifted(onBoard(/^MacLeod wedding\b/u, /Provisional/u));
    getCalendarMock.mockResolvedValue(without(HOLD_ID));
    await colleagueChangeArrives();
    expect(await screen.findByText(GONE)).toBeDefined();
    expect(document.querySelector(".diary-ghost")).toBeNull();
    expect(screen.queryByText(/^MacLeod wedding, .* Arrow keys move/u)).toBeNull();
    // The keyboard was on the block that went, and is not left nowhere.
    await waitFor(() => { expect(document.activeElement).toBe(screen.getByRole("button", { name: "New booking" })); });
    const other = screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u, /Confirmed/u) });
    fireEvent.keyDown(other, { key: " " });
    expect(screen.getByText(/^Chamber dinner, .* Arrow keys move/u)).toBeDefined();
    expect(updateBookingAsSeenMock).not.toHaveBeenCalled();
  });

  // Where ended bookings are shown it is drawn still, as a record: its block
  // hears a press and nothing else from then on.
  it("says that one being carried has ended where ended bookings are shown, and lets the next one be carried", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValue({});
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    fireEvent.click(screen.getByRole("button", { name: "View" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show released & cancelled" }));
    const block = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    act(() => { block.focus(); });
    fireEvent.keyDown(block, { key: " " });
    fireEvent.keyDown(block, { key: "ArrowRight" });
    expect(document.querySelector(".diary-ghost")).not.toBeNull();
    const read = fixture();
    getCalendarMock.mockResolvedValue({
      ...read, conflicts: { ...read.conflicts, conflicts: [] },
      entries: read.entries.map((entry) => (entry.id === HOLD_ID ? { ...entry, status: "released", state: "released" } : entry)),
    });
    await colleagueChangeArrives();
    expect(await screen.findByText("MacLeod wedding has ended since, so it was not moved.")).toBeDefined();
    expect(document.querySelector(".diary-ghost")).toBeNull();
    expect(screen.queryByText(/^MacLeod wedding, .* Arrow keys move/u)).toBeNull();
    // It is on the board still, and the keyboard with it.
    expect(document.activeElement).toBe(screen.getByRole("button", { name: onBoard(/^MacLeod wedding\b/u) }));
    const other = screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u, /Confirmed/u) });
    fireEvent.keyDown(other, { key: " " });
    expect(screen.getByText(/^Chamber dinner, .* Arrow keys move/u)).toBeDefined();
    expect(updateBookingAsSeenMock).not.toHaveBeenCalled();
  });

  it("takes the question about one away, says it, and moves nothing", async () => {
    const block = await lifted(onBoard(/^Chamber dinner\b/u, /Confirmed/u));
    fireEvent.keyDown(block, { key: "Enter" });
    expect(screen.getByRole("alertdialog", { name: "Move Chamber dinner?" })).toBeDefined();
    getCalendarMock.mockResolvedValue(without(INK_ID));
    await colleagueChangeArrives();
    expect(await screen.findByText("Chamber dinner is no longer on the board, so it was not moved.")).toBeDefined();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(updateBookingAsSeenMock).not.toHaveBeenCalled();
  });

  it.each([
    ["other dates are shown", () => {
      getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => Promise.resolve({ ...fixture(), range: { from, to }, entries: [] }));
      fireEvent.click(screen.getByRole("button", { name: "Later" }));
    }],
    ["the board is another venue's", () => {
      getCalendarMock.mockResolvedValue({ ...fixture(), venueId: OTHER_VENUE, entries: [] });
      act(() => {
        const current = useAuthStore.getState().user;
        if (current !== null) useAuthStore.setState({ user: { ...current, venueId: OTHER_VENUE } });
      });
    }],
  ])("says nothing of it when %s: the board went, not the booking", async (_what, leave) => {
    await lifted(onBoard(/^MacLeod wedding\b/u, /Provisional/u));
    leave();
    expect(await screen.findByText("No bookings in this range.")).toBeDefined();
    expect(document.querySelector(".diary-ghost")).toBeNull();
    expect(screen.queryByText(/no longer on the board/u)).toBeNull();
  });
});

describe("DiaryBoardPage — a live change is read once, and quietly", () => {
  const readsOfThisWeek = (): number => getCalendarMock.mock.calls.filter((call) => call[1] === THIS_WEEK).length;
  const pause = async (ms: number): Promise<void> => { await act(async () => { await new Promise((resolve) => { setTimeout(resolve, ms); }); }); };

  // Releasing a 1st option moves every hold behind it, and each comes as a
  // change of its own.
  it("reads the board and the tray once for changes that come together", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    const before = readsOfThisWeek();
    // Each on its own, as they come: given together they are one drawing of the page.
    for (let change = 0; change < 6; change += 1) await act(async () => { void liveState.onChange?.("changed"); await Promise.resolve(); });
    await waitFor(() => { expect(readsOfThisWeek()).toBe(before + 1); }, { timeout: 3_000 });
    await pause(600);
    expect(readsOfThisWeek()).toBe(before + 1);
    expect(listEnquiriesMock).toHaveBeenCalledTimes(2);
  });

  it("does not read again for the person's own save coming back as a change, once the board has read for it", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    const before = readsOfThisWeek();
    act(() => { void liveState.onChange?.("changed"); });
    pressInViewMenu("Refresh");
    await pause(600);
    expect(readsOfThisWeek()).toBe(before + 1);
    expect(listEnquiriesMock).toHaveBeenCalledTimes(2);
  });

  it("keeps the slips where they are while the tray is read for a change, with no line above them, then shows the new list", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    let answer: (rows: unknown[]) => void = () => undefined;
    listEnquiriesMock.mockReturnValue(new Promise<unknown[]>((resolve) => { answer = resolve; }));
    await colleagueChangeArrives();
    expect(listEnquiriesMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Loading open enquiries…")).toBeNull();
    expect(trayEnquiryNames()).toEqual(["Fiona MacLeod"]);
    await act(async () => { answer([trayEnquiry(7, "submitted")]); await Promise.resolve(); });
    expect(trayEnquiryNames()).toEqual(["Enquiry 7"]);
  });

  it("still says so when that quiet read fails, and keeps the list it had", async () => {
    getCalendarMock.mockImplementation(() => Promise.resolve(fixture()));
    renderPage();
    await screen.findByText("Fiona MacLeod");
    listEnquiriesMock.mockRejectedValue(new Error("Offline"));
    await colleagueChangeArrives();
    expect(await screen.findByText(/Enquiries could not be refreshed/u)).toBeTruthy();
    expect(trayEnquiryNames()).toEqual(["Fiona MacLeod"]);
  });
});

describe("DiaryBoardPage — goes by the server's clock", () => {
  /** The days the board marks as today, as their buttons name them. */
  const markedToday = (): string[] => [...document.querySelectorAll<HTMLElement>(".diary-overview-day.is-today")].map((day) => nameOf(day));

  it("opens on the server's week when this computer's date is wrong, and Today goes to it", async () => {
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      // The server says it is Friday of the week after.
      observeServerNow(Date.parse("2026-09-25T10:00:00.000Z"));
      render(<MemoryRouter initialEntries={["/diary"]}><DiaryBoardPage /></MemoryRouter>);
      await waitFor(() => { expect(getCalendarMock).toHaveBeenCalled(); });
      expect(getCalendarMock.mock.calls[0]?.[1]).toBe(NEXT_WEEK);
      // The week before, where this computer's own today is, then back.
      fireEvent.click(screen.getByRole("button", { name: "Earlier" }));
      await waitFor(() => { expect(screen.getByRole("button", { name: /^Wed 16 /u })).toBeTruthy(); });
      expect(markedToday()).toEqual([]);
      fireEvent.click(screen.getByRole("button", { name: "Today" }));
      await waitFor(() => { expect(markedToday()).toEqual([expect.stringMatching(/^Fri 25 .*Today$/u)]); });
    } finally {
      restore();
    }
  });

  it("is put right while it is open, as soon as the server's clock is heard", async () => {
    const restore = pinDate("2026-09-16T10:00:00.000Z");
    try {
      renderPage();
      await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u) });
      expect(markedToday()).toEqual([expect.stringMatching(/^Wed 16 .*Today$/u)]);
      // It is Friday. Nothing is pressed, and a minute's tick is far off.
      act(() => { observeServerNow(Date.parse("2026-09-18T10:00:00.000Z")); });
      expect(markedToday()).toEqual([expect.stringMatching(/^Fri 18 .*Today$/u)]);
    } finally {
      restore();
    }
  });
});

describe("DiaryBoardPage — says how it stands with the live channel", () => {
  it("is connecting until it has once been live, and reconnecting after a drop", async () => {
    liveState.connected = false;
    const view = renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.getByText("Connecting…").querySelector("[data-activity-indicator]")
      ?? screen.getByText("Connecting…").closest(".diary-live")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    expect(screen.queryByText("Reconnecting…")).toBeNull();
    view.unmount();
    liveState.dropped = true;
    renderPage();
    await screen.findByText("Grand Hall");
    expect(screen.getByText("Reconnecting…")).toBeTruthy();
    expect(screen.queryByText("Connecting…")).toBeNull();
  });

  it("asks for the venue's window only for those the server lets read it", async () => {
    renderPage();
    await screen.findByText("Grand Hall");
    expect(getOperatingSettingsMock).toHaveBeenCalledTimes(1);
    expect(getOperatingSettingsMock).toHaveBeenCalledWith(VENUE);
    cleanup();
    getOperatingSettingsMock.mockClear();
    setUser("sales");
    renderPage();
    await screen.findByText("Grand Hall");
    expect(getOperatingSettingsMock).not.toHaveBeenCalled();
  });
});

describe("DiaryBoardPage — a conflict leads to what is in conflict", () => {
  const PHASE_ID = "00000000-0000-4000-8000-0000000000d1";
  const OTHER_PHASE = "00000000-0000-4000-8000-0000000000d2";

  function inConflict(entryIds: readonly [string, string], phases: readonly string[]): CalendarResponse {
    const base = fixture();
    return {
      ...base,
      entries: [...base.entries, ...phases.map((id): CalendarEntry => ({
        entryType: "phase", id, spaceId: SALOON, eventId: "00000000-0000-4000-8000-0000000000e9", eventName: "Fraser wedding",
        name: "Drinks reception", startsAt: "2026-09-18T15:00:00.000Z", endsAt: "2026-09-18T17:00:00.000Z", sortOrder: 0,
      }))],
      conflicts: { ...base.conflicts, conflicts: [{ id: "one", type: "hold_overlap", severity: "warning", spaceId: SALOON, entryIds: [...entryIds], explanation: "Two things want the Saloon." }] },
    };
  }

  it.each(["overview", "timeline"])("brings a phase into view and focuses it, on the %s", async (view) => {
    getCalendarMock.mockResolvedValue(inConflict([PHASE_ID, OTHER_PHASE], [PHASE_ID]));
    renderPage();
    if (view === "timeline") fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
    fireEvent.click(await screen.findByRole("button", { name: "Two things want the Saloon." }));
    expect(document.activeElement?.getAttribute("data-diary-phase")).toBe(PHASE_ID);
  });

  it("goes to the second of the two when the board shows only that one", async () => {
    getCalendarMock.mockResolvedValue(inConflict([PHASE_ID, HOLD_ID], []));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Two things want the Saloon." }));
    expect(document.activeElement?.id).toBe(`diary-block-${HOLD_ID}`);
  });

  it("goes to the room when the board shows neither", async () => {
    getCalendarMock.mockResolvedValue(inConflict([PHASE_ID, OTHER_PHASE], []));
    renderPage();
    const line = await screen.findByRole("button", { name: "Two things want the Saloon." });
    const seen: (string | null)[] = [];
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function record(this: Element) {
      seen.push(this.getAttribute("data-diary-room") ?? this.getAttribute("data-diary-lane"));
    });
    fireEvent.click(line);
    scroll.mockRestore();
    expect(seen).toEqual([SALOON]);
  });
});

describe("DiaryBoardPage — what an enquiry without a date is held for", () => {
  it("opens with no times of its own, and holds nothing until they are given", async () => {
    listEnquiriesMock.mockResolvedValue([trayEnquiry(3, "submitted")]);
    renderPage();
    (await screen.findByRole("button", { name: "Hold a date…" })).click();
    const drawer = await screen.findByRole("dialog", { name: "Hold a date for this enquiry" });
    const starts = within(drawer).getByLabelText<HTMLInputElement>("Starts");
    const ends = within(drawer).getByLabelText<HTMLInputElement>("Ends");
    expect([starts.value, ends.value]).toEqual(["", ""]);
    fireEvent.submit(drawer.querySelector("form") as HTMLFormElement);
    await waitFor(() => { expect([starts, ends].map((field) => field.getAttribute("aria-invalid"))).toEqual(["true", "true"]); });
    expect(convertEnquiryMock).not.toHaveBeenCalled();
  });
});

describe("DiaryBoardPage — focus after a save", () => {
  it("goes to the booking that was saved, not to the top of the page", async () => {
    updateBookingAsSeenMock.mockReset().mockResolvedValue(macleodSavedAs("MacLeod ceilidh"));
    renderPage();
    const opener = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Provisional/u) });
    opener.focus();
    fireEvent.keyDown(opener, { key: "Enter" });
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved MacLeod ceilidh.");
    await waitFor(() => { expect(document.activeElement?.id).toBe(`diary-block-${HOLD_ID}`); });
  });

  // Opened from the decisions due, the way back would be the list's own row.
  it("goes to the booking on the board, wherever its drawer was opened from", async () => {
    const macleod = fixture().entries.find((entry) => entry.id === HOLD_ID);
    if (macleod?.entryType !== "booking") throw new Error("fixture changed");
    getCalendarMock.mockResolvedValue({
      ...fixture(),
      decisionsDue: { holds: [{ ...macleod, decisionAt: "2026-09-15T12:00:00.000Z", ownerName: null }], total: 1 },
    });
    updateBookingAsSeenMock.mockReset().mockResolvedValue(macleodSavedAs("MacLeod ceilidh"));
    renderPage();
    const due = await screen.findByRole("region", { name: /Decisions due/ });
    const row = within(due).getByRole("button", { name: /MacLeod wedding/ });
    row.focus();
    fireEvent.click(row);
    fireEvent.change(await screen.findByDisplayValue("MacLeod wedding"), { target: { value: "MacLeod ceilidh" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Saved MacLeod ceilidh.");
    await waitFor(() => { expect(document.activeElement?.id).toBe(`diary-block-${HOLD_ID}`); });
  });
});

// ---------------------------------------------------------------------------
// Confirming by the venue's rule (T-1116): a notice and the first screen lead to
// one booking or to the list of those that are ready, and the board says which
// they are in words. A venue with no rule sees none of it.
// ---------------------------------------------------------------------------
describe("DiaryBoardPage — bookings that are ready to confirm", () => {
  function LocationProbe(): ReactElement {
    return <output data-testid="diary-location">{useLocation().search}</output>;
  }

  function renderAt(address: string): void {
    render(
      <MemoryRouter initialEntries={[address]}>
        <DiaryBoardPage />
        <LocationProbe />
      </MemoryRouter>,
    );
  }

  function macleod(): CalendarBookingEntry {
    const found = fixture().entries.find((entry) => entry.id === HOLD_ID);
    if (found?.entryType !== "booking") throw new Error("fixture changed");
    return found;
  }

  function withReady(bookings: CalendarBookingEntry[], total = bookings.length): CalendarResponse {
    return { ...fixture(), readyToConfirm: { bookings, total } };
  }

  it("opens the booking a notice names on its day, with nothing answering for the day, and forgets the link", async () => {
    renderAt(`/diary?goto=2026-09-18&booking=${HOLD_ID}`);
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    expect(within(drawer).getByRole("heading", { level: 3, name: "MacLeod wedding" })).toBeDefined();
    expect(screen.queryByRole("textbox", { name: "Go to date" })).toBeNull();
    expect(screen.getByTestId("diary-location").textContent).toBe("?view=week&date=2026-09-18");
    expect(getBookingMock).not.toHaveBeenCalled();
  });

  it("follows a booking that has moved to another week since the notice was written", async () => {
    getBookingMock.mockResolvedValueOnce(macleodSavedAs("MacLeod wedding"));
    // The week the notice names holds nothing of it any more.
    getCalendarMock.mockImplementation((_venue: string, from: string) => Promise.resolve(from === THIS_WEEK ? fixture()
      : { ...fixture(), entries: [], range: { from, to: from } }));
    renderAt(`/diary?goto=2026-10-14&booking=${HOLD_ID}`);
    const drawer = await screen.findByRole("dialog", { name: "Booking details" });
    expect(within(drawer).getByRole("heading", { level: 3, name: "MacLeod wedding" })).toBeDefined();
    expect(getBookingMock.mock.calls).toHaveLength(1);
    expect(screen.getByTestId("diary-location").textContent).toBe("?view=week&date=2026-09-18");
  });

  it("says so when the booking is not this venue's, is not found, or cannot be read, and opens none", async () => {
    const elsewhere = "00000000-0000-4000-8000-0000000000c9";
    const cases: readonly [() => void, string, boolean][] = [
      [() => { getBookingMock.mockResolvedValueOnce({ ...macleodSavedAs("Another client's dinner"), id: elsewhere, venueId: OTHER_VENUE }); }, "That booking is at another venue.", false],
      [() => { getBookingMock.mockRejectedValueOnce(new ApiError(404, "Booking not found", "BOOKING_NOT_FOUND")); }, "That booking could not be found.", false],
      [() => undefined, "The booking could not be read, so it was not opened.", true],
    ];
    for (const [arrange, said, again] of cases) {
      arrange();
      renderAt(`/diary?goto=2026-09-18&booking=${elsewhere}`);
      const notice = await screen.findByText(said);
      expect(within(notice).queryByRole("button", { name: "Try again" }) !== null).toBe(again);
      expect(screen.queryByRole("dialog", { name: "Booking details" })).toBeNull();
      expect(screen.queryByText("Another client's dinner")).toBeNull();
      cleanup();
    }
  });

  it("lists them beside the board, the first screen's link lands on the list, and each opens its booking", async () => {
    getCalendarMock.mockResolvedValue(withReady([macleod()], 3));
    renderAt("/diary?ready=1");
    const panel = await screen.findByRole("region", { name: "Ready to confirm" });
    await waitFor(() => { expect(document.activeElement).toBe(panel); });
    // The router lets go of the address in a transition of its own, after the list has the focus.
    await waitFor(() => { expect(screen.getByTestId("diary-location").textContent).toBe(""); });
    expect(panel.textContent).toMatch(/Grand Hall · Fri 18 Sept?/u);
    expect(panel.textContent).toContain("Showing the 1 soonest of 3.");
    fireEvent.click(within(panel).getByRole("button", { name: /MacLeod wedding/u }));
    expect(await screen.findByRole("dialog", { name: "Booking details" })).toBeDefined();
  });

  it("says on the board that a hold is ready, in words, and nothing of it once it is confirmed or with no rule", async () => {
    getCalendarMock.mockResolvedValue(withReady([macleod()]));
    const first = renderPage();
    const card = await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b.*Ready to confirm/u) });
    expect(within(card).getByText("Ready to confirm")).toBeDefined();
    expect(screen.getByRole("button", { name: onBoard(/^Chamber dinner\b/u) }).textContent).not.toContain("Ready to confirm");
    first.unmount();

    // The list is from a moment before the booking was confirmed.
    getCalendarMock.mockResolvedValue({ ...withReady([macleod()]),
      entries: fixture().entries.map((entry) => (entry.id === HOLD_ID && entry.entryType === "booking" ? { ...entry, kind: "ink" as const, state: "ink" as const, rank: null } : entry)) });
    const second = renderPage();
    expect((await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u, /Confirmed/u) })).textContent).not.toContain("Ready to confirm");
    second.unmount();

    getCalendarMock.mockResolvedValue(fixture());
    renderPage();
    expect((await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u) })).textContent).not.toContain("Ready to confirm");
    expect(screen.queryByRole("region", { name: "Ready to confirm" })).toBeNull();
  });

  it("shows no empty list where a venue has a rule and nothing is ready, unless it was asked for", async () => {
    getCalendarMock.mockResolvedValue(withReady([]));
    const first = renderPage();
    await screen.findByRole("button", { name: onBoard(/^MacLeod wedding\b/u) });
    expect(screen.queryByRole("region", { name: "Ready to confirm" })).toBeNull();
    first.unmount();
    renderAt("/diary?ready=1");
    expect(within(await screen.findByRole("region", { name: "Ready to confirm" })).getByText("No booking is ready to confirm now.")).toBeDefined();
  });
});

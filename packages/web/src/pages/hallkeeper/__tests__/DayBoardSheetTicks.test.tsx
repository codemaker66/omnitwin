import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse } from "@omnitwin/types";
import { DayBoardPage } from "../DayBoardPage.js";
import { msToWallInput, wallInputToMs } from "../../diary/lib/board-time.js";
import { enqueueProgress, listPendingProgress } from "../../../lib/progress-sync-queue.js";
import { emptyDeviceStores } from "../../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../../test/floor-people.js";
import { LAYOUT, LECTERN, openSheetHall, TABLE, type SheetHall } from "../../../test/sheet-hall.js";

// ---------------------------------------------------------------------------
// A setup sheet's checks go out from the Day Board too, and the board's line
// for that sheet follows them.
//
// Elaine checks a room off with no connection, leaves the sheet and stands at
// the board. The board goes through the real queue on a stand-in device, and
// the checks are kept as the API keeps them (test/sheet-hall.ts).
// ---------------------------------------------------------------------------

vi.mock("../../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../../api/client.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/client.js")>(), getAuthToken: vi.fn().mockResolvedValue(null),
}));

const api = vi.hoisted(() => ({ calendar: vi.fn(), summary: vi.fn() }));
vi.mock("../../../api/diary.js", () => ({ getCalendar: api.calendar }));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: api.summary }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ id: "venue", name: "Trades Hall" }) }));
vi.mock("../../../api/operating-settings.js", async (importOriginal) => ({
  ...await importOriginal<object>(), getOperatingSettings: () => Promise.resolve(null),
}));
vi.mock("../../../lib/event-linked-layouts.js", () => ({
  resolveEventLinkedLayouts: () => Promise.resolve({
    eventName: "Chamber dinner", roomName: "Grand Hall", unavailableCount: 0,
    layouts: [{ configurationId: "00000000-0000-4000-8000-00000000000a", name: "Banquet 120", spaceName: "Grand Hall" }],
  }),
}));
vi.mock("../../diary/hooks/useDiaryLive.js", () => ({ useDiaryLive: () => ({ connected: true, presence: [] }) }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
// Nothing changed, nobody is due, nothing to check and nobody on setup.
vi.mock("../../../api/notifications.js", async (importOriginal) => ({
  ...await importOriginal<object>(), listNotifications: () => Promise.resolve([]), getUnreadNotificationCount: () => Promise.resolve(0),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
// No tight gangway waits for a decision.
vi.mock("../../../api/gangways-on-the-floor.js", () => ({ getGangwaysWaiting: () => Promise.resolve({ layouts: [], total: 0 }) }));
vi.mock("../../../api/plan-changes.js", async (importOriginal) => ({
  ...await importOriginal<object>(), getAwaitingAcknowledgement: () => Promise.resolve([]),
}));
vi.mock("../../../api/supplier-arrivals.js", async (importOriginal) => ({
  ...await importOriginal<object>(),
  listSupplierArrivals: () => Promise.resolve([]), listBookingSupplierArrivals: () => Promise.resolve({ booking: null, arrivals: [] }),
}));
vi.mock("../../../api/building-checks.js", async (importOriginal) => ({
  ...await importOriginal<object>(), getBuildingChecks: (_venueId: string, day: string) => Promise.resolve({ day, opening: [], lockup: [] }),
}));
vi.mock("../../../api/rota.js", () => ({
  getRotaFloorWeek: (venueId: string, start: string | null) => Promise.resolve({
    venueId, timeZone: "Europe/London", weekStart: start ?? "", from: new Date().toISOString(), to: new Date().toISOString(), access: "read",
    people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
  }),
}));
vi.mock("../../../api/observations.js", async (importOriginal) => ({
  ...await importOriginal<object>(), listVenueObservations: () => Promise.resolve([]),
}));
vi.mock("../../../lib/requests-live.js", () => ({ subscribeRequestsLive: () => () => undefined, listensForFloorRequests: () => true }));

const GRAND_HALL = "00000000-0000-4000-8000-0000000000a1";
const EVENT = "00000000-0000-4000-8000-0000000000c1";
const MINUTE = 60_000;
const ago = (minutes: number): string => new Date(Date.now() - minutes * MINUTE).toISOString();

/** Today, with one dinner of an event that has a layout. */
function today(): CalendarResponse {
  return {
    venueId: ELAINE.venueId,
    range: { from: ago(12 * 60), to: ago(-12 * 60) },
    rooms: [{ id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [{
      entryType: "booking", id: "00000000-0000-4000-8000-0000000000b1", spaceId: GRAND_HALL, kind: "ink", status: "active", state: "ink",
      title: "Chamber dinner", eventType: "dinner", startsAt: ago(30), endsAt: ago(-90), rank: null, jointFlag: false, decisionAt: null,
      ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: EVENT, seriesId: null,
    } as CalendarResponse["entries"][number]],
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
  };
}

/** The hall with the dinner going ahead, and the board's line counted from its checks. */
function openHall(): SheetHall {
  const hall = openSheetHall();
  hall.going = [EVENT];
  api.summary.mockImplementation(() => Promise.resolve({
    configId: LAYOUT, readyBy: null, eventStart: null, total: 2,
    checked: [TABLE, LECTERN].filter((rowKey) => hall.held(rowKey, EVENT) !== undefined).length,
  }));
  return hall;
}

async function openBoard(): Promise<void> {
  render(<MemoryRouter initialEntries={["/hallkeeper/today"]}><DayBoardPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole("button", { name: /^Chamber dinner,/u }));
}

const settle = (): Promise<void> => act(async () => { await new Promise((resolve) => { setTimeout(resolve, 60); }); });
const waiting = async (): Promise<readonly string[]> => (await listPendingProgress()).map((op) => op.rowKey);
const keep = (rowKey: string, person = ELAINE, minutes = 5): Promise<unknown> =>
  enqueueProgress(LAYOUT, rowKey, true, EVENT, workOf(person), { tappedAt: ago(minutes), quantity: 1 });

beforeEach(() => {
  // 14:00 on the venue's clock, so no case crosses midnight onto another day.
  const day = msToWallInput(Date.now(), "Europe/London").slice(0, 10);
  vi.useFakeTimers({ toFake: ["Date"], now: wallInputToMs(`${day}T14:00`, "Europe/London") ?? Date.now() });
  api.calendar.mockReset().mockImplementation(() => Promise.resolve(today()));
  api.summary.mockReset();
  signIn(ELAINE);
});

afterEach(async () => {
  cleanup();
  signIn(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  await emptyDeviceStores();
});

describe("the Day Board with checks waiting for a setup sheet", () => {
  it("sends them when the connection is back, and its count follows without waiting for the next minute", async () => {
    const hall = openHall();
    hall.check(LECTERN, "Graham", { event: EVENT });
    hall.down = true;
    await keep(TABLE);
    await openBoard();
    expect(await screen.findByText("Ready by not set · 1 of 2 checked")).toBeTruthy();
    await settle();
    expect(await waiting()).toEqual([TABLE]);

    hall.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByText("Ready by not set · All 2 checked")).toBeTruthy();
    expect(hall.held(TABLE, EVENT)).toMatchObject({ by: "Elaine", quantity: 1 });
    expect(await waiting()).toEqual([]);
  });

  it("sends them as it opens, and leaves a colleague's until they sign in", async () => {
    const hall = openHall();
    await keep(TABLE);
    await keep(LECTERN, GRAHAM);
    await openBoard();
    await waitFor(() => { expect(hall.held(TABLE, EVENT)).toMatchObject({ by: "Elaine" }); });
    await settle();
    expect(await waiting()).toEqual([LECTERN]);
    expect(hall.held(LECTERN, EVENT)).toBeUndefined();

    signIn(GRAHAM);
    await waitFor(() => { expect(hall.held(LECTERN, EVENT)).toMatchObject({ by: "Graham" }); });
  });

  it("leaves one from another day for its own sheet to ask about, and does not go on trying it", async () => {
    const hall = openHall();
    await keep(TABLE, ELAINE, 26 * 60);
    await openBoard();
    await waitFor(() => { expect(hall.requests.length).toBeGreaterThan(0); });
    await settle();
    const asked = hall.requests.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(hall.requests).toHaveLength(asked);
    expect(hall.writes()).toEqual([]);
    expect(await waiting()).toEqual([TABLE]);
  });
});

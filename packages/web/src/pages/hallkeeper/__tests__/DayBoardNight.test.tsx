import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, Night, VenueRequest } from "@omnitwin/types";
import { SLOT_REQUESTS_UNAVAILABLE, SlotRequestsContext, type ReplayNotice } from "../../../components/requests/requests-context.js";
import { DayBoardPage } from "../DayBoardPage.js";
import { forgetBoundaryHours } from "../lib/boundary-hours.js";
import { __resetClockForTests, observeServerNow } from "../../../lib/clock-offset.js";
import { nightStore } from "../../../lib/night-kept.js";
import { forgetUnsentWords } from "../../../lib/unsent-words.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ELAINE, GRAHAM, signIn } from "../../../test/floor-people.js";
import { dinner, DINNER, drinks, GRAND_HALL, SALOON, SATURDAY } from "../../../test/night-board.js";
import { keepClose } from "../../../test/night-rows.js";
import { nightVenue, type NightVenue } from "../../../test/night-venue.js";
import { chair, CLOSE, door, wine } from "../../../test/office-night.js";

// ---------------------------------------------------------------------------
// Closing the night on the Day Board itself: where its line stands and for
// whom, one thing open at a time, and what becomes of an open night when the
// board's day rolls over. A Saturday in June at a venue whose board day runs to
// 04:00. What happens inside the panel is night/__tests__/NightClose.test.tsx.
// ---------------------------------------------------------------------------

const page = vi.hoisted((): {
  venue: NightVenue | null;
  read: (day: string) => Promise<Night>;
  hours: () => Promise<{ readonly dayBoundaryHour: number }>;
  /** When the day's bookings come. */
  day: Promise<void>;
  /** Whether the board has asked for the panel's code ahead, as it was last drawn. */
  ahead: boolean;
} => ({
  venue: null, read: () => Promise.reject(new Error("No night in this case.")), hours: () => Promise.resolve({ dayBoundaryHour: 4 }), day: Promise.resolve(), ahead: false,
}));
vi.mock("../night/night-panel-code.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../night/night-panel-code.js")>();
  return { ...actual, useNightCloseAhead: (wanted: boolean) => { page.ahead = wanted; actual.useNightCloseAhead(wanted); } };
});
vi.mock("../../../api/night-close.js", () => {
  const venue = (): NightVenue => {
    if (page.venue === null) throw new Error("No venue in this case.");
    return page.venue;
  };
  return {
    NIGHT_PHOTO_NOT_STORED: "NIGHT_PHOTO_NOT_STORED",
    getNight: (_venueId: string, day: string) => page.read(day),
    writeNightItem: (...ask: Parameters<NightVenue["sender"]["writeItem"]>) => venue().sender.writeItem(...ask),
    removeNightItem: (...ask: Parameters<NightVenue["sender"]["removeItem"]>) => venue().sender.removeItem(...ask),
    setNightLastGuest: (...ask: Parameters<NightVenue["sender"]["lastGuest"]>) => venue().sender.lastGuest(...ask),
    closeNight: (...ask: Parameters<NightVenue["sender"]["close"]>) => venue().sender.close(...ask),
    reopenNight: (...ask: Parameters<NightVenue["sender"]["reopen"]>) => venue().sender.reopen(...ask),
    uploadNightPhoto: (...ask: Parameters<NightVenue["sender"]["uploadPhoto"]>) => venue().sender.uploadPhoto(...ask),
  };
});

vi.mock("../../../api/diary.js", () => ({ getCalendar: () => page.day.then(calendar) }));
vi.mock("../../diary/hooks/useDiaryLive.js", () => ({ useDiaryLive: () => ({ connected: true, presence: [] }) }));
vi.mock("../../../api/hallkeeper-summary.js", () => ({ getSheetSummary: () => new Promise(() => undefined) }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => page.hours(),
  updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/event-linked-layouts.js", () => ({ resolveEventLinkedLayouts: () => new Promise(() => undefined) }));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: () => Promise.resolve({ id: "venue-1", name: "Trades Hall" }) }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../api/notifications.js", () => ({
  listNotifications: () => Promise.resolve([]),
  getUnreadNotificationCount: () => Promise.resolve(0),
  acknowledgeEventPlanChange: () => Promise.resolve({}),
}));
vi.mock("../../../api/event-day-ops.js", () => ({ getOpenUrgentIssues: () => Promise.resolve([]) }));
vi.mock("../../../api/plan-changes.js", () => ({ getAwaitingAcknowledgement: () => Promise.resolve([]) }));
vi.mock("../../../api/changeover.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/changeover.js")>(),
  getChangeover: () => new Promise(() => undefined),
}));
vi.mock("../../../api/supplier-arrivals.js", () => ({
  listSupplierArrivals: () => Promise.resolve([]),
  listBookingSupplierArrivals: () => Promise.resolve({ booking: null, arrivals: [] }),
  recordSupplierArrivalStep: () => Promise.reject(new Error("not in this test")),
  createSupplierArrival: () => Promise.reject(new Error("not in this test")),
  updateSupplierArrival: () => Promise.reject(new Error("not in this test")),
  removeSupplierArrival: () => Promise.reject(new Error("not in this test")),
  undoSupplierArrivalStep: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../api/building-checks.js", () => ({
  getBuildingChecks: (_venueId: string, day: string) => Promise.resolve({
    day, opening: [], lockup: [{ id: "00000000-0000-4000-8000-0000000000a7", kind: "lockup", label: "Alarm set", retired: false, mark: null }],
  }),
  markBuildingCheck: () => Promise.reject(new Error("not in this test")),
  unmarkBuildingCheck: () => Promise.reject(new Error("not in this test")),
  replaceBuildingChecks: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../api/rota.js", () => ({
  getRotaFloorWeek: (venueId: string, start: string | null) => Promise.resolve({
    venueId, timeZone: "Europe/London", weekStart: start ?? "", from: new Date().toISOString(), to: new Date().toISOString(), access: "read",
    people: [], records: [], unavailability: [], rooms: [], accounts: [], shifts: [],
  }),
}));
vi.mock("../../../api/observations.js", () => ({
  listVenueObservations: () => Promise.resolve([]),
  recordVenueObservation: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../lib/requests-live.js", () => ({ subscribeRequestsLive: () => () => undefined, listensForFloorRequests: () => true }));

function calendar(): CalendarResponse {
  const { startsAt, endsAt, title } = dinner();
  return {
    venueId: ELAINE.venueId,
    range: { from: "2027-06-05T03:00:00.000Z", to: "2027-06-06T03:00:00.000Z" },
    rooms: [
      { id: GRAND_HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
      { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
    ],
    entries: [{
      entryType: "booking", id: DINNER, spaceId: GRAND_HALL, kind: "ink", status: "active", state: "ink", title, eventType: "dinner", startsAt, endsAt,
      rank: null, jointFlag: false, decisionAt: null, ownerUserId: null, nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
    } as CalendarResponse["entries"][number]],
    conflicts: {
      conflicts: [],
      checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." } },
    },
  };
}

const HALF_PAST_SEVEN = "2027-06-05T18:30:00.000Z";
const TWENTY_TO_ONE = "2027-06-05T23:40:00.000Z";
const ONE_TO_FOUR = "2027-06-06T02:59:00.000Z";
const ONE_PAST_FOUR = "2027-06-06T03:01:00.000Z";

/** Somebody in the Grand Hall asks for chairs, for no booking of today. */
const CHAIRS: VenueRequest = {
  id: "00000000-0000-4000-8000-0000000000d5", venueId: ELAINE.venueId, bookingId: null, eventId: null, roomId: GRAND_HALL, roomName: "Grand Hall", kind: "chairs", quantity: 10,
  urgency: "soon", detail: null, requestedByUserId: "00000000-0000-4000-8000-0000000000fe", requestedByName: "Morag", requestedByRole: "hallkeeper",
  audienceRoles: ["admin", "manager", "staff", "hallkeeper"], ownerUserId: null, ownerName: null, state: "sent", outcome: null, outcomeNote: null, escalationDueAt: null,
  escalatedAt: null, acknowledgedAt: null, acceptedAt: null, resolvedAt: null, threadId: null, handoverToUserId: null, handoverToName: null, handedOverAt: null,
  underwayAt: null, reopenedAt: null, createdAt: HALF_PAST_SEVEN, updatedAt: HALF_PAST_SEVEN,
};

/** An urgent one of the Saloon: the board names it at the top, and lists the others after it. */
const URGENT: VenueRequest = { ...CHAIRS, id: "00000000-0000-4000-8000-0000000000d6", roomId: SALOON, roomName: "Saloon", quantity: 2, urgency: "now" };

function board(at: string, path = "/hallkeeper/today", requests: readonly VenueRequest[] = [], notices: readonly ReplayNotice[] = []): ReturnType<typeof render> {
  vi.setSystemTime(Date.parse(at));
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SlotRequestsContext.Provider value={{ ...SLOT_REQUESTS_UNAVAILABLE, status: "ready", requests, notices }}><DayBoardPage /></SlotRequestsContext.Provider>
    </MemoryRouter>,
  );
}

/** A desk wide enough for the panel beside the sheet. */
function wideDesk(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string) => ({
    matches: query === "(min-width: 1180px)", media: query, onchange: null,
    addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
  }));
}

const lines = (): readonly HTMLElement[] => [...document.querySelectorAll<HTMLElement>(".night-line")];
const tonight = (): Promise<HTMLElement> => screen.findByRole("button", { name: /^Close the night \d/u });

function press(button: HTMLElement): void {
  act(() => { button.focus(); });
  fireEvent.click(button);
}

/** The board after the day has been read and with nothing of the night on it. */
async function withoutTheNight(): Promise<void> {
  // The room, and not its dinner: once that has ended the board names it no more.
  await screen.findByRole("region", { name: "Grand Hall" });
  // Whatever the board would ask about a night has been asked and answered.
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
  expect(lines()).toEqual([]);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(HALF_PAST_SEVEN) });
  __resetClockForTests();
  signIn(ELAINE);
  const venue = nightVenue(ELAINE);
  page.venue = venue;
  page.hours = () => Promise.resolve({ dayBoundaryHour: 4 });
  page.day = Promise.resolve();
  page.ahead = false;
  page.read = (day) => Promise.resolve({ ...venue.night(day), rooms: day === SATURDAY ? [dinner(), drinks({ doneAt: "2027-06-05T19:05:00.000Z" })] : [] });
});

afterEach(() => {
  cleanup();
  forgetUnsentWords();
  // What this tab and this device read of the venue's hours in one case is not known in the next.
  forgetBoundaryHours();
  window.localStorage.clear();
  signIn(null);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("the night's line on the Day Board", () => {
  it("stands after the building and before the rooms, quiet all day, and opens nothing by itself", async () => {
    board(HALF_PAST_SEVEN);
    const line = await tonight();
    await waitFor(() => { expect(line.textContent).toBe("Close the night 1 of 2 rooms done · lock-up 0 of 1"); });
    expect(line.getAttribute("aria-expanded")).toBe("false");
    const building = screen.getByText("The building");
    const room = await screen.findByRole("region", { name: "Grand Hall" });
    expect(building.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lines()).toHaveLength(1);
  });

  it("has what it opens fetched while it is still quiet, once the board's own day has been read", async () => {
    let comes: () => void = () => undefined;
    page.day = new Promise((resolve) => { comes = resolve; });
    board(HALF_PAST_SEVEN);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(page.ahead).toBe(false);
    comes();
    const line = await tonight();
    await waitFor(() => { expect(line.textContent).toBe("Close the night 1 of 2 rooms done · lock-up 0 of 1"); });
    expect(page.ahead).toBe(true);
  });

  it("is the next step once every booking of the night has ended or its room is done", async () => {
    board(TWENTY_TO_ONE);
    const line = await tonight();
    await waitFor(() => { expect(line.textContent).toMatch(/Next$/u); });
    expect(line.getAttribute("aria-expanded")).toBe("false");
  });

  it("has last night's line before tonight's for as long as it may be written", async () => {
    board(ONE_PAST_FOUR);
    await waitFor(() => {
      expect(lines().map((line) => line.textContent)).toEqual([
        "Last night is not closed 1 room not done · 1 room not cleaned · the last guest not recorded · 1 lock-up check not ticked Next",
        "Close the night no room booked · lock-up 0 of 1",
      ]);
    });
  });

  it("leads whoever administers the venue from last night to looking it through, and nobody else", async () => {
    const venue = page.venue;
    if (venue === null) throw new Error("No venue in this case.");
    page.read = (day) => Promise.resolve(day === SATURDAY ? { ...venue.night(day), standing: "closed", close: CLOSE, items: [wine(), chair(), door()] } : venue.night(day));
    board(ONE_PAST_FOUR);
    await screen.findByRole("button", { name: /^Last night Closed at 00:42/u });
    // A hallkeeper closed it, and is refused the office's page.
    expect(screen.queryByRole("link", { name: /to look through/u })).toBeNull();
    expect(document.querySelector(".night-line-office")).toBeNull();
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected somebody signed in");
    act(() => { useAuthStore.setState({ user: { ...user, role: "manager" } }); });
    const lead = await screen.findByRole("link", { name: "2 things to look through: last night" });
    expect(lead.getAttribute("href")).toBe(`/dashboard?view=nights&night=${SATURDAY}`);
    expect(lead.closest(".night-line-item")?.getAttribute("data-night")).toBe(SATURDAY);
  });

  it("is not on the wall, nor on the board of somebody who is not on this venue's floor", async () => {
    board(TWENTY_TO_ONE, "/hallkeeper/today?register=wall");
    await withoutTheNight();
    cleanup();
    const user = useAuthStore.getState().user;
    if (user === null) throw new Error("Expected somebody signed in");
    act(() => { useAuthStore.setState({ user: { ...user, role: "sales" } }); });
    board(TWENTY_TO_ONE);
    await withoutTheNight();
    cleanup();
    act(() => { useAuthStore.setState({ user: { ...user, role: "sales", platformRole: "admin" } }); });
    board(TWENTY_TO_ONE);
    await withoutTheNight();
  });

  it("tells whoever is not on the floor any more that what they pressed is still here, and nobody else, nor the wall", async () => {
    await keepClose(ELAINE, "left-here");
    onTestFinished(() => nightStore().delete("left-here"));
    const said = /^What you pressed on a night is still on this device\. .* Ask the office\.$/u;
    const offTheFloor = (): void => {
      const user = useAuthStore.getState().user;
      if (user === null) throw new Error("Expected somebody signed in");
      act(() => { useAuthStore.setState({ user: { ...user, role: "sales" } }); });
    };
    offTheFloor();
    board(TWENTY_TO_ONE);
    expect(await screen.findByText(said)).toBeTruthy();
    await withoutTheNight();
    cleanup();
    board(TWENTY_TO_ONE, "/hallkeeper/today?register=wall");
    await withoutTheNight();
    expect(screen.queryByText(said)).toBeNull();
    cleanup();
    signIn(GRAHAM);
    offTheFloor();
    board(TWENTY_TO_ONE);
    await withoutTheNight();
    expect(screen.queryByText(said)).toBeNull();
  });

  it("says that it could not be read, and leaves the board as it is", async () => {
    page.read = () => Promise.reject(new Error("no answer"));
    board(HALF_PAST_SEVEN);
    expect(await screen.findByRole("button", { name: "Close the night could not be read" })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Grand Hall" })).toBeTruthy();
  });
});

describe("a board opened while the venue's hours cannot be read", () => {
  const noLine = (): Promise<never> => Promise.reject(new Error("no connection"));
  const nights = (): readonly (string | null)[] => lines().map((line) => line.closest(".night-line-item")?.getAttribute("data-night") ?? null);

  it("still has yesterday's night as tonight's after midnight, on a device that has read them before", async () => {
    board(HALF_PAST_SEVEN);
    await tonight();
    cleanup();
    page.hours = noLine;
    board(TWENTY_TO_ONE);
    await tonight();
    expect(nights()).toEqual([SATURDAY]);
  });

  it("offers no night after midnight where nobody can say which it is, and says so until the hours are read", async () => {
    page.hours = noLine;
    board(TWENTY_TO_ONE);
    expect(await screen.findByText(/^Which night it is could not be read from the venue yet\./u)).toBeTruthy();
    await withoutTheNight();
  });

  it("takes no hour from the device that no clock has", async () => {
    window.localStorage.setItem(`venviewer:board-day-hour:${ELAINE.venueId}`, "25");
    page.hours = noLine;
    board(TWENTY_TO_ONE);
    expect(await screen.findByText(/^Which night it is could not be read from the venue yet\./u)).toBeTruthy();
    await withoutTheNight();
  });

  it("offers tonight's from noon on: it is the same night at every venue", async () => {
    page.hours = noLine;
    board(HALF_PAST_SEVEN);
    await tonight();
    expect(nights()).toEqual([SATURDAY]);
    expect(screen.queryByText(/^Which night it is/u)).toBeNull();
  });
});

describe("an open night", () => {
  it("unfolds under its own line on a narrow screen, one at a time with a booking, and gives the keyboard back", async () => {
    board(HALF_PAST_SEVEN);
    press(await tonight());
    const night = await screen.findByRole("region", { name: "Close the night" });
    expect(night.closest(".night-line-item")?.contains(await tonight())).toBe(true);
    // Under its own line the keyboard has not far to go.
    expect(document.activeElement).toBe(await tonight());
    fireEvent.click(await screen.findByRole("button", { name: /^Hammermen dinner,/u }));
    expect(await screen.findByRole("region", { name: "Grand Hall: Hammermen dinner" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Close the night" })).toBeNull();
    press(await tonight());
    expect(await screen.findByRole("region", { name: "Close the night" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Grand Hall: Hammermen dinner" })).toBeNull();
    act(() => { screen.getByRole("button", { name: "Hide, back to the board" }).focus(); });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => { expect(screen.queryByRole("region", { name: "Close the night" })).toBeNull(); });
    expect(document.activeElement).toBe(await tonight());
  });

  it("takes the place of an open request, and gives it up to one", async () => {
    board(HALF_PAST_SEVEN, "/hallkeeper/today", [URGENT, CHAIRS]);
    const request = (): HTMLElement => {
      const line = document.querySelector<HTMLElement>(`button[data-request="${CHAIRS.id}"]`);
      if (line === null) throw new Error("The request has no line");
      return line;
    };
    await tonight();
    await screen.findAllByText("Hammermen dinner");
    press(request());
    expect(screen.getByRole("region", { name: "Request: Chairs × 10 · Grand Hall" })).toBeTruthy();
    press(await tonight());
    expect(await screen.findByRole("region", { name: "Close the night" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Request: Chairs × 10 · Grand Hall" })).toBeNull();
    press(request());
    expect(screen.getByRole("region", { name: "Request: Chairs × 10 · Grand Hall" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Close the night" })).toBeNull();
  });

  it("stands in the forest panel on a wide desk, in place of the requests, and takes the keyboard there and back", async () => {
    wideDesk();
    board(HALF_PAST_SEVEN);
    press(await tonight());
    const night = await screen.findByRole("region", { name: "Close the night" });
    expect(night.closest(".dayboard-panel")?.getAttribute("data-holds")).toBe("slot");
    expect(document.activeElement).toBe(night);
    press(screen.getByRole("button", { name: "Hide, back to the requests" }));
    expect(screen.queryByRole("region", { name: "Close the night" })).toBeNull();
    expect(document.activeElement).toBe(await tonight());
  });

  it("on a wide desk hides nothing of what could not be sent: the list that says it is not there, and the page says it", async () => {
    wideDesk();
    const message = "Your “I’ll do it” on Chairs × 10 was not sent. Graham has this.";
    board(HALF_PAST_SEVEN, "/hallkeeper/today", [], [{ id: "step-1", bookingId: null, requestId: CHAIRS.id, message }]);
    await tonight();
    expect((await screen.findByText(message)).closest(".dayboard-panel")).not.toBeNull();
    press(await tonight());
    expect(await screen.findByRole("region", { name: "Close the night" })).toBeTruthy();
    expect(screen.getByText(message).closest(".dayboard-sheet")).not.toBeNull();
  });

  it("is closed here for as long as the close waits to be sent, and closed once the venue has it", async () => {
    const { venue } = page;
    if (venue === null) throw new Error("No venue in this case.");
    venue.line = "down";
    board(TWENTY_TO_ONE);
    press(await tonight());
    const night = await screen.findByRole("region", { name: "Close the night" });
    fireEvent.click(await within(night).findByRole("button", { name: "Close the night" }));
    expect(await screen.findByRole("region", { name: "Closed here, not sent yet" })).toBe(night);
    venue.line = "up";
    act(() => { window.dispatchEvent(new Event("online")); });
    expect(await screen.findByRole("region", { name: "The night is closed" })).toBe(night);
  });

  it("stays the night it was opened on when the board's day rolls over, with half a sentence in it", async () => {
    board(ONE_TO_FOUR);
    press(await tonight());
    fireEvent.click(await screen.findByRole("button", { name: "Something damaged" }));
    const field = await screen.findByLabelText<HTMLTextAreaElement>("What was damaged");
    fireEvent.change(field, { target: { value: "a gilt ch" } });
    vi.setSystemTime(Date.parse(ONE_PAST_FOUR));
    act(() => { observeServerNow(Date.now()); });
    const night = await screen.findByRole("region", { name: "Close last night" });
    expect(within(night).getByLabelText("What was damaged")).toBe(field);
    expect(field.value).toBe("a gilt ch");
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "a gilt chair" } });
    fireEvent.click(within(night).getByRole("button", { name: "Add" }));
    await waitFor(() => { expect(page.venue?.night(SATURDAY).items.map((item) => item.words)).toEqual(["a gilt chair"]); });
    expect(page.venue?.night("2027-06-06").items).toEqual([]);
  });

  it("is last night until the board has gone on once more, and from then on the night of its date, in its line and in its panel", async () => {
    const { venue } = page;
    const { user } = useAuthStore.getState();
    if (venue === null || user === null) throw new Error("No venue in this case, or nobody signed in.");
    act(() => { useAuthStore.setState({ user: { ...user, role: "manager" } }); });
    const later = (at: string): void => {
      vi.setSystemTime(Date.parse(at));
      act(() => { observeServerNow(Date.now()); });
    };
    const titles = (): readonly (string | null | undefined)[] => lines().map((line) => line.querySelector(".night-line-title")?.textContent);
    board(TWENTY_TO_ONE);
    press(await tonight());
    // A minute before four on Monday it is still Sunday's board.
    later("2027-06-07T02:59:00.000Z");
    expect(await screen.findByRole("region", { name: "Close last night" })).toBeTruthy();
    later("2027-06-07T08:00:00.000Z");
    const night = await screen.findByRole("region", { name: "Close the night of Sat 5 Jun" });
    await waitFor(() => { expect(titles()).toEqual(["The night of Sat 5 Jun is not closed", "Last night", "Close the night"]); });
    fireEvent.click(await within(night).findByRole("button", { name: "Close the night" }));
    await waitFor(() => { expect(titles()[0]).toBe("The night of Sat 5 Jun"); });
    expect(venue.night(SATURDAY).close).not.toBeNull();
    // Nothing in this night is to be priced, and the office is still led to it by its date.
    expect(await screen.findByRole("link", { name: "To look through: the night of Sat 5 Jun" })).toBeTruthy();
  });
});

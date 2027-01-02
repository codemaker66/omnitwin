import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Booking, BringAlongInput, BroughtAlong, CalendarBookingEntry, CalendarResponse, DayLeftBehind, HeldDays } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import type { HearsLeftBehind } from "../../../api/diary.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { ANSWERS, FRIDAY_REFUSED, HALL_REFUSED } from "../../../test/moved-date-answers.js";
import { DiaryBoardPage } from "../DiaryBoardPage.js";
import { welcomeStorageKey } from "../lib/welcome.js";

// ---------------------------------------------------------------------------
// The notice after a move that left something on the old day (T-948), on the
// whole Diary page: a hold is moved with the keyboard, the API's answer names
// what still says the day it left, and the person brings it along, says that it
// is right, closes the notice, or puts the booking back. What the API answers is
// what it really answered (test/moved-date-answers.ts).
// ---------------------------------------------------------------------------

const { getCalendarMock, updateMock, bringMock, liveState } = vi.hoisted(() => ({
  getCalendarMock: vi.fn(), updateMock: vi.fn(), bringMock: vi.fn(),
  liveState: { presence: [] as unknown[] },
}));

vi.mock("../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/diary.js")>(),
  getCalendar: getCalendarMock,
  // What the API says of a move is a booking and, beside it, what was left behind.
  updateBookingAsSeen: async (id: string, patch: unknown, _bound: unknown, _commandId: unknown, hears?: HearsLeftBehind): Promise<unknown> => {
    const { booking, left } = await (updateMock(id, patch) as Promise<{ booking: unknown; left?: DayLeftBehind | null }>);
    if (left !== undefined) hears?.(left);
    return booking;
  },
  bringDatesAlong: bringMock,
}));
vi.mock("../../../api/enquiries.js", () => ({ listEnquiries: () => Promise.resolve([]), getEnquiry: vi.fn() }));
vi.mock("../../../api/operating-settings.js", () => ({
  getOperatingSettings: () => Promise.resolve(null), updateOperatingSettings: () => Promise.reject(new Error("not in this test")),
}));
vi.mock("../../../api/hold-rule.js", () => ({
  getHoldRule: () => Promise.resolve({ rule: null, revision: 0, changedBy: null, changedAt: null, timeZone: "Europe/London" }),
}));
vi.mock("../../../api/confirm-rule.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/confirm-rule.js")>(), getBookingReadiness: () => new Promise(() => undefined),
}));
vi.mock("@clerk/react", () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock("../../../components/dashboard/notes/NotesOn.js", () => ({ NotesOn: () => null }));
vi.mock("../../../api/spaces.js", () => ({ getVenue: vi.fn().mockResolvedValue({ id: "venue-1", name: "Trades Hall" }) }));
vi.mock("../../../components/dashboard/NotificationCenter.js", () => ({ NotificationCenter: () => null }));
vi.mock("../../../api/notifications.js", () => ({ listNotifications: () => Promise.resolve([]), getUnreadNotificationCount: () => Promise.resolve(0) }));
vi.mock("../hooks/useDiaryLive.js", () => ({ useDiaryLive: () => ({ connected: true, dropped: false, presence: liveState.presence }) }));

const VENUE = "00000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-0000000000ff";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const GRANT = "00000000-0000-4000-8000-0000000000c1";
const REID = "00000000-0000-4000-8000-0000000000c2";
const ENQUIRY = "00000000-0000-4000-8000-0000000000e1";
const DEAL = "00000000-0000-4000-8000-0000000000d1";
const PROPOSAL = "00000000-0000-4000-8000-0000000000b1";

const held = (id: string, title: string, day: string): CalendarBookingEntry => ({
  entryType: "booking", id, spaceId: HALL, kind: "hold", status: "active", state: "hold", title, eventType: "wedding",
  startsAt: `${day}T14:00:00.000Z`, endsAt: `${day}T20:00:00.000Z`, rank: 1, jointFlag: false, decisionAt: null, ownerUserId: null,
  nextAction: null, nextActionDueAt: null, eventId: null, seriesId: null,
});

function calendar(grant = "2027-03-13"): CalendarResponse {
  return {
    venueId: VENUE, range: { from: "2027-03-08T00:00:00.000Z", to: "2027-03-15T00:00:00.000Z" },
    rooms: [{ id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [held(GRANT, "Grant wedding", grant), held(REID, "Reid dinner", "2027-03-10")],
    conflicts: {
      conflicts: [],
      checks: { inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" }, turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps checked." } },
    },
  };
}

function savedAs(entry: CalendarBookingEntry, day: string): Booking {
  const { entryType: _entry, ...booking } = entry;
  return {
    ...booking, venueId: VENUE, startsAt: `${day}T14:00:00.000Z`, endsAt: `${day}T20:00:00.000Z`,
    notes: null, createdBy: null, enquiryId: null, createdAt: "2027-01-01T09:00:00.000Z", updatedAt: "2027-02-01T09:00:00.000Z",
  };
}

const days = (from: string, to = from): HeldDays => ({ from, to });
const LEFT: DayLeftBehind = ANSWERS.friday;
const ONLY_RECORDS: DayLeftBehind = { ...LEFT, proposals: [] };
const ONLY_PROPOSAL: DayLeftBehind = { ...LEFT, enquiries: [], deals: [] };
const ASKED: BringAlongInput = { eventDays: [days("2027-03-12")], from: "2027-03-13", to: "2027-03-12", enquiryIds: [ENQUIRY], dealIds: [DEAL] };
const BOTH: BroughtAlong["brought"] = { enquiryIds: [ENQUIRY], dealIds: [DEAL] };
const BRING = "Bring the enquiry and the deal to 12 March";

const moved = (left?: DayLeftBehind | null) => ({ booking: {}, ...(left === undefined ? {} : { left }) });

async function open(): Promise<void> {
  render(<MemoryRouter initialEntries={["/diary?view=week&date=2027-03-10"]}><DiaryBoardPage /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Timeline" }));
  await block("Grant wedding");
}

const block = (title: string): Promise<HTMLElement> => screen.findByRole("button", { name: new RegExp(`^${title} — Provisional`, "u") });

/** Moves a booking with the keyboard, as somebody who cannot drag does: a quarter of an hour for each press of the arrow. */
async function move(title = "Grant wedding", quarters = 1, way: "ArrowLeft" | "ArrowRight" = "ArrowLeft"): Promise<void> {
  const it = await block(title);
  it.focus();
  for (const key of [" ", ...Array.from({ length: quarters }, () => way), " "]) fireEvent.keyDown(it, { key });
}
const A_DAY = 96;

const notice = (): Promise<HTMLElement> => screen.findByTestId("diary-left-behind");
const spoken = (): string => screen.getByTestId("diary-left-behind-said").textContent ?? "";
const press = async (name: string | RegExp): Promise<void> => { fireEvent.click(within(await notice()).getByRole("button", { name })); };

beforeEach(() => {
  getCalendarMock.mockResolvedValue(calendar());
  updateMock.mockResolvedValue(moved(LEFT));
  useAuthStore.setState({
    user: { id: USER, email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test Staff" },
    isAuthenticated: true, isLoading: false, error: null,
  });
  window.localStorage.setItem(welcomeStorageKey(USER), "1");
});

afterEach(() => {
  cleanup();
  updateMock.mockReset();
  bringMock.mockReset();
  window.localStorage.clear();
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null, accessStatus: "signed_out" });
});

describe("a move that left something on the old day", () => {
  it("says where the booking stands, what still says the old day, and offers Undo and the press", async () => {
    await open();
    await move();
    const said = within(await notice());
    expect(said.getByRole("heading").textContent).toBe("Now on Friday 12 March");
    expect(said.getByText("Grant wedding")).toBeTruthy();
    expect(said.getByText("Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February).")).toBeTruthy();
    expect(said.getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(said.getByRole("button", { name: BRING })).toBeTruthy();
    expect(said.getByText("Out of date: made for Saturday 13 March, the hall is held for Friday 12 March.")).toBeTruthy();
    expect(said.getByRole("link", { name: "Write a new version" }).getAttribute("href")).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
    // Nothing was brought along by the move, and nothing is said twice.
    expect(bringMock).not.toHaveBeenCalled();
    expect(screen.queryByText("Moved Grant wedding.")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
  });

  it("is heard once, whole, and is no live region that would read its buttons out", async () => {
    await open();
    expect(spoken()).toBe("");
    await move();
    const shown = await notice();
    expect(spoken()).toBe("Grant wedding. Now on Friday 12 March. Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February).");
    expect(shown.closest("[aria-live], [role='status'], [role='alert']")).toBeNull();
    expect(shown.querySelector("[aria-live], [role='status'], [role='alert']")).toBeNull();
  });

  it("stays when the short notices have gone, until it is closed, and then focus is on the booking", async () => {
    await open();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await move();
      await notice();
      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      const close = within(await notice()).getByRole("button", { name: "Close this notice" });
      close.focus();
      fireEvent.click(close);
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(screen.queryByTestId("diary-left-behind")).toBeNull();
      expect(document.activeElement?.id).toBe(`diary-block-${GRANT}`);
      expect(bringMock).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([["says nothing is left", null], ["says nothing of it, as one from before does", undefined]] as const)("is the short notice of every move where the API %s", async (_what, left) => {
    updateMock.mockResolvedValue(moved(left));
    await open();
    await move();
    expect(await screen.findByText("Moved Grant wedding.")).toBeTruthy();
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
  });

  it("offers no press where only the proposal is left", async () => {
    updateMock.mockResolvedValue(moved(ONLY_PROPOSAL));
    await open();
    await move();
    const said = within(await notice());
    expect(said.queryByRole("button", { name: /^Bring/u })).toBeNull();
    expect(said.getByRole("link", { name: "Write a new version" })).toBeTruthy();
  });

  it("says before the press that the client of an older version reads the deal's date", async () => {
    updateMock.mockResolvedValue(moved({ ...LEFT, showing: [{ proposalId: PROPOSAL, title: "A spring wedding", sentAt: "2027-02-02T10:00:00.000Z", record: "deal", recordId: DEAL }] }));
    await open();
    await move();
    const warning = within(await notice()).getByText("The proposal sent on 2 February shows the deal’s date. If you move the deal, its client reads 12 March.");
    const button = within(await notice()).getByRole("button", { name: BRING });
    expect(warning.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("follows a change of the day saved from the drawer, where no Undo of this board stands", async () => {
    updateMock.mockResolvedValue({ booking: savedAs(held(GRANT, "Grant wedding", "2027-03-13"), "2027-03-12"), left: LEFT });
    await open();
    fireEvent.keyDown(await block("Grant wedding"), { key: "Enter" });
    fireEvent.change(await screen.findByLabelText("Starts"), { target: { value: "2027-03-12T14:00" } });
    fireEvent.change(screen.getByLabelText("Ends"), { target: { value: "2027-03-12T20:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const said = within(await notice());
    expect(said.getByRole("heading").textContent).toBe("Now on Friday 12 March");
    expect(said.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(screen.queryByText("Saved Grant wedding.")).toBeNull();
  });
});

describe("an event on several days", () => {
  const WEEKEND = [days("2027-03-13", "2027-03-14")];
  const RIGHT = "It is right as it is";
  /** The wedding on the Saturday and the Friday to set up, in one booking. */
  const twoDays = (first: string, last: string): CalendarResponse => {
    const all = calendar();
    return { ...all, entries: all.entries.map((entry) => entry.entryType === "booking" && entry.id === GRANT ? { ...entry, startsAt: `${first}T14:00:00.000Z`, endsAt: `${last}T20:00:00.000Z` } : entry) };
  };
  const buttons = async (): Promise<(string | null)[]> =>
    within(within(await notice()).getByRole("group")).getAllByRole("button").map((button) => button.textContent);
  /** The Friday and the Saturday, moved a day on; the board shows them there. */
  async function aDayOn(): Promise<void> {
    getCalendarMock.mockResolvedValue(twoDays("2027-03-12", "2027-03-13"));
    updateMock.mockResolvedValueOnce(moved(ANSWERS.dayOn));
    await open();
    getCalendarMock.mockResolvedValue(twoDays("2027-03-13", "2027-03-14"));
    await move("Grant wedding", A_DAY, "ArrowRight");
    await notice();
  }

  it("asks which day it is now, with a button for each and for the day that the records say, and calls none likely", async () => {
    await aDayOn();
    const said = within(await notice());
    expect(said.getByRole("heading").textContent).toBe("Now from Saturday 13 to Sunday 14 March");
    expect(said.getByText("Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February).")).toBeTruthy();
    expect(said.getByRole("group", { name: "Which day is it now?" })).toBeTruthy();
    expect(await buttons()).toEqual(["Sunday 14 March", RIGHT]);
    expect(said.queryByRole("button", { name: /^Bring/u })).toBeNull();
    // The proposal may well be right: its own page says nothing of it yet, so the notice does not send anybody there.
    expect(said.queryByRole("link")).toBeNull();
    // The question is heard once, with what it is about.
    expect(spoken()).toBe("Grant wedding. Now from Saturday 13 to Sunday 14 March. "
      + "Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February). Which day is it now?");
  });

  it("brings them to the day pressed, one answer at a time, and then says what the proposal's own page says of it", async () => {
    let answer: (value: BroughtAlong) => void = () => undefined;
    bringMock.mockReturnValue(new Promise<BroughtAlong>((resolve) => { answer = resolve; }));
    await aDayOn();
    await press("Sunday 14 March");
    const question = within(within(await notice()).getByRole("group"));
    expect(question.getByRole("button", { name: "Bringing the enquiry and the deal to 14 March" }).getAttribute("aria-busy")).toBe("true");
    const other = question.getByRole("button", { name: RIGHT });
    expect(other.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(other);
    expect(bringMock.mock.calls).toEqual([[GRANT, { eventDays: WEEKEND, from: "2027-03-13", to: "2027-03-14", enquiryIds: [ENQUIRY], dealIds: [DEAL] }]]);
    await act(async () => { answer({ brought: BOTH, left: [] }); await Promise.resolve(); });
    const said = within(await notice());
    expect(said.getByText("The enquiry and the deal are now on Sunday 14 March.")).toBeTruthy();
    expect(said.getByText("Made for Saturday 13 March. Its deal now says Sunday 14 March.")).toBeTruthy();
    expect(said.getByRole("link", { name: "Write a new version" }).getAttribute("href")).toBe(`/dashboard?view=proposals&proposal=${PROPOSAL}`);
  });

  it("takes the word that it is right as it is, writes nothing, says so once, and puts focus on the booking", async () => {
    await aDayOn();
    within(await notice()).getByRole("button", { name: RIGHT }).focus();
    await press(RIGHT);
    expect((await screen.findByText("The enquiry and the deal stay on Saturday 13 March.")).closest("[role='status']")?.textContent).toContain("Undo");
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
    expect(bringMock).not.toHaveBeenCalled();
    await waitFor(() => { expect(document.activeElement?.id).toBe(`diary-block-${GRANT}`); });
  });

  it("names nothing after Undo, though the API cannot know that the move was only taken back", async () => {
    await aDayOn();
    updateMock.mockResolvedValueOnce(moved(ANSWERS.dayOnUndone));
    await press("Undo");
    expect(await screen.findByText("Move undone.")).toBeTruthy();
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
    expect(spoken()).toBe("");
  });

  it("knows a way back from where the drawer moved it too", async () => {
    getCalendarMock.mockResolvedValue(twoDays("2027-03-12", "2027-03-13"));
    updateMock.mockResolvedValueOnce({ booking: { ...savedAs(held(GRANT, "Grant wedding", "2027-03-13"), "2027-03-13"), endsAt: "2027-03-14T20:00:00.000Z" }, left: ANSWERS.dayOn });
    await open();
    getCalendarMock.mockResolvedValue(twoDays("2027-03-13", "2027-03-14"));
    fireEvent.keyDown(await block("Grant wedding"), { key: "Enter" });
    fireEvent.change(await screen.findByLabelText("Ends"), { target: { value: "2027-03-14T20:00" } });
    fireEvent.change(screen.getByLabelText("Starts"), { target: { value: "2027-03-13T14:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await buttons()).toEqual(["Sunday 14 March", RIGHT]);
    updateMock.mockResolvedValueOnce(moved(ANSWERS.dayOnUndone));
    await move("Grant wedding", A_DAY);
    expect(await screen.findByText("Moved Grant wedding.")).toBeTruthy();
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
  });

  it("asks again after Undo for what was brought along, and not for the proposal, which is right again", async () => {
    bringMock.mockResolvedValue({ brought: BOTH, left: [] });
    await aDayOn();
    await press("Sunday 14 March");
    await within(await notice()).findByText("The enquiry and the deal are now on Sunday 14 March.");
    updateMock.mockResolvedValueOnce(moved(ANSWERS.dayOnBroughtUndone));
    await press("Undo");
    const said = within(await notice());
    expect(await said.findByText("Still on Sunday 14 March: the enquiry and the deal.")).toBeTruthy();
    expect(said.getByRole("heading").textContent).toBe("Back as it was, from Friday 12 to Saturday 13 March");
    expect(await buttons()).toEqual(["Friday 12 March", "Saturday 13 March"]);
  });

  it("asks by the same rule after a further move, where the first one's notice was closed", async () => {
    await aDayOn();
    await press("Close this notice");
    updateMock.mockResolvedValueOnce(moved(ANSWERS.weekOn));
    await move("Grant wedding", A_DAY, "ArrowRight");
    const said = within(await notice());
    expect(said.getByRole("heading").textContent).toBe("Now from Saturday 20 to Sunday 21 March");
    expect(await buttons()).toEqual(["Saturday 20 March", "Sunday 21 March"]);
    expect(said.getByText("Out of date: made for Saturday 13 March, the hall is held from Saturday 20 to Sunday 21 March.")).toBeTruthy();
  });

  it("says only of the day that was pressed that its dates are on their way", async () => {
    updateMock.mockResolvedValueOnce(moved(ANSWERS.hallToSunday));
    bringMock.mockReturnValue(new Promise(() => undefined));
    await open();
    await move("Grant wedding", A_DAY, "ArrowRight");
    await press("Friday 12 March");
    const question = within(within(await notice()).getByRole("group"));
    expect(question.getByRole("button", { name: "Bringing the enquiry and the deal to 12 March" }).getAttribute("aria-busy")).toBe("true");
    const other = question.getByRole("button", { name: "Sunday 14 March" });
    expect([other.getAttribute("aria-busy"), other.getAttribute("aria-disabled")]).toEqual(["false", "true"]);
  });

  it("gives the days of two bookings, and asks again with the days as they are where the other has been moved since", async () => {
    updateMock.mockResolvedValueOnce(moved(ANSWERS.hallToSunday));
    bringMock.mockRejectedValueOnce(new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", HALL_REFUSED)).mockReturnValue(new Promise(() => undefined));
    await open();
    await move("Grant wedding", A_DAY, "ArrowRight");
    expect(await buttons()).toEqual(["Friday 12 March", "Sunday 14 March"]);
    await press("Sunday 14 March");
    expect(await within(await notice()).findByText("The days of this event have changed since, so nothing was changed.")).toBeTruthy();
    expect(await buttons()).toEqual(["Sunday 14 March", RIGHT]);
    await press("Sunday 14 March");
    expect(bringMock.mock.calls.map(([, asked]) => (asked as BringAlongInput).eventDays)).toEqual([ANSWERS.hallToSunday.eventDays, HALL_REFUSED.eventDays]);
  });

  it("gives more than four days as a list, with none picked, and keeps what is right beside it", async () => {
    updateMock.mockResolvedValueOnce(moved(ANSWERS.fiveDaysOn));
    bringMock.mockReturnValue(new Promise(() => undefined));
    await open();
    await move("Grant wedding", A_DAY, "ArrowRight");
    const said = within(await notice());
    const list = said.getByRole<HTMLSelectElement>("combobox", { name: "Which day is it now?" });
    expect([list.value, within(list).getAllByRole("option").map((option) => option.textContent)]).toEqual(["", ["Pick a day", "Tuesday 9 March", "Thursday 11 March", "Friday 12 March", "Saturday 13 March"]]);
    expect(await buttons()).toEqual([RIGHT]);
    fireEvent.change(list, { target: { value: "2027-03-11" } });
    expect(bringMock).not.toHaveBeenCalled();
    await press("Bring the enquiry and the deal to 11 March");
    expect(bringMock.mock.calls).toMatchObject([[GRANT, { from: "2027-03-10", to: "2027-03-11" }]]);
  });

  it("names the proposal of an interest, and sends nobody to a page that has no mark for it", async () => {
    updateMock.mockResolvedValueOnce(moved(ANSWERS.interest));
    await open();
    await move();
    const said = within(await notice());
    expect(said.getByText("Still on Saturday 13 March: the enquiry, the deal, and the proposal Ailsa Grant has (sent 2 February).")).toBeTruthy();
    expect(said.getByRole("button", { name: BRING })).toBeTruthy();
    expect(said.queryByRole("link")).toBeNull();
  });

  it("sends nobody to write a new version of one that is right, where only its deal says a day no hall is held on", async () => {
    const answer = ANSWERS.dayOnBroughtUndone;
    updateMock.mockResolvedValueOnce(moved(answer));
    await open();
    await move();
    const said = within(await notice());
    expect(said.getByText(/the proposal Ailsa Grant has \(sent 2 February\)/u)).toBeTruthy();
    expect(said.queryByRole("link")).toBeNull();
  });
});

describe("the press that brings them along", () => {
  it("sends the dates it named, says so while it works, and is not sent twice", async () => {
    let answer: (value: BroughtAlong) => void = () => undefined;
    bringMock.mockReturnValue(new Promise<BroughtAlong>((resolve) => { answer = resolve; }));
    await open();
    await move();
    await press(BRING);
    const working = within(await notice()).getByRole("button", { name: "Bringing the enquiry and the deal to 12 March" });
    expect(working.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(working);
    expect(bringMock.mock.calls).toEqual([[GRANT, ASKED]]);
    await act(async () => { answer({ brought: BOTH, left: [] }); await Promise.resolve(); });
    const said = within(await notice());
    expect(said.getByText("The enquiry and the deal are now on Friday 12 March.")).toBeTruthy();
    // The proposal its client has is still for the 13th: it stays named, and is heard with what was done.
    expect(spoken()).toBe("The enquiry and the deal are now on Friday 12 March. Still on Saturday 13 March: the proposal Ailsa Grant has (sent 2 February).");
    expect(said.queryByRole("button", { name: /^Bring/u })).toBeNull();
    expect(said.getByText("Still on Saturday 13 March: the proposal Ailsa Grant has (sent 2 February).")).toBeTruthy();
  });

  it("takes the notice away once everything came along, with a last word and Undo, and focus on the booking", async () => {
    updateMock.mockResolvedValue(moved(ONLY_RECORDS));
    bringMock.mockResolvedValue({ brought: BOTH, left: [] });
    await open();
    await move();
    within(await notice()).getByRole("button", { name: BRING }).focus();
    await press(BRING);
    const last = (await screen.findByText("The enquiry and the deal are now on Friday 12 March.")).closest("[role='status']");
    expect(last?.textContent).toContain("Undo");
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
    await waitFor(() => { expect(document.activeElement?.id).toBe(`diary-block-${GRANT}`); });
  });

  it("keeps focus in the notice when its button has done its work", async () => {
    bringMock.mockResolvedValue({ brought: BOTH, left: [] });
    await open();
    await move();
    within(await notice()).getByRole("button", { name: BRING }).focus();
    await press(BRING);
    await within(await notice()).findByText("The enquiry and the deal are now on Friday 12 March.");
    expect((await notice()).contains(document.activeElement)).toBe(true);
  });

  it("says which was left and why, and offers it again only where it is still on the old day", async () => {
    bringMock.mockResolvedValue({
      brought: { enquiryIds: [ENQUIRY], dealIds: [] }, left: [{ record: "deal", id: DEAL, why: "changed", date: "2027-03-20" }],
    });
    await open();
    await move();
    await press(BRING);
    const said = within(await notice());
    expect(await said.findByText("The enquiry is now on Friday 12 March.")).toBeTruthy();
    expect(said.getByText("The deal was left as it is: its date has been changed to Saturday 20 March since.")).toBeTruthy();
    expect(said.queryByRole("button", { name: /^Bring/u })).toBeNull();
  });

  it("still names the one that is the office's to change, and offers it no more", async () => {
    bringMock.mockResolvedValue({ brought: { enquiryIds: [ENQUIRY], dealIds: [] }, left: [{ record: "deal", id: DEAL, why: "not_allowed", date: null }] });
    await open();
    await move();
    await press(BRING);
    const said = within(await notice());
    expect(await said.findByText("Still on Saturday 13 March: the deal and the proposal Ailsa Grant has (sent 2 February).")).toBeTruthy();
    expect(said.queryByRole("button", { name: /^Bring/u })).toBeNull();
  });

  it("claims neither yes nor no when no answer comes, and the next press asks for the same", async () => {
    bringMock.mockRejectedValueOnce(new ApiError(0, "Network error — check your connection", "NETWORK_ERROR"))
      .mockRejectedValueOnce(new ApiError(401, "Unauthorized", "UNAUTHORIZED"))
      .mockResolvedValueOnce({ brought: BOTH, left: [] });
    await open();
    await move();
    await press(BRING);
    const unknown = "No answer came back, so it is not known whether the dates were changed. Press again: they are changed once, however often you press.";
    expect(await within(await notice()).findByText(unknown)).toBeTruthy();
    expect(spoken()).toBe(unknown);
    // A refusal at the door says nothing of what became of the first press.
    await press(BRING);
    await waitFor(() => { expect(bringMock).toHaveBeenCalledTimes(2); });
    expect(await within(await notice()).findByText(unknown)).toBeTruthy();
    await press(BRING);
    expect(await within(await notice()).findByText("The enquiry and the deal are now on Friday 12 March.")).toBeTruthy();
    expect(bringMock.mock.calls).toEqual([[GRANT, ASKED], [GRANT, ASKED], [GRANT, ASKED]]);
  });

  it("says that nothing was changed when the press was refused", async () => {
    bringMock.mockRejectedValueOnce(new ApiError(401, "Unauthorized", "UNAUTHORIZED"));
    await open();
    await move();
    await press(BRING);
    expect(await within(await notice()).findByText("You have been signed out, so nothing was changed. Sign in again, then press once more.")).toBeTruthy();
    expect(within(await notice()).getByRole("button", { name: BRING })).toBeTruthy();
  });

  it("goes by where the booking stands when a colleague has moved it again, and reads the board", async () => {
    bringMock.mockRejectedValueOnce(new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", FRIDAY_REFUSED));
    await open();
    await move();
    await notice();
    const reads = getCalendarMock.mock.calls.length;
    await press(BRING);
    const said = within(await notice());
    expect(await said.findByText("This booking has been moved again and is now on Thursday 11 March, so nothing was changed.")).toBeTruthy();
    expect(said.getByRole("heading").textContent).toBe("Now on Thursday 11 March");
    expect(said.getByRole("button", { name: "Bring the enquiry and the deal to 11 March" })).toBeTruthy();
    expect(said.queryByRole("button", { name: "Undo" })).toBeNull();
    await waitFor(() => { expect(getCalendarMock.mock.calls.length).toBeGreaterThan(reads); });
  });

  it("offers nothing more once the booking was let go", async () => {
    bringMock.mockRejectedValueOnce(new ApiError(409, "moved", "BOOKING_MOVED_AGAIN", { held: null, eventDays: [] }));
    await open();
    await move();
    await press(BRING);
    const said = within(await notice());
    expect(await said.findByText("This booking no longer holds a day, so nothing was changed.")).toBeTruthy();
    expect(said.getByRole("heading").textContent).toBe("No longer held");
    expect(said.getAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent)).toEqual(["Close this notice"]);
  });
});

describe("the way back, and a second move", () => {
  it("puts the booking back with Undo and names nothing where nothing was brought along", async () => {
    updateMock.mockResolvedValueOnce(moved(LEFT)).mockResolvedValueOnce(moved(ANSWERS.fridayUndone));
    await open();
    await move("Grant wedding", A_DAY);
    within(await notice()).getByRole("button", { name: "Undo" }).focus();
    await press("Undo");
    expect(await screen.findByText("Move undone.")).toBeTruthy();
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
    expect(bringMock).not.toHaveBeenCalled();
    await waitFor(() => { expect(document.activeElement?.id).toBe(`diary-block-${GRANT}`); });
  });

  it("names what was brought along, after Undo, with the same offer and no change of its own", async () => {
    updateMock.mockResolvedValueOnce(moved(LEFT)).mockResolvedValueOnce(moved(ANSWERS.fridayBroughtUndone));
    bringMock.mockResolvedValue({ brought: BOTH, left: [] });
    await open();
    await move("Grant wedding", A_DAY);
    await press(BRING);
    await within(await notice()).findByText("The enquiry and the deal are now on Friday 12 March.");
    await press("Undo");
    const said = within(await notice());
    expect(await said.findByText("Still on Friday 12 March: the enquiry and the deal.")).toBeTruthy();
    expect(said.getByRole("heading").textContent).toBe("Back on Saturday 13 March");
    expect(said.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(bringMock).toHaveBeenCalledTimes(1);
    await press("Bring the enquiry and the deal to 13 March");
    expect(bringMock.mock.calls[1]).toEqual([GRANT, { ...ASKED, eventDays: [days("2027-03-13")], from: "2027-03-12", to: "2027-03-13" }]);
  });

  it("leaves the notice standing when the Undo is refused", async () => {
    updateMock.mockResolvedValueOnce(moved(LEFT)).mockRejectedValueOnce(new ApiError(409, "taken", "INK_SLOT_TAKEN"));
    await open();
    await move();
    await press("Undo");
    expect(await screen.findByText(/nothing was moved/u)).toBeTruthy();
    expect(within(await notice()).getByRole("button", { name: BRING })).toBeTruthy();
  });

  it("keeps what the first of two moves offered under the second's", async () => {
    const reid = { id: "00000000-0000-4000-8000-0000000000d2", title: "Reid dinner", day: "2027-03-10", mayBring: true };
    updateMock.mockResolvedValueOnce(moved(LEFT))
      .mockResolvedValueOnce(moved({ ...ONLY_RECORDS, held: days("2027-03-09"), eventDays: [days("2027-03-09")], enquiries: [], deals: [reid] }));
    await open();
    await move();
    await notice();
    await move("Reid dinner");
    await waitFor(async () => { expect(within(await notice()).getByRole("heading").textContent).toBe("Now on Tuesday 9 March"); });
    expect(within(await notice()).getByText("Then 1 more moved booking.")).toBeTruthy();
    await press("Close this notice");
    const said = within(await notice());
    expect(said.getByRole("heading").textContent).toBe("Now on Friday 12 March");
    expect(said.queryByText(/more moved/u)).toBeNull();
    // Undo takes back the last move alone, which is not this one.
    expect(said.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("names once what two bookings of one event left, in the notice of the last, and is done with both at one press", async () => {
    updateMock.mockResolvedValueOnce(moved(ANSWERS.hallToSunday)).mockResolvedValueOnce(moved(ANSWERS.saloonAfterHall));
    bringMock.mockResolvedValue({ brought: BOTH, left: [] });
    await open();
    await move();
    await notice();
    await move("Reid dinner");
    await waitFor(async () => { expect(within(await notice()).getByRole("heading").textContent).toBe("Now on Friday 19 March"); });
    expect(within(await notice()).queryByText(/more moved/u)).toBeNull();
    await press("Saturday 20 March");
    expect(await within(await notice()).findByText("The enquiry and the deal are now on Saturday 20 March.")).toBeTruthy();
    await press("Close this notice");
    expect(screen.queryByTestId("diary-left-behind")).toBeNull();
  });

  it("goes on naming what the first of two moves of one booking left, with the offer to where it stands now", async () => {
    updateMock.mockResolvedValueOnce(moved(ONLY_RECORDS)).mockResolvedValueOnce(moved(undefined));
    await open();
    // On the timeline a block's day is where it stands, not a word on it.
    const place = async (): Promise<string | null> => (await block("Grant wedding")).getAttribute("style");
    const first = await place();
    getCalendarMock.mockClear();
    getCalendarMock.mockResolvedValue(calendar("2027-03-12"));
    await move("Grant wedding", A_DAY);
    await notice();
    await waitFor(async () => {
      expect(getCalendarMock).toHaveBeenCalled();
      expect(await place()).not.toBe(first);
    });
    await move("Grant wedding", A_DAY);
    await waitFor(async () => { expect(within(await notice()).getByRole("heading").textContent).toBe("Now on Thursday 11 March"); });
    const said = within(await notice());
    expect(said.getByText("Still on Saturday 13 March: the enquiry and the deal.")).toBeTruthy();
    expect(said.getByRole("button", { name: "Bring the enquiry and the deal to 11 March" })).toBeTruthy();
    expect(screen.queryByText("Moved Grant wedding.")).toBeNull();
  });

  it("waits, unseen, while a booking is open in the drawer", async () => {
    await open();
    await move();
    expect((await notice()).hidden).toBe(false);
    fireEvent.keyDown(await block("Reid dinner"), { key: "Enter" });
    await screen.findByRole("button", { name: "Save changes" });
    expect((await notice()).hidden).toBe(true);
  });
});

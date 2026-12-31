import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CalendarBookingEntry, CalendarRoom } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { ladderPlace } from "../../lib/ladder-place.js";
import { BookingDrawer, type BookingDrawerProps } from "../BookingDrawer.js";

// ---------------------------------------------------------------------------
// What the drawer says of an option it has not read, and of a change the
// Diary never said the outcome of (T-1031).
//
// A new hold opened as 1st option before anyone had read its date, and was
// saved as one. A change whose answer was lost was called "not saved, nothing
// was altered" when it may have been, and pressing Save again could write a
// second hold, or be refused over the person's own first save.
// ---------------------------------------------------------------------------

const { getCalendarMock, createMock, updateMock, transitionMock, convertMock, viewingMock } = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  createMock: vi.fn(),
  updateMock: vi.fn(),
  transitionMock: vi.fn(),
  convertMock: vi.fn(),
  viewingMock: vi.fn(),
}));

vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  getCalendar: getCalendarMock,
  createBooking: createMock,
  updateBookingAsSeen: updateMock,
  transitionBooking: transitionMock,
  convertEnquiry: convertMock,
  bookViewing: viewingMock,
}));

// What a booking has on record, and whom confirming it emails, have suites of
// their own (BookingDrawer.confirm-rule and .client-told.test.tsx). Here it
// could not be read, so Confirm waits for nothing and emails nobody.
vi.mock("../../hooks/useBookingReadiness.js", () => {
  const unread = { readiness: null, reading: false, failed: true, tellsUnread: true, readAgain: () => undefined, take: () => undefined, forgetClient: () => undefined };
  return { useBookingReadiness: () => unread };
});

const VENUE = "00000000-0000-4000-8000-000000000001";
const OWNER = "00000000-0000-4000-8000-0000000000aa";
const HALL = "00000000-0000-4000-8000-0000000000a1";
const SALOON = "00000000-0000-4000-8000-0000000000a2";
const ROOMS: readonly CalendarRoom[] = [
  { id: HALL, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 },
  { id: SALOON, name: "Saloon", slug: "saloon", sortOrder: 1 },
];
// Friday 18 September at the venue: its evening window is 17:00–23:00 BST.
const FRIDAY = Date.parse("2026-09-17T23:00:00.000Z");
const COMMAND_ID = /^[0-9a-f-]{36}$/u;

function entry(over: Partial<CalendarBookingEntry> = {}): CalendarBookingEntry {
  return {
    entryType: "booking", id: "00000000-0000-4000-8000-0000000000c1", spaceId: HALL, kind: "hold", status: "active", state: "hold",
    title: "Guild dinner", eventType: "dinner", startsAt: "2026-09-18T17:00:00.000Z", endsAt: "2026-09-18T22:00:00.000Z",
    rank: 1, jointFlag: false, decisionAt: "2026-09-10T11:00:00.000Z", ownerUserId: OWNER, nextAction: "Call the Guild",
    nextActionDueAt: "2026-09-08T09:00:00.000Z", eventId: null, seriesId: null, ...over,
  };
}
const FRASER = entry({ id: "00000000-0000-4000-8000-0000000000f1", title: "Fraser wedding", rank: 1 });
const ROBERTSON = entry({ id: "00000000-0000-4000-8000-0000000000f2", title: "Robertson ceilidh", rank: 2 });

const CREATE: BookingDrawerProps["mode"] = { kind: "create", spaceId: HALL, dayStartMs: FRIDAY, ownerUserId: OWNER };
const CONVERT: BookingDrawerProps["mode"] = {
  kind: "convert", ownerUserId: OWNER,
  enquiry: { id: "00000000-0000-4000-8000-0000000000e9", spaceId: HALL, roomChosen: true, name: "Elaine Fraser", eventType: "wedding", preferredDate: "2026-09-18" },
};

type Ladder = NonNullable<BookingDrawerProps["ladderPlace"]>;
const UNREAD: Ladder = () => ({ kind: "unread" });
/** The board's own answer, from these entries read for the whole month. */
function board(...entries: readonly CalendarBookingEntry[]): Ladder {
  const read = { fromMs: Date.parse("2026-09-01T00:00:00.000Z"), toMs: Date.parse("2026-10-01T00:00:00.000Z") };
  return (spaceId, startMs, endMs) => ladderPlace(entries, read, spaceId, startMs, endMs);
}

function drawer(over: Partial<BookingDrawerProps> = {}) {
  const spies = {
    onClose: vi.fn<() => void>(),
    onSaved: vi.fn<(message: string) => void>(),
    onBehind: vi.fn<() => void>(),
    onSaidAfterClosing: vi.fn<(message: string) => void>(),
  };
  const props: BookingDrawerProps = {
    mode: CREATE, rooms: ROOMS, venueId: VENUE, role: "staff", nowMs: Date.parse("2026-09-01T09:00:00.000Z"), ladderPlace: board(), ...spies, ...over,
  };
  const view = render(<BookingDrawer {...props} />);
  return { ...spies, unmount: view.unmount, again: (next: Partial<BookingDrawerProps>) => { view.rerender(<BookingDrawer {...props} {...next} />); } };
}

const option = (): HTMLInputElement => screen.getByRole<HTMLInputElement>("spinbutton", { name: /^Option/u });
const press = (name: string): void => { fireEvent.click(screen.getByRole("button", { name })); };
const lost = (): ApiError => new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const ids = (mock: { readonly mock: { readonly calls: readonly (readonly unknown[])[] } }): unknown[] => mock.mock.calls.map((call) => call.filter((given) => given !== undefined).at(-1));

/** Fills what a hold needs besides its option. */
function fillHold(): void {
  if (screen.queryByRole("combobox", { name: "Commitment" }) !== null) {
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "MacLeod wedding" } });
  }
  fireEvent.change(screen.getByLabelText("Decision date"), { target: { value: "2026-09-10T12:00" } });
  fireEvent.change(screen.getByLabelText("Next action"), { target: { value: "Send the menus" } });
  fireEvent.change(screen.getByLabelText("Next action due"), { target: { value: "2026-09-05T10:00" } });
}

beforeEach(() => {
  // Never answered unless a case says what stands on the date.
  getCalendarMock.mockImplementation(() => new Promise(() => undefined));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("BookingDrawer — an option is suggested only from a date that has been read", () => {
  it("reads a date the board has not, says so meanwhile with no option, then takes the next place there", async () => {
    let answer: (value: unknown) => void = () => undefined;
    getCalendarMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    drawer({ ladderPlace: UNREAD });
    expect(option().value).toBe("");
    expect(screen.getByText("Reading that date…")).toBeTruthy();
    await waitFor(() => { expect(getCalendarMock).toHaveBeenCalledTimes(1); });
    // The day it falls on, and one each side: an evening can run past midnight.
    expect(getCalendarMock.mock.calls[0]?.slice(0, 3)).toEqual([VENUE, "2026-09-16T23:00:00.000Z", "2026-09-19T23:00:00.000Z"]);
    act(() => { answer({ entries: [FRASER, ROBERTSON] }); });
    await waitFor(() => { expect(option().value).toBe("3"); });
    expect(screen.getByText("Held then: Fraser wedding (1st option) and Robertson ceilidh (2nd option).")).toBeTruthy();
  });

  it("says when that date could not be read, suggests nothing, and reads it again when asked", async () => {
    getCalendarMock.mockRejectedValueOnce(lost()).mockResolvedValueOnce({ entries: [FRASER] });
    drawer({ ladderPlace: UNREAD });
    expect(await screen.findByText("That date could not be read, so no option is suggested.")).toBeTruthy();
    expect(option().value).toBe("");
    press("Read it again");
    await waitFor(() => { expect(option().value).toBe("2"); });
  });

  it("saves no option when none was read and none was given", async () => {
    getCalendarMock.mockRejectedValue(lost());
    createMock.mockResolvedValue({ title: "MacLeod wedding" });
    drawer({ ladderPlace: UNREAD });
    await screen.findByText("That date could not be read, so no option is suggested.");
    fillHold();
    press("Add to the diary");
    await waitFor(() => { expect(createMock).toHaveBeenCalledTimes(1); });
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({ title: "MacLeod wedding", rank: undefined });
  });

  it("follows the ladder as others join and leave it, until the booker sets the option", () => {
    const view = drawer({ ladderPlace: board() });
    expect(option().value).toBe("1");
    view.again({ ladderPlace: board(FRASER) });
    expect(option().value).toBe("2");
    view.again({ ladderPlace: board() });
    expect(option().value).toBe("1");
    fireEvent.change(option(), { target: { value: "4" } });
    view.again({ ladderPlace: board(FRASER, ROBERTSON) });
    expect(option().value).toBe("4");
  });

  it("says who took the option in between, at the option, and takes the next one once the board has read it", async () => {
    const words = "Fraser wedding already has 1st option for some or all of that time. The next free one is 2nd. Nothing was saved.";
    createMock.mockRejectedValueOnce(new ApiError(409, words, "OPTION_TAKEN", { next: 2 })).mockResolvedValueOnce({ title: "MacLeod wedding" });
    const view = drawer();
    fillHold();
    press("Add to the diary");
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText("Another hold has this option.")).toBeTruthy();
    expect(option().getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => { expect(document.activeElement).toBe(option()); });
    expect(view.onBehind).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText<HTMLInputElement>("Title").value).toBe("MacLeod wedding");

    view.again({ ladderPlace: board(FRASER) });
    expect(option().value).toBe("2");
    expect(screen.queryByText("Another hold has this option.")).toBeNull();
    press("Add to the diary");
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledWith("Added MacLeod wedding to the diary."); });
    expect(createMock.mock.calls[1]?.[0]).toMatchObject({ rank: 2 });
  });

  it("says an enquiry closed in between holds no date, and has the board read again", async () => {
    convertMock.mockRejectedValue(new ApiError(409, "This enquiry has been withdrawn, so no date was held for it.", "ENQUIRY_CLOSED", { state: "withdrawn" }));
    const view = drawer({ mode: CONVERT });
    fillHold();
    press("Hold the date");
    expect(await screen.findByText("This enquiry has been withdrawn, so no date was held for it.")).toBeTruthy();
    expect(view.onBehind).toHaveBeenCalledTimes(1);
    expect(view.onSaved).not.toHaveBeenCalled();
  });

  it("names who stands first after a hold opened from another week ends, once it has read that week", async () => {
    getCalendarMock.mockResolvedValue({ entries: [entry(), ROBERTSON] });
    drawer({ mode: { kind: "edit", booking: entry() }, ladderPlace: UNREAD });
    press("Release…");
    expect(await screen.findByText(/Robertson ceilidh becomes 1st option\./u)).toBeTruthy();
  });

  it("fills the option of interest made provisional once its date has been read, and never over one written", async () => {
    let answer: (value: unknown) => void = () => undefined;
    getCalendarMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const interest = entry({ kind: "prospect", state: "prospect", rank: null, decisionAt: null, nextAction: null, nextActionDueAt: null });
    drawer({ mode: { kind: "edit", booking: interest }, ladderPlace: UNREAD });
    press("Make it provisional…");
    const step = within(screen.getByRole("group", { name: "Make Guild dinner provisional?" }));
    const place = step.getByRole<HTMLInputElement>("spinbutton", { name: "Option" });
    expect(place.value).toBe("");
    expect(step.getByText("Reading that date…")).toBeTruthy();
    await waitFor(() => { expect(getCalendarMock).toHaveBeenCalled(); });
    act(() => { answer({ entries: [FRASER] }); });
    await waitFor(() => { expect(place.value).toBe("2"); });
    fireEvent.change(place, { target: { value: "" } });
    expect(place.value).toBe("");
  });
});

describe("BookingDrawer — a change the Diary never said the outcome of", () => {
  const ADDED = "The Diary did not say whether MacLeod wedding was added. Ask again to find out: it is not added twice.";
  const SAVED = "The Diary did not say whether this was saved. Ask again to find out: it is not saved twice.";

  it("holds a new booking as it was sent, says it cannot say, and asks again for that same one", async () => {
    createMock.mockRejectedValueOnce(lost()).mockResolvedValueOnce({ title: "MacLeod wedding" });
    const view = drawer();
    fillHold();
    press("Add to the diary");
    expect((await screen.findByText(ADDED)).getAttribute("role")).toBe("alert");
    expect(screen.queryByText(/nothing was altered/u)).toBeNull();
    const ask = screen.getByRole("button", { name: "Ask again" });
    await waitFor(() => { expect(document.activeElement).toBe(ask); });
    // Nothing can be changed under the one that was sent, nor sent beside it.
    await waitFor(() => { expect(screen.getByRole("button", { name: "Close" }).hasAttribute("disabled")).toBe(false); });
    expect(screen.getByLabelText("Title").closest("fieldset")?.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Add to the diary" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(ask);
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledWith("Added MacLeod wedding to the diary."); });
    const [first, second] = ids(createMock);
    expect(first).toMatch(COMMAND_ID);
    expect(second).toBe(first);
    expect(createMock.mock.calls[1]?.[0]).toEqual(createMock.mock.calls[0]?.[0]);
  });

  it("keeps the option it was sent with, and never names a save that did go through as another's hold", async () => {
    createMock.mockRejectedValueOnce(lost())
      .mockRejectedValueOnce(new ApiError(409, "Fraser wedding already has 1st option.", "OPTION_TAKEN", { next: 2 }));
    const view = drawer({ ladderPlace: board() });
    fillHold();
    press("Add to the diary");
    await screen.findByText(ADDED);
    // The board reads again, and there stands the hold whose answer was lost.
    const landed = entry({ id: "00000000-0000-4000-8000-0000000000f9", title: "MacLeod wedding", rank: 1 });
    view.again({ ladderPlace: board(landed) });
    expect(option().value).toBe("1");
    expect(screen.queryByText(/Held then: MacLeod wedding/u)).toBeNull();
    expect(screen.getByText("Nothing else holds the Grand Hall then.")).toBeTruthy();
    // Once the Diary has answered, the option follows the board again.
    view.again({ ladderPlace: board(FRASER) });
    press("Ask again");
    await waitFor(() => { expect(option().value).toBe("2"); });
    expect(screen.getByText("Held then: Fraser wedding (1st option).")).toBeTruthy();
  });

  it("says it afresh each time it is asked and not answered", async () => {
    createMock.mockRejectedValue(lost());
    drawer();
    fillHold();
    press("Add to the diary");
    const first = await screen.findByText(ADDED);
    press("Ask again");
    await waitFor(() => { expect(createMock).toHaveBeenCalledTimes(2); });
    // A new alert is read out; the same words left standing are not.
    await waitFor(() => { expect(screen.getByText(ADDED)).not.toBe(first); });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ask again" }));
  });

  it("lets go once the Diary refuses it, says why, and what is sent next is a change of its own", async () => {
    createMock.mockRejectedValueOnce(lost()).mockRejectedValueOnce(new ApiError(409, "The slot is taken.", "SOMETHING_ELSE"))
      .mockResolvedValueOnce({ title: "MacLeod supper" });
    drawer();
    fillHold();
    press("Add to the diary");
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    expect(await screen.findByText("The slot is taken.")).toBeTruthy();
    expect(screen.queryByText(ADDED)).toBeNull();
    // The button that had focus has gone: focus stays in the drawer.
    await waitFor(() => { expect(screen.getByRole("dialog").contains(document.activeElement)).toBe(true); });
    expect(screen.getByLabelText("Title").closest("fieldset")?.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "MacLeod supper" } });
    press("Add to the diary");
    await waitFor(() => { expect(createMock).toHaveBeenCalledTimes(3); });
    const [first, second, third] = ids(createMock);
    expect(second).toBe(first);
    expect(third).toMatch(COMMAND_ID);
    expect(third).not.toBe(first);
  });

  it.each([
    [401, "Session expired — please sign in again", "UNAUTHORIZED"],
    [403, "Forbidden", "FORBIDDEN"],
    [429, "Too many requests", "TOO_MANY_REQUESTS"],
    [503, "The sign-in service is slow or not answering, so we could not check who is asking. Try again in a moment", "SIGN_IN_UNAVAILABLE"],
  ])("does not take a signed-out answer, or a limit, for what became of the first one (%i)", async (status, message, code) => {
    createMock.mockRejectedValueOnce(lost())
      // The API ends some of its sentences with a full stop, and some not.
      .mockRejectedValueOnce(new ApiError(status, status === 503 ? `${message}.` : message, code))
      .mockResolvedValueOnce({ title: "MacLeod wedding" });
    const view = drawer();
    fillHold();
    press("Add to the diary");
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    expect(await screen.findByText(`${message}. ${ADDED}`)).toBeTruthy();
    expect(screen.getByLabelText("Title").closest("fieldset")?.disabled).toBe(true);
    press("Ask again");
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledTimes(1); });
    expect(new Set(ids(createMock)).size).toBe(1);
  });

  it("says a first attempt refused for being signed out was refused: nothing was sent before it", async () => {
    createMock.mockRejectedValueOnce(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    drawer();
    fillHold();
    press("Add to the diary");
    expect(await screen.findByText("Session expired — please sign in again")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask again" })).toBeNull();
  });

  it("asks once however often Ask again is pressed", async () => {
    let answer: (value: unknown) => void = () => undefined;
    createMock.mockRejectedValueOnce(lost()).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const view = drawer();
    fillHold();
    press("Add to the diary");
    const ask = await screen.findByRole("button", { name: "Ask again" });
    await waitFor(() => { expect(ask.getAttribute("aria-disabled")).toBe("false"); });
    fireEvent.click(ask);
    fireEvent.click(ask);
    fireEvent.click(ask);
    expect(createMock).toHaveBeenCalledTimes(2);
    act(() => { answer({ title: "MacLeod wedding" }); });
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledTimes(1); });
  });

  const OPEN = { kind: "edit", booking: entry() } as const;
  const INTEREST = { kind: "edit", booking: entry({ kind: "prospect", state: "prospect", rank: null, decisionAt: null, nextAction: null, nextActionDueAt: null }) } as const;
  const landed = { ...entry(), createdAt: "2026-08-01T09:00:00.000Z", updatedAt: "2026-09-01T09:00:00.000Z" };
  it.each([
    { what: "a hold from an enquiry", mode: CONVERT, mock: convertMock, answer: { title: "Elaine Fraser — Wedding" }, act: () => { fillHold(); press("Hold the date"); },
      said: "The Diary did not say whether Elaine Fraser — Wedding was added. Ask again to find out: it is not added twice." },
    { what: "changed details", mode: OPEN, mock: updateMock, answer: landed, said: SAVED,
      act: () => { fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Guild supper" } }); press("Save changes"); } },
    { what: "a decision moved on", mode: OPEN, mock: updateMock, answer: landed, said: SAVED, act: () => { press("Extend to Thu 17 Sept"); } },
    { what: "a confirmation", mode: OPEN, mock: transitionMock, answer: { booking: landed, promotedToFirst: [] }, said: SAVED, act: () => { press("Confirm it"); } },
    { what: "an ending", mode: OPEN, mock: transitionMock, answer: { booking: landed, promotedToFirst: [] }, said: SAVED,
      act: () => { press("Release…"); press("Release it"); } },
    { what: "interest made provisional", mode: INTEREST, mock: transitionMock, answer: { booking: landed, promotedToFirst: [] }, said: SAVED,
      act: () => {
        press("Make it provisional…");
        const step = within(screen.getByRole("group", { name: "Make Guild dinner provisional?" }));
        fireEvent.change(step.getByLabelText("Decision date"), { target: { value: "2026-09-10T12:00" } });
        fireEvent.change(step.getByLabelText("Next action"), { target: { value: "Send the menus" } });
        fireEvent.change(step.getByLabelText("Next action due"), { target: { value: "2026-09-05T10:00" } });
        fireEvent.click(step.getByRole("button", { name: "Make it provisional" }));
      } },
  ])("asks again for $what under the id it first went with, where it was pressed", async ({ mode, mock, answer, act: change, said }) => {
    mock.mockRejectedValueOnce(lost()).mockResolvedValueOnce(answer);
    const view = drawer({ mode });
    change();
    const alert = await screen.findByText(said);
    const ask = screen.getByRole("button", { name: "Ask again" });
    expect(alert.parentElement).toBe(ask.parentElement);
    await waitFor(() => { expect(ask.getAttribute("aria-disabled")).toBe("false"); });
    fireEvent.click(ask);
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledTimes(1); });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock.mock.calls[1]).toEqual(mock.mock.calls[0]);
    expect(ids(mock)[0]).toMatch(COMMAND_ID);
  });

  it("asks again for the same viewing, which an enquiry has once", async () => {
    viewingMock.mockRejectedValueOnce(lost()).mockResolvedValueOnce({ title: "Elaine Fraser — Wedding" });
    const view = drawer({ mode: CONVERT });
    fireEvent.click(screen.getByRole("radio", { name: "Book a viewing" }));
    press("Book the viewing");
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledWith("Booked a viewing: Elaine Fraser — Wedding."); });
    expect(viewingMock.mock.calls[1]).toEqual(viewingMock.mock.calls[0]);
  });

  it("closes with Escape from a question whose outcome is unknown, never back to the booking as if kept", async () => {
    transitionMock.mockRejectedValue(lost());
    const view = drawer({ mode: OPEN });
    press("Release…");
    press("Release it");
    const ask = await screen.findByRole("button", { name: "Ask again" });
    await waitFor(() => { expect(ask.getAttribute("aria-disabled")).toBe("false"); });
    expect(screen.getByRole("button", { name: "Keep it" }).hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(ask, { key: "Escape" });
    expect(view.onClose).toHaveBeenCalledTimes(1);
  });

  it("tells the page what is not known when the drawer goes", async () => {
    createMock.mockRejectedValue(lost());
    const view = drawer();
    fillHold();
    press("Add to the diary");
    await screen.findByRole("button", { name: "Ask again" });
    expect(view.onSaidAfterClosing).not.toHaveBeenCalled();
    view.unmount();
    expect(view.onSaidAfterClosing.mock.calls).toEqual([
      ["The Diary did not say whether MacLeod wedding was saved. Look for it on the board before you do it again."],
    ]);
  });

  it.each([
    ["is never answered", lost(), "The Diary did not say whether MacLeod wedding was saved. Look for it on the board before you do it again."],
    ["is refused", new ApiError(409, "The slot is taken.", "SOMETHING_ELSE"), "MacLeod wedding was not saved. The slot is taken."],
  ])("tells the page of a change still on its way when the drawer went, and that %s", async (_what, failure, said) => {
    let fail: (reason: unknown) => void = () => undefined;
    createMock.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const view = drawer();
    fillHold();
    press("Add to the diary");
    view.unmount();
    expect(view.onSaidAfterClosing).not.toHaveBeenCalled();
    await act(async () => { fail(failure); await Promise.resolve(); });
    expect(view.onSaidAfterClosing.mock.calls).toEqual([[said]]);
  });

  it("says nothing once the answer has come and the drawer goes", async () => {
    createMock.mockRejectedValueOnce(lost()).mockResolvedValueOnce({ title: "MacLeod wedding" });
    const view = drawer();
    fillHold();
    press("Add to the diary");
    fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
    await waitFor(() => { expect(view.onSaved).toHaveBeenCalledTimes(1); });
    view.unmount();
    expect(view.onSaidAfterClosing).not.toHaveBeenCalled();
  });
});

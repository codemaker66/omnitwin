import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RotaIssue, RotaPublishResult, RotaShift, RotaWeek, StaffRecord, StaffUnavailability } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useToastStore } from "../../../../stores/toast-store.js";
import { forgetAllDeskWords, forgetDeskWords, unsavedWordsNamed } from "../../desk-words.js";
import { RotaView } from "../RotaView.js";
import { namesMissingTheirWords } from "../../../../test/control-names.js";
import {
  CALLUM, CALLUM_FRIDAY, HALL, JAMIE, MORAG, MORAG_SATURDAY, RECORDS, SHORT_REST, UNFILLED_BAR, VENUE, WEDDING_EVENT, hallCalendar, record, rotaWeek, shift,
} from "./rota-fixtures.js";

// ---------------------------------------------------------------------------
// The Rota view: Activity while the week loads, a failed load said plainly
// with a way to try again, a shift added from an empty day already filled in
// from the day's function, publishing that says what it will do before it is
// done, a week that changed underneath shown rather than overwritten, and one
// day at a time on a phone.
// ---------------------------------------------------------------------------

const { mocks, media } = vi.hoisted(() => ({
  mocks: {
    week: vi.fn(), calendar: vi.fn(), create: vi.fn(), publish: vi.fn(), updatePerson: vi.fn(),
    update: vi.fn(), remove: vi.fn(), cancel: vi.fn(), keep: vi.fn(), addPerson: vi.fn(), addLeave: vi.fn(),
  },
  media: { phone: false, turnTaking: false },
}));

vi.mock("../../../../api/rota.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/rota.js")>(),
  getRotaWeek: mocks.week,
  createRotaShift: mocks.create,
  publishRotaWeek: mocks.publish,
  updateStaffMember: mocks.updatePerson,
  createStaffMember: mocks.addPerson,
  addUnavailability: mocks.addLeave,
  updateRotaShift: mocks.update,
  removeRotaShift: mocks.remove,
  cancelRotaShift: mocks.cancel,
  keepRotaWarning: mocks.keep,
}));

vi.mock("../../../../api/diary.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../../api/diary.js")>(),
  getCalendar: mocks.calendar,
}));

vi.mock("../../../../hooks/use-media-query.js", () => ({
  useMediaQuery: (query: string): boolean => query.includes("760px") ? media.phone : query.includes("1179px") ? media.turnTaking : false,
}));

function renderView(path = "/dashboard?view=rota&week=2026-10-05"): ReturnType<typeof render> {
  return render(<MemoryRouter initialEntries={[path]}><RotaView /></MemoryRouter>);
}

function lede(container: HTMLElement): string {
  return container.querySelector(".rota__lede")?.textContent ?? "";
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-28T12:00:00.000Z"));
  media.phone = false;
  media.turnTaking = false;
  mocks.week.mockResolvedValue(rotaWeek());
  mocks.calendar.mockResolvedValue(hallCalendar());
  useAuthStore.getState().setUser({
    id: "00000000-0000-4000-8000-0000000000d1", name: "Elaine MacGregor", email: "elaine@tradeshall.example",
    role: "admin", platformRole: "none", venueId: VENUE,
  });
});

afterEach(() => {
  cleanup();
  forgetAllDeskWords();
  vi.useRealTimers();
  useAuthStore.getState().setUser(null);
});

describe("RotaView", () => {
  it("shows Activity while the week loads, then the week with the Diary's functions along the top", async () => {
    let resolveWeek: (week: RotaWeek) => void = () => undefined;
    mocks.week.mockImplementation(() => new Promise<RotaWeek>((resolve) => { resolveWeek = resolve; }));
    const { container } = renderView();
    expect(screen.getByRole("status").textContent).toContain("Loading the rota…");
    expect(mocks.week).toHaveBeenCalledWith(VENUE, "2026-10-05", expect.any(AbortSignal));

    await act(async () => { resolveWeek(rotaWeek()); await Promise.resolve(); });
    expect(await screen.findByRole("heading", { name: "Rota", level: 1 })).toBeDefined();
    expect(screen.getByText("Week of 5 October 2026")).toBeDefined();
    expect(lede(container)).toBe("3 shifts for 2 people. 1 still needs someone.");
    expect(await screen.findByText("Robertson and Kaur wedding")).toBeDefined();
    // A provisional hold is only quiet likely demand, never a Confirmed
    // function; Interest only never holds the room, so it is not shown.
    expect(screen.getByText("Provisional").closest(".rota-fn-likely")).not.toBeNull();
    expect(screen.queryByText(/Enquiry for a ceilidh/u)).toBeNull();
    expect(mocks.calendar).toHaveBeenCalledWith(VENUE, "2026-10-04T23:00:00.000Z", "2026-10-11T23:00:00.000Z", expect.any(AbortSignal));
    // The rota's own line for what is not saved is always there, and says nothing yet.
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("leaves a guest count nobody has stated off a function, and says a stated one", async () => {
    // An event holds 0 until someone gives a count: 0 is not a count of guests.
    const calendar = hallCalendar();
    mocks.calendar.mockResolvedValue({ ...calendar, entries: calendar.entries.map((entry, index) => (index === 0 ? { ...entry, guestCount: 0 } : entry)) });
    const unstated = renderView();
    await screen.findByText("Robertson and Kaur wedding");
    expect(unstated.container.querySelector(".rota-fn__meta")?.textContent).toBe("Grand Hall · 12:00–00:30");
    cleanup();
    mocks.calendar.mockResolvedValue(hallCalendar());
    const stated = renderView();
    await screen.findByText("Robertson and Kaur wedding");
    expect(stated.container.querySelector(".rota-fn__meta")?.textContent).toBe("Grand Hall · 12:00–00:30 · 160 guests");
  });

  it("says plainly when the week cannot be loaded, and loads it on a second try", async () => {
    mocks.week.mockRejectedValueOnce(new ApiError(0, "Network error", "NETWORK_ERROR")).mockResolvedValue(rotaWeek());
    renderView();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The rota could not be loaded. Nothing has changed.");
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Rota", level: 1 })).toBeDefined();
    expect(mocks.week).toHaveBeenCalledTimes(2);
  });

  it("says all shifts are filled when nothing needs someone", async () => {
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [MORAG_SATURDAY] }));
    const { container } = renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(lede(container)).toBe("1 shift for 1 person. All shifts filled.");
  });

  it("adds a shift from an empty day, filled in from that day's Confirmed function", async () => {
    const created = shift({
      id: "00000000-0000-4000-8000-0000000000b9", staffMemberId: JAMIE, role: "av", startsAt: "2026-10-10T10:00:00.000Z",
      endsAt: "2026-10-10T23:30:00.000Z", eventId: WEDDING_EVENT, eventName: "Robertson and Kaur wedding",
    });
    mocks.create.mockResolvedValue(created);
    renderView();
    await screen.findByText("Robertson and Kaur wedding");

    fireEvent.click(screen.getByRole("button", { name: "Add a shift for Jamie Kerr on Saturday 10 October" }));
    const panel = screen.getByRole("complementary", { name: "Shift" });
    expect(within(panel).getByRole("heading", { name: "New shift" })).toBeDefined();
    expect(within(panel).getByLabelText<HTMLSelectElement>("Role").value).toBe("av");
    expect(within(panel).getByLabelText<HTMLInputElement>("Starts").value).toBe("11:00");
    expect(within(panel).getByLabelText<HTMLInputElement>("Ends").value).toBe("00:30");
    expect(within(panel).getByText("13 hours 30 minutes, ending the next day.")).toBeDefined();
    expect(within(panel).getByText("Nobody is told until the week is published.")).toBeDefined();

    // The week is read again once the shift is added. Here that reading never ends, so what is looked at below stands without it.
    mocks.week.mockReturnValue(new Promise<RotaWeek>(() => undefined));
    fireEvent.click(within(panel).getByRole("button", { name: "Add shift" }));
    await waitFor(() => { expect(mocks.create).toHaveBeenCalledTimes(1); });
    expect(mocks.create).toHaveBeenCalledWith(VENUE, {
      staffMemberId: JAMIE, role: "av", startsAt: "2026-10-10T10:00:00.000Z", endsAt: "2026-10-10T23:30:00.000Z",
      breakMinutes: 20, eventId: WEDDING_EVENT, spaceId: HALL, note: null,
    });
    expect(await within(panel).findByText("Added as a draft. Nobody is told until the week is published.")).toBeDefined();
    expect(within(panel).getByRole("heading", { name: "Draft shift" })).toBeDefined();
    // The new shift is on the week at once, before the week is read again.
    expect(screen.getByRole("button", { name: /^Jamie Kerr, Saturday 10 October, 11:00 to 00:30 the next day, av/u })).toBeDefined();
  });

  it("says what publishing will do before it is done, asks, then says what it did", async () => {
    mocks.publish.mockResolvedValue({ published: 2, told: 1, notTold: 0 });
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    const consequence = "Publishes 2 shifts, 1 of them unfilled, and tells Morag Sinclair in the app. One of the shifts carries a warning.";
    // The heading is drawn before the week is read; the week says what publishing does.
    expect(await screen.findByText(consequence)).toBeDefined();
    expect(screen.getByText("Callum Reid has no right-to-work check recorded, so 1 shift stays in draft until one is.")).toBeDefined();

    fireEvent.click(await screen.findByRole("button", { name: "Publish this week" }));
    const question = screen.getByText("Publish the week of 5 October 2026?");
    // The question takes focus, so a second press of Enter cannot publish.
    expect(document.activeElement).toBe(question);
    expect(screen.queryByRole("button", { name: "Publish this week" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Publish and tell 1 person" }));
    expect(await screen.findByText("Published 2 shifts. 1 person has been told in the app.")).toBeDefined();
    const sent = (mocks.publish.mock.calls[0] ?? []) as [string, string, readonly RotaShift[]];
    expect(sent[0]).toBe(VENUE);
    expect(sent[1]).toBe("2026-10-05");
    expect(sent[2].map((one) => one.id)).toEqual([MORAG_SATURDAY.id, UNFILLED_BAR.id]);
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(2); });
  });

  // T-695 api-requests-suppliers-rota-2: the week is read by overlap, so last
  // week's unpublished overnight shift shows on Monday; the server publishes
  // only the shifts that start in the week and refused the whole week for it.
  it("publishes only the week's own drafts when last week's overnight draft runs into Monday", async () => {
    const overnight = shift({ id: "00000000-0000-4000-8000-0000000000b9", staffMemberId: MORAG, role: "bar",
      startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", breakMinutes: 0 });
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [overnight, MORAG_SATURDAY] }));
    mocks.publish.mockResolvedValue({ published: 1, told: 1, notTold: 0 });
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    fireEvent.click(await screen.findByRole("button", { name: "Publish this week" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish and tell 1 person" }));
    expect(await screen.findByText("Published 1 shift. 1 person has been told in the app.")).toBeDefined();
    const sent = (mocks.publish.mock.calls[0] ?? []) as [string, string, readonly RotaShift[]];
    expect(sent[2].map((one) => one.id)).toEqual([MORAG_SATURDAY.id]);
  });

  it("lets the question go with Escape, and puts focus back on the button", async () => {
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    fireEvent.click(await screen.findByRole("button", { name: "Publish this week" }));
    fireEvent.keyDown(screen.getByText("Publish the week of 5 October 2026?"), { key: "Escape" });
    const button = await screen.findByRole("button", { name: "Publish this week" });
    await waitFor(() => { expect(document.activeElement).toBe(button); });
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it("shows the week as it stands when it changed while being published, and publishes nothing", async () => {
    mocks.publish.mockRejectedValue(new ApiError(409, "Something on this week changed a moment ago.", "WEEK_CHANGED"));
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    fireEvent.click(await screen.findByRole("button", { name: "Publish this week" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish and tell 1 person" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("The week changed while you were looking at it, so this press published nothing. Look at how its shifts stand, then publish any that are still drafts.");
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(2); });
  });

  // T-695 review D7, as ruled: last week's overnight draft is published from
  // last week, so this week's "In draft" leaves it out (it agrees with
  // Publish), and a line under Publish points to last week.
  it("leaves last week's overnight draft out of this week's count and points to last week for it", async () => {
    const overnight = shift({ id: "00000000-0000-4000-8000-0000000000c1", staffMemberId: MORAG, role: "bar",
      startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", breakMinutes: 0 });
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [overnight, UNFILLED_BAR] }));
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    await screen.findByText("Publishes 1 shift, unfilled.");
    expect(screen.getByText("In draft").nextElementSibling?.textContent).toBe("1");

    const pointer = screen.getByRole("button", { name: "1 overnight draft from last week: publish it from last week." });
    fireEvent.click(pointer);
    await waitFor(() => { expect(mocks.week).toHaveBeenLastCalledWith(VENUE, "2026-09-28", expect.any(AbortSignal)); });
  });

  it("says how many overnight drafts last week has when there are several", async () => {
    const overnight = (id: string, person: string): RotaShift => shift({ id, staffMemberId: person, role: "bar",
      startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", breakMinutes: 0 });
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [overnight("00000000-0000-4000-8000-0000000000c2", MORAG), overnight("00000000-0000-4000-8000-0000000000c3", JAMIE)] }));
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(await screen.findByRole("button", { name: "2 overnight drafts from last week: publish them from last week." })).toBeDefined();
    expect(screen.getByText("In draft").nextElementSibling?.textContent).toBe("0");
  });

  // T-695 review X2: "In draft" counts every draft that starts in the week,
  // held back or not, so it agrees with Publish, which says the held-back
  // draft stays in draft.
  it("counts a draft of this week that Publish holds back in In draft", async () => {
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [CALLUM_FRIDAY, UNFILLED_BAR] }));
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    await screen.findByText("Publishes 1 shift, unfilled.");
    expect(screen.getByText("Callum Reid has no right-to-work check recorded, so 1 shift stays in draft until one is.")).toBeDefined();
    expect(screen.getByText("In draft").nextElementSibling?.textContent).toBe("2");
  });

  // T-695 review X2: only a draft is pointed at. Last week's overnight shift
  // that is already published, or was cancelled, has nothing left to publish.
  it("points to last week for no carried shift that is published or cancelled", async () => {
    const published = shift({ id: "00000000-0000-4000-8000-0000000000c4", staffMemberId: MORAG, role: "bar",
      startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", breakMinutes: 0,
      status: "published", publishedAt: "2026-10-01T09:00:00.000Z" });
    const cancelled = shift({ id: "00000000-0000-4000-8000-0000000000c5", staffMemberId: JAMIE, role: "bar",
      startsAt: "2026-10-04T21:00:00.000Z", endsAt: "2026-10-05T01:00:00.000Z", breakMinutes: 0,
      status: "cancelled", publishedAt: "2026-10-01T09:00:00.000Z", cancelledAt: "2026-10-02T09:00:00.000Z", cancellationNoticeHours: 60 });
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [published, cancelled, UNFILLED_BAR] }));
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    await screen.findByText("Publishes 1 shift, unfilled.");
    // The published overnight shift is on the week; the cancelled one is not counted.
    const numbers = screen.getByLabelText("This week in numbers");
    expect(within(numbers).getByText("Shifts").nextElementSibling?.textContent).toBe("2");
    expect(within(numbers).getByText("In draft").nextElementSibling?.textContent).toBe("1");
    expect(screen.queryByRole("button", { name: /from last week/u })).toBeNull();
  });

  it("shows one day at a time on a phone, chosen from day tabs", async () => {
    media.phone = true;
    media.turnTaking = true;
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(screen.queryByRole("table")).toBeNull();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(7);
    expect(screen.getByRole("heading", { name: "Monday 5 October", level: 2 })).toBeDefined();

    const saturday = screen.getByRole("tab", { name: "Sat 10 October 2026, 2 shifts" });
    fireEvent.click(saturday);
    expect(screen.getByRole("heading", { name: "Saturday 10 October", level: 2 })).toBeDefined();
    expect(saturday.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: /^Morag Sinclair, Saturday 10 October, 08:30 to 16:00, set-up/u })).toBeDefined();

    fireEvent.keyDown(saturday, { key: "ArrowRight" });
    expect(screen.getByRole("heading", { name: "Sunday 11 October", level: 2 })).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Sun 11 October 2026, 0 shifts" }));
  });

  it("opens today's day on a phone when the displayed week contains today", async () => {
    vi.setSystemTime(new Date("2026-10-07T12:00:00.000Z"));
    media.phone = true;
    renderView();
    expect(await screen.findByRole("heading", { name: "Wednesday 7 October", level: 2 })).toBeDefined();
    expect(screen.getByRole("tab", { name: "Wed 7 October 2026, 0 shifts" }).getAttribute("aria-selected")).toBe("true");
  });

  it("puts a saved staff record on the week at once, so the same change is never offered twice", async () => {
    const callum = RECORDS.find((one) => one.id === CALLUM);
    if (callum === undefined) throw new Error("fixture");
    mocks.updatePerson.mockResolvedValue({ ...callum, rightToWorkCheckedOn: "2026-09-24", revision: 2 });
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    // The week is read again after the save, and that read is still on its way.
    mocks.week.mockImplementation(() => new Promise<RotaWeek>(() => undefined));
    fireEvent.click(screen.getByRole("button", { name: "Callum Reid: open their staff record" }));
    const drawer = screen.getByRole("complementary", { name: "Staff" });
    fireEvent.change(within(drawer).getByLabelText("Right to work checked on"), { target: { value: "2026-09-24" } });
    fireEvent.click(within(drawer).getByRole("button", { name: "Save" }));
    expect(await within(drawer).findByText("Saved.")).toBeDefined();
    expect(within(drawer).getByRole("button", { name: "Save" }).hasAttribute("disabled")).toBe(true);
    expect(within(drawer).getByLabelText<HTMLInputElement>("Right to work checked on").value).toBe("2026-09-24");
    // The save asks for the week again; that read starts in an effect after
    // the render that says "Saved.", so it is waited for, not assumed.
    await vi.waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(2); });
  });

  it("gives the venue floor the published week to read, with nothing to change", async () => {
    mocks.week.mockResolvedValue(rotaWeek({
      access: "read", records: [],
      people: RECORDS.slice(0, 2).map((one) => ({ id: one.id, displayName: one.displayName, employmentType: one.employmentType, skills: one.skills, isActive: true, hasAccount: false })),
      shifts: [shift({ id: MORAG_SATURDAY.id, staffMemberId: MORAG, status: "published", publishedAt: "2026-10-01T09:00:00.000Z" })],
    }));
    renderView();
    // The heading shows while the week loads; wait for the week before saying what it lacks.
    const morag = await screen.findByRole("button", { name: /^Morag Sinclair, Saturday 10 October/u });
    expect(screen.queryByRole("button", { name: "Publish this week" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Staff" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add a shift/u })).toBeNull();
    fireEvent.click(morag);
    const panel = screen.getByRole("complementary", { name: "Shift" });
    expect(within(panel).queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(within(panel).getByText("08:30 to 16:00")).toBeDefined();
  });

  it("shows anyone else on the rota their own shifts, without the Diary", async () => {
    mocks.week.mockResolvedValue(rotaWeek({
      access: "own", records: [],
      people: [{ id: JAMIE, displayName: "Jamie Kerr", employmentType: "agency", skills: ["av"], isActive: true, hasAccount: true }],
      shifts: [shift({ id: "00000000-0000-4000-8000-0000000000b7", staffMemberId: JAMIE, role: "av", status: "published", publishedAt: "2026-10-01T09:00:00.000Z" })],
    }));
    const { container } = renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(lede(container)).toBe("You have 1 shift this week.");
    expect(mocks.calendar).not.toHaveBeenCalled();
    expect(screen.queryByText("Unfilled")).toBeNull();
    expect(screen.queryByRole("button", { name: "Publish this week" })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// What is typed on a shift stays the person's until it is saved or undone by a
// press: a panel closed, a week read again, a colleague's change and an answer
// that comes late, or never, take none of it.
// ---------------------------------------------------------------------------

const NEXT_WEEK = { weekStart: "2026-10-12", from: "2026-10-11T23:00:00.000Z", to: "2026-10-18T23:00:00.000Z" };
const UNFILLED_BAR_NEXT = shift({ id: "00000000-0000-4000-8000-0000000000d2", role: "bar", startsAt: "2026-10-17T17:00:00.000Z", endsAt: "2026-10-17T23:30:00.000Z" });
const NO_ANSWER = new ApiError(0, "Network error", "NETWORK_ERROR");
const MORAG_SHIFT = /^Morag Sinclair, Saturday 10 October, 08:30/u;
const CALLUM_SHIFT = /^Callum Reid, Friday 9 October/u;

async function openShift(name: RegExp): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole("button", { name }));
  return panelNow();
}
const panelNow = (): HTMLElement => screen.getByRole("complementary", { name: "Shift" });
const note = (): HTMLInputElement => within(panelNow()).getByLabelText<HTMLInputElement>("Note");
const type = (words: string): void => { fireEvent.change(note(), { target: { value: words } }); };
const press = (name: string): void => { fireEvent.click(within(panelNow()).getByRole("button", { name })); };
const notSaved = (): readonly string[] => {
  const line = screen.queryByText("Not saved yet:")?.parentElement ?? null;
  return line === null ? [] : within(line).getAllByRole("button").map((button) => button.textContent ?? "");
};
/** The week as the server has it once somebody has changed these shifts. */
function serverHas(...shifts: readonly RotaShift[]): void {
  const others = rotaWeek().shifts.filter((one) => !shifts.some(({ id }) => id === one.id));
  mocks.week.mockResolvedValue(rotaWeek({ shifts: [...shifts, ...others] }));
}
/** A request whose answer the test gives. */
function held<T>(): { readonly promise: Promise<T>; readonly answer: (value: T) => Promise<void>; readonly refuse: (error: Error) => Promise<void> } {
  let settle: (value: T) => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const promise = new Promise<T>((resolve, reject) => { settle = resolve; fail = reject; });
  return {
    promise,
    answer: async (value) => { await act(async () => { settle(value); await Promise.resolve(); }); },
    refuse: async (error) => { await act(async () => { fail(error); await Promise.resolve(); }); },
  };
}

describe("RotaView keeps what is typed on a shift", () => {
  it("through a panel closed and another opened, and names it above the week until it is opened again", async () => {
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    expect(notSaved()).toEqual([]);
    await openShift(CALLUM_SHIFT);
    expect(note().value).toBe("");
    press("Close");
    expect(notSaved()).toEqual(["Morag Sinclair, Saturday 10 October"]);
    fireEvent.click(screen.getByRole("button", { name: "Morag Sinclair, Saturday 10 October" }));
    expect(note().value).toBe("Nut allergy at table 4");
  });

  it("until it is undone by a press, which can itself be taken back", async () => {
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Undo my changes");
    expect(note().value).toBe("");
    expect(document.activeElement).toBe(within(panelNow()).getByRole("button", { name: "Bring them back" }));
    press("Bring them back");
    expect(note().value).toBe("Nut allergy at table 4");
    expect(document.activeElement).toBe(within(panelNow()).getByRole("button", { name: "Undo my changes" }));
    press("Undo my changes");
    press("Close");
    expect(notSaved()).toEqual([]);
  });

  it("when the week is read again under it: a colleague's change shows in the fields left alone, and the cursor stays", async () => {
    mocks.updatePerson.mockResolvedValue(RECORDS[2]);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    note().focus();
    // A failed read is tried again from the page, with the panel open.
    mocks.week.mockRejectedValueOnce(NO_ANSWER);
    mocks.publish.mockResolvedValue({ published: 1, told: 0, notTold: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Publish this week" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish and tell 1 person" }));
    serverHas({ ...MORAG_SATURDAY, breakMinutes: 45, revision: 2, updatedByName: "Gordon Baird" });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    note().focus();
    await waitFor(() => { expect(within(panelNow()).getByLabelText<HTMLInputElement>("Break, minutes").value).toBe("45"); });
    expect(note().value).toBe("Nut allergy at table 4");
    expect(document.activeElement).toBe(note());
    // Nobody else changed the note, so there is nothing to choose between.
    expect(within(panelNow()).queryByText("Gordon Baird changed this too")).toBeNull();
  });

  it("beside a colleague's words for the same thing, both whole, and replaces theirs only by a second press", async () => {
    const theirs = `${"Doors at the side. ".repeat(12)}Wheelchair at table 2.`;
    const newer = { ...MORAG_SATURDAY, note: theirs, revision: 2, updatedByName: "Gordon Baird" };
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Close");
    serverHas(newer);
    // Another save reads the week again, and brings the colleague's words with it.
    await openShift(CALLUM_SHIFT);
    mocks.update.mockResolvedValueOnce({ ...CALLUM_FRIDAY, note: "Side door", revision: 2 });
    type("Side door");
    press("Save changes");
    await within(panelNow()).findByText("Saved.");
    await openShift(MORAG_SHIFT);
    const both = await within(panelNow()).findByRole("region", { name: "Gordon Baird changed this too" });
    expect(both.textContent).toContain(`Recorded now: ${theirs}`);
    expect(both.textContent).toContain("Yours: Nut allergy at table 4");

    mocks.update.mockClear();
    mocks.update.mockResolvedValue({ ...newer, note: "Nut allergy at table 4", revision: 3 });
    press("Save changes");
    expect(within(panelNow()).getByRole("alert").textContent).toBe("Not saved yet: someone else has changed the same thing. Look at both, then save again to put yours in its place.");
    expect(mocks.update).not.toHaveBeenCalled();
    press("Save changes");
    await within(panelNow()).findByText("Saved.");
    expect(mocks.update).toHaveBeenCalledWith(VENUE, MORAG_SATURDAY.id, expect.objectContaining({ note: "Nut allergy at table 4", expectedRevision: 2 }));
  });

  it("when a colleague's change came first: it is sent again on theirs, with only what was typed replaced", async () => {
    const newer = { ...MORAG_SATURDAY, breakMinutes: 45, revision: 2, updatedByName: "Gordon Baird" };
    mocks.update.mockRejectedValueOnce(new ApiError(409, "This shift changed a moment ago.", "SHIFT_CHANGED", newer));
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    serverHas(newer);
    press("Save changes");
    const alert = await within(panelNow()).findByRole("alert");
    expect(alert.textContent).toBe("Someone changed this shift a moment ago, so yours was not saved. Your changes are still here: look at how it stands now, then save again.");
    expect(document.activeElement).toBe(alert);
    expect(note().value).toBe("Nut allergy at table 4");
    mocks.update.mockResolvedValue({ ...newer, note: "Nut allergy at table 4", revision: 3 });
    press("Save changes");
    await within(panelNow()).findByText("Saved.");
    expect(mocks.update).toHaveBeenLastCalledWith(VENUE, MORAG_SATURDAY.id, expect.objectContaining({ note: "Nut allergy at table 4", breakMinutes: 45, expectedRevision: 2 }));
  });

  it("and says it is saved, not refused, when the colleague wrote the same", async () => {
    const same = { ...MORAG_SATURDAY, note: "Side door", revision: 2 };
    mocks.update.mockRejectedValueOnce(new ApiError(409, "This shift changed a moment ago.", "SHIFT_CHANGED", same));
    renderView();
    await openShift(MORAG_SHIFT);
    type("Side door ");
    serverHas(same);
    press("Save changes");
    expect(await within(panelNow()).findByText("The shift already stands as you wrote it.")).toBeDefined();
    expect(within(panelNow()).queryByRole("button", { name: "Undo my changes" })).toBeNull();
  });

  it("when a warning is kept first, and says that the rest is not saved yet", async () => {
    const kept = { ...MORAG_SATURDAY, issues: [], revision: 2 };
    mocks.keep.mockResolvedValue(kept);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Keep as it is…");
    fireEvent.change(within(panelNow()).getByLabelText("Why it stays as it is"), { target: { value: "She asked for this swap" } });
    // The reason too is kept while the panel is closed.
    press("Close");
    await openShift(MORAG_SHIFT);
    expect(within(panelNow()).getByLabelText<HTMLInputElement>("Why it stays as it is").value).toBe("She asked for this swap");
    serverHas(kept);
    press("Keep, with this reason");
    expect(await within(panelNow()).findByText("Kept, with your reason. Your other changes are still here, and not saved yet.")).toBeDefined();
    expect(note().value).toBe("Nut allergy at table 4");
  });

  it("in its own week: another week takes the panel away, and the line above it leads back", async () => {
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [] }) : rotaWeek()));
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    await screen.findByText("Week of 12 October 2026");
    expect(screen.queryByRole("complementary", { name: "Shift" })).toBeNull();
    expect(notSaved()).toEqual(["Morag Sinclair, Saturday 10 October"]);
    fireEvent.click(screen.getByRole("button", { name: "Morag Sinclair, Saturday 10 October" }));
    await screen.findByText("Week of 5 October 2026");
    expect(note().value).toBe("Nut allergy at table 4");
  });

  it("in its own week when a link leads to another one: the panel is not laid over a week it does not belong to", async () => {
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [] }) : rotaWeek()));
    render(
      <MemoryRouter initialEntries={["/dashboard?view=rota&week=2026-10-05"]}>
        <Link to="/dashboard?view=rota&week=2026-10-12">The week after</Link>
        <RotaView />
      </MemoryRouter>,
    );
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    fireEvent.click(screen.getByRole("link", { name: "The week after" }));
    await screen.findByText("Week of 12 October 2026");
    expect(screen.queryByRole("complementary", { name: "Shift" })).toBeNull();
    expect(notSaved()).toEqual(["Morag Sinclair, Saturday 10 October"]);
  });
});

describe("RotaView says what became of a save, where it belongs", () => {
  it("leaves the shift open now alone when the answer for the one before it comes", async () => {
    const first = held<RotaShift>();
    mocks.update.mockReturnValueOnce(first.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Save changes");
    expect(within(panelNow()).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    await openShift(CALLUM_SHIFT);
    type("Side door");
    note().focus();
    const saved = { ...MORAG_SATURDAY, note: "Nut allergy at table 4", revision: 2 };
    serverHas(saved);
    await first.answer(saved);
    expect(await screen.findByText("Morag Sinclair, Saturday 10 October: Saved.")).toBeDefined();
    expect(within(panelNow()).getByText("Callum Reid · Friday 9 October")).toBeDefined();
    expect(note().value).toBe("Side door");
    expect(document.activeElement).toBe(note());
    expect(notSaved()).toEqual([]);
  });

  it("cannot be sent twice by opening the shift again while it is on its way", async () => {
    const first = held<RotaShift>();
    mocks.update.mockReturnValueOnce(first.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Save changes");
    press("Close");
    await openShift(MORAG_SHIFT);
    expect(within(panelNow()).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    expect(note().value).toBe("Nut allergy at table 4");
    const saved = { ...MORAG_SATURDAY, note: "Nut allergy at table 4", revision: 2 };
    serverHas(saved);
    await first.answer(saved);
    expect(await within(panelNow()).findByText("Saved.")).toBeDefined();
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it("names the shift and keeps its words when it is refused after its panel closed", async () => {
    const first = held<RotaShift>();
    mocks.update.mockReturnValueOnce(first.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Save changes");
    press("Close");
    await first.refuse(new ApiError(403, "Only administrators plan the rota.", "FORBIDDEN"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/^Morag Sinclair, Saturday 10 October: /u);
    expect(notSaved()).toEqual(["Morag Sinclair, Saturday 10 October"]);
  });

  it("never adds a shift twice when the answer is lost: the week says that it was added", async () => {
    const added = shift({ id: "00000000-0000-4000-8000-0000000000b9", staffMemberId: JAMIE, role: "av", startsAt: "2026-10-07T08:00:00.000Z",
      endsAt: "2026-10-07T16:00:00.000Z", breakMinutes: 20, spaceId: null, spaceName: null });
    const read = held<RotaWeek>();
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Add a shift for Jamie Kerr on Wednesday 7 October" }));
    fireEvent.change(within(panelNow()).getByLabelText("Starts"), { target: { value: "09:00" } });
    fireEvent.change(within(panelNow()).getByLabelText("Ends"), { target: { value: "17:00" } });
    fireEvent.change(within(panelNow()).getByLabelText("Room"), { target: { value: "" } });
    mocks.create.mockRejectedValue(NO_ANSWER);
    mocks.week.mockReturnValue(read.promise);
    press("Add shift");
    expect((await within(panelNow()).findByRole("alert")).textContent).toBe("No answer came, so nobody can tell yet whether the shift was added. Reading the week again will show it.");
    // Until the week has been read, it cannot be added again.
    expect(within(panelNow()).getByRole("button", { name: "Add shift" }).hasAttribute("disabled")).toBe(true);
    await read.answer(rotaWeek({ shifts: [...rotaWeek().shifts, added] }));
    expect(await within(panelNow()).findByText("Added as a draft: the answer was lost, but the shift is on the rota.")).toBeDefined();
    expect(within(panelNow()).getByRole("heading", { name: "Draft shift" })).toBeDefined();
    press("Close");
    expect(notSaved()).toEqual([]);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("offers to add it again once the week shows that it was not added", async () => {
    mocks.create.mockRejectedValue(NO_ANSWER);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Add a shift for Jamie Kerr on Wednesday 7 October" }));
    type("Bring the long cable");
    press("Add shift");
    expect(await within(panelNow()).findByText("No answer came, and no shift just like it is on the rota as it has just been read. Look first for one that somebody may have changed since, then add it again if it is still needed.")).toBeDefined();
    expect(note().value).toBe("Bring the long cable");
    expect(within(panelNow()).getByRole("button", { name: "Add shift" }).hasAttribute("disabled")).toBe(false);
  });

  /** Jamie's shift on a Wednesday, nine to five, as the server has it: added by the person signed in. */
  const jamies = (id: string, date: string): RotaShift => shift({ id: `00000000-0000-4000-8000-0000000000${id}`, staffMemberId: JAMIE, role: "av",
    startsAt: `${date}T08:00:00.000Z`, endsAt: `${date}T16:00:00.000Z`, breakMinutes: 20, spaceId: null, spaceName: null, updatedByName: "Elaine MacGregor" });
  /** The week on screen, and the one after it, as the server has them. */
  function weeksHave(here: readonly RotaShift[], next: readonly RotaShift[]): void {
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [...next] }) : rotaWeek({ shifts: [...rotaWeek().shifts, ...here] })));
  }
  /** Adds Jamie's shift from this week's panel, on the day given, and the answer is lost. */
  async function addUnanswered(date: string): Promise<void> {
    mocks.create.mockRejectedValue(NO_ANSWER);
    fireEvent.click(await screen.findByRole("button", { name: "Add a shift for Jamie Kerr on Wednesday 7 October" }));
    for (const [label, value] of [["Day", date], ["Starts", "09:00"], ["Ends", "17:00"], ["Room", ""]] as const) {
      fireEvent.change(within(panelNow()).getByLabelText(label), { target: { value } });
    }
    press("Add shift");
    await within(panelNow()).findByRole("alert");
  }
  const NEW_SHIFT = "New shift, Jamie Kerr, Wednesday 7 October";

  it("takes no older shift for one lost in another week: that week says there is one just like it, and the words stay", async () => {
    weeksHave([], [jamies("b8", "2026-10-14")]);
    renderView();
    await addUnanswered("2026-10-14");
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    await screen.findByText("Week of 12 October 2026");
    expect(screen.getByText(`${NEW_SHIFT}: No answer came. A shift just like it is on this week's rota, and nobody can tell whether it is this one or another: look before you add it again.`)).toBeDefined();
    expect(notSaved()).toEqual([NEW_SHIFT]);
    fireEvent.click(screen.getByRole("button", { name: NEW_SHIFT }));
    await screen.findByText("Week of 5 October 2026");
    expect(within(panelNow()).getByLabelText<HTMLInputElement>("Day").value).toBe("2026-10-14");
    expect(within(panelNow()).getByRole("button", { name: "Add shift" }).hasAttribute("disabled")).toBe(false);
  });

  it("goes on to the shift that was added when the new one is opened again from another week, never to a blank one", async () => {
    weeksHave([], []);
    renderView();
    await screen.findByText("Week of 5 October 2026");
    mocks.week.mockRejectedValue(NO_ANSWER);
    await addUnanswered("2026-10-07");
    weeksHave([jamies("b9", "2026-10-07")], []);
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    await screen.findByText("Week of 12 October 2026");
    fireEvent.click(screen.getByRole("button", { name: NEW_SHIFT }));
    await screen.findByText("Week of 5 October 2026");
    expect(screen.getByText(`${NEW_SHIFT}: Added as a draft: the answer was lost, but the shift is on the rota.`)).toBeDefined();
    expect(within(panelNow()).getByRole("heading", { name: "Draft shift" })).toBeDefined();
    expect(within(panelNow()).queryByRole("button", { name: "Add shift" })).toBeNull();
    expect(notSaved()).toEqual([]);
  });

  it("cannot add a shift again whose answer was lost, for another week either, until its own week has been read", async () => {
    weeksHave([], []);
    renderView();
    await addUnanswered("2026-10-14");
    const adds = (): HTMLElement => within(panelNow()).getByRole("button", { name: "Add shift" });
    // This week has been read again since, and says nothing of the other one.
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(2); });
    expect(adds().hasAttribute("disabled")).toBe(true);
    const why = within(panelNow()).getByText("This shift cannot be added again until you have opened the week of 12 October: nobody can tell yet whether it was added.");
    expect(adds().getAttribute("aria-describedby")).toBe(why.id);
    type("Bring the long cable");
    const form = adds().closest("form");
    if (form === null) throw new Error("the button has no form");
    fireEvent.submit(form);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    await screen.findByText("Week of 12 October 2026");
    expect(screen.getByText(`${NEW_SHIFT}: No answer came, and no shift just like it is on the rota as it has just been read. Look first for one that somebody may have changed since, then add it again if it is still needed.`)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: NEW_SHIFT }));
    await screen.findByText("Week of 5 October 2026");
    expect(note().value).toBe("Bring the long cable");
    expect(adds().hasAttribute("disabled")).toBe(false);
    expect(within(panelNow()).queryByText(/cannot be added again/u)).toBeNull();
  });

  it("reads the week again when a change has no answer, and says that it is there", async () => {
    mocks.update.mockRejectedValue(NO_ANSWER);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    serverHas({ ...MORAG_SATURDAY, note: "Nut allergy at table 4", revision: 2 });
    press("Save changes");
    expect(await within(panelNow()).findByText("Saved: the answer was lost, but your changes are on the rota.")).toBeDefined();
    expect(within(panelNow()).getByRole("button", { name: "Save changes" }).hasAttribute("disabled")).toBe(true);
  });

  it("shows on a phone, over the panel, that the week could not be read again, with a way to try", async () => {
    media.phone = true;
    media.turnTaking = true;
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "Sat 10 October 2026, 2 shifts" }));
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    mocks.update.mockRejectedValue(NO_ANSWER);
    mocks.week.mockRejectedValueOnce(NO_ANSWER);
    press("Save changes");
    const again = await within(panelNow()).findByRole("button", { name: "Try again" });
    expect(note().value).toBe("Nut allergy at table 4");
    fireEvent.click(again);
    expect(await within(panelNow()).findByText("No answer came, and your changes are not on the rota as it has just been read. They are still here: save them again.")).toBeDefined();
  });

  it("puts focus back on the shift on a phone, once the week is in view again", async () => {
    media.phone = true;
    media.turnTaking = true;
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "Sat 10 October 2026, 2 shifts" }));
    const trigger = screen.getByRole("button", { name: MORAG_SHIFT });
    // A browser gives no focus to what is hidden; the test page does, so it is watched for.
    const focus = vi.spyOn(trigger, "focus").mockImplementation(() => { expect(trigger.closest("[hidden]")).toBeNull(); });
    fireEvent.click(trigger);
    press("Close");
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("takes a removed draft off the week at once, before the week is read again", async () => {
    mocks.remove.mockResolvedValue(undefined);
    renderView();
    await openShift(MORAG_SHIFT);
    mocks.week.mockImplementation(() => new Promise<RotaWeek>(() => undefined));
    press("Remove…");
    press("Remove");
    expect(await screen.findByText("Removed the draft. Nobody had been told of it.")).toBeDefined();
    expect(screen.queryByRole("button", { name: MORAG_SHIFT })).toBeNull();
  });

  it("does not leave a shift saved into another week on this one", async () => {
    const moved = { ...MORAG_SATURDAY, startsAt: "2026-10-17T07:30:00.000Z", endsAt: "2026-10-17T15:00:00.000Z", revision: 2 };
    mocks.update.mockResolvedValue(moved);
    renderView();
    await openShift(MORAG_SHIFT);
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [UNFILLED_BAR, CALLUM_FRIDAY] }));
    fireEvent.change(within(panelNow()).getByLabelText("Day"), { target: { value: "2026-10-17" } });
    press("Save changes");
    expect(await within(panelNow()).findByText("Saved.")).toBeDefined();
    expect(within(panelNow()).getByText("Morag Sinclair · Saturday 17 October")).toBeDefined();
    expect(within(panelNow()).queryByText(/no longer on this week/u)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Morag Sinclair, Saturday/u })).toBeNull();
  });

  it("counts a shift saved into another week out of this one before the week is read again", async () => {
    mocks.update.mockResolvedValue({ ...MORAG_SATURDAY, startsAt: "2026-10-17T07:30:00.000Z", endsAt: "2026-10-17T15:00:00.000Z", revision: 2 });
    const { container } = renderView();
    await openShift(MORAG_SHIFT);
    expect(lede(container)).toMatch(/^3 shifts for 2 people\./u);
    mocks.week.mockReturnValue(new Promise(() => undefined));
    fireEvent.change(within(panelNow()).getByLabelText("Day"), { target: { value: "2026-10-17" } });
    press("Save changes");
    expect(await within(panelNow()).findByText("Saved.")).toBeDefined();
    expect(lede(container)).toMatch(/^2 shifts for 1 person\./u);
  });

  it("does not bring back words let go at Sign Out while their save was on its way", async () => {
    const first = held<RotaShift>();
    mocks.update.mockReturnValueOnce(first.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Save changes");
    const person = useAuthStore.getState().user?.id ?? "";
    act(() => { forgetDeskWords(person); });
    await first.refuse(new ApiError(403, "Only administrators plan the rota.", "FORBIDDEN"));
    expect(unsavedWordsNamed(person)).toEqual([]);
  });

  it("does not put older words back, or let go of the save, while a new shift is on its way", async () => {
    mocks.create.mockReturnValue(held<RotaShift>().promise);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Add a shift for Jamie Kerr on Wednesday 7 October" }));
    type("Bring the long cable");
    press("Undo my changes");
    press("Add shift");
    expect(within(panelNow()).getByRole("button", { name: "Bring them back" }).hasAttribute("disabled")).toBe(true);
    press("Bring them back");
    expect(within(panelNow()).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("stays closed to a second save when Escape puts a reason away during the first", async () => {
    mocks.update.mockReturnValue(held<RotaShift>().promise);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Keep as it is…");
    press("Save changes");
    fireEvent.keyDown(within(panelNow()).getByLabelText("Why it stays as it is"), { key: "Escape" });
    expect(within(panelNow()).getByRole("button", { name: "Saving…" }).hasAttribute("disabled")).toBe(true);
  });

  const MORAG_LINE = "Morag Sinclair, Saturday 10 October";
  const reason = (): HTMLInputElement => within(panelNow()).getByLabelText<HTMLInputElement>("Why it stays as it is");
  const typeReason = (words: string): void => { fireEvent.change(reason(), { target: { value: words } }); };

  it("keeps what was typed on a draft that was opened again while it was being removed", async () => {
    const sent = held<undefined>();
    mocks.remove.mockReturnValueOnce(sent.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    type("Keys at the side door");
    press("Remove…");
    press("Remove");
    press("Close");
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [UNFILLED_BAR, CALLUM_FRIDAY] }));
    await sent.answer(undefined);
    expect(screen.getByText("Removed the draft. Nobody had been told of it.")).toBeDefined();
    expect(notSaved()).toEqual([MORAG_LINE]);
    fireEvent.click(screen.getByRole("button", { name: MORAG_LINE }));
    expect(note().value).toBe("Nut allergy at table 4");
  });

  it("keeps what was typed on a shift that was opened again while it was being cancelled, and shows it there", async () => {
    const published: RotaShift = { ...MORAG_SATURDAY, issues: [], status: "published", publishedAt: "2026-09-25T09:00:00.000Z", revision: 2 };
    serverHas(published);
    const sent = held<RotaShift>();
    mocks.cancel.mockReturnValueOnce(sent.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    press("Cancel this shift…");
    press("Cancel the shift");
    press("Close");
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    const cancelled: RotaShift = { ...published, status: "cancelled", cancelledAt: "2026-09-28T12:00:00.000Z", cancellationNoticeHours: 283, revision: 3 };
    serverHas(cancelled);
    await sent.answer(cancelled);
    expect(within(panelNow()).getByText("Cancelled. Morag Sinclair has been told in the app.")).toBeDefined();
    expect(within(panelNow()).getByRole("region", { name: "What you had typed" }).textContent).toContain("Nut allergy at table 4");
  });

  it("lets go of what went with a removed draft, also when its week was read again meanwhile", async () => {
    const [read, sent] = [held<RotaWeek>(), held<undefined>()];
    mocks.keep.mockRejectedValueOnce(new ApiError(403, "Only administrators plan the rota.", "FORBIDDEN"));
    mocks.remove.mockReturnValueOnce(sent.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    press("Keep as it is…");
    typeReason("She asked for this swap");
    mocks.week.mockReturnValueOnce(read.promise);
    press("Keep, with this reason");
    expect(await within(panelNow()).findByRole("alert")).toBeDefined();
    press("Remove…");
    press("Remove");
    await read.answer(rotaWeek());
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [UNFILLED_BAR, CALLUM_FRIDAY] }));
    await sent.answer(undefined);
    expect(screen.getByText("Removed the draft. Nobody had been told of it.")).toBeDefined();
    expect(notSaved()).toEqual([]);
  });

  it("holds the reason for keeping a warning while it is on its way: not called unsaved, and not sent twice", async () => {
    const sent = held<RotaShift>();
    mocks.keep.mockReturnValueOnce(sent.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    press("Keep as it is…");
    typeReason("She asked for this swap");
    press("Keep, with this reason");
    // Said where it was pressed, and only there.
    expect(within(panelNow()).getByRole("button", { name: "Saving…" }).closest("form")?.contains(reason())).toBe(true);
    press("Close");
    expect(notSaved()).toEqual([]);
    await openShift(MORAG_SHIFT);
    expect(reason().value).toBe("She asked for this swap");
    const again = within(panelNow()).getByRole("button", { name: "Keep, with this reason" });
    expect(again.hasAttribute("disabled")).toBe(true);
    fireEvent.click(again);
    const kept = { ...MORAG_SATURDAY, issues: [], revision: 2 };
    serverHas(kept);
    await sent.answer(kept);
    expect(await within(panelNow()).findByText("Kept, with your reason.")).toBeDefined();
    expect(mocks.keep).toHaveBeenCalledTimes(1);
    press("Close");
    expect(notSaved()).toEqual([]);
  });

  it("does not bring back a reason put away while the one for another warning was on its way", async () => {
    const NO_DAY_OFF: RotaIssue = { code: "no_day_off", severity: "warning", kept: null, short: "No day off", message: "Morag Sinclair would have no day off this week." };
    const twoWarnings: RotaShift = { ...MORAG_SATURDAY, issues: [SHORT_REST, NO_DAY_OFF] };
    serverHas(twoWarnings);
    const sent = held<RotaShift>();
    mocks.keep.mockReturnValueOnce(sent.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    const [first] = within(panelNow()).getAllByRole("button", { name: "Keep as it is…" });
    if (first !== undefined) fireEvent.click(first);
    typeReason("She asked for this swap");
    press("Keep as it is…");
    typeReason("She is on holiday from Sunday");
    press("Keep, with this reason");
    press("Close");
    await openShift(MORAG_SHIFT);
    expect(reason().value).toBe("She asked for this swap");
    fireEvent.keyDown(reason(), { key: "Escape" });
    const kept: RotaShift = { ...twoWarnings, revision: 2, issues: [SHORT_REST, { ...NO_DAY_OFF,
      kept: { code: "no_day_off", reason: "She is on holiday from Sunday", byUserId: null, byName: "Elaine MacGregor", at: "2026-09-28T12:00:00.000Z" } }] };
    serverHas(kept);
    await sent.answer(kept);
    expect(within(panelNow()).getByText("Kept, with your reason.")).toBeDefined();
    press("Close");
    expect(notSaved()).toEqual([]);
  });

  it("offers a reason again, and lists it, when keeping the warning was refused", async () => {
    const sent = held<RotaShift>();
    mocks.keep.mockReturnValueOnce(sent.promise);
    renderView();
    await openShift(MORAG_SHIFT);
    press("Keep as it is…");
    typeReason("She asked for this swap");
    press("Keep, with this reason");
    press("Close");
    await sent.refuse(new ApiError(403, "Only administrators plan the rota.", "FORBIDDEN"));
    expect(notSaved()).toEqual([MORAG_LINE]);
    await openShift(MORAG_SHIFT);
    expect(reason().value).toBe("She asked for this swap");
    expect(within(panelNow()).getByRole("button", { name: "Keep, with this reason" }).hasAttribute("disabled")).toBe(false);
  });

  it("says that a shift somebody removed is gone, and keeps the words typed on it", async () => {
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    mocks.update.mockRejectedValue(new ApiError(404, "Shift not found.", "NOT_FOUND"));
    mocks.week.mockResolvedValue(rotaWeek({ shifts: [UNFILLED_BAR, CALLUM_FRIDAY] }));
    press("Save changes");
    expect(await within(panelNow()).findByText("This shift is no longer on this week's rota: somebody has removed it, or moved it to another week.")).toBeDefined();
    expect(note().value).toBe("Nut allergy at table 4");
  });
});

describe("RotaView keeps what is typed on a staff record", () => {
  it("when the drawer is closed, and says there what became of a save it was waiting for", async () => {
    const callum = RECORDS.find((one) => one.id === CALLUM);
    if (callum === undefined) throw new Error("fixture");
    const first = held<typeof callum>();
    mocks.updatePerson.mockReturnValueOnce(first.promise);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Callum Reid: open their staff record" }));
    const drawer = (): HTMLElement => screen.getByRole("complementary", { name: "Staff" });
    fireEvent.change(within(drawer()).getByLabelText("Phone"), { target: { value: "07700 900123" } });
    fireEvent.click(within(drawer()).getByRole("button", { name: "Close staff" }));
    expect(notSaved()).toEqual(["Callum Reid's record"]);
    fireEvent.click(screen.getByRole("button", { name: "Callum Reid's record" }));
    expect(within(drawer()).getByLabelText<HTMLInputElement>("Phone").value).toBe("07700 900123");
    fireEvent.click(within(drawer()).getByRole("button", { name: "Save" }));
    fireEvent.click(within(drawer()).getByRole("button", { name: "Close staff" }));
    const saved = { ...callum, phone: "07700 900123", revision: 2 };
    mocks.week.mockResolvedValue(rotaWeek({ records: [...RECORDS.filter((one) => one.id !== CALLUM), saved] }));
    await first.answer(saved);
    expect(await screen.findByText("Callum Reid: Saved.")).toBeDefined();
    expect(notSaved()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Another desk is opened while a save is on its way. The rota that sent it has
// gone, so its end is said in a notice, by name, and the rota on screen, come
// back to meanwhile, reads its week again and offers nothing twice.
// ---------------------------------------------------------------------------

describe("RotaView left during a save and come back to", () => {
  const NEW_SHIFT = "New shift, Jamie Kerr, Wednesday 7 October";
  const CELL = "Add a shift for Jamie Kerr on Wednesday 7 October";
  const ADDED = "Added as a draft. Nobody is told until the week is published.";
  const added = shift({ id: "00000000-0000-4000-8000-0000000000b9", staffMemberId: JAMIE, role: "av", startsAt: "2026-10-07T08:00:00.000Z",
    endsAt: "2026-10-07T16:00:00.000Z", breakMinutes: 20, spaceId: null, spaceName: null, note: "Bring the long cable", updatedByName: "Elaine MacGregor" });
  const rhona = record({ id: "00000000-0000-4000-8000-0000000000a9", displayName: "Rhona Bell" });
  const leave: StaffUnavailability = { id: "00000000-0000-4000-8000-0000000000f1", staffMemberId: CALLUM, startsAt: "2026-10-04T23:00:00.000Z",
    endsAt: "2026-10-05T23:00:00.000Z", reason: "leave", note: "A family wedding" };

  const notices = (): readonly unknown[] => useToastStore.getState().toasts.map(({ message, type: kind, stays, person }) =>
    ({ message, kind, stays: stays === true, own: person === useAuthStore.getState().user?.id }));
  const staff = (): HTMLElement => screen.getByRole("complementary", { name: "Staff" });
  const inStaff = (name: string): HTMLElement => within(staff()).getByRole("button", { name });
  const addShift = (): HTMLElement => within(panelNow()).getByRole("button", { name: /^(?:Add shift|Saving…)$/u });

  /** Opens Jamie's Wednesday, asks for nine to five with a note, and leaves the desk before the answer. */
  async function sendAndLeave(): Promise<ReturnType<typeof held<RotaShift>>> {
    const sent = held<RotaShift>();
    mocks.create.mockReturnValueOnce(sent.promise);
    const left = renderView();
    fireEvent.click(await screen.findByRole("button", { name: CELL }));
    for (const [label, value] of [["Starts", "09:00"], ["Ends", "17:00"], ["Room", ""]] as const) {
      fireEvent.change(within(panelNow()).getByLabelText(label), { target: { value } });
    }
    type("Bring the long cable");
    press("Add shift");
    left.unmount();
    return sent;
  }
  /** Opens the rota again and, in it, the same day. */
  async function comeBack(): Promise<number> {
    renderView();
    const cell = await screen.findByRole("button", { name: CELL });
    // On its way, so it is not among what is waiting to be saved.
    expect(notSaved()).toEqual([]);
    fireEvent.click(cell);
    expect(addShift().textContent).toBe("Saving…");
    return mocks.week.mock.calls.length;
  }
  const readAgain = async (reads: number): Promise<void> => {
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(reads + 1); });
  };

  it("goes on to the shift that was added, says so by name, and reads the week again", async () => {
    const sent = await sendAndLeave();
    const reads = await comeBack();
    serverHas(added);
    await sent.answer(added);
    expect(notices()).toEqual([{ message: `${NEW_SHIFT}: ${ADDED}`, kind: "success", stays: false, own: true }]);
    expect(within(panelNow()).getByRole("heading", { name: "Draft shift" })).toBeDefined();
    expect(within(panelNow()).getByText(ADDED)).toBeDefined();
    expect(within(panelNow()).queryByRole("button", { name: "Add shift" })).toBeNull();
    await readAgain(reads);
    expect(await screen.findByRole("button", { name: /^Jamie Kerr, Wednesday 7 October, 09:00/u })).toBeDefined();
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });

  it("never offers a shift again whose answer was lost: the week is read, and it is there", async () => {
    const sent = await sendAndLeave();
    const reads = await comeBack();
    serverHas(added);
    await sent.refuse(NO_ANSWER);
    expect(notices()).toEqual([{ kind: "error", stays: true, own: true,
      message: `${NEW_SHIFT}: No answer came, so nobody can tell yet whether the shift was added. Reading the week again will show it. What you typed is kept on the rota.` }]);
    await readAgain(reads);
    expect(await within(panelNow()).findByText("Added as a draft: the answer was lost, but the shift is on the rota.")).toBeDefined();
    expect(within(panelNow()).getByRole("heading", { name: "Draft shift" })).toBeDefined();
    expect(within(panelNow()).queryByRole("button", { name: "Add shift" })).toBeNull();
  });

  it("leaves the shift that was opened meanwhile alone", async () => {
    const sent = await sendAndLeave();
    renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    note().focus();
    const reads = mocks.week.mock.calls.length;
    serverHas(added);
    await sent.answer(added);
    await readAgain(reads);
    expect(await screen.findByRole("button", { name: /^Jamie Kerr, Wednesday 7 October, 09:00/u })).toBeDefined();
    expect(note().value).toBe("Nut allergy at table 4");
    expect(document.activeElement).toBe(note());
  });

  it("says a refusal by name in a notice that stays, and has the words there on return", async () => {
    const sent = held<RotaShift>();
    mocks.update.mockReturnValueOnce(sent.promise);
    const left = renderView();
    await openShift(MORAG_SHIFT);
    type("Nut allergy at table 4");
    press("Save changes");
    left.unmount();
    await sent.refuse(new ApiError(422, "The shift must end after it starts.", "VALIDATION_ERROR"));
    await waitFor(() => {
      expect(notices()).toEqual([{ kind: "error", stays: true, own: true,
        message: "Morag Sinclair, Saturday 10 October: The shift must end after it starts. What you typed is kept on the rota." }]);
    });
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(notSaved()).toEqual(["Morag Sinclair, Saturday 10 October"]);
  });

  /** Adds Rhona from the drawer, leaves the desk before the answer, and opens the same form again. */
  async function addRhona(): Promise<ReturnType<typeof held<StaffRecord>>> {
    const sent = held<StaffRecord>();
    mocks.addPerson.mockReturnValueOnce(sent.promise);
    const left = renderView();
    const openForm = async (): Promise<void> => {
      fireEvent.click(await screen.findByRole("button", { name: "Staff" }));
      fireEvent.click(inStaff("Add a person"));
    };
    await openForm();
    fireEvent.change(within(staff()).getByLabelText("Name"), { target: { value: "Rhona Bell" } });
    fireEvent.click(inStaff("Add to the rota"));
    left.unmount();
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(notSaved()).toEqual([]);
    await openForm();
    expect(inStaff("Saving…").hasAttribute("disabled")).toBe(true);
    mocks.week.mockResolvedValue(rotaWeek({ records: [...RECORDS, rhona] }));
    return sent;
  }

  it("goes on to the person who was added, and has no blank form to add them again", async () => {
    const sent = await addRhona();
    const reads = mocks.week.mock.calls.length;
    await sent.answer(rhona);
    expect(notices()).toEqual([{ message: "Rhona Bell: Added Rhona Bell to the rota.", kind: "success", stays: false, own: true }]);
    expect(within(staff()).getByRole("heading", { name: "Rhona Bell" })).toBeDefined();
    expect(within(staff()).getByText("Added Rhona Bell to the rota.")).toBeDefined();
    expect(within(staff()).queryByRole("button", { name: "Add to the rota" })).toBeNull();
    await readAgain(reads);
  });

  it("warns where the person is, and in a notice that stays, when nobody can tell whether they were added", async () => {
    const sent = await addRhona();
    const reads = mocks.week.mock.calls.length;
    await sent.refuse(NO_ANSWER);
    const warning = "No answer came, so nobody can tell whether they were added. Look for them in the staff list before you add them again.";
    expect(notices()).toEqual([{ message: `A new person: ${warning} What you typed is kept on the rota.`, kind: "error", stays: true, own: true }]);
    expect(within(staff()).getByRole("alert").textContent).toBe(warning);
    expect(within(staff()).getByLabelText<HTMLInputElement>("Name").value).toBe("Rhona Bell");
    // The list it sends them to has been read again since.
    await readAgain(reads);
    fireEvent.click(inStaff("All staff"));
    expect(await within(staff()).findByRole("button", { name: /^Rhona Bell/u })).toBeDefined();
  });

  /** Records leave for Callum, leaves the desk before the answer, and opens his record again. */
  async function recordLeave(): Promise<ReturnType<typeof held<undefined>>> {
    const sent = held<undefined>();
    mocks.addLeave.mockReturnValueOnce(sent.promise);
    const left = renderView();
    const openRecord = async (): Promise<void> => { fireEvent.click(await screen.findByRole("button", { name: "Callum Reid: open their staff record" })); };
    await openRecord();
    fireEvent.change(within(staff()).getByLabelText("Note"), { target: { value: "A family wedding" } });
    fireEvent.click(inStaff("Record"));
    left.unmount();
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(notSaved()).toEqual([]);
    await openRecord();
    expect(inStaff("Recording…").hasAttribute("disabled")).toBe(true);
    mocks.week.mockResolvedValue(rotaWeek({ unavailability: [leave] }));
    return sent;
  }

  it("says beside the leave form that it was recorded, and lists it, rather than leaving a blank form without a word", async () => {
    const sent = await recordLeave();
    const reads = mocks.week.mock.calls.length;
    await sent.answer(undefined);
    const said = "On leave recorded for Callum Reid. Shifts on those days now say so.";
    expect(notices()).toEqual([{ message: `Leave for Callum Reid: ${said}`, kind: "success", stays: false, own: true }]);
    expect(within(staff()).getByText(said)).toBeDefined();
    await readAgain(reads);
    expect(await within(staff()).findByRole("button", { name: /^Remove on leave/u })).toBeDefined();
  });

  it("does not record a leave twice from the blank form that is there on return", async () => {
    const sent = await recordLeave();
    await sent.answer(undefined);
    expect(within(staff()).getByLabelText<HTMLInputElement>("Note").value).toBe("");
    fireEvent.click(inStaff("Record"));
    expect(mocks.addLeave).toHaveBeenCalledTimes(1);
  });

  it("warns beside the leave form when nobody can tell whether it was recorded, over a week read again", async () => {
    const sent = await recordLeave();
    const reads = mocks.week.mock.calls.length;
    await sent.refuse(NO_ANSWER);
    const warning = "No answer came, so nobody can tell whether it was recorded. Look at those days on the rota before you record it again.";
    expect(notices()).toEqual([{ message: `Leave for Callum Reid: ${warning} What you typed is kept on the rota.`, kind: "error", stays: true, own: true }]);
    expect(within(staff()).getByRole("alert").textContent).toBe(warning);
    expect(within(staff()).getByLabelText<HTMLInputElement>("Note").value).toBe("A family wedding");
    await readAgain(reads);
    expect(await within(staff()).findByRole("button", { name: /^Remove on leave/u })).toBeDefined();
  });

  it("goes on to the shift that was added while a link had led to another week, never to a blank new one", async () => {
    let here: readonly RotaShift[] = rotaWeek().shifts;
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [] }) : rotaWeek({ shifts: [...here] })));
    const sent = held<RotaShift>();
    mocks.create.mockReturnValueOnce(sent.promise);
    render(
      <MemoryRouter initialEntries={["/dashboard?view=rota&week=2026-10-05"]}>
        <Link to="/dashboard?view=rota&week=2026-10-12">The week after</Link>
        <Link to="/dashboard?view=rota&week=2026-10-05">This one</Link>
        <RotaView />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: CELL }));
    type("Bring the long cable");
    press("Add shift");
    fireEvent.click(screen.getByRole("link", { name: "The week after" }));
    await screen.findByText("Week of 12 October 2026");
    here = [...here, added];
    await sent.answer(added);
    expect(screen.getByText(`${NEW_SHIFT}: ${ADDED}`)).toBeDefined();
    fireEvent.click(screen.getByRole("link", { name: "This one" }));
    await screen.findByText("Week of 5 October 2026");
    expect(within(panelNow()).getByRole("heading", { name: "Draft shift" })).toBeDefined();
    expect(within(panelNow()).queryByRole("button", { name: "Add shift" })).toBeNull();
    // The rota never went, so nothing is said in a notice as well.
    expect(notices()).toEqual([]);
  });

  it("goes on to a person added while the drawer was closed and opened again, and says it once, there", async () => {
    const sent = held<StaffRecord>();
    mocks.addPerson.mockReturnValueOnce(sent.promise);
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Staff" }));
    fireEvent.click(inStaff("Add a person"));
    fireEvent.change(within(staff()).getByLabelText("Name"), { target: { value: "Rhona Bell" } });
    fireEvent.click(inStaff("Add to the rota"));
    fireEvent.click(inStaff("Close staff"));
    fireEvent.click(screen.getByRole("button", { name: "Staff" }));
    fireEvent.click(inStaff("Add a person"));
    mocks.week.mockResolvedValue(rotaWeek({ records: [...RECORDS, rhona] }));
    await sent.answer(rhona);
    expect(within(staff()).getByRole("heading", { name: "Rhona Bell" })).toBeDefined();
    expect(within(staff()).queryByRole("button", { name: "Add to the rota" })).toBeNull();
    expect(screen.getAllByText(/Added Rhona Bell to the rota\.$/u)).toHaveLength(1);
    expect(notices()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Publishing tells people, so what became of it is never guessed at: a press
// whose answer is lost is said to be one, and the week read again says whether
// its shifts are published.
// ---------------------------------------------------------------------------

describe("RotaView says what became of publishing", () => {
  const NOBODY_CAN_TELL = "No answer came, so nobody can tell whether the week was published. Look at how its shifts stand before you publish again.";
  const LANDED = "The answer was lost, but the rota as it has just been read has the 2 shifts published. The people on them have been told in the app.";
  const NOT_LANDED = "No answer came, and the 2 shifts are still drafts on the rota as it has just been read, so nobody has been told. Publish the week again.";
  const isPublished = (one: RotaShift): RotaShift => ({ ...one, status: "published", revision: one.revision + 1, publishedAt: "2026-09-28T12:00:00.000Z" });
  const PUBLISHED = [isPublished(MORAG_SATURDAY), isPublished(UNFILLED_BAR)] as const;
  const notices = (): readonly unknown[] => useToastStore.getState().toasts.map(({ message, type: kind, stays, person }) =>
    ({ message, kind, stays: stays === true, own: person === useAuthStore.getState().user?.id }));

  async function pressPublish(): Promise<void> {
    fireEvent.click(await screen.findByRole("button", { name: "Publish this week" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish and tell 1 person" }));
  }
  /** Presses Publish, and holds its answer. */
  async function sendPublish(): Promise<ReturnType<typeof held<RotaPublishResult>>> {
    const sent = held<RotaPublishResult>();
    mocks.publish.mockReturnValueOnce(sent.promise);
    await pressPublish();
    return sent;
  }

  it.each([
    ["the connection dropped", new ApiError(0, "Network error", "NETWORK_ERROR")],
    ["a gateway gave up", new ApiError(502, "Bad gateway", "UNKNOWN")],
    ["the answer was cut short", new SyntaxError("Unexpected end of JSON input")],
  ])("never says that nothing changed when %s: the week, read again, says that it was published", async (_how, lost) => {
    renderView();
    const sent = await sendPublish();
    const read = held<RotaWeek>();
    mocks.week.mockReturnValueOnce(read.promise);
    await sent.refuse(lost);
    expect(screen.getByRole("alert").textContent).toBe(NOBODY_CAN_TELL);
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(2); });
    await read.answer(rotaWeek({ shifts: [...PUBLISHED, CALLUM_FRIDAY] }));
    expect(await screen.findByText(LANDED)).toBeDefined();
    expect(screen.queryByText(NOBODY_CAN_TELL)).toBeNull();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it("says that nobody has been told when the week, read again, still has them as drafts, and offers it again", async () => {
    renderView();
    const sent = await sendPublish();
    await sent.refuse(NO_ANSWER);
    expect(await screen.findByText(NOT_LANDED)).toBeDefined();
    mocks.publish.mockResolvedValueOnce({ published: 2, told: 1, notTold: 0 });
    serverHas(...PUBLISHED);
    await pressPublish();
    expect(await screen.findByText("Published 2 shifts. 1 person has been told in the app.")).toBeDefined();
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(3); });
    // Asked for is not answered: let that read land before looking at what it says.
    await act(async () => { await new Promise((done) => { setTimeout(done, 0); }); });
    // What the first press was is settled: the later read says nothing more of it.
    expect(screen.queryByText(NOT_LANDED)).toBeNull();
    expect(screen.queryByText(LANDED)).toBeNull();
  });

  it("does not say that nothing was published when a second press is refused because of the first, whose answer was lost", async () => {
    renderView();
    const sent = await sendPublish();
    mocks.week.mockRejectedValueOnce(NO_ANSWER);
    await sent.refuse(NO_ANSWER);
    // The week could not be read either, so the drafts still stand on the page.
    expect(await screen.findByRole("button", { name: "Try again" })).toBeDefined();
    expect(screen.getByText(NOBODY_CAN_TELL)).toBeDefined();
    const read = held<RotaWeek>();
    mocks.week.mockReturnValueOnce(read.promise);
    mocks.publish.mockRejectedValueOnce(new ApiError(409, "Something on this week changed a moment ago.", "WEEK_CHANGED"));
    await pressPublish();
    expect(await screen.findByText("The week changed while you were looking at it, so this press published nothing. The press before it had no answer, so that one may have gone through: look at how the shifts stand.")).toBeDefined();
    await read.answer(rotaWeek({ shifts: [...PUBLISHED, CALLUM_FRIDAY] }));
    expect(await screen.findByText(LANDED)).toBeDefined();
  });

  it("names the week when another one is on screen by the time the answer is lost, and says there what became of it", async () => {
    let first: readonly RotaShift[] = rotaWeek().shifts;
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [] }) : rotaWeek({ shifts: [...first] })));
    renderView();
    const sent = await sendPublish();
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    await screen.findByText("Week of 12 October 2026");
    first = [...PUBLISHED, CALLUM_FRIDAY];
    await sent.refuse(NO_ANSWER);
    expect(screen.getByRole("alert").textContent).toBe(`Week of 5 October 2026: ${NOBODY_CAN_TELL}`);
    fireEvent.click(screen.getByRole("button", { name: "Earlier week" }));
    expect(await screen.findByText(LANDED)).toBeDefined();
    expect(screen.queryByText(/nobody can tell/u)).toBeNull();
  });

  it("names the week it published when another one is on screen", async () => {
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [] }) : rotaWeek()));
    renderView();
    const sent = await sendPublish();
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    await screen.findByText("Week of 12 October 2026");
    await sent.answer({ published: 2, told: 1, notTold: 0 });
    expect(screen.getByText("Week of 5 October 2026: Published 2 shifts. 1 person has been told in the app.")).toBeDefined();
  });

  it("cannot be pressed twice by going to another week and back while it is on its way", async () => {
    mocks.week.mockImplementation((_venue: string, start: string | null) =>
      Promise.resolve(start === NEXT_WEEK.weekStart ? rotaWeek({ ...NEXT_WEEK, shifts: [UNFILLED_BAR_NEXT] }) : rotaWeek()));
    renderView();
    const sent = await sendPublish();
    fireEvent.click(screen.getByRole("button", { name: "Later week" }));
    // Another week's own Publish is not held by it.
    expect((await screen.findByRole("button", { name: "Publish this week" })).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Earlier week" }));
    await screen.findByText("Week of 5 October 2026");
    expect(screen.getByRole("button", { name: "Publishing…" }).hasAttribute("disabled")).toBe(true);
    await sent.answer({ published: 2, told: 1, notTold: 0 });
    expect(screen.getByRole("button", { name: "Publish this week" })).toBeDefined();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it("says it by the week's name in a notice that stays when the desk was left, and on the rota they come back to", async () => {
    const left = renderView();
    const sent = await sendPublish();
    left.unmount();
    renderView();
    await screen.findByRole("button", { name: "Publish this week" });
    const reads = mocks.week.mock.calls.length;
    serverHas(...PUBLISHED);
    await sent.refuse(NO_ANSWER);
    expect(notices()).toEqual([{ message: `Week of 5 October 2026: ${NOBODY_CAN_TELL}`, kind: "error", stays: true, own: true }]);
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(reads + 1); });
    expect(await screen.findByText(LANDED)).toBeDefined();
  });

  it("keeps the notice of a week published after the desk was left until it is put away, when somebody still has to be told", async () => {
    const left = renderView();
    const sent = await sendPublish();
    left.unmount();
    await sent.answer({ published: 2, told: 1, notTold: 1 });
    expect(notices()).toEqual([{ message: "Week of 5 October 2026: Published 2 shifts. 1 person has been told in the app; tell the other 1 yourself.", kind: "success", stays: true, own: true }]);
  });

  it("says why the server refused a second press, and no more of the first, when that refusal shows that the shifts were still drafts", async () => {
    renderView();
    const sent = await sendPublish();
    mocks.week.mockRejectedValueOnce(NO_ANSWER);
    await sent.refuse(NO_ANSWER);
    await screen.findByRole("button", { name: "Try again" });
    mocks.publish.mockRejectedValueOnce(new ApiError(422, "Morag Sinclair has no right-to-work check recorded, so this shift cannot be published yet.", "ROTA_BLOCKED"));
    const reads = mocks.week.mock.calls.length;
    await pressPublish();
    const why = await screen.findByText("Morag Sinclair has no right-to-work check recorded, so this shift cannot be published yet.");
    await waitFor(() => { expect(mocks.week).toHaveBeenCalledTimes(reads + 1); });
    await waitFor(() => { expect(screen.queryByRole("button", { name: "Try again" })).toBeNull(); });
    expect(why.isConnected).toBe(true);
    expect(screen.queryByText(NOT_LANDED)).toBeNull();
  });
});

describe("the Rota names its day tabs by the words they show", () => {
  it("calls each day tab by its day and date, then the whole day and its shifts", async () => {
    media.phone = true;
    media.turnTaking = true;
    renderView();
    await screen.findByRole("heading", { name: "Rota", level: 1 });
    expect(screen.getAllByRole("tab")).toHaveLength(7);
    expect(namesMissingTheirWords(screen.getByRole("tablist", { name: "Days of the week" }))).toEqual([]);
  });
});

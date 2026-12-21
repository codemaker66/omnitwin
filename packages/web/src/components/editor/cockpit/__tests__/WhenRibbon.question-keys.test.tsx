import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { CalendarResponse, ClientEventSchedule, EventPhase, RoomDay } from "@omnitwin/types";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";
import { useEditorStore } from "../../../../stores/editor-store.js";
import { registerKeyBindings } from "../../../../lib/planner-keys.js";
import { apiDefaultPhases } from "./event-phase-fixtures.js";

// ---------------------------------------------------------------------------
// What a person at the keyboard, or with a screen reader, is given when the
// When ribbon asks a question: every word of its polite live region, every
// control the keys pass through, and the control that has them, with the name
// of the question they are in. No screen reader is run here, and no event a
// screen reader would hear is read: these are what the page gives one.
//
// The rule the ribbon's questions follow: none is given twice. Opened from the
// keys, a question takes them, on the answer that can be undone or that stores
// nothing, straight from where they were and never by way of the bar, in the
// render that shows it and never in a later one (asked again while it stands,
// it takes them again); the question they go into is named with its words, and
// the live region is given nothing, so that it is not given a second time over
// the focus. A time typed in the time field leaves the keys there, where
// nothing names the question, so there the live region gives it, with its
// choices. Opened by a pointer, a question about a move and "Confirm this
// time" are given neither the keys nor words. The line that asks for Doors is
// the exception: opened by a pointer it is given all the same, by the live
// region, because it tells that a marker let go was not saved, which the
// person did not ask for. Escape pressed in the time field answers whatever
// question stands no and leaves the keys there.
//
// Saturday 19 December 2026, winter in Glasgow: the instants (Z) are the venue's
// own hours. The booking stands from 12:00 to 16:00.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const CONFIG = "00000000-0000-4000-8000-0000000000d1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const SELF = "00000000-0000-4000-8000-0000000000b1";
const OTHER = "00000000-0000-4000-8000-0000000000c1";
const NOON = "2026-12-19T12:00:00.000Z";
const FOUR = "2026-12-19T16:00:00.000Z";
const HOUR = 3_600_000;

const { getCalendarMock, bookingWriteMock, getPhaseGraphMock, getRoomDayMock, proposeWindowMock, linked, client, live } = vi.hoisted(() => ({
  getCalendarMock: vi.fn(),
  bookingWriteMock: vi.fn(),
  getPhaseGraphMock: vi.fn(),
  getRoomDayMock: vi.fn(),
  proposeWindowMock: vi.fn(),
  linked: { phases: [] as readonly EventPhase[] },
  client: { schedule: null as unknown },
  live: { refetch: null as (() => void) | null },
}));

vi.mock("../../../../api/events.js", () => ({ moveEventPhases: vi.fn(), getEventPhaseGraph: getPhaseGraphMock }));
vi.mock("../../../../api/diary.js", () => ({
  getCalendar: getCalendarMock,
  moveBooking: bookingWriteMock,
  updateBookingAsSeen: bookingWriteMock,
  transitionBooking: vi.fn(),
}));
vi.mock("../../../../api/pricing.js", () => ({ estimatePrice: () => Promise.reject(new Error("No price book in these cases")) }));
vi.mock("../../../../api/when-window.js", () => ({ getRoomDay: getRoomDayMock, proposeWindow: proposeWindowMock }));
vi.mock("../../../../hooks/use-client-event-schedule.js", () => ({ useClientEventSchedule: () => client.schedule }));
vi.mock("../../../../hooks/use-linked-event.js", () => ({
  useLinkedEvent: () => ({
    status: "loaded",
    eventName: "Chamber dinner",
    graph: {
      event: { id: EVENT, venueId: VENUE, name: "Chamber dinner", startsAt: NOON, endsAt: FOUR, guestCount: 80 },
      phases: linked.phases,
    },
  }),
}));
vi.mock("../../../../pages/diary/hooks/useDiaryLive.js", () => ({
  useDiaryLive: (_enabled: boolean, onChange: () => void) => {
    live.refetch = onChange;
    return { connected: true, presence: [] };
  },
}));

type Kind = "hold" | "ink";

function entry(id: string, title: string, startsAt: string, endsAt: string, kind: Kind, eventId: string | null): CalendarResponse["entries"][number] {
  return {
    entryType: "booking", id, spaceId: ROOM, kind, status: "active", state: kind, title, eventType: "dinner",
    startsAt, endsAt, rank: kind === "hold" ? 1 : null, jointFlag: false, decisionAt: null, ownerUserId: null,
    nextAction: null, nextActionDueAt: null, eventId, seriesId: null,
  } as CalendarResponse["entries"][number];
}

/** The booking as the Diary holds it: what the calendar answers until a case or a write changes it. */
let standing: { startsAt: string; endsAt: string; kind: Kind } = { startsAt: NOON, endsAt: FOUR, kind: "ink" };

async function openPlanner(): Promise<HTMLElement> {
  // Beside the ribbon, a field of the planner's own.
  render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /><input aria-label="Layout name" /></MemoryRouter>);
  const ingot = await screen.findByTestId("when-ribbon-ingot");
  await answers();
  return ingot;
}

/** Venue staff open the plan of an event whose booking is confirmed, or provisional. */
async function openAsStaff(kind: Kind): Promise<HTMLElement> {
  standing = { startsAt: NOON, endsAt: FOUR, kind };
  return await openPlanner();
}

/** A client opens the plan of their own event. */
async function openAsClient(): Promise<HTMLElement> {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000cc", email: "client@example.test", role: "client", platformRole: "none", venueId: null, name: "A Client" });
  const schedule: ClientEventSchedule = {
    event: { id: EVENT, venueId: VENUE, name: "Our dinner", eventType: "dinner", status: "in_planning", startsAt: NOON, endsAt: FOUR, guestCount: 80 },
    venue: { id: VENUE, name: "A venue", timezone: "Europe/London" },
    scheduleState: "working",
    phases: [],
    layouts: [{ id: CONFIG, name: "Dinner layout", space: { id: ROOM, name: "Grand Hall" } }],
    slots: [{ bookingId: SELF, kind: "hold", title: "Our dinner", space: { id: ROOM, name: "Grand Hall" }, startsAt: NOON, endsAt: FOUR }],
  };
  client.schedule = { status: "loaded", data: schedule, refresh: vi.fn() };
  getRoomDayMock.mockImplementation((_event: string, query: { day: string }): Promise<RoomDay> => Promise.resolve({
    eventId: EVENT, space: { id: ROOM, name: "Grand Hall" }, day: query.day, timezone: "Europe/London",
    range: { startsAt: NOON, endsAt: FOUR }, turnaroundMinutes: 90, spans: [],
  }));
  return await openPlanner();
}

/** Let every answer already given reach the screen. */
async function answers(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}
async function untilQuiet(): Promise<void> {
  await waitFor(() => { expect(screen.queryByText("Refreshing event times…")).toBeNull(); });
  await answers();
}

const question = (): HTMLElement | null => screen.queryByTestId("when-ribbon-confirm");
const button = (name: string): HTMLElement => screen.getByRole("button", { name });
const field = (): HTMLElement => screen.getByTestId("when-ribbon-entry");
const liveRegion = (): HTMLElement => {
  const region = document.querySelector<HTMLElement>(".when-ribbon__sr");
  if (region?.getAttribute("aria-live") !== "polite") throw new Error("the ribbon has no polite live region for its words");
  return region;
};

/** All the live region is given while `act_` runs, and until `until` is so, in order: a polite live region is read
 *  when it changes, so the same words left standing are not given a second time. */
async function given(act_: () => void, until: () => boolean = () => true): Promise<string[]> {
  const words: string[] = [];
  let was = liveRegion().textContent ?? "";
  const listener = new MutationObserver(() => {
    const now = liveRegion().textContent ?? "";
    if (now !== was) words.push(now);
    was = now;
  });
  listener.observe(liveRegion(), { childList: true, characterData: true, subtree: true });
  act_();
  await answers();
  await waitFor(() => { expect(until()).toBe(true); });
  listener.disconnect();
  return words;
}

/** How a control is known to a person: its own name, or "the bar". */
function nameOf(element: Element): string {
  if (element.getAttribute("data-testid") === "when-ribbon-ingot") return "the bar";
  return element.getAttribute("aria-label") ?? element.textContent ?? element.tagName;
}
/** Every control the keys pass through while `act_` runs, in order. */
function keysPassThrough(act_: () => void): string[] {
  const path: string[] = [];
  const note = (event: FocusEvent): void => { if (event.target instanceof Element) path.push(nameOf(event.target)); };
  document.addEventListener("focusin", note);
  try {
    act_();
  } finally {
    document.removeEventListener("focusin", note);
  }
  return path;
}
/** The control that has the keys, and the name of the question it stands in (none: null). */
function keysAt(): { readonly on: string; readonly question: string | null } {
  const active = document.activeElement ?? document.body;
  return { on: nameOf(active), question: active.closest("[role=alertdialog]")?.getAttribute("aria-label") ?? null };
}
/** The live region was given no words: at most it was emptied. */
const noWords = (words: readonly string[]): boolean => words.every((one) => one === "");

/** The press Enter gives the button that has the keys: a click that counts no press of a pointer. */
function enterOn(element: HTMLElement): void {
  act(() => { element.focus(); });
  pressEnter(element);
}
/** Enter on the control that has the keys already. */
function pressEnter(element: HTMLElement): void {
  fireEvent.keyDown(element, { key: "Enter", code: "Enter" });
  fireEvent.click(element, { detail: 0 });
}
/** A press of the mouse on a button. */
function pressWithMouse(element: HTMLElement): void {
  fireEvent.pointerDown(element, { pointerType: "mouse" });
  fireEvent.click(element, { detail: 1 });
}
/** Types a time in the field; Enter there sends it. */
function type(text: string): void {
  act(() => { field().focus(); });
  fireEvent.keyDown(field(), { key: "m", code: "KeyM" });
  fireEvent.change(field(), { target: { value: text } });
}
function enterInField(): void {
  fireEvent.keyDown(field(), { key: "Enter", code: "Enter" });
  const form = field().closest("form");
  if (form === null) throw new Error("the time field stands in no form");
  fireEvent.submit(form);
}

/** A provisional booking moved an hour on from the keys, and since confirmed by a colleague: its Undo now asks. */
async function movedThenConfirmed(): Promise<void> {
  const ingot = await openAsStaff("hold");
  for (let step = 0; step < 4; step += 1) fireEvent.keyDown(ingot, { key: "ArrowRight" });
  fireEvent.keyDown(ingot, { key: "Enter" });
  await screen.findByText(/^Moved to 13:00 – 17:00\./u);
  await untilQuiet();
  standing = { ...standing, kind: "ink" };
  act(() => { live.refetch?.(); });
  await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull(); });
  await untilQuiet();
}
const TO_SIX = "Move the confirmed booking to 18:00 – 22:00? Move it, or Leave it.";

beforeEach(() => {
  linked.phases = apiDefaultPhases(EVENT);
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000ff", email: "staff@example.test", role: "staff", platformRole: "none", venueId: VENUE, name: "Test User" });
  useEditorStore.setState({ spaceId: ROOM, configId: CONFIG, venueId: VENUE });
  getCalendarMock.mockImplementation((_venue: string, from: string, to: string) => Promise.resolve({
    venueId: VENUE,
    range: { from, to },
    rooms: [{ id: ROOM, name: "Grand Hall", slug: "grand-hall", sortOrder: 0 }],
    entries: [
      entry(SELF, "Chamber dinner", standing.startsAt, standing.endsAt, standing.kind, EVENT),
      entry(OTHER, "Breakfast", "2026-12-19T07:00:00.000Z", "2026-12-19T10:00:00.000Z", "ink", null),
    ],
    conflicts: { conflicts: [], checks: {
      inkDoubleBook: { status: "checked" }, holdOverlap: { status: "checked" },
      turnaround: { status: "checked", uncoveredPairCount: 0, detail: "All gaps covered." },
    } },
    turnaroundRules: [],
  }));
  bookingWriteMock.mockImplementation((_id: string, span: { readonly startsAt: string; readonly endsAt: string }) => {
    standing = { ...standing, startsAt: span.startsAt, endsAt: span.endsAt };
    return Promise.resolve({});
  });
  proposeWindowMock.mockImplementation(() => new Promise(() => undefined));
  getPhaseGraphMock.mockImplementation(() => Promise.resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }));
});

afterEach(() => {
  cleanup();
  for (const mock of [getCalendarMock, bookingWriteMock, getPhaseGraphMock, getRoomDayMock, proposeWindowMock]) mock.mockReset();
  live.refetch = null;
  useEditorStore.setState({ spaceId: null, configId: null, venueId: null });
  useAuthStore.getState().logout();
});

describe("the question an Undo asks of a time confirmed since", () => {
  it("pressed from the keys, takes them on \"Move it\" straight from Undo, never by way of the bar, and is given once, by the name of the question they go into; a held Enter presses nothing, and the next one moves it back", async () => {
    await movedThenConfirmed();
    const undo = button("Undo");
    act(() => { undo.focus(); });
    let path: string[] = [];
    const words = await given(() => { path = keysPassThrough(() => { pressEnter(undo); }); });
    expect(question()?.textContent).toContain("Move the confirmed booking to 12:00 – 16:00?");
    // Before, the bar took the keys first, its name then giving the asked hours as if the booking had moved.
    expect(path).toEqual(["Move it"]);
    expect(keysAt()).toEqual({ on: "Move it", question: "Move the confirmed booking to 12:00 – 16:00?" });
    // Before, the live region said the question too, over the focus that names it.
    expect(noWords(words)).toBe(true);
    const moveIt = button("Move it");
    const repeat = createEvent.keyDown(moveIt, { key: "Enter", code: "Enter", repeat: true });
    fireEvent(moveIt, repeat);
    expect(repeat.defaultPrevented).toBe(true);
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
    enterOn(moveIt);
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(2); });
    expect(bookingWriteMock.mock.calls[1]?.[1]).toMatchObject({ startsAt: NOON, endsAt: FOUR });
  });

  it("answered no and asked again, takes the keys again, named again, and nothing is left in the live region", async () => {
    await movedThenConfirmed();
    enterOn(button("Undo"));
    expect(noWords(await given(() => { enterOn(button("Leave it")); }))).toBe(true);
    expect(question()).toBeNull();
    // As after any control of the ribbon that goes while it has the keys, the bar takes them.
    expect(document.activeElement).toBe(screen.getByTestId("when-ribbon-ingot"));
    const undo = button("Undo");
    act(() => { undo.focus(); });
    let path: string[] = [];
    expect(noWords(await given(() => { path = keysPassThrough(() => { pressEnter(undo); }); }))).toBe(true);
    expect(path).toEqual(["Move it"]);
    expect(keysAt()).toEqual({ on: "Move it", question: "Move the confirmed booking to 12:00 – 16:00?" });
    // Escape answers no too, and gives the keys to the bar.
    expect(noWords(await given(() => { fireEvent.keyDown(button("Move it"), { key: "Escape", code: "Escape" }); }))).toBe(true);
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("when-ribbon-ingot"));
    expect(bookingWriteMock).toHaveBeenCalledTimes(1);
  });

  it("pressed with the mouse, opens without taking the keys, as every question opened by a pointer", async () => {
    await movedThenConfirmed();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 550); }); }); // past the line's first half second
    const undo = button("Undo");
    expect(await given(() => { pressWithMouse(undo); })).toEqual([]);
    expect(question()).not.toBeNull();
    expect(question()?.contains(document.activeElement)).toBe(false);
  });
});

describe("the question a typed time asks of a confirmed booking", () => {
  it("is said with its choices, and leaves the keys in the time field", async () => {
    await openAsStaff("ink");
    type("6pm-10pm");
    expect(await given(enterInField)).toEqual([TO_SIX]);
    expect(question()).not.toBeNull();
    expect(document.activeElement).toBe(field());
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("is said again when the same time is typed again, after a no and after a yes", async () => {
    await openAsStaff("ink");
    type("6pm-10pm");
    enterInField();
    expect(await given(() => { enterOn(button("Leave it")); })).toEqual([""]);
    type("6pm-10pm");
    expect(await given(enterInField)).toEqual([TO_SIX]);
    expect(await given(() => { enterOn(button("Move it")); })).toEqual([""]);
    await screen.findByText(/^Moved to 18:00 – 22:00\./u);
    await untilQuiet();
    // A colleague puts the booking back, and the same time is wanted again.
    standing = { startsAt: NOON, endsAt: FOUR, kind: "ink" };
    act(() => { live.refetch?.(); });
    await waitFor(() => { expect(screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label")).toContain("12:00 – 16:00"); });
    await untilQuiet();
    type("6pm-10pm");
    expect(await given(enterInField)).toEqual([TO_SIX]);
  });

  it("sent with \"Set\" from the keys, takes them on \"Move it\" straight from \"Set\", which goes with the typed time, and is given once, by the question's name", async () => {
    await openAsStaff("ink");
    type("6pm-10pm");
    const set = button("Set");
    act(() => { set.focus(); });
    fireEvent.keyDown(set, { key: "Enter", code: "Enter" });
    let path: string[] = [];
    const words = await given(() => { path = keysPassThrough(() => { fireEvent.submit(set.closest("form") ?? set); }); });
    expect(path).toEqual(["Move it"]);
    expect(keysAt()).toEqual({ on: "Move it", question: "Move the confirmed booking to 18:00 – 22:00?" });
    expect(noWords(words)).toBe(true);
  });

  it("sent with \"Set\" by the mouse, is said and takes no keys", async () => {
    await openAsStaff("ink");
    type("6pm-10pm");
    const set = button("Set");
    act(() => { set.focus(); }); // as a browser does at the press
    fireEvent.pointerDown(set, { pointerType: "mouse" });
    expect(await given(() => { fireEvent.submit(set.closest("form") ?? set); })).toEqual([TO_SIX]);
    expect(question()?.contains(document.activeElement)).toBe(false);
  });

  it("typed over a question that stands, the new one is said in its place", async () => {
    const ingot = await openAsStaff("ink");
    act(() => { ingot.focus(); });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    // The bar's own Enter: the keys go into the question, which names it; the held hour's words are taken away.
    expect(await given(() => { fireEvent.keyDown(ingot, { key: "Enter" }); })).toEqual([""]);
    expect(keysAt()).toEqual({ on: "Move it", question: "Move the confirmed booking to 12:15 – 16:15?" });
    type("6pm-10pm");
    expect(await given(enterInField)).toEqual([TO_SIX]);
    expect(document.activeElement).toBe(field());
    // A time the room cannot take closes it: its words go with it, and the refusal is an alert of its own.
    type("8am-9am");
    expect(await given(enterInField)).toEqual([""]);
    expect(question()).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("already booked");
  });

  it("an Enter kept while a write is out asks once the write is over: said then, and no keys are taken from where the person has gone", async () => {
    const ingot = await openAsStaff("hold");
    let answer: () => void = () => undefined;
    bookingWriteMock.mockImplementation((_id: string, span: { readonly startsAt: string; readonly endsAt: string }) => new Promise((resolve) => {
      // The Diary takes the move, and a colleague has confirmed the time when it is next read.
      answer = () => { standing = { ...span, kind: "ink" }; resolve({}); };
    }));
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    // The phases the move took with it are read slowly: the calendar has told the confirmation before they come.
    let phasesRead: () => void = () => undefined;
    getPhaseGraphMock.mockImplementation(() => new Promise((resolve) => { phasesRead = () => { resolve({ event: { id: EVENT, venueId: VENUE }, phases: linked.phases }); }; }));
    type("6pm-10pm");
    enterInField();
    expect(question()).toBeNull();
    act(() => { answer(); });
    await waitFor(() => { expect(getPhaseGraphMock).toHaveBeenCalled(); });
    await waitFor(() => { expect(screen.queryByTestId("when-ribbon-confirm-hold")).toBeNull(); });
    const elsewhere = screen.getByLabelText("Layout name");
    act(() => { elsewhere.focus(); });
    expect(question()).toBeNull();
    expect(await given(() => { phasesRead(); }, () => question() !== null)).toContain(TO_SIX);
    expect(document.activeElement).toBe(elsewhere);
  });

  it("a typed time that moves a provisional booking asks nothing and says no question", async () => {
    await openAsStaff("hold");
    type("6pm-10pm");
    expect(await given(enterInField)).toEqual([]);
    expect(question()).toBeNull();
    await waitFor(() => { expect(bookingWriteMock).toHaveBeenCalledTimes(1); });
    expect(Date.parse(standing.startsAt) - Date.parse(NOON)).toBe(6 * HOUR);
  });
});

describe("the question a client's typed time asks", () => {
  it("is said with its choices and leaves the keys in the field; sent with \"Set\" from the keys it takes them on \"Leave it\", as a proposal has no Undo, and is given once, by the question's name", async () => {
    const PROPOSE = "Propose 18:00 – 22:00 to the office? Propose this time, or Leave it.";
    await openAsClient();
    type("6pm-10pm");
    expect(await given(enterInField)).toEqual([PROPOSE]);
    expect(document.activeElement).toBe(field());
    enterOn(button("Leave it"));
    type("6pm-10pm");
    const set = button("Set");
    act(() => { set.focus(); });
    fireEvent.keyDown(set, { key: "Enter", code: "Enter" });
    let path: string[] = [];
    const words = await given(() => { path = keysPassThrough(() => { fireEvent.submit(set.closest("form") ?? set); }); });
    expect(path).toEqual(["Leave it"]);
    expect(keysAt()).toEqual({ on: "Leave it", question: "Propose 18:00 – 22:00 to the office?" });
    expect(noWords(words)).toBe(true);
    expect(proposeWindowMock).not.toHaveBeenCalled();
  });
});

describe("\"Confirm this time\" and the line that asks for Doors", () => {
  const DOORS_FIRST = "Set Doors first. Live ends the guests' arrival, which starts at Doors.";
  const live = (): HTMLElement => screen.getByTestId("when-ribbon-grip-live");

  it("\"Confirm this time\" pressed from the keys takes them on \"Not yet\" straight from the button, which goes, and is given once, by the question's name", async () => {
    await openAsStaff("hold");
    const confirmTime = screen.getByTestId("when-ribbon-confirm-hold");
    await waitFor(() => { expect(confirmTime).toHaveProperty("disabled", false); });
    act(() => { confirmTime.focus(); });
    let path: string[] = [];
    const words = await given(() => { path = keysPassThrough(() => { pressEnter(confirmTime); }); });
    // Before, the bar took the keys on the way, and the live region said the question as well.
    expect(path).toEqual(["Not yet"]);
    const at = keysAt();
    expect(at.on).toBe("Not yet");
    expect(at.question?.startsWith("Confirm 12:00 – 16:00 for ")).toBe(true);
    expect(noWords(words)).toBe(true);
  });

  it("the line that asks for Doors, opened from Live's marker by the keys, takes them on \"Leave it\" and is given once, by its name", async () => {
    await openAsStaff("ink");
    act(() => { live().focus(); });
    fireEvent.keyDown(live(), { key: "ArrowLeft" });
    let path: string[] = [];
    const words = await given(() => { path = keysPassThrough(() => { fireEvent.keyDown(live(), { key: "Enter" }); }); });
    expect(screen.queryByTestId("when-ribbon-doors")).not.toBeNull();
    expect(path).toEqual(["Leave it"]);
    expect(keysAt()).toEqual({ on: "Leave it", question: DOORS_FIRST });
    expect(noWords(words)).toBe(true);
  });

  /** The line opened from Live's marker by the keys, and then asked again from the marker while it stands: back to the
   *  marker, and Enter again, with the same draft, so nothing else changes. Returns the controls the keys passed through at
   *  that second Enter, and what the live region was given. */
  async function doorsAskedTwiceFromTheKeys(): Promise<{ readonly path: readonly string[]; readonly words: readonly string[] }> {
    await openAsStaff("ink");
    act(() => { live().focus(); });
    fireEvent.keyDown(live(), { key: "ArrowLeft" });
    fireEvent.keyDown(live(), { key: "Enter" });
    expect(keysAt()).toEqual({ on: "Leave it", question: DOORS_FIRST });
    act(() => { live().focus(); });
    let path: string[] = [];
    const words = await given(() => { path = keysPassThrough(() => { fireEvent.keyDown(live(), { key: "Enter" }); }); });
    expect(screen.queryByTestId("when-ribbon-doors")).not.toBeNull();
    return { path, words };
  }
  const doorsWords = (words: readonly string[]): readonly string[] => words.filter((one) => one.includes(DOORS_FIRST));

  it("the line that asks for Doors, asked again from Live's marker by the keys while it stands, takes them again on \"Leave it\", named, with no words", async () => {
    const again = await doorsAskedTwiceFromTheKeys();
    // Before this was mended the keys stayed on the marker, and the ask was left for whatever was drawn next.
    expect(again.path).toEqual(["Leave it"]);
    expect(keysAt()).toEqual({ on: "Leave it", question: DOORS_FIRST });
    expect(noWords(again.words)).toBe(true);
  });

  it("the line that asks for Doors, asked again from Live's marker by the keys: Escape after it closes it, and nothing of it is given again", async () => {
    await doorsAskedTwiceFromTheKeys();
    const words = await given(() => { fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape", code: "Escape" }); });
    expect(screen.queryByTestId("when-ribbon-doors")).toBeNull();
    // Before, the line's words were given here, after it had gone.
    expect(doorsWords(words)).toEqual([]);
    expect(document.activeElement).toBe(live());
  });

  it("the line that asks for Doors, asked again from Live's marker by the keys: an arrow on the marker after it gives Live's new time alone", async () => {
    await doorsAskedTwiceFromTheKeys();
    act(() => { live().focus(); });
    const words = await given(() => { fireEvent.keyDown(live(), { key: "ArrowRight" }); });
    expect(screen.queryByTestId("when-ribbon-doors")).toBeNull();
    expect(words).toHaveLength(1);
    expect(words[0]).toMatch(/^Live [0-9]{2}:[0-9]{2}$/u);
  });

  it("the line that asks for Doors, asked again from Live's marker by the keys: \"Set Doors at …\" pressed from the keys after it does not give the line again", async () => {
    await doorsAskedTwiceFromTheKeys();
    const setDoors = screen.getByRole("button", { name: /^Set Doors at / });
    act(() => { setDoors.focus(); });
    const words = await given(() => { pressEnter(setDoors); });
    expect(screen.queryByTestId("when-ribbon-doors")).toBeNull();
    expect(doorsWords(words)).toEqual([]);
  });

  it("the line that asks for Doors, asked again from Live's marker by the keys: a time typed in the field after it keeps the keys in the field", async () => {
    await doorsAskedTwiceFromTheKeys();
    type("6pm-10pm");
    await answers();
    // Before, the first key typed brought the ask on, and the keys were taken from the field to "Leave it".
    expect(document.activeElement).toBe(field());
  });

  it("the line that asks for Doors, opened by the pointer, is said by the live region, with its choices, and leaves the keys be", async () => {
    // Older than this change, and kept: the one question said when a pointer opens it.
    await openAsStaff("ink");
    const words = await given(() => {
      fireEvent.pointerDown(live(), { pointerId: 4, clientX: 300 });
      fireEvent.pointerMove(live(), { pointerId: 4, clientX: 290 });
      fireEvent.pointerUp(live(), { pointerId: 4, clientX: 290 });
    });
    expect(screen.queryByTestId("when-ribbon-doors")).not.toBeNull();
    expect(words).toHaveLength(1);
    expect(words[0]?.startsWith(`${DOORS_FIRST} Set Doors at `)).toBe(true);
    expect(words[0]?.endsWith(", or Leave it.")).toBe(true);
    expect(keysAt().question).toBeNull();
  });
});

describe("Escape pressed in the time field while a question stands", () => {
  const bar = (): HTMLElement => screen.getByTestId("when-ribbon-ingot");
  const escapeInField = (): void => { fireEvent.keyDown(field(), { key: "Escape", code: "Escape" }); };
  /** A key pressed wherever the keys are. */
  const press = (key: string): void => { fireEvent.keyDown(document.activeElement ?? document.body, { key, code: key }); };

  it("answers the typed time's question no and leaves the keys in the field: the next arrow moves no booking, and Backspace removes no selected piece", async () => {
    await openAsStaff("ink");
    // The planner's own Backspace removes the selected piece, unless the focused control keeps the key.
    let removed = 0;
    const unbind = registerKeyBindings([{ keys: [{ code: "Backspace" }], run: () => { removed += 1; } }]);
    try {
      type("6pm-10pm");
      expect(await given(enterInField)).toEqual([TO_SIX]);
      expect(document.activeElement).toBe(field());
      expect(await given(escapeInField)).toEqual([""]);
      expect(question()).toBeNull();
      expect(document.activeElement).toBe(field());
      // The keys pressed next are the field's.
      expect(await given(() => { press("ArrowLeft"); })).toEqual([]);
      press("Backspace");
      expect(removed).toBe(0);
      expect(bar().getAttribute("aria-label")).toContain("12:00 – 16:00");
      expect(bookingWriteMock).not.toHaveBeenCalled();
    } finally {
      unbind();
    }
  });

  it("over a question the pointer opened while the keys were in the field, answers no and leaves them there", async () => {
    await openAsStaff("ink");
    act(() => { field().focus(); });
    // The bar pulled three hours along: its press is held back from the browser, so the field keeps the keys.
    fireEvent.pointerDown(bar(), { pointerId: 9, clientX: 400 });
    fireEvent.pointerMove(bar(), { pointerId: 9, clientX: 520 });
    fireEvent.pointerUp(bar(), { pointerId: 9, clientX: 520 });
    await screen.findByTestId("when-ribbon-confirm", {}, { timeout: 10_000 });
    expect(question()?.textContent).toContain("Move the confirmed booking to 15:00 – 19:00?");
    expect(document.activeElement).toBe(field());
    escapeInField();
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(bookingWriteMock).not.toHaveBeenCalled();
  });

  it("over \"Confirm this time\" asked with the mouse, answers not yet and leaves the keys in the field; Escape on \"Not yet\" still gives them to the bar", async () => {
    await openAsStaff("hold");
    const confirmTime = (): HTMLElement => screen.getByTestId("when-ribbon-confirm-hold");
    const asked = (): HTMLElement | null => screen.queryByTestId("when-ribbon-confirm-time");
    await waitFor(() => { expect(confirmTime()).toHaveProperty("disabled", false); });
    pressWithMouse(confirmTime());
    expect(asked()).not.toBeNull();
    // The person goes to the time field, and thinks better of it there.
    act(() => { field().focus(); });
    escapeInField();
    expect(asked()).toBeNull();
    expect(document.activeElement).toBe(field());
    expect(confirmTime()).not.toBeNull();
    // From the question's own answer, the keys go to the bar, as they always have.
    pressWithMouse(confirmTime());
    const notYet = button("Not yet");
    act(() => { notYet.focus(); });
    fireEvent.keyDown(notYet, { key: "Escape", code: "Escape" });
    expect(asked()).toBeNull();
    expect(document.activeElement).toBe(bar());
  });

  it("over the line that asks for Doors, opened by the pointer, puts Live back and leaves the keys in the field; Escape on \"Leave it\" still gives them to Live's marker", async () => {
    await openAsStaff("ink");
    const live = (): HTMLElement => screen.getByTestId("when-ribbon-grip-live");
    const doorsLine = (): HTMLElement | null => screen.queryByTestId("when-ribbon-doors");
    /** Live let go a quarter of an hour earlier than it is drawn, by the pointer. */
    const liveEarlier = async (): Promise<void> => {
      fireEvent.pointerDown(live(), { pointerId: 4, clientX: 300 });
      fireEvent.pointerMove(live(), { pointerId: 4, clientX: 290 });
      fireEvent.pointerUp(live(), { pointerId: 4, clientX: 290 });
      await answers();
    };
    const drawnAt = live().style.left;
    act(() => { field().focus(); });
    await liveEarlier();
    expect(doorsLine()).not.toBeNull();
    expect(live().style.left).not.toBe(drawnAt);
    expect(document.activeElement).toBe(field());
    escapeInField();
    expect(doorsLine()).toBeNull();
    expect(live().style.left).toBe(drawnAt);
    expect(document.activeElement).toBe(field());
    // From the line's own answer, the keys go to Live's marker, as they always have.
    await liveEarlier();
    const leave = button("Leave it");
    act(() => { leave.focus(); });
    fireEvent.keyDown(leave, { key: "Escape", code: "Escape" });
    expect(doorsLine()).toBeNull();
    expect(document.activeElement).toBe(live());
  });
});

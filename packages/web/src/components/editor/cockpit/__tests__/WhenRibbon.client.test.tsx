import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactElement } from "react";
import type { ClientEventSchedule, RoomDay } from "@omnitwin/types";
import { ApiError } from "../../../../api/client.js";
import { ClientEventScheduleDock } from "../ClientEventScheduleDock.js";
import { WhenRibbon } from "../WhenRibbon.js";
import { useAuthStore } from "../../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The client's ribbon (goal 19 S6): built from the anonymised room day, the
// bar is their own slot or the draft; every proposal pauses for the question
// and goes out as ONE keyed PUT; a confirmed time is the office's to change.
// ---------------------------------------------------------------------------

const VENUE = "00000000-0000-4000-8000-000000000001";
const ROOM = "00000000-0000-4000-8000-0000000000a1";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const CONFIG = "00000000-0000-4000-8000-0000000000f1";
const OWN = "00000000-0000-4000-8000-0000000000b1";
const SECOND = "00000000-0000-4000-8000-0000000000b2";
const MIN = 60_000;
// 2030-05-10 18:00 in Glasgow (BST).
const SIX = Date.parse("2030-05-10T17:00:00.000Z");
const iso = (ms: number): string => new Date(ms).toISOString();

const { getRoomDayMock, proposeWindowMock, scheduleState } = vi.hoisted(() => ({
  getRoomDayMock: vi.fn(),
  proposeWindowMock: vi.fn(),
  scheduleState: { current: null as unknown },
}));
vi.mock("../../../../api/when-window.js", () => ({ getRoomDay: getRoomDayMock, proposeWindow: proposeWindowMock }));
vi.mock("../../../../stores/editor-store.js", () => ({
  useEditorStore: (selector: (state: { configId: string; venueId: string }) => unknown) => selector({ configId: CONFIG, venueId: VENUE }),
}));
vi.mock("../../../../hooks/use-client-event-schedule.js", () => ({
  useClientEventSchedule: () => scheduleState.current,
}));

type Slot = { readonly kind: "hold" | "ink" } | null;

function schedule(slot: Slot): ClientEventSchedule {
  return {
    event: { id: EVENT, venueId: VENUE, name: "Our dinner", eventType: "dinner", status: "in_planning", startsAt: iso(SIX), endsAt: iso(SIX + 300 * MIN), guestCount: 80 },
    venue: { id: VENUE, name: "Trades Hall", timezone: "Europe/London" },
    scheduleState: "working",
    phases: [],
    layouts: [{ id: CONFIG, name: "Dinner layout", space: { id: ROOM, name: "Grand Hall" } }],
    slots: slot === null ? [] : [{ bookingId: OWN, kind: slot.kind, title: "Our dinner", space: { id: ROOM, name: "Grand Hall" }, startsAt: iso(SIX), endsAt: iso(SIX + 300 * MIN) }],
  };
}

function roomDay(day: string, spans: RoomDay["spans"]): RoomDay {
  return {
    eventId: EVENT, space: { id: ROOM, name: "Grand Hall" }, day, timezone: "Europe/London",
    range: { startsAt: `${day}T03:00:00.000Z`, endsAt: `${day}T03:00:00.000Z` }, turnaroundMinutes: 90, spans,
  };
}

const BUSY_MORNING = { kind: "busy" as const, startsAt: "2030-05-10T08:00:00.000Z", endsAt: "2030-05-10T12:00:00.000Z" };
const HELD_AFTERNOON = { kind: "held" as const, startsAt: "2030-05-10T13:00:00.000Z", endsAt: "2030-05-10T15:00:00.000Z" };

function seedClient(): void {
  useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000cc", email: "client@test.invalid", role: "client", platformRole: "none", venueId: null, name: "Morag Client" });
}

/** Draws the ribbon; what it gives back draws it again, as a schedule read since would. */
function renderRibbon(): () => void {
  const ribbon = (): ReactElement => <MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><WhenRibbon /></MemoryRouter>;
  const { rerender } = render(ribbon());
  return () => { rerender(ribbon()); };
}

function loaded(slot: Slot, spans: RoomDay["spans"] = [BUSY_MORNING, HELD_AFTERNOON]): void {
  scheduleState.current = { status: "loaded", data: schedule(slot), refresh: vi.fn() };
  const own = slot === null ? [] : [{ kind: "yours" as const, bookingId: OWN, title: "Our dinner", startsAt: iso(SIX), endsAt: iso(SIX + 300 * MIN) }];
  getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
    Promise.resolve(roomDay(query.day, query.day === "2030-05-10" ? [...spans, ...own] : [])));
}

function typeEntry(text: string): void {
  const entry = screen.getByTestId("when-ribbon-entry");
  fireEvent.change(entry, { target: { value: text } });
  const form = entry.closest("form");
  if (form === null) throw new Error("entry form");
  fireEvent.submit(form);
}

beforeEach(() => { seedClient(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); useAuthStore.getState().logout(); });

describe("the client's When ribbon", () => {
  it("shows the room's day anonymised around the client's own slot, waiting for the office", async () => {
    loaded({ kind: "hold" });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.getAttribute("aria-label")).toContain("Our dinner, 18:00 – 23:00");
    expect(screen.getByTestId("when-ribbon-state").textContent).toContain("waiting for the office");
    expect(screen.getAllByTestId("when-ribbon-ghost").map((ghost) => ghost.textContent)).toEqual(["Booked", "Held"]);
    expect(screen.getAllByTestId("when-ribbon-buffer")).toHaveLength(2);
    expect(screen.getByTestId("when-ribbon").getAttribute("data-variant")).toBe("client");
    expect(getRoomDayMock).toHaveBeenCalledWith(EVENT, { spaceId: ROOM, day: "2030-05-10" }, expect.anything());
    expect(getRoomDayMock).toHaveBeenCalledWith(EVENT, { spaceId: ROOM, day: "2030-05-09" }, expect.anything());
  });

  it("names the client's own booking by its event when the booking was stored with an empty title (API-9)", async () => {
    // A row from before #350 can carry "" as its title; the schedule and the
    // room's day now read it as stored, and the bar still says whose it is.
    const base = schedule({ kind: "hold" });
    scheduleState.current = {
      status: "loaded",
      data: { ...base, event: { ...base.event, name: "Fraser dinner" }, slots: base.slots.map((slot) => ({ ...slot, title: "" })) },
      refresh: vi.fn(),
    };
    const own = { kind: "yours" as const, bookingId: OWN, title: "", startsAt: iso(SIX), endsAt: iso(SIX + 300 * MIN) };
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(roomDay(query.day, query.day === "2030-05-10" ? [BUSY_MORNING, own] : [])));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.getAttribute("aria-label")).toMatch(/^Fraser dinner, 18:00 – 23:00\. /u);
    expect(ingot.querySelector(".when-ribbon__ingot-title")?.textContent).toBe("Fraser dinner");
  });

  it("names the bar by the event's occasion and day when the event and its booking were both stored without a name (the event-name ruling)", async () => {
    const base = schedule({ kind: "hold" });
    scheduleState.current = {
      status: "loaded",
      data: { ...base, event: { ...base.event, name: "" }, slots: base.slots.map((slot) => ({ ...slot, title: "" })) },
      refresh: vi.fn(),
    };
    const own = { kind: "yours" as const, bookingId: OWN, title: "", startsAt: iso(SIX), endsAt: iso(SIX + 300 * MIN) };
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(roomDay(query.day, query.day === "2030-05-10" ? [BUSY_MORNING, own] : [])));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.querySelector(".when-ribbon__ingot-title")?.textContent).toBe("Dinner, 10 May 2030");
    expect(ingot.getAttribute("aria-label")).toMatch(/^Dinner, 10 May 2030, 18:00 – 23:00\. /u);
  });

  it("names another booking of the client's event stored without a title by the event, on its bar and in its tooltip (API-9)", async () => {
    // The room's day returns every live booking of the event as theirs; one
    // from before #350 can carry "" as its title.
    const base = schedule({ kind: "hold" });
    scheduleState.current = { status: "loaded", data: { ...base, event: { ...base.event, name: "Fraser dinner" } }, refresh: vi.fn() };
    const own = { kind: "yours" as const, bookingId: OWN, title: "Our dinner", startsAt: iso(SIX), endsAt: iso(SIX + 300 * MIN) };
    const second = { kind: "yours" as const, bookingId: SECOND, title: "", startsAt: "2030-05-10T13:00:00.000Z", endsAt: "2030-05-10T15:00:00.000Z" };
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(roomDay(query.day, query.day === "2030-05-10" ? [BUSY_MORNING, own, second] : [])));
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const ghosts = screen.getAllByTestId("when-ribbon-ghost");
    expect(ghosts.map((ghost) => ghost.textContent)).toEqual(["Booked", "Fraser dinner"]);
    expect(ghosts[1]?.getAttribute("title")).toBe("Fraser dinner · 14:00 – 16:00");
  });

  it("every proposal pauses for the question, then goes out as one keyed PUT", async () => {
    loaded({ kind: "hold" });
    proposeWindowMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    const confirm = await screen.findByTestId("when-ribbon-confirm");
    expect(confirm.textContent).toContain("Propose 18:15 – 23:15 to the office?");
    expect(proposeWindowMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Propose this time"));
    await waitFor(() => { expect(proposeWindowMock).toHaveBeenCalledTimes(1); });
    const [eventId, input] = proposeWindowMock.mock.calls[0] as [string, { spaceId: string; startsAt: string; endsAt: string; idempotencyKey: string }];
    expect(eventId).toBe(EVENT);
    expect(input).toMatchObject({ spaceId: ROOM, startsAt: iso(SIX + 15 * MIN), endsAt: iso(SIX + 315 * MIN) });
    expect(input.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
    // The status line says "Saving event times…" first, then what was done.
    await waitFor(() => { expect(screen.getByRole("status").textContent).toContain("Proposed 18:15 – 23:15"); });
  });

  it("from the keys the question about a proposal takes them on \"Leave it\": a proposal has no Undo, so a second Enter sends nothing", async () => {
    loaded({ kind: "hold" });
    proposeWindowMock.mockResolvedValue({});
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    act(() => { ingot.focus(); });
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    await screen.findByTestId("when-ribbon-confirm");
    const leave = screen.getByRole("button", { name: "Leave it" });
    expect(document.activeElement).toBe(leave);
    // The next Enter lands on "Leave it" (its click counts no press of a pointer): the question goes, nothing is sent.
    fireEvent.click(leave, { detail: 0 });
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(proposeWindowMock).not.toHaveBeenCalled();
  });

  it("rests on the draft when nothing is proposed yet, and a typed time echoes what it assumed", async () => {
    loaded(null);
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.className).toContain("is-draft");
    expect(screen.getByText(/Nothing is booked yet/u)).toBeTruthy();
    typeEntry("7pm till 11");
    const confirm = await screen.findByTestId("when-ribbon-confirm");
    expect(confirm.textContent).toContain("Propose 19:00 – 23:00 to the office?");
    expect(screen.getByTestId("when-ribbon-assumptions").textContent).toContain("11");
    fireEvent.click(screen.getByText("Leave it"));
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
  });

  it("refuses a typed time on a booked span by name, never by clamping", async () => {
    loaded({ kind: "hold" });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry("10-12");
    expect((await screen.findByRole("alert")).textContent).toContain("already booked");
    expect(proposeWindowMock).not.toHaveBeenCalled();
  });

  it("a confirmed time is the office's: read-only, and said so", async () => {
    loaded({ kind: "ink" });
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(ingot.getAttribute("role")).toBeNull();
    expect(ingot.getAttribute("aria-label")).toContain("Confirmed by the office");
    expect(screen.queryByTestId("when-ribbon-entry")).toBeNull();
  });

  it("a time the office has since confirmed cannot be moved: the ribbon says so and refreshes", async () => {
    loaded({ kind: "hold" });
    proposeWindowMock.mockRejectedValue(new ApiError(409, "decided", "WINDOW_DECIDED"));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    const calls = getRoomDayMock.mock.calls.length;
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    fireEvent.click(await screen.findByText("Propose this time"));
    expect((await screen.findByRole("alert")).textContent).toContain("only they can change it now");
    await waitFor(() => { expect(getRoomDayMock.mock.calls.length).toBeGreaterThan(calls); });
  });
});

describe("the client's When ribbon and a second time (\"7 for 7:30\")", () => {
  const LEFT_OUT = "19:30 is not part of your proposal: once that is sent, tell the office with “Ask for something” in Event details";

  it("suggests only what a proposal can hold", async () => {
    loaded({ kind: "hold" });
    renderRibbon();
    const entry = await screen.findByTestId("when-ribbon-entry");
    expect(entry.getAttribute("placeholder")).toBe("Type a time, like 12-4pm or 7 till 11");
  });

  it("says before it is sent, on the screen and aloud, that the second time is left out, and once it is, that the office can be told now", async () => {
    loaded({ kind: "hold" });
    proposeWindowMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry("7 for 7:30 till 11");
    const question = await screen.findByRole("alertdialog", { name: `Propose 19:00 – 23:00 to the office? ${LEFT_OUT}.` });
    expect(screen.getByTestId("when-ribbon-assumptions").textContent).toBe(`${LEFT_OUT} · Took 7 as 7pm · Took 11 as 11pm`);
    // The keys stay in the field, so the question is said by the live region.
    expect(screen.getByText(`Propose 19:00 – 23:00 to the office? ${LEFT_OUT}. Propose this time, or Leave it.`)).toBeTruthy();
    fireEvent.click(within(question).getByText("Propose this time"));
    await waitFor(() => { expect(proposeWindowMock).toHaveBeenCalledTimes(1); });
    const [, sent] = proposeWindowMock.mock.calls[0] as [string, Readonly<Record<string, string>>];
    expect(sent).toMatchObject({ spaceId: ROOM, startsAt: "2030-05-10T18:00:00.000Z", endsAt: "2030-05-10T22:00:00.000Z" });
    expect(Object.keys(sent).sort()).toEqual(["endsAt", "idempotencyKey", "spaceId", "startsAt"]);
    await waitFor(() => { expect(screen.getByRole("status").textContent).toBe("Proposed 19:00 – 23:00 · waiting for the office. 19:30 is not part of it: tell the office with “Ask for something” in Event details · Took 7 as 7pm · Took 11 as 11pm."); });
    // The place it names is one this client has: the planner's foot links to it.
    render(<MemoryRouter initialEntries={[`/plan?eventId=${EVENT}`]}><ClientEventScheduleDock initiallyCollapsed /></MemoryRouter>);
    expect(screen.getByRole("link", { name: "Event details" }).getAttribute("href")).toBe(`/events/${EVENT}`);
  });

  it("says so when the bar already stands at the other times, so nothing is asked or sent", async () => {
    loaded({ kind: "hold" });
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry("6 for 6:30 till 11");
    expect((await screen.findByRole("status")).textContent).toBe("18:30 is not set here: tell the office with “Ask for something” in Event details.");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(proposeWindowMock).not.toHaveBeenCalled();
    // The same times with no second one are taken in silence, as before.
    typeEntry("6 till 11");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("tells a client who has never proposed that a time comes first, when nothing is asked", async () => {
    loaded(null);
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry("6 for 6:30 till 11");
    expect((await screen.findByRole("status")).textContent).toBe("18:30 is not set here: once you have proposed a time, tell the office with “Ask for something” in Event details.");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(proposeWindowMock).not.toHaveBeenCalled();
  });
});

// What the ribbon does not know must never look free. The client's time moves
// to another day (their own proposal past midnight, or the office's move) and
// that day's bookings cannot be read; or the same day cannot be read again.
describe("the client's When ribbon when the room's day cannot be read", () => {
  /** Glasgow's midnight at the end of 10 May 2030, and four hours after it. */
  const MIDNIGHT = SIX + 360 * MIN;
  const FOUR = MIDNIGHT + 240 * MIN;
  const SATURDAY = { kind: "busy" as const, startsAt: "2030-05-11T09:00:00.000Z", endsAt: "2030-05-11T13:00:00.000Z" };
  const refresh = vi.fn();

  /** The schedule as the next refresh reads it: the client's time at these hours. */
  function refreshPuts(kind: "hold" | "ink", startMs: number, endMs: number): void {
    refresh.mockImplementation(() => {
      const data = schedule({ kind });
      scheduleState.current = { status: "loaded", data: { ...data, slots: data.slots.map((slot) => ({ ...slot, startsAt: iso(startMs), endsAt: iso(endMs) })) }, refresh };
    });
  }

  function friday(): void {
    loaded({ kind: "hold" });
    refresh.mockReset();
    scheduleState.current = { status: "loaded", data: schedule({ kind: "hold" }), refresh };
    proposeWindowMock.mockResolvedValue({});
  }

  function saturdayFails(): void {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      (query.day === "2030-05-11" ? Promise.reject(new Error("offline")) : Promise.resolve(roomDay(query.day, []))));
  }

  function saturdayReads(): void {
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) =>
      Promise.resolve(roomDay(query.day, query.day === "2030-05-11" ? [SATURDAY] : [])));
  }

  /** On Friday with its bookings read, the client proposes midnight till 4am, which is Saturday. */
  async function proposeSaturday(readsNext: () => void): Promise<void> {
    friday();
    refreshPuts("hold", MIDNIGHT, FOUR);
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry("midnight till 4am");
    readsNext();
    fireEvent.click(await screen.findByText("Propose this time"));
  }

  /** Every sentence put into a live region from here on: what a screen reader is given to say. */
  function listen(): readonly string[] {
    const live = "[role='alert'], [role='status'], [aria-live]";
    const heard: string[] = [];
    const observer = new MutationObserver((changes) => {
      for (const change of changes) {
        const around = change.target instanceof Element ? change.target.closest(live) : change.target.parentElement?.closest(live);
        const inside = [...change.addedNodes].flatMap((node) => (node instanceof Element ? [...(node.matches(live) ? [node] : []), ...node.querySelectorAll(live)] : []));
        for (const region of [...(around === null || around === undefined ? [] : [around]), ...inside]) heard.push(region.textContent ?? "");
      }
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    stopListening = () => { observer.disconnect(); };
    return heard;
  }
  let stopListening = (): void => undefined;
  afterEach(() => { stopListening(); });

  /** A promise the test answers when it chooses. */
  function held<T>(): { readonly promise: Promise<T>; readonly answer: (value: T) => Promise<void>; readonly fail: () => Promise<void> } {
    let resolve: (value: T) => void = () => undefined;
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
    return {
      promise,
      answer: async (value) => { await act(async () => { resolve(value); await promise; }); },
      fail: async () => { await act(async () => { reject(new Error("offline")); await promise.catch(() => undefined); }); },
    };
  }

  it("never draws the new day as free: it says the day could not be read, keeps what became of the proposal, and Try again reads it", async () => {
    await proposeSaturday(saturdayFails);
    const failed = await screen.findByRole("alert");
    expect(failed.textContent).toContain("The room's day could not be reached");
    // Nothing to place a time on, and none can be sent, while Saturday is not known.
    expect(screen.queryByTestId("when-ribbon-strip")).toBeNull();
    typeEntry("10am-2pm");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Set" }).disabled).toBe(true);
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Proposed Sat 11 May, 00:00 – 04:00 · waiting for the office.");

    saturdayReads();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("when-ribbon-ingot");
    expect(screen.getAllByTestId("when-ribbon-ghost").map((ghost) => ghost.textContent)).toEqual(["Booked"]);
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Proposed Sat 11 May, 00:00 – 04:00 · waiting for the office.");
    typeEntry("10am-2pm");
    expect((await screen.findByRole("alert")).textContent).toContain("already booked");
    expect(proposeWindowMock).toHaveBeenCalledTimes(1);
  });

  it("says it is loading, and draws no strip, while the new day is read", async () => {
    await proposeSaturday(() => { getRoomDayMock.mockImplementation(() => new Promise<RoomDay>(() => undefined)); });
    expect(await screen.findByText("Loading the room's day…")).toBeTruthy();
    expect(screen.queryByTestId("when-ribbon-strip")).toBeNull();
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Proposed Sat 11 May, 00:00 – 04:00");
  });

  it("keeps the time field, its words and the keys while the new day is read, when it could not be, and once it is drawn", async () => {
    friday();
    refreshPuts("hold", MIDNIGHT, FOUR);
    const proposal = held<unknown>();
    proposeWindowMock.mockReturnValue(proposal.promise);
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry("midnight till 4am");
    fireEvent.click(await screen.findByText("Propose this time"));
    // They go on typing before the office has answered, and are still typing as Saturday is asked for.
    const field = screen.getByTestId<HTMLInputElement>("when-ribbon-entry");
    act(() => { field.focus(); });
    fireEvent.change(field, { target: { value: "10am-2" } });
    const saturday = held<RoomDay>();
    getRoomDayMock.mockReturnValue(saturday.promise);
    await proposal.answer({});
    const stillTyping = (): void => {
      expect(screen.getByTestId("when-ribbon-entry")).toBe(field);
      expect(document.activeElement).toBe(field);
      expect(field.value).toBe("10am-2");
    };
    expect(screen.getByText("Loading the room's day…")).toBeTruthy();
    stillTyping();
    await saturday.fail();
    expect(screen.getByText(/could not be reached/u)).toBeTruthy();
    stillTyping();
    saturdayReads();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("when-ribbon-ingot");
    stillTyping();
    typeEntry("10am-2pm");
    expect((await screen.findByRole("alert")).textContent).toContain("already booked");
    expect(proposeWindowMock).toHaveBeenCalledTimes(1);
  });

  it("says each sentence once: a refusal is not said again when the new day is drawn", async () => {
    friday();
    proposeWindowMock.mockRejectedValue(new ApiError(409, "decided", "WINDOW_DECIDED"));
    const drawAgain = renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    const heard = listen();
    fireEvent.click(await screen.findByText("Propose this time"));
    await screen.findByText(/only they can change it now/u);
    // The schedule read since shows the office's move to Saturday.
    refreshPuts("ink", MIDNIGHT, FOUR);
    refresh();
    const saturday = held<RoomDay>();
    getRoomDayMock.mockReturnValue(saturday.promise);
    drawAgain();
    expect(screen.getByText("Loading the room's day…")).toBeTruthy();
    await saturday.answer(roomDay("2030-05-11", []));
    await screen.findByTestId("when-ribbon-ingot");
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("only they can change it now");
    expect(heard.filter((said) => said.includes("only they can change it now"))).toHaveLength(1);
  });

  it("says an answer that comes while there is no bar", async () => {
    friday();
    refreshPuts("hold", MIDNIGHT, FOUR);
    const first = held<unknown>();
    const second = held<unknown>();
    proposeWindowMock.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    for (const text of ["midnight till 4am", "7 till 10"]) {
      typeEntry(text);
      fireEvent.click(await screen.findByText("Propose this time"), { detail: 0 });
    }
    getRoomDayMock.mockReturnValue(held<RoomDay>().promise);
    await first.answer({});
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    const heard = listen();
    await second.answer({});
    await waitFor(() => { expect(heard.filter((said) => said.includes("Proposed 19:00 – 22:00 · waiting for the office."))).toHaveLength(1); });
  });

  it("gives the keys to the ribbon, not to the room, when the bar they were on goes, says why once, and gives them back to the bar", async () => {
    friday();
    refreshPuts("hold", MIDNIGHT, FOUR + 60 * MIN);
    renderRibbon();
    const bar = await screen.findByTestId("when-ribbon-ingot");
    act(() => { bar.focus(); });
    for (let quarter = 0; quarter < 24; quarter += 1) fireEvent.keyDown(bar, { key: "ArrowRight" });
    fireEvent.keyDown(bar, { key: "Enter" });
    saturdayFails();
    const propose = await screen.findByRole("button", { name: "Propose this time" });
    act(() => { propose.focus(); });
    fireEvent.click(propose, { detail: 0 });
    const failed = await screen.findByRole("alert");
    // Not on the sentence, which is said as it comes: read out by the focus too, it would be said twice.
    expect(document.activeElement?.textContent).toBe("When");
    expect(document.activeElement?.getAttribute("data-keys-own-arrows")).toBe("true");
    expect(failed.contains(document.activeElement)).toBe(false);
    saturdayReads();
    const again = screen.getByRole("button", { name: "Try again" });
    act(() => { again.focus(); });
    fireEvent.click(again, { detail: 0 });
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    expect(document.activeElement).toBe(ingot);
  });

  it("keeps the same day's bookings when they cannot be read again, and says they may have changed", async () => {
    friday();
    refreshPuts("hold", SIX + 15 * MIN, SIX + 315 * MIN);
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    getRoomDayMock.mockRejectedValue(new Error("offline"));
    fireEvent.click(await screen.findByText("Propose this time"), { detail: 0 });
    const stale = await screen.findByRole("alert");
    expect(stale.textContent).toContain("The room's bookings could not be read again, so newer ones may be missing.");
    expect(screen.getAllByTestId("when-ribbon-ghost").map((ghost) => ghost.textContent)).toEqual(["Booked", "Held"]);
    expect(screen.getByTestId("when-ribbon-say").textContent).toContain("Proposed 18:15 – 23:15");
    getRoomDayMock.mockImplementation((_event: string, query: { day: string }) => Promise.resolve(roomDay(query.day, query.day === "2030-05-10" ? [HELD_AFTERNOON] : [])));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }), { detail: 0 });
    await waitFor(() => { expect(screen.getAllByTestId("when-ribbon-ghost").map((ghost) => ghost.textContent)).toEqual(["Held"]); });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not claim a refresh it has not made when the office has confirmed the time on another day", async () => {
    friday();
    refreshPuts("ink", MIDNIGHT, FOUR);
    proposeWindowMock.mockRejectedValue(new ApiError(409, "decided", "WINDOW_DECIDED"));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    saturdayFails();
    fireEvent.click(await screen.findByText("Propose this time"));
    expect((await screen.findByText(/could not be reached/u)).getAttribute("role")).toBe("alert");
    const said = screen.getByTestId("when-ribbon-say").textContent;
    expect(said).toContain("only they can change it now");
    expect(said).not.toContain("refreshed");
  });
});

describe("the client's When ribbon and a time past the day it draws", () => {
  // Read with Friday, though Friday's strip ends at midnight: the room is booked from 00:30 to 03:30 on Saturday.
  const NIGHT = { kind: "busy" as const, startsAt: "2030-05-10T23:30:00.000Z", endsAt: "2030-05-11T02:30:00.000Z" };

  it.each([
    ["midnight till 4am", "Sat 11 May, 00:00 – 04:00"],
    ["10pm till 1am", "Fri 10 May, 22:00 – Sat 11 May, 01:00"],
  ])("%s: the question names the day, seen and aloud, and says its bookings are not shown; so does what was proposed", async (text, named) => {
    loaded({ kind: "hold" });
    proposeWindowMock.mockResolvedValue({});
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    typeEntry(text);
    const question = `Propose ${named} to the office? The bookings on Sat 11 May are not shown here.`;
    const confirm = await screen.findByRole("alertdialog", { name: question });
    expect(confirm.textContent).toContain(question);
    expect(screen.getByText(`${question} Propose this time, or Leave it.`)).toBeTruthy();
    fireEvent.click(within(confirm).getByText("Propose this time"));
    await waitFor(() => { expect(screen.getByRole("status").textContent).toContain(`Proposed ${named} · waiting for the office.`); });
  });

  it("counts a booking it has read for the small hours after the day, and draws only the day's own", async () => {
    loaded({ kind: "hold" }, [BUSY_MORNING, HELD_AFTERNOON, NIGHT]);
    renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    expect(screen.getAllByTestId("when-ribbon-ghost").map((ghost) => ghost.textContent)).toEqual(["Booked", "Held"]);
    typeEntry("midnight till 4am");
    expect((await screen.findByRole("alert")).textContent).toContain("already booked");
    expect(screen.queryByTestId("when-ribbon-confirm")).toBeNull();
    // Up to midnight is free, and nearer to that booking than the venue likes. It is all on Friday, so no day is named.
    typeEntry("9pm till midnight");
    const confirm = await screen.findByTestId("when-ribbon-confirm");
    expect(confirm.textContent).toContain("Propose 21:00 – 00:00 to the office?");
    expect(confirm.textContent).toContain("90");
    expect(confirm.textContent).not.toContain("not shown here");
    // Sent with that warning, it still says what became of the proposal.
    proposeWindowMock.mockResolvedValue({});
    fireEvent.click(within(confirm).getByText("Propose this time"));
    await waitFor(() => { expect(screen.getByRole("status").textContent).toMatch(/^Proposed 21:00 – 00:00 · waiting for the office\..*90 minutes/u); });
  });
});

describe("the client's When ribbon when the schedule cannot be read", () => {
  it("keeps what became of the proposal, and the bar where it was proposed, with Try again", async () => {
    loaded({ kind: "hold" });
    const answer = scheduleState.current as { readonly data: ClientEventSchedule };
    const refresh = vi.fn(() => { scheduleState.current = { status: "error", data: null, refresh }; });
    scheduleState.current = { status: "loaded", data: answer.data, refresh };
    proposeWindowMock.mockResolvedValue({});
    const drawAgain = renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    fireEvent.click(await screen.findByText("Propose this time"));
    expect(await screen.findByText(/^Proposed 18:15 – 23:15/u)).toBeTruthy();
    // The room's day answers again, with its own copy of the bookings; the schedule does not.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    drawAgain();
    expect(screen.getByText(/^Proposed 18:15 – 23:15/u)).toBeTruthy();
    expect(screen.getByTestId("when-ribbon-ingot").getAttribute("aria-label")).toContain("18:15 – 23:15");
    expect(screen.getByRole("alert").textContent).toContain("could not be read again");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it.each(["event", "account"])("never keeps the schedule it last read for another %s", async (other) => {
    loaded({ kind: "hold" });
    const answer = scheduleState.current as { readonly data: ClientEventSchedule };
    if (other === "event") scheduleState.current = { status: "loaded", data: { ...answer.data, event: { ...answer.data.event, id: SECOND } }, refresh: vi.fn() };
    const drawAgain = renderRibbon();
    await screen.findByTestId("when-ribbon-ingot");
    if (other === "account") act(() => { useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000cd", email: "other@test.invalid", role: "client", platformRole: "none", venueId: null, name: "Other Client" }); });
    scheduleState.current = { status: "error", data: null, refresh: vi.fn() };
    drawAgain();
    expect(screen.queryByTestId("when-ribbon-ingot")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("could not be reached");
  });

  it("says that the sign-in has ended, and where to sign in again, not that the room could not be reached", async () => {
    scheduleState.current = { status: "sign-in-required", data: null, refresh: vi.fn() };
    renderRibbon();
    const said = await screen.findByRole("alert");
    expect(said.textContent).toBe("You have been signed out. Sign in again to see the room's day. Sign in");
    expect(within(said).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(`/login?returnTo=${encodeURIComponent(`/plan?eventId=${EVENT}`)}`);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says so too when it had ended before the proposal, so nothing was proposed", async () => {
    loaded({ kind: "hold" });
    proposeWindowMock.mockRejectedValue(new ApiError(401, "Session expired — please sign in again", "UNAUTHORIZED"));
    renderRibbon();
    const ingot = await screen.findByTestId("when-ribbon-ingot");
    fireEvent.keyDown(ingot, { key: "ArrowRight" });
    fireEvent.keyDown(ingot, { key: "Enter" });
    fireEvent.click(await screen.findByText("Propose this time"));
    expect((await screen.findByRole("alert")).textContent).toBe("Nothing was proposed: you have been signed out. Sign in again, then propose your time.");
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { ackProgress, listPendingProgress } from "../../lib/progress-sync-queue.js";
import { ELAINE, signIn } from "../../test/floor-people.js";
import { emptyDeviceStores, failDeviceWrites } from "../../test/device-store.js";

// ---------------------------------------------------------------------------
// A setup sheet whose layout's events change while it is open.
//
// A sheet asks the server for its checks, and sends its ticks, by its own
// address: the event its link names, or none. The server chooses where the
// layout's ticks are kept from that and from the layout's events going ahead,
// again on every read and every write: the event named if it is one of them,
// else the only one, else none. So the office cancelling one of two events,
// booking a cancelled one again, or taking one out of the layout, moves the
// ticks under a sheet that is open, and every sheet at one address is answered
// alike, whichever of them was opened before the change and whichever after.
// The sheet follows the server and says so in words: where its checks now
// count, and where the earlier ones are. Nothing is moved unannounced, and
// what the sheet had waiting to send stays its own: it is sent by the sheet's
// address, so it lands in the new place, and the words say so.
//
// The "server" below keeps one set of ticked rows for each event and one for
// none, and chooses between them as the API does (progressEventFor): from the
// events going ahead, the event named if it is one of them, else the only
// one, else none. The real page and the real offline queue run, on a stand-in
// device that keeps what it is given (test/device-store; happy-dom has no
// IndexedDB, and the queue refuses a device that cannot keep a tick).
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const CONFIG = "00000000-0000-4000-8000-0000000000a1";
const EVENT_A = "00000000-0000-4000-8000-0000000000e1";
const EVENT_B = "00000000-0000-4000-8000-0000000000e2";
const EVENT_C = "00000000-0000-4000-8000-0000000000e3";
const ROW_KEY = "furniture|Centre|Round table|0";
const OTHER_ROW_KEY = "furniture|Centre|Lectern|0";
const ONE_PENDING = "1 offline edit pending sync";
const OPEN_ITS_CHECKS = "Open the sheet for the event its checks counted on";

const CHANGED = "The events on this layout changed after this sheet was opened.";
const ON_THE_ONLY_EVENT = "Its checks now count on the only event going ahead, and show what has been checked for it.";
const ON_ITS_EVENT = "Its checks now count on the event this sheet was opened for, and show what has been checked for it.";
const ON_NO_EVENT = "Its checks now count on no event.";
const BEFORE_NO_EVENT = "Checks made here while it counted on no event stay with no event, and aren't shown here.";
const BEFORE_AN_EVENT = "Checks made here while it counted on an event stay with that event, and aren't shown here.";
const BEFORE_BOTH = "Checks made here while it counted on no event stay with no event, and those made while it counted on an event stay with that event; none are shown here.";
const STILL_SENDING = "Changes this device was still sending count here.";

function sheet(): HallkeeperSheetV2 {
  return HallkeeperSheetV2Schema.parse({
    config: { id: CONFIG, name: "Shared dinner", guestCount: 8, layoutStyle: "dinner-rounds" },
    venue: { name: "Test venue", address: "Test address", timezone: "Europe/London" },
    space: { name: "Test room", widthM: 21, lengthM: 10.5, heightM: 6 },
    timing: null,
    instructions: null,
    phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
      key: ROW_KEY, name: "Round table", category: "table", qty: 1,
      afterDepth: 0, isAccessory: false, notes: "",
    }, {
      key: OTHER_ROW_KEY, name: "Lectern", category: "other", qty: 1,
      afterDepth: 0, isAccessory: false, notes: "",
    }] }] }],
    totals: { entries: [], totalRows: 2, totalItems: 2 },
    diagramUrl: null,
    floorPlan: null,
    webViewUrl: `https://example.test/hallkeeper/${CONFIG}`,
    generatedAt: new Date().toISOString(),
    approval: null,
  });
}

/** An event going ahead, one cancelled, or one still going ahead that the layout no longer serves
 *  (an archived variant, a phase frozen on another layout). */
type Standing = "going ahead" | "cancelled" | "left the layout";

/** A request that reached the server: what it asked by (the event in its address, or none). */
interface Call {
  readonly method: "GET" | "PATCH";
  readonly asked: string | null;
  readonly rowKey: string | null;
  readonly checked: boolean | null;
}

interface Venue {
  /** While true, a write is answered 503, as a server that is down answers it. */
  down: boolean;
  /** A read asked by this event is answered 503, whatever else is read; null for none. */
  unreadableFor: string | null;
  /** Told each write as it reaches the server, before the server takes it; the promise it returns holds the write. */
  holdWrite: ((call: Call) => Promise<void> | undefined) | null;
  /** Told each write once the server has taken it; the promise it returns holds the answer on its way back. */
  holdAnswer: ((call: Call) => Promise<void> | undefined) | null;
  /** One of the layout's events changes standing: cancelled, booked again, or taken out of the layout. */
  readonly set: (eventId: string, standing: Standing) => void;
  /** Another sheet's tick, kept where the server keeps that sheet's ticks: an event, or none (null). */
  readonly tickOn: (eventId: string | null, rowKey: string, at?: string) => void;
  /** The rows ticked for an event, or for none (null). */
  readonly kept: (eventId: string | null) => string[];
  /** Every request that reached the server, in the order it arrived. */
  readonly calls: Call[];
  /** The writes among them. */
  readonly writes: () => Call[];
}

function venueServer(events: Record<string, Standing>): Venue {
  const standing = new Map<string, Standing>(Object.entries(events));
  // The rows ticked in each scope, and when each was given: at its press, as the API keeps it.
  const ticks = new Map<string, Map<string, string>>();
  const calls: Call[] = [];
  const rowsOf = (eventId: string | null): Map<string, string> => {
    const key = eventId ?? "";
    const held = ticks.get(key) ?? new Map<string, string>();
    ticks.set(key, held);
    return held;
  };
  const scopeFor = (named: string | null): { readonly eventId: string | null; readonly linkedEvents: number } => {
    const ahead = [...standing].filter(([, state]) => state === "going ahead").map(([eventId]) => eventId);
    const eventId = named !== null && ahead.includes(named) ? named : ahead.length === 1 ? ahead[0] ?? null : null;
    return { eventId, linkedEvents: ahead.length };
  };
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  const venue: Venue = {
    down: false,
    unreadableFor: null,
    holdWrite: null,
    holdAnswer: null,
    set: (eventId, state) => { standing.set(eventId, state); },
    tickOn: (eventId, rowKey, at = "2026-09-07T08:00:00.000Z") => { rowsOf(eventId).set(rowKey, at); },
    kept: (eventId) => [...rowsOf(eventId).keys()],
    calls,
    writes: () => calls.filter((call) => call.method === "PATCH"),
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const [path = "", search = ""] = url.split("?");
    if (path.endsWith("/v2")) return json(sheet());
    if (!path.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    const asked = new URLSearchParams(search).get("eventId");
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { rowKey: string; checked: boolean; pressedAt: string };
      const call: Call = { method: "PATCH", asked, rowKey: body.rowKey, checked: body.checked };
      calls.push(call);
      if (venue.down) return new Response(null, { status: 503 });
      await venue.holdWrite?.(call);
      // The server chooses where the tick is kept when it takes it.
      const scope = scopeFor(asked);
      if (body.checked) rowsOf(scope.eventId).set(body.rowKey, body.pressedAt);
      else rowsOf(scope.eventId).delete(body.rowKey);
      await venue.holdAnswer?.(call);
      return json({ configId: CONFIG, eventId: scope.eventId, rowKey: body.rowKey, checked: body.checked });
    }
    calls.push({ method: "GET", asked, rowKey: null, checked: null });
    if (venue.unreadableFor !== null && asked === venue.unreadableFor) return new Response(null, { status: 503 });
    const scope = scopeFor(asked);
    const checked: Record<string, string> = {};
    for (const [rowKey, at] of rowsOf(scope.eventId)) checked[rowKey] = at;
    return json({ configId: CONFIG, ...scope, checked });
  }));
  return venue;
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

/** The notice that the layout's events changed, whichever way it starts: seen while the sheet was open, or since the device last showed it. */
const EVENTS_CHANGED = /The events on this layout changed after/u;

/** One device with the sheet open at its address: opened for the event a search names, or for none. */
interface Tablet {
  readonly row: (checked: boolean) => Promise<HTMLElement>;
  readonly lectern: (checked: boolean) => Promise<HTMLElement>;
  /** The words of the notice that the layout's events changed (its own words, not a link in it), or null while there are none. */
  readonly notice: () => string | null;
  /** The live region that carries the notice, or null while there is none. */
  readonly alert: () => HTMLElement | null;
  /** The link that opens the sheet of the event the checks counted on, or null while there is none. */
  readonly link: () => HTMLElement | null;
  /** Whether the sheet says its checks count on no Today's rooms line. */
  readonly untied: () => boolean;
}

/** What an element says itself: its own text, not the text of a link or any other element inside it. */
function wordsOf(element: HTMLElement | null): string | null {
  if (element === null) return null;
  return [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? "").join("").trim();
}

function tablet(search = ""): Tablet {
  // Each tablet is a device of its own, and opens with nothing remembered of what an earlier one showed.
  window.localStorage.clear();
  const view = render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG}${search}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
  const inside = within(view.container);
  return {
    row: (checked) => inside.findByRole("checkbox", { name: /Round table/u, checked }),
    lectern: (checked) => inside.findByRole("checkbox", { name: /Lectern/u, checked }),
    notice: () => wordsOf(inside.queryByText(EVENTS_CHANGED)),
    alert: () => inside.queryByText(EVENTS_CHANGED),
    link: () => inside.queryByRole("link", { name: OPEN_ITS_CHECKS }),
    untied: () => inside.queryByText(/won't count on Today's rooms/u) !== null,
  };
}

/** The sheet at its address: opened for the event a search names, or for none. */
function mount(search = ""): void {
  tablet(search);
}

function row(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Round table/u, checked });
}

function lectern(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Lectern/u, checked });
}

/**
 * The page is shown again, and reads the shared checks. One turn of the event
 * loop passes first: the page hears this through listeners its effects attach,
 * which React can run a turn after the rows are on screen.
 */
async function showAgain(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

/** Long enough for anything already set in motion to reach the server, and for the answer to a write to come back. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

function theChange(): Promise<HTMLElement> {
  return screen.findByText(EVENTS_CHANGED);
}

async function queueIsEmpty(): Promise<void> {
  await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
}

beforeEach(() => { signIn(ELAINE); });

afterEach(async () => {
  cleanup();
  signIn(null);
  vi.unstubAllGlobals();
  for (const queued of await listPendingProgress()) await ackProgress(queued.configId, queued.rowKey, queued.eventId ?? null);
  await emptyDeviceStores();
});

describe("a setup sheet whose layout's events change while it is open", () => {
  it("says where its checks now count, and where the earlier ones are, when one of two events is cancelled, and shows a colleague's tick", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount();
    // Opened with no event on a layout serving two: its own tick is kept with no event, and its answer is back.
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });
    await settle();

    venue.set(EVENT_A, "cancelled");
    // A colleague, on a sheet opened for the event left, ticks the lectern.
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
    expect(notice.getAttribute("role")).toBe("alert");
    // The colleague's tick shows; this sheet's own earlier tick, kept with no event, does not.
    expect((await lectern(true)).getAttribute("aria-checked")).toBe("true");
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/won't count on Today's rooms/u)).toBeNull();
    expect(venue.kept(null)).toEqual([ROW_KEY]);
  });

  it("says so too when the layout's only event, cancelled, is booked again, and shows a colleague's tick", async () => {
    const venue = venueServer({ [EVENT_A]: "cancelled" });
    mount();
    // No event goes ahead: its own tick is kept with no event, and its answer is back.
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });
    await settle();

    venue.set(EVENT_A, "going ahead");
    // A colleague, on a sheet opened for the event, ticks the lectern.
    venue.tickOn(EVENT_A, OTHER_ROW_KEY);
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
    expect((await lectern(true)).getAttribute("aria-checked")).toBe("true");
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(venue.kept(null)).toEqual([ROW_KEY]);
  });

  it("says so at once when its own tick lands where the server now counts it, and that the tick counts there", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount();
    await row(false);

    venue.set(EVENT_A, "cancelled");
    // No read of the shared checks has come yet: the tick itself is what finds the change.
    fireEvent.click(await lectern(false));

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT} ${STILL_SENDING}`);
    await waitFor(() => { expect(venue.kept(EVENT_B)).toEqual([OTHER_ROW_KEY]); });
    expect((await lectern(true)).getAttribute("aria-checked")).toBe("true");
  });

  it("says its earlier checks are kept with an event, when the event it was opened for is cancelled", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount(`?eventId=${EVENT_A}`);
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(EVENT_A)).toEqual([ROW_KEY]); });
    await settle();

    venue.set(EVENT_A, "cancelled");
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_AN_EVENT}`);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(venue.kept(EVENT_A)).toEqual([ROW_KEY]);
  });

  it("never says an event is no longer going ahead when it left the layout's events and still goes ahead", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    mount(`?eventId=${EVENT_A}`);
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(EVENT_A)).toEqual([ROW_KEY]); });
    await settle();

    // An archived variant, or a phase frozen on another layout: still going ahead, no longer this layout's.
    venue.set(EVENT_A, "left the layout");
    await showAgain();

    const notice = await theChange();
    expect(notice.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_AN_EVENT}`);
    expect(notice.textContent).not.toMatch(/no longer going ahead/u);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(venue.kept(EVENT_A)).toEqual([ROW_KEY]);
  });

  it("keeps a tick it had waiting to send as its own, and sends it to where the server counts it now", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    venue.down = true;
    mount();
    // The server is down: the tick waits on the device, with no event.
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await theChange();
    // It still shows as ticked and still counts as waiting.
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();

    // The attempt the page just made has come back with the server still down.
    await settle();
    venue.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(venue.kept(EVENT_B)).toEqual([ROW_KEY]);
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    await waitFor(() => { expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull(); });
  });

  it("says that a tick it had waiting to send counts where its checks count now, before the link to the event it counted on", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead" });
    venue.down = true;
    const device = tablet();
    // The server is down: the tick waits on the device, made at the sheet's own address.
    fireEvent.click(await device.row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    // A second event is booked: the sheet's checks now count on no event, and the waiting tick with them.
    venue.set(EVENT_B, "going ahead");
    await showAgain();
    const words = `${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT} ${STILL_SENDING}`;
    await waitFor(() => { expect(device.notice()).toBe(words); });
    expect((await device.row(true)).getAttribute("aria-checked")).toBe("true");
    // The link stays after the words.
    expect(device.alert()?.textContent).toBe(`${words} ${OPEN_ITS_CHECKS}`);
    expect(device.link()?.getAttribute("href")).toBe(`/hallkeeper/${CONFIG}?eventId=${EVENT_A}`);

    // The attempt the page just made has come back with the server still down; then it is back, and the tick lands there.
    await settle();
    venue.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    expect(venue.kept(null)).toEqual([ROW_KEY]);
    expect(venue.kept(EVENT_A)).toEqual([]);
    await settle();
  });
});

describe("a setup sheet asks by its own address", () => {
  it("asks by none on every read, write and queued tick, though the server answers with the event going ahead", async () => {
    const venue = venueServer({ [EVENT_A]: "cancelled", [EVENT_B]: "going ahead" });
    mount();
    // Opened with no event: the server keeps this layout's ticks with the one event going ahead.
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(EVENT_B)).toEqual([ROW_KEY]); });
    await showAgain();

    // A tick the server cannot take waits on the device, and is sent when it can.
    venue.down = true;
    fireEvent.click(await lectern(false));
    await screen.findByRole("status", { name: ONE_PENDING });
    expect((await listPendingProgress()).map((op) => op.eventId ?? null)).toEqual([null]);
    await settle();
    venue.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();

    expect(venue.kept(EVENT_B).sort()).toEqual([ROW_KEY, OTHER_ROW_KEY].sort());
    expect(venue.calls.length).toBeGreaterThan(4);
    expect(venue.calls.filter((call) => call.asked !== null)).toEqual([]);
  });

  it("asks by the event it was opened for on every read, write and queued tick, though that event is cancelled and the server answers with another", async () => {
    const venue = venueServer({ [EVENT_A]: "cancelled", [EVENT_B]: "going ahead" });
    mount(`?eventId=${EVENT_A}`);
    // The event named is not going ahead: the server keeps this layout's ticks with the one that is.
    fireEvent.click(await row(false));
    await waitFor(() => { expect(venue.kept(EVENT_B)).toEqual([ROW_KEY]); });
    await showAgain();

    venue.down = true;
    fireEvent.click(await lectern(false));
    await screen.findByRole("status", { name: ONE_PENDING });
    expect((await listPendingProgress()).map((op) => op.eventId ?? null)).toEqual([EVENT_A]);
    await settle();
    venue.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();

    expect(venue.kept(EVENT_B).sort()).toEqual([ROW_KEY, OTHER_ROW_KEY].sort());
    expect(venue.calls.length).toBeGreaterThan(4);
    expect(venue.calls.filter((call) => call.asked !== EVENT_A)).toEqual([]);
  });

  it("brings every sheet on a layout back to no event when the cancelled event is booked again, the one opened in between and the ones that followed alike", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    // Two tablets opened with no event on a layout serving two. One ticks the round table:
    // kept with no event, and a colleague's tick for the other tablet.
    const first = tablet();
    const second = tablet();
    fireEvent.click(await first.row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });

    // One event is cancelled, and a colleague, on a sheet opened for the event left, ticks the lectern.
    venue.set(EVENT_A, "cancelled");
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);
    await showAgain();
    await waitFor(() => { expect(first.notice()).not.toBeNull(); });
    await waitFor(() => { expect(second.notice()).not.toBeNull(); });
    await first.lectern(true);
    await second.row(false);

    // The event is booked again, and a third tablet is opened: the server keeps the layout's ticks with no event again.
    venue.set(EVENT_A, "going ahead");
    const third = tablet();
    await third.row(true);
    expect((await third.lectern(false)).getAttribute("aria-checked")).toBe("false");
    expect(third.notice()).toBeNull();

    // The two that followed to the event left follow back, and say so: every sheet ends on the same checks.
    await showAgain();
    const back = `${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`;
    await waitFor(() => { expect(first.notice()).toBe(back); });
    await waitFor(() => { expect(second.notice()).toBe(back); });
    for (const device of [first, second, third]) {
      await device.row(true);
      await device.lectern(false);
      expect(device.untied()).toBe(true);
    }
    expect(third.notice()).toBeNull();
  });

  it("moves a sheet that went to the only event going ahead back to no event when a second event is booked, and a sheet opened after reads the same", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    // A colleague, on a sheet opened for the event going ahead, ticked the round table.
    venue.tickOn(EVENT_A, ROW_KEY);
    const first = tablet();
    // Opened with no event: the server keeps this layout's ticks with the one event going ahead.
    await first.row(true);
    expect(first.untied()).toBe(false);

    // The cancelled event is booked again, and a colleague, on a sheet opened with no event, ticks the lectern.
    venue.set(EVENT_B, "going ahead");
    venue.tickOn(null, OTHER_ROW_KEY);
    await showAgain();
    await waitFor(() => { expect(first.notice()).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`); });
    await first.lectern(true);
    await first.row(false);
    expect(first.untied()).toBe(true);

    // A sheet opened now is answered the same, and has nothing to say of a change.
    const second = tablet();
    await second.lectern(true);
    await second.row(false);
    expect(second.untied()).toBe(true);
    expect(second.notice()).toBeNull();
  });

  it("says its checks count on the event it was opened for when that event is booked again beside another going ahead", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    // A colleague, on a sheet opened for the event going ahead, ticked the round table.
    venue.tickOn(EVENT_A, ROW_KEY);
    const sheetFor = tablet(`?eventId=${EVENT_B}`);
    // The event named is cancelled: the server keeps this layout's ticks with the one that goes ahead.
    await sheetFor.row(true);

    // The event named is booked again, two go ahead, and a colleague, on a sheet opened for it, ticks the lectern.
    venue.set(EVENT_B, "going ahead");
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);
    await showAgain();

    await waitFor(() => { expect(sheetFor.notice()).toBe(`${CHANGED} ${ON_ITS_EVENT} ${BEFORE_AN_EVENT}`); });
    expect(sheetFor.notice()).not.toMatch(/only event going ahead|event that is going ahead/u);
    await sheetFor.lectern(true);
    await sheetFor.row(false);
  });

  it("says where all the earlier checks are after two moves in a row", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead", [EVENT_C]: "cancelled" });
    const device = tablet();
    // Opened with no event on a layout serving two: its own tick is kept with no event, and its answer is back.
    fireEvent.click(await device.row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });
    await settle();

    // First move: one of the two is cancelled, and the sheet goes to the event left.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });
    fireEvent.click(await device.lectern(false));
    await waitFor(() => { expect(venue.kept(EVENT_B)).toEqual([OTHER_ROW_KEY]); });
    await settle();

    // Second move: that event is cancelled and another is booked, the only one going ahead.
    venue.set(EVENT_B, "cancelled");
    venue.set(EVENT_C, "going ahead");
    venue.tickOn(EVENT_C, ROW_KEY);
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_BOTH}`); });
    await device.row(true);
    await device.lectern(false);
    expect(venue.kept(null)).toEqual([ROW_KEY]);
    expect(venue.kept(EVENT_B)).toEqual([OTHER_ROW_KEY]);
  });

  it("never lets a tick queued before the server moved its ticks land over a later untick", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    venue.down = true;
    mount();
    // A tick on the round table waits on the device, with no event.
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    // One event is cancelled and the sheet follows the server to the event left.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await theChange();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    // The attempt the page just made has come back with the server still down.
    await settle();
    const sent = venue.writes().length;

    // The server is back, and holds the queued tick's send on its way.
    const replay = deferred<undefined>();
    venue.down = false;
    venue.holdWrite = (call) => (call.checked === true ? replay.promise.then(() => undefined) : undefined);
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(venue.writes().length).toBe(sent + 1); });

    // The hallkeeper unticks the round table while the send is under way: it waits its turn.
    fireEvent.click(await row(true));
    await settle();
    expect(venue.writes().length).toBe(sent + 1);

    await act(async () => { replay.resolve(undefined); await replay.promise; });
    await waitFor(() => { expect(venue.writes().slice(sent).map((write) => write.checked)).toEqual([true, false]); });
    await queueIsEmpty();
    await settle();
    // The untick, the newer word, is what the server holds and the sheet shows.
    expect(venue.kept(EVENT_B)).toEqual([]);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
  });
});

describe("one layout open at two of its addresses", () => {
  /** A layout open with no event while its checks count on none: a tick on the round table waits on the device under that
   *  address, and the untick made after it is on its way, its answer held back. `keepsTheUntick` is whether the device could
   *  keep the untick, which it is asked to do before it is sent. */
  async function anUntickOnItsWay(keepsTheUntick: boolean): Promise<{ readonly venue: Venue; readonly answer: () => Promise<void> }> {
    const venue = venueServer({ [EVENT_A]: "going ahead" });
    const device = tablet();
    await device.row(false);
    // A second event is booked: the sheet with no event goes to no event, and its alert links to the first event's sheet.
    venue.set(EVENT_B, "going ahead");
    await showAgain();
    await screen.findByRole("link", { name: OPEN_ITS_CHECKS });

    // The server falters as it takes a tick on the round table, which waits on the device, under the address with no event.
    venue.down = true;
    fireEvent.click(await device.row(false));
    await screen.findByRole("status", { name: ONE_PENDING });
    await settle();
    expect(await waitingWithNoEvent()).toEqual([true]);
    venue.tickOn(null, ROW_KEY, (await listPendingProgress())[0]?.tappedAt);

    // It is back. The hallkeeper unticks the row: the server takes the untick, and its answer is still on its way.
    const answer = deferred<undefined>();
    venue.down = false;
    venue.holdAnswer = (call) => (call.checked === false ? answer.promise.then(() => undefined) : undefined);
    failDeviceWrites(!keepsTheUntick);
    fireEvent.click(await device.row(true));
    await waitFor(() => { expect(venue.writes().at(-1)).toMatchObject({ asked: null, rowKey: ROW_KEY, checked: false }); });
    failDeviceWrites(false);
    return { venue, answer: async () => { await act(async () => { answer.resolve(undefined); await answer.promise; }); } };
  }

  /** What the device holds for the address with no event: whether each waiting change is a tick. */
  async function waitingWithNoEvent(): Promise<readonly boolean[]> {
    const waiting = await listPendingProgress();
    expect(waiting.map((op) => op.eventId ?? null)).toEqual(waiting.map(() => null));
    return waiting.map((op) => op.desiredChecked);
  }

  it("never sends a tick that waited at one address over a later untick on its way from there, when the sheet at the other address sends the queue", async () => {
    const { venue, answer } = await anUntickOnItsWay(true);
    // The untick took the waiting tick's place on the device before it was sent: the older word is nowhere.
    expect(await waitingWithNoEvent()).toEqual([false]);
    const callsBefore = venue.calls.length;
    const writesBefore = venue.writes().length;

    // In the same page they follow the link to the event's sheet, whose opening sends the device's queue. The untick is
    // still being sent, so it is left to its own send: nothing is asked or sent for the address with no event.
    fireEvent.click(await screen.findByRole("link", { name: OPEN_ITS_CHECKS }));
    await waitFor(() => {
      expect(venue.calls.slice(callsBefore).some((call) => call.method === "GET" && call.asked === EVENT_A)).toBe(true);
    });
    await settle();
    expect(venue.calls.slice(callsBefore).filter((call) => call.asked === null)).toEqual([]);
    expect(venue.writes().slice(writesBefore)).toEqual([]);

    await answer();
    await queueIsEmpty();
    await settle();
    expect(venue.writes().slice(writesBefore)).toEqual([]);
    expect(venue.kept(null)).toEqual([]);
  });

  it("holds a tick waiting at one address behind a later untick the device could not keep, when the sheet at the other address sends the queue", async () => {
    const { venue, answer } = await anUntickOnItsWay(false);
    // The untick is on its way and nowhere on the device, which still holds the tick made before it.
    expect(await waitingWithNoEvent()).toEqual([true]);
    const callsBefore = venue.calls.length;
    const writesBefore = venue.writes().length;

    // In the same page they follow the link to the event's sheet, whose opening sends the device's queue: it asks what
    // the server holds for the address with no event, which only the send of the waiting tick asks here.
    fireEvent.click(await screen.findByRole("link", { name: OPEN_ITS_CHECKS }));
    await waitFor(() => {
      expect(venue.calls.slice(callsBefore).some((call) => call.method === "GET" && call.asked === null)).toBe(true);
    });
    await settle();
    // The waiting tick waits behind the untick, which is still on its way.
    expect(venue.writes().slice(writesBefore)).toEqual([]);

    // The untick's answer comes back: it is the newer word, so the waiting tick is retired unsent.
    await answer();
    await queueIsEmpty();
    await settle();
    expect(venue.writes().slice(writesBefore)).toEqual([]);
    expect(venue.kept(null)).toEqual([]);
  });
});

describe("a setup sheet that followed its checks to no event", () => {
  /** The sheet opened with no event on a layout serving one event: it shows that event's checks, a colleague's lectern tick among them. */
  function openedOnTheOnlyEvent(): { readonly venue: Venue; readonly device: Tablet } {
    const venue = venueServer({ [EVENT_A]: "going ahead" });
    venue.tickOn(EVENT_A, OTHER_ROW_KEY);
    return { venue, device: tablet() };
  }

  it("links from its alert to the sheet of the event its checks counted on", async () => {
    const { venue, device } = openedOnTheOnlyEvent();
    await device.lectern(true);

    // A second event is booked on the layout: the sheet's checks now count on no event.
    venue.set(EVENT_B, "going ahead");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`); });

    const link = await screen.findByRole("link", { name: OPEN_ITS_CHECKS });
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe(`/hallkeeper/${CONFIG}?eventId=${EVENT_A}`);
    // The link sits inside the live region that carries the words, which stay as they were.
    const alert = device.alert();
    expect(alert?.getAttribute("role")).toBe("alert");
    expect(alert?.contains(link)).toBe(true);
    expect(device.untied()).toBe(true);
    // The sheet asked the server for that event's checks before it offered the link.
    expect(venue.calls.some((call) => call.method === "GET" && call.asked === EVENT_A)).toBe(true);
  });

  it("opens the sheet of that event, showing its checks, a colleague's tick made there since among them", async () => {
    const { venue, device } = openedOnTheOnlyEvent();
    await device.lectern(true);
    venue.set(EVENT_B, "going ahead");
    await showAgain();
    const link = await screen.findByRole("link", { name: OPEN_ITS_CHECKS });
    // This sheet shows no event now, and not the lectern the colleague ticked for the event.
    await device.lectern(false);

    // A colleague, on a sheet opened for the event, ticks the round table; then the link is followed.
    venue.tickOn(EVENT_A, ROW_KEY);
    fireEvent.click(link);

    expect((await device.row(true)).getAttribute("aria-checked")).toBe("true");
    expect((await device.lectern(true)).getAttribute("aria-checked")).toBe("true");
    // It is the event's own sheet: nothing to say of a change, and no link back to itself.
    await waitFor(() => { expect(device.notice()).toBeNull(); });
    expect(device.link()).toBeNull();
    expect(venue.calls.filter((call) => call.method === "GET").at(-1)?.asked).toBe(EVENT_A);
  });

  it("links to the event it counted on last, not to one it counted on before", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead", [EVENT_C]: "cancelled" });
    const device = tablet();
    await device.row(false);

    // One of the two is cancelled: the sheet goes to the event left. No link: it did not go to no event.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });
    expect(device.link()).toBeNull();

    // That one is cancelled and another booked: it goes to the other event. Still no link.
    venue.set(EVENT_B, "cancelled");
    venue.set(EVENT_C, "going ahead");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_BOTH}`); });
    expect(device.link()).toBeNull();

    // The first is booked again: two go ahead, and the checks count on no event. The link names the last event.
    venue.set(EVENT_A, "going ahead");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`); });
    const link = await screen.findByRole("link", { name: OPEN_ITS_CHECKS });
    expect(link.getAttribute("href")).toBe(`/hallkeeper/${CONFIG}?eventId=${EVENT_C}`);
  });

  it("offers no link when the sheet's checks counted on no event before the move", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const device = tablet();
    fireEvent.click(await device.row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });
    await settle();

    // One is cancelled: the sheet goes from no event to the event left. A sheet opened with no event
    // would be answered with that event's checks, so it would not lead back to the checks made here.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });
    await settle();
    expect(device.link()).toBeNull();
    expect(screen.queryAllByRole("link", { name: /Open the sheet/u })).toEqual([]);
  });

  it("offers no link when the sheet goes to the event it was opened for, though the event it left still goes ahead", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    // Opened for an event that is cancelled: the server keeps the layout's ticks with the one going ahead.
    venue.tickOn(EVENT_A, OTHER_ROW_KEY);
    const device = tablet(`?eventId=${EVENT_B}`);
    await device.lectern(true);

    // That event is booked again: the sheet goes to it, and the other still goes ahead.
    venue.set(EVENT_B, "going ahead");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_ITS_EVENT} ${BEFORE_AN_EVENT}`); });
    await settle();
    expect(device.link()).toBeNull();
  });

  it("offers no link when the event it counted on is cancelled, and says what it said before", async () => {
    const { venue, device } = openedOnTheOnlyEvent();
    await device.lectern(true);

    // The only event is cancelled: no event goes ahead, and the sheet's checks count on no event.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`); });
    await settle();
    // The sheet asked whether the server still keeps checks for that event, and the answer was no.
    expect(venue.calls.some((call) => call.method === "GET" && call.asked === EVENT_A)).toBe(true);
    expect(device.link()).toBeNull();
    expect(device.alert()?.getAttribute("role")).toBe("alert");
  });

  it("offers no link when the event it counted on left the layout's events and the layout has two others going ahead", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead" });
    const device = tablet();
    await device.row(false);

    // That event leaves the layout while two others are booked: the sheet's checks count on no event.
    venue.set(EVENT_A, "left the layout");
    venue.set(EVENT_B, "going ahead");
    venue.set(EVENT_C, "going ahead");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`); });
    await settle();
    expect(venue.calls.some((call) => call.method === "GET" && call.asked === EVENT_A)).toBe(true);
    expect(device.link()).toBeNull();
  });

  it("offers no link when the server cannot say whether it still keeps checks for that event, and the alert says what it said before", async () => {
    const { venue, device } = openedOnTheOnlyEvent();
    await device.lectern(true);

    venue.unreadableFor = EVENT_A;
    venue.set(EVENT_B, "going ahead");
    await showAgain();
    await waitFor(() => { expect(device.notice()).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`); });
    await settle();
    expect(venue.calls.some((call) => call.method === "GET" && call.asked === EVENT_A)).toBe(true);
    expect(device.link()).toBeNull();
    expect(device.alert()?.getAttribute("role")).toBe("alert");
    // The sheet itself is as it was: it follows to no event and shows what is checked there.
    await device.lectern(false);
  });
});

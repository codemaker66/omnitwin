import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { ackProgress, enqueueProgress, listPendingProgress } from "../../lib/progress-sync-queue.js";
import { useAuthStore } from "../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// A tablet that was away when its layout's events changed, and a tick that was
// queued before the sheet asked by its own address.
//
// A setup sheet asks for its checks by its own address (the layout, and the
// event its link names, or none), and the server chooses where they are kept
// from that and from the layout's events going ahead, every time it is asked.
// A sheet that is open follows a change and says so. A tablet with no sheet
// open learns nothing of a change, so the next sheet it opens at that address
// shows the new place's checks, and has to say they moved: the device keeps,
// for each address it has shown, the scope it showed last (sheet-scope-memory),
// and the sheet compares it with the server's answer when it opens.
//
// Part two is the edge of the upgrade. A tick queued offline by a sheet from
// before every request asked by the sheet's own address was queued under the
// scope that sheet had learned, so after the upgrade it is not counted as the
// sheet's own and a new tap on its row is not ordered behind it. The sheet takes
// such a tick as its own when it opens.
//
// The "server" below keeps one set of ticked rows for each event and one for
// none, and chooses between them as the API does (progressEventFor). The real
// page, the real offline queue and the real memory run; the device's storage is
// a fake the cases hold (the offline queue is in memory under happy-dom, which
// has no IndexedDB).
// ---------------------------------------------------------------------------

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
const NOT_FOUND = "Configuration not found.";
/** Times before the change after which sheets queued their ticks under their own address: a tick queued then was queued under the scope its sheet had learned. */
const EARLIER_TICK = "2026-12-01T09:00:00.000Z";
const LATER_EARLIER_TICK = "2026-12-01T09:05:00.000Z";

const CHANGED = "The events on this layout changed after this sheet was opened.";
const ON_THE_ONLY_EVENT = "Its checks now count on the only event going ahead, and show what has been checked for it.";
const ON_ITS_EVENT = "Its checks now count on the event this sheet was opened for, and show what has been checked for it.";
const ON_NO_EVENT = "Its checks now count on no event.";
const BEFORE_NO_EVENT = "Checks made here while it counted on no event stay with no event, and aren't shown here.";
const BEFORE_AN_EVENT = "Checks made here while it counted on an event stay with that event, and aren't shown here.";
const BEFORE_BOTH = "Checks made here while it counted on no event stay with no event, and those made while it counted on an event stay with that event; none are shown here.";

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
    generatedAt: "2026-09-07T08:00:00.000Z",
    approval: null,
  });
}

/** An event going ahead, one cancelled, or one still going ahead that the layout no longer serves. */
type Standing = "going ahead" | "cancelled" | "left the layout";

/** A request that reached the server: what it asked by (the event in its address, or none). */
interface Call {
  readonly method: "GET" | "PATCH";
  readonly asked: string | null;
  readonly rowKey: string | null;
  readonly checked: boolean | null;
  /** For a read: whether the send of the queue made it (its requests carry a JSON content type; the sheet's own reads do not). */
  readonly fromQueue: boolean;
}

interface Venue {
  /** While true, a write is answered 503, as a server that is down answers it. */
  down: boolean;
  /** While true, a read of the shared checks is answered 503. */
  unreadable: boolean;
  /** While true, the layout is gone: its sheet is answered "not found". */
  layoutGone: boolean;
  /** Told each read of the shared checks as it reaches the server, before the server answers it; the promise it returns holds the read. */
  holdRead: ((call: Call) => Promise<void> | undefined) | null;
  /** Told each write as it reaches the server, before the server takes it; the promise it returns holds the write. */
  holdWrite: ((call: Call) => Promise<void> | undefined) | null;
  /** One of the layout's events changes standing: cancelled, booked again, or taken out of the layout. */
  readonly set: (eventId: string, standing: Standing) => void;
  /** An event is deleted. */
  readonly remove: (eventId: string) => void;
  /** Another sheet's tick, kept where the server keeps that sheet's ticks: an event, or none (null). */
  readonly tickOn: (eventId: string | null, rowKey: string) => void;
  /** The rows ticked for an event, or for none (null). */
  readonly kept: (eventId: string | null) => string[];
  /** Every request that reached the server, in the order it arrived. */
  readonly calls: Call[];
  /** The writes among them. */
  readonly writes: () => Call[];
}

function venueServer(events: Record<string, Standing>): Venue {
  const standing = new Map<string, Standing>(Object.entries(events));
  const ticks = new Map<string, Set<string>>();
  const calls: Call[] = [];
  const rowsOf = (eventId: string | null): Set<string> => {
    const key = eventId ?? "";
    const held = ticks.get(key) ?? new Set<string>();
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
    unreadable: false,
    layoutGone: false,
    holdRead: null,
    holdWrite: null,
    set: (eventId, state) => { standing.set(eventId, state); },
    remove: (eventId) => { standing.delete(eventId); },
    tickOn: (eventId, rowKey) => { rowsOf(eventId).add(rowKey); },
    kept: (eventId) => [...rowsOf(eventId)],
    calls,
    writes: () => calls.filter((call) => call.method === "PATCH"),
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const [path = "", search = ""] = url.split("?");
    if (path.endsWith("/v2")) return venue.layoutGone ? new Response(null, { status: 404 }) : json(sheet());
    if (!path.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    const asked = new URLSearchParams(search).get("eventId");
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { rowKey: string; checked: boolean };
      const call: Call = { method: "PATCH", asked, rowKey: body.rowKey, checked: body.checked, fromQueue: false };
      calls.push(call);
      if (venue.down) return new Response(null, { status: 503 });
      await venue.holdWrite?.(call);
      // The server chooses where the tick is kept when it takes it.
      const scope = scopeFor(asked);
      if (body.checked) rowsOf(scope.eventId).add(body.rowKey);
      else rowsOf(scope.eventId).delete(body.rowKey);
      return json({ configId: CONFIG, eventId: scope.eventId, rowKey: body.rowKey, checked: body.checked });
    }
    const read: Call = { method: "GET", asked, rowKey: null, checked: null, fromQueue: new Headers(init?.headers).get("Content-Type") !== null };
    calls.push(read);
    if (venue.unreadable) return new Response(null, { status: 503 });
    await venue.holdRead?.(read);
    const scope = scopeFor(asked);
    const checked: Record<string, string> = {};
    for (const rowKey of rowsOf(scope.eventId)) checked[rowKey] = "2026-09-07T08:00:00.000Z";
    return json({ configId: CONFIG, ...scope, checked });
  }));
  return venue;
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

function pause(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); });
}

/** The device's storage, as the cases hold it: what it keeps, by key. */
interface DeviceStore {
  readonly storage: Storage;
  readonly kept: Map<string, string>;
}

function deviceStore(): DeviceStore {
  const kept = new Map<string, string>();
  const storage: Storage = {
    get length() { return kept.size; },
    clear: () => { kept.clear(); },
    key: (index) => [...kept.keys()][index] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => { kept.set(key, value); },
    removeItem: (key) => { kept.delete(key); },
  };
  return { storage, kept };
}

const realStorage = Object.getOwnPropertyDescriptor(window, "localStorage");

function installStorage(storage: Storage): void {
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

function restoreStorage(): void {
  if (realStorage === undefined) Reflect.deleteProperty(window, "localStorage");
  else Object.defineProperty(window, "localStorage", realStorage);
}

/** A tick queued at a given time, as an earlier sheet queued it. */
async function queueAt(at: string, rowKey: string, checked: boolean, eventId: string | null): Promise<void> {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(at));
    await enqueueProgress(CONFIG, rowKey, checked, eventId);
  } finally {
    vi.useRealTimers();
  }
}

/** One visit to the sheet at its address: opened for the event a search names, or for none. */
interface Visit {
  readonly row: (checked: boolean) => Promise<HTMLElement>;
  readonly lectern: (checked: boolean) => Promise<HTMLElement>;
  /** The words of the notice that the layout's events changed, or null while there are none. */
  readonly notice: () => string | null;
  /** Whether the sheet says its checks count on no Today's rooms line. */
  readonly untied: () => boolean;
}

function visit(search = ""): Visit {
  const view = render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG}${search}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
  const inside = within(view.container);
  return {
    row: (checked) => inside.findByRole("checkbox", { name: /Round table/u, checked }),
    lectern: (checked) => inside.findByRole("checkbox", { name: /Lectern/u, checked }),
    notice: () => inside.queryByText(/changed after this sheet was opened/u)?.textContent ?? null,
    untied: () => inside.queryByText(/won't count on Today's rooms/u) !== null,
  };
}

/** The tablet is put away: no sheet is open on it. */
function leave(): void {
  cleanup();
}

function theChange(): Promise<HTMLElement> {
  return screen.findByText(/changed after this sheet was opened/u);
}

/**
 * The page is shown again, and reads the shared checks. One turn of the event
 * loop passes first: the page hears this through listeners its effects attach,
 * which React can run a turn after the rows are on screen.
 */
async function showAgain(): Promise<void> {
  await act(async () => { await pause(0); });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

/** Long enough for anything already set in motion to reach the server. */
async function settle(): Promise<void> {
  await act(async () => { await pause(40); });
}

async function queueIsEmpty(): Promise<void> {
  await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
}

beforeEach(() => {
  installStorage(deviceStore().storage);
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  restoreStorage();
  useAuthStore.setState({ user: null });
  for (const queued of await listPendingProgress()) await ackProgress(queued.configId, queued.rowKey, queued.eventId ?? null);
});

describe("a tablet that was away when its layout's events changed", () => {
  it("says so when its next sheet opens after one of two events was cancelled, naming where the earlier checks are", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    // The sheet is opened with no event on a layout serving two, and put away.
    const before = visit();
    await before.row(false);
    expect(before.notice()).toBeNull();
    leave();

    // While it was away one event was cancelled, and a colleague ticked the lectern on the one left.
    venue.set(EVENT_A, "cancelled");
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);
    const after = visit();

    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
    expect(told.getAttribute("role")).toBe("alert");
    // It shows the checks where they count now, and none of the ones made before.
    expect((await after.lectern(true)).getAttribute("aria-checked")).toBe("true");
    expect((await after.row(false)).getAttribute("aria-checked")).toBe("false");
    expect(after.untied()).toBe(false);
  });

  it("says so the other way, when a second event was booked while it was away", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    // Opened with no event, the sheet's checks count on the one event going ahead.
    const before = visit();
    await before.row(false);
    leave();

    venue.set(EVENT_B, "going ahead");
    venue.tickOn(null, OTHER_ROW_KEY);
    const after = visit();

    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`);
    expect((await after.lectern(true)).getAttribute("aria-checked")).toBe("true");
    expect(after.untied()).toBe(true);
  });

  it("says its checks are back on the event it was opened for, when that event was booked again while it was away", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    // Opened for an event that is cancelled: the server keeps its checks with the one that goes ahead.
    const before = visit(`?eventId=${EVENT_B}`);
    await before.row(false);
    leave();

    venue.set(EVENT_B, "going ahead");
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);
    const after = visit(`?eventId=${EVENT_B}`);

    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED} ${ON_ITS_EVENT} ${BEFORE_AN_EVENT}`);
    expect((await after.lectern(true)).getAttribute("aria-checked")).toBe("true");
  });

  it("says where it last showed the checks when its layout's events changed twice while it was away", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead", [EVENT_C]: "cancelled" });
    const before = visit();
    await before.row(false);
    leave();

    // One event cancelled (the checks count on the other), then that one cancelled and another booked.
    venue.set(EVENT_A, "cancelled");
    venue.set(EVENT_B, "cancelled");
    venue.set(EVENT_C, "going ahead");
    visit();

    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
  });

  it("says nothing when its layout's events changed twice and its checks are where it showed them", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const before = visit();
    await before.row(false);
    leave();

    // One event cancelled, then booked again: the checks count on no event again.
    venue.set(EVENT_A, "cancelled");
    venue.set(EVENT_A, "going ahead");
    const after = visit();

    await after.row(false);
    expect(after.notice()).toBeNull();
  });

  it("says nothing at an address the device never showed, whatever the sheets at its other addresses showed", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    // The device showed the layout with no event, and nothing for either event.
    const before = visit();
    await before.row(false);
    leave();

    venue.set(EVENT_A, "cancelled");
    const after = visit(`?eventId=${EVENT_B}`);

    await after.row(false);
    expect(after.notice()).toBeNull();
  });

  it("says nothing the second time: the device remembers what it showed after it showed the new scope", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const first = visit();
    await first.row(false);
    leave();

    venue.set(EVENT_A, "cancelled");
    const second = visit();
    await theChange();
    await second.row(false);
    leave();

    // Nothing has changed since: the third sheet opens on the same checks and has nothing to say.
    const third = visit();
    await third.row(false);
    expect(third.notice()).toBeNull();
  });

  it("remembers where a sheet that was open followed the layout's events, so the next sheet says nothing", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const open = visit();
    await open.row(false);

    // The sheet is open when the events change, follows, and says so.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await theChange();
    leave();

    const next = visit();
    await next.row(false);
    expect(next.notice()).toBeNull();
  });

  it("names every earlier place once it has told the tablet and the events change again while the sheet is open", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead", [EVENT_C]: "cancelled" });
    const before = visit();
    await before.row(false);
    leave();

    venue.set(EVENT_A, "cancelled");
    const after = visit();
    await waitFor(() => { expect(after.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });

    // The sheet is open when the checks move again: its earlier checks are with no event and with an event.
    venue.set(EVENT_B, "cancelled");
    venue.set(EVENT_C, "going ahead");
    await showAgain();
    await waitFor(() => { expect(after.notice()).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_BOTH}`); });
  });

  it("says the same when the event it last showed was deleted while it was away", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const before = visit(`?eventId=${EVENT_A}`);
    await before.row(false);
    leave();

    // The event is gone, and the server answers with the one left.
    venue.remove(EVENT_A);
    visit(`?eventId=${EVENT_A}`);

    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED} ${ON_THE_ONLY_EVENT} ${BEFORE_AN_EVENT}`);
  });

  it("says nothing of a layout that is gone, and forgets the address", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const before = visit();
    await before.row(false);
    leave();

    // The layout is not found: there is no sheet to say anything on.
    venue.layoutGone = true;
    visit();
    await screen.findByText(NOT_FOUND);
    expect(screen.queryByText(/changed after this sheet was opened/u)).toBeNull();
    leave();

    // Were the address to answer again with other checks, the tablet has nothing to compare them with.
    venue.layoutGone = false;
    venue.set(EVENT_A, "cancelled");
    const again = visit();
    await again.row(false);
    expect(again.notice()).toBeNull();
  });

  it("opens and ticks as it did when the device's storage is blocked, and says nothing", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => { throw new DOMException("The operation is insecure.", "SecurityError"); },
    });

    const blocked = visit();
    fireEvent.click(await blocked.row(false));
    await waitFor(() => { expect(venue.kept(null)).toEqual([ROW_KEY]); });
    expect(blocked.notice()).toBeNull();
  });

  it("keeps nothing private on the device: ids and the time it showed the checks, no names and no ticks", async () => {
    const memory = deviceStore();
    installStorage(memory.storage);
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    venue.tickOn(null, OTHER_ROW_KEY);
    const device = visit();
    fireEvent.click(await device.row(false));
    await waitFor(() => { expect(venue.kept(null)).toContain(ROW_KEY); });

    const everything = [...memory.kept.values()].join(" ");
    expect(everything).toContain(CONFIG);
    expect(everything).not.toContain(ROW_KEY);
    expect(everything).not.toContain(OTHER_ROW_KEY);
    expect(everything).not.toMatch(/Shared dinner|Test venue/u);
  });
});

describe("a tick queued by a sheet from before every request asked by the sheet's own address", () => {
  it("is taken as the sheet's own: it shows as ticked, counts as waiting, and is kept under the sheet's address with its wish and its time", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    // The sheet was opened with no event and the server kept its ticks with the one event going ahead: that is what the earlier sheet queued the tick under.
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_A);

    const device = visit();
    expect((await device.row(true)).getAttribute("aria-checked")).toBe("true");
    await screen.findByRole("status", { name: ONE_PENDING });
    expect(await listPendingProgress()).toEqual([
      { configId: CONFIG, eventId: null, rowKey: ROW_KEY, desiredChecked: true, queuedAt: EARLIER_TICK },
    ]);
    await settle();
  });

  it("is taken as the sheet's own when the shared checks are read again with Reload checks", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    venue.unreadable = true;
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_A);

    // The first read of the shared checks fails: the sheet says so, and offers to read them again.
    const device = visit();
    const reload = await screen.findByRole("button", { name: /Reload checks/u });
    venue.unreadable = false;
    fireEvent.click(reload);

    expect((await device.row(true)).getAttribute("aria-checked")).toBe("true");
    await screen.findByRole("status", { name: ONE_PENDING });
    expect((await listPendingProgress()).map((queued) => [queued.eventId ?? null, queued.desiredChecked])).toEqual([[null, true]]);
    await settle();
  });

  it("is replaced by a tap made on its row while the server is down, not left beside it", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_A);

    const device = visit();
    fireEvent.click(await device.row(true));
    await waitFor(async () => {
      expect((await listPendingProgress()).map((queued) => [queued.eventId ?? null, queued.desiredChecked])).toEqual([[null, false]]);
    });
    expect((await device.row(false)).getAttribute("aria-checked")).toBe("false");
    await settle();
  });

  it("is never sent over an untick made on its row while it is being sent", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_A);
    // The sheet's own read waits, so the earlier tick is already on its way when the sheet takes it as its own.
    const sheetMayRead = deferred<undefined>();
    venue.holdRead = (call) => (call.asked === null ? sheetMayRead.promise.then(() => undefined) : undefined);
    const replay = deferred<undefined>();
    venue.holdWrite = (call) => (call.checked === true ? replay.promise.then(() => undefined) : undefined);

    const device = visit();
    await waitFor(() => { expect(venue.writes()).toHaveLength(1); });
    await act(async () => { sheetMayRead.resolve(undefined); await sheetMayRead.promise; });

    // The tick shows as ticked; the hallkeeper unticks the row while it is on its way: the untick waits its turn.
    fireEvent.click(await device.row(true));
    await settle();
    expect(venue.writes()).toHaveLength(1);

    await act(async () => { replay.resolve(undefined); await replay.promise; });
    await waitFor(() => { expect(venue.writes().map((write) => write.checked)).toEqual([true, false]); });
    await queueIsEmpty();
    await settle();
    // The untick, the newer word, is what the server holds and the sheet shows.
    expect(venue.kept(EVENT_A)).toEqual([]);
    expect((await device.row(false)).getAttribute("aria-checked")).toBe("false");
  });

  it("is left alone when it was queued under a scope the server does not answer for this address", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    venue.down = true;
    // Opened with no event on a layout serving two, the server answers with none: a tick under an event is another sheet's.
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_B);

    const device = visit();
    expect((await device.row(false)).getAttribute("aria-checked")).toBe("false");
    await settle();
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect((await listPendingProgress()).map((queued) => queued.eventId)).toEqual([EVENT_B]);
  });

  it("is left alone when it was queued after sheets asked by their own address, though the server answers for this address with the same scope", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    // The sheet for the event, opened from the Day Board, queued this under its own address; the sheet with no event is answered with the same event.
    await enqueueProgress(CONFIG, ROW_KEY, true, EVENT_A);

    const device = visit();
    expect((await device.row(false)).getAttribute("aria-checked")).toBe("false");
    await settle();
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect((await listPendingProgress()).map((queued) => queued.eventId)).toEqual([EVENT_A]);
  });

  it("is left alone for a reader who may not tick: the queue is the venue team's", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_A);
    useAuthStore.setState({ user: { id: "00000000-0000-4000-8000-0000000000u1", email: "reader@example.test",
      role: "client", platformRole: "none", venueId: null, name: "Reader" } });

    const device = visit();
    expect((await device.row(false)).getAttribute("aria-checked")).toBe("false");
    await settle();
    expect((await listPendingProgress()).map((queued) => queued.eventId)).toEqual([EVENT_A]);
  });

  it("gives way to a newer tick of the sheet's own for the same row", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    // The send of the queue waits at its first read, so the sheet lists the queue first.
    const sendMayRead = deferred<undefined>();
    venue.holdRead = (call) => (call.fromQueue ? sendMayRead.promise.then(() => undefined) : undefined);
    await queueAt(EARLIER_TICK, ROW_KEY, true, EVENT_A);
    await queueAt(LATER_EARLIER_TICK, ROW_KEY, false, null);

    const device = visit();
    expect((await device.row(false)).getAttribute("aria-checked")).toBe("false");
    expect((await listPendingProgress()).map((queued) => [queued.eventId ?? null, queued.desiredChecked])).toEqual([[null, false]]);
    expect(venue.writes()).toEqual([]);

    await act(async () => { sendMayRead.resolve(undefined); await sendMayRead.promise; });
    await settle();
  });

  it("stands over an older tick of the sheet's own for the same row", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "cancelled" });
    venue.down = true;
    const sendMayRead = deferred<undefined>();
    venue.holdRead = (call) => (call.fromQueue ? sendMayRead.promise.then(() => undefined) : undefined);
    await queueAt(EARLIER_TICK, ROW_KEY, false, null);
    await queueAt(LATER_EARLIER_TICK, ROW_KEY, true, EVENT_A);

    const device = visit();
    expect((await device.row(true)).getAttribute("aria-checked")).toBe("true");
    expect((await listPendingProgress()).map((queued) => [queued.eventId ?? null, queued.desiredChecked])).toEqual([[null, true]]);

    await act(async () => { sendMayRead.resolve(undefined); await sendMayRead.promise; });
    await settle();
  });
});

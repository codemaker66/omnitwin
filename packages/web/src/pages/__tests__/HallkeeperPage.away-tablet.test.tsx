import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { ackProgress, listPendingProgress } from "../../lib/progress-sync-queue.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { emptyDeviceStores } from "../../test/device-store.js";

// ---------------------------------------------------------------------------
// A tablet that was away when its layout's events changed.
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
// The words have to be true for that tablet. The events changed after it last
// showed the sheet, not after the sheet was opened; and what it was still
// sending is sent by the sheet's address, so it counts in the new place, unlike
// the checks it made there before. The memory is the venue team's: a reader who
// may not tick neither writes it nor uses it up.
//
// The "server" below keeps one set of ticked rows for each event and one for
// none, and chooses between them as the API does (progressEventFor). The real
// page, the real offline queue and the real memory run; the device's storage is
// a fake the cases hold, and the queue's own is a stand-in device that keeps
// what it is given (test/device-store; happy-dom has no IndexedDB, and the
// queue refuses a device that cannot keep a tick).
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
const NOT_FOUND = "Configuration not found.";
/** What a link's ?eventId= can hold besides an event's id: the server passes over it, and serves the sheet as with no event named. */
const NOT_AN_ID = "tonight";

/** First, on a sheet that opens after the change; and on one that was open when the events changed. */
const CHANGED_WHILE_AWAY = "The events on this layout changed after this device last showed this sheet.";
const CHANGED_WHILE_OPEN = "The events on this layout changed after this sheet was opened.";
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
    generatedAt: "2026-09-07T08:00:00.000Z",
    approval: null,
  });
}

/** An event going ahead, one cancelled, or one still going ahead that the layout no longer serves. */
type Standing = "going ahead" | "cancelled" | "left the layout";

interface Venue {
  /** While true, a write is answered 503, as a server that is down answers it. */
  down: boolean;
  /** While true, a read of the shared checks is answered 503. */
  unreadable: boolean;
  /** While true, the layout is gone: its sheet is answered "not found". */
  layoutGone: boolean;
  /** One of the layout's events changes standing: cancelled, booked again, or taken out of the layout. */
  readonly set: (eventId: string, standing: Standing) => void;
  /** An event is deleted. */
  readonly remove: (eventId: string) => void;
  /** Another sheet's tick, kept where the server keeps that sheet's ticks: an event, or none (null). */
  readonly tickOn: (eventId: string | null, rowKey: string) => void;
  /** The rows ticked for an event, or for none (null). */
  readonly kept: (eventId: string | null) => string[];
}

function venueServer(events: Record<string, Standing>): Venue {
  const standing = new Map<string, Standing>(Object.entries(events));
  const ticks = new Map<string, Set<string>>();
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
    set: (eventId, state) => { standing.set(eventId, state); },
    remove: (eventId) => { standing.delete(eventId); },
    tickOn: (eventId, rowKey) => { rowsOf(eventId).add(rowKey); },
    kept: (eventId) => [...rowsOf(eventId)],
  };
  const answer = (url: string, init: RequestInit | undefined): Response => {
    const [path = "", search = ""] = url.split("?");
    if (path.endsWith("/v2")) return venue.layoutGone ? new Response(null, { status: 404 }) : json(sheet());
    if (!path.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    const asked = new URLSearchParams(search).get("eventId");
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { rowKey: string; checked: boolean };
      if (venue.down) return new Response(null, { status: 503 });
      // The server chooses where the tick is kept when it takes it.
      const scope = scopeFor(asked);
      if (body.checked) rowsOf(scope.eventId).add(body.rowKey);
      else rowsOf(scope.eventId).delete(body.rowKey);
      return json({ configId: CONFIG, eventId: scope.eventId, rowKey: body.rowKey, checked: body.checked });
    }
    if (venue.unreadable) return new Response(null, { status: 503 });
    const scope = scopeFor(asked);
    const checked: Record<string, string> = {};
    for (const rowKey of rowsOf(scope.eventId)) checked[rowKey] = "2026-09-07T08:00:00.000Z";
    return json({ configId: CONFIG, ...scope, checked });
  };
  vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    return Promise.resolve(answer(url, init));
  }));
  return venue;
}

function pause(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(resolve, milliseconds); });
}

/** The device's storage, as the cases hold it: what it keeps, by key. */
interface DeviceStore {
  readonly storage: Storage;
  readonly kept: Map<string, string>;
  /** While true, there is no room left: what it keeps can be read and removed, and nothing can be written. */
  full: boolean;
}

function deviceStore(): DeviceStore {
  const kept = new Map<string, string>();
  const device: DeviceStore = {
    kept,
    full: false,
    storage: {
      get length() { return kept.size; },
      clear: () => { kept.clear(); },
      key: (index) => [...kept.keys()][index] ?? null,
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => {
        if (device.full) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        kept.set(key, value);
      },
      removeItem: (key) => { kept.delete(key); },
    },
  };
  return device;
}

const realStorage = Object.getOwnPropertyDescriptor(window, "localStorage");

function installStorage(storage: Storage): void {
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

function restoreStorage(): void {
  if (realStorage === undefined) Reflect.deleteProperty(window, "localStorage");
  else Object.defineProperty(window, "localStorage", realStorage);
}

/** Who has the tablet now: a hallkeeper, who ticks, or a planner on the client's side, who reads the sheet and may not. */
function signedIn(role: "hallkeeper" | "planner"): void {
  useAuthStore.setState({ user: { id: "00000000-0000-4000-8000-0000000000f1", email: "tablet@example.test",
    role, platformRole: "none", venueId: role === "planner" ? null : "00000000-0000-4000-8000-0000000000f2", name: "Holder" } });
}

/** The notice that the layout's events changed, whichever way it starts. */
const EVENTS_CHANGED = /The events on this layout changed after/u;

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
    notice: () => inside.queryByText(EVENTS_CHANGED)?.textContent ?? null,
    untied: () => inside.queryByText(/won't count on Today's rooms/u) !== null,
  };
}

/** The tablet is put away: no sheet is open on it. */
function leave(): void {
  cleanup();
}

function theChange(): Promise<HTMLElement> {
  return screen.findByText(EVENTS_CHANGED);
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

/** A tick on the round table that the server cannot take: it waits on the device, made at the address the visit is at. */
async function tickWhileDown(venue: Venue, device: Visit): Promise<void> {
  venue.down = true;
  fireEvent.click(await device.row(false));
  await screen.findByRole("status", { name: ONE_PENDING });
}

beforeEach(() => {
  installStorage(deviceStore().storage);
  signedIn("hallkeeper");
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  restoreStorage();
  useAuthStore.setState({ user: null });
  for (const queued of await listPendingProgress()) await ackProgress(queued.configId, queued.rowKey, queued.eventId ?? null);
  await emptyDeviceStores();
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
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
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
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_NO_EVENT} ${BEFORE_AN_EVENT}`);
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
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_ITS_EVENT} ${BEFORE_AN_EVENT}`);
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
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
  });

  it("says so once its checks can be read, when the first read failed and the hallkeeper reads them again", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const before = visit();
    await before.row(false);
    leave();

    venue.set(EVENT_A, "cancelled");
    venue.unreadable = true;
    const after = visit();
    const reload = await screen.findByRole("button", { name: /Reload checks/u });
    // Nothing is known of where the checks are until they can be read.
    expect(after.notice()).toBeNull();
    venue.unreadable = false;
    fireEvent.click(reload);

    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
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

  it("names every earlier place, and says the change came after the sheet was opened, once it has told the tablet and the events change again while the sheet is open", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead", [EVENT_C]: "cancelled" });
    const before = visit();
    await before.row(false);
    leave();

    venue.set(EVENT_A, "cancelled");
    const after = visit();
    await waitFor(() => { expect(after.notice()).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });

    // The sheet is open when the checks move again: that change came after it was opened, and its earlier checks are with no event and with an event.
    venue.set(EVENT_B, "cancelled");
    venue.set(EVENT_C, "going ahead");
    await showAgain();
    await waitFor(() => { expect(after.notice()).toBe(`${CHANGED_WHILE_OPEN} ${ON_THE_ONLY_EVENT} ${BEFORE_BOTH}`); });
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
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_AN_EVENT}`);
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
    expect(screen.queryByText(EVENTS_CHANGED)).toBeNull();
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

  it("says the move once on a device whose storage is full, and not on every sheet it opens after", async () => {
    const memory = deviceStore();
    installStorage(memory.storage);
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const before = visit();
    await before.row(false);
    leave();

    // The device's storage fills up, and one event is cancelled while no sheet is open.
    memory.full = true;
    venue.set(EVENT_A, "cancelled");
    const told = visit();
    await theChange();
    await told.row(false);
    leave();

    // What it showed cannot be written over what it showed before, so the device is left remembering nothing.
    const next = visit();
    await next.row(false);
    expect(next.notice()).toBeNull();
    expect([...memory.kept.values()].join(" ")).not.toContain(CONFIG);
  });

  it("keeps no address that is not an event's id or none, and says nothing at one", async () => {
    const memory = deviceStore();
    installStorage(memory.storage);
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    // The server passes over a name that is no id, and serves the sheet as with no event named.
    const before = visit(`?eventId=${NOT_AN_ID}`);
    await before.row(false);
    expect([...memory.kept.values()].join(" ")).not.toContain(NOT_AN_ID);
    leave();

    venue.set(EVENT_A, "cancelled");
    const after = visit(`?eventId=${NOT_AN_ID}`);
    await after.row(false);
    expect(after.notice()).toBeNull();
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

describe("what a tablet that was away was still sending when its checks moved", () => {
  it("counts where its checks count now, and the alert it opens with says so", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    // Opened with no event on a layout serving two, with the server down: the tick waits on the device, and the tablet is put away.
    const before = visit();
    await tickWhileDown(venue, before);
    leave();

    venue.set(EVENT_A, "cancelled");
    const after = visit();
    const told = await theChange();
    expect(told.textContent).toMatch(/Changes this device was still sending count here\.$/u);
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT} ${STILL_SENDING}`);
    expect((await after.row(true)).getAttribute("aria-checked")).toBe("true");

    // The attempt the sheet made as it opened has come back with the server still down; then it is back, and the tick lands there.
    await settle();
    venue.down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    expect(venue.kept(EVENT_B)).toEqual([ROW_KEY]);
    expect(venue.kept(null)).toEqual([]);
    await settle();
  });

  it("is not said of a tick waiting at another address of the layout, which is another sheet's", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    const before = visit();
    await before.row(false);
    leave();
    // A tick made on the sheet of the second event waits on the same device.
    const other = visit(`?eventId=${EVENT_B}`);
    await tickWhileDown(venue, other);
    leave();

    venue.set(EVENT_A, "cancelled");
    const after = visit();
    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
    expect((await after.row(false)).getAttribute("aria-checked")).toBe("false");
    await settle();
  });
});

describe("a reader who may not tick opens the sheet on the venue's tablet", () => {
  /** A hallkeeper's sheet with no event, on a layout serving two, is shown and put away. */
  async function shownToAHallkeeper(): Promise<Venue> {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    signedIn("hallkeeper");
    const before = visit();
    await before.row(false);
    leave();
    return venue;
  }

  /** The hallkeeper who opens the sheet next is told, with no event the place this device last showed them. */
  async function theHallkeeperIsTold(): Promise<void> {
    signedIn("hallkeeper");
    visit();
    const told = await theChange();
    expect(told.textContent).toBe(`${CHANGED_WHILE_AWAY} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`);
  }

  it("is told nothing as it opens, and the hallkeeper who opens it next still is", async () => {
    const venue = await shownToAHallkeeper();
    venue.set(EVENT_A, "cancelled");

    signedIn("planner");
    const reader = visit();
    await reader.row(false);
    expect(reader.notice()).toBeNull();
    leave();

    await theHallkeeperIsTold();
  });

  it("is told nothing by Reload checks, and the hallkeeper who opens it next still is", async () => {
    const venue = await shownToAHallkeeper();
    venue.set(EVENT_A, "cancelled");
    venue.tickOn(EVENT_B, OTHER_ROW_KEY);

    // The reader's first read of the shared checks fails: the sheet says so, and offers to read them again.
    venue.unreadable = true;
    signedIn("planner");
    const reader = visit();
    const reload = await screen.findByRole("button", { name: /Reload checks/u });
    venue.unreadable = false;
    fireEvent.click(reload);
    await reader.lectern(true);
    expect(reader.notice()).toBeNull();
    leave();

    await theHallkeeperIsTold();
  });

  it("sees the checks move while it is open, and the hallkeeper who opens it next is still told", async () => {
    const venue = await shownToAHallkeeper();
    signedIn("planner");
    const reader = visit();
    await reader.row(false);

    // The reader's sheet is open when the events change: it follows, and says so of its own sheet.
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await waitFor(() => { expect(reader.notice()).toBe(`${CHANGED_WHILE_OPEN} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });
    leave();

    await theHallkeeperIsTold();
  });

  it("is not told of changes still being sent, which are the venue team's", async () => {
    const venue = venueServer({ [EVENT_A]: "going ahead", [EVENT_B]: "going ahead" });
    signedIn("hallkeeper");
    const before = visit();
    await tickWhileDown(venue, before);
    leave();

    signedIn("planner");
    const reader = visit();
    await reader.row(false);
    venue.set(EVENT_A, "cancelled");
    await showAgain();
    await waitFor(() => { expect(reader.notice()).toBe(`${CHANGED_WHILE_OPEN} ${ON_THE_ONLY_EVENT} ${BEFORE_NO_EVENT}`); });
    expect(await listPendingProgress()).toHaveLength(1);
  });

  it("has the address forgotten all the same when the layout is not found, since it is gone for anyone", async () => {
    const venue = await shownToAHallkeeper();
    venue.layoutGone = true;
    signedIn("planner");
    visit();
    await screen.findByText(NOT_FOUND);
    leave();

    // Were the address to answer again with other checks, the device has nothing to compare them with.
    venue.layoutGone = false;
    venue.set(EVENT_A, "cancelled");
    signedIn("hallkeeper");
    const again = visit();
    await again.row(false);
    expect(again.notice()).toBeNull();
  });
});

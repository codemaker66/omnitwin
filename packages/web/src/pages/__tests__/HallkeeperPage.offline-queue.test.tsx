import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { getAuthToken } from "../../api/client.js";
import { openCache, type CacheHandle } from "../../lib/idb-cache.js";
import { deviceStoreRows, emptyDeviceStores } from "../../test/device-store.js";
import { tickName } from "../../lib/sheet-tick-sender.js";
import { ELAINE, signIn, workOf } from "../../test/floor-people.js";
import {
  ackProgress,
  enqueueProgress,
  listPendingProgress,
  progressQueueKey,
  type QueuedProgressOp,
  QUEUE_RETRY_MS,
  SHARED_CHECKS_READ_TIMEOUT_MS,
  SHARED_CHECKS_REFRESH_MS,
} from "../../lib/progress-sync-queue.js";

// ---------------------------------------------------------------------------
// The hallkeeper sheet's ticks, through its real offline queue.
//
// Nothing of the queue is mocked here: a tap that cannot reach the server is
// written to the queue the sheet ships with, on a stand-in device that keeps
// what it is given (test/device-store; happy-dom has no IndexedDB, and the
// queue refuses a device that cannot keep a tick), and the "server" below keeps one set of ticked rows per
// sheet, as the API's idempotent set-state PATCH does. What is asserted is
// what the venue would see: which writes reached the server, in which order,
// and what the server holds at the end.
// ---------------------------------------------------------------------------

/** How many times the page has read its whole waiting list. */
const waitingList = vi.hoisted(() => ({ reads: 0 }));

vi.mock("../../lib/idb-cache.js", async (importOriginal) => {
  const device = (await import("../../test/device-store.js")).withDeviceStores(await importOriginal());
  return {
    ...device,
    openCache: <T,>(opts: { readonly dbName: string; readonly storeName: string }): CacheHandle<T> => {
      const handle = device.openCache<T>(opts);
      if (opts.dbName !== "omnitwin-hallkeeper") return handle;
      return {
        ...handle,
        list: () => { waitingList.reads += 1; return handle.list(); },
        // Asked each time, as the stand-in device's own is: a spread would freeze it.
        get durable() { return handle.durable; },
      };
    },
  };
});
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const CONFIG_A = "00000000-0000-4000-8000-00000000000a";
const CONFIG_B = "00000000-0000-4000-8000-00000000000b";
const ROW_KEY = "furniture|Centre|Round table|0";
const OTHER_ROW_KEY = "furniture|Centre|Lectern|0";
const ONE_PENDING = "1 offline edit pending sync";
const SIGN_IN_AGAIN = "Sign in again to send these.";

function sheet(configId: string, name: string): HallkeeperSheetV2 {
  return HallkeeperSheetV2Schema.parse({
    config: { id: configId, name, guestCount: 8, layoutStyle: "dinner-rounds" },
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
    webViewUrl: `https://example.test/hallkeeper/${configId}`,
    generatedAt: new Date().toISOString(),
    approval: null,
  });
}

interface Write {
  readonly configId: string;
  readonly rowKey: string;
  readonly checked: boolean;
}

/** What the server does with a write or a read: take it, take it and have its answer lost to a 503, or answer otherwise. */
type Answer = "take" | "take unheard" | Response;

interface VenueServer {
  /** Every write that reached the server, in the order it arrived. */
  readonly writes: Write[];
  /** How many times the shared checks were read. */
  readonly reads: () => number;
  /** Is this row ticked on the server? */
  readonly ticked: (configId: string, rowKey?: string) => boolean;
  /** Another hallkeeper's device sets a row. */
  readonly set: (configId: string, rowKey: string, checked: boolean) => void;
}

function unavailable(): Response {
  return new Response(null, { status: 503 });
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

/**
 * The API, as far as ticks go. A write the server takes sets the row and
 * answers 200; `onWrite` and `onRead` may answer otherwise (a 503, a held
 * reply) for the nth write or read. Each is told the request's Authorization
 * header, or null when it carried none.
 */
function serve(handlers: {
  readonly onWrite?: (write: Write, nth: number, authorization: string | null) => Answer | Promise<Answer>;
  readonly onRead?: (configId: string, nth: number, authorization: string | null) => Answer | Promise<Answer>;
} = {}): VenueServer {
  // Each ticked row, and when it was given: at its press, as the API keeps it.
  const ticks = new Map<string, string>();
  const writes: Write[] = [];
  let reads = 0;
  const key = (configId: string, rowKey: string): string => `${configId}|${rowKey}`;
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  const checkedOf = (configId: string): Record<string, string> => {
    const checked: Record<string, string> = {};
    for (const [tick, at] of ticks) {
      if (tick.startsWith(`${configId}|`)) checked[tick.slice(configId.length + 1)] = at;
    }
    return checked;
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const configId = /\/hallkeeper\/([0-9a-f-]{36})\//u.exec(url)?.[1];
    if (configId === undefined) throw new Error(`Unexpected request: ${url}`);
    const path = url.split("?", 1)[0] ?? url;
    if (path.endsWith("/v2")) return json(sheet(configId, configId === CONFIG_A ? "First dinner" : "Second dinner"));
    if (!path.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    const authorization = new Headers(init?.headers).get("Authorization");
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as { rowKey: string; checked: boolean; pressedAt: string };
      const write: Write = { configId, rowKey: body.rowKey, checked: body.checked };
      writes.push(write);
      const answer = await (handlers.onWrite?.(write, writes.length, authorization) ?? "take");
      if (answer instanceof Response) return answer;
      if (write.checked) ticks.set(key(configId, write.rowKey), body.pressedAt);
      else ticks.delete(key(configId, write.rowKey));
      if (answer === "take unheard") return unavailable();
      return json({ configId, eventId: null, rowKey: write.rowKey, checked: write.checked });
    }
    reads += 1;
    const answer = await (handlers.onRead?.(configId, reads, authorization) ?? "take");
    if (answer instanceof Response) return answer;
    return json({ configId, eventId: null, linkedEvents: 0, checked: checkedOf(configId) });
  }));
  return {
    writes,
    reads: () => reads,
    ticked: (configId, rowKey = ROW_KEY) => ticks.has(key(configId, rowKey)),
    set: (configId, rowKey, checked) => {
      if (checked) ticks.set(key(configId, rowKey), "2026-09-07T08:00:00.000Z");
      else ticks.delete(key(configId, rowKey));
    },
  };
}

function mount(): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}`]}>
    <Link to={`/hallkeeper/${CONFIG_A}`}>Open first sheet</Link>
    <Link to={`/hallkeeper/${CONFIG_B}`}>Open second sheet</Link>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

function row(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Round table/u, checked });
}

function lectern(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Lectern/u, checked });
}

/** The API's answer to a read of the shared checks, made by hand. */
function checksAnswer(checkedRows: readonly string[], scope: { eventId: string | null; linkedEvents: number } = { eventId: null, linkedEvents: 0 }): Response {
  const checked: Record<string, string> = {};
  for (const rowKey of checkedRows) checked[rowKey] = "2026-09-07T08:00:00.000Z";
  return new Response(JSON.stringify({ data: { configId: CONFIG_A, ...scope, checked } }), { status: 200 });
}

/**
 * The page is shown again: the phone is unlocked, or the tab comes to the front.
 *
 * One turn of the event loop passes first. The page hears this through
 * listeners its effects attach, and React runs a commit's effects a turn later
 * whenever that commit's task ran past the scheduler's 5 ms. A test resumed
 * the moment a row appears can be ahead of them, and an event sent then
 * reaches nobody: the next read is a whole refresh away, long after the wait
 * has given up (CI, 11 November 2026: "expected 1 to be greater than 1").
 * HallkeeperPage.release.test.tsx meets the same gap in comeBackOnline, by
 * sending until one lands; here each case needs exactly one read, so it waits.
 */
async function showAgain(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

/** Long enough for anything already set in motion to reach the server. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

async function queueIsEmpty(): Promise<void> {
  await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
}

// The ticks here are all one person's, who is signed in: only then are they
// sent. Two people in turn are in HallkeeperPage.author.test.tsx.
beforeEach(() => { signIn(ELAINE); });

afterEach(async () => {
  cleanup();
  signIn(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // What a device remembers of the scopes its sheets showed does not carry into the next case.
  window.localStorage.clear();
  vi.mocked(getAuthToken).mockResolvedValue(null);
  for (const queued of await listPendingProgress()) await ackProgress(queued.configId, queued.rowKey, queued.eventId ?? null);
  // Ticks the server refused for good are set aside on the device and named.
  await emptyDeviceStores();
});

// Audit hallkeeper-web-1: the server keeps the last write it hears for a row,
// so this device must send a row's ticks in the order they were made and
// never send an older one after a newer one.
describe("a row's ticks reach the server in the order they were made", () => {
  it("never replays a queued tick over a later untick the server took", async () => {
    // The server takes the tick and answers 503 (an API restart: the WiFi never
    // dropped), so it waits in the queue. The untick, seconds later, gets through.
    const server = serve({ onWrite: (_write, nth) => (nth === 1 ? "take unheard" : "take") });
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });
    fireEvent.click(await row(true));
    await waitFor(() => { expect(server.writes).toHaveLength(2); });

    // The next sync (here, the device coming back online) has nothing to send.
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    await settle();

    expect(server.writes.map((write) => write.checked)).toEqual([true, false]);
    expect(server.ticked(CONFIG_A)).toBe(false);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it("sends two quick taps on one row one after the other, never side by side", async () => {
    const firstReply = deferred<Answer>();
    const server = serve({ onWrite: (_write, nth) => (nth === 1 ? firstReply.promise : "take") });
    mount();
    const checkbox = await row(false);
    fireEvent.click(checkbox);
    fireEvent.click(checkbox);
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    await settle();
    // The untick waits for the tick's answer: sent side by side, either could
    // be the one the server hears last.
    expect(server.writes).toEqual([{ configId: CONFIG_A, rowKey: ROW_KEY, checked: true }]);

    await act(async () => { firstReply.resolve("take"); await firstReply.promise; });
    await waitFor(() => { expect(server.writes).toHaveLength(2); });
    await waitFor(() => { expect(screen.queryByText("Saving shared checks…")).toBeNull(); });
    expect(server.writes.map((write) => write.checked)).toEqual([true, false]);
    expect(server.ticked(CONFIG_A)).toBe(false);
  });

  it("holds a tap on a row until a replay under way for that row has settled", async () => {
    // A tick from an earlier visit is still queued. Its replay is on its way
    // when the hallkeeper taps the same row.
    let refuse = true;
    const replayReply = deferred<Answer>();
    const server = serve({ onWrite: (_write, nth) => (refuse ? unavailable() : nth === 2 ? replayReply.promise : "take") });
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });
    refuse = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(server.writes).toHaveLength(2); });

    fireEvent.click(await row(true));
    await settle();
    expect(server.writes).toHaveLength(2);

    await act(async () => { replayReply.resolve("take"); await replayReply.promise; });
    await waitFor(() => { expect(server.writes).toHaveLength(3); });
    await queueIsEmpty();
    await settle();
    expect(server.writes.map((write) => write.checked)).toEqual([true, true, false]);
    expect(server.ticked(CONFIG_A)).toBe(false);
  });

  it("keeps a newer queued untick when the server turns out to hold the older tick already", async () => {
    // The tick is queued on a 503 that the server gave after it had taken it, so
    // the next sync finds the server already agrees with the queued tick.
    // While that sync is reading the server, this hallkeeper unticks the row
    // and that write is queued too: it is the newer word and must survive.
    let serverDown = true;
    const syncRead = deferred<Answer>();
    let holdReads = false;
    const server = serve({
      onWrite: (_write, nth) => (nth === 1 ? "take unheard" : serverDown ? unavailable() : "take"),
      onRead: () => (holdReads ? syncRead.promise : "take"),
    });
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    holdReads = true;
    const readsBefore = server.reads();
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(server.reads()).toBeGreaterThan(readsBefore); });
    fireEvent.click(await row(true));
    await settle();

    holdReads = false;
    await act(async () => { syncRead.resolve("take"); await syncRead.promise; });
    await waitFor(() => { expect(server.writes).toHaveLength(2); });
    await settle();
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);

    // Once the server is back the untick is what it ends up holding.
    serverDown = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    await settle();
    expect(server.ticked(CONFIG_A)).toBe(false);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
  });
});

// Audit hallkeeper-web-3: a tick queued on a 5xx or a blip has no "online"
// event to wait for, and a tick queued on one room's sheet must not wait for
// that same sheet to be opened again on that same device.
describe("ticks that are waiting get sent", () => {
  it("tries a tick queued on a server blip again, with no reconnect to wait for", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let serverDown = true;
    const server = serve({ onWrite: () => (serverDown ? unavailable() : "take") });
    mount();
    fireEvent.click(await row(false));
    const badge = await screen.findByRole("status", { name: ONE_PENDING });
    // The WiFi never dropped, so the badge must not say it is waiting for WiFi.
    expect(badge.textContent).not.toMatch(/wi-?fi/iu);

    serverDown = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_MS); });
    await waitFor(() => { expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull(); });
    expect(server.ticked(CONFIG_A)).toBe(true);
    expect(await listPendingProgress()).toEqual([]);
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
  });

  it("tries again when the sheet is shown again", async () => {
    let serverDown = true;
    const server = serve({ onWrite: () => (serverDown ? unavailable() : "take") });
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    serverDown = false;
    // The phone is unlocked, or the tab comes back to the front.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await waitFor(() => { expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull(); });
    expect(server.ticked(CONFIG_A)).toBe(true);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("sends ticks waiting for another room's sheet from whichever sheet is open", async () => {
    // Queued on the second room's sheet earlier today; that sheet is closed.
    await enqueueProgress(CONFIG_B, ROW_KEY, true, null, workOf(ELAINE));
    const server = serve();
    mount();
    await row(false);
    await queueIsEmpty();
    expect(server.writes).toEqual([{ configId: CONFIG_B, rowKey: ROW_KEY, checked: true }]);
    expect(server.ticked(CONFIG_B)).toBe(true);
    // The open sheet's own row is nobody's to tick but the hallkeeper's.
    expect(server.ticked(CONFIG_A)).toBe(false);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
  });

  it("still sends a room's waiting ticks after the hallkeeper has moved to another room's sheet", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let serverDown = true;
    const server = serve({ onWrite: () => (serverDown ? unavailable() : "take") });
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    await row(false);
    // The badge counts the open sheet's ticks, and this one is the first room's.
    await waitFor(() => { expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull(); });
    expect(await listPendingProgress()).toHaveLength(1);

    serverDown = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(QUEUE_RETRY_MS); });
    await queueIsEmpty();
    expect(server.ticked(CONFIG_A)).toBe(true);
    expect(server.ticked(CONFIG_B)).toBe(false);
  });

  // A tablet back online with a long checklist waiting used to read the whole
  // list again before each check it sent. Each is looked up by its own key now.
  it("reads the waiting list no more often for twelve checks than for one", async () => {
    const server = serve();
    /** Opens the first sheet with these rows of the second waiting: how often the page then read its whole list. */
    const readsToSend = async (rowKeys: readonly string[]): Promise<number> => {
      for (const rowKey of rowKeys) await enqueueProgress(CONFIG_B, rowKey, true, null, workOf(ELAINE));
      waitingList.reads = 0;
      mount();
      await row(false);
      // Asked of the device itself: listPendingProgress would count here too.
      await waitFor(async () => { expect(await deviceStoreRows("omnitwin-hallkeeper/progress-queue")).toEqual([]); });
      await waitFor(() => { expect(screen.queryByText("Syncing saved checks…")).toBeNull(); });
      await settle();
      const { reads } = waitingList;
      cleanup();
      return reads;
    };
    const twelve = Array.from({ length: 12 }, (_, n) => `furniture|Balcony|Chair|${String(n)}`);

    const forOne = await readsToSend([ROW_KEY]);
    const forTwelve = await readsToSend(twelve);

    expect(forOne).toBeGreaterThan(0);
    expect(forTwelve - forOne).toBeLessThanOrEqual(1);
    expect(server.writes.map((write) => write.rowKey)).toEqual([ROW_KEY, ...twelve]);
    expect(server.writes.every((write) => write.configId === CONFIG_B && write.checked)).toBe(true);
  });
});

// Audit hallkeeper-web-7: the checks are shared, so an open sheet reads them
// again (on a timer while in view, when shown again, when back online, after
// a sync) and never lets a read undo what this hallkeeper has just done.
describe("a waiting tick is looked up as it was stored, at the moment it is dealt with", () => {
  it("does not name a tick as refused that a later one has replaced, when its layout turns out to be gone", async () => {
    const held = deferred<Answer>();
    const server = serve({ onRead: (configId) => (configId === CONFIG_B ? held.promise : "take") });
    await enqueueProgress(CONFIG_B, ROW_KEY, true, null, workOf(ELAINE));
    const other = await enqueueProgress(CONFIG_B, OTHER_ROW_KEY, true, null, workOf(ELAINE));
    mount();
    await row(false);
    // The sync has listed both and asks what the server holds. Meanwhile one is changed on this device.
    await waitFor(() => { expect(server.reads()).toBeGreaterThanOrEqual(2); });
    const later = await enqueueProgress(CONFIG_B, ROW_KEY, false, null, workOf(ELAINE));
    await act(async () => { held.resolve(new Response(null, { status: 404 })); await held.promise; });

    const setAside = async (): Promise<readonly string[]> => (await deviceStoreRows("omnitwin-hallkeeper-refused/refused")).map((kept) => kept.key);
    // Set aside under the tick's own name, so that a later one of the same row never takes its place.
    const theOther = tickName(other);
    await waitFor(async () => { expect(await setAside()).toEqual([theOther]); });
    await settle();
    expect(await setAside()).toEqual([theOther]);
    expect(await listPendingProgress()).toEqual([later]);
    expect(server.writes).toEqual([]);
  });

  it("sends a tick kept before ticks carried an event from the sheet opened for one, found by the key it was stored by", async () => {
    const event = "00000000-0000-4000-8000-0000000000e1";
    const { configId, rowKey, desiredChecked, queuedAt } = await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    await ackProgress(CONFIG_A, ROW_KEY, null);
    const older = openCache<QueuedProgressOp>({ dbName: "omnitwin-hallkeeper", storeName: "progress-queue" });
    await older.put(progressQueueKey(configId, rowKey, undefined), { configId, rowKey, desiredChecked, queuedAt, authorUserId: ELAINE.id });
    const server = serve();
    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}?eventId=${event}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);

    await queueIsEmpty();
    expect(server.writes).toEqual([{ configId: CONFIG_A, rowKey: ROW_KEY, checked: true }]);
  });
});

describe("an open sheet keeps up with the shared checks", () => {
  const printedCount = (): string => document.querySelector(".hk-print-only")?.textContent ?? "";

  it("shows another hallkeeper's ticks within a minute, on screen and on the print copy", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = serve();
    mount();
    await row(false);
    expect(printedCount()).toContain("0 of 2 setup rows checked");

    server.set(CONFIG_A, ROW_KEY, true);
    await act(async () => { await vi.advanceTimersByTimeAsync(SHARED_CHECKS_REFRESH_MS); });
    await row(true);
    expect(printedCount()).toContain("1 of 2 setup rows checked");

    // And their untick.
    server.set(CONFIG_A, ROW_KEY, false);
    await act(async () => { await vi.advanceTimersByTimeAsync(SHARED_CHECKS_REFRESH_MS); });
    await row(false);
  });

  it("reads again when the sheet is shown again and when the device comes back online", async () => {
    const server = serve();
    mount();
    await row(false);

    server.set(CONFIG_A, ROW_KEY, true);
    await showAgain();
    await row(true);

    server.set(CONFIG_A, OTHER_ROW_KEY, true);
    act(() => { window.dispatchEvent(new Event("online")); });
    await lectern(true);
  });

  it("does not read while the page is out of view, and catches up when it is shown again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const server = serve();
    mount();
    await row(false);

    const outOfView = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      const readsBefore = server.reads();
      server.set(CONFIG_A, ROW_KEY, true);
      await act(async () => { await vi.advanceTimersByTimeAsync(SHARED_CHECKS_REFRESH_MS * 2); });
      expect(server.reads()).toBe(readsBefore);
    } finally {
      outOfView.mockRestore();
    }
    await showAgain();
    await row(true);
  });

  it("leaves a row the hallkeeper is saving as they left it, and still brings in the others", async () => {
    const read = deferred<Answer>();
    const write = deferred<Answer>();
    let hold = false;
    const server = serve({ onRead: () => (hold ? read.promise : "take"), onWrite: () => write.promise });
    mount();
    await row(false);

    // A read is on its way when the hallkeeper ticks the round tables; their
    // write has not landed when the server answers, and a colleague has
    // ticked the lectern.
    hold = true;
    const readsBefore = server.reads();
    await showAgain();
    await waitFor(() => { expect(server.reads()).toBeGreaterThan(readsBefore); });
    fireEvent.click(await row(false));
    server.set(CONFIG_A, OTHER_ROW_KEY, true);
    hold = false;
    await act(async () => { read.resolve("take"); await read.promise; });

    await lectern(true);
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    await act(async () => { write.resolve("take"); await write.promise; });
    await waitFor(() => { expect(screen.queryByText("Saving shared checks…")).toBeNull(); });
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
  });

  it("does not undo a tick with an answer the server gave before the tick reached it", async () => {
    const lateAnswer = deferred<Answer>();
    let hold = false;
    const server = serve({ onRead: () => (hold ? lateAnswer.promise : "take") });
    mount();
    await row(false);

    hold = true;
    const readsBefore = server.reads();
    await showAgain();
    await waitFor(() => { expect(server.reads()).toBeGreaterThan(readsBefore); });
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.ticked(CONFIG_A)).toBe(true); });
    await waitFor(() => { expect(screen.queryByText("Saving shared checks…")).toBeNull(); });
    hold = false;
    // The answer was made before the tick arrived, and comes in after it.
    await act(async () => { lateAnswer.resolve(checksAnswer([])); await lateAnswer.promise; });
    await settle();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");

    // The next read agrees with the hallkeeper.
    await showAgain();
    await settle();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
  });

  // The old checks used to stay on screen and on paper looking current, however
  // long ago they were read: a row a colleague had cleared still read as done.
  describe("and says from when they are while they cannot be read", () => {
    /** The device's clock: 7 September 2026, 09:00 at the sheet's venue, unless a case says otherwise. */
    const startClock = (now = "2026-09-07T08:00:00.000Z"): void => { vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(now) }); };
    const pass = (ms: number): Promise<void> => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const minute = (): Promise<void> => pass(SHARED_CHECKS_REFRESH_MS);
    const words = (time: string): string => `Other people's checks are as read at ${time}; they could not be read since.`;
    /** What the sheet says of old checks, or null. */
    const said = (): string | null => screen.queryByText(/could not be read since/u)?.textContent ?? null;
    const says = (expected: string | null): Promise<void> => waitFor(() => { expect(said()).toBe(expected); });
    /** The paper's line for the checks. */
    const paperLine = (): string => [...document.querySelectorAll(".hk-print-only p")]
      .map((line) => line.textContent ?? "").find((line) => line.includes("setup rows checked")) ?? "";

    it("says from when other people's checks are while they cannot be read, on screen and on paper", async () => {
      startClock();
      let down = false;
      const server = serve({ onRead: () => (down ? unavailable() : "take") });
      mount();
      await row(false);
      expect(said()).toBeNull();
      expect(paperLine()).toBe("0 of 2 setup rows checked");

      server.set(CONFIG_A, ROW_KEY, true);
      down = true;
      const readsBefore = server.reads();
      await minute();
      await minute();
      expect(server.reads()).toBe(readsBefore + 2);
      const unticked = await row(false);
      expect(unticked.getAttribute("aria-disabled")).not.toBe("true");
      // From when they were asked for, not from when they last could not be read.
      await says(words("09:00"));
      expect(screen.getByText(words("09:00")).getAttribute("role")).toBe("status");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(paperLine()).toBe("0 of 2 setup rows checked; other people's checks as read at 09:00");

      down = false;
      await minute();
      await row(true);
      expect(said()).toBeNull();
      expect(paperLine()).toBe("1 of 2 setup rows checked");
    });

    it("takes the words away when the answer brings nothing new", async () => {
      startClock();
      let down = true;
      serve({ onRead: (_configId, nth) => (nth > 1 && down ? unavailable() : "take") });
      mount();
      await row(false);
      await minute();
      await says(words("09:00"));

      down = false;
      await minute();
      await says(null);
      // That read had its answer: its time running out says nothing.
      await pass(SHARED_CHECKS_READ_TIMEOUT_MS);
      expect(said()).toBeNull();

      // They are as read then, though nothing had changed.
      down = true;
      await minute();
      await says(words("09:02"));
    });

    it("says so when the answer never comes, and takes it back when it does", async () => {
      // Opened at 09:00:30, so the next reading is asked for at 09:01:30 and answered a little before 09:02.
      startClock("2026-09-07T08:00:30.000Z");
      const held = deferred<Answer>();
      const server = serve({ onRead: (_configId, nth) => (nth === 2 ? held.promise : nth > 2 ? unavailable() : "take") });
      mount();
      await row(false);
      server.set(CONFIG_A, ROW_KEY, true);
      await minute();
      expect(server.reads()).toBe(2);

      // The clock also runs by itself while a case waits, so it stops a second short.
      await pass(24_000);
      expect(said()).toBeNull();
      await pass(1_000);
      await says(words("09:00"));
      await row(false);

      // Within the 35 seconds after which a reading is given up (api/reading-limit.ts).
      await pass(8_000);
      await act(async () => { held.resolve("take"); await held.promise; });
      await row(true);
      expect(said()).toBeNull();

      // Those checks are as they stood when they were asked for, not when the answer came: a change made in between
      // may be missing from them.
      expect(Date.now()).toBeGreaterThanOrEqual(Date.parse("2026-09-07T08:02:00.000Z"));
      await minute();
      await says(words("09:01"));
    });

    it("names the day when they were read on another day", async () => {
      // 23:57 on Monday at the venue. The first two reads that fail are still on Monday.
      startClock("2026-09-07T22:57:30.000Z");
      serve({ onRead: (_configId, nth) => (nth > 1 ? unavailable() : "take") });
      mount();
      await row(false);
      await minute();
      await says(words("23:57"));

      await minute();
      await minute();
      await waitFor(() => { expect(said()).toMatch(/ as read at Mon,? 7 Sept?,? 23:57; they could not/u); });
      expect(paperLine()).toMatch(/; other people's checks as read at Mon,? 7 Sept?,? 23:57$/u);
    });

    it("does not carry one sheet's words onto another", async () => {
      startClock();
      serve({ onRead: (configId, nth) => (configId === CONFIG_A && nth > 1 ? unavailable() : "take") });
      mount();
      await row(false);
      await minute();
      await says(words("09:00"));

      fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
      await screen.findByText("Second dinner", { exact: true, selector: "p" });
      await row(false);
      await settle();
      expect(said()).toBeNull();
      expect(paperLine()).toBe("0 of 2 setup rows checked");
    });

    it("says so when there is no signal at all", async () => {
      startClock();
      serve({ onRead: (_configId, nth) => (nth > 1 ? Promise.reject(new TypeError("Failed to fetch")) : "take") });
      mount();
      await row(false);
      await minute();
      await says(words("09:00"));
      expect(paperLine()).toBe("0 of 2 setup rows checked; other people's checks as read at 09:00");
    });

    it("does not carry one sheet's words onto another whose checks cannot be read either", async () => {
      startClock();
      serve({ onRead: (_configId, nth) => (nth > 1 ? unavailable() : "take") });
      mount();
      await row(false);
      await minute();
      await says(words("09:00"));

      fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
      await screen.findByText("Second dinner", { exact: true, selector: "p" });
      await screen.findByText(/Shared checks could not be loaded\./u);
      expect(said()).toBeNull();
      expect(paperLine()).not.toContain("as read at");
    });

    it("lets a read that a newer one has overtaken say nothing and take nothing away", async () => {
      startClock();
      const overtaken = [deferred<Answer>(), deferred<Answer>()] as const;
      const server = serve({
        onRead: (_configId, nth) => (nth === 2 ? overtaken[0].promise : nth === 4 ? overtaken[1].promise : nth === 5 ? unavailable() : "take"),
      });
      mount();
      await row(false);
      await showAgain();
      await waitFor(() => { expect(server.reads()).toBe(2); });
      // Shown again while that read is still out: a newer one lands.
      await showAgain();
      await waitFor(() => { expect(server.reads()).toBe(3); });
      await pass(SHARED_CHECKS_READ_TIMEOUT_MS);
      expect(said()).toBeNull();
      await act(async () => { overtaken[0].resolve(unavailable()); await overtaken[0].promise; });
      await settle();
      expect(said()).toBeNull();

      // The other way round: the newer one fails, and the older then answers.
      await showAgain();
      await waitFor(() => { expect(server.reads()).toBe(4); });
      await showAgain();
      await says(words("09:00"));
      expect(server.reads()).toBe(5);
      await act(async () => { overtaken[1].resolve("take"); await overtaken[1].promise; });
      await settle();
      expect(said()).toBe(words("09:00"));
    });

    it("counts from a reload of the checks, and from an answer that moved them to an event", async () => {
      startClock();
      const event = { eventId: "00000000-0000-4000-8000-0000000000e1", linkedEvents: 1 };
      // The sheet opens without its checks; they are loaded by hand a minute
      // later. A booking is linked, and its checks arrive after a failed read.
      const answers = [unavailable(), "take", unavailable(), checksAnswer([ROW_KEY], event), unavailable()] as const;
      serve({ onRead: (_configId, nth) => answers[nth - 1] ?? unavailable() });
      mount();
      await screen.findByText(/Shared checks could not be loaded\./u);
      expect(said()).toBeNull();
      await minute();
      fireEvent.click(screen.getByRole("button", { name: "Reload checks" }));
      await waitFor(() => { expect(screen.queryByText(/Shared checks could not be loaded\./u)).toBeNull(); });
      expect(said()).toBeNull();

      await minute();
      await says(words("09:01"));
      await minute();
      await row(true);
      expect(said()).toBeNull();
      await minute();
      await says(words("09:03"));
    });
  });
});

describe("ticks still waiting to be sent stand on the sheet", () => {
  it("shows them when the sheet is opened again, and through a fresh read of the shared checks", async () => {
    // Ticked on an earlier visit while the server was down; it still is.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    const server = serve({ onWrite: () => unavailable() });
    mount();
    await row(true);
    await screen.findByRole("status", { name: ONE_PENDING });
    expect(server.ticked(CONFIG_A)).toBe(false);

    const readsBefore = server.reads();
    await showAgain();
    await waitFor(() => { expect(server.reads()).toBeGreaterThan(readsBefore); });
    await settle();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
  });

  // This case used a 403, which now keeps the tick (the case below): a tick
  // whose row the server no longer has is refused for good.
  it("takes a tick the server refuses for good back off the sheet", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    serve({ onWrite: () => new Response(null, { status: 404 }) });
    mount();
    await queueIsEmpty();
    await row(false);
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  // A tablet goes round. Someone who may read the sheet but not tick it (who
  // drew the layout, and is not of the venue's floor) signs in: the server refuses the last hallkeeper's
  // queued tick for them (403), which says nothing of the tick. It stays on
  // the device, holds back no other tick, asks nobody to sign in, and is sent
  // once someone who may send it is signed in.
  it("keeps a queued tick the server refuses for the person signed in now, sends the others, and sends it once they may tick again", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    await enqueueProgress(CONFIG_B, ROW_KEY, true, null, workOf(ELAINE));
    let mayTick = false;
    const server = serve({ onWrite: (write) => (mayTick || write.configId === CONFIG_B ? "take" : new Response(null, { status: 403 })) });
    mount();
    await waitFor(() => { expect(server.ticked(CONFIG_B)).toBe(true); });
    await settle();

    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
    ]);
    expect(server.ticked(CONFIG_A)).toBe(false);
    expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();

    mayTick = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    expect(server.ticked(CONFIG_A)).toBe(true);
  });

  it("asks once for a sheet whose person may not tick it, not once for each of its ticks, and loses none of them", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    await enqueueProgress(CONFIG_A, OTHER_ROW_KEY, true, null, workOf(ELAINE));
    await enqueueProgress(CONFIG_B, ROW_KEY, true, null, workOf(ELAINE));
    const server = serve({ onWrite: (write) => (write.configId === CONFIG_B ? "take" : new Response(null, { status: 403 })) });
    mount();
    await waitFor(() => { expect(server.ticked(CONFIG_B)).toBe(true); });
    await settle();

    expect(server.writes.filter((write) => write.configId === CONFIG_A)).toHaveLength(1);
    expect((await listPendingProgress()).map((op) => op.rowKey).sort()).toEqual([ROW_KEY, OTHER_ROW_KEY].sort());
  });

  it("follows an answer about another event's ticks, and says so: a booking linked to the layout mid-setup", async () => {
    // The layout had no event when the sheet was opened. A booking is linked
    // to it mid-setup, and the server now answers with that event's ticks:
    // the sheet shows them, and says its checks count there now, rather than
    // go on showing its own while a colleague's never arrive.
    let linked = false;
    const server = serve({
      onRead: () => (linked ? checksAnswer([ROW_KEY], { eventId: "00000000-0000-4000-8000-0000000000e1", linkedEvents: 1 }) : "take"),
    });
    mount();
    await row(false);

    linked = true;
    const readsBefore = server.reads();
    await showAgain();
    await waitFor(() => { expect(server.reads()).toBeGreaterThan(readsBefore); });
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect((await screen.findByText(/changed after this sheet was opened/u)).textContent)
      .toContain("Its checks now count on the only event going ahead");
  });
});

// A 401 says the hallkeeper's session has ended, not that the tick is wrong:
// a queued tick is kept until it is sent, and only a refusal that can never
// change takes it off the device.
describe("a queued tick outlasts a session that has ended", () => {
  const expired = (): Response => new Response(JSON.stringify({ error: "Invalid or expired token", code: "UNAUTHORIZED" }), { status: 401 });

  it("keeps a queued tick the server answers 401, and sends it once they are signed in again", async () => {
    // Ticked on an earlier visit with no signal. The session has ended since,
    // so every write is answered 401; the read of the shared checks is let
    // through, as one made just before the token lapsed would be.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    let signedIn = false;
    const server = serve({ onWrite: () => (signedIn ? "take" : expired()) });
    mount();
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    await settle();

    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
    ]);
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    // Beside the count, the one thing that will send it.
    const badge = screen.getByRole("status", { name: `${ONE_PENDING}. ${SIGN_IN_AGAIN}` });
    expect(badge.textContent).toContain(SIGN_IN_AGAIN);

    signedIn = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    expect(server.ticked(CONFIG_A)).toBe(true);
    await waitFor(() => { expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull(); });
  });

  it("asks for a sign-in only while the last sync was refused for an ended session", async () => {
    // A tick waits behind a server that is down: the badge says it will go
    // when the connection returns, and asks nobody to sign in.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    let ended = false;
    let down = true;
    const server = serve({
      onRead: () => (ended ? expired() : "take"),
      onWrite: () => (ended ? expired() : down ? unavailable() : "take"),
    });
    mount();
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    await settle();
    expect(screen.getByRole("status", { name: ONE_PENDING }).textContent).toContain("will sync when the connection returns");
    expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();

    // The session ends: the next sync's read of the shared checks is answered 401.
    ended = true;
    const readsBefore = server.reads();
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(server.reads()).toBeGreaterThan(readsBefore); });
    expect(await screen.findByText(SIGN_IN_AGAIN)).toBeTruthy();
    expect(screen.queryByText("will sync when the connection returns")).toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);

    // They sign in again and the server is back: the tick goes and the line with it.
    ended = false;
    down = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    await queueIsEmpty();
    expect(server.ticked(CONFIG_A)).toBe(true);
    await waitFor(() => { expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull(); });
  });

  it("stops asking for a sign-in once a later sync gets any other answer, while the tick still waits", async () => {
    // The first sync's read is refused for an ended session. The session
    // comes back without a reload, and the next sync meets a server that is
    // down: the tick still waits, and it waits for the connection again.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    let ended = true;
    const server = serve({
      onRead: () => (ended ? expired() : "take"),
      onWrite: () => unavailable(),
    });
    mount();
    expect(await screen.findByText(SIGN_IN_AGAIN)).toBeTruthy();

    ended = false;
    const writesBefore = server.writes.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(server.writes.length).toBeGreaterThan(writesBefore); });
    await settle();
    expect(screen.queryByText(SIGN_IN_AGAIN)).toBeNull();
    expect(await listPendingProgress()).toHaveLength(1);
    expect(screen.getByRole("status", { name: ONE_PENDING }).textContent).toContain("will sync when the connection returns");
  });

  it("asks for a fresh token for each queued tick, so one that lapses part-way through a sync costs nothing", async () => {
    // Two ticks wait. The session's token lapses once the first has landed,
    // and the session then hands out a fresh one, as Clerk renews it.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    await enqueueProgress(CONFIG_A, OTHER_ROW_KEY, true, null, workOf(ELAINE));
    let liveToken = "token-1";
    vi.mocked(getAuthToken).mockImplementation(() => Promise.resolve(liveToken));
    const server = serve({
      onWrite: (_write, nth, authorization) => {
        if (authorization !== `Bearer ${liveToken}`) return expired();
        if (nth === 1) liveToken = "token-2";
        return "take";
      },
    });
    mount();
    await queueIsEmpty();

    // Both landed in the one sync, each sent once.
    expect(server.writes).toHaveLength(2);
    expect(server.ticked(CONFIG_A, ROW_KEY)).toBe(true);
    expect(server.ticked(CONFIG_A, OTHER_ROW_KEY)).toBe(true);
  });

  it("takes a tap the server answers 401 back at once, as before, and queues nothing", async () => {
    // A tap made after the session ended is not kept for later: the
    // hallkeeper is told it was not saved, as the Day Board tells them.
    serve({ onWrite: () => expired() });
    mount();
    fireEvent.click(await row(false));
    await screen.findByText("That check could not be saved. Your previous check has been restored; please try again.");
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(await listPendingProgress()).toEqual([]);
  });
});

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { getAuthToken } from "../../api/client.js";
import { enqueueProgress, listPendingProgress } from "../../lib/progress-sync-queue.js";
import { useAuthStore } from "../../stores/auth-store.js";
import {
  answerFromDevice, deviceStoreRows, emptyDeviceStores, failDeviceWrites, failUnansweredDevice, setDeviceKeepsWork, silenceDevice,
} from "../../test/device-store.js";
import { ELAINE, GRAHAM, signIn, workOf } from "../../test/floor-people.js";

// ---------------------------------------------------------------------------
// The hallkeeper sheet: a tick is never lost without a word.
//
// The sheet's real queue runs here over a stand-in device (test/device-store):
// one that keeps what it is given, as a tablet's browser does, unless a case
// takes its storage away or makes its writes fail. The "server" keeps one set
// of ticked rows per sheet, as the API's set-state PATCH does. What is
// asserted is what a hallkeeper would see and what the device still holds.
// ---------------------------------------------------------------------------

vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({ HallkeeperStatusBanner: () => null }));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));

const CONFIG_A = "00000000-0000-4000-8000-00000000000a";
const ROW_KEY = "furniture|Centre|Round table|0";
const OTHER_ROW_KEY = "furniture|Centre|Lectern|0";
const ONE_PENDING = "1 offline edit pending sync";
const NOT_SAVED = "That check could not be saved. Your previous check has been restored; please try again.";
const SAVING = "Saving shared checks…";
/** Where the sheet sets aside ticks the server refused for good. */
const REFUSED_STORE = "omnitwin-hallkeeper-refused/refused";

function sheet(configId: string): HallkeeperSheetV2 {
  return HallkeeperSheetV2Schema.parse({
    config: { id: configId, name: "First dinner", guestCount: 8, layoutStyle: "dinner-rounds" },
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
  readonly rowKey: string;
  readonly checked: boolean;
}

/** What the server does with a write: take it, or answer otherwise. */
type Answer = "take" | Response;

interface VenueServer {
  /** Every write that reached the server, in the order it arrived. */
  readonly writes: Write[];
  readonly ticked: (rowKey?: string) => boolean;
  /** Another hallkeeper's device sets a row. */
  readonly set: (rowKey: string, checked: boolean) => void;
  /** Every request from now on ends this way, a read of the shared checks too. */
  readonly endAll: (ending: () => Promise<Response>) => void;
}

function unavailable(): Response {
  return new Response(null, { status: 503 });
}

/** Requests a case left out: each is failed at the end of the case, so a
 *  row's turn it holds (one at a time, for the whole module) never holds up
 *  the next case's. */
const leftOut: ((reason: Error) => void)[] = [];

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  let rejectPromise: (reason: Error) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  leftOut.push(rejectPromise);
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

/** What becomes of a request still out when its page goes: it dies with the
 *  page, and nothing that page would have done after its answer happens. A
 *  stand-in page cannot die, so the request is failed once the sheet is
 *  closed and the device has been read. */
function failsWithThePage(out: { readonly reject: (reason: Error) => void }): Promise<void> {
  return act(async () => {
    out.reject(new TypeError("Failed to fetch"));
    await new Promise((resolve) => { setTimeout(resolve, 40); });
  });
}

/** Gives the device a clipboard, or (undefined) takes it away. */
function giveClipboard(clipboard: { readonly writeText: (text: string) => Promise<void> } | undefined): void {
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: clipboard });
}

/** When another hallkeeper's check was given. */
const SET_AT = "2026-09-07T08:00:00.000Z";

/** The API, as far as one sheet's ticks go. A write the server takes sets the
 *  row and answers 200; `onWrite` may answer otherwise for the nth write, and
 *  `onRead` for the nth read of the shared checks ("give": as they stand). */
function serve(
  onWrite?: (write: Write, nth: number) => Answer | Promise<Answer>,
  onRead?: (nth: number) => "give" | Response | Promise<"give" | Response>,
): VenueServer {
  // Each ticked row, and when it was given: at its press, as the API keeps it.
  const ticks = new Map<string, string>();
  const writes: Write[] = [];
  let ending: (() => Promise<Response>) | null = null;
  let reads = 0;
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/v2")) return json(sheet(CONFIG_A));
    if (!url.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as Write & { readonly pressedAt: string };
      const write: Write = { rowKey: body.rowKey, checked: body.checked };
      writes.push(write);
      if (ending !== null) return ending();
      const answer = await (onWrite?.(write, writes.length) ?? "take");
      if (answer !== "take") return answer;
      if (write.checked) ticks.set(write.rowKey, body.pressedAt);
      else ticks.delete(write.rowKey);
      return json({ configId: CONFIG_A, eventId: null, rowKey: write.rowKey, checked: write.checked });
    }
    if (ending !== null) return ending();
    reads += 1;
    const read = await (onRead?.(reads) ?? "give");
    if (read !== "give") return read;
    const checked: Record<string, string> = {};
    for (const [rowKey, at] of ticks) checked[rowKey] = at;
    return json({ configId: CONFIG_A, eventId: null, linkedEvents: 0, checked });
  }));
  return {
    writes,
    ticked: (rowKey = ROW_KEY) => ticks.has(rowKey),
    set: (rowKey, checked) => {
      if (checked) ticks.set(rowKey, SET_AT);
      else ticks.delete(rowKey);
    },
    endAll: (how) => { ending = how; },
  };
}

function mount(): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}`]}>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

function row(checked: boolean): Promise<HTMLElement> {
  return screen.findByRole("checkbox", { name: /Round table/u, checked });
}

/** Long enough for anything already set in motion to reach the server. */
async function settle(): Promise<void> {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
}

/** The real clock, for a case that runs the page's own waits by hand. */
const realTimeout = setTimeout;

/** From here on the page's waits are run through by `pass`, not sat out. */
function runWaitsByHand(): void {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
}

/** `ms` go by on the page, with everything that sets in motion. */
async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await new Promise((resolve) => { realTimeout(resolve, 40); });
  });
}

/** The row as it stands now, whether it is ticked or not. */
function rowNow(): HTMLElement {
  return screen.getByRole("checkbox", { name: /Round table/u });
}

/** The sheet opened again, once its rows are on screen, while the page's waits are run by hand. */
async function openAgain(): Promise<void> {
  mount();
  for (let tries = 0; tries < 50 && screen.queryByRole("checkbox", { name: /Round table/u }) === null; tries += 1) await pass(0);
}

/** A sheet open and loaded, with the page's waits run by hand from here on. */
async function openSheet(): Promise<void> {
  mount();
  await row(false);
  await settle();
  runWaitsByHand();
}

// One person's ticks, who is signed in here unless a case says otherwise.
beforeEach(() => { signIn(ELAINE); });

afterEach(async () => {
  cleanup();
  signIn(null);
  vi.useRealTimers();
  for (const fail of leftOut.splice(0)) fail(new TypeError("Failed to fetch"));
  failUnansweredDevice();
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  vi.unstubAllGlobals();
  vi.mocked(getAuthToken).mockResolvedValue(null);
  Reflect.deleteProperty(window.navigator, "clipboard");
  await emptyDeviceStores();
});

describe("a tick is called waiting only once the device has kept it", () => {
  it("takes a tick back, and says so, on a device with no storage that outlasts the page", async () => {
    setDeviceKeepsWork(false);
    const server = serve(() => unavailable());
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    // Never the badge that says it waits to be sent: nothing does.
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(await listPendingProgress()).toEqual([]);
    expect(server.ticked()).toBe(false);
  });

  it("still saves a tick the server takes on such a device", async () => {
    setDeviceKeepsWork(false);
    const server = serve();
    mount();
    fireEvent.click(await row(false));

    await waitFor(() => { expect(server.ticked()).toBe(true); });
    await settle();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it("takes a tick back, and says so, when the device's write does not commit", async () => {
    failDeviceWrites(true);
    serve(() => unavailable());
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it("says a tick waits once the device has kept it", async () => {
    serve(() => unavailable());
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByRole("status", { name: ONE_PENDING })).toBeTruthy();
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
    ]);
  });
});

// A tablet locked in a dead spot, a tab closed or discarded by the system
// while a tick is still on its way: the request dies with the page. The tick
// is on the device before it is sent, so the next sheet opened sends it.
describe("a tick is on the device before it is sent", () => {
  it("keeps a tick whose request never answers when the sheet is closed, and the next sheet opened sends it", async () => {
    const out = deferred<Answer>();
    const first = serve(() => out.promise);
    mount();
    fireEvent.click(await row(false));
    await waitFor(() => { expect(first.writes).toHaveLength(1); });
    cleanup();

    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
    ]);
    await failsWithThePage(out);

    const next = serve();
    mount();
    await waitFor(() => { expect(next.ticked()).toBe(true); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps the latest of two taps when the first one's request never answers and the sheet is closed", async () => {
    const out = deferred<Answer>();
    const server = serve(() => out.promise);
    mount();
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    // Tapped again, to clear it, while the first request is still out.
    fireEvent.click(await row(true));
    await settle();
    cleanup();

    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);
    await failsWithThePage(out);
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);
  });

  it("does not say a tick waits while it is still being sent, and leaves nothing on the device once the server has it", async () => {
    const held = deferred<Answer>();
    const server = serve(() => held.promise);
    mount();
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    // The sheet is shown again while the request is out: the queue is looked at.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(screen.getByText("Saving shared checks…")).toBeTruthy();

    await act(async () => { held.resolve("take"); await Promise.resolve(); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.ticked()).toBe(true);
    // Sent once: the sync that looked at the queue did not send it beside itself.
    expect(server.writes).toHaveLength(1);
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it("leaves nothing waiting when the server refuses the tap, and says the check was put back", async () => {
    serve(() => new Response(null, { status: 404 }));
    mount();
    fireEvent.click(await row(false));

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
  });

  it("keeps a check made with no signal on the device when the clearing tapped after it is refused", async () => {
    // A row that is checked is cleared and checked again, and neither can be sent; the clearing tapped after them is refused.
    const server = serve((_write, nth) => (nth <= 2 ? unavailable() : new Response(null, { status: 404 })));
    server.set(ROW_KEY, true);
    mount();
    fireEvent.click(await row(true));
    await screen.findByRole("status", { name: ONE_PENDING });
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.writes).toHaveLength(2); });
    fireEvent.click(await row(true));

    expect(await screen.findByText(NOT_SAVED)).toBeTruthy();
    // The check is back on screen, and on the device, waiting to be sent.
    expect((await row(true)).getAttribute("aria-checked")).toBe("true");
    await waitFor(async () => {
      expect(await listPendingProgress()).toEqual([
        expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
      ]);
    });
    expect(await screen.findByRole("status", { name: ONE_PENDING })).toBeTruthy();
    expect(server.ticked()).toBe(true);
  });
});

// The same silence when the sheet is opened or its checks are read again: the
// server's checks are shown without the device's, and the device's own ticks
// are laid over them once it answers.
describe("a sheet opens though the device never answers", () => {
  const LOADING = "Loading sheet…";
  const SILENT = /^This device has not answered yet, so a check made here and not yet sent may be missing below\./u;
  const other = (): HTMLElement => screen.getByRole("checkbox", { name: /Lectern/u });
  const isTicked = (element: HTMLElement): boolean => element.getAttribute("aria-checked") === "true";
  const cameOnline = (): void => { act(() => { window.dispatchEvent(new Event("online")); }); };

  /** A sheet opened on a device that says nothing, a moment after it was opened. */
  async function openOnSilentDevice(): Promise<void> {
    silenceDevice("everything");
    runWaitsByHand();
    mount();
    await pass(0);
    await pass(1_500);
  }

  it("shows the sheet and the shared checks after a moment, says what may be missing, and sends the ticks made there", async () => {
    const server = serve();
    server.set(OTHER_ROW_KEY, true);
    await openOnSilentDevice();
    expect(screen.queryByText(LOADING)).toBeNull();
    expect(isTicked(other())).toBe(true);
    expect(isTicked(rowNow())).toBe(false);
    expect(screen.getByText(SILENT).getAttribute("role")).toBe("status");

    fireEvent.click(rowNow());
    await pass(1_500);
    expect(server.ticked()).toBe(true);
    await pass(60_000);
    expect(isTicked(rowNow())).toBe(true);
    expect(isTicked(other())).toBe(true);
  });

  it("never says it of a device that answers", async () => {
    serve();
    await openSheet();
    await pass(1_500);
    expect(screen.queryByText(SILENT)).toBeNull();
  });

  it("lays the ticks the device held over the shared checks once it answers", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    const server = serve(() => unavailable());
    server.set(OTHER_ROW_KEY, true);
    await openOnSilentDevice();
    expect(isTicked(rowNow())).toBe(false);

    await answerFromDevice();
    await pass(0);
    expect(isTicked(rowNow())).toBe(true);
    expect(isTicked(other())).toBe(true);
    expect(screen.queryByText(SILENT)).toBeNull();
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
  });

  it("leaves a row tapped meanwhile as it was tapped when the device answers with an older tick", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    // Only the first read is answered: no later one can put a wrong row right.
    const server = serve(undefined, (nth) => (nth === 1 ? "give" : unavailable()));
    await openOnSilentDevice();
    fireEvent.click(rowNow());
    await pass(1_500);
    fireEvent.click(rowNow());
    await pass(1_500);
    expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }, { rowKey: ROW_KEY, checked: false }]);

    await answerFromDevice();
    await pass(0);
    expect(isTicked(rowNow())).toBe(false);
    expect(server.ticked()).toBe(false);
  });

  it("shows the ticks of a device that answered while the shared checks were still being read", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    const read = deferred<"give">();
    // The sync that begins once the device answers finds no server.
    serve(() => unavailable(), (nth) => (nth === 1 ? read.promise : unavailable()));
    await openOnSilentDevice();
    await answerFromDevice();
    await pass(0);
    expect(screen.getByText("Reading the shared checks…")).toBeTruthy();
    await act(async () => { read.resolve("give"); await Promise.resolve(); });
    await pass(0);
    expect(isTicked(rowNow())).toBe(true);
    expect(screen.queryByText(SILENT)).toBeNull();
  });

  it("reloads the shared checks after a moment, and lays the device's ticks over them once it answers", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    let away = true;
    const server = serve(() => unavailable(), () => (away ? unavailable() : "give"));
    server.set(OTHER_ROW_KEY, true);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Reload checks" }));
    expect(await screen.findByText(/Shared checks still could not be loaded\./u)).toBeTruthy();
    runWaitsByHand();
    silenceDevice("everything");
    away = false;
    // What the device last said stands in for it.
    fireEvent.click(screen.getByRole("button", { name: "Reload checks" }));
    await pass(1_500);
    expect(screen.queryByRole("button", { name: /Reload/u })).toBeNull();
    expect(isTicked(other())).toBe(true);
    expect(isTicked(rowNow())).toBe(true);
    expect(screen.getByText(SILENT)).toBeTruthy();

    await answerFromDevice();
    await pass(0);
    expect(isTicked(rowNow())).toBe(true);
    expect(screen.queryByText(SILENT)).toBeNull();
  });

  it("goes on reading a colleague's ticks when the device falls silent, and keeps its own waiting ticks on the sheet", async () => {
    const server = serve(() => unavailable());
    await openSheet();
    fireEvent.click(rowNow());
    await pass(100);
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
    silenceDevice("everything");
    server.set(OTHER_ROW_KEY, true);
    cameOnline();
    await pass(1_500);
    expect(isTicked(other())).toBe(true);
    expect(isTicked(rowNow())).toBe(true);
    expect(screen.getByText(SILENT)).toBeTruthy();
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
  });

  it("says nothing of the device to a reader who makes no checks", async () => {
    const before = useAuthStore.getState().user;
    useAuthStore.getState().setUser({ id: "00000000-0000-4000-8000-0000000000c1", name: "Fiona", email: "fiona@example.test", role: "client", platformRole: "none", venueId: null });
    try {
      const server = serve();
      server.set(OTHER_ROW_KEY, true);
      await openOnSilentDevice();
      expect(isTicked(other())).toBe(true);
      expect(screen.queryByText(SILENT)).toBeNull();
    } finally {
      cleanup();
      useAuthStore.getState().setUser(before);
    }
  });
});

// A device's store can fail to answer at all: a write that neither commits nor
// fails, or a database that never opens (a browser can start with its store
// hung). The sheet waits for the device to keep a tap before it sends it, so
// that wait has an end: the tick is sent without it. Times below are what the
// hallkeeper meets, counted from the tap.
describe("a tick is sent though the device never answers for it", () => {
  const SILENT = [
    ["a write that neither commits nor fails", "writes"],
    ["a database that never opens", "everything"],
  ] as const;
  const CHECK: Write = { rowKey: ROW_KEY, checked: true };
  const CLEAR: Write = { rowKey: ROW_KEY, checked: false };
  const noConnection = (): Promise<never> => Promise.reject(new TypeError("Failed to fetch"));

  it.each(SILENT)("sends it after a moment and shows it as saved, and sends the row's next tap too: %s", async (_store, silence) => {
    const server = serve();
    await openSheet();
    silenceDevice(silence);
    fireEvent.click(rowNow());
    await pass(1_500);

    expect(server.writes).toEqual([CHECK]);
    expect(server.ticked()).toBe(true);
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(SAVING)).toBeNull();

    // Nor does the first tap hold the row while its device is silent.
    fireEvent.click(rowNow());
    await pass(1_500);
    expect(server.writes).toEqual([CHECK, CLEAR]);
    expect(server.ticked()).toBe(false);

    // However long the device stays silent, neither is taken back.
    await pass(30_000);
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(screen.queryByText(SAVING)).toBeNull();
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(server.writes).toHaveLength(2);
  });

  it.each(SILENT)("takes the check back, and says so, when it could not be sent either: %s", async (_store, silence) => {
    const server = serve(noConnection);
    await openSheet();
    silenceDevice(silence);
    fireEvent.click(rowNow());
    await pass(1_500);

    // Tried, and not yet given up: the device may still keep it.
    expect(server.writes).toEqual([CHECK]);
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText(SAVING)).toBeTruthy();
    expect(screen.queryByText(NOT_SAVED)).toBeNull();

    await pass(10_000);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(SAVING)).toBeNull();
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(server.ticked()).toBe(false);
  });

  it.each(SILENT)("sends the same row's next tap in a sheet opened again, the device answering by then: %s", async (_store, silence) => {
    const server = serve((_write, nth) => (nth === 1 ? noConnection() : "take"));
    await openSheet();
    silenceDevice(silence);
    fireEvent.click(rowNow());
    await pass(1_500);
    cleanup();

    // The device answers again; what it was asked before stays out.
    silenceDevice("nothing");
    await openAgain();
    fireEvent.click(rowNow());
    await pass(100);
    // Sent at once: the first tap, still without an answer from the device, does not hold the row.
    expect(server.writes).toEqual([CHECK, CHECK]);
    expect(server.ticked()).toBe(true);

    await pass(30_000);
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(await listPendingProgress()).toEqual([]);
  });

  it.each(SILENT)("clears a tick the device keeps only after the server took it, so no sync sends it again: %s", async (_store, silence) => {
    const server = serve();
    await openSheet();
    silenceDevice(silence);
    fireEvent.click(rowNow());
    await pass(1_500);
    expect(server.writes).toEqual([CHECK]);

    await answerFromDevice();
    await pass(0);
    expect(await listPendingProgress()).toEqual([]);
    // A colleague clears the row; a sync here does not tick it again.
    server.set(ROW_KEY, false);
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(server.writes).toEqual([CHECK]);
    expect(server.ticked()).toBe(false);
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it.each(SILENT)("clears a tick the device keeps only after the hallkeeper was told it was not saved, so no sync sends it: %s", async (_store, silence) => {
    const server = serve((_write, nth) => (nth === 1 ? noConnection() : "take"));
    await openSheet();
    silenceDevice(silence);
    fireEvent.click(rowNow());
    await pass(11_500);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();

    await answerFromDevice();
    await pass(0);
    expect(await listPendingProgress()).toEqual([]);
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(server.writes).toEqual([CHECK]);
    expect(server.ticked()).toBe(false);
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it("says a tick waits when the device keeps it after the send failed but before the check is taken back", async () => {
    const server = serve(noConnection);
    await openSheet();
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(4_000);
    expect(server.writes).toEqual([CHECK]);

    await answerFromDevice();
    await pass(30_000);
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(await listPendingProgress()).toEqual([expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true })]);
  });

  it("says a tick waits when the device keeps it later than that, while the send is still out, and the send then fails", async () => {
    const out = deferred<Answer>();
    const server = serve(() => out.promise);
    await openSheet();
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(11_500);
    expect(server.writes).toEqual([CHECK]);
    expect(screen.getByText(SAVING)).toBeTruthy();

    await answerFromDevice();
    await pass(0);
    await act(async () => { out.reject(new TypeError("Failed to fetch")); await Promise.resolve(); });
    await pass(0);
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
    expect(await listPendingProgress()).toEqual([expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true })]);
  });

  it("shows the row as it stood before two quick taps when neither could be saved", async () => {
    const server = serve(noConnection);
    await openSheet();
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(300);
    fireEvent.click(rowNow());
    await pass(12_000);

    // Never left showing the first tap's check, which nothing holds.
    expect(server.writes).toEqual([CHECK, CLEAR]);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(SAVING)).toBeNull();
    await answerFromDevice();
    await pass(0);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("puts back the check made with no signal before it when the clearing tapped after it is kept only once it was called not saved", async () => {
    serve(noConnection);
    await openSheet();
    fireEvent.click(rowNow());
    await pass(100);
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
    // The device falls silent, and the check is cleared again.
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(11_500);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(rowNow().getAttribute("aria-checked")).toBe("true");

    await answerFromDevice();
    await pass(0);
    // The device holds what the sheet shows.
    expect(await listPendingProgress()).toEqual([expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true })]);
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
  });

  it("clears a tick the device keeps only after the server took a later tap on the row, so no sync undoes that tap", async () => {
    const server = serve((_write, nth) => (nth === 1 ? noConnection() : "take"));
    await openSheet();
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(1_500);
    // The device answers again, but not yet for the check; the row is cleared.
    silenceDevice("nothing");
    fireEvent.click(rowNow());
    await pass(100);
    expect(server.writes).toEqual([CHECK, CLEAR]);

    await answerFromDevice();
    await pass(0);
    expect(await listPendingProgress()).toEqual([]);
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(server.writes).toEqual([CHECK, CLEAR]);
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
  });

  it("leaves a tick the device was slow to keep for the next sheet when the sheet was closed before it was called not saved", async () => {
    const server = serve((_write, nth) => (nth === 1 ? noConnection() : "take"));
    await openSheet();
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(1_500);
    expect(server.writes).toEqual([CHECK]);
    cleanup();
    await pass(10_000);
    await answerFromDevice();
    await pass(0);
    // Nobody was told it was not saved: it is still there to send.
    expect(await listPendingProgress()).toEqual([expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true })]);

    await openAgain();
    await pass(100);
    expect(server.writes).toEqual([CHECK, CHECK]);
    expect(server.ticked()).toBe(true);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("sends a tick once, after the device has kept it, when the device is slow but answers in time", async () => {
    const server = serve();
    await openSheet();
    silenceDevice("writes");
    fireEvent.click(rowNow());
    await pass(400);
    // On the device before it is sent, as with any store that answers.
    expect(server.writes).toEqual([]);
    await answerFromDevice();
    await pass(0);
    expect(server.writes).toEqual([CHECK]);

    await pass(30_000);
    expect(server.writes).toEqual([CHECK]);
    expect(await listPendingProgress()).toEqual([]);
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });
});

// The same sheet open in two tabs of one tablet shares one queue, with one
// entry per row. Clearing an entry must clear the tick that was sent, never
// a newer one the other tab has written over it meanwhile.
describe("clearing a tick from the device never clears a newer one", () => {
  it("keeps a newer tick another tab queued for the row while this sheet's tap was on its way", async () => {
    const held = deferred<Answer>();
    const server = serve((_write, nth) => (nth === 1 ? held.promise : unavailable()));
    mount();
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    // In the other tab the row is cleared again, and that cannot be sent.
    await enqueueProgress(CONFIG_A, ROW_KEY, false, null, workOf(ELAINE));

    await act(async () => { held.resolve("take"); await Promise.resolve(); });
    await settle();
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);
  });

  it("keeps a clearing tapped while the check before it was on its way, when a sync reads the sheet meanwhile and the clearing's send fails", async () => {
    const held = deferred<Answer>();
    const server = serve((_write, nth) => (nth === 1 ? held.promise : unavailable()));
    mount();
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    // Cleared again while the check is still out: the clearing waits its turn.
    fireEvent.click(await row(true));
    await settle();
    // The sheet is shown again: a sync reads the server, which has neither yet.
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();

    await act(async () => { held.resolve("take"); await Promise.resolve(); });
    await waitFor(() => { expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }, { rowKey: ROW_KEY, checked: false }]); });
    await settle();
    // The server holds the check; the clearing could not be sent, and waits.
    expect(server.ticked()).toBe(true);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);
    expect(await screen.findByRole("status", { name: ONE_PENDING })).toBeTruthy();
  });

  it("keeps a clearing tapped while the check before it was on its way, when the sheet is opened again meanwhile and the clearing's send fails", async () => {
    const held = deferred<Answer>();
    const server = serve((_write, nth) => (nth === 1 ? held.promise : unavailable()));
    mount();
    fireEvent.click(await row(false));
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    fireEvent.click(await row(true));
    await settle();
    // To today's rooms and back: the sheet opened again reads a server that has neither yet.
    cleanup();
    mount();
    await row(false);
    await settle();

    await act(async () => { held.resolve("take"); await Promise.resolve(); });
    await waitFor(() => { expect(server.writes.slice(0, 2)).toEqual([{ rowKey: ROW_KEY, checked: true }, { rowKey: ROW_KEY, checked: false }]); });
    await settle();
    // The server holds the check; the clearing could not be sent, and waits.
    expect(server.ticked()).toBe(true);
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(await screen.findByRole("status", { name: ONE_PENDING })).toBeTruthy();
  });

  it("does not put a refused check back on the device for the check tapped after it, when both were called not saved while the device was silent", async () => {
    const server = serve(() => new Response(null, { status: 401 }));
    await openSheet();
    silenceDevice("everything");
    fireEvent.click(rowNow());
    await pass(1_500);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    // Tapped again, as asked: refused again.
    fireEvent.click(rowNow());
    await pass(1_500);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(server.writes).toHaveLength(2);
    silenceDevice("nothing");
    await answerFromDevice();
    await pass(1_500);
    expect(await listPendingProgress()).toEqual([]);
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
  });

  it.each([
    ["the device cannot keep them and there is no connection", true, () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the session has ended", false, () => Promise.resolve(new Response(null, { status: 401 }))],
  ] as const)("puts a row tapped twice back to what somebody holds, when neither tap was taken: %s", async (_why, fails, ending) => {
    const server = serve();
    failDeviceWrites(fails);
    mount();
    await row(false);
    // The shared checks cannot be read either, so nothing but the sheet itself can put the row right.
    server.endAll(ending);
    // Twice at once: the second tap is made before the first has ended.
    fireEvent.click(rowNow());
    fireEvent.click(rowNow());
    await waitFor(() => { expect(server.writes).toHaveLength(2); });
    await settle();
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    // Neither the server nor the device has the row checked.
    expect(server.ticked()).toBe(false);
    expect(await listPendingProgress()).toEqual([]);
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
  });

  it("shows a row as it stands in a sheet opened again before the device let go of a check called not saved", async () => {
    const server = serve(() => Promise.reject(new TypeError("Failed to fetch")));
    await openSheet();
    silenceDevice("everything");
    fireEvent.click(rowNow());
    await pass(11_500);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    // To today's rooms and back: the sheet opened again waits for the device's list of ticks.
    cleanup();
    mount();
    await pass(0);
    silenceDevice("nothing");
    await answerFromDevice();
    await pass(1_500);
    expect(await listPendingProgress()).toEqual([]);
    expect(server.ticked()).toBe(false);
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
  });

  it("leaves a check called not saved off when a read of the shared checks was waiting for the device that then let go of it", async () => {
    const server = serve(() => Promise.reject(new TypeError("Failed to fetch")));
    await openSheet();
    silenceDevice("everything");
    fireEvent.click(rowNow());
    await pass(11_500);
    expect(screen.getByText(NOT_SAVED)).toBeTruthy();
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    silenceDevice("nothing");
    await answerFromDevice();
    await pass(1_500);
    expect(await listPendingProgress()).toEqual([]);
    expect(server.ticked()).toBe(false);
    expect(rowNow().getAttribute("aria-checked")).toBe("false");
  });

  it.each([
    ["the session had ended", 401],
    ["the layout is gone", 404],
  ] as const)("leaves a tick refused after its sheet was left for the next sync, since nobody was told: %s", async (_why, status) => {
    const held = deferred<Answer>();
    serve(() => held.promise);
    mount();
    fireEvent.click(await row(false));
    await settle();
    cleanup();
    await act(async () => { held.resolve(new Response(null, { status })); await Promise.resolve(); });
    await settle();
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true }),
    ]);
  });

  it("keeps a newer tick another tab queued while this sheet's replay of the older one was on its way, and sends it next", async () => {
    // Ticked on an earlier visit, with no signal.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    const held = deferred<Answer>();
    const server = serve((_write, nth) => (nth === 1 ? held.promise : "take"));
    mount();
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    // The other tab's sheet had the row open but for the check that waits.
    await enqueueProgress(CONFIG_A, ROW_KEY, false, null, workOf(ELAINE), {}, true);

    await act(async () => { held.resolve("take"); await Promise.resolve(); });
    await settle();
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: false }),
    ]);

    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }, { rowKey: ROW_KEY, checked: false }]); });
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(server.ticked()).toBe(false);
  });
});

// A request can hang for minutes on a hall's connection. The ticks behind it
// wait for nobody, and used to wait for it all the same.
describe("a tick whose send hangs does not hold up the ticks behind it", () => {
  const other = { rowKey: OTHER_ROW_KEY, checked: true };

  it("sends the ones behind it, and settles the slow one by its own answer", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    await enqueueProgress(CONFIG_A, OTHER_ROW_KEY, true, null, workOf(ELAINE));
    const hung = deferred<Answer>();
    const server = serve((write) => (write.rowKey === ROW_KEY ? hung.promise : "take"));
    runWaitsByHand();
    await openAgain();
    for (let tries = 0; tries < 50 && server.writes.length === 0; tries += 1) await pass(0);
    expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }]);

    await pass(10_500);
    expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }, other]);
    expect(server.ticked(OTHER_ROW_KEY)).toBe(true);
    expect((await listPendingProgress()).map((op) => op.rowKey)).toEqual([ROW_KEY]);
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();

    await act(async () => { hung.resolve("take"); await Promise.resolve(); });
    await pass(0);
    expect(server.ticked()).toBe(true);
    expect(await listPendingProgress()).toEqual([]);
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(rowNow().getAttribute("aria-checked")).toBe("true");
    // Each was sent once.
    expect(server.writes).toHaveLength(2);
  });

  it("sends a tick nobody is writing before one a hung tap still holds, though the sheet was closed and opened again", async () => {
    const hung = deferred<Answer>();
    const server = serve((write) => (write.rowKey === ROW_KEY ? hung.promise : "take"));
    await openSheet();
    fireEvent.click(rowNow());
    await pass(0);
    expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }]);
    // Another tab of this device leaves a tick of another row, and the connection comes back.
    await enqueueProgress(CONFIG_A, OTHER_ROW_KEY, true, null, workOf(ELAINE));
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(0);
    expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }, other]);
    expect(server.ticked(OTHER_ROW_KEY)).toBe(true);

    // The sheet opened afresh finds the hung tap waiting on the device, its row still held by the send on its
    // way: a third row's tick is sent at once, not once that has been waited for.
    cleanup();
    await enqueueProgress(CONFIG_A, "a row further down", true, null, workOf(ELAINE));
    await openAgain();
    for (let tries = 0; tries < 20 && server.writes.length < 3; tries += 1) await pass(0);
    expect(server.writes.slice(2)).toEqual([{ rowKey: "a row further down", checked: true }]);
  });

  it("gives up a reading of the server that hangs before the ticks are sent, keeps them, and sends them at the next sync", async () => {
    const hung = deferred<"give">();
    let hangs = false;
    const server = serve(undefined, () => (hangs ? hung.promise : "give"));
    await openSheet();
    // Another tab of this device leaves a tick; the reading that says what still differs is asked for and never answered.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    hangs = true;
    act(() => { window.dispatchEvent(new Event("online")); });
    await pass(9_000);
    expect(server.writes).toEqual([]);

    await pass(1_500);
    expect((await listPendingProgress()).map((op) => op.rowKey)).toEqual([ROW_KEY]);
    expect(screen.getByRole("status", { name: ONE_PENDING })).toBeTruthy();
    hangs = false;
    act(() => { window.dispatchEvent(new Event("online")); });
    for (let tries = 0; tries < 20 && server.writes.length === 0; tries += 1) await pass(0);
    expect(server.writes).toEqual([{ rowKey: ROW_KEY, checked: true }]);
    expect(await listPendingProgress()).toEqual([]);
  });
});

// The owner's rule (5 December 2026): nothing a person did is discarded
// without their press. A queued tick the server refuses for good used to be
// cleared from the device without a word.
describe("a tick the server refuses for good is named, never dropped", () => {
  const LINE = "The check on “Round table” was not accepted";
  const SENTENCE = "The check on “Round table” was not accepted by the server. It is not saved, and stays on this device until it is discarded.";
  const gone = (): Response => new Response(null, { status: 404 });

  it("names the tick in one line with Copy and Discard, takes it off the sheet, and keeps it until Discard is pressed", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    serve(gone);
    mount();

    const line = await screen.findByRole("group", { name: LINE });
    expect(within(line).getByText(SENTENCE)).toBeTruthy();
    expect(within(line).getByRole("button", { name: `Copy: The check on “Round table”` })).toBeTruthy();
    expect(within(line).getByRole("button", { name: `Discard: The check on “Round table”` })).toBeTruthy();
    // It no longer stands on the sheet as if it were saved, nor waits to be sent.
    expect((await row(false)).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("status", { name: ONE_PENDING })).toBeNull();
    expect(await listPendingProgress()).toEqual([]);

    // The sheet is closed and opened again: the line is still there.
    cleanup();
    serve();
    mount();
    const again = await screen.findByRole("group", { name: LINE });
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);

    fireEvent.click(within(again).getByRole("button", { name: /^Discard/u }));
    await waitFor(() => { expect(screen.queryByRole("group", { name: LINE })).toBeNull(); });
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
  });

  it("copies the tick's words, and shows them where the device cannot copy", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    serve(gone);
    const writeText = vi.fn().mockResolvedValue(undefined);
    giveClipboard({ writeText });
    mount();
    const line = await screen.findByRole("group", { name: LINE });
    fireEvent.click(within(line).getByRole("button", { name: /^Copy/u }));
    expect(await within(line).findByText("Copied.")).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith("First dinner: Round table, checked");

    giveClipboard(undefined);
    fireEvent.click(within(line).getByRole("button", { name: /^Copy/u }));
    expect(await within(line).findByText("Could not copy. It reads: First dinner: Round table, checked")).toBeTruthy();
    // Copying discards nothing.
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
  });

  it("names a refused clearing of a check as one", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, false, null, workOf(ELAINE), { against: SET_AT });
    const server = serve(gone);
    // The row is ticked on the server, so the queued clearing is sent.
    server.set(ROW_KEY, true);
    mount();
    expect(await screen.findByRole("group", { name: "Clearing the check on “Round table” was not accepted" })).toBeTruthy();
  });

  it("names the ticks of a layout that is gone, on its own sheet that cannot load, instead of skipping them at every sync", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null, workOf(ELAINE));
    // The layout was deleted: the server finds no such configuration for any read.
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(
      JSON.stringify({ error: "Configuration not found", code: "NOT_FOUND" }), { status: 404 },
    ))));
    mount();

    const line = await screen.findByRole("group", { name: LINE });
    expect(within(line).getByRole("button", { name: /^Copy/u })).toBeTruthy();
    expect(within(line).getByRole("button", { name: /^Discard/u })).toBeTruthy();
    await waitFor(async () => { expect(await listPendingProgress()).toEqual([]); });
    expect(await deviceStoreRows(REFUSED_STORE)).toHaveLength(1);
  });

  it("sends nothing of a tick while somebody else is signed in, and names its refusal once the one who made it is back", async () => {
    let answer: () => Answer = unavailable;
    const server = serve(() => answer());
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    // The tablet goes to Graham: what the server would say to him is not asked.
    signIn(GRAHAM);
    answer = gone;
    const writesBefore = server.writes.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await settle();
    expect(server.writes).toHaveLength(writesBefore);
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true, authorUserId: ELAINE.id }),
    ]);
    expect(screen.queryByRole("group", { name: LINE })).toBeNull();

    // Elaine is back: it goes, and the refusal is the server's answer to it.
    signIn(ELAINE);
    expect(await screen.findByRole("group", { name: LINE })).toBeTruthy();
    expect(server.writes).toHaveLength(writesBefore + 1);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("keeps a tick whose refusal comes once somebody else has signed in, and says nothing of it to them", async () => {
    const refusal = deferred<Answer>();
    let answer: () => Answer | Promise<Answer> = unavailable;
    const server = serve(() => answer());
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });

    // Sent under Elaine, who made it; Graham signs in while it is still out.
    answer = () => refusal.promise;
    const writesBefore = server.writes.length;
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(server.writes.length).toBeGreaterThan(writesBefore); });
    signIn(GRAHAM);
    await act(async () => { refusal.resolve(gone()); await Promise.resolve(); });
    await settle();
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true, authorUserId: ELAINE.id }),
    ]);
    expect(screen.queryByRole("group", { name: LINE })).toBeNull();
    expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);

    // It is asked again, and named, once she is back.
    answer = gone;
    signIn(ELAINE);
    expect(await screen.findByRole("group", { name: LINE })).toBeTruthy();
  });
});

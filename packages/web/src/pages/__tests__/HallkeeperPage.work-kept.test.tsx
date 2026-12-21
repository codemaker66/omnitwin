import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { getAuthToken } from "../../api/client.js";
import { enqueueProgress, listPendingProgress } from "../../lib/progress-sync-queue.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { deviceStoreRows, emptyDeviceStores, failDeviceWrites, setDeviceKeepsWork } from "../../test/device-store.js";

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
    generatedAt: "2026-09-07T08:00:00.000Z",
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

/** The API, as far as one sheet's ticks go. A write the server takes sets the
 *  row and answers 200; `onWrite` may answer otherwise for the nth write. */
function serve(onWrite?: (write: Write, nth: number) => Answer | Promise<Answer>): VenueServer {
  const ticks = new Set<string>();
  const writes: Write[] = [];
  const json = (data: unknown): Response => new Response(JSON.stringify({ data }), { status: 200 });
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith("/v2")) return json(sheet(CONFIG_A));
    if (!url.endsWith("/progress")) throw new Error(`Unexpected request: ${url}`);
    if (init?.method === "PATCH") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as Write;
      const write: Write = { rowKey: body.rowKey, checked: body.checked };
      writes.push(write);
      const answer = await (onWrite?.(write, writes.length) ?? "take");
      if (answer !== "take") return answer;
      if (write.checked) ticks.add(write.rowKey);
      else ticks.delete(write.rowKey);
      return json({ configId: CONFIG_A, eventId: null, rowKey: write.rowKey, checked: write.checked });
    }
    const checked: Record<string, string> = {};
    for (const rowKey of ticks) checked[rowKey] = "2026-09-07T08:00:00.000Z";
    return json({ configId: CONFIG_A, eventId: null, linkedEvents: 0, checked });
  }));
  return {
    writes,
    ticked: (rowKey = ROW_KEY) => ticks.has(rowKey),
    set: (rowKey, checked) => {
      if (checked) ticks.add(rowKey);
      else ticks.delete(rowKey);
    },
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

afterEach(async () => {
  cleanup();
  for (const fail of leftOut.splice(0)) fail(new TypeError("Failed to fetch"));
  await new Promise((resolve) => { setTimeout(resolve, 40); });
  vi.useRealTimers();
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
    // The check cannot be sent and waits; the clearing tapped after it is refused.
    const server = serve((_write, nth) => (nth === 1 ? unavailable() : new Response(null, { status: 404 })));
    mount();
    fireEvent.click(await row(false));
    await screen.findByRole("status", { name: ONE_PENDING });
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
    expect(server.ticked()).toBe(false);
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
    await enqueueProgress(CONFIG_A, ROW_KEY, false, null);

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

  it("keeps a newer tick another tab queued while this sheet's replay of the older one was on its way, and sends it next", async () => {
    // Ticked on an earlier visit, with no signal.
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null);
    const held = deferred<Answer>();
    const server = serve((_write, nth) => (nth === 1 ? held.promise : "take"));
    mount();
    await waitFor(() => { expect(server.writes).toHaveLength(1); });
    await enqueueProgress(CONFIG_A, ROW_KEY, false, null);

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

// The owner's rule (5 December 2026): nothing a person did is discarded
// without their press. A queued tick the server refuses for good used to be
// cleared from the device without a word.
describe("a tick the server refuses for good is named, never dropped", () => {
  const LINE = "The check on “Round table” was not accepted";
  const SENTENCE = "The check on “Round table” was not accepted by the server. It is not saved, and stays on this device until it is discarded.";
  const gone = (): Response => new Response(null, { status: 404 });

  function person(id: string): void {
    useAuthStore.setState({
      user: { id, email: `${id}@hall.test`, role: "hallkeeper", platformRole: "none", venueId: "venue-1", name: id },
      isAuthenticated: true, isLoading: false,
    });
  }

  it("names the tick in one line with Copy and Discard, takes it off the sheet, and keeps it until Discard is pressed", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null);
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
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null);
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
    await enqueueProgress(CONFIG_A, ROW_KEY, false, null);
    const server = serve(gone);
    // The row is ticked on the server, so the queued clearing is sent.
    server.set(ROW_KEY, true);
    mount();
    expect(await screen.findByRole("group", { name: "Clearing the check on “Round table” was not accepted" })).toBeTruthy();
  });

  it("names the ticks of a layout that is gone, on its own sheet that cannot load, instead of skipping them at every sync", async () => {
    await enqueueProgress(CONFIG_A, ROW_KEY, true, null);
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

  it("keeps a tick the server refuses for good for someone who did not make it, and names it once its author is signed in", async () => {
    person("first-hallkeeper");
    try {
      let answer: () => Answer = unavailable;
      const server = serve(() => answer());
      mount();
      fireEvent.click(await row(false));
      await screen.findByRole("status", { name: ONE_PENDING });

      // The tablet goes to someone the server does not show this layout to.
      person("second-hallkeeper");
      answer = gone;
      const writesBefore = server.writes.length;
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(server.writes.length).toBeGreaterThan(writesBefore); });
      await settle();
      expect(await listPendingProgress()).toEqual([
        expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true, authorUserId: "first-hallkeeper" }),
      ]);
      expect(screen.queryByRole("group", { name: LINE })).toBeNull();

      // Its author is back: the refusal is now the server's answer to the tick.
      person("first-hallkeeper");
      act(() => { window.dispatchEvent(new Event("online")); });
      expect(await screen.findByRole("group", { name: LINE })).toBeTruthy();
      expect(await listPendingProgress()).toEqual([]);
    } finally {
      useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
    }
  });

  it("keeps a tick sent under someone else when its author signs back in before the refusal arrives", async () => {
    person("first-hallkeeper");
    try {
      const refusal = deferred<Answer>();
      let answer: () => Answer | Promise<Answer> = unavailable;
      const server = serve(() => answer());
      mount();
      fireEvent.click(await row(false));
      await screen.findByRole("status", { name: ONE_PENDING });

      // Sent under the next person, who may not see the layout; its author
      // signs back in while that request is still out.
      person("second-hallkeeper");
      answer = () => refusal.promise;
      const writesBefore = server.writes.length;
      act(() => { window.dispatchEvent(new Event("online")); });
      await waitFor(() => { expect(server.writes.length).toBeGreaterThan(writesBefore); });
      person("first-hallkeeper");
      await act(async () => { refusal.resolve(gone()); await Promise.resolve(); });
      await settle();

      // The refusal was about the person it went under: the tick still waits.
      expect(await listPendingProgress()).toEqual([
        expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true, authorUserId: "first-hallkeeper" }),
      ]);
      expect(screen.queryByRole("group", { name: LINE })).toBeNull();
      expect(await deviceStoreRows(REFUSED_STORE)).toEqual([]);
    } finally {
      useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: true });
    }
  });
});

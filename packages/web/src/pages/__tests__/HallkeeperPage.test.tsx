import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { HallkeeperSheetV2Schema, type HallkeeperSheetV2 } from "@omnitwin/types";
import { HallkeeperPage } from "../HallkeeperPage.js";
import { getAuthToken } from "../../api/client.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { ELAINE, signIn, workOf } from "../../test/floor-people.js";
import {
  ackProgress,
  listPendingProgress,
  type QueuedProgressOp,
} from "../../lib/progress-sync-queue.js";

// A tap that cannot reach the server is queued only where the device keeps
// it; happy-dom has no IndexedDB, so the page is given a stand-in that does.
vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
vi.mock("../../api/client.js", () => ({ getAuthToken: vi.fn().mockResolvedValue(null) }));
vi.mock("../../components/hallkeeper/HallkeeperStatusBanner.js", () => ({
  HallkeeperStatusBanner: () => null,
}));
vi.mock("../../components/hallkeeper/useHallkeeperContext.js", () => ({
  useHallkeeperContext: () => ({ status: "idle", context: null, error: null, retry: vi.fn() }),
}));
vi.mock("../../lib/progress-sync-queue.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/progress-sync-queue.js")>();
  const ackProgress = vi.fn<(configId: string, rowKey: string, eventId: string | null) => Promise<void>>().mockResolvedValue(undefined);
  const listPendingProgress = vi.fn<() => Promise<readonly QueuedProgressOp[]>>().mockResolvedValue([]);
  return {
    ...actual,
    listPendingProgress,
    // Whether a tick still waits is answered from the same queue of each case's own.
    isStillQueued: async (op: QueuedProgressOp) => (await listPendingProgress()).some((now) => actual.isSameQueuedTick(now, op)),
    ackProgress,
    // The sheet clears a tick only while its row still holds it. These cases
    // keep their own queue, by key, so here a tick is cleared by its key.
    ackProgressIf: vi.fn((op: QueuedProgressOp) => ackProgress(op.configId, op.rowKey, op.eventId ?? null).then(() => true)),
  };
});

const CONFIG_A = "00000000-0000-4000-8000-000000000001";
const CONFIG_B = "00000000-0000-4000-8000-000000000002";
const ROW_KEY = "furniture|Centre|Round table|0";
const checkedAt = "2026-09-07T08:00:00.000Z";
/** Tapped a moment ago by the person signed in: what a sync sends. */
const justQueued = (): Pick<QueuedProgressOp, "queuedAt" | "authorUserId" | "authorName" | "venueId"> =>
  ({ queuedAt: new Date().toISOString(), ...workOf(ELAINE) });

beforeEach(() => {
  signIn(ELAINE);
  vi.mocked(listPendingProgress).mockReset().mockResolvedValue([]);
  vi.mocked(ackProgress).mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  signIn(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  // What a device remembers of the scopes its sheets showed does not carry into the next case.
  window.localStorage.clear();
});

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void; readonly reject: (reason: Error) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  let rejectPromise: (reason: Error) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve, reject) => { resolvePromise = resolve; rejectPromise = reject; });
  return { promise, resolve: resolvePromise, reject: rejectPromise };
}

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
    }] }] }],
    totals: { entries: [], totalRows: 1, totalItems: 1 },
    diagramUrl: null,
    floorPlan: null,
    webViewUrl: `https://example.test/hallkeeper/${configId}`,
    generatedAt: checkedAt,
    approval: null,
  });
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify({ data }), { status: 200 });
}

function requestUrl(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

function mount(): void {
  render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}`]}>
    <Link to={`/hallkeeper/${CONFIG_A}`}>Open first sheet</Link>
    <Link to={`/hallkeeper/${CONFIG_B}`}>Open second sheet</Link>
    <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
  </MemoryRouter>);
}

const APPROVED_UNAVAILABLE = "The approved setup sheet is unavailable.";

function unavailableSnapshot(): Response {
  return new Response(JSON.stringify({ code: "APPROVED_SNAPSHOT_UNAVAILABLE", error: "Internal detail must not be displayed" }), {
    status: 503, headers: { "Content-Type": "application/json" },
  });
}

describe("HallkeeperPage's name on the tab", () => {
  it("is its own from the start, then with the venue's, never the event's (titles stay in a shared browser's history), and goes with the sheet", async () => {
    document.title = "The Day Board · Test venue — Venviewer";
    const loading = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> =>
      requestUrl(input).endsWith("/v2") ? loading.promise : Promise.resolve(jsonResponse({ checked: {} }))));
    mount();
    expect(document.title).toBe("Hallkeeper sheet — Venviewer");
    await act(async () => { loading.resolve(jsonResponse(sheet(CONFIG_A, "Ailsa and Rory's wedding"))); await loading.promise; });
    await screen.findByText("Ailsa and Rory's wedding", { exact: true, selector: "p" });
    expect(document.title).toBe("Hallkeeper sheet · Test venue — Venviewer");
    cleanup();
    expect(document.title).toBe("Venviewer");
  });
});

// A line can go dead without a word, and this page asks the API by itself: api/reading-limit.ts ends its questions too (T-1080).
describe("HallkeeperPage, when no answer comes", () => {
  const WORDS = "The sheet could not be opened just now.";
  const HINT = "Your link may be fine. Try again in a moment.";
  /** The tiny question of api/reading-limit.ts, by which the browser finds out that a line is dead. */
  const isLook = (input: string | URL | Request): boolean => requestUrl(input).endsWith("/health/live");
  const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
  /** A request on a line that has gone dead: it ends only when it is stopped. */
  const silence = (init: RequestInit | undefined): Promise<Response> => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => { reject(init.signal?.reason as Error); });
  });
  const noChecks = (): Promise<Response> => Promise.resolve(jsonResponse({ checked: {} }));

  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(getAuthToken).mockReset().mockResolvedValue(null);
  });

  it("says so after 35 seconds, stops asking, and opens the sheet at the next try", async () => {
    let dead = true;
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (dead) return silence(init);
      return requestUrl(input).endsWith("/v2") ? Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner"))) : noChecks();
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await pass(34_900);
    expect(screen.getByText("Loading sheet…")).toBeTruthy();
    await pass(1_100);
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(fetchMock.mock.calls.filter(([input]) => !isLook(input)).map(([input, init]) => [requestUrl(input).split("/").at(-1), init?.signal?.aborted]))
      .toEqual([["v2", true], ["progress", true]]);

    dead = false;
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(screen.getByText("Loading sheet…")).toBeTruthy();
    await pass(100);
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const cutShort = (): Response => new Response(new ReadableStream<Uint8Array>({
    start: (line) => {
      line.enqueue(new TextEncoder().encode('{"data":{"con'));
      line.error(new TypeError("network error"));
    },
  }));
  it.each<[string, () => Promise<Response>]>([
    ["there is no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the answer breaks off", () => Promise.resolve(cutShort())],
    ["the answer ends too soon", () => Promise.resolve(new Response('{"data":{"con'))],
  ])("says the same, and nothing in a browser's own words, when %s", async (_when, answer) => {
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => (requestUrl(input).endsWith("/v2") ? answer() : noChecks())));
    mount();
    await pass(100);
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
    expect(screen.getByText(HINT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
  });

  it("has the line looked at after eleven seconds, and opens by itself when the browser has found a new one", async () => {
    // Ten seconds after such a question the browser asks everything on a dead line again.
    const unanswered: (() => void)[] = [];
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => new Promise((resolve) => {
      if (isLook(input)) { setTimeout(() => { for (const again of unanswered.splice(0)) again(); }, 10_000); return; }
      unanswered.push(() => { resolve(jsonResponse(requestUrl(input).endsWith("/v2") ? sheet(CONFIG_A, "First dinner") : { checked: {} })); });
    })));
    mount();
    await pass(20_900);
    expect(screen.getByText("Loading sheet…")).toBeTruthy();
    await pass(200);
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not wait for good for a sign-in that never answers", async () => {
    vi.mocked(getAuthToken).mockReturnValue(new Promise(() => undefined));
    const fetchMock = vi.fn<(input: string | URL | Request) => Promise<Response>>(() => noChecks());
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await pass(35_100);
    expect(screen.getByRole("alert").textContent).toBe(WORDS);
    expect(fetchMock.mock.calls.filter(([input]) => !isLook(input))).toEqual([]);
  });

  const LINK = "Check that the handoff link is current, then try again.";
  it.each([
    ["the API was asked without a sign-in (401)", () => new Response(null, { status: 401 }), "We could not check your sign-in.", "Try again in a moment. If it says this again, sign in, and this sheet opens."],
    ["too much was asked at once (429)", () => new Response(null, { status: 429 }), WORDS, HINT],
    ["the server has a fault of its own (500)", () => new Response('{"error":"relation does not exist"}', { status: 500 }), WORDS, HINT],
    ["something in front of it answers (502)", () => new Response("<html>Bad gateway</html>", { status: 502 }), WORDS, HINT],
    ["the question is refused (400)", () => new Response('{"error":"Invalid uuid"}', { status: 400 }), "The sheet could not be opened.", LINK],
    ["the answer is no sheet", () => jsonResponse({ config: { id: CONFIG_A } }), "This sheet could not be read.", "Reload the page. If it says this again, tell the event manager."],
    ["the answer is another layout's sheet", () => jsonResponse(sheet(CONFIG_B, "Second dinner")), "The returned sheet does not match this layout. Reload the current handoff link.", LINK],
  ])("says in words what it means, and what to do, when %s", async (_when, answer, words, whatToDo) => {
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => (requestUrl(input).endsWith("/v2") ? Promise.resolve(answer()) : noChecks())));
    mount();
    await pass(100);
    expect(screen.getByRole("alert").textContent).toBe(words);
    expect(screen.getByText(whatToDo)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
  });

  // The client gives no token when the sign-in service cannot be reached, whatever that service says (api/client.ts).
  it("without a sign-in to show, offers the way to one and back to this sheet", async () => {
    vi.mocked(getAuthToken).mockResolvedValue(null);
    const asked = vi.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(new Response(null, { status: 401 })));
    vi.stubGlobal("fetch", asked);
    const here = `/hallkeeper/${CONFIG_A}?eventId=00000000-0000-4000-8000-0000000000e1`;
    render(<MemoryRouter initialEntries={[here]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);
    await pass(100);
    expect(asked.mock.calls[0]?.[1]?.headers).toEqual({});
    expect(screen.getByRole("alert").textContent).toBe("We could not check your sign-in.");
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe(`/login?${new URLSearchParams({ returnTo: here }).toString()}`);
  });

  it("shows the sheet and says that the checks are missing, when only they never come", async () => {
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => (
      requestUrl(input).endsWith("/v2") ? Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner"))) : silence(init))));
    mount();
    await pass(36_000);
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("Shared checks could not be loaded.");
  });

  it("never cuts off a sheet that still comes, however slowly", async () => {
    const whole = new TextEncoder().encode(JSON.stringify({ data: sheet(CONFIG_A, "First dinner") }));
    let line: ReadableStreamDefaultController<Uint8Array> | undefined;
    const body = new ReadableStream<Uint8Array>({ start: (controller) => { line = controller; } });
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => (
      requestUrl(input).endsWith("/v2") ? Promise.resolve(new Response(body)) : noChecks())));
    mount();
    for (const piece of [whole.slice(0, 40), whole.slice(40, 200), whole.slice(200)]) {
      await pass(30_000);
      expect(screen.getByText("Loading sheet…")).toBeTruthy();
      line?.enqueue(piece);
    }
    line?.close();
    await pass(100);
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
  });
});

describe("HallkeeperPage approved snapshot failures", () => {
  it("offers no Try Again on a sheet the reader may not see, only the way out", async () => {
    vi.stubGlobal("fetch", vi.fn((): Promise<Response> => Promise.resolve(new Response(null, { status: 403 }))));
    mount();
    expect((await screen.findByRole("alert")).textContent).toBe("You don't have permission to view this event's sheet.");
    expect(screen.getByText("Ask the event manager to share this sheet or open it with a hallkeeper-approved account.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    expect(screen.getByRole("link", { name: "Today's rooms" })).toBeTruthy();
  });

  it("explains an unavailable approved sheet and retries with activity before showing recovered contents", async () => {
    const retry = deferred<Response>();
    let loads = 0;
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      if (requestUrl(input).endsWith("/v2")) return ++loads === 1 ? Promise.resolve(unavailableSnapshot()) : retry.promise;
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
    mount();
    expect((await screen.findByRole("alert")).textContent).toBe(APPROVED_UNAVAILABLE);
    expect(screen.getByText("Contact venue staff before using a replacement. You can try again once the approved sheet is available.")).toBeTruthy();
    expect(screen.queryByText(/Internal detail/u)).toBeNull();
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(screen.getByText("Loading sheet…")).toBeTruthy();
    expect(document.querySelector("[data-activity-indicator]")).not.toBeNull();
    await act(async () => { retry.resolve(jsonResponse(sheet(CONFIG_A, "Recovered dinner"))); await retry.promise; });
    await screen.findByText("Recovered dinner", { exact: true, selector: "p" });
    expect(screen.getByRole("button", { name: "Print" })).toBeTruthy();
    // The sheet stands first, and its shared checks are read after it.
    await waitFor(() => { expect(document.querySelector("[data-activity-indicator]")).toBeNull(); });
  });

  it("removes stale approved contents and Print when the PDF reports a missing approved snapshot", async () => {
    const pdf = deferred<Response>();
    const approved = { ...sheet(CONFIG_A, "Approved dinner"), approval: { version: 2, approvedAt: checkedAt, approverName: "Venue manager" } };
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/sheet?")) return pdf.promise;
      if (url.endsWith("/v2")) return Promise.resolve(jsonResponse(approved));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    mount();
    await screen.findByText("Approved dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(screen.getByText("Preparing PDF…")).toBeTruthy();
    const preparing = screen.getByRole("button", { name: "Preparing PDF…" });
    expect(preparing.hasAttribute("disabled")).toBe(true);
    expect(preparing.getAttribute("aria-busy")).toBe("true");
    expect(preparing.querySelector("[data-activity-indicator]")).not.toBeNull();
    await act(async () => { pdf.resolve(unavailableSnapshot()); await pdf.promise; });
    expect((await screen.findByRole("alert")).textContent).toBe(APPROVED_UNAVAILABLE);
    expect(screen.queryByRole("button", { name: "Print" })).toBeNull();
    expect(screen.queryByText("Approved dinner", { exact: true, selector: "p" })).toBeNull();
    expect(screen.queryByText(/Approved v2/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
    expect(document.querySelector("[data-activity-indicator]")).toBeNull();
    expect(download).not.toHaveBeenCalled();
  });

  it("does not save a successful JSON response as a PDF", async () => {
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/sheet?")) return Promise.resolve(new Response("{}", { headers: { "Content-Type": "application/json" } }));
      if (url.endsWith("/v2")) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Current dinner")));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
    mount();
    await screen.findByText("Current dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect((await screen.findByRole("alert")).textContent).toContain("PDF could not be downloaded");
    expect(download).not.toHaveBeenCalled();
    expect(screen.queryByText("PDF download started.")).toBeNull();
    expect(screen.getByRole("button", { name: "Download PDF" }).hasAttribute("disabled")).toBe(false);
  });

  // A visitor's plan is read and saved over by whoever holds its id, and a
  // downloaded file is forwarded: its name never carries the layout's id.
  // It carries the layout's own name, so four rooms' files can be told apart.
  /** Opens the sheet of a layout with this name and downloads its PDF: the names it was saved under. */
  async function downloadedNames(layoutName: string): Promise<readonly string[]> {
    const names: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/sheet?")) return Promise.resolve(new Response("%PDF-1.7 fixture", { headers: { "Content-Type": "application/pdf" } }));
      if (url.endsWith("/v2")) return Promise.resolve(jsonResponse(sheet(CONFIG_A, layoutName)));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Download PDF" }));
    await screen.findByText("PDF download started.");
    cleanup();
    return names;
  }

  it("names the downloaded PDF after its layout, never by the layout's id", async () => {
    const names = await downloadedNames("Current dinner");
    expect(names).toEqual(["hallkeeper-sheet-Current-dinner.pdf"]);
    for (const name of names) expect(name).not.toContain(CONFIG_A);
  });

  it("writes the layout's name as the server does, with nothing left over before .pdf", async () => {
    expect(await downloadedNames("Banquet 120")).toEqual(["hallkeeper-sheet-Banquet-120.pdf"]);
    expect(await downloadedNames("O'Neill & Shaw / top_table  (v2)")).toEqual(["hallkeeper-sheet-ONeill-Shaw-top_table-v2.pdf"]);
    expect(await downloadedNames("Winter dinner – 冬")).toEqual(["hallkeeper-sheet-Winter-dinner.pdf"]);
  });

  it("falls back to a plain name when the layout's name leaves nothing to write", async () => {
    expect(await downloadedNames("冬の晩餐会 大広間")).toEqual(["hallkeeper-sheet.pdf"]);
    expect(await downloadedNames("*** — ???")).toEqual(["hallkeeper-sheet.pdf"]);
  });

  it("ignores an old PDF integrity failure after navigating A to B to A without retiring the new download", async () => {
    const oldPdf = deferred<Response>();
    const newPdf = deferred<Response>();
    let downloads = 0;
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/sheet?")) return ++downloads === 1 ? oldPdf.promise : newPdf.promise;
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith(`/${CONFIG_B}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Second dinner")));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
    mount();
    await screen.findByText("First dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    await waitFor(() => { expect(downloads).toBe(1); });
    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    expect(screen.getByRole("button", { name: "Download PDF" }).hasAttribute("disabled")).toBe(false);
    fireEvent.click(screen.getByRole("link", { name: "Open first sheet" }));
    await screen.findByText("First dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    await waitFor(() => { expect(downloads).toBe(2); });
    await act(async () => { oldPdf.resolve(unavailableSnapshot()); await oldPdf.promise; });
    expect(screen.getByText("Preparing PDF…")).toBeTruthy();
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    await act(async () => { newPdf.resolve(new Response("%PDF-1.7 fixture", { headers: { "Content-Type": "application/pdf" } })); await newPdf.promise; });
    await screen.findByText("PDF download started.");
    expect(download).toHaveBeenCalledOnce();
  });

  it("does not download a PDF whose response finishes after unmount", async () => {
    const pending = deferred<Response>();
    const download = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      if (requestUrl(input).includes("/sheet?")) return pending.promise;
      if (requestUrl(input).endsWith("/v2")) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Leaving dinner")));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
    mount();
    await screen.findByText("Leaving dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    cleanup();
    await act(async () => { pending.resolve(new Response("%PDF-1.7 fixture", { headers: { "Content-Type": "application/pdf" } })); await pending.promise; });
    expect(download).not.toHaveBeenCalled();
  });
});

describe("HallkeeperPage request and offline queue isolation", () => {
  it("rejects a malformed sheet before exposing checklist controls or making check writes", async () => {
    const malformed = {
      ...sheet(CONFIG_A, "Malformed dinner"),
      phases: [{ phase: "furniture", zones: [{ zone: "Centre", rows: [{
        key: ROW_KEY, name: "Round table", category: "table", qty: "twelve",
        afterDepth: 0, isAccessory: false, notes: "",
      }] }] }],
    };
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      expect(init?.method ?? "GET").toBe("GET");
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(malformed));
      if (url.endsWith(`/${CONFIG_A}/progress`)) return Promise.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();

    await screen.findByRole("alert");
    expect(screen.queryByRole("checkbox", { name: /Round table/u })).toBeNull();
    expect(screen.queryByText("Malformed dinner", { exact: true, selector: "p" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeTruthy();
    await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(2); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  });

  it("rejects a valid sheet for a different configuration without making check writes", async () => {
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      expect(init?.method ?? "GET").toBe("GET");
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Wrong-room dinner")));
      if (url.endsWith(`/${CONFIG_A}/progress`)) return Promise.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();

    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("returned sheet does not match this layout");
    expect(screen.queryByRole("checkbox", { name: /Round table/u })).toBeNull();
    expect(screen.queryByText("Wrong-room dinner", { exact: true, selector: "p" })).toBeNull();
    await waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(2); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  });

  // One after the other they kept a phone waiting a fifth of a second longer (T-1080).
  it("asks for the shared checks while the sheet is still on its way, and shows the sheet with them on it", async () => {
    const theSheet = deferred<Response>();
    const checksAsked = vi.fn();
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith("/v2")) return theSheet.promise;
      if (url.endsWith("/progress")) {
        checksAsked();
        return Promise.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
      }
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    await waitFor(() => { expect(checksAsked).toHaveBeenCalledOnce(); });
    expect(screen.getByText("Loading sheet…")).toBeTruthy();

    await act(async () => { theSheet.resolve(jsonResponse(sheet(CONFIG_A, "First dinner"))); await theSheet.promise; });
    expect((await screen.findByRole("checkbox", { name: /Round table/u })).getAttribute("aria-checked")).toBe("true");
    expect(checksAsked).toHaveBeenCalledOnce();
  });

  it("says why a sheet was refused, whatever became of the checks asked for beside it", async () => {
    const theSheet = deferred<Response>();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => (
        requestUrl(input).endsWith("/v2") ? theSheet.promise : Promise.reject(new TypeError("Load failed")))));
      mount();
      // The checks have failed by the time the sheet is refused.
      await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
      await act(async () => { theSheet.resolve(new Response(null, { status: 403 })); await theSheet.promise; });
      expect((await screen.findByRole("alert")).textContent).toBe("You don't have permission to view this event's sheet.");
      expect(screen.queryByText(/Shared checks/u)).toBeNull();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("keeps activity through overlapping check writes until success and rejection settle", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    let writes = 0;
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith("/v2")) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith("/progress") && init?.method === "PATCH") {
        writes += 1;
        return writes === 1 ? first.promise : second.promise;
      }
      if (url.endsWith("/progress")) return Promise.resolve(jsonResponse({ checked: {} }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    const checkbox = await screen.findByRole("checkbox", { name: /Round table/u });
    fireEvent.click(checkbox);
    fireEvent.click(checkbox);
    // One row's writes go out in turn (audit hallkeeper-web-1): the second
    // tap is already being saved, and is sent once the first has its answer.
    await waitFor(() => { expect(writes).toBe(1); });
    expect(screen.getByText("Saving shared checks…").closest("[role='status']")?.querySelector("[data-activity-indicator]")).not.toBeNull();
    await act(async () => { first.resolve(jsonResponse({})); await first.promise; });
    expect(screen.getByText("Saving shared checks…")).toBeTruthy();
    await waitFor(() => { expect(writes).toBe(2); });
    expect(screen.getByText("Saving shared checks…")).toBeTruthy();
    await act(async () => { second.resolve(new Response(null, { status: 403 })); await second.promise; });
    await waitFor(() => { expect(screen.queryByText("Saving shared checks…")).toBeNull(); });
    expect(screen.getByText(/previous check has been restored/u)).toBeTruthy();
  });

  it("shows only the current sheet's writes and ignores the old sheet's completion", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith(`/${CONFIG_B}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Second dinner")));
      if (url.endsWith("/progress") && init?.method === "PATCH") return url.includes(CONFIG_A) ? first.promise : second.promise;
      if (url.endsWith("/progress")) return Promise.resolve(jsonResponse({ checked: {} }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Round table/u }));
    expect(screen.getByText("Saving shared checks…")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    const checkbox = await screen.findByRole("checkbox", { name: /Round table/u });
    expect(screen.queryByText("Saving shared checks…")).toBeNull();
    fireEvent.click(checkbox);
    await act(async () => { first.resolve(jsonResponse({})); await first.promise; });
    expect(screen.getByText("Saving shared checks…")).toBeTruthy();
    await act(async () => { second.resolve(jsonResponse({})); await second.promise; });
    await waitFor(() => { expect(screen.queryByText("Saving shared checks…")).toBeNull(); });
  });

  it("stops replay activity on network failure while retained offline edits stay still", async () => {
    const replay = deferred<Response>();
    const queued: readonly QueuedProgressOp[] = [
      { configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true, ...justQueued() },
    ];
    vi.mocked(listPendingProgress).mockResolvedValue(queued);
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith("/v2")) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith("/progress") && init?.method === "PATCH") return replay.promise;
      if (url.endsWith("/progress")) return Promise.resolve(jsonResponse({ checked: {} }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    await screen.findByText("Syncing saved checks…");
    // The shared checks have been read: the replay is the only work left.
    await screen.findByRole("checkbox", { name: /Round table/u });
    await act(async () => { replay.reject(new Error("Offline")); await replay.promise.catch(() => undefined); });
    await waitFor(() => { expect(screen.queryByText("Syncing saved checks…")).toBeNull(); });
    expect(screen.getByRole("status", { name: "1 offline edit pending sync" })).toBeTruthy();
    expect(document.querySelector("[data-activity-indicator]")).toBeNull();
    expect(ackProgress).not.toHaveBeenCalled();
  });
  it("keeps the current sheet when a previous sheet's JSON finishes after navigation", async () => {
    const delayedJson = deferred<{ data: HallkeeperSheetV2 }>();
    // Without a body to read piece by piece, the page asks it for its JSON.
    const firstResponse = new Response(null);
    const parseFirstSheet = vi.spyOn(firstResponse, "json").mockReturnValue(delayedJson.promise);
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(firstResponse);
      if (url.endsWith(`/${CONFIG_B}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Second dinner")));
      if (url.endsWith("/progress")) return Promise.resolve(jsonResponse({ checked: {} }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    await waitFor(() => { expect(parseFirstSheet).toHaveBeenCalledOnce(); });

    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    await act(async () => {
      delayedJson.resolve({ data: sheet(CONFIG_A, "First dinner") });
      await delayedJson.promise;
    });

    expect(screen.getByText("Second dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.queryByText("First dinner", { exact: true, selector: "p" })).toBeNull();
  });

  it("does not replace the current sheet's checks with a previous sheet's delayed progress", async () => {
    const delayedProgress = deferred<Response>();
    const firstProgressRequested = vi.fn();
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith(`/${CONFIG_B}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Second dinner")));
      if (url.endsWith(`/${CONFIG_A}/progress`)) {
        firstProgressRequested();
        return delayedProgress.promise;
      }
      if (url.endsWith(`/${CONFIG_B}/progress`)) return Promise.resolve(jsonResponse({ checked: {} }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    await waitFor(() => { expect(firstProgressRequested).toHaveBeenCalledOnce(); });

    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    await act(async () => {
      delayedProgress.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
      await delayedProgress.promise;
    });

    expect(screen.getByText("Second dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Round table/u }).getAttribute("aria-checked")).toBe("false");
  });

  it("drains the current sheet's offline work without discarding another sheet's queued uncheck", async () => {
    const otherRowKey = "furniture|Centre|Other table|0";
    const hers = justQueued();
    let queued: readonly QueuedProgressOp[] = [
      { configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true, ...hers },
      { configId: CONFIG_B, rowKey: otherRowKey, desiredChecked: false, ...hers },
    ];
    vi.mocked(listPendingProgress).mockImplementation(() => Promise.resolve(queued));
    vi.mocked(ackProgress).mockImplementation((configId, rowKey) => {
      queued = queued.filter((op) => op.configId !== configId || op.rowKey !== rowKey);
      return Promise.resolve();
    });
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith(`/${CONFIG_A}/progress`)) {
        return Promise.resolve(jsonResponse(init?.method === "PATCH"
          ? { configId: CONFIG_A, rowKey: ROW_KEY, checked: true }
          : { checked: {} }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    mount();
    await screen.findByText("First dinner", { exact: true, selector: "p" });
    await waitFor(() => { expect(ackProgress).toHaveBeenCalledWith(CONFIG_A, ROW_KEY, null); });

    expect(ackProgress).not.toHaveBeenCalledWith(CONFIG_B, otherRowKey, null);
    expect(queued).toEqual([
      { configId: CONFIG_B, rowKey: otherRowKey, desiredChecked: false, ...hers },
    ]);
    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
    expect(writes).toHaveLength(1);
    const write = writes[0];
    if (write === undefined) throw new Error("Expected a progress write");
    expect(requestUrl(write[0])).toContain(`/hallkeeper/${CONFIG_A}/progress`);
    expect(write[1]?.body).toBe(JSON.stringify({ rowKey: ROW_KEY, checked: true, pressedAt: hers.queuedAt }));
  });

  it("shows and drains the next sheet's queued work while the previous sheet's replay is still pending", async () => {
    const firstReplay = deferred<Response>();
    const secondReplay = deferred<Response>();
    const hers = justQueued();
    let queued: readonly QueuedProgressOp[] = [
      { configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true, ...hers },
      { configId: CONFIG_B, rowKey: ROW_KEY, desiredChecked: true, ...hers },
    ];
    vi.mocked(listPendingProgress).mockImplementation(() => Promise.resolve(queued));
    vi.mocked(ackProgress).mockImplementation((configId, rowKey) => {
      queued = queued.filter((op) => op.configId !== configId || op.rowKey !== rowKey);
      return Promise.resolve();
    });
    const replayStarted = vi.fn();
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith(`/${CONFIG_B}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Second dinner")));
      if (url.endsWith("/progress") && init?.method !== "PATCH") return Promise.resolve(jsonResponse({ checked: {} }));
      if (url.endsWith(`/${CONFIG_A}/progress`) && init?.method === "PATCH") {
        replayStarted(CONFIG_A);
        return firstReplay.promise;
      }
      if (url.endsWith(`/${CONFIG_B}/progress`) && init?.method === "PATCH") {
        replayStarted(CONFIG_B);
        return secondReplay.promise;
      }
      throw new Error(`Unexpected request: ${url}`);
    }));

    mount();
    await screen.findByText("First dinner", { exact: true, selector: "p" });
    await waitFor(() => { expect(replayStarted).toHaveBeenCalledWith(CONFIG_A); });
    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));

    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    await screen.findByRole("status", { name: "1 offline edit pending sync" });
    await waitFor(() => { expect(replayStarted).toHaveBeenCalledWith(CONFIG_B); });
    expect(screen.getByText("Syncing saved checks…")).toBeTruthy();
    expect(ackProgress).not.toHaveBeenCalledWith(CONFIG_A, ROW_KEY, null);

    await act(async () => {
      secondReplay.resolve(jsonResponse({ configId: CONFIG_B, rowKey: ROW_KEY, checked: true }));
      await secondReplay.promise;
    });
    await waitFor(() => { expect(ackProgress).toHaveBeenCalledWith(CONFIG_B, ROW_KEY, null); });
    await waitFor(() => { expect(screen.queryByRole("status", { name: "1 offline edit pending sync" })).toBeNull(); });
    expect(screen.queryByText("Syncing saved checks…")).toBeNull();
    expect(ackProgress).not.toHaveBeenCalledWith(CONFIG_A, ROW_KEY, null);
    expect(queued).toEqual([
      { configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true, ...hers },
    ]);

    await act(async () => {
      firstReplay.resolve(jsonResponse({ configId: CONFIG_A, rowKey: ROW_KEY, checked: true }));
      await firstReplay.promise;
    });
    await waitFor(() => { expect(ackProgress).toHaveBeenCalledWith(CONFIG_A, ROW_KEY, null); });
    expect(queued).toEqual([]);
    expect(screen.getByText("Second dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(screen.queryByRole("status", { name: "1 offline edit pending sync" })).toBeNull();
  });
});

describe("HallkeeperPage carries the corridor's event", () => {
  it("asks the API for the event the hallkeeper arrived from", async () => {
    // A layout can be linked to more than one event. Without the corridor's
    // ?eventId= the sheet resolves its hour from the union of those events
    // and prints the earliest one, whatever slot was tapped on the board.
    const eventId = "00000000-0000-4000-8000-0000000000e1";
    const fetchMock = vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Shared layout")));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}?eventId=${eventId}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);

    await screen.findByText("Shared layout", { exact: true, selector: "p" });
    const sheetUrl = fetchMock.mock.calls
      .map(([input]) => requestUrl(input))
      .find((url) => url.includes("/v2"));
    expect(sheetUrl).toContain(`?eventId=${eventId}`);
  });

  // Ticks belong to an event: a layout reused from an earlier event must not
  // arrive already ticked, so the sheet reads and writes its own event's ticks.
  it("reads and writes the ticks of the event the hallkeeper arrived from", async () => {
    const eventId = "00000000-0000-4000-8000-0000000000e1";
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Shared layout")));
      if (url.includes(`/${CONFIG_A}/progress`)) {
        return Promise.resolve(jsonResponse(init?.method === "PATCH"
          ? { configId: CONFIG_A, eventId, rowKey: ROW_KEY, checked: true }
          : { configId: CONFIG_A, eventId, checked: {} }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}?eventId=${eventId}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);

    fireEvent.click(await screen.findByRole("checkbox", { name: /Round table/u, checked: false }));
    await waitFor(() => { expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true); });

    const progressCalls = fetchMock.mock.calls.filter(([input]) => requestUrl(input).includes("/progress"));
    expect(progressCalls.length).toBeGreaterThanOrEqual(2);
    for (const [input] of progressCalls) {
      expect(requestUrl(input)).toContain(`/hallkeeper/${CONFIG_A}/progress?eventId=${eventId}`);
    }
  });

  it("replays ticks queued offline into the event each was made for", async () => {
    const tonight = "00000000-0000-4000-8000-0000000000e1";
    const lastNight = "00000000-0000-4000-8000-0000000000e0";
    const hers = justQueued();
    let queued: readonly QueuedProgressOp[] = [
      { configId: CONFIG_A, eventId: tonight, rowKey: ROW_KEY, desiredChecked: true, ...hers },
      { configId: CONFIG_A, eventId: lastNight, rowKey: ROW_KEY, desiredChecked: false, against: checkedAt, ...hers },
    ];
    vi.mocked(listPendingProgress).mockImplementation(() => Promise.resolve(queued));
    vi.mocked(ackProgress).mockImplementation((configId, rowKey, eventId) => {
      queued = queued.filter((op) => op.configId !== configId || op.rowKey !== rowKey || (op.eventId ?? null) !== (eventId ?? null));
      return Promise.resolve();
    });
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Shared layout")));
      if (url.includes(`/${CONFIG_A}/progress`) && init?.method === "PATCH") return Promise.resolve(jsonResponse({ checked: true }));
      // Last night's tick is still on the server; tonight's never reached it.
      if (url.includes(`/progress?eventId=${lastNight}`)) return Promise.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
      if (url.includes(`/progress?eventId=${tonight}`)) return Promise.resolve(jsonResponse({ checked: {} }));
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}?eventId=${tonight}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);
    await screen.findByText("Shared layout", { exact: true, selector: "p" });
    await waitFor(() => { expect(queued).toEqual([]); });

    const writes = fetchMock.mock.calls
      .filter(([, init]) => init?.method === "PATCH")
      .map(([input, init]) => [requestUrl(input), init?.body]);
    expect(writes).toEqual(expect.arrayContaining([
      [expect.stringContaining(`/progress?eventId=${tonight}`), JSON.stringify({ rowKey: ROW_KEY, checked: true, pressedAt: hers.queuedAt, forEvent: tonight })],
      [expect.stringContaining(`/progress?eventId=${lastNight}`), JSON.stringify({ rowKey: ROW_KEY, checked: false, pressedAt: hers.queuedAt, forEvent: lastNight })],
    ]));
    expect(writes).toHaveLength(2);
    expect(ackProgress).toHaveBeenCalledWith(CONFIG_A, ROW_KEY, tonight);
    expect(ackProgress).toHaveBeenCalledWith(CONFIG_A, ROW_KEY, lastNight);
  });

  /** The sheet at its address, opened for the event a search names, or for none. */
  function openWithoutEvent(progressBody: Record<string, unknown>, search = "") {
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Shared layout")));
      if (url.includes(`/${CONFIG_A}/progress`)) {
        return Promise.resolve(jsonResponse(init?.method === "PATCH" ? { checked: true } : { configId: CONFIG_A, ...progressBody }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}${search}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);
    return fetchMock;
  }

  // A sheet asks by its own address on every request: the event its link
  // names, or none. Where the server keeps its ticks is the server's to choose
  // again each time (a link added to the layout mid-setup moves them, and the
  // sheet then follows and says so: HallkeeperPage.scope-moved), so the sheet
  // never asks by the scope it learned.
  it("asks by its own address, not by the event the server keeps its ticks in", async () => {
    const only = "00000000-0000-4000-8000-0000000000e1";
    const fetchMock = openWithoutEvent({ eventId: only, linkedEvents: 1, checked: {} });

    fireEvent.click(await screen.findByRole("checkbox", { name: /Round table/u, checked: false }));
    await waitFor(() => { expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(true); });
    const write = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH");
    expect(requestUrl(write?.[0] ?? "")).toContain(`/hallkeeper/${CONFIG_A}/progress`);
    const asked = fetchMock.mock.calls.map(([input]) => requestUrl(input)).filter((url) => url.includes("/progress"));
    expect(asked.length).toBeGreaterThanOrEqual(2);
    for (const url of asked) expect(url).not.toContain("eventId=");
    expect(screen.queryByText(/won't count on Today's rooms/u)).toBeNull();
  });

  it("says when its checks count on no Day Board: a reused layout opened without an event", async () => {
    openWithoutEvent({ eventId: null, linkedEvents: 2, checked: {} });

    const notice = await screen.findByText(/won't count on Today's rooms/u);
    expect(within(notice).getByRole("link", { name: "Today's rooms" }).getAttribute("href")).toBe("/hallkeeper/today");
  });

  // The sheet knows which event it was opened for. A cancelled event beside
  // two live ones makes the server answer "no event" with two linked: the
  // sheet was opened from an event, so it never says it was not.
  it("says what is true when the event it was opened for is not going ahead and the layout serves several", async () => {
    const cancelled = "00000000-0000-4000-8000-0000000000c1";
    openWithoutEvent({ eventId: null, linkedEvents: 2, checked: {} }, `?eventId=${cancelled}`);

    const notice = await screen.findByText(/won't count on Today's rooms/u);
    expect(notice.textContent).toBe("This layout serves more than one event, and the event this sheet was opened for isn't going ahead or isn't one this layout serves, so these checks won't count on Today's rooms. To check off a room for an event, open it from Today's rooms.");
    expect(within(notice).getByRole("link", { name: "Today's rooms" }).getAttribute("href")).toBe("/hallkeeper/today");
  });

  it("still says it was not opened from an event when none was named", async () => {
    openWithoutEvent({ eventId: null, linkedEvents: 2, checked: {} });

    const notice = await screen.findByText(/won't count on Today's rooms/u);
    expect(notice.textContent).toBe("This layout serves more than one event and this sheet wasn't opened from one, so these checks won't count on Today's rooms. To check off a room for an event, open it from Today's rooms.");
  });

  it("says nothing of the kind for a layout no event uses", async () => {
    openWithoutEvent({ eventId: null, linkedEvents: 0, checked: {} });

    await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    expect(screen.queryByText(/won't count on Today's rooms/u)).toBeNull();
  });

  it("replays a tick queued before ticks carried an event into this sheet's event, and clears it by its old key", async () => {
    const tonight = "00000000-0000-4000-8000-0000000000e1";
    let queued: readonly QueuedProgressOp[] = [
      { configId: CONFIG_A, rowKey: ROW_KEY, desiredChecked: true, ...justQueued() },
    ];
    vi.mocked(listPendingProgress).mockImplementation(() => Promise.resolve(queued));
    vi.mocked(ackProgress).mockImplementation((configId, rowKey, eventId) => {
      if (eventId === null || eventId === undefined) queued = queued.filter((op) => op.configId !== configId || op.rowKey !== rowKey);
      return Promise.resolve();
    });
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Shared layout")));
      if (url.includes(`/progress?eventId=${tonight}`)) {
        return Promise.resolve(jsonResponse(init?.method === "PATCH" ? { checked: true } : { configId: CONFIG_A, eventId: tonight, linkedEvents: 2, checked: {} }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}?eventId=${tonight}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);
    await waitFor(() => { expect(queued).toEqual([]); });

    const writes = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([input]) => requestUrl(input));
    expect(writes).toEqual([expect.stringContaining(`/progress?eventId=${tonight}`)]);
    expect(ackProgress).toHaveBeenCalledWith(CONFIG_A, ROW_KEY, null);
  });

  // The live re-read of the shared checks (#370) fetches its token and this
  // device's queue before it asks the server. A sheet closed in between has
  // nobody to show the answer to, so the request is not sent. In a unit test it
  // landed after the test's own fetch had been put back and was reported as
  // real traffic against whichever test was running (master at cdb6eb8f).
  it("sends no re-read for a sheet that was closed while the re-read was getting ready", async () => {
    const tonight = "00000000-0000-4000-8000-0000000000e1";
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Shared layout")));
      if (url.includes(`/progress?eventId=${tonight}`) && init?.method !== "PATCH") {
        return Promise.resolve(jsonResponse({ configId: CONFIG_A, eventId: tonight, linkedEvents: 2, checked: {} }));
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    const reads = (): number => fetchMock.mock.calls.filter(([input]) => requestUrl(input).includes("/progress")).length;

    const view = render(<MemoryRouter initialEntries={[`/hallkeeper/${CONFIG_A}?eventId=${tonight}`]}>
      <Routes><Route path="/hallkeeper/:configId" element={<HallkeeperPage />} /></Routes>
    </MemoryRouter>);
    await screen.findByRole("checkbox", { name: /Round table/u, checked: false });
    // The page starts listening in an effect, which can run a turn after the row is on screen.
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    const whenLoaded = reads();

    // From here every look at this device's queue waits, so the re-read stops between its token and its request.
    const waiting: (() => void)[] = [];
    vi.mocked(listPendingProgress).mockImplementation(() => new Promise<readonly QueuedProgressOp[]>((resolve) => {
      waiting.push(() => { resolve([]); });
    }));
    act(() => { window.dispatchEvent(new Event("online")); });
    await waitFor(() => { expect(waiting.length).toBeGreaterThan(0); });

    view.unmount();
    for (const goOn of waiting) goOn();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(reads()).toBe(whenLoaded);
  });
});

// T-648: the Martyn's Law readiness section renders on every sheet, outside
// the instructions gate. With nothing entered every line is a prompt ("Not
// set" / "Not checked"); with entries it shows exactly what was entered.
// Release audit tenancy-f-2: the checklist is the venue crew's record. The
// layout's client sees what is ticked and ticks nothing; the API refuses
// their writes too (hallkeeper-progress-postgres).
describe("HallkeeperPage keeps the checklist with the venue's team", () => {
  afterEach(() => { useAuthStore.setState({ user: null }); });

  function signInAs(role: string): void {
    useAuthStore.setState({ user: { id: "00000000-0000-4000-8000-0000000000u1", email: "reader@example.test",
      role, platformRole: "none", venueId: role === "client" || role === "planner" ? null : "00000000-0000-4000-8000-0000000000v1",
      name: "Reader" } });
  }

  function serveTicked(): Mock<(input: string | URL | Request, init?: RequestInit) => Promise<Response>> {
    const fetchMock = vi.fn((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "Client's layout")));
      if (url.includes(`/${CONFIG_A}/progress`)) {
        return Promise.resolve(jsonResponse(init?.method === "PATCH"
          ? { configId: CONFIG_A, eventId: null, rowKey: ROW_KEY, checked: false }
          : { configId: CONFIG_A, eventId: null, linkedEvents: 0, checked: { [ROW_KEY]: checkedAt } }));
      }
      throw new Error(`Unexpected request: ${init?.method ?? "GET"} ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it.each(["client", "planner"])("a %s reads the crew's ticks and cannot change them", async (role) => {
    signInAs(role);
    const fetchMock = serveTicked();
    mount();

    const row = await screen.findByRole("checkbox", { name: /Round table/u, checked: true });
    // Read-only, not disabled: it stays at full contrast and in the tab order.
    expect(row.getAttribute("aria-readonly")).toBe("true");
    expect(row).toHaveProperty("disabled", false);
    fireEvent.click(row);
    expect(screen.getByRole("checkbox", { name: /Round table/u, checked: true })).toBeDefined();
    expect(screen.getByText("The venue's team ticks these as they set the room.")).toBeDefined();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
  });

  // The queue is the device's. Sent in a client's name the venue team's
  // waiting tick could only be refused, and a refused tick is dropped.
  it("a client's sheet sends none of the venue team's waiting ticks, and drops none", async () => {
    signInAs("client");
    vi.mocked(listPendingProgress).mockResolvedValue([
      { configId: CONFIG_A, eventId: null, rowKey: ROW_KEY, desiredChecked: false, ...justQueued() },
    ]);
    const fetchMock = serveTicked();
    mount();

    await screen.findByRole("checkbox", { name: /Round table/u, checked: true });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 40); }); });
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(0);
    expect(ackProgress).not.toHaveBeenCalled();
    expect(screen.queryByRole("status", { name: "1 offline edit pending sync" })).toBeNull();
    // Leave the sheet before this suite signs the reader out: a sheet still
    // open with nobody signed in is no longer a client's.
    cleanup();
  });

  it("the venue's hallkeeper still ticks", async () => {
    signInAs("hallkeeper");
    const fetchMock = serveTicked();
    mount();
    const row = await screen.findByRole("checkbox", { name: /Round table/u, checked: true });
    expect(row.getAttribute("aria-readonly")).toBeNull();
    expect(screen.queryByText("The venue's team ticks these as they set the room.")).toBeNull();
    fireEvent.click(row);
    expect(await screen.findByRole("checkbox", { name: /Round table/u, checked: false })).toBeDefined();
    await waitFor(() => { expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH")).toHaveLength(1); });
  });
});

describe("HallkeeperPage Martyn's Law readiness", () => {
  function serve(data: HallkeeperSheetV2): void {
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/v2")) return Promise.resolve(jsonResponse(data));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
  }

  async function openBrief(): Promise<HTMLElement> {
    await screen.findByText("Martyn's dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getAllByRole("button", { name: "Brief & contacts" })[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Brief & contacts" });
    return within(dialog).getByRole("region", { name: "Martyn's Law readiness" });
  }

  function lineValue(region: HTMLElement, label: string): string {
    const term = within(region).getByText(label, { selector: "dt" });
    return term.nextElementSibling?.textContent ?? "";
  }

  it("shows every line as a prompt when the sheet has no instructions", async () => {
    serve(sheet(CONFIG_A, "Martyn's dinner"));
    mount();
    const region = await openBrief();
    expect(within(region).getByText("Prompts only, from what has been entered for this event.")).toBeTruthy();
    expect(lineValue(region, "Responsible person")).toBe("Not set");
    expect(lineValue(region, "Lead on duty")).toBe("Not set");
    for (const procedure of ["Evacuation", "Invacuation", "Lockdown", "Communication"]) {
      expect(lineValue(region, procedure)).toBe("Not checked");
    }
    expect(lineValue(region, "Team briefing")).toBe("Not set");
    expect(lineValue(region, "Door supervision")).toBe("Not set");
    expect(lineValue(region, "Notes")).toBe("Not set");
    expect(within(region).getByText("Guest count entered for this event: 8.")).toBeTruthy();
    expect(region.textContent).toContain("The venue's responsible person decides what applies.");
    expect(region.textContent).not.toMatch(/\b(?:complian(?:t|ce)|approved|certified|safe)\b/iu);
    // The printed copy carries the same section.
    expect(screen.getAllByTestId("protected-premises").length).toBeGreaterThanOrEqual(2);
  });

  it("shows exactly what the operator entered, on the venue's clock", async () => {
    const base = sheet(CONFIG_A, "Martyn's dinner");
    serve(HallkeeperSheetV2Schema.parse({
      ...base,
      instructions: {
        protectedPremises: {
          responsiblePerson: "The Trades House of Glasgow",
          dutyLead: { name: "Sarah Kerr", role: "Duty manager" },
          procedures: { evacuation: { briefed: true, note: "Evacuation plan v3" }, lockdown: { briefed: false } },
          briefingAt: "2026-06-15T16:30:00.000Z",
          doorSupervision: { arranged: false },
        },
      },
    }));
    mount();
    const region = await openBrief();
    expect(lineValue(region, "Responsible person")).toBe("The Trades House of Glasgow");
    expect(lineValue(region, "Lead on duty")).toBe("Sarah Kerr · Duty manager");
    expect(lineValue(region, "Evacuation")).toBe("BriefedEvacuation plan v3");
    expect(lineValue(region, "Invacuation")).toBe("Not checked");
    expect(lineValue(region, "Lockdown")).toBe("Not briefed");
    expect(lineValue(region, "Team briefing")).toBe("Mon 15 Jun, 17:30");
    expect(lineValue(region, "Door supervision")).toBe("Not arranged");
    expect(lineValue(region, "Notes")).toBe("Not set");
    // The planner wrote a note here, so nothing says that they left no instructions.
    expect(within(screen.getByRole("dialog", { name: "Brief & contacts" })).queryByText(/No planner instructions/u)).toBeNull();
  });

  it("still says that no planner instructions were supplied where only its choices were made", async () => {
    serve(HallkeeperSheetV2Schema.parse({ ...sheet(CONFIG_A, "Martyn's dinner"), instructions: { protectedPremises: { procedures: { evacuation: { briefed: true } }, doorSupervision: { arranged: false } } } }));
    mount();
    expect(lineValue(await openBrief(), "Evacuation")).toBe("Briefed");
    expect(within(screen.getByRole("dialog", { name: "Brief & contacts" })).getByText("No planner instructions or day-of contact supplied on this sheet.")).toBeTruthy();
  });
});

describe("HallkeeperPage reloading checks keeps the sheet in hand", () => {
  it("reloads only the checks, shows the work on the button, and a failed reload leaves the sheet and says so", async () => {
    let sheetRequests = 0;
    let progressRequests = 0;
    let nextProgress: Promise<Response> | null = null;
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/v2")) {
        sheetRequests += 1;
        // Only the first read of the sheet succeeds: a second one would fail
        // and, before this fix, take the sheet off the screen with it.
        return Promise.resolve(sheetRequests === 1
          ? jsonResponse(sheet(CONFIG_A, "First dinner"))
          : new Response(null, { status: 502 }));
      }
      if (url.endsWith("/progress")) {
        progressRequests += 1;
        return nextProgress ?? Promise.resolve(new Response(null, { status: 503 }));
      }
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    await screen.findByText(/Shared checks could not be loaded/u);

    const pending = deferred<Response>();
    nextProgress = pending.promise;
    const reload = screen.getByRole("button", { name: "Reload checks" });
    fireEvent.click(reload);
    // The button stays where the focus is, busy, with the shared indicator.
    const busy = await screen.findByRole("button", { name: "Reloading checks…" });
    expect(busy).toBe(reload);
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    expect(busy.querySelector("[data-activity-indicator]")).not.toBeNull();

    await act(async () => {
      pending.resolve(new Response(null, { status: 503 }));
      await pending.promise;
    });
    expect(await screen.findByRole("button", { name: "Reload checks" })).toBe(reload);
    expect(screen.getByText(/Shared checks still could not be loaded/u)).toBeTruthy();
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(sheetRequests).toBe(1);

    nextProgress = Promise.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
    fireEvent.click(screen.getByRole("button", { name: "Reload checks" }));
    await screen.findByRole("checkbox", { name: /Round table/u, checked: true });
    expect(screen.queryByText(/could not be loaded/u)).toBeNull();
    expect(screen.getByText("First dinner", { exact: true, selector: "p" })).toBeTruthy();
    expect(sheetRequests).toBe(1);
    expect(progressRequests).toBe(3);
  });

  it("never puts a reload's checks on a sheet opened since", async () => {
    const pending = deferred<Response>();
    let firstSheetProgress = 0;
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.endsWith(`/${CONFIG_A}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_A, "First dinner")));
      if (url.endsWith(`/${CONFIG_B}/v2`)) return Promise.resolve(jsonResponse(sheet(CONFIG_B, "Second dinner")));
      if (url.endsWith(`/${CONFIG_A}/progress`)) {
        firstSheetProgress += 1;
        return firstSheetProgress === 2 ? pending.promise : Promise.resolve(new Response(null, { status: 503 }));
      }
      if (url.endsWith(`/${CONFIG_B}/progress`)) return Promise.resolve(new Response(null, { status: 503 }));
      throw new Error(`Unexpected request: ${url}`);
    }));
    mount();
    await screen.findByText(/Shared checks could not be loaded/u);
    fireEvent.click(screen.getByRole("button", { name: "Reload checks" }));
    await waitFor(() => { expect(firstSheetProgress).toBe(2); });

    // Away and back while the reload is still out: a fresh open of the first
    // sheet, whose own read of the checks fails again.
    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("Second dinner", { exact: true, selector: "p" });
    fireEvent.click(screen.getByRole("link", { name: "Open first sheet" }));
    await screen.findByText("First dinner", { exact: true, selector: "p" });
    await screen.findByText(/Shared checks could not be loaded/u);
    expect(firstSheetProgress).toBe(3);

    await act(async () => {
      pending.resolve(jsonResponse({ checked: { [ROW_KEY]: checkedAt } }));
      await pending.promise;
    });

    expect(screen.getByText(/Shared checks could not be loaded/u)).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: /Round table/u }).getAttribute("aria-checked")).toBe("false");
  });
});

describe("HallkeeperPage paper that knows its version", () => {
  function serve(data: HallkeeperSheetV2): void {
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (url.includes("/v2")) return Promise.resolve(jsonResponse(data));
      return Promise.resolve(jsonResponse({ checked: {} }));
    }));
  }

  afterEach(() => { vi.useRealTimers(); });

  it("prints the version in words and a code that checks the copy, stamped when printing starts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-17T05:02:00.000Z"));
    const qr = { size: 21, rows: Array.from({ length: 21 }, (_, row) => row === 0 ? `1111111${"0".repeat(14)}` : "0".repeat(21)) };
    serve(HallkeeperSheetV2Schema.parse({
      ...sheet(CONFIG_A, "Smith wedding"),
      approval: { version: 7, approvedAt: "2026-10-16T13:02:00.000Z", approverName: "Duty manager" },
      paperCheck: { url: `https://venviewer.com/sheet-check?c=${CONFIG_A}`, qr },
    }));
    mount();
    const stamp = await screen.findByTestId("paper-copy-stamp");
    expect(stamp.textContent).toContain("v7, issued 16 Oct 14:02, printed 17 Oct 06:02");
    expect(stamp.textContent).toContain("Scan to check this layout is current.");
    expect(stamp.querySelector("svg path")?.getAttribute("d")).toBe("M4 4h7v1h-7z");
    expect(document.querySelector(".hk-print-version")?.textContent).toBe("v7, issued 16 Oct 14:02, printed 17 Oct 06:02");
    vi.setSystemTime(new Date("2026-10-17T06:15:00.000Z"));
    act(() => { window.dispatchEvent(new Event("beforeprint")); });
    expect(stamp.textContent).toContain("printed 17 Oct 07:15");
    expect(document.querySelector(".hk-print-version")?.textContent).toBe("v7, issued 16 Oct 14:02, printed 17 Oct 07:15");
  });

  it("prints what the tables are dressed with under their line, before its notes", async () => {
    const base = sheet(CONFIG_A, "Smith wedding");
    const withRow = (more: object): HallkeeperSheetV2 => HallkeeperSheetV2Schema.parse({
      ...base, phases: base.phases.map((phase) => ({ ...phase, zones: phase.zones.map((zone) => ({ ...zone, rows: zone.rows.map((row) => ({ ...row, ...more })) })) })),
    });
    const printed = (): readonly (string | null)[] => [...document.querySelectorAll(".hk-print-only .hk-row-copy > span")].map((line) => line.textContent);
    serve(withRow({ qty: 2, notes: "By the window", dressing: [{ part: "linen", words: "White linen", tables: 2 }, { part: "chairs", words: "Chairs: Chiavari gold", tables: 1 }] }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    expect(printed()).toEqual(["Round table", "White linen \u00b7 Chairs: Chiavari gold (1 of 2 tables)", "By the window"]);
    cleanup();
    // Where the venue has changed the number since, the words are the plan's.
    const key = base.phases[0]?.zones[0]?.rows[0]?.key ?? "";
    serve(HallkeeperSheetV2Schema.parse({ ...withRow({ qty: 3, dressing: [{ part: "linen", words: "White linen", tables: 2 }] }), lineChanges: {
      version: 3, eventId: null, mayChange: false, otherPlans: [], lines: [{ rowKey: key, onPlan: 2, noteChanged: false, last: 1 }],
      made: [{ number: 1, rowKey: key, name: "Round table", zone: "Centre", wasQuantity: 2, nowQuantity: 3, why: null, by: "Ailsa", mine: false, at: "2026-10-16T12:00:00.000Z" }],
    } }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    expect(printed().slice(0, 2)).toEqual(["Round table", "White linen (2 of 3 tables)"]);
    cleanup();
    // A sheet approved before its lines said it prints as it did.
    serve(withRow({ notes: "By the window" }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    expect(printed()).toEqual(["Round table", "By the window"]);
  });

  // #454 round 2 (ZB2): the printed page's times line, for a room no booking holds yet.
  it("prints a planner's time with no booking, and says whose time it is", async () => {
    serve(HallkeeperSheetV2Schema.parse({
      ...sheet(CONFIG_A, "Smith wedding"),
      instructions: { phaseDeadlines: [{ phase: "final", deadline: "2026-10-17T16:30:00.000Z" }] },
    }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    expect(document.querySelector(".hk-print-only")?.textContent).toContain("Ready by 17:30 · The planner's time · no booking holds this room yet");
  });

  const APPROVED = { version: 7, approvedAt: "2026-10-16T13:02:00.000Z", approverName: "Duty manager" };
  const drawnFor = (guestCount: number, more: Partial<HallkeeperSheetV2>): HallkeeperSheetV2 => {
    const plain = sheet(CONFIG_A, "Smith wedding");
    return HallkeeperSheetV2Schema.parse({ ...plain, config: { ...plain.config, guestCount }, approval: APPROVED, ...more });
  };
  const APART = "This layout was approved with 120. Set what is drawn, and ask the duty manager.";

  it.each<[string, HallkeeperSheetV2, string, string | null]>([
    ["what the event is set for, beside those expected", drawnFor(120, { eventNumbers: { setFor: 1250, expected: 1200 } }), "Set for 1,250 · 1,200 expected", APART],
    ["what is expected, while nobody has set the number", drawnFor(120, { eventNumbers: { setFor: null, expected: 126 } }), "126 expected", APART],
    ["the layout's own, as the layout's, for an event with no number", drawnFor(120, { eventNumbers: { setFor: null, expected: null } }), "Layout for 120", null],
    ["the layout's own, as the layout's, for a layout no event holds", drawnFor(120, { eventNumbers: null }), "Layout for 120", null],
    ["what is expected, with nothing to ask where a few more were drawn", drawnFor(130, { eventNumbers: { setFor: null, expected: 126 } }), "126 expected", null],
    ["that the layout has none, where the page is told of no event's number", drawnFor(0, { eventNumbers: null }), "No number on this layout", null],
    ["that nobody has said how many", drawnFor(0, { eventNumbers: { setFor: null, expected: null } }), "Guests not set", null],
    // An API from before this page: the page reads as it did then.
    ["what an API that does not serve the event's number gives, as it always has", drawnFor(120, {}), "120 guests", null],
  ])("says %s, on the screen and on the printed page alike", async (_what, data, words, apart) => {
    serve(data);
    mount();
    await screen.findByTestId("paper-copy-stamp");
    const screenFacts = document.querySelector(".hkf-facts")?.textContent ?? "";
    const paper = document.querySelector(".hk-print-only")?.textContent ?? "";
    expect(screenFacts).toContain(words);
    expect(paper).toContain(` · ${words} · Dinner Rounds`);
    expect(document.querySelector(".hkf-drawn-for")?.textContent ?? null).toBe(apart);
    expect(document.querySelector(".hk-print-drawn-for")?.textContent ?? null).toBe(apart);
    for (const said of [screenFacts, paper]) expect(said).not.toMatch(/\b0 guests\b/u);
  });

  it("takes the largest number on the sheet for the building's lines, on the screen and on the printed page, and says which it is", async () => {
    serve(drawnFor(120, { eventNumbers: { setFor: 130, expected: 126 } }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    expect(document.querySelector(".hk-print-only")?.textContent).toContain("Largest guest count on this sheet: 130, what the room is set for.");
    fireEvent.click(screen.getByRole("button", { name: "Brief & contacts" }));
    expect(screen.getAllByText(/Largest guest count on this sheet: 130, what the room is set for\./u).length).toBeGreaterThan(0);
  });

  it("follows a number that changed when the sheet is read again", async () => {
    let setFor = 120;
    vi.stubGlobal("fetch", vi.fn((input: string | URL | Request): Promise<Response> => {
      const url = requestUrl(input);
      if (!url.includes("/v2")) return Promise.resolve(jsonResponse({ checked: {} }));
      return Promise.resolve(jsonResponse(url.includes(CONFIG_B) ? sheet(CONFIG_B, "Second dinner") : drawnFor(120, { eventNumbers: { setFor, expected: null } })));
    }));
    mount();
    await screen.findByText("Set for 120");
    expect(document.querySelector(".hkf-drawn-for")).toBeNull();
    setFor = 130;
    fireEvent.click(screen.getByRole("link", { name: "Open second sheet" }));
    await screen.findByText("8 guests");
    fireEvent.click(screen.getByRole("link", { name: "Open first sheet" }));
    await screen.findByText("Set for 130");
    expect(document.querySelector(".hkf-drawn-for")?.textContent).toBe(APART);
  });

  it.each([["2026-10-17T14:00:00.000Z", /Sat 17 Oct(?! 2026)/u], ["2027-01-16T14:00:00.000Z", /Sat 16 Jan 2027/u]])("writes the day of %s on the screen with its year only when that is not this year", async (eventStart, day) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-16T09:00:00.000Z"));
    serve(drawnFor(120, { timing: { eventStart, setupBy: null, bufferMinutes: null } }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    expect(document.querySelector(".hkf-time-card")?.textContent).toMatch(day);
  });

  it("prints, for a client who is not given the hours, to ask the venue for them", async () => {
    serve(HallkeeperSheetV2Schema.parse({ ...sheet(CONFIG_A, "Smith wedding"), hoursWithVenue: true }));
    mount();
    await screen.findByTestId("paper-copy-stamp");
    const print = document.querySelector(".hk-print-only")?.textContent;
    expect(print).toContain("Ask the venue for the hours");
    expect(print).not.toMatch(/no booking/iu);
  });

  // An hour alone reads as the event's day. The PDF names the day of a time on another one; so does this page.
  describe("a time that is not on the event's day", () => {
    const instructions = {
      phaseDeadlines: [
        { phase: "structure", deadline: "2026-10-16T17:00:00.000Z", reason: "" },
        { phase: "dress", deadline: "2026-10-17T09:00:00.000Z", reason: "" },
      ],
      doorSchedule: { entries: [{ label: "Service door", events: [
        { at: "2026-10-17T07:00:00.000Z", kind: "open", note: "Caterers" },
        { at: "2026-10-17T23:30:00.000Z", kind: "lock", note: "Last van away" },
        { at: "2026-10-18T09:00:00.000Z", kind: "open", note: "" },
      ] }] },
    };
    const printed = (): string => document.querySelector(".hk-print-only")?.textContent ?? "";

    it("carries its date in the planner's notes and the door schedule", async () => {
      serve(HallkeeperSheetV2Schema.parse({
        ...sheet(CONFIG_A, "Smith wedding"), instructions,
        timing: { eventStart: "2026-10-17T14:00:00.000Z", setupBy: null, bufferMinutes: null },
      }));
      mount();
      await screen.findByTestId("paper-copy-stamp");
      expect(printed()).toContain("StructureFri 16 Oct, 18:00");
      expect(printed()).toContain("Dress10:00");
      expect(printed()).toContain("08:00openCaterers");
      expect(printed()).toContain("00:30lockSun 18 Oct · Last van away");
      expect(printed()).toMatch(/10:00openSun 18 Oct(?! ·)/u);
    });

    it("carries its date whatever the day, when no booking says which day the event is", async () => {
      serve(HallkeeperSheetV2Schema.parse({ ...sheet(CONFIG_A, "Smith wedding"), instructions }));
      mount();
      await screen.findByTestId("paper-copy-stamp");
      expect(printed()).toContain("DressSat 17 Oct, 10:00");
      expect(printed()).toContain("08:00openSat 17 Oct · Caterers");
    });
  });

  it("calls a sheet printed before approval a draft and keeps the venue's clock", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-17T05:02:00.000Z"));
    serve(sheet(CONFIG_A, "Smith wedding"));
    mount();
    const stamp = await screen.findByTestId("paper-copy-stamp");
    expect(stamp.textContent).toContain("Draft, printed 17 Oct 06:02");
    expect(stamp.querySelector("svg")).toBeNull();
    expect(stamp.textContent).toContain("Europe/London");
  });
});

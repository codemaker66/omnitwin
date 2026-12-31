import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthToken } from "../../../api/client.js";
import { API_URL } from "../../../config/env.js";
import { useAuthStore, type AuthUser } from "../../../stores/auth-store.js";
import { keyboardAsDrawn } from "../../../test/each-drawing.js";
import { DAY_SHEETS_WAIT_MS, DOWNLOAD_ADDRESS_KEPT_MS, DayBoardDayPdf, SECOND_PRESS_MS, type DayBoardDayPdfProps } from "../DayBoardDayPdf.js";

// ---------------------------------------------------------------------------
// The Day Board's "day's sheets" button (T-696 F): one PDF of the day, the
// cover then each event's setup sheet, from the day's route. fetch and the
// sign-in token are stubbed at the module boundary, as the sheet's own
// download tests do; the route is proven in the API's
// hallkeeper-day-postgres.test.ts.
// ---------------------------------------------------------------------------

vi.mock("../../../api/client.js", () => ({ getAuthToken: vi.fn() }));

const VENUE = "00000000-0000-4000-8000-0000000000a1";
const OTHER_VENUE = "00000000-0000-4000-8000-0000000000b2";
const DAY = "2026-11-14";
const TODAY = "Today’s sheets";
const THIS_DAY = "This day’s sheets";
const DESCRIPTION = "One PDF: the day’s cover, then each event’s setup sheet.";
const PREPARING = "Preparing the day’s sheets…";
const DOWNLOADING = "The day’s sheets are downloading.";
const FAILED = "The day’s sheets could not be downloaded. Try again, or print each event’s sheet.";
const NOT_ARRIVED = "The day’s sheets did not arrive. Check the connection, then try again.";
const NO_ANSWER = "The day’s sheets are taking too long. Try again, or print each event’s sheet.";
const NOT_AVAILABLE = "The day’s sheets are not available right now. Print each event’s sheet from the Day Board.";
const TOO_LARGE = "This day has 41 event sheets; the day’s PDF prints up to 35. Print each event’s sheet from the Day Board.";
const TOO_SLOW = "This day’s PDF took too long to prepare. Print each event’s sheet from the Day Board.";

type FetchMock = ReturnType<typeof vi.fn<(input: string | URL | Request, init?: RequestInit) => Promise<Response>>>;

function signIn(role: string, venueId: string | null = VENUE, platformRole: AuthUser["platformRole"] = "none"): void {
  useAuthStore.setState({
    user: { id: "user-1", email: "", role, platformRole, venueId, name: "Floor" },
    isAuthenticated: true,
    isLoading: false,
  });
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolvePromise: (value: T) => void = () => { throw new Error("Promise not initialized"); };
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

function requestUrl(input: string | URL | Request): string {
  return typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
}

function stubFetch(answer: (url: string) => Promise<Response>): FetchMock {
  const fetchMock = vi.fn((input: string | URL | Request, _init?: RequestInit): Promise<Response> => answer(requestUrl(input)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function pdf(disposition?: string): Response {
  const headers = new Headers({ "Content-Type": "application/pdf" });
  if (disposition !== undefined) headers.set("Content-Disposition", disposition);
  return new Response("%PDF-1.7 fixture", { status: 200, headers });
}

function refusal(status: number, body: Readonly<Record<string, unknown>>): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** What a download would do, in order: each saved name ("click:<name>") and
 *  each object URL let go ("revoke:<url>") in one log, so a URL revoked
 *  before its click (which breaks a real download) shows. */
function watchDownloads(): { readonly made: ReturnType<typeof vi.spyOn>; readonly log: string[] } {
  const log: string[] = [];
  const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:day-sheets");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url: string) => { log.push(`revoke:${url}`); });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function save(this: HTMLAnchorElement) { log.push(`click:${this.download}`); });
  return { made, log };
}

/** The element holding the keyboard's place. */
function focused(): Element | null {
  return document.activeElement;
}

function mount(props: Partial<DayBoardDayPdfProps> = {}): ReturnType<typeof render> {
  return render(<DayBoardDayPdf venueId={VENUE} date={DAY} today {...props} />);
}

function sheetsButton(name: string = TODAY): HTMLButtonElement {
  const button = screen.getByRole("button", { name });
  if (!(button instanceof HTMLButtonElement)) throw new Error(`${name} is not a button`);
  return button;
}

/** The accessible description, read from the elements aria-describedby names. */
function describedBy(element: HTMLElement): string {
  const ids = (element.getAttribute("aria-describedby") ?? "").split(/\s+/u).filter((id) => id !== "");
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

function activity(): Element | null {
  return document.querySelector("[data-activity-indicator]");
}

/** The init of the one request made, once it has been made. */
async function onlyRequest(fetchMock: FetchMock): Promise<{ readonly url: string; readonly init: RequestInit | undefined }> {
  await waitFor(() => { expect(fetchMock).toHaveBeenCalledOnce(); });
  const call = fetchMock.mock.calls[0];
  if (call === undefined) throw new Error("no request was made");
  return { url: requestUrl(call[0]), init: call[1] };
}

beforeEach(() => {
  vi.mocked(getAuthToken).mockReset().mockResolvedValue("token-1");
  signIn("hallkeeper");
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, isAuthenticated: false });
});

describe("the day's sheets button: who sees it and what it says", () => {
  it("is named for today, and says it is one PDF of the cover and each event's sheet", () => {
    mount();
    expect(describedBy(sheetsButton(TODAY))).toBe(DESCRIPTION);
    expect(screen.queryByRole("button", { name: THIS_DAY })).toBeNull();
  });

  it("says what it holds through its description alone, with no title to read twice or miss on touch", () => {
    mount();
    expect(sheetsButton().hasAttribute("title")).toBe(false);
    expect(describedBy(sheetsButton())).toBe(DESCRIPTION);
  });

  it("is named for the day the board shows when that is not today", () => {
    mount({ today: false });
    expect(describedBy(sheetsButton(THIS_DAY))).toBe(DESCRIPTION);
    expect(screen.queryByRole("button", { name: TODAY })).toBeNull();
  });

  it("is not offered to an account with no venue, even a platform administrator's", () => {
    mount({ venueId: null });
    expect(screen.queryByRole("button")).toBeNull();
    cleanup();
    signIn("admin", null, "admin");
    mount({ venueId: null });
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is not offered to someone signed out", () => {
    useAuthStore.setState({ user: null, isAuthenticated: false });
    mount();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["sales", "planner", "client", "caterer"])("is not offered to %s at the venue, whom the route refuses", (role) => {
    signIn(role);
    mount();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is not offered to another venue's hallkeeper", () => {
    signIn("hallkeeper", OTHER_VENUE);
    mount();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["admin", "manager", "staff", "hallkeeper"])("is offered to the venue's %s", (role) => {
    signIn(role);
    mount();
    expect(sheetsButton()).toBeTruthy();
  });

  it("is offered to a platform administrator, whatever the venue role", () => {
    signIn("planner", VENUE, "admin");
    mount();
    expect(sheetsButton()).toBeTruthy();
  });
});

describe("asking for the day's sheets", () => {
  it("asks the day's route for a download, with the signed-in bearer token", async () => {
    const pending = deferred<Response>();
    const fetchMock = stubFetch(() => pending.promise);
    mount();
    fireEvent.click(sheetsButton());
    const { url, init } = await onlyRequest(fetchMock);
    expect(url).toBe(`${API_URL}/hallkeeper/venues/${VENUE}/days/${DAY}/sheet?download=true`);
    expect(new URL(url).searchParams.get("download")).toBe("true");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer token-1");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("asks for the day the board shows", async () => {
    const pending = deferred<Response>();
    const fetchMock = stubFetch(() => pending.promise);
    mount({ date: "2026-12-24", today: false });
    fireEvent.click(sheetsButton(THIS_DAY));
    const { url } = await onlyRequest(fetchMock);
    expect(url).toBe(`${API_URL}/hallkeeper/venues/${VENUE}/days/2026-12-24/sheet?download=true`);
  });

  it("shows the shared activity and holds the button while the PDF is prepared", async () => {
    const pending = deferred<Response>();
    const fetchMock = stubFetch(() => pending.promise);
    mount();
    fireEvent.click(sheetsButton());
    await onlyRequest(fetchMock);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe(PREPARING);
    expect(activity()).not.toBeNull();
    expect(sheetsButton().disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("Cancel aborts the request and clears the activity, and nothing is saved when the answer comes late", async () => {
    const pending = deferred<Response>();
    const fetchMock = stubFetch(() => pending.promise);
    const downloads = watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    const { init } = await onlyRequest(fetchMock);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }), { detail: 1 });
    expect(init?.signal?.aborted).toBe(true);
    expect(activity()).toBeNull();
    expect(screen.queryByText(PREPARING)).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(sheetsButton().disabled).toBe(false);
    await act(async () => { pending.resolve(pdf()); await pending.promise; });
    expect(downloads.made).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(DOWNLOADING)).toBeNull();
  });

  it("leaving the page aborts the request", async () => {
    const pending = deferred<Response>();
    const fetchMock = stubFetch(() => pending.promise);
    const view = mount();
    fireEvent.click(sheetsButton());
    const { init } = await onlyRequest(fetchMock);
    view.unmount();
    expect(init?.signal?.aborted).toBe(true);
  });

  it("stepping the board to another day aborts the request and lets its words go", async () => {
    const pending = deferred<Response>();
    const fetchMock = stubFetch(() => pending.promise);
    const view = mount();
    fireEvent.click(sheetsButton());
    const { init } = await onlyRequest(fetchMock);
    view.rerender(<DayBoardDayPdf venueId={VENUE} date="2026-11-15" today={false} />);
    expect(init?.signal?.aborted).toBe(true);
    expect(activity()).toBeNull();
    expect(sheetsButton(THIS_DAY).disabled).toBe(false);
  });
});

// A disabled button lets the keyboard's place fall to the page for up to
// 30 s: it moves to Cancel while the PDF is prepared, and back to the button
// whenever Cancel goes.
describe("the keyboard's place", () => {
  /** Focus the button, click it, and wait for the request. */
  async function startFromKeyboard(answer: Promise<Response>): Promise<{ readonly view: ReturnType<typeof render>; readonly init: RequestInit | undefined }> {
    const fetchMock = stubFetch(() => answer);
    const view = mount();
    const button = sheetsButton();
    button.focus();
    expect(focused()).toBe(button);
    fireEvent.click(button);
    const { init } = await onlyRequest(fetchMock);
    return { view, init };
  }

  it("moves to Cancel when the button is pressed with the keyboard's place on it", async () => {
    await startFromKeyboard(deferred<Response>().promise);
    expect(focused()).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("comes back to the button when the PDF arrives", async () => {
    const pending = deferred<Response>();
    watchDownloads();
    await startFromKeyboard(pending.promise);
    expect(focused()).toBe(screen.getByRole("button", { name: "Cancel" }));
    await act(async () => { pending.resolve(pdf()); await pending.promise; });
    await screen.findByText(DOWNLOADING);
    expect(focused()).toBe(sheetsButton());
  });

  it.each([
    ["the PDF", () => pdf(), DOWNLOADING],
    ["a refusal", () => refusal(403, { error: "Insufficient permissions", code: "FORBIDDEN" }), "This account cannot print this venue’s sheets."],
  ])("is on the button in the very drawing that takes Cancel away: %s", async (_answer, answer, words) => {
    const pending = deferred<Response>();
    watchDownloads();
    await startFromKeyboard(pending.promise);
    await waitFor(() => { expect(focused()).toBe(screen.getByRole("button", { name: "Cancel" })); });
    const button = sheetsButton();
    const asDrawn = keyboardAsDrawn(() => (button.disabled ? null : button));
    pending.resolve(answer());
    await screen.findByText(words);
    await waitFor(() => { expect(focused()).toBe(button); });
    expect(asDrawn()).toBe(true);
  });

  it("comes back to the button when Cancel is pressed", async () => {
    await startFromKeyboard(deferred<Response>().promise);
    // A second Enter straight after the first is the same press, not a change of mind.
    vi.spyOn(performance, "now").mockReturnValue(performance.now() + SECOND_PRESS_MS);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(focused()).toBe(sheetsButton());
  });

  it("a second Enter right after the first neither cancels nor asks again, and a click on Cancel always cancels", async () => {
    const { init } = await startFromKeyboard(deferred<Response>().promise);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(init?.signal?.aborted).toBe(false);
    expect(screen.getByText(PREPARING)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }), { detail: 1 });
    expect(init?.signal?.aborted).toBe(true);
  });

  it("an Enter held down presses once: its repeats press nothing", async () => {
    await startFromKeyboard(deferred<Response>().promise);
    const cancel = screen.getByRole("button", { name: "Cancel" });
    expect(fireEvent.keyDown(cancel, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(cancel, { key: "Enter", repeat: false })).toBe(true);
    expect(fireEvent.keyDown(cancel, { key: "Tab", repeat: true })).toBe(true);
  });

  it("lands on the button, not the page, when the day changes while Cancel holds it", async () => {
    const { view, init } = await startFromKeyboard(deferred<Response>().promise);
    expect(focused()).toBe(screen.getByRole("button", { name: "Cancel" }));
    view.rerender(<DayBoardDayPdf venueId={VENUE} date="2026-11-15" today={false} />);
    expect(init?.signal?.aborted).toBe(true);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(focused()).toBe(sheetsButton(THIS_DAY));
  });
});

// jsdom and happy-dom lay nothing out, so the target size is read from the
// stylesheet: Cancel is the tools' 44 px, as the sheets button is.
describe("the targets' size", () => {
  const css = readFileSync(resolve("src/pages/hallkeeper/day-board.css"), "utf8").replaceAll(/\/\*[\s\S]*?\*\//gu, "");

  /** Every min-height a rule naming exactly `selector` declares. */
  function minHeights(selector: string): string[] {
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)]
      .filter((rule) => (rule[1] ?? "").split(",").map((part) => part.trim()).includes(selector))
      .flatMap((rule) => [...(rule[2] ?? "").matchAll(/min-height\s*:\s*([^;]+);/gu)].map((height) => (height[1] ?? "").trim()));
  }

  it("gives Cancel the tools' 44 px, like the sheets button beside it", () => {
    expect(minHeights(".dayboard-daypdf > button")).toContain("44px");
    expect(minHeights(".dayboard-daypdf-working > button")).toContain("44px");
  });
});

describe("what comes back", () => {
  it("saves the PDF under the server's filename and says it is downloading", async () => {
    stubFetch(() => Promise.resolve(pdf('attachment; filename="the-day-Test-venue-2026-11-14.pdf"')));
    const downloads = watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    const notice = await screen.findByText(DOWNLOADING);
    expect(notice.getAttribute("role")).toBe("status");
    expect(downloads.made).toHaveBeenCalledOnce();
    // Its address is not let go yet: some browsers read the file after the click.
    expect(downloads.log).toEqual(["click:the-day-Test-venue-2026-11-14.pdf"]);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(activity()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(sheetsButton().disabled).toBe(false);
  });

  it("names the file for the day when the server's filename cannot be read", async () => {
    stubFetch(() => Promise.resolve(pdf()));
    const downloads = watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    await screen.findByText(DOWNLOADING);
    expect(downloads.log).toEqual([`click:the-day-${DAY}.pdf`]);
  });

  it("lets the saved file's address go only after a while", async () => {
    vi.useFakeTimers();
    try {
      stubFetch(() => Promise.resolve(pdf()));
      const downloads = watchDownloads();
      mount();
      fireEvent.click(sheetsButton());
      await act(async () => { await vi.advanceTimersByTimeAsync(DOWNLOAD_ADDRESS_KEPT_MS - 1); });
      expect(downloads.log).toEqual([`click:the-day-${DAY}.pdf`]);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(downloads.log).toEqual([`click:the-day-${DAY}.pdf`, "revoke:blob:day-sheets"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [422, "DAY_TOO_LARGE", TOO_LARGE],
    [503, "DAY_RENDER_TIMEOUT", TOO_SLOW],
  ])("a %s says the server's own words", async (status, code, words) => {
    stubFetch(() => Promise.resolve(refusal(status, { error: words, code, ...(status === 422 ? { sheets: 41, cap: 35 } : {}) })));
    const downloads = watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect(activity()).toBeNull();
    expect(downloads.made).not.toHaveBeenCalled();
    expect(sheetsButton().disabled).toBe(false);
  });

  it.each([
    [401, "UNAUTHORIZED", "Your sign-in couldn’t be confirmed. Sign in again to get the day’s sheets."],
    [403, "FORBIDDEN", "This account cannot print this venue’s sheets."],
    [404, "VENUE_NOT_FOUND", "This venue was not found."],
    [429, "RATE_LIMITED", "Too many requests for the day’s sheets. Try again in a minute."],
    [400, "VALIDATION_ERROR", "This day could not be read. Pick the day again."],
  ])("a %s says what happened in words, never its code or number", async (status, code, words) => {
    stubFetch(() => Promise.resolve(refusal(status, { error: "Server detail not for the floor", code })));
    mount();
    fireEvent.click(sheetsButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(words);
    expect(alert.textContent).not.toContain(String(status));
    expect(alert.textContent).not.toContain(code);
    expect(screen.queryByText(/Server detail/u)).toBeNull();
  });

  // Only the route's own refusal names the venue. Any other 404 (the
  // API's catch-all for a route not yet deployed or rolled back) says the
  // sheets are not there, decided by the code alone, never the words.
  it.each([
    ["the API's catch-all", () => refusal(404, { error: `Route GET /hallkeeper/venues/${VENUE}/days/${DAY}/sheet?download=true not found.`, code: "NOT_FOUND" })],
    ["no JSON body", () => new Response("Not Found", { status: 404, headers: { "Content-Type": "text/html" } })],
    ["the venue words under another code", () => refusal(404, { error: "Venue not found", code: "NOT_FOUND" })],
  ])("a 404 from %s says the day's sheets are not available, not that the venue is missing", async (_from, answer) => {
    stubFetch(() => Promise.resolve(answer()));
    mount();
    fireEvent.click(sheetsButton());
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_AVAILABLE);
    expect(screen.queryByText("This venue was not found.")).toBeNull();
  });

  it.each([
    ["no answer comes", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the connection drops part of the way through the PDF", () => {
      const broken = pdf();
      vi.spyOn(broken, "blob").mockRejectedValue(new TypeError("network error"));
      return Promise.resolve(broken);
    }],
  ])("when %s, it says the day's sheets did not arrive and saves nothing", async (_what, answer) => {
    stubFetch(answer);
    const downloads = watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    expect((await screen.findByRole("alert")).textContent).toBe(NOT_ARRIVED);
    expect(activity()).toBeNull();
    expect(downloads.made).not.toHaveBeenCalled();
    expect(sheetsButton().disabled).toBe(false);
  });

  it.each([
    ["the server never answers", () => { stubFetch(() => new Promise<Response>(() => undefined)); }],
    ["the sign-in never answers", () => { vi.mocked(getAuthToken).mockReturnValue(new Promise<string | null>(() => undefined)); stubFetch(() => Promise.resolve(pdf())); }],
  ])("when %s, the wait ends by itself, says so and gives the button and the keyboard's place back", async (_what, arrange) => {
    vi.useFakeTimers();
    try {
      arrange();
      const downloads = watchDownloads();
      mount();
      const button = sheetsButton();
      button.focus();
      fireEvent.click(button);
      await act(async () => { await vi.advanceTimersByTimeAsync(DAY_SHEETS_WAIT_MS - 1); });
      expect(screen.getByText(PREPARING)).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByRole("alert").textContent).toBe(NO_ANSWER);
      expect(activity()).toBeNull();
      expect(button.disabled).toBe(false);
      expect(focused()).toBe(button);
      expect(downloads.made).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a wait that ran out aborts its request, and a wait already answered says nothing later", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = stubFetch(() => Promise.resolve(refusal(429, { error: "Too many", code: "RATE_LIMITED" })));
      mount();
      fireEvent.click(sheetsButton());
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const answered = screen.getByRole("alert").textContent;
      await act(async () => { await vi.advanceTimersByTimeAsync(DAY_SHEETS_WAIT_MS); });
      expect(screen.getByRole("alert").textContent).toBe(answered);
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);

      fetchMock.mockReturnValue(new Promise<Response>(() => undefined));
      fireEvent.click(sheetsButton());
      await act(async () => { await vi.advanceTimersByTimeAsync(DAY_SHEETS_WAIT_MS); });
      expect(fetchMock.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
      expect(screen.getByRole("alert").textContent).toBe(NO_ANSWER);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a 200 that is not a PDF is not saved, and says the day's sheets could not be downloaded", async () => {
    stubFetch(() => Promise.resolve(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })));
    const downloads = watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    expect((await screen.findByRole("alert")).textContent).toBe(FAILED);
    expect(downloads.made).not.toHaveBeenCalled();
    expect(screen.queryByText(DOWNLOADING)).toBeNull();
  });

  it("a 422 or 503 that is not the route's own refusal does not pass on its words", async () => {
    stubFetch(() => Promise.resolve(refusal(503, { error: "Database pool exhausted", code: "SERVICE_UNAVAILABLE" })));
    mount();
    fireEvent.click(sheetsButton());
    expect((await screen.findByRole("alert")).textContent).toBe(FAILED);
  });

  it("the next click replaces the last message", async () => {
    const second = deferred<Response>();
    let calls = 0;
    stubFetch(() => (++calls === 1 ? Promise.resolve(refusal(429, { error: "Too many", code: "RATE_LIMITED" })) : second.promise));
    watchDownloads();
    mount();
    fireEvent.click(sheetsButton());
    await screen.findByRole("alert");
    fireEvent.click(sheetsButton());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(PREPARING)).toBeTruthy();
    await act(async () => { second.resolve(pdf()); await second.promise; });
    expect(await screen.findByText(DOWNLOADING)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../client.js";
import { _forgetEnquirySendsForTests, _loadPageAgainForTests } from "../enquiry-send-key.js";

// ---------------------------------------------------------------------------
// One Send of a public enquiry is one enquiry (T-1050). Read off the requests
// the browser makes: the key each one carries, whatever became of the last.
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { submitGuestEnquiry } = await import("../configurations.js");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const STORED = "venviewer_enquiry_sends";
const WORDS = { venueSlug: "trades-hall-glasgow", email: "guest@example.test", name: "TEST ONLY Ailsa", message: "TEST ONLY our wedding, 120 of us" } as const;

function answer(status: number, body: unknown): Response {
  return { ok: status < 400, status, json: () => Promise.resolve(body), headers: new Headers() } as Response;
}

const arrives = (): Promise<Response> =>
  Promise.resolve(answer(201, { data: { enquiryId: "0e0e0e0e-0000-4000-8000-000000000001", message: "Your enquiry has been sent to the events team" } }));
const refuses = (): Promise<Response> => Promise.resolve(answer(429, { error: "Too many", code: "RATE_LIMITED" }));
const goesUnanswered = (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch"));

/** The key of each request so far, in order. */
function keys(): string[] {
  return fetchMock.mock.calls.map((call) => {
    const headers = (call[1] as RequestInit).headers as Record<string, string>;
    const key = headers["Idempotency-Key"];
    if (key === undefined) throw new Error("The request carries no key");
    return key;
  });
}

/** Sends, and lets the form's own handling of a failure go: what matters here is the next request. */
async function send(outcome: () => Promise<Response>, input: Parameters<typeof submitGuestEnquiry>[0] = WORDS): Promise<void> {
  fetchMock.mockImplementationOnce(outcome);
  await submitGuestEnquiry(input).catch((error: unknown) => {
    if (!(error instanceof ApiError)) throw error;
  });
}

beforeEach(() => {
  fetchMock.mockReset();
  _forgetEnquirySendsForTests();
});

afterEach(() => { vi.restoreAllMocks(); });

describe("the key a Send of a public enquiry carries", () => {
  it("is the one it had when the same words are sent again after no answer, however long the form was open", async () => {
    await send(goesUnanswered, { ...WORDS, trap: "", openMs: 9_000 });
    await send(() => Promise.resolve(answer(503, { error: "Unavailable", code: "UNAVAILABLE" })), { ...WORDS, trap: "", openMs: 40_000 });
    await send(arrives, { ...WORDS, trap: "", openMs: 61_000 });
    const [first, second, third] = keys();
    expect(first).toMatch(UUID);
    expect([second, third]).toEqual([first, first]);
  });

  it("is a new one for other words, and for the same words once they have arrived", async () => {
    await send(goesUnanswered);
    await send(goesUnanswered, { ...WORDS, message: "TEST ONLY our wedding, 130 of us" });
    await send(arrives);
    await send(arrives);
    const [first, changed, again, another] = keys();
    expect(again).toBe(first);
    expect(changed).not.toBe(first);
    expect(another).not.toBe(first);
    expect(another).not.toBe(changed);
  });

  it("is kept through a refusal when the Send before it had no answer, and not otherwise", async () => {
    await send(refuses);
    await send(goesUnanswered);
    await send(refuses);
    await send(arrives);
    const [refused, unanswered, refusedAfter, last] = keys();
    expect(unanswered).not.toBe(refused);
    expect([refusedAfter, last]).toEqual([unanswered, unanswered]);
  });

  it("is the same for one pressed again while the first is still on its way", async () => {
    let arriveLate: () => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { arriveLate = () => { void arrives().then(resolve); }; }));
    const late = submitGuestEnquiry(WORDS);
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    await send(goesUnanswered);
    arriveLate();
    await late;
    const [first, second] = keys();
    expect(second).toBe(first);
  });

  it("goes with the next Send when a form stopped waiting for the answer, which no page can hear any more", async () => {
    vi.useFakeTimers();
    try {
      // The API says nothing; the browser gives the request up when it is told to.
      fetchMock.mockImplementationOnce((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => { reject(new DOMException("The user aborted a request.", "AbortError")); });
      }));
      const ended = vi.fn();
      const waiting = submitGuestEnquiry(WORDS, { stopAfterMs: 35_000 }).catch(ended);
      await vi.advanceTimersByTimeAsync(34_999);
      expect(ended).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(ended).toHaveBeenCalledTimes(1);
      await waiting;
      fetchMock.mockImplementationOnce(arrives);
      await submitGuestEnquiry(WORDS, { stopAfterMs: 35_000 });
      const [first, second] = keys();
      expect(second).toBe(first);
      // Answered in time: nothing is left counting.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is waited for as long as it takes where the form goes on listening", async () => {
    vi.useFakeTimers();
    try {
      let arriveLate: () => void = () => undefined;
      fetchMock.mockImplementationOnce(() => new Promise<Response>((resolve) => { arriveLate = () => { void arrives().then(resolve); }; }));
      const late = submitGuestEnquiry(WORDS);
      await vi.advanceTimersByTimeAsync(120_000);
      expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal?.aborted).toBe(false);
      arriveLate();
      await expect(late).resolves.toMatchObject({ enquiryId: "0e0e0e0e-0000-4000-8000-000000000001" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("is still the same when the page was loaded again, and the browser holds none of the person's words", async () => {
    await send(goesUnanswered);
    const kept = window.sessionStorage.getItem(STORED);
    expect(kept).not.toBeNull();
    for (const word of ["guest@example.test", "Ailsa", "wedding"]) expect(kept).not.toContain(word);
    _loadPageAgainForTests();
    await send(arrives);
    const [first, second] = keys();
    expect(second).toBe(first);
    // Arrived: nothing of it stays.
    expect(window.sessionStorage.getItem(STORED)).toBeNull();
  });

  it("is still the same on this page where the browser refuses its storage, and a broken store costs nobody their enquiry", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new DOMException("refused", "SecurityError"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("refused", "SecurityError"); });
    await send(goesUnanswered);
    await send(arrives);
    vi.restoreAllMocks();
    window.sessionStorage.setItem(STORED, "{not json");
    _loadPageAgainForTests();
    await send(arrives);
    const [first, second, third] = keys();
    expect(second).toBe(first);
    expect(third).toMatch(UUID);
  });
});

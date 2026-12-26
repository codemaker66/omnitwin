import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ANSWER_AHEAD_MS, ANSWER_KEEPS_MS, forgetAnswersAhead, peekAhead } from "../answers-ahead.js";
import { _resetTokenGetterForTests, setTokenGetter } from "../auth-bridge.js";
import { api, askPageAhead } from "../client.js";

// ---------------------------------------------------------------------------
// What a page will ask first is asked as its link goes down, and handed to the
// page as it asks the same thing. The page must never be given an answer older
// than a change, nor one that was given to someone else.
// ---------------------------------------------------------------------------

const PATH = "/calendar?venueId=venue-1";
const Words = z.string();
const fetchMock = vi.fn<typeof fetch>();
const answers = (words: string, status = 200): Response => new Response(JSON.stringify({ data: words }), { status });
const asks = (): number => fetchMock.mock.calls.length;

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(() => Promise.resolve(answers(`answer ${String(asks())}`)));
  vi.stubGlobal("fetch", fetchMock);
  setTokenGetter(() => Promise.resolve("token-a"));
});
afterEach(() => {
  forgetAnswersAhead();
  _resetTokenGetterForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("an answer asked for at the press", () => {
  it("is handed to the page as it asks, once, and was asked for as the page would", async () => {
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    expect(await api.get(PATH, Words)).toBe("answer 1");
    expect(asks()).toBe(1);
    expect(await api.get(PATH, Words)).toBe("answer 2");
    const headers = fetchMock.mock.calls.map(([, init]) => new Headers(init?.headers).get("Authorization"));
    expect(headers).toEqual(["Bearer token-a", "Bearer token-a"]);
  });

  it("is waited for when it is still on its way", async () => {
    let arrive: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    askPageAhead([PATH]);
    const page = api.get(PATH, Words);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    arrive(answers("late"));
    expect(await page).toBe("late");
    expect(asks()).toBe(1);
  });

  it("is never handed to someone else who has signed in since", async () => {
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    setTokenGetter(() => Promise.resolve("token-b"));
    expect(await api.get(PATH, Words)).toBe("answer 2");
    expect(new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe("Bearer token-b");
  });

  it("is not shown after a change made since, nor when it was read while one was being made", async () => {
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    await api.post("/bookings", {}, undefined, Words);
    expect(await api.get(PATH, Words)).toBe("answer 3");

    let made: (response: Response) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { made = resolve; }));
    const change = api.patch("/bookings/1", {}, Words);
    await vi.waitFor(() => { expect(asks()).toBe(4); });
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(5); });
    made(answers("made"));
    await change;
    expect(await api.get(PATH, Words)).toBe("answer 6");
  });

  // The answer has come, and the page opens while the change is still on its way.
  it("is let go as a change is sent, not only once it has been made", async () => {
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
    void api.post("/bookings", {}, undefined, Words);
    await vi.waitFor(() => { expect(asks()).toBe(2); });
    expect(await api.get(PATH, Words)).toBe("answer 3");
  });

  it("is as good as new when the page gets it, or not given at all: the page says it read at that moment", async () => {
    vi.useFakeTimers();
    askPageAhead([PATH]);
    await vi.advanceTimersByTimeAsync(ANSWER_KEEPS_MS);
    expect(await api.get(PATH, Words)).toBe("answer 1");
    askPageAhead([PATH]);
    await vi.advanceTimersByTimeAsync(ANSWER_KEEPS_MS + 1);
    expect(await api.get(PATH, Words)).toBe("answer 3");
    // Nor when the device's clock was set back in between, and nobody can tell how old it is.
    askPageAhead([PATH]);
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() - 60_000);
    expect(await api.get(PATH, Words)).toBe("answer 5");
  });

  it("is not waited for long after the press, and never past the next one", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
    askPageAhead([PATH]);
    await vi.advanceTimersByTimeAsync(ANSWER_AHEAD_MS);
    expect(await api.get(PATH, Words)).toBe("answer 2");
    askPageAhead([PATH]);
    askPageAhead(["/clients/recent"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(asks()).toBe(4);
    expect(await api.get(PATH, Words)).toBe("answer 5");
  });

  it("asks for more of its page, but nothing once its answers have been let go", async () => {
    vi.useFakeTimers();
    const askMore = askPageAhead([PATH]);
    askMore(["/clients/recent"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await api.get("/clients/recent", Words)).toBe("answer 2");
    // An answer that says what to ask next may come after the five seconds. What was asked then would lie
    // here until someone asked the same thing, however much later.
    await vi.advanceTimersByTimeAsync(ANSWER_AHEAD_MS);
    askMore([PATH]);
    await vi.advanceTimersByTimeAsync(0);
    expect(asks()).toBe(2);
    expect(await api.get(PATH, Words)).toBe("answer 3");
    // Nor for a page that another press has replaced.
    askPageAhead(["/clients/upcoming"]);
    askMore([PATH]);
    await vi.advanceTimersByTimeAsync(0);
    expect(asks()).toBe(4);
  });

  it.each([
    ["the line was down", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the API refused or failed", () => Promise.resolve(answers("no", 503))],
  ])("is asked for again by the page when %s, and the page says how that went", async (_why, failing) => {
    fetchMock.mockImplementationOnce(failing);
    askPageAhead([PATH]);
    expect(await api.get(PATH, Words)).toBe("answer 2");
    fetchMock.mockImplementation(() => Promise.reject(new TypeError("Failed to fetch")));
    askPageAhead([PATH]);
    await expect(api.get(PATH, Words)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("is handed over as it is when the API says that too much is asked: asking again at once would make it worse", async () => {
    fetchMock.mockImplementationOnce(() => Promise.resolve(answers("slow down", 429)));
    askPageAhead([PATH]);
    await expect(api.get(PATH, Words)).rejects.toMatchObject({ status: 429 });
    expect(asks()).toBe(1);
  });

  it("may be looked at and is still the page's, and a refusal tells whoever looks nothing", async () => {
    askPageAhead([PATH]);
    expect(await peekAhead(PATH)).toEqual({ data: "answer 1" });
    expect(await api.get(PATH, Words)).toBe("answer 1");
    fetchMock.mockImplementationOnce(() => Promise.resolve(answers("slow down", 429)));
    askPageAhead([PATH]);
    expect(await peekAhead(PATH)).toBeUndefined();
    await expect(api.get(PATH, Words)).rejects.toMatchObject({ status: 429 });
    expect(asks()).toBe(2);
  });

  // Read from the line at the moment the page asks, it would come some tasks later, and the browser would
  // have drawn the page without it.
  it("is in the page's hands before the browser does anything else, when all of it is here", async () => {
    const line = new TextEncoder().encode(JSON.stringify({ data: "the day" }));
    // As a browser reads from its line: nothing until it is asked for, and then a task later.
    const fromTheLine = new ReadableStream<Uint8Array>({
      async pull(piece) {
        await new Promise((come) => { setImmediate(come); });
        piece.enqueue(line);
        piece.close();
      },
    }, { highWaterMark: 0 });
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response(fromTheLine)));
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    await new Promise((come) => { setTimeout(come, 20); });
    const order: string[] = [];
    const browser = new Promise<void>((done) => { setImmediate(() => { order.push("the browser draws"); done(); }); });
    await Promise.all([browser, api.get(PATH, Words).then((words) => { order.push(words); })]);
    expect(order).toEqual(["the day", "the browser draws"]);
    expect(asks()).toBe(1);
  });

  it("stops being waited for when its page has gone", async () => {
    fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
    askPageAhead([PATH]);
    const page = new AbortController();
    const reading = api.get(PATH, Words, page.signal);
    page.abort();
    await expect(reading).rejects.toMatchObject({ name: "AbortError" });
    expect(asks()).toBe(1);
  });

  it("is only for a plain signed-in reading", async () => {
    askPageAhead([PATH]);
    await vi.waitFor(() => { expect(asks()).toBe(1); });
    expect(await api.get(PATH, Words, undefined, { headers: { "X-As-Written": "1" } })).toBe("answer 2");
    expect(await api.getPublic(PATH, Words)).toBe("answer 3");
    expect(await api.get(PATH, Words)).toBe("answer 1");
  });
});

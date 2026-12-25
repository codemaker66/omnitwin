import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { forgetAnswersAhead } from "../answers-ahead.js";
import { _resetTokenGetterForTests, setTokenGetter } from "../auth-bridge.js";
import { api, ApiError, askPageAhead } from "../client.js";
import { READING_LIMIT_MS } from "../reading-limit.js";

// ---------------------------------------------------------------------------
// A line that dies without a word leaves a reading without an answer for good.
// It ends after READING_LIMIT_MS of silence, with words a person can use. What
// still comes is never cut off, and a change is never touched.
// ---------------------------------------------------------------------------

const PATH = "/venues/venue-1/day";
const Words = z.string();
const fetchMock = vi.fn<typeof fetch>();

/** A request on a line that has gone dead: it ends only when it is stopped. */
const silence: typeof fetch = (_url, init) => new Promise((_resolve, reject) => {
  init?.signal?.addEventListener("abort", () => { reject(init.signal?.reason as Error); });
});

/** An answer whose body comes by hand. */
function begun(status = 200): { readonly response: Response; readonly send: (text: string) => void; readonly finish: () => void } {
  let line: ReadableStreamDefaultController<Uint8Array> | undefined;
  const body = new ReadableStream<Uint8Array>({ start: (controller) => { line = controller; } });
  const bytes = new TextEncoder();
  return {
    response: new Response(body, { status, headers: { "Content-Type": "application/json" } }),
    send: (text) => { line?.enqueue(bytes.encode(text)); },
    finish: () => { line?.close(); },
  };
}

/** What has become of it so far. */
function followed<T>(asked: Promise<T>): { readonly now: () => unknown } {
  let now: unknown = "waiting";
  asked.then((value) => { now = value; }, (error: unknown) => { now = error; });
  return { now: () => now };
}

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const NO_ANSWER = { name: "ApiError", status: 0, code: "NETWORK_ERROR", message: "No answer came. Try again in a moment." };

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  setTokenGetter(() => Promise.resolve("token-a"));
});
afterEach(() => {
  forgetAnswersAhead();
  _resetTokenGetterForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a reading that nobody answers", () => {
  it("ends after 35 seconds of silence, stops the request, and says that no answer came", async () => {
    fetchMock.mockImplementation(silence);
    const page = followed(api.get(PATH, Words));
    await pass(READING_LIMIT_MS - 1);
    expect(page.now()).toBe("waiting");
    await pass(1);
    expect(page.now()).toBeInstanceOf(ApiError);
    expect(page.now()).toMatchObject(NO_ANSWER);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    // The server lets go of a request after 30 seconds without a word of its own.
    expect(READING_LIMIT_MS).toBe(35_000);
  });

  it("ends as long after the last piece of an answer that stands still", async () => {
    const answer = begun();
    fetchMock.mockResolvedValue(answer.response);
    const page = followed(api.getPublic(PATH, Words));
    await pass(20_000);
    answer.send('{"data":"half of');
    await pass(READING_LIMIT_MS - 1);
    expect(page.now()).toBe("waiting");
    await pass(1);
    expect(page.now()).toMatchObject(NO_ANSWER);
  });

  it("ends when the sign-in service gives no answer, before anything was asked", async () => {
    setTokenGetter(() => new Promise(() => undefined));
    const page = followed(api.get(PATH, Words));
    await pass(READING_LIMIT_MS);
    expect(page.now()).toMatchObject(NO_ANSWER);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("ends when the question was asked ahead of the page and nothing came", async () => {
    fetchMock.mockImplementation(silence);
    askPageAhead([PATH]);
    const page = followed(api.get(PATH, Words));
    await pass(READING_LIMIT_MS);
    expect(page.now()).toMatchObject(NO_ANSWER);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("ends when an answer that was asked for ahead stands still, and lets go of it", async () => {
    const letGo = vi.fn();
    fetchMock.mockResolvedValue(new Response(new ReadableStream({ cancel: letGo })));
    askPageAhead([PATH]);
    const page = followed(api.get(PATH, Words));
    await pass(READING_LIMIT_MS);
    expect(page.now()).toMatchObject(NO_ANSWER);
    expect(letGo).toHaveBeenCalledTimes(1);
  });

  it("keeps what a refusal said with its status when its words stand still", async () => {
    fetchMock.mockResolvedValue(begun(404).response);
    const page = followed(api.get(PATH, Words));
    await pass(READING_LIMIT_MS);
    expect(page.now()).toMatchObject({ status: 404, message: "That did not work (error 404)." });
  });
});

describe("what is not cut off", () => {
  it("an answer that comes slowly, however long it takes", async () => {
    const answer = begun();
    fetchMock.mockResolvedValue(answer.response);
    const page = followed(api.get(PATH, Words));
    answer.send('{"data":"');
    for (const letter of "a slow line") {
      await pass(READING_LIMIT_MS - 1_000);
      answer.send(letter);
    }
    answer.send('"}');
    answer.finish();
    await pass(0);
    expect(page.now()).toBe("a slow line");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("letters that are split between two pieces", async () => {
    const said = new TextEncoder().encode('{"data":"Café"}');
    const body = new ReadableStream<Uint8Array>({ start: (line) => { line.enqueue(said.slice(0, 13)); line.enqueue(said.slice(13)); line.close(); } });
    fetchMock.mockResolvedValue(new Response(body));
    expect(await api.get(PATH, Words)).toBe("Café");
  });

  it("a change, for which its own screen decides how long to wait", async () => {
    fetchMock.mockImplementation(silence);
    const saves = [
      followed(api.post(PATH, {}, false, Words)), followed(api.put(PATH, {}, Words)),
      followed(api.patch(PATH, {}, Words)), followed(api.delete(PATH, Words)),
    ];
    await pass(READING_LIMIT_MS * 10);
    expect(saves.map((save) => save.now())).toEqual(["waiting", "waiting", "waiting", "waiting"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a reading whose page slept: the answer that came meanwhile is taken first", async () => {
    const answer = begun();
    fetchMock.mockImplementation(() => new Promise((resolve) => { setTimeout(() => { resolve(answer.response); }, 60_001); }));
    const page = followed(api.get(PATH, Words));
    await pass(1_000);
    // The phone was locked for ten minutes. The timer comes late, and the answer after it.
    vi.setSystemTime(Date.now() + 10 * 60_000);
    await pass(READING_LIMIT_MS);
    expect(page.now()).toBe("waiting");
    await pass(25_000);
    answer.send('{"data":"while you were away"}');
    answer.finish();
    await pass(0);
    expect(page.now()).toBe("while you were away");
  });
});

describe("a reading that its page stops", () => {
  it("fails with the page's own reason, at once and in the same way as before", async () => {
    fetchMock.mockImplementation(silence);
    const leaving = new AbortController();
    const page = followed(api.get(PATH, Words, leaving.signal));
    await pass(1_000);
    const reason = new DOMException("left the page", "AbortError");
    leaving.abort(reason);
    await pass(0);
    expect(page.now()).toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fails so in the middle of an answer too", async () => {
    const answer = begun();
    fetchMock.mockResolvedValue(answer.response);
    const leaving = new AbortController();
    const page = followed(api.get(PATH, Words, leaving.signal));
    answer.send('{"data":');
    await pass(1_000);
    leaving.abort();
    await pass(0);
    expect(page.now()).toMatchObject({ name: "AbortError" });
    expect(page.now()).not.toBeInstanceOf(ApiError);
  });

  it("asks nothing when it was stopped beforehand", async () => {
    fetchMock.mockImplementation((_url, init) => (init?.signal?.aborted === true ? Promise.reject(init.signal.reason as Error) : Promise.resolve(new Response('{"data":"read"}'))));
    const page = followed(api.get(PATH, Words, AbortSignal.abort()));
    await pass(0);
    expect(page.now()).toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves nothing listening on a signal that lives on", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('{"data":"read"}')));
    const page = new AbortController();
    const listens = vi.spyOn(page.signal, "addEventListener");
    const lets = vi.spyOn(page.signal, "removeEventListener");
    expect(await api.get(PATH, Words, page.signal)).toBe("read");
    expect(listens).toHaveBeenCalled();
    expect(lets.mock.calls.map(([, listener]) => listener)).toEqual(listens.mock.calls.map(([, listener]) => listener));
    expect(vi.getTimerCount()).toBe(0);
  });
});

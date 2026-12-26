import { describe, it, expect, beforeEach, vi } from "vitest";
import { z } from "zod";

// ---------------------------------------------------------------------------
// API client tests — Clerk-based token retrieval via auth-bridge module
// ---------------------------------------------------------------------------

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const IdSchema = z.object({ id: z.number() });
const NameSchema = z.object({ name: z.string() });
const OkSchema = z.object({ ok: z.boolean() });

// Must import AFTER stubbing fetch
const { api, ApiError, plainFailureWords, reachedButUnread, saysItMayHaveGoneThrough, withoutAnotherGo } = await import("../api/client.js");
const { setTokenGetter, _resetTokenGetterForTests } = await import("../api/auth-bridge.js");
const { saveMayHaveLanded } = await import("../lib/may-have-landed.js");

function jsonResponse(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(data),
    headers: new Headers(),
  } as Response;
}

beforeEach(() => {
  fetchMock.mockReset();
  // Reset auth-bridge module state between tests so leftover token
  // getters from prior tests don't bleed into the next case.
  _resetTokenGetterForTests();
});

describe("request content type", () => {
  it.each(["GET", "POST", "DELETE"] as const)("does not declare JSON for a bodyless %s request", async (method) => {
    setTokenGetter(() => Promise.resolve("session-token"));
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));

    if (method === "GET") await api.get("/test", OkSchema);
    else if (method === "POST") await api.post("/test", undefined, false, OkSchema);
    else await api.delete("/configurations/test/review/viewers/self");

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe(method);
    expect(init.body).toBeUndefined();
    expect(new Headers(init.headers).has("Content-Type")).toBe(false);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer session-token");
  });

  it.each([null, {}, { name: "Updated" }])("declares JSON when sending %j, preserving command identity", async (body) => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));
    await api.patch("/test", body, OkSchema, { idempotencyKey: "command-id" });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(JSON.stringify(body));
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(new Headers(init.headers).get("Idempotency-Key")).toBe("command-id");
  });
});

describe("api.patch", () => {
  it("hands the caller's abort signal on to fetch, so a save that is given up on is called off", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));
    const limit = new AbortController();
    await api.patch("/test", { name: "Wedding breakfast" }, OkSchema, { signal: limit.signal });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.signal).toBe(limit.signal);
  });
});

describe("api.get", () => {
  it("stops the request when its caller does", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => { reject(init.signal?.reason as Error); });
    }));

    const asked = api.get("/test", IdSchema, controller.signal);
    await vi.waitFor(() => { expect(fetchMock).toHaveBeenCalledTimes(1); });
    controller.abort();

    await expect(asked).rejects.toBe(controller.signal.reason);
  });

  it("attaches Authorization header when Clerk token available", async () => {
    setTokenGetter(() => Promise.resolve("clerk-session-token"));
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: 1 } }));

    await api.get("/test", IdSchema);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBe("Bearer clerk-session-token");
  });

  it("omits Authorization header when no Clerk session", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: 1 } }));

    await api.get("/test", IdSchema);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBeUndefined();
  });

  it("omits Authorization header when getToken returns null", async () => {
    setTokenGetter(() => Promise.resolve(null));
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: 1 } }));

    await api.get("/test", IdSchema);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBeUndefined();
  });

  it("unwraps { data } envelope", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { name: "Test" } }));

    const result = await api.get("/test", NameSchema);
    expect(result).toEqual({ name: "Test" });
  });
});

describe("api.getEnvelope", () => {
  const PageSchema = z.object({ data: z.array(IdSchema), meta: z.object({ total: z.number() }) });

  it("validates and returns the whole envelope, paging metadata included", async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: 1 }], meta: { total: 3 } }));

    const result = await api.getEnvelope("/items?limit=1", PageSchema, controller.signal);

    expect(result).toEqual({ data: [{ id: 1 }], meta: { total: 3 } });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/items\?limit=1$/u);
    expect(init.signal?.aborted).toBe(false);
  });

  it("is stopped when its caller stops it beforehand", async () => {
    await expect(api.getEnvelope("/items", PageSchema, AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an envelope without the metadata its schema requires", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: 1 }] }));

    await expect(api.getEnvelope("/items", PageSchema)).rejects.toMatchObject({ code: "RESPONSE_VALIDATION_ERROR" });
  });
});

describe("error handling", () => {
  it("reads a nested failure message without object coercion and retains its code and details", async () => {
    const details = { expectedRevision: 1, actualRevision: 2 };
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: "This preview is read-only.", code: "READ_ONLY", details } }, 405));
    await expect(api.post("/configurations/demo/objects/batch", {})).rejects.toMatchObject({
      status: 405, message: "This preview is read-only.", code: "READ_ONLY", details,
    });
  });

  it("preserves the canonical flat conflict envelope and its details", async () => {
    const details = { expectedRevision: 1, actualRevision: 2 };
    fetchMock.mockResolvedValue(jsonResponse({ error: "Configuration changed.", code: "CONFLICT", details }, 409));
    await expect(api.patch("/configurations/demo", {})).rejects.toMatchObject({
      status: 409, message: "Configuration changed.", code: "CONFLICT", details,
    });
  });

  it("retains a top-level code and details when a nested error only supplies the message", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: { message: "Please retry." }, code: "UNAVAILABLE", details: null }, 503));
    await expect(api.get("/test")).rejects.toMatchObject({ status: 503, message: "Please retry.", code: "UNAVAILABLE", details: null });
  });

  it.each([null, [], 42, { error: {}, code: {} }, { error: "  ", code: ["INVALID"] }])("handles malformed failure JSON without coercion: %j", async (body) => {
    fetchMock.mockResolvedValue(jsonResponse(body, 502));
    await expect(api.get("/test")).rejects.toMatchObject({ status: 502, message: "That did not work (error 502). Try again in a moment.", code: "UNKNOWN" });
  });

  it("uses a readable top-level message when a proxy supplies no string error", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ message: "Request was rejected.", code: "REJECTED" }, 400));
    await expect(api.get("/test")).rejects.toMatchObject({ status: 400, message: "Request was rejected.", code: "REJECTED" });
  });

  it("reports the HTTP failure when its response body is not JSON", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502, json: () => Promise.reject(new SyntaxError("Unexpected '<'")), headers: new Headers() } as Response);
    await expect(api.get("/test")).rejects.toMatchObject({ status: 502, message: "That did not work (error 502). Try again in a moment.", code: "UNKNOWN" });
  });

  it("throws ApiError on 400", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Bad input", code: "VALIDATION_ERROR" }, 400));

    await expect(api.get("/test")).rejects.toThrow(ApiError);
    try {
      await api.get("/test");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as InstanceType<typeof ApiError>;
      expect(apiErr.status).toBe(400);
      expect(apiErr.message).toBe("Bad input");
      expect(apiErr.code).toBe("VALIDATION_ERROR");
    }
  });

  it("throws ApiError on 500", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: "Server error", code: "INTERNAL" }, 500));

    await expect(api.get("/test")).rejects.toThrow(ApiError);
  });

  it("throws ApiError on network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(api.get("/test")).rejects.toThrow(ApiError);
    try {
      await api.get("/test");
    } catch (err) {
      const apiErr = err as InstanceType<typeof ApiError>;
      expect(apiErr.status).toBe(0);
      expect(apiErr.code).toBe("NETWORK_ERROR");
    }
  });
});

// Every desk shows an error's message as it comes, so a failure that brings
// no words of its own is said in plain words, and asks for another go only
// where another go can help. What code goes by (the status, the code and the
// details) stays as it was, and the request is kept beside them, out of the
// sentence.
describe("a failure in plain words", () => {
  const CONFIG = "11111111-2222-4333-8444-555555555555";
  const UNREADABLE = "Something went wrong at our end. Try again in a moment.";
  const UNREADABLE_CHANGE = "It reached us, but the answer could not be read. Reload to see where it stands before you try again.";

  async function failureOf(call: Promise<unknown>): Promise<InstanceType<typeof ApiError>> {
    const failure: unknown = await call.then(() => null, (error: unknown) => error);
    if (!(failure instanceof ApiError)) throw new Error("the call did not fail with an ApiError");
    return failure;
  }

  it("says an answer it cannot read in plain words, with the request beside the sentence and the issues as its details", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: "seven" } }));
    const failure = await failureOf(api.get(`/calendar?venueId=${CONFIG}`, IdSchema));
    expect(failure.message).toBe(UNREADABLE);
    expect(failure).toMatchObject({ status: 0, code: "RESPONSE_VALIDATION_ERROR", request: `GET /calendar?venueId=${CONFIG}`, body: undefined });
    expect(failure.details).toMatchObject([{ code: "invalid_type", path: ["id"] }]);
  });

  it.each([
    ["POST", () => api.post(`/public/configurations/${CONFIG}/objects/batch`, {}, true, OkSchema)],
    ["PUT", () => api.put(`/configurations/${CONFIG}`, {}, OkSchema)],
    ["PATCH", () => api.patch(`/configurations/${CONFIG}`, {}, OkSchema)],
    ["DELETE", () => api.delete(`/configurations/${CONFIG}`, OkSchema)],
  ])("tells someone whose %s went through to look before sending it again, never naming its address", async (method, call) => {
    // The API answered 2xx, so it has the change: the words never ask for it again blind.
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: "yes" } }));
    const failure = await failureOf(call());
    expect(failure.message).toBe(UNREADABLE_CHANGE);
    expect(failure.message).not.toMatch(/try again in a moment/iu);
    expect(failure.message).not.toContain(CONFIG);
    expect(failure).toMatchObject({ status: 0, code: "RESPONSE_VALIDATION_ERROR" });
    expect(failure.request?.startsWith(`${method} /`)).toBe(true);
  });

  // The connection drops as the API answers, or something in front of it answers with a page of its own: the change may
  // be made or never have come to the API. What the browser says of such an answer is for nobody to read.
  const CUT_SHORT = [
    ["cut off", () => new TypeError("network error")],
    ["empty", () => new SyntaxError("Unexpected end of JSON input")],
    ["as a page", () => new SyntaxError("Unexpected token '<'")],
  ] as const;
  function cutShort(cause: Error): Response {
    return { ok: true, status: 200, json: () => Promise.reject(cause), headers: new Headers() } as Response;
  }

  it.each(CUT_SHORT)("says that a change whose answer came %s may or may not have gone through, never that it reached us", async (_how, cause) => {
    for (const call of [() => api.post("/test", {}), () => api.put("/test", {}), () => api.patch("/test", {}), () => api.delete("/test")]) {
      fetchMock.mockResolvedValue(cutShort(cause()));
      const failure: unknown = await call().then(() => null, (error: unknown) => error);
      expect(failure).not.toBeInstanceOf(ApiError);
      expect(failure).toMatchObject({ message: "No clear answer came back. It may or may not have gone through." });
      expect(reachedButUnread(failure)).toBe(false);
      expect(saysItMayHaveGoneThrough(failure)).toBe(true);
    }
  });

  it.each(CUT_SHORT)("says an answer to a read that came %s in plain words, and leaves it one that can be asked again", async (_how, cause) => {
    fetchMock.mockResolvedValue(cutShort(cause()));
    const failure: unknown = await api.get("/test").then(() => null, (error: unknown) => error);
    expect(failure).not.toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ message: UNREADABLE });
  });

  it("leaves a change that its own page stopped as it was, whatever part of the answer had come", async () => {
    const stopped = new AbortController();
    const cause = new DOMException("The user aborted a request.", "AbortError");
    fetchMock.mockResolvedValue({ ok: true, status: 200, headers: new Headers(), json: () => { stopped.abort(); return Promise.reject(cause); } } as Response);
    await expect(api.post("/test", {}, false, undefined, { signal: stopped.signal })).rejects.toBe(cause);
  });

  // The page stops its request before any answer has come. As the browser's own fetch does, this one fails only when the
  // signal it was handed is stopped: a method that dropped the signal would get an answer here.
  function stoppedOnTheWay(cause: Error, reason?: Error): AbortSignal {
    const stopped = new AbortController();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      stopped.abort(reason);
      return init.signal?.aborted === true ? Promise.reject(cause) : Promise.resolve(jsonResponse({ data: { ok: true } }));
    });
    return stopped.signal;
  }

  it("hands on what stopped a reading, and does not call it a network error", async () => {
    const cause = new DOMException("The user aborted a request.", "AbortError");
    await expect(api.get("/test", OkSchema, stoppedOnTheWay(cause))).rejects.toBe(cause);
  });

  it.each([
    ["getPublic", (signal: AbortSignal) => api.getPublic("/test", OkSchema, signal)],
    ["getPublicEnvelope", (signal: AbortSignal) => api.getPublicEnvelope("/test", OkSchema, signal)],
    ["getEnvelope", (signal: AbortSignal) => api.getEnvelope("/test", OkSchema, signal)],
  ])("does the same for every other way to read (%s)", async (_name, read) => {
    const cause = new DOMException("The user aborted a request.", "AbortError");
    await expect(read(stoppedOnTheWay(cause))).rejects.toBe(cause);
  });

  it("hands on the reason a page gave for stopping its reading, whatever that reason is called", async () => {
    const reason = new Error("Another venue was chosen.");
    await expect(api.get("/test", OkSchema, stoppedOnTheWay(reason, reason))).rejects.toBe(reason);
  });

  // Stopping a request does not call it back: the API may have made the change. A screen reads this very failure as "may
  // have arrived" and keeps the person's words, so a stopped change never fails as a stopped reading does.
  it.each([
    ["POST", (signal: AbortSignal) => api.post("/test", {}, false, OkSchema, { signal })],
    ["PUT", (signal: AbortSignal) => api.put("/test", {}, OkSchema, { signal })],
    ["PATCH", (signal: AbortSignal) => api.patch("/test", {}, OkSchema, { signal })],
  ])("still counts a change that its page stopped as one that may have arrived (%s)", async (_method, change) => {
    const reason = new Error("The save took too long.");
    for (const [cause, given] of [[new DOMException("The user aborted a request.", "AbortError"), undefined], [reason, reason]] as const) {
      const failure = await failureOf(change(stoppedOnTheWay(cause, given)));
      expect(failure).toMatchObject({ status: 0, code: "NETWORK_ERROR", message: "Network error — check your connection" });
      expect(saveMayHaveLanded(failure)).toBe(true);
    }
  });

  it("calls a reading without a signal a network error, however it failed", async () => {
    for (const cause of [new TypeError("Failed to fetch"), new DOMException("The operation was aborted.", "AbortError")]) {
      fetchMock.mockRejectedValue(cause);
      expect(await failureOf(api.get("/test", OkSchema))).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    }
  });

  it("calls a lost connection a network error even when the page has a signal", async () => {
    // The second is a request that the browser gave up on by itself: the page did not stop it, so its person is told.
    for (const cause of [new TypeError("Failed to fetch"), new DOMException("The operation was aborted.", "AbortError")]) {
      fetchMock.mockRejectedValue(cause);
      const failure = await failureOf(api.get("/test", OkSchema, new AbortController().signal));
      expect(failure).toMatchObject({ status: 0, code: "NETWORK_ERROR", message: "Network error — check your connection" });
      expect(failure.details).toBe(cause);
    }
  });

  it.each([408, 425, 429, 500, 503])("gives the number of a failure that came with no words, and another go after a moment (%i)", async (status) => {
    fetchMock.mockResolvedValue(jsonResponse({ code: "LIMITED", details: { id: 7 } }, status));
    expect(await failureOf(api.get("/test"))).toMatchObject({
      message: `That did not work (error ${String(status)}). Try again in a moment.`, status, code: "LIMITED", details: { id: 7 }, request: "GET /test",
    });
  });

  it.each([400, 403, 404, 409, 413, 422])("gives the number of a refusal that came with no words, and no other go that would meet the same refusal (%i)", async (status) => {
    fetchMock.mockResolvedValue(jsonResponse({ code: "REFUSED", details: { id: 7 } }, status));
    expect(await failureOf(api.post("/test", {}))).toMatchObject({
      message: `That did not work (error ${String(status)}).`, status, code: "REFUSED", details: { id: 7 }, request: "POST /test",
    });
  });

  // A gateway gives up on an answer the API is still writing, and a server can fail after its commit: a change that met
  // one may be made, so it is never said not to have worked, nor asked for again blind.
  it.each([
    ["POST", () => api.post("/test", {})],
    ["PUT", () => api.put("/test", {})],
    ["PATCH", () => api.patch("/test", {})],
    ["DELETE", () => api.delete("/test")],
  ])("says of a %s that met a timeout or a server's failure that it may or may not have gone through", async (_method, call) => {
    for (const status of [408, 500, 502, 503, 504]) {
      fetchMock.mockResolvedValue(jsonResponse(null, status));
      expect((await failureOf(call())).message).toBe(`No clear answer came back (error ${String(status)}). It may or may not have gone through.`);
    }
  });

  it("asks for a change again after a moment when it met a limit, which made none", async () => {
    for (const status of [425, 429]) {
      fetchMock.mockResolvedValue(jsonResponse(null, status));
      expect((await failureOf(api.post("/test", {}))).message).toBe(`That did not work (error ${String(status)}). Try again in a moment.`);
    }
  });

  // What stands in front of the API gives no string code, and words that are not for the person reading.
  it("keeps the words of what stands in front of the API to itself, and says its own", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ status: "error", code: 502, message: "Application failed to respond" }, 502));
    expect(await failureOf(api.patch("/test", {}))).toMatchObject({
      message: "No clear answer came back (error 502). It may or may not have gone through.", status: 502, code: "UNKNOWN", request: "PATCH /test",
    });
    fetchMock.mockResolvedValue(jsonResponse({ status: "error", code: 502, message: "Application failed to respond" }, 502));
    expect((await failureOf(api.get("/test"))).message).toBe("That did not work (error 502). Try again in a moment.");
  });

  it.each([
    [429, "Too many requests - please slow down."],
    [500, "Internal server error."],
    [409, "Layout changed on the server. Reload before saving again."],
  ])("leaves the API's own sentence as it came (%i)", async (status, error) => {
    fetchMock.mockResolvedValue(jsonResponse({ error, code: "TOLD" }, status));
    expect(await failureOf(api.get("/test"))).toMatchObject({ message: error, status, code: "TOLD" });
  });
});

// A screen that puts these words inside its own sentence reads three things off
// the error: whether the API took the change, so the screen never says it
// failed; whether the words are the client's own for a change that may have
// gone through, which the screen then shows alone; and the words without their
// last sentence, so a screen that says around them what is in doubt and what to
// do next says nothing twice.
describe("the words inside a screen's own sentence", () => {
  async function failureOf(call: Promise<unknown>): Promise<unknown> {
    return call.then(() => null, (error: unknown) => error);
  }

  it.each([
    ["POST", () => api.post("/test", {}, false, OkSchema)],
    ["PUT", () => api.put("/test", {}, OkSchema)],
    ["PATCH", () => api.patch("/test", {}, OkSchema)],
    ["DELETE", () => api.delete("/test", OkSchema)],
  ])("knows a %s the API took whose answer could not be read", async (_method, call) => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: "yes" } }));
    expect(reachedButUnread(await failureOf(call()))).toBe(true);
  });

  it.each([
    ["a read whose answer could not be read", () => { fetchMock.mockResolvedValue(jsonResponse({ data: { ok: "yes" } })); return api.get("/test", OkSchema); }],
    ["a bare 502 to a change", () => { fetchMock.mockResolvedValue(jsonResponse(null, 502)); return api.post("/test", {}, false, OkSchema); }],
    ["the API's own refusal of a change", () => { fetchMock.mockResolvedValue(jsonResponse({ error: "Layout changed on the server.", code: "STALE" }, 409)); return api.post("/test", {}, false, OkSchema); }],
    ["no answer at all", () => { fetchMock.mockRejectedValue(new TypeError("Failed to fetch")); return api.post("/test", {}, false, OkSchema); }],
  ])("never takes %s for a change the API took", async (_case, call) => {
    expect(reachedButUnread(await failureOf(call()))).toBe(false);
  });

  it("never takes a test's own error of the same code for one", () => {
    expect(reachedButUnread(new ApiError(0, "Server returned an unexpected response shape", "RESPONSE_VALIDATION_ERROR"))).toBe(false);
    expect(reachedButUnread(new Error("It reached us, but the answer could not be read. Reload to see where it stands before you try again."))).toBe(false);
  });

  // The board's lists and the planner's Got it show such words alone, never after their own "Couldn’t…".
  it("knows its own words for a change that may have gone through, and no others", async () => {
    fetchMock.mockResolvedValue(jsonResponse(null, 502));
    expect(saysItMayHaveGoneThrough(await failureOf(api.post("/test", {})))).toBe(true);
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: "yes" } }));
    expect(saysItMayHaveGoneThrough(await failureOf(api.post("/test", {}, false, OkSchema)))).toBe(true);
    fetchMock.mockResolvedValue(jsonResponse(null, 502));
    expect(saysItMayHaveGoneThrough(await failureOf(api.get("/test")))).toBe(false);
    fetchMock.mockResolvedValue(jsonResponse({ error: "Internal server error.", code: "INTERNAL_ERROR" }, 500));
    expect(saysItMayHaveGoneThrough(await failureOf(api.post("/test", {})))).toBe(false);
    fetchMock.mockResolvedValue(jsonResponse(null, 403));
    expect(saysItMayHaveGoneThrough(await failureOf(api.post("/test", {})))).toBe(false);
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(saysItMayHaveGoneThrough(await failureOf(api.post("/test", {})))).toBe(false);
  });

  it.each([
    ["That did not work (error 502). Try again in a moment.", "That did not work (error 502)."],
    ["No clear answer came back (error 502). It may or may not have gone through.", "No clear answer came back (error 502)."],
    ["That did not work (error 429). Try again in a moment.", "That did not work (error 429)."],
    ["Something went wrong at our end. Try again in a moment.", "Something went wrong at our end."],
    ["That did not work (error 403).", "That did not work (error 403)."],
    ["It reached us, but the answer could not be read. Reload to see where it stands before you try again.", "It reached us, but the answer could not be read. Reload to see where it stands before you try again."],
    ["Someone else changed this at the same moment. Please try again.", "Someone else changed this at the same moment. Please try again."],
    ["Try again in a moment.", "Try again in a moment."],
  ])("leaves its own last sentence off %j for a screen that says what is in doubt and what to do", (words, left) => {
    expect(withoutAnotherGo(words)).toBe(left);
  });
});

// A screen that guests read says the API's catch-alls (its own failure, its limit on requests) in plain words, from
// their codes, and every other failure in its own words.
describe("a failure's words for guests", () => {
  async function failureOf(call: Promise<unknown>): Promise<unknown> {
    return call.then(() => null, (error: unknown) => error);
  }

  it.each([
    ["the API's own failure", { error: "Internal server error.", code: "INTERNAL_ERROR" }, 500, "No clear answer came back (error 500). It may or may not have gone through."],
    ["a route's own failure", { error: "Failed to create enquiry", code: "INTERNAL_ERROR" }, 500, "No clear answer came back (error 500). It may or may not have gone through."],
    ["the API's limit on requests", { error: "Too many requests — please slow down.", code: "RATE_LIMITED", details: { retryAfterSeconds: 42 } }, 429, "That did not work (error 429). Try again in a moment."],
  ])("says %s in plain words", async (_case, body, status, said) => {
    fetchMock.mockResolvedValue(jsonResponse(body, status));
    expect(plainFailureWords(await failureOf(api.delete("/test")))).toBe(said);
  });

  it.each([
    ["a route's sentence that says what to do", { error: "That note is not remembered with your account.", code: "NOT_FOUND" }, 404, "That note is not remembered with your account."],
    ["no database connection in time", { error: "Venviewer is too busy to do this just now. Try again in a moment.", code: "DB_POOL_FULL" }, 503, "Venviewer is too busy to do this just now. Try again in a moment."],
    ["a bare 502", null, 502, "No clear answer came back (error 502). It may or may not have gone through."],
  ])("leaves %s as it came", async (_case, body, status, said) => {
    fetchMock.mockResolvedValue(jsonResponse(body, status));
    expect(plainFailureWords(await failureOf(api.delete("/test")))).toBe(said);
  });

  it("leaves no answer and an answer it could not read in the client's own words, and has none for what is not an error", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(plainFailureWords(await failureOf(api.delete("/test")))).toBe("Network error — check your connection");
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: "yes" } }));
    expect(plainFailureWords(await failureOf(api.delete("/test", OkSchema))))
      .toBe("It reached us, but the answer could not be read. Reload to see where it stands before you try again.");
    expect(plainFailureWords("offline")).toBe("");
  });
});

describe("401 handling", () => {
  it("throws ApiError on 401 (Clerk handles session refresh)", async () => {
    setTokenGetter(() => Promise.resolve("expired-token"));
    fetchMock.mockResolvedValue(jsonResponse({ error: "Unauthorized" }, 401));

    await expect(api.get("/test")).rejects.toThrow(ApiError);
    try {
      await api.get("/test");
    } catch (err) {
      const apiErr = err as InstanceType<typeof ApiError>;
      expect(apiErr.status).toBe(401);
      expect(apiErr.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("api.post", () => {
  it("sends JSON body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));

    await api.post("/test", { email: "a@b.com" }, false, OkSchema);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ email: "a@b.com" }));
  });

  it("supports skipAuth for public endpoints", async () => {
    setTokenGetter(() => Promise.resolve("my-token"));
    fetchMock.mockResolvedValue(jsonResponse({ data: { ok: true } }));

    await api.post("/public/test", { email: "a" }, true, OkSchema);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)["Authorization"]).toBeUndefined();
  });
});

describe("api.delete", () => {
  it("handles 204 No Content", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 204, headers: new Headers() } as Response);

    await expect(api.delete("/test/1")).resolves.toBeUndefined();
  });
});

describe("graceful getToken errors", () => {
  it("continues without auth if getToken throws", async () => {
    setTokenGetter(() => Promise.reject(new Error("Clerk error")));
    fetchMock.mockResolvedValue(jsonResponse({ data: { id: 1 } }));

    const result = await api.get("/test", IdSchema);
    expect(result).toEqual({ id: 1 });
  });
});

// ---------------------------------------------------------------------------
// Schema validation — punch list #8
//
// Every api.get/post/patch can now take a Zod schema. When present, the
// response is parsed and a RESPONSE_VALIDATION_ERROR is thrown if it
// doesn't match. When absent, the legacy unsafe-cast path runs (and
// emits a dev-mode console.warn so migration progress is visible).
//
// These tests pin the contract: valid responses parse, malformed
// responses throw with a clear error code, and the legacy path still
// works for unmigrated modules.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Auth bridge module — punch list #9
//
// Pins the contract that the API client uses the typed auth-bridge
// module, NOT a window-global mutation. Reads the actual source files
// and asserts no production code mutates window.__clerk_getToken.
// ---------------------------------------------------------------------------

describe("auth bridge — no window globals", () => {
  it("api/client.ts does not read from window.__clerk_getToken (only comments)", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const src = await fs.readFile(
      path.resolve("src/api/client.ts"),
      "utf-8",
    );
    // Strip comments before checking — comments can mention the legacy
    // pattern for context (they should, in fact, document what was removed).
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(codeOnly).not.toContain("__clerk_getToken");
    expect(codeOnly).not.toMatch(/window\s+as\s+unknown/);
    // Positive: uses the typed bridge module
    expect(codeOnly).toContain("getTokenGetter");
  });

  it("ClerkAuthBridge does not mutate window (only comments)", async () => {
    const fs = await import("node:fs/promises");
    const path = await import("node:path");
    const src = await fs.readFile(
      path.resolve("src/components/auth/ClerkAuthBridge.tsx"),
      "utf-8",
    );
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/[^\n]*/g, "");
    expect(codeOnly).not.toContain("__clerk_getToken");
    expect(codeOnly).not.toMatch(/window\s+as\s+unknown/);
    expect(codeOnly).toContain("setTokenGetter");
  });

  it("setTokenGetter / getTokenGetter round-trip", async () => {
    const { setTokenGetter, getTokenGetter, _resetTokenGetterForTests } = await import("../api/auth-bridge.js");
    _resetTokenGetterForTests();
    expect(getTokenGetter()).toBeNull();

    const fakeGetter = (): Promise<string | null> => Promise.resolve("token-123");
    setTokenGetter(fakeGetter);
    expect(getTokenGetter()).toBe(fakeGetter);

    setTokenGetter(null);
    expect(getTokenGetter()).toBeNull();
  });
});

describe("schema validation", () => {
  it("valid response parses through the schema and returns typed data", async () => {
    const { z } = await import("zod");
    const PetSchema = z.object({ name: z.string(), age: z.number() });

    fetchMock.mockResolvedValue(jsonResponse({ data: { name: "Rex", age: 5 } }));

    const result = await api.get("/pets/rex", PetSchema);
    // Type assertion: TypeScript should infer { name: string; age: number }
    expect(result.name).toBe("Rex");
    expect(result.age).toBe(5);
  });

  it("malformed response throws ApiError(RESPONSE_VALIDATION_ERROR)", async () => {
    const { z } = await import("zod");
    const PetSchema = z.object({ name: z.string(), age: z.number() });

    // Server returns age as a string instead of number — exactly the kind
    // of contract drift that previously crashed components silently.
    fetchMock.mockResolvedValue(jsonResponse({ data: { name: "Rex", age: "five" } }));

    await expect(api.get("/pets/rex", PetSchema)).rejects.toThrow(ApiError);
    try {
      await api.get("/pets/rex", PetSchema);
    } catch (err) {
      const apiErr = err as InstanceType<typeof ApiError>;
      expect(apiErr.code).toBe("RESPONSE_VALIDATION_ERROR");
      // The validation issues are surfaced for debugging
      expect(apiErr.details).toBeDefined();
      expect(Array.isArray(apiErr.details)).toBe(true);
    }
  });

  it("missing required field throws RESPONSE_VALIDATION_ERROR", async () => {
    const { z } = await import("zod");
    const PetSchema = z.object({ name: z.string(), age: z.number() });

    fetchMock.mockResolvedValue(jsonResponse({ data: { name: "Rex" } }));

    await expect(api.get("/pets/rex", PetSchema)).rejects.toThrow(ApiError);
    try {
      await api.get("/pets/rex", PetSchema);
    } catch (err) {
      const apiErr = err as InstanceType<typeof ApiError>;
      expect(apiErr.code).toBe("RESPONSE_VALIDATION_ERROR");
    }
  });

  it("array schemas validate every element", async () => {
    const { z } = await import("zod");
    const PetListSchema = z.array(z.object({ name: z.string() }));

    fetchMock.mockResolvedValue(jsonResponse({ data: [
      { name: "Rex" },
      { name: 42 }, // wrong type — should fail
    ] }));

    await expect(api.get("/pets", PetListSchema)).rejects.toThrow(ApiError);
  });

  it("legacy path without schema still works (back-compat)", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => { /* expected legacy warning */ });
    fetchMock.mockResolvedValue(jsonResponse({ data: { whatever: "shape" } }));

    try {
      // No schema passed — falls through to the unsafe cast path
      const result = await api.get<{ whatever: string }>("/legacy");
      expect(result).toEqual({ whatever: "shape" });
      expect(warnSpy).toHaveBeenCalledWith(
        "[api] GET /legacy called without a Zod schema — response is unvalidated",
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("schema validates after the {data} envelope is unwrapped", async () => {
    const { z } = await import("zod");
    const PetSchema = z.object({ name: z.string() });

    // The data envelope is unwrapped first, then PetSchema validates
    // the inner shape (NOT the envelope itself)
    fetchMock.mockResolvedValue(jsonResponse({ data: { name: "Rex" } }));

    const result = await api.get("/pets/rex", PetSchema);
    expect(result).toEqual({ name: "Rex" });
  });

  it("schema works with raw JSON responses (no data envelope)", async () => {
    const { z } = await import("zod");
    const PetSchema = z.object({ name: z.string() });

    // Some endpoints return the body directly without a data wrapper
    fetchMock.mockResolvedValue(jsonResponse({ name: "Rex" }));

    const result = await api.get("/pets/rex", PetSchema);
    expect(result).toEqual({ name: "Rex" });
  });
});

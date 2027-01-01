import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STUDIO_ANSWER_LIMIT_MS, askStudio, isStudioOpen, studioPlanAddress } from "../studio-open.js";

// ---------------------------------------------------------------------------
// Whether Studio's pages are open, as anything that would lead somebody there
// asks it. Only one answer means open. Everything else, no answer among it,
// means that nobody is led to a page that is not there.
// ---------------------------------------------------------------------------

const web = join(import.meta.dirname, "..", "..", "..");
const asked = vi.fn<typeof fetch>();
beforeEach(() => { vi.stubGlobal("fetch", asked); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  asked.mockReset();
});

const answers = (body: string, init: ResponseInit = {}): void => { asked.mockImplementation(() => Promise.resolve(new Response(body, { status: 200, ...init }))); };

describe("Studio is open", () => {
  it("when the site says so, asked for once and of this site alone", async () => {
    answers("{\"studio\":\"open\"}\n");
    expect(await isStudioOpen()).toBe(true);
    expect(asked).toHaveBeenCalledTimes(1);
    const [address, init] = asked.mock.calls[0] ?? [];
    expect(address).toBe("/studio/state.json");
    // Neither an earlier build's answer from the browser's own store, nor whatever a redirect leads to.
    expect([init?.cache, init?.redirect]).toEqual(["no-cache", "error"]);
  });
});

// A plan's six characters open in Studio alone. There "not open" and "nobody has said" are two things: only the first is an answer.
describe("whether the site has said no, or nothing yet", () => {
  it.each([
    ["closed", "the file says so", "{\"studio\":\"closed\"}\n", 200],
    ["closed", "there is no such file", "Not found", 404],
    ["closed", "the app's own page is in its place", "\n<!doctype html><html></html>", 200],
    ["closed", "the file says something else", "{\"studio\":\"opening\"}", 200],
    ["unknown", "the server is in trouble", "<html>Bad gateway</html>", 502],
    ["unknown", "too much was asked of it", "", 429],
    ["unknown", "the answer was cut short", "{\"studio\":\"op", 200],
    ["unknown", "the answer is empty", "", 200],
    ["open", "the file says so", "{\"studio\":\"open\"}\n", 200],
  ])("%s, when %s", async (state, _why, body, status) => {
    answers(body, { status });
    expect(await askStudio()).toBe(state);
  });

  it("unknown, when there is no connection or no answer in the time it was given", async () => {
    asked.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await askStudio()).toBe("unknown");
    vi.useFakeTimers();
    asked.mockImplementation(() => new Promise<Response>(() => undefined));
    let state = "";
    void askStudio(9_000).then((said) => { state = said; });
    await vi.advanceTimersByTimeAsync(8_999);
    expect(state).toBe("");
    await vi.advanceTimersByTimeAsync(1);
    expect(state).toBe("unknown");
  });
});

describe("Studio is not open", () => {
  it("when the site says that it is closed", async () => {
    answers("{\"studio\":\"closed\"}\n");
    expect(await isStudioOpen()).toBe(false);
  });

  it.each([
    ["the site's page for an unknown address", readFileSync(join(web, "public", "404.html"), "utf8"), { status: 404 }],
    ["the app's own page, which a development server gives for any address", readFileSync(join(web, "index.html"), "utf8"), { status: 200 }],
    ["the right words with a status that says no", "{\"studio\":\"open\"}", { status: 503 }],
    ["an answer that was cut short", "{\"studio\":\"op", { status: 200 }],
    ["nothing at all", "", { status: 200 }],
    ["another word", "{\"studio\":\"opening\"}", { status: 200 }],
    ["true, and not of what", "true", { status: 200 }],
    ["the word in a list", "[{\"studio\":\"open\"}]", { status: 200 }],
  ])("when the answer is %s", async (_what, body, init) => {
    answers(body, init);
    expect(await isStudioOpen()).toBe(false);
  });

  it("when there is no connection", async () => {
    asked.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await isStudioOpen()).toBe(false);
  });

  it.each([
    ["the answer never comes", () => new Promise<Response>(() => undefined)],
    ["the answer begins and never ends", () => Promise.resolve(new Response(new ReadableStream()))],
  ])("when %s, and the page that asked goes on at the limit", async (_what, never) => {
    vi.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    asked.mockImplementation((_address, init) => { signal = init?.signal; return never(); });
    let answer: boolean | undefined;
    const asking = isStudioOpen().then((open) => { answer = open; });
    await vi.advanceTimersByTimeAsync(STUDIO_ANSWER_LIMIT_MS - 1);
    expect(answer).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await asking;
    expect(answer).toBe(false);
    expect(signal?.aborted).toBe(true);
  });

  it("when the answer comes after the limit: nobody is led away from a page they have begun to use", async () => {
    vi.useFakeTimers();
    asked.mockImplementation(() => new Promise((resolve) => { setTimeout(() => { resolve(new Response("{\"studio\":\"open\"}")); }, STUDIO_ANSWER_LIMIT_MS + 1); }));
    const asking = isStudioOpen();
    await vi.advanceTimersByTimeAsync(STUDIO_ANSWER_LIMIT_MS + 10);
    expect(await asking).toBe(false);
  });
});

describe("the asking itself", () => {
  it("brings in no page, no store and nothing of React, so that any page can use it before it draws anything", () => {
    const source = readFileSync(join(web, "src", "lib", "studio-open.ts"), "utf8");
    expect([...source.matchAll(/^import\b.*?from "([^"]+)";$/gmu)].map(([, from]) => from)).toEqual(["zod"]);
    expect(source).not.toMatch(/\bimport\(|\brequire\(/u);
  });
});

describe("a plan's address in Studio", () => {
  it("is Studio's own page with the plan's id, as the bridge reads it", () => {
    expect(studioPlanAddress("0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11")).toBe("/studio/index.html?plan=0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11");
  });

  it("lets nothing in an id make another address of it", () => {
    const address = new URL(studioPlanAddress("a&view=rooms#/../app"), "https://venviewer.com");
    expect([address.pathname, address.hash, [...address.searchParams]]).toEqual(["/studio/index.html", "", [["plan", "a&view=rooms#/../app"]]]);
  });
});

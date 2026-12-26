import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdPano } from "../pano-bytes.js";

// One request per picture, shared by whoever holds it, and stopped when the
// last holder lets go. The line is a stub that answers only when told to.

interface Asked {
  readonly url: string;
  readonly signal: AbortSignal;
  readonly answer: (response: { ok: boolean; blob?: () => Promise<Blob> }) => void;
  readonly drop: () => void;
}
let asked: Asked[] = [];
const URL_A = "/twin/trades-hall/tiles/scan_000/equirect_4096.webp";
const picture = new Blob(["picture"]);

function request(index: number): Asked {
  const one = asked[index];
  if (one === undefined) throw new Error(`No request ${String(index)}`);
  return one;
}

beforeEach(() => {
  asked = [];
  vi.stubGlobal("fetch", (url: string, init: { signal: AbortSignal }) =>
    new Promise((resolve, reject) => {
      asked.push({ url, signal: init.signal, answer: resolve, drop: () => { reject(new TypeError("Failed to fetch")); } });
      init.signal.addEventListener("abort", () => { reject(new DOMException("Aborted", "AbortError")); });
    }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("holdPano", () => {
  it("sends one request for everybody who wants the same picture while it is coming", async () => {
    const ahead = holdPano(URL_A);
    const stage = holdPano(URL_A);
    expect(asked.map((one) => one.url)).toEqual([URL_A]);
    request(0).answer({ ok: true, blob: () => Promise.resolve(picture) });
    expect(await ahead.bytes).toBe(picture);
    expect(await stage.bytes).toBe(picture);
    // Held still, so a stage that asks after it has landed sends nothing either.
    ahead.letGo();
    const late = holdPano(URL_A);
    expect(await late.bytes).toBe(picture);
    expect(asked).toHaveLength(1);
    stage.letGo();
    late.letGo();
  });

  it("goes on while anybody holds it, and stops when the last one lets go", async () => {
    const ahead = holdPano(URL_A);
    const stage = holdPano(URL_A);
    ahead.letGo();
    ahead.letGo(); // saying it twice does not give up the other one's hold
    expect(request(0).signal.aborted).toBe(false);
    stage.letGo();
    expect(request(0).signal.aborted).toBe(true);
    expect(await stage.bytes).toBeNull();
    // Nothing is left behind: the next one asks for itself.
    const next = holdPano(URL_A);
    expect(asked).toHaveLength(2);
    expect(request(1).signal.aborted).toBe(false);
    next.letGo();
  });

  it.each([
    ["the line drops", (one: Asked) => { one.drop(); }],
    ["the picture is missing", (one: Asked) => { one.answer({ ok: false }); }],
    ["the line drops half way through the picture", (one: Asked) => {
      one.answer({ ok: true, blob: () => Promise.reject(new TypeError("network error")) });
    }],
  ])("answers null when %s, and asks afresh for whoever wants it next", async (_what, fail) => {
    const first = holdPano(URL_A);
    fail(request(0));
    expect(await first.bytes).toBeNull();
    const retry = holdPano(URL_A);
    expect(asked).toHaveLength(2);
    // The failed one's holder leaves late and must not stop the new request.
    first.letGo();
    expect(request(1).signal.aborted).toBe(false);
    request(1).answer({ ok: true, blob: () => Promise.resolve(picture) });
    expect(await retry.bytes).toBe(picture);
    retry.letGo();
  });
});

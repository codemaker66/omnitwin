import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PORTRAITS_WAIT_MS, portraitsDrawn } from "../portraits-drawn.js";

/** A portrait on the guide whose decode the test settles, or never settles. */
function portrait(decode: () => Promise<void>): HTMLImageElement {
  const picture = document.createElement("img");
  picture.className = "gp-ring__img";
  Object.defineProperty(picture, "decode", { value: decode });
  document.body.append(picture);
  return picture;
}

const read = (): Promise<void> => Promise.resolve();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback): number => {
    queueMicrotask(() => { draw(0); });
    return 0;
  });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("portraitsDrawn: the Host & VIP guide's wait before Print", () => {
  it("answers true as soon as every portrait is decoded, and leaves no timer behind", async () => {
    portrait(() => Promise.resolve());
    portrait(() => Promise.resolve());
    await expect(portraitsDrawn(read)).resolves.toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits no longer than its bound for a portrait still decoding, then answers false", async () => {
    portrait(() => new Promise<void>(() => undefined));
    let answer: boolean | null = null;
    void portraitsDrawn(read).then((drawn) => { answer = drawn; });
    await vi.advanceTimersByTimeAsync(PORTRAITS_WAIT_MS - 1);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toBe(false);
    expect(PORTRAITS_WAIT_MS).toBeLessThanOrEqual(4000);
  });

  it("answers false at the bound when the portraits are never read from the device", async () => {
    let answer: boolean | null = null;
    void portraitsDrawn(() => new Promise<void>(() => undefined)).then((drawn) => { answer = drawn; });
    await vi.advanceTimersByTimeAsync(PORTRAITS_WAIT_MS);
    expect(answer).toBe(false);
  });

  it("answers false when a portrait cannot be decoded, without waiting for the bound", async () => {
    portrait(() => Promise.resolve());
    portrait(() => Promise.reject(new Error("cannot decode")));
    await expect(portraitsDrawn(read)).resolves.toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

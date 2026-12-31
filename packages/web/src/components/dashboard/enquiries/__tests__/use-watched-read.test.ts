import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WATCH_AGAIN_MS, WATCH_FRESH_MS, WATCH_SETTLE_MS, useWatchedRead, type WatchedRead } from "../use-watched-read.js";

interface Email { readonly state: "going" | "sent"; readonly note?: string }

const read = vi.fn<(signal: AbortSignal) => Promise<Email>>();
const onItsWay = (email: Email): boolean => email.state === "going";
const watch = (key: string | null = "e1") =>
  renderHook(({ at }: { readonly at: string | null }) => useWatchedRead(at, read, onItsWay), { initialProps: { at: key } });

async function advance(ms: number): Promise<void> {
  await act(async () => { vi.advanceTimersByTime(ms); await Promise.resolve(); await Promise.resolve(); });
}
function comeBack(): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}
const of = ({ result }: { readonly result: { readonly current: WatchedRead<Email> } }): readonly [string, string | null, boolean] =>
  [result.current.status, result.current.value?.state ?? null, result.current.reading];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  read.mockReset();
  read.mockResolvedValue({ state: "sent" });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("something that may still be on its way", () => {
  it("is read once the person has stopped, and not at all where there is nothing to read", async () => {
    let answer: (email: Email) => void = () => undefined;
    read.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const hook = watch();
    await advance(WATCH_SETTLE_MS - 1);
    expect(of(hook)).toEqual(["waiting", null, false]);
    expect(read).not.toHaveBeenCalled();
    await advance(1);
    expect(of(hook)).toEqual(["reading", null, true]);
    await act(async () => { answer({ state: "sent" }); await Promise.resolve(); });
    expect(of(hook)).toEqual(["ready", "sent", false]);
    expect(of(watch(null))).toEqual(["off", null, false]);
    await advance(WATCH_SETTLE_MS);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("is said to be unreadable when it is, and is read again at once on asking", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    expect(of(hook)).toEqual(["failed", null, false]);
    act(() => { hook.result.current.again(); });
    expect(of(hook)).toEqual(["failed", null, true]);
    await advance(0);
    expect(of(hook)).toEqual(["ready", "sent", false]);
  });

  it("is read every ten seconds while it is on its way, and no longer than it can be", async () => {
    read.mockResolvedValue({ state: "going" });
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    await advance(WATCH_AGAIN_MS - 1);
    await advance(0);
    expect(read).toHaveBeenCalledTimes(1);
    await advance(1);
    // Asked for once the page has been drawn with it.
    await advance(0);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockResolvedValue({ state: "sent" });
    await advance(WATCH_AGAIN_MS);
    await advance(0);
    expect(of(hook)).toEqual(["ready", "sent", false]);
    await advance(10 * WATCH_AGAIN_MS);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("stops asking after a minute and a half, and a failure on the way takes away nothing that was known", async () => {
    read.mockResolvedValueOnce({ state: "going" }).mockRejectedValue(new Error("offline"));
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    for (let turn = 0; turn < 20; turn += 1) await advance(WATCH_AGAIN_MS);
    expect(of(hook)).toEqual(["ready", "going", false]);
    expect(read).toHaveBeenCalledTimes(10);
  });

  it("is read again when the page is looked at again, once what is known is half a minute old", async () => {
    watch();
    await advance(WATCH_SETTLE_MS);
    comeBack();
    await advance(0);
    expect(read).toHaveBeenCalledTimes(1);
    await advance(WATCH_FRESH_MS + 1);
    comeBack();
    await advance(0);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("is known from a whole reading made elsewhere, with no other, and one that is out is let go", async () => {
    let answer: (email: Email) => void = () => undefined;
    read.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    expect(of(hook)).toEqual(["reading", null, true]);
    act(() => { hook.result.current.put({ state: "sent", note: "read elsewhere" }); });
    expect(of(hook)).toEqual(["ready", "sent", false]);
    await act(async () => { answer({ state: "going", note: "set out before" }); await Promise.resolve(); });
    expect(hook.result.current.value).toEqual({ state: "sent", note: "read elsewhere" });
    // Still on its way by that reading, it is read again as any other is.
    act(() => { hook.result.current.put({ state: "going" }); });
    await advance(WATCH_AGAIN_MS);
    await advance(0);
    expect(read).toHaveBeenCalledTimes(2);
    // Where there is nothing to read, nothing is known.
    const none = watch(null);
    act(() => { none.result.current.put({ state: "sent" }); });
    expect(of(none)).toEqual(["off", null, false]);
  });

  it("takes what another answer says of it, over a read that set out before", async () => {
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    let answer: (email: Email) => void = () => undefined;
    read.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    act(() => { hook.result.current.again(); });
    await advance(0);
    act(() => { hook.result.current.take((known) => ({ ...known, note: "newer" })); });
    await act(async () => { answer({ state: "going" }); await Promise.resolve(); });
    expect(hook.result.current.value).toEqual({ state: "sent", note: "newer" });
    expect(hook.result.current.reading).toBe(false);
  });

  it("is read again when the connection is back", async () => {
    read.mockRejectedValueOnce(new Error("offline"));
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    act(() => { window.dispatchEvent(new Event("online")); });
    await advance(0);
    expect(of(hook)).toEqual(["ready", "sent", false]);
  });

  it("belongs to what was asked: another enquiry's answer is never shown for this one", async () => {
    const hook = watch();
    await advance(WATCH_SETTLE_MS);
    hook.rerender({ at: "e2" });
    expect(hook.result.current.value).toBeNull();
    expect(hook.result.current.status).toBe("waiting");
  });
});

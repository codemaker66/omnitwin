import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDepositsToCome } from "../use-deposits-to-come.js";
import { WAITING_COUNT_FRESH_MS } from "../use-waiting-count.js";

const { countDepositsToCome } = vi.hoisted(() => ({ countDepositsToCome: vi.fn<(signal?: AbortSignal) => Promise<number | null>>() }));
vi.mock("../../../../api/proposals.js", () => ({ countDepositsToCome }));

const NOW = Date.parse("2026-09-24T14:00:00.000Z");

async function flush(): Promise<void> {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

function look(state: DocumentVisibilityState): void {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  countDepositsToCome.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("how many deposits are not on record", () => {
  it("is read as the desk opens, and again once it is looked at after a while, never sooner", async () => {
    countDepositsToCome.mockResolvedValueOnce(2).mockResolvedValueOnce(1);
    const { result } = renderHook(() => useDepositsToCome("venue-1"));
    expect(result.current).toBeNull();
    await flush();
    expect(result.current).toBe(2);

    vi.setSystemTime(NOW + WAITING_COUNT_FRESH_MS - 1);
    look("visible");
    await flush();
    expect(countDepositsToCome).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW + WAITING_COUNT_FRESH_MS);
    look("hidden");
    await flush();
    expect(countDepositsToCome).toHaveBeenCalledTimes(1);
    look("visible");
    await flush();
    expect(countDepositsToCome).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(1);
  });

  it("is asked for nobody without a venue", async () => {
    const { result } = renderHook(() => useDepositsToCome(null));
    await flush();
    look("visible");
    await flush();
    expect(countDepositsToCome).not.toHaveBeenCalled();
    expect(result.current).toBeNull();
  });

  it("stays unsaid when it cannot be read, is asked for again at the next look, and then keeps the number last read", async () => {
    countDepositsToCome.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(3).mockRejectedValueOnce(new Error("offline"));
    const { result } = renderHook(() => useDepositsToCome("venue-1"));
    await flush();
    expect(result.current).toBeNull();
    look("visible");
    await flush();
    expect(result.current).toBe(3);
    vi.setSystemTime(NOW + WAITING_COUNT_FRESH_MS);
    look("visible");
    await flush();
    expect(countDepositsToCome).toHaveBeenCalledTimes(3);
    expect(result.current).toBe(3);
  });

  it("never says one venue's number at another", async () => {
    countDepositsToCome.mockResolvedValueOnce(4).mockResolvedValueOnce(null);
    const { result, rerender } = renderHook(({ venue }: { readonly venue: string }) => useDepositsToCome(venue), { initialProps: { venue: "venue-1" } });
    await flush();
    expect(result.current).toBe(4);
    rerender({ venue: "venue-2" });
    expect(result.current).toBeNull();
    await flush();
    expect(result.current).toBeNull();
  });

  it("lets go of its question when the desk is left", () => {
    countDepositsToCome.mockReturnValue(new Promise(() => undefined));
    const { unmount } = renderHook(() => useDepositsToCome("venue-1"));
    const signal = countDepositsToCome.mock.calls[0]?.[0];
    expect(signal?.aborted).toBe(false);
    unmount();
    expect(signal?.aborted).toBe(true);
  });
});

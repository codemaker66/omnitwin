import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AuditLogEntry } from "../../api/action-log.js";
import { useChangeHistory } from "../use-change-history.js";

// G4 Slice 4 (reviewer CRITICAL): the hook's stale-continuation guard must
// key on request GENERATION, not config identity — a config value can
// become active twice (A→B→A, or enabled flipping), and a doubly-stale
// response for the same value would otherwise replace the accumulated
// trail and regress the paging cursor. Unmount and StrictMode-style
// re-runs invalidate in-flight requests the same way.

const { getActionLogMock } = vi.hoisted(() => ({
  getActionLogMock: vi.fn(
    (_configId: string, _after?: number, _limit?: number): Promise<{ entries: AuditLogEntry[]; nextAfter: number; hasMore?: boolean }> =>
      Promise.resolve({ entries: [] as AuditLogEntry[], nextAfter: 0 }),
  ),
}));
vi.mock("../../api/action-log.js", () => ({
  getActionLog: getActionLogMock,
}));

function entry(ordinal: number, label: string): AuditLogEntry {
  return {
    ordinal,
    id: `00000000-0000-4000-8000-${String(ordinal).padStart(12, "0")}`,
    batchId: "0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e",
    revision: 3,
    submittedBy: "00000000-0000-4000-8000-000000000099",
    actor: { kind: "operator" },
    intent: "object.place",
    payload: { label },
    inverse: { removed: [] },
    provenance: { surface: "planner" },
    recordedTs: "2026-07-18T10:15:00.000Z",
    receivedAt: "2026-07-18T10:15:01.000Z",
  };
}

type Page = { entries: AuditLogEntry[]; nextAfter: number };

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(cleanup);

describe("useChangeHistory generation guard", () => {
  it("a doubly-stale response for a revisited config never replaces the trail nor regresses the cursor", async () => {
    // Request 1 (config A, will resolve LAST) is deferred; the A→B→A round
    // trip then loads fresh data and pages forward before it lands.
    let releaseFirst: ((page: Page) => void) | undefined;
    getActionLogMock.mockImplementationOnce(
      () => new Promise<Page>((resolve) => { releaseFirst = resolve; }),
    );

    const { result, rerender } = renderHook(
      ({ configId }: { configId: string | null }) => useChangeHistory(configId, true),
      { initialProps: { configId: "cfg-a" as string | null } },
    );
    expect(releaseFirst).toBeDefined();

    // Away to B and back to A; the fresh A fetch resolves immediately.
    getActionLogMock.mockResolvedValueOnce({ entries: [], nextAfter: 0 }); // B
    rerender({ configId: "cfg-b" });
    getActionLogMock.mockResolvedValueOnce({
      entries: [entry(1, "Fresh A page one"), entry(2, "Fresh A page two")],
      nextAfter: 2,
    });
    rerender({ configId: "cfg-a" });
    await waitFor(() => { expect(result.current.entries).toHaveLength(2); });

    // The original request finally lands with config A's STALE first page.
    act(() => {
      releaseFirst?.({ entries: [entry(1, "Stale ancient page")], nextAfter: 1 });
    });

    expect(result.current.entries).toHaveLength(2); // not replaced
    expect(result.current.entries[0]?.payload).toEqual({ label: "Fresh A page one" });

    // And the cursor did not regress: Load more continues from ordinal 2.
    getActionLogMock.mockResolvedValueOnce({ entries: [entry(3, "Page three")], nextAfter: 3 });
    act(() => { result.current.loadMore(); });
    await waitFor(() => { expect(result.current.entries).toHaveLength(3); });
    const lastCall = getActionLogMock.mock.calls.at(-1);
    expect(lastCall?.[1]).toBe(2); // after=2, never the stale 1
  });

  it("an unmount invalidates the in-flight request — no state updates after teardown", async () => {
    let release: ((page: Page) => void) | undefined;
    getActionLogMock.mockImplementationOnce(
      () => new Promise<Page>((resolve) => { release = resolve; }),
    );
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const { unmount } = renderHook(() => useChangeHistory("cfg-a", true));
    unmount();
    act(() => { release?.({ entries: [entry(1, "Late")], nextAfter: 1 }); });
    await Promise.resolve();

    expect(errorSpy).not.toHaveBeenCalled(); // no setState-after-unmount noise
    errorSpy.mockRestore();
  });

  it("an enabled flip mid-fetch discards the disabled run's response", async () => {
    let release: ((page: Page) => void) | undefined;
    getActionLogMock.mockImplementationOnce(
      () => new Promise<Page>((resolve) => { release = resolve; }),
    );
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useChangeHistory("cfg-a", enabled),
      { initialProps: { enabled: true } },
    );
    rerender({ enabled: false });
    act(() => { release?.({ entries: [entry(1, "From the enabled era")], nextAfter: 1 }); });
    await Promise.resolve();
    expect(result.current.entries).toHaveLength(0);
  });
});

describe("useChangeHistory reads whether more is stored", () => {
  const fullPage = (): AuditLogEntry[] => Array.from({ length: 100 }, (_, n) => entry(n + 1, `Change ${String(n + 1)}`));

  beforeEach(() => {
    // An answer one case queued and never used must not reach the next.
    getActionLogMock.mockReset();
    getActionLogMock.mockImplementation(() => Promise.resolve({ entries: [], nextAfter: 0 }));
  });

  it("offers nothing more after a full page the API says is the last", async () => {
    getActionLogMock.mockResolvedValueOnce({ entries: fullPage(), nextAfter: 100, hasMore: false });
    const { result } = renderHook(() => useChangeHistory("cfg-a", true));
    await waitFor(() => { expect(result.current.entries).toHaveLength(100); });
    expect(result.current.hasMore).toBe(false);
  });

  it("asks again after a short page the API says is not the last, from where it ended", async () => {
    getActionLogMock
      .mockResolvedValueOnce({ entries: [entry(1, "Lay out"), entry(2, "Fill")], nextAfter: 2, hasMore: true })
      .mockResolvedValueOnce({ entries: [entry(3, "Move")], nextAfter: 3, hasMore: false });
    const { result } = renderHook(() => useChangeHistory("cfg-a", true));
    await waitFor(() => { expect(result.current.entries).toHaveLength(2); });
    expect(result.current.hasMore).toBe(true);
    act(() => { result.current.loadMore(); });
    await waitFor(() => { expect(result.current.entries).toHaveLength(3); });
    expect(getActionLogMock).toHaveBeenLastCalledWith("cfg-a", 2, 100);
    expect(result.current.hasMore).toBe(false);
  });

  it("keeps the old rule with an API that does not say: a full page may have more, a short one is the end", async () => {
    getActionLogMock.mockResolvedValueOnce({ entries: fullPage(), nextAfter: 100 });
    const full = renderHook(() => useChangeHistory("cfg-a", true));
    await waitFor(() => { expect(full.result.current.entries).toHaveLength(100); });
    expect(full.result.current.hasMore).toBe(true);
    full.unmount();

    getActionLogMock.mockResolvedValueOnce({ entries: [entry(1, "Lay out")], nextAfter: 1 });
    const short = renderHook(() => useChangeHistory("cfg-b", true));
    await waitFor(() => { expect(short.result.current.entries).toHaveLength(1); });
    expect(short.result.current.hasMore).toBe(false);
  });
});

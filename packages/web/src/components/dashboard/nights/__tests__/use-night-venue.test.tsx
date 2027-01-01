import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { BOUNDARY_RETRY_MS } from "../../../../pages/hallkeeper/lib/board-day.js";
import { useNightVenue } from "../use-night-venue.js";

// ---------------------------------------------------------------------------
// The venue's clock, the hour its day turns and its rooms' names, which the
// office's sentences are told by. No time is said before they are known.
// ---------------------------------------------------------------------------

const api = vi.hoisted(() => ({ getVenue: vi.fn<(id: string) => Promise<unknown>>(), getOperatingSettings: vi.fn<(id: string) => Promise<unknown>>() }));
vi.mock("../../../../api/spaces.js", () => ({ getVenue: api.getVenue }));
vi.mock("../../../../api/operating-settings.js", () => ({ getOperatingSettings: api.getOperatingSettings }));

const HALL = { timezone: "Europe/Paris", spaces: [{ id: "saloon", name: "Saloon" }] };

beforeEach(() => {
  api.getVenue.mockResolvedValue(HALL);
  api.getOperatingSettings.mockResolvedValue({ dayBoundaryHour: 5 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe("what a night's sentences need of its venue", () => {
  it("is not settled before both the clock and the hour are read, and is the venue's own then", async () => {
    let answer: (venue: unknown) => void = () => undefined;
    api.getVenue.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const { result } = renderHook(() => useNightVenue("venue-1"));
    await waitFor(() => { expect(result.current.boundaryKnown).toBe(true); });
    expect(result.current.settled).toBe(false);
    await act(async () => {
      answer(HALL);
      await Promise.resolve();
    });
    expect(result.current).toMatchObject({ settled: true, timeZone: "Europe/Paris", dayBoundaryHour: 5 });
    expect(result.current.roomNames.get("saloon")).toBe("Saloon");
  });

  it("goes by the house's own clock where the venue could not be read, and by the venue's once it can", async () => {
    vi.useFakeTimers();
    api.getVenue.mockRejectedValueOnce(new Error("no answer"));
    const { result } = renderHook(() => useNightVenue("venue-1"));
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current).toMatchObject({ settled: true, timeZone: "Europe/London" });
    await act(async () => { await vi.advanceTimersByTimeAsync(BOUNDARY_RETRY_MS); });
    expect(result.current.timeZone).toBe("Europe/Paris");
  });

  it("says nothing of one venue by another's clock", async () => {
    const { result, rerender } = renderHook(({ venue }: { readonly venue: string }) => useNightVenue(venue), { initialProps: { venue: "venue-1" } });
    await waitFor(() => { expect(result.current.settled).toBe(true); });
    api.getVenue.mockReturnValue(new Promise(() => undefined));
    rerender({ venue: "venue-2" });
    expect(result.current).toMatchObject({ settled: false, timeZone: "Europe/London" });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import {
  markEventBriefReaderUnavailable,
  resetEventBriefReaderAvailability,
  useEventBriefReaderAvailable,
} from "../use-event-brief-reader-available.js";

const { status } = vi.hoisted(() => ({ status: vi.fn() }));
vi.mock("../../api/event-architect.js", () => ({ getEventBriefReaderStatus: status }));

beforeEach(() => {
  resetEventBriefReaderAvailability();
  status.mockReset().mockResolvedValue({ configured: true });
});

describe("whether a venue's briefs can be read", () => {
  it("takes reading away only from the venue whose allowance is used", async () => {
    const used = renderHook(() => useEventBriefReaderAvailable("venue-a"));
    const other = renderHook(() => useEventBriefReaderAvailable("venue-b"));
    await waitFor(() => { expect([used.result.current, other.result.current]).toEqual([true, true]); });
    act(() => { markEventBriefReaderUnavailable("venue-a"); });
    expect(used.result.current).toBe(false);
    expect(other.result.current).toBe(true);
    // The same answers when each is opened again in this visit.
    const back = renderHook(({ venue }) => useEventBriefReaderAvailable(venue), { initialProps: { venue: "venue-a" } });
    await waitFor(() => { expect(back.result.current).toBe(false); });
    back.rerender({ venue: "venue-b" });
    await waitFor(() => { expect(back.result.current).toBe(true); });
    expect(status).toHaveBeenCalledTimes(2);
  });

  it("takes it away everywhere when the server says AI is off", async () => {
    const one = renderHook(() => useEventBriefReaderAvailable("venue-a"));
    const two = renderHook(() => useEventBriefReaderAvailable("venue-b"));
    await waitFor(() => { expect([one.result.current, two.result.current]).toEqual([true, true]); });
    act(() => { markEventBriefReaderUnavailable(); });
    expect([one.result.current, two.result.current]).toEqual([false, false]);
  });
});

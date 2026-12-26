import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useGuestsShown } from "../use-guests-shown.js";

describe("the guests a page shows", () => {
  const show = (stored: number | null, copy: object | undefined) =>
    renderHook(({ stored: count, copy: read }) => useGuestsShown(count, read), { initialProps: { stored, copy } });

  it("is the number just given until the page has read its record again, whatever that reading says", () => {
    const { result, rerender } = show(120, { read: 1 });
    expect(result.current[0]).toBe(120);
    const first = { read: 2 };
    rerender({ stored: 120, copy: first });
    act(() => { result.current[1](130); });
    expect(result.current[0]).toBe(130);
    // Drawn again with the same copy, as when the reading after the Save fails.
    rerender({ stored: 120, copy: first });
    expect(result.current[0]).toBe(130);
    rerender({ stored: 135, copy: { read: 3 } });
    expect(result.current[0]).toBe(135);
  });

  it("stands over the copy on the page when the number arrives, not the one that Save was pressed on", () => {
    const { result, rerender } = show(120, { read: 1 });
    const give = result.current[1];
    rerender({ stored: 120, copy: { read: 2 } });
    act(() => { give(130); });
    expect(result.current[0]).toBe(130);
  });

  it("shows none where nobody has said: a stored 0, no record, or a number taken away", () => {
    expect(show(0, {}).result.current[0]).toBeNull();
    expect(show(null, undefined).result.current[0]).toBeNull();
    const { result } = show(120, undefined);
    act(() => { result.current[1](null); });
    expect(result.current[0]).toBeNull();
  });
});

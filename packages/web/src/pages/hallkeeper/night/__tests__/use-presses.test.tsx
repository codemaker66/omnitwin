import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, type RenderHookResult } from "@testing-library/react";
import type { NightRefusal, NightRow } from "../../../../lib/night-kept.js";
import { ELAINE } from "../../../../test/floor-people.js";
import { closeRow } from "../../../../test/night-rows.js";
import { NOT_TAKEN, PRESS_SETTLES_MS, usePresses, type Presses } from "../use-presses.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Lets the work of a press end. */
const settle = (): Promise<void> => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });

describe("a press that the venue did not take", () => {
  const REFUSED: NightRefusal = { code: "NIGHT_OVER", message: "That night is over.", at: "2027-06-06T08:00:00.000Z" };
  interface Shown { readonly rows: readonly NightRow[] }
  const shown = (row: NightRow): RenderHookResult<Presses, Shown> => {
    const initialProps: Shown = { rows: [row] };
    return renderHook(({ rows }: Shown) => usePresses(null, rows), { initialProps });
  };

  it("is said once as it comes back, also where another was made since", async () => {
    const { result, rerender } = shown(closeRow(ELAINE, "close"));
    act(() => { result.current.press("leave", () => Promise.resolve(null), "Left out."); });
    await settle();
    expect(result.current.said).toBe("Left out.");
    const rows = [closeRow(ELAINE, "close", REFUSED)];
    rerender({ rows });
    expect(result.current.said).toBe(NOT_TAKEN);
    act(() => { result.current.say("Left out."); });
    rerender({ rows: [...rows] });
    expect(result.current.said).toBe("Left out.");
  });

  it("is not news where it stood here before the night was opened", () => {
    expect(shown(closeRow(ELAINE, "close", REFUSED)).result.current.said).toBe("");
  });
});

describe("a press of the night's panel", () => {
  it("does its work once, however often it is pressed meanwhile, and says what was recorded", async () => {
    const { result } = renderHook(() => usePresses());
    let end: (problem: string | null) => void = () => undefined;
    const work = vi.fn(() => new Promise<string | null>((resolve) => { end = resolve; }));
    act(() => { result.current.press("done", work, "Grand Hall: done."); });
    act(() => { result.current.press("done", work, "Grand Hall: done."); });
    expect(work).toHaveBeenCalledTimes(1);
    expect([...result.current.busy]).toEqual(["done"]);
    expect(result.current.said).toBe("");
    end(null);
    await settle();
    expect(result.current.said).toBe("Grand Hall: done.");
    expect(result.current.busy.size).toBe(0);
  });

  it("keeps why it was not done at its own button, until that is pressed again", async () => {
    const { result } = renderHook(() => usePresses());
    act(() => { result.current.press("done", () => Promise.resolve("The server refused it."), "Done."); });
    await settle();
    expect(result.current.problems.get("done")).toBe("The server refused it.");
    expect(result.current.said).toBe("");
    act(() => { result.current.press("done", () => Promise.reject(new Error("a fault")), "Done."); });
    expect(result.current.problems.has("done")).toBe(false);
    await settle();
    expect(result.current.problems.get("done")).toBe("That did not work. Try again.");
  });

  it("is none when it is the second tap of one that has just given way to it", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const { result } = renderHook(() => usePresses());
    const open = vi.fn(() => Promise.resolve(null));
    const tapOpen = (): void => { act(() => { result.current.press("reopen", open, "Open again.", (before) => before === "close"); }); };
    act(() => { result.current.press("close", () => Promise.resolve(null), "Closed."); });
    await settle();
    tapOpen();
    expect(open).not.toHaveBeenCalled();
    now += PRESS_SETTLES_MS;
    tapOpen();
    expect(open).toHaveBeenCalledTimes(1);
    await settle();
  });
});

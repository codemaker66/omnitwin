import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetPlannerSoundForTests, setPlannerSoundMode } from "../../../lib/sound-registry.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { mountInStubRoot, type StubRoot } from "../../__tests__/stub-r3f-root.js";
import { SetDownSound } from "../SetDownSound.js";

// ---------------------------------------------------------------------------
// The shell's lazy load of the set-down driver when it fails (T-700, R123): a
// deploy's chunks swapped under an open page make the import fail. While sound
// is on, a failed import is tried once more at the next idle, at least 2 s
// later; after that only a settings change, or the first gesture's arming,
// tries again. The driver here starts, or fails as a failed load does.
// ---------------------------------------------------------------------------

const load = vi.hoisted(() => ({ starts: 0, failing: 0 }));

vi.mock("../set-down-driver.js", () => ({
  startSetDownDriver: vi.fn(() => {
    load.starts += 1;
    if (load.starts <= load.failing) throw new Error("A chunk swapped under the page");
    return {
      pickedUp: () => undefined,
      dropStarted: () => undefined,
      touchedDown: () => undefined,
      landedInPlace: () => undefined,
      frame: () => undefined,
      dispose: () => undefined,
      setTradesHallVenue: () => undefined,
    };
  }),
}));

let mounted: StubRoot | null = null;
let reported: ReturnType<typeof vi.fn>;

/** Lets the import and its answer settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.dynamicImportSettled();
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

/** Lets `ms` pass, then the task after it, where the driver starts once its chunk has loaded (R146). */
async function wait(ms: number): Promise<void> {
  act(() => { vi.advanceTimersByTime(ms); });
  await settle();
  act(() => { vi.advanceTimersByTime(0); });
  await settle();
}

beforeEach(() => {
  localStorage.clear();
  __resetPlannerSoundForTests();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  // No idle callback: the shell's import waits its 1 s fallback, as in Safari.
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.stubGlobal("cancelIdleCallback", undefined);
  reported = vi.fn();
  vi.stubGlobal("reportError", reported);
  Object.assign(load, { starts: 0, failing: 0 });
  useEditorStore.getState().reset();
});

afterEach(() => {
  mounted?.unmount();
  mounted = null;
  __resetPlannerSoundForTests();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

describe("the driver's start (R146)", () => {
  it("starts the driver in a task of its own after its chunk has loaded, never in the import's continuation", async () => {
    mounted = mountInStubRoot(<SetDownSound />);
    // The idle fallback's 1 s: the import is asked and its chunk evaluates.
    act(() => { vi.advanceTimersByTime(1_000); });
    await settle();
    expect(load.starts, "not in the import's continuation").toBe(0);
    act(() => { vi.advanceTimersByTime(0); });
    await settle();
    expect(load.starts, "in the next task").toBe(1);
  });

  it("yields with scheduler.yield where the browser has it", async () => {
    let resumeTask: () => void = () => undefined;
    const yieldTask = vi.fn(() => new Promise<void>((resolve) => { resumeTask = resolve; }));
    vi.stubGlobal("scheduler", { yield: yieldTask });
    mounted = mountInStubRoot(<SetDownSound />);
    act(() => { vi.advanceTimersByTime(1_000); });
    await settle();
    expect(yieldTask).toHaveBeenCalledOnce();
    act(() => { vi.advanceTimersByTime(0); });
    await settle();
    expect(load.starts, "only when the yield's task runs").toBe(0);
    resumeTask();
    await settle();
    expect(load.starts).toBe(1);
  });

  it("does not start a driver for a shell that unmounted while it yielded", async () => {
    mounted = mountInStubRoot(<SetDownSound />);
    act(() => { vi.advanceTimersByTime(1_000); });
    await settle();
    mounted.unmount();
    mounted = null;
    act(() => { vi.advanceTimersByTime(0); });
    await settle();
    expect(load.starts).toBe(0);
  });
});

describe("a failed load of the set-down driver (R123)", () => {
  it("is tried once more at the next idle, at least 2 s after it failed, while sound is on", async () => {
    load.failing = 1;
    mounted = mountInStubRoot(<SetDownSound />);
    await wait(1_000);
    expect(load.starts).toBe(1);
    expect(reported).toHaveBeenCalledOnce();
    await wait(1_999);
    expect(load.starts).toBe(1);
    // 2 s on, then the next idle.
    await wait(1);
    await wait(1_000);
    expect(load.starts).toBe(2);
    expect(reported).toHaveBeenCalledOnce();
  });

  it("is tried again after that only when a setting changes", async () => {
    load.failing = 2;
    mounted = mountInStubRoot(<SetDownSound />);
    await wait(1_000);
    await wait(3_000);
    expect(load.starts).toBe(2);
    expect(reported).toHaveBeenCalledTimes(2);
    await wait(60_000);
    expect(load.starts, "no more on its own").toBe(2);
    act(() => { setPlannerSoundMode("full"); });
    await wait(1_000);
    expect(load.starts).toBe(3);
  });

  it("is not tried again while sound is Off", async () => {
    load.failing = 1;
    mounted = mountInStubRoot(<SetDownSound />);
    await wait(1_000);
    expect(load.starts).toBe(1);
    act(() => { setPlannerSoundMode("off"); });
    await wait(10_000);
    expect(load.starts).toBe(1);
  });
});

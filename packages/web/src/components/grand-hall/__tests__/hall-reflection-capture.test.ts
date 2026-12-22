import { beforeEach, describe, expect, it, vi } from "vitest";
import { useHallViewStore } from "../../../stores/hall-view-store.js";
import { takeHallReflections } from "../hall-reflection-capture.js";

// T-866: GrandHallModel takes its reflections through this one step, so the capture the arrival waits on is settled
// on every path out of a capture.
describe("taking the drawn hall's reflections", () => {
  beforeEach(() => {
    useHallViewStore.setState({ reflection: "owed", surfaces: null });
  });

  it("hands the capture on first, then settles the capture the arrival is owed", () => {
    const captured = { name: "environment" };
    const use = vi.fn((_texture: typeof captured) => {
      // The environment is in place before the arrival hears the capture was taken.
      expect(useHallViewStore.getState().reflection).toBe("owed");
    });
    expect(takeHallReflections(() => captured, use)).toBe(true);
    expect(use).toHaveBeenCalledWith(captured);
    expect(useHallViewStore.getState().reflection).toBe("current");
  });

  it("settles it when the capture fails too, so the arrival never waits on a capture that will not come", () => {
    const use = vi.fn();
    expect(takeHallReflections(() => { throw new Error("context lost"); }, use)).toBe(false);
    expect(use).not.toHaveBeenCalled();
    expect(useHallViewStore.getState().reflection).toBe("current");
  });

  it("changes nothing on a device that plans no reflections", () => {
    useHallViewStore.setState({ reflection: "none" });
    expect(takeHallReflections(() => ({}), () => undefined)).toBe(true);
    expect(useHallViewStore.getState().reflection).toBe("none");
  });
});

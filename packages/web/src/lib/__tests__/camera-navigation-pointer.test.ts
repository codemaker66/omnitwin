import { afterEach, describe, expect, it } from "vitest";
import { isCameraNavigationPointer } from "../camera-navigation-pointer.js";
import { setPlannerFeaturesForTesting } from "../planner-features.js";

afterEach(() => {
  setPlannerFeaturesForTesting(null);
});

describe("which presses can move the planner's camera", () => {
  it("counts the mouse's middle and right buttons, the rig's slide and turn, and not the left, which selects", () => {
    expect(isCameraNavigationPointer({ pointerType: "mouse", button: 1 })).toBe(true);
    expect(isCameraNavigationPointer({ pointerType: "mouse", button: 2 })).toBe(true);
    expect(isCameraNavigationPointer({ pointerType: "mouse", button: 0 })).toBe(false);
    expect(isCameraNavigationPointer({ pointerType: "pen", button: 0 })).toBe(false);
  });

  it("counts a finger from its press only where the touch arbiter is off: with it on, the rig marks a finger that orbits", () => {
    setPlannerFeaturesForTesting({ touchArbiter: true });
    expect(isCameraNavigationPointer({ pointerType: "touch", button: 0 })).toBe(false);
    setPlannerFeaturesForTesting({ touchArbiter: false });
    expect(isCameraNavigationPointer({ pointerType: "touch", button: 0 })).toBe(true);
  });
});

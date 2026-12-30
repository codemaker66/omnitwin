import { describe, it, expect } from "vitest";
import { XRAY_OPACITY, SOLID_OPACITY, applyXrayOpacity } from "../../lib/xray.js";

describe("xray with wall visibility interaction", () => {
  it("hidden wall (opacity 0) stays hidden even without xray", () => {
    expect(applyXrayOpacity("wall-front", 0, SOLID_OPACITY)).toBe(0);
  });

  it("hidden wall stays hidden with xray active", () => {
    expect(applyXrayOpacity("wall-front", 0, XRAY_OPACITY)).toBe(0);
  });

  it("partially visible wall gets further reduced by xray", () => {
    // Wall at 60% from auto-visibility, xray at 15%
    const result = applyXrayOpacity("wall-left", 0.6, XRAY_OPACITY);
    expect(result).toBeCloseTo(0.6 * XRAY_OPACITY);
    expect(result).toBeLessThan(0.1);
  });
});

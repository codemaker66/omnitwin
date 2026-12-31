import { describe, it, expect } from "vitest";
import {
  LIGHTING_FIXTURE_FAMILIES,
} from "../photometrics.js";

describe("fixture taxonomy", () => {
  it("separates beam-quality families", () => {
    expect(LIGHTING_FIXTURE_FAMILIES).toContain("profile");
    expect(LIGHTING_FIXTURE_FAMILIES).toContain("wash");
    expect(LIGHTING_FIXTURE_FAMILIES).toContain("par");
    expect(new Set(LIGHTING_FIXTURE_FAMILIES).size).toBe(LIGHTING_FIXTURE_FAMILIES.length);
  });
});

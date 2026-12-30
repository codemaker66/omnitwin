import { describe, expect, it } from "vitest";
import { resampleExclusionMask, type SplatExclusion } from "../splat-exclusion.js";

// The mask covers the left half of a 4 × 2 grid.
const mask: SplatExclusion["mask"] = { width: 4, height: 2, data: new Uint8Array([255, 255, 0, 0, 255, 255, 0, 0]) };

describe("floor-slab exclusion (T-639)", () => {
  it("resamples a mask to the host's fixed grid by nearest neighbour", () => {
    const out = resampleExclusionMask(mask, 8, 4);
    expect(Array.from(out.slice(0, 8))).toEqual([255, 255, 255, 255, 0, 0, 0, 0]);
    expect(out.length).toBe(32);
  });
});

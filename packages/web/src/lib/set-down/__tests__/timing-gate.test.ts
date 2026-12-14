import { describe, expect, it } from "vitest";
import { crowdedByStagger, startsInStep } from "../timing.js";

// ---------------------------------------------------------------------------
// The gate and the crowded label (R164 (4), R174): small, so a ruling that
// moves either changes one place, and tested at their edges, where a label
// that disagrees with the rig's re-derivation would count as a miss.
// ---------------------------------------------------------------------------

describe("the gate: a voice starts in step by its drawn render's end + 45 ms (R164 (4))", () => {
  it("lets a start exactly 45 ms after the drawn render's end through, and not one a microsecond later", () => {
    expect(startsInStep(1_045, 1_000)).toBe(true);
    expect(startsInStep(1_045.001, 1_000)).toBe(false);
    expect(startsInStep(1_000, 1_000)).toBe(true);
  });
});

describe("the crowded label: the stagger decides first (R174)", () => {
  it("labels nothing when the stagger starts the voice exactly at the drawn render's end + 45 ms: in step, it plays, or is too late if no render is ready to start it there", () => {
    expect(crowdedByStagger(1_000, 1_045)).toBeNull();
    expect(crowdedByStagger(1_000, 1_000)).toBeNull();
  });

  it("labels crowded every voice the stagger starts past the drawn render's end + 45 ms, whatever its render's readiness", () => {
    expect(crowdedByStagger(1_000, 1_045.001)).toBe("crowded");
    expect(crowdedByStagger(1_000, 1_097)).toBe("crowded");
  });
});

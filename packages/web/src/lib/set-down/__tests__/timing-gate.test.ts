import { describe, expect, it } from "vitest";
import { crowdedOrLate, startsInStep } from "../timing.js";

// ---------------------------------------------------------------------------
// The gate and the crowded label (R164 (4), R165): small, so a ruling that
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

describe("the crowded label (R165)", () => {
  it("labels nothing when the stagger starts the voice exactly at the drawn render's end + 45 ms: it plays", () => {
    expect(crowdedOrLate(1_000, 1_000, 1_045)).toBeNull();
  });

  it("labels crowded a voice whose render was ready exactly at the drawn render's end + 45 ms and whose stagger starts it later", () => {
    expect(crowdedOrLate(1_045, 1_000, 1_046)).toBe("crowded");
    expect(crowdedOrLate(900, 1_000, 1_097)).toBe("crowded");
  });

  it("labels too-late a voice whose render was not ready by then, or never was", () => {
    expect(crowdedOrLate(1_045.001, 1_000, 1_046)).toBe("too-late");
    expect(crowdedOrLate(null, 1_000, 1_046)).toBe("too-late");
  });
});
